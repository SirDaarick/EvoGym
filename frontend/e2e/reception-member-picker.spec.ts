import { expect, test } from '@playwright/test';

test('searches and selects a customer in the return modal without closing it on Escape', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('evogym:demo-mode', 'true'));
  await page.goto('/reception/home');
  await page.getByRole('button', { name: 'Devoluciones' }).click();
  const dialog = page.getByRole('dialog');
  const search = dialog.getByRole('combobox', { name: 'Buscar cliente' });
  await search.fill('Carlos');
  await expect(dialog.getByRole('option', { name: /Carlos Rivera/ })).toBeVisible();
  await search.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('listbox')).toHaveCount(0);
  await search.press('ArrowDown');
  await expect(dialog.getByRole('option', { name: /Carlos Rivera/ })).toBeVisible();
  await search.press('Enter');
  await expect(search).toHaveValue('Carlos Rivera');
  await expect(search).toBeDisabled();
});
