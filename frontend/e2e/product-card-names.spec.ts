import { expect, test } from '@playwright/test';

for (const route of ['/reception/home', '/reception/inventory']) {
  test(`keeps product names readable on ${route}`, async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    await page.addInitScript(() => sessionStorage.setItem('evogym:demo-mode', 'true'));
    await page.goto(route);
    await expect(page).toHaveURL(new RegExp(`${route}$`));

    const tile = page.getByRole('button', { name: 'Seleccionar Agua', exact: true });
    const name = tile.getByText('Agua', { exact: true });
    await expect(name).toBeVisible();
    const fitsInCard = () => name.evaluate(label => {
      const bounds = label.getBoundingClientRect();
      const card = label.closest('article')!.getBoundingClientRect();
      return label.clientHeight >= label.scrollHeight
        && bounds.top >= card.top && bounds.bottom <= card.bottom;
    });
    expect(await fitsInCard()).toBe(true);

    await tile.click();
    await expect(tile).toHaveAttribute('aria-pressed', 'true');
    expect(await fitsInCard()).toBe(true);
  });
}
