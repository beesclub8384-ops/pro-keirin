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
import type { Scope } from "./relevance";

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
  /** 서울 서버에서는 연결이 안 되어 사무실 PC 만 읽는 곳 (2026-12-26 시험: 차단 안내 없이 시간 초과) */
  pcOnly?: boolean;
  read(page: number, since: string): Promise<Page>;
}

export class Blocked extends Error {}
/** 화면은 열렸는데 자료 줄이 하나도 없음. 둘째 쪽부터는 목록이 끝난 것으로 본다 */
export class NoRows extends Error {}

/** 브라우저인 척하지 않고 프로그램임을 밝힌다 */
const UA = "PublicNoticeReader/1.0 (non-commercial; reads public list pages once a day)";

async function request(url: string, init: RequestInit = {}): Promise<string> {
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
  /차단|비정상적인 접근|자동입력|captcha|서비스 중단|점검 중|점검 안내/i.test(cheerio.load(html)("body").text().slice(0, 5000));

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
  url: "https://www.alio.go.kr/item/itemOrganList.do?apbaId=C0029", maxPages: 5,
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
  key: `lepo-${board}`, org: LEPO, name, scope: "own", url: `https://www.lepopark.or.kr/post/${board}/`, pcOnly: true,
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
  return { key, org: BISCO, name, scope, url, pcOnly: true, read: async () => { const h = await request(url); return must(h, parseBiscoBoard(h, url, kind)); } };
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
    read: async () => { const h = await request(url); return must(h, parseMcst(h, url, kind)); } };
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
    read: async () => { const h = await request(url); return must(h, parseNgcc(h, url, kind, dateless)); } };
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
    read: async () => { const h = await request(url); return must(h, parseKcycle(h, url, kind)); } };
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
const council = (key: string, word: string): Source => ({
  key, org: "창원시의회", name: `회의록 검색 「${word}」`, scope: "speech", url: "https://council.changwon.go.kr/",
  read: async () => {
    const h = await request("https://council.changwon.go.kr/svc/cms/mnts/MntsKeywordSearch.do", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ var01: "5", var02: "", var03: "", var04: "", var07: word }).toString(),
    });
    return must(h, parseCouncil(h));
  },
});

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
  { ...g2b("g2b-kspo", KSPO, "공단 본부 입찰·계약 (나라장터)", "kspo", "", "B551014 IN0100000040924"), maxPages: 5 },
  g2bKcycle,
  g2b("g2b-keirin", "나라장터", "모든 기관의 「경륜」 입찰·계약", "always", "경륜"),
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
];

/** 자동으로 읽지 않는 곳. 화면에 '사람이 확인'으로 정직하게 보여 준다 */
const NO = "누리집이 자동 읽기를 금지해 직접 열어야 합니다";
const LATER = "자동으로 읽는 방법을 아직 확인하지 못했습니다";
export const MANUAL: { key: string; org: string; name: string; url: string; note: string }[] = [
  { key: "open-portal", org: "행정안전부", name: "정보공개포털 공문 검색 (여러 기관의 공문)", url: "https://www.open.go.kr/",
    note: "2026년 11월 12일부터 점검으로 닫혀 있습니다. 다시 열렸는지는 직접 열어 봐야 압니다" },
  { key: "m-kspo", org: KSPO, name: "공단 누리집 공지·보도자료", url: "https://www.kspo.or.kr/", note: NO },
  { key: "m-bill", org: "국회", name: "의안 (경륜·경정법)", url: "https://likms.assembly.go.kr/bill/", note: NO },
  { key: "m-assembly", org: "국회", name: "회의록 (문화체육관광위원회)", url: "https://record.assembly.go.kr/", note: LATER },
  { key: "m-gnc", org: "경남도의회", name: "회의록", url: "https://council.gyeongnam.go.kr/", note: NO },
  { key: "m-bsc", org: "부산시의회", name: "회의록", url: "https://council.busan.go.kr/", note: "접속이 거절되어 멈췄습니다" },
  { key: "m-busan", org: "부산시", name: "고시·공고", url: "https://www.busan.go.kr/", note: LATER },
  { key: "m-changwon", org: "창원시", name: "고시·공고", url: "https://www.changwon.go.kr/", note: LATER },
  { key: "m-gyeongnam", org: "경남도", name: "고시·공고", url: "https://www.gyeongnam.go.kr/", note: LATER },
  { key: "m-gwangmyeong", org: "광명시", name: "고시·공고", url: "https://www.gm.go.kr/", note: LATER },
  { key: "m-bai", org: "감사원", name: "감사결과", url: "https://www.bai.go.kr/", note: LATER },
  { key: "m-nlrc", org: "노동위원회", name: "주요 판정", url: "https://www.nlrc.go.kr/", note: LATER },
  { key: "m-cleaneye", org: "클린아이", name: "지방공기업 경영공시", url: "https://www.cleaneye.go.kr/", note: LATER },
];
