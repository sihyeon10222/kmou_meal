# 0005. 계층형 구조와 브라우저/Node.js 경계

- 상태: 채택
- 결정 시점: 2026-12

## 맥락

이 프로젝트는 웹 서버가 없는 배치 애플리케이션이지만 코드 일부는 `page.evaluate`로 브라우저 안에서 실행됩니다. 브라우저 코드가 Node.js 모듈이나 서버 코드를 참조하면 타입 검사는 통과해도 렌더링 중에 실패합니다. 기존 `frontend/backend/shared` 구분은 웹 애플리케이션을 연상시키고 의존 방향을 드러내지 못했습니다.

## 결정

- `commands → services → clients · renderer → templates · domain` 방향의 계층으로 나누고, `config`·`utils`는 공용 하위 계층으로 둡니다.
- `templates`와 `domain`은 Node.js·서비스 SDK·서버 계층을 가져올 수 없습니다. ESLint `no-restricted-imports`와 DOM 타입만 쓰는 `config/tsconfig.browser.json`으로 강제합니다.
- 실행 정책(`services/*/run.ts`)은 조회·렌더·게시 함수를 주입받아 브라우저와 네트워크 없이 단위 테스트합니다.
- 테스트는 `tests/unit`(src와 같은 경로)과 `tests/integration`(Chromium 렌더링)으로 나눕니다.

## 결과

- 변경 위치를 계층 이름으로 찾을 수 있고, 경계 위반은 lint·typecheck 단계에서 실패합니다.
- 계층별 책임과 폴더 트리는 [아키텍처](../architecture/README.md)에 있습니다.
