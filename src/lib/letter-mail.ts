import nodemailer from "nodemailer";
import type { HqLetter } from "@/lib/letter";
import { LetterError, type LetterSender } from "@/lib/letter-pdf";

/**
 * 공문 메일 보내기. 서버 전용. 다음 메일(smtp.daum.net)로 보낸다.
 * 아이디와 앱 비밀번호는 Vercel 환경변수에만 있다: LETTER_SMTP_ID, LETTER_SMTP_PASS
 */
export const mailReady = () => !!process.env.LETTER_SMTP_ID && !!process.env.LETTER_SMTP_PASS;

/** 메일이 나가지 않은 것이 분명한 실패인가. 모르면 false (두 번 보내는 것보다 멈추는 편이 낫다) */
export function notSent(e: unknown): boolean {
  if (e instanceof LetterError) return true;
  const { code, command } = (e ?? {}) as { code?: string; command?: string };
  return code === "EAUTH" || code === "EDNS" || code === "EENVELOPE" || command === "CONN" || (command ?? "").startsWith("AUTH");
}

export async function sendLetter(m: {
  l: HqLetter; from: LetterSender; to: string; test: boolean; files: { filename: string; content: Buffer }[];
}): Promise<string> {
  const { l, from } = m;
  const mail = nodemailer.createTransport({
    host: process.env.LETTER_SMTP_HOST ?? "smtp.daum.net", port: Number(process.env.LETTER_SMTP_PORT ?? 465),
    secure: process.env.LETTER_SMTP_HOST === undefined,
    auth: { user: process.env.LETTER_SMTP_ID, pass: process.env.LETTER_SMTP_PASS },
    connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 40_000,
  });
  const text = [
    ...(m.test ? [`[시험 메일입니다. 실제로는 ${l.to_email || "(받는 주소 없음)"} 로 갑니다]`, ""] : []),
    `안녕하십니까. ${from.org}입니다.`,
    `「${l.title}」 공문(${l.letter_no})을 첨부와 같이 보내드리니 확인 부탁드립니다.`,
    "",
    "첨부",
    ...m.files.map((f, i) => `${i + 1}. ${f.filename}`),
    "",
    from.org, from.charge, from.phone,
  ].join("\n");
  try {
    const r = await mail.sendMail({
      from: { name: from.org, address: from.email }, to: m.to, replyTo: from.email,
      subject: `${m.test ? "[시험] " : ""}[${from.org}] ${l.title}`, text, attachments: m.files,
    });
    if (!r.accepted.length) throw new LetterError("받는 쪽 메일 서버가 주소를 거절했습니다");
    return r.messageId;
  } catch (e) {
    if ((e as { code?: string }).code === "EAUTH") throw new LetterError("메일 로그인이 되지 않습니다. 다음 메일의 IMAP/SMTP 설정과 앱 비밀번호를 확인해주세요");
    throw e;
  }
}
