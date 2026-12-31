import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase";
import { collectMail, hqMailReady } from "@/lib/hq-mail";

/** 상황실 「다음 메일」 하루 두 번 읽기 (vercel.json crons). 겉봉만 읽고, 보내거나 지우지 않는다 */
export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!hqMailReady()) return NextResponse.json({ skipped: "앱 비밀번호가 아직 없습니다" });
  try {
    // 공개 저장소의 실행 기록에 남을 수 있어 수만 돌려준다
    const { result, seen, found } = await collectMail(createAdminClient());
    return NextResponse.json({ result, seen, found }, { status: result === "실패" ? 500 : 200 });
  } catch (e) {
    console.error("[hq-mail]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "메일을 읽지 못했습니다" }, { status: 500 });
  }
}
