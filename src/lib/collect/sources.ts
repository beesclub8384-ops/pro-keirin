/**
 * 상황실 「공공자료」 자료원 목록. 자료원 추가 = SOURCES 에 항목 1개.
 *
 * 켜기 전에 지킬 것 (2026-12-26 합의)
 * - robots.txt 가 금지하는 누리집은 넣지 않는다. MANUAL 에 '사람이 확인'으로 둔다.
 * - 제목·날짜·주소만 읽는다. 담당자 칸과 첨부 이름은 읽지 않는다(실명이 들어 있다).
 * - 막히면 다른 길로 돌아가지 않는다.
 */
import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";
import { judge, type Scope } from "./relevance";

export interface Doc {
  ext_id: string;
  kind: string;
  title: string;
  posted_on: string | null;
  url: string;
  summary?: string;
  /** 상단 고정 글. 놓친 글이 있는지 볼 때 뺀다 */
  pinned?: boolean;
}

export interface Page {
  docs: Doc[];
  /** 자료로 보였지만 읽지 못한 줄 */
  dropped: number;
  /** 누리집이 '0건'이라고 분명히 알려 준 경우만 true */
  emptyOk?: boolean;
  /** 다음 쪽이 더 있나 */
  more?: boolean;
}

export interface Source {
  key: string;
  org: string;
  name: string;
  /** 사람이 열어 볼 주소 */
  url: string;
  scope: Scope;
  maxPages?: number;
  /** 아는 글이 나와도 이 쪽까지는 읽는다. 옛 날짜로 늦게 올라오는 곳에 쓴다 */
  overlap?: number;
  /** 서울 서버에서는 연결이 안 되어 사무실 PC 만 읽는 곳 (2026-12-26 시험: 차단 안내 없이 시간 초과) */
  pcOnly?: boolean;
  /** 이 환경변수(인증키)가 있을 때만 읽는다 */
  needs?: string;
  /** 지난 자료를 채울 때 날짜와 상관없이 끝까지 읽는다 (양이 적고 우리 일과 가까운 곳) */
  whole?: boolean;
  /** deep: 지난 자료 채우기. 이때 since 는 거슬러 올라갈 날짜다 */
  read(page: number, since: string, deep?: boolean): Promise<Page>;
}

export class Blocked extends Error {}
/** 화면은 열렸는데 자료 줄이 하나도 없음. 둘째 쪽부터는 목록이 끝난 것으로 본다 */
export class NoRows extends Error {}

/** 브라우저인 척하지 않고 프로그램임을 밝힌다 */
const UA = "PublicNoticeReader/1.0 (non-commercial; reads public list pages once a day)";

/** robots.txt 가 금지하거나 접속을 거절한 누리집. 실수로 넣어도 요청이 나가지 않는다 */
export const BANNED = ["likms.assembly.go.kr", "www.kspo.or.kr", "council.gyeongnam.go.kr", "council.busan.go.kr", "www.spo1.or.kr", "www.open.go.kr", "www.bai.go.kr"];

async function request(url: string, init: RequestInit = {}): Promise<string> {
  if (BANNED.includes(new URL(url).hostname)) throw new Blocked("자동 읽기를 금지한 누리집입니다");
  const res = await fetch(url, {
    ...init,
    headers: { "User-Agent": UA, "Accept-Language": "ko", ...init.headers },
    signal: AbortSignal.timeout(20_000),
  });
  if (new URL(res.url).hostname !== new URL(url).hostname) throw new Blocked("다른 누리집으로 넘어갔습니다");
  if ([401, 403, 429].includes(res.status)) throw new Blocked(`HTTP ${res.status}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  const head = new TextDecoder("latin1").decode(buf.slice(0, 2048));
  const charset = `${res.headers.get("content-type") ?? ""} ${head}`.match(/charset=["']?([\w-]+)/i)?.[1] ?? "utf-8";
  return new TextDecoder(/euc-kr|ks_c|cp949/i.test(charset) ? "euc-kr" : "utf-8").decode(buf);
}

const postJson = async (url: string, body: unknown) =>
  JSON.parse(await request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json;charset=UTF-8", Accept: "application/json" },
    body: JSON.stringify(body),
  }));

const form = (body: URLSearchParams): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: body.toString() });

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** 글 속 첫 날짜 → YYYY-MM-DD. 두 자리 연도도 읽는다. 없는 날짜(13월 등)는 null */
export function toDate(s: string): string | null {
  const m = s.match(/(?<!\d)(\d{4}|\d{2})[.-]\s?(\d{1,2})[.-]\s?(\d{1,2})(?!\d)/) ?? s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  const day = `${m[1].length === 2 ? `20${m[1]}` : m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  const t = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === day ? day : null;
}

type $ = cheerio.CheerioAPI;
type Row = cheerio.Cheerio<AnyNode>;

const cells = (r: Row) => Array.from({ length: r.children("td").length }, (_, i) => clean(r.children("td").eq(i).text()));

/** 표 한 장을 읽는다. 자료 줄인데 제목·번호·날짜 중 하나라도 못 읽으면 dropped 로 센다 */
export function readRows(
  html: string,
  isRow: ($: $) => Row,
  parse: (row: Row) => Doc,
  opts: { dateless?: boolean } = {},
): Page {
  const $ = cheerio.load(html);
  const docs: Doc[] = [];
  let dropped = 0;
  isRow($).each((_, el) => {
    const d = parse($(el));
    if (!d.ext_id || !d.title || (!d.posted_on && !opts.dateless)) dropped++;
    else docs.push(d);
  });
  return { docs, dropped };
}

const wasBlocked = (html: string) =>
  /차단|비정상적인 접근|자동입력|captcha|서비스 중단|점검 중|점검 안내/i.test(cheerio.load(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ""))("body").text().slice(0, 5000));

/** 줄이 하나도 없으면 왜 없는지 적고 실패로 돌린다 */
function must(html: string, page: Page): Page {
  if (page.docs.length + page.dropped > 0) return page;
  if (wasBlocked(html)) throw new Blocked("차단 또는 점검 화면이 나왔습니다");
  throw new NoRows("목록을 찾지 못했습니다. 화면 모양이 바뀌었을 수 있습니다");
}

// ------------------------------------------------------------------ 공단 공시 (ALIO)

const KSPO = "국민체육진흥공단";

export function parseAlio(json: AlioRes, form: string, kind: string): Page {
  const list = json?.data?.result;
  const total = json?.data?.page?.totalCount;
  if (json?.status !== "success" || !Array.isArray(list) || typeof total !== "number") throw new Error("응답 모양이 다릅니다");
  if (total > 0 && list.length === 0) throw new Error(`총 ${total}건인데 목록이 비었습니다`);
  const docs: Doc[] = [];
  for (const r of list) {
    const posted_on = toDate(r.idate ?? "");
    const title = clean(r.title ?? "");
    if (!title || !posted_on) continue;
    const q = new URLSearchParams({ disclosureNo: r.disclosureNo ?? "", apbaId: "C0029", nowcode: r.reportFormNo, reportFormNo: r.reportFormNo,
      table_name: r.tableName ?? "", idx_name: r.idxName ?? "", idx: r.idx ?? "", reportGbn: "N", bid_type: r.bidType ?? "" });
    docs.push({
      // 번호가 비거나 0 뿐인 항목이 있어 셋을 합친다. 내부규정은 번호가 그대로인 채 개정되므로 날짜도 넣는다
      ext_id: [r.reportFormNo, r.disclosureNo ?? "", r.idx ?? "", ...(form === "21110" ? [posted_on] : [])].join("|"),
      kind,
      title: r.stDate ? `${title} (기준일 ${r.stDate})` : title,
      posted_on,
      url: r.reportGbn === "Y"
        ? `https://www.alio.go.kr/item/itemReport.do?seq=${r.disclosureNo}&disclosureNo=${r.disclosureNo}`
        : `https://www.alio.go.kr/item/itemBoard${r.reportFormNo}.do?${q}`,
    });
  }
  return { docs, dropped: list.length - docs.length, emptyOk: total === 0, more: (json.data!.page!.totalPage ?? 1) > (json.data!.page!.currPage ?? 1) };
}

interface AlioRes {
  status?: string;
  data?: {
    page?: { totalCount?: number; totalPage?: number; currPage?: number };
    result?: { title?: string; idate?: string; stDate?: string | null; disclosureNo?: string | null; idx?: string | null;
      reportFormNo: string; reportGbn?: string; tableName?: string | null; idxName?: string | null; bidType?: string | null }[];
  };
}

const alio = (form: string, name: string, kind: string, scope: Scope, enfc = ""): Source => ({
  key: `alio-${form.toLowerCase()}`, org: KSPO, name: `${name} (알리오)`, scope,
  url: "https://www.alio.go.kr/item/itemOrganList.do?apbaId=C0029", maxPages: 5, whole: true,
  read: async (pageNo) => parseAlio(await postJson("https://www.alio.go.kr/item/itemReportListSusi.json", {
    pageNo, apbaId: "C0029", apbaType: "A2003", reportFormRootNo: form, search_word: "", search_flag: "title", bid_type: "", enfc_istt: enfc,
  }), form, kind),
});

/** 정기공시. 분기마다 서식 번호가 다르고, 고쳐 내면 공시번호가 새로 붙는다. 공시번호 앞 8자리가 올린 날이다 */
interface AlioFixedRes { status?: string; data?: { organList?: { apbaId?: string; critYyyy?: string; quartNa?: string; disclosureNo?: string | null }[] } }

export function parseAlioFixed(json: AlioFixedRes, form: string, name: string): Page {
  const list = json?.data?.organList;
  if (json?.status !== "success" || !Array.isArray(list)) throw new Error("응답 모양이 다릅니다");
  const r = list.find((x) => x.apbaId === "C0029");
  if (!r?.disclosureNo) return { docs: [], dropped: 0, emptyOk: true }; // 아직 안 낸 분기
  const posted_on = toDate(r.disclosureNo);
  if (!posted_on) return { docs: [], dropped: 1 };
  return { docs: [{
    ext_id: `${form}|${r.disclosureNo}`, kind: "공시", title: `${name} (${r.critYyyy ?? ""}년 ${r.quartNa ?? ""})`, posted_on,
    url: `https://www.alio.go.kr/item/itemReport.do?seq=${r.disclosureNo}&disclosureNo=${r.disclosureNo}`,
  }], dropped: 0 };
}

const FIXED: [string, string[]][] = [
  ["소송 및 소송대리인 현황", ["21301", "21302", "21303", "21304"]],
  ["고문변호사 및 법률자문 현황", ["21311", "21312", "21313", "21314"]],
  ["징계처분 결과", ["21211", "21212", "21213", "21214"]],
  ["노동조합 가입정보", ["21021", "21022", "21023", "21024"]],
  ["임직원 수", ["20201", "20202", "20203", "20204"]],
  ["요약 손익계산서", ["31301", "31303"]],
  ["수입·지출 현황", ["31401"]],
  ["주요사업", ["31501"]],
  ["중장기 재무관리계획", ["32603"]],
  ["경영평가 조치계획", ["42703", "42704"]],
];
const alioFixed: Source = {
  key: "alio-fixed", org: KSPO, name: "정기공시: 소송, 징계, 노조, 인력, 손익 등 (알리오)", scope: "always",
  url: "https://www.alio.go.kr/item/itemOrganList.do?apbaId=C0029", maxPages: 1,
  read: async () => {
    const all: Page = { docs: [], dropped: 0 };
    for (const [name, forms] of FIXED) {
      for (const form of forms) {
        const p = parseAlioFixed(await postJson("https://www.alio.go.kr/item/itemOrganListJung.json", {
          apbaType: [], jidtDptm: [], area: [], apbaId: "C0029", reportFormRootNo: form, quart: "",
        }), form, name);
        all.docs.push(...p.docs);
        all.dropped += p.dropped;
        await new Promise((r) => setTimeout(r, 700));
      }
    }
    return all;
  },
};

// ------------------------------------------------------------------ 나라장터

const G2B_ORDER = "https://www.g2b.go.kr/fi/fiu/fiua/UntySrch/srchTotal.do";
/** 화면이 보내는 빈 칸까지 그대로 보내야 답이 온다 */
const G2B_BLANK = ("srchSeCd saveTime bizNo mindCd mindNm prcmMaagSeCd bizYmd pbancInstUntyGrpNo pbancInstUntyGrpNm dmstUntyGrpNm ctrtTyCd "
  + "startInptDt endInptDt startPbancPstgDt endPbancPstgDt bidCtrtMthdCd dtlsItemNo dtlsItemNm oderSrchItm01 "
  + "dmndSrchItm01 dmndSrchItm02 dmndSrchItm03 dmndSrchItm04 dmndSrchItm05 pbancSrchItm01 pbancSrchItm02 startPbancSrchItm03 endPbancSrchItm03 "
  + "pbancSrchItm04 pbancSrchItm05 pbancSrchItm06 pbancSrchItm07 pbancSrchItm08 pbancSrchItm09 pbancSrchItm10 pbancSrchItm11 "
  + "ctrtSrchItm01 ctrtSrchItm02 ctrtSrchItm03 ctrtSrchItm04 ctrtSrchItm05 ctrtSrchItm06 ctrtSrchItm07 ctrtSrchItm08 ctrtSrchItm09 ctrtSrchItm10 "
  + "ctrtSrchItm11 ctrtSrchItm12 ctrtSrchItm13 ctrtSrchItm14 ctrtSrchItm15").split(" ");

interface G2bRes {
  dlSetParamM?: { totalSize?: number | string };
  dlTotalSrchL?: { untySrchSeCd?: string; untySrchSeNm?: string; bizNm?: string; bizNo?: string; bizOrd?: string; pbancPstgDt?: string;
    bizYmd?: string; ctrtAmt?: string; bidCtrtMthdNm?: string; dmstUntyGrpNm?: string }[];
}

export function parseG2b(json: G2bRes, page: number, size: number): Page {
  const list = json?.dlTotalSrchL;
  const total = Number(json?.dlSetParamM?.totalSize ?? NaN);
  if (!Array.isArray(list) || Number.isNaN(total)) throw new Error("응답 모양이 다릅니다");
  if (total > 0 && list.length === 0 && page === 1) throw new Error(`총 ${total}건인데 목록이 비었습니다`);
  const docs: Doc[] = [];
  for (const r of list) {
    // 제목에 <b> 표시와 &#40; 같은 글자가 두 겹으로 들어 있다
    const name = clean(cheerio.load(cheerio.load(r.bizNm ?? "", null, false).text(), null, false).text());
    // 입찰공고는 공고한 날, 개찰·계약 등은 그 일이 있었던 날이다
    const posted_on = toDate(r.untySrchSeCd === "BK" ? r.pbancPstgDt || r.bizYmd || "" : r.bizYmd || r.pbancPstgDt || "");
    if (!name || !r.bizNo || !posted_on) continue;
    const bid = /^BK/.test(r.untySrchSeCd ?? "") && /^R\d+BK/.test(r.bizNo);
    docs.push({
      ext_id: `${r.untySrchSeCd}|${r.bizNo}|${r.bizOrd ?? ""}`,
      kind: "입찰·계약", title: `[${r.untySrchSeNm}] ${name}`, posted_on,
      url: bid ? `https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=${r.bizNo}&bidPbancOrd=${r.bizOrd || "000"}` : `https://www.g2b.go.kr/#${r.bizNo}`, // 바로 가는 주소가 없어 번호로 찾아야 한다
      summary: [r.dmstUntyGrpNm, r.bidCtrtMthdNm, Number(r.ctrtAmt) ? `${Number(r.ctrtAmt).toLocaleString("ko-KR")}원` : "", `번호 ${r.bizNo}`].filter(Boolean).join(", "),
    });
  }
  return { docs, dropped: list.length - docs.length, emptyOk: total === 0, more: page * size < total };
}

const g2b = (key: string, org: string, name: string, scope: Scope, bizNm: string, dept = ""): Source => ({
  key, org, name, scope, url: "https://www.g2b.go.kr/",
  read: async (page, since) => {
    const size = 100;
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    return parseG2b(await postJson(G2B_ORDER, { dlSrchParamM: {
      ...Object.fromEntries(G2B_BLANK.map((k) => [k, ""])),
      currentPage: page, recordCountPerPage: String(size), untySrchSeCd: "", bizNm, bizYmdDiv: "pstgDt",
      startBizYmd: since.replaceAll("-", ""), endBizYmd: today.replaceAll("-", ""), dmstUntyGrpNo: dept,
      prcmBsneAreaCd: "전체 조070001 조070002 조070003 조070004 조070005", frcpYn: "N", laseYn: "N", rsrvYn: "N", cucUseYn: "N",
    } }), page, size);
  },
});

/** 총괄본부 계약 가운데 제목에 「경륜」이 있는 것은 g2b-keirin 이 이미 모은다. 겹치지 않게 나머지만 담는다 */
const g2bKcycle: Source = (() => {
  const src = g2b("g2b-kcycle", KSPO, "경륜경정총괄본부 그 밖의 입찰·계약 (나라장터)", "kspo", "", "IN0100000028575");
  return { ...src, read: async (page: number, since: string) => {
    const p = await src.read(page, since);
    return { ...p, docs: p.docs.filter((d) => !d.title.includes("경륜")), emptyOk: true };
  } };
})();

// ------------------------------------------------------------------ 게시판들

const LEPO = "창원레포츠파크";
export const parseLepo = (html: string, board: string, kind: string) => readRows(
  html,
  ($) => $("table.board.list").first().find("tbody tr").filter((_, tr) => $(tr).find("td.title a[href]").length > 0 && !$(tr).text().includes("{{")),
  (r) => {
    const no = (r.find("td.title a").attr("href") ?? "").match(/(\d+)\/?$/)?.[1] ?? "";
    return { ext_id: no, kind, title: clean(r.find("td.title a").text()), posted_on: toDate(r.find("td.date").text()),
      url: `https://www.lepopark.or.kr/post/${board}/${no}`, pinned: !/^\d+$/.test(r.find("td.no").text().trim()) };
  },
);
const lepo = (board: string, name: string, kind: string): Source => ({
  key: `lepo-${board}`, org: LEPO, name, scope: "own", url: `https://www.lepopark.or.kr/post/${board}/`, pcOnly: true, whole: true,
  read: async (page) => {
    const html = await request(`https://www.lepopark.or.kr/post/${board}/${page > 1 ? `?page=${page}` : ""}`);
    return { ...must(html, parseLepo(html, board, kind)), more: true };
  },
});

const BISCO = "부산시설공단";
export const parseBiscoContracts = (html: string, base: string) => readRows(
  html,
  ($) => $("tr").filter((_, tr) => $(tr).find("td.subjectNews a[href*='appr_no']").length > 0),
  (r) => {
    const td = cells(r);
    const a = r.find("td.subjectNews a");
    const no = (a.attr("href") ?? "").match(/appr_no=([\w-]+)/)?.[1] ?? "";
    // 업체 칸은 읽지 않는다(개인 이름일 수 있다)
    return { ext_id: no, kind: "입찰·계약", title: `[계약] ${clean(a.text())}`, posted_on: toDate(td[4] ?? ""),
      url: new URL(`contract_detail.asp?appr_no=${no}`, base).toString(), summary: [td[2], td[5] && `${td[5]}원`, td[7]].filter(Boolean).join(", ") };
  },
);
export const parseBiscoBoard = (html: string, base: string, kind: string) => readRows(
  html,
  ($) => $("tr").filter((_, tr) => $(tr).find("td.subjectNews a[href*='bidx=']").length > 0),
  (r) => {
    const a = r.find("td.subjectNews a[href*='bidx=']").first();
    const href = a.attr("href") ?? "";
    const id = href.match(/bidx=(\d+)/)?.[1] ?? "";
    const day = cells(r).filter((t) => /^20\d\d-\d\d-\d\d$/.test(t)).at(-1) ?? "";
    return { ext_id: id, kind, title: clean(a.text()), posted_on: toDate(day),
      // 이사회 글은 읽기 주소로 열어도 명단만 보여 목록으로 보낸다
      url: kind === "이사회" ? `${base}#${id}` : `${base}?bcIdx=${href.match(/bcIdx=(\d+)/)?.[1] ?? ""}&MODE=V&bidx=${id}` };
  },
);
const biscoContracts = (key: string, word: string): Source => {
  const base = "https://www.bisco.or.kr/news/news08/news08_2/01/index.asp";
  const list = `${base}?search_type1=&search_dept=&keyword=${encodeURIComponent(word)}`;
  return {
    key, org: BISCO, name: `계약현황 「${word}」`, scope: "always", url: list, pcOnly: true,
    read: async (page) => {
      const html = await request(page > 1 ? `${list}&P=${page}` : list);
      return { ...must(html, parseBiscoContracts(html, base)), more: true };
    },
  };
};
const biscoBoard = (key: string, name: string, path: string, kind: string, scope: Scope = "other"): Source => {
  const url = `https://www.bisco.or.kr${path}`;
  return { key, org: BISCO, name, scope, url, pcOnly: true, whole: scope === "always",
    read: async (page) => { const h = await request(page > 1 ? `${url}?P=${page}` : url); return { ...must(h, parseBiscoBoard(h, url, kind)), more: true }; } };
};

export const parseMcst = (html: string, base: string, kind: string) => readRows(
  html,
  ($) => $("table tbody tr").filter((_, tr) => $(tr).find("a[href*='pSeq=']").length > 0),
  (r) => {
    const id = (r.find("a[href*='pSeq=']").attr("href") ?? "").match(/(\w+View\.jsp)\?.*?pSeq=(\d+)/);
    const cell = (label: string) => clean(r.find(`td[aria-label='${label}']`).text());
    const term = cell("예고기간");
    const org = cell("수감기관");
    const title = clean(r.find("a[href*='pSeq='] .tit").first().text()) || clean(r.find("a[href*='pSeq=']").first().text());
    return { ext_id: id?.[2] ?? "", kind, title: org && !title.includes(org) ? `${org} ${title}` : title,
      posted_on: toDate(cell("게시일") || term), url: id ? new URL(`${id[1]}?pSeq=${id[2]}`, base).toString() : base,
      summary: toDate(term) ? `예고기간 ${term}` : undefined };
  },
  { dateless: kind === "입법예고" }, // 끝난 예고는 날짜 대신 '만료'라고 나온다
);
const mcst = (key: string, name: string, path: string, kind: string): Source => {
  const url = `https://www.mcst.go.kr${path}`;
  return { key: `mcst-${key}`, org: "문체부", name, scope: "other", url,
    read: async (page) => { const h = await request(page > 1 ? `${url}?pCurrentPage=${page}` : url); return { ...must(h, parseMcst(h, url, kind)), more: true }; } };
};

export const parseNgcc = (html: string, base: string, kind: string, dateless: boolean) => readRows(
  html,
  ($) => $("ul").filter((_, ul) => $(ul).children("li.subject").find("a[href*='fn_egov_select']").length > 0),
  (r) => {
    const a = r.children("li.subject").find("a");
    const id = (a.attr("href") ?? "").match(/fn_egov_select\('(\d+)'/)?.[1] ?? "";
    return { ext_id: id, kind, title: clean(a.text()), posted_on: toDate(r.find(".write-date").first().text() || r.children("li.date").text()),
      url: `${base.replace(/\.do$/, "View.do")}?selectedNo=${id}` };
  },
  { dateless },
);
const ngcc = (key: string, name: string, path: string, kind: string, scope: Scope, dateless = false): Source => {
  const url = `https://www.ngcc.go.kr${path}`;
  return { key: `ngcc-${key}`, org: "사행산업통합감독위원회", name, scope, url,
    whole: scope === "always",
    read: async (page) => {
      const h = await request(url, page > 1 ? form(new URLSearchParams({ pageIndex: String(page) })) : {});
      return { ...must(h, parseNgcc(h, url, kind, dateless)), more: true };
    } };
};

export const parseKcycle = (html: string, base: string, kind: string) => readRows(
  html,
  ($) => $("table tbody tr").filter((_, tr) => $(tr).find("a[onclick*='fnMoveDetail']").length > 0),
  (r) => {
    const a = r.find("a[onclick*='fnMoveDetail']").first();
    const id = (a.attr("onclick") ?? "").match(/fnMoveDetail\(["'](\d+)/)?.[1] ?? "";
    const td = cells(r);
    return { ext_id: id, kind, title: clean(a.text()), posted_on: toDate(td.find((t) => /^\d{4}[.-]\d{2}[.-]\d{2}\.?$/.test(t)) ?? ""),
      url: `${base}/${id}`, pinned: !/^\d+$/.test(td[0] ?? "") };
  },
);
const kcycle = (key: string, name: string, path: string, kind: string): Source => {
  const url = `https://www.kcycle.or.kr${path}`;
  return { key: `kcycle-${key}`, org: KSPO, name, scope: "own", url,
    read: async (page) => {
      const h = await request(url, page > 1 ? form(new URLSearchParams({ "pagination.currentPage": String(page) })) : {});
      return { ...must(h, parseKcycle(h, url, kind)), more: true };
    } };
};

export const parseCouncil = (html: string) => readRows(
  html,
  ($) => $(".msr_list li").filter((_, li) => $(li).find("a[href*='mntsId=']").length > 0),
  (r) => {
    const id = (r.find("a[href*='mntsId=']").attr("href") ?? "").match(/mntsId=(\d+)/)?.[1] ?? "";
    // 임시회의록이 확정본으로 바뀌어도 같은 회의다
    const title = clean(r.find(".subject").text()).replace(/^\[임시회의록\]\s*/, "");
    return { ext_id: id, kind: "회의록·의안", title: `회의록: ${title}`, posted_on: toDate(title.match(/\(([^()]*)\)\s*$/)?.[1] ?? ""),
      url: `https://council.changwon.go.kr/cms/mntsViewer.do?mntsId=${id}`, summary: clean(r.find(".keywordsubject").text()).slice(0, 160) };
  },
);
const COUNCIL = "https://council.changwon.go.kr";
const council = (key: string, word: string): Source => ({
  key, org: "창원시의회", name: `회의록 검색 「${word}」`, scope: "speech", url: `${COUNCIL}/`,
  // 의회 대수마다 따로 찾는다. 다음 쪽 주소에는 첫 화면이 준 번호가 들어 있어 화면에서 꺼내 쓴다
  read: async (_page, _since, deep) => {
    const all = new Map<string, Doc>();
    let dropped = 0;
    for (const term of deep ? ["5", "4", "3"] : ["5"]) {
      let h = await request(`${COUNCIL}/svc/cms/mnts/MntsKeywordSearch.do`, form(new URLSearchParams({ var01: term, var02: "", var03: "", var04: "", var07: word })));
      for (let page = 1; page <= 60; page++) {
        const p = must(h, parseCouncil(h));
        dropped += p.dropped;
        p.docs.forEach((d) => all.set(d.ext_id, d));
        const next = cheerio.load(h)(`a[href*='MntsKeywordList.do'][href*='pageNo=${page + 1}']`).toArray()
          .map((el) => el.attribs.href).find((x) => new RegExp(`pageNo=${page + 1}(&|$)`).test(x));
        if (!next) break;
        await new Promise((r) => setTimeout(r, 1500));
        h = await request(new URL(next, COUNCIL).toString());
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    return { docs: [...all.values()], dropped };
  },
});

// ------------------------------------------------------------------ 국회 의안 (열린국회정보)

interface AssemblyRes { [k: string]: unknown; RESULT?: { CODE?: string } }
type AssemblyRow = Record<string, string | number | null | undefined>;
/** 0건과 오류는 RESULT 만 온다. 인증키가 없거나 틀리면 오류 없이 5건만 오므로 건수를 맞춰 본다 */
export function assemblyRows(json: AssemblyRes, service: string): AssemblyRow[] {
  const body = json?.[service] as [{ head?: { list_total_count?: number; RESULT?: { CODE?: string } }[] }, { row?: AssemblyRow[] }] | undefined;
  const head = body?.[0]?.head;
  const code = head?.find((h) => h.RESULT)?.RESULT?.CODE ?? json?.RESULT?.CODE;
  if (code === "INFO-200") return [];
  const total = head?.find((h) => h.list_total_count !== undefined)?.list_total_count;
  const rows = body?.[1]?.row;
  if (code !== "INFO-000" || typeof total !== "number" || !Array.isArray(rows)) throw new Error(`열린국회정보 응답 ${code ?? "모양이 다름"}`);
  if (rows.length < Math.min(total, 1000)) throw new Error(`총 ${total}건인데 ${rows.length}건만 왔습니다. 인증키를 확인하세요`);
  return rows;
}
const str = (v: unknown) => clean(String(v ?? ""));
export function parseBills(rows: AssemblyRow[], word: string): Page {
  const docs: Doc[] = [];
  for (const r of rows) {
    const posted_on = toDate(str(r.PROPOSE_DT));
    const name = str(r.BILL_NAME);
    // 이 창구는 모르는 검색 칸을 말없이 무시한다. 찾은 낱말이 없으면 잘못된 응답이다
    if (name && !name.includes(word)) throw new Error("찾지 않은 의안이 왔습니다");
    if (!r.BILL_NO || !name || !posted_on) continue;
    // 발의자 칸은 읽지 않는다. 처리 결과가 바뀌면 '고쳐진 자료'로 다시 뜬다
    docs.push({ ext_id: str(r.BILL_NO), kind: "회의록·의안", title: `의안: ${name}`, posted_on,
      url: (str(r.LINK_URL) || "https://open.assembly.go.kr/").replace(/^http:/, "https:"),
      summary: `의안번호 ${str(r.BILL_NO)}, ${str(r.PROC_RESULT_CD) || str(r.PASS_GUBUN) || "처리 전"}` });
  }
  return { docs, dropped: rows.length - docs.length, emptyOk: rows.length === 0 };
}
/** 안건마다 한 줄이라 회의 번호로 묶는다. 안건의 의원 이름은 저장하지 않고 관계있는 법 이름만 제목에 붙인다 */
export function parseMinutes(rows: AssemblyRow[], committee: string): Page {
  const by = new Map<string, Doc & { laws: Set<string> }>();
  for (const r of rows) {
    if (!str(r.COMM_NAME).includes(committee)) throw new Error("다른 위원회의 회의록이 왔습니다");
    const id = str(r.CONFER_NUM);
    const posted_on = toDate(str(r.CONF_DATE));
    if (!id || !r.TITLE || !posted_on) throw new Error("회의록 줄을 읽지 못했습니다");
    const d = by.get(id) ?? { ext_id: id, kind: "회의록·의안", title: str(r.TITLE), posted_on, url: str(r.CONF_LINK_URL), laws: new Set<string>() };
    for (const law of ["경륜·경정법", "국민체육진흥법", "사행산업통합감독위원회법", "국정감사"]) if (str(r.SUB_NAME).includes(law)) d.laws.add(law);
    by.set(id, d);
  }
  const docs = [...by.values()].map(({ laws, ...d }) => ({ ...d, title: `회의록: ${d.title}${laws.size ? ` - ${[...laws].join(", ")}` : ""}` }));
  return { docs, dropped: 0, emptyOk: rows.length === 0 };
}
/** 국회 대수. 22대는 2028년 5월 29일까지, 그 뒤 4년마다 바뀐다 */
export function assemblyAge(now = Date.now()): number {
  const start23 = Date.UTC(2028, 4, 30);
  return now < start23 ? 22 : 23 + Math.floor((now - start23) / (4 * 365.25 * 86400_000));
}
/** 이용약관이 가입과 인증키를 요구한다. 키가 없으면 이 자료원들은 쉬고 화면에는 '사람이 확인'으로 남는다 */
export const ASSEMBLY_KEY = "OPEN_ASSEMBLY_API_KEY";
const assembly = async (service: string, q: Record<string, string>) => assemblyRows(JSON.parse(await request(
  `https://open.assembly.go.kr/portal/openapi/${service}?${new URLSearchParams({ KEY: process.env[ASSEMBLY_KEY] ?? "", Type: "json", pIndex: "1", pSize: "1000", ...q })}`)), service);
const bills = (key: string, word: string): Source => ({
  key, org: "국회", name: `의안 「${word}」 (열린국회정보)`, scope: "always", url: "https://open.assembly.go.kr/", needs: ASSEMBLY_KEY,
  read: async () => parseBills(await assembly("TVBPMBILL11", { AGE: String(assemblyAge()), BILL_NAME: word }), word),
});
const COMMITTEE = "문화체육관광위원회";
const minutes: Source = {
  key: "assembly-minutes", org: "국회", name: "문화체육관광위원회 회의록 (열린국회정보)", scope: "other", url: "https://open.assembly.go.kr/", needs: ASSEMBLY_KEY, whole: true,
  // 회의록은 늦게 올라온다. 이번 달과 지난 두 달을 매번 다시 읽는다
  read: async (_page, since, deep) => {
    const rows: AssemblyRow[] = [];
    const d = new Date(Date.now() + 9 * 3600_000);
    const months = deep ? (d.getUTCFullYear() - Number(since.slice(0, 4))) * 12 + d.getUTCMonth() + 2 - Number(since.slice(5, 7)) : 3;
    for (let back = 0; back < months; back++) {
      const month = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
      rows.push(...await assembly("ncwgseseafwbuheph", { DAE_NUM: String(assemblyAge()), CONF_DATE: month, COMM_NAME: COMMITTEE }));
    }
    return parseMinutes(rows, COMMITTEE);
  },
};

// ------------------------------------------------------------------ 노동위원회

const NLRC = "https://nlrc.go.kr/nlrc/mainCase";
/** 판정·결정요지 검색. 여섯 구분마다 '총 N건'을 보여 주므로 받은 줄 수와 맞춰 본다 */
export function parseNlrcSearch(html: string): Page {
  const page = readRows(
    html,
    ($) => $("dl.C_Cts").filter((_, dl) => $(dl).find("a[data-event='click-detail']").length > 0),
    (r) => {
      const a = r.find("a[data-event='click-detail']").first();
      const id = a.attr("data-k2") ?? "";
      const span = (i: number) => clean(a.find("span").eq(i).text().replace(/○/g, ""));
      const when = r.find("em.date");
      return { ext_id: id, kind: "노사", title: clean(`${a.find("strong").text()} ${span(0)} ${span(1)}`), posted_on: toDate(when.eq(0).text().trim()),
        url: `${NLRC}/judgment/search/index.do#${id}`, summary: [span(0), clean(when.eq(1).text().replace(/[|\u00a0]/g, " "))].filter(Boolean).join(", ") };
    },
  );
  const $ = cheerio.load(html);
  const totals = $(".Cmenu_Title strong.pc_blue").map((_, el) => Number($(el).text().replace(/,/g, ""))).get();
  if (totals.length === 0 || totals.some(Number.isNaN)) return must(html, { docs: [], dropped: 0 });
  const total = totals.reduce((a, b) => a + b, 0);
  return { docs: page.docs, dropped: Math.max(page.dropped, total - page.docs.length), emptyOk: total === 0 };
}
export const parseNlrcMain = (html: string) => readRows(
  html,
  ($) => $("table tbody tr").filter((_, tr) => $(tr).find("a[data-jgmt-sn]").length > 0),
  (r) => {
    const a = r.find("a[data-jgmt-sn]");
    const td = cells(r);
    const id = a.attr("data-jgmt-sn") ?? "";
    return { ext_id: id, kind: "노사", title: `[${td[1]}] ${clean(a.text())}`, posted_on: toDate(td[3] ?? ""), url: `${NLRC}/judgment/index.do#${id}` };
  },
);
const nlrcSearch = (key: string, word: string): Source => ({
  key, org: "노동위원회", name: `판정·결정 검색 「${word}」`, scope: "always", url: `${NLRC}/judgment/search/index.do`,
  read: async () => {
    const q = new URLSearchParams({ currentPage: "1", pQuery: word, key_end_fdate: "", key_end_tdate: "", key_comm_code: "all" });
    for (const g of ["BH", "DR", "RP", "SP", "GJ", "ET"]) q.append("searchGubn[]", g);
    return parseNlrcSearch(await request(`${NLRC}/judgment/search/list.do`, form(q)));
  },
});
const nlrcMain: Source = {
  key: "nlrc-main", org: "노동위원회", name: "주요 판정사례", scope: "labor", url: `${NLRC}/judgment/index.do`,
  read: async (page) => {
    const h = await request(`${NLRC}/mainJudgment/list.do`, form(new URLSearchParams({
      jgmtDcsnSeCd: "65", dataSeCd: "", pageIndex: String(page), recordCountPerPage: "10", likeColumn: "TTL_NM", likeCondition: "" })));
    return { ...must(h, parseNlrcMain(h)), more: true };
  },
};

// ------------------------------------------------------------------ 감사원 (정책브리핑)

/** 감사원 누리집은 목록을 robots 금지 경로에서 받아 쓰지 않는다. 같은 보도자료를 싣는 정책브리핑에서 읽는다 */
export const parseKoreaPress = (html: string) => readRows(
  html,
  ($) => $("li").filter((_, li) => $(li).children("a[href*='pressReleaseView.do?newsId=']").find(".source span").length > 0),
  (r) => {
    const a = r.children("a");
    const id = (a.attr("href") ?? "").match(/newsId=(\d+)/)?.[1] ?? "";
    return { ext_id: id, kind: "감사", title: clean(a.find("strong").first().text()), posted_on: toDate(a.find(".source span").first().text()),
      url: `https://www.korea.kr/briefing/pressReleaseView.do?newsId=${id}` };
  },
);
const baiPress: Source = {
  key: "bai-press", org: "감사원", name: "감사결과 보도자료 (정책브리핑)", scope: "other", url: "https://www.korea.kr/briefing/pressReleaseList.do?repCode=C00022",
  read: async (page, since) => {
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    const h = await request(`https://www.korea.kr/briefing/pressReleaseList.do?${new URLSearchParams({
      pageIndex: String(page), repCodeType: "", repCode: "C00022", startDate: since, endDate: today, srchWord: "", period: "" })}`);
    return { ...must(h, parseKoreaPress(h)), more: true };
  },
};

// ------------------------------------------------------------------ 다른 지방의회 (국회도서관 지방의정포털)

const CLIK = "https://clik.nanet.go.kr";
interface ClikRes { total?: string; list?: { row?: string }[] }
/** 결과가 화면 스크립트의 eval([...]) 안에 있다. 실행하지 않고 글자로 꺼내 JSON 으로 읽는다 */
export function clikJson(html: string): ClikRes {
  const at = html.indexOf('eval([{"cnList"');
  if (at < 0) throw new NoRows("검색 결과를 찾지 못했습니다. 화면 모양이 바뀌었을 수 있습니다");
  let depth = 0, quoted = false;
  for (let i = at + 5; i < html.length; i++) {
    const c = html[i];
    if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === "[" || c === "{") depth++;
    else if ((c === "]" || c === "}") && --depth === 0) return JSON.parse(html.slice(at + 5, i + 1))[0];
  }
  throw new Error("검색 결과가 중간에 끊겼습니다");
}
/** 발언 문장에는 이름이 많아 저장하지 않는다. 우리 경륜을 뜻하는 낱말이 나왔는지만 적는다 */
export function parseClik(html: string): Page {
  const json = clikJson(html);
  const total = Number(String(json.total ?? "").replace(/[,\s]/g, "") || NaN);
  if (!Array.isArray(json.list) || Number.isNaN(total)) throw new Error("응답 모양이 다릅니다");
  if (total > 0 && json.list.length === 0) throw new Error(`총 ${total}건인데 목록이 비었습니다`);
  const docs: Doc[] = [];
  for (const { row } of json.list) {
    const $ = cheerio.load(row ?? "");
    const [, name = "", , day = "", , id = ""] = ($("input[name='check_box[]']").attr("value") ?? "").split("┼");
    const posted_on = toDate(day);
    if (!name || !id || !posted_on) continue;
    const words = judge("speech", "", $("dd.text").text()).words;
    docs.push({ ext_id: id, kind: "회의록·의안", title: `회의록: ${clean(name).replace(" 제0차", "")}`, posted_on,
      url: `${CLIK}/minutes/viewer.do?collection=minutes&DOCID=${id}`, summary: words.length ? `발언에 나온 말: ${words.join(", ")}` : undefined });
  }
  return { docs, dropped: json.list.length - docs.length, emptyOk: total === 0, more: total > json.list.length };
}
const CLIK_WORDS = ["경륜장", "스포원", "레포츠파크", "경륜"];
const clik = (key: string, org: string, code: string): Source => ({
  key, org, name: "회의록 (국회도서관 지방의정포털)", scope: "speech", url: `${CLIK}/`,
  // 회의가 끝나고 한 달 넘게 지나 실리기도 한다. 아는 글에서 멈추지 않고 최근 넉 달을 매번 다시 본다
  read: async (_page, since, deep) => {
    const from = deep ? since : new Date(Date.now() - 120 * 86400_000).toISOString().slice(0, 10);
    const all = new Map<string, Doc>();
    let dropped = 0;
    for (const word of CLIK_WORDS) {
      for (let page = 1; page <= (deep ? 40 : 4); page++) {
        const p = parseClik(await request(`${CLIK}/potal/search/searchList.do?${new URLSearchParams({ collection: "minutes", searchSelect: "Y", searchGubun: "pi",
          sort: "MTG_DE/DESC", pageSize: "10", pageIndex: String(page), query: word, piSearch: `PQ@@MULTI_RASMBLY_ID@@${code}` })}`));
        dropped += p.dropped;
        for (const d of p.docs) if (!all.get(d.ext_id)?.summary) all.set(d.ext_id, d);
        await new Promise((r) => setTimeout(r, 1000));
        if (!p.more || p.docs.length === 0 || p.docs.some((d) => d.posted_on! < from)) break;
      }
    }
    return { docs: [...all.values()], dropped };
  },
});

// ------------------------------------------------------------------ 시·도 누리집

export const parseGwangmyeong = (html: string) => readRows(
  html,
  ($) => $("table tbody tr").filter((_, tr) => $(tr).find("a[onclick*='opDetail']").length > 0),
  (r) => {
    const a = r.find("a[onclick*='opDetail']");
    const id = (a.attr("onclick") ?? "").match(/opDetail\('(\d+)'/)?.[1] ?? "";
    const td = cells(r);
    return { ext_id: id, kind: "고시·공고", title: clean(a.text()), posted_on: toDate(td[4] ?? ""), summary: td[1],
      url: `https://www.gm.go.kr/pt/user/nftcBbs/BD_selectNftcBbsDetail.do?q_nftcBbsCode=1001&q_nftcBbsMgtno=${id}` };
  },
);
/** 부서 칸에는 전화가 있어 읽지 않는다. 게시기간이 지나면 제목의 링크가 사라지므로 고시·공고 번호로 알아본다 */
export const parseChangwonCity = (html: string, list: string) => readRows(
  html,
  ($) => $("table tbody tr").filter((_, tr) => /제\s*\d+-\d+호/.test($(tr).find("td").eq(1).text())),
  (r) => {
    const a = r.find("a[href*='not_ancmt_mgt_no=']");
    const id = (a.attr("href") ?? "").match(/not_ancmt_mgt_no=(\d+)/)?.[1] ?? "";
    const td = cells(r);
    return { ext_id: td[1].replace(/\s/g, ""), kind: "고시·공고", title: td[2], posted_on: toDate(td[4] ?? ""), summary: td[1],
      url: id ? `https://www.changwon.go.kr/cwportal/10310/10438/10439.web?amode=view&not_ancmt_mgt_no=${id}&section=gosi` : list };
  },
);
export const parseGyeongnam = (html: string, list: string, kind: string) => readRows(
  html,
  ($) => $("table tbody tr").filter((_, tr) => $(tr).find("td.title a[href*='dataSid=']").length > 0),
  (r) => {
    const a = r.find("td.title a[href*='dataSid=']").first();
    const id = (a.attr("href") ?? "").match(/dataSid=(\d+)/)?.[1] ?? "";
    return { ext_id: id, kind, title: clean(a.text()), posted_on: toDate(r.find("td.date").text().trim()),
      url: `${list.replace("/list.", "/view.")}&dataSid=${id}`, pinned: !/^\d+$/.test(r.find("td.num").text().trim()) };
  },
);
const gwangmyeong: Source = {
  key: "gm-notice", org: "광명시", name: "고시·공고 「경륜」", scope: "always", url: "https://www.gm.go.kr/",
  read: async () => {
    const h = await request(`https://www.gm.go.kr/pt/user/nftcBbs/BD_selectNftcBbsList.do?${new URLSearchParams({
      q_nftcBbsCode: "1001", q_searchKeyTy: "1001", q_searchVal: "경륜", q_rowPerPage: "10", q_currPage: "1" })}`);
    return must(h, parseGwangmyeong(h)); // 2024년 글이 늘 1건 나온다. 0건이면 화면이 바뀐 것이다
  },
};
const changwonCity = (key: string, word: string): Source => ({
  key, org: "창원시", name: `고시·공고 「${word}」`, scope: "always", url: "https://www.changwon.go.kr/",
  read: async () => {
    const url = `https://www.changwon.go.kr/cwportal/10310/10438/10439.web?${new URLSearchParams({ cpage: "1", pbsDivision: "", stype: "title", upunit: "10", sstring: word })}`;
    const h = await request(url);
    return must(h, parseChangwonCity(h, url));
  },
});
/** robots.txt 가 이 두 게시판만, 이 순서의 주소로만 허용한다. 고시·공고 게시판은 금지다 */
const gyeongnam = (key: string, name: string, query: string, kind: string): Source => {
  const url = `https://www.gyeongnam.go.kr/board/list.gyeong?${query}`;
  // 서버에서는 연결이 되지 않아(시간 초과) 사무실 PC 가 읽는다
  return { key: `gn-${key}`, org: "경남도", name, scope: "other", url, pcOnly: true,
    read: async (page) => { const h = await request(page > 1 ? `${url}&startPage=${page}` : url); return { ...must(h, parseGyeongnam(h, url, kind)), more: true }; } };
};

// ------------------------------------------------------------------ 공공데이터포털 (클린아이 경영공시, 부산시 고시·공고)

/** 같은 계정으로 활용신청을 해 둔 자료만 열린다. 키는 GitHub 에 있어 사무실 PC 가 읽는다 */
export const DATA_KEY = "DATA_GO_KR_API_KEY";
const dataGo = (path: string, q: Record<string, string>) => {
  const key = process.env[DATA_KEY] ?? "";
  return request(`https://apis.data.go.kr/${path}?serviceKey=${key.includes("%") ? key : encodeURIComponent(key)}&${new URLSearchParams(q)}`);
};
type Item = Record<string, string>;
/** 0 은 정상, 3 은 자료 없음. 나머지(키 오류·점검)는 실패로 돌린다 */
export function cleaneyeItems(xml: string, size: number): Item[] {
  const $ = cheerio.load(xml, { xml: true });
  const code = $("resultCode, returnReasonCode").first().text().trim();
  if (code === "3") return [];
  if (code !== "0") throw new Error(`공공데이터포털 응답 ${code || "모양이 다름"}`);
  const items = $("items > item").toArray().map((el) => Object.fromEntries($(el).children().toArray().map((c) => [(c as { name: string }).name, clean($(c).text())])));
  if (items.length >= size) throw new Error("한 번에 받을 수 있는 수를 넘었습니다");
  return items;
}
const filled = (v?: string) => (v && v !== "-" ? v : "");
const CE = "openApi";
/** 작성자와 첨부 파일 이름은 읽지 않는다(실명이 들어 있다) */
const CLEANEYE = {
  minutes: { name: "이사회 의사록", kind: "이사회", must: true, paths: [`${CE}AssemblyAgenda3/openXmlAssemblyAgenda2`] },
  rules: { name: "정관과 내규", kind: "규정", must: true, paths: [`${CE}ConsInnerRule3/openXmlConsInnerRule2`] },
  notice: { name: "고시·공고", kind: "고시·공고", must: true, paths: [`${CE}AnnGuide3/openXmlAnnGuide2`] },
  pact: { name: "노조 협약", kind: "노사", must: true, paths: [`${CE}WorkUnionInfo3/openXmlWorkUnionInfo2`] },
  union: { name: "노조 현황과 교섭 방식", kind: "노사", must: false, paths: [`${CE}WorkUnionStatus3/openXmlWorkUnionStatus2`, `${CE}MultiWorkUnionInfo3/openXmlMultiWorkUnionInfo2`] },
  suit: { name: "주요 소송", kind: "소송", must: false, paths: [`${CE}MajorSuitStatus3/openXmlMajorSuitStatus2`] },
} as const;
export function cleaneyeDoc(what: keyof typeof CLEANEYE, r: Item): Doc | null {
  const { kind } = CLEANEYE[what];
  const day = toDate(r.REG_DATE ?? "");
  const link = /^https?:/.test(r.LINK ?? "") ? r.LINK : "https://cleaneye.go.kr/user/itemGongsi.do";
  const doc = (ext_id: string, title: string, posted_on: string | null, summary?: string): Doc =>
    // 여러 자료가 같은 주소를 쓰므로 뒤에 번호를 붙여 구별한다
    ({ ext_id, kind, title, posted_on, summary, url: /[?&]num=\d+/.test(link) ? link : `${link}#${encodeURIComponent(ext_id)}` });
  if (what === "union") {
    if (filled(r.LB_NAME)) return doc(`${r.AC_YEAR} ${r.LB_NAME}`, `노조 현황: ${r.LB_NAME} (${r.AC_YEAR}년)`, null, `직원 ${r.AL_CNT}명, 가입 대상 ${r.REG_CNT}명, 조합원 ${r.LB_CNT}명`);
    const how = [r.NEGO_METHOD_NM, r.NEGO_UN_METHOD_NM, r.AUTO_MAJOR_NM, r.LABOR_LEADER_NM].map(filled).filter(Boolean).join(", ");
    return r.FIX_DATE ? doc(`${r.AC_YEAR} 교섭`, `교섭 방식 공시 (${r.AC_YEAR}년)`, toDate(r.FIX_DATE), how) : null;
  }
  const title = filled(r.TITLE) || filled(r.NOJO_TITLE);
  if (!title || !day) return null;
  if (what === "pact") {
    // 파일을 새로 붙여도 등록일은 그대로일 때가 있다. 요약이 바뀌면 '고쳐진 자료'로 다시 뜬다
    const last = Object.entries(r).filter(([k, v]) => k.startsWith("FI_DATE") && filled(v)).map(([, v]) => v).sort().at(-1);
    return doc(`${r.AC_YEAR} ${title} ${day}`, `노조 협약 공시: ${title} (${r.AC_YEAR}년)`, day, last ? `가장 최근 파일 ${last}` : undefined);
  }
  if (what === "suit") return doc(`${title} ${r.STARTYM}`, `소송: ${title}`, day, [filled(r.POSITION), filled(r.STARTYM) && `${r.STARTYM} 시작`, filled(r.RESULT).slice(0, 150)].filter(Boolean).join(", "));
  const num = link.match(/[?&]num=(\d+)/)?.[1];
  return doc(num ?? `${title} ${day}`, title, day);
}
const cleaneye = (key: string, org: string, ent: string, sido: string, what: keyof typeof CLEANEYE, scope: Scope): Source => ({
  key: `ce-${key}-${what}`, org, name: `${CLEANEYE[what].name} (클린아이 공시)`, scope, url: "https://www.data.go.kr/", needs: DATA_KEY, pcOnly: true,
  read: async (_page, since, deep) => {
    const year = new Date(Date.now() + 9 * 3600_000).getUTCFullYear();
    // 연초에는 올해 자료가 거의 없어 지난해도 늘 함께 본다
    const years = Array.from({ length: deep ? year - Number(since.slice(0, 4)) + 1 : 2 }, (_, i) => year - i);
    const all = new Map<string, Doc>();
    let dropped = 0, others = 0;
    for (const path of CLEANEYE[what].paths) {
      for (const y of years) {
        const items = cleaneyeItems(await dataGo(`B551982/${path}`, { pageNo: "1", numOfRows: "900", ac_year: String(y), acYear: String(y), from_month: "01", to_month: "12", sidoCd: sido, type: "xml" }), 900);
        others += items.length;
        for (const r of items.filter((i) => i.ENT_NAME === ent)) {
          const d = cleaneyeDoc(what, r);
          if (d) { if (!all.has(d.ext_id)) all.set(d.ext_id, d); } else dropped++;
        }
        await new Promise((r) => setTimeout(r, 700));
      }
    }
    // 다른 기관 자료는 왔는데 이 기관만 없으면 정말 없는 것일 수 있다. 모두 없으면 고장이다
    return { docs: [...all.values()], dropped, emptyOk: !CLEANEYE[what].must && others > 0 };
  },
});

/** 시와 구·군 고시·공고가 섞여 한 달 200건쯤 온다. 제목이 경륜과 관계있는 것만 담는다. 원문 주소 칸은 없다 */
export function parseBusanNotice(json: { response?: { header?: { resultCode?: string }; body?: { items?: { item?: Item[] } | Item[]; item?: Item[] } } }): Page {
  const body = json.response?.body;
  const items = [Array.isArray(body?.items) ? body.items : body?.items?.item ?? body?.item ?? []].flat();
  if (items.length < 500) throw new Error(`최근 1,000건을 물었는데 ${items.length}건만 왔습니다`);
  const docs: Doc[] = [];
  let dropped = 0;
  for (const r of items) {
    const title = clean(r.ttlNm ?? "");
    const day = toDate(r.pbltnYmd ?? "");
    if (!title || !r.mngNo || !day) { dropped++; continue; }
    if (!judge("other", title).hit && !/부산시설공단|금정체육공원/.test(title)) continue;
    docs.push({ ext_id: r.mngNo, kind: "고시·공고", title, posted_on: day, summary: [r.seNm, r.tkcgDeptNm].filter(Boolean).join(", "), url: `https://www.data.go.kr/data/15142277/openapi.do#${r.mngNo}` });
  }
  if (dropped > 50) throw new Error("줄을 읽지 못했습니다. 칸 이름이 바뀌었을 수 있습니다");
  return { docs, dropped: 0, emptyOk: true };
}
const busanNotice: Source = {
  key: "busan-notice", org: "부산시", name: "고시·공고 (공공데이터포털)", scope: "always", url: "https://www.data.go.kr/data/15142277/openapi.do", needs: DATA_KEY, pcOnly: true,
  read: async () => parseBusanNotice(JSON.parse(await dataGo("6260000/SaeolAncmntInfoService/getSaeolAncmntInfo", { pageNo: "1", numOfRows: "1000", resultType: "json" }))),
};

export const SOURCES: Source[] = [
  alio("21026", "단체협약", "노사", "always"),
  alio("21025", "교섭창구 단일화", "노사", "always"),
  alio("21027", "임금협약", "노사", "always"),
  alio("21028", "노사협의회", "노사", "always"),
  alio("43005", "이사회 회의록", "이사회", "always"),
  alio("21110", "내부규정", "규정", "always"),
  alio("43006", "감사결과", "감사", "always"),
  alio("B1210", "국회 지적사항", "감사", "always"),
  alio("B1220-P2200", "감사원 지적사항", "감사", "always", "P2200"),
  alio("B1220-P2300", "문체부 지적사항", "감사", "always", "P2300"),
  alio("B1260", "연구용역 보고서", "연구", "always"),
  // 공단 전체 (2026-12-26 태양 결정: 경륜 부서만이 아니라 공단 본부도 지켜본다)
  alio("63795", "단체협약상 별도 합의사항", "노사", "always"),
  alio("63796", "단체협약 외 별도 합의사항", "노사", "always"),
  alio("63787", "근로시간면제 등 제도운영", "노사", "always"),
  alio("20305", "임원현황", "인사", "always"),
  alio("B1010", "임원 모집공고", "인사", "always"),
  alio("43009", "비상임이사 활동내용", "이사회", "always"),
  alio("B1230", "경영실적 평가결과", "평가", "always"),
  alio("B1300", "기관장 평가결과", "평가", "always"),
  alio("32135", "경영상 부담이 될 사항", "공시", "always"),
  alioFixed,
  { ...g2b("g2b-kspo", KSPO, "공단 본부 입찰·계약 (나라장터)", "kspo", "", "B551014 IN0100000040924"), maxPages: 5, overlap: 4 },
  g2bKcycle,
  { ...g2b("g2b-keirin", "나라장터", "모든 기관의 「경륜」 입찰·계약", "always", "경륜"), overlap: 2 },
  g2b("g2b-lepo", LEPO, "입찰·계약 (나라장터)", "own", "", "IN0100000104368 B554413"),
  lepo("open", "정보공개 (이사회·감사·수의계약)", "이사회"),
  lepo("cast", "보도자료", "보도자료"),
  lepo("inspectresult", "감사결과", "감사"),
  lepo("safetycommittee", "산업안전보건위원회", "노사"),
  lepo("openresult", "정보공개 처리현황", "공시"),
  biscoContracts("bisco-contract-keirin", "경륜"),
  biscoContracts("bisco-contract-spo1", "스포원"),
  biscoBoard("bisco-council", "이사회", "/pub/pub03/pub03_6/", "이사회", "always"),
  biscoBoard("bisco-audit", "감사결과", "/pub/pub05/pub06/pub06_4/", "감사", "always"),
  biscoBoard("bisco-press", "보도자료", "/news/news06/news06_2/", "보도자료"),
  biscoBoard("bisco-explain", "해명자료", "/news/news06/news06_3/", "보도자료"),
  mcst("press", "보도자료", "/site/s_notice/press/pressList.jsp", "보도자료"),
  mcst("notice", "공지", "/site/s_notice/notice/noticeList.jsp", "공지"),
  mcst("rule", "훈령·예규·고시", "/site/s_data/ordinance/instruction/instructionList.jsp", "규정"),
  mcst("law", "입법·행정예고", "/site/s_data/ordinance/legislation/legislationList.jsp", "입법예고"),
  mcst("audit", "감사결과", "/site/s_open/inspection/inspectionList.jsp", "감사"),
  ngcc("press", "보도자료", "/board/report.do", "보도자료", "other"),
  ngcc("meeting", "전체회의와 동정", "/board/movements.do", "이사회", "always"),
  ngcc("notice", "공지", "/board/notice.do", "공지", "other"),
  ngcc("data", "통계와 연구", "/data/pds.do", "연구", "always", true),
  council("cwc-keirin", "경륜"),
  council("cwc-lepo", "레포츠파크"),
  kcycle("press", "경륜경정총괄본부 보도자료", "/company/press", "보도자료"),
  kcycle("notice", "경륜경정총괄본부 공지", "/customerplaza/notice", "공지"),
  bills("bill-keirin", "경륜"),
  bills("bill-sports", "국민체육진흥법"),
  bills("bill-gambling", "사행산업"),
  minutes,
  clik("clik-busan", "부산시의회", "051001"),
  clik("clik-gyeongnam", "경남도의회", "055001"),
  clik("clik-gwangmyeong", "광명시의회", "031005"),
  gwangmyeong,
  changwonCity("cw-notice-keirin", "경륜"),
  changwonCity("cw-notice-lepo", "레포츠파크"),
  gyeongnam("notice", "공지사항", "boardId=BBS_0000057&menuCd=DOM_000000135001001000", "공지"),
  gyeongnam("press", "보도자료", "boardId=BBS_0000060&menuCd=DOM_000000135002001000", "보도자료"),
  ...(["minutes", "rules", "notice", "pact", "union", "suit"] as const).map((w) => cleaneye("lepo", LEPO, "창원레포츠파크", "007015", w, w === "notice" ? "own" : "always")),
  ...(["minutes", "rules", "pact", "union", "suit"] as const).map((w) => cleaneye("bisco", BISCO, "부산시설공단", "007002", w, "always")),
  busanNotice,
  nlrcSearch("nlrc-keirin", "경륜"),
  nlrcSearch("nlrc-spo1", "스포원"),
  nlrcMain,
  baiPress,
];

/** 자동으로 읽지 않는 곳. 화면에 '사람이 확인'으로 정직하게 보여 준다 */
export const MANUAL: { key: string; org: string; name: string; url: string; note: string }[] = [
  { key: "open-portal", org: "행정안전부", name: "정보공개포털 공문 검색 (여러 기관의 공문)", url: "https://www.open.go.kr/",
    note: "2026년 11월 12일부터 점검으로 닫혀 있습니다. 다시 열렸는지는 직접 열어 봐야 압니다" },
  { key: "m-bill", org: "국회", name: "의안 (경륜·경정법)", url: "https://likms.assembly.go.kr/bill/", note: "국회가 여는 자료 창구의 인증키를 넣으면 자동으로 읽습니다" },
  { key: "m-assembly", org: "국회", name: "회의록 (문화체육관광위원회)", url: "https://record.assembly.go.kr/", note: "국회가 여는 자료 창구의 인증키를 넣으면 목록을 자동으로 읽습니다" },
  { key: "m-gyeongnam", org: "경남도", name: "고시·공고", url: "https://www.gyeongnam.go.kr/", note: "고시·공고 게시판은 누리집이 자동 읽기를 금지합니다. 공지와 보도자료는 자동으로 읽습니다" },
  { key: "m-kspo", org: KSPO, name: "공단 누리집 공지·규정 사전예고", url: "https://www.kspo.or.kr/",
    note: "규정을 고치기 전 미리 알리는 글은 여기에만 있습니다. 의견을 낼 기간이 보통 20일 이상이니 2주에 한 번 열어 보세요. 자동 읽기는 금지되어 있습니다" },
];
