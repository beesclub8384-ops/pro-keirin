import racersData from "@/data/all-racer-names.json";
import RacersClient, { type RacerWithAvailability } from "./RacersClient";
import { computeRacerAvailability } from "@/lib/racer-availability";
import { getLatestGrades, type LatestGrades } from "@/lib/latest-grades";
import { nameKey } from "@/lib/racer-names";

// 출주표 갱신 주기(30분)와 맞춤
export const revalidate = 1800;

interface RawRacer {
  name: string;
  grade: string;
  cohort: string;
  initial: string;
}

export default async function RacersPage() {
  const raw = racersData as RawRacer[];

  let availability: Awaited<ReturnType<typeof computeRacerAvailability>> | null = null;
  try {
    availability = await computeRacerAvailability();
  } catch (err) {
    console.error("[/racers] availability fetch failed:", err);
  }

  // 등급은 매주 갱신되는 racer_profiles 에서 읽는다. 실패하면 낡은 값 대신 "--" 로 둔다
  let grades: LatestGrades | null = null;
  try {
    grades = await getLatestGrades();
  } catch (err) {
    console.error("[/racers] grade fetch failed:", err);
  }

  const merged: RacerWithAvailability[] = raw.map((r) => {
    const a = availability?.availability[r.name];
    return {
      ...r,
      grade: grades?.gradeByName.get(nameKey(r.name)) ?? "--",
      recent30: a?.recent30 ?? 0,
      recent90: a?.recent90 ?? 0,
      lastRaceDate: a?.lastRaceDate ?? null,
      totalDays: a?.totalDays ?? 0,
      isDupName: availability?.dupNames.includes(r.name) ?? false,
    };
  });

  return (
    <RacersClient
      racers={merged}
      asOfDate={availability?.asOfDate ?? null}
      gradeYear={grades?.year ?? null}
      dupNames={availability?.dupNames ?? []}
    />
  );
}
