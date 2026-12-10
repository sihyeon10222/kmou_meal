import '../../src/config/env.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import sharp from 'sharp';
import { createStoryRenderer } from '../../src/renderer/story-renderer.js';
import { artMode } from '../../src/domain/art.js';
import { createStoryArt } from '../../src/renderer/art/decorate.js';
import { bundledFoodLibrary } from '../../src/renderer/art/food-library.js';
import { storyDesignData } from '../../tests/fixtures/design/story-design.js';

// The default shows the library pictures only. `generate` deliberately opts in to Workers AI for dishes the
// library lacks; `cache` reuses what such a run saved.
const args = process.argv.slice(2);
const mode = artMode(args.find(arg => !arg.startsWith('--')), 'library');
const root = resolve(args.find(arg => arg.startsWith('--output='))?.slice('--output='.length) ?? 'output/story-ai');
await mkdir(root, { recursive: true });
const renderer = createStoryRenderer({ art: createStoryArt({ mode, library: bundledFoodLibrary }) });
const cards: string[] = [], preview: { input: Buffer; left: number; top: number }[] = [];
const names = { dormitory: '기숙사', badaro: '승선생활관', teacher: '교직원식당', snack: '학식' };
const cases = [
  ...(['dormitory', 'badaro', 'teacher', 'snack'] as const).map(kind => ({ kind, scenario: 'normal' as const, scope: 'full' })),
  { kind: 'teacher' as const, scenario: 'empty' as const, scope: 'full' },
  { kind: 'dormitory' as const, scenario: 'partial' as const, scope: 'full' },
  { kind: 'badaro' as const, scenario: 'normal' as const, scope: 'lunch' },
  { kind: 'dormitory' as const, scenario: 'long' as const, scope: 'full' },
];
try {
  for (const [index, item] of cases.entries()) {
    const data = storyDesignData(item.kind, item.scenario, item.scope);
    if (item.scenario === 'long') {
      // Both meal regions are occupied by long, readable dishes: decoration must be omitted.
      data.sections.forEach(section => { section.items = Array(5).fill('국내산돼지고기김치두루치기와제철채소버섯을곁들인정식'); });
    }
    const file = await renderer.render(data, resolve(root, `${item.scenario}-${item.scope}`));
    const report = JSON.parse(await readFile(file.replace(/\.jpg$/, '.art.json'), 'utf8'));
    const link = `${relative(root, file)}?v=${Date.now()}`;
    cards.push(`<article><h2>${names[item.kind]} · ${item.scenario} · ${item.scope}</h2><p>${report.status} ${report.reason ?? ''}</p><a href="${link}"><img src="${link}"></a></article>`);
    if (index < 3) preview.push({ input: await sharp(file).resize(360, 640).png().toBuffer(), left: index * 384, top: 0 });
  }
} finally { await renderer.close(); }
await sharp({ create: { width: 1128, height: 640, channels: 3, background: '#e4e9f0' } }).composite(preview).png().toFile(resolve(root, 'overview.png'));
await writeFile(resolve(root, 'index.html'), `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>해양이 음식 그림 미리보기</title><style>body{background:#e4e9f0;color:#183d44;font:16px system-ui;margin:32px}main{max-width:1400px;margin:auto}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:24px}h2{font-size:18px}img{width:100%;height:auto}a{color:inherit}</style><main><h1>해양이 음식 그림</h1><p>디자인 검토용 예시 식단입니다. 그림 모드: ${mode}. 보관함에 없는 끼니와 그림을 넣지 않는 칸에는 자리가 있을 때 해양이가 들어갑니다.</p><a href="${relative(root, resolve('output/weekly-redesign/index.html'))}">주간·스토리 전체 미리보기</a><section>${cards.join('')}</section></main></html>`);
console.log(root);
