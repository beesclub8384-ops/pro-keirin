import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase";

/**
 * 문서함·상황실·노조 분석이 함께 쓰는 비밀번호 관문. 서버 전용.
 * 같은 곳에서 여러 번 틀리면 잠시 막는다. 접속 주소는 되돌릴 수 없게 바꿔서만 적는다.
 */
const WINDOW_MS = 15 * 60_000;
const MAX_FAILS = 10;
const sha = (s: string) => createHash("sha256").update(s).digest();
const no = (error: string, status: number) => NextResponse.json({ error }, { status });

/** null 이면 통과. 아니면 그대로 돌려줄 응답 */
export async function gate(req: Request, given: unknown): Promise<NextResponse | null> {
  const expected = process.env.RECORDS_PASSWORD;
  if (!expected) return no("서버에 비밀번호(RECORDS_PASSWORD)가 설정되지 않았습니다", 500);
  const sb = createAdminClient();
  const who = sha(`${expected}|${req.headers.get("x-real-ip") ?? "unknown"}`).toString("hex");
  const { count, error } = await sb.from("gate_fails").select("id", { count: "exact", head: true })
    .eq("who", who).gte("at", new Date(Date.now() - WINDOW_MS).toISOString());
  if (error) {
    console.error("[gate]", error.message);
    return no("지금 확인할 수 없습니다. 잠시 뒤 다시 시도해주세요", 503);
  }
  if ((count ?? 0) >= MAX_FAILS) return no("비밀번호를 여러 번 틀렸습니다. 15분 뒤에 다시 시도해주세요", 429);
  if (typeof given === "string" && timingSafeEqual(sha(given), sha(expected))) return null;
  const { error: failError } = await sb.from("gate_fails").insert({ who });
  if (failError) console.error("[gate]", failError.message);
  await sb.from("gate_fails").delete().lt("at", new Date(Date.now() - 86_400_000).toISOString());
  return no("비밀번호가 틀렸습니다", 401);
}
