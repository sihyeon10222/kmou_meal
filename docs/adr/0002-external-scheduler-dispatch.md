# 0002. 외부 스케줄러가 `workflow_dispatch`로 실행

- 상태: 채택
- 결정 시점: 2026-09

## 맥락

Story는 학생들이 식사 전에 볼 수 있도록 정해진 시각에 올라가야 합니다. GitHub Actions의 `schedule` 트리거는 실행 시작이 지연되거나 누락될 수 있고, 수동 실행과 다른 입력 경로를 갖게 됩니다.

## 결정

- cron-job.org가 Asia/Seoul 기준 매일 22:00(다음 날 Story)과 일~금 18:00(주간 피드 확인)에 GitHub REST API로 `workflow_dispatch`를 호출합니다. workflow에는 `schedule`을 두지 않습니다.
- 예약 호출과 수동 실행은 같은 입력(`restaurant`, `date`, `preview` 등)을 사용합니다.
- 두 게시 workflow는 같은 `concurrency` 그룹을 공유해 한 계정에 동시에 게시하지 않습니다.

## 결과

- 예약 시각을 바꾸려면 외부 서비스 설정을 수정해야 하며, 호출용 PAT(Actions 읽기/쓰기 권한)를 관리해야 합니다.
- 예약·수동 실행 모두 같은 기록과 Artifact를 남기므로 운영 확인 방법이 하나입니다. 설정 방법은 [자동화 가이드](../operations/automation.md)에 있습니다.
