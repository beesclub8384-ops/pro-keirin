// ============================================================
// 배당 분석 (/analysis/odds) — 연도별·등급별 배당 통계
// ============================================================
// 데이터: Supabase 뷰 odds_yearly_stats (supabase/migrations/20261217_odds_yearly_stats_view.sql)
//   - race_odds(광명, data.go.kr) + 등급(races.grade → 없으면 race_sales.grade)
//   - 승식별 평균·중앙값은 배당 0(그 시절 미발매 승식)을 뺀 값
// 뷰가 DB에서 바로 계산하므로 새 배당이 들어오면 자동으로 다시 계산된다.
// ============================================================

import { getSupabase } from "@/lib/supabase";

export const BET_TYPES = [
  { key: "win", label: "단승" },
  { key: "place1", label: "연승1착" },
  { key: "place2", label: "연승2착" },
  { key: "quinella", label: "복승" },
  { key: "exacta", label: "쌍승" },
  { key: "trio", label: "삼복승" },
  { key: "duet", label: "쌍복승" },
  { key: "trifecta", label: "삼쌍승" },
] as const;

export type BetKey = (typeof BET_TYPES)[number]["key"];
export type GradeName = "선발" | "우수" | "특선" | "전체" | "미분류";

export interface OddsYearGrade {
  year: number;
  grade: GradeName;
  races: number;
  firstDate: string;
  lastDate: string;
  avg: Record<BetKey, number | null>;
  med: Record<BetKey, number | null>;
  n: Record<BetKey, number>;
  upsets: number;
}

const num = (v: unknown): number | null =>
  v === null || v === undefined || v === "" ? null : Number(v);

export async function getOddsYearlyStats(): Promise<OddsYearGrade[]> {
  const query = () =>
    getSupabase()
      .from("odds_yearly_stats")
      .select("*")
      .order("year", { ascending: true })
      .order("grade", { ascending: true })
      // signal 이 없으면 Next 가 같은 요청으로 보고 첫 실패 응답을 재사용해 재시도가 소용없다
      .abortSignal(new AbortController().signal);

  // 계산이 무거워 DB 제한 시간을 가끔 넘긴다. 배포가 통째로 멈추지 않게 잠시 쉬고 다시 시도한다.
  let { data, error } = await query();
  for (let attempt = 1; error && attempt < 4; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    ({ data, error } = await query());
  }
  // 무음 실패 금지: 못 읽으면 빈 화면 대신 에러로 드러낸다
  if (error) throw new Error(`odds_yearly_stats 조회 실패: ${error.message}`);
  if (!data || data.length === 0) throw new Error("odds_yearly_stats 결과가 비어 있음");

  return data.map((r: Record<string, unknown>) => {
    const avg = {} as Record<BetKey, number | null>;
    const med = {} as Record<BetKey, number | null>;
    const n = {} as Record<BetKey, number>;
    for (const { key } of BET_TYPES) {
      avg[key] = num(r[`avg_${key}`]);
      med[key] = num(r[`med_${key}`]);
      n[key] = Number(r[`n_${key}`] ?? 0);
    }
    return {
      year: Number(r.year),
      grade: r.grade as GradeName,
      races: Number(r.races),
      firstDate: String(r.first_date),
      lastDate: String(r.last_date),
      avg,
      med,
      n,
      upsets: Number(r.upsets),
    };
  });
}
