import { seoulDate } from '../../domain/dates.js';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createPublishingServices } from '../../clients/publishing.js';
import { createWeeklyFetcher } from './fetch.js';
import { WEEKLY_KINDS, type WeeklyKind, type WeeklyRange } from '../../domain/weekly.js';
import { createWeeklyRenderer } from '../../renderer/weekly-renderer.js';
import { runWeeks } from './run.js';
import { postWeekly, publishedWeekly } from './post.js';
import { notifyWeeklyReplacements } from './notifications.js';
import { safeError } from '../../utils/safe-error.js';
import { holidaysFor } from '../holidays.js';
import { DEFAULT_SETTINGS, REST_DAY, serializeSettings, type Settings } from '../../domain/settings.js';
import { settingsLine } from '../pause.js';
import type { MenuEdits } from '../../domain/menu-edits.js';

export async function executeWeekly(range: WeeklyRange | undefined, kind: WeeklyKind | 'all', preview: boolean, force = false, settings: Settings = DEFAULT_SETTINGS, manual = false, unlock = false, edits?: MenuEdits) {
  const today = seoulDate();
  await mkdir('output', { recursive: true });
  const getServices = createPublishingServices();
  if (unlock && range && kind !== 'all' && !preview) {
    // The operator looked at the profile and says that the uncertain post is not there.
    console.warn(`${range.week} ${kind}: 운영자 요청으로 주간 게시 잠금을 풉니다.`);
    await (await getServices()).storage.removeWeeklyLock(`${range.week}/${kind}`);
  }
  const renderer = createWeeklyRenderer();
  const results = await runWeeks(range, kind, preview, force, {
    fetch: createWeeklyFetcher(undefined, edits),
    settings,
    holidays: dates => holidaysFor(dates),
    render: renderer.render,
    published: async (week, current) => publishedWeekly((await getServices()).storage, week, current),
    post: async (data, images, forcePublish) => {
      const { storage, instagram } = await getServices();
      return postWeekly(data, images, forcePublish, storage, instagram, async record => {
        await writeFile(`output/${data.week}-${data.kind}-${record.runId}.publish.json`, JSON.stringify(record, null, 2));
      }, today);
    },
  }, today, manual).finally(() => renderer.close());
  const weeks = [...new Set(results.map(result => result.week))];
  await writeFile(`output/${weeks[0]}-weekly-${randomUUID()}.run.json`, JSON.stringify({ weeks, kind, preview, force, manual, settings: JSON.parse(serializeSettings(settings)), results }, null, 2));
  console.log(JSON.stringify(results, null, 2));
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const lines = [`## 주간 식단 ${weeks.join(', ')}`, '', '| 주 | 종류 | 결과 | 게시물 ID |', '| --- | --- | --- | --- |',
      ...results.map(result => `| ${result.week} | ${result.kind} | ${result.status} | ${result.mediaId ?? '-'} |`), ''];
    for (const held of new Set(results.flatMap(result => result.held ?? []))) lines.push(`- 꺼 둠(${held}): ${results.filter(result => result.held === held).map(result => result.kind).join(', ')}`);
    lines.push(...settingsLine(settings));
    const resting = results.filter(result => result.vacation);
    if (resting.length) lines.push(`- 방학: ${resting[0]!.vacation}. 새로 올라온 식단이 없어 건너뛴 게시물: ${resting.map(result => result.kind).join(', ')}`);
    const holidayNote = results.find(result => result.holidayNote)?.holidayNote;
    if (holidayNote) lines.push(`- 공휴일: ${holidayNote}`);
    for (const result of results.filter(item => item.replacedMediaId)) {
      lines.push(result.replacedDeleted
        ? `- ${result.kind}: 기존 게시물 ${result.replacedMediaId}을 자동 삭제했습니다. 새 게시물: ${result.mediaId}`
        : `- **${result.kind}: 기존 게시물 ${result.replacedMediaId} 자동 삭제에 실패했습니다. Instagram에서 직접 삭제해 주세요. 새 게시물: ${result.mediaId}**`);
    }
    for (const result of results.filter(item => item.status === 'failed')) {
      lines.push(`- **${result.kind} 실패:** ${result.error ?? '원인 미상'}`);
    }
    await appendFile(summary, `${lines.join('\n')}\n`);
  }
  if (!preview && !results.every(result => result.held === REST_DAY)) {
    try {
      const { storage } = await getServices();
      for (const week of weeks) await notifyWeeklyReplacements(storage, week, kind === 'all' ? WEEKLY_KINDS : [kind]);
    } catch (error) {
      if (summary) await appendFile(summary, `\n⚠️ GitHub 이슈 알림 실패: 다음 실행에서 재시도합니다. ${safeError(error)}\n`);
      // Nothing was to be posted: Daily reports a broken account once a week while posting is switched off.
      if (settings.posting.enabled) throw error;
      console.warn(`주간 게시물 교체 알림을 보내지 못했습니다: ${safeError(error)}`);
    }
  }
  return results;
}
