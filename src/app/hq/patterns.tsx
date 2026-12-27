"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RecordLinks } from "./now";
import type { HqPattern } from "@/lib/hq";

/** 상황실 「기관」 탭의 절차·달력 보기: 상대가 일하는 순서와 해마다 오는 일 */

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/hq", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? `요청 실패 (${res.status})`);
  return json as T;
}

const ORG_ORDER = ["광명", "창원", "부산", "부산시", "문체부", "교대노조", "우리 조합", "기타"];

/** 한국 시각으로 지금이 몇 월인지 */
function monthNow(): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", month: "numeric" }).format(new Date()));
}

/** 그 달이 from~to 안에 드는지 (12월~4월처럼 해를 넘는 것도 본다) */
function inMonths(month: number, from: number | null, to: number | null): boolean {
  if (!from || !to) return false;
  return from <= to ? month >= from && month <= to : month >= from || month <= to;
}

function months(p: HqPattern): string | null {
  if (!p.month_from || !p.month_to) return null;
  return p.month_from === p.month_to ? `${p.month_from}월` : `${p.month_from}월~${p.month_to}월`;
}

function PatternItem({ p, soon, open }: { p: HqPattern; soon: boolean; open: (id: number) => void }) {
  return (
    <li className="space-y-1 px-3 py-2">
      <p className="text-base font-medium break-keep">
        {p.title}
        {soon && <span className="ml-2 rounded bg-primary px-1.5 py-0.5 text-sm font-medium text-primary-foreground">이번 달이나 다음 달</span>}
      </p>
      <p className="text-base break-keep">{p.steps}</p>
      <p className="text-sm text-muted-foreground break-keep">
        {p.unit_name ?? p.org} · {p.confidence}
        {months(p) && ` · 오는 때 ${months(p)}`}
        {p.typical_days && ` · 걸린 기간 ${p.typical_days}일쯤`}
      </p>
      {p.note && <p className="text-sm text-muted-foreground break-keep">{p.note}</p>}
      <p className="text-sm text-muted-foreground">근거 기록</p>
      <RecordLinks ids={p.basis_events} open={open} />
    </li>
  );
}

export function Patterns({ password, open }: { password: string; open: (id: number) => void }) {
  const [patterns, setPatterns] = useState<HqPattern[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    call<{ patterns: HqPattern[] }>({ action: "patterns", password })
      .then((r) => { if (alive) setPatterns(r.patterns); })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [password]);

  const now = monthNow();
  const next = (now % 12) + 1;
  const soon = (p: HqPattern) => inMonths(now, p.month_from, p.month_to) || inMonths(next, p.month_from, p.month_to);
  const orgs = patterns ? ORG_ORDER.filter((o) => patterns.some((p) => p.org === o)) : [];

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">상대가 일하는 순서와 해마다 오는 일</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground break-keep">
          기록에서 확인한 것만 적었습니다. 「한 번 본 것」은 한 번 있었던 일이라 이번에도 같다고 볼 수는 없습니다.
        </p>
        {error && <p role="alert" className="text-sm font-medium text-destructive">표를 불러오지 못했습니다: {error}</p>}
        {!patterns && !error && <p className="text-sm text-muted-foreground">표를 불러오는 중...</p>}
        {patterns && patterns.length === 0 && <p className="text-sm text-muted-foreground">아직 적은 것이 없습니다.</p>}
        {orgs.map((org) => {
          const list = patterns!.filter((p) => p.org === org);
          const flows = list.filter((p) => p.kind === "절차");
          const yearly = list.filter((p) => p.kind === "해마다 오는 일");
          return (
            <section key={org} className="space-y-2">
              <h3 className="text-base font-semibold">{org}</h3>
              {flows.length > 0 && (
                <>
                  <p className="text-sm font-medium">일하는 순서</p>
                  <ul className="divide-y rounded-md border">{flows.map((p) => <PatternItem key={p.id} p={p} soon={soon(p)} open={open} />)}</ul>
                </>
              )}
              {yearly.length > 0 && (
                <>
                  <p className="text-sm font-medium">해마다 오는 일</p>
                  <ul className="divide-y rounded-md border">{yearly.map((p) => <PatternItem key={p.id} p={p} soon={soon(p)} open={open} />)}</ul>
                </>
              )}
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
