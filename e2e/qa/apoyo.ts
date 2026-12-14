import { expect, type Page } from '@playwright/test';

/** Usuarios de la demo (todos con la misma clave; admin con la suya). */
export const CLAVE_DEMO = 'Clave-Demo-2026';
export const CLAVE_ADMIN = 'Repuestos-Demo-2026';

export async function ingresar(
  page: Page,
  usuario: string,
  clave = usuario === 'admin' ? CLAVE_ADMIN : CLAVE_DEMO,
) {
  await page.goto('/login');
  await page.getByLabel('Usuario').fill(usuario);
  await page.getByLabel('Contraseña', { exact: true }).fill(clave);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await expect(page).toHaveURL(/\/inicio$/);
}

/** Errores de JavaScript o de consola de la página (salvo el 401 esperado sin sesión). */
export function vigilarConsola(page: Page): string[] {
  const errores: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('401')) errores.push(m.text());
  });
  page.on('pageerror', (e) => errores.push(e.message));
  return errores;
}
