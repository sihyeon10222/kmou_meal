import { after } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';

export interface TestBrowser {
  newPage(options?: Parameters<Browser['newPage']>[0]): Promise<Page>;
  /** Closes the pages opened through this handle; the shared Chromium keeps running. */
  close(): Promise<void>;
}

/**
 * Call once at the top level of a test file. Every test in the file then shares one Chromium,
 * which is closed after the last test, while each test still gets its own pages and contexts.
 */
export function sharedBrowser(): () => Promise<TestBrowser> {
  let browser: Promise<Browser> | undefined;
  after(async () => { if (browser) await (await browser).close(); });
  return async () => {
    const shared = await (browser ??= chromium.launch({ headless: true }));
    const pages: Page[] = [];
    return {
      async newPage(options) {
        const page = await shared.newPage(options);
        pages.push(page);
        return page;
      },
      async close() { await Promise.all(pages.map(page => page.close())); },
    };
  };
}
