-- 배당 분석 페이지(/analysis/odds)용 연도별·등급별 배당 통계 뷰 (2026-12-17)
--
-- 배경 (2026-12-17 점검):
--   1) 페이지가 DB가 아니라 저장소 안의 고정 파일(src/data/race-data.json, 2026-03-02까지)을 읽고 있었다.
--   2) 등급 값이 2024년에만 들어 있어서, 화면에 "총 46,221경주"라고 써놓고 실제 그래프는 2024년 2,496경주만 계산했다.
--   3) 그 시절 팔지 않던 승식(예: 2017년 이전 삼쌍승)은 배당이 0으로 저장돼 있는데, 0까지 평균에 넣어 평균이 낮게 나왔다.
--
-- 규칙:
--   - 경륜장: 광명만 (race_odds 는 광명만 있음)
--   - 등급: races.grade 우선 → 없으면 race_sales.grade (kcycle 최종배당률 머리말)
--       races 와 race_sales 가 둘 다 있는 41,924경주 중 99.8% 일치 확인 (2026-12-17)
--       2003·2004·2026 은 races.grade 가 비어 있어 race_sales 값으로 채워진다.
--   - 승식별 평균·중앙값은 배당 0/NULL(그 승식 미발매) 을 빼고 계산. 몇 경주로 계산했는지 n_* 로 함께 준다.
--   - 이변: 단승 배당 10배 이상.
--   - grade = '전체' 행은 등급을 모르는 경주까지 포함한 연도 전체.

CREATE OR REPLACE VIEW public.odds_yearly_stats
WITH (security_invoker = on) AS
WITH base AS (
  SELECT
    EXTRACT(YEAR FROM o.date)::int AS year,
    COALESCE(NULLIF(r.grade, ''), NULLIF(s.grade, ''), NULLIF(o.grade_group, '')) AS grade,
    o.date,
    NULLIF(o.odds_win, 0)       AS win,
    NULLIF(o.odds_place_1st, 0) AS place1,
    NULLIF(o.odds_place_2nd, 0) AS place2,
    NULLIF(o.odds_quinella, 0)  AS quinella,
    NULLIF(o.odds_exacta, 0)    AS exacta,
    NULLIF(o.odds_trio, 0)      AS trio,
    NULLIF(o.odds_duet, 0)      AS duet,
    NULLIF(o.odds_trifecta, 0)  AS trifecta
  FROM public.race_odds o
  LEFT JOIN public.races r ON r.id = o.race_id
  LEFT JOIN public.race_sales s
    ON s.year = r.year AND s.round::text = r.round AND s.day = r.day AND s.race_no = r.race_no
  WHERE COALESCE(o.venue, '광명') = '광명'
)
SELECT
  year,
  CASE WHEN GROUPING(grade) = 1 THEN '전체' ELSE COALESCE(grade, '미분류') END AS grade,
  COUNT(*)::int AS races,
  MIN(date) AS first_date,
  MAX(date) AS last_date,
  ROUND(AVG(win)::numeric, 1)      AS avg_win,
  ROUND(AVG(place1)::numeric, 1)   AS avg_place1,
  ROUND(AVG(place2)::numeric, 1)   AS avg_place2,
  ROUND(AVG(quinella)::numeric, 1) AS avg_quinella,
  ROUND(AVG(exacta)::numeric, 1)   AS avg_exacta,
  ROUND(AVG(trio)::numeric, 1)     AS avg_trio,
  ROUND(AVG(duet)::numeric, 1)     AS avg_duet,
  ROUND(AVG(trifecta)::numeric, 1) AS avg_trifecta,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY win))::numeric, 1)      AS med_win,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY place1))::numeric, 1)   AS med_place1,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY place2))::numeric, 1)   AS med_place2,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY quinella))::numeric, 1) AS med_quinella,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY exacta))::numeric, 1)   AS med_exacta,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY trio))::numeric, 1)     AS med_trio,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY duet))::numeric, 1)     AS med_duet,
  ROUND((PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY trifecta))::numeric, 1) AS med_trifecta,
  COUNT(win)::int      AS n_win,
  COUNT(place1)::int   AS n_place1,
  COUNT(place2)::int   AS n_place2,
  COUNT(quinella)::int AS n_quinella,
  COUNT(exacta)::int   AS n_exacta,
  COUNT(trio)::int     AS n_trio,
  COUNT(duet)::int     AS n_duet,
  COUNT(trifecta)::int AS n_trifecta,
  COUNT(*) FILTER (WHERE win >= 10)::int AS upsets
FROM base
GROUP BY GROUPING SETS ((year, grade), (year));

GRANT SELECT ON public.odds_yearly_stats TO anon, authenticated;
