-- 상황실: 매일 도는 공개 자료 확인 결과를 담는 임시함(hq_inbox)과 실행 기록(hq_runs).
-- 사람이 '사건에 넣기'를 눌러야 hq_events 로 간다. RLS 켜짐, 정책 0개.
create table public.hq_inbox (
  id bigint generated always as identity primary key,
  org text not null check (org in ('광명','창원','부산','교대노조','문체부','부산시','우리 조합','기타')),
  title text not null check (length(btrim(title)) between 1 and 200),
  body text not null check (length(btrim(body)) between 1 and 1000),
  source_name text not null check (length(btrim(source_name)) > 0),
  source_url text not null check (source_url ~ '^https?://'),
  published_on date,
  next_move text,
  other_view text,
  our_option text,
  status text not null default '새것' check (status in ('새것','넣음','버림')),
  created_at timestamptz not null default now(),
  handled_at timestamptz,
  unique (source_url)
);
create table public.hq_runs (
  id bigint generated always as identity primary key,
  ran_at timestamptz not null default now(),
  result text not null check (result in ('새 소식 있음','새 소식 없음','일부 확인 못 함','실패')),
  found int not null default 0,
  note text
);
do $$ declare t text; begin
  foreach t in array array['hq_inbox','hq_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to service_role', t);
    execute format('create trigger %I before delete on public.%I for each row execute function public.hq_no_delete()', t||'_no_delete', t);
  end loop;
end $$;
