import { NextRequest, NextResponse } from "next/server";
import { getSupabase, fetchAllRows } from "@/lib/supabase";
import { transformRaceWithResults } from "@/lib/db-transformers";
import { nameKey, nameVariants } from "@/lib/racer-names";
import { loadUnionChangesSafe, unionTypeAt } from "@/lib/union-changes";

// 동적 라우트(searchParams 의존)라 revalidate 무효 → 응답 Cache-Control 헤더로 캐싱
// 연도/회차 목록: 1시간 / 경주 상세: 5분
const CACHE_LIST = "public, s-maxage=3600, stale-while-revalidate=86400";
const CACHE_DETAIL = "public, s-maxage=300, stale-while-revalidate=3600";

export async function GET(request: NextRequest) {
  try {
    const supabase = getSupabase();
    const sp = request.nextUrl.searchParams;
    const year = sp.get("year");
    const round = sp.get("round");
    const day = sp.get("day");
    const venue = sp.get("venue") || "광명";

    if (!year) {
      // 선택한 경기장(venue)에 데이터가 있는 연도만 반환
      // 연도별 count 24회 → 서버측 DISTINCT RPC 단일 호출 (idx_races_year_venue)
      const { data: yearRows, error: yearErr } = await supabase.rpc(
        "race_years_by_venue",
        { p_venue: venue }
      );
      if (yearErr) {
        return NextResponse.json({ error: yearErr.message }, { status: 500 });
      }
      const years = (yearRows as Array<{ year: number }> | null)?.map(
        (r) => r.year
      ) ?? [];
      return NextResponse.json(
        { years },
        { headers: { "Cache-Control": CACHE_LIST } },
      );
    }

    const yearNum = parseInt(year, 10);

    if (!round) {
      // Paginate to get ALL races for this year (can exceed 1000)
      const races = await fetchAllRows(
        // 고유키 정렬 필수 — 없으면 페이지 경계에서 행이 중복·누락된다 (CLAUDE.md 규칙 3)
        supabase
          .from("races")
          .select("round, day")
          .eq("year", yearNum)
          .eq("venue", venue)
          .order("id", { ascending: true }),
        { orderedBy: "id" },
      );

      const totalRaces = races.length;
      const roundDayMap = new Map<string, Set<number>>();
      for (const race of races) {
        const r = race as { round: string; day: number };
        if (!roundDayMap.has(r.round)) roundDayMap.set(r.round, new Set());
        roundDayMap.get(r.round)!.add(r.day);
      }

      const rounds = Array.from(roundDayMap.entries())
        // round 는 text 컬럼 (예: "18A" 보강회차) — 숫자 인식 텍스트 정렬
        .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
        .map(([r, days]) => ({
          round: r,
          days: Array.from(days).sort((a, b) => a - b),
        }));

      return NextResponse.json(
        { year: yearNum, totalRaces, rounds },
        { headers: { "Cache-Control": CACHE_LIST } },
      );
    }

    const dayNum = day ? parseInt(day, 10) : null;

    // Fetch races (per round+day, max ~50 rows)
    // round 는 text 컬럼 → 문자열 그대로 필터 ("18A" 등 보강회차 대응)
    let raceQuery = supabase
      .from("races")
      .select("*")
      .eq("year", yearNum)
      .eq("round", round)
      .eq("venue", venue)
      .order("race_no", { ascending: true });

    if (dayNum) {
      raceQuery = raceQuery.eq("day", dayNum);
    }

    const { data: raceRows, error: raceErr } = await raceQuery;
    if (raceErr || !raceRows) return NextResponse.json({ error: raceErr?.message || "Data not found" }, { status: 404 });

    if (raceRows.length === 0) {
      return NextResponse.json(
        { year: yearNum, round, day: dayNum, races: [] },
        { headers: { "Cache-Control": CACHE_DETAIL } },
      );
    }

    const raceIds = raceRows.map((r) => r.id);

    // race_id 청크 (URI 길이 제한 회피)
    const idChunks: number[][] = [];
    for (let i = 0; i < raceIds.length; i += 200) {
      idChunks.push(raceIds.slice(i, i + 200));
    }

    // race_results + race_odds 를 병렬 조회 (기존: 순차 await 2중 루프)
    const [resultChunks, oddsChunks] = await Promise.all([
      Promise.all(
        idChunks.map((chunk) =>
          supabase
            .from("race_results")
            .select("*")
            .in("race_id", chunk)
            .order("back_no", { ascending: true })
        )
      ),
      Promise.all(
        idChunks.map((chunk) =>
          supabase.from("race_odds").select("*").in("race_id", chunk)
        )
      ),
    ]);

    const resultRows: Record<string, unknown>[] = [];
    for (const { data, error } of resultChunks) {
      if (error) {
        return NextResponse.json({ error: `race_results query failed: ${error.message}` }, { status: 500 });
      }
      if (data) resultRows.push(...data);
    }

    const oddsRows: Record<string, unknown>[] = [];
    for (const { data, error } of oddsChunks) {
      if (error) {
        return NextResponse.json({ error: `race_odds query failed: ${error.message}` }, { status: 500 });
      }
      if (data) oddsRows.push(...data);
    }

    // Fetch training from racer_profiles by name
    const nameSet = new Set(resultRows.map((r) => r.name as string).filter(Boolean));
    const trainingByName = new Map<string, string>();
    const unionTypeByName = new Map<string, string>();

    if (nameSet.size > 0) {
      // 두 글자 이름은 표기(공백 수)가 표마다 달라 후보를 모두 넣어 조회한다
      const names = Array.from(new Set(Array.from(nameSet).flatMap(nameVariants)));
      let profileYear = yearNum;
      const { count: profileCount } = await supabase
        .from("racer_profiles")
        .select("*", { count: "exact", head: true })
        .eq("year", yearNum);
      if (!profileCount || profileCount === 0) {
        const { data: fallbackRow } = await supabase
          .from("racer_profiles")
          .select("year")
          .lt("year", yearNum)
          .order("year", { ascending: false })
          .limit(1);
        if (fallbackRow?.length) {
          profileYear = fallbackRow[0].year;
        }
      }

      for (let i = 0; i < names.length; i += 200) {
        const chunk = names.slice(i, i + 200);
        const { data: profileRows } = await supabase
          .from("racer_profiles")
          .select("name, training, union_type")
          .eq("year", profileYear)
          .in("name", chunk);
        if (profileRows) {
          for (const r of profileRows) {
            const raw = (r.training as string) || "";
            const location = raw.split("/")[0].trim();
            trainingByName.set(nameKey(r.name as string), location);
            if (r.union_type) unionTypeByName.set(r.name, r.union_type as string);
          }
        }
      }
    }

    // 배지는 경주일의 소속으로 붙인다 (소속이 바뀐 선수만 덮어쓴다)
    const unionChanges = await loadUnionChangesSafe();
    const dateByRace = new Map(raceRows.map((r) => [r.id as number, r.date as string]));

    // Attach training to result rows
    for (const r of resultRows) {
      (r as Record<string, unknown>).training = trainingByName.get(nameKey(r.name as string)) || "";
      (r as Record<string, unknown>).union_type = unionTypeAt(
        unionChanges,
        { name: (r.name as string) ?? "" },
        dateByRace.get(r.race_id as number) ?? "",
        unionTypeByName.get(r.name as string) ?? null,
      );
    }

    // Group results by race_id
    const resultsByRace = new Map<number, typeof resultRows>();
    for (const r of resultRows) {
      const raceId = r.race_id as number;
      const arr = resultsByRace.get(raceId) || [];
      arr.push(r);
      resultsByRace.set(raceId, arr);
    }

    // Map odds by race_id
    const oddsByRace = new Map<number, (typeof oddsRows)[0]>();
    for (const o of oddsRows) {
      const raceId = o.race_id as number;
      if (raceId) oddsByRace.set(raceId, o);
    }

    // Assemble response
    const races = raceRows.map((race) => {
      const results = resultsByRace.get(race.id) || [];
      const odds = oddsByRace.get(race.id) || null;
      return transformRaceWithResults(race, results as never[], odds as never);
    });

    return NextResponse.json(
      {
        year: yearNum,
        round,
        day: dayNum,
        races,
      },
      { headers: { "Cache-Control": CACHE_DETAIL } },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
