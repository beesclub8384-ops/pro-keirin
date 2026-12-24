// 경륜시행규정(2023년 1월 개정) 조항 설명 상수 — 조문 제목·내용을 짧게 옮긴 것이다. 추측으로 쓰지 말 것
// DB에 존재하는 조항 기준 (article, paragraph, clause)

export interface ArticleInfo {
  article: string;
  paragraph: string;
  clause: string;
  label: string; // 조항 표기 (예: "72조 2호")
  description: string; // 조항 설명
}

export const VIOLATION_ARTICLES: ArticleInfo[] = [
  // 64조 (출발)
  { article: "64", paragraph: "1", clause: "2", label: "64조 1항 2호", description: "재출발(출발 부적정)" },

  // 72조 (주행의무)
  { article: "72", paragraph: "-", clause: "2", label: "72조 2호", description: "전력질주의무 위반" },
  { article: "72", paragraph: "-", clause: "3", label: "72조 3호", description: "주행주의의무 위반" },
  { article: "72", paragraph: "-", clause: "4", label: "72조 4호", description: "심판의 주행의무 지시 불이행" },

  // 73조 (주행금지)
  { article: "73", paragraph: "1", clause: "-", label: "73조 1항", description: "안쪽 추월금지 위반" },
  { article: "73", paragraph: "2", clause: "-", label: "73조 2항", description: "규제거리 내 진입금지 위반" },
  { article: "73", paragraph: "3", clause: "-", label: "73조 3항", description: "안쪽·바깥쪽 끼어들기 금지 위반" },
  { article: "73", paragraph: "4", clause: "-", label: "73조 4항", description: "외선 내 진입금지 위반" },

  // 74조 (주행방해금지)
  { article: "74", paragraph: "1", clause: "-", label: "74조 1항", description: "미는 행위 금지 위반" },
  { article: "74", paragraph: "2", clause: "-", label: "74조 2항", description: "주행방해금지 위반" },
  { article: "74", paragraph: "3", clause: "-", label: "74조 3항", description: "중간 끼어들기 금지 위반" },

  // 75조 (내선 안쪽 주행)
  { article: "75", paragraph: "-", clause: "-", label: "75조", description: "내선 안쪽 주행금지 위반" },

  // 76조 (조력금지)
  { article: "76", paragraph: "-", clause: "-", label: "76조", description: "조력금지 위반" },

  // 86조 (선두원 추월)
  { article: "86", paragraph: "-", clause: "-", label: "86조", description: "선두원 추월금지 위반" },

  // 87조
  { article: "87", paragraph: "-", clause: "-", label: "87조", description: "선두원 주행방해 금지 위반" },

  // 103조
  { article: "103", paragraph: "1", clause: "4", label: "103조 1항 4호", description: "주회 수를 잘못 인식" },
];

/** 조항 키 생성 (URL 등에 사용)
 *  형식: article[_p항][_c호]
 *  예: 72_c2 (72조 2호), 74_p2 (74조 2항), 103_p1_c4 (103조 1항 4호), 75 (75조)
 */
export function articleKey(article: string, paragraph: string, clause: string): string {
  let key = article;
  if (paragraph && paragraph !== "-") key += `_p${paragraph}`;
  if (clause && clause !== "-") key += `_c${clause}`;
  return key;
}

/** URL 키에서 article/paragraph/clause 파싱 */
export function parseArticleKey(key: string): { article: string; paragraph: string; clause: string } {
  let article = key;
  let paragraph = "-";
  let clause = "-";

  // _p와 _c 접두사로 분리
  const pMatch = key.match(/^(\d+)(?:_p(\d+))?(?:_c(\d+))?$/);
  if (pMatch) {
    article = pMatch[1];
    paragraph = pMatch[2] || "-";
    clause = pMatch[3] || "-";
  }

  return { article, paragraph, clause };
}

/** article/paragraph/clause로 조항 정보 찾기 */
export function findArticle(article: string, paragraph: string, clause: string): ArticleInfo | undefined {
  return VIOLATION_ARTICLES.find(
    (a) => a.article === article && a.paragraph === paragraph && a.clause === clause
  );
}

/** article key로 조항 정보 찾기 */
export function findArticleByKey(key: string): ArticleInfo | undefined {
  const { article, paragraph, clause } = parseArticleKey(key);
  return findArticle(article, paragraph, clause);
}

/** 조항 라벨 생성 (DB 값 기준) */
export function formatArticleLabel(article: string, paragraph: string, clause: string): string {
  const found = findArticle(article, paragraph, clause);
  if (found) return found.label;
  let label = `${article}조`;
  if (paragraph && paragraph !== "-") label += ` ${paragraph}항`;
  if (clause && clause !== "-") label += ` ${clause}호`;
  return label;
}
