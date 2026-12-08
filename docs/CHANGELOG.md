# 변경 이력

이 프로젝트의 주요 변경을 기록합니다. 형식은 [Keep a Changelog](https://keepachangelog.com/ko/1.1.0/)를, 버전은 [Semantic Versioning](https://semver.org/lang/ko/)을 따릅니다.

## [Unreleased]

### Changed

- Story 배치가 게시 전 준비(이미지 업로드, Instagram 컨테이너 생성·처리 대기)를 앞 Story의 게시와 겹쳐 진행합니다. 게시 요청은 그대로 순서대로 한 번에 하나만 보내며, 컨테이너 처리 완료 후 5초 대기는 이미 지난 시간만큼 줄어듭니다. 게시 기록 저장은 업로드·컨테이너 처리·게시 확인과 동시에 진행합니다. ([게시 정책](operations/publishing.md))
- 학교 식단 조회의 요청 제한 시간을 시도마다 10·20·45·45·45초로 바꿨습니다. 응답 없는 첫 요청을 45초 동안 기다리지 않고 일찍 재시도합니다. 시도 횟수와 재시도 간격은 그대로입니다.
- 주간 피드가 세 종류의 기록 확인·식단 조회·렌더링을 동시에 시작합니다. 한 종류의 학교 응답 지연이 다른 종류의 조회·게시와 겹치며, 게시는 그대로 순서대로 하나씩 합니다.
- Story 실행을 시작할 때 Chromium을 식단 조회와 동시에 띄웁니다.
- 게시 workflow와 CI의 공통 setup은 캐시된 브라우저가 바로 실행되면 apt 설치를 건너뜁니다. 대체 폰트는 브라우저와 함께 캐시합니다.
- README 대표 이미지를 계정 프로필 배너로 바꿨습니다. 기숙사·승선생활관 Story와 학식·교직원식당 주간 피드 화면을 함께 보여 줍니다.

### Added

- 계정 프로필 로고를 새로 그렸습니다. ‘밥’의 ㅏ를 해양이가 든 숟가락으로, 받침 ㅂ을 밥그릇으로 그렸고 배경은 석식 띠와 같은 네이비(`#1D4F9F`)입니다. 원본은 `docs/assets/logo.svg`, 업로드용은 `docs/assets/logo.png`입니다.

## [1.0.0] - 2026-12-08

### Changed

- Story와 주간 피드의 메뉴판을 같은 디자인으로 바꿨습니다. 끼니마다 화면 폭을 채우는 수심 색 띠(옅은 파랑 → 파랑 → 네이비)와 물결 경계, 물결에 걸친 유리 알약 라벨을 씁니다. 색·띠·라벨·빈 식단 안내는 `src/templates/common/design.css` 한 곳에서 정의합니다.
- 날짜는 제목보다 작은 굵은 파란색(`#2F6FD0`)으로 제목 글자의 세로 중앙에 맞추고, 빈 식단 안내는 옅은 네이비로 Story와 주간 피드에 똑같이 표시합니다. 빨강·초록은 재게시 점·안내·완성 체크에만 씁니다.
- 주간 재게시의 변경 점을 메뉴 글자 뒤로 옮겼습니다. 점은 글자 흐름 밖에 그려져 글자 크기·줄바꿈·행 높이에 영향을 주지 않습니다.
- 휴대폰에서 읽기 좋게 메뉴 글자를 키웠습니다. 주간 피드는 긴 메뉴명 때문에 요일 전체를 24px 밑으로 줄이지 않고 그 메뉴만 두 줄로 나누며(`+ * & /` 앞에서 먼저, 없으면 글자 수 가운데에서), Story는 최대 크기를 48px에서 54px로 올렸습니다. ([주간 피드 정책](requirements/weekly-feed.md))
- 소스를 계층형 구조(`commands` · `services` · `clients` · `renderer` · `templates` · `domain`)로 재배치하고 테스트를 `unit`과 `integration`으로 나눴습니다. ([ADR 0005](adr/0005-layered-architecture.md))
- Story 배치는 시작할 때 필요한 식단을 동시에 조회하고, 한 Story를 게시하는 동안 다음 Story를 렌더링합니다. 게시 순서와 한 번에 하나씩 게시하는 규칙은 그대로입니다.
- Instagram 컨테이너 상태 확인 간격을 1·1·2·3초 뒤 5초로 바꾸고, 캐러셀 자식 컨테이너의 처리 대기를 동시에 진행합니다.
- 주간 이미지 업로드, 점심·저녁 음식 이미지 생성, 주간 게시 기록 조회를 병렬로 처리합니다.
- 실제 게시에서는 Instagram 계정·Supabase 버킷 확인을 첫 식단 조회와 동시에 시작합니다.
- 통합 테스트가 파일마다 Chromium 하나를 공유하고 무거운 디자인 검증을 동시에 실행합니다. 로컬 전체 테스트 시간이 54초에서 34초로 줄었습니다.
- Daily·Weekly workflow의 사전 검증을 공용 액션으로 합치고, Playwright 브라우저 캐시를 Playwright 버전 기준으로 바꿨습니다.
- 런타임 의존성을 갱신했습니다: Playwright 1.65, Supabase JS 2.120, dotenv 18, sharp 0.35.6, undici 7.30. 의존성 갱신으로 생성 이미지가 달라지지는 않습니다.

### Fixed

- 캐릭터 이미지 읽기가 한 번 실패하면 같은 배치의 나머지 Story 장식도 계속 실패하던 문제를 고쳤습니다.
- `npm run secrets:sync`가 Instagram 계정·Supabase 버킷 확인을 통과한 뒤에만 GitHub Secrets를 갱신합니다. 만료된 로컬 토큰이 운영 토큰을 덮어쓰지 않습니다.

### Added

- Story의 해양이가 날마다 다른 표정·자세로 나옵니다. 원본에서 그린 변형 15종을 더해 16종을 날짜와 식당별로 무작위로 나눠 주며, 같은 날의 Story끼리는 겹치지 않습니다. ([음식 일러스트](architecture/story-art.md))
- 설계 결정 기록(ADR), 변경 이력, MIT 라이선스, 보안 정책, 이슈·PR 템플릿, Dependabot 설정을 추가했습니다.

## [0.6.0] - 2026-12-07

### Added

- 교체된 주간 게시물은 새 게시물이 확인된 뒤 자동으로 삭제합니다. 삭제에 실패하면 GitHub 이슈와 Actions Summary로 수동 삭제를 안내합니다.

### Changed

- Instagram 게시를 버전이 고정된 Graph API로 전환했습니다.
- 다음 날 Story를 한국시간 22:00에 게시합니다.
- 게시 workflow는 같은 커밋의 CI 성공 기록이 있으면 검증을 생략하고, Playwright 브라우저를 캐시합니다.
- 같은 실행에서 덮어쓴 주간 게시 기록을 CDN 캐시 없이 읽습니다.

### Fixed

- `<tr>` 없이 덧붙은 학식 빈 칸 행을 메뉴 행으로 읽던 문제를 고쳤습니다.

## [0.5.0] - 2026-11-06

### Added

- 재게시 이미지에 추가·수정된 메뉴 표시와 갱신 안내를 넣었습니다.
- 식당별 주간 식단 완성 여부를 초록 체크와 `완성됨`·`업데이트됨` 안내로 표시합니다.
- 주간 메뉴 글자 크기를 행마다 최대 세 단계로 실측 배분하고, 긴 괄호 안내는 줄바꿈합니다.
- CI를 수동으로 실행할 수 있습니다.

### Changed

- 재게시할 때 어제까지 등록된 메뉴는 이전 게시 내용을 유지합니다.
- 주간 피드를 승선생활관부터 게시합니다.
- Story 날짜를 영어 요일 약어로 표시합니다.
- 화면 표현, 외부 연동, 공통 데이터 계약을 모듈로 분리했습니다.
- AI 장식 실패는 게시 실패가 아닌 경고로 보고합니다.

## [0.4.0] - 2026-10-13

### Added

- Cloudflare Workers AI로 만든 음식 일러스트를 캐릭터 옆 말풍선으로 합성합니다. ([ADR 0004](adr/0004-optional-ai-decoration.md))
- 국민연금체 폰트를 포함하고 주간 피드 디자인을 새로 만들었습니다.
- ESLint와 이미지 해시를 비교하는 렌더링 벤치마크를 추가했습니다.

### Changed

- 배치마다 Chromium 하나를 재사용합니다.
- 주간 갱신 안내를 헤더로 옮기고 제목과 날짜를 정렬했습니다. Story 메뉴 간격을 고르게 배분합니다.
- 빈 끼니 문구를 `등록된 식단 없음`으로 통일했습니다.

### Fixed

- Story 게시와 학교 식단 조회의 일시 오류 재시도를 보강했습니다.
- Story 이미지 업로드의 일시 오류를 재시도하고 Storage 진단 정보를 남깁니다.

## [0.3.0] - 2026-09-29

### Added

- 주간 피드: 학식·교직원식당 통합 게시물과 기숙사 파노라마 캐러셀을 게시합니다.
- 승선생활관 Story와 주간 피드를 추가했습니다.
- 미래 끼니에 메뉴가 추가되면 주간 피드를 재게시합니다. ([ADR 0003](adr/0003-weekly-republish-and-replacement.md))

### Changed

- 실행 명령을 `story`와 `feed`로 정리했습니다.
- Story를 기숙사 → 승선생활관 → 학식 → 교직원식당 순서로 게시합니다.
- 월~토에는 해당 주를 주간 피드 대상으로 합니다.

### Fixed

- 빈 메뉴를 게시하지 않고 늦게 등록된 끼니를 합칩니다.

## [0.2.0] - 2026-09-19

### Added

- 학식(네 코너)과 교직원식당 Story, 조식 Story를 추가했습니다.
- 끼니별 배치 실행과 수동 기준일 입력을 추가했습니다.

### Changed

- 메뉴 길이에 맞춰 Story 레이아웃을 조정하고 세트 메뉴의 줄바꿈을 유지합니다.

### Fixed

- 학식 조회의 일시 오류를 진단 로그와 함께 재시도합니다.

## [0.1.0] - 2026-09-18

### Added

- 기숙사 식단을 조회해 1080×1920 Story를 렌더링하고 Supabase Storage와 Instagram Graph API로 게시합니다. ([ADR 0001](adr/0001-render-with-headless-chromium.md))
- 시간대별 Story 모드와 빈 끼니 안내를 추가했습니다.
- 외부 스케줄러가 `workflow_dispatch`로 실행하는 Daily workflow를 추가했습니다. ([ADR 0002](adr/0002-external-scheduler-dispatch.md))

[Unreleased]: https://github.com/sihyeon10222/kmou_meal/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/sihyeon10222/kmou_meal/compare/v0.6.0...v1.0.0
[0.6.0]: https://github.com/sihyeon10222/kmou_meal/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/sihyeon10222/kmou_meal/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/sihyeon10222/kmou_meal/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/sihyeon10222/kmou_meal/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/sihyeon10222/kmou_meal/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/sihyeon10222/kmou_meal/releases/tag/v0.1.0
