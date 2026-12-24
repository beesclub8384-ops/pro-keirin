"use client";

import { Suspense, useEffect, useState, useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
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
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { UnionBadge } from "@/components/ui/UnionBadge";
import { BackNumber } from "@/components/ui/back-number";
import { RaceTabNav } from "@/components/race-tab-nav";
import Link from "next/link";

interface RaceOdds {
  단승: number;
  연승1착: number;
  연승2착: number;
  쌍승: number;
  복승: number;
  삼복승: number;
  삼쌍승: number;
  쌍복승: number;
}

interface RaceResult {
  backNo: number;
  name: string;
  rank: number;
  gap: string;
  raceTime: string;
  tactic: string;
  disqualified: string;
  warning: string;
  caution: string;
  withdrawal: string;
  finish: string;
  record200m: string;
  speed200m: number;
  training: string;
  unionType: "pkru" | "gray" | "korru" | null;
}

interface RaceEnvironment {
  time: string;
  weather: string;
  windDir: string;
  windSpeed: string;
  temp: string;
  humidity: string;
  record200m: string;
  lastLap: string;
}

const VENUES = ["광명", "창원", "부산"] as const;

interface Race {
  year: number;
  round: string;
  day: number;
  raceNo: number;
  date: string;
  environment: RaceEnvironment;
  results: RaceResult[];
  odds: RaceOdds | null;
}

interface RoundMeta {
  round: string;
  days: number[];
}

export default function RaceResultsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-muted-foreground">로딩 중...</div>}>
      <RaceResultsKeyed />
    </Suspense>
  );
}

// 달력·메뉴에서 다른 날짜로 이동하면 주소만 바뀌고 화면은 그대로였다 → 날짜가 바뀌면 새로 연다.
// venue 는 아래에서 주소와 서로 맞추므로 key 에 넣지 않는다 (넣으면 경륜장을 고를 때마다 초기화된다)
function RaceResultsKeyed() {
  const sp = useSearchParams();
  return <RaceResultsContent key={`${sp.get("year")}|${sp.get("round")}|${sp.get("day")}|${sp.get("t")}`} />;
}

function RaceResultsContent() {
  const searchParams = useSearchParams();
  const initialVenue = (() => {
    const v = searchParams.get("venue");
    return v && (VENUES as readonly string[]).includes(v) ? v : "광명";
  })();

  // URL 직접 진입(year/round/day 보유) 시: 연도/회차 목록 API를 기다리지 않고
  // 곧바로 경주결과 API 호출 (워터폴 제거). 사용자가 셀렉터를 만지면 해제.
  const initialYear = searchParams.get("year") || "";
  const initialRound = searchParams.get("round") || "";
  const initialDay = searchParams.get("day") || "";
  const directEntryRef = useRef<boolean>(
    Boolean(initialYear && initialRound && initialDay),
  );

  const [venue, setVenue] = useState<string>(initialVenue);
  const [years, setYears] = useState<number[]>([]);
  const [selectedYear, setSelectedYear] = useState<string>(initialYear);
  const [rounds, setRounds] = useState<RoundMeta[]>([]);
  const [selectedRound, setSelectedRound] = useState<string>(initialRound);
  const [days, setDays] = useState<number[]>([]);
  const [selectedDay, setSelectedDay] = useState<string>(initialDay);
  const [races, setRaces] = useState<Race[]>([]);
  const [loading, setLoading] = useState(false);

  // 상단 메뉴로 경륜장을 바꾼 경우: 주소의 venue 가 바뀌면 선택값도 맞춘다
  const [prevUrlVenue, setPrevUrlVenue] = useState(initialVenue);
  if (prevUrlVenue !== initialVenue) {
    setPrevUrlVenue(initialVenue);
    if (venue !== initialVenue) setVenue(initialVenue);
  }

  // Load years (드롭다운 채우기용 — URL 로 선택값이 이미 있으면 덮어쓰지 않음)
  useEffect(() => {
    fetch("/api/data/race-results")
      .then((r) => r.json())
      .then((d) => {
        setYears(d.years || []);
        if (!selectedYear && d.years?.length) setSelectedYear(String(d.years[0]));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync venue → URL (?venue=창원). 광명은 기본값이라 파라미터 생략
  useEffect(() => {
    const u = new URL(window.location.href);
    if (venue === "광명") u.searchParams.delete("venue");
    else u.searchParams.set("venue", venue);
    window.history.replaceState(null, "", u.toString());
  }, [venue]);

  // Load rounds when year or venue changes
  useEffect(() => {
    if (!selectedYear) return;
    // URL 직접 진입: 선택값 유지(초기화 안 함), 목록만 채움
    const direct = directEntryRef.current;
    if (!direct) {
      setSelectedRound("");
      setSelectedDay("");
      setRaces([]);
    }
    fetch(`/api/data/race-results?year=${selectedYear}&venue=${encodeURIComponent(venue)}`)
      .then((r) => r.json())
      .then((d) => {
        setRounds(d.rounds || []);
        if (!direct && d.rounds?.length) {
          setSelectedRound(String(d.rounds[d.rounds.length - 1].round));
        }
      });
  }, [selectedYear, venue]);

  // Update days when round changes
  useEffect(() => {
    if (!selectedRound) return;
    const direct = directEntryRef.current;
    const found = rounds.find((r) => String(r.round) === selectedRound);
    if (found) setDays(found.days);
    if (direct) return; // URL 직접 진입: day 유지, races 초기화 안 함
    setSelectedDay(found ? String(found.days[found.days.length - 1]) : "");
    setRaces([]);
  }, [selectedRound, rounds]);

  // Load races when day changes
  const loadRaces = useCallback(async () => {
    if (!selectedYear || !selectedRound || !selectedDay) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/data/race-results?year=${selectedYear}&round=${encodeURIComponent(selectedRound)}&day=${selectedDay}&venue=${encodeURIComponent(venue)}`
      );
      const d = await res.json();
      setRaces(d.races || []);
    } finally {
      setLoading(false);
    }
  }, [selectedYear, selectedRound, selectedDay, venue]);

  useEffect(() => {
    loadRaces();
  }, [loadRaces]);

  const tacticColor = (tactic: string) => {
    switch (tactic) {
      case "선행": return "bg-red-100 text-red-700";
      case "젖히기": return "bg-orange-100 text-orange-700";
      case "추입": return "bg-blue-100 text-blue-700";
      case "마크": return "bg-green-100 text-green-700";
      default: return "bg-gray-100 text-gray-600";
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">경주결과 조회</h1>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <Select value={venue} onValueChange={(v) => { directEntryRef.current = false; setVenue(v); }}>
          <SelectTrigger className="w-[120px]">
            <SelectValue placeholder="경기장" />
          </SelectTrigger>
          <SelectContent>
            {VENUES.map((v) => (
              <SelectItem key={v} value={v}>{v}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={selectedYear} onValueChange={(v) => { directEntryRef.current = false; setSelectedYear(v); }}>
          <SelectTrigger className="w-[120px]">
            <SelectValue placeholder="연도" />
          </SelectTrigger>
          <SelectContent>
            {years.map((y) => (
              <SelectItem key={y} value={String(y)}>{y}년</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={selectedRound} onValueChange={(v) => { directEntryRef.current = false; setSelectedRound(v); }}>
          <SelectTrigger className="w-[120px]">
            <SelectValue placeholder="회차" />
          </SelectTrigger>
          <SelectContent>
            {rounds.map((r) => (
              <SelectItem key={r.round} value={String(r.round)}>{r.round}회차</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={selectedDay} onValueChange={(v) => { directEntryRef.current = false; setSelectedDay(v); }}>
          <SelectTrigger className="w-[100px]">
            <SelectValue placeholder="일차" />
          </SelectTrigger>
          <SelectContent>
            {days.map((d) => (
              <SelectItem key={d} value={String(d)}>{d}일차</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Results */}
      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          데이터 로딩 중...
        </div>
      ) : races.length === 0 ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          {selectedYear ? "경주 데이터가 없습니다." : "연도를 선택해주세요."}
        </div>
      ) : (
        <div className="space-y-6">
          <RaceTabNav raceNos={races.map((r) => r.raceNo).sort((a, b) => a - b)} />
          {races
            .sort((a, b) => a.raceNo - b.raceNo)
            .map((race) => (
              <Card key={race.raceNo} id={`race-${race.raceNo}`} className="scroll-mt-16">
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-lg">{race.raceNo}경주</CardTitle>
                    <Badge variant="outline">{race.date}</Badge>
                    {race.environment.time !== "-" && (
                      <Badge variant="secondary">{race.environment.time}</Badge>
                    )}
                    {race.environment.weather !== "-" && (
                      <Badge variant="secondary">{race.environment.weather}</Badge>
                    )}
                    {race.environment.temp !== "-" && (
                      <Badge variant="secondary">{race.environment.temp}</Badge>
                    )}
                    {race.environment.windDir !== "-" && race.environment.windSpeed !== "-" && (
                      <Badge variant="secondary">
                        {race.environment.windDir} {race.environment.windSpeed}
                      </Badge>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Results Table */}
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-12 text-center">번호</TableHead>
                          <TableHead>선수명</TableHead>
                          <TableHead className="w-12 text-center">착순</TableHead>
                          <TableHead className="w-16 text-center">착차</TableHead>
                          <TableHead className="text-center">주행시간</TableHead>
                          <TableHead className="w-16 text-center">승부수</TableHead>
                          <TableHead className="w-12 text-center">실격</TableHead>
                          <TableHead className="w-12 text-center">경고</TableHead>
                          <TableHead className="w-12 text-center">주의</TableHead>
                          <TableHead className="w-16 text-center">기권구분</TableHead>
                          <TableHead className="w-16 text-center">골인구분</TableHead>
                          <TableHead className="w-20 text-center">200M시속</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {race.results
                          .sort((a, b) => a.backNo - b.backNo)
                          .map((r) => (
                            <TableRow
                              key={r.backNo}
                              className={r.rank >= 1 && r.rank <= 3 ? "bg-red-50" : ""}
                            >
                              <TableCell className="text-center">
                                <BackNumber no={r.backNo} />
                              </TableCell>
                              <TableCell className="font-medium">
                                <span className="flex items-center gap-1">
                                  {r.name}
                                  <UnionBadge unionType={r.unionType} />
                                  {r.training && (
                                    <Link href={`/training/${encodeURIComponent(r.training)}`} onClick={(e) => e.stopPropagation()}>
                                      <Badge variant="outline" className="text-xs cursor-pointer hover:bg-accent">{r.training}</Badge>
                                    </Link>
                                  )}
                                </span>
                              </TableCell>
                              <TableCell className="text-center font-bold">{r.rank}</TableCell>
                              <TableCell className="text-center">{r.gap}</TableCell>
                              <TableCell className="text-center font-mono text-sm">{r.raceTime}</TableCell>
                              <TableCell className="text-center">
                                {r.tactic !== "-" ? (
                                  <span className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${tacticColor(r.tactic)}`}>
                                    {r.tactic}
                                  </span>
                                ) : (
                                  "-"
                                )}
                              </TableCell>
                              <TableCell className="text-center text-sm">{r.disqualified}</TableCell>
                              <TableCell className="text-center text-sm">{r.warning}</TableCell>
                              <TableCell className="text-center text-sm">{r.caution}</TableCell>
                              <TableCell className="text-center text-sm">{r.withdrawal}</TableCell>
                              <TableCell className="text-center text-sm">{r.finish}</TableCell>
                              <TableCell className="text-center font-mono text-sm">{r.speed200m > 0 ? r.speed200m : "-"}</TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Odds */}
                  {race.odds && (
                    <div>
                      <h4 className="mb-2 text-sm font-semibold text-muted-foreground">배당률</h4>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b text-muted-foreground">
                              <th className="px-3 py-2 text-center font-medium">단승</th>
                              <th className="px-3 py-2 text-center font-medium">연승1착</th>
                              <th className="px-3 py-2 text-center font-medium">연승2착</th>
                              <th className="px-3 py-2 text-center font-medium">쌍승</th>
                              <th className="px-3 py-2 text-center font-medium">복승</th>
                              <th className="px-3 py-2 text-center font-medium">삼복승</th>
                              <th className="px-3 py-2 text-center font-medium">삼쌍승</th>
                              <th className="px-3 py-2 text-center font-medium">쌍복승</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr>
                              <td className="px-3 py-2 text-center font-mono font-semibold">{race.odds.단승 || "-"}</td>
                              <td className="px-3 py-2 text-center font-mono font-semibold">{race.odds.연승1착 || "-"}</td>
                              <td className="px-3 py-2 text-center font-mono font-semibold">{race.odds.연승2착 || "-"}</td>
                              <td className="px-3 py-2 text-center font-mono font-semibold">{race.odds.쌍승 || "-"}</td>
                              <td className="px-3 py-2 text-center font-mono font-semibold">{race.odds.복승 || "-"}</td>
                              <td className="px-3 py-2 text-center font-mono font-semibold">{race.odds.삼복승 || "-"}</td>
                              <td className="px-3 py-2 text-center font-mono font-semibold">{race.odds.삼쌍승 || "-"}</td>
                              <td className="px-3 py-2 text-center font-mono font-semibold">{race.odds.쌍복승 || "-"}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
        </div>
      )}
    </div>
  );
}
