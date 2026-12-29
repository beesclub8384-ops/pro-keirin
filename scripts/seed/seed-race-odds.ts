/**
 * race_odds 시딩 (src/data/race-data.json → Supabase)
 *
 * ⚠️ 이 스크립트는 **광명 전용**이다. race-data.json 은 fetch-race-data.ts 가 광명만 걸러 만든다.
 *
 * 사용법:
 *   npx tsx scripts/seed/seed-race-odds.ts --dry-run   ← 쓰지 않고 계획만 출력
 *   npx tsx scripts/seed/seed-race-odds.ts
 *
 * ──────────────────────────────────────────────────────────────────────────
 * 2026-12-17 광명 한정·id 정렬 추가 (같은 날짜·경주번호의 창원/부산 race_id 에 붙던 위험 제거)
 * 2026-12-29 무음 실패 제거 — 아래 문제를 고쳤다
 *
 * 이전 문제:
 *   - 조회·upsert 에러가 나도 console.error 만 하고 계속 진행했고 종료코드도 0 이었다.
 *     배당이 저장되지 않아도 워크플로가 "성공"으로 표시돼 실패 알림이 오지 않았다 (무음 실패).
 *   - ignoreDuplicates 라서, 처음 넣을 때 races 가 아직 없어 race_id=null 로 들어간 행은
 *     나중에 races 가 생겨도 영영 연결되지 않았다.
 *
 * 그래서 지금은:
 *   1) 광명 race_id 만 조회한다 (.eq("venue", VENUE)). 다른 구장 race_id 가 맵에 없으면
 *      잘못 붙는 일이 구조적으로 불가능하다. 맵 키에도 venue 를 넣는다.
 *   2) 고유키로 정렬한다 (.order("id")).
 *   3) 에러가 나면 중단한다 (종료코드 1). 워크플로가 실패로 표시된다.
 *   4) 기존 행은 그대로 둔다 (ignoreDuplicates 유지). 새 날짜만 추가된다.
 *   5) race_id 가 비어 있는 기존 행 중 이제 광명 경주를 찾을 수 있는 행만 race_id 를 채운다.
 *      이미 race_id 가 있는 행은 건드리지 않는다.
 *   6) --dry-run 으로 쓰기 없이 몇 건이 추가·연결될지만 출력한다.
 * ──────────────────────────────────────────────────────────────────────────
 */
import { config } from "dotenv";
config({ path: ".env.local" });
import { createClient } from "@supabase/supabase-js";
import fs from "fs";
import path from "path";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const DATA_DIR = path.join(process.cwd(), "src", "data");
const BATCH_SIZE = 500;
const PAGE_SIZE = 1000;

/** 이 스크립트가 다루는 구장. race-data.json 은 광명 데이터만 담는다 */
const VENUE = "광명";

/** 중단 사유를 던진다 (process.exit 대신 — seed-races.ts 의 설명 참고) */
class SeedError extends Error {}
function fail(msg: string): never {
  throw new SeedError(msg);
}

/**
 * Paginated fetch to bypass PostgREST 1000-row limit.
 * ⚠️ 정렬은 호출자가 고유키로 .order() 를 걸어야 한다 (CLAUDE.md 규칙 3).
 */
async function fetchAllRows<T = Record<string, unknown>>(
  query: { range: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> }
): Promise<T[]> {
  let all: T[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await query.range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    all = all.concat(data);
    if (data.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return all;
}

function raceKey(date: string, raceNo: number): string {
  return `${VENUE}|${date}|${raceNo}`;
}

type RaceRow = { id: number; date: string; race_no: number };
type OddsKeyRow = { id: number; date: string; race_no: number; race_id: number | null };

async function seedRaceOdds() {
  const dryRun = process.argv.slice(2).includes("--dry-run");
  if (dryRun) console.log("[dry-run] DB 에 쓰지 않고 계획만 출력합니다.\n");

  const filePath = path.join(DATA_DIR, "race-data.json");
  console.log("Loading race-data.json...");
  const data = JSON.parse(fs.readFileSync(filePath, "utf-8")) as Array<{
    id: number;
    date: string;
    venue: string;
    gradeGroup: string;
    raceNo: number;
    odds: Record<string, number>;
  }>;

  console.log(`Loaded ${data.length} race odds records.`);

  // 광명 외 데이터가 섞여 있으면 race_odds UNIQUE(date, race_no) 가 구장을 구분하지 못하므로 중단
  const otherVenue = data.filter((r) => (r.venue || "").trim() !== VENUE);
  if (otherVenue.length > 0) {
    fail(`race-data.json 에 ${VENUE} 외 구장 ${otherVenue.length}건이 있습니다 (예: ${otherVenue[0].venue} ${otherVenue[0].date}). 중단합니다.`);
  }

  // 광명 races 만 조회해 race_id 맵을 만든다
  const years = [...new Set(data.map((r) => parseInt(r.date.substring(0, 4), 10)))].sort((a, b) => a - b);
  const raceIdMap = new Map<string, number>();

  for (const year of years) {
    let races: RaceRow[];
    try {
      races = await fetchAllRows<RaceRow>(
        supabase
          .from("races")
          .select("id, date, race_no")
          .eq("year", year)
          .eq("venue", VENUE)
          .order("id", { ascending: true })
      );
    } catch (e) {
      fail(`${year}년 ${VENUE} races 조회 실패: ${(e as Error).message}`);
    }
    for (const r of races) {
      const key = raceKey(r.date, r.race_no);
      const prev = raceIdMap.get(key);
      if (prev !== undefined && prev !== r.id) {
        fail(`${VENUE} races 에 같은 날짜·경주번호가 두 번 있습니다: ${r.date} ${r.race_no}경주. 중단합니다.`);
      }
      raceIdMap.set(key, r.id);
    }
  }

  console.log(`Mapped ${raceIdMap.size} ${VENUE} races for linking.`);

  const rows = data.map((r) => ({
    race_id: raceIdMap.get(raceKey(r.date, r.raceNo)) ?? null,
    date: r.date,
    race_no: r.raceNo,
    venue: VENUE,
    grade_group: r.gradeGroup || null,
    odds_win: r.odds?.["단승"] ?? null,
    odds_place_1st: r.odds?.["연승1착"] ?? null,
    odds_place_2nd: r.odds?.["연승2착"] ?? null,
    odds_exacta: r.odds?.["쌍승"] ?? null,
    odds_quinella: r.odds?.["복승"] ?? null,
    odds_trio: r.odds?.["삼복승"] ?? null,
    odds_trifecta: r.odds?.["삼쌍승"] ?? null,
    odds_duet: r.odds?.["쌍복승"] ?? null,
  }));

  // 지금 DB 에 있는 race_odds 키 (몇 건이 새로 들어갈지 보여주기 위해)
  let existing: OddsKeyRow[];
  try {
    existing = await fetchAllRows<OddsKeyRow>(
      supabase.from("race_odds").select("id, date, race_no, race_id").order("id", { ascending: true })
    );
  } catch (e) {
    fail(`race_odds 조회 실패: ${(e as Error).message}`);
  }
  const existingKeys = new Set(existing.map((r) => `${r.date}|${r.race_no}`));
  const newRows = rows.filter((r) => !existingKeys.has(`${r.date}|${r.race_no}`));
  const newDates = newRows.map((r) => r.date).sort();
  console.log(
    `새로 추가할 행: ${newRows.length}건` +
      (newRows.length > 0
        ? ` (${newDates[0]} ~ ${newDates[newDates.length - 1]}), 그중 race_id 없음 ${newRows.filter((r) => r.race_id === null).length}건`
        : "")
  );

  // race_id 가 비어 있는 기존 행 중 이제 연결할 수 있는 것
  const toLink = existing
    .filter((r) => r.race_id === null)
    .map((r) => ({ id: r.id, race_id: raceIdMap.get(raceKey(r.date, r.race_no)) ?? null }))
    .filter((r): r is { id: number; race_id: number } => r.race_id !== null);
  console.log(`race_id 를 새로 채울 기존 행: ${toLink.length}건`);

  if (dryRun) {
    console.log("\n[dry-run] 쓰기 없이 종료합니다.");
    return;
  }

  // 1) 새 행 추가 — 기존 행은 건드리지 않는다
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const { error } = await supabase
      .from("race_odds")
      .upsert(batch, { onConflict: "date,race_no", ignoreDuplicates: true });
    if (error) {
      fail(`race_odds upsert 실패 (batch ${i}): ${error.message}`);
    }
    if (i % 5000 === 0) {
      console.log(`  Processed ${i}/${rows.length} odds...`);
    }
  }

  // 2) race_id 가 비어 있던 행만 연결 (race_id IS NULL 조건을 다시 걸어 다른 행은 절대 바꾸지 않는다)
  for (const r of toLink) {
    const { error } = await supabase
      .from("race_odds")
      .update({ race_id: r.race_id })
      .eq("id", r.id)
      .is("race_id", null);
    if (error) {
      fail(`race_odds race_id 연결 실패 (id ${r.id}): ${error.message}`);
    }
  }

  console.log(`Done seeding race_odds. (추가 ${newRows.length}건, race_id 연결 ${toLink.length}건)`);
}

seedRaceOdds().catch((e) => {
  if (e instanceof SeedError) {
    console.error(`ERROR: ${e.message}`);
  } else {
    console.error("치명적 에러:", e instanceof Error ? e.message : e);
  }
  process.exitCode = 1;
});
