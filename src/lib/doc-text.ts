import { inflateRawSync } from "node:zlib";

/**
 * 한글(hwp·hwpx), 워드(docx), 엑셀(xlsx), 텍스트 파일에서 글자만 뽑는다. 서버 전용.
 * PDF 와 사진은 AI 가 직접 읽으므로 여기로 오지 않는다.
 * 읽지 못하면 빈 글을 돌려주지 않고 DocError 를 던진다 (무음 실패 방지).
 */
export class DocError extends Error {}

/** 압축 폭탄 방지: 항목 하나를 풀었을 때의 상한 */
const MAX_INFLATE = 60 * 1024 * 1024;

const decodeXml = (s: string) =>
  s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

// ---------- zip (hwpx, docx, xlsx) ----------
export function unzip(buf: Buffer): Map<string, () => Buffer> {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new DocError("파일이 깨졌거나 암호가 걸려 있습니다");
  const files = new Map<string, () => Buffer>();
  let p = buf.readUInt32LE(end + 16);
  for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new DocError("파일이 깨졌습니다");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const at = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    files.set(name, () => {
      if (flags & 1) throw new DocError("암호가 걸린 파일입니다. 암호를 풀어 다시 올려주세요");
      const from = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
      const raw = buf.subarray(from, from + size);
      return method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: MAX_INFLATE });
    });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return files;
}

/** 문단은 줄바꿈, 표 칸은 탭으로 바꾸고 태그를 지운다 */
function xmlText(xml: string, para: RegExp, cell: RegExp, run: RegExp): string {
  const marked = xml.replace(cell, "\u0001").replace(para, "\u0002");
  return [...marked.matchAll(new RegExp(`${run.source}|\u0001|\u0002`, "g"))]
    .map((m) => (m[0] === "\u0001" ? "\t" : m[0] === "\u0002" ? "\n" : decodeXml((m[1] ?? "").replace(/<[^>]+>/g, ""))))
    .join("");
}

function hwpxText(buf: Buffer): string {
  const z = unzip(buf);
  const names = [...z.keys()].filter((n) => /^Contents\/section\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  return names.map((n) => xmlText(z.get(n)!().toString("utf8"), /<\/hp:p>/g, /<\/hp:tc>/g, /<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>/)).join("\n");
}

function docxText(buf: Buffer): string {
  const doc = unzip(buf).get("word/document.xml");
  if (!doc) throw new DocError("워드 파일의 본문을 찾지 못했습니다");
  return xmlText(doc().toString("utf8"), /<\/w:p>/g, /<\/w:tc>/g, /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/);
}

async function xlsxText(buf: Buffer): Promise<string> {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const out: string[] = [];
  wb.eachSheet((ws) => {
    out.push(`[시트: ${ws.name}]`);
    ws.eachRow((row) => {
      const cells: string[] = [];
      row.eachCell({ includeEmpty: true }, (c) => {
        const v = c.isMerged && c.master.address !== c.address ? "" : c.value instanceof Date ? c.value.toISOString().slice(0, 10) : c.text;
        cells.push(String(v ?? "").replace(/\s+/g, " "));
      });
      if (cells.some(Boolean)) out.push(`${row.number}행\t${cells.join("\t")}`);
    });
  });
  return out.join("\n");
}

// ---------- 한글 5.0 (hwp): OLE 복합 문서 ----------
export function readOle(buf: Buffer): Map<string, Buffer> {
  if (buf.length < 512 || buf.readUInt32BE(0) !== 0xd0cf11e0) throw new DocError("한글 파일 형식이 아닙니다");
  const ss = 1 << buf.readUInt16LE(30);
  const ms = 1 << buf.readUInt16LE(32);
  const cutoff = buf.readUInt32LE(56);
  const sector = (n: number) => buf.subarray((n + 1) * ss, (n + 2) * ss);
  const END = 0xfffffffa; // 이 이상은 특수 표시
  const difat: number[] = [];
  for (let i = 0; i < 109; i++) difat.push(buf.readUInt32LE(76 + i * 4));
  for (let s = buf.readUInt32LE(68), guard = 0; s < END && guard < 10000; guard++) {
    const d = sector(s);
    for (let i = 0; i < ss / 4 - 1; i++) difat.push(d.readUInt32LE(i * 4));
    s = d.readUInt32LE(ss - 4);
  }
  const fat = Buffer.concat(difat.filter((n) => n < END).map(sector));
  const chain = (start: number, table: Buffer, get: (n: number) => Buffer) => {
    const parts: Buffer[] = [];
    const max = table.length / 4;
    for (let s = start; s < END; s = table.readUInt32LE(s * 4)) {
      if (s >= max || parts.length > max) throw new DocError("한글 파일이 깨졌습니다");
      parts.push(get(s));
    }
    return Buffer.concat(parts);
  };
  const dir = chain(buf.readUInt32LE(48), fat, sector);
  const miniFat = chain(buf.readUInt32LE(60), fat, sector);
  const at = (i: number) => dir.subarray(i * 128, i * 128 + 128);
  const mini = chain(at(0).readUInt32LE(116), fat, sector);
  const files = new Map<string, Buffer>();
  const seen = new Set<number>();
  const walk = (i: number, prefix: string) => {
    const stack = [i];
    while (stack.length) {
      const n = stack.pop()!;
      if (n >= dir.length / 128 || seen.has(n)) continue;
      seen.add(n);
      const e = at(n);
      const name = prefix + e.toString("utf16le", 0, Math.max(0, e.readUInt16LE(64) - 2));
      stack.push(e.readUInt32LE(68), e.readUInt32LE(72));
      if (e[66] === 1) walk(e.readUInt32LE(76), `${name}/`);
      if (e[66] === 2) {
        const size = e.readUInt32LE(120);
        const start = e.readUInt32LE(116);
        const data = size === 0 ? Buffer.alloc(0)
          : size < cutoff ? chain(start, miniFat, (s) => mini.subarray(s * ms, (s + 1) * ms)) : chain(start, fat, sector);
        files.set(name, data.subarray(0, size));
      }
    }
  };
  walk(at(0).readUInt32LE(76), "");
  return files;
}

/** 본문 구역에서 문단 글자(PARA_TEXT, 태그 67)만 모은다 */
export function hwpSectionText(sec: Buffer): string {
  const out: string[] = [];
  for (let p = 0; p + 4 <= sec.length; ) {
    const h = sec.readUInt32LE(p);
    p += 4;
    let size = h >>> 20;
    if (size === 0xfff) { size = sec.readUInt32LE(p); p += 4; }
    if ((h & 0x3ff) === 67) {
      let line = "";
      for (let q = p; q + 1 < p + size && q + 1 < sec.length; q += 2) {
        const c = sec.readUInt16LE(q);
        if (c >= 32) line += String.fromCharCode(c);
        else if (c === 10) line += "\n";
        else if (c === 30 || c === 31) line += " ";
        else if (c === 24) line += "-";
        else if (c !== 0 && c !== 13 && c < 24) { // 표·그림·탭 같은 조작 문자는 8글자를 차지한다
          if (c === 9) line += "\t";
          q += 14;
        }
      }
      out.push(line);
    }
    p += size;
  }
  return out.join("\n");
}

function hwpText(buf: Buffer): string {
  const f = readOle(buf);
  const flags = f.get("FileHeader")?.readUInt32LE(36);
  if (flags === undefined) throw new DocError("한글 5.0 이상 파일만 읽을 수 있습니다. PDF로 저장해 올려주세요");
  if (flags & 2) throw new DocError("암호가 걸린 한글 파일입니다. 암호를 풀거나 PDF로 저장해 올려주세요");
  if (flags & 4) throw new DocError("배포용으로 잠긴 한글 파일입니다. PDF로 저장해 올려주세요");
  return [...f.keys()].filter((n) => /^BodyText\/Section\d+$/.test(n))
    .sort((a, b) => Number(a.match(/\d+$/)![0]) - Number(b.match(/\d+$/)![0]))
    .map((n) => hwpSectionText(flags & 1 ? inflateRawSync(f.get(n)!, { maxOutputLength: MAX_INFLATE }) : f.get(n)!))
    .join("\n");
}

export async function docText(buf: Buffer, ext: string): Promise<string> {
  let text: string;
  try {
    if (ext === "hwp") text = hwpText(buf);
    else if (ext === "hwpx") text = hwpxText(buf);
    else if (ext === "docx") text = docxText(buf);
    else if (ext === "xlsx") text = await xlsxText(buf);
    else {
      text = new TextDecoder("utf-8").decode(buf);
      if (text.includes("\ufffd")) text = new TextDecoder("euc-kr").decode(buf);
    }
  } catch (e) {
    if (e instanceof DocError) throw e;
    throw new DocError("파일을 열지 못했습니다. PDF로 저장해 다시 올려주세요");
  }
  text = text.replace(/\u0000/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.replace(/\s/g, "").length < 10) {
    throw new DocError("글자를 찾지 못했습니다. 그림으로만 된 문서일 수 있습니다. PDF나 사진으로 올려주세요");
  }
  return text;
}
