"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { FileUp, Loader2, Paperclip, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getSupabase } from "@/lib/supabase";
import { FILE_BUCKET, FILE_EXT, FILE_MAX_BYTES, FILE_MAX_COUNT, FILE_STUCK_MS, type HqCase, type HqFile } from "@/lib/hq";

/**
 * 자료함: 파일이나 들은 말을 분류하지 않고 던져 넣는 곳.
 * AI 초안은 사람이 '맞음'을 눌러야 정식 기록이 된다.
 */

export async function postFiles<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/hq/files", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? `요청 실패 (${res.status})`);
  return json as T;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const area = "w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";
const when = (iso: string) => new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const day = (iso: string) => { const [y, m, d] = iso.split("-"); return `${y}.${Number(m)}.${Number(d)}`; };

/** 사진은 글자가 읽히는 크기로 줄여 JPG 로 바꾼다 (아이폰 HEIC 포함) */
async function prepare(file: File): Promise<File> {
  if (!file.type.startsWith("image/") && !/\.(heic|heif)$/i.test(file.name)) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.88));
    if (!blob) throw new Error();
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    throw new Error(`"${file.name}" 사진을 열지 못했습니다. 화면을 캡처해 올려주세요`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function sha256(file: File): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(d), (n) => n.toString(16).padStart(2, "0")).join("");
}

export function useFiles(password: string | null) {
  const [files, setFiles] = useState<{ open: HqFile[]; done: HqFile[] } | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(async () => {
    if (!password) return;
    try {
      setFiles(await postFiles({ action: "list", password }));
      setError("");
    } catch (e) {
      setError(msg(e));
    }
  }, [password]);
  const reading = !!files?.open.some((f) => f.status === "읽는 중" || f.status === "대기");
  useEffect(() => {
    const first = setTimeout(() => void reload(), 0);
    return () => clearTimeout(first);
  }, [reload]);
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => void reload(), 5000);
    return () => clearInterval(t);
  }, [reading, reload]);
  return { files, error, reload };
}

export function OpenOriginal({ id, password, label = "원본 보기" }: { id: number; password: string; label?: string }) {
  const [links, setLinks] = useState<{ files: { name: string; url: string }[]; memo: string | null } | null>(null);
  const [error, setError] = useState("");
  if (!links) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <button type="button" className="inline-flex items-center gap-1 text-sm underline" onClick={async () => {
          setError("");
          try { setLinks(await postFiles({ action: "open", id, password })); } catch (e) { setError(msg(e)); }
        }}><Paperclip className="size-3.5" /> {label}</button>
        {error && <span className="text-sm text-destructive">{error}</span>}
      </span>
    );
  }
  return (
    <span className="block space-y-1 text-sm">
      {links.files.map((f) => <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="block break-all underline">{f.name}</a>)}
      {links.memo && <span className="block whitespace-pre-wrap break-keep rounded bg-muted p-2">{links.memo}</span>}
      <button type="button" className="text-muted-foreground underline" onClick={() => setLinks(null)}>접기</button>
    </span>
  );
}

function DropForm({ password, onDone }: { password: string; onDone: () => Promise<void> }) {
  const [picked, setPicked] = useState<File[]>([]);
  const [memo, setMemo] = useState("");
  const [together, setTogether] = useState(false);
  const [busy, setBusy] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const add = (l: FileList | null) => { if (l?.length) setPicked((p) => [...p, ...Array.from(l)].slice(0, FILE_MAX_COUNT)); };

  async function send() {
    const groups: File[][] = picked.length === 0 ? [[]] : together ? [picked] : picked.map((f) => [f]);
    const bad: string[] = [];
    const left: File[] = [];
    for (const [n, group] of groups.entries()) {
      setBusy(groups.length > 1 ? `올리는 중 ${n + 1}/${groups.length}` : "올리는 중");
      try {
        const paths: string[] = [], names: string[] = [], hashes: string[] = [];
        for (const raw of group) {
          const file = await prepare(raw);
          if (file.size > FILE_MAX_BYTES) throw new Error(`"${raw.name}" 파일이 너무 큽니다 (30MB까지)`);
          const signed = await postFiles<{ path: string; token: string }>({ action: "sign", password, name: file.name, size: file.size });
          const { error } = await getSupabase().storage.from(FILE_BUCKET)
            .uploadToSignedUrl(signed.path, signed.token, file, { contentType: file.type || "application/octet-stream" });
          if (error) throw new Error(`"${raw.name}" 올리기 실패: ${error.message}`);
          paths.push(signed.path);
          names.push(raw.name);
          hashes.push(await sha256(raw));
        }
        await postFiles({ action: "create", password, memo, paths, names, hashes });
      } catch (e) {
        bad.push(group.length === 1 && !msg(e).includes(group[0].name) ? `${group[0].name}: ${msg(e)}` : msg(e));
        left.push(...group);
      }
    }
    setBusy("");
    setErrors(bad);
    setPicked(left);
    if (!bad.length) { setMemo(""); setTogether(false); }
    await onDone();
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-lg">자료 넣기</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground break-keep">분류하지 않고 그냥 넣으세요. AI가 읽고 어느 사건인지, 무엇이 새로운지, 무엇을 하면 좋은지 초안을 만듭니다.</p>
        <input ref={input} type="file" multiple className="hidden" aria-label="파일 고르기" accept={["image/*", ".heic", ".heif", ...FILE_EXT.map((e) => `.${e}`)].join(",")}
          onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
        <button type="button" disabled={!!busy} onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); if (!busy) add(e.dataTransfer.files); }}
          className={`flex w-full flex-col items-center gap-1 rounded-md border-2 border-dashed px-4 py-6 ${over ? "border-primary bg-muted" : "border-input"}`}>
          <FileUp className="size-6" />
          <span className="text-base font-medium">파일 고르기</span>
          <span className="text-sm text-muted-foreground break-keep">PDF, 사진, 한글, 워드, 엑셀, 텍스트</span>
        </button>
        {picked.length > 0 && (
          <ul className="space-y-1 text-sm">
            {picked.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 break-all">{f.name}</span>
                <button type="button" aria-label={`${f.name} 빼기`} disabled={!!busy} className="p-2" onClick={() => setPicked((p) => p.filter((_, x) => x !== i))}><X className="size-4" /></button>
              </li>
            ))}
          </ul>
        )}
        {picked.length > 1 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-5" checked={together} onChange={(e) => setTogether(e.target.checked)} /> 한 문서를 여러 장 찍은 것입니다
          </label>
        )}
        <label className="block space-y-1 text-sm">
          <span className="font-medium">들은 말이나 메모 (없어도 됩니다)</span>
          <textarea rows={3} className={area} value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="예: 오늘 운영팀장이 전화로 1월에 준다고 말함" />
        </label>
        {errors.map((e) => <p key={e} role="alert" className="text-sm font-medium text-destructive break-keep">{e}</p>)}
        <Button size="lg" className="h-12 w-full text-base" disabled={!!busy || (!picked.length && memo.trim().length < 5)} onClick={send}>
          {busy || "넣기"}
        </Button>
        <p className="text-xs text-muted-foreground break-keep">원본은 비밀번호가 있어야 열리는 곳에 보관합니다. 읽는 동안 내용이 AI 회사(Anthropic)로 전송됩니다.</p>
      </CardContent>
    </Card>
  );
}

function Check({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex gap-3 border-b py-3 last:border-b-0">
      <input type="checkbox" className="mt-1 size-5 shrink-0" checked={on} onChange={(e) => set(e.target.checked)} />
      <span className="min-w-0 flex-1 space-y-0.5 break-keep">{children}</span>
    </label>
  );
}

const Head = ({ children }: { children: React.ReactNode }) => <p className="pt-2 text-sm font-semibold">{children}</p>;

function Draft({ f, cases, password, onDone }: { f: HqFile; cases: HqCase[]; password: string; onDone: (caseId?: number) => Promise<void> }) {
  const d = f.result!;
  const [target, setTarget] = useState(d.case_id ? String(d.case_id) : d.new_case ? "new" : "");
  const [ev, setEv] = useState(() => new Set(d.events.map((_, i) => i)));
  const [op, setOp] = useState(() => new Set(d.options.map((_, i) => i)));
  const [fc, setFc] = useState(!!d.forecast);
  const [fix, setFix] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const toggle = (s: Set<number>, i: number, v: boolean) => { const n = new Set(s); if (v) n.add(i); else n.delete(i); return n; };
  async function call(body: Record<string, unknown>, go = false) {
    setBusy(true);
    setError("");
    try {
      const r = await postFiles<{ case_id?: number }>({ ...body, id: f.id, password });
      await onDone(go ? r.case_id : undefined);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <p className="text-base font-semibold break-keep">{d.title}</p>
      <p className="text-sm text-muted-foreground">{[d.from, d.doc_date && day(d.doc_date)].filter(Boolean).join(", ")}</p>
      <p className="text-base break-keep">{d.summary}</p>
      <OpenOriginal id={f.id} password={password} />
      {d.unreadable && <p className="rounded-md bg-amber-100 p-2 text-sm text-amber-900 break-keep dark:bg-amber-950 dark:text-amber-200"><b>못 읽은 곳</b> {d.unreadable}</p>}
      {d.compare.length > 0 && (<><Head>전에 있던 기록과 견주면</Head><ul className="list-disc space-y-1 pl-5 text-sm break-keep">{d.compare.map((c) => <li key={c}>{c}</li>)}</ul></>)}
      {d.questions.length > 0 && (<><Head>확인해 주실 것</Head><ul className="list-disc space-y-1 pl-5 text-sm break-keep">{d.questions.map((c) => <li key={c}>{c}</li>)}</ul></>)}

      <label className="block space-y-1 pt-2 text-sm">
        <span className="font-semibold">넣을 사건</span>
        <select className={area} value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">사건을 골라주세요</option>
          {d.new_case && <option value="new">새 사건: {d.new_case.title}</option>}
          {cases.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        {d.case_reason && <span className="block text-muted-foreground break-keep">{d.case_reason}</span>}
      </label>

      {d.events.length > 0 && (<div><Head>남길 기록</Head>{d.events.map((e, i) => (
        <Check key={i} on={ev.has(i)} set={(v) => setEv((s) => toggle(s, i, v))}>
          <span className="block text-sm text-muted-foreground">{[e.org + (e.dept ? ` ${e.dept}` : ""), e.happened_on && day(e.happened_on), e.label].filter(Boolean).join(", ")}</span>
          <span className="block text-base">{e.body}</span>
          {e.due_on && <span className="block text-sm font-semibold">{e.kind} {day(e.due_on)}</span>}
          {e.where && <span className="block text-sm text-muted-foreground">자료 위치: {e.where}</span>}
        </Check>))}</div>)}
      {d.options.length > 0 && (<div><Head>할 수 있는 일</Head>{d.options.map((o, i) => (
        <Check key={i} on={op.has(i)} set={(v) => setOp((s) => toggle(s, i, v))}>
          <span className="block text-base"><b>{o.tier}</b> {o.todo}</span>
          {o.gain && <span className="block text-sm">좋은 점: {o.gain}</span>}
          {o.cost && <span className="block text-sm">부담: {o.cost}</span>}
          <span className="block text-sm">멈출 때: {o.stop_when}</span>
        </Check>))}</div>)}
      {d.forecast && (<div><Head>예측</Head>
        <Check on={fc} set={setFc}>
          <span className="block text-base">{d.forecast.statement} (가능성 {d.forecast.level})</span>
          <span className="block text-sm">이유: {d.forecast.reason}</span>
          <span className="block text-sm">다른 가능성: {d.forecast.alternative}</span>
          <span className="block text-sm">채점일 {day(d.forecast.judge_on)}</span>
        </Check></div>)}

      {error && <p role="alert" className="text-sm font-medium text-destructive break-keep">{error}</p>}
      {fix === null ? (
        <div className="flex flex-wrap gap-2 pt-1">
          <Button disabled={busy || !target} onClick={() => call({
            action: "accept", new_case: target === "new", case_id: target === "new" ? null : Number(target),
            events: [...ev], options: [...op], forecast: fc,
          }, true)}>{busy ? "처리 중..." : "맞음, 넣기"}</Button>
          <Button variant="outline" disabled={busy} onClick={() => setFix("")}>틀린 곳 알려주기</Button>
          <Button variant="ghost" disabled={busy} onClick={() => call({ action: "drop" })}>버림</Button>
        </div>
      ) : (
        <div className="space-y-2">
          <textarea rows={2} autoFocus className={area} value={fix} onChange={(e) => setFix(e.target.value)} placeholder="예: 날짜는 12일이 아니라 13일이다" />
          <div className="flex gap-2">
            <Button disabled={busy || !fix.trim()} onClick={() => call({ action: "reread", correction: fix })}>고쳐서 다시 읽기</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setFix(null)}>닫기</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Pending({ f, password, onDone }: { f: HqFile; password: string; onDone: () => Promise<void> }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // 목록을 새로 받을 때마다 다시 그려지므로 그때의 시각으로 판단하면 충분하다
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 15000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, []);
  const stuck = f.status === "읽는 중" && !!f.started_at && now - Date.parse(f.started_at) > FILE_STUCK_MS;
  const waiting = f.status === "읽는 중" && !stuck;
  const call = async (action: string) => {
    setBusy(true);
    setError("");
    try { await postFiles({ action, id: f.id, password }); await onDone(); } catch (e) { setError(msg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2">
      <p className="text-base font-medium break-all">{f.names.join(", ") || f.memo?.slice(0, 80)}</p>
      {waiting ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> 읽고 있습니다. 1~3분쯤 걸리고, 화면을 닫아도 계속됩니다.</p>
      ) : (
        <>
          <p className="text-sm font-medium text-destructive break-keep">{stuck ? "읽다가 멈춘 것 같습니다." : f.status === "대기" ? "아직 읽지 않았습니다." : f.error}</p>
          <OpenOriginal id={f.id} password={password} />
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => call("reread")}>다시 읽기</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => call("drop")}>버림</Button>
          </div>
        </>
      )}
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
    </div>
  );
}

export function FileBox({ files, error, cases, password, reload, onAccepted }: {
  files: { open: HqFile[]; done: HqFile[] } | null; error: string; cases: HqCase[]; password: string;
  reload: () => Promise<void>; onAccepted: (caseId: number) => Promise<void>;
}) {
  const [q, setQ] = useState("");
  const done = async (caseId?: number) => { await reload(); if (caseId) await onAccepted(caseId); };
  const shown = files?.done.filter((f) => !q.trim() || JSON.stringify([f.result, f.names, f.memo]).includes(q.trim())) ?? [];
  return (
    <div className="space-y-4">
      <DropForm password={password} onDone={reload} />
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      {files && files.open.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-lg">살펴볼 자료 ({files.open.length}건)</CardTitle></CardHeader>
          <CardContent>
            <p className="pb-1 text-sm text-muted-foreground break-keep">AI가 쓴 초안입니다. 날짜와 숫자를 원본과 견주어 보고 넣으세요. 넣지 않을 것은 체크를 푸세요.</p>
            <ul>{files.open.map((f) => (
              <li key={f.id} className="space-y-1 border-b py-4 last:border-b-0">
                <p className="text-xs text-muted-foreground">자료 {f.id}번, {when(f.created_at)}</p>
                {f.status === "초안" && f.result
                  ? <Draft key={f.started_at} f={f} cases={cases} password={password} onDone={done} />
                  : <Pending f={f} password={password} onDone={reload} />}
              </li>
            ))}</ul>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader><CardTitle className="text-lg">넣은 자료</CardTitle></CardHeader>
        <CardContent>
          {!files ? <p className="text-sm text-muted-foreground">불러오는 중...</p> : files.done.length === 0 ? <p className="text-sm text-muted-foreground">아직 없습니다.</p> : (
            <>
              <input className={area} value={q} onChange={(e) => setQ(e.target.value)} placeholder="찾을 말" aria-label="넣은 자료에서 찾기" />
              <ul>{shown.map((f) => (
                <li key={f.id} className="space-y-1 border-b py-3 last:border-b-0">
                  <p className="text-sm text-muted-foreground">자료 {f.id}번{f.result?.doc_date && `, ${day(f.result.doc_date)}`}, {cases.find((c) => c.id === f.case_id)?.title ?? "사건 없음"}</p>
                  <p className="text-base font-medium break-keep">{f.result?.title}</p>
                  <p className="text-sm break-keep">{f.result?.summary}</p>
                  <OpenOriginal id={f.id} password={password} />
                </li>
              ))}</ul>
              {shown.length === 0 && <p className="py-3 text-sm text-muted-foreground">찾는 말이 든 자료가 없습니다.</p>}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
