import { seoulDate } from '../../domain/dates.js';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createPublishingServices } from '../../clients/publishing.js';
import { createWeeklyFetcher } from './fetch.js';
import { WEEKLY_KINDS, type WeeklyKind, type WeeklyRange } from '../../domain/weekly.js';
import { createWeeklyRenderer } from '../../renderer/weekly-renderer.js';
import { runWeekly } from './run.js';
import { postWeekly, publishedWeekly } from './post.js';
import { notifyWeeklyReplacements } from './notifications.js';
import { safeError } from '../../utils/safe-error.js';
import { sharedAcademicCalendar, weeklySemester } from '../semester.js';
import { holidaysFor } from '../holidays.js';

export async function executeWeekly(range: WeeklyRange, kind: WeeklyKind | 'all', preview: boolean, force = false, ignoreSemester = false) {
  const today = seoulDate();
  await mkdir('output', { recursive: true });
  const getServices = createPublishingServices();
  const renderer = createWeeklyRenderer();
  const academicCalendar = sharedAcademicCalendar();
  const results = await runWeekly(range, kind, preview, force, {
    fetch: createWeeklyFetcher(),
    ...(ignoreSemester ? {} : { semester: (week, day) => weeklySemester(week, day, academicCalendar) }),
    holidays: dates => holidaysFor(dates, undefined, academicCalendar),
    render: renderer.render,
    published: async (week, current) => publishedWeekly((await getServices()).storage, week, current),
    post: async (data, images, forcePublish) => {
      const { storage, instagram } = await getServices();
      return postWeekly(data, images, forcePublish, storage, instagram, async record => {
        await writeFile(`output/${data.week}-${data.kind}-${record.runId}.publish.json`, JSON.stringify(record, null, 2));
      }, today);
    },
  }, today).finally(() => renderer.close());
  await writeFile(`output/${range.week}-weekly-${randomUUID()}.run.json`, JSON.stringify({ range, kind, preview, force, results }, null, 2));
  console.log(JSON.stringify(results, null, 2));
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    const lines = [`## 주간 식단 ${range.week}`, '', '| 종류 | 결과 | 게시물 ID |', '| --- | --- | --- |',
      ...results.map(result => `| ${result.kind} | ${result.status} | ${result.mediaId ?? '-'} |`), ''];
    const vacation = results.find(result => result.vacation)?.vacation;
    if (vacation) lines.push(`- 방학: ${vacation}. 주간 게시물을 올리지 않았습니다.`);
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
  // A vacation week touched no record, so there is nothing to notify.
  if (!preview && !results.every(result => result.vacation)) {
    try {
      const { storage } = await getServices();
      await notifyWeeklyReplacements(storage, range.week, kind === 'all' ? WEEKLY_KINDS : [kind]);
    } catch (error) {
      if (summary) await appendFile(summary, `\n⚠️ GitHub 이슈 알림 실패: 다음 실행에서 재시도합니다. ${safeError(error)}\n`);
      throw error;
    }
  }
  return results;
}
