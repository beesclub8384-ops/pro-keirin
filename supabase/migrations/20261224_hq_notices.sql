-- 상황실: 부산·창원 누리집 공지 목록(hq_notices)과 확인 기록(hq_notice_checks).
-- scripts/fetch-hq-notices.ts 가 하루 한 번 넣는다. RLS 켜짐, 정책 0개.
create table public.hq_notices (
  id bigint generated always as identity primary key,
  org text not null check (org in ('광명','창원','부산')),
  board text not null,
  notice_no text,
  title text not null check (length(btrim(title)) > 0),
  posted_on date not null,
  url text not null check (url ~ '^https?://'),
  first_seen_at timestamptz not null default now(),
  unique (org, board, posted_on, title)
);
create table public.hq_notice_checks (
  id bigint generated always as identity primary key,
  org text not null check (org in ('광명','창원','부산')),
  board text not null,
  checked_at timestamptz not null default now(),
  ok boolean not null,
  seen int not null default 0,
  added int not null default 0,
  latest_on date,
  error text
);
do $$ declare t text; begin
  foreach t in array array['hq_notices','hq_notice_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to service_role', t);
    execute format('create trigger %I before delete on public.%I for each row execute function public.hq_no_delete()', t||'_no_delete', t);
  end loop;
end $$;
