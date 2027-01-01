import type { DailyMenu } from '../../domain/menu.js';
import { seoulDate, validateDate } from '../../domain/dates.js';
import { menuFromRows, parseResidenceRows, residenceForm, residenceHeaders, residenceUrl, type RawDiet, type ResidenceSite } from './residence-rows.js';
import { fetchMenuText } from './transport.js';

export { seoulDate, validateDate } from '../../domain/dates.js';

/** Returns null when there is no data. Transport and response errors stay distinct from an empty menu. */
export async function fetchDailyMenu(date: Date | string = new Date()): Promise<DailyMenu | null> {
  return fetchResidenceMenu('dorm', date);
}

export async function fetchBadaroMenu(date: Date | string = new Date()): Promise<DailyMenu | null> {
  return fetchResidenceMenu('badaro', date);
}

async function fetchResidenceMenu(site: ResidenceSite, date: Date | string): Promise<DailyMenu | null> {
  const requestDate = typeof date === 'string' ? validateDate(date) : seoulDate(date);
  const targetDate = requestDate.replaceAll('-', '/');
  const rows = await fetchResidenceRows(site, requestDate);
  return menuFromRows(rows.filter(row => row.dietDate === targetDate), requestDate);
}

/** Reuse only dates explicitly present in a response, within this one execution. */
export function createResidenceMenuFetcher(site: ResidenceSite) {
  const menus = new Map<string, DailyMenu | null>();
  return async (date: Date | string): Promise<DailyMenu | null> => {
    const requestDate = typeof date === 'string' ? validateDate(date) : seoulDate(date);
    if (!menus.has(requestDate)) {
      const rows = await fetchResidenceRows(site, requestDate);
      const byDate = new Map<string, RawDiet[]>();
      for (const row of rows) {
        const group = byDate.get(row.dietDate);
        if (group) group.push(row);
        else byDate.set(row.dietDate, [row]);
      }
      // A response may span weeks or months. Absent dates still get their own request;
      // absence from another date's response must not be treated as an empty menu.
      for (const returnedDate of byDate.keys()) {
        const key = returnedDate.replaceAll('/', '-');
        // Preserve exact slash-form matching even if the source returns other formats.
        menus.set(key, menuFromRows(byDate.get(key.replaceAll('-', '/')) ?? [], key));
      }
      if (!menus.has(requestDate)) menus.set(requestDate, null);
    }
    return structuredClone(menus.get(requestDate)!);
  };
}

async function fetchResidenceRows(site: ResidenceSite, requestDate: string): Promise<RawDiet[]> {
  const source = `KMOU ${site === 'dorm' ? '기숙사' : '승선생활관'} 식단 조회 (${site}, ${requestDate})`;
  const body = await fetchMenuText(residenceUrl(site), {
    method: 'POST', headers: residenceHeaders(site), body: residenceForm(site, requestDate),
  }, source);
  return parseResidenceRows(body, source);
}
