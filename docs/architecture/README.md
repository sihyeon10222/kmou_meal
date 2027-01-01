# 아키텍처

KMOU Meal은 하나의 Node.js(TypeScript) 배치 애플리케이션입니다. 학교 식단을 조회하고, HTML/CSS 템플릿을 headless Chromium에서 렌더링해 이미지로 만든 뒤 Supabase Storage와 Instagram Graph API로 게시합니다. 웹 서버나 대시보드는 없으며 GitHub Actions의 `workflow_dispatch`로 실행됩니다.

## 실행 흐름

```text
commands/main.ts
  └─ services/{story,weekly}/execute.ts      실행 조립 (렌더러·게시 클라이언트 생성)
       └─ services/{story,weekly}/run.ts     조회 → 렌더 → 게시 정책 (의존성 주입, 단위 테스트 대상)
            │                                조회·렌더·게시 준비는 겹쳐 진행하고, 게시 요청만 순서대로 하나씩 보냅니다
            ├─ clients/kmou/*                학교 식단 조회·파싱
            ├─ renderer/*                    Chromium 페이지에 templates/* 주입 → JPEG
            │    └─ renderer/art/*           선택적 AI 음식 일러스트 합성
            └─ services/*/post.ts            clients/supabase · clients/instagram 게시와 기록
```

## 계층과 의존 규칙

| 경로 | 책임 | 가져올 수 있는 계층 |
| --- | --- | --- |
| `src/commands` | CLI 진입점과 옵션 파싱. `.env`는 여기서만 읽습니다. | 전체 |
| `src/config` | 환경변수 검증, 게시 설정, 자산 경로 | `domain`, `utils` |
| `src/services` | Story·주간 피드의 실행 정책(조회·skip·재게시·순서·기록) | `clients`, `renderer`, `domain`, `utils`, `config` |
| `src/clients` | 외부 시스템 연동(학교, Instagram, Supabase, Cloudflare, Google Gemini, GitHub, cron-job.org) | `domain`, `utils`, `config` |
| `src/renderer` | Playwright 브라우저 수명, 템플릿 주입, 스크린샷·Sharp 후처리 | `templates`, `domain`, `utils`, `config`, `clients/cloudflare` |
| `src/templates` | HTML 문자열·CSS와 `page.evaluate`로 브라우저 안에서 실행하는 레이아웃 코드 | `templates`, `domain` |
| `src/domain` | 데이터 계약과 순수 계산(날짜, 주간 완성 판정, 학기 판단, 빈 칸 문구, 운영 설정, 다음 예약 실행) | `domain` |
| `src/bot` | 설정을 바꾸는 텔레그램 봇. 웹 표준 API만 쓰고 한 파일로 묶어 Supabase Edge Function에서 실행합니다. | `domain`, `clients/telegram`, `clients/github`의 `actions`·`food-library`, `clients/google/picture-models`, `clients/cloudflare/model-catalog`, `clients/kmou/menu-reader`, `clients/cron-job`, `clients/supabase`의 `spend`·`posts`·`drawn-foods` |
| `src/utils` | 비밀값을 가린 오류 문자열, HTTP 재시도 판정, 동시 작업 대기, HTML 읽기 등 범용 함수 | `utils` |
| `src/assets` | 실행 폰트·캐릭터 이미지와 라이선스 | — |

- `templates`와 `domain`은 Node.js 모듈, 서비스 SDK, `process` 같은 서버 전역에 접근하지 않습니다. ESLint(`no-restricted-imports`, `no-restricted-globals`)와 DOM 타입만 쓰는 `config/tsconfig.browser.json`으로 강제합니다.
- `page.evaluate`로 넘기는 함수는 직렬화되어 브라우저에서 실행되므로 외부 클로저에 의존하지 않습니다.
- 실행 진입점(`commands/*`)만 `config/env.ts`를 가져옵니다. 다른 모듈을 import하는 것만으로 환경 로딩이나 외부 연결이 일어나지 않습니다.
- 게시 클라이언트(`clients/publishing.ts`)는 처음 게시할 때 지연 생성되므로 미리보기와 주말 skip은 인증 정보 없이 동작합니다. 방학에 게시할 Story가 하나도 없는 날은 이 클라이언트로 계정·저장소만 점검합니다.

## 폴더 트리

```text
kmou_meal/
├── src/
│   ├── commands/            # main(story·feed) · options · check-setup · fetch-menu · report(실행 결과를 텔레그램으로) · redraw(그린 그림 다시 그리기) · check-services(봇의 전체 점검)
│   ├── bot/                 # 텔레그램 봇(Supabase Edge Function): main(진입점) · handler(웹훅·저장·테스트 요청·직접 올리기·예약 실행 확인) · menu(화면과 버튼) · post(직접 올리기 화면) · preview(테스트 이미지 화면) · info(식당 정보 화면과 날짜를 정한 변경) · calendar(날짜·주 고르는 달력) · status(게시 현황과 멈춘 게시물 풀기) · times(올리는 시각 화면) · pictures(새로 그린 그림 화면) · model(그림 모델 바꾸기 화면) · meals(식단 고치기) · dishes(메뉴별 그림) · texts(게시글 문구) · readers(메뉴 읽는 AI) · care(점검과 수리·열쇠 안내·이럴 땐 이렇게) · step(버튼과 답장이 이어지는 형태)
│   ├── config/              # env · publishing · paths · settings(KMOU_SETTINGS 읽기) · menu-edits(KMOU_MENUS 읽기)
│   ├── services/            # holidays(공휴일 달력 + 계산 공휴일, 실패 시 계산만 · 학사일정의 학기, 실패 시 추정) · retention(30일 지난 게시 이미지 정리) · dependency-updates(멈춘 Dependabot 업데이트 알림) · pause(자동 게시를 꺼 둔 동안의 계정 점검·주간 알림) · telegram-report(실행 결과·감시 알림·테스트 이미지 전송) · bot-watch(봇 점검) · picture-models(새 그림 모델과 지금 모델의 종료 알림) · food-redraw(그린 그림 다시 그리기·되돌리기) · school-notices(식당에 관한 학교의 새 공지 알림) · menu-notes(두 번 올라온 식단·새 코너 알림) · service-check(바깥 서비스가 답하는지 하나씩 확인)
│   │   ├── story/           # execute · run · modes · data · post · summary · food-painter(보관함에 없는 음식을 Gemini로 그려 저장·비용 상한) · notifications(Gemini 그림 비용·그림 AI 실패·빈 식단 이슈 알림) · empty-watch(며칠 연속 빈 식단 감지: 학기 중 식당별, 방학 중 켜 둔 식당 모두)
│   │   └── weekly/          # execute · run · fetch · snapshot · caption · post · notifications
│   ├── clients/
│   │   ├── kmou/            # transport(재시도) · residence(기숙사·승선) · coop(학식·교직원), 둘의 읽기만 나눈 residence-rows · coop-page(봇과 함께 사용) · menu-reader(학교의 지금 식단, 봇 전용) · academic-calendar(학사일정) · notices(생협·학생생활관·승선생활관 공지 목록)
│   │   ├── instagram/       # Graph API 게시·검증·삭제
│   │   ├── supabase/        # storage(이미지 업로드·게시 기록·잠금·폴더 정리) · food-store(Gemini로 그린 음식 그림·월 지출) · public-json(공개 주소로 기록 읽기) · spend(월 지출) · posts(Story·주간 게시 기록) · drawn-foods(그린 그림 목록), 뒤의 넷은 봇 전용
│   │   ├── cloudflare/      # food-ai(Workers AI 음식인지 가리기·메인 메뉴 선택·음식 설명) · model-catalog(쓸 수 있는 모델 이름, 봇 전용)
│   │   ├── google/          # food-image(Gemini API 음식 사진 생성·토큰 비용 계산) · picture-models(Google 문서에서 그림 모델의 가격과 종료 일정 읽기, 봇과 함께 사용) · holidays(공휴일 ICS 조회·파싱)
│   │   ├── github/          # 운영 알림용 Issues API · Dependabot PR 조회 · actions(설정 변수·workflow 실행, 봇 전용) · food-library(코드에 든 음식 그림 찾기, 봇 전용)
│   │   ├── cron-job/        # cron-job.org 예약의 시각 바꾸기와 통째로 다시 쓰기, 봇 전용
│   │   ├── telegram/        # Bot API 메시지·버튼·파일 전송(봇과 workflow가 함께 사용)
│   │   └── publishing.ts    # 게시 클라이언트 지연 조립
│   ├── renderer/
│   │   ├── browser.ts       # 배치당 Chromium 하나, 이미지마다 새 context, page.evaluate 헬퍼
│   │   ├── assets.ts        # 템플릿 읽기·폰트 base64 캐시(기본 폰트와 대체 폰트를 따로 반환)
│   │   ├── jpeg.ts          # 게시 이미지 공통 JPEG 설정
│   │   ├── story-renderer.ts · weekly-renderer.ts
│   │   └── art/             # decorate · food-library · mascot · wave-mascot · cache · image-processing · plate-compositor
│   ├── templates/
│   │   ├── story/           # html · template.html · layout · measure-art · art-placement · styles/
│   │   ├── weekly/          # html · layout · styles.css
│   │   └── common/          # design.css(디자인 토큰·공통 컴포넌트) · wave(물결 경계 SVG) · meal-label(시간·칩으로 늘린 끼니 라벨, 식당 이름 아래 정보 줄) · fallback-font(대체 폰트가 필요한 글자 판정, 국민연금체가 비워 둔 한글 목록과 그 글자를 옆 글자에 맞추는 표시) · escape-html
│   ├── domain/              # menu · story · weekly · publishing · art · dates · restaurants · weekly-completion · semester · settings(운영 설정의 형태·기본값·검증) · restaurant-info(이미지에 넣을 위치·시간·천원의 아침밥) · holidays(공휴일 계산) · closure(휴무 판정·문구, 음식과 안내문 구분) · drawing-cost(그림값의 원화 환산과 API 잔고 역산) · picture-model(그림 모델의 이름 검사와 한 장 값) · reader-model(메뉴 읽는 모델) · menu-edits(직접 적은 식단의 형태·읽기·적용) · dish-rules(메뉴별 그림 규칙) · caption(게시글 문구)
│   ├── utils/               # safe-error · http(재시도 판정·Retry-After) · settle(동시 작업을 모두 기다린 뒤 첫 실패 전달) · html(`parse5`로 읽은 페이지에서 요소·속성·글자 찾기)
│   └── assets/              # fonts/ · illustrations/ (해양이 원본 · haeyangi/ 변형 · haeyangi-wave/ 물결 자세 · food/ 음식 보관함)
├── tests/
│   ├── unit/                # 브라우저 없이 실행. src와 같은 경로 구조
│   ├── integration/         # Chromium으로 실제 렌더링을 검증
│   ├── fixtures/
│   │   ├── kmou/            # 실제 학교 응답(HTML·JSON) 회귀 자료
│   │   ├── google/          # Google 모델 가격·종료 일정 문서에서 필요한 부분만 옮긴 회귀 자료
│   │   └── design/          # 디자인 미리보기·벤치마크·테스트 공용 예시 식단
│   └── helpers/             # 테스트 전용 도우미(파일당 Chromium 공유 등)
├── deploy/                  # supabase/config.toml(봇 Edge Function 설정). 번들은 npm run bot:deploy가 만들며 커밋하지 않음
├── scripts/                 # build · benchmark · sync-secrets · deploy-bot(봇 배포) · preview/ · illustrations/
├── config/                  # tsconfig.browser(templates·domain DOM 검사) · tsconfig.build(dist 컴파일)
├── docs/                    # development.md(실행·설정·개발 명령) · architecture · adr · operations · requirements · design-references · assets(README 이미지·계정 로고) · CHANGELOG
└── .github/                 # workflows(ci·daily·weekly·preview·redraw·check·dependabot-auto-merge) · actions(setup·verify-commit) · SECURITY · 이슈·PR 템플릿
```

루트에는 도구가 루트에서만 찾는 파일만 둡니다: `README.md`, `LICENSE`, `AGENTS.md`, `package.json`·`package-lock.json`, 에디터가 읽는 `tsconfig.json`·`eslint.config.js`와 점 파일. 루트 `config/`는 도구 설정이고, 실행 설정 코드는 `src/config`입니다.

Instagram 계정 프로필 로고는 `docs/assets/logo.svg`가 원본이고 `logo.png`(1024×1024)는 그 SVG를 그대로 내보낸 업로드용 파일입니다. 실행 코드는 이 파일들을 읽지 않습니다.

실행 결과는 호출한 작업 디렉터리의 `output/`, 음식 일러스트 캐시는 `.cache/story-art/`에 생성됩니다.

## 변경 위치 찾기

- Story 모양은 `templates/story`, 주간 피드 모양은 `templates/weekly`, Story와 주간 피드가 함께 쓰는 색상·끼니 띠·라벨은 `templates/common/design.css`, 띠의 물결 경계는 `templates/common/wave.ts`를 수정합니다.
- 조회·skip·재게시 판단은 `services`에, 학교 응답 파싱과 HTTP 재시도는 `clients/kmou`에 둡니다.
- 학기·방학 판단은 학기 계산(`domain/semester.ts`), 학사일정 페이지 파싱(`clients/kmou/academic-calendar.ts`), 둘을 묶어 실패 시 추정으로 넘어가는 조립(`services/holidays.ts`)으로 나눕니다. 방학에 식당을 건너뛸지는 음식 판정(`domain/closure.ts`의 `servesFood`·`hasFood`)을 써서 `services/story/run.ts`와 `services/weekly/run.ts`가 정합니다. ([ADR 0011](../adr/0011-vacation-publishing.md))
- 휴무 판단은 공휴일 계산(`domain/holidays.ts`)·휴무 판정과 문구(`domain/closure.ts`), 공휴일 달력 조회(`clients/google/holidays.ts`), 둘을 합치고 실패 시 계산으로 넘어가며 학기도 함께 읽는 조립(`services/holidays.ts`)으로 나눕니다. Story·주간 실행은 `run.ts`의 `holidays` 의존성으로 받아 렌더링 전용 `closure`·`vacation` 값을 붙입니다. ([ADR 0010](../adr/0010-holiday-closures.md))
- 운영자가 켜고 끄거나 고칠 값은 `domain/settings.ts`에 더하고, 버튼은 `bot/menu.ts`에 한 줄을 더합니다. 직접 적은 식단은 설정과 따로 `domain/menu-edits.ts`와 `bot/meals.ts`에 있습니다. ([ADR 0014](../adr/0014-operator-typed-menus.md)) 실행은 `config/settings.ts`로 읽어 `services`에 의존성으로 넘깁니다. ([ADR 0013](../adr/0013-settings-in-an-actions-variable.md))
- 새 외부 서비스는 `clients/<서비스>`에 구현하고 `services/*/execute.ts` 또는 `clients/publishing.ts`에서 조립합니다.
- 공통 데이터 형태는 `domain`에 둡니다. 템플릿에 넘기는 데이터에는 인증값이나 클라이언트 객체를 포함하지 않습니다.
- 음식 그림은 미리 만든 그림 찾기·메뉴 고르기를 `renderer/art/food-library.ts`, 어느 메뉴가 먼저인지를 `renderer/art/dish-rank.ts`, 배치를 `templates/story/art-placement.ts`, 접시·그림자 합성을 `plate-compositor.ts`, Story별 해양이 선택을 `mascot.ts`로 나눕니다. 물결 위 해양이는 자리 고르기를 `templates/story/wave-placement.ts`(물결 모양은 `templates/common/wave.ts`), 자세 선택과 물결선 아래 가리기를 `renderer/art/wave-mascot.ts`가 맡습니다. AI에 묻는 요청은 `clients/cloudflare`, 그 답의 캐시는 `renderer/art/cache.ts`, 새 그림의 배경 제거는 `image-processing.ts`가 맡습니다. 보관함 그림은 `scripts/illustrations/food-library.ts`로 오려 넣습니다. 해양이 변형 그림은 `scripts/illustrations/haeyangi-variants.ts`, 물결 자세는 `scripts/illustrations/haeyangi-wave.ts`로 다시 만듭니다. 자세한 내용은 [음식 그림](story-art.md)을 참고하세요.
- 구조를 이렇게 나눈 이유와 다른 주요 결정은 [ADR](../adr/README.md)에 정리했습니다.
- 학교 응답 회귀 자료는 `tests/fixtures/kmou`, 디자인 예시 식단은 `tests/fixtures/design`에 둡니다. 개발 스크립트는 `tests/helpers`를 가져오지 않습니다.

## 진입점과 빌드

| 명령 | 진입점 |
| --- | --- |
| `npm run story`, `npm start` | `src/commands/main.ts story` |
| `npm run feed` | `src/commands/main.ts feed` |
| `npm run preview` | `src/commands/main.ts story --preview` |
| `npm run fetch-menu` | `src/commands/fetch-menu.ts` |
| `npm run check-setup` | `src/commands/check-setup.ts` |
| 봇의 전체 점검(`check.yml`) | `src/commands/check-services.ts` |
| `npm run bot:deploy` | `scripts/deploy-bot.ts` → Edge Function `kmou-bot` (`src/bot/main.ts`) |
| `npm run build` | `scripts/build.mjs` → `dist/commands/main.js` |

- `tsconfig.json`은 `src`·`scripts`·`tests` 전체를 `noEmit`로 검사하고, `config/tsconfig.browser.json`은 `templates`·`domain`·`bot`을 DOM 타입만으로 한 번 더 검사합니다. `config/tsconfig.build.json`은 `src`만 `dist`로 컴파일합니다.
- 빌드는 `dist/`를 정리하고 TypeScript를 컴파일한 뒤 `src` 아래의 정적 파일(HTML·CSS·폰트·이미지)을 같은 상대 위치로 복사합니다. `src/config/paths.ts`가 `import.meta.url`을 기준으로 자산을 찾으므로 `tsx` 실행과 빌드 실행이 같은 경로 규칙을 씁니다.
- `npm test`는 `tests/**/*.test.ts`를 파일 단위로 병렬 실행합니다. `npm run test:unit`은 브라우저 없이, `npm run test:integration`은 Chromium 렌더링만 실행합니다.
- 통합 테스트는 파일마다 Chromium 하나를 공유하고(`tests/helpers/browser.ts`), 테스트마다 page·context를 새로 엽니다. 수십 장을 렌더링하는 디자인 검증은 별도 파일에서 하위 테스트를 동시에 실행합니다.
- `typecheck`와 `lint`는 `node_modules/.cache`에 증분 정보를 저장해 반복 실행을 줄입니다.
- CI는 `typecheck → lint → test → build` 순서로 검증합니다.
