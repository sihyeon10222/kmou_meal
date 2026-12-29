import { parse, type DefaultTreeAdapterTypes as Tree } from 'parse5';

export type HtmlElement = Tree.Element;
type Root = Tree.ParentNode;

/** Reads a page as a browser would, missing and misplaced tags included. */
export const parseHtml = (html: string): Tree.Document => parse(html);

const isElement = (node: Tree.ChildNode): node is HtmlElement => 'tagName' in node;

/** Every node below `root` in document order. A stack instead of recursion: a page may nest deeper than calls can. */
function* nodesBelow(root: Root): Generator<Tree.ChildNode> {
  const stack: Tree.ChildNode[] = [];
  const push = ({ childNodes }: Root) => { for (let index = childNodes.length - 1; index >= 0; index--) stack.push(childNodes[index]!); };
  push(root);
  for (let node = stack.pop(); node; node = stack.pop()) {
    yield node;
    if ('childNodes' in node) push(node);
  }
}

/** The elements below `root`, at any depth, in document order; all of them without a tag name. */
export const elementsBelow = (root: Root, tag?: string): HtmlElement[] =>
  [...nodesBelow(root)].filter((node): node is HtmlElement => isElement(node) && (tag === undefined || node.tagName === tag));

export const childElements = (parent: Root, tag: string): HtmlElement[] =>
  parent.childNodes.filter((node): node is HtmlElement => isElement(node) && node.tagName === tag);

export const attribute = (element: HtmlElement, name: string): string | undefined => element.attrs.find(item => item.name === name)?.value;

export const hasClass = (element: HtmlElement, name: string): boolean => attribute(element, 'class')?.split(/\s+/).includes(name) ?? false;

/** All text below `root`, comments left out. `lineBreak` stands in for each `<br>`, which has no text of its own. */
export function textOf(root: Root, lineBreak = ''): string {
  let text = '';
  for (const node of nodesBelow(root)) {
    if (node.nodeName === '#text') text += (node as Tree.TextNode).value;
    else if (node.nodeName === 'br') text += lineBreak;
  }
  return text;
}
