# 0002. 외부 스케줄러가 `workflow_dispatch`로 실행

- 상태: 채택
- 결정 시점: 2026-09

## 맥락

Story는 학생들이 식사 전에 볼 수 있도록 정해진 시각에 올라가야 합니다. GitHub Actions의 `schedule` 트리거는 실행 시작이 지연되거나 누락될 수 있고, 수동 실행과 다른 입력 경로를 갖게 됩니다.

## 결정

- cron-job.org가 Asia/Seoul 기준 매일 정한 시각에(기본값 22:00 Story, 18:00 주간 피드 확인) GitHub REST API로 `workflow_dispatch`를 호출합니다. workflow에는 `schedule`을 두지 않습니다.
- 예약 호출과 수동 실행은 같은 입력(`restaurant`, `date`, `preview` 등)을 사용합니다.
- 두 게시 workflow는 같은 `concurrency` 그룹을 공유해 한 계정에 동시에 게시하지 않습니다.

## 결과

- 시각은 cron-job.org의 예약과 운영 설정 두 곳에 있습니다. 텔레그램 봇이 cron-job.org의 API로 둘을 함께 바꾸므로(2026-12-30) 사이트에서 따로 고치지 않습니다. 시각을 Supabase의 `pg_cron`으로 옮기면 키 하나가 줄지만, 실행이 시작됐는지 확인하는 쪽과 시작하는 쪽이 같아져 함께 멈추므로 옮기지 않았습니다.
- 호출용 PAT(Actions 읽기/쓰기 권한)를 관리해야 합니다.
- 예약·수동 실행 모두 같은 기록과 Artifact를 남기므로 운영 확인 방법이 하나입니다. 설정 방법은 [자동화 가이드](../operations/automation.md)에 있습니다.
