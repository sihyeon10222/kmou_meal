/** Runs in the renderer's browser, after the weekly HTML has loaded. Returns the label extensions left out for room. */
export async function layoutWeekly(): Promise<string[]> {
  await document.fonts.ready;
  if (!document.fonts.check('500 24px Meal', '식단')) throw new Error('주간 한글 폰트 로딩 실패');

  const sheet = document.querySelector<HTMLElement>('.sheet')!;
  const headerInset = parseFloat(getComputedStyle(sheet).getPropertyValue('--header-inset'));
  const headerGap = parseFloat(getComputedStyle(sheet).getPropertyValue('--header-gap'));
  const weekdayGap = parseFloat(getComputedStyle(sheet).getPropertyValue('--weekday-gap'));
  // Menu text ranges from --menu-min to --menu-max. A dish name that cannot fit one line at
  // --menu-wrap-below wraps instead of shrinking its whole day; a week too dense for that floor lowers it.
  const menuMin = parseFloat(getComputedStyle(sheet).getPropertyValue('--menu-min'));
  const menuMax = parseFloat(getComputedStyle(sheet).getPropertyValue('--menu-max'));
  const wrapBelow = Math.max(menuMin, parseFloat(getComputedStyle(sheet).getPropertyValue('--menu-wrap-below')));
  const header = document.querySelector<HTMLElement>('header')!;
  const title = header.querySelector<HTMLElement>('h1')!;
  const date = header.querySelector<HTMLElement>('.range')!;
  const calendar = document.querySelector<HTMLElement>('.calendar')!;
  const context = document.createElement('canvas').getContext('2d')!;
  const useFont = (element: HTMLElement) => {
    const style = getComputedStyle(element);
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
  };
  const ink = (element: HTMLElement) => {
    useFont(element);
    const metrics = context.measureText(element.textContent!);
    const range = document.createRange();
    range.selectNodeContents(element);
    const box = range.getBoundingClientRect();
    const baseline = box.top + metrics.fontBoundingBoxAscent;
    const lines = [...range.getClientRects()];
    // A notice may wrap: its lines share one width and end with the last baseline.
    const below = lines.at(-1)!.top - lines[0]!.top;
    return { top: baseline - metrics.actualBoundingBoxAscent,
      bottom: baseline + below + metrics.actualBoundingBoxDescent,
      left: box.left - (below > 1 ? 0 : metrics.actualBoundingBoxLeft), right: below > 1 ? box.right : box.left + metrics.actualBoundingBoxRight };
  };

  // Use visible glyphs, not the font's invisible leading, for the outer inset.
  const initialTitle = ink(title);
  header.style.top = `${header.offsetTop + headerInset - initialTitle.top}px`;
  header.style.left = `${header.offsetLeft + headerInset - initialTitle.left}px`;
  const heading = header.querySelector<HTMLElement>('.heading-row')!;
  const headingGap = parseFloat(getComputedStyle(heading).columnGap);
  const titleBounds = ink(title);
  heading.style.columnGap = `${2 * headingGap - (ink(date).left - titleBounds.right)}px`;
  // The date is smaller than the title: centre its painted glyphs on the title's instead of sharing a baseline.
  const middle = (bounds: { top: number; bottom: number }) => (bounds.top + bounds.bottom) / 2;
  date.style.transform = `translateY(${middle(ink(title)) - middle(ink(date))}px)`;
  // The header stays on one image: a panorama is posted as two halves.
  const headerRight = Math.min(sheet.clientWidth, 1080) - headerInset;
  const headerBottom = Math.max(ink(title).bottom, ink(date).bottom);
  for (const element of [title, date]) {
    if (ink(element).right > headerRight + 1) throw new Error('주간 제목이 이미지 영역을 초과합니다.');
  }
  // The line under the title stands in the gap above the weekdays, a little closer to the title.
  const omitted: string[] = [];
  const line = sheet.querySelector<HTMLElement>('.restaurant-info');
  const chipsRight = () => Math.max(...[...line!.children].map(chip => chip.getBoundingClientRect().right));
  for (const step of ['tight', '.note-hours', '.meal-note']) {
    if (!line || chipsRight() <= headerRight + 1) break;
    if (step === 'tight') { line.classList.add(step); continue; }
    const extra = line.querySelector(step);
    if (extra) { omitted.push(extra.textContent!); extra.remove(); }
  }
  if (line) line.style.top = `${headerBottom + (headerGap - line.getBoundingClientRect().height) * .45}px`;
  calendar.style.top = `${headerBottom + headerGap}px`;

  const days = [...document.querySelectorAll<HTMLElement>('.day')];
  const cellsByDay = days.map(day => [...day.querySelectorAll<HTMLElement>('.cell')]);
  const rowCount = cellsByDay[0]!.length;
  const rows = Array.from({ length: rowCount }, (_, index) => cellsByDay.map(cells => cells[index]!));
  const weekdays = days.map(day => day.querySelector<HTMLElement>('.weekday')!);
  const dayTitleHeight = Math.max(...weekdays.map(node => ink(node).bottom - ink(node).top));
  // Bands touch each other; only the weekday row keeps a gap, for the first band's wave and pill.
  const available = calendar.getBoundingClientRect().height - dayTitleHeight - weekdayGap;
  const overflowMessage = '주간 메뉴가 최소 글자 크기에서도 영역을 초과합니다.';
  const overflow = () => new Error(overflowMessage);
  const setSize = (cell: HTMLElement, size: number) => {
    cell.querySelector<HTMLElement>('.menu')!.style.fontSize = `${size}px`;
  };
  // Empty notices keep their own typography and never shrink a populated day.
  // Each split is between distinct measured caps, so equal caps stay together.
  const chooseSizes = (caps: (number | null)[]) => {
    const sorted = caps.filter((cap): cap is number => cap !== null).sort((a, b) => a - b);
    if (!sorted.length) return caps.map(() => 24);
    let best = { levels: [sorted[0]!], score: [Infinity] };
    const consider = (starts: number[]) => {
      const levels = starts.map(start => sorted[start]!);
      if (levels.some((size, index) => index > 0 && size - levels[index - 1]! < 3)) return;
      const ends = [...starts.slice(1), sorted.length];
      const loss = starts.reduce((total, start, group) => total
        + sorted.slice(start, ends[group]).reduce((sum, cap) => sum + cap - levels[group]!, 0), 0);
      // Prefer less shrinkage, fewer levels, fewer small/medium days, then
      // larger normal/medium/small sizes. All levels come from measured caps.
      const score = [loss, levels.length, starts[1] ?? 0,
        levels.length === 3 ? starts[2]! - starts[1]! : 0,
        ...levels.toReversed().map(size => -size)];
      const difference = score.findIndex((value, index) => value !== best.score[index]);
      if (difference >= 0 && score[difference]! < best.score[difference]!) best = { levels, score };
    };
    consider([0]);
    for (let first = 1; first < sorted.length; first++) {
      if (sorted[first] === sorted[first - 1]) continue;
      consider([0, first]);
      for (let second = first + 1; second < sorted.length; second++) {
        if (sorted[second] !== sorted[second - 1]) consider([0, first, second]);
      }
    }
    return caps.map(cap => cap === null ? 24 : best.levels.findLast(size => size <= cap)!);
  };
  const fitsWidth = (cell: HTMLElement) => {
    const menu = cell.querySelector<HTMLElement>('.menu')!;
    const box = menu.getBoundingClientRect();
    if (menu.scrollWidth > menu.clientWidth + 1) return false;
    return [...menu.querySelectorAll('p')].every(item => {
      const range = document.createRange();
      range.selectNodeContents(item);
      return [...range.getClientRects()].every(rect => rect.left >= box.left - 1 && rect.right <= box.right + 1);
    });
  };

  // Breaks a name once at its middle character, the first line no longer than the second. <wbr> breaks
  // even inside a nowrap part, so the two halves stay whole and every column breaks the name alike.
  const splitMiddle = (part: Element): HTMLElement | undefined => {
    if (part.querySelector('.no-break')) return;
    const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    let before = Math.floor([...part.textContent!].length / 2);
    if (!before) return;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const chars = [...node.data];
      if (before < chars.length) {
        const rest = before ? node.splitText(chars.slice(0, before).join('').length) : node;
        const mark = document.createElement('wbr');
        mark.className = 'split';
        rest.before(mark);
        return mark;
      }
      before -= chars.length;
    }
  };
  const unsplit = (mark: Element) => {
    const parent = mark.parentNode!;
    mark.remove();
    parent.normalize();
  };

  // One attempt at a floor: measure, share the row heights, then size every cell.
  const fit = (floor: number) => {
    // Measure naturally sized copies in the same column so borders and widths match.
    const measurements = rows.map(cells => {
      const copies = cells.map(cell => {
        const copy = cell.cloneNode(true) as HTMLElement;
        copy.style.cssText = `position:fixed;visibility:hidden;left:0;top:0;width:${cell.getBoundingClientRect().width}px;height:auto;`;
        cell.parentElement!.append(copy);
        return copy;
      });
      try {
        copies.forEach(copy => setSize(copy, copy.querySelector('.empty') ? 24 : floor));
        copies.forEach((copy, index) => {
          const menu = copy.querySelector<HTMLElement>('.menu')!;
          const originalParts = cells[index]!.querySelectorAll('.menu-part');
          // A dish that fits one line at the floor stays on one line at every size; only longer
          // names may break, first at a separator and then inside an oversized part.
          const originalItems = cells[index]!.querySelectorAll('.menu p');
          copy.querySelectorAll<HTMLElement>('.menu p').forEach((item, itemIndex) => {
            // Notices wrap between words at any size and never hold the dishes back.
            if (item.matches('.empty, .notice')) return;
            item.classList.add('one-line');
            const range = document.createRange();
            range.selectNodeContents(item);
            if (range.getBoundingClientRect().width <= menu.getBoundingClientRect().width + 1) originalItems[itemIndex]!.classList.add('one-line');
            else item.classList.remove('one-line');
          });
          copy.querySelectorAll<HTMLElement>('.menu-part').forEach((part, partIndex) => {
            const box = menu.getBoundingClientRect();
            const item = part.closest<HTMLElement>('p')!;
            const style = getComputedStyle(item);
            const usable = box.width - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd);
            if (part.getBoundingClientRect().width > usable + 1) {
              // Two whole halves are enough for most names; only one still too wide wraps anywhere.
              const mark = splitMiddle(part);
              if (mark) {
                const halves = [document.createRange(), document.createRange()];
                halves[0]!.setStartBefore(part.firstChild!); halves[0]!.setEndBefore(mark);
                halves[1]!.setStartAfter(mark); halves[1]!.setEndAfter(part.lastChild!);
                if (halves.every(half => half.getBoundingClientRect().width <= usable + 1)) {
                  splitMiddle(originalParts[partIndex]!);
                  return;
                }
                unsplit(mark);
              }
              part.classList.add('can-wrap');
              originalParts[partIndex]!.classList.add('can-wrap');
              // Keep short notes intact, but an oversized bracketed ingredient
              // list must also wrap inside the minimum-size fallback.
              const originalNotes = originalParts[partIndex]!.querySelectorAll('.no-break');
              part.querySelectorAll<HTMLElement>('.no-break').forEach((note, noteIndex) => {
                if (note.getBoundingClientRect().width > usable + 1) {
                  note.classList.add('can-wrap');
                  originalNotes[noteIndex]!.classList.add('can-wrap');
                }
              });
            }
          });
        });
        if (!copies.every(fitsWidth)) throw overflow();
        const minimum = Math.max(...copies.map(copy => copy.getBoundingClientRect().height));
        // Once wrapping is unavoidable, measure the wrapped content up to 30px.
        // The shared row allocation and final height check still limit its size.
        const widthCaps = copies.map(copy => {
          if (copy.querySelector('.empty')) return null;
          for (let size = menuMax; size >= floor; size--) {
            setSize(copy, size);
            if (fitsWidth(copy)) return size;
          }
          throw overflow();
        });
        const targetSizes = chooseSizes(widthCaps);
        copies.forEach((copy, index) => setSize(copy, targetSizes[index]!));
        const target = Math.max(...copies.map(copy => copy.getBoundingClientRect().height));
        const content = Math.max(...copies.map(copy => {
          const style = getComputedStyle(copy);
          return copy.getBoundingClientRect().height - parseFloat(style.paddingTop)
            - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth);
        }));
        return { minimum, target, widthCaps, content };
      } finally { copies.forEach(copy => copy.remove()); }
    });

    const totalMinimum = measurements.reduce((sum, row) => sum + row.minimum, 0);
    if (available < totalMinimum) throw overflow();
    const allEmpty = rows.every(cells => cells.every(cell => cell.querySelector('.empty')));
    const totalTarget = measurements.reduce((sum, row) => sum + row.target, 0);
    const totalContent = measurements.reduce((sum, row) => sum + row.content, 0);
    const growth = totalTarget - totalMinimum;
    const heights = measurements.map(row => {
      if (allEmpty) return available / rowCount;
      if (available >= totalTarget) return row.target + (available - totalTarget) * row.content / totalContent;
      return row.minimum + (available - totalMinimum) * (row.target - row.minimum) / growth;
    });
    days.forEach(day => {
      day.style.gridTemplateRows = `${dayTitleHeight + weekdayGap}px ${heights.map(height => `${height}px`).join(' ')}`;
    });
    // Weekday ink sits at the top of its row, leaving weekdayGap above the first band.
    weekdays.forEach(node => {
      const band = node.parentElement!.getBoundingClientRect();
      const bounds = ink(node);
      node.style.transform = `translateY(${band.top + (dayTitleHeight - bounds.bottom + bounds.top) / 2 - bounds.top}px)`;
    });
    const surfaces = [...sheet.querySelectorAll<HTMLElement>('.meal-surface')];
    rows.forEach((cells, index) => {
      const first = cells[0]!.getBoundingClientRect();
      surfaces[index]!.style.cssText = `left:0;top:${first.top}px;width:${sheet.clientWidth}px;height:${first.height}px;`;
    });
    const fitsHeight = (cell: HTMLElement) => {
      const style = getComputedStyle(cell);
      const contentBottom = cell.getBoundingClientRect().bottom
        - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth);
      return cell.querySelector<HTMLElement>('.menu')!.getBoundingClientRect().bottom <= contentBottom + 0.1;
    };
    rows.forEach((cells, index) => {
      // Recompute caps after allocating the shared row height: a dense day may
      // need the small mode even when all its individual dish names are short.
      const caps = cells.map((cell, day) => {
        const widthCap = measurements[index]!.widthCaps[day]!;
        if (widthCap === null) {
          setSize(cell, 24);
          if (!fitsWidth(cell) || !fitsHeight(cell)) throw overflow();
          return null;
        }
        for (let size = widthCap; size >= floor; size--) {
          setSize(cell, size);
          if (fitsWidth(cell) && fitsHeight(cell)) return size;
        }
        throw overflow();
      });
      const sizes = chooseSizes(caps);
      const levels = [...new Set(sizes.filter((_, day) => caps[day] !== null))].sort((a, b) => a - b);
      cells.forEach((cell, day) => {
        setSize(cell, sizes[day]!);
        cell.dataset.fontMode = caps[day] === null ? 'empty' : sizes[day] === levels.at(-1)
          ? 'normal' : sizes[day] === levels[0] ? 'small' : 'medium';
        cell.dataset.fontCap = caps[day] === null ? '' : String(caps[day]);
        const empty = cell.querySelector<HTMLElement>('.empty');
        if (empty) {
          const box = cell.getBoundingClientRect();
          const bounds = ink(empty);
          cell.querySelector<HTMLElement>('.menu')!.style.transform = `translate(${(box.left + box.right - bounds.left - bounds.right) / 2}px, ${(box.top + box.bottom - bounds.top - bounds.bottom) / 2}px)`;
        }
        if (!fitsWidth(cell) || !fitsHeight(cell)) throw overflow();
      });
    });
  };
  for (let floor = wrapBelow; ; floor--) {
    // Each attempt starts from the untouched sheet.
    sheet.querySelectorAll('.can-wrap, .one-line').forEach(node => node.classList.remove('can-wrap', 'one-line'));
    sheet.querySelectorAll('wbr.split').forEach(unsplit);
    weekdays.forEach(node => { node.style.transform = ''; });
    sheet.querySelectorAll<HTMLElement>('.menu').forEach(menu => { menu.style.transform = ''; });
    try { fit(floor); break; } catch (error) {
      if (floor <= menuMin || !(error instanceof Error) || error.message !== overflowMessage) throw error;
    }
  }

  const table = calendar.getBoundingClientRect();
  // A panorama is posted as two halves, so its labels stay clear of the cut.
  const labelLimit = sheet.classList.contains('panorama') ? sheet.clientWidth / 2 - 24 : table.right;
  for (const cells of rows) {
    const heading = cells[0]!.querySelector<HTMLElement>('h2')!;
    for (const part of ['.meal-note', '.meal-hours']) {
      if (!heading.querySelector('.meal-pill') || heading.getBoundingClientRect().right <= labelLimit) break;
      const extra = heading.querySelector(part);
      if (extra) { omitted.push(extra.textContent!); extra.remove(); }
    }
    const label = heading.getBoundingClientRect();
    // An extended label runs over the next days, so it must clear the menus and the weekdays of them all.
    const beneath = cells.filter(cell => cell.getBoundingClientRect().left < label.right);
    if (label.right > table.right || label.top < table.top
      || beneath.some(cell => label.bottom > cell.querySelector('.menu')!.getBoundingClientRect().top)
      || weekdays.slice(0, beneath.length).some(node => ink(node).bottom > label.top)) {
      throw new Error('주간 끼니 라벨이 메뉴 또는 식단표 영역과 겹칩니다.');
    }
    const first = cells[0]!.getBoundingClientRect();
    for (const cell of cells) {
      const box = cell.getBoundingClientRect();
      const day = cell.closest('.day')!.getBoundingClientRect();
      if (box.bottom > table.bottom + 1 || box.left < day.left - 1 || box.right > day.right + 1
        || Math.abs(box.top - first.top) > 1 || Math.abs(box.bottom - first.bottom) > 1) {
        throw new Error('주간 메뉴 영역이 날짜 칸 또는 식단표를 침범합니다.');
      }
    }
  }
  // Linux rounds font metrics to whole pixels, which paints text up to 1.5px above the middle of its pill; macOS does
  // not. Measured instead of nudged by a fixed amount, it is centred on both. Tails such as that of a `p` do not count.
  for (const text of sheet.querySelectorAll<HTMLElement>('.pill-text, .meal-hours')) {
    const pill = text.closest('.meal-pill, .meal-chip, .meal-label')!;
    const box = (pill.closest('.meal-pill') ?? pill).getBoundingClientRect();
    useFont(text);
    const metrics = context.measureText(text.textContent!.replace(/[gjpqy/()]/g, ''));
    const range = document.createRange();
    range.selectNodeContents(text);
    const baseline = range.getBoundingClientRect().top + metrics.fontBoundingBoxAscent;
    const below = baseline + (metrics.actualBoundingBoxDescent - metrics.actualBoundingBoxAscent) / 2 - (box.top + box.bottom) / 2;
    text.style.top = `${Math.ceil(-below - .5)}px`;
  }
  return omitted;
}
