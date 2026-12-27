"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DOC_PAGE, DOC_VIEWS, type HqCase, type HqDoc, type HqNotice, type HqNoticeState, type HqSource } from "@/lib/hq";

/** 상황실 「공공자료」 탭: 공공기관이 공개한 자료를 찾아보고 사건에 넣는다 */

const selectCls = "h-11 w-full rounded-md border border-input bg-background px-3 text-base";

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
const when = (iso: string) => new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

function SourceStatus({ sources, error }: { sources: HqSource[] | null; error: string }) {
  const [open, setOpen] = useState(false);
  if (error) return <p role="alert" className="text-sm font-medium text-destructive">자료원 상태를 불러오지 못했습니다: {error}</p>;
  if (!sources) return <p className="text-sm text-muted-foreground">자료원 상태를 불러오는 중...</p>;
  const auto = sources.filter((s) => s.auto);
  const bad = auto.filter((s) => s.state === "확인 못 함");
  const line = (s: HqSource) => (
    <li key={s.key} className="border-b py-2 last:border-b-0">
      <p className="text-sm font-medium break-keep">
        <a href={s.url} target="_blank" rel="noreferrer" className="underline">{s.org}, {s.name}</a>
      </p>
      <p className={`text-sm break-keep ${s.state === "확인 못 함" ? "font-medium text-destructive" : "text-muted-foreground"}`}>
        {s.state === "새 자료 있음" ? `새 자료 ${s.added}건` : s.state}
        {!s.auto && s.note && `. ${s.note}`}
        {s.state === "확인 못 함" && ` (${s.error ?? "하루 넘게 확인 기록이 없음"})`}
        {s.auto && (s.last_ok_at ? `, 마지막 성공 ${when(s.last_ok_at)}` : ", 아직 성공한 적 없음")}
        {s.dropped > 0 && `, 못 읽은 줄 ${s.dropped}`}
        {s.gap && ", 놓친 글이 있을 수 있음"}
      </p>
    </li>
  );
  return (
    <div className="space-y-1">
      <button className="w-full text-left text-sm break-keep" onClick={() => setOpen(!open)} aria-expanded={open}>
        자동으로 읽는 곳 {auto.length}곳 중 <b>{auto.length - bad.length}곳 확인</b>
        {bad.length > 0 && <>, <b className="text-destructive">확인 못 함 {bad.length}곳</b></>}
        , 사람이 볼 곳 {sources.length - auto.length}곳 <span className="underline">{open ? "접기" : "펼치기"}</span>
      </button>
      {open && <ul>{[...bad, ...auto.filter((s) => s.state !== "확인 못 함"), ...sources.filter((s) => !s.auto)].map(line)}</ul>}
    </div>
  );
}

/** 부산·창원 공지 게시판. 사무실 PC 가 하루 한 번 읽는다 */
function Notices({ state, notices }: { state: HqNoticeState[]; notices: HqNotice[] }) {
  const bad = state.filter((s) => s.state !== "확인함");
  return (
    <details className="rounded-md border px-3 py-2">
      <summary className="min-h-9 cursor-pointer text-base font-semibold break-keep">
        부산·창원 공지 게시판 {state.length}곳{bad.length > 0 ? <span className="text-destructive">, 확인 못 함 {bad.length}곳</span> : ", 모두 확인"}
      </summary>
      <ul className="py-1 text-sm text-muted-foreground">
        {state.map((s) => (
          <li key={`${s.org}${s.board}`} className={s.state === "확인함" ? "" : "font-medium text-destructive"}>
            {s.org} {s.board}: {s.state}{s.last_ok_at ? `, 마지막 성공 ${when(s.last_ok_at)}` : ""}{s.error ? ` (${s.error})` : ""}
          </li>
        ))}
      </ul>
      <ul className="divide-y">
        {notices.map((n) => (
          <li key={n.id} className="py-2">
            <p className="text-sm text-muted-foreground">{n.org} {n.board}, {day(n.posted_on)}</p>
            {n.url ? <a href={n.url} target="_blank" rel="noreferrer" className="text-base underline break-keep">{n.title}</a> : <p className="text-base break-keep">{n.title}</p>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function DocItem({ d, src, cases, password, onTaken }: {
  d: HqDoc; src?: HqSource; cases: HqCase[]; password: string; onTaken: (id: number, caseId: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const taken = cases.find((c) => c.id === d.case_id);
  return (
    <li className="space-y-1 border-b py-3 last:border-b-0">
      <p className="text-sm text-muted-foreground">
        {src?.org ?? d.source}, {d.kind}, {day(d.posted_on)}
        {d.grade && d.grade !== "보관" && <b className="text-foreground"> {d.grade}</b>}
        {d.hit && !d.grade && !d.backlog && " (아직 안 읽음)"}
      </p>
      <p className="text-base font-semibold break-keep">{d.title}</p>
      {d.summary && <p className="text-sm break-keep">{d.summary}</p>}
      {d.grade_note && <p className="text-sm break-keep">까닭: {d.grade_note}</p>}
      {d.old_title && d.old_title !== d.title && <p className="text-sm text-muted-foreground break-keep">바뀌기 전 제목: {d.old_title}</p>}
      {d.url.startsWith("https://www.g2b.go.kr/#") && <p className="text-xs text-muted-foreground">바로 가는 주소가 없습니다. 나라장터에서 위 번호로 찾으세요.</p>}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <a href={d.url} target="_blank" rel="noreferrer" className={buttonVariants({ size: "sm", variant: "outline" })}>원문 열기 <ExternalLink className="size-3.5" /></a>
        {d.case_id ? <span className="text-sm text-muted-foreground">사건에 넣음{taken && `: ${taken.title}`}</span>
          : !open && <Button size="sm" variant="outline" onClick={() => setOpen(true)}>사건에 넣기</Button>}
      </div>
      {open && !d.case_id && (
        <form
          className="space-y-2 rounded-md border p-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const case_id = Number(new FormData(e.currentTarget).get("case_id"));
            setBusy(true);
            setError("");
            try {
              await call({ action: "doc-take", password, id: d.id, case_id });
              onTaken(d.id, case_id);
            } catch (err) {
              setError(msg(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="block space-y-1 text-sm">
            <span className="font-medium">어느 사건에 넣을까요</span>
            <select name="case_id" className={selectCls}>{cases.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
          </label>
          {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>{busy ? "넣는 중..." : "넣기"}</Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>닫기</Button>
          </div>
        </form>
      )}
    </li>
  );
}

export function PublicDocs({ password, cases, onTaken }: { password: string; cases: HqCase[]; onTaken: () => void }) {
  const [sources, setSources] = useState<HqSource[] | null>(null);
  const [srcError, setSrcError] = useState("");
  const [board, setBoard] = useState<{ state: HqNoticeState[]; notices: HqNotice[] } | null>(null);
  const [filter, setFilter] = useState({ q: "", org: "", view: DOC_VIEWS[0] as string });
  const [docs, setDocs] = useState<HqDoc[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (f: typeof filter, p: number, live: () => boolean = () => true) => {
    setBusy(true);
    setError("");
    try {
      const r = await call<{ docs: HqDoc[]; total: number }>({ action: "docs", password, ...f, page: p });
      if (!live()) return;
      setDocs((old) => (p === 0 ? r.docs : [...old, ...r.docs.filter((d) => !old.some((o) => o.id === d.id))]));
      setTotal(r.total);
      setPage(p);
    } catch (e) {
      if (live()) setError(msg(e));
    } finally {
      if (live()) setBusy(false);
    }
  }, [password]);

  useEffect(() => {
    let on = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 거르기를 바꾸면 새로 부른다
    void load(filter, 0, () => on);
    return () => { on = false; };
  }, [filter, load]);
  useEffect(() => {
    call<{ sources: HqSource[]; noticeState: HqNoticeState[]; notices: HqNotice[] }>({ action: "doc-sources", password })
      .then((r) => { setSources(r.sources); setBoard({ state: r.noticeState, notices: r.notices }); }).catch((e) => setSrcError(msg(e)));
  }, [password]);

  const orgs = [...new Set((sources ?? []).filter((s) => s.auto).map((s) => s.org))].sort((a, b) => a.localeCompare(b, "ko"));
  const blind = (sources ?? []).filter((s) => s.auto && s.state === "확인 못 함" && (!filter.org || s.org === filter.org));

  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <p className="text-sm text-muted-foreground break-keep">
          공공기관이 누리집에 공개한 자료의 제목과 주소입니다. 기관끼리 주고받은 비공개 공문은 여기에 없습니다.
        </p>
        <form
          className="flex gap-2"
          onSubmit={(e) => { e.preventDefault(); setFilter({ ...filter, q: String(new FormData(e.currentTarget).get("q") ?? "").trim() }); }}
        >
          <Input name="q" aria-label="찾을 말" placeholder="찾을 말 (예: 상금)" className="h-11 text-base" maxLength={100} />
          <Button type="submit" className="h-11" aria-label="찾기"><Search className="size-4" /></Button>
        </form>
        <div className="grid grid-cols-2 gap-2">
          <select aria-label="기관" className={selectCls} value={filter.org} onChange={(e) => setFilter({ ...filter, org: e.target.value })}>
            <option value="">모든 기관</option>
            {orgs.map((o) => <option key={o}>{o}</option>)}
          </select>
          <select aria-label="보기" className={selectCls} value={filter.view} onChange={(e) => setFilter({ ...filter, view: e.target.value })}>
            {DOC_VIEWS.map((v) => <option key={v}>{v}</option>)}
          </select>
        </div>
        <SourceStatus sources={sources} error={srcError} />
        {board && <Notices {...board} />}
        {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
        {total !== null && !error && <p className="text-sm font-medium">{total.toLocaleString()}건 중 {docs.length}건 표시{filter.q && filter.view === "관련 자료" && " (모아 둔 자료 전체에서 찾음)"}</p>}
        {!busy && !error && docs.length === 0 && (
          <p className="py-3 text-sm break-keep">
            모아 둔 자료에는 없습니다. {blind.length > 0 ? `${blind.length}곳은 확인하지 못했으므로 "없다"는 뜻은 아닙니다.` : "우리가 읽는 곳에서 못 찾았다는 뜻입니다."}
          </p>
        )}
        <ul className={busy && page === 0 ? "opacity-50" : ""}>
          {docs.map((d) => (
            <DocItem key={d.id} d={d} src={sources?.find((s) => s.key === d.source)} cases={cases} password={password}
              onTaken={(id, caseId) => { setDocs((old) => old.map((x) => (x.id === id ? { ...x, case_id: caseId } : x))); onTaken(); }} />
          ))}
        </ul>
        {busy && <p className="text-sm text-muted-foreground">불러오는 중...</p>}
        {total !== null && docs.length < total && !busy && (
          <Button variant="outline" className="h-11 w-full" onClick={() => load(filter, page + 1)}>더 보기 ({Math.min(DOC_PAGE, total - docs.length)}건)</Button>
        )}
      </CardContent>
    </Card>
  );
}
