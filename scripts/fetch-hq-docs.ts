// 상황실 「공공자료」 수집 (사무실 PC 보충 실행). 새벽 Vercel 이 성공한 자료원은 건너뛴다.
//
//   npx tsx scripts/fetch-hq-docs.ts                  수집 + 저장
//   npx tsx scripts/fetch-hq-docs.ts --dry-run        읽기만 (DB 를 쓰지 않는다)
//   npx tsx scripts/fetch-hq-docs.ts --manual         오늘 이미 읽었어도 다시 읽기
//   npx tsx scripts/fetch-hq-docs.ts --only=키,키
//   npx tsx scripts/fetch-hq-docs.ts --deep=2024-01-01 --only=키   그 날짜까지 지난 자료 채우기
//
// GitHub 실행 기록은 공개다. 건수만 찍고 제목은 찍지 않는다.
import { config } from "dotenv";
config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import { fetchBodies, logBodies } from "../src/lib/collect/body";
import { collect } from "../src/lib/collect/run";

async function main() {
  const has = (f: string) => process.argv.includes(f);
  const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",").filter(Boolean);
  const deep = process.argv.find((a) => a.startsWith("--deep="))?.slice(7);
  if (deep !== undefined && !/^20\d\d-\d\d-\d\d$/.test(deep)) throw new Error("--deep=YYYY-MM-DD 로 적어 주세요");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!has("--dry-run") && (!url || !key)) throw new Error("NEXT_PUBLIC_SUPABASE_URL 과 SUPABASE_SERVICE_ROLE_KEY 가 필요합니다");
  const out = await collect(has("--dry-run") ? null : createClient(url!, key!), has("--manual") || deep ? "manual" : "pc", only, deep);
  for (const o of out) {
    console.log(`${o.key}: ${o.state === "ok" ? `${o.seen}건 읽음, 새로 ${o.added}건${o.dropped ? `, 못 읽은 줄 ${o.dropped}` : ""}${o.gap ? ", 놓친 글이 있을 수 있음" : ""}${o.note ? ` (${o.note})` : ""}`
      : o.state === "skip" ? "오늘은 건너뜀" : `실패 - ${o.error}`}`);
  }
  if (out.some((o) => o.state === "fail")) process.exitCode = 1;
  // 서울 서버에서 안 열리는 누리집(창원레포츠파크)의 원문은 여기서 읽는다. 건수만 찍는다
  if (!has("--dry-run") && !only && !deep) {
    const sb = createClient(url!, key!);
    const started = new Date();
    try {
      const bodies = await fetchBodies(sb, "pc", 15);
      await logBodies(sb, "pc", started, bodies);
      console.log(`원문 읽기: ${bodies.length}건, 못 엶 ${bodies.filter((b) => b.state === "못 엶").length}건`);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await logBodies(sb, "pc", started, [], message);
      console.error(`원문 읽기 실패: ${message}`);
      process.exitCode = 1;
    }
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
