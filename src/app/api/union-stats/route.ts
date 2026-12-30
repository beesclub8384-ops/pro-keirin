import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { gate } from "@/lib/gate";
import { createAdminClient, fetchAllRows } from "@/lib/supabase";
import { affiliationAt, loadUnionChanges } from "@/lib/union-changes";

/**
 * 노조 분석(/union-stats) API — 비밀번호 인증 후 집계 결과를 내려준다.
 *
 * - /api/records 와 같은 구조다. 모든 요청은 POST { action, password, ...data }.
 *   비밀번호는 RECORDS_PASSWORD 를 같이 쓴다.
 * - union_affiliation 은 RLS 가 켜져 있고 정책이 0개라 anon 키로는 읽을 수 없다.
 *   반드시 이 라우트(service role)를 거친다.
 * - GET 등 다른 메서드는 export 하지 않는다 → Next.js 가 405 로 막는다.
 *   비밀번호 관문을 거치지 않고 데이터가 나가는 경로가 없어야 한다.
 *
 * ⚠️ 저장소가 public 이다. 선수 실명·명단을 이 파일(주석 포함)에 절대 쓰지 말 것.
 *    화면 데이터는 전부 DB → 이 API 응답으로만 나간다.
 *
 * ⚠️ 분류 기준 주의: 기존 /api/data/union-stats, /api/data/union-battle 은
 *    racer_profiles.union_type 기준이다. 여기는 union_affiliation(2026.12.14 사무국 확정)
 *    기준이라 두 화면의 숫자가 다를 수 있다. 의도된 분리다 (CURRENT_TASK.md 위험 요소 4).
 *
 * action 목록:
 *   auth       비밀번호만 확인
 *   summary    탭① 등급 × 노조 / 등급 × 진영 집계
 *   formation  탭② 광명 우수 편성 분석 (year)
 *   racers     탭③④ 선수별 분류 전체 (593명)
 */

export const dynamic = "force-dynamic";

/** 노조 라벨 — DB union_affiliation.union_label 값과 정확히 같아야 한다 */
const UNION_LABELS = ["1노조", "2노조", "3노조", "미가입"] as const;
type UnionLabel = (typeof UNION_LABELS)[number];

/** 진영 — DB 값은 text '1' / '2' (숫자 아님) */
const CAMPS = ["1", "2"] as const;
type Camp = (typeof CAMPS)[number];

/**
 * 탭① 행 순서 — 지시서 순서(특선 → 우수 → 선발)를 따른다.
 * 소계 행은 바로 앞 등급들을 묶는다.
 */
const GRADE_GROUPS = [
  { label: "특선소계", grades: ["SS", "S1", "S2", "S3"] },
  { label: "우수소계", grades: ["A1", "A2", "A3"] },
  { label: "선발소계", grades: ["B1", "B2", "B3"] },
] as const;

const KNOWN_GRADES: readonly string[] = GRADE_GROUPS.flatMap((g) => g.grades);

/** 편성 분석 대상 — race_type 은 반드시 '우수' 와 정확히 같아야 한다 (우수결승·우수준결 제외) */
const FORMATION_VENUE = "광명";
const FORMATION_RACE_TYPE = "우수";

interface AffiliationRow {
  racer_id: string;
  name: string | null;
  grade_prev: string | null;
  grade_2027h1: string | null;
  union_label: string | null;
  camp: string | null;
  union1_branch: string | null;
  is_estimate: boolean | null;
  source: string | null;
  note: string | null;
}

interface UnionStatsBody {
  action?: string;
  password?: string;
  year?: number | string;
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as UnionStatsBody | null;
  if (!body) {
    return NextResponse.json(
      { error: "요청 형식이 올바르지 않습니다" },
      { status: 400 },
    );
  }

  // 1) 비밀번호 검증 — 어떤 action 이든 이 관문을 먼저 통과해야 한다
  const denied = await gate(req, body.password);
  if (denied) return denied;

  // 2) action 분기
  try {
    switch (body.action) {
      case "auth":
        return NextResponse.json({ ok: true });
      case "summary":
        return await summary();
      case "formation":
        return await formation(body);
      case "racers":
        return await racers();
      default:
        return NextResponse.json(
          { error: `알 수 없는 action 입니다: ${body.action ?? "(없음)"}` },
          { status: 400 },
        );
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: `서버 오류가 발생했습니다: ${message}` },
      { status: 500 },
    );
  }
}

/**
 * union_affiliation 전체를 읽는다.
 * racer_id 가 PK 라 정렬이 고유하다 — CLAUDE.md 규칙 3.
 */
async function loadAffiliation(sb: SupabaseClient): Promise<AffiliationRow[]> {
  return fetchAllRows<AffiliationRow>(
    sb
      .from("union_affiliation")
      .select(
        "racer_id, name, grade_prev, grade_2027h1, union_label, camp, union1_branch, is_estimate, source, note",
      )
      .order("racer_id", { ascending: true }),
    { orderedBy: "racer_id" },
  );
}

function isUnionLabel(v: string | null): v is UnionLabel {
  return v !== null && (UNION_LABELS as readonly string[]).includes(v);
}

function isCamp(v: string | null): v is Camp {
  return v !== null && (CAMPS as readonly string[]).includes(v);
}

interface CountCell {
  total: number;
  union: Record<UnionLabel, number>;
  camp: Record<Camp, number>;
}

function emptyCell(): CountCell {
  return {
    total: 0,
    union: { "1노조": 0, "2노조": 0, "3노조": 0, 미가입: 0 },
    camp: { "1": 0, "2": 0 },
  };
}

function addTo(cell: CountCell, row: AffiliationRow) {
  cell.total += 1;
  if (isUnionLabel(row.union_label)) cell.union[row.union_label] += 1;
  if (isCamp(row.camp)) cell.camp[row.camp] += 1;
}

function sumCells(cells: CountCell[]): CountCell {
  const out = emptyCell();
  for (const c of cells) {
    out.total += c.total;
    for (const u of UNION_LABELS) out.union[u] += c.union[u];
    for (const k of CAMPS) out.camp[k] += c.camp[k];
  }
  return out;
}

/**
 * 탭① — 2027상 등급(grade_2027h1) 기준 등급 × 노조 / 등급 × 진영.
 *
 * 무음 실패 방지: 노조·진영·등급 값이 예상 목록 밖이면 버리지 않고 anomalies 로 센다.
 * 화면은 0 이 아니면 경고를 띄운다.
 */
async function summary() {
  const sb = createAdminClient();
  const rows = await loadAffiliation(sb);

  const byGrade = new Map<string, CountCell>();
  for (const g of KNOWN_GRADES) byGrade.set(g, emptyCell());

  const ungraded = emptyCell();
  const estimate = emptyCell();
  let unknownGrade = 0;
  let badUnion = 0;
  let badCamp = 0;

  for (const row of rows) {
    if (!isUnionLabel(row.union_label)) badUnion += 1;
    if (!isCamp(row.camp)) badCamp += 1;
    if (row.is_estimate) addTo(estimate, row);

    const grade = row.grade_2027h1?.trim() || null;
    if (!grade) {
      addTo(ungraded, row);
      continue;
    }
    const cell = byGrade.get(grade);
    if (!cell) {
      unknownGrade += 1;
      continue;
    }
    addTo(cell, row);
  }

  const tableRows: {
    label: string;
    kind: "grade" | "subtotal" | "total";
    cell: CountCell;
  }[] = [];
  const subtotals: CountCell[] = [];
  for (const group of GRADE_GROUPS) {
    const cells = group.grades.map((g) => byGrade.get(g) ?? emptyCell());
    group.grades.forEach((g, i) =>
      tableRows.push({ label: g, kind: "grade", cell: cells[i] }),
    );
    const sub = sumCells(cells);
    subtotals.push(sub);
    tableRows.push({ label: group.label, kind: "subtotal", cell: sub });
  }
  const total = sumCells(subtotals);
  tableRows.push({ label: "합계", kind: "total", cell: total });

  return NextResponse.json({
    count: rows.length,
    gradedCount: total.total,
    rows: tableRows,
    ungraded,
    estimate,
    anomalies: { unknownGrade, badUnion, badCamp },
  });
}

/** 연도 파라미터 검증 — 정수, 2000 ~ 올해 */
function parseYear(raw: unknown): number | null {
  const n = typeof raw === "string" ? Number(raw.trim()) : Number(raw);
  if (!Number.isInteger(n)) return null;
  const now = new Date().getFullYear();
  if (n < 2000 || n > now) return null;
  return n;
}

interface PageEmbed {
  date: string;
  round: number;
  day: number;
  venue: string;
  year: number;
}

interface FormationRaceRow {
  id: number;
  race_no: number;
  race_type: string;
  decision_card_pages: PageEmbed | PageEmbed[] | null;
  decision_card_entries: { racer_id: string | null; is_absent: boolean | null }[] | null;
}

/**
 * 광명 출주표가 있는 연도 목록 (연도 선택 상자용).
 * 행을 가져오지 않고 연도별 head count 만 해서 1000행 제한과 무관하다.
 */
async function formationYears(sb: SupabaseClient): Promise<number[]> {
  const now = new Date().getFullYear();
  const years = Array.from({ length: now - 2015 + 1 }, (_, i) => 2015 + i);
  const checks = await Promise.all(
    years.map(async (y) => {
      const { count, error } = await sb
        .from("decision_card_pages")
        .select("id", { count: "exact", head: true })
        .eq("venue", FORMATION_VENUE)
        .eq("year", y);
      if (error) throw new Error(error.message);
      return count && count > 0 ? y : null;
    }),
  );
  return checks.filter((y): y is number => y !== null).sort((a, b) => b - a);
}

/**
 * 탭② — 광명 우수(결승·준결 제외) 경주의 진영 구성.
 *
 * - 결장(is_absent === true) 선수는 뺀다. 빼지 않으면 7명이 넘는 경주가 생긴다.
 * - union_affiliation 에 없거나 camp 가 비어 있는 선수는 "미상"으로 따로 센다.
 *   절대 1진영에 넣지 않는다.
 * - 조회는 decision_card_races 기준 1행 = 1경주. races.id 로 정렬(고유).
 *   pages 는 !inner 로 붙여야 venue/year 필터가 경주 행을 걸러낸다
 *   (!inner 가 없으면 필터가 임베드만 비우고 다른 경기장 경주가 그대로 섞인다).
 */
async function formation(body: UnionStatsBody) {
  const year = parseYear(body.year ?? new Date().getFullYear());
  if (year === null) {
    return NextResponse.json(
      { error: "연도가 올바르지 않습니다" },
      { status: 400 },
    );
  }

  const sb = createAdminClient();
  const [affiliation, changes, availableYears, races] = await Promise.all([
    loadAffiliation(sb),
    loadUnionChanges(), // 실패하면 던진다 — 과거 경주를 지금 소속으로 잘못 세지 않는다
    formationYears(sb),
    fetchAllRows<FormationRaceRow>(
      sb
        .from("decision_card_races")
        .select(
          "id, race_no, race_type, decision_card_pages!inner(date, round, day, venue, year), decision_card_entries(racer_id, is_absent)",
        )
        .eq("race_type", FORMATION_RACE_TYPE)
        .eq("decision_card_pages.venue", FORMATION_VENUE)
        .eq("decision_card_pages.year", year)
        .order("id", { ascending: true }),
      { orderedBy: "id" },
    ),
  ]);

  const campById = new Map<string, Camp>();
  for (const row of affiliation) {
    if (isCamp(row.camp)) campById.set(row.racer_id, row.camp);
  }
  // 소속이 바뀐 선수는 경주일의 진영으로 센다 (바뀌기 전 경주는 옛 진영)
  const campAt = (racerId: string, date: string): Camp | undefined => {
    const at = affiliationAt(changes, (c) => c.racer_id === racerId, date);
    if (!at) return campById.get(racerId);
    return isCamp(at.camp) ? at.camp : undefined;
  };

  interface Composition {
    key: string;
    c1: number;
    c2: number;
    unknown: number;
    size: number;
    races: number;
  }
  const compositions = new Map<string, Composition>();
  const unanimous: {
    date: string;
    round: number;
    day: number;
    raceNo: number;
    key: string;
  }[] = [];

  let seatsC2 = 0;
  let seatsKnown = 0;
  let seatsC2Excl = 0;
  let seatsKnownExcl = 0;
  let unknownSeats = 0;
  let noPageRaces = 0;
  let dateFrom: string | null = null;
  let dateTo: string | null = null;

  for (const race of races) {
    const page = Array.isArray(race.decision_card_pages)
      ? race.decision_card_pages[0]
      : race.decision_card_pages;
    // !inner 라 정상이면 항상 있다. 혹시 없으면 버리지 않고 세어서 드러낸다.
    if (!page) {
      noPageRaces += 1;
      continue;
    }
    if (!dateFrom || page.date < dateFrom) dateFrom = page.date;
    if (!dateTo || page.date > dateTo) dateTo = page.date;

    let c1 = 0;
    let c2 = 0;
    let unknown = 0;
    for (const e of race.decision_card_entries ?? []) {
      if (e.is_absent === true) continue;
      const camp = e.racer_id ? campAt(e.racer_id, page.date) : undefined;
      if (camp === "1") c1 += 1;
      else if (camp === "2") c2 += 1;
      else unknown += 1;
    }

    const size = c1 + c2 + unknown;
    const key = unknown > 0 ? `${c1}:${c2}+미상${unknown}` : `${c1}:${c2}`;
    const comp = compositions.get(key) ?? { key, c1, c2, unknown, size, races: 0 };
    comp.races += 1;
    compositions.set(key, comp);

    seatsC2 += c2;
    seatsKnown += c1 + c2;
    unknownSeats += unknown;

    const isUnanimous = unknown === 0 && size === 7 && (c1 === 0 || c2 === 0);
    if (isUnanimous) {
      unanimous.push({
        date: page.date,
        round: page.round,
        day: page.day,
        raceNo: race.race_no,
        key,
      });
    } else {
      seatsC2Excl += c2;
      seatsKnownExcl += c1 + c2;
    }
  }

  unanimous.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.raceNo - b.raceNo,
  );

  return NextResponse.json({
    year,
    venue: FORMATION_VENUE,
    raceType: FORMATION_RACE_TYPE,
    availableYears,
    raceCount: races.length - noPageRaces,
    noPageRaces,
    dateFrom,
    dateTo,
    compositions: [...compositions.values()],
    seats: {
      all: { c2: seatsC2, known: seatsKnown },
      excludingUnanimous: { c2: seatsC2Excl, known: seatsKnownExcl },
    },
    unknownSeats,
    unanimous,
  });
}

/** 탭③④ — 선수별 분류 전체. updated_at 은 화면에 필요 없어 뺀다. */
async function racers() {
  const sb = createAdminClient();
  const rows = await loadAffiliation(sb);
  return NextResponse.json({ count: rows.length, racers: rows });
}
