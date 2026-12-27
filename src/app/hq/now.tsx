"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { addDays, daysBetween, needsAnswer, type HqData, type HqEvent, type HqIntake } from "@/lib/hq";

/** 상황판 첫 칸 「오늘의 상황」, 전체 검색, 기록 바로 보기. 보기와 옮겨 가기만 하고 저장은 하지 않는다 */

const day = (iso: string | null) => (iso ? `${Number(iso.slice(5, 7))}.${Number(iso.slice(8, 10))}` : "날짜 모름");
const left = (due: string, today: string) => {
  const n = daysBetween(today, due);
  return n === 0 ? "오늘" : n > 0 ? `${n}일 남음` : `${-n}일 지남`;
};
const row = "flex min-h-12 w-full items-center gap-2 py-2 text-left";

function Block({ title, more, onMore, children }: { title: string; more?: string; onMore?: () => void; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card px-4 py-3">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">{title}</h2>
        {more && <button type="button" className="min-h-11 pl-4 text-sm text-primary underline" onClick={onMore}>{more}</button>}
      </div>
      <ul className="divide-y">{children}</ul>
    </section>
  );
}

function Line({ head, body, hot, onClick }: { head: string; body: string; hot?: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" className={row} onClick={onClick}>
        <span className="min-w-0 flex-1">
          <span className={`block text-sm ${hot ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{head}</span>
          <span className="line-clamp-2 text-base break-keep">{body}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  );
}

/** 기록 한 줄. 누르면 그 기록이 열린다 */
export function RecordLine({ e, open, due, tag }: { e: HqEvent; open: (id: number) => void; due?: boolean; tag?: string }) {
  const head = due ? `${e.org} ${e.kind}, ${day(e.due_on)}까지` : `${e.happened_on ? `${e.happened_on.slice(0, 4)}.${day(e.happened_on)}` : "날짜 모름"}, ${e.org}, ${e.label}`;
  return <Line head={tag ? `${tag}: ${head}` : head} body={e.body} onClick={() => open(e.id)} />;
}

export function Now({ data, today, password, drafts, open, goCase, goTab, jump }: {
  data: HqData; today: string; password: string; drafts: number;
  open: (id: number) => void; goCase: (id: number) => void; goTab: (tab: string) => void; jump: (id: string) => void;
}) {
  const [needs, setNeeds] = useState<HqIntake[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/hq", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "intake", password }) })
      .then(async (r) => { if (!r.ok) throw new Error(); return (await r.json()) as { rows: HqIntake[] }; })
      .then((r) => { if (alive) { setNeeds(r.rows.filter((x) => x.need && x.state !== "끝남")); setFailed(false); } })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [password, data]);

  const live = data.events.filter((e) => !e.voided_at);
  const dues = live.filter((e) => e.kind !== "행동" && !e.outcome && e.due_on).sort((a, b) => a.due_on!.localeCompare(b.due_on!));
  const asks = dues.filter((e) => needsAnswer(e, today));
  const judge = data.forecasts.filter((f) => !f.result && f.judge_on <= today);
  const soon = dues.filter((e) => !asks.includes(e) && e.due_on! >= today && daysBetween(today, e.due_on!) <= 14);
  const late = dues.filter((e) => !asks.includes(e) && e.due_on! < today);

  // 아직 고르지 않은 대응안이 있는 진행 사건. 날짜가 가까운 것부터, 다음은 최근 7일에 기록이 많은 것부터
  const since = addDays(today, -7);
  const cases = data.cases.filter((c) => c.status === "진행").map((c) => {
    const opts = data.options.filter((o) => o.case_id === c.id);
    return {
      c, next: dues.find((e) => e.case_id === c.id && e.due_on! >= today),
      moved: live.filter((e) => e.case_id === c.id && (e.happened_on ?? "") > since && e.happened_on! <= today).length,
      waiting: opts.filter((o) => o.status === "검토").length, chosen: opts.some((o) => o.status === "채택"),
    };
  }).sort((a, b) => (a.next?.due_on ?? "9999").localeCompare(b.next?.due_on ?? "9999") || b.moved - a.moved);
  const decide = cases.filter((x) => !x.chosen && x.waiting > 0);

  const todo = [
    ...asks.map((e) => ({ key: `e${e.id}`, hot: true, head: `${e.org} ${e.kind}, ${left(e.due_on!, today)}`, body: e.ask ?? e.body, go: () => open(e.id) })),
    ...judge.map((f) => ({ key: `f${f.id}`, hot: true, head: "예측 채점", body: f.statement, go: () => goTab("forecast") })),
    ...(drafts ? [{ key: "d", hot: false, head: "자료함", body: `살펴볼 초안 ${drafts}건`, go: () => goTab("files") }] : []),
    ...(needs ?? []).map((n) => ({ key: n.key, hot: false, head: `자료 모으기, ${n.place}`, body: n.need!, go: () => jump("hq-intake") })),
  ];
  const run = data.lastRun;

  return (
    <div className="space-y-3">
      <p className="text-lg font-bold break-keep">
        {asks.length + judge.length > 0 ? `오늘 답할 일 ${asks.length + judge.length}건` : "오늘 마감인 일은 없습니다"}
        <span className="block text-sm font-normal text-muted-foreground">
          14일 안 날짜 {soon.length}건, 결정 기다리는 사건 {decide.length}건, 새 소식 {data.inbox.length}건
          {run?.result === "실패" && <b className="text-destructive">. 마지막 자동 확인은 실패했습니다</b>}
        </span>
      </p>
      <Block title="지금 할 일" more={todo.length > 3 ? `모두 ${todo.length}건` : undefined} onMore={() => jump(asks.length > 0 ? "hq-more" : "hq-intake")}>
        {todo.slice(0, 3).map((t) => <Line key={t.key} head={t.head} body={t.body} hot={t.hot} onClick={t.go} />)}
        {failed && <li className="py-2 text-sm text-destructive">자료 모으기 현황을 불러오지 못했습니다</li>}
        {todo.length === 0 && !failed && <li className="py-2 text-sm text-muted-foreground">{needs ? "없습니다" : "불러오는 중..."}</li>}
      </Block>
      <Block title="다가오는 날짜" more={`모두 ${dues.length}건`} onMore={() => jump("hq-dates")}>
        {[...late, ...soon].slice(0, 3).map((e) => (
          <Line key={e.id} hot={daysBetween(today, e.due_on!) <= 7} onClick={() => open(e.id)} body={e.body}
            head={`${day(e.due_on)} ${left(e.due_on!, today)}, ${e.org} ${e.kind}${e.due_confirmed ? "" : ", 날짜 미확인"}`} />
        ))}
        {late.length + soon.length === 0 && <li className="py-2 text-sm text-muted-foreground">14일 안에는 없습니다</li>}
      </Block>
      <Block title="결정을 기다리는 사건" more={`모두 ${decide.length}건`} onMore={() => goTab("option")}>
        {decide.slice(0, 3).map((x) => (
          <Line key={x.c.id} onClick={() => goCase(x.c.id)} body={x.c.title}
            head={[`고를 대응안 ${x.waiting}개`, x.next && `다음 날짜 ${day(x.next.due_on)}`, `최근 7일 기록 ${x.moved}건`].filter(Boolean).join(", ")} />
        ))}
      </Block>
      <Block title="상대 기관 새 소식" more={`모두 ${data.inbox.length}건`} onMore={() => jump("hq-inbox")}>
        {data.inbox.slice(0, 3).map((n) => <Line key={n.id} head={`${n.org}, ${day(n.published_on)}`} body={n.title} onClick={() => jump("hq-inbox")} />)}
        {data.inbox.length === 0 && <li className="py-2 text-sm text-muted-foreground">살펴볼 것이 없습니다</li>}
      </Block>
    </div>
  );
}

/** 이미 받아 둔 기록에서 바로 찾는다. 「1234」나 「1234번」이면 그 번호를 맨 위에 둔다 */
export function FindAll({ data, open, goCase }: { data: HqData; open: (id: number) => void; goCase: (id: number) => void }) {
  const [q, setQ] = useState("");
  const [n, setN] = useState(20);
  const words = q.trim().split(/\s+/).filter(Boolean);
  const num = Number(q.trim().replace(/번$/, ""));
  const has = (s: string) => words.every((w) => s.includes(w));
  const on = words.length > 0 && (q.trim().length > 1 || num > 0);
  const cases = on ? data.cases.filter((c) => has(`${c.title} ${c.goal ?? ""} ${c.summary ?? ""}`)) : [];
  const events = on ? data.events.filter((e) => e.id === num || has(`${e.org} ${e.dept ?? ""} ${e.body} ${e.source_text ?? ""} ${e.happened_on ?? ""}`))
    .sort((a, b) => Number(b.id === num) - Number(a.id === num) || (b.happened_on ?? "").localeCompare(a.happened_on ?? "") || b.id - a.id) : [];
  return (
    <div className="space-y-2">
      <label className="flex h-11 items-center gap-2 rounded-md border px-3">
        <Search className="size-4 shrink-0 text-muted-foreground" />
        <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setN(20); }} aria-label="전체에서 찾기"
          placeholder="전체에서 찾기 (말이나 기록 번호)" className="w-full bg-transparent text-base outline-none" />
      </label>
      {on && (
        <div className="rounded-xl border px-4 py-2">
          <p className="text-sm font-medium">사건 {cases.length}건, 기록 {events.length.toLocaleString("ko-KR")}건</p>
          <ul className="divide-y">
            {cases.map((c) => <Line key={`c${c.id}`} head="사건" body={c.title} onClick={() => { setQ(""); goCase(c.id); }} />)}
            {events.slice(0, n).map((e) => <Line key={e.id} head={`${e.id}번, ${day(e.happened_on)}, ${e.org}${e.voided_at ? ", 취소됨" : ""}`} body={e.body} onClick={() => open(e.id)} />)}
          </ul>
          {events.length > n && <button type="button" className="min-h-11 text-base underline" onClick={() => setN(n + 20)}>더 보기</button>}
        </div>
      )}
    </div>
  );
}

/** 아래에서 올라오는 기록 한 건. 이 기록을 근거로 쓴 예측도 함께 보인다 */
export function RecordSheet({ id, data, close, goCase, children, linked }: {
  linked: (id: number) => React.ReactNode;
  id: number | null; data: HqData; close: () => void; goCase: (id: number) => void; children: (e: HqEvent) => React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (id === null) d.close();
    else {
      if (!d.open) d.showModal();
      d.scrollTo({ top: 0 }); // 이어진 기록을 눌러 옮겨 갔을 때
    }
  }, [id]);
  const e = data.events.find((x) => x.id === id);
  const used = data.forecasts.filter((f) => id !== null && f.basis_events?.includes(id));
  return (
    <dialog ref={ref} onClose={() => { if (id !== null) close(); }} onClick={(x) => { if (x.target === x.currentTarget) close(); }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 mx-auto max-h-[80dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-background text-foreground backdrop:bg-black/40">
      <div className="p-4 pb-8">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">기록 {id}번</h2>
          <button type="button" className="min-h-11 px-3 text-base underline" onClick={close}>닫기</button>
        </div>
        {e ? <ul>{children(e)}</ul> : <p className="py-3 text-base">이 번호의 기록을 찾지 못했습니다.</p>}
        {e && linked(e.id)}
        {used.length > 0 && (
          <div className="border-t pt-3">
            <p className="text-sm font-semibold">이 기록을 근거로 쓴 예측</p>
            <ul className="list-disc pl-5 text-base break-keep">{used.map((f) => <li key={f.id}>{f.statement} (가능성 {f.revised_level ?? f.level})</li>)}</ul>
          </div>
        )}
        {e?.case_id && <button type="button" className="mt-3 min-h-11 text-base text-primary underline" onClick={() => goCase(e.case_id!)}>이 사건 전체 보기</button>}
      </div>
    </dialog>
  );
}

/** 누르면 그 기록이 열리는 번호들 */
export function RecordLinks({ ids, open }: { ids: number[]; open: (id: number) => void }) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {ids.map((id) => <button key={id} type="button" className="min-h-9 rounded border px-2.5 text-sm text-primary underline" onClick={() => open(id)}>{id}번</button>)}
    </span>
  );
}

/** 사건 하나의 이어짐: 기록 → 예측 → 대응안 → 결정 */
export function CaseChain({ caseId, data, today, open, goTab }: {
  caseId: number; data: HqData; today: string; open: (id: number) => void; goTab: (tab: string) => void;
}) {
  const events = data.events.filter((e) => e.case_id === caseId && !e.voided_at);
  const next = events.filter((e) => e.kind !== "행동" && !e.outcome && e.due_on).sort((a, b) => a.due_on!.localeCompare(b.due_on!))[0];
  const fc = data.forecasts.filter((f) => f.case_id === caseId);
  const op = data.options.filter((o) => o.case_id === caseId && o.status !== "접음");
  const chosen = op.filter((o) => o.status === "채택");
  const label = "text-sm font-semibold";
  return (
    <ol className="space-y-3 border-l-2 border-primary pl-3">
      <li><p className={label}>1. 확인한 것</p><p className="text-base">기록 {events.length}건 (사실 {events.filter((e) => e.label === "사실").length}건)</p>
        {next && <button type="button" className="min-h-9 text-left text-base underline break-keep" onClick={() => open(next.id)}>다음 날짜 {day(next.due_on)}, {left(next.due_on!, today)}</button>}</li>
      <li className="space-y-1"><p className={label}>2. 예측</p>
        {fc.length === 0 ? <p className="text-base text-destructive">아직 없습니다</p> : fc.map((f) => (
          <div key={f.id}><p className="text-base break-keep">{f.statement} <b>가능성 {f.revised_level ?? f.level}</b></p>
            {!!f.basis_events?.length && <RecordLinks ids={f.basis_events} open={open} />}</div>
        ))}</li>
      <li><p className={label}>3. 결정</p>
        {chosen.length > 0 ? chosen.map((o) => <p key={o.id} className="text-base break-keep"><b>{o.tier}</b> {o.todo}</p>)
          : <button type="button" className="min-h-9 text-left text-base text-destructive underline" onClick={() => goTab("option")}>{op.length > 0 ? `아직 고르지 않았습니다. 대응안 ${op.length}개 보기` : "대응안이 아직 없습니다"}</button>}</li>
    </ol>
  );
}
