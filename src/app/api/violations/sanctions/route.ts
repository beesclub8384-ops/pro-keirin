import { NextRequest, NextResponse } from "next/server";
import { getSupabase, fetchAllRows } from "@/lib/supabase";

// 동적 라우트(searchParams 의존)라 revalidate 무효 → 응답 Cache-Control 헤더로 캐싱
const CACHE = "public, s-maxage=3600, stale-while-revalidate=86400";

export async function GET(request: NextRequest) {
  try {
    const supabase = getSupabase();
    const sp = request.nextUrl.searchParams;
    const year = sp.get("year");
    const sanctionType = sp.get("sanctionType");
    const regulation = sp.get("regulation");
    const search = sp.get("search");
    const venue = sp.get("venue") || "광명";
    const page = parseInt(sp.get("page") || "1");
    const limit = 20;
    const offset = (page - 1) * limit;

    let query = supabase
      .from("judge_sanctions")
      .select("*", { count: "exact" })
      .eq("venue", venue)
      // no 는 고유하지 않고(출처마다 번호 체계가 다름) NULL 도 있다 — kcycle 2023 일부는 연도 No. 를
      // 확정할 수 없어 NULL (2026-11-03). 연도·회차로 먼저 정렬해 NULL 행이 제 회차 자리에 오게 하고,
      // 끝에 고유키 id 를 덧붙인다. 없으면 페이지를 넘길 때 같은 행이 두 번 나오거나 빠진다 (CLAUDE.md 규칙 3)
      .order("race_year", { ascending: false, nullsFirst: false })
      .order("round", { ascending: false, nullsFirst: false })
      .order("no", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false });

    if (year) query = query.eq("race_year", parseInt(year));
    if (sanctionType) query = query.eq("sanction_type", sanctionType);
    if (regulation) query = query.eq("regulation", regulation);
    if (search) query = query.ilike("racer_name", `%${search}%`);

    const { data, count, error } = await query.range(offset, offset + limit - 1);
    if (error) throw error;

    // 연도 목록·유형별·조항별 건수는 전체 행을 한 번 읽어 센다.
    // 광명은 1,000건이 넘어 페이지를 나누지 않으면 에러 없이 1,000건에서 잘린다 (CLAUDE.md 규칙 3)
    const allRows = await fetchAllRows<{
      race_year: number | null;
      sanction_type: string | null;
      regulation: string | null;
    }>(
      supabase
        .from("judge_sanctions")
        .select("race_year, sanction_type, regulation")
        .eq("venue", venue)
        .order("id", { ascending: true }),
      { orderedBy: "id" },
    );

    const yearSet = new Set<number>();
    const typeCountMap: Record<string, number> = {};
    const regMap = new Map<string, number>();
    for (const r of allRows) {
      if (r.race_year !== null) yearSet.add(r.race_year);
      if (r.sanction_type) typeCountMap[r.sanction_type] = (typeCountMap[r.sanction_type] || 0) + 1;
      if (r.regulation) regMap.set(r.regulation, (regMap.get(r.regulation) || 0) + 1);
    }
    const uniqueYears = [...yearSet].sort((x, y) => y - x);
    const uniqueTypes = Object.keys(typeCountMap);
    const regulationStats: { regulation: string; count: number }[] = [...regMap].map(
      ([regulation, count]) => ({ regulation, count }),
    );
    regulationStats.sort((a, b) => b.count - a.count);

    return NextResponse.json(
      {
        data: data || [],
        total: count || 0,
        page,
        totalPages: Math.ceil((count || 0) / limit),
        availableYears: uniqueYears,
        availableTypes: uniqueTypes,
        typeCountMap,
        regulationStats,
      },
      { headers: { "Cache-Control": CACHE } },
    );
  } catch (error) {
    console.error("sanctions error:", error);
    return NextResponse.json({ error: "Failed to fetch sanctions" }, { status: 500 });
  }
}
