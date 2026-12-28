"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileText, Send, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { FILE_BUCKET, FILE_EXT, todayKst } from "@/lib/hq";
import { getSupabase } from "@/lib/supabase";
import {
  LETTER_CHANNELS, LETTER_TO, greeting, nextLetterNo, splitBody,
  type HqLetter, type LetterCheck, type LetterContact, type LetterFile, type LetterKind,
} from "@/lib/letter";

/**
 * 상황실 「공문」 탭: 기관에 보내는 공문을 조합 양식으로 쓰고, 직인이 찍힌 PDF 로 받는다.
 * 메일은 사람이 「승인하고 보내기」를 눌러 받는 주소를 확인한 뒤에만 나간다. ⚠️ 저장소가 public 이다. 실제 공문 내용을 이 파일에 쓰지 말 것.
 */

interface Form {
  id: number | null;
  channel: string;
  recipient: string;
  via: string;
  title: string;
  text: string;
  attachments: string;
  names: string;
  letter_date: string;
  letter_no: string;
  kind: LetterKind;
  to_email: string;
  files: LetterFile[];
}

const areaCls =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

const usedNos = (list: HqLetter[], except: number | null) =>
  list.filter((l) => l.status !== "취소" && l.id !== except).map((l) => l.letter_no);

function blank(list: HqLetter[]): Form {
  const date = todayKst();
  const to = LETTER_TO[0];
  return {
    id: null, channel: LETTER_CHANNELS[0], recipient: to.recipient, via: to.via, title: "",
    text: `${greeting(to.call)}\n2. `, attachments: "", names: "", letter_date: date, letter_no: nextLetterNo(date, usedNos(list, null)),
    kind: "일상", to_email: "", files: [],
  };
}

const lines = (s: string, by: RegExp) => s.split(by).map((x) => x.trim()).filter(Boolean);

function payload(f: Form) {
  return {
    id: f.id, channel: f.channel, recipient: f.recipient, via: f.via, title: f.title, text: f.text,
    letter_no: f.letter_no, letter_date: f.letter_date,
    attachments: lines(f.attachments, /\n/), allowed_names: lines(f.names, /[,\n]/), kind: f.kind, to_email: f.to_email, files: f.files,
  };
}

export function Letters({ password }: { password: string }) {
  const [list, setList] = useState<HqLetter[] | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [checks, setChecks] = useState<LetterCheck[] | null>(null);
  const [pdf, setPdf] = useState<{ url: string; name: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const [contacts, setContacts] = useState<LetterContact[]>([]);
  const [ready, setReady] = useState(true);

  const call = useCallback(async (body: Record<string, unknown>): Promise<Response> => {
    const res = await fetch("/api/hq/letters", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, password }),
    });
    if (res.ok) return res;
    const json = await res.json().catch(() => null);
    throw new Error(json?.error ?? `요청 실패 (${res.status})`);
  }, [password]);

  const reload = useCallback(async () => {
    const json = (await (await call({ action: "list" })).json()) as { letters: HqLetter[] };
    setList(json.letters);
  }, [call]);

  useEffect(() => {
    let alive = true;
    call({ action: "list" }).then((r) => r.json())
      .then((j: { letters: HqLetter[]; contacts: LetterContact[]; mailReady: boolean }) => {
        if (!alive) return;
        setList(j.letters); setContacts(j.contacts); setReady(j.mailReady);
      })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [call]);

  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf.url); }, [pdf]);

  const doing = async (name: string, work: () => Promise<void>) => {
    setBusy(name); setError(""); setSaved("");
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy("");
  };

  /** 글이 바뀌면 앞서 만든 PDF 와 확인 결과는 옛것이라 치운다 */
  const show = (f: Form | null) => { setForm(f); setPdf(null); setChecks(null); setSaved(""); setError(""); };
  const set = (part: Partial<Form>) => { if (form) { setForm({ ...form, ...part }); setPdf(null); setChecks(null); setSaved(""); } };

  const pickTo = (key: string) => {
    const to = LETTER_TO.find((t) => t.key === key);
    if (!form || !to) return;
    const old = LETTER_TO.map((t) => greeting(t.call)).find((g) => form.text.startsWith(g));
    // 앞서 고른 기관의 메일 주소가 다른 기관 공문에 남지 않게 비운다
    set({ recipient: to.recipient, via: to.via, to_email: "", text: old ? greeting(to.call) + form.text.slice(old.length) : form.text });
  };

  const makePdf = (body: Record<string, unknown>, name: string) => doing("pdf", async () => {
    const blob = await (await call({ ...body, action: "pdf" })).blob();
    setPdf({ url: URL.createObjectURL(blob), name: `${name.replace(/[\\/:*?"<>|]/g, " ")}.pdf` });
  });

  const save = () => form && doing("save", async () => {
    const r = (await (await call({ ...payload(form), action: "save" })).json()) as { id: number; checks: LetterCheck[] };
    setForm({ ...form, id: r.id });
    setChecks(r.checks);
    setSaved("저장했습니다");
    await reload();
  });

  const upload = (picked: FileList | null) => form && picked?.length && doing("file", async () => {
    const added: LetterFile[] = [];
    for (const file of Array.from(picked)) {
      const res = await fetch("/api/hq/files", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sign", password, name: file.name, size: file.size }),
      });
      const signed = await res.json().catch(() => null);
      if (!res.ok) throw new Error(signed?.error ?? `요청 실패 (${res.status})`);
      const { error: e } = await getSupabase().storage.from(FILE_BUCKET)
        .uploadToSignedUrl(signed.path, signed.token, file, { contentType: file.type || "application/octet-stream" });
      if (e) throw new Error(`"${file.name}" 올리기 실패: ${e.message}`);
      added.push({ path: signed.path, name: file.name });
    }
    set({ files: [...form.files, ...added] });
  });

  const test = (l: HqLetter) => doing("test", async () => {
    const r = (await (await call({ action: "test", id: l.id, content_hash: l.content_hash })).json()) as { to: string };
    setSaved(`시험 메일을 ${r.to} 로 보냈습니다. 받은메일함을 봐주세요`);
  });

  const missing = (l: HqLetter) => l.attachments.length > 0 && l.files.length === 0;
  const send = (l: HqLetter) => {
    const ask = `아래 주소로 공문을 보냅니다. 보낸 뒤에는 되돌릴 수 없습니다.\n\n받는 메일: ${l.to_email}\n받는 곳: ${l.recipient}\n제목: ${l.title}\n문서번호: ${l.letter_no}\n붙일 파일: ${l.files.map((f) => f.name).join(", ") || "공문만"}${missing(l) ? "\n\n주의: 공문에는 첨부가 적혀 있는데 붙인 파일이 없습니다." : ""}`;
    if (!window.confirm(ask)) return;
    void doing("send", async () => {
      try {
        const r = (await (await call({ action: "send", id: l.id, content_hash: l.content_hash })).json()) as { to: string };
        setSaved(`${r.to} 로 보냈습니다`);
      } finally { await reload(); }
    });
  };

  const edit = (l: HqLetter, copy: boolean) => {
    const date = copy ? todayKst() : l.letter_date;
    show({
      id: copy ? null : l.id, channel: l.channel, recipient: l.recipient, via: l.via, title: l.title, text: splitBody(l.body),
      attachments: l.attachments.join("\n"), names: l.allowed_names.join(", "), letter_date: date,
      letter_no: copy ? nextLetterNo(date, usedNos(list ?? [], null)) : l.letter_no,
      kind: l.kind, to_email: copy ? "" : l.to_email, files: copy ? [] : l.files,
    });
    window.scrollTo({ top: 0 });
  };

  const fails = checks?.filter((c) => !c.ok) ?? [];
  const toKey = (recipient: string) => LETTER_TO.find((t) => t.recipient === recipient)?.key ?? "";
  const current = LETTER_TO.find((t) => form && t.recipient === form.recipient && t.via === form.via)?.key ?? "";

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{error}</p>
      )}

      {saved && <p role="status" className="rounded-md border px-3 py-2 text-sm font-medium break-keep">{saved}</p>}

      {!form ? (
        <Card>
          <CardContent className="space-y-2 py-4">
            <p className="text-base break-keep">기관에 보내는 공문을 조합 양식으로 쓰고, 직인이 찍힌 PDF 로 만들어 메일로 보냅니다.</p>
            <Button onClick={() => show(blank(list ?? []))} disabled={!list}><FileText className="size-4" /> 새 공문 쓰기</Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="space-y-3 py-4">
            <h2 className="text-base font-semibold">{form.id ? "공문 고치기" : "새 공문"}</h2>
            <div className="flex flex-wrap gap-2" role="group" aria-label="받는 곳">
              {LETTER_TO.map((t) => (
                <Button key={t.key} type="button" size="sm" variant={current === t.key ? "default" : "outline"} aria-pressed={current === t.key} onClick={() => pickTo(t.key)}>{t.key}</Button>
              ))}
            </div>
            <label className="block space-y-1 text-sm"><span className="font-medium">수신자</span>
              <Input value={form.recipient} onChange={(e) => set({ recipient: e.target.value })} /></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">경유</span>
              <Input value={form.via} onChange={(e) => set({ via: e.target.value })} /></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">종류</span>
              <select className={areaCls} value={form.kind} onChange={(e) => set({ kind: e.target.value as LetterKind })}>
                <option value="일상">간단한 공문 (자동 확인 뒤 바로 보낼 수 있음)</option>
                <option value="다툼">다투는 공문 (근거와 AI 검사를 모두 거쳐야 함)</option>
              </select></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">제목</span>
              <Input value={form.title} onChange={(e) => set({ title: e.target.value })} /></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">본문</span>
              <textarea rows={10} className={areaCls} value={form.text} onChange={(e) => set({ text: e.target.value })} />
              <span className="block text-muted-foreground break-keep">첨부 줄과 「끝.」은 저절로 붙습니다.</span></label>
            <label className="block space-y-1 text-sm"><span className="font-medium">첨부 (한 줄에 하나)</span>
              <textarea rows={2} className={areaCls} value={form.attachments} onChange={(e) => set({ attachments: e.target.value })} /></label>
            <div className="space-y-1 text-sm">
              <p className="font-medium">붙일 파일</p>
              {form.files.map((f) => (
                <p key={f.path} className="flex items-center gap-2"><span className="min-w-0 break-all">{f.name}</span>
                  <Button type="button" size="sm" variant="ghost" aria-label={`${f.name} 빼기`} onClick={() => set({ files: form.files.filter((x) => x.path !== f.path) })}><X className="size-4" /></Button></p>
              ))}
              <input type="file" multiple aria-label="붙일 파일 고르기" disabled={!!busy} accept={FILE_EXT.map((e) => `.${e}`).join(",")}
                onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} />
              {busy === "file" && <p>올리는 중...</p>}
            </div>
            <label className="block space-y-1 text-sm"><span className="font-medium">본문에 넣은 선수 이름 (쉼표로 구분)</span>
              <Input value={form.names} onChange={(e) => set({ names: e.target.value })} />
              <span className="block text-muted-foreground break-keep">여기 없는 선수 이름이 본문에 있으면 저장할 때 알려 줍니다.</span></label>
            <div className="space-y-1 text-sm">
              <label className="block space-y-1"><span className="font-medium">받는 메일</span>
                <Input type="email" value={form.to_email} onChange={(e) => set({ to_email: e.target.value })} /></label>
              <div className="flex flex-wrap gap-2">
                {contacts.filter((c) => c.to === toKey(form.recipient)).map((c) => (
                  <Button key={c.email} type="button" size="sm" className="h-auto whitespace-normal text-left" variant={form.to_email === c.email ? "default" : "outline"}
                    onClick={() => set({ to_email: c.email })}>{c.name} ({c.note})</Button>
                ))}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block space-y-1 text-sm"><span className="font-medium">날짜</span>
                <Input type="date" value={form.letter_date} onChange={(e) => set(e.target.value
                  ? { letter_date: e.target.value, letter_no: nextLetterNo(e.target.value, usedNos(list ?? [], form.id)) }
                  : { letter_date: "" })} /></label>
              <label className="block space-y-1 text-sm"><span className="font-medium">문서번호</span>
                <Input value={form.letter_no} onChange={(e) => set({ letter_no: e.target.value })} /></label>
              <label className="block space-y-1 text-sm"><span className="font-medium">보내는 방법</span>
                <select className={areaCls} value={form.channel} onChange={(e) => set({ channel: e.target.value })}>
                  {LETTER_CHANNELS.map((c) => <option key={c}>{c}</option>)}
                </select></label>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={save} disabled={!!busy}>{busy === "save" ? "저장하는 중..." : "저장하고 확인"}</Button>
              <Button variant="outline" onClick={() => makePdf(payload(form), form.title || "공문")} disabled={!!busy}>{busy === "pdf" ? "만드는 중..." : "PDF 만들기"}</Button>
              <Button variant="ghost" onClick={() => show(null)} disabled={!!busy}>닫기</Button>
            </div>
            {checks && fails.length === 0 && <p className="text-sm">걸린 것이 없습니다. 아래 「저장한 공문」에서 보낼 수 있습니다.</p>}
            {fails.length > 0 && (
              <ul className="space-y-1 rounded-md border border-destructive/40 px-3 py-2 text-sm">
                {fails.map((c) => <li key={c.rule} className="break-keep"><b>{c.rule}</b>: {c.detail}</li>)}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      {pdf && (
        <Card>
          <CardContent className="space-y-2 py-4">
            <p className="text-base break-keep">직인이 찍힌 PDF 를 만들었습니다. 보내기 전에 한 번 읽어 주세요.</p>
            <div className="flex flex-wrap gap-2">
              <a className={buttonVariants()} href={pdf.url} download={pdf.name}><Download className="size-4" /> PDF 받기</a>
              <a className={buttonVariants({ variant: "outline" })} href={pdf.url} target="_blank" rel="noreferrer">열어 보기</a>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="py-4">
          <h2 className="text-base font-semibold">저장한 공문{list && ` ${list.filter((l) => l.status !== "취소").length}건`}</h2>
          {!ready && <p className="py-2 text-sm font-medium text-destructive break-keep">메일 비밀번호가 아직 사이트에 들어 있지 않아 보낼 수 없습니다. PDF 만들기는 됩니다.</p>}
          {!list && !error && <p className="py-3 text-sm text-muted-foreground">불러오는 중...</p>}
          {list && list.every((l) => l.status === "취소") && <p className="py-3 text-sm text-muted-foreground">아직 저장한 공문이 없습니다.</p>}
          <ul>
            {list?.filter((l) => l.status !== "취소").map((l) => (
              <li key={l.id} className="space-y-1 border-b py-3 last:border-b-0">
                <p className="text-sm text-muted-foreground">{l.letter_no}, {l.letter_date.replaceAll("-", ".")}, {l.sent_at ? `보냄 (${new Date(l.sent_at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })})` : l.send_started_at ? "보냈는지 확인 필요 (보낸메일함을 봐주세요)" : l.status}</p>
                <p className="text-base break-keep">{l.title}</p>
                <p className="text-sm text-muted-foreground break-keep">{l.recipient} ({l.via})</p>
                <p className="text-sm text-muted-foreground break-all">받는 메일: {l.to_email || "아직 없음"}{l.files.length > 0 && `, 붙일 파일: ${l.files.map((f) => f.name).join(", ")}`}</p>
                {!l.sent_at && missing(l) && <p className="text-sm font-medium text-destructive break-keep">첨부가 적혀 있는데 붙인 파일이 없습니다. 「고치기」에서 파일을 붙여주세요.</p>}
                <div className="flex flex-wrap gap-2 pt-1">
                  {!l.sent_at && !l.send_started_at && l.channel === "이메일" && (
                    <>
                      <Button size="sm" disabled={!!busy || !ready || !l.to_email} onClick={() => send(l)}><Send className="size-4" /> {busy === "send" ? "보내는 중..." : "승인하고 보내기"}</Button>
                      <Button size="sm" variant="outline" disabled={!!busy || !ready} onClick={() => test(l)}>{busy === "test" ? "보내는 중..." : "내 메일로 시험"}</Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" disabled={!!busy}
                    onClick={() => { void makePdf({ ...l, text: splitBody(l.body) }, `${l.title}(${toKey(l.recipient) || l.recipient})`); window.scrollTo({ top: 0 }); }}>PDF 만들기</Button>
                  {l.status === "초안" && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => edit(l, false)}>고치기</Button>}
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => edit(l, true)}>베껴서 새로 쓰기</Button>
                  {l.status === "초안" && (
                    <Button size="sm" variant="ghost" disabled={!!busy}
                      onClick={() => { if (window.confirm(`${l.letter_no}를 취소할까요?`)) void doing("cancel", async () => { await call({ action: "cancel", id: l.id }); if (form?.id === l.id) show(null); await reload(); }); }}>취소</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
