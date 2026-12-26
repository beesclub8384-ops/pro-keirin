// 시험 가지 전용. 쪽 넘김 모양과 날짜만 본다. 제목은 찍지 않는다
import * as cheerio from "cheerio";
import { SOURCES, request, postJson } from "../src/lib/collect/sources";
const wait = (n: number) => new Promise((r) => setTimeout(r, n));
async function links(name: string, url: string, init?: RequestInit) {
  try {
    const h = await request(url, init); const $ = cheerio.load(h);
    const pg = $("a").toArray().map((a) => { const t = $(a).text().trim(); const x = `${$(a).attr("href") ?? ""} ${$(a).attr("onclick") ?? ""}`.trim(); return /^(\d{1,3}|다음|마지막|끝|>|>>|next)$/i.test(t) || /page|pageIndex|&P=|movePage|link_page/i.test(x) ? `${t}:${x}` : ""; }).filter(Boolean).slice(0, 14);
    const days = [...new Set($("body").text().match(/20\d\d[.-]\d\d[.-]\d\d/g) ?? [])].slice(0, 14);
    const tot = $("body").text().replace(/\s+/g, " ").match(/(총|전체|Total)[^가-힣]{0,12}[\d,]+\s*(건|개|page)?/gi)?.slice(0, 4);
    const forms = $("form").toArray().map((f) => `${$(f).attr("id") ?? $(f).attr("name") ?? ""}[${$(f).attr("method") ?? "get"} ${$(f).attr("action") ?? ""}] ${$(f).find("input[type=hidden],select").toArray().map((i) => $(i).attr("name")).join(",")}`).slice(0, 6);
    console.log(`\n## ${name}\n쪽: ${pg.join(" | ")}\n날짜: ${days}\n총: ${tot}\n폼: ${forms.join(" // ")}`);
  } catch (e) { console.log(`\n## ${name} 실패 ${(e as Error).message}`); }
  await wait(1500);
}
async function main() {
  for (const k of ["bisco-council", "bisco-audit", "bisco-press", "bisco-explain", "mcst-press", "mcst-notice", "mcst-rule", "mcst-law", "mcst-audit", "ngcc-press", "ngcc-meeting", "ngcc-notice", "ngcc-data", "kcycle-press", "kcycle-notice"]) {
    const s = SOURCES.find((x) => x.key === k)!; await links(k, s.url);
  }
  await links("cwc", "https://council.changwon.go.kr/svc/cms/mnts/MntsKeywordSearch.do", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ var01: "5", var02: "", var03: "", var04: "", var07: "경륜" }).toString() });
  for (const v of ["1", "2", "3", "4", "10", ""]) {
    try { const h = await request("https://council.changwon.go.kr/svc/cms/mnts/MntsKeywordSearch.do", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ var01: v, var02: "", var03: "", var04: "", var07: "경륜" }).toString() }); const $ = cheerio.load(h); console.log(`cwc var01=${v}: ${$(".msr_list li").length}줄 ${[...new Set($(".msr_list").text().match(/20\d\d[.-]\s?\d\d[.-]\s?\d\d/g) ?? [])].slice(0, 3)} ${$(".msr_list li").last().text().match(/20\d\d[^)]{0,12}/)?.[0]}`); } catch (e) { console.log(v, (e as Error).message); }
    await wait(1500);
  }
  for (const f of ["21110", "43005", "43006", "B1260", "43009", "20305"]) {
    const j = await postJson("https://www.alio.go.kr/item/itemReportListSusi.json", { pageNo: 1, apbaId: "C0029", apbaType: "A2003", reportFormRootNo: f, search_word: "", search_flag: "title", bid_type: "", enfc_istt: "" });
    console.log("alio", f, JSON.stringify(j.data?.page)); await wait(1500);
  }
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
