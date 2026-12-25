import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase";
import { collect } from "@/lib/collect/run";

/** 상황실 「공공자료」 매일 새벽 수집 (vercel.json crons). 07:12 아침 확인보다 먼저 끝나야 한다 */
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const out = await collect(createAdminClient(), "vercel");
    const failed = out.filter((o) => o.state === "fail");
    failed.forEach((o) => console.error("[hq-collect]", o.key, o.error));
    return NextResponse.json({ total: out.length, failed: failed.length, out });
  } catch (e) {
    console.error("[hq-collect]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "수집을 시작하지 못했습니다" }, { status: 500 });
  }
}
