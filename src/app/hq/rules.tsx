"use client";

import { useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import type { HqRule } from "@/lib/hq";

/** 상황실 승인 단계표: AI 가 묻지 않고 하는 일, 승인 뒤에 하는 일, 하지 않는 일. 보기만 한다 */

const LEVELS: { level: HqRule["level"]; title: string }[] = [
  { level: "자동", title: "묻지 않고 하는 일" },
  { level: "승인 뒤", title: "사무국장이 승인한 뒤에 하는 일" },
  { level: "하지 않음", title: "하지 않는 일" },
];

export function Rules({ password }: { password: string }) {
  const [rules, setRules] = useState<HqRule[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/hq", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "rules", password }) })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error ?? `요청 실패 (${res.status})`);
        if (alive) setRules((json as { rules: HqRule[] }).rules);
      })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [password]);

  const unchecked = rules?.filter((r) => r.decided_by === "Claude 제안").length ?? 0;

  return (
    <Card>
      <CardContent className="py-3">
        <details>
          <summary className="cursor-pointer text-base font-semibold break-keep">
            AI 가 하는 일의 범위{rules && ` (${rules.length}줄${unchecked > 0 ? `, 확인 전 ${unchecked}줄` : ""})`}
          </summary>
          <div className="mt-3 space-y-3">
            <p className="text-sm text-muted-foreground break-keep">
              글로 적어 둔 약속입니다. 「확인 전」은 AI 가 제안한 줄이라 아직 사무국장이 정한 것이 아닙니다. 바꾸려면 대화에서 말하면 됩니다.
            </p>
            {error && <p role="alert" className="text-sm font-medium text-destructive">표를 불러오지 못했습니다: {error}</p>}
            {!rules && !error && <p className="text-sm text-muted-foreground">표를 불러오는 중...</p>}
            {rules && LEVELS.map(({ level, title }) => {
              const list = rules.filter((r) => r.level === level);
              if (list.length === 0) return null;
              return (
                <section key={level} className="space-y-1">
                  <h3 className="text-base font-semibold">{title}</h3>
                  <ul className="divide-y rounded-md border">
                    {list.map((r) => (
                      <li key={r.id} className="space-y-0.5 px-3 py-2">
                        <p className="text-base break-keep">
                          {r.action}
                          {r.decided_by === "Claude 제안" && (
                            <span className="ml-2 rounded border px-1.5 py-0.5 text-sm font-medium">확인 전</span>
                          )}
                        </p>
                        {r.example && <p className="text-sm text-muted-foreground break-keep">예: {r.example}</p>}
                        <p className="text-sm text-muted-foreground break-keep">근거: {r.basis}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
