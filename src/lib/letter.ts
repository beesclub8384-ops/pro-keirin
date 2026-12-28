/**
 * 조직발송용 공문의 공용 값. 화면과 서버가 같이 쓴다.
 * ⚠️ 저장소가 public 이다. 직인 그림, 보내는 사람 연락처, 실제 공문 내용은 여기 두지 않는다 (DB 표 hq_letter_assets, hq_letters).
 */
export interface LetterDraft {
  recipient: string;
  via: string;
  title: string;
  /** 첨부 줄까지 합친 본문 */
  body: string;
  /** 「PKRU 제261228-1호」 꼴 */
  letter_no: string;
  letter_date: string;
}

export interface HqLetter extends LetterDraft {
  id: number;
  channel: string;
  unit_id: number | null;
  attachments: string[];
  allowed_names: string[];
  status: "초안" | "승인" | "취소";
  kind: LetterKind;
  to_email: string;
  files: LetterFile[];
  content_hash: string;
  send_started_at: string | null;
  sent_at: string | null;
}

/** 붙일 파일. path 는 비공개 버킷(hq-files) 안의 자리 */
export interface LetterFile { path: string; name: string }

/** 받는 사람 목록의 한 줄. 주소는 DB 표 hq_letter_assets 의 contacts 에만 있다 */
export interface LetterContact { to: string; name: string; email: string; note: string }

/** 일상: 자동 검사와 사무국장 승인으로 보낸다. 다툼: 근거 기록과 AI 검사까지 모두 거쳐야 한다 (DB 트리거가 막는다) */
export const LETTER_KINDS = ["일상", "다툼"] as const;
export type LetterKind = (typeof LETTER_KINDS)[number];

/** 일상 공문에 있으면 안 되는 말. 있으면 다투는 공문으로 바꾸게 한다 */
export const DISPUTE_WORDS = /항의|위반|부당|불법|위법|판정|제재|규칙 제?\d+조|시정|손해배상|소송|고발/;

export interface LetterCheck { rule: string; ok: boolean; detail: string | null }

export const LETTER_CHANNELS = ["이메일", "직접 전달", "문서24"] as const;

/** 받는 곳. 이름은 2026-12-28 에 각 기관 조직도와 담당자 메일 서명으로 확인했다. unit_id 는 hq_units 번호 */
export const LETTER_TO = [
  { key: "광명", unit_id: 18, recipient: "서울올림픽기념국민체육진흥공단 이사장", via: "경륜경정총괄본부 경륜경정사업본부 경륜경주실", call: "귀 공단" },
  { key: "창원", unit_id: 14, recipient: "창원레포츠파크 이사장", via: "경주사업실 경주운영팀", call: "귀 기관" },
  { key: "부산", unit_id: 17, recipient: "부산시설공단 이사장", via: "스포원본부 경주사업처 경주운영팀", call: "귀 공단" },
] as const;

export const greeting = (call: string) => `1. ${call}의 무궁한 발전을 기원합니다.`;

/** 그날 쓰지 않은 다음 번호. 첫 공문은 뒤 번호가 없고, 다음부터 -1, -2 가 붙는다 */
export function nextLetterNo(date: string, used: string[]): string {
  const base = date.replaceAll("-", "").slice(2);
  const taken = new Set(used);
  let no = `PKRU 제${base}호`;
  for (let n = 1; taken.has(no); n++) no = `PKRU 제${base}-${n}호`;
  return no;
}

/** 본문 끝에 첨부 줄과 「끝.」을 붙인다 */
export function joinBody(text: string, attachments: string[]): string {
  const main = text.trimEnd();
  if (!attachments.length) return `${main}  끝.`;
  const rows = attachments.map((a, i) => `${i ? "        " : "첨부 "}${i + 1}. ${a}${i === attachments.length - 1 ? ".  끝." : ""}`);
  return `${main}\n\n${rows.join("\n")}`;
}

/** joinBody 를 되돌린다. 저장한 공문을 다시 고칠 때 쓴다 */
export function splitBody(body: string): string {
  const at = body.lastIndexOf("\n\n첨부 1. ");
  return at >= 0 ? body.slice(0, at) : body.replace(/ {2}끝\.$/, "");
}
