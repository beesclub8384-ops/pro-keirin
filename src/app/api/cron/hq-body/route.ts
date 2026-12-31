import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase";
import { fetchBodies, logBodies } from "@/lib/collect/body";

/** 상황실 「공공자료」 원문 읽기 (vercel.json crons). 목록 수집(05시대) 뒤, 07:12 아침 확인보다 먼저 돈다 */
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const sb = createAdminClient();
  const started = new Date();
  try {
    const out = await fetchBodies(sb, "server");
    await logBodies(sb, "server", started, out);
    return NextResponse.json({ total: out.length, out });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[hq-body]", message);
    await logBodies(sb, "server", started, [], message);
    return NextResponse.json({ error: "원문을 읽지 못했습니다" }, { status: 500 });
  }
}
