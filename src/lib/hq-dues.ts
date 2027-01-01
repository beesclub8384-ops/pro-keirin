import ExcelJS from "exceljs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FILE_BUCKET, type HqDraft } from "@/lib/hq";

/**
 * 회비 장부(엑셀)를 읽어 회비 표(hq_dues)를 채운다. 서버 전용.
 *
 * 자료함에 올라온 엑셀이 회비 장부이면 AI 에게 보내지 않고 여기서 직접 읽는다.
 *   - 읽는 것: 장부 시트 하나. 누가(번호·이름·가입일), 어느 해 어느 달의 「월회비」「보험금」 칸에 무엇이 적혀 있는지
 *   - 읽지 않는 것: 다른 시트, 메모 칸의 글, 면제 사유 (사정이 적혀 있을 수 있어 옮기지 않는다)
 *   - 칸에 적힌 것을 그대로 나눠 담는다. 「안 냈다」는 판단은 하지 않는다
 * ⚠️ 저장소가 public 이다. 실제 이름·금액을 이 파일에 쓰지 말 것.
 */

export const DUES_KINDS = ["월회비", "보험금"] as const;
export type DuesKind = (typeof DUES_KINDS)[number];
export type DuesStatus = "냄" | "0원" | "빈칸" | "자동공제" | "미가입" | "면제" | "완납" | "기타";

export interface DuesRow {
  member_no: number;
  name: string;
  joined: string | null;
  year: number;
  month: number;
  kind: DuesKind;
  status: DuesStatus;
  amount: number | null;
}

export interface DuesParse {
  rows: DuesRow[];
  members: number;
  years: number[];
  warnings: string[];
}

/** 장부 시트의 머리줄에 있어야 하는 칸 이름 */
const HEAD = ["성명", "가입일", "입회비"];
const FIRST_COL = 1;
const MONTH_COLS = 12;

/** 엑셀 칸의 값을 숫자나 글자로 바꾼다 (수식은 계산된 값, 꾸민 글자는 이어 붙인 글자) */
export function plain(v: ExcelJS.CellValue): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "boolean") return String(v);
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("result" in v) return plain(v.result as ExcelJS.CellValue);
    if ("richText" in v) return plain(v.richText.map((t) => t.text).join(""));
    if ("text" in v) return plain(v.text as ExcelJS.CellValue);
    if ("error" in v) return null;
  }
  return null;
}

function cell(row: ExcelJS.Row, col: number): string | number | null {
  return plain(row.getCell(col).value);
}

/** 이 시트가 회비 장부인지: 앞쪽 10줄 안에 머리줄(성명, 가입일, 입회비)이 있는지 본다 */
function isLedger(ws: ExcelJS.Worksheet): boolean {
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const row = ws.getRow(r);
    const texts = new Set<string>();
    for (let c = 1; c <= 8; c++) {
      const v = cell(row, c);
      if (typeof v === "string") texts.add(v);
    }
    if (HEAD.every((h) => texts.has(h))) return true;
  }
  return false;
}

function toYear(v: string | number | null): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{4}$/.test(v) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : null;
}

/** 「7월」「7월(…)」 → 7. 달 이름이 아니면 null */
function toMonth(v: string | number | null): number | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{1,2})\s*월/.exec(v);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 12 ? n : null;
}

/** 칸에 적힌 것을 나눈다. 글자의 내용(사유)은 옮기지 않는다 */
function toStatus(v: string | number | null): { status: DuesStatus; amount: number | null } {
  if (v === null) return { status: "빈칸", amount: null };
  if (typeof v === "number") {
    return v > 0 ? { status: "냄", amount: Math.round(v) } : { status: "0원", amount: 0 };
  }
  if (v.includes("면제")) return { status: "면제", amount: null };
  if (v.includes("자동공제")) return { status: "자동공제", amount: null };
  if (v.includes("미가입") || v.includes("데뷔 전")) return { status: "미가입", amount: null };
  if (v.includes("완납")) return { status: "완납", amount: null };
  return { status: "기타", amount: null };
}

/** 회비 장부 파일이면 줄로 풀어 돌려주고, 아니면 null */
export async function parseDues(buf: Buffer): Promise<DuesParse | null> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets.find(isLedger);
  if (!ws) return null;

  const rows: DuesRow[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  const sheetNos = new Set<number>();
  let order = 0;
  let sameNo = 0;
  let blankHead = 0;
  const years = new Set<number>();
  let duplicates = 0;
  let badMonths = 0;
  let noMember = 0;

  let expectMember = false;
  let member: { no: number; name: string; joined: string | null } | null = null;
  let year: number | null = null;
  let pending: { kind: DuesKind; months: (number | null)[] } | null = null;

  for (let r = 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const a = cell(row, FIRST_COL);
    const b = cell(row, FIRST_COL + 1);

    // 사람마다 되풀이되는 머리줄
    if (b === "성명" && cell(row, FIRST_COL + 2) === "가입일") {
      expectMember = true;
      member = null;
      year = null;
      pending = null;
      continue;
    }
    // 머리줄 바로 다음 줄: 번호, 이름, 가입일
    if (expectMember) {
      if (typeof a === "number" && typeof b === "string") {
        const joined = cell(row, FIRST_COL + 2);
        // 장부의 번호는 겹치는 일이 있어, 나온 순서를 번호로 쓴다
        const sheetNo = Math.round(a);
        if (sheetNos.has(sheetNo)) sameNo++;
        sheetNos.add(sheetNo);
        member = { no: ++order, name: b, joined: joined === null ? null : String(joined) };
        expectMember = false;
      }
      continue;
    }

    const y = toYear(a);
    if (y && (b === "월회비" || b === "보험금")) year = y;

    if (b === "월회비" || b === "보험금") {
      const months: (number | null)[] = [];
      for (let i = 0; i < MONTH_COLS; i++) months.push(toMonth(cell(row, FIRST_COL + 2 + i)));
      pending = { kind: b, months };
      continue;
    }

    if (b === "입금액" && pending) {
      if (!member || !year) {
        noMember++;
      } else {
        years.add(year);
        for (let i = 0; i < MONTH_COLS; i++) {
          // 달은 칸의 자리로 정한다 (셋째 칸이 1월). 달 이름이 적혀 있는데 자리와 다르면 건너뛴다
          const month = i + 1;
          const named = pending.months[i];
          if (named === null) blankHead++;
          else if (named !== month) { badMonths++; continue; }
          const key = `${member.no}:${year}:${month}:${pending.kind}`;
          if (seen.has(key)) { duplicates++; continue; }
          seen.add(key);
          rows.push({
            member_no: member.no, name: member.name, joined: member.joined,
            year, month, kind: pending.kind, ...toStatus(cell(row, FIRST_COL + 2 + i)),
          });
        }
      }
      pending = null;
    }
  }

  if (duplicates) warnings.push(`같은 사람·해·달·종류가 겹친 칸 ${duplicates}개는 처음 것만 담았습니다`);
  if (sameNo) warnings.push(`장부의 번호가 겹치는 사람이 ${sameNo}명 있어, 나온 순서를 번호로 썼습니다`);
  if (blankHead) warnings.push(`달 이름이 비어 있어 칸의 자리로 달을 정한 칸 ${blankHead}개`);
  if (badMonths) warnings.push(`달 이름이 자리와 달라 건너뛴 칸 ${badMonths}개`);
  if (noMember) warnings.push(`누구의 줄인지 알 수 없는 줄 ${noMember}개는 건너뛰었습니다`);
  const other = rows.filter((x) => x.status === "기타").length;
  if (other) warnings.push(`알아보지 못한 글자가 적힌 칸 ${other}개는 「기타」로 담았습니다`);

  return { rows, members: order, years: [...years].sort((p, q) => p - q), warnings };
}

/**
 * 자료함에 올라온 파일 가운데 회비 장부가 있으면 회비 표를 채우고, 화면에 보여 줄 요약을 돌려준다.
 * 회비 장부가 없으면 null (그때는 평소처럼 AI 가 읽는다).
 */
export async function importDuesIfLedger(sb: SupabaseClient, paths: string[], names: string[]): Promise<HqDraft | null> {
  // 통장 거래내역에는 이름과 계좌가 줄줄이 있다. 어떤 형식이든 AI 에게 넘기지 않고 멈춘다
  const bank = names.find((n) => /거래\s*내역|통장/.test(n.normalize("NFC")));
  if (bank) throw new Error(`${bank}: 통장 거래내역으로 보여 읽지 않았습니다. AI 에게 보내지 않았습니다. 원드라이브에 넣어 주세요`);
  for (let i = 0; i < paths.length; i++) {
    if (paths[i].split(".").pop()?.toLowerCase() !== "xlsx") continue;
    const { data, error } = await sb.storage.from(FILE_BUCKET).download(paths[i]);
    if (error || !data) throw new Error(`원본 파일을 열지 못했습니다: ${error?.message ?? "빈 응답"}`);
    const parsed = await parseDues(Buffer.from(await data.arrayBuffer()));
    if (!parsed) {
      // 이름은 장부 같은데 장부 시트를 못 찾았으면, AI 에게 넘기지 않고 멈춘다
      if (/회비|정산|장부/.test(names[i])) {
        throw new Error(`${names[i]}: 회비 장부로 보이는 이름인데 장부 시트를 찾지 못했습니다. AI 에게 보내지 않았습니다`);
      }
      continue;
    }
    if (parsed.rows.length < 100) {
      throw new Error(`회비 장부로 보이지만 읽은 칸이 ${parsed.rows.length}개뿐입니다. 회비 표는 바꾸지 않았습니다`);
    }

    const { data: saved, error: saveError } = await sb.rpc("hq_dues_replace", {
      p_file: names[i], p_rows: parsed.rows, p_warnings: parsed.warnings,
    });
    if (saveError) throw new Error(`회비 표에 넣지 못했습니다: ${saveError.message}`);
    const result = saved as { rows: number; members: number; matched_members: number };
    // 조용한 실패 막기: 읽은 수와 들어간 수가 다르면 알린다
    if (result.rows !== parsed.rows.length) {
      throw new Error(`읽은 칸 ${parsed.rows.length}개와 들어간 칸 ${result.rows}개가 다릅니다`);
    }

    const span = parsed.years.length ? `${parsed.years[0]}~${parsed.years[parsed.years.length - 1]}년` : "해를 알 수 없음";
    return {
      title: "회비 장부를 회비 표에 넣었습니다",
      doc_date: "",
      from: "회비 장부 (AI 에게 보내지 않고 직접 읽음)",
      summary:
        `조합원 ${result.members}명, ${span}, 칸 ${result.rows}개를 넣었습니다. ` +
        `선수 번호와 이어진 사람은 ${result.matched_members}명입니다. ` +
        "장부 시트만 읽었고 다른 시트와 메모 칸은 읽지 않았습니다. 정식 기록으로 옮길 것은 없습니다.",
      case_id: 0,
      case_reason: "",
      new_case: null,
      compare: [],
      events: [],
      forecast: null,
      options: [],
      questions: [],
      unreadable: parsed.warnings.join(" / ").slice(0, 1000),
    };
  }
  return null;
}
