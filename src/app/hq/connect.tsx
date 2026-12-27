"use client";

import { useEffect, useMemo, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { HqCaseSuggest, HqData, HqEvent, HqFlow, HqRecordLinks, HqTopic, HqTopicDoc } from "@/lib/hq";
import { RecordLine } from "./now";

/** 상황실 「연결」 탭: 주제로 묶어 보기, 사건마다 어디서 끊겼나, 사건이 없는 기록에 사건 붙이기 */

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/hq", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? `요청 실패 (${res.status})`);
  return json as T;
}
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const day = (iso: string | null) => (iso ? `${Number(iso.slice(0, 4))}.${Number(iso.slice(5, 7))}.${Number(iso.slice(8, 10))}` : "날짜 모름");
const newest = (a: HqEvent, b: HqEvent) => (b.happened_on ?? "").localeCompare(a.happened_on ?? "") || b.id - a.id;
const chip = (on: boolean) => `min-h-11 rounded-full border px-3 text-base ${on ? "border-primary bg-primary font-medium text-primary-foreground" : "bg-card"}`;
const count = (list: string[]) => [...list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);

/** 열 때 한 번 부른다. key 를 바꾸면 새로 부른다 */
function useCall<T>(body: Record<string, unknown> | null, key: string) {
  const [got, setGot] = useState<{ key: string; data?: T; error?: string } | null>(null);
  useEffect(() => {
    if (!body) return;
    let alive = true;
    call<T>(body).then((data) => { if (alive) setGot({ key, data }); }).catch((e) => { if (alive) setGot({ key, error: msg(e) }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- body 는 key 가 같으면 같은 요청이다
  }, [key]);
  return got?.key === key ? got : null;
}

const State = ({ got, name }: { got: { error?: string } | null; name: string }) =>
  got?.error ? <p role="alert" className="py-2 text-sm font-medium text-destructive">{name}을(를) 불러오지 못했습니다: {got.error}</p>
    : got ? null : <p className="py-2 text-sm text-muted-foreground">불러오는 중...</p>;

function Box({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-xl border bg-card px-4 py-3">
      <h2 className="text-lg font-bold">{title}</h2>
      {note && <p className="text-sm text-muted-foreground break-keep">{note}</p>}
      {children}
    </section>
  );
}

function TopicView({ topic, topics, data, password, open, goCase, pick }: {
  topic: HqTopic; topics: HqTopic[]; data: HqData; password: string;
  open: (id: number) => void; goCase: (id: number) => void; pick: (id: number) => void;
}) {
  const [org, setOrg] = useState("");
  const [n, setN] = useState(10);
  const docs = useCall<{ docs: HqTopicDoc[] }>({ action: "topic-docs", password, key: topic.key }, topic.key);
  const ids = useMemo(() => new Set(topic.events), [topic]);
  const all = useMemo(() => data.events.filter((e) => ids.has(e.id) && !e.voided_at).sort(newest), [data.events, ids]);
  const list = org ? all.filter((e) => e.org === org) : all;
  const orgs = count(all.map((e) => e.org));
  const years = count(all.filter((e) => e.happened_on).map((e) => e.happened_on!.slice(0, 4))).sort((a, b) => a[0].localeCompare(b[0])).slice(-6);
  const most = Math.max(1, ...years.map(([, c]) => c));
  const dues = all.filter((e) => e.kind !== "행동" && !e.outcome && e.due_on).sort((a, b) => a.due_on!.localeCompare(b.due_on!));
  const forecasts = data.forecasts.filter((f) => !f.result && f.basis_events?.some((id) => ids.has(id)));
  const cases = count(all.filter((e) => e.case_id).map((e) => String(e.case_id))).slice(0, 4);
  const near = topics.filter((t) => t.id !== topic.id).map((t) => ({ t, c: t.events.filter((id) => ids.has(id)).length }))
    .filter((x) => x.c >= 3).sort((a, b) => b.c - a.c).slice(0, 5);
  const head = "pt-2 text-sm font-semibold";
  return (
    <div className="space-y-2 border-t pt-3">
      <p className="text-base break-keep"><b>{topic.name}</b> 기록 {all.length}건, 그 가운데 「사실」로 적은 것 {all.filter((e) => e.label === "사실").length}건</p>

      <p className={head}>해마다 쌓인 기록</p>
      <ul className="space-y-1">
        {years.map(([y, c]) => (
          <li key={y} className="flex items-center gap-2 text-sm tabular-nums">
            <span className="w-10">{y}</span>
            <span className="h-3 rounded-sm bg-primary" style={{ width: `${(c / most) * 60}%` }} aria-hidden />
            <span>{c}건</span>
          </li>
        ))}
      </ul>

      {dues.length > 0 && <><p className={head}>남은 약속과 기한</p><ul className="divide-y">{dues.slice(0, 3).map((e) => <RecordLine key={e.id} e={e} open={open} due />)}</ul></>}
      {forecasts.length > 0 && (
        <><p className={head}>이 주제의 기록에 기댄 예측</p>
          <ul className="list-disc space-y-1 pl-5 text-base break-keep">{forecasts.map((f) => <li key={f.id}>{f.statement} <b>가능성 {f.revised_level ?? f.level}</b></li>)}</ul></>
      )}
      {cases.length > 0 && (
        <><p className={head}>걸려 있는 사건</p>
          <ul>{cases.map(([id, c]) => {
            const k = data.cases.find((x) => x.id === Number(id));
            return k && <li key={id}><button type="button" className="min-h-11 text-left text-base underline break-keep" onClick={() => goCase(k.id)}>{k.title}</button> <span className="text-sm text-muted-foreground">{c}건</span></li>;
          })}</ul></>
      )}
      {near.length > 0 && (
        <><p className={head}>같은 기록에 함께 나온 주제</p>
          <div className="flex flex-wrap gap-2">{near.map(({ t, c }) => <button key={t.id} type="button" className={chip(false)} onClick={() => pick(t.id)}>{t.name} {c}</button>)}</div></>
      )}

      <p className={head}>기록</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={chip(!org)} onClick={() => { setOrg(""); setN(10); }}>모두 {all.length}</button>
        {orgs.map(([o, c]) => <button key={o} type="button" className={chip(org === o)} onClick={() => { setOrg(o); setN(10); }}>{o} {c}</button>)}
      </div>
      <ul className="divide-y">{list.slice(0, n).map((e) => <RecordLine key={e.id} e={e} open={open} />)}</ul>
      {list.length > n && <Button variant="outline" className="h-11 w-full text-base" onClick={() => setN(n + 20)}>더 보기 (남은 {list.length - n}건)</Button>}

      <p className={head}>제목에 이 주제가 나온 공공자료</p>
      <State got={docs} name="공공자료" />
      {docs?.data && (docs.data.docs.length === 0 ? <p className="text-sm text-muted-foreground">없습니다</p> : (
        <ul className="divide-y">
          {docs.data.docs.slice(0, 8).map((d) => (
            <li key={d.id} className="py-2">
              <a href={d.url} target="_blank" rel="noreferrer" className="text-base underline break-keep">{d.title} <ExternalLink className="inline size-3.5" /></a>
              <p className="text-sm text-muted-foreground">{day(d.posted_on)}{d.linked && ", 기록에 이어짐"}</p>
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

function Flow({ password, data, goCase }: { password: string; data: HqData; goCase: (id: number) => void }) {
  const got = useCall<{ rows: HqFlow[] }>({ action: "flow", password }, `flow${data.events.length}-${data.forecasts.length}-${data.options.map((o) => o.status).join("")}`);
  const rows = got?.data?.rows.filter((r) => r.status !== "종료") ?? [];
  const groups = count(rows.map((r) => r.broken_at));
  return (
    <Box title="사건마다 어디서 멈췄나" note="기록이 예측, 대응안, 결정, 결과까지 이어지는지 봅니다. 사건을 누르면 열립니다.">
      <State got={got} name="사건 흐름" />
      {groups.map(([g, c]) => (
        <details key={g} className="border-t py-1">
          <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold">{g} <span className="ml-2 font-normal text-muted-foreground">{c}건</span></summary>
          <ul className="divide-y">
            {rows.filter((r) => r.broken_at === g).map((r) => (
              <li key={r.case_id}>
                <button type="button" className="w-full py-2 text-left" onClick={() => goCase(r.case_id)}>
                  <span className="block text-base break-keep">{r.title}</span>
                  <span className="block text-sm text-muted-foreground break-keep">
                    기록 {r.n_events}, 절차 {r.n_patterns}, 예측 {r.n_forecasts}, 대응안 {r.n_options}, 채택 {r.n_picked}
                    {r.next_on && `, 다음 날짜 ${day(r.next_on)}`}
                    {r.n_forecasts > 0 && r.new_since_look > 0 && `. 예측을 본 뒤 새 기록 ${r.new_since_look}건`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </Box>
  );
}

/** 사건이 없는 기록. 추천은 낱말로 한 것이라 틀릴 수 있어 사람이 누를 때만 넣는다 */
function Orphans({ password, data, open, act }: {
  password: string; data: HqData; open: (id: number) => void; act: (action: string, d: Record<string, unknown>) => Promise<boolean>;
}) {
  const [n, setN] = useState(5);
  const [busy, setBusy] = useState(0);
  const got = useCall<{ rows: HqCaseSuggest[] }>({ action: "case-suggest", password }, "suggest");
  const by = new Map((got?.data?.rows ?? []).map((r) => [r.event_id, r]));
  const list = data.events.filter((e) => !e.case_id && !e.voided_at)
    .sort((a, b) => Number(by.get(b.id)?.sure ?? false) - Number(by.get(a.id)?.sure ?? false) || newest(a, b));
  if (list.length === 0) return null;
  return (
    <Box title={`사건에 넣지 않은 기록 (${list.length}건)`} note="어느 사건에도 들어 있지 않아 사건철에서 보이지 않는 기록입니다. 추천은 낱말을 보고 고른 것이라 틀릴 수 있습니다.">
      {got?.error && <State got={got} name="추천" />}
      <ul className="divide-y">
        {list.slice(0, n).map((e) => {
          const s = by.get(e.id);
          return (
            <li key={e.id} className="space-y-1 py-1">
              <ul><RecordLine e={e} open={open} /></ul>
              <form className="flex gap-2 pb-2" onSubmit={async (x) => {
                x.preventDefault();
                const case_id = Number(new FormData(x.currentTarget).get("case_id"));
                if (!case_id) return;
                setBusy(e.id);
                await act("event-case", { id: e.id, case_id });
                setBusy(0);
              }}>
                <select key={s?.case_id ?? 0} name="case_id" aria-label="사건" defaultValue={s?.case_id ?? ""} className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-base">
                  <option value="">사건 고르기</option>
                  {data.cases.map((c) => <option key={c.id} value={c.id}>{c.id === s?.case_id ? "추천: " : ""}{c.title}</option>)}
                </select>
                <Button type="submit" variant="outline" className="h-11" disabled={busy === e.id}>{busy === e.id ? "넣는 중" : "넣기"}</Button>
              </form>
            </li>
          );
        })}
      </ul>
      {list.length > n && <Button variant="outline" className="h-11 w-full text-base" onClick={() => setN(n + 10)}>더 보기</Button>}
    </Box>
  );
}

export function Connect({ data, password, open, goCase, act }: {
  data: HqData; password: string; open: (id: number) => void; goCase: (id: number) => void;
  act: (action: string, d: Record<string, unknown>) => Promise<boolean>;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const got = useCall<{ topics: HqTopic[] }>({ action: "topics", password }, `topics${data.events.length}`);
  const topics = [...(got?.data?.topics ?? [])].filter((t) => t.events.length > 0).sort((a, b) => b.events.length - a.events.length);
  const topic = topics.find((t) => t.id === picked);
  return (
    <div className="space-y-4">
      <Box title="주제로 보기" note="사건이나 기관이 달라도 같은 주제의 기록을 한곳에 모읍니다. 본문의 낱말로 자동으로 이은 것이라 드물게 어긋날 수 있습니다.">
        <State got={got} name="주제" />
        <div className="flex flex-wrap gap-2">
          {topics.slice(0, more ? topics.length : 12).map((t) => (
            <button key={t.id} type="button" aria-pressed={t.id === picked} className={chip(t.id === picked)} onClick={() => setPicked(t.id === picked ? null : t.id)}>
              {t.name} <span className="tabular-nums">{t.events.length}</span>
            </button>
          ))}
          {topics.length > 12 && <button type="button" className="min-h-11 px-2 text-base underline" onClick={() => setMore(!more)}>{more ? "접기" : `${topics.length - 12}개 더`}</button>}
        </div>
        {topic && <TopicView key={topic.id} topic={topic} topics={topics} data={data} password={password} open={open} goCase={goCase} pick={setPicked} />}
      </Box>
      <Flow password={password} data={data} goCase={goCase} />
      <Orphans password={password} data={data} open={open} act={act} />
    </div>
  );
}

/** 기록 한 건에 이어진 것 */
export function Linked({ id, data, password, open }: { id: number; data: HqData; password: string; open: (id: number) => void }) {
  const got = useCall<HqRecordLinks>({ action: "record-links", password, id }, `r${id}`);
  const r = got?.data;
  const rows = (r?.links ?? []).map((l) => ({ l, e: data.events.find((e) => e.id === l.id) })).filter((x) => x.e && !x.e.voided_at);
  return (
    <div className="space-y-2 border-t pt-3">
      <p className="text-sm font-semibold">이어진 것</p>
      <State got={got} name="이어진 것" />
      {r && (
        <>
          {r.topics.length > 0 && <p className="text-base break-keep">주제: {r.topics.join(", ")}</p>}
          {r.units.length > 0 && <p className="text-base break-keep">부서: {[...new Set(r.units)].join(", ")}</p>}
          {r.sources.length > 0 && (
            <ul className="space-y-1 text-base">
              {r.sources.map((s, i) => <li key={i} className="break-all">자료: {s.url ? <a href={s.url} target="_blank" rel="noreferrer" className="underline">{s.title} <ExternalLink className="inline size-3.5" /></a> : s.title}</li>)}
            </ul>
          )}
          {rows.length > 0 && <ul className="divide-y">{rows.slice(0, 15).map(({ l, e }) => <RecordLine key={l.id} e={e!} open={open} tag={l.kind} />)}</ul>}
          {rows.length > 15 && <p className="text-sm text-muted-foreground">이어진 기록 {rows.length}건 가운데 15건만 보입니다</p>}
          {rows.length + r.topics.length + r.sources.length === 0 && <p className="text-sm text-muted-foreground">아직 이어진 것이 없습니다</p>}
        </>
      )}
    </div>
  );
}
