import type { WeeklyKind } from '../../domain/weekly.js';
import type { WeeklyRecord, WeeklyReplacementNotice } from '../../domain/publishing.js';
import type { StoryStorage } from '../../clients/supabase/storage.js';
import { GitHubIssues } from '../../clients/github/issues.js';
import { publishedWeekly } from './post.js';

const ISSUE_TITLE = 'KMOU 주간 게시물 교체 알림';
const ISSUE_BODY = '주간 식단 게시물이 교체될 때마다 기존 게시물 자동 삭제 결과(실패 시 수동 삭제 안내)를 댓글로 남깁니다. 알림을 받으려면 이 이슈를 구독하세요.';
const OPERATOR = 'sihyeon10222';
type Storage = Pick<StoryStorage, 'readWeeklyJson' | 'writeWeeklyJson'>;

function noticeComment(notice: WeeklyReplacementNotice, marker: string): string {
  return `${marker}\n@${OPERATOR} ${notice.newMediaId ? '주간 식단 게시물이 새로 올라왔습니다.' : '기존 게시물의 학교 식단이 모두 사라졌습니다.'}\n\n` +
    `- 주차: ${notice.week}\n- 종류: ${notice.kind}\n` +
    `- 기존 게시물 ID: ${notice.oldMediaId}\n${notice.newMediaId ? `- 새 게시물 ID: ${notice.newMediaId}\n` : ''}\n` +
    (notice.oldMediaDeleted ? '기존 게시물은 자동으로 삭제했습니다.'
      : notice.newMediaId ? '**기존 게시물 자동 삭제에 실패했습니다. Instagram에서 직접 삭제해 주세요.**'
      : '**기존 게시물을 Instagram에서 직접 삭제해 주세요.**');
}

/** A failed notification stays in success.json and is retried without reposting media. */
export async function notifyWeeklyReplacements(storage: Storage, week: string, kinds: readonly WeeklyKind[],
  token = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPOSITORY): Promise<void> {
  if (!token || !repo) return;
  const issues = new GitHubIssues(repo, token);
  let number: number | undefined;
  const errors: unknown[] = [];
  // Read the records concurrently; notices are still sent one kind at a time.
  const records = kinds.map(kind => {
    const record = publishedWeekly(storage, week, kind);
    record.catch(() => undefined);
    return record;
  });
  for (const [index, kind] of kinds.entries()) {
    const record = await records[index];
    if (!record?.pendingNotifications?.length) continue;
    for (const notice of [...record.pendingNotifications]) {
      try {
        number ??= await issues.findOrCreate(ISSUE_TITLE, ISSUE_BODY, [OPERATOR]);
        // The marker makes a retried notification idempotent.
        const marker = `<!-- kmou-weekly-replacement:${notice.runId} -->`;
        if (!await issues.hasComment(number, marker)) await issues.comment(number, noticeComment(notice, marker));
        record.pendingNotifications = record.pendingNotifications?.filter(item => item.runId !== notice.runId);
        await storage.writeWeeklyJson(`${week}/${kind}/success.json`, record satisfies WeeklyRecord);
      } catch (error) { errors.push(error); }
    }
  }
  if (errors.length) throw new AggregateError(errors, 'GitHub 이슈 알림을 보내지 못했습니다. 다음 실행에서 다시 시도합니다.');
}
