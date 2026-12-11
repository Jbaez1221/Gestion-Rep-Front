import { test } from '@playwright/test';
import { ingresar } from './apoyo';

/** Verificaciones puntuales de QA de créditos (re-chequeo de casos dudosos). */
test('caja.cusco: menú Créditos y recarga de /creditos/cobrar', async ({ page }) => {
  await ingresar(page, 'caja.cusco');
  await page.getByRole('link', { name: 'Créditos' }).click();
  await page.waitForTimeout(2000);
  console.log(
    'MENU URL',
    page.url(),
    await page
      .locator('main')
      .innerText()
      .then((t) => t.slice(0, 200)),
  );
  await page.screenshot({
    path: '/tmp/repuestos-qa-capturas/creditos/18-caja-menu-creditos.png',
    fullPage: true,
  });
  await page.goto('/creditos/cobrar');
  await page.waitForTimeout(2000);
  console.log('GOTO COBRAR', page.url());
  await page.goto('/creditos/cuenta/0eb7e883-0c5d-4147-bee5-c7954ff0f8f1');
  await page.waitForTimeout(2000);
  console.log('GOTO CUENTA', page.url());
});
