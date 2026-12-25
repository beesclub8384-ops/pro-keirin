import { NextResponse } from "next/server";
import { collect } from "@/lib/collect/run";
// 시험판 전용: 서울 서버에서 읽히는지만 본다. DB 를 쓰지 않는다. master 에 합치지 않는다.
export const maxDuration = 300;
export const dynamic = "force-dynamic";
export async function GET() {
  if (process.env.VERCEL_ENV === "production") return NextResponse.json({}, { status: 404 });
  return NextResponse.json(await collect(null, "manual"));
}
