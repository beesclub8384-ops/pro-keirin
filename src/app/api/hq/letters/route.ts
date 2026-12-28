import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import { DISPUTE_WORDS, LETTER_CHANNELS, LETTER_KINDS, LETTER_TO, joinBody, type HqLetter, type LetterCheck, type LetterContact, type LetterDraft, type LetterFile } from "@/lib/letter";
import { mailReady, notSent, sendLetter } from "@/lib/letter-mail";
import { LetterError, letterPdf, type LetterSender } from "@/lib/letter-pdf";
import { FILE_BUCKET, FILE_EXT } from "@/lib/hq";
import { createAdminClient, fetchAllRows } from "@/lib/supabase";

/**
 * 상황실 「공문」 탭 API. 비밀번호와 저장 방식은 /api/hq 와 같다 (POST { action, password, ... }).
 *   list, save, cancel, pdf, test, send
 * 밖으로 나가는 것은 send 뿐이고, 사람이 화면에서 「승인하고 보내기」를 눌렀을 때만 부른다.
 * 승인 검사와 「보낸 공문은 못 바꿈」은 DB 트리거(hq_letter_lock)가 지킨다.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = Record<string, unknown> & { action?: string; password?: string };
class BadInput extends Error {}

const COLS = "id, channel, unit_id, recipient, via, title, body, letter_no, letter_date, attachments, allowed_names, status, kind, to_email, files, content_hash, send_started_at, sent_at";
const FILE_PATH = new RegExp(`^\\d{4}/\\d{10,}-[a-z0-9]{8}\\.(?:${FILE_EXT.join("|")})$`);
/** 메일 하나에 붙일 수 있는 크기. 받는 쪽 메일함이 큰 메일을 돌려보내는 일이 잦다 */
const MAIL_MAX = 20 * 1024 * 1024;
/** 승인할 때만 보는 검사. 초안 화면에는 보이지 않는다 */
const LATER = /^(근거|숫자|검사:|같은 민원)/;

function textOf(b: Body, key: string, name: string, max: number, need = true): string {
  const v = String(b[key] ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").trim();
  if (need && !v) throw new BadInput(`${name}을(를) 적어주세요`);
  if (v.length > max) throw new BadInput(`${name}이(가) 너무 깁니다 (${max}자 이하)`);
  return v;
}

const lineOf = (b: Body, key: string, name: string, max: number) => textOf(b, key, name, max).replace(/\s*\n\s*/g, " ");

function listOf(v: unknown, max: number): string[] {
  return Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, max) : [];
}

function draftOf(b: Body): LetterDraft & { attachments: string[] } {
  const letter_date = String(b.letter_date ?? "");
  const t = /^\d{4}-\d{2}-\d{2}$/.test(letter_date) ? new Date(`${letter_date}T00:00:00Z`) : null;
  if (!t || Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== letter_date) throw new BadInput("날짜를 골라주세요");
  const letter_no = lineOf(b, "letter_no", "문서번호", 40);
  if (!/^PKRU 제\d{6}(-\d+)?호$/.test(letter_no)) throw new BadInput("문서번호는 「PKRU 제261228호」나 「PKRU 제261228-1호」 꼴이어야 합니다");
  const attachments = listOf(b.attachments, 20);
  return {
    recipient: lineOf(b, "recipient", "수신자", 100),
    via: lineOf(b, "via", "경유", 100),
    title: lineOf(b, "title", "제목", 100),
    body: joinBody(textOf(b, "text", "본문", 8000), attachments),
    letter_no, letter_date, attachments,
  };
}

function filesOf(v: unknown): LetterFile[] {
  if (!Array.isArray(v)) return [];
  if (v.length > 10) throw new BadInput("파일은 10개까지 붙일 수 있습니다");
  return v.map((f) => {
    const path = String((f as LetterFile)?.path ?? "");
    const name = String((f as LetterFile)?.name ?? "").replace(/[\u0000-\u001f\\/]/g, " ").trim().slice(0, 200);
    if (!FILE_PATH.test(path) || !name) throw new BadInput("붙일 파일이 올바르지 않습니다. 다시 올려주세요");
    return { path, name };
  });
}

function emailOf(v: unknown): string {
  const s = String(v ?? "").trim();
  if (s && !/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(s)) throw new BadInput("받는 메일 주소가 올바르지 않습니다 (한 곳만 적어주세요)");
  return s;
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }
  const denied = await gate(req, body.password);
  if (denied) return denied;
  try {
    const result = await run(body);
    if (!(result instanceof Uint8Array)) return NextResponse.json(result);
    return new Response(new Uint8Array(result), { headers: { "content-type": "application/pdf", "cache-control": "no-store" } });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof BadInput || e instanceof LetterError) return NextResponse.json({ error: message }, { status: 400 });
    console.error("[hq/letters]", body.action, message);
    return NextResponse.json({ error: `처리하지 못했습니다: ${message}` }, { status: 500 });
  }
}

async function run(b: Body): Promise<unknown> {
  const sb = createAdminClient();

  const assets = async (...keys: string[]) => {
    const { data, error } = await sb.from("hq_letter_assets").select("key, value").in("key", keys);
    if (error) throw new Error(error.message);
    return new Map(data.map((r) => [r.key as string, r.value as string]));
  };
  const makePdf = async (d: LetterDraft) => {
    const a = await assets("seal", "sender");
    const seal = a.get("seal");
    const sender = a.get("sender");
    if (!seal || !sender) throw new Error("직인이나 보내는 사람 정보가 없습니다");
    const from = JSON.parse(sender) as LetterSender;
    return { from, pdf: await letterPdf(d, from, new Uint8Array(Buffer.from(seal, "base64"))) };
  };

  /** 화면에서 본 그대로인 공문만 꺼내고, 붙일 것을 모두 갖춘다 */
  const prepare = async () => {
    if (!mailReady()) throw new BadInput("메일 비밀번호가 아직 사이트에 들어 있지 않습니다");
    const { data: l, error } = await sb.from("hq_letters").select(COLS).eq("id", Number(b.id) || 0).maybeSingle<HqLetter>();
    if (error) throw new Error(error.message);
    if (!l || l.status === "취소") throw new BadInput("공문을 찾을 수 없습니다. 새로고침해주세요");
    if (l.sent_at) throw new BadInput("이미 보낸 공문입니다");
    if (l.content_hash !== b.content_hash) throw new BadInput("그 사이에 공문이 바뀌었습니다. 새로고침해서 다시 읽어주세요");
    if ((l.attachments.length > 0) !== (l.files.length > 0)) {
      throw new BadInput(l.attachments.length ? "본문에 첨부가 적혀 있는데 붙일 파일이 없습니다" : "붙일 파일이 있는데 본문의 첨부 칸이 비어 있습니다");
    }
    const { from, pdf } = await makePdf(l);
    const files = [{ filename: `${l.title}(${l.letter_no}).pdf`, content: Buffer.from(pdf) }];
    for (const f of l.files) {
      const { data, error: e } = await sb.storage.from(FILE_BUCKET).download(f.path);
      if (e || !data) throw new BadInput(`붙일 파일을 열지 못했습니다: ${f.name}`);
      files.push({ filename: f.name, content: Buffer.from(await data.arrayBuffer()) });
    }
    if (files.reduce((n, f) => n + f.content.length, 0) > MAIL_MAX) throw new BadInput("붙일 파일이 모두 합쳐 20MB를 넘습니다");
    return { l, from, files };
  };

  switch (b.action) {
    case "list": {
      const letters = await fetchAllRows<HqLetter>(sb.from("hq_letters").select(COLS).order("id") as never, { orderedBy: "id" });
      const contacts = JSON.parse((await assets("contacts")).get("contacts") ?? "[]") as LetterContact[];
      return { letters: letters.reverse(), contacts, mailReady: mailReady() };
    }

    case "save": {
      const d = draftOf(b);
      const to = LETTER_TO.find((t) => t.recipient === d.recipient);
      const channel = String(b.channel ?? "");
      if (!(LETTER_CHANNELS as readonly string[]).includes(channel)) throw new BadInput("보내는 방법을 골라주세요");
      const kind = String(b.kind ?? "");
      if (!(LETTER_KINDS as readonly string[]).includes(kind)) throw new BadInput("공문 종류를 골라주세요");
      const word = `${d.title}\n${d.body}`.match(DISPUTE_WORDS)?.[0];
      if (kind === "일상" && word) throw new BadInput(`「${word}」(이)라는 말이 있어 일상 공문으로 저장할 수 없습니다. 종류를 「다투는 공문」으로 바꿔주세요`);
      const row = { ...d, channel, kind, to_email: emailOf(b.to_email), files: filesOf(b.files), unit_id: to?.unit_id ?? null, allowed_names: listOf(b.allowed_names, 300) };
      const id = b.id ? Number(b.id) : null;
      if (id !== null && (!Number.isSafeInteger(id) || id <= 0)) throw new BadInput("번호가 올바르지 않습니다");
      const { data, error } = id
        ? await sb.from("hq_letters").update(row).eq("id", id).eq("status", "초안").select("id")
        : await sb.from("hq_letters").insert(row).select("id");
      if (error?.code === "23505") throw new BadInput(`문서번호 ${d.letter_no}는 이미 쓴 번호입니다`);
      if (error) throw new Error(error.message);
      if (!data.length) throw new BadInput("고칠 수 있는 초안이 아닙니다. 새로고침해주세요");
      const check = await sb.rpc("hq_letter_check", { p_id: data[0].id });
      if (check.error) throw new Error(`저장은 됐지만 검사하지 못했습니다: ${check.error.message}`);
      return { id: data[0].id, checks: (check.data as LetterCheck[]).filter((c) => !LATER.test(c.rule)) };
    }

    // 지우지 않고 취소로 남긴다. 취소하면 그 문서번호를 다시 쓸 수 있다
    case "cancel": {
      const id = Number(b.id);
      if (!Number.isSafeInteger(id) || id <= 0) throw new BadInput("번호가 올바르지 않습니다");
      const { data, error } = await sb.from("hq_letters").update({ status: "취소" }).eq("id", id).eq("status", "초안").is("sent_at", null).select("id");
      if (error) throw new Error(error.message);
      if (!data.length) throw new BadInput("취소할 수 있는 초안이 아닙니다. 새로고침해주세요");
      return { ok: true };
    }

    case "pdf": {
      const d = draftOf(b);
      return (await makePdf(d)).pdf;
    }

    // 받는 곳이 아니라 조합 메일로만 간다. 승인하지 않고, 보낸 기록도 남기지 않는다
    case "test": {
      const { l, from, files } = await prepare();
      await sendLetter({ l, from, files, to: from.email, test: true });
      return { ok: true, to: from.email };
    }

    case "send": {
      const { l, from, files } = await prepare();
      if (l.channel !== "이메일") throw new BadInput("보내는 방법이 「이메일」인 공문만 여기서 보낼 수 있습니다");
      if (!l.to_email) throw new BadInput("받는 메일 주소가 없습니다");
      if (l.status === "초안") {
        const { data, error } = await sb.from("hq_letters").update({ status: "승인" })
          .eq("id", l.id).eq("status", "초안").eq("content_hash", l.content_hash).select("id");
        if (error) throw error.code === "P0001" ? new BadInput(error.message) : new Error(error.message);
        if (!data.length) throw new BadInput("그 사이에 공문이 바뀌었습니다. 새로고침해주세요");
      }
      // 먼저 자리를 잡아, 두 번 눌러도 한 번만 나가게 한다
      const { data: mine, error } = await sb.from("hq_letters").update({ send_started_at: new Date().toISOString() })
        .eq("id", l.id).eq("status", "승인").eq("content_hash", l.content_hash).is("send_started_at", null).is("sent_at", null).select("id");
      if (error) throw new Error(error.message);
      if (!mine.length) throw new BadInput("이미 보내는 중이거나 보냈는지 확인이 필요한 공문입니다. 다음 메일의 보낸메일함을 봐주세요");
      let sent_id: string;
      try {
        sent_id = await sendLetter({ l, from, files, to: l.to_email, test: false });
      } catch (e) {
        if (!notSent(e)) throw new BadInput("보냈는지 확실하지 않습니다. 다시 누르지 말고 다음 메일의 보낸메일함을 먼저 봐주세요");
        // 나가지 않은 것이 분명하면 초안으로 되돌려 고치거나 다시 보낼 수 있게 한다
        const back = await sb.from("hq_letters").update({ send_started_at: null, status: "초안" }).eq("id", l.id).is("sent_at", null);
        if (back.error) console.error("[hq/letters] 되돌리기 실패", back.error.message);
        throw e;
      }
      const done = await sb.from("hq_letters").update({ sent_at: new Date().toISOString(), sent_id }).eq("id", l.id).select("id");
      if (done.error || !done.data.length) {
        console.error("[hq/letters] 보낸 기록 실패", done.error?.message);
        throw new BadInput("메일은 나갔지만 보낸 기록을 남기지 못했습니다. 다시 보내지 마세요");
      }
      return { ok: true, to: l.to_email };
    }

    default:
      throw new BadInput("알 수 없는 요청입니다");
  }
}
