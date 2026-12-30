"use client";

import { useEffect, useMemo, useState } from "react";
import { LockKeyhole, RefreshCw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/**
 * 노조 분석 화면 (/union-stats)
 *
 * - /records 와 같은 방식이다. 비밀번호는 React state 로만 들고 있고
 *   localStorage/쿠키에 저장하지 않는다. 새로고침하면 다시 입력해야 한다.
 * - union_affiliation 은 anon 키로 읽을 수 없다(RLS 정책 0개). 모든 데이터는
 *   /api/union-stats(service role) 응답으로만 받는다.
 *
 * ⚠️ 저장소가 public 이다. 선수 실명·명단을 이 파일에 절대 쓰지 말 것.
 *    숫자(메모의 "미부여 8명" 등)도 하드코딩하지 않고 API 값으로 그린다.
 */

const API = "/api/union-stats";

/** route.ts UNION_LABELS 와 동일 */
const UNION_LABELS = ["1노조", "2노조", "3노조", "미가입"] as const;
type UnionLabel = (typeof UNION_LABELS)[number];
type Camp = "1" | "2";

/** 필터용 등급 — 낮은 등급부터 (프로젝트 원칙: 선발 → 우수 → 특선) */
const GRADE_FILTER = ["B3", "B2", "B1", "A3", "A2", "A1", "S3", "S2", "S1", "SS"];

/** 탭② 구성 표의 고정 행 순서 (지시서 순서). 여기 없는 구성은 "기타" 로 따로 보인다 */
const SEVEN_ORDER = ["4:3", "3:4", "7:0", "0:7", "5:2", "2:5"];

/** 참고 계산 기본값 — 2027 우수 경주 수 가정 */
const DEFAULT_ASSUMED_RACES = 995;

/** 권역 이름이 흐려 추정한 것 (출처 캡처 기준) */
const ESTIMATED_BRANCHES = new Set(["강남신사"]);

const NOTICE =
  "노조 분류는 2026.12.14 사무국 확정 기준. 지난 경주에도 그대로 적용하고, 2026.12.30 이후의 가입·탈퇴는 바뀐 날부터 반영함.";

// ------------------------------------------------------------------ 응답 타입

interface CountCell {
  total: number;
  union: Record<UnionLabel, number>;
  camp: Record<Camp, number>;
}

interface SummaryResponse {
  count: number;
  gradedCount: number;
  rows: { label: string; kind: "grade" | "subtotal" | "total"; cell: CountCell }[];
  ungraded: CountCell;
  estimate: CountCell;
  anomalies: { unknownGrade: number; badUnion: number; badCamp: number };
}

interface Composition {
  key: string;
  c1: number;
  c2: number;
  unknown: number;
  size: number;
  races: number;
}

interface FormationResponse {
  year: number;
  venue: string;
  raceType: string;
  availableYears: number[];
  raceCount: number;
  noPageRaces: number;
  dateFrom: string | null;
  dateTo: string | null;
  compositions: Composition[];
  seats: {
    all: { c2: number; known: number };
    excludingUnanimous: { c2: number; known: number };
  };
  unknownSeats: number;
  unanimous: { date: string; round: number; day: number; raceNo: number; key: string }[];
}

interface RacerRow {
  racer_id: string;
  name: string | null;
  grade_prev: string | null;
  grade_2027h1: string | null;
  union_label: string | null;
  camp: string | null;
  union1_branch: string | null;
  is_estimate: boolean | null;
  source: string | null;
  note: string | null;
}

// ------------------------------------------------------------------ 유틸

function pct(n: number, d: number, digits = 1): string {
  if (!d) return "-";
  return `${((n / d) * 100).toFixed(digits)}%`;
}

function fmt(n: number): string {
  return n.toLocaleString("ko-KR");
}

/** 2026-02-13 → 2.13 */
function shortDate(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${Number(m)}.${Number(d)}`;
}

/** 같은 달이면 2.13~15, 달이 다르면 2.27~3.1 */
function rangeLabel(from: string, to: string): string {
  if (from === to) return shortDate(from);
  const [fm] = shortDate(from).split(".");
  const [tm, td] = shortDate(to).split(".");
  return fm === tm ? `${shortDate(from)}~${td}` : `${shortDate(from)}~${shortDate(to)}`;
}

/** 2026-02-13 → 2026.2.13 */
function fullDate(iso: string | null): string {
  if (!iso) return "-";
  const [y, m, d] = iso.split("-");
  return `${y}.${Number(m)}.${Number(d)}`;
}

async function postApi<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      res.status === 401
        ? "비밀번호가 틀렸습니다"
        : (json?.error ?? `요청 실패 (${res.status})`),
    );
  }
  return json as T;
}

// ------------------------------------------------------------------ 화면

export default function UnionStatsPage() {
  // --- 인증 ---
  const [passwordInput, setPasswordInput] = useState("");
  const [password, setPassword] = useState<string | null>(null);
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);

  // --- 탭①③④ 데이터 ---
  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [racerList, setRacerList] = useState<RacerRow[] | null>(null);
  const [baseLoading, setBaseLoading] = useState(false);
  const [baseError, setBaseError] = useState("");

  // --- 탭② 데이터 (연도별로 한 번만 받는다) ---
  const [tab, setTab] = useState("grade");
  const [year, setYear] = useState(2026);
  const [formationByYear, setFormationByYear] = useState<
    Record<number, FormationResponse>
  >({});
  const [formationLoading, setFormationLoading] = useState(false);
  const [formationError, setFormationError] = useState("");

  async function loadBase(pw: string) {
    setBaseLoading(true);
    setBaseError("");
    try {
      const [s, r] = await Promise.all([
        postApi<SummaryResponse>({ action: "summary", password: pw }),
        postApi<{ count: number; racers: RacerRow[] }>({
          action: "racers",
          password: pw,
        }),
      ]);
      setSummary(s);
      setRacerList(r.racers);
    } catch (e) {
      setBaseError(e instanceof Error ? e.message : String(e));
    } finally {
      setBaseLoading(false);
    }
  }

  async function loadFormation(pw: string, y: number, force = false) {
    if (!force && formationByYear[y]) return;
    setFormationLoading(true);
    setFormationError("");
    try {
      const f = await postApi<FormationResponse>({
        action: "formation",
        password: pw,
        year: y,
      });
      setFormationByYear((prev) => ({ ...prev, [y]: f }));
    } catch (e) {
      setFormationError(e instanceof Error ? e.message : String(e));
    } finally {
      setFormationLoading(false);
    }
  }

  // 탭②를 열거나 연도를 바꾸면 그 연도를 받는다
  useEffect(() => {
    if (password && tab === "formation") void loadFormation(password, year);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [password, tab, year]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordInput) {
      setAuthError("비밀번호를 입력해주세요");
      return;
    }
    setAuthLoading(true);
    setAuthError("");
    try {
      await postApi({ action: "auth", password: passwordInput });
      const pw = passwordInput;
      setPassword(pw);
      setPasswordInput("");
      // password state 는 아직 갱신 전이므로 값을 직접 넘긴다
      await loadBase(pw);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "서버에 연결하지 못했습니다");
    } finally {
      setAuthLoading(false);
    }
  }

  // ---------------------------------------------------------------- 비밀번호 화면
  if (!password) {
    return (
      <main className="mx-auto flex min-h-[70vh] w-full max-w-md items-center justify-center p-4">
        <Card className="w-full">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <LockKeyhole className="size-5" />
              노조 분석
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              비밀번호를 입력하면 분석 화면이 열립니다.
            </p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleLogin} className="flex flex-col gap-4">
              <Input
                type="password"
                autoComplete="current-password"
                placeholder="비밀번호"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                className="h-12 text-base"
                autoFocus
              />
              {authError && (
                <p className="text-sm font-medium text-destructive">{authError}</p>
              )}
              <Button
                type="submit"
                size="lg"
                className="h-12 w-full text-base"
                disabled={authLoading}
              >
                {authLoading ? "확인 중..." : "들어가기"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </main>
    );
  }

  // ---------------------------------------------------------------- 분석 화면
  const formationData = formationByYear[year] ?? null;

  return (
    <main className="mx-auto w-full max-w-5xl space-y-4 p-4 pb-16">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-bold">노조 분석</h1>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void loadBase(password);
            if (tab === "formation") void loadFormation(password, year, true);
          }}
          disabled={baseLoading || formationLoading}
          aria-label="새로고침"
        >
          <RefreshCw
            className={`size-4 ${baseLoading || formationLoading ? "animate-spin" : ""}`}
          />
          <span className="hidden sm:inline">새로고침</span>
        </Button>
      </div>

      <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
        {NOTICE}
      </p>

      {baseError && <ErrorLine message={baseError} />}

      <Tabs value={tab} onValueChange={setTab}>
        <div className="overflow-x-auto">
          <TabsList>
            <TabsTrigger value="grade">등급별 비율</TabsTrigger>
            <TabsTrigger value="formation">광명 우수 편성</TabsTrigger>
            <TabsTrigger value="racers">선수별 분류</TabsTrigger>
            <TabsTrigger value="branch">1노조 권역</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="grade" className="space-y-4">
          {summary ? <GradeTab summary={summary} /> : <Loading busy={baseLoading} />}
        </TabsContent>

        <TabsContent value="formation" className="space-y-4">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">연도</span>
            <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
              <SelectTrigger className="h-10 w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(formationData?.availableYears ??
                  Object.values(formationByYear)[0]?.availableYears ?? [year]
                ).map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y}년
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {formationError && <ErrorLine message={formationError} />}
          {formationData ? (
            <FormationTab data={formationData} summary={summary} />
          ) : (
            <Loading busy={formationLoading} />
          )}
        </TabsContent>

        <TabsContent value="racers" className="space-y-4">
          {racerList ? <RacersTab racers={racerList} /> : <Loading busy={baseLoading} />}
        </TabsContent>

        <TabsContent value="branch" className="space-y-4">
          {racerList ? <BranchTab racers={racerList} /> : <Loading busy={baseLoading} />}
        </TabsContent>
      </Tabs>
    </main>
  );
}

// ------------------------------------------------------------------ 공용 조각

function ErrorLine({ message }: { message: string }) {
  return (
    <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm font-medium text-destructive">
      {message}
    </p>
  );
}

function Loading({ busy }: { busy: boolean }) {
  return (
    <p className="py-8 text-center text-sm text-muted-foreground">
      {busy ? "불러오는 중..." : "데이터가 없습니다"}
    </p>
  );
}

function rowClass(kind: "grade" | "subtotal" | "total"): string {
  if (kind === "total") return "bg-muted font-bold";
  if (kind === "subtotal") return "bg-muted/50 font-semibold";
  return "";
}

// ------------------------------------------------------------------ 탭①

function GradeTab({ summary }: { summary: SummaryResponse }) {
  const { anomalies, ungraded, estimate } = summary;
  const hasAnomaly =
    anomalies.unknownGrade + anomalies.badUnion + anomalies.badCamp > 0;

  return (
    <>
      <p className="text-sm text-muted-foreground">
        전체 {fmt(summary.count)}명 중 2027 상반기 등급이 있는 {fmt(summary.gradedCount)}명
        기준. %는 각 행(등급) 인원 대비.
      </p>

      {hasAnomaly && (
        <ErrorLine
          message={`분류할 수 없는 값이 있습니다 — 알 수 없는 등급 ${anomalies.unknownGrade}명, 노조 값 이상 ${anomalies.badUnion}명, 진영 값 이상 ${anomalies.badCamp}명. 표 합계에서 빠졌을 수 있습니다.`}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">등급 × 노조</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>등급</TableHead>
                <TableHead className="text-right">인원</TableHead>
                {UNION_LABELS.map((u) => (
                  <TableHead key={u} className="text-right">
                    {u}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.rows.map((r) => (
                <TableRow key={r.label} className={rowClass(r.kind)}>
                  <TableCell>{r.label}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {fmt(r.cell.total)}
                  </TableCell>
                  {UNION_LABELS.map((u) => (
                    <TableCell key={u} className="text-right tabular-nums">
                      {fmt(r.cell.union[u])}
                      <span className="ml-1 text-xs font-normal text-muted-foreground">
                        {pct(r.cell.union[u], r.cell.total)}
                      </span>
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">등급 × 진영</CardTitle>
          <p className="text-xs text-muted-foreground">
            1진영 = 1노조 + 친1 / 2진영 = 2노조 + 친2
          </p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>등급</TableHead>
                <TableHead className="text-right">인원</TableHead>
                <TableHead className="text-right">1진영</TableHead>
                <TableHead className="text-right">2진영</TableHead>
                <TableHead className="text-right">1:2</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {summary.rows.map((r) => (
                <TableRow key={r.label} className={rowClass(r.kind)}>
                  <TableCell>{r.label}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {fmt(r.cell.total)}
                  </TableCell>
                  {(["1", "2"] as const).map((c) => (
                    <TableCell key={c} className="text-right tabular-nums">
                      {fmt(r.cell.camp[c])}
                      <span className="ml-1 text-xs font-normal text-muted-foreground">
                        {pct(r.cell.camp[c], r.cell.total)}
                      </span>
                    </TableCell>
                  ))}
                  <TableCell className="text-right tabular-nums">
                    {r.cell.camp["1"]}:{r.cell.camp["2"]}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-1 py-4 text-sm">
          <p>
            <span className="font-medium">2027상 등급 미부여 {ungraded.total}명</span>{" "}
            — 표에서 제외 (
            {UNION_LABELS.filter((u) => ungraded.union[u] > 0)
              .map((u) => `${u} ${ungraded.union[u]}`)
              .join(", ") || "없음"}
            )
          </p>
          <p>
            <span className="font-medium">추정 분류 {estimate.total}명</span> (31기 신인)
            — {UNION_LABELS.filter((u) => estimate.union[u] > 0)
              .map((u) => `${u} ${estimate.union[u]}`)
              .join(", ") || "없음"}{" "}
            추정
          </p>
        </CardContent>
      </Card>
    </>
  );
}

// ------------------------------------------------------------------ 탭②

function FormationTab({
  data,
  summary,
}: {
  data: FormationResponse;
  summary: SummaryResponse | null;
}) {
  const byKey = new Map(data.compositions.map((c) => [c.key, c]));
  const sevenRows = SEVEN_ORDER.map(
    (key) => byKey.get(key) ?? { key, c1: 0, c2: 0, unknown: 0, size: 7, races: 0 },
  );
  const sixRows = data.compositions
    .filter((c) => c.size === 6 && c.unknown === 0)
    .sort((a, b) => b.races - a.races);
  const otherRows = data.compositions
    .filter(
      (c) =>
        !(c.size === 7 && c.unknown === 0 && SEVEN_ORDER.includes(c.key)) &&
        !(c.size === 6 && c.unknown === 0),
    )
    .sort((a, b) => b.races - a.races);
  const listedTotal =
    sevenRows.reduce((s, c) => s + c.races, 0) +
    sixRows.reduce((s, c) => s + c.races, 0) +
    otherRows.reduce((s, c) => s + c.races, 0);

  // 7:0 / 0:7 을 회차 단위로 묶은 요약
  const unanimousGroups = useMemo(() => {
    const map = new Map<
      string,
      { key: string; round: number; from: string; to: string; races: number }
    >();
    for (const u of data.unanimous) {
      const gk = `${u.key}|${u.round}`;
      const g = map.get(gk) ?? {
        key: u.key,
        round: u.round,
        from: u.date,
        to: u.date,
        races: 0,
      };
      g.races += 1;
      if (u.date < g.from) g.from = u.date;
      if (u.date > g.to) g.to = u.date;
      map.set(gk, g);
    }
    return [...map.values()].sort(
      (a, b) => a.key.localeCompare(b.key) || a.from.localeCompare(b.from),
    );
  }, [data.unanimous]);

  const { all, excludingUnanimous: excl } = data.seats;

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {data.venue} · race_type「{data.raceType}」만 (우수결승·우수준결 제외) · 결장 선수 제외 ·
        기간 {fullDate(data.dateFrom)} ~ {fullDate(data.dateTo)} ·{" "}
        <span className="font-semibold text-foreground">{fmt(data.raceCount)}경주</span>
      </p>

      {data.noPageRaces > 0 && (
        <ErrorLine message={`출주표 날짜 정보가 없는 경주 ${data.noPageRaces}건이 집계에서 빠졌습니다.`} />
      )}
      {listedTotal !== data.raceCount && (
        <ErrorLine
          message={`구성별 합계(${listedTotal})가 경주 수(${data.raceCount})와 다릅니다.`}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">진영 구성별 경주 수 (1진영 : 2진영)</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>구성</TableHead>
                <TableHead className="text-right">경주 수</TableHead>
                <TableHead className="text-right">비율</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sevenRows.map((c) => (
                <TableRow key={c.key}>
                  <TableCell className="tabular-nums">{c.key}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(c.races)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {pct(c.races, data.raceCount)}
                  </TableCell>
                </TableRow>
              ))}
              {sixRows.length > 0 && (
                <TableRow className="bg-muted/50">
                  <TableCell colSpan={3} className="text-xs font-semibold">
                    6명 경주
                  </TableCell>
                </TableRow>
              )}
              {sixRows.map((c) => (
                <TableRow key={c.key}>
                  <TableCell className="tabular-nums">{c.key}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(c.races)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {pct(c.races, data.raceCount)}
                  </TableCell>
                </TableRow>
              ))}
              {otherRows.length > 0 && (
                <TableRow className="bg-amber-50 dark:bg-amber-950/40">
                  <TableCell colSpan={3} className="text-xs font-semibold">
                    기타 (그 외 구성 · 인원수 · 미상 포함)
                  </TableCell>
                </TableRow>
              )}
              {otherRows.map((c) => (
                <TableRow key={c.key}>
                  <TableCell className="tabular-nums">
                    {c.key} <span className="text-xs text-muted-foreground">({c.size}명)</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmt(c.races)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {pct(c.races, data.raceCount)}
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="bg-muted font-bold">
                <TableCell>합계</TableCell>
                <TableCell className="text-right tabular-nums">{fmt(listedTotal)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {pct(listedTotal, data.raceCount)}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">2진영 자리 비율</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm tabular-nums">
          <p>
            전체: {fmt(all.c2)} ÷ {fmt(all.known)} ={" "}
            <span className="font-semibold">{pct(all.c2, all.known)}</span>
          </p>
          <p>
            7:0·0:7 제외: {fmt(excl.c2)} ÷ {fmt(excl.known)} ={" "}
            <span className="font-semibold">{pct(excl.c2, excl.known)}</span>
          </p>
          <p className={data.unknownSeats > 0 ? "font-semibold text-destructive" : "text-muted-foreground"}>
            미상(노조 분류에 없는 선수) 자리: {fmt(data.unknownSeats)}
            {data.unknownSeats > 0 && " — 위 비율의 분모에서 빠져 있음"}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">7:0 · 0:7 경주 ({data.unanimous.length}건)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {unanimousGroups.length === 0 ? (
            <p className="text-sm text-muted-foreground">없음</p>
          ) : (
            <ul className="space-y-1 text-sm tabular-nums">
              {unanimousGroups.map((g) => (
                <li key={`${g.key}-${g.round}`}>
                  <Badge variant="secondary" className="mr-2">
                    {g.key}
                  </Badge>
                  {g.round}회차 ({rangeLabel(g.from, g.to)}) {g.races}경주
                </li>
              ))}
            </ul>
          )}
          {data.unanimous.length > 0 && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>구성</TableHead>
                    <TableHead>날짜</TableHead>
                    <TableHead className="text-right">회차</TableHead>
                    <TableHead className="text-right">일차</TableHead>
                    <TableHead className="text-right">경주</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.unanimous.map((u) => (
                    <TableRow key={`${u.date}-${u.raceNo}`}>
                      <TableCell className="tabular-nums">{u.key}</TableCell>
                      <TableCell className="tabular-nums">{fullDate(u.date)}</TableCell>
                      <TableCell className="text-right tabular-nums">{u.round}</TableCell>
                      <TableCell className="text-right tabular-nums">{u.day}</TableCell>
                      <TableCell className="text-right tabular-nums">{u.raceNo}R</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <ReferenceCalc summary={summary} />
    </>
  );
}

/**
 * 참고 계산 — 2027 우수 진영 인원으로 7명 중 기대 자리 수를 구하고,
 * 모든 경주가 4:3 또는 3:4 로만 편성된다고 가정했을 때의 경주 수를 낸다.
 *   기대 1진영 자리 r1 = 7 × c1 / (c1 + c2)
 *   4x + 3(N − x) = N × r1  →  x(4:3 경주) = N × (r1 − 3)
 */
function ReferenceCalc({ summary }: { summary: SummaryResponse | null }) {
  const [assumed, setAssumed] = useState(String(DEFAULT_ASSUMED_RACES));
  const a = summary?.rows.find((r) => r.label === "우수소계");
  if (!a) return null;

  const c1 = a.cell.camp["1"];
  const c2 = a.cell.camp["2"];
  const known = c1 + c2;
  const r1 = known ? (7 * c1) / known : 0;
  const r2 = 7 - r1;
  const n = Number(assumed);
  const valid = Number.isFinite(n) && n > 0;
  const x = valid ? Math.round(n * (r1 - 3)) : 0;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">참고 계산 (2027 우수)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm tabular-nums">
        <p>
          2027상 우수 진영 {c1}:{c2} → 7명 중 {r1.toFixed(2)} : {r2.toFixed(2)}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span>우수 경주 수 가정</span>
          <Input
            type="number"
            inputMode="numeric"
            min={1}
            value={assumed}
            onChange={(e) => setAssumed(e.target.value)}
            className="h-9 w-24"
          />
          <span>경주면</span>
          {valid ? (
            <span className="font-semibold">
              4:3 약 {fmt(x)} : 3:4 약 {fmt(Math.round(n) - x)}
            </span>
          ) : (
            <span className="text-destructive">경주 수를 숫자로 입력하세요</span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          모든 경주가 4:3 또는 3:4 로만 편성된다고 가정한 기대값.
        </p>
      </CardContent>
    </Card>
  );
}

// ------------------------------------------------------------------ 탭③

const ALL = "전체";
const NO_GRADE = "미부여";

function RacersTab({ racers }: { racers: RacerRow[] }) {
  const [unionFilter, setUnionFilter] = useState(ALL);
  const [campFilter, setCampFilter] = useState(ALL);
  const [gradeFilter, setGradeFilter] = useState(ALL);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.replace(/\s+/g, "");
    return racers.filter((r) => {
      if (unionFilter !== ALL && r.union_label !== unionFilter) return false;
      if (campFilter !== ALL && r.camp !== campFilter) return false;
      if (gradeFilter === NO_GRADE && r.grade_2027h1) return false;
      if (gradeFilter !== ALL && gradeFilter !== NO_GRADE && r.grade_2027h1 !== gradeFilter)
        return false;
      if (q && !(r.name ?? "").replace(/\s+/g, "").includes(q)) return false;
      return true;
    });
  }, [racers, unionFilter, campFilter, gradeFilter, query]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="이름 검색"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-10 w-40 pl-8"
          />
        </div>
        <FilterSelect
          label="노조"
          value={unionFilter}
          onChange={setUnionFilter}
          options={[ALL, ...UNION_LABELS]}
        />
        <FilterSelect
          label="진영"
          value={campFilter}
          onChange={setCampFilter}
          options={[ALL, "1", "2"]}
        />
        <FilterSelect
          label="2027상 등급"
          value={gradeFilter}
          onChange={setGradeFilter}
          options={[ALL, ...GRADE_FILTER, NO_GRADE]}
        />
      </div>

      <p className="text-sm text-muted-foreground">
        {fmt(filtered.length)}명 표시 / 전체 {fmt(racers.length)}명
      </p>

      <Card>
        <CardContent className="overflow-x-auto py-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>이름</TableHead>
                <TableHead>선수번호</TableHead>
                <TableHead>2026하</TableHead>
                <TableHead>2027상</TableHead>
                <TableHead>노조</TableHead>
                <TableHead>진영</TableHead>
                <TableHead>1노조 권역</TableHead>
                <TableHead>근거</TableHead>
                <TableHead>추정</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((r) => (
                <TableRow key={r.racer_id}>
                  <TableCell className="whitespace-nowrap font-medium">{r.name ?? "-"}</TableCell>
                  <TableCell className="tabular-nums">{r.racer_id}</TableCell>
                  <TableCell>{r.grade_prev ?? "-"}</TableCell>
                  <TableCell>{r.grade_2027h1 ?? NO_GRADE}</TableCell>
                  <TableCell className="whitespace-nowrap">{r.union_label ?? "-"}</TableCell>
                  <TableCell>{r.camp ?? "-"}</TableCell>
                  <TableCell className="whitespace-nowrap">{r.union1_branch ?? "-"}</TableCell>
                  <TableCell className="min-w-40 text-xs text-muted-foreground">
                    {[r.source, r.note].filter(Boolean).join(" · ") || "-"}
                  </TableCell>
                  <TableCell>
                    {r.is_estimate ? <Badge variant="outline">추정</Badge> : ""}
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="py-6 text-center text-muted-foreground">
                    조건에 맞는 선수가 없습니다
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
}) {
  return (
    <div className="flex items-center gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-10 w-28">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

// ------------------------------------------------------------------ 탭④

function BranchTab({ racers }: { racers: RacerRow[] }) {
  const branches = useMemo(() => {
    const map = new Map<string, RacerRow[]>();
    for (const r of racers) {
      const b = r.union1_branch?.trim();
      if (!b) continue;
      const list = map.get(b) ?? [];
      list.push(r);
      map.set(b, list);
    }
    return [...map.entries()]
      .map(([name, list]) => ({
        name,
        list: list.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "ko")),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "ko"));
  }, [racers]);

  const total = branches.reduce((s, b) => s + b.list.length, 0);

  return (
    <>
      <div className="space-y-1 text-sm text-muted-foreground">
        <p>
          권역 {branches.length}곳 · {fmt(total)}명. 이름 옆 괄호는 2027상 등급.
        </p>
        <p className="text-xs">
          출처: 한국경륜선수노조 네이버 블로그 「권역(지부) 소개」(2024.3.6 작성 후 수정본),
          2026.12.14 캡처 추출. &quot;강남신사&quot;는 꼬리표가 흐려 추정.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {branches.map((b) => (
          <Card key={b.name}>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                {b.name}
                <span className="text-sm font-normal text-muted-foreground">
                  {b.list.length}명
                </span>
                {ESTIMATED_BRANCHES.has(b.name) && <Badge variant="outline">추정</Badge>}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm leading-relaxed">
              {b.list.map((r, i) => (
                <span key={r.racer_id} className="whitespace-nowrap">
                  {r.name ?? r.racer_id}
                  <span className="text-xs text-muted-foreground">
                    ({r.grade_2027h1 ?? NO_GRADE})
                  </span>
                  {i < b.list.length - 1 && ", "}
                </span>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}
