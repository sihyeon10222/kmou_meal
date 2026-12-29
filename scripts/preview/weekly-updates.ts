import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import sharp from 'sharp';
import { createWeeklyRenderer } from '../../src/renderer/weekly-renderer.js';
import { prepareWeekly } from '../../src/services/weekly/snapshot.js';
import { weeklyRange } from '../../src/domain/dates.js';
import { RESTAURANT_NAMES } from '../../src/domain/restaurants.js';
import { WEEKLY_KINDS } from '../../src/domain/weekly.js';
import { weeklyDesignData } from '../../tests/fixtures/design/weekly-design.js';

const root = resolve('output/weekly-redesign');
const renderer = createWeeklyRenderer();
const cards: string[] = [];
const headers: { input: Buffer; left: number; top: number }[] = [];
const range = weeklyRange('2026-10-14');
await mkdir(root, { recursive: true });
try {
  const configurations = WEEKLY_KINDS.flatMap(kind => [
    { kind, id: `${kind}-initial`, label: `${RESTAURANT_NAMES[kind]} · 최초 게시`, changed: false, replacement: false, source: false },
    { kind, id: `${kind}-update`, label: `${RESTAURANT_NAMES[kind]} · 식단 업데이트`, changed: true, replacement: true, source: true },
    { kind, id: `${kind}-force`, label: `${RESTAURANT_NAMES[kind]} · 변경 없는 강제 재게시`, changed: false, replacement: true, source: true },
    { kind, id: `${kind}-legacy`, label: `${RESTAURANT_NAMES[kind]} · 비교 원본 없는 강제 재게시`, changed: false, replacement: true, source: false },
  ]);
  const allHeaders: { input: Buffer; left: number; top: number }[] = [];
  for (const [caseIndex, scenario] of configurations.entries()) {
    const data = weeklyDesignData(scenario.kind);
    Object.assign(data, { week: range.week, monday: range.monday });
    data.pages[0]!.days.forEach((day, index) => { day.date = range.dates[index]!; });
    const previous = structuredClone(data.pages);
    if (scenario.changed) previous[0]!.days.at(-1)!.sections[0]!.items = [];
    const prepared = prepareWeekly(data, scenario.source ? previous : undefined, '2026-10-14', scenario.replacement);
    const result = await renderer.render(prepared, resolve(root, 'update-notices', scenario.id));
    const files = result.master ? [result.master, ...result.images] : result.images;
    const label = scenario.label;
    cards.push(`<article id="${scenario.id}"><h3>${caseIndex + 1}. ${label}</h3>${files.map(file => `<a href="${relative(root, file)}?v=${Date.now()}"><img src="${relative(root, file)}?v=${Date.now()}" alt="${label}"></a>`).join('')}</article>`);
    const main = result.master ?? result.images[0]!;
    allHeaders.push({ input: await sharp(main).extract({ left: 0, top: 0, width: 1080, height: 260 }).png().toBuffer(), left: (caseIndex % 2) * 1080, top: Math.floor(caseIndex / 2) * 260 });
    if (['snack-update', 'teacher-update'].includes(scenario.id)) {
      headers.push({ input: await sharp(main).extract({ left: 0, top: 0, width: 1080, height: 300 }).png().toBuffer(), left: 0, top: headers.length * 300 });
    }
  }
  await sharp({ create: { width: 2160, height: Math.ceil(configurations.length / 2) * 260, channels: 3, background: '#F6F8FB' } }).composite(allHeaders).png().toFile(resolve(root, 'update-notices-all.png'));
} finally { await renderer.close(); }
await sharp({ create: { width: 1080, height: 600, channels: 3, background: '#F6F8FB' } }).composite(headers).png().toFile(resolve(root, 'update-notices-overview.png'));
const page = resolve(root, 'index.html');
let html: string;
try { html = await readFile(page, 'utf8'); } catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  html = '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>주간 게시물 미리보기</title><style>body{background:#e4e9f0;color:#183d44;font:16px system-ui;margin:32px}main{max-width:1200px;margin:auto}article{margin:48px 0}img{display:block;width:100%;margin:20px 0}a{color:inherit}</style><main><h1>주간 게시물 미리보기</h1><p>디자인 확인용 예시 식단입니다.</p></main></html>';
}
html = html.replace(/<section id="update-notices">[\s\S]*?<\/section>/, '');
html = html.replace('</main>', `<section id="update-notices"><h2>재게시 날짜·완성 기호</h2>${cards.join('')}</section></main>`);
await writeFile(page, html);
console.log(`${page}#update-notices`);
