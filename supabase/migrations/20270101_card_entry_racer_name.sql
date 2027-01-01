-- 출주표에 적힌 선수 이름을 그대로 저장한다.
-- 선수 명단(racer_ids, racer_profiles)에 아직 없는 신인의 이름이 화면에서 빈칸이 되는 것을 막는다.
alter table public.decision_card_entries add column if not exists racer_name text;
comment on column public.decision_card_entries.racer_name is '출주표 원문의 선수 이름. 명단에 이름이 없을 때 화면에 쓴다 (2027-01-01 이전 행은 비어 있음)';
