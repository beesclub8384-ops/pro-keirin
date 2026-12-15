// ============================================================
// 회차(round) 공통 처리
//
// 회차는 숫자가 아니라 "이름"이다. 창원은 "41A"처럼 글자가 붙은 회차가 실제로 있다
// (2026-11-06~08 창원 41A회 — 부산·광명 중계만 한 주).
// 그래서 DB(races.round, decision_card_pages.round)는 text 로 저장하고,
// 화면 정렬할 때만 앞의 숫자 → 뒤의 글자 순으로 비교한다.
//   예) "9" < "10" < "41" < "41A" < "42"
// ============================================================

/** DB/URL 어디서 오든(숫자·문자) 회차를 문자열로 맞춘다. 없으면 "". */
export function toRoundLabel(r: string | number | null | undefined): string {
  return r == null ? "" : String(r).trim();
}

/** 회차 정렬 비교 함수. 앞자리 숫자 → 뒤 글자 순. */
export function compareRound(a: string | number, b: string | number): number {
  const sa = toRoundLabel(a);
  const sb = toRoundLabel(b);
  const ma = sa.match(/^(\d+)(.*)$/);
  const mb = sb.match(/^(\d+)(.*)$/);
  if (ma && mb) {
    const diff = parseInt(ma[1], 10) - parseInt(mb[1], 10);
    if (diff !== 0) return diff;
    return ma[2].localeCompare(mb[2]);
  }
  if (ma) return -1; // 숫자로 시작하는 회차를 앞에
  if (mb) return 1;
  return sa.localeCompare(sb);
}
