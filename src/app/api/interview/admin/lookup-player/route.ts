import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase";
import { verifyAdminAuth } from "@/lib/admin-auth";
import { toDisplayGrade } from "@/lib/racer-grade";

function extractGrade(raceType: string | null): string | null {
  if (!raceType) return null;
  if (raceType.startsWith("선발")) return "선발";
  if (raceType.startsWith("우수")) return "우수";
  if (raceType.startsWith("특선")) return "특선";
  return null;
}

export async function GET(req: Request) {
  if (!verifyAdminAuth(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const name = (searchParams.get("name") ?? "").trim();
  if (!name) {
    return NextResponse.json({ error: "name 파라미터가 필요합니다" }, { status: 400 });
  }

  const sb = createAdminClient();

  const { data: profile } = await sb
    .from("racer_profiles")
    .select("racer_id, grade, training, year")
    .eq("name", name)
    .order("year", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!profile) {
    return NextResponse.json({ error: "선수를 찾을 수 없습니다" }, { status: 404 });
  }

  const region = profile.training
    ? String(profile.training).split("/")[0].trim()
    : null;
  const racerId = profile.racer_id as string | null;

  let grade: string | null = null;
  if (racerId) {
    // 최신 출주는 저장 순서(id)가 아니라 경주 날짜로 정한다.
    // 지난 출주표를 나중에 채워 넣으면 id 가 더 커서 옛 등급이 최신으로 잡힌다.
    const { data: entries } = await sb
      .from("decision_card_entries")
      .select("id, decision_card_races!inner(race_type, decision_card_pages!inner(date))")
      .eq("racer_id", racerId)
      .order("id", { ascending: false })
      .limit(1000);

    let latest: { date: string; raceType: string | null } | null = null;
    for (const e of (entries ?? []) as unknown as Array<{
      decision_card_races: { race_type: string | null; decision_card_pages: { date: string } };
    }>) {
      const race = e.decision_card_races;
      const date = race.decision_card_pages.date;
      if (!latest || date > latest.date) latest = { date, raceType: race.race_type };
    }
    grade = extractGrade(latest?.raceType ?? null);
  }

  // 출주 이력이 없거나 race_type 이 등급 라벨이 아니면 racer_profiles.grade
  // (클래스등급 SS/A1/B1 …) 로 폴백한다. 여기서도 못 구하면 null 유지.
  if (!grade) {
    grade = toDisplayGrade(profile.grade as string | null);
  }

  return NextResponse.json({
    playerName: name,
    grade,
    region,
    racerId,
  });
}
