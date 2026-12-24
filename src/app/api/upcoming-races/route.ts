import { NextResponse } from "next/server";
import { getSupabase } from "@/lib/supabase";

// 날짜가 바뀌면 내용도 바뀌어야 하므로 빌드 때 굳히지 않는다
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = getSupabase();

    // KST 기준 오늘 날짜
    const now = new Date();
    const kstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const today = kstNow.toISOString().slice(0, 10);

    // 14일 후
    const future = new Date(kstNow.getTime() + 14 * 24 * 60 * 60 * 1000);
    const futureStr = future.toISOString().slice(0, 10);

    // 일정(race_schedule = 광명)을 기본으로 보여 주고, 출주표가 이미 있는 날만 출주표로 연결한다.
    // 출주표만 보면 경주 전날 밤 수집되기 전까지 "예정된 경주가 없습니다" 로 나온다.
    const [scheduleRes, pagesRes] = await Promise.all([
      supabase
        .from("race_schedule")
        .select("year, round, day, date, label")
        .gte("date", today)
        .lte("date", futureStr)
        .order("date", { ascending: true }),
      supabase
        .from("decision_card_pages")
        .select("year, round, day, date")
        // 창원·부산 출주표도 같은 표에 있다 — 거르지 않으면 "광명 스피돔" 으로 잘못 표시된다
        .eq("venue", "광명")
        .gte("date", today)
        .lte("date", futureStr)
        .order("date", { ascending: true }),
    ]);

    const error = scheduleRes.error ?? pagesRes.error;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const byDate = new Map<
      string,
      { year: number; round: string; day: number; date: string; label: string | null; hasCard: boolean }
    >();
    for (const s of scheduleRes.data ?? []) {
      byDate.set(s.date, {
        year: s.year,
        round: String(s.round),
        day: s.day,
        date: s.date,
        label: s.label ?? null,
        hasCard: false,
      });
    }
    for (const p of pagesRes.data ?? []) {
      byDate.set(p.date, {
        year: p.year,
        round: String(p.round),
        day: p.day,
        date: p.date,
        label: byDate.get(p.date)?.label ?? null,
        hasCard: true,
      });
    }
    const races = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));

    return NextResponse.json({ races });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Unknown error";
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
