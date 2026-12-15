# CURRENT_TASK: 노조 분석 페이지 (/union-stats)

> 상태: **구현 완료 · 배포 후 사이트 확인 대기** (2026-12-15 OK 받고 작업)
>
> 검증 결과 (클라우드 작업 환경):
> - tsc 통과 / lint: 새 파일 오류 0 (기존 master 오류 80개는 그대로, 이번 변경과 무관) / check:guards 통과
> - build: Google Fonts·Supabase 접속이 막힌 환경이라 글꼴 가짜 응답 + 가짜 env 로 `next build --webpack` 통과. /api/union-stats(ƒ), /union-stats(○) 생성 확인
> - 로컬 서버 curl: GET 405 / 비밀번호 없음·틀림 401 / auth 200 / 잘못된 연도 400
> - 탭① 숫자: 코드와 같은 규칙의 SQL 로 완료 기준과 전부 일치
> - 탭②: SQL 로 일치 확인. **API(PostgREST 임베드 조회)를 실제 DB에 붙인 확인은 못 함** — 이 환경에서 supabase.co 접속 차단. 배포 후 사이트에서 987경주 확인 필요
> - 새 코드의 한글 단어 전부를 union_affiliation 이름과 대조 → 실명 0건
> 작성: 2026-12-15 / 기준 커밋 5c853ae (origin/master 최신)
> plan-agent.mjs 는 ANTHROPIC_API_KEY(.env.local) 가 이 작업 환경에 없어 실행하지 못했고, 같은 항목으로 직접 작성함.

## 1. 작업 목표

`public.union_affiliation`(593행, 이미 입력 완료 — **다시 만들지 않음**)을 기반으로
비밀번호로 보호되는 노조 분석 화면 `/union-stats` 를 만든다. 탭 4개:

1. 등급별 노조 비율 (2027상 등급 있는 585명)
2. 광명 우수 편성 분석 (연도 선택, 기본 2026)
3. 선수별 분류 (593명, 필터·검색)
4. 1노조 권역별 명단

## 2. 사전 확인 결과 (2026-12-15 SQL 실측 — 지시서 검증값과 전부 일치)

| 항목 | 실측 |
|---|---|
| union_affiliation 행 수 | 593 (PK racer_id) |
| union_label | 1노조 345 / 2노조 231 / 3노조 7 / 미가입 10 |
| camp | '1' 352 / '2' 241 / null 0 |
| union1_branch 있음 | 340 (권역 값 38종) |
| is_estimate | 5 |
| grade_2027h1 있음 | 585 (값: SS,S1~S3,A1~A3,B1~B3) |
| 2026 광명 race_type | 선발/선발결승/선발준결/**우수 987**/우수결승 48/우수준결 15/특선… → `eq('race_type','우수')` 로 정확히 987 |
| 2026 광명 기간 | 2026-01-02 ~ 2026-12-13 |
| 우수 구성(1진영:2진영) | 4:3 682 · 3:4 219 · 0:7 42 · 7:0 27 · 3:3 11 · 5:2 3 · 2:5 2 · 0:6 1 → 합 987 |
| 미상(union_affiliation 없음) | 0 |
| 2진영 자리 | 3,271 ÷ 6,897 = 47.4% |
| FK | races.page_id→pages, entries.dc_race_id→races (임베드 조인 가능) |

※ 기존 `/api/data/union-stats`(공개, racer_profiles.union_type 기반)·`/data/union-battle` 은 **별개 기능이며 건드리지 않는다.** 이름이 비슷하므로 새 API 경로는 지시서대로 `/api/union-stats`(data 밑 아님).

## 3. 구현 단계

### 3-1. API `src/app/api/union-stats/route.ts` (신규)
- `/api/records` 와 같은 구조: `POST { action, password, ... }`
  - `RECORDS_PASSWORD` 미설정 → 500, 불일치 → 401. **모든 action 이 이 관문 뒤**에 있음.
  - `GET` 등 다른 메서드는 export 하지 않음 → 405. 비밀번호 없이 데이터가 나가는 경로 없음.
  - `export const dynamic = "force-dynamic"` (빌드 시점 실행·캐시 방지)
- `createAdminClient()` 만 사용(서버 전용). 클라이언트에서 Supabase 직접 조회 없음.
- action:
  - `auth` → `{ ok: true }`
  - `summary` → 탭① 표 2개(등급 × 노조 인원, 등급 × 진영 인원) + 미부여 인원 노조별 + 추정 인원. **집계는 서버에서** 하고 숫자만 내려보냄. 소계(특선 SS~S3 / 우수 A1~A3 / 선발 B1~B3)·합계 포함.
  - `formation` (year) → 탭②. year 는 정수·2000~현재연도 검증, 아니면 400.
    - 조회: `decision_card_races` 를 `decision_card_pages!inner(date,round,day,venue,year)` + `decision_card_entries(racer_id,is_absent)` 임베드로 가져옴. 필터 `pages.venue='광명'`, `pages.year=year`, **`race_type eq '우수'`** (like 금지).
    - `fetchAllRows(... .order('id'), { orderedBy: 'id' })` — races.id 고유.
    - 선수 판정: `is_absent === true` 제외(null 은 출전으로 취급 — SQL `coalesce(false)` 와 동일 결과 확인함). camp '1'/'2' 로 세고, **union_affiliation 에 없거나 camp 가 비면 "미상"** 으로 따로 셈(1진영 처리 금지).
    - 응답: 경주 수, 구성별(`c1:c2`, 미상 있으면 `c1:c2+미상n` 으로 별도 키) 경주 수, 7명/6명/기타 인원 구분, 2진영 자리 비율(전체 / 7:0·0:7 제외), 7:0·0:7 경주 목록(날짜·회차·일차·경주번호), 미상 인원 합계, 데이터 기간(min~max date).
    - 임베드 entries 개수는 경주당 최대 7~9 → PostgREST 기본 limit 영향 없음.
  - `racers` → 593행 전체(탭③④용). `fetchAllRows(... .order('racer_id'), { orderedBy: 'racer_id' })`. updated_at 은 제외.
- 공통 헬퍼: union_affiliation 전체 조회 함수 1개(summary/formation/racers 가 공유).
- 데이터 건수 방어: summary/racers 응답에 `count` 를 넣어 화면에 "총 N명" 으로 표시 → 잘림이 눈에 보이게.

### 3-2. 화면 `src/app/union-stats/page.tsx` (신규, "use client")
- `/records` 와 같은 로그인: 비밀번호는 React state 에만 보관(localStorage·쿠키 없음), 401 → "비밀번호가 틀렸습니다".
- 로그인 후 `summary` + `racers` 를 받고, 탭② 진입/연도 변경 시 `formation` 호출.
- 상단 공통 안내문: "노조 분류는 2026.12.14 사무국 확정 기준. 2026년 경주 전체에 그대로 적용하므로 연중 가입·탈퇴는 반영되지 않음."
- 탭: 기존 `src/components/ui/tabs.tsx` 사용. 표: `table.tsx`.
- 탭①: 등급 행(SS,S1,S2,S3,특선소계,A1~A3,우수소계,B1~B3,선발소계,합계) × 1노조/2노조/3노조/미가입 인원·% 표 + 같은 행 × 진영1/진영2 표. 메모: 미부여 8명(1노조 7, 2노조 1)·31기 신인 5명 1노조 추정 — **숫자는 API 값으로 표시**(하드코딩 안 함).
- 탭②: 연도 선택(기본 2026) → 구성별 경주 수·비율 표(4:3, 3:4, 7:0, 0:7, 5:2, 2:5, 6명 경주 행 묶음, 그 외 구성이 생기면 "기타"로 자동 표시), 2진영 자리 비율 2줄, 7:0·0:7 목록, 미상 인원, 참고 계산 블록(2027 우수 144:126 → 7명 중 3.73:3.27 → 995경주면 약 730:265 — 이 줄은 탭① 2027 우수 진영값으로 계산해 표시).
- 탭③: 593명 표(이름, 선수번호, 2026하·2027상 등급, 노조, 진영, 1노조 권역, 근거(source/note), 추정 여부) + 노조·진영·등급 필터 + 이름 검색. 등급 정렬은 낮→높 원칙에 맞춰 B→A→S 순 선택지.
- 탭④: union1_branch 별 인원·이름(2027상 등급) 목록 + 출처 문구: 한국경륜선수노조 네이버 블로그 「권역(지부) 소개」(2024.3.6 작성 후 수정본), 2026.12.14 캡처 추출. "강남신사"는 꼬리표가 흐려 추정.
- 모든 조회는 실패 시 빨간 에러 문구로 표시(무음 실패 금지).

### 3-3. `src/components/Header.tsx`
- `{ label: "문서함", href: "/records" }` 바로 뒤에 `{ label: "노조 분석", href: "/union-stats" }` 1줄 추가.

## 4. 변경될 파일

| 파일 | 변경 |
|---|---|
| `src/app/api/union-stats/route.ts` | 신규 |
| `src/app/union-stats/page.tsx` | 신규 |
| `src/components/Header.tsx` | 메뉴 1줄 추가 |
| `CURRENT_TASK.md` | 이 계획서 |

DB·마이그레이션·scripts/·workflows 변경 없음.

## 5. 완료 기준 (검증 가능한 숫자)

- 탭①: S 82(19/58/1/4, 진영 23:59) · A 270(142/121/3/4, 144:126) · B 233(177/51/3/2, 178:55) · 합계 585(338/230/7/10, 345:240). 2노조: SS5 S1 19 S2 20 S3 14 A1 58 A2 38 A3 25 B1 17 B2 17 B3 17.
- 탭②(2026): 987경주 / 4:3 682, 3:4 219, 7:0 27, 0:7 42, 5:2 3, 2:5 2 / 6명 3:3 11, 0:6 1 / 2진영 3,271÷6,897=47.4% / 미상 0 / 0:7 은 7회차(2.13~15) 12경주, 26회차(6.26~28) 8경주.
- 탭③ 593명, 탭④ 권역 합 340명.
- `npx tsc --noEmit` / `npm run lint` / `npm run build` / `npm run check:guards` 통과.
- 비밀번호 없이·틀린 비밀번호로 POST → 401, GET → 405 (curl 확인).
- 코드·JSON·테스트에 실명 0건: `git diff` 에 대해 union_affiliation 이름 목록으로 grep 해서 0건 확인.

## 6. 예상 위험 요소

1. **푸시 권한**: 이 작업 환경(클라우드)에서는 GitHub 푸시가 거부됨(Claude GitHub App 미설치). → 커밋까지 만들고 패치 파일로 전달하거나, 태양님 PC의 Claude Code 에서 pull/push 해야 할 수 있음.
2. **배포 후 확인**: RECORDS_PASSWORD 를 제가 모르므로 사이트 숫자 확인은 태양님이 직접 하거나 비밀번호를 받아야 함. 대신 같은 숫자를 SQL 로 대조해 둠.
3. 로컬에 `.env.local` 이 없어 `npm run build` 는 env 없이 돌림 → 새 라우트는 요청 시점에만 env 를 읽으므로 빌드 영향 없음(확인 예정).
4. **분류 기준이 두 개가 됨 (승인: 이번 작업은 분리, 기존 화면은 그대로)**
   - 기존 `/data/union-battle`·`/data/racer-search`(→ `/api/data/union-stats`)는 `racer_profiles.union_type` 기준이고, pkru 외 전부(korru·빈값·미매칭)를 1노조로 셈. 이름으로 매칭.
   - 새 `/union-stats` 는 `union_affiliation`(2026.12.14 확정) 기준.
   - 선수번호로 대조하면 593명 중 약 27명이 다름: 3노조 7(기존=1노조), 미가입 6(기존=1노조), 2노조 14(프로필 없음 → 기존=1노조일 가능성). 기존은 이름 매칭이라 실제 차이는 다소 다를 수 있음.
   - → 사이트 안에서 두 화면 숫자가 다르게 보임. 기존 화면을 새 기준으로 바꾸는 것은 **별도 작업**.
5. 탭②는 연도마다 경주 ~1,000건 + 임베드 entries 를 읽음 → 응답 1~2초 예상. 캐시는 넣지 않음(비밀번호 보호 데이터라 공유 캐시 금지).

## 7. 실수할 수 있는 부분 (지시서 4번 + 추가)

- 정렬 없는 페이지네이션 → 모든 fetchAllRows 에 고유키 `.order()` (races.id / union_affiliation.racer_id).
- `is_absent` 누락 → 결장 선수까지 세면 7명이 넘는 경주가 생김. 화면에 "7명·6명 외 인원" 경주가 있으면 따로 표시해 드러나게 함.
- `race_type like '우수%'` → 결승 48·준결 15 가 섞여 1,050 이 됨. `eq('우수')` 만.
- 미상 선수를 1진영으로 → 별도 카운트, 구성 키도 분리.
- 실명 하드코딩 → 화면 데이터는 전부 API 응답. 예시·주석에도 실명 금지.
- `camp` 가 text('1'/'2') 임 → 숫자 1 과 비교하지 않음.
- 임베드 필터는 `!inner` 가 없으면 venue/year 필터가 부모 행을 거르지 않음(전 경주가 pages=null 로 섞여 나옴) → `!inner` 필수, 그리고 결과 경주 수가 SQL 987 과 같은지 확인.
- 등급 소계 순서 표기는 지시서 순서(특선→우수→선발) 그대로 따름 — 프로젝트 기본 원칙(낮→높)과 다르므로 지시서를 우선함. 다른 순서를 원하시면 말씀 주세요.
