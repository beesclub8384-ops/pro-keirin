"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useMemo, useSyncExternalStore } from "react";
import {
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface RaceDate {
  date: string;
  round: number;
  day: number;
  label: string;
}

const DAYS = ["일", "월", "화", "수", "목", "금", "토"];

// 오늘 날짜는 브라우저에서 정한다. 미리 만들어 둔(정적) 화면에서 new Date() 를 쓰면
// 배포한 날짜가 HTML 에 굳어 "오늘" 표시가 그날에 멈춘다.
const noSubscribe = () => () => {};
function useToday(): { y: number; m: number; d: number } | null {
  const key = useSyncExternalStore(
    noSubscribe,
    () => {
      const t = new Date();
      return `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}`;
    },
    () => null,
  );
  return useMemo(() => {
    if (!key) return null;
    const [y, m, d] = key.split("-").map(Number);
    return { y, m, d };
  }, [key]);
}

export default function DataLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  // --- Calendar state ---
  const pathname = usePathname();
  const today = useToday();
  const [monthOffset, setMonthOffset] = useState(0); // 이번 달 = 0
  const monthIndex = today ? today.y * 12 + today.m + monthOffset : null;
  const calYear = monthIndex === null ? null : Math.floor(monthIndex / 12);
  const calMonth = monthIndex === null ? 0 : monthIndex % 12; // 0-indexed
  const [raceDates, setRaceDates] = useState<RaceDate[]>([]);

  // Load race dates for the calendar month's year
  useEffect(() => {
    if (calYear === null) return;
    fetch(`/api/data/race-dates?year=${calYear}`)
      .then((r) => r.json())
      .then((d) => setRaceDates(d.dates || []))
      .catch(() => setRaceDates([]));
  }, [calYear]);

  // Race dates set for quick lookup
  const raceDateSet = useMemo(() => {
    const s = new Set<string>();
    for (const d of raceDates) s.add(d.date);
    return s;
  }, [raceDates]);

  // Race date map for navigation
  const raceDateMap = useMemo(() => {
    const m = new Map<string, RaceDate>();
    for (const d of raceDates) m.set(d.date, d);
    return m;
  }, [raceDates]);

  // Calendar grid
  const calendarDays = useMemo(() => {
    if (calYear === null) return [];
    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstDay; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [calYear, calMonth]);

  const prevMonth = () => setMonthOffset((n) => n - 1);
  const nextMonth = () => setMonthOffset((n) => n + 1);

  const handleDateClick = (day: number) => {
    const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const rd = raceDateMap.get(dateStr);
    if (!rd) return;
    // 달력은 광명 일정이다. 출주표 화면에서는 출주표로, 그 밖에서는 경주결과로 연다
    const base = pathname.startsWith("/data/decision-card")
      ? "/data/decision-card"
      : "/data/race-results";
    const query = `year=${calYear}&round=${rd.round}&day=${rd.day}`;
    // 같은 날짜를 다시 누르면 주소가 그대로라 화면이 새로 열리지 않는다 → t 를 붙여 구분한다
    const cur = new URLSearchParams(window.location.search);
    const same =
      pathname === base &&
      cur.get("year") === String(calYear) &&
      cur.get("round") === String(rd.round) &&
      cur.get("day") === String(rd.day);
    router.push(`${base}?${query}${same ? `&t=${cur.get("t") === "1" ? "2" : "1"}` : ""}`);
  };

  const isToday = (day: number) => {
    return today !== null && calYear === today.y && calMonth === today.m && day === today.d;
  };

  const getDateStr = (day: number) =>
    `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="flex gap-6">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:block w-56 shrink-0">
          <div className="sticky top-32 space-y-5">
            {/* Mini Calendar */}
            <div className="rounded-lg border bg-card p-3">
              <div className="mb-2 flex items-center justify-between">
                <button
                  onClick={prevMonth}
                  className="rounded p-0.5 hover:bg-muted"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-xs font-semibold">
                  {calYear === null ? "" : `광명 ${calYear}.${String(calMonth + 1).padStart(2, "0")}`}
                </span>
                <button
                  onClick={nextMonth}
                  className="rounded p-0.5 hover:bg-muted"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-7 text-center text-[10px] text-muted-foreground">
                {DAYS.map((d) => (
                  <div key={d} className="py-0.5 font-medium">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7 text-center text-[11px]">
                {calendarDays.map((day, i) => {
                  if (day === null)
                    return <div key={`empty-${i}`} className="py-1" />;
                  const dateStr = getDateStr(day);
                  const hasRace = raceDateSet.has(dateStr);
                  const raceInfo = raceDateMap.get(dateStr);
                  const isSpecial = raceInfo?.label ? true : false;
                  const isTodayCell = isToday(day);
                  return (
                    <button
                      key={day}
                      onClick={() => hasRace && handleDateClick(day)}
                      disabled={!hasRace}
                      title={isSpecial ? raceInfo!.label : undefined}
                      className={cn(
                        "mx-auto flex h-6 w-6 items-center justify-center rounded-md transition-colors",
                        hasRace && !isSpecial &&
                          "bg-green-100 text-green-800 font-semibold hover:bg-green-200 cursor-pointer",
                        hasRace && isSpecial &&
                          "bg-blue-100 text-blue-800 font-semibold hover:bg-blue-200 cursor-pointer",
                        !hasRace && "text-muted-foreground/50",
                        isTodayCell && "ring-1 ring-brand"
                      )}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
              <div className="mt-1.5 space-y-0.5">
                <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm bg-green-100" />
                  경주일
                </p>
                <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm bg-blue-100" />
                  특별경주
                </p>
              </div>
            </div>
          </div>
        </aside>

        {/* Content */}
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}
