import OddsYearlyView from "@/components/analysis/OddsYearlyView";
import { getOddsYearlyStats } from "@/lib/odds-stats";

export const metadata = {
  title: "배당률 분석 | 7randoms",
  description: "경륜 연도별·등급별 배당률 분석 — 특선급이 정말 배당이 낮은가?",
};

// 배당은 매주 수집되므로 하루에 한 번 DB에서 다시 계산한 값을 가져온다
export const revalidate = 86400;

export default async function OddsAnalysisPage() {
  const stats = await getOddsYearlyStats();
  const totals = stats.filter((s) => s.grade === "전체");
  const totalRaces = totals.reduce((a, s) => a + s.races, 0);
  const first = totals[0];
  const last = totals[totals.length - 1];
  const fmt = (d: string) => d.substring(0, 7).replace("-", ".");

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:py-12">
      <div className="mb-8 sm:mb-10">
        <h1 className="text-2xl sm:text-3xl font-bold text-foreground">등급별 배당률 분석</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          연도를 고르면 그 해의 등급별 배당을 볼 수 있습니다. 예: 2024년 단승 배당은 보통(중앙값) 특선급 1.3배,
          선발급 1.6배였습니다.
        </p>
        <div className="mt-3 flex flex-wrap gap-2 text-xs text-muted-foreground">
          <span className="rounded-full bg-muted px-3 py-1">
            분석 기간: {fmt(first.firstDate)} ~ {fmt(last.lastDate)}
          </span>
          <span className="rounded-full bg-muted px-3 py-1">경륜장: 광명</span>
          <span className="rounded-full bg-muted px-3 py-1">등급: 선발 / 우수 / 특선</span>
          <span className="rounded-full bg-muted px-3 py-1">총 {totalRaces.toLocaleString()}경주</span>
        </div>
      </div>

      <OddsYearlyView stats={stats} />

      <section className="mt-8 rounded-xl border bg-muted/30 p-5 sm:p-6 text-sm text-muted-foreground">
        <h3 className="mb-3 font-bold text-foreground">분석 방법</h3>
        <ul className="space-y-2 list-disc list-inside">
          <li>
            <strong>배당 출처:</strong> 공공데이터포털(data.go.kr) 경륜 경주결과 API의 확정 배당, 광명{" "}
            {totalRaces.toLocaleString()}경주
          </li>
          <li>
            <strong>등급 출처:</strong> 경주결과의 경주 등급, 없으면 경륜 공식 홈페이지 최종배당률 화면의 등급
          </li>
          <li>
            <strong>평균과 보통(중앙값):</strong> 배당은 가끔 수백 배가 터져서 평균이 크게 부풀어 오릅니다. 그래서
            &quot;절반의 경주가 이 값보다 낮았다&quot;는 뜻의 중앙값을 함께 보여줍니다.
          </li>
          <li>
            <strong>발매하지 않은 승식:</strong> 그 해에 팔지 않은 승식(예: 2017년 11월까지의 삼쌍승)은 배당 0으로
            기록돼 있어 계산에서 뺐습니다. 표의 &quot;경주수&quot;가 실제로 계산에 쓴 경주 수입니다.
          </li>
          <li>
            <strong>이변:</strong> 1착 선수의 단승 배당이 10배 이상인 경주
          </li>
          <li>
            <strong>업데이트:</strong> 배당은 경주가 끝나고 며칠 안에 수집되고(늦어도 매주 수요일 새벽), 이 화면은 하루에 한 번 다시 계산됩니다.
          </li>
        </ul>
        <p className="mt-4 text-xs text-muted-foreground/70">
          * 현재 광명 경륜장 데이터만 포함되어 있습니다. 2020·2021년은 코로나로 경주 수가 적습니다.
        </p>
      </section>
    </div>
  );
}
