/**
 * 상황실(hq_) 표 사본을 DB 바깥(이 스크립트가 도는 PC의 폴더)에 하루 한 벌 남긴다.
 *
 * 실행: npx tsx scripts/backup-hq.ts [--dry-run]
 *
 * 왜 필요한가: DB 안에도 매일 사본이 남지만, DB 자체가 없어지면 그 사본도 함께 없어진다.
 * 그래서 같은 사본을 DB 바깥에 한 벌 더 둔다.
 *
 * 저장 위치: 환경변수 HQ_BACKUP_DIR (없으면 사용자 홈 폴더 아래 hq-backup).
 *   - 저장소 폴더 안에는 두지 않는다. 공개 저장소에 올라가면 안 되는 내용이기 때문이다.
 *   - 파일 이름: hq-YYYY-MM-DD.json.gz (사본을 뜬 날짜). 같은 날짜는 덮어쓴다.
 *   - 이 스크립트는 옛 파일을 지우지 않는다 (하루 0.1~0.2MB 쯤).
 *
 * 조용히 실패하지 않게 하는 확인 (하나라도 어긋나면 종료 코드 1 → GitHub 실패 알림):
 *   1. 사본 날짜가 3일보다 오래됐으면 실패 (DB 안 사본 만들기가 멈춘 것)
 *   2. 사본의 기록 수가 지금 DB 의 기록 수보다 5% 넘게 적으면 실패
 *   3. 쓴 파일을 다시 읽어 풀어서 표 수와 기록 수가 같은지 확인
 */
import { createClient } from "@supabase/supabase-js";
import { gzipSync, gunzipSync } from "node:zlib";
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";

type TableCopy = { n: number; rows: unknown[] };
type Exported = { taken_on: string | null; tables: Record<string, TableCopy> | null };

const MAX_AGE_DAYS = 3;
const MAX_SHORTFALL = 0.05;

function fail(msg: string): never {
  console.error(`[backup-hq] 실패: ${msg}`);
  process.exit(1);
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const dbUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const dbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!dbUrl || !dbKey) {
    fail("NEXT_PUBLIC_SUPABASE_URL 과 SUPABASE_SERVICE_ROLE_KEY 가 필요합니다");
  }

  const dir = resolve(process.env.HQ_BACKUP_DIR || join(homedir(), "hq-backup"));
  const repo = resolve(process.cwd());
  if (dir === repo || dir.startsWith(repo + sep)) {
    fail(`저장 위치(${dir})가 저장소 폴더 안입니다. 공개 저장소에 올라갈 수 있어 멈춥니다`);
  }

  const sb = createClient(dbUrl, dbKey);

  // 1) DB 안의 가장 최근 사본을 한 덩어리로 받는다
  const { data, error } = await sb.rpc("hq_backup_export");
  if (error) fail(`사본을 받지 못했습니다: ${error.message}`);
  const exported = data as Exported;
  if (!exported?.taken_on || !exported.tables) fail("사본이 비어 있습니다");

  const names = Object.keys(exported.tables).sort();
  if (names.length === 0) fail("사본에 표가 하나도 없습니다");

  // 2) 사본이 너무 오래되지 않았는지
  const ageDays = (Date.now() - new Date(`${exported.taken_on}T00:00:00Z`).getTime()) / 86_400_000;
  if (ageDays > MAX_AGE_DAYS) {
    fail(`사본 날짜가 ${exported.taken_on} 입니다. ${MAX_AGE_DAYS}일보다 오래됐습니다 (DB 안 사본 만들기가 멈췄는지 확인)`);
  }

  // 3) 표마다 적힌 수와 실제 줄 수가 같은지, 기록 표가 지금 DB 와 크게 다르지 않은지
  for (const name of names) {
    const t = exported.tables[name];
    const got = Array.isArray(t.rows) ? t.rows.length : -1;
    if (got !== t.n) fail(`${name}: 적힌 수 ${t.n} 과 실제 줄 수 ${got} 가 다릅니다`);
  }
  const events = exported.tables["hq_events"];
  if (!events || events.n === 0) fail("hq_events 가 사본에 없거나 0건입니다");
  const { count, error: countError } = await sb
    .from("hq_events")
    .select("id", { count: "exact", head: true });
  if (countError || count === null) fail(`지금 기록 수를 세지 못했습니다: ${countError?.message ?? "count 없음"}`);
  if (events.n < count * (1 - MAX_SHORTFALL)) {
    fail(`사본의 기록 ${events.n}건이 지금 DB 의 ${count}건보다 5% 넘게 적습니다`);
  }

  const total = names.reduce((sum, name) => sum + exported.tables![name].n, 0);
  const packed = gzipSync(Buffer.from(JSON.stringify(exported), "utf8"));
  const file = join(dir, `hq-${exported.taken_on}.json.gz`);

  console.log(`[backup-hq] 사본 날짜 ${exported.taken_on}, 표 ${names.length}개, 모두 ${total}줄, 기록 ${events.n}건 (지금 DB ${count}건)`);
  console.log(`[backup-hq] 크기 ${(packed.length / 1024).toFixed(0)}KB → ${file}`);

  if (dryRun) {
    console.log("[backup-hq] --dry-run 이라 파일을 쓰지 않았습니다");
    return;
  }

  // 4) 쓰고, 다시 읽어서 확인
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, packed);
  const back = JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")) as Exported;
  const backNames = Object.keys(back.tables ?? {});
  const backTotal = backNames.reduce((sum, name) => sum + (back.tables![name].rows?.length ?? 0), 0);
  if (backNames.length !== names.length || backTotal !== total) {
    fail(`다시 읽은 파일이 다릅니다 (표 ${backNames.length}/${names.length}, 줄 ${backTotal}/${total})`);
  }

  const kept = readdirSync(dir).filter((f) => /^hq-\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)).length;
  console.log(`[backup-hq] 저장하고 다시 읽어 확인했습니다. 이 폴더에 사본 ${kept}개`);
}

main().catch((e) => fail(e instanceof Error ? e.message : String(e)));
