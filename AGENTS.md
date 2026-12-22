# 작업 지침

- 작업 중에는 사용자가 요청하지 않으면 테스트를 실행하지 않는다. main에 푸시하기 직전에 `npm run typecheck && npm run lint && npm test && npm run build`를 한 번 실행하고, 실패하면 고친 뒤 푸시한다. 문서만 바꿨으면 생략한다.

## 파일 구조와 모듈 경계

- 작업 전에 [docs/architecture/README.md](docs/architecture/README.md)를 읽고 현재 파일 배치와 계층 의존 규칙을 따른다.
- `src/templates`는 브라우저에서 실행되는 HTML·CSS·레이아웃 코드, `src/renderer`는 Chromium 렌더링 실행, `src/services`는 조회·게시 정책, `src/clients`는 외부 시스템 연동을 담당한다.
- `src/domain`에는 데이터 계약과 순수 함수만 둔다. `templates`·`domain`에서 Node.js·외부 서비스 SDK·서버 계층을 참조하지 않는다.
- 파일을 추가·이동하거나 책임을 변경하면 같은 작업에서 `docs/architecture/README.md`를 갱신한다. 되돌리기 어려운 설계 결정은 `docs/adr`에 기록한다.
- 구조 변경 시 import, CLI, 빌드 정적 자산, 테스트 수집, workflow Artifact·캐시 경로와 현재 문서 링크를 함께 확인한다.
- 디자인 공용 예시는 `tests/fixtures/design`, 실제 응답 회귀 자료는 `tests/fixtures/kmou`, 참고 원본은 `docs/design-references`에 둔다.
- 현재 정책은 README와 `docs/operations`, `docs/requirements`를 따른다.

## CI(Validate KMOU) 실패 예방

- CI 정의는 `.github/workflows/ci.yml`을 확인한다. 검증 순서는 `npm run typecheck && npm run lint && npm test && npm run build`이며, 앞 단계가 실패하면 뒤 단계는 실행되지 않는다. 빌드 성공만으로 CI 전체 성공을 단정하지 않는다.
- 실행 환경은 `.nvmrc`와 `package.json`에 맞는 Node.js 24, `npm ci`로 설치한 잠금 파일 기준 의존성을 사용한다. CI의 Chromium 설치 방식은 `.github/actions/setup/action.yml`을 따른다.
- 실패 로그는 마지막 종료 코드만 보지 말고 실패한 단계, 테스트 이름, assertion과 관련 소스를 함께 읽는다. 오류 처리 테스트에서 의도적으로 출력한 HTTP 오류·재시도 메시지를 실제 실패 원인으로 오인하지 않는다.
- 렌더링 CSS를 변경하기 전에 관련 `tests/integration/renderer/*.test.ts`를 읽고 색상·레이아웃 계약과 CSS 선택자 우선순위를 확인한다. 특히 석식처럼 특정 끼니 전용 선택자가 공통 색상 규칙을 덮어쓰지 않는지 확인한다.
- 주간 재게시의 변경 메뉴 점(`.changed-menu`)·완성 안내(`.update-notice`)·빈 식단 안내 계약은 [docs/requirements/weekly-feed.md](docs/requirements/weekly-feed.md)를 따른다. 주간 CSS는 `src/templates/weekly/styles.css`, 회귀 검증은 `tests/integration/renderer/weekly.test.ts`에 있다.
- 계약 위반은 원인 CSS·코드에서 수정한다. 통과시키기 위해 assertion을 삭제하거나 CI 검증을 생략하지 않는다.
