import { NextResponse } from "next/server";

// DB 가 서울(ap-northeast-2)에 있어 함수도 서울에서 돌린다
export const preferredRegion = "icn1";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

// 연도·등급별 합계는 DB 함수(race_sales_yearly)가 계산한다.
// 전에는 4만 8천 행을 모두 읽어 와 더하느라 15초가 걸렸다.
interface SalesYearlyRow {
  year: number;
  grade: string | null;
  races: number;
  total: number;
}

async function fetchSalesYearly(): Promise<SalesYearlyRow[]> {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/race_sales_yearly`, {
    method: "POST",
    cache: "no-store",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  if (!res.ok) throw new Error(`Supabase error: ${res.status}`);
  const rows = (await res.json()) as SalesYearlyRow[];
  // 무음 실패 금지: 비어 있으면 0원짜리 화면 대신 오류로 드러낸다
  if (rows.length === 0) throw new Error("race_sales_yearly 결과가 비어 있음");
  return rows;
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
    const rows = await fetchSalesYearly();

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
      const amt = r.total;
      s.총매출 += amt;

      if (r.grade === "선발") {
        s.선발매출 += amt;
        s.선발경주수 += r.races;
      } else if (r.grade === "우수") {
        s.우수매출 += amt;
        s.우수경주수 += r.races;
      } else if (r.grade === "특선") {
        s.특선매출 += amt;
        s.특선경주수 += r.races;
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

    // 응답을 1시간 캐싱한다 (수집은 하루 단위)
    return NextResponse.json(
      { data, inProgress },
      { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } },
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
