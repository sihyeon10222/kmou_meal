import type { StoryMode } from './story.js';
import type { WeeklyKind, WeeklyPage } from './weekly.js';

/**
 * What a check after a real run found. `fresh` is news: the operator was just told on GitHub, or could not be. The
 * weekly or monthly limit of the GitHub notices therefore holds for Telegram too.
 */
export interface Upkeep { line: string; fresh: boolean; /** The bot's screen where the operator acts on it. */ opens?: 'model' | 'info' }

export interface PostRecord {
  runId: string;
  date: string;
  mode: StoryMode;
  status: 'posting' | 'published' | 'failed';
  startedAt: string;
  imagePath: string;
  containerId?: string;
  containerIds?: string[];
  mediaId?: string;
  publishedAt?: string;
  error?: string;
}

export interface WeeklyRecord {
  week: string; kind: WeeklyKind; runId: string; status: 'preparing' | 'publishing' | 'published' | 'failed';
  startedAt: string; containerIds: string[]; images: string[]; caption: string;
  mediaId?: string; publishedAt?: string; error?: string;
  menuHash?: string;
  menuSnapshot?: WeeklyPage[];
  supersededMediaIds?: string[];
  pendingNotifications?: WeeklyReplacementNotice[];
  sourceEmptyNotified?: boolean;
}
export interface WeeklyReplacementNotice {
  runId: string; week: string; kind: WeeklyKind; oldMediaId: string; newMediaId?: string;
  oldMediaDeleted?: boolean;
}
