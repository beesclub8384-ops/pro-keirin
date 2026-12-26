// 시험 가지 전용. 공공데이터포털 응답의 칸 이름과 건수만 본다. 제목은 찍지 않는다 (실행 기록이 공개다)
import * as cheerio from "cheerio";
const KEY = process.env.DATA_GO_KR_API_KEY ?? "";
const base = "https://apis.data.go.kr/B551982/";
async function get(path: string, q: Record<string, string>) {
  const key = KEY.includes("%") ? KEY : encodeURIComponent(KEY);
  const res = await fetch(`https://apis.data.go.kr/${path}?serviceKey=${key}&${new URLSearchParams(q)}`, { signal: AbortSignal.timeout(25000) });
  return { status: res.status, body: (await res.text()).replaceAll(KEY, "[키]") };
}
function show(name: string, r: { status: number; body: string }) {
  const $ = cheerio.load(r.body, { xml: true });
  const items = $("item, row, list").toArray();
  const ents: Record<string, number> = {};
  for (const i of items) { const e = $(i).find("ENT_NAME, entName, ent_name").first().text().trim(); ents[e] = (ents[e] ?? 0) + 1; }
  const mine = items.filter((i) => /레포츠파크|부산시설공단|스포원/.test($(i).text()));
  const dates = items.map((i) => $(i).find("REG_DATE, regDate, reg_date").first().text().trim()).filter(Boolean).sort();
  console.log(`\n== ${name} HTTP ${r.status} 길이 ${r.body.length} 항목 ${items.length} 우리 관련 ${mine.length} total=${$("totalCount, TOTAL_COUNT, list_total_count").first().text()} 날짜 ${dates[0]}~${dates.at(-1)}`);
  console.log("기관:", Object.entries(ents).slice(0, 60).map(([k, v]) => `${k}${v}`).join(" "));
  const s = mine[0] ?? items[0];
  if (s) console.log("칸:", $(s).children().toArray().map((c) => { const n = (c as { name?: string }).name ?? ""; const v = $(c).text().trim(); return /TITLE|CONTENT|NAME[0-9]|USER|TTL/i.test(n) ? `${n}(${v.length}자)` : `${n}=${v.slice(0, 60)}`; }).join(" | "));
  else console.log("앞부분:", r.body.replace(/\s+/g, " ").slice(0, 400));
}
async function main() {
  if (!KEY) throw new Error("키 없음");
  const sido = await get("B551982/openApiSidoCd3/openXmlSidoCd2", { acYear: "2025", ac_year: "2025", pageNo: "1", numOfRows: "50", type: "xml" });
  console.log("시도", sido.status, sido.body.replace(/\s+/g, " ").slice(0, 2500));
  const $ = cheerio.load(sido.body, { xml: true });
  const code: Record<string, string> = {};
  $("item, row").each((_, i) => { const t = $(i).children().toArray().map((c) => $(c).text().trim()); const n = t.find((x) => /부산|경남|경상남도/.test(x)); const c = t.find((x) => /^\d+$/.test(x) && x !== t[0]) ?? t.find((x) => /^\d{2,}$/.test(x)); if (n && c) code[n] = c; });
  console.log("코드", JSON.stringify(code));
  for (const [n, c] of Object.entries(code)) for (const [name, p] of [["의사록", "openApiAssemblyAgenda3/openXmlAssemblyAgenda2"], ["정관내규", "openApiConsInnerRule3/openXmlConsInnerRule2"], ["고시공고", "openApiAnnGuide3/openXmlAnnGuide2"], ["협약", "openApiWorkUnionInfo3/openXmlWorkUnionInfo2"], ["복수노조", "openApiMultiWorkUnionInfo3/openXmlMultiWorkUnionInfo2"], ["노조현황", "openApiWorkUnionStatus3/openXmlWorkUnionStatus2"], ["소송", "openApiMajorSuitStatus3/openXmlMajorSuitStatus2"]] as const)
    for (const y of ["2026", "2025"]) {
      try { show(`${n} ${name} ${y}`, await get("B551982/" + p, { pageNo: "1", numOfRows: "300", ac_year: y, acYear: y, from_month: "01", to_month: "12", sidoCd: c, type: "xml" })); } catch (e) { console.log(n, name, y, "실패", (e as Error).message); }
      await new Promise((r) => setTimeout(r, 700));
    }
  for (const page of ["1", "2"]) {
    const r = await get("6260000/SaeolAncmntInfoService/getSaeolAncmntInfo", { pageNo: page, numOfRows: "1000", resultType: "json" });
    const j = JSON.parse(r.body); const b = j.response?.body ?? j; const it = [b.items?.item ?? b.items ?? b.item ?? []].flat() as Record<string, string>[];
    const day = it.map((x) => x.pbltnYmd).sort(); const no = new Set(it.map((x) => x.mngNo));
    console.log(`\n== 부산 ${page}쪽 받음 ${it.length} 날짜 ${day[0]}~${day.at(-1)} 고유번호 ${no.size} 맨위칸 ${Object.keys(j)} 관련 ${it.filter((x) => /경륜|스포원|벨로드롬|부산시설공단|금정체육공원/.test(x.ttlNm)).map((x) => x.pbltnYmd + x.tkcgDeptNm)} 순서 ${it.slice(0, 5).map((x) => x.pbltnYmd)} .. ${it.slice(-3).map((x) => x.pbltnYmd)}`);
  }
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
void base;
