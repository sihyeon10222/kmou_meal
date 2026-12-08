# 작업 지침

- 사용자가 별도로 테스트 실행을 요청하지 않으면 테스트를 실행하지 않는다. 필요한 빌드와 설치만 수행하고, 테스트 미실행 사실을 결과에 명시한다.
- Xcode 관련 작업은 연결된 모든 기기에 빌드 및 설치한다.

## 파일 구조와 모듈 경계

- 작업 전에 [docs/architecture/README.md](docs/architecture/README.md)를 읽고 현재 파일 배치와 계층 의존 규칙을 따른다.
- `src/templates`는 브라우저에서 실행되는 HTML·CSS·레이아웃 코드, `src/renderer`는 Chromium 렌더링 실행, `src/services`는 조회·게시 정책, `src/clients`는 외부 시스템 연동을 담당한다.
- `src/domain`에는 데이터 계약과 순수 함수만 둔다. `templates`·`domain`에서 Node.js·외부 서비스 SDK·서버 계층을 참조하지 않는다.
- 파일을 추가·이동하거나 책임을 변경하면 같은 작업에서 `docs/architecture/README.md`를 갱신한다.
- 구조 변경 시 import, CLI, 빌드 정적 자산, 테스트 수집, workflow Artifact·캐시 경로와 현재 문서 링크를 함께 확인한다.
- 디자인 공용 예시는 `tests/fixtures/design`, 실제 응답 회귀 자료는 `tests/fixtures/kmou`, 참고 원본은 `docs/design-references`에 둔다.
- 현재 정책은 README와 `docs/operations`, `docs/requirements`를 따른다. `docs/archive`와 과거 감사 문서는 현재 요구사항으로 적용하지 않는다.

## GitHub Actions Validate KMOU 실패 예방

- CI 정의는 `.github/workflows/ci.yml`을 확인한다. 현재 검증 순서는 `npm run typecheck && npm run lint && npm test && npm run build`이며, 앞 단계가 실패하면 뒤 단계는 실행되지 않는다. 빌드 성공만으로 CI 전체 성공을 단정하지 않는다.
- 실행 환경은 `.nvmrc`와 `package.json`에 맞는 Node.js 24, `npm ci`로 설치한 잠금 파일 기준 의존성을 사용한다. CI의 Chromium 설치 방식은 `.github/actions/setup/action.yml`을 따른다.
- 실패 로그는 마지막 종료 코드만 보지 말고 실패한 단계, 테스트 이름, assertion과 관련 소스를 함께 읽는다. 오류 처리 테스트에서 의도적으로 출력한 HTTP 오류·재시도 메시지를 실제 실패 원인으로 오인하지 않는다.
- 렌더링 CSS를 변경하기 전에 관련 `tests/integration/renderer/*.test.ts`를 읽고 색상·레이아웃 계약과 CSS 선택자 우선순위를 확인한다. 테스트 실행은 사용자가 요청한 경우에만 수행한다.
- 주간 재게시의 `.changed-menu`는 추가·수정된 메뉴 앞에 원형 점을 한 개 표시한다. 해당 식당의 주간 전체 식단이 완성이면 초록색 `#22c55e`, 미완성이면 기존 빨간색 `#ff5f5f`를 사용한다. 메뉴 글자는 기본체와 최초 게시의 글자색을 유지한다. 조식·중식·학식은 기존 짙은 색, 석식은 흰색이며 배경은 투명하다. 일반 메뉴·빈 식단 안내·최초 게시에는 점을 표시하지 않는다. 점과 글자 사이 공간을 폭 측정에 포함하고, 줄바꿈한 메뉴도 같은 들여쓰기를 유지한다. 초록 점의 지름은 0.3em, 빨간 점은 0.22em이며 기존 0.5em 들여쓰기 안에 절대 배치한다. 점을 키우려고 메뉴 폭이나 들여쓰기를 늘려 글자 크기를 줄이지 않는다. 제목 옆 날짜는 항상 검은색이다. `.update-notice`는 실제 갱신된 식당별로 초록색 `완성됨` 또는 빨간색 `업데이트됨`을 표시하고, `등록된 식단 없음`은 빨간색으로 실제 글자 기준 상하·좌우 중앙에 표시한다. 완성 판정은 지난 날짜를 포함하며 명시된 휴무·미운영은 등록된 내용으로 인정한다.
- 2026-10-20 제공 로그(`logs_106864389820.zip`)의 과거 실패 사례: 당시 빨간 메뉴 표시 계약에서 typecheck와 lint는 통과했으나 `tests/render-weekly.test.ts`의 `replacement colors only changed dishes red, matching the update notice`가 실패했다(205개 중 204개 통과). `templates/weekly.css`의 석식 전용 `#ff7a73` 규칙이 공통 색상을 덮어쓴 것이 원인이었다. 현재는 사용자 요청으로 변경 메뉴의 색상·이탤릭 강조를 메뉴 앞 상태별 색상 점으로 대체했다. 현재 계약 위반도 원인 CSS에서 수정하며, 통과시키기 위해 assertion을 삭제하거나 CI 검증을 생략하지 않는다.

- 구조 개편 후 주간 CSS는 `src/templates/weekly/styles.css`, 해당 회귀 검증은 `tests/integration/renderer/weekly.test.ts`에 있다. 위 실패 사례의 옛 경로는 당시 기록이다.
