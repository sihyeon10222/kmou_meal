import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { createWeeklyRenderer } from '../../../src/renderer/weekly-renderer.js';
import { designKinds, designScenarios, weeklyDesignData } from '../../fixtures/design/weekly-design.js';

// Kept apart from weekly.test.ts so the test runner renders it in a parallel process.
test('all four restaurants keep balanced margins and shared meal rows in every design scenario', { concurrency: 4 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-design-'));
  const browser = await chromium.launch({ headless: true });
  // One renderer keeps Chromium alive across scenarios; each image still gets its own page.
  const renderer = createWeeklyRenderer();
  try {
    const scenarios = designKinds.flatMap(kind => designScenarios.map(scenario => ({ kind, scenario })));
    // Scenarios render concurrently, each into its own directory and page.
    await Promise.all(scenarios.map(({ kind, scenario }) => t.test(`${kind}: ${scenario}`, async () => {
      const data = weeklyDesignData(kind, scenario);
      const output = join(dir, `${kind}-${scenario}`);
      await renderer.render(data, output);
      const page = await browser.newPage();
      await page.setContent(await readFile(join(output, `${data.week}-${kind}-weekly.html`), 'utf8'));
      const layout = await page.evaluate(async () => {
        await document.fonts.ready;
        const rect = (node: Element) => {
          const r = node.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
        };
        const ink = (node: Element) => {
          const style = getComputedStyle(node);
          const context = document.createElement('canvas').getContext('2d')!;
          context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
          const metrics = context.measureText(node.textContent!);
          const text = document.createRange(); text.selectNodeContents(node);
          const r = text.getBoundingClientRect();
          const baseline = r.top + metrics.fontBoundingBoxAscent;
          return { top: baseline - metrics.actualBoundingBoxAscent, bottom: baseline + metrics.actualBoundingBoxDescent,
            left: r.left - metrics.actualBoundingBoxLeft, right: r.left + metrics.actualBoundingBoxRight };
        };
        const title = document.querySelector('h1')!;
        const date = document.querySelector('.range')!;
        const status = document.querySelector('.status')!;
        const mark = status.querySelector('svg')!;
        const days = [...document.querySelectorAll('.day')].map(day => ({ ...rect(day),
          cells: [...day.querySelectorAll('.cell')].map(cell => {
            const menu = cell.querySelector<HTMLElement>('.menu')!;
            const heading = cell.querySelector('h2');
            const style = getComputedStyle(cell);
            return { ...rect(cell), menu: rect(menu), heading: heading ? rect(heading) : null,
              emptyFont: cell.querySelector('.empty') ? getComputedStyle(cell.querySelector('.empty')!).fontSize : null,
              emptyInk: cell.querySelector('.empty') ? ink(cell.querySelector('.empty')!) : null,
              emptyColor: cell.querySelector('.empty') ? getComputedStyle(cell.querySelector('.empty')!).color : null,
              mode: (cell as HTMLElement).dataset.fontMode,
              cap: Number((cell as HTMLElement).dataset.fontCap),
              itemFonts: [...menu.querySelectorAll('p:not(.empty, .notice)')].map(item => parseFloat(getComputedStyle(item).fontSize)),
              font: parseFloat(getComputedStyle(menu).fontSize), color: getComputedStyle(menu).color,
              line: parseFloat(getComputedStyle(menu).lineHeight), spacing: getComputedStyle(menu).letterSpacing,
              background: style.backgroundColor, padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft],
              labelVisible: Boolean(heading),
              overflow: menu.scrollWidth > menu.clientWidth + 1,
              parts: [...menu.querySelectorAll('.menu-part, .empty')].map(part => {
                const range = document.createRange(); range.selectNodeContents(part);
                const lines = [...range.getClientRects()];
                const font = getComputedStyle(part);
                const context = document.createElement('canvas').getContext('2d')!;
                // Names wrap only when they cannot fit one line at the wrap floor (24px, lower only in a week too dense for it).
                context.font = `${font.fontStyle} ${font.fontWeight} 24px ${font.fontFamily}`;
                return { wraps: new Set(lines.map(line => Math.round(line.top))).size > 1,
                  // A name too long for one line is split at its middle, or wraps freely when the halves are still too wide.
                  fallback: part.classList.contains('can-wrap') || Boolean(part.querySelector('wbr.split')),
                  minimumWidth: context.measureText(part.textContent!).width,
                  // A change dot trails the name out of flow, so it never narrows the usable width.
                  minimumUsable: menu.getBoundingClientRect().width,
                  overflow: lines.some(line => line.right > menu.getBoundingClientRect().right + 1) };
              }),
            };
          }),
        }));
        return { title: ink(title), titleBox: rect(title), date: rect(date), dateInk: ink(date), dateColor: getComputedStyle(date).color,
          status: rect(status), statusText: status.textContent, pending: status.classList.contains('pending'), mark: rect(mark),
          dateFont: parseFloat(getComputedStyle(date).fontSize), complete: document.querySelector<HTMLElement>('.sheet')!.dataset.complete,
          headingBottom: Math.max(ink(title).bottom, ink(date).bottom),
          surfaces: [...document.querySelectorAll('.meal-surface')].map(node => ({ ...rect(node), color: getComputedStyle(node).backgroundColor,
            wave: rect(node.querySelector('.wave')!), waveColor: getComputedStyle(node.querySelector('.wave')!).fill, blur: getComputedStyle(node).backdropFilter, shadow: getComputedStyle(node).boxShadow, radius: getComputedStyle(node).borderRadius })),
          weekday: ink(document.querySelector('.weekday')!), weekdays: [...document.querySelectorAll('.weekday')].map(node => node.textContent), sheet: rect(document.querySelector('.sheet')!), calendar: rect(document.querySelector('.calendar')!), days };
      });
      const close = (actual: number, expected: number, label: string) => assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs ${expected}`);
      close(layout.title.top, 40, 'visible title top');
      close(layout.title.left, layout.title.top, 'the same margin beside the title as above it');
      // Measured on the cell: an empty notice shifts its menu box to centre the painted text.
      close(layout.title.left, layout.days[0]!.cells[0]!.left + 16, 'and the one of the menus');
      close(layout.calendar.left, 24, 'table left');
      close(layout.sheet.width - layout.calendar.right, 24, 'table right');
      close(layout.sheet.height - layout.calendar.bottom, 0, 'the last band reaches the bottom edge');
      close(layout.dateInk.left - layout.title.right, 64, 'visible name/date gap');
      close((layout.dateInk.top + layout.dateInk.bottom) / 2, (layout.title.top + layout.title.bottom) / 2, 'date ink vertically centred on the title ink');
      assert.equal(layout.dateColor, 'rgb(47, 111, 208)');
      const complete = layout.complete === 'true';
      assert.equal(layout.statusText, !complete ? 'Pending' : data.updatedOn ? 'Updated 10/8' : 'Complete');
      assert.equal(layout.pending, !complete, 'its colours follow');
      close(layout.status.height, 40, 'the status is a chip like the place');
      close((layout.mark.top + layout.mark.bottom) / 2, (layout.status.top + layout.status.bottom) / 2, 'its mark is centred');
      close(layout.status.left, 40, 'the status stands under the name');
      assert.ok(layout.status.top >= layout.headingBottom + 14 && layout.status.bottom <= layout.weekday.top - 14, 'between the title and the weekdays');
      assert.equal(layout.dateFont, 64);
      close(layout.weekday.top - layout.headingBottom, 86, 'header/weekday visible gap is identical on reposts');
      assert.deepEqual(layout.weekdays, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].slice(0, layout.days.length));
      close(layout.days[0]!.cells[0]!.top - layout.weekday.bottom, 52, 'weekday/first band gap');
      assert.equal(layout.surfaces.length, layout.days[0]!.cells.length);
      layout.surfaces.forEach((surface, index) => {
        const first = layout.days[0]!.cells[index]!;
        const last = layout.days.at(-1)!.cells[index]!;
        close(surface.top, first.top, 'surface top'); close(surface.height, first.height, 'surface height');
        close(surface.left, 0, 'band bleeds to the left edge'); close(surface.right, layout.sheet.width, 'band bleeds to the right edge');
        assert.ok(first.left >= surface.left && last.right <= surface.right, 'one continuous surface behind every day');
        assert.equal(surface.radius, '0px'); assert.equal(surface.blur, 'none'); assert.equal(surface.shadow, 'none');
        close(surface.wave.top, surface.top - 23, 'wave rises above its band');
        close(surface.wave.left, 0, 'wave left'); close(surface.wave.right, layout.sheet.width, 'wave right');
        assert.equal(surface.waveColor, surface.color, 'wave takes its band colour');
        // Meals deepen shallow → mid → deep; the cafeteria's four corners step evenly from the surface down.
        assert.equal(surface.color, kind === 'snack'
          ? ['rgb(230, 242, 255)', 'rgb(207, 230, 255)', 'rgb(184, 218, 252)', 'rgb(159, 203, 248)'][index]
          : ['rgb(217, 236, 255)', 'rgb(169, 210, 251)', 'rgb(29, 79, 159)'][index]);
      });
      for (let row = 0; row < layout.days[0]!.cells.length; row++) {
        const populated = layout.days.map(day => day.cells[row]!).filter(cell => !cell.emptyFont);
        const sizes = [...new Set(populated.map(cell => cell.font))].sort((a, b) => a - b);
        assert.ok(sizes.length <= 3, 'at most three menu sizes per meal row');
        sizes.slice(1).forEach((size, index) => assert.ok(size - sizes[index]! >= 3, 'adjacent modes differ by at least 3px'));
        for (const cell of populated) {
          assert.equal(cell.mode, cell.font === sizes.at(-1) ? 'normal' : cell.font === sizes[0] ? 'small' : 'medium');
          assert.ok(cell.font <= cell.cap, 'group size never exceeds the individual fit');
          assert.ok(cell.itemFonts.every(font => font === cell.font), 'one size within each day/meal');
        }
      }
      for (const day of layout.days) {
        assert.equal(day.cells.length, kind === 'snack' ? 4 : 3);
        close(day.width, layout.days[0]!.width, 'day width');
        for (const [row, cell] of day.cells.entries()) {
          const reference = layout.days[0]!.cells[row]!;
          close(cell.top, reference.top, 'row top');
          close(cell.bottom, reference.bottom, 'row bottom');
          assert.equal(cell.labelVisible, day === layout.days[0], 'each meal label appears only once across the row');
          assert.ok(cell.font >= 18 && cell.font <= 30);
          close(cell.line, cell.font * 1.4, 'menu line height');
          assert.equal(cell.spacing, 'normal');
          assert.equal(cell.color, kind !== 'snack' && row === 2 ? 'rgb(255, 255, 255)' : 'rgb(14, 42, 92)');
          assert.deepEqual(cell.padding, ['34px', '16px', '38px', '16px']);
          if (!cell.emptyFont) close(cell.menu.top - cell.top, 34, 'menu top alignment without a reserved heading row');
          if (cell.heading) {
            close((cell.heading.top + cell.heading.bottom) / 2, cell.top - 11, 'pill centred on the wave midline');
            close(cell.heading.height, 42, 'feed pill height');
            assert.ok(cell.heading.bottom < cell.menu.top);
          }
          assert.ok(cell.bottom - cell.menu.bottom >= 38 - 0.1, 'bottom padding clears the next pill');
          if (!cell.emptyFont) {
            assert.ok(cell.menu.left - cell.left >= 16 - 0.1);
            assert.ok(cell.right - cell.menu.right >= 16 - 0.1);
          }
          assert.equal(cell.overflow, false);
          for (const part of cell.parts) {
            assert.equal(part.overflow, false);
            if (part.fallback) assert.ok(part.minimumWidth > part.minimumUsable + 1, 'only wrap names that cannot fit on one line at 24px');
            else assert.equal(part.wraps, false, 'ordinary names stay intact');
          }
          assert.equal(cell.background, 'rgba(0, 0, 0, 0)', 'columns share the row surface');
          if (cell.emptyFont) {
            assert.equal(cell.mode, 'empty', 'empty notices do not participate in font grouping');
            assert.equal(cell.emptyFont, ['dormitory', 'badaro'].includes(kind) ? '30px' : '24px');
            assert.equal(cell.emptyColor, kind !== 'snack' && row === 2 ? 'rgba(255, 255, 255, 0.6)' : 'rgba(14, 42, 92, 0.45)');
            close((cell.emptyInk!.left + cell.emptyInk!.right) / 2, (cell.left + cell.right) / 2, 'empty horizontal ink center');
            close((cell.emptyInk!.top + cell.emptyInk!.bottom) / 2, (cell.top + cell.bottom) / 2, 'empty vertical ink center');
          }
          if (scenario === 'empty') assert.ok(cell.font <= 24);
        }
      }
      layout.days[0]!.cells.slice(1).forEach((cell, index) => close(cell.top - layout.days[0]!.cells[index]!.bottom, 0, 'meal bands touch'));
      if (scenario === 'empty') {
        const cells = layout.days[0]!.cells;
        cells.forEach(cell => close(cell.height, cells[0]!.height, 'empty rows have equal heights'));
      }
      if (scenario === 'dense') assert.ok(layout.days[0]!.cells[1]!.height > layout.days[0]!.cells[0]!.height * 2);
      if (scenario === 'long') assert.ok(layout.days.some(day => day.cells.some(cell => cell.parts.some(part => part.fallback))));
      if (scenario === 'one-long-day' || scenario === 'two-size') {
        const cells = layout.days.map(day => day.cells[0]!);
        const smallDays = scenario === 'two-size' ? 2 : 1;
        assert.ok(cells.slice(0, smallDays).every(cell => cell.mode === 'small'));
        assert.ok(cells.slice(smallDays).every(cell => cell.mode === 'normal' && cell.font === 30));
        assert.equal(new Set(cells.slice(0, smallDays).map(cell => cell.font)).size, 1);
      }
      if (scenario === 'near-size') {
        const cells = layout.days.map(day => day.cells[0]!);
        assert.equal(new Set(cells.map(cell => cell.font)).size, 1, '1–2px differences use a single mode');
        assert.ok(cells[0]!.font >= 28);
      }
      if (scenario === 'three-size') {
        for (const [row, smallDay, mediumDay] of [[0, 0, 1], [1, 2, 3]] as const) {
          const cells = layout.days.map(day => day.cells[row]!);
          assert.equal(new Set(cells.map(cell => cell.font)).size, 3);
          assert.equal(cells[smallDay]!.mode, 'small');
          assert.equal(cells[mediumDay]!.mode, 'medium');
          assert.ok(cells.filter((_, day) => day !== smallDay && day !== mediumDay)
            .every(cell => cell.mode === 'normal' && cell.font === 30));
        }
      }
      await page.close();
    })));
  } finally { await Promise.all([renderer.close(), browser.close()]); await rm(dir, { recursive: true, force: true }); }
});
