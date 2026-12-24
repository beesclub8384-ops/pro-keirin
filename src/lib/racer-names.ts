/**
 * 선수명 비교용 유틸.
 *
 * 두 글자 이름은 출처마다 공백 수가 다르다 ("허  남" / "허 남" / "허남").
 * 문자열을 그대로 비교하면 조용히 매칭이 빠지므로 공백을 없앤 키로 비교한다.
 */
export function nameKey(name: string | null | undefined): string {
  return (name ?? "").replace(/\s+/g, "");
}

/** DB 조회용 표기 후보. 두 글자 이름만 공백 0·1·2칸 표기를 모두 돌려준다. */
export function nameVariants(name: string): string[] {
  const key = nameKey(name);
  const chars = Array.from(key);
  if (chars.length !== 2) return Array.from(new Set([name, key]));
  const [a, b] = chars;
  return Array.from(new Set([name, key, `${a} ${b}`, `${a}  ${b}`]));
}
