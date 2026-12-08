import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';

/** One lazy browser per sequential batch; newPage isolates each image in its own context. */
export function createRenderBrowser(name: string) {
  let browser: Promise<Browser> | undefined;
  let closed = false;
  let closing: Promise<void> | undefined;
  const launch = (): Promise<Browser> => {
    if (!browser) {
      const pending: Promise<Browser> = chromium.launch({ headless: true }).then(active => {
        active.once('disconnected', () => { if (browser === pending) browser = undefined; });
        return active;
      }).catch(error => {
        if (browser === pending) browser = undefined;
        throw error;
      });
      browser = pending;
    }
    return browser;
  };
  return {
    /** Starts Chromium ahead of the first image. A failed start is not kept; newPage launches again. */
    warmUp(): void {
      if (!closed) launch().catch(() => undefined);
    },
    async newPage(options: BrowserContextOptions) {
      if (closed) throw new Error(`${name} 렌더러가 이미 종료되었습니다.`);
      const active = await launch();
      if (closed) throw new Error(`${name} 렌더러가 이미 종료되었습니다.`);
      return active.newPage(options);
    },
    close(): Promise<void> {
      closed = true;
      // A browser that never started has nothing to close.
      return closing ??= browser ? browser.then(active => active.close(), () => undefined) : Promise.resolve();
    },
  };
}

/**
 * Prepares a page to run self-contained functions from `templates/` with `page.evaluate`.
 * tsx/esbuild may wrap nested functions in a `__name` helper that only exists in Node, so this
 * defines a no-op. It is a script tag, so saved page snapshots can be evaluated again as well.
 */
export async function prepareForEvaluate(page: Page): Promise<void> {
  await page.addScriptTag({ content: 'globalThis.__name ??= value => value;' });
}
