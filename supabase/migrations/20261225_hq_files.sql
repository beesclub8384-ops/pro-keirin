-- 상황실 자료함: 사무국장이 던져 넣은 파일·메모와 AI 초안. 원본은 비공개 버킷 hq-files.
-- 사람이 '맞음'을 눌러야 hq_events 등으로 간다. RLS 켜짐, 정책 0개.
insert into storage.buckets (id, name, public, file_size_limit) values ('hq-files','hq-files',false,31457280);
create table public.hq_files (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  memo text,
  paths text[] not null default '{}',
  names text[] not null default '{}',
  hashes text[] not null default '{}',
  bytes bigint not null default 0,
  status text not null default '대기' check (status in ('대기','읽는 중','초안','넣음','버림','실패')),
  error text,
  correction text,
  result jsonb,
  tries int not null default 0,
  started_at timestamptz,
  done_at timestamptz,
  handled_at timestamptz,
  case_id bigint references public.hq_cases(id),
  check (cardinality(paths) = cardinality(names)),
  check (cardinality(paths) > 0 or length(btrim(coalesce(memo,''))) > 0)
);
create index hq_files_status_idx on public.hq_files(status);
alter table public.hq_files enable row level security;
revoke all on public.hq_files from anon, authenticated;
grant select, insert, update on public.hq_files to service_role;
create trigger hq_files_no_delete before delete on public.hq_files for each row execute function public.hq_no_delete();
alter table public.hq_events add column file_id bigint references public.hq_files(id);
