-- 상황실 바깥 사본을 표 하나씩 나눠 받는 함수 (scripts/backup-hq.ts 가 부른다)
-- 왜: hq_backup_export() 는 모든 표를 한 번에 돌려줘서, 사본이 커지자 접속 통로의 8초 제한에 걸렸다 (2026-12-28 실패)
--   인자 없이 부르면: 가장 최근 사본의 날짜와 표 목록 { taken_on, tables: { 표: { n, taken_at } } }
--   날짜와 표 이름을 주면: 그 표 하나 { n, taken_at, rows }. 없으면 null
-- taken_at 은 받는 도중 사본이 다시 만들어졌는지 스크립트가 알아채는 데 쓴다
create or replace function public.hq_backup_export_part(p_taken_on date default null, p_table text default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when p_table is null then (
    select jsonb_build_object(
      'taken_on', max(s.taken_on),
      'tables', jsonb_object_agg(s.table_name, jsonb_build_object('n', s.n, 'taken_at', s.taken_at)))
    from hq_backup.snap s
    where s.taken_on = (select max(m.taken_on) from hq_backup.snap m)
  ) else (
    select jsonb_build_object('n', s.n, 'taken_at', s.taken_at, 'rows', s.rows)
    from hq_backup.snap s
    where s.taken_on = p_taken_on and s.table_name = p_table
  ) end
$$;

-- 서버 열쇠(service_role)로만 부를 수 있다. hq_backup_export() 와 같다
revoke all on function public.hq_backup_export_part(date, text) from public, anon, authenticated;
grant execute on function public.hq_backup_export_part(date, text) to service_role;
