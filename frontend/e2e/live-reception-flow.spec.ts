import { expect, test, type Page } from '@playwright/test';

// Live end-to-end flow against the real API (not demo mode). Run against a disposable database seeded with
// `api/seed_dev.py` (admin@evogym.com / Admin1234!, "Recepcionista Centro" PIN 123456, one open shift).
// A browser the API has never seen needs the second step: enable the Admin's authenticator in that database and
// pass its current six-digit code.
//   PLAYWRIGHT_LIVE=1 PLAYWRIGHT_ADMIN_CODE=<code> PLAYWRIGHT_TEST_BASE_URL=http://localhost:<port> \
//     npx playwright test e2e/live-reception-flow.spec.ts
test.skip(!process.env.PLAYWRIGHT_LIVE, 'Live API flow: set PLAYWRIGHT_LIVE=1 with a seeded disposable backend.');
// One browser for the whole file: the second test relies on the authorization the first one leaves behind.
test.describe.configure({ mode: 'serial' });

let page: Page;
test.beforeAll(async ({ browser }) => { page = await browser.newPage(); });
test.afterAll(async () => { await page.close(); });

async function signInAdmin() {
  await page.getByLabel(/usuario admin/i).fill('admin@evogym.com');
  await page.getByLabel(/contraseña/i).fill('Admin1234!');
  await page.getByRole('button', { name: /iniciar sesión admin/i }).click();
}

async function enterReception() {
  await page.getByRole('button', { name: /^Recepcionista Centro/ }).click();
  await page.getByLabel(/pin/i).first().fill('123456');
  await expect(page.getByRole('heading', { name: 'Productos disponibles' })).toBeVisible({ timeout: 15000 });
}

test('the admin turns this computer into the reception of the branch', async () => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Recepcionista Centro/ })).toHaveCount(0);
  await signInAdmin();
  await page.getByLabel(/código de verificación/i).fill(process.env.PLAYWRIGHT_ADMIN_CODE ?? '');
  await page.getByRole('button', { name: /verificar y entrar/i }).click();
  await page.getByRole('link', { name: /^Personal/ }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: /usar esta computadora como recepción/i }).click();
  await expect(page.getByText(/Toca tu nombre e ingresa tu PIN/)).toBeVisible({ timeout: 15000 });
  // The Admin session ended here: a reload still offers only the employees.
  await page.reload();
  await expect(page.getByRole('button', { name: /^Recepcionista Centro/ })).toBeVisible({ timeout: 15000 });
});

async function sellWater(method: 'Efectivo' | 'Tarjeta') {
  await page.getByRole('button', { name: 'Seleccionar Agua Natural 1L' }).click();
  await page.getByRole('button', { name: 'Revisar cobro' }).click();
  await page.getByRole('radio', { name: method }).click();
  await page.getByRole('button', { name: method === 'Efectivo' ? 'Realizar cobro' : 'Cobrar con Tarjeta' }).click();
  // Card sales run against the in-memory Point terminal mock of the development API.
  await expect(page.getByText(method === 'Efectivo' ? 'Compra registrada.' : 'Compra con tarjeta registrada.'))
    .toBeVisible({ timeout: 30000 });
}

test('reception sells with cash and card, then the admin sees both in the shift', async () => {
  await enterReception();
  await sellWater('Efectivo');
  await sellWater('Tarjeta');

  await page.getByRole('link', { name: /^Turno/ }).click();
  const payments = page.getByRole('region', { name: 'Actividad del turno' });
  await expect(payments.getByRole('row').filter({ hasText: 'Agua Natural 1L' })).toHaveCount(2, { timeout: 15000 });
  await expect(payments.getByRole('cell', { name: 'Efectivo' })).not.toHaveCount(0);
  await expect(payments.getByRole('cell', { name: 'Tarjeta' })).not.toHaveCount(0);

  // Admin view of the same register: this screen used to fail with "The request failed (404)".
  await page.getByRole('button', { name: /cambiar perfil/i }).click();
  await page.getByRole('button', { name: 'Entrar como Admin' }).click();
  await signInAdmin();
  await page.getByRole('link', { name: /^Turno/ }).click();
  await expect(page.getByRole('heading', { name: /^Turno: / })).toBeVisible({ timeout: 15000 });
  await expect(page.getByText(/The request failed/)).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Actividad del turno' }).getByRole('row').filter({ hasText: 'Agua Natural 1L' }))
    .toHaveCount(2);

  // Leaving the Admin area on a reception computer goes back to the employees.
  await page.getByRole('button', { name: /cerrar sesión/i }).click();
  await expect(page.getByRole('button', { name: /^Recepcionista Centro/ })).toBeVisible({ timeout: 15000 });
});

test('reception closes the shift with a cash difference and opens the next one', async () => {
  await enterReception();
  await page.getByRole('link', { name: /^Turno/ }).click();
  await page.getByRole('button', { name: 'Cerrar turno' }).click();
  await page.getByLabel('Forma de conteo').selectOption('manual');
  await page.getByLabel('Efectivo contado (MXN)').fill('1');
  // A difference against expected cash requires a comment (business rule).
  await page.locator('#shift-closing-notes').fill('Prueba e2e: faltante en caja.');
  await page.getByRole('button', { name: 'Revisar cierre' }).click();
  await page.getByRole('button', { name: 'Confirmar cierre' }).click();
  await expect(page.getByText('Cierre registrado.')).toBeVisible({ timeout: 15000 });

  await page.getByRole('button', { name: /^Abrir turno$/i }).first().click();
  // Opening fund matches the $1.00 counted at close, so no difference comment is needed.
  await page.getByRole('textbox', { name: /^Moneda \$1\.00 · cantidad/ }).fill('1');
  await page.getByRole('button', { name: 'Continuar a Inventario →' }).click();
  for (const input of await page.getByLabel(/^Stock físico de /).all()) await input.fill('0');
  for (const reason of await page.getByLabel(/^Motivo de diferencia para /).all()) await reason.selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Continuar a Resumen →' }).click();
  const notes = page.getByLabel(/observaciones|comentario/i);
  if (await notes.count()) await notes.first().fill('Prueba e2e: fondo distinto al cierre.');
  await page.getByRole('button', { name: 'Confirmar e Iniciar Turno' }).click();
  await expect(page.getByText('Turno abierto exitosamente.')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('#shift-close-trigger')).toBeVisible();
});
