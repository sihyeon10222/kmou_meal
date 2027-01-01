import type { CoopDailyMenu } from '../../domain/menu.js';
import { seoulDate, validateDate } from '../../domain/dates.js';
import { COOP_URL, coopForm, parseCoopMenu } from './coop-page.js';
import { fetchMenuText } from './transport.js';

/** Distinguishes an empty menu from HTTP or parser failures. Weekend policy lives in the service layer. */
export async function fetchCoopDailyMenu(date = seoulDate()): Promise<CoopDailyMenu> {
  validateDate(date);
  const html = await fetchMenuText(COOP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: COOP_URL, Accept: 'text/html' },
    body: coopForm(date),
    // Other pages of the school's site answer 404 with their normal body; what this one holds decides.
  }, `학식·교직원 조회 (coop, ${date})`, { acceptStatus: [404] });
  // A malformed page in a successful response is not a transport error to retry.
  return parseCoopMenu(html, date);
}
