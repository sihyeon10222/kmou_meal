import type { RunResult } from './run.js';
import type { PainterSummary } from './food-painter.js';
import { settingsLine } from '../pause.js';
import { ALREADY_UP, type Settings } from '../../domain/settings.js';

const MEALS: Record<string, string> = { breakfast: '아침', lunch: '점심', dinner: '저녁', western: '양식', 'set-meal': '정식', ramen: '라면', snack: '분식' };
const cell = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('|', '&#124;').replace(/\r?\n/g, ' ');

export function storySummary(results: RunResult[], painter?: PainterSummary, settings?: Settings): string {
  const lines = ['## Story 실행 결과', '', '| 날짜 | 모드 | 결과 | 상세 | 음식 그림 |', '| --- | --- | --- | --- | --- |'];
  for (const result of results) {
    const detail = result.warning ?? (result.error ? `${result.stage ?? 'unknown'}: ${result.error}`
      : result.held === ALREADY_UP ? '이미 올라가 있어 건너뜀' : result.held ? `꺼 둠: ${result.held}`
      : result.vacation ? '방학: 올라온 식단이 없어 게시하지 않음' : result.closure ? `정상 조회: 휴무 안내(${result.closure})`
      : result.emptyMenu ? '정상 조회: 학교 측 업데이트 전 안내' : result.mediaId ?? '-');
    const art = result.art;
    // Dishes the library lacked are the next pictures to make.
    const drawn = art?.selected?.filter(dish => dish.source === 'generated').map(dish => dish.item) ?? [];
    const stocked = art?.selected?.filter(dish => dish.source?.startsWith('library:')).length ?? 0;
    const lacking = art?.missing?.filter(dish => !dish.standIn).length ?? 0;
    const sources = art?.status === 'applied' && stocked + drawn.length + lacking
      ? ` (보관함 ${stocked}${drawn.length ? `, 새로 그림: ${drawn.join(', ')}` : ''}${lacking ? `, 그림 없음 ${lacking}` : ''})` : '';
    const artDetail = art ? `${art.status}${art.reason ? `: ${art.reason}` : ''}${sources}` : '-';
    lines.push(`| ${cell(result.targetDate)} | ${cell(result.mode)} | ${result.status}${result.warning || art?.status === 'failed' ? ' (경고)' : ''} | ${cell(detail)} | ${cell(artDetail)} |`);
  }
  const vacation = results.find(result => result.vacation)?.vacation;
  if (vacation) {
    // The account check ran only when no Story at all was left to publish.
    const checked = results.every(result => result.status === 'skipped' || result.stage === 'health');
    lines.push('', `**방학**: ${cell(vacation)}. 식단이 있는 식당만 게시합니다.${checked ? ' 게시할 식당이 없어 Instagram 계정과 Supabase 저장소만 점검했습니다.' : ''}`);
  }
  if (settings) lines.push(...settingsLine(settings));
  const holidayNote = results.find(result => result.holidayNote)?.holidayNote;
  if (holidayNote) lines.push('', `**공휴일**: ${cell(holidayNote)}`);
  if (results.some(result => result.art?.status === 'failed')) {
    lines.push('', '**음식 그림 실패**: 기본 식단 Story를 사용했습니다. 게시 성공 항목의 이미 올라간 Story는 다시 실행해도 건너뜁니다.');
  }
  // These meals showed the mascot, or a lesser dish, instead of their main dish: the next pictures to add to the library.
  const missing = results.flatMap(result => (result.art?.missing ?? [])
    .map(dish => `- ${cell(result.targetDate)} ${cell(result.mode)} ${MEALS[dish.meal] ?? dish.meal}: ${cell(dish.items.join(', '))} (${dish.reason}${dish.standIn ? `, 대신 ${cell(dish.standIn)}` : ''})`));
  if (missing.length) lines.push('', '**보관함에 그림이 없는 끼니**', ...missing);
  // The two models can still be wrong about a name, so the operator sees what was decided.
  const events = results.flatMap(result => (result.art?.notFood ?? [])
    .map(({ meal, items }) => `- ${cell(result.targetDate)} ${cell(result.mode)} ${MEALS[meal] ?? meal}: ${cell(items.join(', '))}`));
  if (events.length) lines.push('', '**음식이 아니라고 보고 그림을 넣지 않은 이름**', ...events);
  if (painter) lines.push('', paintingLine(painter));
  lines.push('', '다시 실행하면 아직 올라가지 않은 Story만 올립니다. 올라간 것도 다시 올리려면 `force`를 켭니다.',
    'publish 단계에서 응답이 유실된 경우에는 기록에 성공으로 남지 않으므로, 재실행 전에 계정과 게시 영수증을 먼저 확인하세요.', '');
  return `${lines.join('\n')}\n`;
}

const STOPPED: Record<NonNullable<PainterSummary['stopped']>, string> = {
  'per-run': '한 번 실행 상한에 도달해 나머지는 해양이로 대신했습니다',
  'monthly-budget': '월 예산을 넘지 않도록 멈췄습니다',
  'spend-cap': 'AI Studio 월 지출 상한에 도달했습니다',
  'no-credit': 'Gemini 선불 잔고가 바닥났습니다',
};
/** What the run paid Gemini, and what is left of the month, computed from the reported tokens. */
export function paintingLine(painter: PainterSummary): string {
  const usd = (value: number) => `$${value.toFixed(4)}`;
  const month = painter.month;
  const left = month ? `, 이번 달 ${usd(month.usd)} / 예산 ${usd(painter.budget)} (잔액 ${usd(Math.max(0, painter.budget - month.usd))})` : '';
  return `**Gemini 그림**: 이번 실행 ${painter.images}장 ${usd(painter.usd)}${left}${painter.stopped ? ` — ${STOPPED[painter.stopped]}` : ''}. 토큰으로 계산한 금액이며 실제 청구는 AI Studio에서 확인합니다.`;
}
