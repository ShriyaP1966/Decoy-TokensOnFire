import { expect, test, type Page } from '@playwright/test';
import { playRound, startSession } from './helpers';

/**
 * The words inside the team shield ("Digits", "Date", "Missing", "Patient") must sit inside the
 * outline with a little air around them, and must not touch the cross that splits the quarters.
 * Measured in the real browser, with the real font, on a phone and on a desktop, in light and dark.
 */
const MARGIN = 2; // shield units; about 3 px on a 150 px shield

async function measureLabels(page: Page) {
  return page.evaluate(async (margin) => {
    await document.fonts.ready;
    const svg = document.querySelector('.pair__whole svg.shield') as SVGSVGElement;
    const outline = svg.querySelector('path[fill="none"]') as SVGPathElement;
    const originalWidth = outline.getAttribute('stroke-width') ?? '3';
    // Widen the stroke by the margin on both sides: a label point that hits it is too close to the edge.
    outline.setAttribute('stroke-width', String(Number(originalWidth) + margin * 2));
    const problems: string[] = [];
    const report: string[] = [];
    const texts = [...svg.querySelectorAll('text')];
    texts.forEach((text, i) => {
      const b = text.getBBox();
      const name = (text.textContent ?? '').trim();
      const points = [
        [b.x, b.y],
        [b.x + b.width, b.y],
        [b.x, b.y + b.height],
        [b.x + b.width, b.y + b.height],
        [b.x, b.y + b.height / 2],
        [b.x + b.width, b.y + b.height / 2],
      ];
      for (const [x, y] of points) {
        const p = new DOMPoint(x, y);
        if (!outline.isPointInFill(p)) problems.push(`${name}: point ${x.toFixed(1)},${y.toFixed(1)} is outside the shield`);
        else if (outline.isPointInStroke(p)) problems.push(`${name}: point ${x.toFixed(1)},${y.toFixed(1)} is too close to the outline`);
      }
      const rightHalf = i % 2 === 1;
      const bottomRow = i >= 2;
      const gap = 1.25 + margin; // half the divider line, plus air
      if (!rightHalf && b.x + b.width > 50 - gap) problems.push(`${name}: touches the vertical divider`);
      if (rightHalf && b.x < 50 + gap) problems.push(`${name}: touches the vertical divider`);
      if (!bottomRow && b.y + b.height > 60 - gap) problems.push(`${name}: touches the horizontal divider`);
      if (bottomRow && b.y < 60 + gap) problems.push(`${name}: touches the horizontal divider`);
      report.push(`${name} x ${b.x.toFixed(1)}-${(b.x + b.width).toFixed(1)} y ${b.y.toFixed(1)}-${(b.y + b.height).toFixed(1)}`);
    });
    outline.setAttribute('stroke-width', originalWidth);
    return { count: texts.length, problems, report };
  }, MARGIN);
}

test('the words inside the team shield stay clear of its edge', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  // Two reviewers on one team who catch nothing: the shield is joined and every quarter is open.
  await startSession(page, 'Heron', 'SHLD01');
  await playRound(page, 10, () => ({ kind: 'approve' }));
  const mate = await page.context().newPage();
  await startSession(mate, 'Mate', 'SHLD01');
  await playRound(mate, 10, () => ({ kind: 'approve' }));

  const cases = [
    { size: { width: 360, height: 740 }, scheme: 'light' as const },
    { size: { width: 360, height: 740 }, scheme: 'dark' as const },
    { size: { width: 1280, height: 900 }, scheme: 'light' as const },
    { size: { width: 1280, height: 900 }, scheme: 'dark' as const },
  ];
  for (const { size, scheme } of cases) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/team/SHLD01');
    await page.getByTestId('pair-shields').waitFor();
    await expect(page.getByTestId('pair-shields')).toHaveAttribute('data-joined', 'true');
    await page.waitForTimeout(1600); // the slide-together animation finishes
    const where = `${size.width}px ${scheme}`;
    const result = await measureLabels(page);
    expect(result.count, `${where}: the four labels`).toBe(4);
    expect(result.problems, `${where}: ${result.report.join(' | ')}`).toEqual([]);
    await page.locator('.pair__whole').screenshot({ path: testInfo.outputPath(`shield-${size.width}-${scheme}.png`) });
  }
});
