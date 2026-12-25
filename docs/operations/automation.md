# 자동화: 예약은 두 개

| 시간 (Asia/Seoul) | Workflow | 순서 |
| --- | --- | --- |
| 매일 22:00 | `daily.yml` | 다음 날 기숙사 전체 → 승선생활관 전체 → 학식 → 교직원 전체 Story |
| 매일 18:00 | `weekly.yml` | 일요일에는 다음 주, 월~토에는 해당 주의 세 게시물을 확인해 아직 올리지 않은 종류는 식단이 비어 있어도 게시하고, 이미 올린 종류는 미래의 빈 끼니에 식단이 추가됐을 때만 재게시 |

**학기 중에만 게시합니다.** 실제 실행은 먼저 [학교 학사일정](https://www.kmou.ac.kr/onestop/cm/cntnts/cntntsView.do?mi=74&cntntsId=1755)에서 학기(개강일~방학 시작 전날)를 읽습니다. Story는 대상 날짜가 학기 밖이면 식단을 조회하지 않고 모든 식당을 `skipped`로 남긴 뒤 Instagram 계정과 Supabase 저장소를 점검합니다. 점검은 무료 Supabase 프로젝트가 7일 무활동으로 일시중지되지 않게 하는 역할도 하며, 실패하면 실행이 실패해 GitHub 알림이 옵니다. 주간 피드는 월~금 중 학기일이 하루도 없는 주를 건너뛰고 `--force`로도 올리지 않습니다. 12/21 하루만 남은 학기 마지막 주처럼 학기일이 하루라도 있으면 올리고, 남은 방학 날은 `방학 휴무`나 실제 메뉴로 나갑니다. 다만 실행일 뒤로 그 학기가 하루도 남지 않으면(12/21부터) 학교가 방학 메뉴를 추가해도 그 주를 올리거나 교체하지 않습니다. 개강 주는 개강 전 일요일에 올립니다. 학사일정 페이지를 읽지 못하거나 그해 일정이 아직 없으면 3/2·9/1 이후 첫 평일 개강, 16주로 추정하며, Actions Summary에 학기 날짜와 출처(`학사일정`/`추정`)가 남습니다. 미리보기는 기간과 무관하게 동작합니다.

Story와 게시물은 독립적으로 실행됩니다. 주말 대상 학식·교직원 Story는 건너뛰고 기숙사·승선생활관은 매일 처리합니다. 정상 조회에서 메뉴가 없어도 건너뛰지 않고 게시합니다. 공휴일·개교기념일(11/5)에 하루가 통째로 비었거나 학교가 칸마다 한 자씩 휴무를 적었거나 미운영 안내뿐이면 그날 모든 칸에 `<공휴일> 휴무`(예: `개천절 휴무`, `추석 연휴 휴무`)를 표시하고 음식 그림·해양이를 넣지 않습니다. 학기 밖(방학)에 하루가 통째로 비면 `방학 휴무`입니다(학기는 학사일정, 읽지 못하면 추정). 공휴일은 실행마다 Google 공휴일 달력을 읽고 계산한 공휴일과 합칩니다. 달력을 읽지 못하면 계산한 공휴일만 쓰고 Actions Summary에 `공휴일` 메모를 남깁니다([ADR 0010](../adr/0010-holiday-closures.md)). 공휴일이 아닌 학기 중에 한 식당의 하루가 통째로 비면 학교가 아직 식단을 올리지 않은 것이므로 그날 칸에 `학교 업데이트 전`을, 다른 끼니는 있는데 일부만 비면 `등록된 식단 없음`을 표시합니다. 학교가 미운영 안내를 메뉴 칸에 넣으면 그 문구를 그대로 표시하고, 칸마다 한 자씩 적은 휴무 안내(`미|운|영`)는 한 문구로 합칩니다. HTTP·파싱·응답 날짜 오류를 빈 식단으로 처리하지 않습니다.

Story 실행 결과는 Actions Summary와 `.run.json`에 남습니다. 실패는 `fetch`·`render`·`publish` 단계로 구분하고, 정상 빈 식단 게시도 표시합니다. 게시 후 기록 저장/활성 Story 확인에 실패하면 `published`와 게시물 ID를 보존하고 경고를 남깁니다. 이 경고도 확인이 필요하므로 CLI는 종료 코드 1을 반환합니다. 성공/경고 항목을 포함한 전체 배치를 다시 실행하면 중복 게시되므로 실패한 식당만 선택하세요. 게시 응답이 유실된 경우에는 계정과 `.publish.json`부터 확인하세요.

음식 그림의 적용·생략·실패도 Actions Summary의 `음식 그림` 열과 `.run.json`의 `art`에 남습니다. 보관함에 그림이 없어 해양이로 채운 끼니는 표 아래 **보관함에 그림이 없는 끼니** 목록에 나오며, 다음에 만들 그림 목록으로 씁니다. 그림 실패 시 기본 식단 Story가 게시되면 결과를 경고로 표시하되 CLI 종료 코드는 바꾸지 않습니다. 이 경우 이미 게시된 Story를 다시 실행하면 중복 게시됩니다. `.art.json`에서 실패 사유와 호출/캐시 횟수를 확인하고, `generate` 모드에서 생긴 Cloudflare 오류는 `cloudflareError`의 단계·모델·HTTP 상태·오류 코드·`cf-ray` 요청 ID와 `responseBody` 원문으로 조사하세요. 원문은 비밀값을 가린 뒤 저장되며 Actions 실행 로그와 `.run.json`의 `art.cloudflareError`에서도 확인할 수 있습니다.

cron-job.org에서 시간대를 **Asia/Seoul**, 메서드를 **POST**로 설정합니다. Daily 예약은 매일 22:00, Weekly 예약은 요일 전체를 선택해 매일 18:00에 실행합니다. Daily는 날짜를 비워 호출하면 한국시간 내일 식단을 게시하므로 예약 시각을 22:00으로 두어야 합니다. 기존 세 예약 작업은 비활성화하고 Daily·Weekly 두 작업만 사용합니다.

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

자동 운영에는 `daily.yml`, `weekly.yml`, `ci.yml`, `dependabot-auto-merge.yml` 네 workflow가 있습니다. 앞의 두 개가 실제 실행이고 `ci.yml`은 코드 검증, 마지막은 Dependabot PR 자동 병합 전용입니다. **Actions → Daily KMOU Stories → Run workflow**에서 전체 또는 개별 Story를 실행할 수 있습니다.

- **Daily KMOU Stories**: `restaurant`, `meal`, `date`, `preview`, `art`, `ignore_semester`. `date`를 비우면 한국시간 내일 식단을 대상으로 합니다(로컬 CLI의 기본값은 오늘). `restaurant=all`, `meal=all`이면 네 식당 전체를 실행합니다. `art` 기본값은 `generate`이며, Actions의 미리보기에서도 실제 음식 그림을 생성합니다. 반복 디자인 확인에는 `cache`, 장식 제외에는 `off`를 선택합니다.
- **KMOU Weekly Feed**: `restaurant` (`all`, `combined`, `badaro`, `dormitory`), `date` 또는 `week`, `preview`, `force`, `ignore_semester`.
- `ignore_semester`를 켜면 방학 중에도 실제로 게시합니다. 예약 본문에는 넣지 않으므로 예약 실행은 항상 학기 중에만 게시합니다.
- **Validate KMOU**: 입력값 없이 **Run workflow**로 `typecheck → lint → test → build` 전체 검증을 실행합니다. `main` push와 pull request의 자동 검증도 유지합니다.
- **Dependabot auto-merge**: 분기마다(1·4·7·10월 1일) 열리는 Dependabot PR 하나(npm과 Actions를 `multi-ecosystem-groups`로 묶음)에 자동 병합을 켭니다. main 브랜치 보호가 `validate` 검사(Validate KMOU)를 필수로 요구하므로 CI가 통과해야 병합됩니다. npm은 minor·patch만 열리고(major는 `dependabot.yml`에서 제외), Actions는 major도 병합합니다. npm major 보안 업데이트만 자동 병합하지 않고 남깁니다. 저장소 관리자의 main 직접 푸시는 보호 규칙을 우회합니다. 자동 병합 커밋은 `GITHUB_TOKEN`으로 만들어져 push CI가 돌지 않으므로, 다음 게시 실행의 사전 검증이 `typecheck → lint → test`를 직접 실행합니다. 자동 병합에는 검토가 없으므로 `cooldown`으로 공개 14일이 지난 버전만 받습니다.
- **조용한 고장 감시**: 실제 Daily 실행(방학 점검 포함)은 끝날 때 세 가지를 확인하고, 문제가 있으면 GitHub 이슈 댓글로 운영자를 멘션합니다. 실행 결과(성공·실패)는 바꾸지 않습니다.
  - **빈 식단**: 학기 중 공휴일이 아닌 평일에 한 식당의 하루 식단이 통째로 비었고, 그 앞의 같은 조건 이틀도 비어 있으면 `KMOU 빈 식단 알림`에 남깁니다(식당별 주 1회). 앞선 이틀은 학교에 다시 조회해, 내일 식단이 아직 올라오지 않은 평소 상황과 구분합니다. 학교가 필드 이름이나 날짜 형식을 바꿔 응답이 `식단 없음`으로 읽히면 실패 없이 `학교 업데이트 전` Story만 나가므로, 이 알림이 유일한 신호입니다.
  - **음식 그림 AI**: 메뉴를 고르는 Workers AI나 그림을 그리는 Gemini가 실패해 그림이 빠지면 `KMOU 음식 그림 오류 알림`에 Story·오류와 바꿔야 할 Secret을 남깁니다(인증 거절·설정 누락·그 밖의 오류별 주 1회). Story는 그림 없이 정상 게시되고 실행도 성공으로 끝납니다. 방학에는 AI를 부르지 않으므로, 그사이 끊긴 토큰은 개강 후 보관함에 없는 메뉴가 처음 나온 날 알게 됩니다.
  - **의존성 업데이트**: Dependabot PR이 7일 넘게 열려 있거나(CI 실패 등. 90일이 지나면 GitHub가 Dependabot을 일시중지합니다) 마지막 병합이 200일을 넘으면(`dependabot.yml` 오류, 일시중지, 자동 병합 해제) `KMOU 의존성 업데이트 알림`에 남깁니다(문제별 월 1회).
- 게시 workflow(Daily·Weekly)는 공용 액션 `.github/actions/verify-commit`으로 사전 검증을 처리합니다. 실행 커밋에 성공한 Validate KMOU 기록이 있으면 검증을 생략하고, 기록이 없거나(다른 브랜치, CI 진행 중·실패) 조회에 실패하면 `typecheck → lint → test`를 실행한 뒤 게시합니다. 게시는 `tsx`로 `src`를 직접 실행하므로 게시 workflow에서는 build를 하지 않습니다.
- 공통 setup(`.github/actions/setup`)은 npm 캐시와 Playwright headless shell(`--only-shell`) 캐시를 사용합니다. 브라우저 캐시 키는 설치된 Playwright 버전이므로 다른 의존성을 바꿔도 브라우저를 다시 받지 않고, Playwright를 올리면 새로 설치합니다. 캐시된 브라우저가 바로 실행되면 apt 설치(`install-deps`)를 건너뜁니다. 러너 이미지에 필요한 공유 라이브러리가 이미 있기 때문이며, 실행에 실패할 때만 apt로 설치합니다. 내장 폰트에 없는 글자를 그리는 대체 폰트는 브라우저를 처음 설치할 때 `~/.local/share/fonts/playwright`에 복사해 같은 캐시에 보관합니다.

Daily의 preview 기본값은 false, Weekly의 기본값은 true입니다. 실제 게시하려면 preview를 해제합니다. 동일 계정의 게시 workflow는 하나의 대기열을 공유합니다.

```bash
gh workflow run daily.yml --ref main -f preview=true -f date=2026-09-21
gh workflow run weekly.yml --ref main -f restaurant=all -f preview=true -f week=2026-W39
gh workflow run ci.yml --ref main
```

