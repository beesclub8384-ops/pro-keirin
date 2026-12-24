// 공지 목록 HTML → 제목·날짜·주소. 부산(spo1)과 창원(lepopark)의 표 모양을 함께 읽는다.
import * as cheerio from "cheerio";

export interface Notice {
  notice_no: string | null; // 상단 고정 공지는 번호가 없다
  title: string;
  posted_on: string; // YYYY-MM-DD
  url: string;
}

export function parseNoticeList(html: string, baseUrl: string): Notice[] {
  const $ = cheerio.load(html);
  const byKey = new Map<string, Notice>();
  $("table tr").each((_, tr) => {
    const tds = $(tr).children("td");
    if (tds.length < 4) return;
    const no = tds.first().text().trim();
    const a = $(tr).find("td.title a[href], td.left a[href]").first();
    const title = a.text().replace(/\s+/g, " ").trim();
    const m = $(tr).find("td.date").text().trim().match(/^(\d{4})[.-](\d{2})[.-](\d{2})\.?$/);
    const href = a.attr("href");
    if (!title || !m || !href) return;
    const row: Notice = {
      notice_no: /^\d+$/.test(no) ? no : null,
      title,
      posted_on: `${m[1]}-${m[2]}-${m[3]}`,
      url: new URL(href, baseUrl).toString(),
    };
    // 상단 고정 공지가 목록에 한 번 더 나오면 번호가 있는 쪽을 남긴다
    const key = `${row.posted_on}|${row.title}`;
    const prev = byKey.get(key);
    if (!prev || (!prev.notice_no && row.notice_no)) byKey.set(key, row);
  });
  return [...byKey.values()];
}
