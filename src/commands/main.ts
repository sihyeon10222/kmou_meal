import '../config/env.js';
import { safeError } from '../utils/safe-error.js';
import { parseCliOptions } from './options.js';
import { loadMenuEdits } from '../config/menu-edits.js';
import { loadSettings } from '../config/settings.js';
import { executeStories } from '../services/story/execute.js';
import { storyDayOn } from '../domain/schedule.js';
import { executeWeekly } from '../services/weekly/execute.js';

try {
  const options = parseCliOptions(process.argv.slice(2));
  const settings = loadSettings(options.preview), edits = loadMenuEdits();
  const results = options.command === 'story'
    ? await executeStories({ ...options, ...(options.dueDate ? { baseDate: storyDayOn(settings, options.baseDate) } : {}) }, settings, edits)
    : await executeWeekly(options.range, options.restaurant, options.preview, options.force, settings, options.manual, options.unlock, edits);
  if (results.some(result => result.status === 'failed' || ('warning' in result && result.warning))) process.exitCode = 1;
} catch (error) {
  console.error(safeError(error));
  process.exitCode = 1;
}
