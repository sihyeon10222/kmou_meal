import type { DailyMenu } from '../../domain/menu.js';

/** Reads the residences' answer without fetching it, so the Telegram bot can use it too. */
export type ResidenceSite = 'dorm' | 'badaro';
export const residenceUrl = (site: ResidenceSite) => `https://www.kmou.ac.kr/${site}/di/diet/selectDietList.do`;
export const residenceHeaders = (site: ResidenceSite) => ({
  'Content-Type': 'application/x-www-form-urlencoded', Referer: `https://www.kmou.ac.kr/${site}/dv/dietView/`,
});
export const residenceForm = (site: ResidenceSite, date: string) => new URLSearchParams({ diet_ty: '주간식단표', sys_id: site, sch_date: date });

export interface RawDiet {
  dietSeq: number;
  dietDate: string;
  dietAditCn1?: string | null;
  dietAditCn2?: string | null;
  dietAditCn3?: string | null;
}

function isRawDiet(value: unknown): value is RawDiet {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.dietSeq === 'number' && Number.isSafeInteger(row.dietSeq)
    && typeof row.dietDate === 'string'
    && [row.dietAditCn1, row.dietAditCn2, row.dietAditCn3].every(
      (menu) => menu == null || typeof menu === 'string',
    );
}

function cleanMenu(text: string | null | undefined): string[] {
  return (text ?? '').split(/\r\n|\n|\r/).map((line) => line.trim()).filter(Boolean);
}

/** `source` names the request in the errors. */
export function parseResidenceRows(body: string, source: string): RawDiet[] {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch (cause) {
    throw new Error(`${source}: 응답 JSON을 해석할 수 없습니다.`, { cause });
  }
  if (!Array.isArray(data) || !data.every(isRawDiet)) {
    throw new Error(`${source}: 응답 구조가 예상과 다릅니다.`);
  }
  return data;
}

export function menuFromRows(candidates: RawDiet[], requestDate: string): DailyMenu | null {
  const targetDate = requestDate.replaceAll('-', '/');
  if (candidates.length === 0) return null;
  // A newer row may update only one meal. Keep the latest populated value for each meal.
  const latestMeal = (key: 'dietAditCn1' | 'dietAditCn2' | 'dietAditCn3') => {
    let latest: RawDiet | undefined;
    for (const row of candidates) {
      // Equal sequence numbers retain the first populated row, like a stable sort.
      if ((!latest || row.dietSeq > latest.dietSeq) && row[key]?.trim()) latest = row;
    }
    return cleanMenu(latest?.[key]);
  };
  return {
    date: targetDate,
    breakfast: latestMeal('dietAditCn1'),
    lunch: latestMeal('dietAditCn2'),
    dinner: latestMeal('dietAditCn3'),
  };
}
