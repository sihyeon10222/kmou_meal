import { findReader, textModels } from '../clients/cloudflare/model-catalog.js';
import { CronJobs } from '../clients/cron-job/schedule.js';
import { GitHubActions } from '../clients/github/actions.js';
import { findPicture } from '../clients/github/food-library.js';
import { fetchModelGuide } from '../clients/google/picture-models.js';
import { schoolMenu } from '../clients/kmou/menu-reader.js';
import { drawnFoods, drawnFoodUrl } from '../clients/supabase/drawn-foods.js';
import { monthSpend } from '../clients/supabase/spend.js';
import { storyPost, weeklyPost } from '../clients/supabase/posts.js';
import { TelegramClient } from '../clients/telegram/client.js';
import { createBot } from './handler.js';

/** The Supabase Edge Function's entry point; `scripts/deploy-bot.ts` bundles it into one file. */
declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (request: Request) => Promise<Response>): void };

const required = (name: string): string => {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`${name} 설정이 없습니다.`);
  return value;
};
const repo = required('KMOU_REPOSITORY');
// SUPABASE_URL is there in every Edge Function. The others are extras the bot starts without.
const supabaseUrl = Deno.env.get('SUPABASE_URL'), bucket = Deno.env.get('KMOU_BUCKET'), watchSecret = Deno.env.get('KMOU_WATCH_SECRET'), cronKey = Deno.env.get('CRON_JOB_ORG_API_KEY')?.trim();
const githubToken = required('KMOU_GITHUB_TOKEN'), jobs = cronKey ? new CronJobs(cronKey, repo) : undefined;
const from = supabaseUrl && bucket ? { supabaseUrl, bucket } : undefined;

Deno.serve(createBot({
  telegram: new TelegramClient(required('TELEGRAM_BOT_TOKEN')),
  github: new GitHubActions(repo, githubToken),
  webhookSecret: required('TELEGRAM_WEBHOOK_SECRET'),
  owner: Number(required('TELEGRAM_OWNER_ID')),
  repo,
  models: () => fetchModelGuide(),
  school: schoolMenu,
  readers: { list: textModels, find: findReader },
  findPicture: name => findPicture(repo, name),
  ...(from ? {
    spend: (month: string) => monthSpend(from, month),
    records: { weekly: (week: string, restaurant: string) => weeklyPost(from, week, restaurant), story: (date: string, restaurant: string) => storyPost(from, date, restaurant) },
    pictures: { list: () => drawnFoods(from), url: (id: string) => drawnFoodUrl(from, id) },
  } : {}),
  ...(jobs ? { cron: { setDaily: (workflow: string, time: string) => jobs.setDaily(workflow, time), daily: (workflow: string) => jobs.daily(workflow),
    restore: (workflow: string, title: string, time: string, inputs: Record<string, string>) => jobs.restore(workflow, title, time, githubToken, inputs) } } : {}),
  ...(watchSecret ? { watchSecret } : {}),
}));
