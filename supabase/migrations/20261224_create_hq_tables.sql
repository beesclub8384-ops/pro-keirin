-- 상황실(/hq) 표. 기관·조직의 공개 행동, 약속, 기한, 예측, 대응안을 기록한다.
-- ⚠️ 개인(기관 직원·선수) 이름이나 노조 소속을 넣는 칸은 일부러 만들지 않았다.
-- ⚠️ RLS 를 켜고 정책을 0개로 두며 anon/authenticated 권한도 회수한다.
--    서버(service role)의 /api/hq 로만 읽고 쓴다.

create table public.hq_cases (
  id bigint generated always as identity primary key,
  title text not null check (length(btrim(title)) between 1 and 200),
  orgs text[] not null default '{}',
  goal text,
  summary text,
  status text not null default '진행' check (status in ('진행','지켜보기','종료')),
  created_at timestamptz not null default now()
);

create table public.hq_events (
  id bigint generated always as identity primary key,
  case_id bigint references public.hq_cases(id),
  org text not null check (org in ('광명','창원','부산','교대노조','문체부','부산시','우리 조합','기타')),
  dept text,
  kind text not null check (kind in ('행동','약속','기한')),
  happened_on date,
  due_on date,
  due_confirmed boolean not null default false,
  body text not null check (length(btrim(body)) between 1 and 2000),
  label text not null check (label in ('사실','상대 주장','추정','의견')),
  verified text not null default '미확인' check (verified in ('미확인','한쪽 진술','교차확인')),
  source_text text,
  source_url text check (source_url is null or source_url ~ '^https?://'),
  record_id bigint references public.records(id),
  outcome text check (outcome in ('지킴','어김','끝남')),
  outcome_note text,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  constraint hq_events_fact_needs_source check (
    label <> '사실' or nullif(btrim(coalesce(source_text,'')),'') is not null
      or source_url is not null or record_id is not null),
  constraint hq_events_due_needed check (kind = '행동' or due_on is not null)
);
create index hq_events_case_idx on public.hq_events(case_id);
create index hq_events_due_idx on public.hq_events(due_on);

create table public.hq_forecasts (
  id bigint generated always as identity primary key,
  case_id bigint not null references public.hq_cases(id),
  statement text not null check (length(btrim(statement)) > 0),
  level text not null check (level in ('낮음','반반','높음')),
  reason text not null check (length(btrim(reason)) > 0),
  alternative text not null check (length(btrim(alternative)) > 0),
  wrong_if text not null check (length(btrim(wrong_if)) > 0),
  judge_on date not null,
  result text check (result in ('맞음','틀림','판정불가')),
  result_note text,
  judged_at timestamptz,
  created_at timestamptz not null default now()
);
create index hq_forecasts_case_idx on public.hq_forecasts(case_id);

create table public.hq_options (
  id bigint generated always as identity primary key,
  case_id bigint not null references public.hq_cases(id),
  tier text not null check (tier in ('약','중','강','안 함')),
  todo text not null check (length(btrim(todo)) > 0),
  gain text,
  cost text,
  reaction text,
  stop_when text not null check (length(btrim(stop_when)) > 0),
  status text not null default '검토' check (status in ('검토','채택','접음')),
  decided_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index hq_options_case_idx on public.hq_options(case_id);

create table public.hq_watch (
  id bigint generated always as identity primary key,
  name text not null,
  org text not null,
  url text,
  what text not null,
  every_days int not null check (every_days between 1 and 90),
  last_ok_on date,
  last_try_on date,
  last_result text check (last_result in ('변화 없음','변화 있음','확인 못 함')),
  last_note text,
  created_at timestamptz not null default now()
);

create table public.hq_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  table_name text not null,
  row_id bigint not null,
  action text not null,
  before jsonb,
  after jsonb
);

-- 예측 원문은 한 번 적으면 고칠 수 없다. 결과도 한 번만 적는다.
create function public.hq_forecast_lock() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.case_id,new.statement,new.level,new.reason,new.alternative,new.wrong_if,new.judge_on,new.created_at)
     is distinct from
     (old.case_id,old.statement,old.level,old.reason,old.alternative,old.wrong_if,old.judge_on,old.created_at)
  then raise exception '예측 원문은 고칠 수 없습니다. 새 예측을 추가하세요'; end if;
  if old.result is not null then raise exception '이미 채점한 예측입니다'; end if;
  return new;
end $$;
create trigger hq_forecast_lock before update on public.hq_forecasts
  for each row execute function public.hq_forecast_lock();

create function public.hq_write_audit() returns trigger language plpgsql set search_path = '' as $$
begin
  insert into public.hq_audit(table_name,row_id,action,before,after)
  values (tg_table_name, new.id, lower(tg_op),
          case when tg_op='UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end $$;

-- 지우기는 막는다. 잘못 적은 기록은 '취소' 표시로 남긴다.
create function public.hq_no_delete() returns trigger language plpgsql set search_path = '' as $$
begin raise exception '상황실 기록은 지울 수 없습니다'; end $$;

do $$ declare t text; begin
  foreach t in array array['hq_cases','hq_events','hq_forecasts','hq_options','hq_watch'] loop
    execute format('create trigger %I after insert or update on public.%I for each row execute function public.hq_write_audit()', t||'_audit', t);
  end loop;
  foreach t in array array['hq_cases','hq_events','hq_forecasts','hq_options','hq_watch','hq_audit'] loop
    execute format('create trigger %I before delete on public.%I for each row execute function public.hq_no_delete()', t||'_no_delete', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to service_role', t);
  end loop;
end $$;
