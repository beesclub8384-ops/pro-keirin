import { createHash } from "node:crypto";
import { ImapFlow, type MessageStructureObject } from "imapflow";
import type { SupabaseClient } from "@supabase/supabase-js";
import { judge, mask } from "@/lib/collect/relevance";

/**
 * 조합 다음 메일에서 기관과 주고받은 메일의 「겉봉」만 읽는다. 서버 전용.
 * - 읽기 전용으로 연다. 본문과 첨부 내용은 받지 않고, 지우거나 읽음으로 바꾸지 않는다.
 * - 저장하는 것: 날짜, 받은·보낸, 기관, 제목, 첨부 이름, 문서번호. 메일 주소는 저장하지 않는다.
 * - 조합 일로 보이지 않는 메일은 저장하지 않고 수만 센다.
 * - 앱 비밀번호는 Vercel 환경변수 DAUM_MAIL_APP_PASSWORD 에만 둔다. 아이디는 DAUM_MAIL_USER, 없으면 공문의 조합 메일 주소.
 */
export const hqMailReady = () => !!process.env.DAUM_MAIL_APP_PASSWORD;

export interface Envelope { id: string; from: string; to: string[]; subject: string; at: Date; files: string[] }
export interface Contact { to: string; email: string }
export interface MailRow {
  message_key: string; box: "받음" | "보냄"; org: string; title: string; note: string | null;
  files: number; letter_no: string | null; mailed_at: string;
}

const FIRST_DAYS = 60;
const OVERLAP_DAYS = 3;
const MAX_PER_BOX = 2000;
/** 여러 사람이 쓰는 주소는 뒷부분만으로 기관을 알 수 없다 */
const PUBLIC_MAIL = /^(naver|daum|hanmail|gmail|nate|kakao|outlook|hotmail|yahoo|icloud)\./;
const GOV = /\.(go|or|re)\.kr$/;

const domainOf = (a: string) => a.toLowerCase().split("@")[1] ?? "";

/** 이 주소가 어느 기관인가. 공문 연락처에 있는 주소나 그 기관의 메일이면 기관 이름을 돌려준다 */
function orgOf(addr: string, contacts: Contact[]): string | null {
  const a = addr.toLowerCase();
  const exact = contacts.find((c) => c.email.toLowerCase() === a);
  if (exact) return exact.to;
  const d = domainOf(a);
  if (!d || PUBLIC_MAIL.test(d)) return null;
  return contacts.find((c) => domainOf(c.email) === d)?.to ?? null;
}

/** 저장할 줄을 만든다. 조합 일로 보이지 않으면 null */
export function rowOf(m: Envelope, box: MailRow["box"], contacts: Contact[]): MailRow | null {
  const others = box === "받음" ? [m.from] : m.to;
  const org = others.map((a) => orgOf(a, contacts)).find(Boolean) ?? null;
  const text = `${m.subject} ${m.files.join(" ")}`;
  const words = judge("other", text).hit || /노동위원회|고용노동부|프로경륜/.test(text);
  if (!org && !words) return null;
  const title = mask(m.subject).replace(/\s+/g, " ").trim().slice(0, 300) || "(제목 없음)";
  const note = mask(m.files.join(" / ")).slice(0, 500) || null;
  return {
    message_key: createHash("sha256").update(m.id).digest("hex"), box,
    org: org ?? (others.some((a) => GOV.test(domainOf(a))) ? "그 밖의 기관" : "확인 필요"),
    title, note, files: m.files.length,
    letter_no: text.match(/제\s?\d{6}(?:-\d+)?\s?호/)?.[0].replace(/\s/g, "") ?? null,
    mailed_at: m.at.toISOString(),
  };
}

/** 첨부 이름만 모은다. 본문에 끼운 그림은 뺀다 */
export function fileNames(s?: MessageStructureObject): string[] {
  if (!s) return [];
  const name = s.dispositionParameters?.filename ?? s.parameters?.name;
  const own = name && !(s.disposition !== "attachment" && s.type.startsWith("image/")) ? [name] : [];
  return [...own, ...(s.childNodes ?? []).flatMap(fileNames)];
}

/** 로그인 실패 글에 아이디가 섞여 나오지 않게 정해진 말로 바꾼다 */
function errText(e: unknown): string {
  const err = e as Error & { authenticationFailed?: boolean; code?: string };
  if (err?.authenticationFailed) return "메일 로그인이 되지 않습니다. IMAP 사용 설정과 앱 비밀번호를 확인해주세요";
  return mask(`${err?.message ?? e}${err?.code ? ` (${err.code})` : ""}`).slice(0, 200);
}

async function readBox(c: ImapFlow, path: string, since: Date): Promise<Envelope[]> {
  const lock = await c.getMailboxLock(path, { readOnly: true });
  try {
    const uids = await c.search({ since }, { uid: true });
    if (!uids || uids.length === 0) return [];
    if (uids.length > MAX_PER_BOX) throw new Error(`메일이 ${uids.length}통이라 한 번에 읽지 않습니다`);
    const out: Envelope[] = [];
    for await (const m of c.fetch(uids, { envelope: true, bodyStructure: true, internalDate: true }, { uid: true })) {
      const e = m.envelope;
      const at = new Date(e?.date ?? m.internalDate ?? NaN);
      if (!e || Number.isNaN(at.getTime())) throw new Error("날짜를 읽지 못한 메일이 있습니다");
      const from = e.from?.[0]?.address ?? "";
      out.push({
        id: e.messageId || `${path}|${at.toISOString()}|${from}|${e.subject ?? ""}`, from,
        to: [...(e.to ?? []), ...(e.cc ?? [])].map((a) => a.address ?? ""),
        subject: e.subject ?? "", at, files: fileNames(m.bodyStructure),
      });
    }
    if (out.length !== uids.length) throw new Error(`${uids.length}통 중 ${out.length}통만 읽었습니다`);
    return out;
  } finally {
    lock.release();
  }
}

export interface MailServer { host: string; port: number; secure: boolean }
const DAUM: MailServer = { host: "imap.daum.net", port: 993, secure: true };

/** 받은편지함과 보낸편지함의 겉봉을 읽는다 */
export async function readMail(auth: { user: string; pass: string }, since: Date, server = DAUM) {
  const c = new ImapFlow({ ...server, auth, logger: false, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 60_000 });
  c.on("error", () => {}); // 연결이 끊긴 오류는 아래 명령에서 다시 난다
  try {
    await c.connect();
    const boxes = await c.list();
    const sent = boxes.find((b) => b.specialUse === "\\Sent") ?? boxes.find((b) => /^(sent|sent messages|sent items|보낸\s?(메일|편지)함)$/i.test(b.name));
    return { inbox: await readBox(c, "INBOX", since), sent: sent ? await readBox(c, sent.path, since) : null };
  } finally {
    await c.logout().catch(() => c.close());
  }
}

export async function collectMail(sb: SupabaseClient) {
  const started = new Date();
  const log = async (result: string, seen: number, found: number, note: string) => {
    const { error } = await sb.from("hq_runs").insert({ job: "다음 메일", started_at: started.toISOString(), seen, found, result, note });
    if (error) throw new Error(`일지를 적지 못했습니다: ${error.message}`);
    return { result, seen, found, note };
  };
  try {
    const { data: assets, error } = await sb.from("hq_letter_assets").select("key, value").in("key", ["sender", "contacts"]);
    if (error) throw new Error(error.message);
    const get = (k: string) => assets.find((a) => a.key === k)?.value as string | undefined;
    const contacts = JSON.parse(get("contacts") ?? "[]") as Contact[];
    const user = process.env.DAUM_MAIL_USER?.trim() || (JSON.parse(get("sender") ?? "{}") as { email?: string }).email;
    if (!user || contacts.length === 0) throw new Error("조합 메일 주소나 기관 연락처가 없습니다");

    // 마지막으로 다 읽은 때부터 며칠 겹쳐 읽는다. 겹친 것은 message_key 로 걸러진다
    const { data: last, error: e2 } = await sb.from("hq_runs").select("started_at").eq("job", "다음 메일").in("result", ["새 소식 있음", "새 소식 없음"]).order("id", { ascending: false }).limit(1);
    if (e2) throw new Error(e2.message);
    const from = last[0]?.started_at ? Date.parse(last[0].started_at) - OVERLAP_DAYS * 86400_000 : started.getTime() - FIRST_DAYS * 86400_000;

    const box = await readMail({ user, pass: process.env.DAUM_MAIL_APP_PASSWORD!.replace(/\s/g, "") }, new Date(from));
    const all = [...box.inbox.map((m) => rowOf(m, "받음", contacts)), ...(box.sent ?? []).map((m) => rowOf(m, "보냄", contacts))];
    const rows = all.filter((r) => r !== null);
    let added = 0, refused = 0;
    // 한 줄씩 넣는다. 전화·주민번호 모양이 걸려 거절되는 줄이 있어도 나머지는 들어가야 한다
    for (const r of rows) {
      const { data, error: e } = await sb.from("hq_mails").upsert(r, { onConflict: "message_key,box", ignoreDuplicates: true }).select("id");
      if (e?.code === "P0001") refused++;
      else if (e) throw new Error(e.message);
      else added += data.length;
    }
    const note = [
      `받은편지함 ${box.inbox.length}통, ${box.sent ? `보낸편지함 ${box.sent.length}통` : "보낸편지함을 찾지 못함"}`,
      `조합 일로 보인 것 ${rows.length}통, 새로 넣은 것 ${added}통`,
      refused ? `개인정보 모양이라 넣지 못한 것 ${refused}통` : "",
    ].filter(Boolean).join(". ");
    return await log(!box.sent || refused ? "일부 확인 못 함" : added ? "새 소식 있음" : "새 소식 없음", all.length, added, note);
  } catch (e) {
    return await log("실패", 0, 0, errText(e));
  }
}
