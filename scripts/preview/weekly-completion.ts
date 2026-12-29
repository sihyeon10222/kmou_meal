import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import sharp from 'sharp';
import { createWeeklyRenderer } from '../../src/renderer/weekly-renderer.js';
import { weeklyCompletionDesignCases } from '../../tests/fixtures/design/weekly-completion.js';

const root = resolve('output/weekly-redesign');
const renderer = createWeeklyRenderer();
const cards: string[] = [];
const overview: { input: Buffer; left: number; top: number }[] = [];
const revision = Date.now();
await mkdir(root, { recursive: true });
try {
  for (const scenario of weeklyCompletionDesignCases()) {
    const result = await renderer.render(scenario.data, resolve(root, 'completion', scenario.id));
    const path = (file: string) => `${relative(root, file)}?v=${revision}`;
    const originals = result.master ? [result.master] : result.images;
    cards.push(`<article id="${scenario.id}"><h3>${scenario.label}</h3>${originals.map(file => `<a href="${path(file)}"><img src="${path(file)}" alt="${scenario.label}"></a>`).join('')}${result.master ? `<div class="halves">${result.images.map((file, index) => `<a href="${path(file)}">${index + 1}번 분할 이미지<img src="${path(file)}" alt="${scenario.label} ${index + 1}번"></a>`).join('')}</div>` : ''}</article>`);
    if (['dormitory-partial-repost', 'dormitory-complete-repost', 'snack-complete-repost', 'teacher-partial-repost'].includes(scenario.id)) {
      for (const file of originals) {
        const index = overview.length;
        overview.push({ input: await sharp(file).resize({ width: 1080 }).png().toBuffer(), left: index < 2 ? 0 : (index - 2) * 540, top: index < 2 ? index * 720 : 1440 });
      }
    }
  }
} finally { await renderer.close(); }
// Two panorama examples above a completed and an incomplete single image, scaled to the same width.
const top = overview.slice(0, 2);
for (const [index, entry] of overview.slice(2).entries()) {
  top.push({ input: await sharp(entry.input).resize(540, 720).png().toBuffer(), left: index * 540, top: 1440 });
}
await sharp({ create: { width: 1080, height: 2160, channels: 3, background: '#f6f8fb' } }).composite(top).png().toFile(resolve(root, 'completion-overview.png'));
const page = resolve(root, 'index.html');
let html: string;
try { html = await readFile(page, 'utf8'); } catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  html = '<!doctype html><html lang="ko"><meta charset="utf-8"><title>주간 게시물 미리보기</title><style>body{background:#dfe5ee;color:#183d44;font:16px system-ui;margin:32px}main{max-width:1200px;margin:auto}article{margin:48px 0}img{display:block;width:100%;margin:20px 0}.halves{display:grid;grid-template-columns:1fr 1fr;gap:24px}a{color:inherit}</style><main><h1>주간 게시물 미리보기</h1><nav></nav></main></html>';
}
html = html.replace(/<section id="completion">[\s\S]*?<\/section>/, '').replace(/<a href="#completion">[^<]*<\/a>/g, '');
html = html.replace('</nav>', '<a href="#completion">완성·미완성·재게시 모든 사례</a></nav>');
html = html.replace('</main>', `<section id="completion"><h2>식단 완성 여부 · 상황별 미리보기</h2><p>초록 체크는 식당별 주간 전체 등록, 노란 기호는 미완성을 뜻합니다. 체크 앞의 날짜는 재게시로 완성한 날입니다. 아래 자료는 10/26~11/1 디자인 예시이며 재게시일은 10/29입니다. 전체 빈 식단 이미지는 정렬 확인용으로만 생성하고 실제 게시 대상에서는 제외합니다.</p>${cards.join('')}</section></main>`);
await writeFile(page, html);
console.log(`${page}#completion`);
