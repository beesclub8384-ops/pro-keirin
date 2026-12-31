import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase";
import { collectMail, hqMailReady } from "@/lib/hq-mail";
import { collectDeductions } from "@/lib/hq-deductions";

/** 상황실 「다음 메일」 하루 두 번 읽기 (vercel.json crons). 겉봉과 조합비 공제내역 엑셀만 읽고, 보내거나 지우지 않는다 */
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!hqMailReady()) return NextResponse.json({ skipped: "앱 비밀번호가 아직 없습니다" });
  try {
    // 공개 저장소의 실행 기록에 남을 수 있어 수만 돌려준다
    const sb = createAdminClient();
    const { result, seen, found } = await collectMail(sb);
    const deductions = await collectDeductions(sb, 150_000);
    return NextResponse.json({ result, seen, found, deductions }, { status: result === "실패" || "failed" in deductions ? 500 : 200 });
  } catch (e) {
    console.error("[hq-mail]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "메일을 읽지 못했습니다" }, { status: 500 });
  }
}
