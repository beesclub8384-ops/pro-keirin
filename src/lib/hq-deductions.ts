import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import { ImapFlow, type MessageStructureObject } from "imapflow";
import type { SupabaseClient } from "@supabase/supabase-js";
import { plain } from "@/lib/hq-dues";

/**
 * 시행처가 다음 메일로 보내는 「조합비 공제내역」 엑셀을 읽는다. 서버 전용.
 * - 제목이 공제내역·공제 명단인 받은 메일의 엑셀만 연다. 메일은 읽기 전용이라 지우거나 읽음으로 바꾸지 않는다.
 * - 이름은 저장하지 않는다. 뗀 사람의 선수 번호와 금액, 명단에 있는데 안 뗀 우리 조합원만 DB 함수가 골라 담는다.
 * - 처음에는 FIRST 부터 석 달씩 나눠 읽고, 어디까지 봤는지는 일지(hq_runs)에 남긴다.
 */
const JOB = "공제내역";
const FIRST = "2023-12-01";
const WINDOW_DAYS = 92;
const OVERLAP_DAYS = 7;
const DAY = 86400_000;

export interface SheetRow { racer_id: string; name: string; amount: number; spare: boolean }
export interface Sheet {
  sheet: string; heading: string | null; year: number | null; round: number | null; start_on: string | null;
  rows: SheetRow[]; total: number | null; problems: string[];
}

const flat = (v: string | number | null) => String(v ?? "").replace(/\s/g, "");

/** 제목 줄에서 해, 회차, 첫날을 찾는다 */
export function readHeading(text: string): Pick<Sheet, "year" | "round" | "start_on"> {
  const t = text.replace(/\s/g, "");
  const round = t.match(/(\d{1,2})회/);
  const d = t.match(/(\d{4})년(?:도)?(\d{1,2})월(\d{1,2})일/) ?? t.match(/(\d{2,4})\.(\d{1,2})\.(\d{1,2})/);
  const y = d ? Number(d[1]) : null;
  const year = y === null ? null : y < 100 ? 2000 + y : y;
  const ok = d && Number(d[2]) >= 1 && Number(d[2]) <= 12 && Number(d[3]) >= 1 && Number(d[3]) <= 31;
  return { round: round ? Number(round[1]) : null, year, start_on: ok ? `${year}-${d[2].padStart(2, "0")}-${d[3].padStart(2, "0")}` : null };
}

/** 등록번호·성명·금액 칸이 있는 시트를 모두 읽는다 */
export async function parseDeductions(buf: Buffer): Promise<Sheet[]> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const out: Sheet[] = [];
  for (const ws of wb.worksheets) {
    const at = (r: number, c: number) => plain(ws.getRow(r).getCell(c).value);
    const wide = Math.min(ws.columnCount, 20);
    let head = 0, cId = 0, cName = 0, cPay = 0, cNote = 0;
    for (let r = 1; r <= Math.min(ws.rowCount, 15) && !head; r++) {
      const names = Array.from({ length: wide }, (_, i) => flat(at(r, i + 1)));
      const find = (re: RegExp) => names.findIndex((n) => re.test(n)) + 1;
      if (find(/^(등록|선수)번호$/) && find(/^(성명|이름|선수명)$/)) {
        head = r; cId = find(/^(등록|선수)번호$/); cName = find(/^(성명|이름|선수명)$/);
        cPay = find(/^(조합비|협회비|금액|공제금?액)/); cNote = find(/^비고/);
      }
    }
    if (!head) continue;
    // 제목 칸이 서로 바뀐 파일이 있었다(부산 2026년 43회차). 내용을 보고 번호 칸을 정한다
    const ids = (c: number) => { let n = 0; for (let r = head + 1; r <= ws.rowCount; r++) if (/^\d{8}$/.test(flat(at(r, c)))) n++; return n; };
    if (ids(cName) > 0 && ids(cId) === 0) [cId, cName] = [cName, cId];
    const top: string[] = [];
    for (let r = 1; r < head; r++) for (let c = 1; c <= wide; c++) {
      const v = at(r, c);
      if (v !== null && !top.includes(String(v))) top.push(String(v));
    }
    const heading = top.find((t) => /\d\s*회/.test(t)) ?? (/회차/.test(ws.name) ? ws.name : null);
    const s: Sheet = { sheet: ws.name, heading: heading?.slice(0, 80) ?? null, ...readHeading(heading ?? ""), rows: [], total: null, problems: [] };
    if (!cPay) s.problems.push("금액 칸을 찾지 못함");
    const seen = new Set<string>();
    for (let r = head + 1; r <= ws.rowCount && cPay; r++) {
      const id = flat(at(r, cId)), name = flat(at(r, cName)), raw = at(r, cPay);
      const pay = raw === null || flat(raw) === "-" ? 0 : Number(flat(raw).replace(/[,원]/g, ""));
      const line = Array.from({ length: wide }, (_, i) => flat(at(r, i + 1)));
      if (!/^\d{8}$/.test(id)) {
        if (line.some((v) => /^(합?계|총계|합계금액)$/.test(v))) { if (Number.isFinite(pay)) s.total = pay; }
        else if (name && pay) s.problems.push("등록번호 없이 금액이 적힌 줄이 있음");
        continue;
      }
      if (!Number.isInteger(pay) || pay < 0) { s.problems.push("숫자가 아닌 금액이 있음"); continue; }
      if (seen.has(id)) { s.problems.push("같은 선수가 두 번 나옴"); continue; }
      seen.add(id);
      s.rows.push({ racer_id: id, name, amount: pay, spare: cNote > 0 && /후보/.test(flat(at(r, cNote))) });
    }
    const sum = s.rows.reduce((n, x) => n + x.amount, 0);
    if (s.total !== null && s.total !== sum) s.problems.push(`적힌 합계 ${s.total}원과 더한 값 ${sum}원이 다름`);
    if (s.rows.length === 0) s.problems.push("선수 줄이 없음");
    if (!s.round || !s.year) s.problems.push("회차나 해를 읽지 못함");
    out.push(s);
  }
  return out;
}

interface Part { part: string; name: string }
function sheetParts(s?: MessageStructureObject): Part[] {
  if (!s) return [];
  const name = s.dispositionParameters?.filename ?? s.parameters?.name;
  const own = name && /\.xlsx?$/i.test(name) ? [{ part: s.part ?? "1", name }] : [];
  return [...own, ...(s.childNodes ?? []).flatMap(sheetParts)];
}

/** 시행처가 보낸 공제 명단 메일인가 (우리가 보낸 공제 요청이나 광고는 아니다) */
export function isDeductionMail(subject: string): boolean {
  const t = subject.replace(/\s/g, "");
  return /(공제내역|공제명단)/.test(t) || /노동조합비.*회차/.test(t);
}

const orgFrom = (t: string) => (/창원/.test(t) ? "창원" : /부산/.test(t) ? "부산" : /광명|경륜경정/.test(t) ? "광명" : "모름");

async function toBuffer(stream: AsyncIterable<Buffer | string>): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const p of stream) parts.push(Buffer.from(p));
  return Buffer.concat(parts);
}

/** 창 하나(since 이상 until 미만)를 읽어 저장한다 */
async function readWindow(sb: SupabaseClient, c: ImapFlow, since: Date, until: Date) {
  let mails = 0, saved = 0, bad = 0;
  const uids = await c.search({ since, before: until }, { uid: true });
  const picked: { uid: number; id: string; subject: string; at: Date; from: string; parts: Part[] }[] = [];
  if (uids && uids.length) {
    let got = 0;
    for await (const m of c.fetch(uids, { envelope: true, bodyStructure: true, internalDate: true }, { uid: true })) {
      got++;
      const e = m.envelope;
      if (!e || !isDeductionMail(e.subject ?? "")) continue;
      const at = new Date(e.date ?? m.internalDate ?? NaN);
      const from = e.from?.[0]?.address ?? "";
      picked.push({ uid: m.uid, id: e.messageId || `INBOX|${at.toISOString()}|${from}|${e.subject}`, subject: e.subject ?? "", at, from, parts: sheetParts(m.bodyStructure) });
    }
    if (got !== uids.length) throw new Error(`${uids.length}통 중 ${got}통만 읽었습니다`);
  }
  for (const m of picked) {
    mails++;
    const base = {
      message_key: createHash("sha256").update(m.id).digest("hex"), title: m.subject.slice(0, 200),
      mailed_at: m.at.toISOString(), sender_domain: m.from.split("@")[1]?.toLowerCase() ?? null,
    };
    const save = async (file: Record<string, unknown>, rows: SheetRow[]) => {
      const { data, error } = await sb.rpc("hq_deduction_save", { p_file: { ...base, ...file }, p_rows: rows });
      if (error) throw new Error(error.message);
      if (data) { saved++; if (file.state !== "읽음") bad++; }
    };
    if (m.parts.length === 0) { await save({ file_name: "(엑셀 없음)", sheet: "", org: orgFrom(m.subject), state: "못 읽음", note: "엑셀 첨부가 없음" }, []); continue; }
    for (const p of m.parts) {
      const org = orgFrom(m.subject + p.name);
      let sheets: Sheet[] = [], note = "공제 명단 시트를 찾지 못함";
      try {
        const { content } = await c.download(String(m.uid), p.part, { uid: true });
        if (!content) throw new Error("첨부를 받지 못함");
        sheets = await parseDeductions(await toBuffer(content));
      } catch (e) {
        note = `파일을 열지 못함: ${(e as Error).message}`.slice(0, 200);
      }
      if (sheets.length === 0) await save({ file_name: p.name, sheet: "", org, state: "못 읽음", note }, []);
      for (const s of sheets) {
        const paid = s.rows.filter((r) => r.amount > 0);
        await save({
          file_name: p.name, sheet: s.sheet, org, year: s.year, round: s.round, start_on: s.start_on, heading: s.heading,
          listed: s.rows.length, deducted: paid.length, amount_sum: paid.reduce((n, r) => n + r.amount, 0), sheet_total: s.total,
          state: s.problems.length ? "확인 필요" : "읽음", note: [...new Set(s.problems)].join(" / ") || null,
        }, s.rows);
      }
    }
  }
  return { seen: uids ? uids.length : 0, mails, saved, bad };
}

/** 지난번에 본 곳부터 오늘까지 읽는다. 시간이 모자라면 다음 실행이 이어서 읽는다 */
export async function collectDeductions(sb: SupabaseClient, budgetMs: number) {
  const started = Date.now();
  const log = async (result: string, seen: number, found: number, note: string) => {
    const { error } = await sb.from("hq_runs").insert({ job: JOB, started_at: new Date(started).toISOString(), seen, found, result, note });
    if (error) throw new Error(`일지를 적지 못했습니다: ${error.message}`);
  };
  let c: ImapFlow | null = null;
  try {
    const { data: asset, error } = await sb.from("hq_letter_assets").select("value").eq("key", "sender").maybeSingle();
    if (error) throw new Error(error.message);
    const user = process.env.DAUM_MAIL_USER?.trim() || (JSON.parse((asset?.value as string) ?? "{}") as { email?: string }).email;
    if (!user) throw new Error("조합 메일 주소가 없습니다");
    const { data: last, error: e2 } = await sb.from("hq_runs").select("note").eq("job", JOB).neq("result", "실패").order("id", { ascending: false }).limit(1);
    if (e2) throw new Error(e2.message);
    const cursor = last[0]?.note?.match(/^(\d{4}-\d{2}-\d{2})까지/)?.[1];
    let from = cursor ? Date.parse(cursor) - OVERLAP_DAYS * DAY : Date.parse(FIRST);
    const end = Date.parse(new Date(started + DAY).toISOString().slice(0, 10));

    c = new ImapFlow({
      host: "imap.daum.net", port: 993, secure: true, logger: false, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000,
      auth: { user, pass: process.env.DAUM_MAIL_APP_PASSWORD!.replace(/\s/g, "") },
    });
    c.on("error", () => {}); // 연결이 끊긴 오류는 아래 명령에서 다시 난다
    await c.connect();
    const lock = await c.getMailboxLock("INBOX", { readOnly: true });
    const sum = { seen: 0, mails: 0, saved: 0, bad: 0 };
    try {
      while (from < end && Date.now() - started < budgetMs) {
        const to = Math.min(from + WINDOW_DAYS * DAY, end);
        const w = await readWindow(sb, c, new Date(from), new Date(to));
        const upto = new Date(to - DAY).toISOString().slice(0, 10);
        await log(w.bad ? "일부 확인 못 함" : w.saved ? "새 소식 있음" : "새 소식 없음", w.seen, w.saved,
          `${upto}까지 봄. 공제내역 메일 ${w.mails}통, 새로 넣은 시트 ${w.saved}개${w.bad ? `, 확인할 것 ${w.bad}개` : ""}`);
        sum.seen += w.seen; sum.mails += w.mails; sum.saved += w.saved; sum.bad += w.bad;
        from = to;
      }
    } finally {
      lock.release();
    }
    return { ...sum, done: from >= end };
  } catch (e) {
    const err = e as Error & { authenticationFailed?: boolean };
    await log("실패", 0, 0, err.authenticationFailed ? "메일 로그인이 되지 않습니다" : String(err.message ?? e).replace(/\S+@\S+/g, "[메일 주소]").slice(0, 200));
    return { failed: true };
  } finally {
    if (c) await c.logout().catch(() => c?.close());
  }
}
