# 코드 없이 운영하기

코드를 고칠 사람이 없어도 계정을 계속 운영하기 위한 안내입니다. 거의 모든 일은 텔레그램 봇에서 합니다. 봇에게 `/menu`를 보내면 첫 화면이, `/help`를 보내면 아래 표와 같은 길잡이가 나옵니다.

## 봇에서 하는 일

| 상황 | 봇에서 누를 것 |
| --- | --- |
| 식단이 틀렸거나 비어 있음 | 식단 고치기 → 식당 → 날짜 |
| 학교 사이트가 바뀌거나 막혀 식단을 읽지 못함 | 식단 고치기에서 그날 칸을 적고 **이 내용만 쓰기** |
| 배식 시간, 장소, 쉬는 끼니, 식당 이름이 바뀜 | 식당 정보. 날짜가 정해진 변경은 미리 넣어 둡니다 |
| 올라가야 할 것이 안 올라감 | 게시 현황 → 지금 올리기. 계속 그러면 점검과 수리 |
| 정해진 시각에 시작되지 않음 | 점검과 수리 → 예약 다시 맞추기 |
| 며칠 쉬고 싶음 | 자동 게시 끄기 → 다시 켤 날 |
| 올리는 요일·시각을 바꾸고 싶음 | 게시 |
| 한 메뉴의 그림이 이상함 | 그림 → 메뉴별 그림 |
| 그림 모델이 종료됨, 그림값을 줄이고 싶음 | 그림 → 그림 모델 바꾸기, 월 예산 바꾸기 |
| 메뉴 읽는 AI가 없어졌다는 알림 | 그림 → 메뉴 읽는 AI |
| 게시글 문구나 해시태그를 바꾸고 싶음 | 게시글 문구 |
| 알림이 너무 많음 | 알림에서 종류별로 끄기 |
| 어디가 고장인지 모르겠음 | 점검과 수리 → 전체 점검 |
| 바꾼 것을 되돌리고 싶음 | 바꾼 설정 |

무엇을 바꾸든 **테스트 이미지**로 먼저 볼 수 있습니다. 테스트는 Instagram에 올라가지 않습니다.

## 봇으로 할 수 없는 일

| 상황 | 할 일 |
| --- | --- |
| Instagram·Gemini·Cloudflare·Supabase 열쇠가 거절됨 | [열쇠 바꾸기](#열쇠-바꾸기) |
| 자동 업데이트 뒤로 게시가 계속 실패함 | [업데이트 되돌리기](#업데이트-되돌리기) |
| 봇이 대답하지 않음 | [봇이 멈췄을 때](#봇이-멈췄을-때) |
| 이미 올린 게시물을 지우거나 글을 고침 | Instagram 앱에서 합니다 |
| 이미지의 디자인, 새 식당 추가 | 코드를 고쳐야 합니다 |

### 열쇠 바꾸기

열쇠(토큰과 키)는 텔레그램으로 보내지 않습니다. 대화에 그대로 남습니다.

1. 새 열쇠를 만듭니다.

   | 이름 | 만드는 곳 |
   | --- | --- |
   | `IG_ACCESS_TOKEN` | [Meta 비즈니스 설정](https://business.facebook.com/settings/system-users) → 시스템 사용자 → 토큰 생성. 만료 없음, 권한 `instagram_basic`·`instagram_content_publish`·`instagram_manage_contents` |
   | `GEMINI_API_KEY` | [AI Studio](https://aistudio.google.com/api-keys) |
   | `CLOUDFLARE_API_TOKEN` | [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens), Workers AI 권한 |
   | `SUPABASE_SECRET_KEY` | [Supabase](https://supabase.com/dashboard/projects) → Project Settings → API Keys → Secret key |

2. [GitHub Secrets](https://github.com/sihyeon10222/kmou_meal/settings/secrets/actions)에서 그 이름 옆의 연필을 눌러 새 값을 붙여 넣습니다. 휴대폰 브라우저에서도 됩니다.
3. 봇의 **점검과 수리 → 전체 점검**으로 확인합니다.

### 업데이트 되돌리기

라이브러리 업데이트는 석 달에 한 번(1·4·7·10월) 검사를 통과하면 저절로 들어옵니다. 그 뒤로 게시가 계속 실패하면 되돌립니다.

1. 봇의 **점검과 수리 → 코드 검사 다시 돌리기**를 먼저 눌러 봅니다. 우연히 실패한 것이면 이것으로 끝납니다.
2. [병합된 업데이트 목록](https://github.com/sihyeon10222/kmou_meal/pulls?q=is%3Apr+is%3Amerged+author%3Aapp%2Fdependabot)에서 가장 위의 것을 엽니다.
3. 아래쪽의 **Revert**를 누르고 **Create pull request**를 누릅니다.
4. 검사가 초록색이 되면 **Merge pull request**를 누릅니다.

설정과 게시 기록은 바뀌지 않습니다. 검사에 걸려 열린 채 남은 업데이트는 **Close pull request**로 닫아도 됩니다.

### 봇이 멈췄을 때

봇이 멈춰도 게시는 저장된 설정대로 계속됩니다.

1. [Supabase](https://supabase.com/dashboard/projects)에서 프로젝트가 일시중지됐으면 다시 켭니다. 그동안 밀린 버튼이 뒤늦게 적용될 수 있으니 `/menu`로 상태를 확인합니다.
2. 그래도 대답이 없으면 처음 설정한 Mac의 이 폴더에서 봇을 다시 올립니다.

   ```bash
   npm run bot:deploy
   ```

3. 급한 변경은 [GitHub 변수](https://github.com/sihyeon10222/kmou_meal/settings/variables/actions)의 `KMOU_SETTINGS`에서 직접 합니다. 게시를 멈추려면 값을 통째로 `{"posting":{"enabled":false}}`로 바꿉니다.

봇이 쓰는 텔레그램 토큰과 GitHub 토큰을 바꿀 때도 Mac의 `.env`를 고친 뒤 같은 명령을 씁니다([문제가 생기면](telegram.md#문제가-생기면)). 이 폴더와 `.env`는 지우지 않습니다.

## 그대로 두어도 되는 것

- Instagram 토큰과 봇의 GitHub 토큰은 만료가 없습니다(2027-01-01에 확인).
- 학기·방학·공휴일은 해마다 저절로 읽고, 읽지 못하면 계산합니다.
- Instagram API는 지금 쓰는 버전이 끝나도 Meta가 남아 있는 버전으로 바꿔 처리합니다(끝난 v8.0 요청이 v21.0으로 처리되는 것을 2027-01-01에 확인).
- 학교가 학식 코너의 이름을 바꾸면 이미지의 이름도 따라 바뀝니다.

한 번 해 두면 좋은 것이 하나 있습니다. cron-job.org 예약에 든 GitHub 토큰은 봇의 것과 달라 만료일을 확인하지 못했습니다. 봇의 **점검과 수리 → 예약 다시 맞추기**를 한 번 누르면 만료 없는 봇의 토큰으로 바뀝니다.
