/**
 * Runs inside Chromium; keep its helpers self-contained for page.evaluate. Returns the restaurant information it had
 * to leave out: a menu is always worth posting without it.
 */
export async function layoutStory(): Promise<string[]> {
  await document.fonts.ready;
  if (!document.fonts.check('500 50px Meal', '기숙사 식단')) throw new Error('한글 폰트 로딩 실패');
  const height = 1920, tolerance = 1;
  // Menu ink starts 64px into its band, 48px under the pill that rides the wave, and ends 72px
  // before the next band so the next pill (38px above its band) never touches it.
  const inkTop = 64, inkBottom = 72, vertical = inkTop + inkBottom;
  const labelGap = 40, labelClearance = 40, emptyInset = 32;
  // Instagram draws its progress bar and the account over the top of a Story: the title's ink starts below them.
  const safeTop = 156;
  // The restaurant line sits between the title and the first pill.
  const lineAbove = 22, lineBelow = 24;
  const bandFloor = 380;
  const story = document.querySelector<HTMLElement>('.story')!;
  const root = story.querySelector<HTMLElement>('.sections')!;
  const sections = [...root.querySelectorAll<HTMLElement>('.meal')];
  if (!sections.length) throw new Error('Story 메뉴 영역이 없습니다.');
  const snack = story.classList.contains('snack');
  const columns = snack ? 2 : 1;
  const rowCount = Math.ceil(sections.length / columns);
  const context = document.createElement('canvas').getContext('2d')!;
  const metrics = new Map<string, TextMetrics>();
  // Measure painted glyphs, excluding the font's invisible ascent/descent space.
  const ink = (element: Element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      // Empty notices have their own cap, including beside nonempty meals.
      const style = getComputedStyle(node.parentElement!);
      const font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      context.font = font;
      let offset = 0;
      for (const char of node.textContent ?? '') {
        const end = offset + char.length;
        if (char.trim()) {
          const key = `${font}:${char}`;
          let metric = metrics.get(key);
          if (!metric) { metric = context.measureText(char); metrics.set(key, metric); }
          range.setStart(node, offset); range.setEnd(node, end);
          const rect = range.getBoundingClientRect();
          const baseline = rect.top + metric.fontBoundingBoxAscent;
          top = Math.min(top, baseline - metric.actualBoundingBoxAscent);
          bottom = Math.max(bottom, baseline + metric.actualBoundingBoxDescent);
          left = Math.min(left, rect.left - metric.actualBoundingBoxLeft);
          right = Math.max(right, rect.left + metric.actualBoundingBoxRight);
        }
        offset = end;
      }
    }
    return { top, bottom, left, right };
  };

  const header = story.querySelector<HTMLElement>('header')!;
  const title = header.querySelector<HTMLElement>('h1')!;
  const date = header.querySelector<HTMLElement>('.date')!;
  // The date is smaller than the title: centre its painted glyphs on the title's instead of sharing a baseline.
  const middle = (bounds: { top: number; bottom: number }) => (bounds.top + bounds.bottom) / 2;
  date.style.transform = `translateY(${middle(ink(title)) - middle(ink(date))}px)`;
  header.style.paddingTop = `${Math.max(0, safeTop - Math.min(ink(title).top, ink(date).top))}px`;
  header.style.left = `${header.offsetLeft + 64 - ink(title).left}px`;
  const headingGap = parseFloat(getComputedStyle(header).columnGap);
  const titleBounds = ink(title);
  const visibleLeftMargin = titleBounds.left - story.getBoundingClientRect().left;
  header.style.columnGap = `${headingGap + visibleLeftMargin - (ink(date).left - titleBounds.right)}px`;
  const headerBottom = Math.max(ink(title).bottom, ink(date).bottom);
  const firstLabel = sections[0]!.querySelector<HTMLElement>('h2')!;
  const omitted: string[] = [];
  const line = story.querySelector<HTMLElement>('.restaurant-info');
  const chipsRight = () => Math.max(...[...line!.children].map(chip => chip.getBoundingClientRect().right));
  for (const step of ['tight', '.note-hours', '.meal-note']) {
    if (!line || chipsRight() <= 1080 - 64 + tolerance) break;
    if (step === 'tight') { line.classList.add(step); continue; }
    const extra = line.querySelector(step);
    if (extra) { omitted.push(extra.textContent!); extra.remove(); }
  }
  if (line) line.style.top = `${headerBottom + lineAbove}px`;
  // Bands are full-bleed and touch each other; the first pill sits 40px under the header ink, or under the line there.
  const hangBands = () => {
    const pillTop = line?.isConnected ? line.getBoundingClientRect().bottom + lineBelow : headerBottom + labelGap;
    root.style.top = `${root.offsetTop + pillTop - firstLabel.getBoundingClientRect().top}px`;
    return height - root.getBoundingClientRect().top;
  };
  let available = hangBands();
  sections.forEach((section, index) => {
    section.style.left = snack && index % 2 ? '50%' : '0';
  });
  sections.forEach(section => {
    const heading = section.querySelector<HTMLElement>('.meal-heading')!;
    for (const part of ['.meal-note', '.meal-hours']) {
      if (!heading.querySelector('.meal-pill') || heading.getBoundingClientRect().right <= 1080 - 64 + tolerance) break;
      const extra = heading.querySelector(part);
      if (extra) { omitted.push(extra.textContent!); extra.remove(); }
    }
  });
  const typography = (menu: HTMLElement, size: number) => {
    menu.style.fontSize = `${size}px`;
    menu.style.gap = `${Math.max(8, Math.round(size * .16))}px`;
  };
  const isEmpty = (section: HTMLElement) => !section.querySelector('.dish:not(.empty)');
  // Menus hang from the top of their band; only an empty notice is centred in it.
  const measure = (section: HTMLElement, size: number, place = false) => {
    const menu = section.querySelector<HTMLElement>('.menu')!;
    const empty = isEmpty(section);
    typography(menu, size);
    if (empty) menu.style.left = menu.style.right = `${emptyInset}px`;
    menu.style.top = `${inkTop}px`;
    const box = section.getBoundingClientRect();
    const first = ink(menu.firstElementChild!);
    menu.style.top = `${inkTop + box.top + inkTop - first.top}px`;
    const bounds = ink(menu);
    const content = bounds.bottom - bounds.top;
    if (place && empty) menu.style.top = `${parseFloat(menu.style.top) + (box.height - content) / 2 - inkTop}px`;
    const limit = menu.getBoundingClientRect();
    const fits = bounds.left >= limit.left - tolerance
      && bounds.right <= limit.right + tolerance
      && menu.scrollWidth <= menu.clientWidth + tolerance;
    return { content, fits };
  };
  const rowsFor = (sizes: number[]) => Array.from({ length: rowCount }, (_, index) =>
    Math.max(...sizes.slice(index * columns, (index + 1) * columns)));
  const allEmpty = sections.every(isEmpty);
  // One size for every menu of a Story: the largest between --menu-min and --menu-max that fits.
  const menuMin = parseFloat(getComputedStyle(story).getPropertyValue('--menu-min'));
  const menuMax = parseFloat(getComputedStyle(story).getPropertyValue('--menu-max'));
  // A one-line band still needs room for its dish picture beside the text: it is lifted to bandFloor, and the
  // longer menus give up a little type size for it. A menu too long for that keeps the plain proportional bands.
  // One too long even then takes the place of the restaurant line.
  let floor = snack || allEmpty ? 0 : Math.min(bandFloor, available / rowCount);
  let size = 0;
  let rows: number[] = [];
  for (;;) {
    for (size = allEmpty ? Math.min(36, menuMax) : menuMax; size >= menuMin; size--) {
      const measured = sections.map(section => measure(section, size));
      // An empty notice is centred, so it needs the room of the larger inset on both sides.
      rows = rowsFor(measured.map((item, index) => item.content + (!snack && isEmpty(sections[index]!) ? inkBottom - inkTop : 0)));
      const fitsHeight = snack
        ? rows.every(row => row + vertical <= available / rowCount)
        : rows.reduce((sum, row) => sum + Math.max(row + vertical, floor), 0) <= available;
      if (measured.every(item => item.fits) && fitsHeight) break;
    }
    if (size >= menuMin) break;
    if (floor) floor = 0;
    else if (line?.isConnected) {
      omitted.push(...[...line.children].map(part => part.textContent!));
      line.remove();
      available = hangBands();
    } else break;
  }
  if (size < menuMin) throw new Error('메뉴가 이미지 영역을 초과합니다. 최소 글자 크기와 여백에서도 들어가지 않습니다.');
  // Bands below the floor get exactly the floor; every other band shares what is left by the length of its menu.
  const lifted = rows.map(row => row + vertical < floor);
  const kept = rows.filter((_, index) => !lifted[index]);
  const total = kept.reduce((sum, row) => sum + row, 0);
  const spare = available - lifted.filter(Boolean).length * floor - total - vertical * kept.length;
  // Snack-bar cells hang their plate below the menu, so both rows get the same room under their longest menu.
  const below = (available - rows.reduce((sum, row) => sum + row + vertical, 0)) / rowCount;
  const heights = rows.map((row, index) => allEmpty ? available / rowCount
    : snack ? row + vertical + below
    : lifted[index] ? floor : row + vertical + spare * row / total);
  const starts = heights.map((_, index) => heights.slice(0, index).reduce((sum, value) => sum + value, 0));
  if (snack) heights.forEach((value, index) => root.style.setProperty(`--snack-row-${index + 1}`, `${value}px`));
  sections.forEach((section, index) => {
    const row = Math.floor(index / columns);
    section.style.top = `${starts[row]}px`;
    section.style.height = `${heights[row]}px`;
    measure(section, size, true);
  });

  const safe = root.getBoundingClientRect();
  if (Math.min(ink(title).top, ink(date).top) < safeTop - tolerance
    || Math.abs(ink(date).left - ink(title).right - visibleLeftMargin) > tolerance
    || ink(date).right > 1080 - 64 + tolerance) throw new Error('Story 제목과 날짜가 겹치거나 안전 영역을 초과합니다.');
  sections.forEach((section, index) => {
    const box = section.getBoundingClientRect();
    const menu = section.querySelector<HTMLElement>('.menu')!;
    const bounds = ink(menu);
    const labelBox = section.querySelector<HTMLElement>('h2')!.getBoundingClientRect();
    const above = sections[index - columns];
    const aligned = isEmpty(section)
      ? Math.abs((bounds.top - box.top) - (box.bottom - bounds.bottom)) <= tolerance
      : Math.abs(bounds.top - box.top - inkTop) <= tolerance;
    if (box.left < safe.left - tolerance || box.right > safe.right + tolerance || box.bottom > height + tolerance
      || bounds.top < box.top + inkTop - tolerance || bounds.bottom > box.bottom - inkBottom + tolerance || !aligned
      || labelBox.right > box.right - emptyInset + tolerance || labelBox.bottom + labelClearance > bounds.top + tolerance
      || (above && labelBox.top < ink(above.querySelector<HTMLElement>('.menu')!).bottom + tolerance)
      || !measure(section, size, true).fits) {
      throw new Error(`메뉴 레이아웃이 안전 영역을 초과합니다: ${section.className}`);
    }
  });
  return omitted;
}
