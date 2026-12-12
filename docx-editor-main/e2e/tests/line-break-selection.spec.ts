/**
 * Selection follows the text, the way Google Docs does.
 * The highlight fills the line box vertically, but only as wide as the glyphs.
 * A blank line is a single space, not a bar across the page.
 */

import { test, expect } from '@playwright/test';
import { EditorPage } from '../helpers/editor-page';

type Box = { text: string; top: number; height: number; left: number; right: number; width: number };

async function readGeometry(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const lines = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.layout-page-content .layout-line:not(.layout-list-marker-line)'
      )
    ).map((el) => {
      const r = el.getBoundingClientRect();
      const text = (el.textContent || '').replace(/\u00a0/g, '').trim();
      return { text, top: r.top, height: r.height, left: r.left, right: r.right, width: r.width };
    });
    const rects = Array.from(
      document.querySelectorAll<HTMLElement>('[data-testid^="selection-rect-"]')
    ).map((el) => {
      const r = el.getBoundingClientRect();
      return { text: '', top: r.top, height: r.height, left: r.left, right: r.right, width: r.width };
    });
    return { lines, rects };
  });
}

function lineByText(lines: Box[], text: string) {
  return lines.find((line) => line.text === text);
}

test.describe('Line-break selection', () => {
  let editor: EditorPage;

  test.beforeEach(async ({ page }) => {
    editor = new EditorPage(page);
    await editor.goto();
    await editor.waitForReady();
    await editor.newDocument();
    await editor.focus();
    await editor.typeText('Hello');
    await editor.pressEnter();
    await editor.pressEnter();
    await editor.typeText('World');
    await page.waitForFunction(() => {
      const text = document.querySelector('.layout-page-content')?.textContent || '';
      return text.includes('Hello') && text.includes('World');
    });
  });

  test('select-all fills line boxes and marks a blank line with one space', async ({ page }) => {
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.press(`${mod}+a`);
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid^="selection-rect-"]').length > 0
    );

    const { lines, rects } = await readGeometry(page);
    const hello = lineByText(lines, 'Hello');
    const world = lineByText(lines, 'World');
    const blank = lines.find((line) => line.text === '');
    expect(hello).toBeTruthy();
    expect(world).toBeTruthy();
    expect(blank).toBeTruthy();

    for (const line of [hello!, world!]) {
      const onLine = rects.filter(
        (rect) => rect.top < line.top + line.height - 1 && rect.top + rect.height > line.top + 1
      );
      expect(onLine.length).toBeGreaterThan(0);
      const tallest = Math.max(...onLine.map((rect) => rect.height));
      expect(tallest).toBeGreaterThan(line.height * 0.85);
      const right = Math.max(...onLine.map((rect) => rect.right));
      // The word is short. The highlight stops after the text plus one space,
      // rather than running to the right margin.
      expect(right).toBeLessThan(line.left + line.width * 0.5);
    }

    const onBlank = rects.filter(
      (rect) => rect.top < blank!.top + blank!.height - 1 && rect.top + rect.height > blank!.top + 1
    );
    expect(onBlank.length).toBeGreaterThan(0);
    const blankWidth = Math.max(...onBlank.map((rect) => rect.width));
    expect(blankWidth).toBeLessThan(Math.max(28, blank!.width * 0.15));
    const blankHeight = Math.max(...onBlank.map((rect) => rect.height));
    expect(blankHeight).toBeGreaterThan(blank!.height * 0.85);
  });

  test('a selection that stops mid-line does not paint the rest of the line', async ({ page }) => {
    const before = await readGeometry(page);
    const helloLine = lineByText(before.lines, 'Hello');
    expect(helloLine).toBeTruthy();
    await page.mouse.click(helloLine!.left + 4, helloLine!.top + helloLine!.height / 2);
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid^="selection-rect-"]').length > 0
    );

    const { lines, rects } = await readGeometry(page);
    const hello = lineByText(lines, 'Hello');
    expect(hello).toBeTruthy();
    const onLine = rects.filter(
      (rect) =>
        rect.top < hello!.top + hello!.height - 1 && rect.top + rect.height > hello!.top + 1
    );
    expect(onLine.length).toBeGreaterThan(0);
    const right = Math.max(...onLine.map((rect) => rect.right));
    expect(right).toBeLessThan(hello!.left + hello!.width * 0.5);
    const tallest = Math.max(...onLine.map((rect) => rect.height));
    expect(tallest).toBeGreaterThan(hello!.height * 0.85);
  });

  test('clicking the blank area of a line and a blank line places the caret there', async ({
    page,
  }) => {
    const before = await readGeometry(page);
    const hello = lineByText(before.lines, 'Hello');
    const blank = before.lines.find((line) => line.text === '');
    expect(hello).toBeTruthy();
    expect(blank).toBeTruthy();

    await page.mouse.click(hello!.right - 24, hello!.top + hello!.height / 2);
    const onHello = await page.evaluate(() => {
      const hook = (
        window as unknown as {
          __DOCX_EDITOR_E2E__?: { agentSelection?: () => { paragraphText?: string; after?: string } | null };
        }
      ).__DOCX_EDITOR_E2E__;
      return hook?.agentSelection?.() ?? null;
    });
    expect(onHello?.paragraphText).toBe('Hello');
    expect(onHello?.after).toBe('');

    await page.mouse.click(blank!.left + blank!.width / 2, blank!.top + blank!.height / 2);
    const onBlank = await page.evaluate(() => {
      const hook = (
        window as unknown as {
          __DOCX_EDITOR_E2E__?: { agentSelection?: () => { paragraphText?: string } | null };
        }
      ).__DOCX_EDITOR_E2E__;
      return hook?.agentSelection?.() ?? null;
    });
    expect(onBlank?.paragraphText).toBe('');
  });
});
