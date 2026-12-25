-- 상황실 「공공자료」: 자료원(hq_sources), 모은 자료(hq_docs), 확인 기록(hq_checks).
-- src/lib/collect 가 넣고, 아침 확인(예약 작업)이 grade 를 매긴다. RLS 켜짐, 정책 0개.
-- 개인정보를 나중에 가려야 할 때 옛 내용이 남지 않도록 hq_audit 트리거는 붙이지 않는다.
create table public.hq_sources (
  key text primary key,
  org text not null,
  name text not null,
  url text not null check (url ~ '^https?://'),
  auto boolean not null default true,  -- false = 사람이 직접 열어 확인하는 곳
  note text,
  stale_hours int not null default 26,  -- 이만큼 성공이 없으면 '확인 못 함'
  active boolean not null default true
);
create table public.hq_docs (
  id bigint generated always as identity primary key,
  source text not null references public.hq_sources(key),
  ext_id text not null check (length(btrim(ext_id)) > 0),
  kind text not null,
  title text not null check (length(btrim(title)) > 0),
  posted_on date,
  url text not null check (url ~ '^https?://'),
  summary text,
  hit boolean not null default false,        -- 낱말 규칙에 걸림 (볼 만한 것)
  words text[] not null default '{}',
  backlog boolean not null default false,    -- 처음 채울 때 들어온 옛 자료. 알리지 않는다
  old_title text,
  changed_at timestamptz,
  first_seen_at timestamptz not null default now(),
  grade text check (grade in ('먼저','아침','보관')),  -- NULL = 아직 안 읽음
  grade_note text,
  graded_at timestamptz,
  inbox_id bigint references public.hq_inbox(id),
  case_id bigint references public.hq_cases(id),
  unique (source, ext_id)
);
create index hq_docs_todo_idx on public.hq_docs(id) where hit and grade is null;
create index hq_docs_list_idx on public.hq_docs(posted_on desc nulls last, id desc);
create table public.hq_checks (
  id bigint generated always as identity primary key,
  source text not null references public.hq_sources(key),
  checked_at timestamptz not null default now(),
  runner text not null check (runner in ('vercel','pc','manual')),
  ok boolean not null,
  seen int not null default 0,
  added int not null default 0,
  dropped int not null default 0,            -- 자료로 보였지만 못 읽은 줄
  gap boolean not null default false,        -- 놓친 글이 있을 수 있음
  error text,
  check (ok or error is not null)
);
create index hq_checks_source_idx on public.hq_checks(source, id desc);

-- 자료와 '읽었다'는 기록을 함께 저장한다 (둘 다 되거나 둘 다 안 됨). 돌려주는 값은 새 자료 수(옛 자료 제외)
create function public.hq_ingest(p_source text, p_runner text, p_docs jsonb, p_gap boolean, p_dropped int)
returns int language plpgsql set search_path = '' as $$
declare v_first boolean; v_added int;
begin
  perform pg_advisory_xact_lock(hashtext('hq_ingest:' || p_source));
  v_first := not exists (select 1 from public.hq_checks where source = p_source and ok);
  with r as (
    insert into public.hq_docs as d (source, ext_id, kind, title, posted_on, url, summary, hit, words, backlog)
    select p_source, x.ext_id, x.kind, x.title, x.posted_on, x.url, x.summary, coalesce(x.hit, false), coalesce(x.words, '{}'),
           v_first and coalesce(x.posted_on < (now() at time zone 'Asia/Seoul')::date - 7, true)
    from jsonb_to_recordset(p_docs) as x(ext_id text, kind text, title text, posted_on date, url text, summary text, hit boolean, words text[])
    on conflict (source, ext_id) do update
      set old_title = d.title, title = excluded.title, summary = excluded.summary, posted_on = excluded.posted_on, url = excluded.url,
          hit = d.hit or excluded.hit, words = excluded.words, changed_at = now(), grade = null, grade_note = null, graded_at = null
      where d.title <> excluded.title or d.summary is distinct from excluded.summary
    returning (xmax = 0) and not d.backlog as is_new
  ) select count(*) filter (where is_new) into v_added from r;
  insert into public.hq_checks(source, runner, ok, seen, added, dropped, gap)
  values (p_source, p_runner, true, jsonb_array_length(p_docs), v_added, p_dropped, p_gap);
  return v_added;
end $$;
revoke all on function public.hq_ingest(text,text,jsonb,boolean,int) from public, anon, authenticated;
grant execute on function public.hq_ingest(text,text,jsonb,boolean,int) to service_role;

-- 자료원별 지금 상태. 수집이 아예 안 돌아도 하루쯤 뒤 '확인 못 함'으로 드러난다
create view public.hq_source_state with (security_invoker = true) as
select s.key, s.org, s.name, s.url, s.auto, s.note, o.checked_at as last_ok_at,
  case when l.ok then null else l.error end as error,
  coalesce(o.added, 0) as added, coalesce(o.dropped, 0) as dropped, coalesce(o.gap, false) as gap,
  case when not s.auto then '사람이 확인'
       when o.id is null or not l.ok or o.checked_at < now() - make_interval(hours => s.stale_hours) then '확인 못 함'
       when o.added > 0 then '새 자료 있음' else '새 자료 없음' end as state
from public.hq_sources s
left join lateral (select * from public.hq_checks where source = s.key order by id desc limit 1) l on true
left join lateral (select * from public.hq_checks where source = s.key and ok order by id desc limit 1) o on true
where s.active;

do $$ declare t text; begin
  foreach t in array array['hq_sources','hq_docs','hq_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to service_role', t);
    execute format('create trigger %I before delete on public.%I for each row execute function public.hq_no_delete()', t||'_no_delete', t);
  end loop;
end $$;
revoke all on public.hq_source_state from anon, authenticated;
grant select on public.hq_source_state to service_role;
