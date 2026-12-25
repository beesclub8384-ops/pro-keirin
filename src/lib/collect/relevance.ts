/**
 * 공공자료 1차 거르기. 제목에 걸린 낱말로 '볼 만한 것'인지만 표시한다. 버리지는 않는다(전부 저장).
 * ⚠️ 저장소가 public 이다. 일반 낱말만 넣고 사건·사람 이름은 넣지 말 것.
 */
const A = ["경륜", "경정총괄", "스피돔", "스포원", "창원레포츠파크", "사행산업", "벨로드롬"];
const B = [
  "상금", "수당", "퇴직금", "연금보험", "선수보험", "매출", "적자", "예산", "결산", "레저세",
  "경주개최", "개최계획", "경주시간", "시간표", "편성", "주선", "출전", "등급심사", "등급조정", "후보생",
  "시행규정", "경정법", "제재", "심판", "실격", "등록취소", "선수등록",
  "단체협약", "단체교섭", "임금협약", "노동조합", "노조", "부당노동행위", "교섭창구", "공정대표", "산재", "중대재해",
  "선수동", "선수식당", "보호대", "부품", "타이어", "검차", "낙차", "안전사고", "트랙", "주로포장",
  "행정사무감사", "감사결과", "경영평가", "조직개편", "조직진단", "통폐합", "폐장", "경륜장이전", "민간위탁", "이사회",
];
const X = [
  "당첨", "이벤트", "경품", "사은행사", "마일리지", "만족도", "설문", "퀴즈", "강습", "강사모집", "대관", "전용이용",
  "탁구", "배드민턴", "수영", "헬스", "주차장", "체험", "전시회", "공연", "판정결과", "대진방식", "출주표", "프로필",
  "훈련지변경", "홈페이지", "사칭",
];
/** 의회 발언의 '경륜'은 연륜이라는 뜻일 때가 있다. 이 낱말이 함께 있어야 우리 경륜으로 본다 */
const KEIRIN = ["레포츠파크", "스포원", "경륜장", "경륜공단", "경륜사업", "경륜운영", "경륜특별회계", "경륜선수", "경륜경정", "경륜본부", "특별회계"];

const flat = (s: string) => s.replace(/[\s·ㆍ.,()[\]「」]/g, "");
const found = (s: string, words: string[]) => words.filter((w) => s.includes(w));

/** always: 언제나 볼 것 / own: 기관 자체가 경륜인 곳 / other: 넓은 기관 / speech: 회의 발언 검색 */
export type Scope = "always" | "own" | "other" | "speech";

export function judge(scope: Scope, title: string, summary = ""): { hit: boolean; words: string[] } {
  const t = flat(title);
  if (scope === "speech") {
    const words = found(flat(`${title} ${summary}`), KEIRIN);
    return { hit: words.length > 0, words };
  }
  const a = found(t, A);
  const b = found(t, B);
  const words = [...a, ...b];
  if (scope === "always") return { hit: true, words };
  if (scope === "other" && a.length === 0) return { hit: false, words };
  return { hit: b.length > 0 || found(t, X).length === 0, words };
}

/** 저장하기 전에 전화·이메일과 의원 이름을 가린다 */
export function mask(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "(이메일 가림)")
    .replace(/(?<!\d)0\d{1,2}[-)\s.]\s?\d{3,4}[-\s.]\d{4}(?!\d)/g, "(전화 가림)")
    .replace(/[가-힣]{2,4}\s?(위원님|의원님|위원|의원)(?=[\s,.]|$)/g, "○○ $1");
}
