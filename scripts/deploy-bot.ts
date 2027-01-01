import '../src/config/env.js';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { CronJobs } from '../src/clients/cron-job/schedule.js';
import { GitHubActions } from '../src/clients/github/actions.js';
import { TelegramClient } from '../src/clients/telegram/client.js';
import { parseSettings } from '../src/domain/settings.js';
import { BOT_FUNCTION, botUrl } from '../src/services/bot-watch.js';
import { safeError } from '../src/utils/safe-error.js';

// Usage: npm run bot:deploy [-- owner/repo] [--watch]
// Bundles the settings bot into one file, deploys it to the project's own Supabase as an Edge Function and points
// the Telegram webhook at it. Safe to repeat. Secrets travel by stdin or a private file, never in arguments or logs.
// `--watch` also has the project's database ask the bot every night whether the day's runs began. It stays registered,
// so later deployments leave the option out.
const root = fileURLToPath(new URL('..', import.meta.url));
const watch = process.argv.includes('--watch');
const repo = process.argv.slice(2).find(argument => argument !== '--watch') ?? 'sihyeon10222/kmou_meal';
/** 22:30 in Korea, half an hour after the day's last run is due by default. The check itself knows when each run is. pg_cron counts in UTC. */
const WATCH_AT = '30 13 * * *';

const required = (name: string, how: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`.env에 ${name}이 없습니다. ${how}`);
  return value;
};
/** Keeps a value this script produced for the next deployment and for `npm run secrets:sync`. */
async function remember(name: string, value: string): Promise<string> {
  await appendFile(join(root, '.env'), `\n${name}=${value}\n`, { mode: 0o600 });
  process.env[name] = value;
  console.log(`${name}: .env에 저장했습니다.`);
  return value;
}
function run(command: string, args: string[], input?: string): void {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...(input === undefined ? {} : { input }) });
  if (result.error || result.status !== 0) {
    // The tool's own message is the useful part; safeError masks a secret it might repeat.
    throw new Error(`${command} ${args[0]} ${args[1] ?? ''} 실패: ${(result.stderr || result.error?.message || '').trim().split('\n').slice(-3).join(' ')}`);
  }
}

/** Where the CLI finds config.toml and keeps its own files, instead of a new folder at the root. */
const WORKDIR = ['--workdir', 'deploy'];
/** Runs `use` with a private file that is gone afterwards, for what must not show up in arguments or logs. */
async function withPrivateFile(content: string, use: (path: string) => void): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'kmou-bot-'));
  try {
    const file = join(directory, 'private');
    await writeFile(file, content, { mode: 0o600 });
    use(file);
  } finally { await rm(directory, { recursive: true, force: true }); }
}
const setSecrets = (project: string, secrets: Record<string, string>) =>
  withPrivateFile(Object.entries(secrets).map(([name, value]) => `${name}=${value}\n`).join(''),
    // Without a terminal the CLI refuses a remote change unless it is confirmed up front.
    file => run('supabase', ['secrets', 'set', '--env-file', file, `--remote=${project}`, ...WORKDIR, '--yes']));

/**
 * The one clock besides cron-job.org. Its secret opens nothing but this check, so the database may keep it, and stays
 * the same, so a second registration that stops halfway does not lock the first one out. `cron.schedule` replaces the
 * job of the same name.
 */
async function registerWatch(project: string, url: string): Promise<void> {
  const secret = process.env.KMOU_WATCH_SECRET?.trim() || await remember('KMOU_WATCH_SECRET', randomBytes(32).toString('hex'));
  if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error('KMOU_WATCH_SECRET의 형식이 잘못됐습니다. .env에서 그 줄을 지우고 다시 실행하세요.');
  await setSecrets(project, { KMOU_WATCH_SECRET: secret });
  await withPrivateFile(`create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule('kmou-schedule-watch', '${WATCH_AT}', $job$
  select net.http_get(url := '${url}', headers := '{"X-Kmou-Watch":"${secret}"}'::jsonb, timeout_milliseconds := 30000)
$job$);
`, file => run('supabase', ['db', 'query', `--remote=${project}`, '--file', file, ...WORKDIR, '--yes']));
}

/** The bot takes the times in the settings for the real ones, so both have to agree before it may move them. */
async function checkSchedule(cron: CronJobs, stored: string): Promise<void> {
  const { posting } = parseSettings(stored).settings;
  for (const [workflow, time] of [['daily.yml', posting.storyTime], ['weekly.yml', posting.weeklyTime]] as const) {
    const actual = await cron.daily(workflow);
    if (actual !== time) throw new Error(`cron-job.org의 ${workflow} 시각(${actual})이 설정(${time})과 다릅니다. 사이트에서 ${time}으로 맞춘 뒤 다시 실행하고, 시각은 봇에서 바꾸세요.`);
  }
  console.log('cron-job.org 예약 확인 완료');
}

/** The one person who wrote to the new bot. Telegram only hands out updates while no webhook is set. */
async function findOwner(telegram: TelegramClient): Promise<string> {
  await telegram.call('deleteWebhook', {});
  type User = { id: number; is_bot: boolean; first_name: string; username?: string };
  const updates = await telegram.call<{ message?: { chat: { type: string }; from?: User } }[]>('getUpdates', { allowed_updates: ['message'] });
  const users = new Map(updates.flatMap(({ message }) => message?.chat.type === 'private' && message.from && !message.from.is_bot ? [[message.from.id, message.from] as const] : []));
  if (!users.size) throw new Error('텔레그램에서 새 봇에게 /start를 보낸 뒤 다시 실행하세요. 봇은 그 계정의 말만 듣습니다.');
  if (users.size > 1) throw new Error(`봇에게 말을 건 계정이 여럿입니다(${[...users.values()].map(user => `${user.first_name} ${user.id}`).join(', ')}). 본인 번호를 .env의 TELEGRAM_OWNER_ID에 적으세요.`);
  const [user] = users.values();
  console.log(`봇 주인: ${user!.first_name}${user!.username ? ` (@${user!.username})` : ''}`);
  return remember('TELEGRAM_OWNER_ID', String(user!.id));
}

try {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('저장소 형식: owner/repo');
  const token = required('TELEGRAM_BOT_TOKEN', '텔레그램 BotFather에서 /newbot으로 만든 토큰을 넣으세요.');
  const github = required('KMOU_GITHUB_TOKEN', 'GitHub fine-grained PAT(이 저장소, Actions·Variables 읽기/쓰기)를 넣으세요.');
  const supabase = new URL(required('SUPABASE_URL', '게시에 쓰는 Supabase 주소가 필요합니다.')).origin;
  const bucket = required('SUPABASE_BUCKET', '게시에 쓰는 버킷 이름이 필요합니다.');
  const project = new URL(supabase).hostname.split('.')[0]!;
  const telegram = new TelegramClient(token);
  const { username } = await telegram.call<{ username: string }>('getMe', {});

  const actions = new GitHubActions(repo, github);
  // The bot asks for test images from this workflow, so it has to be on GitHub before anything is registered.
  await actions.runs('preview.yml', 1).catch((error: unknown) => {
    throw new Error(`${safeError(error)} main에 preview.yml이 없어도 404가 납니다. 아직이면 먼저 푸시하세요.`);
  });
  // Writing back what is there proves the permission the bot needs without changing a setting.
  const stored = await actions.readVariable('KMOU_SETTINGS') ?? '{}';
  await actions.writeVariable('KMOU_SETTINGS', stored);
  console.log('GitHub 토큰 확인 완료');
  // An extra: without it the bot shows when the runs start but cannot move them.
  const cronKey = process.env.CRON_JOB_ORG_API_KEY?.trim();
  if (cronKey) await checkSchedule(new CronJobs(cronKey, repo), stored);

  const known = process.env.TELEGRAM_OWNER_ID?.trim(), owner = known || await findOwner(telegram);
  if (!/^\d+$/.test(owner)) throw new Error('TELEGRAM_OWNER_ID는 숫자여야 합니다.');
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || await remember('TELEGRAM_WEBHOOK_SECRET', randomBytes(32).toString('hex'));

  await build({
    entryPoints: [join(root, 'src/bot/main.ts')], outfile: join(root, `deploy/supabase/functions/${BOT_FUNCTION}/index.js`),
    bundle: true, format: 'esm', platform: 'neutral', target: 'es2023', logLevel: 'error',
  });
  const url = botUrl(supabase);
  // Before the new bot answers: buttons pressed while a broken one was silent must not act on settings that were
  // repaired on GitHub meanwhile.
  await telegram.call('setWebhook', { url, secret_token: secret, allowed_updates: ['message', 'callback_query'], max_connections: 1, drop_pending_updates: true });
  await setSecrets(project, {
    TELEGRAM_BOT_TOKEN: token, TELEGRAM_OWNER_ID: owner, TELEGRAM_WEBHOOK_SECRET: secret, KMOU_GITHUB_TOKEN: github, KMOU_REPOSITORY: repo,
    // Supabase reserves names that begin with its own.
    KMOU_BUCKET: bucket, ...(cronKey ? { CRON_JOB_ORG_API_KEY: cronKey } : {}),
  });
  run('supabase', ['functions', 'deploy', BOT_FUNCTION, `--remote=${project}`, ...WORKDIR, '--use-api', '--no-verify-jwt', '--yes']);
  console.log('Supabase Edge Function 배포 완료');

  await telegram.call('setMyCommands', { commands: [
    { command: 'menu', description: '처음 화면' }, { command: 'status', description: '게시 현황' }, { command: 'test', description: '테스트 이미지' },
    { command: 'post', description: '지금 올리기' }, { command: 'meals', description: '식단 고치기' }, { command: 'runs', description: '최근 실행' }, { command: 'help', description: '이럴 땐 이렇게' },
  ] });
  for (const [name, value] of Object.entries({ TELEGRAM_BOT_TOKEN: token, TELEGRAM_OWNER_ID: owner, TELEGRAM_WEBHOOK_SECRET: secret })) {
    run('gh', ['secret', 'set', name, '--repo', repo], value);
  }
  console.log('GitHub Secrets 등록 완료');

  const health = await fetch(url, { headers: { 'X-Telegram-Bot-Api-Secret-Token': secret }, signal: AbortSignal.timeout(30_000) });
  const { ok, error } = await health.json().catch(() => ({ ok: false, error: `HTTP ${health.status}` })) as { ok: boolean; error?: string };
  if (!ok) throw new Error(`봇이 정상 응답하지 않습니다: ${error ?? '원인 미상'}`);
  if (watch) {
    await registerWatch(project, url);
    console.log('예약 실행 확인 등록 완료: 매일 22:30');
  }
  // Only a new bot says so: on every later deployment the message would be noise.
  if (!known) await telegram.send(Number(owner), 'KMOU 식단 봇이 연결됐습니다. /menu를 누르면 설정과 테스트 이미지를 볼 수 있습니다.');
  console.log(`완료: 텔레그램에서 @${username}에게 /menu를 보내세요.`);
} catch (error) {
  console.error(safeError(error));
  process.exitCode = 1;
}
