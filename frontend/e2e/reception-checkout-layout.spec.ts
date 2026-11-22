import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => sessionStorage.setItem('evogym:demo-mode', 'true'));
  await page.goto('/reception/home');
  await expect(page).toHaveURL(/\/reception\/home$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Inicio recepción' })).toBeVisible();
});

test('restores the orange eyebrow, larger section title and smaller hint', async ({ page }) => {
  const header = await page.evaluate(() => {
    const root = document.querySelector('.reception-home-heading') as HTMLElement;
    const h1 = root.querySelector('h1') as HTMLElement;
    const h2 = root.querySelector('h2') as HTMLElement;
    const hint = root.querySelector('p.muted') as HTMLElement;
    // Compare against the shared eyebrow treatment instead of duplicating the palette hex.
    const probe = document.createElement('p');
    probe.className = 'eyebrow';
    document.body.append(probe);
    const eyebrowColor = getComputedStyle(probe).color;
    probe.remove();
    const size = (element: HTMLElement) => parseFloat(getComputedStyle(element).fontSize);
    return {
      eyebrowColor,
      h1Color: getComputedStyle(h1).color,
      h1Size: size(h1),
      h2Size: size(h2),
      hintSize: size(hint),
      tops: [h1, h2, hint].map(element => element.getBoundingClientRect().top),
    };
  });
  expect(header.h1Color).toBe(header.eyebrowColor);
  expect(header.h2Size).toBeGreaterThan(header.h1Size);
  expect(header.hintSize).toBeLessThan(header.h2Size);
  expect(header.tops[0]).toBeLessThan(header.tops[1]);
  expect(header.tops[1]).toBeLessThan(header.tops[2]);
});

test('keeps seven equal toolbar actions above both columns with the purchase aligned', async ({ page }) => {
  const group = page.getByRole('group', { name: 'Acciones operativas rápidas' });
  await expect(group.getByRole('button')).toHaveCount(7);
  const boxes = await group.getByRole('button').evaluateAll(buttons => buttons.map(button => {
    const box = button.getBoundingClientRect();
    return { top: box.top, width: box.width, height: box.height };
  }));
  for (const box of boxes) {
    expect(Math.abs(box.top - boxes[0].top)).toBeLessThan(1);
    expect(Math.abs(box.width - boxes[0].width)).toBeLessThan(1);
    expect(Math.abs(box.height - boxes[0].height)).toBeLessThan(1);
  }

  const layout = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const toolbar = box('.reception-shortcuts-container');
    const products = box('.product-catalog-panel');
    const purchase = box('.reception-current-purchase-slot .current-purchase-card');
    return { toolbarBottom: toolbar.bottom, products, purchase };
  });
  expect(layout.toolbarBottom).toBeLessThanOrEqual(layout.products.top);
  expect(layout.toolbarBottom).toBeLessThanOrEqual(layout.purchase.top);
  expect(Math.abs(layout.products.top - layout.purchase.top)).toBeLessThan(1);
  expect(layout.products.left).toBeLessThan(layout.purchase.left);
});

test('keeps the full member search focus outline inside the scrollable cart', async ({ page }) => {
  const search = page.getByRole('combobox', { name: 'Asignar socio' });
  await search.focus();
  await expect(search).toBeFocused();
  const outline = await search.evaluate(input => {
    const box = input.getBoundingClientRect();
    const viewport = input.closest('.cart-scrollable-body')!.getBoundingClientRect();
    const styles = getComputedStyle(input);
    const outset = parseFloat(styles.outlineWidth) + parseFloat(styles.outlineOffset);
    return { style: styles.outlineStyle, left: box.left - outset - viewport.left, right: viewport.right - box.right - outset };
  });
  expect(outline.style).not.toBe('none');
  expect(outline.left).toBeGreaterThanOrEqual(0);
  expect(outline.right).toBeGreaterThanOrEqual(0);
});

test('keeps current purchase quantity controls inline and pinned right on desktop and mobile', async ({ page }) => {
  await page.getByRole('button', { name: 'Seleccionar Agua', exact: true }).click();
  const controls = page.getByRole('button', { name: 'Aumentar Agua en carrito' });
  await expect(controls).toBeVisible();

  const measure = () => page.evaluate(() => {
    const row = document.querySelector('.current-purchase-card .cart-line-row') as HTMLElement;
    const box = (selector: string) => row.querySelector(selector)!.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    return {
      row: { top: rowBox.top, right: rowBox.right, height: rowBox.height },
      info: box('.cart-line-info'),
      total: box('.cart-line-total'),
      controls: box('.quantity-controls'),
      overflow: row.scrollWidth - row.clientWidth,
    };
  });

  const desktop = await measure();
  expect(desktop.controls.left).toBeGreaterThanOrEqual(desktop.info.right - 1);
  expect(desktop.controls.left).toBeGreaterThanOrEqual(desktop.total.left);
  expect(Math.abs(desktop.row.right - desktop.controls.right)).toBeLessThan(2);
  expect(desktop.controls.top).toBeLessThan(desktop.row.top + desktop.row.height / 2);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Ver compra actual' }).click();
  const mobile = await measure();
  expect(mobile.overflow).toBeLessThanOrEqual(0);
  expect(mobile.controls.top).toBeLessThan(mobile.row.top + mobile.row.height / 2);
  expect(mobile.controls.left).toBeGreaterThanOrEqual(mobile.info.right - 1);
});
