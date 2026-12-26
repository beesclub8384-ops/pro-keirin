// 상황실 「공공자료」 읽기·거르기 시험. 인터넷과 DB 를 쓰지 않는다.
//   npx tsx scripts/verify-hq-docs.ts
import assert from "node:assert/strict";
import { judge, mask, maskNames } from "../src/lib/collect/relevance";
import { readSource } from "../src/lib/collect/run";
import {
  MANUAL, SOURCES, parseAlio, parseAlioFixed, parseBiscoBoard, parseBiscoContracts, parseCouncil, parseG2b, parseKcycle, parseLepo, parseMcst,
  parseNgcc, toDate, type Page, type Source,
} from "../src/lib/collect/sources";

const tests: [string, () => void | Promise<void>][] = [
  ["날짜", () => {
    assert.equal(toDate("2026.12.5"), "2026-12-05");
    assert.equal(toDate("26.12.07"), "2026-12-07");
    assert.equal(toDate("20261222131836"), "2026-12-22");
    assert.equal(toDate("2026.11.23."), "2026-11-23");
    for (const bad of ["14:20", "2026-13-45", "", "만료"]) assert.equal(toDate(bad), null);
  }],
  ["ALIO", () => {
    const row = { title: "단체협약 정보", idate: "2026.12.22", stDate: "2026.12.12", disclosureNo: "1", idx: "0", reportFormNo: "21026", reportGbn: "Y" };
    const page = { totalCount: 1, totalPage: 1, currPage: 1 };
    const p = parseAlio({ status: "success", data: { page, result: [row] } }, "21026", "노사");
    assert.equal(p.docs[0].title, "단체협약 정보 (기준일 2026.12.12)");
    assert.equal(p.docs[0].posted_on, "2026-12-22");
    assert.throws(() => parseAlio({ status: "success", data: { page, result: [] } }, "21026", "노사"));
    assert.throws(() => parseAlio({ status: "fail" }, "21026", "노사"));
    assert.equal(parseAlio({ status: "success", data: { page: { totalCount: 0 }, result: [] } }, "x", "노사").emptyOk, true);
  }],
  ["ALIO 정기공시", () => {
    const one = (disclosureNo: string | null) => ({ status: "success", data: { organList: [{ apbaId: "C0029", critYyyy: "2026", quartNa: "3분기", disclosureNo }] } });
    const p = parseAlioFixed(one("2026101403254320"), "21303", "소송 및 소송대리인 현황");
    assert.deepEqual([p.docs[0].title, p.docs[0].posted_on], ["소송 및 소송대리인 현황 (2026년 3분기)", "2026-10-14"]);
    assert.equal(parseAlioFixed(one(null), "21304", "x").docs.length, 0); // 아직 안 낸 분기
    assert.throws(() => parseAlioFixed({ status: "fail" }, "21303", "x"));
  }],
  ["공단 본부 계약 거르기", () => {
    for (const t of ["[계약현황] 기능개혁 이행방안 수립 용역", "[계약현황] 2027년 공단본부 노무관리 용역", "[계약현황] 심판사건(2026부해0000) 대응 용역",
      "[입찰공고] 경정 경주수면 탐지시스템", "[계약현황] 돔구장 건립 기본구상 용역"]) assert.ok(judge("kspo", t).hit, `놓침: ${t}`);
    for (const t of ["[계약현황] 올림픽공원 조경수 정비공사", "[대금지급] 기능개혁 이행방안 수립 용역", "[계약현황] 종무식 대행 용역", "[계약현황] 홍보물품 구매",
      "[계약현황] 스포츠산업 지원사업 통합 만족도 조사"]) assert.ok(!judge("kspo", t).hit, `잘못 통과: ${t}`);
    assert.ok(judge("other", "제2차 공공기관 지방이전 계획 발표").hit);
  }],
  ["나라장터", () => {
    const p = parseG2b({ dlSetParamM: { totalSize: 2 }, dlTotalSrchL: [
      { untySrchSeCd: "BK", untySrchSeNm: "입찰공고", bizNm: "&lt;b&gt;경륜&lt;/b&gt;공원 공사&#40;포장&#41;", bizNo: "R26BK1", bizOrd: "000", pbancPstgDt: "20261219190336" },
      { untySrchSeCd: "BKOB", untySrchSeNm: "개찰결과", bizNm: "공사", bizNo: "R26BK1", bizOrd: "000", pbancPstgDt: "20261219185608", bizYmd: "20261224" },
    ] }, 1, 100);
    assert.equal(p.docs[0].title, "[입찰공고] 경륜공원 공사(포장)");
    assert.equal(p.docs[1].posted_on, "2026-12-24");
    assert.notEqual(p.docs[0].ext_id, p.docs[1].ext_id); // 같은 번호라도 단계가 다르면 다른 자료
    assert.throws(() => parseG2b({ dlSetParamM: { totalSize: 5 }, dlTotalSrchL: [] }, 1, 100));
  }],
  ["게시판", () => {
    const lepo = (rows: string) => `<table class="board list"><tbody>${rows}<tr><td class="title"><a href="{{ no }}">{{ t }}</a></td></tr></tbody></table>`;
    const r = (no: number, d: string, t = "이사회 회의록") => `<tr><td class="ac no">5</td><td class="al title"><a href="${no}">${t}</a></td><td class="ac author">부서</td><td class="ac date">${d}</td></tr>`;
    assert.equal(parseLepo(lepo(r(84003, "2026.11.23.")), "open", "이사회").docs[0].url, "https://www.lepopark.or.kr/post/open/84003");
    assert.equal(parseLepo(lepo(r(1, "2026.11.23.") + r(2, "2026.11.23.")), "open", "이사회").docs.length, 2); // 같은 날 같은 제목
    assert.equal(parseLepo(lepo(r(1, "14:20")), "open", "이사회").dropped, 1);
    const c = parseBiscoContracts(`<table><tr><td>1</td><td>물품</td><td>경주운영팀</td><td class="subjectNews"><a href="./contract_detail.asp?appr_no=2026-02330">경륜용 타이어</a></td><td>2026-12-10</td><td>501,690</td><td>가나상사</td><td>수의계약</td></tr></table>`, "https://www.bisco.or.kr/a/index.asp").docs[0];
    assert.equal(c.summary, "경주운영팀, 501,690원, 수의계약");
    assert.ok(!JSON.stringify(c).includes("가나상사"));
    const b = parseBiscoBoard(`<table><tr><td>2354</td><td class="subjectNews"><a href="?bcIdx=125&amp;MODE=V&amp;bidx=63798&amp;P=1">제목</a></td><td>관리자</td><td><li><a href="/d.asp?idx=1">2026-10-01 홍길동.hwp</a></li></td><td>2026-10-30</td><td>183</td></tr></table>`, "https://www.bisco.or.kr/n/", "보도자료").docs[0];
    assert.deepEqual([b.ext_id, b.posted_on, b.title], ["63798", "2026-10-30", "제목"]);
    const m = parseMcst(`<table><tbody><tr><td aria-label="번호">1</td><td aria-label="제목"><a href="legislationView.jsp?pSeq=3952"><p class="tit"> [입법] 가 </p></a></td><td aria-label="예고기간"> 2026.12.17.~<br> 2027.01.26. </td></tr></tbody></table>`, "https://www.mcst.go.kr/site/l/legislationList.jsp", "입법예고").docs[0];
    assert.deepEqual([m.posted_on, m.url], ["2026-12-17", "https://www.mcst.go.kr/site/l/legislationView.jsp?pSeq=3952"]);
    const n = parseNgcc(`<ul><li class="subject">제목</li></ul><ul> <li class="subject"><a href="javascript:fn_egov_select('10541')">나</a></li><li class="list-bottom"><ul><li>담당자 <span class="writter">홍길동</span></li><li><span class="write-date">26.12.07</span></li></ul></li></ul>`, "https://www.ngcc.go.kr/board/report.do", "보도자료", false);
    assert.deepEqual([n.docs.length, n.dropped, n.docs[0].posted_on, n.docs[0].url], [1, 0, "2026-12-07", "https://www.ngcc.go.kr/board/reportView.do?selectedNo=10541"]);
    assert.ok(!JSON.stringify(n).includes("홍길동"));
    assert.equal(parseKcycle(`<table><tbody><tr><td>4889</td><td><a onclick="fnMoveDetail(&quot;9806&quot;, 'N')">다</a></td><td>2026.12.23</td><td>팀</td></tr></tbody></table>`, "https://www.kcycle.or.kr/company/press", "보도자료").docs[0].url, "https://www.kcycle.or.kr/company/press/9806");
    const s = parseCouncil(`<div class="msr_list"><ul><li><span class="subject"><b>[임시회의록]</b>제157회 제5차 기획행정위원회(2026.12.02 수요일)</span><span class="keywordsubject"><a href="/cms/v.do?mntsId=9768&amp;x#pos1">경륜특별회계</a></span></li></ul></div>`).docs[0];
    assert.deepEqual([s.ext_id, s.posted_on, s.title], ["9768", "2026-12-02", "회의록: 제157회 제5차 기획행정위원회(2026.12.02 수요일)"]);
  }],
  ["조용한 실패 막기", async () => {
    const doc = (i: number) => ({ ext_id: String(i), kind: "공지", title: `글 ${i}`, posted_on: "2026-12-01", url: "https://a.kr/" });
    const src = (read: (p: number) => Page): Source => ({ key: "t", org: "o", name: "n", url: "https://a.kr/", scope: "other", read: async (p) => read(p) });
    const none = async () => new Set<string>();
    await assert.rejects(readSource(src(() => ({ docs: [], dropped: 0 })), "2026-12-01", none, false), /0건/);
    assert.equal((await readSource(src(() => ({ docs: [], dropped: 0, emptyOk: true })), "2026-12-01", none, false)).docs.length, 0);
    await assert.rejects(readSource(src(() => ({ docs: [doc(1)], dropped: 9 })), "2026-12-01", none, false), /읽지 못했습니다/);
    assert.equal((await readSource(src(() => ({ docs: [doc(1), doc(2)], dropped: 0 })), "2026-12-01", none, false)).gap, true); // 모두 처음 보는 글인데 다음 쪽이 없다
    assert.equal((await readSource(src(() => ({ docs: [doc(1), doc(2)], dropped: 0 })), "2026-12-01", async () => new Set(["2"]), false)).gap, false);
    let pages = 0;
    const r = await readSource(src((p) => { pages = p; return { docs: [doc(p * 2), doc(p * 2 + 1)], dropped: 0, more: true }; }), "2026-12-01",
      async (ids) => new Set(ids.filter((x) => x === "5")), false);
    assert.deepEqual([pages, r.docs.length, r.gap], [2, 4, false]); // 아는 글이 나올 때까지만 넘긴다
  }],
  ["거르기", () => {
    const yes: [Parameters<typeof judge>[0], string, string?][] = [
      ["other", "2027년 스포원본부 경륜선수식당 위탁운영 용역"], ["other", "경륜·경정법 시행령 일부개정령안 입법예고"], ["other", "경륜선수상금지급규칙"],
      ["other", "사행산업 매출총량 조정"], ["other", "광명 스피돔 시설 공사"], ["own", "2026년도 행정사무감사 처리결과"], ["own", "2027년 경주개최 계획 공고"],
      ["own", "등급 심사 결과"], ["own", "선수 등록취소 안내"], ["own", "조직 개편"], ["always", "단체협약 정보"],
      ["speech", "회의록: 기획행정위원회", "창원레포츠파크 경륜특별회계 본예산안"], ["speech", "회의록: 문화환경도시위", "경륜장 이전 계획은"],
      ["speech", "회의록: 예결특위", "경륜 사업 매출이 줄어"], ["own", "선수 식당 설문 결과"], ["other", "창원경륜 상금 예산"], ["own", "이사회 회의록"],
      ["other", "경륜 심판판정규칙"], ["other", "경륜장 안전사고 감사결과"], ["own", "용역 입찰 공고"],
    ];
    const no: typeof yes = [
      ["speech", "회의록: 본회의", "경륜과 전문성을 가진 분을 모셔야"], ["speech", "회의록: 인사청문", "풍부한 경륜으로 이끌어"], ["speech", "회의록: 본회의", "의원님의 경륜에 존경을"],
      ["speech", "회의록: 운영위", "국정 경륜이 있는 분"], ["speech", "회의록: 도시위", "경륜 있는 어르신"], ["speech", "회의록: 복지위", "연륜과 경륜을 바탕으로"],
      ["other", "경주시 관광 활성화 업무협약"], ["other", "경정청구 안내"], ["other", "호텔업 등급결정업무 위탁기관 지정 고시"], ["other", "암표 이제 그만"],
      ["other", "문화예술후원법 시행규칙 입법예고"], ["other", "공단 노조 창립 행사"], ["other", "예산 집행 지침"], ["other", "도박문제예방치유센터 개소"],
      ["own", "사은행사 당첨자 발표"], ["own", "수영 강습 안내"], ["own", "주차장 이용 안내"], ["own", "판정결과 안내"], ["own", "퀴즈 이벤트"], ["other", "2026년 사행산업통합감독위원회 공무직 채용 최종합격자 발표"], ["own", "배드민턴장 대관"],
    ];
    for (const [s, t, b] of yes) assert.ok(judge(s, t, b).hit, `놓침: ${t} ${b ?? ""}`);
    const slip = no.filter(([s, t, b]) => judge(s, t, b).hit);
    assert.ok(slip.length <= 2, `잘못 통과: ${slip.map((x) => x[1] + (x[2] ?? "")).join(" / ")}`);
  }],
  ["가리기", () => {
    assert.equal(mask("문의 051-888-5477, a.b@c.or.kr"), "문의 (전화 가림), (이메일 가림)");
    assert.equal(maskNames("○환경정책과장 홍길동 같은 경우"), "○환경정책과장 ○○ 같은 경우");
    for (const t of ["○홍길동 위원 질의합니다", "홍길동 위원장 개회", "○위원장 홍길동 의석을", "○과장 홍길동"]) assert.ok(!maskNames(t).includes("홍길동"), t);
    assert.equal(mask("사행산업통합감독위원회 위원장 현장방문"), "사행산업통합감독위원회 위원장 현장방문");
    assert.equal(maskNames("홍길동 위원 질의"), "○○ 위원 질의");
    assert.equal(mask("2026-12-22 공고 제2026-1234호"), "2026-12-22 공고 제2026-1234호");
  }],
  ["자료원 목록", () => {
    const keys = [...SOURCES, ...MANUAL].map((s) => s.key);
    assert.equal(new Set(keys).size, keys.length);
    const banned = ["likms.assembly.go.kr", "www.kspo.or.kr", "council.gyeongnam.go.kr", "www.spo1.or.kr", "council.busan.go.kr", "www.open.go.kr"];
    for (const s of SOURCES) assert.ok(!banned.includes(new URL(s.url).hostname), `자동 읽기 금지 누리집: ${s.key}`);
  }],
];

(async () => {
  for (const [name, run] of tests) { await run(); console.log(`통과: ${name}`); }
})().catch((e) => { console.error(e); process.exit(1); });
