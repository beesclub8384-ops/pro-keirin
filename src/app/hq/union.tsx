"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { HqDuesCheck, HqDuesCount, HqPayout, HqUnionData } from "@/lib/hq";

/** 상황실 「조합」 탭: 조합원 수, 조합이 내보낸 돈(낙차위로금·경조사), 회비 표 요약 */

const won = (n: number) => `${n.toLocaleString("ko-KR")}원`;
const day = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${y}.${Number(m)}.${Number(d)}`;
};
const GRADES = ["SS", "S1", "S2", "S3", "A1", "A2", "A3", "B1", "B2", "B3", "등급 없음"];
const STATUS_ORDER = ["냄", "자동공제", "완납", "면제", "미가입", "0원", "빈칸", "기타"];

function what(p: HqPayout): string {
  if (p.purpose === "낙차위로금") return "낙차위로금";
  return ["경조사", p.occasion, p.item].filter(Boolean).join(" · ");
}

function Payouts({ payouts }: { payouts: HqPayout[] }) {
  const [showAll, setShowAll] = useState(false);
  const sorted = [...payouts].sort((a, b) => b.paid_on.localeCompare(a.paid_on) || b.id - a.id);
  const total = (purpose: string) => payouts.filter((p) => p.purpose === purpose).reduce((sum, p) => sum + p.amount, 0);
  const count = (purpose: string) => payouts.filter((p) => p.purpose === purpose).length;
  const range = sorted.length ? `${day(sorted[sorted.length - 1].paid_on)}~${day(sorted[0].paid_on)}` : "";
  const outside = payouts.filter((p) => p.payee_kind !== "조합원").length;
  const list = showAll ? sorted : sorted.slice(0, 10);
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">조합이 내보낸 돈</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {payouts.length === 0 ? <p className="text-sm text-muted-foreground">아직 적은 것이 없습니다.</p> : (
          <>
            <p className="text-base break-keep">
              낙차위로금 {count("낙차위로금")}건 {won(total("낙차위로금"))}, 경조사 {count("경조사")}건 {won(total("경조사"))}
            </p>
            <p className="text-sm text-muted-foreground break-keep">
              {range}. 회계 장부에서 가져온 것입니다. 이 기간 밖의 지급은 들어 있지 않습니다.
              {outside > 0 && ` 경조사 가운데 ${outside}건은 조합원이 아닌 곳에 나갔습니다.`}
            </p>
            <ul className="divide-y rounded-md border">
              {list.map((p) => (
                <li key={p.id} className="px-3 py-2">
                  <p className="text-base break-keep">{p.payee} · {won(p.amount)}</p>
                  <p className="text-sm text-muted-foreground break-keep">
                    {day(p.paid_on)} · {what(p)} · {p.via === "대납" ? "먼저 내고 정산" : "통장에서 바로"}
                    {p.payee_kind !== "조합원" && ` · ${p.payee_kind}`}
                  </p>
                </li>
              ))}
            </ul>
            {sorted.length > 10 && (
              <button type="button" className="text-base underline" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "최근 10건만 보기" : `모두 보기 (${sorted.length}건)`}
              </button>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Dues({ data }: { data: HqUnionData }) {
  const imp = data.duesImport;
  const years = [...new Set(data.dues.map((d) => d.year))].sort((a, b) => b - a);
  const line = (rows: HqDuesCount[]) =>
    STATUS_ORDER.map((s) => rows.find((r) => r.status === s)).filter((r): r is HqDuesCount => !!r)
      .map((r) => `${r.status} ${r.n.toLocaleString("ko-KR")}칸${r.status === "냄" ? `(${won(r.total)})` : ""}`).join(", ");
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">회비</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {!imp ? (
          <p className="text-base break-keep">
            아직 회비 장부를 가져오지 않았습니다. 「자료함」 탭에 회비 장부 엑셀을 올리면 여기에 채워집니다.
            회비 장부는 AI 에게 보내지 않고 사이트가 직접 읽습니다.
          </p>
        ) : (
          <>
            <p className="text-base break-keep">
              조합원 {imp.members ?? 0}명, {(imp.n_rows ?? 0).toLocaleString("ko-KR")}칸. 선수 번호와 이어진 사람 {imp.matched_members ?? 0}명
            </p>
            <p className="text-sm text-muted-foreground break-keep">
              {day(imp.imported_at)}에 「{imp.file_name ?? "이름 없는 파일"}」에서 가져왔습니다. 장부를 다시 올리면 통째로 바뀝니다.
            </p>
            <p className="text-sm text-muted-foreground break-keep">
              칸에 적힌 것을 그대로 나눠 센 것입니다. 「빈칸」과 「0원」이 안 낸 것인지는 여기서 판단하지 않습니다.
            </p>
            <ul className="divide-y rounded-md border">
              {years.map((y) => (
                <li key={y} className="space-y-1 px-3 py-2">
                  <p className="text-base font-medium">{y}년</p>
                  {["월회비", "보험금"].map((kind) => {
                    const rows = data.dues.filter((d) => d.year === y && d.kind === kind);
                    return rows.length === 0 ? null : <p key={kind} className="text-sm break-keep"><b>{kind}</b>: {line(rows)}</p>;
                  })}
                </li>
              ))}
            </ul>
            {imp.warnings.length > 0 && (
              <div className="text-sm text-muted-foreground break-keep">
                <p className="font-medium">가져올 때 걸린 점</p>
                <ul className="list-disc pl-5">{imp.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** 3사가 보낸 조합비가 탄 조합원 수와 맞는지. 안 맞는 까닭은 여기서 판단하지 않는다 */
function DuesCheck({ data }: { data: HqUnionData }) {
  const rows = data.duesCheck;
  const isOdd = (r: HqDuesCheck) => /적음|많음|다름/.test(r.state);
  const odd = rows.filter(isOdd).sort((a, b) => b.start_on.localeCompare(a.start_on));
  const count = (org: string, test: (r: HqDuesCheck) => boolean) => rows.filter((r) => r.org === org && test(r)).length;
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">3사가 보낸 조합비 맞춰 보기</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-base font-medium break-keep">
          {data.bankUntil ? `통장은 ${day(data.bankUntil)}까지 있습니다.` : "아직 통장을 읽지 않았습니다."}
        </p>
        <ul className="divide-y rounded-md border">
          {["광명", "창원", "부산"].map((org) => (
            <li key={org} className="px-3 py-2 text-base break-keep">
              <b>{org}</b>: 맞음 {count(org, (r) => r.state === "맞음")}, 다름 {count(org, isOdd)}, 통장 기다림 {count(org, (r) => r.state.endsWith("통장 기다림") && !isOdd(r))}
            </li>
          ))}
        </ul>
        {odd.length > 0 && (
          <details>
            <summary className="cursor-pointer text-base underline">다른 회차 보기 ({odd.length}개)</summary>
            <ul className="mt-2 divide-y rounded-md border">
              {odd.map((r) => (
                <li key={`${r.org}-${r.year}-${r.round}`} className="px-3 py-2">
                  <p className="text-base break-keep">{r.org} {r.year}년 {r.round}회차 · {r.state}</p>
                  <p className="text-sm text-muted-foreground break-keep">
                    {day(r.start_on)} 시작 · 탄 조합원 {r.riders}명 · 명단 {r.listed_n === null ? "없음" : `${r.listed_n}명`} · 통장 {r.bank_n === null ? "아직" : `${r.bank_n}명분`}
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
        <p className="text-sm text-muted-foreground break-keep">
          한 명분은 6만원입니다. 지금 조합원 명단으로 세므로, 그 회차 뒤에 가입한 사람이 있으면 실제보다 많이 셉니다. 다르다고 해서 누가 안 냈다는 뜻은 아닙니다.
        </p>
      </CardContent>
    </Card>
  );
}

export function Union({ password }: { password: string }) {
  const [data, setData] = useState<HqUnionData | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    fetch("/api/hq", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "union", password }) })
      .then(async (res) => {
        const json = await res.json().catch(() => null);
        if (!res.ok) throw new Error(json?.error ?? `요청 실패 (${res.status})`);
        if (alive) setData(json as HqUnionData);
      })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [password]);

  if (error) return <p role="alert" className="text-sm font-medium text-destructive">조합 자료를 불러오지 못했습니다: {error}</p>;
  if (!data) return <p className="text-sm text-muted-foreground">조합 자료를 불러오는 중...</p>;

  const grades = GRADES.filter((g) => data.members.byGrade[g]).map((g) => `${g} ${data.members.byGrade[g]}명`).join(", ");
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle className="text-base">조합원</CardTitle></CardHeader>
        <CardContent className="space-y-1">
          <p className="text-base">{data.members.total}명</p>
          {grades && <p className="text-sm text-muted-foreground break-keep">{grades}</p>}
          <p className="text-sm text-muted-foreground break-keep">사이트의 노조 소속 표에서 우리 조합으로 적힌 선수입니다.</p>
        </CardContent>
      </Card>
      <DuesCheck data={data} />
      <Payouts payouts={data.payouts} />
      <Dues data={data} />
    </div>
  );
}
