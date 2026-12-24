import { NextResponse } from "next/server";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const PAGE_SIZE = 1000;

// ⚠️ src/lib/supabase.ts 의 공용 fetchAllRows 와는 별개 구현이다.
// 공용 헬퍼는 supabase-js 쿼리 빌더를 받지만, 이쪽은 PostgREST URL 을 직접 조립해
// fetch 로 호출한다(service_role 키 사용). 통합하면 변경 폭이 커져 그대로 둔다.
// 정렬은 아래 URL 의 order=year,id 로 이미 고유키까지 지정돼 있다.
async function fetchAllSalesRows(): Promise<any[]> {
  const all: any[] = [];
  let offset = 0;

  while (true) {
    // order 에 고유키(id) 필수 — year 만으로는 페이지 경계에서 행이 중복·누락된다 (CLAUDE.md 규칙 3)
    const url = `${SUPABASE_URL}/rest/v1/race_sales?select=year,grade,s_합계&order=year,id&offset=${offset}&limit=${PAGE_SIZE}`;
    const res = await fetch(url, {
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
      },
    });

    if (!res.ok) throw new Error(`Supabase error: ${res.status}`);

    const rows = await res.json();
    all.push(...rows);
    if (rows.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  return all;
}

// 가장 최근 연도의 마지막 수집 경주 날짜 (YYYY-MM-DD).
// race_sales 에는 날짜가 없어서, 마지막 (round, day) 를 찾은 뒤 races(광명) 에서 날짜를 가져온다.
// 실패해도 페이지는 그대로 보여야 하므로 null 을 돌려준다.
async function fetchLatestDate(year: number): Promise<string | null> {
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };
  try {
    const sRes = await fetch(
      `${SUPABASE_URL}/rest/v1/race_sales?select=round,day&year=eq.${year}&order=round.desc,day.desc&limit=1`,
      { headers }
    );
    if (!sRes.ok) return null;
    const [last] = await sRes.json();
    if (!last) return null;
    // races.round 는 문자열 컬럼 → 숫자 그대로 비교 (앞에 0 이 붙은 값도 대비)
    const rRes = await fetch(
      `${SUPABASE_URL}/rest/v1/races?select=date&venue=eq.${encodeURIComponent("광명")}&year=eq.${year}&round=in.(${last.round},${String(last.round).padStart(2, "0")})&day=eq.${last.day}&limit=1`,
      { headers }
    );
    if (!rRes.ok) return null;
    const [race] = await rRes.json();
    return race?.date ?? null;
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    const rows = await fetchAllSalesRows();

    // 연도별 집계
    const yearMap = new Map<
      number,
      {
        총매출: number;
        선발매출: number;
        우수매출: number;
        특선매출: number;
        선발경주수: number;
        우수경주수: number;
        특선경주수: number;
      }
    >();

    for (const r of rows) {
      if (!yearMap.has(r.year)) {
        yearMap.set(r.year, {
          총매출: 0,
          선발매출: 0,
          우수매출: 0,
          특선매출: 0,
          선발경주수: 0,
          우수경주수: 0,
          특선경주수: 0,
        });
      }
      const s = yearMap.get(r.year)!;
      const amt = r["s_합계"] || 0;
      s.총매출 += amt;

      if (r.grade === "선발") {
        s.선발매출 += amt;
        s.선발경주수++;
      } else if (r.grade === "우수") {
        s.우수매출 += amt;
        s.우수경주수++;
      } else if (r.grade === "특선") {
        s.특선매출 += amt;
        s.특선경주수++;
      }
    }

    const data = Array.from(yearMap.entries())
      .map(([year, s]) => ({
        year,
        총매출: s.총매출,
        선발매출: s.선발매출,
        우수매출: s.우수매출,
        특선매출: s.특선매출,
        선발경주수: s.선발경주수,
        우수경주수: s.우수경주수,
        특선경주수: s.특선경주수,
        선발평균: s.선발경주수 > 0 ? Math.round(s.선발매출 / s.선발경주수) : 0,
        우수평균: s.우수경주수 > 0 ? Math.round(s.우수매출 / s.우수경주수) : 0,
        특선평균: s.특선경주수 > 0 ? Math.round(s.특선매출 / s.특선경주수) : 0,
      }))
      .sort((a, b) => a.year - b.year);

    // 진행 중인 해: KST 기준 올해와 같은 연도. 그 해는 마지막 경주 날짜까지만 합계에 들어 있다.
    const kstYear = new Date(Date.now() + 9 * 3600 * 1000).getUTCFullYear();
    const lastYear = data.length > 0 ? data[data.length - 1].year : null;
    const inProgress =
      lastYear === kstYear
        ? { year: lastYear, lastDate: await fetchLatestDate(lastYear) }
        : null;

    // 전체 매출 행을 매번 읽어 15초 넘게 걸리므로 응답을 1시간 캐싱한다 (수집은 하루 단위)
    return NextResponse.json(
      { data, inProgress },
      { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
