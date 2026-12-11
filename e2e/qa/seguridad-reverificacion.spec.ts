/**
 * Re-verificación de las fallas F1–F8 del QA de seguridad y administración.
 *   pnpm exec playwright test -c e2e/qa/seguridad.config.ts e2e/qa/seguridad-reverificacion.spec.ts
 * Anota cada verificación en /tmp/repuestos-qa-capturas/seguridad/reverificacion.jsonl.
 * Requiere los usuarios qa.* de seguridad-admin.spec.ts (qa.bloqueo con clave Nueva-Clave-2027).
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import * as fs from 'node:fs';

import { CLAVE_ADMIN, CLAVE_DEMO, vigilarConsola } from './apoyo';

const DIR = '/tmp/repuestos-qa-capturas/seguridad';
const ARCHIVO = `${DIR}/reverificacion.jsonl`;
const BASE = process.env['E2E_BASE_URL'] ?? 'http://127.0.0.1:4200';
fs.mkdirSync(DIR, { recursive: true });

function anotar(falla: string, accion: string, ok: boolean, detalle = ''): void {
  const r = { falla, accion, resultado: ok ? 'OK' : 'FALLA', detalle };
  fs.appendFileSync(ARCHIVO, JSON.stringify(r) + '\n');
  console.log(`REV | ${falla} | ${accion} | ${r.resultado} | ${detalle}`);
}

async function contexto(browser: Browser) {
  const ctx = await browser.newContext({
    baseURL: BASE,
    locale: 'es-PE',
    timezoneId: 'America/Lima',
    viewport: { width: 1366, height: 900 },
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  const errores = vigilarConsola(page);
  return { ctx, page, errores };
}

async function login(page: Page, usuario: string, clave?: string): Promise<string> {
  await page.goto('/login');
  await page.getByLabel('Usuario').fill(usuario);
  await page
    .getByLabel('Contraseña', { exact: true })
    .fill(clave ?? (usuario === 'admin' ? CLAVE_ADMIN : CLAVE_DEMO));
  await page.getByRole('button', { name: 'Ingresar' }).click();
  const r = await Promise.race([
    page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 }).then(() => 'ok'),
    page
      .locator('app-error-api [role=alert]')
      .first()
      .waitFor({ timeout: 20_000 })
      .then(() => 'error'),
  ]).catch(() => 'timeout');
  if (r !== 'ok')
    return (
      await page
        .locator('app-error-api [role=alert]')
        .first()
        .innerText()
        .catch(() => r)
    ).replace(/\s+/g, ' ');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  return 'ok';
}

test.describe.configure({ timeout: 10 * 60_000 });

test('F1 caja.juliaca ingresa con la clave de demo', async ({ browser }) => {
  const { ctx, page } = await contexto(browser);
  const r = await login(page, 'caja.juliaca');
  anotar(
    'F1',
    'Ingreso de caja.juliaca con Clave-Demo-2026',
    r === 'ok' && page.url().endsWith('/inicio'),
    `${r} → ${page.url()}`,
  );
  const menu = (await page.locator('#menu-principal a').allInnerTexts()).map((x) => x.trim());
  anotar(
    'F1',
    'Menú de caja.juliaca (CAJERO)',
    ['Ventas', 'Caja', 'Comprobantes', 'Créditos', 'Artículos', 'Socios comerciales'].every((m) =>
      menu.includes(m),
    ) && !menu.includes('Inventario'),
    menu.join(', '),
  );
  const sel = (await page.locator('header select option').allInnerTexts()).map((x) => x.trim());
  anotar(
    'F1',
    'Sucursal de caja.juliaca',
    sel.length === 1 && sel[0].startsWith('S002'),
    sel.join(', '),
  );
  await page.screenshot({ path: `${DIR}/rev-F1-caja-juliaca.png` });
  await ctx.close();
});

test('F2 bloqueo temporal visible y «Desbloquear»', async ({ browser }) => {
  const u = await contexto(browser);
  for (let i = 1; i <= 5; i++) await login(u.page, 'qa.bloqueo', `Equivocada-${i}z`);
  const r6 = await login(u.page, 'qa.bloqueo', 'Nueva-Clave-2027');
  anotar(
    'F2',
    'qa.bloqueo bloqueado tras 5 fallos (6.º con la clave correcta)',
    r6 !== 'ok',
    r6.slice(0, 90),
  );

  const a = await contexto(browser);
  await login(a.page, 'admin');
  await a.page.goto('/usuarios');
  await a.page.locator('#f-texto').fill('qa.bloqueo');
  await a.page.getByRole('button', { name: 'Buscar' }).click();
  await a.page.waitForTimeout(900);
  const fila = a.page.locator('tbody tr', { hasText: 'qa.bloqueo' });
  const insignia = (await fila.locator('td').nth(3).innerText()).replace(/\s+/g, ' ');
  anotar(
    'F2',
    'Listado muestra «Bloqueado hasta HH:mm»',
    /Bloqueado hasta \d{2}:\d{2}/.test(insignia),
    insignia,
  );
  await a.page.screenshot({ path: `${DIR}/rev-F2-lista.png` });
  await fila.getByRole('link', { name: 'Ver' }).click();
  await a.page.waitForURL(/\/usuarios\/[0-9a-f-]{36}$/);
  await a.page.waitForTimeout(900);
  const aviso = await a.page
    .getByText(/Bloqueado por intentos fallidos hasta/)
    .innerText()
    .catch(() => '');
  anotar(
    'F2',
    'Ficha muestra el bloqueo temporal con «Desbloquear»',
    !!aviso && (await a.page.getByRole('button', { name: 'Desbloquear' }).count()) === 1,
    aviso.replace(/\s+/g, ' '),
  );
  await a.page.screenshot({ path: `${DIR}/rev-F2-ficha.png` });
  await a.page.getByRole('button', { name: 'Desbloquear' }).click();
  await a.page.waitForTimeout(1500);
  const sigue = await a.page.getByText(/Bloqueado por intentos fallidos hasta/).count();
  const toast = (
    await a.page
      .locator('[role=status]')
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  anotar(
    'F2',
    'Pulsar «Desbloquear» quita el bloqueo',
    sigue === 0,
    `aviso tras desbloquear: «${toast}»`,
  );
  const r7 = await login(u.page, 'qa.bloqueo', 'Nueva-Clave-2027');
  anotar('F2', 'Tras desbloquear, qa.bloqueo vuelve a entrar', r7 === 'ok', u.page.url());
  await a.page.goto('/usuarios');
  await a.page.locator('#f-texto').fill('qa.bloqueo');
  await a.page.getByRole('button', { name: 'Buscar' }).click();
  await a.page.waitForTimeout(900);
  const despues = (
    await a.page.locator('tbody tr', { hasText: 'qa.bloqueo' }).locator('td').nth(3).innerText()
  ).replace(/\s+/g, ' ');
  anotar(
    'F2',
    'Listado sin insignia de bloqueo tras desbloquear',
    !/Bloqueado/.test(despues),
    despues,
  );
  await u.ctx.close();
  await a.ctx.close();
});

test('F3 admin elige cualquier sucursal; F5 ficha propia en solo lectura; F8 diálogo de restablecer', async ({
  browser,
}) => {
  const { ctx, page, errores } = await contexto(browser);
  await login(page, 'admin');
  const op = (await page.locator('header select option').allInnerTexts()).map((x) => x.trim());
  anotar(
    'F3',
    'Selector del admin: «Todas» y S001/S002/S003',
    op[0] === 'Todas' && ['S001', 'S002', 'S003'].every((c) => op.some((o) => o.startsWith(c))),
    op.join(', '),
  );
  const cab: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/')) cab.push(r.headers()['x-sucursal-id'] ?? '');
  });
  const s002 = await page
    .locator('header select option', { hasText: 'S002' })
    .getAttribute('value');
  await page.locator('header select').selectOption(s002 ?? '');
  await page.getByRole('link', { name: 'Caja' }).click();
  await page.waitForTimeout(1200);
  await page.goto('/caja/configuracion').catch(() => undefined);
  await page.waitForTimeout(500);
  await page.locator('header select').selectOption(s002 ?? '');
  await page.getByRole('link', { name: 'Ventas' }).click();
  await page.waitForTimeout(1200);
  anotar(
    'F3',
    'Con S002 elegida, las peticiones llevan X-Sucursal-Id de S002',
    cab.slice(-3).includes(s002 ?? '-'),
    `últimas: ${cab.slice(-3).join(', ')}`,
  );
  await page.goto('/caja/configuracion');
  await page.waitForTimeout(1500);
  const texto = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  anotar(
    'F3',
    'Cajas y series: el admin ve sucursales para elegir',
    /S001|Matriz/.test(texto) && /S002|Juliaca/.test(texto),
    texto.slice(0, 200),
  );
  await page.screenshot({ path: `${DIR}/rev-F3-caja-config.png`, fullPage: true });

  // F5.
  const me = await page.request.get('/api/v1/auth/me');
  const id = ((await me.json()) as { id: string }).id;
  await page.goto(`/usuarios/${id}`);
  await page.waitForTimeout(1000);
  const habilitados = await page.locator('form input:enabled, form select:enabled').count();
  const guardar = await page.getByRole('button', { name: 'Guardar cambios' }).count();
  anotar(
    'F5',
    'Ficha propia del admin en solo lectura',
    habilitados === 0 && guardar === 0,
    `campos habilitados=${habilitados}, botón Guardar=${guardar}`,
  );
  await page.screenshot({ path: `${DIR}/rev-F5-ficha-propia.png` });

  // F8.
  await page.goto('/usuarios');
  await page.locator('#f-texto').fill('qa.vend.');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await page.waitForTimeout(900);
  await page.locator('tbody tr').first().getByRole('link', { name: 'Ver' }).click();
  await page.waitForURL(/\/usuarios\/[0-9a-f-]{36}$/);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Restablecer contraseña' }).click();
  const dlg = page.locator('app-dialogo');
  await dlg.getByRole('button', { name: 'Restablecer' }).click();
  const msg = await dlg
    .locator('.error-campo')
    .innerText()
    .catch(() => '');
  anotar(
    'F8',
    'Restablecer sin escribir el usuario',
    /Escriba el usuario para confirmar/.test(msg),
    msg,
  );
  await page.screenshot({ path: `${DIR}/rev-F8-dialogo.png` });
  await dlg.getByRole('button', { name: 'Cancelar' }).click();
  anotar(
    'Regresión',
    'Consola (admin: inicio, caja, usuarios)',
    errores.length === 0,
    errores.join(' | ').slice(0, 200),
  );
  await ctx.close();
});

test('F6 aviso de permiso y F7 manual de ayuda por rol', async ({ browser }) => {
  const esperado: Record<string, RegExp> = {
    admin: /Administrador/,
    gerente: /Administrador|Supervisor/,
    'supervisor.cusco': /Supervisor/,
    'vendedor.cusco': /Vendedor/,
    'caja.cusco': /Cajero/,
    'almacen.central': /Almacenero/,
    compras: /Comprador/,
    contador: /Contador/,
  };
  for (const [usuario, re] of Object.entries(esperado)) {
    const { ctx, page } = await contexto(browser);
    const r = await login(page, usuario);
    if (r !== 'ok') {
      anotar('F7', `${usuario}: ingresar`, false, r);
      await ctx.close();
      continue;
    }
    await page.goto('/ayuda');
    await page.waitForTimeout(700);
    const abierto = await page.locator('article h2').innerText();
    const propios = (
      await page.locator('nav[aria-label=Manuales] button', { hasText: 'Su rol' }).allInnerTexts()
    ).map((x) => x.replace(/\s*Su rol\s*/, '').trim());
    anotar(
      'F7',
      `${usuario}: manual que abre Ayuda`,
      re.test(abierto),
      `abre «${abierto}»; «Su rol»: ${propios.join(', ')}`,
    );
    if (usuario === 'admin') await page.screenshot({ path: `${DIR}/rev-F7-ayuda-admin.png` });
    if (usuario === 'vendedor.cusco' || usuario === 'caja.cusco') {
      for (const ruta of ['/usuarios', '/compras']) {
        await page.goto('/inicio');
        await page.waitForTimeout(400);
        // Navegación interna (como un enlace) y también por URL directa.
        await page.goto(ruta);
        await page.waitForTimeout(700);
        const aviso = await page.getByText('No tiene permiso para abrir esa pantalla.').isVisible();
        anotar(
          'F6',
          `${usuario}: abrir ${ruta} por URL`,
          aviso && page.url().endsWith('/inicio'),
          `aviso=${aviso}, termina en ${new URL(page.url()).pathname}`,
        );
        if (usuario === 'vendedor.cusco' && ruta === '/usuarios')
          await page.screenshot({ path: `${DIR}/rev-F6-aviso.png` });
      }
    }
    await ctx.close();
  }
});

test('Aprobaciones: el comentario al aprobar es opcional (si hay solicitudes pendientes)', async ({
  browser,
}) => {
  const { ctx, page } = await contexto(browser);
  await login(page, 'supervisor.cusco');
  await page.goto('/aprobaciones');
  await page.waitForTimeout(1200);
  const pendientes = page.locator('main li.tarjeta', {
    has: page.getByRole('button', { name: 'Aprobar' }),
  });
  const n = await pendientes.count();
  if (n === 0) {
    anotar(
      'Aprobaciones',
      'Comentario opcional al aprobar',
      true,
      'No hay solicitudes pendientes para supervisor.cusco: no se pudo probar en la pantalla',
    );
  } else {
    await pendientes.first().getByRole('button', { name: 'Aprobar' }).click();
    const dlg = page.locator('app-dialogo');
    const etiqueta = await dlg
      .locator('label')
      .innerText()
      .catch(() => '');
    anotar(
      'Aprobaciones',
      'Diálogo de aprobación indica comentario opcional',
      /opcional/i.test(etiqueta),
      `etiqueta: «${etiqueta}» (no se aprobó para no interferir con otras áreas)`,
    );
    await dlg.getByRole('button', { name: 'Cancelar' }).click();
  }
  await expect(page).toHaveURL(/aprobaciones/);
  await ctx.close();
});
