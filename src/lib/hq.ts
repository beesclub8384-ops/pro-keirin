/**
 * 상황실(/hq) 화면과 API 가 함께 쓰는 값·타입.
 * ⚠️ 저장소가 public 이다. 실제 사건 내용·이름을 이 파일에 쓰지 말 것 (자료는 전부 DB).
 */

export const ORGS = ["광명", "창원", "부산", "교대노조", "문체부", "부산시", "우리 조합", "기타"] as const;
/** 기관 카드로 보여줄 상대 기관 */
export const TARGET_ORGS = ["광명", "창원", "부산", "교대노조"] as const;
export const KINDS = ["행동", "약속", "기한"] as const;
export const LABELS = ["사실", "상대 주장", "추정", "의견"] as const;
export const VERIFIED = ["미확인", "한쪽 진술", "교차확인"] as const;
export const OUTCOMES = ["지킴", "어김", "끝남"] as const;
export const LEVELS = ["낮음", "반반", "높음"] as const;
export const RESULTS = ["맞음", "틀림", "판정불가"] as const;
export const TIERS = ["약", "중", "강", "안 함"] as const;
export const WATCH_RESULTS = ["변화 없음", "변화 있음", "확인 못 함"] as const;
export const CASE_STATUS = ["진행", "지켜보기", "종료"] as const;

export interface HqCase {
  id: number;
  title: string;
  orgs: string[];
  goal: string | null;
  summary: string | null;
  status: string;
}

export interface HqEvent {
  id: number;
  case_id: number | null;
  org: string;
  dept: string | null;
  kind: string;
  happened_on: string | null;
  due_on: string | null;
  due_confirmed: boolean;
  body: string;
  label: string;
  verified: string;
  source_text: string | null;
  source_url: string | null;
  record_id: number | null;
  file_id: number | null;
  outcome: string | null;
  outcome_note: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
}

export interface HqForecast {
  id: number;
  case_id: number;
  statement: string;
  level: string;
  reason: string;
  alternative: string;
  wrong_if: string;
  judge_on: string;
  result: string | null;
  result_note: string | null;
  created_at: string;
}

export interface HqOption {
  id: number;
  case_id: number;
  tier: string;
  todo: string;
  gain: string | null;
  cost: string | null;
  reaction: string | null;
  stop_when: string;
  status: string;
  decided_note: string | null;
  decided_at: string | null;
}

export interface HqWatch {
  id: number;
  name: string;
  org: string;
  url: string | null;
  what: string;
  every_days: number;
  last_ok_on: string | null;
  last_try_on: string | null;
  last_result: string | null;
  last_note: string | null;
}

export interface HqAudit {
  id: number;
  at: string;
  table_name: string;
  row_id: number;
  action: string;
}

/** 매일 도는 공개 자료 확인이 찾아 둔 소식 (사람이 고르기 전) */
export interface HqInbox {
  id: number;
  org: string;
  title: string;
  body: string;
  source_name: string;
  source_url: string;
  published_on: string | null;
  next_move: string | null;
  other_view: string | null;
  our_option: string | null;
}

export interface HqRun {
  ran_at: string;
  result: string;
  found: number;
  note: string | null;
}

export interface HqData {
  inbox: HqInbox[];
  lastRun: HqRun | null;
  cases: HqCase[];
  events: HqEvent[];
  forecasts: HqForecast[];
  options: HqOption[];
  watch: HqWatch[];
  audit: HqAudit[];
  records: { id: number; title: string }[];
}

/** DB 자료에서 자동으로 찾은 것 (DB 함수 hq_signals 의 응답) */
export interface HqSignal {
  key: string;
  org: string;
  date: string | null;
  title: string;
  body: string;
  source: string;
}

export interface HqSignalData {
  signals: HqSignal[];
  metrics: { name: string; value: string; note: string }[];
  fresh: { name: string; date: string | null }[];
  acks: { key: string; note: string | null; acked_at: string }[];
}

/** 한국 날짜 YYYY-MM-DD. 서버(UTC)와 브라우저에서 같은 날이 나온다 */
export function todayKst(now: Date = new Date()): string {
  return now.toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
}

/** a 에서 b 까지 며칠 남았나 (음수면 지남) */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

// ------------------------------------------------------------------ 자료함

/** 자료함에 올릴 수 있는 확장자 */
export const FILE_EXT = ["pdf", "jpg", "jpeg", "png", "gif", "webp", "hwp", "hwpx", "docx", "xlsx", "txt", "csv"] as const;
export const FILE_BUCKET = "hq-files";
/** 자료 1건(여러 장을 묶으면 합계)의 상한. AI 에 한 번에 보내는 양이다 */
export const FILE_MAX_BYTES = 30 * 1024 * 1024;
export const FILE_MAX_COUNT = 20;
/** 이보다 오래 '읽는 중'이면 서버가 멈춘 것으로 본다 */
export const FILE_STUCK_MS = 6 * 60 * 1000;

export interface DraftEvent {
  org: string;
  dept: string;
  kind: string;
  happened_on: string;
  due_on: string;
  label: string;
  body: string;
  /** 자료의 어디에서 봤나 */
  where: string;
}

export interface DraftForecast {
  statement: string;
  level: string;
  reason: string;
  alternative: string;
  wrong_if: string;
  judge_on: string;
}

export interface DraftOption {
  tier: string;
  todo: string;
  gain: string;
  cost: string;
  reaction: string;
  stop_when: string;
}

/** AI 가 자료를 읽고 만든 초안. 빈 글자는 '없음'이다 */
export interface HqDraft {
  title: string;
  doc_date: string;
  from: string;
  summary: string;
  /** 맞는 사건 번호. 0 이면 없음 */
  case_id: number;
  case_reason: string;
  new_case: { title: string; org: string; goal: string; summary: string } | null;
  compare: string[];
  events: DraftEvent[];
  forecast: DraftForecast | null;
  options: DraftOption[];
  questions: string[];
  unreadable: string;
}

export interface HqFile {
  id: number;
  created_at: string;
  memo: string | null;
  names: string[];
  status: string;
  error: string | null;
  correction: string | null;
  result: HqDraft | null;
  started_at: string | null;
  handled_at: string | null;
  case_id: number | null;
}
