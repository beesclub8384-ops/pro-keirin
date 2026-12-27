/** 상황실 「공공자료」 수집 실행. Vercel cron(매일 새벽)과 사무실 PC(저녁 보충)가 같이 쓴다. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { judge, mask, maskNames } from "./relevance";
import { Blocked, MANUAL, NoRows, SOURCES, type Doc, type Page, type Source } from "./sources";

export type Runner = "vercel" | "pc" | "manual";
export interface Outcome { key: string; state: "ok" | "fail" | "skip"; seen: number; added: number; dropped: number; gap: boolean; error?: string; note?: string }

const GAP_MS = 2000; // 같은 누리집에 연달아 요청할 때 쉬는 시간
const HOSTS_AT_ONCE = 4;
/** 이 시간이 지나도록 성공이 없으면 화면에 '확인 못 함'으로 뜬다. PC 는 GitHub 예약이 늦어 조금 넉넉히 */
const STALE_H = { server: 25, pc: 33 };
const BUDGET_MS = 240_000; // Vercel 함수 300초 안에 기록까지 남긴다
const kst = (t: number | string | Date) => new Date(new Date(t).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 오류 글에 주소의 매개변수(열쇠·검색어)가 새지 않게 한다. 실행 기록은 공개다 */
function errText(e: unknown): string {
  const err = e as Error & { cause?: { code?: string } };
  return mask(`${err?.message ?? e}${err?.cause?.code ? ` (${err.cause.code})` : ""}`.replace(/\?[^\s)]*/g, "?…")).slice(0, 300);
}

/** 볼 것인지 가리고 전화·이메일을 지운다 */
const finish = (src: Source, list: Doc[]) => list.map((d) => {
  const j = judge(src.scope, d.title, d.summary);
  // 감사원 자료는 우리 상대를 감독하는 기관의 이름만 나와도 본다
  const near = src.key === "bai-press" && /부산|경상남도|경남|창원|광명시|문화체육관광부/.test(d.title);
  const { hit, words } = near ? { hit: true, words: [...j.words, "관할 기관 감사"] } : j;
  return { ext_id: d.ext_id, kind: d.kind, posted_on: d.posted_on, url: d.url, title: mask(d.title).slice(0, 500), summary: d.summary ? mask(src.scope === "speech" ? maskNames(d.summary) : d.summary).slice(0, 500) : null, hit, words };
});

/**
 * 지난 자료 채우기. since 까지(whole 이면 끝까지) 거슬러 읽는다. 넓은 기관은 관계있는 것만 남긴다.
 * 저장한 뒤 옛 자료 표시(backlog)를 따로 해야 아침 확인이 새 소식으로 보지 않는다.
 */
export async function readDeep(src: Source, since: string) {
  const all = new Map<string, Doc>();
  let dropped = 0, pages = 0;
  for (let page = 1; page <= 500; page++) {
    if (page > 1) await sleep(1200);
    let p: Page | null = null;
    for (let attempt = 1; !p; attempt++) {
      try { p = await src.read(page, since, true); } catch (e) {
        if (page > 1 && e instanceof NoRows) break;
        if (e instanceof Blocked || attempt >= 3) throw e;
        await sleep(5000 * attempt);
      }
    }
    if (!p) break;
    pages = page;
    dropped += p.dropped;
    const before = all.size;
    p.docs.forEach((d) => { if (!all.has(d.ext_id)) all.set(d.ext_id, d); });
    if (!p.more) break;
    // 끝을 넘기면 마지막 쪽을 되풀이해 주는 누리집이 있다. 다만 둘째 쪽부터 그러면 쪽 넘김이 안 되는 것이다
    if (p.docs.length > 0 && all.size === before) {
      if (page === 2 && before >= 10) throw new Error("쪽 넘김이 되지 않습니다");
      break;
    }
    const free = p.docs.filter((d) => !d.pinned && d.posted_on);
    if (!src.whole && free.length > 0 && free.every((d) => d.posted_on! < since)) break;
  }
  const docs = finish(src, [...all.values()]).filter((d) => d.hit || src.whole || !["other", "kspo"].includes(src.scope));
  const days = [...all.values()].filter((d) => !d.pinned && d.posted_on).map((d) => d.posted_on!).sort();
  return { docs, dropped, gap: false, note: `${pages}쪽 ${all.size}건 확인, 가장 옛것 ${days[0] ?? "날짜 없음"}` };
}

/** 한 자료원을 다 읽는다. 중간에 실패하면 아무것도 돌려주지 않아 다음번이 빠진 곳을 다시 찾는다 */
export async function readSource(src: Source, since: string, known: (ids: string[]) => Promise<Set<string>>, first: boolean) {
  const all = new Map<string, Doc>();
  let dropped = 0;
  let gap = false;
  // 처음에는 몇 쪽만 채우고, 그 뒤로 밀렸을 때는 아는 글이 나올 때까지 더 깊이 읽는다
  const max = first ? src.maxPages ?? 3 : 10;
  for (let page = 1; page <= max; page++) {
    if (page > 1) await sleep(GAP_MS);
    let p: Page;
    try {
      p = await src.read(page, since);
    } catch (e) {
      if (page > 1 && e instanceof NoRows) break; // 앞 쪽이 마지막이었다
      throw e;
    }
    if (p.docs.length + p.dropped === 0 && !p.emptyOk && page === 1) throw new Error("0건은 정상으로 보지 않습니다");
    dropped += p.dropped;
    p.docs.forEach((d) => { if (!all.has(d.ext_id)) all.set(d.ext_id, d); });
    if (first) {
      if (!p.more) break;
      continue; // 처음에는 몇 쪽까지만 채운다. 옛 자료라 놓침으로 보지 않는다
    }
    // 아는 글이 하나라도 나오면 지난번에 읽은 곳까지 온 것이다. 고정 글은 늘 아는 글이라 뺀다
    const free = p.docs.filter((d) => !d.pinned).map((d) => d.ext_id);
    const seen = await known(free);
    if (free.length === 0) break;
    if (seen.size > 0) {
      if (page >= (src.overlap ?? 1) || !p.more) break;
      continue; // 옛 날짜로 늦게 올라온 것을 찾으려고 정한 쪽까지는 더 읽는다
    }
    if (!p.more || page === max) { gap = true; break; }
  }
  const total = all.size + dropped;
  if (total > 0 && all.size / total < 0.9) throw new Error(`${total}줄 중 ${dropped}줄을 읽지 못했습니다. 화면 모양이 바뀌었을 수 있습니다`);
  const docs = finish(src, [...all.values()]);
  return { docs, dropped, gap };
}

export async function collect(sb: SupabaseClient | null, runner: Runner, only?: string[], deepFrom?: string): Promise<Outcome[]> {
  const started = Date.now();
  const on = SOURCES.filter((s) => !s.needs || process.env[s.needs]); // 인증키가 없는 자료원은 쉰다
  const list = on.filter((s) => (!only?.length || only.includes(s.key)) && !(runner === "vercel" && s.pcOnly));
  const checks = new Map<string, { ok: boolean; error: string | null; runner: string; checked_at: string }[]>();

  if (sb) {
    const rows = [
      ...on.map(({ key, org, name, url, pcOnly }) => ({ key, org, name, url, auto: true, note: null as string | null, stale_hours: pcOnly ? STALE_H.pc : STALE_H.server })),
      ...MANUAL.map((m) => ({ ...m, auto: false, stale_hours: STALE_H.server })),
    ];
    const up = await sb.from("hq_sources").upsert(rows, { onConflict: "key" });
    if (up.error) throw new Error(`자료원 목록 저장 실패: ${up.error.message}`);
    // 하루 최대 2번이라 60건이면 한 달치다
    for (const s of list) {
      const { data, error } = await sb.from("hq_checks").select("ok, error, runner, checked_at").eq("source", s.key).order("id", { ascending: false }).limit(60);
      if (error) throw new Error(`확인 기록 읽기 실패: ${error.message}`);
      checks.set(s.key, data);
    }
  }

  const out: Outcome[] = [];
  const one = async (src: Source, blocked: string | null): Promise<string | null> => {
    const o: Outcome = { key: src.key, state: "ok", seen: 0, added: 0, dropped: 0, gap: false };
    out.push(o);
    const past = checks.get(src.key) ?? [];
    // 하루 최대 2번. 서버는 하루 1번 성공하면 끝(cron 이 겹쳐 불러도), PC 는 최근에 성공했거나 막힌 곳을 다시 두드리지 않는다.
    // PC 예약은 자정을 넘겨 돌 때가 있어 날짜가 아니라 시간으로 센다
    const within = (h: number) => past.filter((c) => started - Date.parse(c.checked_at) < h * 3600_000);
    const done = runner === "pc" ? within(src.pcOnly ? 12 : 20).some((c) => c.ok || c.error?.startsWith("막힘"))
      : past.some((c) => c.ok && c.runner === runner && kst(c.checked_at) === kst(started));
    if (runner !== "manual" && done) {
      o.state = "skip";
      return null;
    }
    try {
      if (blocked) throw new Blocked(`같은 누리집이 막혀 건너뜀 (${blocked})`);
      if (!deepFrom && Date.now() - started > BUDGET_MS) throw new Error("시간이 모자라 읽지 못했습니다");
      const lastOk = past.find((c) => c.ok);
      const since = kst(Math.min(Date.now() - 30 * 86400_000, lastOk ? Date.parse(lastOk.checked_at) - 3 * 86400_000 : Infinity));
      const known = async (ids: string[]) => {
        if (!sb || ids.length === 0) return new Set<string>();
        const { data, error } = await sb.from("hq_docs").select("ext_id").eq("source", src.key).in("ext_id", ids);
        if (error) throw new Error(`지난 자료 확인 실패: ${error.message}`);
        return new Set(data.map((d) => d.ext_id as string));
      };
      const r = deepFrom ? await readDeep(src, deepFrom) : await readSource(src, since, known, !lastOk);
      Object.assign(o, { seen: r.docs.length, dropped: r.dropped, gap: r.gap, note: "note" in r ? r.note : undefined });
      if (sb) {
        const save = () => sb.rpc("hq_ingest", { p_source: src.key, p_runner: runner, p_docs: r.docs, p_gap: r.gap, p_dropped: r.dropped });
        let { data, error } = await save();
        // 오래 읽는 동안 끊긴 연결로 보내다 실패할 때가 있다. 같은 자료는 두 번 들어가지 않으므로 한 번 더 보낸다
        if (error && /fetch failed/.test(error.message)) { await sleep(2000); ({ data, error } = await save()); }
        if (error) throw new Error(`저장 실패: ${error.message}`);
        o.added = data as number;
      }
      return null;
    } catch (e) {
      const isBlock = e instanceof Blocked;
      o.state = "fail";
      o.error = `${isBlock ? "막힘: " : ""}${errText(e)}`;
      if (sb) {
        const { error } = await sb.from("hq_checks").insert({ source: src.key, runner, ok: false, error: o.error });
        if (error) o.error += ` / 실패 기록도 저장하지 못함: ${error.message}`;
      }
      return isBlock ? errText(e) : null;
    }
  };

  const hosts = new Map<string, Source[]>();
  for (const s of list) {
    const h = new URL(s.url).hostname;
    hosts.set(h, [...(hosts.get(h) ?? []), s]);
  }
  const queue = [...hosts.values()];
  await Promise.all(Array.from({ length: HOSTS_AT_ONCE }, async () => {
    for (let group = queue.shift(); group; group = queue.shift()) {
      let blocked: string | null = null;
      for (const [i, s] of group.entries()) {
        if (i > 0) await sleep(GAP_MS);
        blocked = (await one(s, blocked)) ?? blocked;
      }
    }
  }));
  return out;
}
