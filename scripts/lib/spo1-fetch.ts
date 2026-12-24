// 부산(spo1.or.kr) 전용 요청 함수
// spo1 은 인증서 체인이 불완전해 기본 검증을 통과하지 못한다. 예외는 이 호스트에만 적용한다.
import https from "node:https";

const HOST = "www.spo1.or.kr";
const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

export interface Spo1Response {
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

export function spo1Fetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string } = {},
  redirectsLeft = 5,
): Promise<Spo1Response> {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.hostname !== HOST) {
    return Promise.reject(new Error(`spo1Fetch 는 https://${HOST} 전용입니다: ${url}`));
  }
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Accept: "*/*", ...init.headers };
    if (init.body !== undefined) headers["Content-Length"] = String(Buffer.byteLength(init.body));
    const req = https.request(
      u,
      { method: init.method ?? "GET", headers, agent, timeout: 60_000 },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) return reject(new Error(`redirect 초과: ${url}`));
          const next = new URL(res.headers.location, u).toString();
          return resolve(spo1Fetch(next, { headers: init.headers }, redirectsLeft - 1));
        }
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("error", reject);
        res.on("end", () => {
          const text = new TextDecoder("utf-8").decode(Buffer.concat(chunks));
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: async () => text,
            json: async () => JSON.parse(text) as unknown,
          });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error(`timeout: ${url}`)));
    req.on("error", reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}
