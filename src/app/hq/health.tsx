"use client";

import type { HqHealth } from "@/lib/hq";

/** 상황실이 스스로 하는 점검: 밤일, 사본, 수집, 이어짐. 이상이 있으면 펼친 채로 보인다 */
export function Health({ rows, error }: { rows: HqHealth[] | null; error: string }) {
  if (error) return <p role="alert" className="text-sm font-medium text-destructive">상황실 점검을 하지 못했습니다: {error}</p>;
  if (!rows) return null;
  const bad = rows.filter((r) => !r.ok);
  return (
    <details open={bad.length > 0} className="rounded-xl border px-4 py-3">
      <summary className="cursor-pointer text-base font-semibold break-keep">
        상황실 점검: {bad.length > 0 ? <span className="text-destructive">살펴볼 것 {bad.length}가지</span> : "모두 정상"}
      </summary>
      <ul className="divide-y pt-1">
        {[...bad, ...rows.filter((r) => r.ok)].map((r) => (
          <li key={r.name} className="py-2">
            <p className="flex justify-between gap-3 text-base"><span className="break-keep">{r.name}</span><b className={`shrink-0 tabular-nums ${r.ok ? "" : "text-destructive"}`}>{r.value}</b></p>
            <p className="text-sm text-muted-foreground break-keep">{r.note}</p>
          </li>
        ))}
      </ul>
    </details>
  );
}
