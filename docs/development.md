# 직접 실행하기와 개발

로컬에서 이미지를 만들어 보거나, 실제 게시를 설정하거나, 코드를 고칠 때 보는 문서입니다. 무엇을 하는 프로젝트인지는 [README](../README.md)에 있습니다.

## 빠르게 시작하기

**Node.js 24.x**, npm과 Chromium이 필요합니다. 인증 정보 없이 식단 조회와 기본 미리보기를 사용할 수 있습니다.

```bash
git clone https://github.com/sihyeon10222/kmou_meal.git
cd kmou_meal
npm ci
npx playwright install chromium
npm run preview
```

Linux에서는 `npx playwright install --with-deps chromium`으로 브라우저와 시스템 라이브러리를 설치합니다. WebStorm에서는 프로젝트 폴더를 열고 내장 터미널에서 같은 명령을 실행합니다.

결과는 실행한 디렉터리의 `output/`에 저장됩니다. 템플릿·폰트·캐릭터 경로는 실행 디렉터리와 무관하게 해석합니다.

## 명령과 옵션

| 명령 | 동작 |
| --- | --- |
| `npm run preview` | 오늘 모든 식당 Story 미리보기 |
| `npm run story` | 오늘 모든 식당 Story 실제 게시 |
| `npm run feed -- --preview` | 대상 주간 피드 미리보기 |
| `npm run feed` | 대상 주간 피드 실제 게시 |

`npm start`는 `npm run story`와 같습니다. 실제 게시에는 아래 [실제 게시 설정](#실제-게시-설정)이 필요합니다.

```bash
# 승선생활관 전체 Story 미리보기
npm run preview -- --restaurant badaro

# 지정한 날짜의 기숙사 저녁 미리보기
npm run preview -- --restaurant dormitory --meal dinner --date 2026-10-20

# 특정 주차의 학식 피드 미리보기
npm run feed -- --preview --restaurant snack --week 2026-W43
```

| 옵션 | 사용 범위와 값 |
| --- | --- |
| `--restaurant` | `all`, `dormitory`, `badaro`, `snack`, `teacher` |
| `--date YYYY-MM-DD` | 한국시간 기준 날짜. Feed는 월~토에 해당 주, 일요일에 다음 주를 선택. 식당과 날짜를 모두 비운 실제 Feed 실행은 운영 설정의 주간 게시 요일을 따름 |
| `--preview` | 이미지 생성만 수행. Supabase·Instagram·게시 기록에 접근하지 않음 |
| `--meal` | Story 전용. `full`, `breakfast`, `lunch`, `dinner`. 개별 끼니는 식당을 지정해야 함 |
| `--art` | Story 전용. `library`, `generate`, `cache`, `off`. `STORY_ART_MODE=auto`는 [운영 설정](operations/automation.md#운영-설정)을 따름 |
| `--week YYYY-Www` | Feed 전용. `--date`와 함께 사용하지 않음 |
| `--force` | 이미 올린 것도 다시 게시. Story는 하나 더 올라가고, 주간은 예전 게시물을 지움 |
| `--manual` | 자동 게시 설정과 관계없이 게시. 텔레그램 봇의 **지금 올리기**가 사용 |

| 식당 | 코드 | Story | 주간 피드 |
| --- | --- | --- | --- |
| 기숙사 | `dormitory` | 매일 세 끼 또는 선택한 끼니 | 월~일, 2장 파노라마 |
| 승선생활관 | `badaro` | 매일 세 끼 또는 선택한 끼니 | 월~일, 2장 파노라마 |
| 학식 | `snack` | 평일 네 코너 | 월~금, 1장 |
| 교직원식당 | `teacher` | 평일 세 끼 또는 선택한 끼니 | 월~금, 1장 |

Story는 **1080×1920 JPEG**, 피드는 **1080×1440 JPEG**입니다. 생활관 주간 피드는 2160×1440 마스터를 정확히 반으로 나눈 두 장으로 구성합니다.

음식 그림은 미리 만든 보관함 그림만 쓰는 `library`가 기본이며 외부 호출이 없습니다. `--art generate`는 Cloudflare Workers AI로 끼니의 대표 메뉴를 고르고, 보관함에 없는 음식을 Gemini API로 한 번 그려 Supabase에 쌓습니다. 두 서비스 인증이 필요하며, 실패하면 해양이가 대신 들어가고 게시는 계속됩니다. 자세한 고르기·배치 방식은 [음식 그림 문서](architecture/story-art.md)를 참고하세요.

## 실제 게시 설정

`.env.example`을 복사해 `.env`를 만들고 다음 값을 입력합니다. GitHub Actions로 운영할 때는 같은 이름의 Repository Secrets를 등록합니다.

| 환경변수 | 용도 |
| --- | --- |
| `IG_ACCESS_TOKEN` | Instagram 게시 토큰 |
| `IG_USER_ID` | 게시 계정의 숫자 ID |
| `SUPABASE_URL` | Supabase 프로젝트 URL |
| `SUPABASE_SECRET_KEY` | Supabase Secret key(`sb_secret_…`) |
| `SUPABASE_BUCKET` | 이미지·게시 기록을 저장할 Public 버킷 |
| `CLOUDFLARE_ACCOUNT_ID` | 선택. 음식 일러스트 생성용 계정 ID |
| `CLOUDFLARE_API_TOKEN` | 선택. Workers AI 실행 토큰 |
| `GEMINI_API_KEY` | 선택. 보관함에 없는 음식 그림을 Gemini API로 그릴 때 쓰는 키(유료 등급) |

기능을 켜고 끄거나 표시할 시간·위치를 바꾸는 값은 비밀값이 아니라 [운영 설정](operations/automation.md#운영-설정)(`KMOU_SETTINGS`)에 둡니다.

게시 계정은 현재 `@kmou_meal`로 검증합니다. 다른 계정에서 운영하려면 Instagram 클라이언트의 [계정 검증](../src/clients/instagram/client.ts)을 함께 변경해야 합니다. 비밀값은 Git에 커밋하지 않습니다.

```bash
npm run check-setup
npm run secrets:sync -- sihyeon10222/kmou_meal
```

`check-setup`은 Instagram 계정과 Supabase 버킷을 조회합니다. `secrets:sync`는 같은 확인을 먼저 실행하고, 통과한 경우에만 로컬 환경변수를 GitHub Secrets에 등록합니다. 확인에 실패하면 어떤 Secret도 변경하지 않으므로 만료된 로컬 토큰이 운영 토큰을 덮어쓰지 않습니다. 로그인된 GitHub CLI(`gh`)가 필요합니다.

예약 실행(cron-job.org → `workflow_dispatch`)과 알림 이슈 설정은 [자동화 가이드](operations/automation.md), 잠금·오류 복구·디자인 계약은 [게시 정책](operations/publishing.md)에 있습니다.

## 코드 구조

```text
src/
├── commands/   CLI 진입점 (story · feed · check-setup · fetch-menu)
├── services/   Story·주간 피드 실행 정책 (조회 → 렌더 → 게시)
├── clients/    학교 식단 · Instagram · Supabase · Cloudflare · Gemini · GitHub 연동
├── renderer/   Playwright Chromium 렌더링 · AI 일러스트 합성
├── templates/  브라우저에서 실행되는 HTML · CSS · 레이아웃
├── domain/     데이터 계약 · 날짜 · 주간 완성 판정 (순수 함수)
├── config/ · utils/ · assets/
tests/          unit(브라우저 없음) · integration(Chromium) · fixtures
scripts/        빌드 · 벤치마크 · 디자인 미리보기 · 비밀값 동기화
docs/           아키텍처 · ADR · 운영 · 요구사항
```

계층별 책임과 의존 규칙(템플릿·도메인은 Node.js에 의존하지 않음)은 [아키텍처 문서](architecture/README.md), 주요 결정의 배경은 [ADR](adr/README.md)을 참고하세요.

## 검사와 빌드

```bash
npm run typecheck          # 전체 + 브라우저 전용 코드(DOM 타입만) 타입 검사
npm run lint               # ESLint, 계층 경계 규칙 포함
npm test                   # 전체 테스트 (test:unit · test:integration으로 나눠 실행 가능)
npm run build              # dist/ 생성
npm run benchmark -- <이름> # 고정 식단 렌더링 시간과 이미지 해시 측정
```

빌드는 이전 `dist/`를 정리하고 TypeScript 코드와 정적 자산을 `dist/`에 함께 생성합니다. 빌드 후에는 `node dist/commands/main.js story --preview`처럼 실행하며, 실행 환경에는 의존성과 Chromium도 필요합니다.

CI는 `typecheck → lint → test → build` 순서로 검증합니다. 템플릿·도메인 코드의 Node.js 의존은 별도 타입 검사와 ESLint로 막습니다. 벤치마크에 이전 결과 JSON 경로를 함께 넘기면 생성 이미지의 SHA-256이 같은지 비교합니다.

## 디자인 미리보기

```bash
npx tsx scripts/preview/weekly-design.ts
npx tsx scripts/preview/story-art.ts
npx tsx scripts/preview/weekly-completion.ts
```

차례로 `output/weekly-redesign/index.html`(글자 크기 단계·빈 메뉴·긴 메뉴·재게시 사례), `output/story-ai/index.html`(음식 그림·해양이 배치), 주간 완성·미완성·강제 재게시 예시를 만듭니다. 고정 예시 식단과 저장된 음식 그림을 사용하며 실제 게시를 실행하지 않습니다.

실제 조회한 학식 `WeeklyData` JSON과 변경 전 이미지를 비교하려면 첫 명령에 `--current-week-data <JSON 경로> --current-week-before <이미지 경로>`를 함께 지정합니다. 비교는 같은 식단으로 생성하며 추가 조회나 실제 게시를 하지 않습니다.

주간 메뉴 글자 크기·줄바꿈·완성 표시·변경 점의 규칙은 [주간 피드 정책](requirements/weekly-feed.md)에 있습니다.
