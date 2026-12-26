"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { HqCase, HqUnit, HqUnitEvent } from "@/lib/hq";

/** 상황실 「기관」 탭의 부서별 보기: 기관·부서 표와, 부서를 누르면 그 부서에 이어진 기록 */

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/hq", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? `요청 실패 (${res.status})`);
  return json as T;
}
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const day = (iso: string | null) => {
  if (!iso) return "날짜 모름";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${y}.${Number(m)}.${Number(d)}`;
};

const ORG_ORDER = ["광명", "창원", "부산", "부산시", "문체부", "교대노조", "우리 조합", "기타"];

/** 위아래 순서대로 편 목록. depth 는 들여쓰기 단계 */
function flatten(units: HqUnit[]): { unit: HqUnit; depth: number }[] {
  const children = new Map<number | null, HqUnit[]>();
  for (const u of units) children.set(u.parent_id, [...(children.get(u.parent_id) ?? []), u]);
  const out: { unit: HqUnit; depth: number }[] = [];
  const walk = (u: HqUnit, depth: number) => {
    out.push({ unit: u, depth });
    for (const c of (children.get(u.id) ?? []).sort((a, b) => b.n - a.n || a.id - b.id)) walk(c, depth + 1);
  };
  const tops = (children.get(null) ?? []).sort((a, b) => ORG_ORDER.indexOf(a.org) - ORG_ORDER.indexOf(b.org) || a.id - b.id);
  for (const t of tops) walk(t, 0);
  return out;
}

export function OrgUnits({ password, cases, goCase }: { password: string; cases: HqCase[]; goCase: (id: number) => void }) {
  const [units, setUnits] = useState<HqUnit[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<HqUnit | null>(null);
  const [events, setEvents] = useState<HqUnitEvent[] | null>(null);
  const [cut, setCut] = useState(false);
  const [eventError, setEventError] = useState("");

  useEffect(() => {
    let alive = true;
    call<{ units: HqUnit[] }>({ action: "units", password })
      .then((r) => { if (alive) setUnits(r.units); })
      .catch((e) => { if (alive) setError(msg(e)); });
    return () => { alive = false; };
  }, [password]);

  const pick = useCallback(async (u: HqUnit) => {
    setPicked(u);
    setEvents(null);
    setEventError("");
    try {
      const r = await call<{ events: HqUnitEvent[]; cut: boolean }>({ action: "unit-events", password, id: u.id });
      setEvents(r.events);
      setCut(r.cut);
    } catch (e) {
      setEventError(msg(e));
    }
  }, [password]);

  const caseTitle = (id: number | null) => cases.find((c) => c.id === id)?.title ?? null;

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">부서별로 보기</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground break-keep">
          부서를 누르면 그 부서에 이어진 기록이 나옵니다. 괄호 안은 부서 이름이 기록에 직접 나와서 이은 수입니다.
          나머지는 어느 기관의 일인지까지만 아는 기록입니다.
        </p>
        {error && <p role="alert" className="text-sm font-medium text-destructive">부서 표를 불러오지 못했습니다: {error}</p>}
        {!units && !error && <p className="text-sm text-muted-foreground">부서 표를 불러오는 중...</p>}
        {units && (
          <ul className="divide-y rounded-md border">
            {flatten(units).map(({ unit: u, depth }) => (
              <li key={u.id}>
                <button
                  type="button"
                  onClick={() => pick(u)}
                  aria-pressed={picked?.id === u.id}
                  className={`w-full px-3 py-2 text-left text-base ${picked?.id === u.id ? "bg-muted font-medium" : ""}`}
                  style={{ paddingLeft: `${0.75 + depth * 1.25}rem` }}
                >
                  <span className="break-keep">{depth > 0 && "└ "}{u.name}</span>
                  <span className="ml-2 text-sm text-muted-foreground">
                    {u.kind} · 기록 {u.n}건{u.sure > 0 && u.sure < u.n ? ` (${u.sure})` : ""}
                  </span>
                  {u.role_note && <span className="mt-0.5 block text-sm text-muted-foreground break-keep">{u.role_note}</span>}
                </button>
              </li>
            ))}
          </ul>
        )}

        {picked && (
          <div className="space-y-2" aria-live="polite">
            <h3 className="text-base font-semibold break-keep">{picked.name}에 이어진 기록</h3>
            <p className="text-sm text-muted-foreground break-keep">이 부서를 표에 넣은 근거: {picked.basis}</p>
            {eventError && <p role="alert" className="text-sm font-medium text-destructive">기록을 불러오지 못했습니다: {eventError}</p>}
            {!events && !eventError && <p className="text-sm text-muted-foreground">기록을 불러오는 중...</p>}
            {events && events.length === 0 && <p className="text-sm text-muted-foreground">이어진 기록이 없습니다.</p>}
            {cut && <p role="alert" className="text-sm font-medium text-destructive">기록이 많아 앞의 1,000건만 보입니다.</p>}
            {events && events.length > 0 && (
              <ul className="divide-y rounded-md border">
                {events.map((e) => (
                  <li key={e.id} className="space-y-1 px-3 py-2">
                    <p className="text-sm text-muted-foreground">
                      {day(e.happened_on)} · {e.label} · {e.verified} · {e.id}번
                    </p>
                    <p className="text-base break-keep">{e.body}</p>
                    <p className="text-sm text-muted-foreground break-keep">
                      이은 까닭: {e.basis}
                      {e.case_id && caseTitle(e.case_id) && (
                        <>
                          {" · "}
                          <button type="button" className="underline" onClick={() => goCase(e.case_id!)}>{caseTitle(e.case_id)}</button>
                        </>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
