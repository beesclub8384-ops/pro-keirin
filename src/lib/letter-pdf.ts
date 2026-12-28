import { readFile } from "node:fs/promises";
import { join } from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { LetterDraft } from "@/lib/letter";

/**
 * 조직발송용 공문 PDF. 서버 전용.
 * 모양은 조합이 써 온 공문(HWP)을 그대로 옮긴 것이다. 치수는 2026-12-28 에 사무국장이 확정했으니 바꾸지 않는다.
 * 직인은 맨 아래 조합 이름 글자의 오른쪽 끝에 묶여 있다. 본문이 길어져도 글자와 함께 마지막 쪽에 찍힌다.
 */
export interface LetterSender {
  org: string;
  org_en: string;
  charge: string;
  chair: string;
  address: string;
  phone: string;
  email: string;
}

const MM = 72 / 25.4;
const PAGE = { w: 210, h: 297, left: 30, width: 150 };
const BODY = { size: 13, line: 8.255, first: 97, next: 30, signEnd: 200, fullEnd: 270 };
const SEAL = { size: 24.4, out: 19.5 };
const INK = rgb(0, 0, 0);

const asset = (name: string) => readFile(join(process.cwd(), "src", "assets", "letter", name));

/** 폭에 맞춰 줄을 나눈다. 한글 공문처럼 글자 단위로 끊는다. end 는 문단의 마지막 줄 */
export function wrapText(text: string, font: PDFFont, size: number, width: number): { text: string; end: boolean }[] {
  const out: { text: string; end: boolean }[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const ch of para) {
      if (line && font.widthOfTextAtSize(line + ch, size) > width) {
        // 마침표나 닫는 괄호가 다음 줄 맨 앞에 오지 않게 앞 글자와 함께 넘긴다
        const carry = /[.,)\]」』%]/.test(ch) && line.length > 1 ? line.slice(-1) : "";
        out.push({ text: (carry ? line.slice(0, -1) : line).trimEnd(), end: false });
        line = ch === " " && !carry ? "" : carry + ch;
      } else line += ch;
    }
    out.push({ text: line, end: true });
  }
  return out;
}

export async function letterPdf(l: LetterDraft, sender: LetterSender, seal: Uint8Array): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [koBytes, enBytes] = await Promise.all([asset("letter-body.ttf"), asset("letter-en.ttf")]);
  const ko = await pdf.embedFont(koBytes, { subset: true });
  const en = await pdf.embedFont(enBytes, { subset: true });
  const stamp = await pdf.embedPng(seal);

  // 글꼴에 없는 글자는 빈칸으로 찍힌다. 조용히 틀린 공문이 나가지 않게 막는다
  const has = new Set(ko.getCharacterSet());
  const all = [l.recipient, l.via, l.title, l.body, l.letter_no, ...Object.values(sender)].join("");
  const lost = [...new Set([...all])].filter((c) => c !== "\n" && !has.has(c.codePointAt(0)!));
  if (lost.length) throw new LetterError(`공문 글꼴에 없는 글자가 있습니다: ${lost.join(" ")}`);

  pdf.setTitle(l.title);
  pdf.setAuthor(sender.org);

  /** top 은 줄 상자의 위쪽(mm). 줄 가운데에 글자를 놓는다 */
  const put = (page: PDFPage, s: string, x: number, top: number, size: number, line: number, font = ko, color = INK) =>
    page.drawText(s, { x: x * MM, y: (PAGE.h - top - line / 2) * MM - size * 0.436, size, font, color });
  const mmWidth = (s: string, size: number, font = ko) => font.widthOfTextAtSize(s, size) / MM;
  const rule = (page: PDFPage, top: number) =>
    page.drawRectangle({ x: 24 * MM, y: (PAGE.h - top - 1) * MM, width: 162 * MM, height: 1 * MM, color: INK });
  const newPage = () => pdf.addPage([PAGE.w * MM, PAGE.h * MM]);

  const head = (page: PDFPage) => {
    const w = mmWidth(sender.org, 31);
    put(page, sender.org, (PAGE.w - w) / 2, 35, 31, 13.1);
    const gap = 1 / 96 * 25.4;
    let x = (PAGE.w - mmWidth(sender.org_en, 12, en) - gap * sender.org_en.length) / 2;
    for (const ch of sender.org_en) {
      put(page, ch, x, 49, 12, 6.1, en, rgb(0.11, 0.184, 0.42));
      x += mmWidth(ch, 12, en) + gap;
    }
    const rows: [string, string][] = [["수신자", l.recipient], ["(경유)", l.via], ["제   목", l.title]];
    rows.forEach(([k, v], i) => {
      if (mmWidth(v, BODY.size) > PAGE.width - 15) throw new LetterError(`${k.replace(/\s/g, "")} 칸이 한 줄을 넘습니다. 줄여주세요`);
      put(page, k, PAGE.left, 67 + i * BODY.line, BODY.size, BODY.line);
      put(page, v, PAGE.left + 15, 67 + i * BODY.line, BODY.size, BODY.line);
    });
    rule(page, 92.5);
  };

  const sign = (page: PDFPage) => {
    const w = mmWidth(sender.org, 31);
    const right = (PAGE.w + w) / 2;
    put(page, sender.org, right - w, 205, 31, 13.1);
    page.drawImage(stamp, {
      x: (right + SEAL.out - SEAL.size) * MM, y: (PAGE.h - (205 + 13.1 / 2) - SEAL.size / 2) * MM,
      width: SEAL.size * MM, height: SEAL.size * MM,
    });
    rule(page, 229);
    const small = (s: string, row: number, x = PAGE.left) => put(page, s, x, 231 + row * 5.715, 9, 5.715);
    small(sender.charge, 0);
    small(sender.chair, 0, PAGE.left + PAGE.width - mmWidth(sender.chair, 9));
    const [y, m, d] = l.letter_date.split("-");
    const [org, no] = l.letter_no.split(" ");
    small(`시행   ${org}    ${no}    ${y}. ${m}. ${d}.                  접수`, 2);
    small(sender.address, 3);
    small(sender.phone, 4);
    small(`E-mail  ${sender.email}`, 5);
  };

  const lines = wrapText(l.body, ko, BODY.size, PAGE.width * MM);
  let page = newPage();
  head(page);
  let start = BODY.first;
  for (;;) {
    const room = (end: number) => Math.floor((end - start) / BODY.line);
    const last = lines.length <= room(BODY.signEnd);
    const take = last ? lines.length : Math.min(room(BODY.fullEnd), lines.length - 1);
    lines.splice(0, take).forEach((ln, i) => {
      const top = start + i * BODY.line;
      // 문단 가운데 줄은 띄어쓰기를 벌려 오른쪽 끝을 맞춘다
      const spaces = ln.end ? 0 : ln.text.split(" ").length - 1;
      const pad = spaces ? (PAGE.width - mmWidth(ln.text, BODY.size)) / spaces : 0;
      if (!pad) return put(page, ln.text, PAGE.left, top, BODY.size, BODY.line);
      let x = PAGE.left;
      for (const word of ln.text.split(/(?<= )/)) {
        put(page, word, x, top, BODY.size, BODY.line);
        x += mmWidth(word, BODY.size) + (word.endsWith(" ") ? pad : 0);
      }
    });
    if (last) break;
    page = newPage();
    start = BODY.next;
  }
  sign(page);
  return pdf.save();
}

export class LetterError extends Error {}
