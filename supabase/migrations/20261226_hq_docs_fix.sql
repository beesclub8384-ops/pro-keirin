-- 공공자료 고침 (검증에서 찾은 것)
-- 1) 날짜·주소만 바뀌면 조용히 고치고, 제목·요약이 바뀐 때만 다시 읽게 한다. 끝난 입법예고처럼 날짜가 사라지면 옛 날짜를 지킨다
-- 2) '놓친 글이 있을 수 있음'은 다음 날 사라지지 않고 30일 동안 보인다
-- 3) 하루 빠진 것을 그날 아침에 알 수 있게 25시간으로 줄인다
create or replace function public.hq_ingest(p_source text, p_runner text, p_docs jsonb, p_gap boolean, p_dropped int)
returns int language plpgsql set search_path = '' as $$
declare v_first boolean; v_added int;
begin
  perform pg_advisory_xact_lock(hashtext('hq_ingest:' || p_source));
  v_first := not exists (select 1 from public.hq_checks where source = p_source and ok);
  create temp table if not exists hq_in (ext_id text, kind text, title text, posted_on date, url text, summary text, hit boolean, words text[]) on commit drop;
  delete from pg_temp.hq_in where true;
  insert into pg_temp.hq_in select * from jsonb_to_recordset(p_docs)
    as x(ext_id text, kind text, title text, posted_on date, url text, summary text, hit boolean, words text[]);
  update public.hq_docs d set posted_on = coalesce(x.posted_on, d.posted_on), url = x.url, hit = d.hit or coalesce(x.hit, false), words = coalesce(x.words, '{}')
    from pg_temp.hq_in x where d.source = p_source and d.ext_id = x.ext_id
      and (d.url <> x.url or d.posted_on is distinct from coalesce(x.posted_on, d.posted_on) or (x.hit and not d.hit));
  update public.hq_docs d set old_title = d.title, title = x.title, summary = coalesce(x.summary, d.summary),
      changed_at = now(), grade = null, grade_note = null, graded_at = null
    from pg_temp.hq_in x where d.source = p_source and d.ext_id = x.ext_id
      and (d.title <> x.title or (x.summary is not null and d.summary is distinct from x.summary));
  with r as (
    insert into public.hq_docs as d (source, ext_id, kind, title, posted_on, url, summary, hit, words, backlog)
    select p_source, x.ext_id, x.kind, x.title, x.posted_on, x.url, x.summary, coalesce(x.hit, false), coalesce(x.words, '{}'),
           v_first and coalesce(x.posted_on < (now() at time zone 'Asia/Seoul')::date - 7, true)
    from pg_temp.hq_in x on conflict (source, ext_id) do nothing returning d.backlog
  ) select count(*) filter (where not backlog) into v_added from r;
  insert into public.hq_checks(source, runner, ok, seen, added, dropped, gap)
  values (p_source, p_runner, true, jsonb_array_length(p_docs), v_added, p_dropped, p_gap);
  return v_added;
end $$;
alter table public.hq_sources alter column stale_hours set default 25;
create or replace view public.hq_source_state with (security_invoker = true) as
select s.key, s.org, s.name, s.url, s.auto, s.note, o.checked_at as last_ok_at,
  case when l.ok then null else l.error end as error,
  coalesce(o.added, 0) as added, coalesce(o.dropped, 0) as dropped,
  exists (select 1 from public.hq_checks g where g.source = s.key and g.gap and g.checked_at > now() - interval '30 days') as gap,
  case when not s.auto then '사람이 확인'
       when o.id is null or not l.ok or o.checked_at < now() - make_interval(hours => s.stale_hours) then '확인 못 함'
       when o.added > 0 then '새 자료 있음' else '새 자료 없음' end as state
from public.hq_sources s
left join lateral (select * from public.hq_checks where source = s.key order by id desc limit 1) l on true
left join lateral (select * from public.hq_checks where source = s.key and ok order by id desc limit 1) o on true
where s.active;
