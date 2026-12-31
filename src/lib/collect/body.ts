/**
 * 공공자료의 원문 글자를 가져온다. 목록(sources.ts)이 찾은 자료 가운데 볼 만한 것만 연다. 서버 전용.
 *
 * - robots.txt 가 허용하는 누리집만 READERS 에 있다 (2026-12-31 확인: 알리오, 문체부, 사감위, 창원시의회, 총괄본부, 창원레포츠파크).
 * - 막히면 다른 길로 돌아가지 않는다.
 * - 전화·이메일·주민번호는 가리고, 첨부 파일 자체는 저장하지 않는다.
 * - 글자가 없으면 빈 글로 두지 않고 '그림뿐'이나 '못 엶'으로 적는다 (무음 실패 방지).
 */
import * as cheerio from "cheerio";
import type { SupabaseClient } from "@supabase/supabase-js";
import { docText } from "@/lib/doc-text";
import { mask, maskNames } from "./relevance";
import { BANNED, Blocked } from "./sources";

const UA = "PublicNoticeReader/1.0 (non-commercial; reads public pages once a day)";
const MAX_BODY = 150_000;
const MAX_FILE = 25 * 1024 * 1024;
const MAX_FILES = 4;
const GAP_MS = 1500;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface FileLink { url: string; ext: string }
interface Raw { text: string; files: FileLink[]; images: number }
interface Todo { id: number; source: string; url: string }
export interface BodyOutcome { id: number; source: string; state: string; chars: number; note: string | null }

async function get(url: string): Promise<Buffer> {
  const host = new URL(url).hostname;
  if (BANNED.includes(host)) throw new Blocked("자동 읽기를 금지한 누리집입니다");
  const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "ko" }, signal: AbortSignal.timeout(40_000) });
  if (new URL(res.url).hostname !== host) throw new Blocked("다른 누리집으로 넘어갔습니다");
  if ([401, 403, 429].includes(res.status)) throw new Blocked(`HTTP ${res.status}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_FILE) throw new Error("파일이 너무 큽니다");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_FILE) throw new Error("파일이 너무 큽니다");
  return buf;
}
const page = async (url: string) => (await get(url)).toString("utf8");

/** 태그를 지우고 줄은 남긴다. 표 칸은 탭으로 나눈다 */
export function plain(html: string): string {
  const $ = cheerio.load(html);
  $("script,style,noscript,iframe,button,select").remove();
  $("br").replaceWith("\n");
  $("td,th").append("\t");
  $("p,div,li,tr,h1,h2,h3,h4,h5,dt,dd").append("\n");
  return $.root().text().replace(/\u00a0/g, " ").replace(/[ \t]*\n[ \t]*/g, "\n").replace(/ {2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
const extOf = (name: string) => name.trim().match(/\.(pdf|hwpx?|docx|xlsx)\b/i)?.[1].toLowerCase() ?? "";
/** 그 자리의 글과 그림 수. 그 자리가 없으면 화면이 바뀐 것이다 */
function area(html: string, selector: string, drop = ""): { text: string; images: number } {
  const $ = cheerio.load(html);
  const el = $(selector).first();
  if (!el.length) throw new Error("본문 자리를 찾지 못했습니다. 화면 모양이 바뀌었을 수 있습니다");
  if (drop) el.find(drop).remove();
  return { text: plain(el.html() ?? ""), images: el.find("img[src*='upload'], img[src*='files'], img[src*='editor']").length };
}

// ------------------------------------------------------------------ 누리집마다 여는 법

/** 알리오 게시판형(규정·지적사항·연구). 규정은 옛 판이 모두 붙어 있어 마지막(가장 새) 파일만 읽는다 */
export function alioBoard(html: string, url: string): Raw {
  const $ = cheerio.load(html);
  const files = $("a[href*='/download/']").toArray()
    .map((a) => ({ url: new URL($(a).attr("href")!, url).toString(), ext: extOf($(a).text()) })).filter((f) => f.ext);
  const rule = url.includes("itemBoard21110");
  $("script,style,header,footer,nav").remove();
  return { text: plain($("body").html() ?? ""), files: rule ? files.slice(-1) : files, images: 0 };
}

/** 알리오 보고서형(회의록·협약). 본문은 따로 불러오는 doc.html 에 있고, 담당자 이름 표는 잘라 낸다 */
export function alioReport(doc: string, frame = ""): Raw {
  // 첨부 번호는 본문이 아니라 바깥 화면의 스크립트에 들어 있을 때가 많다
  const no = [doc, frame].map((h) => h.match(/submission_no["'][^>]*value=["'](\d+)/)?.[1]).find(Boolean);
  const files = [...new Set([...doc.matchAll(/report_attach_down\('([^']+)'\)/g)].map((m) => m[1]))]
    .map((name) => ({ url: `https://www.alio.go.kr/download/dfile.json?${new URLSearchParams({ fileName: name, submissionNo: no ?? "" })}`, ext: extOf(name) }));
  if (files.length && !no) throw new Error("첨부 번호를 찾지 못했습니다");
  return { text: plain(doc).split(/기관\s*공시\s*담당자/)[0].trim(), files: files.filter((f) => f.ext), images: 0 };
}

async function readAlio(url: string): Promise<Raw> {
  const html = await page(url);
  if (!url.includes("itemReport.do")) return alioBoard(html, url);
  const path = html.match(/\/upload\/disclosure\/[\d/]+\/doc\.html/)?.[0];
  if (!path) throw new Error("보고서 본문 주소를 찾지 못했습니다");
  return alioReport(await page(new URL(path, url).toString()), html);
}

export function mcstPage(html: string): Raw {
  const files = [...html.matchAll(/file_download\('([^']*)',\s*'([^']*)',\s*'([^']*)'/g)].map(([, name, saved, path]) => ({
    url: `https://www.mcst.go.kr/servlets/eduport/front/upload/UplDownloadFile?pFileName=${name}&pRealName=${saved}&pPath=${path}&pFlag=`,
    ext: extOf(saved),
  })).filter((f) => f.ext);
  // 같은 글을 한글과 PDF 로 함께 올린다. 한글이 있으면 그것만 읽는다
  const hwp = files.filter((f) => f.ext.startsWith("hwp"));
  const a = area(html, ".view_con");
  return { ...a, files: hwp.length ? hwp : files };
}

export function ngccPage(html: string): Raw {
  const files = [...html.matchAll(/fn_fileDown\('([^']*)',\s*'([^']*)'\)/g)].map(([, base, name]) => ({
    url: `https://www.ngcc.go.kr/Download/Download.do?disposition=down&fileName=${encodeURIComponent(name)}&basePath=${encodeURIComponent(base)}`, ext: extOf(name),
  })).filter((f) => f.ext);
  const $ = cheerio.load(html);
  $("script,style,header,footer,nav,.header-wrap,.footer,.all-menu-wp").remove();
  return { text: plain($("body").html() ?? ""), files, images: 0 };
}

export function lepoPage(html: string, url: string): Raw {
  const $ = cheerio.load(html);
  const files = $("a[href*='files/']").toArray().map((a) => ({ url: new URL($(a).attr("href")!, url).toString(), ext: extOf($(a).text()) })).filter((f) => f.ext);
  return { ...area(html, "#cmsBoardPost", ".board_btnwrap"), files };
}

const READERS: { like: string; runner: "server" | "pc"; read: (url: string) => Promise<Raw>; names?: boolean }[] = [
  { like: "alio-%", runner: "server", read: readAlio },
  { like: "kcycle-%", runner: "server", read: async (u) => ({ ...area(await page(u), ".cptBoardView", "a[onclick*='fnMoveDetail']"), files: [] }) },
  { like: "cwc-%", runner: "server", names: true, read: async (u) => ({ ...area(await page(u), ".minutesContent, #minutesContent"), files: [] }) },
  { like: "mcst-%", runner: "server", read: async (u) => mcstPage(await page(u)) },
  { like: "ngcc-%", runner: "server", read: async (u) => ngccPage(await page(u)) },
  { like: "lepo-%", runner: "pc", read: async (u) => { const url = u.endsWith("/") ? u : `${u}/`; return lepoPage(await page(url), u); } },
];

// ------------------------------------------------------------------ 글자 뽑기와 저장

async function pdfText(buf: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(buf)), { mergePages: false });
  return text.map((t, i) => `[${i + 1}쪽]\n${t}`).join("\n");
}
async function fileText(f: FileLink): Promise<string> {
  const buf = await get(f.url);
  if (f.ext === "pdf") {
    if (!buf.subarray(0, 1024).includes("%PDF")) throw new Error("PDF 가 아닙니다");
    return pdfText(buf);
  }
  return docText(buf, f.ext);
}
const hangul = (s: string) => (s.match(/[가-힣]/g) ?? []).length;
const hide = (s: string) => mask(s).replace(/(?<!\d)\d{6}\s?-\s?[1-8]\d{6}(?!\d)/g, "(번호 가림)").replace(/\u0000/g, "");

async function readOne(t: Todo): Promise<Omit<BodyOutcome, "id" | "source"> & { body: string; images: number }> {
  const r = READERS.find((x) => t.source.startsWith(x.like.slice(0, -1)))!;
  const raw = await r.read(t.url);
  const parts = [raw.text];
  const problems: string[] = [];
  let scans = 0;
  if (raw.files.length > MAX_FILES) problems.push(`첨부 ${raw.files.length}개 가운데 ${MAX_FILES}개만 봄`);
  for (const [i, f] of raw.files.slice(0, MAX_FILES).entries()) {
    await sleep(GAP_MS);
    try {
      const text = await fileText(f);
      if (hangul(text) < 30) { scans++; problems.push(`첨부 ${i + 1}(${f.ext})은 그림이거나 글자를 뽑지 못함`); } else parts.push(`[첨부 ${i + 1} ${f.ext}]\n${text}`);
    } catch (e) {
      problems.push(`첨부 ${i + 1}(${f.ext}) 못 엶: ${errText(e)}`);
    }
  }
  let body = hide(parts.filter(Boolean).join("\n\n"));
  if (r.names) body = maskNames(body);
  const chars = body.length;
  if (chars > MAX_BODY) problems.push(`너무 길어 ${chars.toLocaleString("ko-KR")}자 가운데 앞 ${MAX_BODY.toLocaleString("ko-KR")}자만 넣음`);
  if (raw.images) problems.push(`본문 그림 ${raw.images}장은 읽지 못함`);
  const thin = hangul(raw.text) < 150 && parts.length === 1; // 제목과 날짜뿐
  const state = thin && (raw.images || scans) ? "그림뿐" : problems.length ? "일부만" : "읽음";
  if (thin && state === "일부만") throw new Error(problems.join(" / ")); // 첨부를 하나도 못 열었다. 다음에 다시 한다
  return { state, body: body.slice(0, MAX_BODY), chars, images: raw.images + scans, note: problems.join(" / ").slice(0, 500) || null };
}

/** 오류 글에 주소가 새지 않게 한다. PC 실행 기록은 공개다 */
const errText = (e: unknown) => mask(String((e as Error)?.message ?? e).replace(/https?:\S+/g, "(주소)")).slice(0, 200);

export async function fetchBodies(sb: SupabaseClient, runner: "server" | "pc", limit = 25, budgetMs = 240_000): Promise<BodyOutcome[]> {
  const started = Date.now();
  const { data, error } = await sb.rpc("hq_body_todo", { p_sources: READERS.filter((r) => r.runner === runner).map((r) => r.like), p_limit: limit });
  if (error) throw new Error(`읽을 목록을 가져오지 못했습니다: ${error.message}`);
  const out: BodyOutcome[] = [];
  const blocked = new Set<string>();
  for (const t of (data ?? []) as Todo[]) {
    if (Date.now() - started > budgetMs) break; // 남은 것은 다음 날 이어서 한다
    const host = new URL(t.url).hostname;
    if (blocked.has(host)) continue;
    let row: Omit<BodyOutcome, "id" | "source"> & { body: string; images: number };
    try {
      row = await readOne(t);
    } catch (e) {
      if (e instanceof Blocked) blocked.add(host);
      row = { state: "못 엶", body: "", chars: 0, images: 0, note: errText(e) };
    }
    const old = await sb.from("hq_doc_texts").select("tries").eq("doc_id", t.id).maybeSingle();
    const { error: e2 } = await sb.from("hq_doc_texts").upsert({ doc_id: t.id, ...row, tries: (old.data?.tries ?? 0) + 1, fetched_at: new Date().toISOString() });
    if (e2) throw new Error(`원문 저장 실패: ${e2.message}`);
    out.push({ id: t.id, source: t.source, state: row.state, chars: row.chars, note: row.note });
    await sleep(GAP_MS);
  }
  return out;
}

/** 무엇을 했는지 일지에 남긴다 */
export async function logBodies(sb: SupabaseClient, runner: "server" | "pc", startedAt: Date, out: BodyOutcome[], failure?: string) {
  const n = (s: string) => out.filter((o) => o.state === s).length;
  const { error } = await sb.from("hq_runs").insert({
    job: runner === "server" ? "원문 읽기" : "원문 읽기(PC)", started_at: startedAt.toISOString(), seen: out.length, found: n("읽음") + n("일부만"),
    result: failure ? "실패" : n("못 엶") ? "일부 확인 못 함" : out.length ? "새 소식 있음" : "새 소식 없음",
    note: failure?.slice(0, 500) ?? `원문 ${out.length}건: 읽음 ${n("읽음")}, 일부만 ${n("일부만")}, 그림뿐 ${n("그림뿐")}, 못 엶 ${n("못 엶")}`,
  });
  if (error) console.error("[hq-body] 일지", error.message);
}
