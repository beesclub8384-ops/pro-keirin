// ============================================================
// 경주결과 상세 데이터 수집 스크립트 (전체 연도, 중단 재개 지원)
// 사용법: npm run fetch-race-detail
//         npm run fetch-race-detail -- --date 2026-03-07
//         npm run fetch-race-detail -- --date today
// kcycle.or.kr HTML 스크래핑
// 환경(날씨/풍향/풍속), 선수별(착차/주행시간/승부수), 위반 데이터
// ============================================================

import { config } from "dotenv";
config({ path: ".env.local" });

import * as fs from "fs";
import * as path from "path";
import { createClient } from "@supabase/supabase-js";

// --- CLI: --date 옵션 파싱 ---
function parseDateArg(): string | null {
  const idx = process.argv.indexOf("--date");
  if (idx === -1) return null;
  const val = process.argv[idx + 1];
  if (!val) { console.error("ERROR: --date 값이 필요합니다 (YYYY-MM-DD, today 또는 yesterday)"); process.exit(1); }
  if (val === "today" || val === "yesterday") {
    const offsetDays = val === "yesterday" ? 1 : 0;
    const kst = new Date(Date.now() + 9 * 3600 * 1000 - offsetDays * 24 * 3600 * 1000);
    return kst.toISOString().slice(0, 10);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) { console.error("ERROR: 날짜 형식이 잘못됨:", val); process.exit(1); }
  return val;
}

const TARGET_DATE = parseDateArg();

// --- 타입 ---
interface RaceEnvironment {
  time: string;        // 경주 시간 (12:54)
  weather: string;     // 날씨
  windDir: string;     // 풍향
  windSpeed: string;   // 풍속
  temp: string;        // 기온 (17℃)
  humidity: string;    // 습도 (35%)
  rainfall: string;    // 우량
  record200m: string;  // 200M (12"16)
  lastLap: string;     // 최종주회 (19"97)
}

interface RacerResult {
  backNo: number;      // 등번호
  name: string;        // 선수명
  rank: number;        // 순위
  gap: string;         // 착차 (-, 1/2B, 9B 등)
  raceTime: string;    // 주행시간 (2:31:6220)
  tactic: string;      // 승부수 (선행, 마크, 추입 등)
  disqualified: string; // 실격
  warning: string;     // 경고
  caution: string;     // 주의
  withdrawal: string;  // 기권구분
  finish: string;      // 골인구분
  record200m: string;  // 200M 기록
  speed200m: number;   // 200M 평균시속
}

interface Violation {
  backNo: number;
  name: string;
  timing: string;      // 위반시기
  location: string;    // 위반장소
  article: string;     // 저촉조
  paragraph: string;   // 저촉항
  clause: string;      // 저촉호
  judgment: string;    // 판정구분
  description: string; // 심판판정내용 (경주규칙/상황 설명)
}

interface RaceDetail {
  year: number;
  round: number;       // 회차 (kcycle)
  day: number;         // 일차
  raceNo: number;      // 경주번호
  date: string;        // YYYY-MM-DD (entry data에서)
  environment: RaceEnvironment;
  results: RacerResult[];
  violations: Violation[];
}

interface YearRaceDetail {
  year: number;
  totalRaces: number;
  races: RaceDetail[];
}

// --- 설정 ---
const START_YEAR = 2003;
const END_YEAR = 2026;
const YEARS = Array.from({ length: END_YEAR - START_YEAR + 1 }, (_, i) => START_YEAR + i);

const DELAY_MS = 500;
const MAX_RETRIES = 3;
const YEARLY_DIR = path.join(__dirname, "..", "src", "data", "yearly-race-detail");
const ENTRY_DIR = path.join(__dirname, "..", "src", "data", "yearly-entry");

// --- 유틸 ---
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

// --- Entry 데이터에서 경주 목록 추출 ---
interface RaceTarget {
  round: number;  // week from entry = kcycle round
  day: number;
  raceNo: number;
  date: string;
}

function loadRaceTargets(year: number, filterDate?: string | null): RaceTarget[] {
  const entryPath = path.join(ENTRY_DIR, `${year}.json`);
  if (!fs.existsSync(entryPath)) {
    console.log(`  WARNING: ${entryPath} 없음`);
    return [];
  }

  const entries = JSON.parse(fs.readFileSync(entryPath, "utf-8"));
  const seen = new Map<string, RaceTarget>();

  for (const e of entries) {
    if (filterDate && e.date !== filterDate) continue;
    const key = `${e.week}-${e.day}-${e.raceNo}`;
    if (!seen.has(key)) {
      seen.set(key, {
        round: e.week,
        day: e.day,
        raceNo: e.raceNo,
        date: e.date,
      });
    }
  }

  const targets = [...seen.values()];
  targets.sort((a, b) =>
    a.round - b.round || a.day - b.day || a.raceNo - b.raceNo
  );

  return targets;
}

// --- HTML 파싱 ---
function parseRaceDetail(html: string, year: number, round: number, dayNum: number, raceNo: number, date: string): RaceDetail | null {
  // 환경 데이터 파싱
  const envMatch = html.match(
    /시간[\s\S]*?날씨[\s\S]*?풍향[\s\S]*?풍속[\s\S]*?기온[\s\S]*?습도[\s\S]*?우량[\s\S]*?200M[\s\S]*?최종주회([\s\S]{0,800})/
  );

  let environment: RaceEnvironment = {
    time: "", weather: "", windDir: "", windSpeed: "",
    temp: "", humidity: "", rainfall: "", record200m: "", lastLap: "",
  };

  if (envMatch) {
    const cells = [...envMatch[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)]
      .map(m => decodeHtmlEntities(m[1].replace(/<[^>]*>/g, "").trim()));

    if (cells.length >= 9) {
      environment = {
        time: cells[0],
        weather: cells[1],
        windDir: cells[2],
        windSpeed: cells[3],
        temp: cells[4],
        humidity: cells[5],
        rainfall: cells[6],
        record200m: cells[7],
        lastLap: cells[8],
      };
    }
  }

  // 선수 결과 파싱 - 선수명 헤더 이후 tbody 찾기
  const results: RacerResult[] = [];
  const racerIdx = html.indexOf("선수명");
  if (racerIdx > -1) {
    const afterRacer = html.substring(racerIdx);
    const tbodyMatch = afterRacer.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/);
    if (tbodyMatch) {
      const trs = [...tbodyMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)];
      for (const tr of trs) {
        const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)]
          .map(m => decodeHtmlEntities(m[1].replace(/<[^>]*>/g, "").trim()).replace(/\s+/g, " "));

        if (cells.length < 12) continue;

        // Cell 0: "1 김영석" or "1\n김영석"
        const nameCell = cells[0];
        const nameMatch = nameCell.match(/^(\d+)\s+(.+)/);
        if (!nameMatch) continue;

        results.push({
          backNo: parseInt(nameMatch[1]),
          name: nameMatch[2].trim(),
          rank: parseInt(cells[1]) || 0,
          gap: cells[2] || "-",
          raceTime: cells[3] || "",
          tactic: cells[4] || "",
          disqualified: cells[5] || "-",
          warning: cells[6] || "-",
          caution: cells[7] || "-",
          withdrawal: cells[8] || "-",
          finish: cells[9] || "-",
          record200m: cells[10] || "",
          speed200m: parseFloat(cells[11]) || 0,
        });
      }
    }
  }

  // 위반 데이터 파싱 — 심판판정내용 섹션의 모든 <tbody>를 순회
  // kcycle은 선수마다 별도 <table>/<tbody>를 사용
  const violations: Violation[] = [];
  const judgmentIdx = html.indexOf("심판판정내용");
  const searchFrom = judgmentIdx > -1 ? judgmentIdx : html.indexOf("위반시기");
  if (searchFrom > -1) {
    const afterJudgment = html.substring(searchFrom);
    // 배당률 섹션 이전까지만 탐색 (심판판정 영역 한정)
    const endIdx = afterJudgment.indexOf("배당률");
    const section = endIdx > -1 ? afterJudgment.substring(0, endIdx) : afterJudgment;
    const allTbodies = [...section.matchAll(/<tbody[^>]*>([\s\S]*?)<\/tbody>/g)];
    for (const tbodyMatch of allTbodies) {
      const trs = [...tbodyMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)];
      // 첫 번째 tr: 위반 데이터 (7셀), 두 번째 tr: 경주규칙/상황 설명
      let pendingViolation: Violation | null = null;
      for (const tr of trs) {
        const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)]
          .map(m => decodeHtmlEntities(m[1].replace(/<[^>]*>/g, "").trim()).replace(/\s+/g, " "));

        if (cells.length >= 7) {
          // Cell 0: "6 허남열" 또는 "1 김희준"
          const vNameMatch = cells[0].match(/^(\d+)\s+(.+)/);
          if (!vNameMatch) continue;

          if (pendingViolation) {
            violations.push(pendingViolation);
          }

          pendingViolation = {
            backNo: parseInt(vNameMatch[1]),
            name: vNameMatch[2].trim(),
            timing: cells[1] || "",
            location: cells[2] || "",
            article: cells[3] || "",
            paragraph: cells[4] || "",
            clause: cells[5] || "",
            judgment: cells[6] || "",
            description: "",
          };
        } else if (pendingViolation && cells.length >= 2) {
          // 경주규칙/상황 행: cells[0]="경주규칙" or "상황", cells[1]=설명
          const desc = cells[1] || "";
          pendingViolation.description = desc;
          violations.push(pendingViolation);
          pendingViolation = null;
        }
      }
      if (pendingViolation) {
        violations.push(pendingViolation);
        pendingViolation = null;
      }
    }
  }

  // 데이터가 아예 없으면 null (해당 경주가 없는 경우)
  if (results.length === 0 && !envMatch) return null;

  return {
    year,
    round,
    day: dayNum,
    raceNo,
    date,
    environment,
    results,
    violations,
  };
}

// --- kcycle 응답 검증 ---
// kcycle 은 없는/미게시 회차를 요청하면 404 대신 가장 최근 경주 데이터를 돌려준다.
// (실측: /2026/99/4/001/01 요청 → "43회 3일차 / 2026년 11월 01일" 페이지 반환)
// 각 경주 상세 페이지 상단의 "N회 N일차" 와 "YYYY년 MM월 DD일" 을 파싱해 요청값과 대조한다.
function verifyPageRoundDay(
  html: string, round: number, day: number, date: string
): { ok: boolean; actual: string } {
  const text = html.replace(/<[^>]*>/g, " ");
  const rd = text.match(/(\d+)\s*회\s*(\d+)\s*일차/);
  const dt = text.match(/(\d{4})년\s*(\d{1,2})월\s*(\d{1,2})일/);
  if (!rd || !dt) return { ok: false, actual: "회차/일차/날짜 표기 없음" };
  const actualDate = `${dt[1]}-${dt[2].padStart(2, "0")}-${dt[3].padStart(2, "0")}`;
  const actual = `${rd[1]}회 ${rd[2]}일차 ${actualDate}`;
  const ok =
    parseInt(rd[1], 10) === Number(round) &&
    parseInt(rd[2], 10) === Number(day) &&
    actualDate === date;
  return { ok, actual };
}

// --- Fetch ---
async function fetchRaceDetailPage(year: number, round: number, day: number, raceNo: number): Promise<string> {
  const paddedRaceNo = String(raceNo).padStart(2, "0");
  const url = `https://www.kcycle.or.kr/race/result/general/${year}/${round}/${day}/001/${paddedRaceNo}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

// --- Checkpoint ---
function getCheckpointPath(year: number): string {
  return path.join(YEARLY_DIR, `${year}.json`);
}

function getProgressPath(year: number): string {
  return path.join(YEARLY_DIR, `${year}.progress.json`);
}

function isYearDone(year: number): boolean {
  const cp = getCheckpointPath(year);
  const prog = getProgressPath(year);
  // 완료 파일이 있고, progress 파일이 없으면 완료
  return fs.existsSync(cp) && !fs.existsSync(prog);
}

function saveCheckpoint(year: number, data: YearRaceDetail): void {
  fs.writeFileSync(getCheckpointPath(year), JSON.stringify(data, null, 2), "utf-8");
}

function loadCheckpoint(year: number): YearRaceDetail | null {
  const p = getCheckpointPath(year);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

// Progress: 수집 중간 상태 저장 (마지막으로 처리한 인덱스)
function saveProgress(year: number, lastIdx: number, races: RaceDetail[]): void {
  fs.writeFileSync(
    getProgressPath(year),
    JSON.stringify({ lastIdx, racesCount: races.length }),
    "utf-8"
  );
  // 중간 결과도 checkpoint에 저장
  saveCheckpoint(year, { year, totalRaces: races.length, races });
}

function loadProgress(year: number): { lastIdx: number } | null {
  const p = getProgressPath(year);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf-8"));
}

function clearProgress(year: number): void {
  const p = getProgressPath(year);
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

// 재시도까지 모두 실패한 경주 수 (접속 오류 등). --date 모드에서 0보다 크면 실패(exit 1)로 끝낸다.
let fetchErrorCount = 0;

// --- 단일 연도 수집 ---
async function fetchYear(year: number, filterDate?: string | null, preloadedTargets?: RaceTarget[]): Promise<YearRaceDetail> {
  const targets = preloadedTargets || loadRaceTargets(year, filterDate);
  if (targets.length === 0) {
    console.log(`  ${year}년: entry 데이터 없음`);
    return { year, totalRaces: 0, races: [] };
  }

  console.log(`  총 ${targets.length}개 경주 대상`);

  // 이전 진행 상태 확인
  let startIdx = 0;
  let races: RaceDetail[] = [];

  const progress = loadProgress(year);
  if (progress) {
    startIdx = progress.lastIdx + 1;
    const existing = loadCheckpoint(year);
    if (existing) {
      races = existing.races;
    }
    console.log(`  이전 진행 재개: ${startIdx}/${targets.length} (수집됨: ${races.length}건)`);
  }

  let failCount = 0;
  let mismatchCount = 0;

  for (let i = startIdx; i < targets.length; i++) {
    const target = targets[i];
    let success = false;

    for (let attempt = 0; attempt < MAX_RETRIES && !success; attempt++) {
      try {
        const html = await fetchRaceDetailPage(year, target.round, target.day, target.raceNo);
        success = true;
        failCount = 0;

        // 회차/일차/날짜 불일치 시 저장하지 않고 스킵 (엉뚱한 회차 데이터 저장 방지)
        const check = verifyPageRoundDay(html, target.round, target.day, target.date);
        if (!check.ok) {
          mismatchCount++;
          console.log(
            `  검증 불일치 스킵 ${target.round}회${target.day}일 ${target.raceNo}R` +
            ` (요청 ${target.date} / 응답 ${check.actual})`
          );
        } else {
          const detail = parseRaceDetail(html, year, target.round, target.day, target.raceNo, target.date);
          if (detail) {
            races.push(detail);
          }
        }

        // 진행 상태 로그
        if ((i + 1) % 50 === 0 || i === targets.length - 1) {
          console.log(`  ${i + 1}/${targets.length}: 수집 ${races.length}건`);
          saveProgress(year, i, races);
        }

        await delay(DELAY_MS);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt < MAX_RETRIES - 1) {
          console.log(`  재시도 ${attempt + 1}/${MAX_RETRIES} (${target.round}회${target.day}일 ${target.raceNo}R): ${msg}`);
          await delay((attempt + 1) * 3000);
        } else {
          console.error(`  ERROR ${target.round}회${target.day}일 ${target.raceNo}R: ${msg}`);
          failCount++;
          fetchErrorCount++;
          // 연속 10회 실패 시 중단
          if (failCount >= 10) {
            console.error(`  연속 ${failCount}회 실패, ${year}년 중단`);
            saveProgress(year, i, races);
            return { year, totalRaces: races.length, races };
          }
        }
      }
    }
  }

  if (mismatchCount > 0) {
    console.log(`  ⚠️ 회차/일차/날짜 검증 불일치로 스킵: ${mismatchCount}건`);
  }

  return { year, totalRaces: races.length, races };
}

// --- Supabase 직접 upsert (--date 모드용) ---
const BATCH_SIZE = 500;

async function seedToSupabase(races: RaceDetail[]): Promise<void> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) {
    console.error("ERROR: Supabase 환경변수 없음");
    process.exit(1);
  }
  const supabase = createClient(supabaseUrl, supabaseKey);

  // 1) races 테이블 upsert
  const raceRows = races.map((r) => ({
    year: r.year,
    round: r.round,
    day: r.day,
    race_no: r.raceNo,
    date: r.date,
    venue: '광명',
    env_time: r.environment?.time || null,
    env_weather: r.environment?.weather || null,
    env_wind_dir: r.environment?.windDir || null,
    env_wind_speed: r.environment?.windSpeed || null,
    env_temp: r.environment?.temp || null,
    env_humidity: r.environment?.humidity || null,
    env_rainfall: r.environment?.rainfall || null,
    env_record_200m: r.environment?.record200m || null,
    env_last_lap: r.environment?.lastLap || null,
  }));

  for (let i = 0; i < raceRows.length; i += BATCH_SIZE) {
    const batch = raceRows.slice(i, i + BATCH_SIZE);
    const { error } = await supabase
      .from("races")
      .upsert(batch, { onConflict: "year,round,day,race_no,venue" });
    if (error) {
      console.error(`  races upsert 에러 (batch ${i}):`, error.message);
    }
  }
  console.log(`  races upsert: ${raceRows.length}건`);

  // 2) race_id 조회
  const year = races[0].year;
  const round = races[0].round;
  const day = races[0].day;
  const { data: insertedRaces, error: fetchErr } = await supabase
    .from("races")
    .select("id, year, round, day, race_no")
    .eq("year", year)
    .eq("round", round)
    .eq("day", day)
    .eq("venue", '광명');

  if (fetchErr || !insertedRaces) {
    console.error("  race ID 조회 에러:", fetchErr?.message);
    return;
  }

  const raceIdMap = new Map<string, number>();
  for (const r of insertedRaces) {
    raceIdMap.set(`${r.year}|${r.round}|${r.day}|${r.race_no}`, r.id);
  }

  // 3) race_results 테이블 upsert
  const resultRows: Array<Record<string, unknown>> = [];
  for (const race of races) {
    const raceId = raceIdMap.get(`${race.year}|${race.round}|${race.day}|${race.raceNo}`);
    if (!raceId) continue;
    for (const res of race.results || []) {
      resultRows.push({
        race_id: raceId,
        back_no: res.backNo,
        name: res.name,
        rank: res.rank || null,
        gap: res.gap || null,
        race_time: res.raceTime || null,
        tactic: res.tactic || null,
        disqualified: res.disqualified || null,
        warning: res.warning || null,
        caution: res.caution || null,
        withdrawal: res.withdrawal || null,
        finish: res.finish || null,
        record_200m: res.record200m || null,
        speed_200m: res.speed200m || null,
      });
    }
  }

  for (let i = 0; i < resultRows.length; i += BATCH_SIZE) {
    const batch = resultRows.slice(i, i + BATCH_SIZE);
    const { error } = await supabase
      .from("race_results")
      .upsert(batch, { onConflict: "race_id,back_no" });
    if (error) {
      console.error(`  race_results upsert 에러 (batch ${i}):`, error.message);
    }
  }
  console.log(`  race_results upsert: ${resultRows.length}건`);

  // 4) violations 테이블 upsert (실격/경고만)
  const violationRows: Array<Record<string, unknown>> = [];
  for (const race of races) {
    const raceId = raceIdMap.get(`${race.year}|${race.round}|${race.day}|${race.raceNo}`);
    if (!raceId) continue;
    for (const v of race.violations || []) {
      if (v.judgment !== "실격" && v.judgment !== "경고" && v.judgment !== "주의") continue;
      violationRows.push({
        race_id: raceId,
        // 이 스크립트는 광명(kcycle)만 수집한다. 판정 API·RPC 가 venue 로 거르므로 비우면 집계에서 빠진다
        venue: "광명",
        back_no: v.backNo,
        name: v.name,
        violation_time: v.timing || "",
        violation_place: v.location || "",
        article: v.article || "",
        paragraph: v.paragraph || "",
        clause: v.clause || "",
        judgment: v.judgment || "",
        description: v.description || null,
      });
    }
  }

  if (violationRows.length > 0) {
    for (let i = 0; i < violationRows.length; i += BATCH_SIZE) {
      const batch = violationRows.slice(i, i + BATCH_SIZE);
      const { error } = await supabase
        .from("violations")
        .upsert(batch, { onConflict: "race_id,back_no,judgment,article,paragraph,clause,violation_time,violation_place", ignoreDuplicates: true });
      if (error) {
        console.error(`  violations upsert 에러 (batch ${i}):`, error.message);
      }
    }
  }
  console.log(`  violations upsert: ${violationRows.length}건`);
}

// --- 병합 ---
function mergeAll(): void {
  console.log("\n=== 전체 병합 ===");
  const all: RaceDetail[] = [];
  for (const year of YEARS) {
    const data = loadCheckpoint(year);
    if (data && data.totalRaces > 0) {
      all.push(...data.races);
      console.log(`  ${year}년: ${data.totalRaces}건`);
    }
  }

  all.sort((a, b) =>
    a.date.localeCompare(b.date) || a.raceNo - b.raceNo
  );

  const outPath = path.join(__dirname, "..", "src", "data", "race-detail-data.json");
  fs.writeFileSync(outPath, JSON.stringify(all, null, 2), "utf-8");
  console.log(`\n총 ${all.length}건 저장: ${outPath}`);
}

// --- 메인 ---
async function main() {
  if (!fs.existsSync(YEARLY_DIR)) {
    fs.mkdirSync(YEARLY_DIR, { recursive: true });
  }

  // --date 모드: 특정 날짜만 수집
  if (TARGET_DATE) {
    const year = parseInt(TARGET_DATE.slice(0, 4), 10);
    console.log(`경주결과 상세 수집 (단일 날짜): ${TARGET_DATE}`);

    // 이전 실행의 progress 파일 정리 (잘못된 resume 방지)
    clearProgress(year);

    // 1. 로컬 entry 파일에서 round/day 조회 시도
    const targets = loadRaceTargets(year, TARGET_DATE);

    // 2. 로컬에 없으면 Supabase decision_card_pages에서 조회
    if (targets.length === 0) {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

      if (supabaseUrl && supabaseKey) {
        console.log(`  로컬 entry 없음 → Supabase에서 round/day 조회`);
        const supabase = createClient(supabaseUrl, supabaseKey);
        // 주의: decision_card_pages 에는 날짜당 광명/창원/부산 3개장 행이 들어있다.
        // venue 필터 없이 .single() 을 쓰면 여러 행이 잡혀 에러가 나고, 그 결과
        // "해당 날짜에 경주 없음" 으로 조용히 넘어가 수집이 통째로 멈춘다.
        // (이 스크립트는 광명 전용 — URL 도 meetCd 001 고정)
        const { data: dcPage, error: dcError } = await supabase
          .from("decision_card_pages")
          .select("round, day")
          .eq("date", TARGET_DATE)
          .eq("venue", "광명")
          .order("id", { ascending: true })
          .limit(1)
          .maybeSingle();

        if (dcError) {
          console.error(`  decision_card_pages 조회 에러: ${dcError.message}`);
        } else if (!dcPage) {
          console.error(`  decision_card_pages 에 ${TARGET_DATE} 광명 행 없음`);
        }

        // 출주표가 없으면 race_schedule(광명 전용, venue 컬럼 없음)에서 회차/일차 조회.
        // 출주표 수집이 빠진 날(예: 월요일 4일차)에도 결과는 수집되도록 한다.
        // 회차/일차가 틀려도 아래 kcycle 페이지 검증에서 걸러진다.
        let roundDay: { round: number; day: number } | null = dcPage ?? null;
        if (!roundDay) {
          const { data: schedRow, error: schedError } = await supabase
            .from("race_schedule")
            .select("round, day")
            .eq("date", TARGET_DATE)
            .order("round", { ascending: true })
            .order("day", { ascending: true })
            .limit(1)
            .maybeSingle();
          if (schedError) {
            console.error(`  race_schedule 조회 에러: ${schedError.message}`);
          } else if (schedRow) {
            console.log(`  race_schedule 에서 회차/일차 사용 (출주표 없음)`);
            roundDay = schedRow;
          }
        }

        if (roundDay) {
          const { round, day: dayNum } = roundDay;
          console.log(`  ${year}년 ${round}회차 ${dayNum}일차`);

          // kcycle 요약 페이지에서 경주 수 파악
          let totalRaces = 16;
          try {
            const summaryUrl = `https://www.kcycle.or.kr/race/result/general/popup/txt/${year}/${round}/${dayNum}`;
            const summaryRes = await fetch(summaryUrl);
            if (summaryRes.ok) {
              const summaryHtml = await summaryRes.text();
              const matches = summaryHtml.match(/(광명)\s+(\d+)\s*경주/g);
              if (matches && matches.length > 0) totalRaces = matches.length;
            }
          } catch { /* 실패 시 기본 16 */ }
          console.log(`  경주 수: ${totalRaces}`);

          for (let raceNo = 1; raceNo <= totalRaces; raceNo++) {
            targets.push({ round, day: dayNum, raceNo, date: TARGET_DATE });
          }
        }
      }
    }

    if (targets.length === 0) {
      console.log(`  ${TARGET_DATE}: 해당 날짜에 경주 없음 (entry/Supabase 데이터 미존재)`);
      return;
    }
    console.log(`  ${targets.length}개 경주 대상\n`);

    const newData = await fetchYear(year, TARGET_DATE, targets);
    console.log(`\n  ${TARGET_DATE}: ${newData.totalRaces}건 수집`);

    // Supabase에 직접 upsert (로컬 JSON 저장 없음)
    if (newData.races.length > 0) {
      console.log("\n  Supabase 직접 저장...");
      await seedToSupabase(newData.races);
    }

    // --date 모드에서도 progress 파일 정리 (다음 실행 시 잘못된 resume 방지)
    clearProgress(year);

    // 조용한 누락 방지: 지난 날짜(전날 재수집 포함)는 경주가 다 끝났으므로 결과가 전부 있어야 정상.
    // 덜 들어오면 실패(exit 1)로 끝내 GitHub 실패 알림이 오게 한다.
    // (오늘 날짜는 경주 진행 중이라 덜 들어오는 게 정상이므로 제외)
    const todayKst = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    if (TARGET_DATE < todayKst && newData.totalRaces < targets.length) {
      const errNote = fetchErrorCount > 0 ? ` (접속 오류 ${fetchErrorCount}건)` : "";
      console.error(`\n❌ ${TARGET_DATE} 광명 경주결과 누락: ${targets.length}경주 중 ${newData.totalRaces}경주만 수집됨${errNote}`);
      process.exitCode = 1;
      return;
    }

    console.log("\n=== 단일 날짜 수집 완료 ===");
    return;
  }

  // 전체 모드
  console.log("경주결과 상세 데이터 수집 시작...");
  console.log(`수집 범위: ${START_YEAR}~${END_YEAR}년, 대상: 광명\n`);

  const doneYears = YEARS.filter(isYearDone);
  const todoYears = YEARS.filter((y) => !isYearDone(y));

  if (doneYears.length > 0) {
    console.log(`수집 완료 (${doneYears.length}개): ${doneYears.join(", ")}`);
    console.log(`남은 연도 (${todoYears.length}개): ${todoYears.join(", ")}\n`);
  }

  for (const year of todoYears) {
    console.log(`=== ${year}년 ===`);
    const data = await fetchYear(year);
    saveCheckpoint(year, data);
    clearProgress(year);
    console.log(`  ${year}년 완료: ${data.totalRaces}건\n`);
    await delay(DELAY_MS);
  }

  mergeAll();
  console.log("\n=== 경주결과 상세 수집 완료 ===");
}

main().catch((err) => {
  console.error("치명적 에러:", err);
  process.exit(1);
});
