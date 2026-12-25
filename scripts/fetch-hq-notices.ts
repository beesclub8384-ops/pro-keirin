// 상황실용 공지 수집: 부산(spo1)·창원(lepopark) 누리집의 공지 목록 첫 화면
// 제목·날짜·주소만 읽어 hq_notices 에 넣고, 읽었는지 여부를 hq_notice_checks 에 남긴다.
//
//   npx tsx scripts/fetch-hq-notices.ts            수집 + 저장
//   npx tsx scripts/fetch-hq-notices.ts --dry-run  읽어서 보여 주기만
//
// 무음 실패 방지: 차단 화면이나 모양이 바뀐 화면은 0건으로 읽힌다.
// 공지 목록이 비는 일은 없으므로 0건은 "새 공지 없음"이 아니라 실패로 기록한다.
// 막히면 다시 두드리지 않는다(게시판당 요청 1번).
import { config } from "dotenv";
config({ path: ".env.local" });

import { createClient } from "@supabase/supabase-js";
import { parseNoticeList } from "./lib/notice-list";
import { spo1Fetch } from "./lib/spo1-fetch";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const BOARDS = [
  { org: "부산", board: "경륜공지", url: "https://www.spo1.or.kr/bbs/list.do?cmd=list&CT_ID=NOTICE&NOGUBUN=C" },
  { org: "부산", board: "공지사항", url: "https://www.spo1.or.kr/bbs/list.do?cmd=list&CT_ID=NOTICE&NOGUBUN=S" },
  { org: "창원", board: "경주공지", url: "https://www.lepopark.or.kr/post/notice/" },
  { org: "창원", board: "레포츠파크공지", url: "https://www.lepopark.or.kr/post/noticesp/" },
];

async function getHtml(url: string): Promise<string> {
  const headers = { "User-Agent": UA, Accept: "text/html" };
  const res = url.startsWith("https://www.spo1.or.kr/")
    ? await spo1Fetch(url, { headers })
    : await fetch(url, { headers, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const dbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const dbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!dryRun && (!dbUrl || !dbKey)) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL 과 SUPABASE_SERVICE_ROLE_KEY 가 필요합니다");
  }
  const sb = dryRun ? null : createClient(dbUrl!, dbKey!);
  let failed = 0;

  for (const b of BOARDS) {
    const check = {
      org: b.org, board: b.board, ok: false, seen: 0, added: 0,
      latest_on: null as string | null, error: null as string | null,
    };
    try {
      const html = await getHtml(b.url);
      const rows = parseNoticeList(html, b.url);
      if (rows.length === 0) {
        throw new Error(html.includes("차단") ? "차단 화면이 나왔습니다" : "공지 목록을 찾지 못했습니다");
      }
      check.seen = rows.length;
      check.latest_on = rows.map((r) => r.posted_on).sort().at(-1) ?? null;
      if (sb) {
        const { data, error } = await sb
          .from("hq_notices")
          .upsert(rows.map((r) => ({ org: b.org, board: b.board, ...r })), {
            onConflict: "org,board,posted_on,title",
            ignoreDuplicates: true,
          })
          .select("id");
        if (error) throw new Error(`저장 실패: ${error.message}`);
        check.added = data.length;
      } else {
        rows.forEach((r) => console.log(`   ${r.posted_on} ${r.notice_no ?? "공지"} ${r.title}`));
      }
      check.ok = true;
    } catch (e) {
      check.error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
      failed++;
    }
    console.log(
      `${b.org} ${b.board}: ${check.ok ? `${check.seen}건 읽음, 새로 ${check.added}건, 최근 ${check.latest_on}` : `실패 - ${check.error}`}`,
    );
    if (sb) {
      const { error } = await sb.from("hq_notice_checks").insert(check);
      if (error) {
        console.error(`확인 기록 저장 실패: ${error.message}`);
        failed++;
      }
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
