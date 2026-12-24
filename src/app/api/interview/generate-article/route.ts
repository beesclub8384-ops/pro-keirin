import { NextResponse } from "next/server";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { generateInterviewArticle } from "@/lib/interview-generator";

// 관리자 화면 전용. 선수 폼 제출은 이 주소를 거치지 않고 generateInterviewArticle 을 직접 부른다
export async function POST(req: Request) {
  if (!verifyAdminAuth(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { requestId?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid json body" }, { status: 400 });
  }

  const requestId = Number(body.requestId);
  if (!Number.isFinite(requestId)) {
    return NextResponse.json(
      { error: "requestId가 필요합니다" },
      { status: 400 },
    );
  }

  try {
    const result = await generateInterviewArticle(requestId);
    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
