# 설계 결정 기록 (ADR)

되돌리기 어렵거나 여러 모듈에 영향을 주는 결정을 짧게 남깁니다. 형식은 맥락 → 결정 → 결과이며, 결정이 바뀌면 기존 문서를 지우지 않고 상태를 `대체됨`으로 바꾼 뒤 새 ADR을 추가합니다.

| 번호 | 결정 | 상태 |
| --- | --- | --- |
| [0001](0001-render-with-headless-chromium.md) | HTML/CSS 템플릿을 headless Chromium으로 렌더링 | 채택 |
| [0002](0002-external-scheduler-dispatch.md) | 외부 스케줄러가 `workflow_dispatch`로 실행 | 채택 |
| [0003](0003-weekly-republish-and-replacement.md) | 주간 피드는 미래 메뉴 추가 시에만 재게시하고 이전 게시물을 교체 | 채택 |
| [0004](0004-optional-ai-decoration.md) | AI 음식 일러스트는 게시를 막지 않는 선택적 장식 | 채택 |
| [0005](0005-layered-architecture.md) | 계층형 구조와 브라우저/Node.js 경계 | 채택 |
| [0006](0006-food-illustration-library.md) | Story 음식 그림은 미리 만든 보관함에서만 고르고, 끼니 띠에 접시로 놓음 | 채택 |
| [0007](0007-gemini-api-for-missing-dishes.md) | 보관함에 없는 음식은 Gemini API로 한 번만 그려 쌓음 | 채택 |
| [0008](0008-wave-mascot-poses.md) | 물결 위 해양이 자세는 Gemini 앱에서 한 번 그려 저장소에 둠 | 채택 |
| [0009](0009-semester-only-publishing.md) | 학기 중에만 자동 게시하고, 학기 날짜는 학사일정에서 읽음 | 대체됨(0011) |
| [0010](0010-holiday-closures.md) | 쉬는 날은 공휴일 달력과 계산으로 판단해 휴무로 표시 | 채택(방학 문구는 0011) |
| [0011](0011-vacation-publishing.md) | 방학에도 게시하고, 식단이 없는 식당은 쉼 | 채택 |
| [0012](0012-one-weekly-post-per-restaurant.md) | 주간 게시물은 식당마다 하나씩 올림 | 채택 |
| [0013](0013-settings-in-an-actions-variable.md) | 운영 설정은 GitHub Actions 변수 하나에 두고 텔레그램 봇으로 바꿈 | 채택 |
| [0014](0014-operator-typed-menus.md) | 운영자가 적은 식단을 학교 식단보다 먼저 씀 | 채택 |
