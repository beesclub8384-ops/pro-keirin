import { NextResponse } from "next/server";
import { SOURCES } from "@/lib/collect/sources";
import { readSource } from "@/lib/collect/run";
export const maxDuration = 120;
export const dynamic = "force-dynamic";
/** 시험 가지 전용. 저장하지 않고 건수만 본다 */
export async function GET(req: Request) {
  if (process.env.VERCEL_ENV === "production") return NextResponse.json({}, { status: 404 });
  const key = new URL(req.url).searchParams.get("key") ?? "";
  const out = [];
  for (const s of SOURCES.filter((x) => !x.needs && key.split(",").some((k) => k && x.key.startsWith(k)))) {
    const t = Date.now();
    try {
      const r = await readSource(s, new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10), async () => new Set<string>(), true);
      const days = r.docs.map((d) => d.posted_on ?? "").sort();
      out.push({ key: s.key, n: r.docs.length, hit: r.docs.filter((d) => d.hit).length, dropped: r.dropped, first: days[0], last: days.at(-1), ms: Date.now() - t,
        sample: r.docs.filter((d) => d.hit).slice(0, 4).map((d) => [d.posted_on, d.title, d.summary, d.url]) });
    } catch (e) { out.push({ key: s.key, error: String((e as Error).message), cause: String((e as { cause?: { code?: string } }).cause?.code ?? ""), ms: Date.now() - t }); }
  }
  return NextResponse.json(out);
}
