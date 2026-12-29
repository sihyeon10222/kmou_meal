import { serialize } from 'parse5';
import { attribute, elementsBelow, hasClass, parseHtml, textOf, type HtmlElement } from '../../src/utils/html.js';

/** What a selector of a test found, read like the page it came from. */
export interface Found {
  length: number;
  text(): string;
  /** The markup inside the first element. */
  html(): string | undefined;
  attr(name: string): string | undefined;
  toArray(): HtmlElement[];
}

/** `h1`, `.meal.snack` or `.dish:not(.empty)`: the only parts the tests ask for, besides spaces between them and `:first`, `:last`. */
const PART = /^([a-z][a-z0-9]*)?((?:\.[\w-]+)*)(?::not\(\.([\w-]+)\))?(?::(first|last))?$/;

function select(root: Parameters<typeof elementsBelow>[0], selector: string): HtmlElement[] {
  let found: HtmlElement[] | undefined;
  for (const part of selector.trim().split(/\s+/)) {
    const match = PART.exec(part);
    if (!match) throw new Error(`테스트용 선택자가 지원하지 않는 형식입니다: ${selector}`);
    const [, tag, classes = '', without, position] = match, names = classes.split('.').filter(Boolean);
    const below = [...new Set((found ?? [root]).flatMap(parent => elementsBelow(parent, tag)))]
      .filter(element => names.every(name => hasClass(element, name)) && !(without && hasClass(element, without)));
    found = position ? below.slice(position === 'first' ? 0 : -1).slice(0, 1) : below;
  }
  return found ?? [];
}

/** Reads rendered HTML: `load(html)('.menu').text()`. */
export function load(html: string): (target: string | HtmlElement) => Found {
  const page = parseHtml(html);
  return target => {
    const found = typeof target === 'string' ? select(page, target) : [target];
    return {
      length: found.length, toArray: () => found, text: () => found.map(element => textOf(element)).join(''),
      html: () => found[0] && serialize(found[0]), attr: name => found[0] && attribute(found[0], name),
    };
  };
}
