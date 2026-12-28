import { NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import { LETTER_CHANNELS, LETTER_TO, joinBody, type HqLetter, type LetterCheck, type LetterDraft } from "@/lib/letter";
import { LetterError, letterPdf, type LetterSender } from "@/lib/letter-pdf";
import { createAdminClient, fetchAllRows } from "@/lib/supabase";

/**
 * 상황실 「공문」 탭 API. 비밀번호와 저장 방식은 /api/hq 와 같다 (POST { action, password, ... }).
 *   list, save, cancel, pdf
 * 밖으로 보내는 기능은 없다. 승인도 여기서 하지 않는다 (승인 잠금은 DB 트리거에 있다).
 */
export const dynamic = "force-dynamic";

type Body = Record<string, unknown> & { action?: string; password?: string };
class BadInput extends Error {}

const COLS = "id, channel, unit_id, recipient, via, title, body, letter_no, letter_date, attachments, allowed_names, status";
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

  switch (b.action) {
    case "list": {
      const letters = await fetchAllRows<HqLetter>(sb.from("hq_letters").select(COLS).order("id") as never, { orderedBy: "id" });
      return { letters: letters.reverse() };
    }

    case "save": {
      const d = draftOf(b);
      const to = LETTER_TO.find((t) => t.recipient === d.recipient);
      const channel = String(b.channel ?? "");
      if (!(LETTER_CHANNELS as readonly string[]).includes(channel)) throw new BadInput("보내는 방법을 골라주세요");
      const row = { ...d, channel, unit_id: to?.unit_id ?? null, allowed_names: listOf(b.allowed_names, 300) };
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
      const { data, error } = await sb.from("hq_letters").update({ status: "취소" }).eq("id", id).eq("status", "초안").select("id");
      if (error) throw new Error(error.message);
      if (!data.length) throw new BadInput("취소할 수 있는 초안이 아닙니다. 새로고침해주세요");
      return { ok: true };
    }

    case "pdf": {
      const d = draftOf(b);
      const { data, error } = await sb.from("hq_letter_assets").select("key, value").in("key", ["seal", "sender"]);
      if (error) throw new Error(error.message);
      const asset = new Map(data.map((r) => [r.key as string, r.value as string]));
      const seal = asset.get("seal");
      const sender = asset.get("sender");
      if (!seal || !sender) throw new Error("직인이나 보내는 사람 정보가 없습니다");
      return letterPdf(d, JSON.parse(sender) as LetterSender, new Uint8Array(Buffer.from(seal, "base64")));
    }

    default:
      throw new BadInput("알 수 없는 요청입니다");
  }
}
