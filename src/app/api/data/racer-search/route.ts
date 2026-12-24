import { NextRequest, NextResponse } from "next/server";
import { getSupabase, getDistinctYears } from "@/lib/supabase";
import { transformRacerProfile, transformRanking } from "@/lib/db-transformers";
import { nameVariants } from "@/lib/racer-names";

export async function GET(request: NextRequest) {
  try {
    const supabase = getSupabase();
    const sp = request.nextUrl.searchParams;
    const q = sp.get("q");
    const year = sp.get("year");

    if (!q) {
      const years = await getDistinctYears("racer_profiles");
      return NextResponse.json({ years });
    }

    const query = q.trim();
    if (query.length === 0) {
      return NextResponse.json({ results: [] });
    }

    // Search racer profiles with name matching
    // 두 글자 이름은 DB 에 공백이 1~2칸 들어 있어 "허남" 으로는 안 잡힌다 → 표기 후보를 모두 찾는다
    // (or 필터 문법에 쓰이는 문자는 이름에 올 수 없으므로 지운다)
    const safe = query.replace(/["\\,()%*]/g, "");
    if (safe.trim().length === 0) {
      return NextResponse.json({ query, results: [] });
    }
    const nameFilter = nameVariants(safe)
      .map((v) => `name.ilike."%${v}%"`)
      .join(",");
    let profileQuery = supabase
      .from("racer_profiles")
      .select("*")
      .or(nameFilter)
      .order("year", { ascending: false })
      .limit(200);

    if (year) {
      profileQuery = profileQuery.eq("year", parseInt(year, 10));
    }

    const { data: profiles, error: profileErr } = await profileQuery;

    if (profileErr || !profiles) {
      return NextResponse.json({ error: profileErr?.message, query, results: [] }, { status: 500 });
    }

    // Get ranking data for matched profiles
    const nameYearPairs = profiles.map((p) => ({ name: p.name, year: p.year }));
    const uniqueYears = [...new Set(nameYearPairs.map((p) => p.year))];

    // Fetch rankings for the relevant years
    const rankingMap = new Map<string, ReturnType<typeof transformRanking>>();

    for (const y of uniqueYears) {
      const names = nameYearPairs.filter((p) => p.year === y).map((p) => p.name);
      const { data: rankings } = await supabase
        .from("rankings")
        .select("*")
        .eq("year", y)
        .in("name", names);

      if (rankings) {
        for (const r of rankings) {
          const transformed = transformRanking(r);
          rankingMap.set(`${r.name}|${r.year}`, transformed);
        }
      }
    }

    const results = profiles.map((p) => {
      const profile = transformRacerProfile(p);
      const rKey = `${p.name}|${p.year}`;
      const ranking = rankingMap.get(rKey);
      return { ...profile, ranking: ranking ? (({ year: _y, ...rest }) => rest)(ranking) : undefined };
    });

    return NextResponse.json({ query, results });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
