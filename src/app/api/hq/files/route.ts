import { after, NextResponse } from "next/server";
import { gate } from "@/lib/gate";
import { createAdminClient } from "@/lib/supabase";
import { readFile } from "@/lib/hq-reader";
import {
  FILE_BUCKET, FILE_EXT, FILE_MAX_BYTES, FILE_MAX_COUNT, FILE_STUCK_MS, todayKst, type HqDraft, type HqFile,
} from "@/lib/hq";

/**
 * 상황실 자료함 API. 비밀번호와 저장 방식은 /api/hq 와 같다 (POST { action, password, ... }).
 * 파일은 브라우저가 서명 URL 로 비공개 버킷에 직접 올린다 (서버 본문 상한 4.5MB).
 * AI 분석은 응답을 보낸 뒤(after) 이어서 한다. 화면을 닫아도 계속된다.
 *   list, sign, create, reread, open, accept, drop
 */
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** 하루에 AI 로 읽는 횟수 상한. 실수나 오작동으로 사용료가 불어나는 것을 막는다 */
const DAILY_READS = 60;
const PATH = new RegExp(`^\\d{4}/\\d{10,}-[a-z0-9]{8}\\.(?:${FILE_EXT.join("|")})$`);

type Body = Record<string, unknown> & { action?: string; password?: string };
class BadInput extends Error {}

const idOf = (v: unknown) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new BadInput("번호가 올바르지 않습니다");
  return n;
};
const textOf = (v: unknown, max: number, name: string) => {
  const s = String(v ?? "").trim();
  if (s.length > max) throw new BadInput(`${name}이(가) 너무 깁니다 (${max}자 이하)`);
  return s;
};
const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
const indexes = (v: unknown): Set<number> => new Set(Array.isArray(v) ? v.map(Number) : []);

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  }
  const denied = await gate(req, body.password);
  if (denied) return denied;
  try {
    return NextResponse.json(await run(body));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof BadInput) return NextResponse.json({ error: message }, { status: 400 });
    console.error("[hq/files]", body.action, message);
    return NextResponse.json({ error: `처리하지 못했습니다: ${message}` }, { status: 500 });
  }
}

async function run(b: Body): Promise<unknown> {
  const sb = createAdminClient();

  const load = async (id: number) => {
    const { data, error } = await sb.from("hq_files").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new BadInput("자료를 찾을 수 없습니다. 새로고침해주세요");
    return data;
  };

  const start = async (id: number, from: string, extra: Record<string, unknown> = {}) => {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data: recent, error: cErr } = await sb.from("hq_files").select("tries").gte("started_at", since).limit(1000);
    if (cErr) throw new Error(cErr.message);
    if (recent.reduce((n, r) => n + r.tries, 0) >= DAILY_READS) {
      throw new BadInput(`하루에 읽을 수 있는 횟수(${DAILY_READS}번)를 다 썼습니다. 자료는 보관했으니 내일 다시 읽기를 눌러주세요`);
    }
    const row = await load(id);
    const { data, error } = await sb.from("hq_files")
      .update({ ...extra, status: "읽는 중", error: null, tries: row.tries + 1, started_at: new Date().toISOString() })
      .eq("id", id).eq("status", from).select("id");
    if (error) throw new Error(error.message);
    if (!data.length) throw new BadInput("이미 읽고 있거나 처리한 자료입니다. 새로고침해주세요");
    after(() => readFile(sb, id));
  };

  switch (b.action) {
    case "list": {
      const cols = "id, created_at, memo, names, status, error, correction, result, started_at, handled_at, case_id";
      const [open, done] = await Promise.all([
        sb.from("hq_files").select(cols).not("status", "in", "(넣음,버림)").order("id", { ascending: false }).limit(200),
        sb.from("hq_files").select(cols).eq("status", "넣음").order("id", { ascending: false }).limit(100),
      ]);
      if (open.error) throw new Error(open.error.message);
      if (done.error) throw new Error(done.error.message);
      return { open: open.data as HqFile[], done: done.data as HqFile[] };
    }

    case "sign": {
      const name = textOf(b.name, 300, "파일 이름");
      const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
      if (!(FILE_EXT as readonly string[]).includes(ext)) {
        throw new BadInput(ext === "doc" || ext === "xls"
          ? "옛날 워드·엑셀 파일(.doc, .xls)은 읽지 못합니다. PDF로 저장해 올려주세요"
          : "PDF, 사진, 한글, 워드(docx), 엑셀(xlsx), 텍스트 파일만 올릴 수 있습니다");
      }
      const size = Number(b.size);
      if (!(size > 0)) throw new BadInput("빈 파일입니다");
      if (size > FILE_MAX_BYTES) throw new BadInput("파일이 너무 큽니다 (30MB까지)");
      const rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => (n % 36).toString(36)).join("");
      const now = new Date();
      const { data, error } = await sb.storage.from(FILE_BUCKET).createSignedUploadUrl(`${now.getUTCFullYear()}/${now.getTime()}-${rand}.${ext}`);
      if (error || !data) throw new Error(`업로드 준비 실패: ${error?.message ?? ""}`);
      return { path: data.path, token: data.token };
    }

    case "create": {
      const memo = textOf(b.memo, 20_000, "메모");
      const paths = listOf(b.paths);
      const names = listOf(b.names).map((n) => n.replace(/[\u0000-\u001f\\/]/g, " ").trim().slice(0, 200) || "이름 없음");
      const hashes = listOf(b.hashes).filter((h) => /^[0-9a-f]{64}$/.test(h));
      if (!paths.length && memo.length < 5) throw new BadInput("파일을 고르거나 들은 내용을 적어주세요");
      if (paths.length !== names.length || paths.length > FILE_MAX_COUNT || paths.some((p) => !PATH.test(p))) {
        throw new BadInput(`파일 목록이 올바르지 않습니다 (한 번에 ${FILE_MAX_COUNT}장까지)`);
      }
      let bytes = 0;
      for (const p of paths) {
        const { data, error } = await sb.storage.from(FILE_BUCKET).info(p);
        if (error || !data) throw new BadInput("올라가지 않은 파일이 있습니다. 다시 올려주세요");
        bytes += data.size ?? 0;
      }
      if (bytes > FILE_MAX_BYTES) throw new BadInput("묶은 파일의 크기 합이 30MB를 넘습니다. 나눠서 올려주세요");
      if (hashes.length) {
        const { data, error } = await sb.from("hq_files").select("id").overlaps("hashes", hashes).neq("status", "버림").limit(1);
        if (error) throw new Error(error.message);
        if (data.length) throw new BadInput(`같은 파일이 이미 자료함에 있습니다 (자료 ${data[0].id}번)`);
      }
      const { data, error } = await sb.from("hq_files").insert({ memo: memo || null, paths, names, hashes, bytes }).select("id").single();
      if (error) throw new Error(error.message);
      await start(data.id, "대기");
      return { ok: true, id: data.id };
    }

    case "reread": {
      const f = await load(idOf(b.id));
      if (["넣음", "버림"].includes(f.status)) throw new BadInput("이미 처리한 자료입니다");
      if (f.status === "읽는 중" && Date.now() - Date.parse(f.started_at) < FILE_STUCK_MS) throw new BadInput("아직 읽는 중입니다");
      await start(f.id, f.status, { correction: textOf(b.correction, 2000, "고칠 점") || null });
      return { ok: true };
    }

    case "open": {
      const f = await load(idOf(b.id));
      if (!f.paths.length) return { files: [], memo: f.memo };
      const { data, error } = await sb.storage.from(FILE_BUCKET).createSignedUrls(f.paths, 600);
      if (error) throw new Error(error.message);
      return { files: data.map((d, i) => ({ name: f.names[i], url: d.signedUrl })), memo: f.memo };
    }

    case "accept": {
      const f = await load(idOf(b.id));
      const draft = f.result as HqDraft | null;
      if (f.status !== "초안" || !draft) throw new BadInput("초안이 없거나 이미 처리한 자료입니다. 새로고침해주세요");
      const useNew = b.new_case === true;
      if (useNew && !draft.new_case) throw new BadInput("새 사건 제안이 없습니다. 사건을 골라주세요");
      let caseId = useNew ? 0 : idOf(b.case_id);
      const pickE = indexes(b.events), pickO = indexes(b.options);
      const forecast = b.forecast === true && draft.forecast && draft.forecast.judge_on > todayKst() ? draft.forecast : null;

      // 먼저 '넣음'으로 바꿔 두 번 들어가는 것을 막는다. 뒤에서 실패하면 되돌린다.
      const { data: claimed, error: claimErr } = await sb.from("hq_files")
        .update({ status: "넣음", handled_at: new Date().toISOString() }).eq("id", f.id).eq("status", "초안").select("id");
      if (claimErr) throw new Error(claimErr.message);
      if (!claimed.length) throw new BadInput("이미 처리한 자료입니다. 새로고침해주세요");
      let written = false;
      try {
        if (useNew && f.case_id) caseId = f.case_id; // 앞서 만들다 멈춘 사건이 있으면 다시 쓴다
        else if (useNew) {
          const n = draft.new_case!;
          const { data, error } = await sb.from("hq_cases")
            .insert({ title: n.title, orgs: [n.org], goal: n.goal || null, summary: n.summary || null }).select("id").single();
          if (error) throw new Error(error.message);
          caseId = data.id;
          const { error: linkError } = await sb.from("hq_files").update({ case_id: caseId }).eq("id", f.id);
          if (linkError) throw new Error(linkError.message);
        }
        const source = `자료함 ${f.id}번 「${draft.title}」`;
        const events = draft.events.filter((_, i) => pickE.has(i)).map((e) => ({
          case_id: caseId, org: e.org, dept: e.dept || null, kind: e.kind, happened_on: e.happened_on || null, due_on: e.due_on || null,
          label: e.label, body: e.body, verified: f.paths.length ? "한쪽 진술" : "미확인",
          source_text: `${source}${e.where ? `, ${e.where}` : ""}`.slice(0, 500), file_id: f.id,
        }));
        if (events.length) {
          const { error } = await sb.from("hq_events").insert(events);
          if (error) throw new Error(error.message);
          written = true;
        }
        const options = draft.options.filter((_, i) => pickO.has(i)).map((o) => ({
          case_id: caseId, tier: o.tier, todo: o.todo, stop_when: o.stop_when,
          gain: o.gain || null, cost: o.cost || null, reaction: o.reaction || null,
        }));
        if (options.length) {
          const { error } = await sb.from("hq_options").insert(options);
          if (error) throw new Error(`기록은 넣었지만 대응안을 넣지 못했습니다: ${error.message}`);
          written = true;
        }
        if (forecast) {
          const { error } = await sb.from("hq_forecasts").insert({ case_id: caseId, ...forecast });
          if (error) throw new Error(`기록은 넣었지만 예측을 넣지 못했습니다: ${error.message}`);
        }
        const { error } = await sb.from("hq_files").update({ case_id: caseId }).eq("id", f.id);
        if (error) throw new Error(`기록은 넣었지만 사건 연결을 저장하지 못했습니다: ${error.message}`);
      } catch (e) {
        if (!written) await sb.from("hq_files").update({ status: "초안", handled_at: null }).eq("id", f.id);
        throw e;
      }
      return { ok: true, case_id: caseId };
    }

    case "drop": {
      const f = await load(idOf(b.id));
      if (["넣음", "버림"].includes(f.status)) throw new BadInput("이미 처리한 자료입니다");
      const { error } = await sb.from("hq_files").update({ status: "버림", handled_at: new Date().toISOString() }).eq("id", f.id);
      if (error) throw new Error(error.message);
      return { ok: true };
    }

    default:
      throw new BadInput("알 수 없는 요청입니다");
  }
}
