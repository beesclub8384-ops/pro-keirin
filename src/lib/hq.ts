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
/** 채택한 대응안을 해 본 결과 */
export const OPTION_OUTCOMES = ["효과 있음", "효과 없음", "모름"] as const;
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
  /** 날짜가 되면 물어볼 문장. 없으면 기본 문장 */
  ask: string | null;
  /** '아직 모름'을 누른 뒤 다시 물을 날 */
  snooze_until: string | null;
  /** 원문과 맞춰 본 날 */
  checked_on: string | null;
  /** 「사실」 본문에 우리 해석이나 추정이 섞였나. null 은 아직 안 봄 */
  has_inference: boolean | null;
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
  /** 근거가 된 기록 번호 */
  basis_events?: number[];
  /** 기댄 절차·달력 표 번호 */
  basis_patterns?: number[];
  /** 새 기록을 보고 다시 본 가능성. 처음 적은 level 은 채점을 위해 그대로 둔다 */
  revised_level?: string | null;
  revised_note?: string | null;
  revised_on?: string | null;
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
  basis_events?: number[];
  /** 언제까지 정할지 */
  decide_by?: string | null;
  owner?: string | null;
  done_on?: string | null;
  outcome?: string | null;
  outcome_note?: string | null;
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

/** 태양에게 올리는 승인 카드와 질문. 승인은 화면에서만 된다 (DB 트리거 hq_card_lock) */
export interface HqCard {
  id: number;
  kind: "결정" | "질문";
  title: string;
  why_now: string | null;
  body: string | null;
  if_not: string | null;
  prepare: string | null;
  deadline: string | null;
  deadline_note: string | null;
  basis_events: number[];
  status: "올림" | "승인" | "거절" | "나중에" | "답함";
  answer: string | null;
  answered_at: string | null;
  snooze_until: string | null;
  done_on: string | null;
  done_note: string | null;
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

/** 우리 기한은 지난 뒤에 물으면 늦으므로 이만큼 앞서 묻는다 */
export const ASK_AHEAD_DAYS = 7;
export const SNOOZE_DAYS = 3;

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
}

/**
 * 지금 사무국장에게 물어볼 기록인가. 약속은 그날부터, 우리 기한은 7일 전부터.
 * ⚠️ 아침 확인(예약 작업)의 SQL 도 같은 조건이다. 바꾸면 함께 바꿀 것.
 */
export function needsAnswer(e: HqEvent, today: string): boolean {
  if (e.kind === "행동" || !e.due_on || e.outcome || e.voided_at) return false;
  if (e.snooze_until && e.snooze_until > today) return false;
  return today >= (e.kind === "기한" ? addDays(e.due_on, -ASK_AHEAD_DAYS) : e.due_on);
}

/** 다시 물을 날. 아직 안 지난 날짜는 넘기지 않는다 (미루다 기한을 놓치지 않게) */
export function snoozeDate(due: string, today: string): string {
  const next = addDays(today, SNOOZE_DAYS);
  return today < due && next > due ? due : next;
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

// ------------------------------------------------------------------ 공공자료

export const DOC_VIEWS = ["관련 자료", "알린 것", "모두"] as const;
export const DOC_PAGE = 30;

export interface HqDoc {
  id: number;
  source: string;
  kind: string;
  title: string;
  posted_on: string | null;
  url: string;
  summary: string | null;
  hit: boolean;
  backlog: boolean;
  old_title: string | null;
  changed_at: string | null;
  first_seen_at: string;
  grade: string | null;
  grade_note: string | null;
  case_id: number | null;
}

/** 자료원별 지금 상태 (DB 보기 hq_source_state) */
export interface HqSource {
  key: string;
  org: string;
  name: string;
  url: string;
  auto: boolean;
  note: string | null;
  last_ok_at: string | null;
  error: string | null;
  added: number;
  dropped: number;
  gap: boolean;
  state: string;
}

/** 자료원의 기관 이름 → 상황실 기관. 없으면 '기타'로 두고 제목 앞에 기관명을 붙인다 */
export const DOC_ORG: Record<string, (typeof ORGS)[number]> = {
  국민체육진흥공단: "광명",
  창원레포츠파크: "창원",
  부산시설공단: "부산",
  문체부: "문체부",
};

/** 기관·부서 표의 한 줄 (hq_units). n 은 이어진 기록 수, sure 는 기본값이 아닌 까닭으로 이어진 수 */
export interface HqUnit {
  id: number;
  org: string;
  name: string;
  parent_id: number | null;
  kind: string;
  role_note: string | null;
  basis: string;
  n: number;
  sure: number;
}

/** 부서에 이어진 기록 한 건. basis 는 왜 이 부서에 이었는지 */
export interface HqUnitEvent {
  id: number;
  case_id: number | null;
  org: string;
  kind: string;
  happened_on: string | null;
  body: string;
  label: string;
  verified: string;
  basis: string;
}

/** 절차·달력 표의 한 줄 (hq_patterns): 상대가 일하는 순서, 또는 해마다 오는 일 */
export interface HqPattern {
  id: number;
  org: string;
  unit_id: number | null;
  /** 부서 이름 (API 가 붙여 준다) */
  unit_name: string | null;
  kind: "절차" | "해마다 오는 일";
  title: string;
  steps: string;
  typical_days: number | null;
  month_from: number | null;
  month_to: number | null;
  basis_events: number[];
  confidence: "규정에 적힌 것" | "여러 번 본 것" | "한 번 본 것";
  note: string | null;
}

/** 승인 단계표의 한 줄 (hq_rules): AI 가 묻지 않고 하는 일, 승인 뒤에 하는 일, 하지 않는 일 */
export interface HqRule {
  id: number;
  level: "자동" | "승인 뒤" | "하지 않음";
  action: string;
  example: string | null;
  decided_by: "태양" | "Claude 제안";
  basis: string;
}

/** 지급 표의 한 줄 (hq_payouts): 조합이 내보낸 낙차위로금과 경조사비 */
export interface HqPayout {
  id: number;
  paid_on: string;
  purpose: "낙차위로금" | "경조사";
  occasion: string | null;
  item: string | null;
  payee: string;
  payee_kind: string;
  amount: number;
  via: string;
  source: string;
}

/** 회비 장부를 가져온 기록 (hq_dues_imports) */
export interface HqDuesImport {
  id: number;
  imported_at: string;
  file_name: string | null;
  members: number | null;
  n_rows: number | null;
  matched_members: number | null;
  warnings: string[];
}

/** 회비 표를 해·종류·상태별로 센 한 줄 */
export interface HqDuesCount {
  year: number;
  kind: string;
  status: string;
  n: number;
  total: number;
}

/** 「조합」 탭에 보이는 자료 */
export interface HqUnionData {
  members: { total: number; byGrade: Record<string, number> };
  payouts: HqPayout[];
  duesImport: HqDuesImport | null;
  dues: HqDuesCount[];
  duesCheck: HqDuesCheck[];
  bankUntil: string | null;
}

/** 회차마다 탄 조합원 수, 공제 명단, 통장 입금을 나란히 놓은 것 (DB 함수 hq_dues_check). 이름은 없다 */
export interface HqDuesCheck {
  org: string;
  year: number;
  round: number;
  start_on: string;
  riders: number;
  listed_n: number | null;
  bank_n: number | null;
  state: string;
}

/** 자료 수집 현황의 한 줄 (DB 보기 hq_intake_now). 모르는 수는 null */
export interface HqIntake {
  id: number;
  key: string;
  place: string;
  what: string;
  how: "자동" | "한 번 읽음" | "태양이 열어 줘야 함";
  total: number | null;
  done: number | null;
  skipped: number | null;
  failed: number | null;
  state: "끝남" | "하는 중" | "막힘" | "아직";
  /** 사무국장이 해 줄 일 한 줄 */
  need: string | null;
  updated_at: string;
}

/** 주제 하나와 이어진 기록 번호 (hq_topics, hq_event_topics) */
export interface HqTopic {
  id: number;
  key: string;
  name: string;
  case_id: number | null;
  events: number[];
}

export interface HqTopicDoc {
  id: number;
  source: string;
  title: string;
  posted_on: string | null;
  url: string;
  /** 이 자료에서 나온 기록이 있나 */
  linked: boolean;
}

export interface HqLink {
  id: number;
  kind: string;
  why: string;
}

/** 기록 한 건에 이어진 것 */
export interface HqRecordLinks {
  links: HqLink[];
  topics: string[];
  sources: { title: string; url: string | null }[];
  units: string[];
}

/** 사건이 없는 기록에 맞을 사건 추천. sure 는 뚜렷하다는 뜻이고 맞다는 뜻은 아니다 */
export interface HqCaseSuggest {
  event_id: number;
  case_id: number;
  topics: string;
  score: number;
  sure: boolean;
}

/** 사건 하나가 기록에서 결과까지 어디서 끊겼나 (DB 함수 hq_flow) */
export interface HqFlow {
  case_id: number;
  title: string;
  status: string;
  n_events: number;
  n_facts: number;
  last_on: string | null;
  n_patterns: number;
  n_forecasts: number;
  n_scored: number;
  new_since_look: number;
  n_options: number;
  n_waiting: number;
  n_picked: number;
  n_letters: number;
  n_outcomes: number;
  next_on: string | null;
  broken_at: string;
}

/** 부산·창원 공지 게시판의 지금 상태와 글 */
export interface HqNoticeState {
  org: string;
  board: string;
  last_ok_at: string | null;
  latest_on: string | null;
  error: string | null;
  state: string;
}
export interface HqNotice {
  id: number;
  org: string;
  board: string;
  title: string;
  posted_on: string | null;
  url: string | null;
}

/** 상황실이 스스로 하는 점검 한 줄 (DB 함수 hq_health) */
export interface HqHealth {
  name: string;
  ok: boolean;
  value: string;
  note: string;
}
