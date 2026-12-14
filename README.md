# KMOU Meal

[![Validate KMOU](https://github.com/sihyeon10222/kmou_meal/actions/workflows/ci.yml/badge.svg)](https://github.com/sihyeon10222/kmou_meal/actions/workflows/ci.yml)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Playwright](https://img.shields.io/badge/rendering-Playwright-2EAD33?logo=playwright&logoColor=white)
[![License: All rights reserved](https://img.shields.io/badge/license-All%20rights%20reserved-lightgrey.svg)](LICENSE)

국립한국해양대학교의 **기숙사·승선생활관·학식·교직원식당 식단을 Instagram Story와 주간 피드로 만드는 자동화 프로젝트**입니다.

학교에서 제공하는 식단을 조회하고, 한글 폰트가 포함된 템플릿으로 이미지를 생성한 뒤 Supabase Storage와 Instagram API를 통해 게시합니다. 이미지 생성만 수행하는 미리보기도 제공합니다.

[Instagram @kmou_meal](https://www.instagram.com/kmou_meal/) · [아키텍처](docs/architecture/README.md) · [설계 결정(ADR)](docs/adr/README.md) · [자동화 설정](docs/operations/automation.md) · [게시 정책](docs/operations/publishing.md) · [변경 이력](docs/CHANGELOG.md)

![기숙사·승선생활관 Story와 학식·교직원식당 주간 피드를 담은 @kmou_meal 프로필 배너](docs/assets/readme-showcase.jpg)

## 제공 기능

- **매일 Story**: 기숙사·승선생활관·교직원식당은 세 끼를 한 장에, 학식은 네 코너를 한 장에 표시합니다.
- **주간 피드**: 학식·교직원식당 통합 게시물과 두 생활관의 파노라마 캐러셀을 생성합니다.
- **식단 업데이트 반영**: 미래의 빈 끼니에 메뉴가 추가되면 해당 주간 게시물을 새로 게시하고 교체 안내를 남깁니다.
- **음식 일러스트**: 미리 만든 음식 그림 보관함에서 끼니마다 그림을 고르고, 보관함에 없는 음식은 선택적으로 Gemini API로 한 번 그려 쌓습니다(메뉴 고르기는 Cloudflare Workers AI). 제공된 해양이 캐릭터도 함께 합성합니다. 해양이는 16가지 표정·자세 중 하나가 날마다 무작위로 나옵니다. 띠에 해양이가 없는 Story는 물결 위에서 노는 해양이(11가지 자세)가 끼니 사이 물결 위에 날마다 다르게 들어갑니다(학식과 물결에 자리가 없는 날은 머리글 오른쪽). `급식없음`·`라면코너에서 이용해주세요.`·영업시간 같은 안내 문구는 음식으로 그리지 않습니다. 메뉴가 한 줄도 없는 Story(학교 업데이트 전·휴무·안내뿐인 날)에는 그림도 해양이도 넣지 않고, 메뉴가 없는 띠에는 해양이를 세우지 않습니다. 실패하면 기본 Story를 사용합니다.
- **운영 기록**: 이미지·식단 원본·게시 영수증·실행 결과를 저장하고 GitHub Actions Summary에 결과를 표시합니다.

| 식당 | Story | 주간 피드 |
| --- | --- | --- |
| 기숙사 `dormitory` | 매일 세 끼 또는 선택한 끼니 | 월~일, 2장 파노라마 |
| 승선생활관 `badaro` | 매일 세 끼 또는 선택한 끼니 | 월~일, 2장 파노라마 |
| 학식 `snack` | 평일 네 코너 | 월~금, 교직원식당과 통합 게시 |
| 교직원식당 `teacher` | 평일 세 끼 또는 선택한 끼니 | 월~금, 학식과 통합 게시 |

Story는 **1080×1920 JPEG**, 피드는 **1080×1440 JPEG**입니다. 생활관 주간 피드는 2160×1440 마스터를 정확히 반으로 나눈 두 장으로 구성합니다.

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

## 사용법

| 명령 | 동작 |
| --- | --- |
| `npm run preview` | 오늘 모든 식당 Story 미리보기 |
| `npm run story` | 오늘 모든 식당 Story 실제 게시 |
| `npm run feed -- --preview` | 대상 주간 피드 미리보기 |
| `npm run feed` | 대상 주간 피드 실제 게시 |

`npm start`는 `npm run story`와 같습니다. 실제 게시에는 아래 인증 설정이 필요합니다.

```bash
# 승선생활관 전체 Story 미리보기
npm run preview -- --restaurant badaro

# 지정한 날짜의 기숙사 저녁 미리보기
npm run preview -- --restaurant dormitory --meal dinner --date 2026-10-20

# 특정 주차의 학식·교직원식당 통합 피드 미리보기
npm run feed -- --preview --restaurant combined --week 2026-W43
```

| 옵션 | 사용 범위와 값 |
| --- | --- |
| `--restaurant` | Story: `all`, `dormitory`, `badaro`, `snack`, `teacher` / Feed: `all`, `combined`, `badaro`, `dormitory` |
| `--date YYYY-MM-DD` | 한국시간 기준 날짜. Feed는 월~토에 해당 주, 일요일에 다음 주를 선택 |
| `--preview` | 이미지 생성만 수행. Supabase·Instagram·게시 기록에 접근하지 않음 |
| `--meal` | Story 전용. `full`, `breakfast`, `lunch`, `dinner`. 개별 끼니는 식당을 지정해야 함 |
| `--art` | Story 전용. `library`, `generate`, `cache`, `off` |
| `--week YYYY-Www` | Feed 전용. `--date`와 함께 사용하지 않음 |
| `--force` | Feed 전용. 기존 성공 게시물의 수동 재게시 허용 |
| `--ignore-semester` | 방학 중에도 실제 게시. 없으면 방학에는 게시하지 않음(미리보기는 항상 가능) |

음식 그림은 미리 만든 보관함 그림만 쓰는 `library`가 기본이며 외부 호출이 없습니다. `--art generate`는 Cloudflare Workers AI로 끼니의 대표 메뉴를 고르고, 보관함에 없는 음식을 Gemini API로 한 번 그려 Supabase에 쌓습니다. 두 서비스 인증이 필요하며, 실패하면 해양이가 대신 들어가고 게시는 계속됩니다. 자세한 고르기·배치 방식은 [음식 그림 문서](docs/architecture/story-art.md)를 참고하세요.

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

게시 계정은 현재 `@kmou_meal`로 검증합니다. 다른 계정에서 운영하려면 Instagram 클라이언트의 [계정 검증](src/clients/instagram/client.ts)을 함께 변경해야 합니다. 비밀값은 Git에 커밋하지 않습니다.

```bash
npm run check-setup
npm run secrets:sync -- sihyeon10222/kmou_meal
```

`check-setup`은 Instagram 계정과 Supabase 버킷을 조회합니다. `secrets:sync`는 같은 확인을 먼저 실행하고, 통과한 경우에만 로컬 환경변수를 GitHub Secrets에 등록합니다. 확인에 실패하면 어떤 Secret도 변경하지 않으므로 만료된 로컬 토큰이 운영 토큰을 덮어쓰지 않습니다. 로그인된 GitHub CLI(`gh`)가 필요합니다.

## 자동화와 게시 정책

운영 예약은 **Asia/Seoul 기준 매일 22:00 다음 날 Story, 매일 18:00 주간 피드 확인**입니다. 예약은 cron-job.org가 GitHub Actions의 `workflow_dispatch`를 호출하는 방식이며, 저장소 workflow에 자체 `schedule`은 없습니다. 별도 예약 설정이 필요합니다.

- **학기 중에만 게시합니다.** Story는 대상 날짜가 개강일~방학 전날일 때, 주간 피드는 월~금 중 학기일이 하루라도 있는 주에 올립니다(남은 방학 날은 `방학 휴무`). 학기 날짜는 실행마다 [학교 학사일정](https://www.kmou.ac.kr/onestop/cm/cntnts/cntntsView.do?mi=74&cntntsId=1755)에서 읽고, 읽지 못하면 3/2·9/1 이후 첫 평일 개강·16주로 추정합니다. 방학 날 Daily 실행은 게시 대신 Instagram 계정과 Supabase 저장소를 점검하므로(무료 Supabase가 일시중지되지 않음) 해마다 설정을 바꿀 필요가 없습니다.
- 조용히 잘못되는 경우는 GitHub 이슈 댓글로 운영자를 멘션해 알립니다. 학기 중 평일에 한 식당의 식단이 3일 연속 비면(학교 응답 형식이 바뀌어 `식단 없음`으로 읽히는 경우 포함) `KMOU 빈 식단 알림`에, Dependabot PR이 7일 넘게 열려 있거나 200일 넘게 병합이 없으면 `KMOU 의존성 업데이트 알림`에 남깁니다.
- 실제 Daily 실행은 30일이 지난 게시 이미지(`YYYY-MM-DD/`, `weekly/주차/`)를 Supabase에서 지웁니다. Instagram은 게시할 때 이미지를 복사해 가므로 다시 쓰지 않으며, 게시 기록·음식 그림은 남깁니다. 무료 플랜 1GB를 넘지 않게 하기 위함입니다.
- Dependabot은 분기마다(1·4·7·10월 1일) npm minor·patch와 Actions 업데이트를 PR 하나로 묶고, 공개된 지 14일이 지난 버전만 CI(`validate`)를 통과하면 자동 병합합니다(`dependabot-auto-merge.yml`, main 브랜치 보호의 필수 검사). 커밋은 1년에 4개 정도 생깁니다. npm major 업데이트는 열리지 않으므로 필요할 때 직접 올립니다.
- 정상 조회에서 식단이 비어도 Story와 주간 게시물을 올립니다. 공휴일·개교기념일에 하루가 통째로 비었거나, 학교가 칸마다 한 자씩 휴무를 적었거나(`개|천|절`), 미운영 안내나 그날 이름뿐이면 그날 모든 칸을 `개천절 휴무`처럼 표시합니다. 방학(학기 밖)에 하루가 통째로 비면 `방학 휴무`입니다. 공휴일은 Google 공휴일 달력과 계산한 공휴일을 합쳐 판단하므로 해마다 고칠 필요가 없습니다([ADR 0010](docs/adr/0010-holiday-closures.md)). 공휴일이 아닌 학기 중에 하루가 통째로 비면 학교가 아직 식단을 올리지 않은 것이므로 `학교 업데이트 전`을, 다른 끼니는 있는데 일부만 비면 `등록된 식단 없음`을 표시합니다. 조회·파싱 오류는 실패로 처리합니다.
- 주간 피드 전체 실행은 승선생활관 → 학식/교직원식당 → 기숙사 순서로 순차 게시합니다.
- 주간 피드는 식단이 하나도 없는 주에도 먼저 게시하고, 미래의 빈 끼니에 메뉴가 추가된 경우 자동 재게시합니다. 메뉴 수정·삭제만으로는 자동 재게시하지 않습니다.
- 재게시할 때 한국시간 어제까지의 이미 등록된 끼니·코너는 이전 게시 내용을 유지하고, 비어 있던 칸만 늦게 등록된 식단으로 채웁니다. 당일 이후는 최신 식단을 반영하며 수동 강제 재게시에도 같은 기준을 적용합니다.
- Story 재실행은 새 게시입니다. 실패 복구 시 해당 식당만 선택합니다.
- 주간 게시물을 교체하면 새 게시물 확인 후 이전 게시물을 Instagram API로 자동 삭제합니다(보관은 API가 지원하지 않습니다). 삭제에 실패하면 GitHub 이슈와 Actions Summary에 수동 삭제 안내가 남습니다.
- Story 실행이 보관함에 없는 음식을 Gemini API로 그리면 `KMOU Gemini 그림 비용 알림` 이슈에 그린 메뉴와 비용, 이번 달 잔액이 남습니다. 예산 한도 때문에 그리지 못한 날도 남습니다.

입력 본문·예약 설정은 [자동화 가이드](docs/operations/automation.md), 잠금·오류 복구·디자인 계약은 [게시 정책](docs/operations/publishing.md)에 정리했습니다.

## 코드 구조와 개발

```text
src/
├── commands/   CLI 진입점 (story · feed · check-setup · fetch-menu)
├── services/   Story·주간 피드 실행 정책 (조회 → 렌더 → 게시)
├── clients/    학교 식단 · Instagram · Supabase · Cloudflare · GitHub 연동
├── renderer/   Playwright Chromium 렌더링 · AI 일러스트 합성
├── templates/  브라우저에서 실행되는 HTML · CSS · 레이아웃
├── domain/     데이터 계약 · 날짜 · 주간 완성 판정 (순수 함수)
├── config/ · utils/ · assets/
tests/          unit(브라우저 없음) · integration(Chromium) · fixtures
scripts/        빌드 · 벤치마크 · 디자인 미리보기 · 비밀값 동기화
docs/           아키텍처 · ADR · 운영 · 요구사항
```

계층별 책임과 의존 규칙(템플릿·도메인은 Node.js에 의존하지 않음)은 [아키텍처 문서](docs/architecture/README.md), 주요 결정의 배경은 [ADR](docs/adr/README.md)을 참고하세요.

```bash
npm run typecheck          # 전체 + 브라우저 전용 코드(DOM 타입만) 타입 검사
npm run lint               # ESLint, 계층 경계 규칙 포함
npm test                   # 전체 테스트 (test:unit · test:integration으로 나눠 실행 가능)
npm run build              # dist/ 생성
npm run benchmark -- <이름> # 고정 식단 렌더링 시간과 이미지 해시 측정
```

빌드는 이전 `dist/`를 정리하고 TypeScript 코드와 정적 자산을 `dist/`에 함께 생성합니다. 빌드 후에는 `node dist/commands/main.js story --preview`처럼 실행하며, 실행 환경에는 의존성과 Chromium도 필요합니다.

CI는 `typecheck → lint → test → build` 순서로 검증합니다. 템플릿·도메인 코드의 Node.js 의존은 별도 타입 검사와 ESLint로 막습니다. 벤치마크에 이전 결과 JSON 경로를 함께 넘기면 생성 이미지의 SHA-256이 같은지 비교합니다.

디자인 예시 미리보기:

```bash
npx tsx scripts/preview/weekly-design.ts
npx tsx scripts/preview/story-art.ts
```

첫 명령은 `output/weekly-redesign/index.html`, 둘째는 `output/story-ai/index.html`을 만듭니다. 고정 예시 식단과 저장된 음식 그림을 사용하며 실제 게시를 실행하지 않습니다.

주간 메뉴 크기는 휴대폰에서 읽기 좋도록 행마다 실제 가로·세로 공간에 맞춰 24~30px에서 최대 세 단계로 계산합니다. 24px에서 한 줄로 들어가지 않는 긴 메뉴명·괄호 목록은 그 요일 전체를 줄이는 대신 두 줄로 나누고(`+ * & /` 앞에서 먼저, 없으면 글자 수 가운데에서), 남은 공간에 맞춰 최대 30px까지 다시 키웁니다. 메뉴가 너무 많아 24px로 들어가지 않는 주에만 기준을 18px까지 낮춥니다. Story의 메뉴는 한 이미지 안에서 28~54px의 한 크기로 통일합니다. 디자인 미리보기에는 한 크기·두 단계·세 단계와 빈 메뉴·긴 메뉴·재게시 사례가 포함됩니다. 실제 조회한 학식 `WeeklyData` JSON과 변경 전 이미지를 비교하려면 첫 명령에 `--current-week-data <JSON 경로> --current-week-before <이미지 경로>`를 함께 지정합니다. 비교는 같은 식단으로 생성하며 추가 조회나 실제 게시를 하지 않습니다.

주간 식단의 모든 칸이 등록된 식당에는 날짜 오른쪽에 초록 체크를 표시합니다. 지난 날짜도 검사하며 학교가 명시한 휴무·미운영은 등록된 내용으로 인정합니다. 재게시 시 변경 메뉴의 점과 안내는 완성된 식당은 초록색 `완성됨`, 빈칸이 남은 식당은 빨간색 `업데이트됨`으로 구분합니다. 변경 메뉴의 점은 메뉴 글자 오른쪽에 찍으며 메뉴 글자 크기에 영향을 주지 않습니다. 제목 옆 날짜는 항상 파란색이고 빈 식단 안내는 옅은 네이비로 셀의 상하·좌우 중앙에 표시합니다. Story와 주간 게시물은 같은 색·물결 띠·유리 라벨을 씁니다. 통합 게시물도 식당별로 완성을 판단하며 실제 갱신된 식당의 상태를 두 이미지에 함께 안내합니다. 완성·미완성·혼합·강제 재게시 예시만 갱신하려면 `npx tsx scripts/preview/weekly-completion.ts`를 실행합니다.

## 자산과 출처

국민연금체와 Pretendard를 로컬에 포함해 외부 폰트 다운로드 없이 렌더링합니다. 폰트별 안내와 라이선스는 [fonts](src/assets/fonts)에 있습니다. 해양이 캐릭터는 원본과 그 원본에서 직접 그린 표정·자세 변형을 합성에만 사용하며 생성형 AI에 전송하지 않습니다. 물결 위 해양이 11가지 자세만 원본을 참고로 Gemini 앱에서 한 번 그려 저장소에 넣었고, 실행 중에는 AI를 부르지 않습니다. 배경 원본은 [디자인 참고 자료](docs/design-references)에 보관합니다.

## 라이선스

모든 권리를 보유합니다(All rights reserved). 코드는 열람만 할 수 있도록 공개하며, 저작권자의 사전 서면 허락 없이 사용·복제·수정·배포·실행할 수 없습니다. 자세한 내용은 [LICENSE](LICENSE)를 참고하세요. 포함된 폰트와 캐릭터 이미지는 각 폴더의 안내와 라이선스를 따릅니다.
