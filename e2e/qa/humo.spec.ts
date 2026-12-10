import { expect, test } from '@playwright/test';

import { ingresar, vigilarConsola } from './apoyo';

test('humo: el admin entra y ve el menú', async ({ page }) => {
  const errores = vigilarConsola(page);
  await ingresar(page, 'admin');
  await expect(page.getByRole('link', { name: 'Aprobaciones' })).toBeVisible();
  await page.goto('/articulos/lista');
  await expect(page.getByText('Filtro de aceite Toyota Hilux 2.4/2.8')).toBeVisible();
  expect(errores).toEqual([]);
});
