# CURRENT_TASK: 상황실 (/hq)

> 상태: 구현 완료 (2026-12-24)

- 목적: 기관의 행동·약속·기한을 출처와 함께 기록하고, 예측을 채점하고, 대응안을 비교한다.
- 화면 `src/app/hq/page.tsx`, API `src/app/api/hq/route.ts`, 공용 값 `src/lib/hq.ts`
- 표: hq_cases / hq_events / hq_forecasts / hq_options / hq_watch / hq_audit (RLS 켜짐, 정책 0개, anon 권한 회수)
- 자동 점검은 DB 함수 `hq_signals(date)` 와 표 `hq_signal_acks`. 저장소가 public 이라 함수 본문은 여기 두지 않는다. DB 마이그레이션 기록(hq_signals, hq_signals_review_fixes, hq_signals_speed_newyear)에 있다.
- 비밀번호는 RECORDS_PASSWORD 를 문서함과 같이 쓴다.

## 지킬 것
- 저장소가 public 이다. 실제 사건 내용을 코드·문서에 쓰지 않는다. 자료는 DB 에만.
- 개인 이름과 노조 소속 칸을 만들지 않는다. 기관·부서까지만.
- '사실'은 출처 필수, 예측 원문 수정 불가, 기록 삭제 불가(취소 표시). DB 제약·트리거로도 막혀 있다.
- 외부 발송은 「공문」 탭의 메일만 된다(2026-12-28 사무국장 결정). 사람이 「승인하고 보내기」를 눌러야 나가고, 한 공문은 한 번만 나간다. 자동으로 보내는 기능은 넣지 않는다.
- 메일 로그인은 Vercel 환경변수 LETTER_SMTP_ID, LETTER_SMTP_PASS 로만 읽는다. 받는 사람 주소는 DB 표 hq_letter_assets 의 contacts 에만 둔다. 코드에 넣지 않는다.
- 공문 직인 그림과 보내는 사람 연락처는 DB 표 hq_letter_assets 에만 둔다. 코드에 넣지 않는다.

## 안 한 것
- 공개 자료 자동 수집(사이트별 허용 확인 필요), AI 초안 자동 작성, 개인별 로그인
