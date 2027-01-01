import type { Button, Screen } from '../clients/telegram/client.js';
import { runTime, timeLabel } from '../domain/schedule.js';
import type { Feed, Settings } from '../domain/settings.js';

/** The screens for when something is broken: what the bot can check and repair itself, and what has to be done on another site. */
const back: Button[] = [{ text: '← 점검과 수리', data: 'm:health' }];
const NAMES: Readonly<Record<Feed, string>> = { story: 'Story', weekly: '주간 피드' };
const VALID_MINUTES = 10;
const minute = (now: Date) => Math.floor(now.getTime() / 60_000);
export const confirmedAt = (shown: string | undefined, now: Date) => { const age = minute(now) - Number.parseInt(shown ?? '', 36); return age >= 0 && age < VALID_MINUTES; };

/** `schedule`: what cron-job.org has, or why that could not be told; without its key nothing is known. */
export function healthScreen(settings: Settings, schedule: Readonly<Record<Feed, { time: string } | { trouble: string }>> | undefined): Screen {
  const lines = (['weekly', 'story'] as const).map(feed => {
    const found = schedule?.[feed], wanted = runTime(settings, feed);
    if (!found) return `${NAMES[feed]} 예약: 봇에 cron-job.org 키가 없어 확인하지 못합니다`;
    return 'trouble' in found ? `⚠️ ${NAMES[feed]} 예약: ${found.trouble}` : found.time === wanted ? `✅ ${NAMES[feed]} 예약: 매일 ${timeLabel(wanted)}` : `⚠️ ${NAMES[feed]} 예약: ${timeLabel(found.time)}인데 설정은 ${timeLabel(wanted)}입니다`;
  });
  return {
    text: ['점검과 수리', lines.join('\n'), '전체 점검: 학교 사이트, Instagram, 저장소, AI가 지금 되는지 하나씩 확인해 몇 분 안에 결과를 보냅니다. 아무것도 올라가지 않습니다.',
      '예약 다시 맞추기: 정해진 시각에 저절로 시작되지 않을 때 누릅니다.', '코드 검사 다시 돌리기: 코드 검사가 실패해 올리지 못했다는 알림이 왔을 때 누릅니다.'].join('\n\n'),
    buttons: [[{ text: '🔍 전체 점검', data: 'v:check' }], ...(schedule ? [[{ text: '🔧 예약 다시 맞추기', data: 'm:cron' }]] : []), [{ text: '🔁 코드 검사 다시 돌리기', data: 'v:ci' }],
      [{ text: '🔑 열쇠 바꾸는 방법', data: 'm:secrets' }, { text: '업데이트 되돌리기', data: 'm:revert' }], [{ text: '최근 실행', data: 'm:runs' }, { text: '← 처음으로', data: 'm:home' }]],
  };
}
export const cronScreen = (settings: Settings, now: Date): Screen => ({
  text: ['예약을 다시 맞출까요?', `cron-job.org의 예약 두 개를 처음 만든 상태로 다시 씁니다. 꺼졌거나 지워졌거나 GitHub 토큰이 만료된 예약이 이것으로 고쳐집니다.\n- 주간 피드: 매일 ${timeLabel(runTime(settings, 'weekly'))}\n- Story: 매일 ${timeLabel(runTime(settings, 'story'))}`,
    '예약에 든 GitHub 토큰도 봇이 쓰는 만료 없는 토큰으로 바꿉니다. 누른다고 바로 올라가는 것은 없습니다.'].join('\n\n'),
  buttons: [[{ text: '🔧 다시 맞추기', data: `v:cron:${minute(now).toString(36)}` }, { text: '취소', data: 'm:health' }]],
});

export const secretsScreen = (repo: string): Screen => ({
  text: ['열쇠 바꾸는 방법', '열쇠(토큰과 키)는 텔레그램으로 보내지 마세요. 대화에 남습니다. 아래 순서로 GitHub에서 직접 바꿉니다.',
    "1. 새 열쇠를 만듭니다.\n- Instagram: Meta 비즈니스 설정 → 시스템 사용자 → 토큰 생성. 만료 없음, 권한 instagram_basic, instagram_content_publish, instagram_manage_contents\n- Gemini: AI Studio → API keys\n- Cloudflare: My Profile → API Tokens → Workers AI 권한\n- Supabase: Project Settings → API Keys → Secret key",
    '2. 아래 GitHub Secrets를 열고, 바꿀 이름 옆의 연필을 눌러 새 값을 붙여 넣습니다.\n- Instagram: IG_ACCESS_TOKEN\n- Gemini: GEMINI_API_KEY\n- Cloudflare: CLOUDFLARE_API_TOKEN\n- Supabase: SUPABASE_SECRET_KEY',
    "3. '전체 점검'으로 되는지 확인합니다.",
    '이 봇이 쓰는 열쇠(텔레그램, GitHub)와 봇의 코드는 처음 설정한 Mac에서 npm run bot:deploy로 바꿉니다.'].join('\n\n'),
  buttons: [[{ text: 'GitHub Secrets 열기', url: `https://github.com/${repo}/settings/secrets/actions` }], [{ text: 'Meta 비즈니스 설정', url: 'https://business.facebook.com/settings/system-users' }, { text: 'AI Studio', url: 'https://aistudio.google.com/api-keys' }],
    [{ text: 'Cloudflare', url: 'https://dash.cloudflare.com/profile/api-tokens' }, { text: 'Supabase', url: 'https://supabase.com/dashboard/projects' }], [{ text: '🔍 전체 점검', data: 'v:check' }], back],
});

export const revertScreen = (repo: string): Screen => ({
  text: ['업데이트 되돌리기', '라이브러리 업데이트는 석 달에 한 번 검사를 통과하면 저절로 들어옵니다. 그 뒤로 게시가 계속 실패하면 마지막 업데이트를 되돌립니다.',
    "1. 먼저 '코드 검사 다시 돌리기'를 해 봅니다. 우연히 실패한 것이면 이것으로 끝납니다.\n2. 아래 목록에서 가장 위의 업데이트를 엽니다.\n3. 글 아래쪽의 Revert를 누르고 Create pull request를 누릅니다.\n4. 몇 분 뒤 검사가 초록색이 되면 Merge pull request를 누릅니다.",
    '되돌려도 설정과 게시 기록은 그대로입니다.'].join('\n\n'),
  buttons: [[{ text: '병합된 업데이트 목록', url: `https://github.com/${repo}/pulls?q=${encodeURIComponent('is:pr is:merged author:app/dependabot')}` }], [{ text: '🔁 코드 검사 다시 돌리기', data: 'v:ci' }], back],
});

/** What happened, in the operator's words, and the screen for it. */
const SITUATIONS: readonly (readonly [string, string, string])[] = [
  ['식단이 틀렸거나 비어 있어요', '식단 고치기', 'm:meals'], ['배식 시간이나 장소가 바뀌었어요', '식당 정보', 'm:info'], ['올라가야 할 것이 안 올라갔어요', '게시 현황', 'm:posts'],
  ['지금 바로, 또는 다시 올리고 싶어요', '지금 올리기', 'm:post'], ['며칠 쉬고 싶어요', '자동 게시', 'm:off'], ['올리는 요일이나 시각을 바꾸고 싶어요', '게시', 'm:posting'],
  ['한 메뉴의 그림이 이상해요', '메뉴별 그림', 'm:dishes'], ['그림값이 많이 나가요', '그림', 'm:art'], ['게시글에 하고 싶은 말이 있어요', '게시글 문구', 'm:texts'],
  ['알림이 너무 많거나 안 와요', '알림', 'm:notify'], ['어딘가 고장 난 것 같아요', '점검과 수리', 'm:health'], ['바꾼 것을 되돌리고 싶어요', '바꾼 설정', 'm:changes'],
];
export const helpScreen = (repo: string): Screen => ({
  text: `이럴 땐 이렇게\n\n${SITUATIONS.map(([what, where]) => `- ${what} → ${where}`).join('\n')}\n\n무엇을 바꾸든 먼저 테스트 이미지로 볼 수 있고, 바꾼 설정에서 하나씩 되돌릴 수 있습니다.`,
  buttons: [...Array.from({ length: Math.ceil(SITUATIONS.length / 2) }, (_, row) => SITUATIONS.slice(row * 2, row * 2 + 2).map(([, text, data]) => ({ text, data }))),
    [{ text: '자세한 안내', url: `https://github.com/${repo}/blob/main/docs/operations/without-code.md` }], [{ text: '← 처음으로', data: 'm:home' }]],
});
