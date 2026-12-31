"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { ExternalLink, FileUp, LockKeyhole, Plus, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  CASE_STATUS, KINDS, LABELS, LEVELS, OPTION_OUTCOMES, ORGS, RESULTS, TARGET_ORGS, TIERS, VERIFIED, WATCH_RESULTS,
  daysBetween, needsAnswer, todayKst,
  type HqData, type HqEvent, type HqForecast, type HqHealth, type HqOption, type HqSignal, type HqSignalData, type HqWatch,
} from "@/lib/hq";
import { Cards } from "./cards";
import { Connect, Linked } from "./connect";
import { FileBox, OpenOriginal, useFiles } from "./file-box";
import { Health } from "./health";
import { Intake } from "./intake";
import { Letters } from "./letters";
import { CaseChain, FindAll, Now, RecordLinks, RecordSheet } from "./now";
import { OrgUnits } from "./org-units";
import { Patterns } from "./patterns";
import { Rules } from "./rules";
import { Union } from "./union";
import { PublicDocs } from "./public-docs";

/**
 * 상황실 화면 (/hq) — 확인 → 예측 → 대안 → 결정 → 채점.
 * 비밀번호는 React state 로만 들고 있다 (/records 와 같은 방식).
 * ⚠️ 저장소가 public 이다. 실제 사건 내용을 이 파일에 쓰지 말 것.
 */

/** 기록의 원본(자료함)을 열 때 쓴다. 화면 상태로만 들고 있는 비밀번호다 */
const Pw = createContext("");
/** 기록 번호를 누르면 그 기록을 연다 */
const OpenRecord = createContext<(id: number) => void>(() => {});

type Act = (action: string, data: Record<string, unknown>) => Promise<boolean>;

async function postApi<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch("/api/hq", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error ?? `요청 실패 (${res.status})`);
  // 비밀번호는 맞았는데 답을 못 읽은 경우. 조용히 넘기면 로그인 화면에 그대로 머문다
  if (json === null) throw new Error("서버의 답을 읽지 못했습니다. 비밀번호 문제는 아닙니다");
  return json as T;
}

function fmtDate(iso: string | null): string {
  if (!iso) return "날짜 모름";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${y}.${Number(m)}.${Number(d)}`;
}

function dday(due: string, today: string): string {
  const n = daysBetween(today, due);
  return n === 0 ? "오늘" : n > 0 ? `${n}일 남음` : `${-n}일 지남`;
}

const TONE: Record<string, string> = {
  사실: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  "상대 주장": "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  "우리 해석 섞임": "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200",
  추정: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200",
  의견: "bg-muted text-foreground",
  지킴: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  맞음: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  채택: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  어김: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  틀림: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  "확인 못 함": "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
};

function Tag({ children }: { children: string }) {
  return (
    <span className={`inline-block shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${TONE[children] ?? "bg-muted text-foreground"}`}>
      {children}
    </span>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-3 text-sm text-muted-foreground">{children}</p>;
}

// ------------------------------------------------------------------ 입력 양식

interface Field {
  key: string;
  label: string;
  type?: "text" | "area" | "date" | "select" | "check";
  options?: readonly (string | { value: string; label: string })[];
  hint?: string;
  initial?: string;
}

const inputCls =
  "w-full rounded-md border border-input bg-background px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** 버튼을 누르면 펼쳐지는 입력 양식. 저장에 성공하면 닫힌다 */
function AddForm({ button, fields, onSubmit }: {
  button: string;
  fields: Field[];
  onSubmit: (v: Record<string, unknown>) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!open) {
    return (
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        {/추가$|^새 /.test(button) && <Plus className="size-4" />} {button}
      </Button>
    );
  }
  return (
    <form
      className="w-full space-y-3 rounded-md border p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const v: Record<string, unknown> = {};
        for (const f of fields) v[f.key] = f.type === "check" ? fd.get(f.key) === "on" : (fd.get(f.key) ?? "");
        setBusy(true);
        const ok = await onSubmit(v);
        setBusy(false);
        if (ok) setOpen(false);
      }}
    >
      <p className="font-semibold">{button}</p>
      {fields.map((f) =>
        f.type === "check" ? (
          <label key={f.key} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={f.key} className="size-4" /> {f.label}
          </label>
        ) : (
          <label key={f.key} className="block space-y-1 text-sm">
            <span className="font-medium">{f.label}</span>
            {f.type === "area" ? (
              <textarea name={f.key} rows={2} className={inputCls} defaultValue={f.initial} />
            ) : f.type === "select" ? (
              <select name={f.key} className={inputCls} defaultValue={f.initial}>
                {f.options?.map((o) => {
                  const { value, label } = typeof o === "string" ? { value: o, label: o } : o;
                  return <option key={value} value={value}>{label}</option>;
                })}
              </select>
            ) : (
              <input name={f.key} type={f.type ?? "text"} className={inputCls} defaultValue={f.initial} />
            )}
            {f.hint && <span className="block text-xs text-muted-foreground">{f.hint}</span>}
          </label>
        ),
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{busy ? "저장 중..." : "저장"}</Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>닫기</Button>
      </div>
    </form>
  );
}

function eventFields(data: HqData): Field[] {
  return [
    { key: "org", label: "누가", type: "select", options: ORGS, initial: "부산" },
    { key: "dept", label: "부서·직책", hint: "사람 이름은 적지 않습니다. 예: 운영팀" },
    { key: "kind", label: "종류", type: "select", options: KINDS, hint: "행동: 한 일 / 약속: 언제까지 하겠다고 한 것 / 기한: 우리가 지킬 날짜" },
    { key: "body", label: "무슨 일", type: "area", hint: "한 문장으로. 의도가 아니라 행동을 적습니다" },
    { key: "happened_on", label: "일어난 날", type: "date" },
    { key: "due_on", label: "약속·기한 날짜", type: "date" },
    { key: "due_confirmed", label: "전문가나 공문으로 확정된 날짜입니다", type: "check" },
    { key: "label", label: "구분", type: "select", options: LABELS, hint: "'사실'은 출처가 있어야 저장됩니다" },
    { key: "verified", label: "확인 상태", type: "select", options: VERIFIED },
    { key: "source_text", label: "출처", hint: "예: 공문 번호와 날짜" },
    { key: "source_url", label: "출처 주소(있으면)" },
    {
      key: "record_id", label: "문서함에 있는 문서(있으면)", type: "select",
      options: [{ value: "", label: "연결 안 함" }, ...data.records.map((r) => ({ value: String(r.id), label: r.title }))],
    },
  ];
}

// ------------------------------------------------------------------ 조각

function EventItem({ e, data, today, act, showCase }: {
  e: HqEvent; data: HqData; today: string; act: Act; showCase?: boolean;
}) {
  const kase = data.cases.find((c) => c.id === e.case_id);
  const record = data.records.find((r) => r.id === e.record_id);
  const open = e.kind !== "행동" && !e.outcome && !e.voided_at;
  const pw = useContext(Pw);
  return (
    <li className={`space-y-1 border-b py-3 last:border-b-0 ${e.voided_at ? "opacity-50" : ""}`}>
      <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{e.org}{e.dept ? ` ${e.dept}` : ""}</span>
        <span>{fmtDate(e.happened_on)}</span>
        <Tag>{e.label}</Tag>
        {e.has_inference && <Tag>우리 해석 섞임</Tag>}
        {e.verified !== "교차확인" && <Tag>{e.verified}</Tag>}
        {e.outcome && <Tag>{e.outcome}</Tag>}
      </div>
      <p className={`text-base break-keep ${e.voided_at ? "line-through" : ""}`}>{e.body}</p>
      {e.voided_at && <p className="text-sm">취소됨: {e.void_reason}</p>}
      {e.due_on && (
        <p className="text-sm">
          <span className="font-semibold">{e.kind} {fmtDate(e.due_on)}</span>{" "}
          {!e.outcome && <span className={daysBetween(today, e.due_on) <= 7 ? "font-semibold text-destructive" : ""}>({dday(e.due_on, today)})</span>}{" "}
          {!e.due_confirmed && <span className="text-destructive">날짜 미확인</span>}
        </p>
      )}
      {(e.source_text || e.source_url || record) && (
        <p className="text-sm text-muted-foreground">
          출처: {[e.source_text, record && `문서함 「${record.title}」`].filter(Boolean).join(", ")}{" "}
          {e.source_url && (
            <a href={e.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
              원문 <ExternalLink className="size-3" />
            </a>
          )}
        </p>
      )}
      {e.file_id && pw && <OpenOriginal id={e.file_id} password={pw} />}
      {e.outcome_note && <p className="text-sm">결과: {e.outcome_note}</p>}
      {showCase && kase && <p className="text-sm text-muted-foreground">사건: {kase.title}</p>}
      {!e.voided_at && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {open && e.kind === "약속" && (
            <>
              <Button size="sm" variant="outline" onClick={() => act("event-outcome", { id: e.id, outcome: "지킴" })}>지켰음</Button>
              <Button size="sm" variant="outline" onClick={() => act("event-outcome", { id: e.id, outcome: "어김" })}>어겼음</Button>
            </>
          )}
          {open && e.kind === "기한" && (
            <Button size="sm" variant="outline" onClick={() => act("event-outcome", { id: e.id, outcome: "끝남" })}>처리 끝</Button>
          )}
          {e.outcome && (
            <Button size="sm" variant="ghost" onClick={() => act("event-reopen", { id: e.id })}>답 다시 하기</Button>
          )}
          {open && !e.due_confirmed && (
            <Button size="sm" variant="outline" onClick={() => act("event-confirm-due", { id: e.id })}>날짜 확정</Button>
          )}
          <AddForm
            button="잘못 적음"
            fields={[{ key: "note", label: "취소하는 이유", hint: "지우지 않고 취소선으로 남습니다" }]}
            onSubmit={(v) => act("event-void", { id: e.id, ...v })}
          />
        </div>
      )}
    </li>
  );
}

/** 날짜가 된 약속과 다가온 우리 기한을 먼저 묻는 칸 */
function AskPanel({ asks, today, act, goCase }: {
  asks: HqEvent[]; today: string; act: Act; goCase: (id: number) => void;
}) {
  if (asks.length === 0) return null;
  const how = { key: "note", label: "무엇을 보고 알았나", hint: "예: 선수 3명 입금 확인. 비워 둬도 됩니다" };
  return (
    <Card className="border-primary">
      <CardHeader><CardTitle className="text-lg">답해 주세요 ({asks.length}건)</CardTitle></CardHeader>
      <CardContent>
        <ul>
          {asks.map((e) => (
            <li key={e.id} className="space-y-1.5 border-b py-3 first:pt-0 last:border-b-0">
              <p className={`text-sm ${daysBetween(today, e.due_on!) <= 0 ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                {e.org} {e.kind} {fmtDate(e.due_on)}, {dday(e.due_on!, today)}
              </p>
              <p className="text-lg font-semibold break-keep">{e.ask ?? (e.kind === "약속" ? "약속을 지켰습니까?" : "처리했습니까?")}</p>
              <p className="text-sm text-muted-foreground break-keep">{e.body}</p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {e.kind === "약속" ? (
                  <>
                    <AddForm button="지켰음" fields={[how]} onSubmit={(v) => act("event-outcome", { id: e.id, outcome: "지킴", ...v })} />
                    <AddForm button="어겼음" fields={[how]} onSubmit={(v) => act("event-outcome", { id: e.id, outcome: "어김", ...v })} />
                    <AddForm
                      button="날짜가 미뤄졌음"
                      fields={[
                        { key: "due_on", label: "새 날짜", type: "date" },
                        { key: "source_text", label: "어떻게 알았나", hint: "예: 1월 14일 전화, 공문 번호" },
                      ]}
                      onSubmit={(v) => act("event-postpone", { id: e.id, ...v })}
                    />
                  </>
                ) : (
                  <AddForm button="처리 끝" fields={[{ key: "note", label: "어떻게 끝냈나", hint: "비워 둬도 됩니다" }]}
                    onSubmit={(v) => act("event-outcome", { id: e.id, outcome: "끝남", ...v })} />
                )}
                <Button size="sm" variant="ghost" onClick={() => act("event-snooze", { id: e.id })}>
                  {e.kind === "약속" ? "아직 모름" : "아직 안 했음"}
                </Button>
                {e.case_id && <Button size="sm" variant="ghost" onClick={() => goCase(e.case_id!)}>사건 보기</Button>}
              </div>
            </li>
          ))}
        </ul>
        <p className="pt-2 text-xs text-muted-foreground">아직이라고 답하면 3일 뒤에 다시 묻습니다. 그 전에 마감이 오면 마감 날에 묻습니다.</p>
      </CardContent>
    </Card>
  );
}

function ForecastItem({ f, data, today, act }: { f: HqForecast; data: HqData; today: string; act: Act }) {
  const due = !f.result && f.judge_on <= today;
  const openRecord = useContext(OpenRecord);
  return (
    <li className="space-y-1.5 border-b py-4 last:border-b-0">
      <p className="text-base font-semibold break-keep">{f.statement}</p>
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span>가능성 <b>{f.level}</b></span>
        {f.revised_level && f.revised_level !== f.level && (
          <span className="rounded bg-primary px-1.5 py-0.5 font-medium text-primary-foreground">다시 보니 {f.revised_level}</span>
        )}
        {f.result && <Tag>{f.result}</Tag>}
        <span className={due ? "font-semibold text-destructive" : "text-muted-foreground"}>
          채점일 {fmtDate(f.judge_on)}{!f.result && ` (${dday(f.judge_on, today)})`}
        </span>
      </div>
      <details open={due}>
      <summary className="min-h-10 cursor-pointer py-2 text-sm underline">이유와 근거 보기</summary>
      <dl className="grid gap-x-3 gap-y-1 text-sm break-keep sm:grid-cols-[7rem_1fr]">
        <dt className="text-muted-foreground">이유</dt><dd>{f.reason}</dd>
        <dt className="text-muted-foreground">다른 가능성</dt><dd>{f.alternative}</dd>
        <dt className="text-muted-foreground">틀린 것</dt><dd>{f.wrong_if}</dd>
        {f.result_note && <><dt className="text-muted-foreground">채점 메모</dt><dd>{f.result_note}</dd></>}
        {f.revised_note && (
          <>
            <dt className="text-muted-foreground">다시 본 내용{f.revised_on && ` (${fmtDate(f.revised_on)})`}</dt>
            <dd>{f.revised_level && f.revised_level === f.level ? `가능성은 그대로 ${f.level}. ` : ""}{f.revised_note}</dd>
          </>
        )}
        {(f.basis_events?.length ?? 0) > 0 && (
          <><dt className="text-muted-foreground">근거 기록</dt><dd><RecordLinks ids={f.basis_events!} open={openRecord} /></dd></>
        )}
      </dl>
      </details>
      <p className="text-xs text-muted-foreground">
        {data.cases.find((c) => c.id === f.case_id)?.title}, {fmtDate(todayKst(new Date(f.created_at)))} 작성. 원문은 고칠 수 없습니다
      </p>
      {!f.result && (
        <AddForm
          button="채점하기"
          fields={[
            { key: "result", label: "결과", type: "select", options: RESULTS },
            { key: "note", label: "무엇을 보고 채점했나" },
          ]}
          onSubmit={(v) => act("judge", { id: f.id, ...v })}
        />
      )}
    </li>
  );
}

function OptionTable({ caseId, data, act }: { caseId: number; data: HqData; act: Act }) {
  const openRecord = useContext(OpenRecord);
  const rows = data.options
    .filter((o) => o.case_id === caseId)
    .sort((a, b) => TIERS.indexOf(a.tier as never) - TIERS.indexOf(b.tier as never) || a.id - b.id);
  const missing = TIERS.filter((t) => !rows.some((r) => r.tier === t));
  const line = (label: string, v: string | null) =>
    v && <><dt className="text-muted-foreground">{label}</dt><dd>{v}</dd></>;
  return (
    <div className="space-y-3">
      {rows.length > 0 && missing.length > 0 && (
        <p className="text-sm text-destructive">아직 없는 칸: {missing.join(", ")}. 네 칸을 모두 채워야 제대로 비교할 수 있습니다.</p>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {rows.map((o: HqOption) => (
          <div key={o.id} className={`space-y-2 rounded-md border p-3 ${o.status === "접음" ? "opacity-60" : ""}`}>
            <div className="flex items-center gap-2">
              <span className="text-lg font-bold">{o.tier}</span>
              <Tag>{o.status}</Tag>
            </div>
            <p className="text-base break-keep">{o.todo}</p>
            <dl className="grid grid-cols-[5rem_1fr] gap-x-2 gap-y-1 text-sm break-keep">
              {line("얻는 것", o.gain)}
              {line("드는 것", o.cost)}
              {line("예상 반응", o.reaction)}
              {line("멈출 때", o.stop_when)}
              {line("언제까지", o.decide_by ? fmtDate(o.decide_by) : null)}
              {line("누가", o.owner ?? null)}
              {line("결정 메모", o.decided_note)}
              {line("결과", o.outcome ? `${o.outcome}${o.done_on ? ` (${fmtDate(o.done_on)})` : ""}${o.outcome_note ? `. ${o.outcome_note}` : ""}` : null)}
            </dl>
            {(o.basis_events?.length ?? 0) > 0 && <div className="space-y-1"><p className="text-sm text-muted-foreground">근거 기록</p><RecordLinks ids={o.basis_events!} open={openRecord} /></div>}
            <div className="flex flex-wrap gap-1.5">
              {o.status === "검토" ? (
                <>
                  <AddForm
                    button="채택"
                    fields={[{ key: "note", label: "누가 어디서 정했나", hint: "예: 대의원회 의결" }]}
                    onSubmit={(v) => act("decide-option", { id: o.id, status: "채택", ...v })}
                  />
                  <Button size="sm" variant="ghost" onClick={() => act("decide-option", { id: o.id, status: "접음" })}>접음</Button>
                </>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => act("decide-option", { id: o.id, status: "검토" })}>다시 검토</Button>
              )}
              {o.status !== "접음" && (
                <AddForm button="날짜와 맡은 사람" onSubmit={(v) => act("option-plan", { id: o.id, ...v })} fields={[
                  { key: "decide_by", label: o.status === "채택" ? "언제까지 할지" : "언제까지 정할지", type: "date", initial: o.decide_by ?? "" },
                  { key: "owner", label: "누가", initial: o.owner ?? "", hint: "예: 사무국장, 위원장" },
                ]} />
              )}
              {o.status === "채택" && (
                <AddForm button="해 본 결과" onSubmit={(v) => act("option-result", { id: o.id, ...v })} fields={[
                  { key: "outcome", label: "결과", type: "select", options: OPTION_OUTCOMES, initial: o.outcome ?? "모름" },
                  { key: "done_on", label: "한 날(비우면 오늘)", type: "date", initial: o.done_on ?? "" },
                  { key: "note", label: "무엇을 보고 알았나", type: "area", initial: o.outcome_note ?? "" },
                ]} />
              )}
            </div>
          </div>
        ))}
      </div>
      <AddForm
        button="대응안 추가"
        fields={[
          { key: "tier", label: "강도", type: "select", options: TIERS },
          { key: "todo", label: "할 일", type: "area" },
          { key: "gain", label: "얻는 것", type: "area" },
          { key: "cost", label: "드는 것과 위험", type: "area" },
          { key: "reaction", label: "예상 반응(추정)", type: "area" },
          { key: "stop_when", label: "멈출 때", type: "area", hint: "시작하기 전에 정해 둡니다" },
          { key: "basis_events", label: "근거 기록 번호(있으면)", hint: "예: 123, 456" },
        ]}
        onSubmit={(v) => act("add-option", { case_id: caseId, ...v })}
      />
    </div>
  );
}

function WatchItem({ w, today, act }: { w: HqWatch; today: string; act: Act }) {
  const late = !w.last_ok_on || daysBetween(w.last_ok_on, today) >= w.every_days;
  return (
    <li className="space-y-1 border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-1.5">
        {w.url ? (
          <a href={w.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline">
            {w.name} <ExternalLink className="size-3.5" />
          </a>
        ) : <span className="font-medium">{w.name}</span>}
        {w.last_result && <Tag>{w.last_result}</Tag>}
      </div>
      <p className="text-sm text-muted-foreground break-keep">{w.what}</p>
      <p className="text-sm">
        마지막 확인 성공: {w.last_ok_on ? fmtDate(w.last_ok_on) : "아직 없음"}, {w.every_days}일마다{" "}
        {late && <span className="font-semibold text-destructive">확인할 때입니다</span>}
      </p>
      <div className="flex flex-wrap gap-1.5">
        {WATCH_RESULTS.map((r) => (
          <Button key={r} size="sm" variant="outline" onClick={() => act("watch-check", { id: w.id, result: r })}>{r}</Button>
        ))}
      </div>
    </li>
  );
}

function InboxPanel({ data, cases, today, act }: {
  data: HqData; cases: { value: string; label: string }[]; today: string; act: Act;
}) {
  const run = data.lastRun;
  const ranOn = run && todayKst(new Date(run.ran_at));
  const late = !ranOn || daysBetween(ranOn, today) >= 2;
  return (
    <Section id="hq-inbox" title={`새 소식 (${data.inbox.length}건)`}>
      <p className={`pb-1 text-sm break-keep ${late || run?.result === "실패" ? "font-medium text-destructive" : "text-muted-foreground"}`}>
        {run ? `마지막 확인 ${fmtDate(ranOn!)}, ${run.result}${run.note ? `. ${run.note}` : ""}` : "아직 한 번도 확인하지 않았습니다"}
      </p>
      {data.inbox.length === 0 ? <Empty>살펴볼 새 소식이 없습니다.</Empty> : (
        <ul>
          {data.inbox.map((n) => (
            <li key={n.id} className="space-y-1 border-b py-3 last:border-b-0">
              <p className="text-sm text-muted-foreground">{n.org}, {fmtDate(n.published_on)}</p>
              <p className="text-base font-semibold break-keep">{n.title}</p>
              <p className="text-sm break-keep">{n.body}</p>
              <dl className="grid grid-cols-[5.5rem_1fr] gap-x-2 gap-y-1 text-sm break-keep">
                {n.next_move && <><dt className="text-muted-foreground">다음 움직임</dt><dd>{n.next_move}</dd></>}
                {n.other_view && <><dt className="text-muted-foreground">다른 가능성</dt><dd>{n.other_view}</dd></>}
                {n.our_option && <><dt className="text-muted-foreground">할 수 있는 일</dt><dd>{n.our_option}</dd></>}
              </dl>
              <a href={n.source_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm underline">
                {n.source_name} <ExternalLink className="size-3" />
              </a>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <AddForm button="사건에 넣기" fields={[{ key: "case_id", label: "사건", type: "select", options: cases }]}
                  onSubmit={(v) => act("inbox-take", { id: n.id, ...v })} />
                <Button size="sm" variant="ghost" onClick={() => act("inbox-drop", { id: n.id })}>버림</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {data.inbox.length > 0 && <p className="pt-2 text-xs text-muted-foreground">다음 움직임과 할 수 있는 일은 AI가 쓴 초안입니다. 원문을 확인한 뒤 쓰세요.</p>}
    </Section>
  );
}

function SignalPanel({ sig, error, cases, act }: {
  sig: HqSignalData | null; error: string; cases: { value: string; label: string }[]; act: Act;
}) {
  const [showAcked, setShowAcked] = useState(false);
  if (error) return <Section title="자동으로 찾은 것"><p role="alert" className="text-sm text-destructive">자동 점검을 하지 못했습니다: {error}</p></Section>;
  if (!sig) return <Section title="자동으로 찾은 것"><Empty>자료를 살펴보는 중...</Empty></Section>;
  const acked = new Map(sig.acks.map((a) => [a.key, a]));
  const fresh = sig.signals.filter((s) => !acked.has(s.key));
  const seen = sig.signals.filter((s) => acked.has(s.key));
  const item = (s: HqSignal) => {
    const ack = acked.get(s.key);
    return (
      <li key={s.key} className={`space-y-1 border-b py-3 last:border-b-0 ${ack ? "opacity-60" : ""}`}>
        <p className="text-base font-semibold break-keep">{s.title}</p>
        <p className="text-sm break-keep">{s.body}</p>
        <p className="text-sm text-muted-foreground">근거: {s.source}</p>
        {ack?.note && <p className="text-sm">메모: {ack.note}</p>}
        <div className="flex flex-wrap gap-1.5 pt-1">
          {ack ? (
            <Button size="sm" variant="ghost" onClick={() => act("signal-unack", { key: s.key })}>다시 띄우기</Button>
          ) : (
            <>
              <AddForm button="봤음" fields={[{ key: "note", label: "메모(없어도 됩니다)" }]} onSubmit={(v) => act("signal-ack", { key: s.key, ...v })} />
              <AddForm
                button="사건에 넣기"
                fields={[{ key: "case_id", label: "사건", type: "select", options: cases }]}
                onSubmit={async (v) =>
                  (await act("add-event", {
                    ...v, org: s.org, kind: "행동", label: "추정", verified: "미확인", happened_on: s.date ?? "",
                    body: `${s.title}. ${s.body}`, source_text: `우리 DB 자동 점검 (${s.source})`,
                  })) && act("signal-ack", { key: s.key, note: "사건에 넣음" })}
              />
            </>
          )}
        </div>
      </li>
    );
  };
  return (
    <>
      <Section title={`자동으로 찾은 것 (${fresh.length}건)`}>
        <p className="pb-1 text-sm text-muted-foreground break-keep">우리 DB 자료끼리 비교해 찾은 것입니다. 이상해 보인다는 뜻이고, 잘못이라는 뜻은 아닙니다.</p>
        {fresh.length === 0 ? <Empty>새로 찾은 것이 없습니다.</Empty> : <ul>{fresh.map(item)}</ul>}
        {seen.length > 0 && (
          <Button size="sm" variant="ghost" onClick={() => setShowAcked(!showAcked)}>
            {showAcked ? "본 것 접기" : `이미 본 것 ${seen.length}건`}
          </Button>
        )}
        {showAcked && <ul>{seen.map(item)}</ul>}
      </Section>
      <Section title="흐름">
        <dl className="divide-y">
          {sig.metrics.map((m) => (
            <div key={m.name} className="py-2.5">
              <dt className="text-sm text-muted-foreground break-keep">{m.name}</dt>
              <dd className="text-base font-semibold tabular-nums break-keep">{m.value}</dd>
              <dd className="text-xs text-muted-foreground break-keep">{m.note}</dd>
            </div>
          ))}
        </dl>
        <p className="pt-3 text-sm font-medium">자료가 어디까지 들어왔나</p>
        <ul className="pt-1 text-sm text-muted-foreground">
          {sig.fresh.map((f) => <li key={f.name}>{f.name}: {f.date ? fmtDate(f.date) : "자료 없음"}</li>)}
        </ul>
      </Section>
    </>
  );
}

function Section({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-28">
      <CardHeader><CardTitle className="text-lg">{title}</CardTitle></CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------ 화면

const byDue = (a: { due_on: string | null }, b: { due_on: string | null }) => (a.due_on ?? "").localeCompare(b.due_on ?? "");
const byNewest = (a: HqEvent, b: HqEvent) => (b.happened_on ?? "").localeCompare(a.happened_on ?? "") || b.id - a.id;

const TABS = ["today", "files", "docs", "case", "connect", "org", "forecast", "option", "letter", "union"];
/** 주소 끝의 #탭-기록번호. 새로 고쳐도 같은 자리로 온다 */
function readPlace(): { tab: string; record: number | null } {
  const [tab, id] = (typeof window === "undefined" ? "" : window.location.hash.slice(1)).split("-");
  return { tab: TABS.includes(tab) ? tab : "today", record: Number(id) > 0 ? Number(id) : null };
}

export default function HqPage() {
  const [passwordInput, setPasswordInput] = useState("");
  const [password, setPassword] = useState<string | null>(null);
  const [data, setData] = useState<HqData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [place, setPlace] = useState(readPlace);
  const { tab, record } = place;
  const [caseId, setCaseId] = useState<number | null>(null);
  const [sig, setSig] = useState<HqSignalData | null>(null);
  const [sigError, setSigError] = useState("");
  const [health, setHealth] = useState<HqHealth[] | null>(null);
  const [healthError, setHealthError] = useState("");
  const box = useFiles(password);
  const [shown, setShown] = useState(20);

  // 전화의 뒤로 가기로 앞에서 본 자리로 돌아간다. 비밀번호는 주소에 남기지 않는다
  useEffect(() => {
    const back = () => setPlace(readPlace());
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const go = (next: { tab: string; record: number | null }) => {
    if (next.tab === tab && next.record === record) return;
    window.history.pushState(null, "", `#${next.tab}${next.record ? `-${next.record}` : ""}`);
    setPlace(next);
  };
  const openRecord = (id: number) => go({ tab, record: id });
  const closeRecord = () => go({ tab, record: null });

  /** 자동 점검은 몇 초 걸려서 화면을 막지 않고 따로 불러온다 */
  function loadSignals(pw: string) {
    setSigError("");
    postApi<{ rows: HqHealth[] }>({ action: "health", password: pw })
      .then((r) => { setHealth(r.rows); setHealthError(""); })
      .catch((e) => setHealthError(e instanceof Error ? e.message : String(e)));
    postApi<HqSignalData>({ action: "signals", password: pw })
      .then((s) => {
        setSig(s);
        // 노조별 비교는 더 오래 걸려 뒤에 이어 붙인다. 이것만 실패하면 앞의 결과는 그대로 둔다
        return postApi<Omit<HqSignalData, "acks">>({ action: "brain", password: pw })
          .then((b) => setSig({ ...s, signals: [...s.signals, ...b.signals], metrics: [...s.metrics, ...b.metrics], fresh: [...s.fresh, ...b.fresh] }))
          .catch((e) => setSig({ ...s, metrics: [...s.metrics, { name: "노조별 비교", value: "계산하지 못함", note: e instanceof Error ? e.message : String(e) }] }));
      })
      .catch((e) => setSigError(e instanceof Error ? e.message : String(e)));
  }

  async function load(pw: string) {
    setBusy(true);
    setError("");
    try {
      const d = await postApi<HqData>({ action: "all", password: pw });
      setData(d);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const act: Act = async (action, payload) => {
    if (!password) return false;
    setError("");
    try {
      await postApi({ ...payload, action, password });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      window.scrollTo({ top: 0, behavior: "smooth" });
      return false;
    }
    await load(password);
    if (action.startsWith("signal")) loadSignals(password);
    return true;
  };

  if (!password || !data) {
    return (
      <main className="mx-auto flex min-h-[70vh] w-full max-w-md items-center justify-center p-4">
        <Card className="w-full">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg"><LockKeyhole className="size-5" /> 상황실</CardTitle>
            <p className="text-sm text-muted-foreground">문서함과 같은 비밀번호를 입력하세요.</p>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-col gap-4"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!passwordInput) return setError("비밀번호를 입력해주세요");
                if (await load(passwordInput)) {
                  setPassword(passwordInput);
                  loadSignals(passwordInput);
                  setPasswordInput("");
                }
              }}
            >
              <Input
                type="password" autoComplete="current-password" placeholder="비밀번호" autoFocus
                className="h-12 text-base" value={passwordInput} onChange={(e) => setPasswordInput(e.target.value)}
              />
              {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
              <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={busy}>
                {busy ? "확인 중..." : "들어가기"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    );
  }

  const today = todayKst();
  const live = data.events.filter((e) => !e.voided_at);
  const openDues = live.filter((e) => e.kind !== "행동" && !e.outcome).sort(byDue);
  const asks = openDues.filter((e) => needsAnswer(e, today));
  const toJudge = data.forecasts.filter((f) => !f.result && f.judge_on <= today);
  const lateWatch = data.watch.filter((w) => !w.last_ok_on || daysBetween(w.last_ok_on, today) >= w.every_days);
  const selected = data.cases.find((c) => c.id === caseId) ?? data.cases.find((c) => c.status === "진행") ?? data.cases[0];
  const caseOptions = data.cases.map((c) => ({ value: String(c.id), label: c.title }));
  const scored = data.forecasts.filter((f) => f.result === "맞음" || f.result === "틀림");
  const drafts = box.files?.open.length ?? 0;
  const goTab = (t: string) => { go({ tab: t, record: null }); window.scrollTo({ top: 0 }); };
  const goCase = (id: number) => { setCaseId(id); setShown(20); goTab("case"); };
  const jump = (id: string) => {
    const el = document.getElementById(id);
    if (!el) return;
    for (const d of [el.closest("details"), el.querySelector("details")]) if (d) d.open = true;
    el.scrollIntoView({ behavior: "smooth" });
  };

  const casePicker = (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">사건</span>
      <select className={inputCls} value={selected?.id ?? ""} onChange={(e) => { setCaseId(Number(e.target.value)); setShown(20); }}>
        {data.cases.map((c) => <option key={c.id} value={c.id}>{c.title} ({c.status})</option>)}
      </select>
    </label>
  );

  return (
    <Pw.Provider value={password}>
    <OpenRecord.Provider value={openRecord}>
    <main className="mx-auto w-full max-w-5xl space-y-4 p-4 pb-16 [&_button.gap-2.whitespace-nowrap]:min-h-10 [&_button.gap-2.whitespace-nowrap:not([role=tab])]:text-sm">
      <div className="flex items-center gap-2">
        <h1 className="flex-1 text-xl font-bold">상황실</h1>
        <Button size="sm" onClick={() => goTab("files")}><FileUp className="size-4" /> 자료 넣기</Button>
        <Button variant="outline" size="sm" onClick={() => { void load(password); loadSignals(password); void box.reload(); }} disabled={busy} aria-label="새로고침">
          <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />
        </Button>
      </div>
      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">{error}</p>
      )}

      <FindAll data={data} open={openRecord} goCase={goCase} />
      <RecordSheet id={record} data={data} close={closeRecord} goCase={goCase}
        linked={(id) => <Linked key={id} id={id} data={data} password={password} open={openRecord} />}>
        {(e) => <EventItem key={e.id} e={e} data={data} today={today} act={act} showCase />}
      </RecordSheet>

      <Tabs value={tab} onValueChange={goTab}>
        <div className="sticky top-0 z-10 bg-background py-1">
          <TabsList className="grid h-auto! w-full grid-cols-5 sm:grid-cols-10 [&>button]:min-h-11 [&>button]:px-1 [&>button]:text-[15px]">
            <TabsTrigger value="today">상황판{asks.length > 0 && ` ${asks.length}`}</TabsTrigger>
            <TabsTrigger value="files">자료함{drafts > 0 && ` ${drafts}`}</TabsTrigger>
            <TabsTrigger value="docs">공공자료</TabsTrigger>
            <TabsTrigger value="case">사건철</TabsTrigger>
            <TabsTrigger value="connect">연결</TabsTrigger>
            <TabsTrigger value="org">기관</TabsTrigger>
            <TabsTrigger value="forecast">예측</TabsTrigger>
            <TabsTrigger value="option">대응</TabsTrigger>
            <TabsTrigger value="letter">공문</TabsTrigger>
            <TabsTrigger value="union">조합</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="files">
          <FileBox files={box.files} error={box.error} cases={data.cases} password={password} reload={box.reload}
            onAccepted={async (id) => { await load(password); goCase(id); window.scrollTo({ top: 0 }); }} />
        </TabsContent>

        <TabsContent value="docs">
          <PublicDocs password={password} cases={data.cases} onTaken={() => load(password)} />
        </TabsContent>

        <TabsContent value="today" className="space-y-4">
          <Cards password={password} today={today} stamp={data} open={openRecord} />
          <Now data={data} today={today} password={password} drafts={drafts} open={openRecord} goCase={goCase} goTab={goTab} jump={jump} />
          <div id="hq-more" className="scroll-mt-28" />
          <AskPanel asks={asks} today={today} act={act} goCase={goCase} />
          <Health rows={health} error={healthError} />
          <details className="scroll-mt-28 rounded-xl border px-4 py-3">
            <summary className="cursor-pointer text-base font-semibold">자세히 보기 (날짜, 소식, 자동 점검, 자료 모으기)</summary>
            <div className="mt-3 space-y-4">
          <div id="hq-intake" className="scroll-mt-28"><Intake password={password} stamp={data} /></div>
          <Section id="hq-dates" title="다가오는 날짜">
            {openDues.length === 0 ? <Empty>남은 약속과 기한이 없습니다.</Empty> : (
              <ul>
                {openDues.map((e) => {
                  const near = daysBetween(today, e.due_on!) <= 7;
                  return (
                    <li key={e.id} className="border-b py-3 last:border-b-0">
                      <button className="w-full text-left" onClick={() => openRecord(e.id)}>
                        <span className={`block text-sm ${near ? "font-semibold text-destructive" : "text-muted-foreground"}`}>
                          {fmtDate(e.due_on)}, {dday(e.due_on!, today)}, {e.org} {e.kind}{!e.due_confirmed && ", 날짜 미확인"}
                        </span>
                        <span className="block text-base break-keep">{e.body}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
          <InboxPanel data={data} cases={caseOptions} today={today} act={act} />
          <SignalPanel sig={sig} error={sigError} cases={caseOptions} act={act} />
          {toJudge.length > 0 && (
            <Section title="채점할 예측">
              <ul>{toJudge.map((f) => <ForecastItem key={f.id} f={f} data={data} today={today} act={act} />)}</ul>
            </Section>
          )}
          <Section title={`출처 점검표 (확인할 곳 ${lateWatch.length}곳)`}>
            {data.watch.length === 0 ? <Empty>등록된 곳이 없습니다.</Empty> : (
              <ul>{data.watch.map((w) => <WatchItem key={w.id} w={w} today={today} act={act} />)}</ul>
            )}
          </Section>
          <Section title="최근 바뀐 기록">
            {data.audit.length === 0 ? <Empty>아직 없습니다.</Empty> : (
              <ul className="space-y-1 text-sm text-muted-foreground">
                {data.audit.slice(0, 10).map((a) => (
                  <li key={a.id}>
                    {new Date(a.at).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "short", timeStyle: "short" })}{" "}
                    {({ hq_cases: "사건", hq_events: "기록", hq_forecasts: "예측", hq_options: "대응안", hq_watch: "점검", hq_intake: "수집 현황", hq_cards: "승인 카드" } as Record<string, string>)[a.table_name]}{" "}
                    {a.row_id}번 {a.action === "insert" ? "추가" : "수정"}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Rules password={password} />
            </div>
          </details>
        </TabsContent>

        <TabsContent value="case" className="space-y-4">
          {casePicker}
          {selected && (
            <Section title={selected.title}>
              <div className="space-y-3">
                {selected.goal && <p className="text-base break-keep"><b>목표</b> {selected.goal}</p>}
                <CaseChain caseId={selected.id} data={data} today={today} open={openRecord} goTab={goTab} />
                {selected.summary && <p className="text-base break-keep">{selected.summary}</p>}
                <div className="flex flex-wrap gap-1.5">
                  {CASE_STATUS.map((s) => (
                    <Button key={s} size="sm" variant={selected.status === s ? "default" : "outline"}
                      onClick={() => selected.status !== s && act("case-status", { id: selected.id, status: s })}>{s}</Button>
                  ))}
                </div>
                <AddForm key={selected.id} button="기록 추가" fields={eventFields(data)} onSubmit={(v) => act("add-event", { case_id: selected.id, ...v })} />
                <ul>
                  {data.events.filter((e) => e.case_id === selected.id).sort(byNewest).slice(0, shown)
                    .map((e) => <EventItem key={e.id} e={e} data={data} today={today} act={act} />)}
                </ul>
                {data.events.filter((e) => e.case_id === selected.id).length > shown && (
                  <Button variant="outline" className="h-11 w-full text-base" onClick={() => setShown(shown + 20)}>기록 더 보기</Button>
                )}
              </div>
            </Section>
          )}
          <AddForm
            button="새 사건"
            fields={[
              { key: "title", label: "사건 이름" },
              { key: "org", label: "상대 기관", type: "select", options: ORGS },
              { key: "goal", label: "목표", type: "area", hint: "무엇을 받으면 끝인가" },
              { key: "summary", label: "한 줄 설명", type: "area" },
            ]}
            onSubmit={(v) => act("add-case", v)}
          />
        </TabsContent>

        <TabsContent value="connect">
          <Connect data={data} password={password} open={openRecord} goCase={goCase} act={act} />
        </TabsContent>

        <TabsContent value="letter">
          <Letters password={password} />
        </TabsContent>

        <TabsContent value="union">
          <Union password={password} />
        </TabsContent>

        <TabsContent value="org" className="space-y-4">
          <details><summary className="min-h-11 cursor-pointer rounded-xl border px-4 py-3 text-base font-semibold">상대가 일하는 순서와 해마다 오는 일</summary><Patterns password={password} open={openRecord} /></details>
          <details><summary className="min-h-11 cursor-pointer rounded-xl border px-4 py-3 text-base font-semibold">부서별로 보기</summary><OrgUnits password={password} cases={data.cases} goCase={goCase} /></details>
          {TARGET_ORGS.map((org) => {
            const list = live.filter((e) => e.org === org).sort(byNewest);
            const promises = list.filter((e) => e.kind === "약속");
            const n = (o: string | null) => promises.filter((e) => e.outcome === o).length;
            return (
              <Section key={org} title={org}>
                <p className="text-sm">약속 {promises.length}건: 지킴 {n("지킴")}, 어김 {n("어김")}, 기다리는 중 {n(null)}</p>
                {list.length === 0 ? <Empty>아직 기록이 없습니다.</Empty> : (
                  <ul>{list.slice(0, 8).map((e) => <EventItem key={e.id} e={e} data={data} today={today} act={act} showCase />)}</ul>
                )}
              </Section>
            );
          })}
        </TabsContent>

        <TabsContent value="forecast" className="space-y-4">
          <Section title="예측">
            <p className="pb-2 text-sm text-muted-foreground break-keep">
              채점한 예측 {scored.length}건, 맞음 {scored.filter((f) => f.result === "맞음").length}건.
              {scored.length < 20 && " 20건이 넘기 전에는 적중률로 판단하지 않습니다."}
            </p>
            {caseOptions.length > 0 && (
              <AddForm
                button="예측 추가"
                fields={[
                  { key: "case_id", label: "사건", type: "select", options: caseOptions },
                  { key: "statement", label: "예측", type: "area", hint: "언제까지 무엇이 일어난다" },
                  { key: "level", label: "가능성", type: "select", options: LEVELS },
                  { key: "reason", label: "그렇게 보는 이유", type: "area" },
                  { key: "alternative", label: "다른 가능성", type: "area", hint: "나쁜 뜻이 없는 설명도 하나 적습니다" },
                  { key: "wrong_if", label: "무엇이 보이면 틀린 것인가", type: "area" },
                  { key: "judge_on", label: "채점일", type: "date" },
                  { key: "basis_events", label: "근거 기록 번호(있으면)", hint: "예: 123, 456" },
                ]}
                onSubmit={(v) => act("add-forecast", v)}
              />
            )}
            <ul>
              {[...data.forecasts]
                .sort((a, b) => Number(!!a.result) - Number(!!b.result) || a.judge_on.localeCompare(b.judge_on) || a.id - b.id)
                .map((f) => <ForecastItem key={f.id} f={f} data={data} today={today} act={act} />)}
            </ul>
          </Section>
        </TabsContent>

        <TabsContent value="option" className="space-y-4">
          {casePicker}
          {selected && (
            <Section title={selected.title}>
              {selected.goal && <p className="pb-3 text-base break-keep"><b>목표</b> {selected.goal}</p>}
              <OptionTable key={selected.id} caseId={selected.id} data={data} act={act} />
            </Section>
          )}
        </TabsContent>
      </Tabs>
    </main>
    </OpenRecord.Provider>
    </Pw.Provider>
  );
}
