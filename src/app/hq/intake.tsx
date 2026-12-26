"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import type { HqIntake } from "@/lib/hq";

/** 상황실 「상황판」 맨 위의 자료 수집 현황: 어디서 얼마나 가져왔고 사무국장이 해 줄 일이 무엇인지. 보기만 한다 */

const STATE_ORDER: HqIntake["state"][] = ["막힘", "아직", "하는 중", "끝남"];
const STATE_TONE: Record<HqIntake["state"], string> = {
  막힘: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  아직: "bg-muted text-foreground",
  "하는 중": "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  끝남: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
};

const num = (n: number) => n.toLocaleString("ko-KR");

/** 모르는 수는 지어내지 않고 모른다고 적는다 */
function amount(r: HqIntake): string {
  if (r.key === "public_docs" && r.total !== null) {
    return `모은 자료 ${num(r.total)}건 중 본문까지 읽은 것 ${num(r.done ?? 0)}건`;
  }
  const seen = (r.done ?? 0) + (r.skipped ?? 0) + (r.failed ?? 0);
  if (r.total === null && seen === 0) return r.state === "하는 중" ? "몇 개인지는 아직 모름" : "";
  const parts = [`읽음 ${num(r.done ?? 0)}개`];
  if (r.skipped) parts.push(`건너뜀 ${num(r.skipped)}개`);
  if (r.failed) parts.push(`못 읽음 ${num(r.failed)}개`);
  const head = r.total === null ? `지금까지 ${num(seen)}개 살펴봄` : `${num(r.total)}개 중 ${num(seen)}개 살펴봄`;
  return `${head} (${parts.join(", ")})${r.total === null && r.state !== "끝남" ? ". 전체 수는 아직 모름" : ""}`;
}

/** stamp 가 바뀌면(새로고침) 숫자를 다시 불러온다 */
export function Intake({ password, stamp }: { password: string; stamp: unknown }) {
  const [data, setData] = useState<{ rows: HqIntake[]; events: number } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/hq", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "intake", password }) })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error ?? `요청 실패 (${res.status})`);
        if (alive) { setData(json as { rows: HqIntake[]; events: number }); setError(""); }
      })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [password, stamp]);

  const rows = data && [...data.rows].sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state) || a.id - b.id);
  const todo = rows?.filter((r) => r.need && r.state !== "끝남").length ?? 0;

  return (
    <Card className="border-primary">
      <CardContent className="py-3">
        <details open>
          <summary className="cursor-pointer text-lg font-semibold break-keep">
            자료 수집 현황
            {data && <span className="mt-1 block text-base">전체 기록 {num(data.events)}건, 태양이 해 줄 일 {todo}가지</span>}
          </summary>
          {error && <p role="alert" className="mt-3 text-sm font-medium text-destructive">현황을 불러오지 못했습니다: {error}</p>}
          {!data && !error && <p className="mt-3 text-sm text-muted-foreground">현황을 불러오는 중...</p>}
          {rows && (
            <ul className="mt-2 divide-y">
              {rows.map((r) => {
                const n = amount(r);
                return (
                  <li key={r.key} className="space-y-1 py-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-base font-medium break-keep">{r.place}</p>
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-sm font-medium ${STATE_TONE[r.state]}`}>{r.state}</span>
                    </div>
                    {n && <p className="text-sm tabular-nums break-keep">{n}</p>}
                    <p className="text-sm text-muted-foreground break-keep">{r.what}</p>
                    {r.need && r.state !== "끝남" && (
                      <p className="rounded border border-primary px-2 py-1 text-base font-medium break-keep">해 줄 일: {r.need}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </details>
      </CardContent>
    </Card>
  );
}
