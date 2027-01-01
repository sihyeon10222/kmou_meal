# 자동화: 예약은 두 개

| 시간 (Asia/Seoul) | Workflow | 순서 |
| --- | --- | --- |
| 매일 22:00(기본값) | `daily.yml` | 다음 날 기숙사 전체 → 승선생활관 전체 → 학식 → 교직원 전체 Story |
| 매일 18:00(기본값) | `weekly.yml` | [주간 게시 요일](#운영-설정)(기본값 일요일)에 한 주 식단표를 올리고, 그 주 토요일까지 매일 확인합니다. 식당별 게시물 넷(교직원식당 → 학식 → 승선생활관 → 기숙사)을 확인해 아직 올리지 않은 식당은 식단이 비어 있어도 게시하고, 이미 올린 식당은 미래의 빈 끼니에 식단이 추가됐을 때만 재게시. 방학 주에는 식단이 있는 식당만 |

**방학에는 식단이 있는 식당만 게시합니다.** 실행마다 [학교 학사일정](https://www.kmou.ac.kr/onestop/cm/cntnts/cntntsView.do?mi=74&cntntsId=1755)에서 학기(개강일~방학 시작 전날)를 읽습니다. 페이지를 읽지 못하거나 그해 일정이 아직 없으면 3/2·9/1 이후 첫 평일 개강, 16주로 추정합니다. 건너뛴 식당이 있으면 Actions Summary에 학기 날짜와 출처(`학사일정`/`추정`)가 남습니다. 해마다 고칠 날짜는 없습니다. ([ADR 0011](../adr/0011-vacation-publishing.md))

- **Story:** 대상 날짜가 학기 밖이면 식당별로 판단합니다. 음식이 한 줄이라도 있으면 올리고, 비었거나 `방학`·`미운영` 같은 안내뿐이면 `skipped`로 남깁니다. 전날 22시까지 식단이 올라오지 않은 날은 빠집니다. 조회 실패는 건너뛰지 않고 실패로 남깁니다.
- **주간 피드:** 월~금에 학기일이 하루도 없는 주는 음식이 있는 식당만 올리고, 내일 이후 음식이 있을 때 첫 게시를 합니다. 비어 있으면 다음 실행에서 다시 확인하며 `--force`로도 올리지 않습니다. 개강·종강이 낀 주는 학기 주와 똑같이 다룹니다.
- **모두 쉬는 날:** 게시할 Story가 하나도 없으면 Instagram 계정과 Supabase 저장소를 점검합니다. 무료 Supabase 프로젝트가 7일 무활동으로 일시중지되지 않게 하는 역할도 하며, 실패하면 실행이 실패해 GitHub 알림이 옵니다.
- 미리보기는 방학에도 항상 이미지를 만듭니다.

Story와 게시물은 독립적으로 실행됩니다. 주말 대상 학식·교직원 Story는 건너뛰고 기숙사·승선생활관은 매일 처리합니다. 학기 중에는 정상 조회에서 메뉴가 없어도 건너뛰지 않고 게시합니다. 공휴일·개교기념일(11/5)에 하루가 통째로 비었거나 학교가 칸마다 한 자씩 휴무를 적었거나 미운영 안내뿐이면 그날 모든 칸에 `<공휴일> 휴무`(예: `개천절 휴무`, `추석 연휴 휴무`)를 표시하고 음식 그림·해양이를 넣지 않습니다. 방학에는 이런 날의 Story를 올리지 않고, 주간 게시물의 빈칸은 `등록된 식단 없음`으로 표시합니다. 공휴일은 실행마다 Google 공휴일 달력을 읽고 계산한 공휴일과 합칩니다. 달력을 읽지 못하면 계산한 공휴일만 쓰고 Actions Summary에 `공휴일` 메모를 남깁니다([ADR 0010](../adr/0010-holiday-closures.md)). 공휴일이 아닌 학기 중에 한 식당의 하루가 통째로 비면 학교가 아직 식단을 올리지 않은 것이므로 그날 칸에 `학교 업데이트 전`을, 다른 끼니는 있는데 일부만 비면 `등록된 식단 없음`을 표시합니다. 학교가 미운영 안내를 메뉴 칸에 넣으면 메뉴가 아니라 휴무 문구처럼 표시하고([규칙](../requirements/weekly-feed.md)), 칸마다 한 자씩 적은 휴무 안내(`미|운|영`)는 한 문구로 합칩니다. HTTP·파싱·응답 날짜 오류를 빈 식단으로 처리하지 않습니다.

## 운영 설정

켜고 끄는 기능과 이미지에 넣는 시간·위치는 저장소의 Actions 변수 `KMOU_SETTINGS`(JSON)에 둡니다. **GitHub → Settings → Secrets and variables → Actions → Variables**에서 고치며, 기본값과 다른 값만 적습니다. 다음 실행부터 적용됩니다. 평소에는 [텔레그램 봇](telegram.md)의 버튼으로 바꿉니다. ([ADR 0013](../adr/0013-settings-in-an-actions-variable.md))

```json
{ "posting": { "enabled": false }, "display": { "thousandWon": false }, "restaurants": { "teacher": { "hours": { "weekday": { "dinner": "17:30~19:00" } } } } }
```

| 값 | 기본값 | 뜻 |
| --- | --- | --- |
| `posting.enabled` | `true` | 자동 게시 전체. 끄면 실제 실행이 아무것도 올리지 않고 성공으로 끝납니다 |
| `posting.resumeOn` | `""` | 꺼 둔 자동 게시를 다시 켤 날 `YYYY-MM-DD`. 그날(한국시간) 실행부터 켜진 것으로 봅니다. 비우면 직접 켤 때까지 쉽니다. 그날이 지나도 봇에서 다음 설정을 저장할 때까지 값에는 `enabled: false`가 남지만 게시는 됩니다. 손으로 다시 멈출 때는 `resumeOn`도 지웁니다 |
| `posting.story`, `posting.weekly` | `true` | Story, 주간 피드 |
| `posting.restaurants.<식당>` | `true` | 식당별 게시. `dormitory`, `badaro`, `snack`, `teacher`. `"story"`나 `"weekly"`로 적으면 그것만 올립니다 |
| `posting.storyDays.<요일>` | `true` | Story로 올릴 식단의 요일. `mon`~`sun`. 하루 전 밤에 올라가므로 `mon`을 끄면 일요일 밤 Story가 빠집니다 |
| `posting.storyTime`, `posting.weeklyTime` | `22:00`, `18:00` | 실행이 시작되는 시각 `HH:MM`(한국시간, 06:00~23:00). cron-job.org의 예약과 같아야 하므로 [봇에서만](telegram.md#올리는-시각) 바꿉니다 |
| `posting.storyMenu` | `auto` | Story로 올리는 식단. `auto`는 시각을 따릅니다(낮 12시 전이면 그날, 뒤면 다음 날). `today`, `tomorrow`로 고정할 수 있습니다 |
| `posting.weeklyDay` | `sun` | 한 주 식단표를 올리는 요일. 그 뒤로 그 주 토요일까지 빈칸이 채워졌는지, 못 올린 식당이 있는지 확인합니다 |
| `posting.weeklyWeek` | `auto` | 그날 올리는 식단. `auto`는 요일을 따릅니다(`mon`~`wed`는 이번 주, `thu`~`sun`은 다음 주). `this`는 이번 주, `next`는 다음 주로 고정합니다. 봇에서 요일을 바꾸면 `auto`로 돌아갑니다 |
| `posting.vacation` | `true` | 방학 게시 |
| `posting.replaceWeekly` | `true` | 이미 올린 주에 새 메뉴가 생기면 다시 올리기 |
| `display.place`, `display.hours`, `display.thousandWon` | `true` | 식당 위치, 배식 시간, 천원의 아침밥 |
| `display.changedDots`, `display.completion` | `true` | 주간 이미지의 변경 메뉴 점, 식당 이름 아래의 완성·미완성 기호 |
| `thousandWon.restaurant`, `thousandWon.vacation` | `teacher`, `true` | 천원의 아침밥을 파는 식당, 방학에도 표시. `snack`이면 시간은 `restaurants.snack.hours`의 `breakfast`에 적습니다 |
| `art.food` | `generate` | 음식 그림. `generate` 새로 그리기, `library` 보관함만, `off` 끄기 |
| `art.sides` | `2` | 메인 메뉴 옆에 함께 놓는 [사이드](../architecture/story-art.md#사이드) 수. `0`, `1`, `2`. 새로 그리지 않아 비용이 들지 않습니다 |
| `art.mascot` | `true` | 해양이 |
| `art.model` | `gemini-nano-banana-3` | 새 그림을 그리는 Gemini 모델의 API 이름([그림 모델](telegram.md#그림-모델)) |
| `art.reader`, `art.judge` | `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, `@cf/openai/gpt-oss-120b` | 메뉴 이름을 읽는 Workers AI 모델과, 음식인지 판별하고 설명하는 모델 |
| `art.dishes` | `{}` | [메뉴별 그림](telegram.md#메뉴별-그림). `{"적도제": "hide"}`처럼 메뉴 이름에 `hide`, `food`, `main`, `as:<음식>` |
| `art.monthlyBudget` | `null` | Gemini 월 예산(USD, 0~20). 봇은 원화로 보여 주고 받습니다([그림 비용과 잔고](telegram.md#그림-비용과-잔고)). `null`이면 변수 `GEMINI_MONTHLY_BUDGET_USD` |
| `caption.note`, `caption.tags.<식당>` | `""`, `#해양대학교 #해양대학식` 등 | 주간 게시물의 글에 덧붙이는 말(500자까지)과 해시태그 |
| `muted.<종류>` | `false` | 텔레그램으로 받지 않을 소식. `notices`, `menus`, `art`, `model`, `updates` |
| `restartMissed` | `false` | 시작되지 않은 예약 실행을 봇이 밤 10시 30분에 대신 시작 |
| `notify` | `failures` | 텔레그램 실행 알림. `off`, `failures`(문제와 손볼 일, 유료 그림 비용), `all`. [받는 알림](telegram.md#받는-알림) |
| `restaurants.<식당>.name` | `""` | 이미지 맨 위의 이름. 6자까지, 비우면 원래 이름 |
| `restaurants.<식당>.place` | — | 위치. 12자까지, 빈 문자열이면 숨김 |
| `restaurants.<식당>.hours.<weekday·weekend·vacation>.<breakfast·lunch·dinner>` | — | `HH:MM~HH:MM`, 빈 문자열이면 숨김. 학식은 `lunch`만 씁니다. `vacation`이 `null`이면 평일·주말 시간을 그대로 씁니다 |
| `restaurants.<식당>.vacationClosed.<칸>` | 기숙사 `breakfast`만 `true` | 방학에 쉬는 끼니(`breakfast`·`lunch`·`dinner`)나 학식 코너(`western`·`set-meal`·`ramen`·`snack`). 방학의 빈칸을 `미운영`으로 표시하고 주간 완성 판정에서 등록된 칸으로 칩니다. 학교가 메뉴를 올리면 메뉴가 나옵니다 |
| `restaurants.<식당>.closed.<칸>` | `false` | 방학이 아니어도 쉬는 끼니나 코너. 나머지는 `vacationClosed`와 같습니다 |
| `dated` | `[]` | 날짜를 정한 변경의 목록. `{"from": "2027-01-04", "until": "2027-01-08", "thousandWon": {…}, "restaurants": {…}}`처럼 바뀌는 값만 적습니다. `from`부터의 식단에 적용하고, `until`(생략 가능)이 지나면 돌아갑니다. 틀린 항목은 그것만 빼고 경고합니다 ([식당 정보 바꾸기](telegram.md#식당-정보-바꾸기)) |

- 직접 적은 식단은 다른 변수 `KMOU_MENUS`에 `{"2027-01-05": {"dormitory": {"lunch": ["쌀밥"]}}}`처럼 둡니다([식단 고치기](telegram.md#식단-고치기)). 읽지 못하는 값은 빼고 학교 식단을 씁니다.
- 식당별 기본 시간과 위치는 [`src/domain/settings.ts`](../../src/domain/settings.ts)의 `DEFAULT_SETTINGS`에 있습니다.
- `posting`의 값이나 항목 이름, JSON이 잘못되면 실제 실행은 게시하지 않고 **실패**합니다. 다른 값이 잘못되면 기본값을 쓰고 로그에 경고합니다.
- 자동 게시 전체를 끄면 GitHub에서 시작한 실행도 게시하지 않습니다. 나머지 `posting` 값은 네 식당 전체 실행에만 적용되고, 식당을 직접 고른 실행은 그대로 게시합니다. 텔레그램 봇의 [지금 올리기](telegram.md#직접-올리기)(입력 `manual`)는 자동 게시가 꺼져 있어도 올리며, 식당별 설정만 따릅니다. 미리보기는 항상 됩니다.
- 로컬에서 직접 하는 실제 게시(`npm run story`·`npm run feed`)는 저장소 변수를 읽지 않습니다. `.env`의 `KMOU_SETTINGS`만 따르고, 비어 있으면 게시가 켜진 기본값입니다.
- 꺼 둔 동안에는 매주 한 번 `KMOU 게시 멈춤 알림` 이슈로 알리고, 계정이 고장 나 있으면 함께 적습니다. `posting.resumeOn`을 정해 두었으면 계정이 고장 났을 때만 알립니다. 지난 날짜의 Story는 다시 켜도 올라가지 않으며, 주간 피드는 다음 실행이 그 주를 새로 판단합니다.

## 실행 기록과 예약

Story 실행 결과는 Actions Summary와 `.run.json`에 남습니다. 실패는 `fetch`·`render`·`publish` 단계로 구분하고, 정상 빈 식단 게시도 표시합니다. 게시 후 기록 저장/활성 Story 확인에 실패하면 `published`와 게시물 ID를 보존하고 경고를 남깁니다. 이 경고도 확인이 필요하므로 CLI는 종료 코드 1을 반환합니다. 이미 올라간 Story는 `_posts`의 게시 기록으로 알아보고 건너뛰므로, 전체를 다시 실행해도 빠진 식당만 올라갑니다. 기록을 읽지 못하면 올리지 않고 실패합니다. 올라간 것도 다시 올리려면 `force`를 켭니다. 게시 응답이 유실된 경우에는 기록에 성공으로 남지 않으므로 계정과 `.publish.json`부터 확인하세요.

음식 그림의 적용·생략·실패도 Actions Summary의 `음식 그림` 열과 `.run.json`의 `art`에 남습니다. 보관함에 그림이 없어 해양이로 채운 끼니는 표 아래 **보관함에 그림이 없는 끼니** 목록에 나오며, 다음에 만들 그림 목록으로 씁니다. 그림 실패 시 기본 식단 Story가 게시되면 결과를 경고로 표시하되 CLI 종료 코드는 바꾸지 않습니다. 이미 올라간 Story는 다시 실행해도 건너뛰므로, 그림을 넣어 다시 올리려면 `force`를 켭니다. `.art.json`에서 실패 사유와 호출/캐시 횟수를 확인하고, `generate` 모드에서 생긴 Cloudflare 오류는 `cloudflareError`의 단계·모델·HTTP 상태·오류 코드·`cf-ray` 요청 ID와 `responseBody` 원문으로 조사하세요. 원문은 비밀값을 가린 뒤 저장되며 Actions 실행 로그와 `.run.json`의 `art.cloudflareError`에서도 확인할 수 있습니다.

cron-job.org에서 시간대를 **Asia/Seoul**, 메서드를 **POST**로 설정합니다. Daily 예약은 매일 22:00, Weekly 예약은 매일 18:00이 기본값이며, 시각은 [텔레그램 봇](telegram.md#올리는-시각)에서 바꿉니다. 어느 요일에 올릴지는 운영 설정이 정합니다. 확인할 주가 없는 날(예: 월요일에 올릴 때의 일요일)에도 실행은 시작되며, 아무것도 조회하지 않고 `쉬는 요일`로 끝납니다. Daily는 날짜를 비워 호출하면 운영 설정의 `posting.storyTime`과 `posting.storyMenu`로 그날 식단인지 다음 날 식단인지 정합니다. 기존 세 예약 작업은 비활성화하고 Daily·Weekly 두 작업만 사용합니다.

공통 헤더:

```text
Authorization: Bearer <GitHub PAT>
Accept: application/vnd.github+json
Content-Type: application/json
X-GitHub-Api-Version: 2022-11-28
```

PAT에는 해당 저장소의 Actions 읽기/쓰기 권한이 필요합니다.

매일 Story URL:

```text
https://api.github.com/repos/sihyeon10222/kmou_meal/actions/workflows/daily.yml/dispatches
```

```json
{
  "ref": "main",
  "inputs": { "preview": "false" }
}
```

주간 피드 URL:

```text
https://api.github.com/repos/sihyeon10222/kmou_meal/actions/workflows/weekly.yml/dispatches
```

```json
{
  "ref": "main",
  "inputs": {
    "restaurant": "all",
    "preview": "false",
    "force": "false"
  }
}
```

예약 본문에는 날짜를 고정하지 않습니다. **이전 입력 `run_mode`, `preview_only`, `kind`, `force_publish`, `base_date`, `target_week`는 제거됐으므로 위 본문으로 교체해야 합니다.**

요청 접수와 실제 게시는 다릅니다. **GitHub → Actions → 실행 기록**에서 성공 여부와 Artifacts의 이미지·JSON을 확인합니다. Artifact는 7일 보관됩니다.

### GitHub 수동 실행

자동 운영에는 `daily.yml`, `weekly.yml`, `preview.yml`, `redraw.yml`, `check.yml`, `ci.yml`, `dependabot-auto-merge.yml` 일곱 workflow가 있습니다. 앞의 두 개가 실제 실행이고 `preview.yml`은 텔레그램 봇의 테스트 이미지, `redraw.yml`은 봇에서 요청한 그림 다시 그리기, `check.yml`은 봇의 [전체 점검](telegram.md#점검과-수리), `ci.yml`은 코드 검증, 마지막은 Dependabot PR 자동 병합 전용입니다. **Actions → Daily KMOU Stories → Run workflow**에서 전체 또는 개별 Story를 실행할 수 있습니다.

- **Daily KMOU Stories**: `restaurant`, `meal`, `date`, `preview`, `art`, `force`, `manual`. `date`를 비우면 운영 설정의 시각에 맞는 날, 기본값으로는 한국시간 내일 식단을 대상으로 합니다(로컬 CLI의 기본값은 오늘). `restaurant=all`, `meal=all`이면 네 식당 전체를 실행합니다. `art` 기본값은 `auto`로, 게시할 때는 운영 설정의 `art.food`를 따르고(기본 `generate`) 미리보기에는 보관함 그림만 씁니다. 미리보기에서 새 그림까지 보려면 `generate`를 고르며 이때는 실제 비용이 듭니다. 반복 디자인 확인에는 `cache`, 장식 제외에는 `off`를 선택합니다.
- **KMOU Weekly Feed**: `restaurant` (`all`, `badaro`, `snack`, `teacher`, `dormitory`), `date` 또는 `week`, `preview`, `force`, `manual`, `unlock`. `manual`은 텔레그램 봇이 직접 올릴 때, `unlock`은 봇에서 [멈춘 게시물](telegram.md#멈춘-주간-게시물)을 풀 때 켭니다.
- **KMOU Preview**: `kind`(`story`, `weekly`), `restaurant`, `date` 또는 `week`. 이미지를 [텔레그램 봇](telegram.md)으로 보냅니다. Instagram 토큰이 없어 게시할 수 없고, 게시 workflow와 다른 대기열을 씁니다.
- **KMOU Food Picture**(`redraw.yml`): `action`(`redraw`, `undo`), `id`. Gemini가 그린 그림 하나를 다시 그리거나(유료) 이전 그림으로 되돌리고 텔레그램으로 보냅니다.
- **Validate KMOU**: 입력값 없이 **Run workflow**로 `typecheck → lint → test → build` 전체 검증을 실행합니다. `main` push와 pull request의 자동 검증도 유지합니다.
- **Dependabot auto-merge**: 분기마다(1·4·7·10월 1일) 열리는 Dependabot PR 하나(npm과 Actions를 `multi-ecosystem-groups`로 묶음)에 자동 병합을 켭니다. main 브랜치 보호가 `validate` 검사(Validate KMOU)를 필수로 요구하므로 CI가 통과해야 병합됩니다. npm은 minor·patch만 열리고(major는 `dependabot.yml`에서 제외), Actions는 major도 병합합니다. npm major 보안 업데이트만 자동 병합하지 않고 남깁니다. 저장소 관리자의 main 직접 푸시는 보호 규칙을 우회합니다. 자동 병합 커밋은 `GITHUB_TOKEN`으로 만들어져 push CI가 돌지 않습니다. 대신 사전 검증이 그 PR의 통과 기록을 찾아, 파일이 똑같으면 그것으로 인정합니다. 자동 병합에는 검토가 없으므로 `cooldown`으로 공개 14일이 지난 버전만 받습니다.
- **조용한 고장 감시**: 실제 Daily 실행은 방학에도 끝날 때 다음을 확인하고, 문제가 있으면 GitHub 이슈 댓글로 운영자를 멘션하고 같은 내용을 [텔레그램](telegram.md#받는-알림)으로도 보냅니다. 실행 결과(성공·실패)는 바꾸지 않습니다.
  - **빈 식단**: 학기 중 공휴일이 아닌 평일에 한 식당의 하루 식단이 통째로 비었고, 그 앞의 같은 조건 이틀도 비어 있으면 `KMOU 빈 식단 알림`에 남깁니다(식당별 주 1회). 앞선 이틀은 학교에 다시 조회해, 내일 식단이 아직 올라오지 않은 평소 상황과 구분합니다. 학교가 필드 이름이나 날짜 형식을 바꿔 응답이 `식단 없음`으로 읽히면 실패 없이 `학교 업데이트 전` Story만 나가므로, 이 알림이 유일한 신호입니다. 방학에는 닫은 식당이 비어 있는 것이 정상이므로, 방학 평일 사흘 연속 **게시하는(켜 둔) 식당이 모두** 비었을 때만 남깁니다(주 1회). 한두 식당만 켜 두면 평범한 방학 휴무에도 알림이 올 수 있습니다.
  - **식단 확인**: 학교가 같은 날 식단을 두 번 올렸거나 학식에 이미지에 없는 코너가 생기면 `KMOU 식단 확인 알림`에 남깁니다(건마다 한 번).
  - **음식 그림 AI**: 메뉴를 고르는 Workers AI나 그림을 그리는 Gemini가 실패해 그림이 빠지면 `KMOU 음식 그림 오류 알림`에 Story·오류와 바꿔야 할 Secret이나 모델을 남깁니다(인증 거절·메뉴 읽는 모델 종료·그림 모델 거절·설정 누락·그 밖의 오류별 주 1회). Story는 그림 없이 정상 게시되고 실행도 성공으로 끝납니다.
  - **텔레그램 봇**: 봇이 응답하지 않거나 봇의 GitHub 토큰이 거절되면 `KMOU 텔레그램 봇 알림`에 남깁니다(주 1회). [텔레그램 봇](telegram.md)을 설정하지 않았으면 확인하지 않습니다.
  - **식당 공지**: 생협·학생생활관·승선생활관 게시판에 식당 운영에 관한 새 공지(14일 안)가 있으면 `KMOU 식당 공지 알림`에 남깁니다(공지별 한 번). 제목으로만 고르고 이미지의 정보는 바꾸지 않습니다. 게시판의 형식이 바뀌어 읽지 못하면 월 1회 알립니다.
  - **그림 모델**: Google 문서에서 새 그림 모델이나 지금 쓰는 모델의 종료 발표를 찾으면 `KMOU 그림 모델 알림`에 남깁니다(소식별 한 번, 종료는 14일 전에 한 번 더). 문서의 형식이 바뀌어 읽지 못하면 그것도 월 1회 알립니다. 모델은 저절로 바꾸지 않습니다([그림 모델](telegram.md#그림-모델)).
  - **의존성 업데이트**: Dependabot PR이 7일 넘게 열려 있거나(CI 실패 등. 90일이 지나면 GitHub가 Dependabot을 일시중지합니다) 마지막 병합이 200일을 넘으면(`dependabot.yml` 오류, 일시중지, 자동 병합 해제) `KMOU 의존성 업데이트 알림`에 남깁니다(문제별 월 1회).
  - **예약 실행**: 실행이 아예 시작되지 않으면 위의 점검도 돌지 않으므로, Supabase의 `pg_cron`이 매일 22:30에 텔레그램 봇을 불러 확인합니다. 따로 켜야 합니다. ([예약 실행 확인](telegram.md#예약-실행-확인))
- 게시 workflow(Daily·Weekly)는 공용 액션 `.github/actions/verify-commit`으로 사전 검증을 처리합니다. 실행 커밋이나, 그 커밋을 만든 PR 가운데 파일이 완전히 같은 것에 성공한 Validate KMOU 기록이 있으면 검증을 생략하고, 기록이 없거나(다른 브랜치, CI 진행 중·실패) 조회에 실패하면 `typecheck → lint → test`를 실행한 뒤 게시합니다. 게시는 `tsx`로 `src`를 직접 실행하므로 게시 workflow에서는 build를 하지 않습니다.
- 공통 setup(`.github/actions/setup`)은 npm 캐시와 Playwright headless shell(`--only-shell`) 캐시를 사용합니다. 브라우저 캐시 키는 설치된 Playwright 버전이므로 다른 의존성을 바꿔도 브라우저를 다시 받지 않고, Playwright를 올리면 새로 설치합니다. 캐시된 브라우저가 바로 실행되면 apt 설치(`install-deps`)를 건너뜁니다. 러너 이미지에 필요한 공유 라이브러리가 이미 있기 때문이며, 실행에 실패할 때만 apt로 설치합니다. 내장 폰트에 없는 글자를 그리는 대체 폰트는 브라우저를 처음 설치할 때 `~/.local/share/fonts/playwright`에 복사해 같은 캐시에 보관합니다.

Daily의 preview 기본값은 false, Weekly의 기본값은 true입니다. 실제 게시하려면 preview를 해제합니다. 동일 계정의 게시 workflow는 하나의 대기열을 공유합니다.

```bash
gh workflow run daily.yml --ref main -f preview=true -f date=2026-09-21
gh workflow run weekly.yml --ref main -f restaurant=all -f preview=true -f week=2026-W39
gh workflow run ci.yml --ref main
```

