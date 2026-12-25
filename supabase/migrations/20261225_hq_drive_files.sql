-- 상황실: 구글 드라이브에서 이미 본 파일 목록. 아침 작업이 새 파일만 읽게 한다. RLS 켜짐, 정책 0개.
create table public.hq_drive_files (
  file_id text primary key,
  title text not null,
  seen_at timestamptz not null default now(),
  status text not null check (status in ('읽음','건너뜀','못 읽음')),
  note text
);
alter table public.hq_drive_files enable row level security;
revoke all on public.hq_drive_files from anon, authenticated;
grant select, insert, update on public.hq_drive_files to service_role;
create trigger hq_drive_files_no_delete before delete on public.hq_drive_files for each row execute function public.hq_no_delete();
