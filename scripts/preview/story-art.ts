import '../../src/backend/config/env.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import sharp from 'sharp';
import { createStoryRenderer } from '../../src/backend/rendering/story-renderer.js';
import { artMode } from '../../src/shared/contracts/art.js';
import { artMenus, createStoryArt, type StoryArtDecorator } from '../../src/backend/rendering/art/decorate.js';
import { findArtPlacement, type ArtMeal } from '../../src/frontend/story/art-placement.js';
import { renderThoughtBubble } from '../../src/backend/rendering/art/bubble-compositor.js';
import { storyDesignData } from '../../fixtures/design/story-design.js';

// Deliberately opt in to paid generation. Rerunning with the default reuses local results only.
const args = process.argv.slice(2);
const mode = artMode(args.find(arg => !arg.startsWith('--')), 'cache');
const referenceFood = args.includes('--reference-food');
const root = resolve(args.find(arg => arg.startsWith('--output='))?.slice('--output='.length) ?? 'output/story-ai');
await mkdir(root, { recursive: true });
// Explicit local-only fallback for placement reviews when no generated food cache is available.
// This crop is never saved into the AI cache or used by the publishing renderer.
async function referenceArt(): Promise<StoryArtDecorator> {
  const food = await sharp('docs/design-references/food-bubble-reference.png')
    .extract({ left: 93, top: 128, width: 300, height: 174 })
    .composite([{ input: Buffer.from('<svg width="300" height="174"><path d="M1 97 C8 49 47 20 79 13 C98 -1 118 -5 145 2 C171 -9 208 1 221 20 C262 22 289 41 292 83 C302 124 278 152 234 163 C176 179 88 171 32 150 C9 142 -2 122 1 97Z" fill="white"/></svg>'), blend: 'dest-in' }])
    .png().toBuffer();
  const character = await sharp('src/frontend/assets/illustrations/haeyangi.png').trim().png().toBuffer();
  return { async decorate(data, layout, base) {
    const meals = Object.keys(artMenus(data)) as ArtMeal[];
    const report = { selectionCalls: 0, imageCalls: 0, cacheHits: 0 };
    if (!meals.length) return { report: { ...report, status: 'skipped', reason: 'no-eligible-meals' } };
    const placement = findArtPlacement(layout, meals);
    if (!placement) return { report: { ...report, status: 'skipped', reason: 'insufficient-space' } };
    const overlays = await Promise.all(meals.map(async meal => {
      const box = placement.bubbles[meal]!;
      return { input: await renderThoughtBubble(food, meal, box, placement.character), left: box.x, top: box.y };
    }));
    const box = placement.character;
    overlays.push({ input: await sharp(character).resize(box.width, box.height, { fit: 'contain', background: '#00000000' }).png().toBuffer(), left: box.x, top: box.y });
    return {
      image: await sharp(base).composite(overlays).jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer(),
      report: { ...report, status: 'applied', reason: 'reference-food-preview', placement },
    };
  } };
}
const renderer = createStoryRenderer({ art: referenceFood ? await referenceArt() : createStoryArt({ mode }) });
const cards: string[] = [], preview: { input: Buffer; left: number; top: number }[] = [];
const names = { dormitory: '기숙사', badaro: '승선생활관', teacher: '교직원식당', snack: '학식 (장식 제외)' };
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
await writeFile(resolve(root, 'index.html'), `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>해양이 음식 일러스트 미리보기</title><style>body{background:#e4e9f0;color:#183d44;font:16px system-ui;margin:32px}main{max-width:1400px;margin:auto}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:24px}h2{font-size:18px}img{width:100%;height:auto}a{color:inherit}</style><main><h1>해양이 음식 일러스트</h1><p>디자인 검토용 예시 식단입니다. ${referenceFood ? '음식은 제공된 참고 이미지에서 가져온 배치 확인용 그림이며 실제 메뉴 그림이 아닙니다. AI를 호출하지 않았습니다.' : '음식은 저장된 Cloudflare 이미지, 해양이는 제공된 원본 PNG입니다.'} 공간 부족·빈 식단·학식은 기존 스토리를 표시합니다.</p><a href="${relative(root, resolve('output/weekly-redesign/index.html'))}">주간·스토리 전체 미리보기</a><section>${cards.join('')}</section></main></html>`);
console.log(root);
