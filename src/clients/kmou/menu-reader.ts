import { coopSections, mealSections, type MenuSection } from '../../domain/menu.js';
import type { Restaurant } from '../../domain/story.js';
import { COOP_URL, coopForm, parseCoopMenu } from './coop-page.js';
import { menuFromRows, parseResidenceRows, residenceForm, residenceHeaders, residenceUrl } from './residence-rows.js';

/**
 * Web-standard code only: the Telegram bot shows with it what the school has before the operator changes a cell. The
 * school's server now and then takes ten seconds and more; Telegram waits a minute for the bot.
 */
const ATTEMPT_MS = [10_000, 15_000];

async function text(url: string, init: RequestInit): Promise<string> {
  for (const [attempt, limit] of ATTEMPT_MS.entries()) {
    try { return await (await fetch(url, { ...init, signal: AbortSignal.timeout(limit) })).text(); }
    catch (error) { if (attempt === ATTEMPT_MS.length - 1) throw error; }
  }
  throw new Error('학교 사이트에 연결하지 못했습니다.');
}

/** One restaurant's day as the school's site has it now. */
export async function schoolMenu(restaurant: Restaurant, date: string): Promise<MenuSection[]> {
  if (restaurant === 'snack' || restaurant === 'teacher') {
    const html = await text(COOP_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: COOP_URL, Accept: 'text/html' }, body: coopForm(date) });
    return coopSections(parseCoopMenu(html, date), restaurant);
  }
  const site = restaurant === 'dormitory' ? 'dorm' : 'badaro';
  const rows = parseResidenceRows(await text(residenceUrl(site), { method: 'POST', headers: residenceHeaders(site), body: residenceForm(site, date) }), '식단 조회');
  return mealSections(menuFromRows(rows.filter(row => row.dietDate === date.replaceAll('-', '/')), date));
}
