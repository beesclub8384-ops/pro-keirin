-- 선수별 최신 등급: 저장 순서(id)가 아니라 경주 날짜 기준. 최근 120일을 먼저 보고, 없는 선수만 전체에서 찾는다.
create or replace function public.union_latest_grades(p_racer_ids text[])
returns table(racer_id text, grade_current text)
language sql stable
set search_path = ''
as $function$
  with ids as (select distinct unnest(p_racer_ids) as rid),
  recent as materialized (
    select distinct on (e.racer_id) e.racer_id, e.grade_current
    from public.decision_card_pages p
    join public.decision_card_races r on r.page_id = p.id
    join public.decision_card_entries e on e.dc_race_id = r.id
    where p.date >= current_date - 120
      and e.racer_id = any(p_racer_ids)
      and e.grade_current is not null
    order by e.racer_id, p.date desc, r.id desc
  )
  select recent.racer_id, recent.grade_current from recent
  union all
  select ids.rid, old.grade_current
  from ids
  cross join lateral (
    select e.grade_current
    from public.decision_card_entries e
    join public.decision_card_races r on r.id = e.dc_race_id
    join public.decision_card_pages p on p.id = r.page_id
    where e.racer_id = ids.rid and e.grade_current is not null
    order by p.date desc, r.id desc
    limit 1
  ) old
  where not exists (select 1 from recent x where x.racer_id = ids.rid)
$function$;

-- 광명 매출 연도·등급별 합계 (매출 통계 화면용)
create or replace function public.race_sales_yearly()
returns table(year integer, grade text, races bigint, total bigint)
language sql stable
set search_path = ''
as $function$
  select s.year, s.grade, count(*), coalesce(sum(s."s_합계"), 0)::bigint
  from public.race_sales s
  group by s.year, s.grade
$function$;
revoke execute on function public.race_sales_yearly() from public, anon, authenticated;
grant execute on function public.race_sales_yearly() to service_role;
