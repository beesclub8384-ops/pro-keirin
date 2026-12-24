import { getSupabase, fetchAllRows } from "@/lib/supabase";
import { nameKey } from "@/lib/racer-names";

export interface LatestGrades {
  /** 공백 없는 이름 → 등급(SS/S1~S3/A1~A3/B1~B3) */
  gradeByName: Map<string, string>;
  /** 등급을 읽은 연도 (racer_profiles.year) */
  year: number;
}

/**
 * racer_profiles 의 가장 최근 연도에서 선수별 등급을 읽는다.
 * (고정 파일 all-racer-names.json 의 등급은 갱신되지 않아 쓰지 않는다)
 * 같은 이름이 둘 이상이면 어느 쪽인지 알 수 없으므로 뺀다 — 틀린 등급보다 빈 값이 낫다.
 */
export async function getLatestGrades(): Promise<LatestGrades> {
  const sb = getSupabase();
  const { data: top, error } = await sb
    .from("racer_profiles")
    .select("year")
    .not("grade", "is", null)
    .order("year", { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  if (!top?.length) throw new Error("racer_profiles 에 등급이 있는 행이 없습니다");
  const year = top[0].year as number;

  const rows = await fetchAllRows<{ racer_id: string; name: string; grade: string | null }>(
    sb
      .from("racer_profiles")
      .select("racer_id, name, grade")
      .eq("year", year)
      .order("id", { ascending: true }),
    { orderedBy: "id" },
  );

  const gradeByName = new Map<string, string>();
  const idByName = new Map<string, string>();
  const dup = new Set<string>();
  for (const r of rows) {
    const key = nameKey(r.name);
    const id = String(r.racer_id);
    const seen = idByName.get(key);
    if (seen !== undefined && seen !== id) dup.add(key);
    idByName.set(key, id);
    if (r.grade) gradeByName.set(key, r.grade.trim());
  }
  for (const key of dup) gradeByName.delete(key);
  return { gradeByName, year };
}
