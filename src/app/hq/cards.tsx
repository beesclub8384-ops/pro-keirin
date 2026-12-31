"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { daysBetween, type HqCard } from "@/lib/hq";

/**
 * 상황실 맨 위의 승인 카드. AI 가 쓰고 다른 AI 가 검사한 것만 올라온다.
 * 승인은 「준비하라」는 뜻까지다. 밖으로 보내는 일은 여기서 하지 않는다.
 */

async function call<T>(password: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/hq", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, password }) });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) throw new Error(json?.error ?? "서버의 답을 읽지 못했습니다");
  return json as T;
}

const day = (iso: string) => { const [, m, d] = iso.slice(0, 10).split("-"); return `${Number(m)}월 ${Number(d)}일`; };

type Send = (id: number, answer: string, note?: string) => Promise<boolean>;

function CardItem({ c, today, send, open }: { c: HqCard; today: string; send: Send; open: (id: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [saying, setSaying] = useState(c.kind === "질문");
  const [note, setNote] = useState("");
  const go = async (answer: string) => { setBusy(true); if (!(await send(c.id, answer, note))) setBusy(false); };
  const left = c.deadline ? daysBetween(today, c.deadline) : null;
  const row = (name: string, text: string | null) => text && (
    <div><dt className="text-sm font-semibold text-muted-foreground">{name}</dt><dd className="text-base break-keep whitespace-pre-line">{text}</dd></div>
  );
  return (
    <li className="space-y-3 rounded-xl border-2 border-primary bg-card p-4">
      <div>
        <p className="text-sm font-medium text-muted-foreground">
          {c.kind === "질문" ? "알려 주세요" : "결정해 주세요"}
          {left !== null && <span className={left <= 7 ? "font-semibold text-destructive" : ""}> · {day(c.deadline!)}까지 ({left > 0 ? `${left}일 남음` : left === 0 ? "오늘" : `${-left}일 지남`}){c.deadline_note && `, ${c.deadline_note}`}</span>}
        </p>
        <h3 className="text-xl font-bold break-keep">{c.title}</h3>
      </div>
      <dl className="space-y-2">
        {row("왜 지금", c.why_now)}
        {row("내용", c.body)}
        {row("안 하면", c.if_not)}
        {row("승인하면 Claude가 할 일", c.prepare)}
      </dl>
      {c.basis_events.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
          근거 {c.basis_events.map((id) => <button key={id} type="button" className="min-h-10 px-1 underline" onClick={() => open(id)}>{id}번</button>)}
        </p>
      )}
      {saying && (
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{c.kind === "질문" ? "답" : "까닭이나 덧붙일 말 (없어도 됩니다)"}</span>
          <textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />
        </label>
      )}
      <div className="grid grid-cols-3 gap-2 [&>button]:h-12 [&>button]:text-base!">
        {c.kind === "질문" ? (
          <Button className="col-span-2" disabled={busy || !note.trim()} onClick={() => go("답함")}>답 보내기</Button>
        ) : (
          <>
            <Button disabled={busy} onClick={() => go("승인")}>승인</Button>
            <Button variant="outline" disabled={busy} onClick={() => go("거절")}>거절</Button>
          </>
        )}
        <Button variant="outline" disabled={busy} onClick={() => go("나중에")}>나중에</Button>
      </div>
      {!saying && <button type="button" className="min-h-10 text-sm underline" onClick={() => setSaying(true)}>한마디 덧붙이기</button>}
    </li>
  );
}

export function Cards({ password, today, stamp, open }: { password: string; today: string; stamp: unknown; open: (id: number) => void }) {
  const [cards, setCards] = useState<HqCard[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => call<{ cards: HqCard[] }>(password, { action: "cards" })
    .then((r) => { setCards(r.cards); setError(""); })
    .catch((e) => setError(e instanceof Error ? e.message : String(e))), [password]);
  useEffect(() => { void load(); }, [load, stamp]);

  const send: Send = async (id, answer, note) => {
    try {
      await call(password, { action: "card-answer", id, answer, note });
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  if (error && !cards) return <p role="alert" className="text-sm font-medium text-destructive">승인 카드를 불러오지 못했습니다: {error}</p>;
  if (!cards) return null;
  const now = cards.filter((c) => c.status === "올림" || (c.status === "나중에" && (c.snooze_until ?? "") <= today));
  const past = cards.filter((c) => !now.includes(c));
  return (
    <section aria-label="승인 카드" className="space-y-3">
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      {now.length === 0
        ? <p className="rounded-xl border px-4 py-3 text-base">지금 결정하실 것이 없습니다.</p>
        : <ul className="space-y-3">{now.map((c) => <CardItem key={c.id} c={c} today={today} send={send} open={open} />)}</ul>}
      {past.length > 0 && (
        <details className="rounded-xl border px-4 py-3">
          <summary className="cursor-pointer text-base font-semibold">답하신 것 {past.length}건</summary>
          <ul className="divide-y pt-1">
            {past.map((c) => (
              <li key={c.id} className="space-y-1 py-3">
                <p className="text-sm text-muted-foreground">
                  <b className="text-foreground">{c.status}</b>
                  {c.answered_at && ` · ${day(new Date(Date.parse(c.answered_at) + 9 * 3600_000).toISOString())}`}
                  {c.status === "승인" && (c.done_on ? ` · ${day(c.done_on)} 준비 끝` : " · 준비 중")}
                  {c.status === "나중에" && c.snooze_until && ` · ${day(c.snooze_until)}에 다시 보임`}
                </p>
                <p className="text-base break-keep">{c.title}</p>
                {c.answer && <p className="text-sm break-keep">하신 말씀: {c.answer}</p>}
                {c.done_note && <p className="text-sm break-keep">결과: {c.done_note}</p>}
                {!c.done_on && <Button size="sm" variant="ghost" onClick={() => send(c.id, "되돌리기")}>다시 고르기</Button>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
