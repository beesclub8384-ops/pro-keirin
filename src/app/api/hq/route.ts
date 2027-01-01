import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import { createAdminClient, fetchAllRows } from "@/lib/supabase";
import {
  CASE_STATUS, DOC_ORG, DOC_PAGE, DOC_VIEWS, KINDS, LABELS, LEVELS, ORGS, OUTCOMES, OPTION_OUTCOMES, RESULTS, TIERS, VERIFIED, WATCH_RESULTS,
  snoozeDate, todayKst,
  type HqAudit, type HqCard, type HqCase, type HqCaseSuggest, type HqFlow, type HqHealth, type HqLink, type HqNotice, type HqNoticeState, type HqRecordLinks, type HqTopic, type HqTopicDoc, type HqDoc, type HqDuesCheck, HqDuesCount, type HqDuesImport, type HqEvent, type HqForecast, type HqInbox, type HqIntake, type HqOption, type HqPattern, type HqPayout, type HqRule, type HqRun, type HqSource, type HqUnionData, type HqUnit, type HqUnitEvent, type HqWatch,
} from "@/lib/hq";

/**
 * 상황실(/hq) API. /api/records 와 같은 방식이다.
 * - 모든 요청은 POST { action, password, ...data }. 비밀번호는 RECORDS_PASSWORD 를 같이 쓴다.
 * - hq_* 표는 RLS 정책이 0개라 이 라우트(service role)로만 읽고 쓴다.
 * - 기록을 지우는 action 은 없다 (signal-unack 은 '봤음' 표시만 푼다). 잘못 적은 기록은 '취소' 표시로 남긴다 (DB 트리거도 삭제를 막는다).
 * - 외부로 보내는 기능은 없다. 결정은 사람이 하고 여기에는 기록만 한다.
 */
export const dynamic = "force-dynamic";

type Body = Record<string, unknown> & { action?: string; password?: string };

class BadInput extends Error {}

function text(b: Body, key: string, name: string, max = 2000): string {
  const v = String(b[key] ?? "").trim();
  if (!v) throw new BadInput(`${name}을(를) 적어주세요`);
  if (v.length > max) throw new BadInput(`${name}이(가) 너무 깁니다 (${max}자 이하)`);
  return v;
}

function optText(b: Body, key: string, max = 2000): string | null {
  const v = String(b[key] ?? "").trim();
  if (v.length > max) throw new BadInput(`입력이 너무 깁니다 (${max}자 이하)`);
  return v || null;
}

function pick<T extends string>(b: Body, key: string, list: readonly T[], name: string): T {
  const v = String(b[key] ?? "");
  if (!list.includes(v as T)) throw new BadInput(`${name}을(를) 골라주세요`);
  return v as T;
}

function idOf(b: Body, key = "id"): number {
  const v = Number(b[key]);
  if (!Number.isSafeInteger(v) || v <= 0) throw new BadInput("번호가 올바르지 않습니다");
  return v;
}

function optDate(b: Body, key: string, name: string): string | null {
  const v = String(b[key] ?? "").trim();
  if (!v) return null;
  const t = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00Z`) : null;
  if (!t || Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== v) {
    throw new BadInput(`${name}이(가) 실제 날짜가 아닙니다`);
  }
  return v;
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }
  const denied = await gate(req, body.password);
  if (denied) return denied;
  try {
    return send(await run(body));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof BadInput) return NextResponse.json({ error: message }, { status: 400 });
    console.error("[hq]", body.action, message);
    return NextResponse.json({ error: `저장하거나 불러오지 못했습니다: ${message}` }, { status: 500 });
  }
}

/** 압축은 Next 와 Vercel 이 알아서 한다. 여기서 또 누르면 두 겹이 되어 브라우저가 읽지 못한다 */
function send(result: unknown): Response {
  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}

/** 화면이 쓰는 칸만 받는다 */
const EVENT_COLS = "id, case_id, org, dept, kind, happened_on, due_on, due_confirmed, body, label, verified, source_text, source_url, record_id, file_id, outcome, outcome_note, voided_at, void_reason, ask, snooze_until, checked_on, has_inference";

async function run(b: Body): Promise<unknown> {
  const sb = createAdminClient();

  const insert = async (table: string, row: Record<string, unknown>) => {
    const { data, error } = await sb.from(table).insert(row).select("id").single();
    if (error) throw new Error(error.message);
    return { ok: true, id: data.id };
  };
  // 없는 번호를 고치면 에러 없이 0행이 바뀐다. 바뀐 행이 없으면 실패로 돌려준다.
  const update = async (table: string, id: number, row: Record<string, unknown>) => {
    const { data, error } = await sb.from(table).update(row).eq("id", id).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new BadInput("해당 기록을 찾을 수 없습니다. 새로고침해주세요");
    return { ok: true };
  };
  const all = <T,>(table: string, cols = "*", key = "id") =>
    fetchAllRows<T>(sb.from(table).select(cols).order(key) as never, { orderedBy: key });

  /** 「123, 456번」처럼 적은 근거 번호. 없는 번호나 취소한 기록이면 저장하지 않는다 */
  const eventIds = async (v: unknown): Promise<number[]> => {
    const ids = [...new Set((String(v ?? "").match(/\d+/g) ?? []).map(Number))].slice(0, 30);
    if (!ids.length) return [];
    const { data, error } = await sb.from("hq_events").select("id").in("id", ids).is("voided_at", null);
    if (error) throw new Error(error.message);
    const lost = ids.filter((i) => !data.some((d) => d.id === i));
    if (lost.length) throw new BadInput(`근거 기록 ${lost.join(", ")}번을 찾지 못했습니다`);
    return ids;
  };

  switch (b.action) {
    case "auth":
      return { ok: true };

    case "all": {
      const [cases, events, forecasts, options, watch, records, audit, inbox, run] = await Promise.all([
        all<HqCase>("hq_cases"),
        all<HqEvent>("hq_events", EVENT_COLS),
        all<HqForecast>("hq_forecasts"),
        all<HqOption>("hq_options"),
        all<HqWatch>("hq_watch"),
        all<{ id: number; title: string }>("records", "id, title"),
        sb.from("hq_audit").select("id, at, table_name, row_id, action").order("id", { ascending: false }).limit(30),
        sb.from("hq_inbox").select("*").eq("status", "새것").order("id", { ascending: false }).limit(100),
        sb.from("hq_runs").select("ran_at, result, found, note").eq("job", "아침 확인").order("id", { ascending: false }).limit(1),
      ]);
      if (inbox.error) throw new Error(inbox.error.message);
      if (run.error) throw new Error(run.error.message);
      if (audit.error) throw new Error(audit.error.message);
      return { cases, events, forecasts, options, watch, records, audit: audit.data as HqAudit[],
        inbox: inbox.data as HqInbox[], lastRun: (run.data[0] as HqRun | undefined) ?? null };
    }

    // 승인 카드. 검사가 끝나 올라온 것과 최근에 답한 것
    case "cards": {
      const { data, error } = await sb.from("hq_cards")
        .select("id, kind, title, why_now, body, if_not, prepare, deadline, deadline_note, basis_events, status, answer, answered_at, snooze_until, done_on, done_note")
        .in("status", ["올림", "승인", "거절", "나중에", "답함"]).order("id", { ascending: false }).limit(40);
      if (error) throw new Error(error.message);
      return { cards: data as HqCard[] };
    }

    // 누르기 전 상태까지 맞아야 바뀐다. 두 화면에서 겹쳐 눌러도 한 번만 된다
    case "card-answer": {
      const id = idOf(b);
      const answer = pick(b, "answer", ["승인", "거절", "나중에", "답함", "되돌리기"] as const, "답");
      const { data: c, error } = await sb.from("hq_cards").select("kind, status, deadline, done_on").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!c) throw new BadInput("카드를 찾을 수 없습니다. 새로고침해주세요");
      const undo = answer === "되돌리기";
      if (undo ? c.done_on || !["승인", "거절", "나중에", "답함"].includes(c.status) : !["올림", "나중에"].includes(c.status)) {
        throw new BadInput(c.done_on ? "이미 준비가 끝난 카드입니다" : "이미 답하신 카드입니다. 새로고침해주세요");
      }
      if (!undo && answer !== "나중에" && (c.kind === "질문") !== (answer === "답함")) throw new BadInput("이 카드에는 쓸 수 없는 답입니다");
      const today = todayKst();
      const { data, error: e2 } = await sb.from("hq_cards").update(undo
        ? { status: "올림", answer: null, answered_at: null, snooze_until: null }
        : {
          status: answer, answered_at: new Date().toISOString(),
          answer: answer === "답함" ? text(b, "note", "답", 1000) : optText(b, "note", 1000),
          snooze_until: answer === "나중에" ? snoozeDate(c.deadline ?? "9999-12-31", today) : null,
        }).eq("id", id).eq("status", c.status).select("id");
      if (e2) throw new Error(e2.message);
      if (!data.length) throw new BadInput("그 사이에 카드가 바뀌었습니다. 새로고침해주세요");
      return { ok: true };
    }

    // 계산이 몇 초 걸려 화면이 따로 부른다. 실패해도 나머지 화면은 그대로 보인다.
    case "signals": {
      const [sig, acks] = await Promise.all([
        sb.rpc("hq_signals", { p_today: todayKst() }),
        all<{ key: string; note: string | null; acked_at: string }>("hq_signal_acks", "*", "key"),
      ]);
      if (sig.error) throw new Error(sig.error.message);
      if (!sig.data) throw new Error("자동 점검 결과가 비어 있습니다");
      return { ...(sig.data as object), acks };
    }

    // 노조별 출주·제재 비교, 경주 구성, 매출. 몇 초 걸려 위의 것과 따로 부른다
    case "brain": {
      const { data, error } = await sb.rpc("hq_brain_signals", { p_today: todayKst() });
      if (error) throw new Error(error.message);
      if (!data) throw new Error("숫자 비교 결과가 비어 있습니다");
      return data;
    }

    // 사건마다 기록 → 예측 → 대응안 → 결정 → 결과가 어디서 끊겼는지
    case "flow": {
      const { data, error } = await sb.rpc("hq_flow", { p_today: todayKst() });
      if (error) throw new Error(error.message);
      return { rows: data as HqFlow[] };
    }

    case "health": {
      const { data, error } = await sb.rpc("hq_health", { p_today: todayKst() });
      if (error) throw new Error(error.message);
      return { rows: data as HqHealth[] };
    }

    // 주제와 주제마다 이어진 기록 번호. 기록 본문은 화면이 이미 갖고 있다
    case "topics": {
      const [topics, links] = await Promise.all([
        all<{ id: number; key: string; name: string; case_id: number | null; active: boolean }>("hq_topics", "id, key, name, case_id, active"),
        all<{ topic_id: number; event_id: number; voided_at: string | null }>("hq_event_topics", "id, topic_id, event_id, voided_at"),
      ]);
      const ids = new Map<number, number[]>();
      for (const l of links) if (!l.voided_at) ids.set(l.topic_id, [...(ids.get(l.topic_id) ?? []), l.event_id]);
      const list: HqTopic[] = topics.filter((t) => t.active).map((t) => ({ id: t.id, key: t.key, name: t.name, case_id: t.case_id, events: ids.get(t.id) ?? [] }));
      return { topics: list };
    }

    case "topic-docs": {
      const { data, error } = await sb.rpc("hq_topic_docs", { p_key: text(b, "key", "주제", 60), p_limit: 30 });
      if (error) throw new Error(error.message);
      return { docs: data as HqTopicDoc[] };
    }

    // 기록 한 건에 이어진 것: 다른 기록, 주제, 출처 파일과 공공자료, 부서
    case "record-links": {
      const id = idOf(b);
      const [out, back, topics, sources, units] = await Promise.all([
        sb.from("hq_event_graph").select("id:to_id, kind, why").eq("from_id", id).limit(200),
        sb.from("hq_event_graph").select("id:from_id, kind, why").eq("to_id", id).limit(200),
        sb.from("hq_event_topics").select("topic:hq_topics(name)").eq("event_id", id).is("voided_at", null),
        sb.from("hq_event_sources").select("basis, drive_file_id, doc:hq_docs(title, url)").eq("event_id", id).is("voided_at", null).limit(50),
        sb.from("hq_event_units").select("basis, unit:hq_units(name)").eq("event_id", id).is("voided_at", null),
      ]);
      for (const r of [out, back, topics, sources, units]) if (r.error) throw new Error(r.error.message);
      type Src = { basis: string; drive_file_id: string | null; doc: { title: string; url: string } | null };
      const src = (sources.data ?? []) as unknown as Src[];
      const fileIds = src.map((s) => s.drive_file_id).filter((x): x is string => !!x);
      const titles = new Map<string, string>();
      if (fileIds.length) {
        const { data, error } = await sb.from("hq_drive_files").select("file_id, title").in("file_id", fileIds);
        if (error) throw new Error(error.message);
        for (const f of data) titles.set(f.file_id, f.title);
      }
      const links = new Map<number, HqLink>();
      for (const l of [...(out.data ?? []), ...(back.data ?? [])] as unknown as HqLink[]) {
        if (!links.has(l.id) || l.kind !== "같은 자료") links.set(l.id, l);
      }
      const data: HqRecordLinks = {
        links: [...links.values()],
        topics: ((topics.data ?? []) as unknown as { topic: { name: string } }[]).map((t) => t.topic.name),
        sources: src.map((s) => ({
          title: s.doc?.title ?? titles.get(s.drive_file_id ?? "") ?? "이름을 모르는 파일",
          // 드라이브에 있는 파일만 주소로 열린다. PC·카톡에서 읽은 것은 이름만 안다
          url: s.doc?.url ?? (s.drive_file_id && /^[A-Za-z0-9_-]{25,}$/.test(s.drive_file_id) ? `https://drive.google.com/open?id=${s.drive_file_id}` : null),
        })),
        units: ((units.data ?? []) as unknown as { basis: string; unit: { name: string } }[]).filter((u) => u.basis !== "기본값").map((u) => u.unit.name),
      };
      return data;
    }

    // 사건이 비어 있는 기록에 맞을 사건 추천. 넣는 것은 사람이 정한다
    case "case-suggest":
      return { rows: await all<HqCaseSuggest>("hq_case_suggest", "*", "event_id") };

    case "event-case":
      return update("hq_events", idOf(b), { case_id: idOf(b, "case_id") });

    case "signal-ack": {
      const key = text(b, "key", "항목", 200);
      const { error } = await sb.from("hq_signal_acks").upsert({ key, note: optText(b, "note", 500), acked_at: new Date().toISOString() });
      if (error) throw new Error(error.message);
      return { ok: true };
    }

    case "signal-unack": {
      const { error } = await sb.from("hq_signal_acks").delete().eq("key", text(b, "key", "항목", 200));
      if (error) throw new Error(error.message);
      return { ok: true };
    }

    case "add-case":
      return insert("hq_cases", {
        title: text(b, "title", "사건 이름", 200),
        orgs: [pick(b, "org", ORGS, "기관")],
        goal: optText(b, "goal"),
        summary: optText(b, "summary"),
      });

    // 새 소식을 사건에 넣거나 버린다. 넣을 때는 출처가 함께 옮겨지고 '미확인'으로 시작한다.
    case "inbox-take": {
      const id = idOf(b);
      const case_id = idOf(b, "case_id");
      // 먼저 '넣음'으로 바꿔 두 번 눌러도 한 번만 들어가게 한다. 뒤에서 실패하면 되돌린다
      const { data: it, error } = await sb.from("hq_inbox").update({ status: "넣음", handled_at: new Date().toISOString() })
        .eq("id", id).eq("status", "새것").select("*").maybeSingle();
      if (error) throw new Error(error.message);
      if (!it) throw new BadInput("이미 처리한 소식입니다. 새로고침해주세요");
      try {
        await insert("hq_events", {
          case_id, org: it.org, kind: "행동", happened_on: it.published_on, body: `${it.title}. ${it.body}`,
          label: "상대 주장", verified: "미확인", source_text: it.source_name, source_url: it.source_url,
        });
      } catch (e) {
        await sb.from("hq_inbox").update({ status: "새것", handled_at: null }).eq("id", id);
        throw e;
      }
      return { ok: true };
    }

    case "inbox-drop":
      return update("hq_inbox", idOf(b), { status: "버림", handled_at: new Date().toISOString() });

    case "case-status":
      return update("hq_cases", idOf(b), { status: pick(b, "status", CASE_STATUS, "상태") });

    case "add-event": {
      const kind = pick(b, "kind", KINDS, "종류");
      const label = pick(b, "label", LABELS, "구분");
      const due_on = optDate(b, "due_on", "기한");
      const source_text = optText(b, "source_text", 500);
      const source_url = optText(b, "source_url", 1000);
      const record_id = b.record_id ? idOf(b, "record_id") : null;
      if (kind !== "행동" && !due_on) throw new BadInput("약속과 기한에는 날짜가 필요합니다");
      if (source_url && !/^https?:\/\//.test(source_url)) throw new BadInput("주소는 http로 시작해야 합니다");
      if (label === "사실" && !source_text && !source_url && !record_id) {
        throw new BadInput("출처가 없으면 '사실'로 저장할 수 없습니다. 출처를 적거나 '의견'·'추정'으로 바꿔주세요");
      }
      return insert("hq_events", {
        case_id: b.case_id ? idOf(b, "case_id") : null,
        org: pick(b, "org", ORGS, "기관"),
        dept: optText(b, "dept", 100),
        kind, label, due_on, source_text, source_url, record_id,
        happened_on: optDate(b, "happened_on", "날짜"),
        due_confirmed: b.due_confirmed === true,
        verified: pick(b, "verified", VERIFIED, "확인 상태"),
        body: text(b, "body", "내용"),
      });
    }

    case "event-outcome":
      return update("hq_events", idOf(b), {
        outcome: pick(b, "outcome", OUTCOMES, "결과"),
        outcome_note: optText(b, "note", 500),
      });

    case "event-reopen":
      return update("hq_events", idOf(b), { outcome: null, outcome_note: null, snooze_until: null });

    case "event-snooze": {
      const id = idOf(b);
      const { data: ev, error } = await sb.from("hq_events").select("due_on").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!ev?.due_on) throw new BadInput("날짜가 있는 기록이 아닙니다");
      return update("hq_events", id, { snooze_until: snoozeDate(ev.due_on, todayKst()) });
    }

    case "event-postpone": {
      const due = optDate(b, "due_on", "새 날짜");
      if (!due) throw new BadInput("새 날짜를 적어주세요");
      const { data, error } = await sb.rpc("hq_postpone", {
        p_id: idOf(b), p_due: due, p_source: text(b, "source_text", "어떻게 알았는지", 500), p_today: todayKst(),
      });
      if (error) throw error.code === "P0001" ? new BadInput(error.message) : new Error(error.message);
      return { ok: true, id: data };
    }

    case "event-confirm-due":
      return update("hq_events", idOf(b), { due_confirmed: true });

    case "event-void":
      return update("hq_events", idOf(b), {
        voided_at: new Date().toISOString(),
        void_reason: text(b, "note", "취소하는 이유", 500),
      });

    case "add-forecast": {
      const judge_on = optDate(b, "judge_on", "채점일");
      if (!judge_on) throw new BadInput("채점일을 적어주세요");
      if (judge_on <= todayKst()) throw new BadInput("채점일은 오늘보다 뒤여야 합니다");
      const basis = await eventIds(b.basis_events);
      return insert("hq_forecasts", {
        basis_events: basis,
        case_id: idOf(b, "case_id"),
        statement: text(b, "statement", "예측 문장"),
        level: pick(b, "level", LEVELS, "가능성"),
        reason: text(b, "reason", "그렇게 보는 이유"),
        alternative: text(b, "alternative", "다른 가능성"),
        wrong_if: text(b, "wrong_if", "틀린 것으로 볼 조건"),
        judge_on,
      });
    }

    case "judge":
      return update("hq_forecasts", idOf(b), {
        result: pick(b, "result", RESULTS, "채점 결과"),
        result_note: optText(b, "note", 500),
        judged_at: new Date().toISOString(),
      });

    case "add-option":
      return insert("hq_options", {
        basis_events: await eventIds(b.basis_events),
        case_id: idOf(b, "case_id"),
        tier: pick(b, "tier", TIERS, "강도"),
        todo: text(b, "todo", "할 일"),
        gain: optText(b, "gain"),
        cost: optText(b, "cost"),
        reaction: optText(b, "reaction"),
        stop_when: text(b, "stop_when", "멈출 때"),
      });

    // 언제까지 정할지, 누가 할지
    case "option-plan":
      return update("hq_options", idOf(b), { decide_by: optDate(b, "decide_by", "정할 날"), owner: optText(b, "owner", 100) });

    // 채택한 안을 해 본 결과
    case "option-result": {
      const { data, error } = await sb.from("hq_options").update({
        done_on: optDate(b, "done_on", "한 날") ?? todayKst(),
        outcome: pick(b, "outcome", OPTION_OUTCOMES, "결과"),
        outcome_note: optText(b, "note", 1000),
      }).eq("id", idOf(b)).eq("status", "채택").select("id");
      if (error) throw new Error(error.message);
      if (!data.length) throw new BadInput("채택한 대응안에만 결과를 적을 수 있습니다");
      return { ok: true };
    }

    case "decide-option": {
      const id = idOf(b);
      const status = pick(b, "status", ["채택", "접음", "검토"] as const, "결정");
      if (status === "채택") {
        const { data: opt, error } = await sb.from("hq_options").select("case_id, tier").eq("id", id).maybeSingle();
        if (error) throw new Error(error.message);
        if (!opt) throw new BadInput("해당 대응안을 찾을 수 없습니다");
        if (opt.tier === "강") {
          const { count, error: cErr } = await sb.from("hq_events").select("id", { count: "exact", head: true })
            .eq("case_id", opt.case_id).eq("label", "사실").is("voided_at", null);
          if (cErr) throw new Error(cErr.message);
          if (!count) throw new BadInput("출처 있는 '사실' 기록이 하나도 없어 '강' 안은 채택할 수 없습니다");
        }
      }
      return update("hq_options", id, {
        status,
        decided_note: optText(b, "note", 500),
        decided_at: status === "검토" ? null : new Date().toISOString(),
      });
    }

    case "watch-check": {
      const result = pick(b, "result", WATCH_RESULTS, "확인 결과");
      const today = todayKst();
      return update("hq_watch", idOf(b), {
        last_result: result,
        last_try_on: today,
        last_note: optText(b, "note", 500),
        ...(result === "확인 못 함" ? {} : { last_ok_on: today }),
      });
    }

    // 기관·부서 표와 부서마다 이어진 기록 수. 무효로 돌린 기록과 무효로 돌린 연결은 세지 않는다
    case "units": {
      const [units, links, events] = await Promise.all([
        all<Omit<HqUnit, "n" | "sure">>("hq_units", "id, org, name, parent_id, kind, role_note, basis"),
        all<{ unit_id: number; event_id: number; basis: string; voided_at: string | null }>("hq_event_units", "id, unit_id, event_id, basis, voided_at"),
        all<{ id: number; voided_at: string | null }>("hq_events", "id, voided_at"),
      ]);
      const liveEvents = new Set(events.filter((e) => !e.voided_at).map((e) => e.id));
      const count = new Map<number, { n: number; sure: number }>();
      for (const l of links) {
        if (l.voided_at || !liveEvents.has(l.event_id)) continue;
        const c = count.get(l.unit_id) ?? { n: 0, sure: 0 };
        c.n += 1;
        if (l.basis !== "기본값") c.sure += 1;
        count.set(l.unit_id, c);
      }
      return { units: units.map((u) => ({ ...u, ...(count.get(u.id) ?? { n: 0, sure: 0 }) })) };
    }

    // 부서 하나에 이어진 기록. 1000건이 넘으면 잘린다는 것을 화면에 알린다
    case "unit-events": {
      const LIMIT = 1000;
      const { data, error } = await sb.from("hq_event_units")
        .select("basis, hq_events!inner(id, case_id, org, kind, happened_on, body, label, verified, voided_at)")
        .eq("unit_id", idOf(b)).is("voided_at", null).is("hq_events.voided_at", null).order("id").limit(LIMIT);
      if (error) throw new Error(error.message);
      type Row = { basis: string; hq_events: Omit<HqUnitEvent, "basis"> & { voided_at: string | null } };
      const list: HqUnitEvent[] = (data as unknown as Row[]).map(({ basis, hq_events: e }) => ({
        id: e.id, case_id: e.case_id, org: e.org, kind: e.kind, happened_on: e.happened_on,
        body: e.body, label: e.label, verified: e.verified, basis,
      }));
      list.sort((x, y) => (y.happened_on ?? "").localeCompare(x.happened_on ?? "") || y.id - x.id);
      return { events: list, cut: data.length >= LIMIT };
    }

    // 절차·달력 표: 상대가 일하는 순서와 해마다 오는 일. 무효로 돌린 줄은 빼고 준다
    case "patterns": {
      const [patterns, units] = await Promise.all([
        all<Omit<HqPattern, "unit_name"> & { voided_at: string | null }>("hq_patterns"),
        all<{ id: number; name: string }>("hq_units", "id, name"),
      ]);
      const names = new Map(units.map((u) => [u.id, u.name]));
      return {
        patterns: patterns.filter((p) => !p.voided_at).map((p) => ({ ...p, unit_name: p.unit_id ? names.get(p.unit_id) ?? null : null })),
      };
    }

    // 승인 단계표. 화면에서는 보기만 한다 (고치는 것은 사무국장이 말로 정한 뒤 DB 에서 한다)
    case "rules": {
      const rules = await all<HqRule & { voided_at: string | null }>("hq_rules");
      return { rules: rules.filter((r) => !r.voided_at) };
    }

    // 「조합」 탭: 조합원 수, 지급 표, 회비 표 요약. 회비는 칸이 많아 DB 가 센 요약만 받는다
    case "union": {
      const [members, payouts, imp, dues, check, bank] = await Promise.all([
        all<{ racer_id: string; grade: string | null }>("hq_members", "racer_id, grade", "racer_id"),
        all<HqPayout & { voided_at: string | null }>("hq_payouts"),
        sb.from("hq_dues_imports").select("*").order("id", { ascending: false }).limit(1),
        sb.rpc("hq_dues_summary"),
        sb.rpc("hq_dues_check", { p_from: `${Number(todayKst().slice(0, 4)) - 1}-01-01` }),
        sb.from("hq_bank_syncs").select("covers_to").order("covers_to", { ascending: false }).limit(1),
      ]);
      if (imp.error) throw new Error(imp.error.message);
      if (dues.error) throw new Error(dues.error.message);
      if (check.error) throw new Error(check.error.message);
      if (bank.error) throw new Error(bank.error.message);
      const byGrade: Record<string, number> = {};
      for (const m of members) byGrade[m.grade ?? "등급 없음"] = (byGrade[m.grade ?? "등급 없음"] ?? 0) + 1;
      const data: HqUnionData = {
        members: { total: members.length, byGrade },
        payouts: payouts.filter((p) => !p.voided_at),
        duesImport: (imp.data[0] as HqDuesImport | undefined) ?? null,
        dues: (dues.data as HqDuesCount[] | null) ?? [],
        duesCheck: (check.data as HqDuesCheck[] | null) ?? [],
        bankUntil: (bank.data[0]?.covers_to as string | undefined) ?? null,
      };
      return data;
    }

    // 자료 수집 현황. 수는 DB 보기가 그때그때 센다. 취소한 기록은 전체 기록 수에서 뺀다
    case "intake": {
      const [rows, events] = await Promise.all([
        all<HqIntake>("hq_intake_now"),
        sb.from("hq_events").select("id", { count: "exact", head: true }).is("voided_at", null),
      ]);
      if (events.error) throw new Error(events.error.message);
      if (events.count === null) throw new Error("기록 수를 세지 못했습니다");
      return { rows, events: events.count };
    }

    case "doc-sources": {
      const [sources, state, list] = await Promise.all([
        all<HqSource>("hq_source_state", "*", "key"),
        sb.from("hq_notice_state").select("*").order("org").order("board"),
        sb.from("hq_notices").select("id, org, board, title, posted_on, url").order("posted_on", { ascending: false }).order("id", { ascending: false }).limit(40),
      ]);
      if (state.error) throw new Error(state.error.message);
      if (list.error) throw new Error(list.error.message);
      return { sources, noticeState: state.data as HqNoticeState[], notices: list.data as HqNotice[] };
    }

    // 공공자료 찾기. 양이 많아 "all" 에 넣지 않고 30건씩 따로 부른다. 총수는 DB 가 센 값이다
    case "docs": {
      const view = pick(b, "view", DOC_VIEWS, "보기");
      const org = optText(b, "org", 50);
      const page = Math.max(0, Math.min(1000, Math.trunc(Number(b.page)) || 0));
      let q = sb.from("hq_docs").select("*, src:hq_sources!inner(org)", { count: "exact" });
      const words = (optText(b, "q", 100) ?? "").split(/\s+/).filter(Boolean);
      // 찾을 말이 있으면 '관련 자료'로 고르지 않은 것까지 모두 찾는다
      if (view === "관련 자료" && words.length === 0) q = q.eq("hit", true);
      if (view === "알린 것") q = q.in("grade", ["먼저", "아침"]);
      if (org) q = q.eq("src.org", org);
      for (const w of words) {
        const safe = w.replace(/[%,()"'*:\\]/g, "_"); // _ 는 아무 글자 하나
        if (/[^_]/.test(safe)) q = q.or(`title.ilike.%${safe}%,summary.ilike.%${safe}%`);
      }
      const { data, error, count } = await q
        .order("posted_on", { ascending: false, nullsFirst: false }).order("id", { ascending: false })
        .range(page * DOC_PAGE, (page + 1) * DOC_PAGE - 1);
      if (error) throw new Error(error.message);
      return { docs: data as unknown as HqDoc[], total: count ?? 0 };
    }

    // 공공자료를 사건에 넣는다. 먼저 자리를 잡아(case_id) 두 번 눌러도 한 번만 들어가게 한다
    case "doc-take": {
      const id = idOf(b);
      const case_id = idOf(b, "case_id");
      const { data: d, error } = await sb.from("hq_docs").update({ case_id }).eq("id", id).is("case_id", null)
        .select("title, summary, posted_on, url, src:hq_sources(org, name)").maybeSingle();
      if (error) throw new Error(error.message);
      if (!d) throw new BadInput("이미 사건에 넣은 자료입니다. 새로고침해주세요");
      const src = d.src as unknown as { org: string; name: string };
      const org = DOC_ORG[src.org] ?? "기타";
      try {
        await insert("hq_events", {
          case_id, org, kind: "행동", happened_on: d.posted_on,
          body: `${org === "기타" ? `${src.org}: ` : ""}${d.title}${d.summary ? `. ${d.summary}` : ""}`,
          label: "상대 주장", verified: "미확인", source_text: `${src.org} ${src.name}`, source_url: d.url,
        });
      } catch (e) {
        await sb.from("hq_docs").update({ case_id: null }).eq("id", id);
        throw e;
      }
      return { ok: true };
    }

    default:
      throw new BadInput("알 수 없는 요청입니다");
  }
}
