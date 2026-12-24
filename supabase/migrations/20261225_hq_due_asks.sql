-- 상황실: 약속·기한 날짜가 되면 화면이 먼저 묻는다
-- ask: 물어볼 문장(없으면 화면의 기본 문장), snooze_until: '아직 모름'을 누르면 다시 물을 날
alter table public.hq_events add column if not exists ask text;
alter table public.hq_events add column if not exists snooze_until date;

-- 약속 날짜가 미뤄졌을 때: 원래 약속은 '어김'으로 닫고 새 날짜의 약속을 만든다 (둘 다 되거나 둘 다 안 된다)
create or replace function public.hq_postpone(p_id bigint, p_due date, p_source text, p_today date)
returns bigint language plpgsql set search_path to '' as $$
declare o public.hq_events; n bigint;
begin
  select * into o from public.hq_events
    where id = p_id and kind = '약속' and outcome is null and voided_at is null for update;
  if not found then raise exception '이미 답했거나 약속이 아닌 기록입니다. 새로고침해주세요'; end if;
  if p_due <= o.due_on then raise exception '새 날짜는 원래 날짜보다 뒤여야 합니다'; end if;
  insert into public.hq_events(case_id, org, dept, kind, happened_on, due_on, body, label, verified, source_text, ask)
  values (o.case_id, o.org, o.dept, '약속', p_today, p_due,
    left(format('약속한 날짜를 %s에서 %s로 미뤘다. 원래 약속: %s',
      to_char(o.due_on, 'FMYYYY.FMMM.FMDD'), to_char(p_due, 'FMYYYY.FMMM.FMDD'), o.body), 2000),
    '상대 주장', '한쪽 진술', p_source, o.ask)
  returning id into n;
  update public.hq_events
    set outcome = '어김', outcome_note = '날짜를 ' || to_char(p_due, 'FMYYYY.FMMM.FMDD') || '로 미룸'
    where id = p_id;
  return n;
end $$;
revoke all on function public.hq_postpone(bigint, date, text, date) from public, anon, authenticated;
grant execute on function public.hq_postpone(bigint, date, text, date) to service_role;
