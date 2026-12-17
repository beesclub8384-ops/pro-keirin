"use client";

import { useMemo, useState } from "react";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { BET_TYPES, type BetKey, type OddsYearGrade } from "@/lib/odds-stats";

const GRADES = ["선발", "우수", "특선"] as const;
const GRADE_COLORS: Record<string, string> = { 선발: "#3B82F6", 우수: "#F59E0B", 특선: "#DC2626", 전체: "#6B7280" };
const BET_COLORS: Record<BetKey, string> = {
  win: "#3B82F6",
  place1: "#06B6D4",
  place2: "#8B5CF6",
  quinella: "#F59E0B",
  exacta: "#DC2626",
  trio: "#EC4899",
  duet: "#10B981",
  trifecta: "#F97316",
};

type Metric = "med" | "avg";
const METRIC_LABEL: Record<Metric, string> = { med: "보통(중앙값)", avg: "평균" };

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
const shortDate = (d: string) => d.substring(5).replace("-", ".");

export default function OddsYearlyView({ stats }: { stats: OddsYearGrade[] }) {
  const years = useMemo(() => [...new Set(stats.map((s) => s.year))].sort((a, b) => b - a), [stats]);
  const [year, setYear] = useState<number>(years[0]);
  const [metric, setMetric] = useState<Metric>("med");

  const totals = useMemo(() => stats.filter((s) => s.grade === "전체").sort((a, b) => a.year - b.year), [stats]);
  const lastTotal = totals[totals.length - 1];
  // 마지막 해가 12월 말 전에 끝나면 "진행 중"
  const inProgressYear = lastTotal && lastTotal.lastDate < `${lastTotal.year}-12-25` ? lastTotal.year : null;

  const rows = stats.filter((s) => s.year === year);
  const byGrade = (g: string) => rows.find((r) => r.grade === g);
  const total = byGrade("전체");
  const unclassified = byGrade("미분류");

  const barData = GRADES.map((g) => {
    const r = byGrade(g);
    const out: Record<string, string | number | null> = { 등급: g };
    for (const bt of BET_TYPES) out[bt.label] = r ? r[metric][bt.key] : null;
    return out;
  });
  const shownBets = BET_TYPES.filter((bt) => (total?.n[bt.key] ?? 0) > 0);
  const missingBets = BET_TYPES.filter((bt) => (total?.n[bt.key] ?? 0) === 0);

  const upsetTrend = totals.map((t) => {
    const out: Record<string, number | string> = { year: t.year };
    for (const g of [...GRADES, "전체"]) {
      const r = stats.find((s) => s.year === t.year && s.grade === g);
      if (r) out[g] = pct(r.upsets, r.races);
    }
    return out;
  });

  return (
    <div className="space-y-6">
      {/* 연도 선택 */}
      <div className="flex flex-wrap gap-1.5">
        {years.map((y) => (
          <button
            key={y}
            onClick={() => setYear(y)}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${
              y === year ? "border-foreground bg-foreground text-background" : "hover:bg-muted"
            }`}
          >
            {y}
            {y === inProgressYear ? " (진행 중)" : ""}
          </button>
        ))}
      </div>

      <Card>
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-lg">
              {year}년 등급별 배당 — {METRIC_LABEL[metric]}
            </CardTitle>
            <div className="flex gap-1 text-xs">
              {(["med", "avg"] as Metric[]).map((m) => (
                <button
                  key={m}
                  onClick={() => setMetric(m)}
                  className={`rounded-md border px-2.5 py-1 ${m === metric ? "bg-muted font-semibold" : ""}`}
                >
                  {METRIC_LABEL[m]}
                </button>
              ))}
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            {total && (
              <>
                {total.firstDate.replace(/-/g, ".")} ~ {total.lastDate.replace(/-/g, ".")} · {total.races.toLocaleString()}경주
                {year === inProgressYear ? ` (올해는 ${shortDate(total.lastDate)}까지 집계)` : ""}
              </>
            )}
          </p>
        </CardHeader>
        <CardContent>
          <div className="h-[350px] sm:h-[420px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={barData} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="등급" tick={{ fontSize: 13, fill: "#6B7280" }} />
                <YAxis
                  scale="log"
                  domain={[1, "auto"]}
                  allowDataOverflow
                  tick={{ fontSize: 12, fill: "#6B7280" }}
                  label={{ value: "배당 (배, 로그 눈금)", angle: -90, position: "insideLeft", style: { fontSize: 12, fill: "#6B7280" } }}
                />
                <Tooltip
                  contentStyle={{ borderRadius: "8px", border: "1px solid #E5E7EB", fontSize: "13px" }}
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  formatter={(value: any, name: any) => [value == null ? "-" : `${value}배`, name]}
                />
                <Legend wrapperStyle={{ fontSize: 13 }} />
                {shownBets.map((bt) => (
                  <Bar key={bt.key} dataKey={bt.label} fill={BET_COLORS[bt.key]} radius={[4, 4, 0, 0]} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-xs text-muted-foreground text-center">
            * 삼쌍승처럼 큰 배당과 단승처럼 작은 배당을 한 그래프에서 보려고 세로축을 로그 눈금(1·10·100배 간격)으로 그렸습니다.
            {missingBets.length > 0 && ` ${year}년에 발매 기록이 없는 승식: ${missingBets.map((b) => b.label).join(", ")}.`}
          </p>

          {/* 숫자 표 */}
          <div className="mt-6 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-2 text-left font-medium">승식</th>
                  {[...GRADES, "전체"].map((g) => (
                    <th key={g} className="py-2 text-right font-medium">
                      {g}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {BET_TYPES.map((bt) => (
                  <tr key={bt.key} className="border-b last:border-0">
                    <td className="py-2">{bt.label}</td>
                    {[...GRADES, "전체"].map((g) => {
                      const r = byGrade(g);
                      const v = r?.[metric][bt.key];
                      return (
                        <td key={g} className="py-2 text-right tabular-nums">
                          {v == null ? (
                            <span className="text-muted-foreground">미발매</span>
                          ) : (
                            <>
                              {v}배
                              <span className="ml-1 text-xs text-muted-foreground">({r!.n[bt.key].toLocaleString()})</span>
                            </>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="border-t font-medium">
                  <td className="py-2">이변율</td>
                  {[...GRADES, "전체"].map((g) => {
                    const r = byGrade(g);
                    return (
                      <td key={g} className="py-2 text-right tabular-nums">
                        {r ? `${pct(r.upsets, r.races)}%` : "-"}
                        {r && <span className="ml-1 text-xs text-muted-foreground">({r.upsets}/{r.races})</span>}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted-foreground">
              괄호 안 숫자는 계산에 쓴 경주 수. 이변율 = 단승 10배 이상 경주 비율.
              {unclassified && ` 등급을 확인할 수 없는 ${unclassified.races}경주는 "전체"에만 들어 있습니다.`}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* 연도별 추이 */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-lg">연도별 이변율 추이</CardTitle>
          <p className="text-sm text-muted-foreground">단승 10배 이상이 나온 경주 비율 (%)</p>
        </CardHeader>
        <CardContent>
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={upsetTrend} margin={{ top: 5, right: 10, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis dataKey="year" tick={{ fontSize: 11, fill: "#6B7280" }} tickFormatter={(v) => `'${String(v).slice(2)}`} />
                <YAxis tick={{ fontSize: 12, fill: "#6B7280" }} unit="%" />
                <Tooltip
                  contentStyle={{ borderRadius: "8px", border: "1px solid #E5E7EB", fontSize: "13px" }}
                  // eslint-disable-next-line @typescript-eslint/no-explicit-any
                  formatter={(value: any, name: any) => [`${value}%`, name]}
                />
                <Legend wrapperStyle={{ fontSize: 13 }} />
                {[...GRADES, "전체"].map((g) => (
                  <Line
                    key={g}
                    type="monotone"
                    dataKey={g}
                    stroke={GRADE_COLORS[g]}
                    strokeWidth={g === "전체" ? 2.5 : 1.5}
                    strokeDasharray={g === "전체" ? "4 3" : undefined}
                    dot={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-6 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="py-2 text-left font-medium">연도</th>
                  <th className="py-2 text-right font-medium">경주수</th>
                  <th className="py-2 text-right font-medium">단승 보통/평균</th>
                  <th className="py-2 text-right font-medium">쌍승 보통/평균</th>
                  <th className="py-2 text-right font-medium">삼쌍승 보통/평균</th>
                  <th className="py-2 text-right font-medium">이변율</th>
                </tr>
              </thead>
              <tbody>
                {[...totals].reverse().map((t) => (
                  <tr
                    key={t.year}
                    className={`border-b last:border-0 cursor-pointer hover:bg-muted/50 ${t.year === year ? "bg-muted/60" : ""}`}
                    onClick={() => setYear(t.year)}
                  >
                    <td className="py-2">
                      {t.year}
                      {t.year === inProgressYear && <span className="ml-1 text-xs text-muted-foreground">(~{shortDate(t.lastDate)})</span>}
                    </td>
                    <td className="py-2 text-right tabular-nums">{t.races.toLocaleString()}</td>
                    {(["win", "exacta", "trifecta"] as BetKey[]).map((k) => (
                      <td key={k} className="py-2 text-right tabular-nums">
                        {t.n[k] === 0 ? (
                          <span className="text-muted-foreground">미발매</span>
                        ) : (
                          <>
                            {t.med[k]} / {t.avg[k]}
                            {t.n[k] < t.races && (
                              <span className="ml-1 text-xs text-muted-foreground">({t.n[k].toLocaleString()}경주)</span>
                            )}
                          </>
                        )}
                      </td>
                    ))}
                    <td className="py-2 text-right tabular-nums">{pct(t.upsets, t.races)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-muted-foreground">줄을 누르면 위 그래프가 그 연도로 바뀝니다.</p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
