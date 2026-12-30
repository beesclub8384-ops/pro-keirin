import { createAdminClient } from "@/lib/supabase";
import { nameKey } from "@/lib/racer-names";

/**
 * 노조 소속이 바뀐 날의 이력(hq_union_changes)을 읽어 「그 날짜의 소속」을 판정한다. 서버 전용.
 *
 * - 어느 날의 소속 = 그날보다 뒤에 있는 첫 변경의 from 값. 없으면 마지막 변경의 to 값.
 * - 이력에 있는 선수만 덮어쓴다. 표가 비어 있으면 모든 화면이 예전과 같다.
 * - 소속을 바꿀 때는 DB 함수 hq_union_change 만 쓴다. racer_profiles.union_type 을 직접 고치면
 *   그 해의 지난 경주까지 배지가 바뀐다.
 *
 * ⚠️ 저장소가 public 이다. 선수 이름·번호를 쓰지 말 것. API 응답에도 변경 날짜는 내보내지 않는다.
 */
export interface UnionChange {
  racer_id: string;
  effective_on: string;
  from_label: string;
  from_camp: string;
  to_label: string;
  to_camp: string;
  name: string | null;
}

/** 실패하면 던진다. 숫자를 세는 화면은 틀린 값을 내지 않도록 이것을 그대로 쓴다. */
export async function loadUnionChanges(): Promise<UnionChange[]> {
  const sb = createAdminClient();
  const out: UnionChange[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from("hq_union_changes")
      .select("racer_id, effective_on, from_label, from_camp, to_label, to_camp, union_affiliation(name)")
      .order("effective_on", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`hq_union_changes: ${error.message}`);
    for (const row of data ?? []) {
      const { union_affiliation: rel, ...rest } = row as Omit<UnionChange, "name"> & {
        union_affiliation: { name: string | null } | { name: string | null }[] | null;
      };
      const aff = Array.isArray(rel) ? rel[0] : rel;
      out.push({ ...rest, name: aff?.name ?? null });
    }
    if (!data || data.length < 1000) return out;
  }
}

/** 배지처럼 곁들이는 정보용. 실패해도 화면은 살리고 로그에 남긴다. */
export async function loadUnionChangesSafe(): Promise<UnionChange[]> {
  try {
    return await loadUnionChanges();
  } catch (e) {
    console.error("노조 소속 이력을 읽지 못함:", e instanceof Error ? e.message : e);
    return [];
  }
}

/** 그 날짜의 소속. 이력이 없는 선수는 null (호출자가 현재 값을 쓴다). date 는 YYYY-MM-DD */
export function affiliationAt(
  changes: UnionChange[],
  match: (c: UnionChange) => boolean,
  date: string,
): { label: string; camp: string } | null {
  const mine = changes.filter(match); // effective_on 오름차순
  if (mine.length === 0) return null;
  const next = mine.find((c) => c.effective_on > date);
  if (next) return { label: next.from_label, camp: next.from_camp };
  const last = mine[mine.length - 1];
  return { label: last.to_label, camp: last.to_camp };
}

/** 배지 값(union_type)을 그 날짜 기준으로 고친다. DB 트리거 hq_profile_union_fill 과 같은 규칙이다. */
export function unionTypeAt(
  changes: UnionChange[],
  who: { racerId: string } | { name: string },
  date: string,
  yearValue: string | null,
): string | null {
  const key = "name" in who ? nameKey(who.name) : null;
  const at = affiliationAt(
    changes,
    (c) => ("racerId" in who ? c.racer_id === who.racerId : key !== "" && nameKey(c.name) === key),
    date,
  );
  if (!at) return yearValue;
  if (at.label === "2노조") return "pkru";
  if (at.label === "3노조") return "korru";
  if (at.label === "1노조") return null;
  return yearValue === "pkru" ? null : yearValue; // 미가입
}

/** 오늘 날짜 (한국시간, YYYY-MM-DD). 서버 시각은 UTC 라 그대로 쓰면 오전 9시까지 어제가 된다. */
export function todayKst(): string {
  return new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
}
