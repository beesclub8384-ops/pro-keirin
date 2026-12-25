import { NextResponse } from "next/server";
import { POST } from "../hq/route";
// 시험판 전용: 읽기 요청만 확인한다. master 에 합치지 않는다.
export const dynamic = "force-dynamic";
export async function GET() {
  if (process.env.VERCEL_ENV === "production") return NextResponse.json({}, { status: 404 });
  const call = async (body: object) => {
    const r = await POST(new Request("http://x/", { method: "POST", body: JSON.stringify({ password: process.env.RECORDS_PASSWORD, ...body }) }));
    return { status: r.status, body: await r.json() };
  };
  const brief = (r: { status: number; body: { total?: number; error?: string; docs?: { title: string; src: { org: string } }[] } }) =>
    ({ status: r.status, total: r.body.total, error: r.body.error, n: r.body.docs?.length, first: r.body.docs?.slice(0, 3).map((d) => `${d.src.org}: ${d.title}`) });
  const src = await call({ action: "doc-sources" });
  return NextResponse.json({
    wrong: (await POST(new Request("http://x/", { method: "POST", body: JSON.stringify({ password: "x", action: "docs" }) }))).status,
    rel: brief(await call({ action: "docs", view: "관련 자료" })),
    all: brief(await call({ action: "docs", view: "모두" })),
    page2: brief(await call({ action: "docs", view: "모두", page: 1 })),
    org: brief(await call({ action: "docs", view: "모두", org: "창원시의회" })),
    q: brief(await call({ action: "docs", view: "모두", q: "선수 노무자문" })),
    odd: brief(await call({ action: "docs", view: "모두", q: "%,()\"' 단체협약" })),
    sources: src.body.sources?.map((s: { key: string; state: string }) => `${s.key}=${s.state}`),
  });
}
