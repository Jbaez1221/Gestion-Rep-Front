/**
 * QA de SOCIOS COMERCIALES Y COMPRAS (incluye detracción, percepción, crédito fiscal, registro 8.1 y SIRE)
 * contra el entorno de demo. Correr desde el repo front:
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/socios-compras.spec.ts
 * Capturas en /tmp/repuestos-qa-capturas/compras/. Los datos creados se guardan en datos.json de esa
 * carpeta para que las pruebas siguientes los usen y para el reporte.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import * as fs from 'node:fs';

import { CLAVE_ADMIN, CLAVE_DEMO } from './apoyo';

const DIR = '/tmp/repuestos-qa-capturas/compras';
const DATOS = `${DIR}/datos.json`;
fs.mkdirSync(DIR, { recursive: true });

// ---------- apoyo ----------

type Datos = Record<string, unknown>;
function leerDatos(): Datos {
  try {
    return JSON.parse(fs.readFileSync(DATOS, 'utf8')) as Datos;
  } catch {
    return {};
  }
}
function guardarDato(clave: string, valor: unknown): void {
  const d = leerDatos();
  d[clave] = valor;
  fs.writeFileSync(DATOS, JSON.stringify(d, null, 2));
}
function dato<T = string>(clave: string): T {
  const v = leerDatos()[clave];
  if (v === undefined)
    throw new Error(`Falta el dato ${clave}: corra antes la prueba que lo crea.`);
  return v as T;
}

/** Resultados de cada caso para el reporte (se acumulan en casos.jsonl). */
function caso(
  pantalla: string,
  accion: string,
  resultado: 'OK' | 'FALLA' | 'OBSERVACIÓN',
  detalle: string,
) {
  fs.appendFileSync(
    `${DIR}/casos.jsonl`,
    JSON.stringify({ pantalla, accion, resultado, detalle, t: new Date().toISOString() }) + '\n',
  );
}

/** RUC válido (módulo 11) con el prefijo dado. */
export function ruc(prefijo: '10' | '15' | '17' | '20' = '20'): string {
  const cuerpo = prefijo + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = cuerpo.split('').reduce((s, d, i) => s + Number(d) * pesos[i], 0);
  const dv = (11 - (suma % 11)) % 10;
  return cuerpo + dv;
}
/** RUC con el dígito verificador equivocado. */
function rucInvalido(): string {
  const r = ruc('20');
  return r.slice(0, 10) + ((Number(r[10]) + 1) % 10);
}
function dni(): string {
  return String(40000000 + Math.floor(Math.random() * 39999999));
}
const sufijo = () => String(Date.now()).slice(-5);

interface Sesion {
  ctx: BrowserContext;
  page: Page;
  errores: string[];
}

/** Ingresa con reintento: el backend limita a 10 logins por minuto y por red (429). */
async function entrar(browser: Browser, usuario: string): Promise<Sesion> {
  const ctx = await browser.newContext({
    acceptDownloads: true,
    viewport: { width: 1440, height: 1000 },
  });
  const page = await ctx.newPage();
  const errores: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401|429|status of 4\d\d|status of 202/.test(m.text())) {
      errores.push(`[${usuario}] ${page.url()} ${m.text()}`);
    }
  });
  page.on('pageerror', (e) => errores.push(`[${usuario}] ${page.url()} pageerror ${e.message}`));
  const clave = usuario === 'admin' ? CLAVE_ADMIN : CLAVE_DEMO;
  for (let intento = 0; intento < 6; intento++) {
    await page.goto('/login');
    await page.getByLabel('Usuario').fill(usuario);
    await page.getByLabel('Contraseña', { exact: true }).fill(clave);
    await page.getByRole('button', { name: 'Ingresar' }).click();
    const ok = await page
      .waitForURL(/\/inicio$/, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (ok) return { ctx, page, errores };
    await page.waitForTimeout(62_000);
  }
  throw new Error(`No se pudo ingresar como ${usuario}`);
}

/** Texto del elemento si existe (innerText espera indefinidamente si no está). */
async function textoSi(l: import('@playwright/test').Locator): Promise<string> {
  return (await l.count())
    ? await l
        .first()
        .innerText({ timeout: 5000 })
        .catch(() => '')
    : '';
}

async function foto(page: Page, nombre: string) {
  await page.screenshot({ path: `${DIR}/${nombre}.png`, fullPage: true });
}

/** Mensaje de error de la API mostrado por app-error-api (o null). */
async function errorApi(page: Page): Promise<string | null> {
  const e = page.locator('app-error-api [role="alert"]').first();
  if ((await e.count()) === 0) return null;
  return (await e.innerText()).replace(/\s+/g, ' ').trim() || null;
}

/** Último aviso (toast) de éxito o error. */
async function aviso(page: Page): Promise<string> {
  const t = page.locator('app-notificaciones').last();
  return (await t.innerText().catch(() => '')).trim();
}

/** Pulsa Buscar y espera la respuesta de la API (evita leer la tabla anterior). */
async function buscar(page: Page, ruta: RegExp, boton = 'Buscar') {
  await Promise.all([
    page.waitForResponse((r) => ruta.test(r.url()) && r.request().method() === 'GET'),
    page.getByRole('button', { name: boton, exact: true }).click(),
  ]);
  await page.waitForTimeout(300);
}

async function elegirProveedor(page: Page, texto: string, etiqueta = 'Proveedor') {
  const campo = page.getByLabel(etiqueta, { exact: true });
  await campo.fill(texto);
  const lista = page.getByRole('listbox', { name: 'Proveedores encontrados' });
  await expect(lista).toBeVisible({ timeout: 10_000 });
  await lista.getByRole('option').first().click();
}

async function agregarArticulo(page: Page, texto: string) {
  const campo = page.getByLabel('Agregar artículo');
  await campo.fill(texto);
  await page.waitForTimeout(700);
  const boton = page
    .locator('app-buscador-articulo ul button, app-buscador-articulo [role="option"]')
    .first();
  await expect(boton).toBeVisible({ timeout: 10_000 });
  await boton.click();
}

// ---------- exploración ----------

test('00 exploración: pantallas de socios y compras como comprador', async ({ browser }) => {
  const s = await entrar(browser, 'compras');
  const p = s.page;
  for (const [ruta, nombre] of [
    ['/socios', 'socios-lista'],
    ['/socios/nuevo', 'socio-nuevo'],
    ['/socios/importar', 'socios-importar'],
    ['/compras/lista', 'compras-lista'],
    ['/compras/ordenes', 'ordenes-lista'],
    ['/compras/orden/nueva', 'orden-nueva'],
    ['/compras/sugerencia', 'sugerencia'],
    ['/compras/recepciones', 'recepciones-lista'],
    ['/compras/recepcion/nueva', 'recepcion-nueva'],
    ['/compras/tipo-cambio', 'tipo-cambio'],
    ['/compras/sire', 'sire'],
    ['/compras/registrar', 'compra-registrar'],
  ]) {
    await p.goto(ruta);
    await p.waitForLoadState('networkidle');
    await foto(p, `00-${nombre}`);
  }
  fs.writeFileSync(`${DIR}/00-errores.txt`, s.errores.join('\n'));
  await s.ctx.close();
});

// ---------- 1. Socios ----------

test('10 socios: listado y filtros', async ({ browser }) => {
  const s = await entrar(browser, 'compras');
  const p = s.page;
  await p.goto('/socios');
  const filas = p.locator('table.tabla tbody tr');
  await expect(filas.first()).toBeVisible();
  const total = await filas.count();
  await p.getByLabel('Tipo').selectOption('PROVEEDOR');
  await buscar(p, /\/api\/v1\/socios\?/);
  const prov = await filas.count();
  const sinInsignia = await filas
    .filter({ hasNot: p.getByText('Proveedor', { exact: true }) })
    .count();
  caso(
    'Socios › lista',
    'Filtro Tipo = Proveedores',
    sinInsignia === 0 && prov > 0 ? 'OK' : 'FALLA',
    `${prov} filas, ${sinInsignia} sin insignia Proveedor (total ${total})`,
  );
  await p.getByLabel('Tipo').selectOption('CLIENTE');
  await buscar(p, /\/api\/v1\/socios\?/);
  const cli = await filas.count();
  caso('Socios › lista', 'Filtro Tipo = Clientes', cli > 0 ? 'OK' : 'FALLA', `${cli} filas`);
  await p.getByLabel('Tipo').selectOption('');
  await p.getByLabel('Buscar', { exact: true }).fill('toyota');
  await buscar(p, /\/api\/v1\/socios\?/);
  const t = await filas.allInnerTexts();
  caso(
    'Socios › lista',
    'Buscar por nombre (minúsculas "toyota")',
    t.length >= 1 && t.every((x) => /TOYOTA/i.test(x)) ? 'OK' : 'FALLA',
    t.join(' | ').slice(0, 200),
  );
  await p.getByLabel('Buscar', { exact: true }).fill('20158813999');
  await buscar(p, /\/api\/v1\/socios\?/);
  const t2 = await filas.allInnerTexts();
  caso(
    'Socios › lista',
    'Buscar por RUC completo',
    t2.length === 1 && t2[0].includes('TOYOTA') ? 'OK' : 'FALLA',
    t2.join(' | ').slice(0, 200),
  );
  await p.getByLabel('Buscar', { exact: true }).fill('2015881');
  await buscar(p, /\/api\/v1\/socios\?/);
  const t3 = await filas.allInnerTexts();
  caso(
    'Socios › lista',
    'Buscar por RUC parcial (7 dígitos)',
    t3.some((x) => x.includes('TOYOTA')) ? 'OK' : 'OBSERVACIÓN',
    t3.join(' | ').slice(0, 200),
  );
  await p.getByLabel('Buscar', { exact: true }).fill('');
  await p.getByLabel('Estado').selectOption('inactivos');
  await buscar(p, /\/api\/v1\/socios\?/);
  caso(
    'Socios › lista',
    'Filtro Estado = Inactivos',
    'OK',
    (await filas.allInnerTexts()).join(' | ').slice(0, 200),
  );
  await foto(p, '10-socios-inactivos');
  await p.getByLabel('Estado').selectOption('todos');
  await buscar(p, /\/api\/v1\/socios\?/);
  caso(
    'Socios › lista',
    'Filtro Estado = Todos + paginador',
    'OK',
    `${await filas.count()} filas; ${await p.locator('app-paginador').innerText()}`,
  );
  caso(
    'Socios › lista',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();
});

test('11 socios: alta de proveedor con RUC (validaciones, consulta, datos de proveedor, detracciones)', async ({
  browser,
}) => {
  const s = await entrar(browser, 'compras');
  const p = s.page;
  await p.goto('/socios/nuevo');
  // Dígito verificador inválido
  const malo = rucInvalido();
  await p.getByLabel('Número').fill(malo);
  await p.getByRole('button', { name: 'Consultar' }).click();
  await p.waitForTimeout(1500);
  const e1 = await errorApi(p);
  const info1 = await p.locator('[role="status"]').allInnerTexts();
  caso(
    'Socios › nuevo',
    `Consultar RUC con dígito verificador inválido (${malo})`,
    e1 ? 'OK' : 'FALLA',
    e1 ?? `sin error; status: ${info1.join(' | ')}`,
  );
  await foto(p, '11-ruc-invalido-consulta');
  // Prefijo inválido
  await p.getByLabel('Número').fill('30123456786');
  await p.getByRole('button', { name: 'Consultar' }).click();
  await p.waitForTimeout(1500);
  const e1b = await errorApi(p);
  caso(
    'Socios › nuevo',
    'Consultar RUC con prefijo 30 (inválido)',
    e1b ? 'OK' : 'FALLA',
    e1b ?? 'sin error',
  );
  // Registrar con RUC inválido
  await p.getByLabel('Número').fill(malo);
  await p.getByLabel('Razón social o nombre completo').fill('PRUEBA RUC INVÁLIDO S.A.C.');
  await p.getByLabel('Dirección 1', { exact: true }).fill('AV. SOL 100, CUSCO');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(1500);
  const e2 = await errorApi(p);
  caso(
    'Socios › nuevo',
    'Registrar socio con RUC de DV inválido',
    e2 && p.url().endsWith('/nuevo') ? 'OK' : 'FALLA',
    e2 ?? `url ${p.url()}`,
  );

  // RUC válido: consulta (proveedor manual) y alta completa
  const r = ruc('20');
  await p.getByLabel('Número').fill(r);
  await p.getByRole('button', { name: 'Consultar' }).click();
  await p.waitForTimeout(1500);
  const info = (await p.locator('form [role="status"]').allInnerTexts()).join(' | ');
  caso(
    'Socios › nuevo',
    'Consultar RUC válido (proveedor de consulta "manual")',
    info ? 'OK' : 'OBSERVACIÓN',
    `Respuesta mostrada: "${info}" ${(await errorApi(p)) ?? ''}`,
  );
  await foto(p, '11-ruc-consulta-manual');
  const nombre = `REPUESTOS DIESEL ANDAHUAYLAS S.A.C.`;
  await p.getByLabel('Razón social o nombre completo').fill(nombre);
  await p.getByLabel('Nombre comercial').fill(`DIESEL ANDAHUAYLAS ${sufijo()}`);
  await p.getByLabel('Correo', { exact: true }).fill('ventas@dieselandahuaylas.pe');
  await p.getByLabel('Teléfono', { exact: true }).fill('083 421567');
  await p.getByLabel('Días de crédito').first().fill('30');
  await p.getByLabel('Moneda habitual').selectOption('PEN');
  await p.getByLabel('Entrega (días)').fill('3');
  await p.getByLabel('Sujeto a detracción').check();
  await p.getByLabel('Dirección 1', { exact: true }).fill('AV. PERÚ 345, ANDAHUAYLAS');
  await p.getByLabel('Ubigeo de la dirección 1').fill('030201');
  await p.getByRole('button', { name: '+ Dirección' }).click();
  await p.getByLabel('Tipo de dirección 2').selectOption('ALMACEN');
  await p.getByLabel('Dirección 2', { exact: true }).fill('JR. LOS ANDES 120, ANDAHUAYLAS');
  await p.getByLabel('Ubigeo de la dirección 2').fill('3020');
  await p.getByRole('button', { name: '+ Contacto' }).click();
  await p.getByLabel('Nombre del contacto 1').fill('Rocío Palomino Huamán');
  await p.getByLabel('Área del contacto 1').fill('Ventas');
  await p.getByLabel('Correo del contacto 1').fill('rpalomino@dieselandahuaylas.pe');
  await p.getByLabel('Teléfono del contacto 1').fill('966 123 456');
  await p.getByRole('button', { name: '+ Cuenta' }).click();
  await p.getByLabel('Tipo de cuenta 1').selectOption('DETRACCIONES');
  const banco = await p.getByLabel('Banco de la cuenta 1').inputValue();
  caso(
    'Socios › nuevo',
    'Cuenta tipo Detracciones completa el banco',
    banco === 'BANCO DE LA NACION' ? 'OK' : 'FALLA',
    `banco="${banco}"`,
  );
  await p.getByLabel('Número de la cuenta 1').fill('00-321-456789');
  await p.getByRole('button', { name: '+ Cuenta' }).click();
  await p.getByLabel('Banco de la cuenta 2').fill('BCP');
  await p.getByLabel('Número de la cuenta 2').fill('285-1234567-0-55');
  await p.getByLabel('CCI de la cuenta 2').fill('00228500123456705512');
  await p.getByLabel('Observaciones').fill('Proveedor de repuestos diésel, alta QA');
  // ubigeo inválido (4 dígitos) debe impedir guardar
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(1000);
  const sigueNuevo = p.url().endsWith('/nuevo');
  caso(
    'Socios › nuevo',
    'Ubigeo de 4 dígitos bloquea el registro',
    sigueNuevo ? 'OK' : 'FALLA',
    sigueNuevo
      ? `no se envía; mensaje visible: ${(await p.locator('.error-campo').allInnerTexts()).join(' | ') || '(ningún mensaje junto al campo)'}`
      : 'se registró',
  );
  await foto(p, '11-ubigeo-invalido');
  await p.getByLabel('Ubigeo de la dirección 2').fill('030201');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForURL(/\/socios\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const id = p.url().split('/').pop();
  caso(
    'Socios › nuevo',
    'Registrar proveedor RUC con datos completos',
    'OK',
    `${r} ${nombre} → ${p.url()} · ${await aviso(p)}`,
  );
  guardarDato('provDetraccion', { id, ruc: r, nombre });
  await p.waitForTimeout(800);
  await foto(p, '11-proveedor-creado-comprador');
  const textoFicha = await p.locator('main').innerText();
  caso(
    'Socios › ficha',
    'Comprador (sin socios.datos-personales:read) ve aviso de datos personales ocultos',
    /datos personales: necesita permiso/.test(textoFicha) ? 'OK' : 'FALLA',
    '',
  );
  caso(
    'Socios › ficha',
    'Aviso "sujeto a detracción sin cuenta del Banco de la Nación" tras registrar con cuenta',
    /no tiene registrada su cuenta del Banco de la Naci/.test(textoFicha) ? 'FALLA' : 'OK',
    textoFicha.match(/Está sujeto[^\n]*/)?.[0] ?? '',
  );
  const estadoDis = await p.getByLabel('Activo', { exact: true }).isDisabled();
  caso(
    'Socios › ficha',
    'Comprador sin socios:bloquear: estado deshabilitado y sin botón',
    estadoDis && (await p.getByRole('button', { name: 'Guardar estado' }).count()) === 0
      ? 'OK'
      : 'FALLA',
    '',
  );
  // Actualizar SUNAT
  await p.getByRole('button', { name: 'Actualizar desde SUNAT' }).click();
  await p.waitForTimeout(2000);
  caso(
    'Socios › ficha',
    'Actualizar desde SUNAT (consulta manual)',
    'OBSERVACIÓN',
    `${(await errorApi(p)) ?? ''} ${await aviso(p)}`.trim(),
  );
  await foto(p, '11-actualizar-sunat');
  // Edición
  await p.getByLabel('Días de crédito').first().fill('45');
  await p
    .getByLabel('Observaciones')
    .fill('Proveedor de repuestos diésel, crédito ampliado a 45 días');
  await p.getByRole('button', { name: 'Guardar cambios' }).click();
  await p.waitForTimeout(1500);
  const avEd = await aviso(p);
  caso(
    'Socios › ficha',
    'Editar días de crédito y observaciones (Guardar cambios)',
    /actualizado/.test(avEd) ? 'OK' : 'FALLA',
    avEd || ((await errorApi(p)) ?? ''),
  );
  // Documento repetido: Consultar y registrar de nuevo
  await p.goto('/socios/nuevo');
  await p.getByLabel('Número').fill(r);
  await p.getByRole('button', { name: 'Consultar' }).click();
  await p.waitForTimeout(1500);
  const ya = await p.getByText('Ya está registrado como').isVisible();
  caso(
    'Socios › nuevo',
    'Consultar un RUC ya registrado',
    ya ? 'OK' : 'FALLA',
    ya ? 'muestra "Ya está registrado como … Abrir su ficha"' : '',
  );
  await p.getByLabel('Razón social o nombre completo').fill('DUPLICADO S.A.C.');
  await p.getByLabel('Dirección 1', { exact: true }).fill('AV. X 1');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(1500);
  const dup = await errorApi(p);
  caso(
    'Socios › nuevo',
    'Registrar RUC repetido',
    dup && /Ya existe/.test(dup) ? 'OK' : 'FALLA',
    dup ?? 'sin error',
  );
  await foto(p, '11-ruc-repetido');
  caso(
    'Socios › nuevo/ficha',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();

  // Con el auditor (tiene socios.datos-personales:read): ¿se guardaron correo, contacto y cuentas?
  const a = await entrar(browser, 'auditor');
  await a.page.goto(`/socios/${id}`);
  await a.page.waitForLoadState('networkidle');
  await foto(a.page, '11-proveedor-visto-por-auditor');
  const correo = await a.page.getByLabel('Correo', { exact: true }).inputValue();
  const cuentas = await a.page.locator('[id^="so-kn-"]').count();
  const contactos = await a.page.locator('[id^="so-cn-"]').count();
  caso(
    'Socios › nuevo',
    'Correo/teléfono/contactos/cuentas ingresados por el comprador al crear',
    correo && cuentas === 2 && contactos === 1 ? 'OK' : 'FALLA',
    `El comprador los escribió en el formulario de alta y se guardó sin aviso, pero el auditor ve correo="${correo}", ${contactos} contacto(s), ${cuentas} cuenta(s)`,
  );
  const textoA = await a.page.locator('main').innerText();
  caso(
    'Socios › ficha',
    'Aviso de detracción sin cuenta (visto por auditor)',
    'OBSERVACIÓN',
    textoA.match(/Está sujeto[^\n]*/)?.[0] ?? 'sin aviso',
  );
  const formDis = await a.page.getByLabel('Razón social o nombre completo').isDisabled();
  caso(
    'Socios › ficha',
    'Auditor: ficha en solo lectura y sin botones',
    formDis && (await a.page.getByRole('button', { name: /Guardar|Actualizar/ }).count()) === 0
      ? 'OK'
      : 'FALLA',
    '',
  );
  caso(
    'Socios › ficha (auditor)',
    'Consola sin errores',
    a.errores.length ? 'FALLA' : 'OK',
    a.errores.join(' | '),
  );
  await a.ctx.close();
});

test('12 socios: cliente con DNI y RUC 10, datos de cliente', async ({ browser }) => {
  const s = await entrar(browser, 'vendedor.cusco');
  const p = s.page;
  await p.goto('/socios/nuevo');
  await p.getByLabel('Tipo (catálogo 06)').selectOption('DNI');
  await p.getByLabel('Número').fill('4512345');
  await p.getByRole('button', { name: 'Consultar' }).click();
  await p.waitForTimeout(1500);
  const e1 = await errorApi(p);
  caso('Socios › nuevo', 'Consultar DNI de 7 dígitos', e1 ? 'OK' : 'FALLA', e1 ?? 'sin error');
  await p.getByLabel('Número').fill('4512345A');
  await p.getByRole('button', { name: 'Consultar' }).click();
  await p.waitForTimeout(1500);
  const e1b = await errorApi(p);
  caso('Socios › nuevo', 'Consultar DNI con letra', e1b ? 'OK' : 'FALLA', e1b ?? 'sin error');
  const d = dni();
  await p.getByLabel('Número').fill(d);
  await p.getByRole('button', { name: 'Consultar' }).click();
  await p.waitForTimeout(1500);
  const info = (await p.locator('form [role="status"]').allInnerTexts()).join(' | ');
  caso(
    'Socios › nuevo',
    'Consultar DNI válido (consulta manual)',
    'OK',
    info || ((await errorApi(p)) ?? ''),
  );
  await p.getByLabel('Razón social o nombre completo').fill('CCAHUANA QUISPE, WILBER ANTONIO');
  await p.getByLabel('Proveedor').uncheck();
  await p.getByLabel('Cliente', { exact: true }).check();
  await p.getByLabel('Días de crédito').fill('15');
  await p.getByLabel('Límite de crédito (S/)').fill('2500');
  await p.getByLabel('Teléfono', { exact: true }).fill('984 556 677');
  await p.getByLabel('Dirección 1', { exact: true }).fill('APV. LOS NOGALES B-12, SAN SEBASTIÁN');
  await p.getByLabel('Ubigeo de la dirección 1').fill('080106');
  const listaPrecios = await p.getByText(/lista de precios/i).count();
  caso(
    'Socios › nuevo',
    'Datos de cliente: lista de precios en la ficha',
    listaPrecios ? 'OK' : 'OBSERVACIÓN',
    listaPrecios
      ? ''
      : 'La ficha del socio no tiene campo de lista de precios (se asigna en Ventas › Listas de precios).',
  );
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForURL(/\/socios\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  caso(
    'Socios › nuevo',
    'Registrar cliente con DNI, días 15 y límite S/ 2,500 (vendedor.cusco)',
    'OK',
    `${d} → ${p.url()}`,
  );
  guardarDato('clienteDni', {
    id: p.url().split('/').pop(),
    dni: d,
    nombre: 'CCAHUANA QUISPE, WILBER ANTONIO',
  });
  await p.waitForTimeout(500);
  const lim = await p.getByLabel('Límite de crédito (S/)').inputValue();
  const dias = await p.getByLabel('Días de crédito').inputValue();
  caso(
    'Socios › ficha',
    'Días y límite de crédito del cliente persistidos',
    lim === '2500' && dias === '15' ? 'OK' : 'FALLA',
    `límite=${lim} días=${dias}`,
  );
  await foto(p, '12-cliente-dni');
  // Ni cliente ni proveedor
  await p.goto('/socios/nuevo');
  await p.getByLabel('Tipo (catálogo 06)').selectOption('DNI');
  await p.getByLabel('Número').fill(dni());
  await p.getByLabel('Razón social o nombre completo').fill('SIN ROL, PRUEBA');
  await p.getByLabel('Proveedor').uncheck();
  await p.getByLabel('Dirección 1', { exact: true }).fill('CALLE 1');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(1500);
  const e3 = await errorApi(p);
  caso(
    'Socios › nuevo',
    'Registrar sin marcar cliente ni proveedor',
    e3 ? 'OK' : 'FALLA',
    e3 ?? 'se registró',
  );
  // Días de crédito fuera de rango
  await p.getByLabel('Cliente', { exact: true }).check();
  await p.getByLabel('Días de crédito').fill('400');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(1200);
  caso(
    'Socios › nuevo',
    'Días de crédito 400 (> 365)',
    p.url().endsWith('/nuevo') ? 'OK' : 'FALLA',
    p.url().endsWith('/nuevo')
      ? `bloqueado; mensaje junto al campo: "${(await p.locator('.error-campo').allInnerTexts()).join(' | ')}"`
      : 'se registró',
  );
  // Nombre vacío
  await p.getByLabel('Razón social o nombre completo').fill('');
  await p.getByLabel('Días de crédito').fill('0');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(800);
  caso(
    'Socios › nuevo',
    'Nombre vacío',
    (await p.getByText('Indique el nombre.').isVisible()) ? 'OK' : 'FALLA',
    '',
  );
  // RUC 10 (persona natural con negocio) como proveedor y cliente
  await p.goto('/socios/nuevo');
  const r10 = ruc('10');
  await p.getByLabel('Número').fill(r10);
  await p.getByRole('button', { name: 'Consultar' }).click();
  await p.waitForTimeout(1500);
  caso(
    'Socios › nuevo',
    `Consultar RUC 10 (${r10})`,
    'OK',
    ((await p.locator('form [role="status"]').allInnerTexts()).join(' | ') ||
      (await errorApi(p))) ??
      '',
  );
  await p.getByLabel('Razón social o nombre completo').fill('HUILLCA MAMANI, FREDY');
  await p.getByLabel('Cliente', { exact: true }).check();
  await p.getByLabel('Dirección 1', { exact: true }).fill('AV. TÚPAC AMARU 512, SANTIAGO');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForURL(/\/socios\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  caso('Socios › nuevo', 'Registrar RUC 10 como proveedor y cliente (vendedor)', 'OK', p.url());
  guardarDato('provRuc10', {
    id: p.url().split('/').pop(),
    ruc: r10,
    nombre: 'HUILLCA MAMANI, FREDY',
  });
  caso(
    'Socios (vendedor.cusco)',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();
});

test('13 socios: admin registra proveedor de servicios con cuenta de detracciones; bloqueo con supervisor', async ({
  browser,
}) => {
  const s = await entrar(browser, 'admin');
  const p = s.page;
  await p.goto('/socios/nuevo');
  const r = ruc('20');
  await p.getByLabel('Número').fill(r);
  await p
    .getByLabel('Razón social o nombre completo')
    .fill('TALLER DE RECTIFICACIÓN DE MOTORES WANCHAQ S.A.C.');
  await p.getByLabel('Nombre comercial').fill('RECTIFICADORA WANCHAQ');
  await p.getByLabel('Correo', { exact: true }).fill('facturas@rectiwanchaq.pe');
  await p.getByLabel('Días de crédito').fill('15');
  await p.getByLabel('Sujeto a detracción').check();
  await p.getByLabel('Dirección 1', { exact: true }).fill('AV. GARCILASO 812, WANCHAQ');
  await p.getByLabel('Ubigeo de la dirección 1').fill('080108');
  // Detracciones en otro banco: el front lo autocompleta, pero si se cambia a mano debe rechazarse
  await p.getByRole('button', { name: '+ Cuenta' }).click();
  await p.getByLabel('Tipo de cuenta 1').selectOption('DETRACCIONES');
  await p.getByLabel('Banco de la cuenta 1').fill('BCP');
  await p.getByLabel('Número de la cuenta 1').fill('00-101-778899');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(1500);
  const e1 = await errorApi(p);
  caso(
    'Socios › nuevo',
    'Cuenta de detracciones en un banco distinto del Banco de la Nación',
    e1 ? 'OK' : 'FALLA',
    e1 ?? 'se aceptó',
  );
  await p.getByLabel('Banco de la cuenta 1').fill('BANCO DE LA NACION');
  await p.getByRole('button', { name: '+ Cuenta' }).click();
  await p.getByLabel('Tipo de cuenta 2').selectOption('DETRACCIONES');
  await p.getByLabel('Número de la cuenta 2').fill('00-101-778800');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(1500);
  const e2 = await errorApi(p);
  caso('Socios › nuevo', 'Dos cuentas de detracciones', e2 ? 'OK' : 'FALLA', e2 ?? 'se aceptó');
  await p.getByRole('button', { name: 'Quitar' }).last().click();
  // CCI con 19 dígitos
  await p.getByRole('button', { name: '+ Cuenta' }).click();
  await p.getByLabel('Banco de la cuenta 2').fill('INTERBANK');
  await p.getByLabel('Número de la cuenta 2').fill('200-3001234567');
  await p.getByLabel('CCI de la cuenta 2').fill('0032000030012345678');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForTimeout(1000);
  caso(
    'Socios › nuevo',
    'CCI de 19 dígitos',
    p.url().endsWith('/nuevo') ? 'OK' : 'FALLA',
    p.url().endsWith('/nuevo')
      ? `bloquea; mensaje junto al campo: "${(await p.locator('.error-campo').allInnerTexts()).join(' | ') || 'ninguno'}"`
      : 'se registró',
  );
  await p.getByLabel('CCI de la cuenta 2').fill('00320000300123456789');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForURL(/\/socios\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const id = p.url().split('/').pop();
  await p.waitForTimeout(800);
  const txt = await p.locator('main').innerText();
  caso(
    'Socios › nuevo',
    'Admin registra proveedor sujeto a detracción con cuenta BN',
    !/no tiene registrada su cuenta/.test(txt) && (await p.locator('[id^="so-kn-"]').count()) === 2
      ? 'OK'
      : 'FALLA',
    `${r} → ${p.url()}`,
  );
  guardarDato('provServicios', {
    id,
    ruc: r,
    nombre: 'TALLER DE RECTIFICACIÓN DE MOTORES WANCHAQ S.A.C.',
  });
  await foto(p, '13-proveedor-servicios-admin');
  // Admin completa la cuenta de detracciones del proveedor creado por el comprador
  const pd = dato<{ id: string }>('provDetraccion');
  await p.goto(`/socios/${pd.id}`);
  await p.waitForLoadState('networkidle');
  await p.getByRole('button', { name: '+ Cuenta' }).click();
  await p.getByLabel('Tipo de cuenta 1').selectOption('DETRACCIONES');
  await p.getByLabel('Número de la cuenta 1').fill('00-321-456789');
  await p.getByRole('button', { name: 'Guardar cambios' }).click();
  await p.waitForTimeout(1500);
  const txt2 = await p.locator('main').innerText();
  caso(
    'Socios › ficha',
    'Agregar cuenta de detracciones en la edición (admin) quita el aviso',
    !/no tiene registrada su cuenta/.test(txt2) ? 'OK' : 'FALLA',
    '',
  );
  await s.ctx.close();

  // El comprador edita ese proveedor (no ve las cuentas): ¿las borra al guardar?
  const c = await entrar(browser, 'compras');
  await c.page.goto(`/socios/${pd.id}`);
  await c.page.waitForLoadState('networkidle');
  await c.page.getByLabel('Entrega (días)').fill('4');
  await c.page.getByRole('button', { name: 'Guardar cambios' }).click();
  await c.page.waitForTimeout(1500);
  const txt3 = await c.page.locator('main').innerText();
  caso(
    'Socios › ficha',
    'Comprador edita un proveedor con cuentas ocultas: las cuentas se conservan',
    !/no tiene registrada su cuenta/.test(txt3) ? 'OK' : 'FALLA',
    txt3.match(/Está sujeto[^\n]*/)?.[0] ?? 'sin aviso de cuenta faltante',
  );
  await c.ctx.close();

  // Bloqueo con supervisor.cusco
  const sv = await entrar(browser, 'supervisor.cusco');
  const q = sv.page;
  await q.goto(`/socios/${dato<{ id: string }>('provRuc10').id}`);
  await q.waitForLoadState('networkidle');
  await q.getByLabel('Bloqueado para documentos nuevos').check();
  await q.getByLabel('Motivo del bloqueo').fill('Entregó repuestos falsificados: en revisión');
  await q.getByRole('button', { name: 'Guardar estado' }).click();
  await q.waitForTimeout(1500);
  const tq = await q.locator('main').innerText();
  caso(
    'Socios › ficha',
    'Bloquear socio con motivo (supervisor.cusco)',
    /Estado actualizado/.test(await aviso(q)) ? 'OK' : 'FALLA',
    (await errorApi(q)) ?? (await aviso(q)),
  );
  await foto(q, '13-socio-bloqueado');
  const formSup = await q.getByLabel('Razón social o nombre completo').isDisabled();
  caso(
    'Socios › ficha',
    'Supervisor (sin socios:update) ve la ficha en solo lectura',
    formSup ? 'OK' : 'FALLA',
    '',
  );
  await q.goto('/socios');
  await q.getByLabel('Buscar', { exact: true }).fill(dato<{ ruc: string }>('provRuc10').ruc);
  await buscar(q, /\/api\/v1\/socios\?/);
  const fila = await q.locator('table.tabla tbody tr').first().innerText();
  caso(
    'Socios › lista',
    'Socio bloqueado se ve con insignia "Bloqueado"',
    /Bloqueado/.test(fila) ? 'OK' : 'FALLA',
    fila,
  );
  void tq;
  await sv.ctx.close();
});

// ---------- 2. Importación de socios ----------

import { execFileSync } from 'node:child_process';

function leerXlsx(ruta: string): string {
  return execFileSync('python3', ['-I', `${__dirname}/leer_xlsx.py`, ruta, '200'], {
    encoding: 'utf8',
  });
}
function llenarSocios(plantilla: string, salida: string, filas: (string | null)[][]) {
  execFileSync('python3', [
    '-I',
    `${__dirname}/xlsx_socios.py`,
    plantilla,
    salida,
    JSON.stringify(filas),
  ]);
}

test('20 importación de socios: plantilla, validación con errores e importación', async ({
  browser,
}) => {
  const s = await entrar(browser, 'compras');
  const p = s.page;
  await p.goto('/socios/importar');
  const [descarga] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('link', { name: 'plantilla Excel' }).click(),
  ]);
  const plantilla = `${DIR}/plantilla-socios.xlsx`;
  await descarga.saveAs(plantilla);
  const contenido = leerXlsx(plantilla);
  caso(
    'Socios › importar',
    'Descargar plantilla Excel',
    /Tipo de documento \*/.test(contenido) && /Instrucciones/.test(contenido) ? 'OK' : 'FALLA',
    `${descarga.suggestedFilename()}: hojas ${(contenido.match(/^== .*/gm) ?? []).join(', ')}`,
  );
  const rBueno1 = ruc('20');
  const rBueno2 = ruc('20');
  const dBueno = dni();
  const malas: (string | null)[][] = [
    [
      'RUC',
      rucInvalido(),
      'FERRETERÍA AUTOMOTRIZ SICUANI S.A.C.',
      'FERRESICUANI',
      'NO',
      'SI',
      'JR. 2 DE MAYO 140, SICUANI',
      '080601',
      null,
      null,
      null,
      null,
      '30',
      'PEN',
      'RUC con DV inválido',
    ],
    [
      'RUC',
      '20158813999',
      'TOYOTA DEL PERÚ S.A.',
      null,
      'NO',
      'SI',
      null,
      null,
      null,
      null,
      null,
      null,
      '30',
      'PEN',
      'Ya registrado',
    ],
    [
      'NIT',
      '900123456',
      'IMPORTADORA BOGOTANA S.A.S.',
      null,
      'NO',
      'SI',
      null,
      null,
      null,
      null,
      null,
      null,
      '0',
      'USD',
      'Tipo inválido',
    ],
    [
      'RUC',
      rBueno1,
      'LLANTAS Y ACCESORIOS QUISPICANCHI E.I.R.L.',
      'LLANTAS QUISPICANCHI',
      'SI',
      'SI',
      'AV. CUSCO 300, URCOS',
      '081201',
      null,
      null,
      '15',
      '5000',
      '15',
      'PEN',
      'Fila correcta',
    ],
    [
      'RUC',
      rBueno1,
      'LLANTAS Y ACCESORIOS QUISPICANCHI E.I.R.L.',
      null,
      'SI',
      'NO',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      'Repetida en el archivo',
    ],
    [
      'DNI',
      '1234567',
      'APAZA HUAMAN, LUIS',
      null,
      'SI',
      'NO',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      'DNI de 7 dígitos (Excel quitó el cero)',
    ],
    [
      'RUC',
      ruc('20'),
      'LUBRICENTRO EL CHASQUI S.R.L.',
      null,
      'NO',
      'SI',
      null,
      null,
      null,
      null,
      null,
      null,
      '400',
      'EUR',
      'Días 400 y moneda EUR',
    ],
  ];
  const archivoMalo = `${DIR}/socios-con-errores.xlsx`;
  llenarSocios(plantilla, archivoMalo, malas);
  const validar = async (archivo: string) => {
    await p.goto('/socios/importar');
    await p.locator('input[type="file"]').setInputFiles(archivo);
    await p.getByRole('button', { name: 'Validar' }).click();
    await expect(
      p.locator('#titulo-resultado').or(p.locator('app-error-api [role="alert"]')),
    ).toBeVisible({ timeout: 20_000 });
    const res = (await p.locator('#titulo-resultado').count())
      ? await p.locator('#titulo-resultado').innerText()
      : `ERROR API: ${await errorApi(p)}`;
    const tabla = (await p.locator('section table tbody tr').allInnerTexts()).map((x) =>
      x.replace(/\s+/g, ' '),
    );
    return { res, tabla };
  };
  const todo = await validar(archivoMalo);
  await foto(p, '20-importacion-con-errores');
  fs.writeFileSync(
    `${DIR}/20-importacion-con-errores.txt`,
    todo.res + '\n' + todo.tabla.join('\n'),
  );
  caso(
    'Socios › importar',
    'Validar archivo con 7 filas (6 con errores intencionales)',
    /con errores/.test(todo.res) ? 'OK' : 'FALLA',
    todo.res,
  );
  // Cada fila mala sola, para ver el mensaje por fila
  const nombres = [
    'RUC con DV inválido',
    'RUC ya registrado (TOYOTA)',
    'Tipo de documento inválido (NIT)',
    'Fila correcta',
    'RUC repetido dentro del archivo',
    'DNI de 7 dígitos (se completa con cero)',
    'Días 400 y moneda EUR',
  ];
  for (const i of [0, 1, 2, 5, 6]) {
    const f = `${DIR}/socios-fila-${i}.xlsx`;
    llenarSocios(plantilla, f, [malas[i]]);
    const r = await validar(f);
    const esperaError = i !== 5;
    const okk = esperaError ? /Error/.test(r.tabla.join(' ')) : /Correcta/.test(r.tabla.join(' '));
    caso(
      'Socios › importar',
      `Validar fila sola: ${nombres[i]}`,
      okk ? 'OK' : 'FALLA',
      `${r.res} · ${r.tabla.join(' | ')}`,
    );
  }
  const fDias = `${DIR}/socios-dias400.xlsx`;
  llenarSocios(plantilla, fDias, [
    [
      'RUC',
      ruc('20'),
      'LUBRICENTRO EL CHASQUI S.R.L.',
      null,
      'SI',
      'SI',
      null,
      null,
      null,
      null,
      '400',
      '-50',
      '400',
      'PEN',
      'Días 400 y límite negativo',
    ],
  ]);
  const rd = await validar(fDias);
  caso(
    'Socios › importar',
    'Validar fila sola: días de crédito 400 y límite -50',
    /Error/.test(rd.tabla.join(' ')) ? 'OK' : 'FALLA',
    `${rd.res} · ${rd.tabla.join(' | ')}`,
  );
  // Repetido dentro del archivo: dos filas válidas iguales
  const fRep = `${DIR}/socios-repetido.xlsx`;
  llenarSocios(plantilla, fRep, [malas[3], malas[4]]);
  const rr = await validar(fRep);
  caso(
    'Socios › importar',
    'Validar: mismo RUC dos veces en el archivo',
    /se repite/.test(rr.tabla.join(' ')) ? 'OK' : 'FALLA',
    `${rr.res} · ${rr.tabla.join(' | ')}`,
  );
  const fOrden = `${DIR}/socios-error-y-correcta.xlsx`;
  llenarSocios(plantilla, fOrden, [malas[0], malas[3]]);
  const ro = await validar(fOrden);
  caso(
    'Socios › importar',
    'Validar: fila con RUC inválido seguida de una fila correcta',
    /con errores/.test(ro.res) ? 'OK' : 'FALLA',
    `${ro.res} · ${ro.tabla.join(' | ')}`,
  );
  await foto(p, '20-importacion-error-interno');
  const importarDeshabilitado = await p.getByRole('button', { name: 'Importar' }).isDisabled();
  caso(
    'Socios › importar',
    'Importar deshabilitado tras validar con errores',
    importarDeshabilitado ? 'OK' : 'FALLA',
    '',
  );

  // Archivo correcto
  const buenas: (string | null)[][] = [
    [
      'RUC',
      rBueno1,
      'LLANTAS Y ACCESORIOS QUISPICANCHI E.I.R.L.',
      'LLANTAS QUISPICANCHI',
      'SI',
      'SI',
      'AV. CUSCO 300, URCOS',
      '081201',
      'ventas@llantasq.pe',
      '084 351122',
      '15',
      '5000',
      '15',
      'PEN',
      'Importado QA',
    ],
    [
      'RUC',
      rBueno2,
      'IMPORTACIONES TÉCNICAS DEL ALTIPLANO S.A.C.',
      'IMPORTEC ALTIPLANO',
      'NO',
      'SI',
      'AV. CIRCUNVALACIÓN 1450, JULIACA',
      '211101',
      null,
      null,
      null,
      null,
      '60',
      'USD',
      'Proveedor en dólares importado QA',
    ],
    [
      '1',
      dBueno,
      'CHOQUEHUANCA LIMA, ROSA ELENA',
      null,
      'SI',
      'NO',
      'JR. HUÁSCAR 220, WANCHAQ',
      '080108',
      null,
      null,
      '0',
      null,
      null,
      null,
      'Tipo con código SUNAT 1',
    ],
  ];
  const archivoBueno = `${DIR}/socios-correcto.xlsx`;
  llenarSocios(plantilla, archivoBueno, buenas);
  await p.reload();
  await p.locator('input[type="file"]').setInputFiles(archivoBueno);
  await p.getByRole('button', { name: 'Validar' }).click();
  await expect(p.locator('#titulo-resultado')).toBeVisible({ timeout: 20_000 });
  const v2 = await p.locator('#titulo-resultado').innerText();
  caso(
    'Socios › importar',
    'Validar archivo correcto (3 filas, tipo "1" = DNI)',
    /Validación correcta: 3/.test(v2) ? 'OK' : 'FALLA',
    v2 +
      ' ' +
      (await p.locator('section table tbody').innerText()).replace(/\s+/g, ' ').slice(0, 300),
  );
  await p.getByRole('button', { name: 'Importar' }).click();
  await expect(p.locator('#titulo-resultado')).toContainText(/Importación aplicada|errores/, {
    timeout: 20_000,
  });
  const v3 = await p.locator('#titulo-resultado').innerText();
  caso(
    'Socios › importar',
    'Importar archivo correcto',
    /Importación aplicada: 3/.test(v3) ? 'OK' : 'FALLA',
    v3,
  );
  await foto(p, '20-importacion-aplicada');
  guardarDato('importados', { rucLlantas: rBueno1, rucImportec: rBueno2, dniRosa: dBueno });
  await p.goto('/socios');
  await p.getByLabel('Buscar', { exact: true }).fill(rBueno2);
  await buscar(p, /\/api\/v1\/socios\?/);
  const fila = await p.locator('table.tabla tbody tr').first().innerText();
  caso(
    'Socios › importar',
    'Socio importado aparece en la lista',
    /IMPORTEC|IMPORTACIONES TÉCNICAS/.test(fila) ? 'OK' : 'FALLA',
    fila.replace(/\s+/g, ' '),
  );
  await p.locator('table.tabla tbody tr a').first().click();
  await p.waitForLoadState('networkidle');
  const moneda = await p.getByLabel('Moneda habitual').inputValue();
  const dias = await p.getByLabel('Días de crédito').first().inputValue();
  caso(
    'Socios › importar',
    'Proveedor importado con moneda USD y 60 días',
    moneda === 'USD' && dias === '60' ? 'OK' : 'FALLA',
    `moneda=${moneda} días=${dias}`,
  );
  guardarDato('provUsdImportado', {
    id: p.url().split('/').pop(),
    ruc: rBueno2,
    nombre: 'IMPORTACIONES TÉCNICAS DEL ALTIPLANO S.A.C.',
  });
  caso(
    'Socios › importar',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();
});

// ---------- 3. Órdenes de compra ----------

/** GET a la API con la sesión del navegador (proxy de ng serve). */
async function apiGet<T = any>(page: Page, ruta: string): Promise<T> {
  for (let i = 0; i < 4; i++) {
    const r = await page.request.get(`/api/v1${ruta}`);
    if (r.ok()) return (await r.json()) as T;
    if (r.status() >= 500 || r.status() === 0) {
      await page.waitForTimeout(2000);
      continue;
    }
    throw new Error(`GET ${ruta} → ${r.status()} ${await r.text()}`);
  }
  throw new Error(`GET ${ruta} sin respuesta`);
}
async function articuloId(page: Page, codigo: string): Promise<string> {
  const r = await apiGet(page, `/articulos?texto=${codigo}&tamanio=5`);
  return r.contenido.find((a: any) => a.codigo === codigo).id;
}
async function pedido(
  page: Page,
  codigo: string,
  almacenCodigo = 'S001-01',
): Promise<{ cantidad: number; pedida: number }> {
  const ex = await apiGet<any[]>(
    page,
    `/inventario/existencias/articulo/${await articuloId(page, codigo)}`,
  );
  const e = ex.find((x) => x.almacen.codigo === almacenCodigo);
  return { cantidad: Number(e?.cantidad ?? 0), pedida: Number(e?.cantidadPedida ?? 0) };
}
async function nuevaOrden(
  p: Page,
  proveedor: string,
  lineas: { art: string; unidad?: string; cant: number; precio: number }[],
  obs: string,
) {
  await p.goto('/compras/orden/nueva');
  await elegirProveedor(p, proveedor);
  await expect(p.getByText(proveedor, { exact: false }).first()).toBeVisible();
  for (const [i, l] of lineas.entries()) {
    await agregarArticulo(p, l.art);
    if (l.unidad) await p.locator(`#oc-unidad-${i}`).selectOption(l.unidad);
    await p.locator(`#oc-cant-${i}`).fill(String(l.cant));
    await p.locator(`#oc-precio-${i}`).fill(String(l.precio));
  }
  await p.getByLabel('Observación').fill(obs);
  await p.getByRole('button', { name: 'Crear orden' }).click();
  await p.waitForURL(/\/compras\/orden\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect(p.locator('h1')).toContainText('OC-');
  const numero = (await p.locator('h1 .font-mono').innerText()).trim();
  return { id: p.url().split('/').pop() as string, numero };
}

test('30 órdenes de compra: borrador, edición, aprobación, cierre y anulación', async ({
  browser,
}) => {
  const s = await entrar(browser, 'compras');
  const p = s.page;
  await p.goto('/compras/orden/nueva');
  await p.getByRole('button', { name: 'Crear orden' }).click();
  await p.waitForTimeout(600);
  caso(
    'Compras › OC nueva',
    'Crear orden sin proveedor ni líneas',
    (await errorApi(p))?.includes('Datos incompletos') ? 'OK' : 'FALLA',
    (await errorApi(p)) ?? '',
  );
  await elegirProveedor(p, 'TOYOTA');
  await expect(p.getByLabel('Días de crédito'))
    .toHaveValue(/\d/, { timeout: 5000 })
    .catch(() => {});
  const moneda = await p.getByLabel('Moneda').inputValue();
  const dias = await p.getByLabel('Días de crédito').inputValue();
  caso(
    'Compras › OC nueva',
    'Elegir proveedor propone moneda y días de crédito',
    moneda === 'PEN' && dias === '30' ? 'OK' : 'FALLA',
    `moneda=${moneda} días=${dias}`,
  );
  const almacen = await p.getByLabel('Almacén de destino').locator('option:checked').innerText();
  caso(
    'Compras › OC nueva',
    'Almacén de destino propuesto (sucursal activa)',
    /Matriz Cusco/.test(almacen) ? 'OK' : 'OBSERVACIÓN',
    almacen,
  );
  const opciones = await p.getByLabel('Almacén de destino').locator('option').allInnerTexts();
  caso(
    'Compras › OC nueva',
    'Almacenes ofrecidos al comprador (S001 y S003)',
    opciones.some((o) => /Juliaca/.test(o)) ? 'FALLA' : 'OK',
    opciones.join(' | '),
  );
  await agregarArticulo(p, 'FIL-000001');
  await expect(p.locator('#oc-unidad-0 option'))
    .not.toHaveCount(0, { timeout: 5000 })
    .catch(() => {});
  const unidades = await p.locator('#oc-unidad-0 option').allInnerTexts();
  const unidadSel = await p.locator('#oc-unidad-0').inputValue();
  caso(
    'Compras › OC nueva',
    'Línea propone la unidad de compra (BX) y ofrece la base',
    unidadSel === 'BX' && unidades.includes('NIU') ? 'OK' : 'FALLA',
    `seleccionada=${unidadSel} opciones=${unidades.join(',')}`,
  );
  await p.locator('#oc-cant-0').fill('2');
  await p.locator('#oc-precio-0').fill('300');
  await agregarArticulo(p, 'ELE-000003');
  await p.locator('#oc-cant-1').fill('20');
  await p.locator('#oc-precio-1').fill('18');
  const tot = await p.locator('dl').last().innerText();
  caso(
    'Compras › OC nueva',
    'Totales en pantalla (2 BX × 300 + 20 × 18)',
    /960\.00[\s\S]*172\.80[\s\S]*1,132\.80/.test(tot) ? 'OK' : 'FALLA',
    tot.replace(/\s+/g, ' '),
  );
  await p.getByLabel('Fecha', { exact: true }).fill('2026-12-09');
  await p.getByLabel('Entrega esperada').fill('2026-12-16');
  await p.getByLabel('Observación').fill('Reposición mensual de filtros y bujías');
  await p.getByRole('button', { name: 'Crear orden' }).click();
  await p.waitForURL(/\/compras\/orden\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const oc1 = {
    id: p.url().split('/').pop() as string,
    numero: (await p.locator('h1 .font-mono').innerText()).trim(),
  };
  caso(
    'Compras › OC nueva',
    'Crear orden en borrador',
    /Borrador/.test(await p.locator('h1').innerText()) ? 'OK' : 'FALLA',
    `${oc1.numero} · ${await aviso(p)}`,
  );
  await foto(p, '30-oc-borrador');
  // Edición
  await p.locator('#oc-cant-1').fill('24');
  await p.getByRole('button', { name: 'Guardar borrador' }).click();
  await p.waitForTimeout(1500);
  caso(
    'Compras › OC detalle',
    'Editar cantidad en borrador (Guardar borrador)',
    /Orden guardada/.test(await aviso(p)) && (await p.locator('#oc-cant-1').inputValue()) === '24'
      ? 'OK'
      : 'FALLA',
    await aviso(p),
  );
  // Aprobación (< S/ 5,000): suma al stock pedido
  const antesFil = await pedido(p, 'FIL-000001');
  const antesBuj = await pedido(p, 'ELE-000003');
  await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await p.waitForTimeout(2000);
  const h1 = await p.locator('h1').innerText();
  caso(
    'Compras › OC detalle',
    'Aprobar y emitir (total S/ 1,217.76 < 5,000) por el comprador',
    /Emitida/.test(h1) ? 'OK' : 'FALLA',
    `${h1} ${(await errorApi(p)) ?? ''}`,
  );
  const despFil = await pedido(p, 'FIL-000001');
  const despBuj = await pedido(p, 'ELE-000003');
  caso(
    'Compras › OC detalle',
    'Aprobar suma al stock pedido en unidad base (2 BX×12 = 24 filtros; 24 BX×4 = 96 bujías)',
    despFil.pedida - antesFil.pedida === 24 && despBuj.pedida - antesBuj.pedida === 96
      ? 'OK'
      : 'FALLA',
    `filtro: ${antesFil.pedida}→${despFil.pedida}; bujía: ${antesBuj.pedida}→${despBuj.pedida} (el stock pedido no se ve en ninguna pantalla; verificado por API)`,
  );
  const editable = await p.locator('#oc-cant-0').isDisabled();
  caso(
    'Compras › OC detalle',
    'Orden emitida no se edita; columnas Recibido/Pendiente',
    editable && (await p.getByRole('columnheader', { name: 'Pendiente' }).count()) === 1
      ? 'OK'
      : 'FALLA',
    '',
  );
  await foto(p, '30-oc-emitida');
  guardarDato('oc1', oc1);

  // OC2: cerrar lo pendiente
  const oc2 = await nuevaOrden(
    p,
    'LUBRICANTES',
    [{ art: 'LUB-000001', cant: 6, precio: 95 }],
    'Aceite 15W40 para taller',
  );
  await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await p.waitForTimeout(1500);
  const antesLub = await pedido(p, 'LUB-000001');
  await p.getByRole('button', { name: 'Cerrar pendiente' }).click();
  await p.getByRole('dialog').getByRole('button', { name: 'Cerrar orden' }).click();
  caso(
    'Compras › OC detalle',
    'Cerrar pendiente sin motivo',
    (await p
      .getByText('Escriba el motivo.')
      .waitFor({ timeout: 3000 })
      .then(() => true)
      .catch(() => false))
      ? 'OK'
      : 'FALLA',
    '',
  );
  await p
    .getByRole('dialog')
    .getByLabel('Motivo')
    .fill('El proveedor no tiene stock hasta febrero');
  await p.getByRole('dialog').getByRole('button', { name: 'Cerrar orden' }).click();
  await p.waitForTimeout(1500);
  const despLub = await pedido(p, 'LUB-000001');
  const h2 = await p.locator('h1').innerText();
  caso(
    'Compras › OC detalle',
    'Cerrar pendiente con motivo: quita lo pendiente del stock pedido (6 BX×4 = 24)',
    /Cerrada/i.test(h2) && antesLub.pedida - despLub.pedida === 24 ? 'OK' : 'FALLA',
    `${h2} · pedido ${antesLub.pedida}→${despLub.pedida} · ${(await p.locator('section.tarjeta').last().innerText()).replace(/\s+/g, ' ')}`,
  );
  guardarDato('oc2', oc2);

  // OC3: anular un borrador
  const oc3 = await nuevaOrden(
    p,
    'ETNA',
    [{ art: 'ELE-000002', cant: 4, precio: 260 }],
    'Baterías 55 Ah',
  );
  await p.getByRole('button', { name: 'Anular' }).click();
  await p.getByRole('dialog').getByLabel('Motivo').fill('Se compró a otro proveedor');
  await p.getByRole('dialog').getByRole('button', { name: 'Anular orden' }).click();
  await p.waitForTimeout(1500);
  caso(
    'Compras › OC detalle',
    'Anular orden en borrador con motivo',
    /Anulada/.test(await p.locator('h1').innerText()) ? 'OK' : 'FALLA',
    await p.locator('h1').innerText(),
  );
  guardarDato('oc3', oc3);

  // OC4: anular una emitida (devuelve el stock pedido)
  const oc4 = await nuevaOrden(
    p,
    'ETNA',
    [{ art: 'ELE-000002', cant: 3, precio: 250 }],
    'Baterías 55 Ah, segundo intento',
  );
  await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await p.waitForTimeout(1500);
  const a4 = await pedido(p, 'ELE-000002');
  await p.getByRole('button', { name: 'Anular' }).click();
  await p.getByRole('dialog').getByLabel('Motivo').fill('Proveedor subió el precio');
  await p.getByRole('dialog').getByRole('button', { name: 'Anular orden' }).click();
  await p.waitForTimeout(1500);
  const d4 = await pedido(p, 'ELE-000002');
  caso(
    'Compras › OC detalle',
    'Anular orden emitida devuelve el stock pedido',
    /Anulada/.test(await p.locator('h1').innerText()) && a4.pedida - d4.pedida === 3
      ? 'OK'
      : 'FALLA',
    `pedido ${a4.pedida}→${d4.pedida}`,
  );
  guardarDato('oc4', oc4);

  // Lista de órdenes con filtros
  await p.goto('/compras/ordenes');
  await p.getByLabel('Buscar').fill(oc1.numero);
  await buscar(p, /\/compras\/ordenes\?/);
  const filas = await p.locator('table tbody tr').allInnerTexts();
  caso(
    'Compras › Órdenes',
    'Buscar por número OC-…',
    filas.length === 1 && filas[0].includes(oc1.numero) ? 'OK' : 'FALLA',
    filas.join(' | ').replace(/\s+/g, ' '),
  );
  await p.getByLabel('Buscar').fill('');
  await p.getByLabel('Estado').selectOption('ANULADA');
  await buscar(p, /\/compras\/ordenes\?/);
  const an = await p.locator('table tbody tr').allInnerTexts();
  caso(
    'Compras › Órdenes',
    'Filtro Estado = Anulada',
    an.length >= 2 && an.every((x) => /Anulada/.test(x)) ? 'OK' : 'FALLA',
    `${an.length} filas`,
  );
  await p.getByLabel('Estado').selectOption('');
  await p.getByLabel('Desde').fill('2026-12-09');
  await p.getByLabel('Hasta').fill('2026-12-09');
  await buscar(p, /\/compras\/ordenes\?/);
  caso(
    'Compras › Órdenes',
    'Filtro por fechas Desde/Hasta',
    (await p.locator('table tbody tr').count()) >= 4 ? 'OK' : 'FALLA',
    `${await p.locator('table tbody tr').count()} filas`,
  );
  await foto(p, '30-ordenes-lista');
  caso(
    'Compras › Órdenes',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();
});

test('31 OC desde S/ 5,000: bandeja de aprobaciones (aprobar, rechazar, ejecutar) y OC en dólares', async ({
  browser,
}) => {
  const s = await entrar(browser, 'compras');
  const p = s.page;
  // OC grande en soles para aprobar
  const ocA = await nuevaOrden(
    p,
    'TOYOTA',
    [
      { art: 'ELE-000006', cant: 6, precio: 820 },
      { art: 'FRE-000001', cant: 10, precio: 130 },
    ],
    'Alternadores y pastillas para flota Inka Express',
  );
  await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await expect(p.locator('app-error-api [role="alert"]')).toBeVisible({ timeout: 10_000 });
  const msgA = (await errorApi(p)) ?? '';
  const apA = msgA.match(/AP-\d+/)?.[0];
  caso(
    'Compras › OC detalle',
    `Aprobar OC de S/ ${((6 * 820 + 1300) * 1.18).toFixed(2)} (≥ 5,000) como comprador`,
    apA && /Enviado a aprobación/.test(msgA) && /Borrador/.test(await p.locator('h1').innerText())
      ? 'OK'
      : 'FALLA',
    msgA,
  );
  await foto(p, '31-oc-enviada-aprobacion');
  // Repetir no duplica
  await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await p.waitForTimeout(1500);
  const msgA2 = (await errorApi(p)) ?? '';
  caso(
    'Compras › OC detalle',
    'Pulsar Aprobar otra vez no duplica la solicitud',
    msgA2.includes(apA ?? '¿?') ? 'OK' : 'FALLA',
    msgA2,
  );
  // OC grande para rechazar
  const ocR = await nuevaOrden(
    p,
    'DISTRIBUIDORA',
    [{ art: 'SUS-000001', cant: 20, precio: 260 }],
    'Amortiguadores Hilux (cotización alta)',
  );
  await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await expect(p.locator('app-error-api [role="alert"]')).toBeVisible({ timeout: 10_000 });
  const apR = ((await errorApi(p)) ?? '').match(/AP-\d+/)?.[0];
  // OC en dólares: US$ 1,500 sin IGV (≈ S/ 6,600 con IGV) debe pedir aprobación
  const ocU = await nuevaOrden(
    p,
    'BOSCH',
    [{ art: 'ELE-000001', cant: 10, precio: 150 }],
    'Baterías Bosch 75 Ah en dólares',
  );
  const monedaU = await p.getByLabel('Moneda').inputValue();
  await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await p.waitForTimeout(2000);
  const msgU = (await errorApi(p)) ?? (await p.locator('h1').innerText());
  caso(
    'Compras › OC detalle',
    'OC en dólares (US$ 1,770 con IGV) se convierte al tipo de cambio y pide aprobación',
    monedaU === 'USD' && /Enviado a aprobación/.test(msgU) ? 'OK' : 'FALLA',
    `moneda=${monedaU} · ${msgU}`,
  );
  const apU = msgU.match(/AP-\d+/)?.[0];
  // OC en dólares chica: US$ 300 → no pide aprobación
  const ocU2 = await nuevaOrden(
    p,
    'BOSCH',
    [{ art: 'ELE-000003', cant: 10, precio: 30 }],
    'Bujías Bosch en dólares',
  );
  await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await p.waitForTimeout(2000);
  caso(
    'Compras › OC detalle',
    'OC en dólares de US$ 354 se aprueba sin bandeja',
    /Emitida/.test(await p.locator('h1').innerText()) ? 'OK' : 'FALLA',
    (await errorApi(p)) ?? (await p.locator('h1').innerText()),
  );
  guardarDato('ocAprobar', { ...ocA, ap: apA });
  guardarDato('ocRechazar', { ...ocR, ap: apR });
  guardarDato('ocUsd', { ...ocU, ap: apU });
  guardarDato('ocUsdChica', ocU2);
  // El comprador no puede resolver su propia solicitud
  await p.goto('/aprobaciones');
  await p.waitForLoadState('networkidle');
  const propia = p.locator('li.tarjeta', { hasText: apA ?? '¿?' });
  caso(
    'Aprobaciones',
    'El solicitante no ve botones Aprobar/Rechazar de su solicitud',
    (await propia.getByRole('button', { name: 'Aprobar' }).count()) === 0 ? 'OK' : 'FALLA',
    `en "Por aprobar": ${(await propia.count()) ? 'visible' : 'no listada'}`,
  );
  await p.getByRole('button', { name: /Mis solicitudes/ }).click();
  await p.waitForTimeout(1000);
  const mia = await textoSi(p.locator('li.tarjeta', { hasText: apA ?? '¿?' }));
  caso(
    'Aprobaciones',
    'Mis solicitudes muestra la OC pendiente con resumen y monto',
    /Pendiente/.test(mia) && /S\/ /.test(mia) ? 'OK' : 'FALLA',
    mia.replace(/\s+/g, ' '),
  );
  await foto(p, '31-mis-solicitudes-pendiente');
  await s.ctx.close();

  // Supervisor aprueba una y rechaza otra
  const sv = await entrar(browser, 'supervisor.cusco');
  const q = sv.page;
  await q.goto('/aprobaciones');
  await q.waitForLoadState('networkidle');
  await foto(q, '31-bandeja-supervisor');
  const itA = q.locator('li.tarjeta', { hasText: apA ?? '¿?' });
  caso(
    'Aprobaciones',
    'Supervisor ve la OC en "Por aprobar"',
    (await itA.count()) === 1 ? 'OK' : 'FALLA',
    (await itA.innerText().catch(() => 'no está')).replace(/\s+/g, ' '),
  );
  await itA.getByRole('button', { name: 'Aprobar' }).click();
  await q
    .getByRole('dialog')
    .getByLabel('Comentario (opcional)')
    .fill('Aprobado: precio acorde a la última compra');
  await q.getByRole('dialog').getByRole('button', { name: 'Aprobar' }).click();
  await q.waitForTimeout(1500);
  caso(
    'Aprobaciones',
    'Supervisor aprueba la OC con comentario',
    /aprobada/.test(await aviso(q)) ? 'OK' : 'FALLA',
    (await errorApi(q)) ?? (await aviso(q)),
  );
  const itR = q.locator('li.tarjeta', { hasText: apR ?? '¿?' });
  await itR.getByRole('button', { name: 'Rechazar' }).click();
  await q.getByRole('dialog').getByRole('button', { name: 'Rechazar' }).click();
  const sinMotivo = await q
    .getByText('Escriba el motivo.')
    .waitFor({ timeout: 3000 })
    .then(() => true)
    .catch(() => false);
  caso('Aprobaciones', 'Rechazar sin motivo', sinMotivo ? 'OK' : 'FALLA', '');
  await q
    .getByRole('dialog')
    .getByLabel('Motivo')
    .fill('Precio 30 % sobre la última compra; pedir otra cotización');
  await q.getByRole('dialog').getByRole('button', { name: 'Rechazar' }).click();
  await q.waitForTimeout(1500);
  caso(
    'Aprobaciones',
    'Supervisor rechaza otra OC con motivo',
    /rechazada/.test(await aviso(q)) ? 'OK' : 'FALLA',
    (await errorApi(q)) ?? (await aviso(q)),
  );
  // Aprueba también la de dólares
  const itU = q.locator('li.tarjeta', { hasText: apU ?? '¿?' });
  if (await itU.count()) {
    await itU.getByRole('button', { name: 'Aprobar' }).click();
    await q.getByRole('dialog').getByRole('button', { name: 'Aprobar' }).click();
    await q.waitForTimeout(1500);
  }
  caso(
    'Aprobaciones (supervisor)',
    'Consola sin errores',
    sv.errores.length ? 'FALLA' : 'OK',
    sv.errores.join(' | '),
  );
  await sv.ctx.close();

  // El comprador ejecuta desde Mis solicitudes
  const c = await entrar(browser, 'compras');
  const r = c.page;
  await r.goto('/aprobaciones');
  await r.getByRole('button', { name: /Mis solicitudes/ }).click();
  await r.waitForTimeout(1200);
  await foto(r, '31-mis-solicitudes-resueltas');
  const rech = await r.locator('li.tarjeta', { hasText: apR ?? '¿?' }).innerText();
  caso(
    'Aprobaciones',
    'Solicitud rechazada muestra el motivo y quién rechazó',
    /Rechazada/.test(rech) && /otra cotización/.test(rech) && /rechazó/.test(rech) ? 'OK' : 'FALLA',
    rech.replace(/\s+/g, ' '),
  );
  const itEj = r.locator('li.tarjeta', { hasText: apA ?? '¿?' });
  await itEj.getByRole('button', { name: 'Ejecutar' }).click();
  await r.waitForTimeout(2000);
  caso(
    'Aprobaciones',
    'Comprador ejecuta la OC aprobada',
    /operación realizada/.test(await aviso(r)) ? 'OK' : 'FALLA',
    (await errorApi(r)) ?? (await aviso(r)),
  );
  const itEjU = r.locator('li.tarjeta', { hasText: apU ?? '¿?' });
  if (await itEjU.getByRole('button', { name: 'Ejecutar' }).count()) {
    await itEjU.getByRole('button', { name: 'Ejecutar' }).click();
    await r.waitForTimeout(2000);
    caso(
      'Aprobaciones',
      'Comprador ejecuta la OC en dólares aprobada',
      /operación realizada/.test(await aviso(r)) ? 'OK' : 'FALLA',
      (await errorApi(r)) ?? '',
    );
  }
  await r.goto(`/compras/orden/${ocA.id}`);
  await r.waitForLoadState('networkidle');
  const det = await r.locator('main').innerText();
  caso(
    'Compras › OC detalle',
    'OC ejecutada queda Emitida y "aprobada por" el supervisor',
    /Emitida/.test(det) && /aprobada por supervisor/.test(det) ? 'OK' : 'FALLA',
    det.match(/Creada por[^\n]*/)?.[0] ?? '',
  );
  await foto(r, '31-oc-aprobada-por-supervisor');
  await r.goto(`/compras/orden/${ocR.id}`);
  await r.waitForLoadState('networkidle');
  caso(
    'Compras › OC detalle',
    'OC rechazada sigue en borrador',
    /Borrador/.test(await r.locator('h1').innerText()) ? 'OK' : 'FALLA',
    await r.locator('h1').innerText(),
  );
  caso(
    'Aprobaciones (comprador)',
    'Consola sin errores',
    c.errores.length + s.errores.length ? 'FALLA' : 'OK',
    [...s.errores, ...c.errores].join(' | '),
  );
  await c.ctx.close();
});

test('32 OC: límite exacto S/ 5,000 y sugerencia de compra → OC', async ({ browser }) => {
  test.setTimeout(480_000);
  const s = await entrar(browser, 'compras');
  const p = s.page;
  // 4,237.29 + IGV 762.71 = 5,000.00 exactos: "desde S/ 5,000" debe pedir aprobación
  if (!leerDatos()['ocLimite']) {
    const ocL = await nuevaOrden(
      p,
      'DISTRIBUIDORA',
      [{ art: 'MOT-000002', cant: 1, precio: 4237.29 }],
      'Kits de distribución (límite exacto)',
    );
    const totalL = await p.locator('dl').last().innerText();
    await p.getByRole('button', { name: 'Aprobar y emitir' }).click();
    await p.waitForTimeout(2000);
    const h = await p.locator('h1').innerText();
    caso(
      'Compras › OC detalle',
      'OC de exactamente S/ 5,000.00 ("desde S/ 5,000" pide aprobación)',
      /Enviado a aprobación/.test((await errorApi(p)) ?? '') ? 'OK' : 'FALLA',
      `${totalL.replace(/\s+/g, ' ')} → ${h} ${(await errorApi(p)) ?? '(se aprobó sin pasar por la bandeja)'}`,
    );
    guardarDato('ocLimite', ocL);
  }

  // Sugerencia de compra
  await p.goto('/compras/sugerencia');
  await p.waitForLoadState('networkidle');
  await p.waitForTimeout(1500);
  const selAlm = p.getByLabel('Almacén', { exact: true });
  const almOpciones = (await selAlm.locator('option').allInnerTexts()).filter(
    (o) => !/Elija/.test(o),
  );
  let alm = '';
  const vistos: string[] = [];
  for (const o of almOpciones) {
    await selAlm.selectOption({ label: o });
    await p.getByRole('button', { name: 'Calcular' }).click();
    await p.waitForTimeout(1500);
    const g = await p.locator('section.tarjeta[aria-label^="Grupo"]').count();
    vistos.push(`${o.trim()}: ${g}`);
    if (g > 0) {
      alm = o;
      break;
    }
  }
  await foto(p, '32-sugerencia');
  caso(
    'Compras › Sugerencia',
    'Calcular en cada almacén',
    alm ? 'OK' : 'OBSERVACIÓN',
    `grupos por almacén → ${vistos.join(' · ')}${alm ? '' : ' (ningún artículo tiene mínimo/punto de reposición configurado en la demo: no se pudo generar una OC desde la sugerencia)'}`,
  );
  const grupos = p.locator('section.tarjeta[aria-label^="Grupo"]');
  const n = await grupos.count();
  caso(
    'Compras › Sugerencia',
    `Grupos por proveedor (${alm || 'ninguno'})`,
    n > 0 ? 'OK' : 'OBSERVACIÓN',
    n > 0
      ? `${n} grupo(s): ${(await grupos.locator('h2').allInnerTexts()).join(' | ')}`
      : 'sin grupos',
  );
  if (n > 0) {
    let g = grupos.first();
    // Si el primer grupo no tiene proveedor, elegir uno
    if (await g.getByLabel('Proveedor', { exact: true }).count()) {
      await elegirProveedor(p, 'DISTRIBUIDORA');
    }
    g = grupos.first();
    const lineas = await g.locator('tbody tr').count();
    const precios = g.locator('input[id^="sg-precio-"]');
    for (let i = 0; i < (await precios.count()); i++) {
      if (!(await precios.nth(i).inputValue())) await precios.nth(i).fill('25');
    }
    await g.getByRole('button', { name: 'Crear orden de compra' }).click();
    await p.waitForTimeout(2500);
    const enlace = g.locator('a[href*="/compras/orden/"]');
    const ok = (await enlace.count()) > 0;
    caso(
      'Compras › Sugerencia',
      'Crear orden de compra desde la sugerencia',
      ok ? 'OK' : 'FALLA',
      ok
        ? `${await enlace.innerText()} con ${lineas} línea(s) · ${await aviso(p)}`
        : ((await errorApi(p)) ?? (await aviso(p))),
    );
    if (ok) {
      const num = await enlace.innerText();
      await enlace.click();
      await p.waitForLoadState('networkidle');
      caso(
        'Compras › Sugerencia',
        'La OC sugerida queda en borrador con sus líneas',
        /Borrador/.test(await p.locator('h1').innerText()) ? 'OK' : 'FALLA',
        `${num} · ${await p.locator('tbody tr').count()} líneas`,
      );
      guardarDato('ocSugerida', { id: p.url().split('/').pop(), numero: num });
      await foto(p, '32-oc-desde-sugerencia');
    }
  }
  caso(
    'Compras › Sugerencia',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();

  // Completar la OC en dólares pendiente de aprobación
  const usd = leerDatos()['ocUsd'] as { ap?: string; id: string } | undefined;
  if (usd?.ap) {
    const sv = await entrar(browser, 'supervisor.cusco');
    await sv.page.goto('/aprobaciones');
    await sv.page.waitForLoadState('networkidle');
    const it = sv.page.locator('li.tarjeta', { hasText: usd.ap });
    const montoTxt = await it.innerText().catch(() => '');
    caso(
      'Aprobaciones',
      'OC en dólares: la bandeja muestra el monto convertido a soles',
      /S\/ 6,\d{3}\.\d{2}/.test(montoTxt) ? 'OK' : 'OBSERVACIÓN',
      montoTxt.replace(/\s+/g, ' '),
    );
    if (await it.count()) {
      await it.getByRole('button', { name: 'Aprobar' }).click();
      await sv.page.getByRole('dialog').getByRole('button', { name: 'Aprobar' }).click();
      const exige = await sv.page
        .getByText('Escriba el motivo.')
        .waitFor({ timeout: 3000 })
        .then(() => true)
        .catch(() => false);
      caso(
        'Aprobaciones',
        'Aprobar sin escribir el "Comentario (opcional)"',
        exige ? 'FALLA' : 'OK',
        exige
          ? 'El diálogo dice "Comentario (opcional)" pero no deja aprobar vacío: muestra "Escriba el motivo."'
          : '',
      );
      await foto(sv.page, '32-aprobar-comentario-opcional');
      if (exige) {
        await sv.page.getByRole('dialog').getByLabel('Comentario (opcional)').fill('Conforme');
        await sv.page.getByRole('dialog').getByRole('button', { name: 'Aprobar' }).click();
      }
      await sv.page.waitForTimeout(1500);
    }
    await sv.ctx.close();
    const c = await entrar(browser, 'compras');
    await c.page.goto('/aprobaciones');
    await c.page.getByRole('button', { name: /Mis solicitudes/ }).click();
    await c.page.waitForTimeout(1200);
    const itc = c.page.locator('li.tarjeta', { hasText: usd.ap });
    await itc.getByRole('button', { name: 'Ejecutar' }).click();
    await c.page.waitForTimeout(2000);
    caso(
      'Aprobaciones',
      'Comprador ejecuta la OC en dólares aprobada por el supervisor',
      /operación realizada/.test(await aviso(c.page)) ? 'OK' : 'FALLA',
      (await errorApi(c.page)) ?? (await aviso(c.page)),
    );
    await c.ctx.close();
  }
});

// ---------- 4. Recepción con guía ----------

test('40 recepción con guía: recibir OC antes de la factura y anular', async ({ browser }) => {
  test.setTimeout(400_000);
  const s = await entrar(browser, 'compras');
  const p = s.page;
  const oc1 = dato<{ id: string; numero: string }>('oc1');
  await p.goto(`/compras/orden/${oc1.id}`);
  await p.getByRole('link', { name: 'Recibir con guía' }).click();
  await p.waitForURL(/recepcion\/nueva/);
  await expect(p.locator('#re-cant-0')).toBeVisible({ timeout: 10_000 });
  await p.waitForTimeout(800);
  const c0 = await p.locator('#re-cant-0').inputValue();
  const k0 = await p.locator('#re-costo-0').inputValue();
  caso(
    'Compras › Recepción nueva',
    'Desde la OC: precarga proveedor, orden, pendiente y costo de la orden',
    c0 === '2' && Number(k0) === 300 ? 'OK' : 'FALLA',
    `cant=${c0} costo=${k0} orden=${await textoSi(p.locator('#re-orden').locator('option:checked'))}`,
  );
  await p.locator('#re-cant-1').fill('10');
  await p.getByLabel('Serie guía').fill('T001');
  await p.getByRole('button', { name: 'Registrar recepción' }).click();
  await p.waitForTimeout(1200);
  caso(
    'Compras › Recepción nueva',
    'Serie de guía sin número',
    p.url().includes('/nueva') ? 'OK' : 'FALLA',
    (await errorApi(p)) ?? '',
  );
  const guia = String(4000 + Math.floor(Math.random() * 5000));
  await p.getByLabel('Número', { exact: true }).fill(guia);
  await p.getByLabel('Glosa').fill('Llegó antes que la factura');
  const antes = await pedido(p, 'FIL-000001');
  await p.getByRole('button', { name: 'Registrar recepción' }).click();
  await p.waitForURL(/\/compras\/recepcion\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const re1 = {
    id: p.url().split('/').pop(),
    numero:
      (await expect(p.locator('h1')).toContainText('RE-'),
      (await p.locator('h1').innerText()).match(/RE-\d+/)?.[0]),
    guia: `T001-${guia}`,
  };
  const desp = await pedido(p, 'FIL-000001');
  caso(
    'Compras › Recepción nueva',
    'Registrar recepción parcial: entra al almacén y descuenta el stock pedido',
    desp.cantidad - antes.cantidad === 24 && antes.pedida - desp.pedida === 24 ? 'OK' : 'FALLA',
    `${re1.numero} · ${await aviso(p)} · filtro stock ${antes.cantidad}→${desp.cantidad}, pedido ${antes.pedida}→${desp.pedida}`,
  );
  await foto(p, '40-recepcion-registrada');
  guardarDato('re1', re1);
  await p.goto(`/compras/orden/${oc1.id}`);
  await p.waitForLoadState('networkidle');
  const t = await p.locator('main').innerText();
  caso(
    'Compras › OC detalle',
    'OC recibida en parte queda Parcial y lista la recepción',
    /Parcial|Recibida en parte/.test(t) && t.includes(re1.numero ?? '¿') ? 'OK' : 'FALLA',
    await p.locator('h1').innerText(),
  );

  // Recepción en dólares de la OC chica y anulación (la anula el supervisor: compras:anular)
  const ocu = dato<{ id: string }>('ocUsdChica');
  await p.goto(`/compras/recepcion/nueva?orden=${ocu.id}`);
  await expect(p.locator('#re-cant-0')).toBeVisible({ timeout: 10_000 });
  await p.waitForTimeout(800);
  const mon = await p.getByLabel('Moneda').inputValue();
  caso(
    'Compras › Recepción nueva',
    'Recepción de OC en dólares toma la moneda USD',
    mon === 'USD' ? 'OK' : 'FALLA',
    `moneda=${mon} TC="${await p
      .locator('#re-tc')
      .inputValue()
      .catch(() => '')}" (placeholder "Del día")`,
  );
  const antesB = await pedido(p, 'ELE-000003');
  await p.getByRole('button', { name: 'Registrar recepción' }).click();
  await p.waitForURL(/\/compras\/recepcion\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const re2 = {
    id: p.url().split('/').pop(),
    numero:
      (await expect(p.locator('h1')).toContainText('RE-'),
      (await p.locator('h1').innerText()).match(/RE-\d+/)?.[0]),
  };
  caso(
    'Compras › Recepción nueva',
    'Registrar recepción sin guía en dólares',
    'OK',
    `${re2.numero} · ${(await p.locator('main').innerText()).match(/Tipo de cambio[^\n]*\n?[^\n]*/)?.[0] ?? ''}`,
  );
  caso(
    'Compras › Recepción',
    'Comprador (sin compras:anular) no ve Anular',
    (await p.getByRole('button', { name: 'Anular' }).count()) === 0 ? 'OK' : 'FALLA',
    '',
  );
  guardarDato('re2', re2);
  await p.goto('/compras/recepciones');
  await p
    .getByLabel('Estado')
    .selectOption('PENDIENTE')
    .catch(() => {});
  await buscar(p, /\/compras\/recepciones\?/);
  const lista = await p.locator('table tbody').innerText();
  caso(
    'Compras › Recepciones',
    'Lista de recepciones pendientes de factura',
    lista.includes(re1.numero ?? '¿') && lista.includes(re2.numero ?? '¿') ? 'OK' : 'FALLA',
    lista.replace(/\s+/g, ' ').slice(0, 250),
  );
  await foto(p, '40-recepciones-lista');
  caso(
    'Compras › Recepción',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();

  const sv = await entrar(browser, 'supervisor.cusco');
  const q = sv.page;
  await q.goto(`/compras/recepcion/${re2.id}`);
  await q.waitForLoadState('networkidle');
  const medio = await pedido(q, 'ELE-000003');
  await q.getByRole('button', { name: 'Anular' }).click();
  await q
    .getByRole('dialog')
    .getByLabel('Motivo')
    .fill('Mercadería devuelta en puerta: cajas mojadas');
  await q.getByRole('dialog').getByRole('button').last().click();
  await q.waitForTimeout(2000);
  const fin = await pedido(q, 'ELE-000003');
  caso(
    'Compras › Recepción',
    'Anular recepción (supervisor): revierte almacén y devuelve lo pendiente a la OC',
    /Anulada/i.test(await q.locator('h1').innerText()) &&
      medio.cantidad - fin.cantidad === 40 &&
      fin.pedida === antesB.pedida
      ? 'OK'
      : 'FALLA',
    `${await q.locator('h1').innerText()} · bujías stock ${medio.cantidad}→${fin.cantidad}, pedido ${antesB.pedida}→${medio.pedida}→${fin.pedida} ${(await errorApi(q)) ?? ''}`,
  );
  await foto(q, '40-recepcion-anulada');
  await sv.ctx.close();
});

// ---------- 5. Registro de compras ----------

const num8 = () => String(10000 + Math.floor(Math.random() * 80000));

async function cabeceraCompra(
  p: Page,
  o: {
    prov: string;
    tipo?: string;
    serie: string;
    numero: string;
    emision?: string;
    contable?: string;
  },
) {
  await p.goto('/compras/registrar');
  await elegirProveedor(p, o.prov);
  await p.waitForTimeout(800);
  if (o.tipo) {
    await p.getByLabel('Tipo', { exact: true }).selectOption(o.tipo);
    await p.waitForTimeout(300);
  }
  await p.getByLabel('Serie', { exact: true }).fill(o.serie);
  await p.getByLabel('Número', { exact: true }).fill(o.numero);
  if (o.emision) await p.getByLabel('Fecha de emisión').fill(o.emision);
  if (o.contable) await p.getByLabel('Fecha contable').fill(o.contable);
}
async function lineaArt(
  p: Page,
  i: number,
  codigo: string,
  cant: number,
  precio: number,
  unidad?: string,
) {
  await agregarArticulo(p, codigo);
  await expect(p.locator(`#co-cant-${i}`)).toBeVisible();
  await p.waitForTimeout(300);
  if (unidad) await p.locator(`#co-unidad-${i}`).selectOption(unidad);
  await p.locator(`#co-cant-${i}`).fill(String(cant));
  await p.locator(`#co-precio-${i}`).fill(String(precio));
}
async function lineaGasto(
  p: Page,
  i: number,
  desc: string,
  cant: number,
  precio: number,
  o: { costo?: boolean; centro?: boolean; naturaleza?: string } = {},
) {
  await p.getByRole('button', { name: '+ Gasto (flete, servicio)' }).click();
  await p.locator(`#co-desc-${i}`).fill(desc);
  await p.locator(`#co-cant-${i}`).fill(String(cant));
  await p.locator(`#co-precio-${i}`).fill(String(precio));
  if (o.costo)
    await p
      .locator(`tbody tr`)
      .nth(i)
      .getByLabel(/Suma al costo/)
      .check();
  if (o.centro) {
    const opts = await p.locator(`#co-centro-${i} option`).count();
    if (opts > 1) await p.locator(`#co-centro-${i}`).selectOption({ index: 1 });
  }
  if (o.naturaleza) await p.locator(`#co-nat-${i}`).fill(o.naturaleza);
}
async function registrarCompra(
  p: Page,
): Promise<{ ok: boolean; id?: string; titulo?: string; error?: string }> {
  await p.getByRole('button', { name: 'Registrar', exact: true }).click();
  const ok = await p
    .waitForURL(/\/compras\/documento\/[0-9a-f-]{36}$/, { timeout: 12_000 })
    .then(() => true)
    .catch(() => false);
  if (!ok) return { ok: false, error: (await errorApi(p)) ?? 'sin mensaje' };
  await expect(p.locator('h1')).not.toHaveText('Compra', { timeout: 10_000 });
  return {
    ok: true,
    id: p.url().split('/').pop(),
    titulo: `${(await p.locator('h1').innerText()).replace(/\s+/g, ' ')} (${(await p.locator('main').innerText()).match(/CO-\d+/)?.[0]})`,
  };
}
async function cxp(p: Page, titulo: string): Promise<any> {
  // La búsqueda de cuentas por pagar no encuentra por el número CO-…: se busca por el comprobante.
  const comp = titulo.match(/[A-Z0-9]{4}-\d+/)?.[0] ?? titulo;
  const co = titulo.match(/CO-\d+/)?.[0];
  const l = await apiGet(p, `/creditos/pagar/cuentas?texto=${encodeURIComponent(comp)}&tamanio=20`);
  const c =
    l.contenido?.find((x: any) => !co || x.compraNumero === co) ??
    (co ? undefined : l.contenido?.[0]);
  return c ? apiGet(p, `/creditos/pagar/cuentas/${c.id}`) : null;
}
const coDe = (t?: string) => t?.match(/CO-\d+/)?.[0] ?? '';

test('50 registro de compra: factura con mercadería, lote, serie, flete al costo, boleta, dólares, recepción y OC', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const s = await entrar(browser, 'compras');
  const p = s.page;
  const ruc0 = '20158813999';
  // A. Factura mixta con lote, serie y flete al costo
  const nA = num8();
  await cabeceraCompra(p, { prov: 'TOYOTA', serie: 'F001', numero: nA });
  await lineaArt(p, 0, 'FIL-000002', 1, 190);
  await lineaArt(p, 1, 'LUB-000002', 1, 280);
  await lineaArt(p, 2, 'ELE-000002', 2, 255);
  await lineaGasto(p, 3, 'Flete Lima-Cusco (Olva Cargo)', 1, 60, { costo: true });
  const unidadLote = await p.locator('#co-unidad-1').inputValue();
  await p.getByRole('button', { name: '+ Lote' }).click();
  await p.locator('#co-1-lote-0').fill('L2611A');
  await p.locator('#co-1-vence-0').fill('2028-06-30');
  await p.locator('#co-1-lcant-0').fill('4');
  await p.locator('#co-2-series').fill('ETN55-QA' + nA + '1, ETN55-QA' + nA + '2');
  const centroFlete = await p.locator('#co-centro-3').count();
  caso(
    'Compras › Registrar',
    'Flete "suma al costo" no pide centro de costo',
    centroFlete === 0 ? 'OK' : 'FALLA',
    '',
  );
  const tot = (await p.locator('dl').last().innerText()).replace(/\s+/g, ' ');
  caso(
    'Compras › Registrar',
    'Totales en vivo (190 + 280 + 2×255 + flete 60)',
    /1,040\.00.*187\.20.*1,227\.20/.test(tot) ? 'OK' : 'FALLA',
    tot,
  );
  await p.getByLabel('Total del comprobante (para verificar)').fill('1200');
  const desc = await textoSi(p.getByText(/No cuadra/));
  caso(
    'Compras › Registrar',
    'Total del comprobante distinto: aviso "No cuadra"',
    /No cuadra/.test(desc) ? 'OK' : 'FALLA',
    desc,
  );
  const rMal = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Registrar con total del comprobante que no cuadra',
    !rMal.ok && /no cuadran/.test(rMal.error ?? '') ? 'OK' : 'FALLA',
    rMal.error ?? 'se registró',
  );
  await p.getByLabel('Total del comprobante (para verificar)').fill('1227.22');
  await p.getByLabel('Glosa').fill('Compra de filtros, aceite y baterías con flete');
  await foto(p, '50-factura-mixta-formulario');
  const rA = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Factura 01 con artículo normal, por lote (vence 30/06/2028), por serie y flete al costo (total con 2 céntimos de diferencia)',
    rA.ok ? 'OK' : 'FALLA',
    `${rA.titulo ?? rA.error} · unidad del lote: ${unidadLote}`,
  );
  if (rA.ok) {
    await foto(p, '50-factura-mixta-detalle');
    const det = await p.locator('main').innerText();
    caso(
      'Compras › Detalle',
      'Crédito fiscal Sí para factura de proveedor habido',
      /Crédito fiscal\s*Sí/.test(det) ? 'OK' : 'FALLA',
      '',
    );
    const fletes = [...det.matchAll(/incluye ([\d.,]+) de flete/g)].map((m) =>
      Number(m[1].replace(/,/g, '')),
    );
    const suma = fletes.reduce((a, b) => a + b, 0);
    caso(
      'Compras › Detalle',
      'Flete prorrateado en las líneas de mercadería (suma exacta 60.00)',
      Math.abs(suma - 60) < 0.001 ? 'OK' : 'FALLA',
      `reparto: ${fletes.join(' + ')} = ${suma.toFixed(2)}`,
    );
    const c = await cxp(p, rA.titulo ?? '');
    caso(
      'Compras › Cuenta por pagar',
      'Factura de S/ 1,227.20 sin detracción ni percepción: cuenta por pagar "retiene" (agente de retención)',
      c?.retiene === true ? 'OK' : 'FALLA',
      c
        ? `${c.numero} monto ${c.monto} saldo ${c.saldo} retiene=${c.retiene} vence ${c.fechaVencimiento} avisos: ${(c.avisos ?? []).join(' / ')}`
        : 'sin cuenta por pagar',
    );
    if (c) {
      await p.goto(`/creditos/pagar/${c.id}`);
      await p.waitForLoadState('networkidle');
      const txt = await p.locator('main').innerText();
      caso(
        'Créditos › Cuenta por pagar',
        'La pantalla de la cuenta por pagar indica que se retendrá el 3 %',
        /reten/i.test(txt) ? 'OK' : 'OBSERVACIÓN',
        /reten/i.test(txt)
          ? (txt.match(/[^\n]*reten[^\n]*/i)?.[0] ?? '')
          : 'No se ve ninguna indicación de retención hasta escribir un monto a pagar (campo "retiene" solo en la API).',
      );
      await foto(p, '50-cxp-factura-mixta');
    }
    guardarDato('compraA', {
      id: rA.id,
      numero: coDe(rA.titulo),
      comprobante: `F001-${nA}`,
      prov: ruc0,
    });
  }
  // Duplicado
  await cabeceraCompra(p, { prov: 'TOYOTA', serie: 'F001', numero: '000' + nA });
  await lineaArt(p, 0, 'FIL-000002', 1, 190);
  const rD = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Mismo comprobante otra vez (con ceros a la izquierda)',
    !rD.ok && /ya está registrada/.test(rD.error ?? '') ? 'OK' : 'FALLA',
    rD.error ?? rD.titulo ?? '',
  );
  // Fecha futura y número 0
  await p.getByLabel('Número', { exact: true }).fill(num8());
  await p.getByLabel('Fecha de emisión').fill('2026-12-20');
  const rF = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Fecha de emisión futura',
    !rF.ok ? 'OK' : 'FALLA',
    rF.error ?? rF.titulo ?? '',
  );
  await p.getByLabel('Fecha de emisión').fill('2026-12-09');
  await p.getByLabel('Número', { exact: true }).fill('0');
  const r0 = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Número de comprobante 0',
    !r0.ok ? 'OK' : 'FALLA',
    r0.error ?? r0.titulo ?? '',
  );
  await p.getByLabel('Serie', { exact: true }).fill('F01');
  await p.getByLabel('Número', { exact: true }).fill(num8());
  const rS = await registrarCompra(p);
  caso('Compras › Registrar', 'Serie de 3 caracteres', !rS.ok ? 'OK' : 'FALLA', rS.error ?? '');

  // B. Gasto con centro de costo como comprador
  await cabeceraCompra(p, { prov: 'SERVICIOS DE MANTENIMIENTO', serie: 'F002', numero: num8() });
  await lineaGasto(p, 0, 'Mantenimiento de montacargas', 1, 350);
  const nCentros = (await p.locator('#co-centro-0 option').count()) - 1;
  const rB = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Comprador registra un gasto: elegir centro de costo',
    nCentros > 0 ? 'OK' : 'FALLA',
    `centros ofrecidos: ${nCentros}. ${rB.error ?? rB.titulo ?? ''}`,
  );
  await foto(p, '50-gasto-sin-centros-comprador');

  // C. Boleta: sin crédito fiscal, IGV al costo
  const nC = num8();
  await cabeceraCompra(p, { prov: 'LUBRICANTES', tipo: 'BOLETA', serie: 'B001', numero: nC });
  const incl = await p.getByLabel('Los precios incluyen IGV (como en una boleta)').isChecked();
  await lineaArt(p, 0, 'ACC-000004', 10, 5.9);
  const detSel = await p.getByLabel('Detracción (SPOT)').count();
  caso(
    'Compras › Registrar',
    'Boleta: marca "precios incluyen IGV" y oculta detracción',
    incl && detSel === 0 ? 'OK' : 'FALLA',
    `incluye=${incl} detracción visible=${detSel}`,
  );
  const rC = await registrarCompra(p);
  if (rC.ok) {
    const det = await p.locator('main').innerText();
    const fila = (await p.locator('tbody tr').first().innerText()).replace(/\s+/g, ' ');
    caso(
      'Compras › Registrar',
      'Boleta 03 (10 × S/ 5.90 con IGV): sin crédito fiscal, IGV al costo (costo S/ 59.00)',
      /Crédito fiscal\s*No/.test(det) && /59\.00\s*$/.test(fila) ? 'OK' : 'FALLA',
      `${rC.titulo} · ${fila}`,
    );
    const c = await cxp(p, rC.titulo ?? '');
    caso(
      'Compras › Cuenta por pagar',
      'Boleta de S/ 59: no retiene',
      c && !c.retiene ? 'OK' : 'FALLA',
      c ? `retiene=${c.retiene}` : 'sin cuenta',
    );
    guardarDato('boleta', { id: rC.id, numero: coDe(rC.titulo), comprobante: `B001-${nC}` });
  } else caso('Compras › Registrar', 'Boleta 03 sin crédito fiscal', 'FALLA', rC.error ?? '');

  caso(
    'Compras › Registrar (A-C)',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | ').slice(0, 500),
  );
  await s.ctx.close();
});

test('53 registro de compra: dólares, facturar recepción, recibir OC, precios con IGV y validación SUNAT', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const s = await entrar(browser, 'compras');
  const p = s.page;
  // D. Factura en dólares con tipo de cambio propuesto
  const nD = num8();
  await cabeceraCompra(p, { prov: 'BOSCH', serie: 'F003', numero: nD });
  await p.waitForTimeout(800);
  const tc = await p.getByLabel('Tipo de cambio').inputValue();
  caso(
    'Compras › Registrar',
    'Proveedor en USD: al elegirlo pone Dólares y propone el tipo de cambio',
    Number(tc) > 3 ? 'OK' : 'FALLA',
    `moneda=${await p.getByLabel('Moneda').inputValue()} TC="${tc}"`,
  );
  await foto(p, '53-usd-sin-tipo-cambio');
  await p.getByLabel('Moneda').selectOption('PEN');
  await p.getByLabel('Moneda').selectOption('USD');
  await p.waitForTimeout(1000);
  const tc2 = await p.getByLabel('Tipo de cambio').inputValue();
  const tcDe = (await p.getByText(/Venta SBS del/).count())
    ? await p.getByText(/Venta SBS del/).innerText()
    : '';
  caso(
    'Compras › Registrar',
    'Cambiar la moneda a Dólares propone el TC venta SBS del día',
    Number(tc2) > 3 ? 'OK' : 'FALLA',
    `TC=${tc2} · ${tcDe}`,
  );
  await lineaArt(p, 0, 'ELE-000005', 20, 4.5);
  const enSoles = (await p.locator('dl').last().innerText()).replace(/\s+/g, ' ');
  const rDl = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Factura en dólares (20 × US$ 4.50)',
    rDl.ok ? 'OK' : 'FALLA',
    `${rDl.titulo ?? rDl.error} · ${enSoles}`,
  );
  if (rDl.ok)
    guardarDato('compraUsd', { id: rDl.id, numero: coDe(rDl.titulo), comprobante: `F003-${nD}` });

  // E. Facturar la recepción con guía (precio distinto al de la orden)
  const re1 = dato<{ id: string; numero: string }>('re1');
  await p.goto(`/compras/recepcion/${re1.id}`);
  await p.getByRole('link', { name: 'Registrar su factura' }).click();
  await expect(p.locator('#co-precio-0')).toBeVisible({ timeout: 10_000 });
  await p.waitForTimeout(1000);
  const marcada = await p
    .getByRole('checkbox', { name: new RegExp(re1.numero) })
    .isChecked()
    .catch(() => false);
  const etiquetaYa = await p.getByText('Ya en el almacén: corrija el precio').count();
  caso(
    'Compras › Registrar',
    'Desde la recepción: la marca y trae sus líneas "Ya en el almacén"',
    marcada && etiquetaYa > 0 ? 'OK' : 'FALLA',
    `marcada=${marcada}, líneas=${etiquetaYa}`,
  );
  await p.locator('#co-precio-0').fill('310');
  const nE = num8();
  await p.getByLabel('Serie', { exact: true }).fill('F001');
  await p.getByLabel('Número', { exact: true }).fill(nE);
  const rE = await registrarCompra(p);
  if (rE.ok) {
    const det = await p.locator('main').innerText();
    caso(
      'Compras › Registrar',
      'Facturar recepción con precio 310 en vez de 300 (ajuste de costo, no reingresa)',
      det.includes(re1.numero) ? 'OK' : 'FALLA',
      `${rE.titulo} · avisos: ${det.match(/[^\n]*(diferencia|ajust)[^\n]*/i)?.[0] ?? '—'}`,
    );
    await p.goto(`/compras/recepcion/${re1.id}`);
    await p.waitForLoadState('networkidle');
    caso(
      'Compras › Recepción',
      'Recepción facturada ya no se puede anular ni refacturar',
      (await p.getByRole('link', { name: 'Registrar su factura' }).count()) === 0 ? 'OK' : 'FALLA',
      await p.locator('h1').innerText(),
    );
    guardarDato('compraRecepcion', {
      id: rE.id,
      numero: coDe(rE.titulo),
      comprobante: `F001-${nE}`,
    });
  } else caso('Compras › Registrar', 'Facturar recepción', 'FALLA', rE.error ?? '');

  // F. Recibir una OC con la factura (solo las pastillas; los alternadores quedan pendientes)
  const ocA = dato<{ id: string; numero: string }>('ocAprobar');
  await p.goto(`/compras/orden/${ocA.id}`);
  await p.getByRole('link', { name: 'Registrar compra' }).click();
  await expect(p.locator('#co-cant-0')).toBeVisible({ timeout: 10_000 });
  await p.waitForTimeout(1000);
  const nl = await p.locator('[id^="co-cant-"]').count();
  const ordenSel = await textoSi(p.locator('#co-orden option:checked'));
  caso(
    'Compras › Registrar',
    'Desde la OC: precarga orden y líneas pendientes',
    nl === 2 && ordenSel.includes(ocA.numero) ? 'OK' : 'FALLA',
    `líneas=${nl} orden=${ordenSel}`,
  );
  await p.locator('tbody tr').first().getByRole('button', { name: 'Quitar' }).click();
  await p.locator('#co-cant-0').fill('6');
  const nF = num8();
  await p.getByLabel('Serie', { exact: true }).fill('F001');
  await p.getByLabel('Número', { exact: true }).fill(nF);
  const rFo = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Factura que recibe 6 de 10 pastillas de la OC',
    rFo.ok ? 'OK' : 'FALLA',
    rFo.titulo ?? rFo.error ?? '',
  );
  if (rFo.ok) {
    guardarDato('compraOrden', { id: rFo.id, numero: coDe(rFo.titulo), comprobante: `F001-${nF}` });
    await p.goto(`/compras/orden/${ocA.id}`);
    await p.waitForLoadState('networkidle');
    caso(
      'Compras › OC detalle',
      'OC con recepción parcial por factura: Parcial y "Compras que la reciben"',
      /Parcial|Recibida en parte/.test(await p.locator('h1').innerText()) &&
        (await p.getByText('Compras que la reciben').count()) === 1
        ? 'OK'
        : 'FALLA',
      await p.locator('h1').innerText(),
    );
  }

  // G. Precios con IGV en una factura
  await cabeceraCompra(p, { prov: 'DISTRIBUIDORA', serie: 'F004', numero: num8() });
  await p.getByLabel('Los precios incluyen IGV (como en una boleta)').check();
  await lineaArt(p, 0, 'SUS-000005', 4, 29.5);
  const tg = (await p.locator('dl').last().innerText()).replace(/\s+/g, ' ');
  const rG = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Factura con precios que incluyen IGV (4 × 29.50 = 118.00 → 100.00 + 18.00)',
    /100\.00.*18\.00.*118\.00/.test(tg) && rG.ok ? 'OK' : 'FALLA',
    `${tg} · ${rG.titulo ?? rG.error}`,
  );

  // I. Validación SUNAT del comprobante (simulador: …999 no existe, …998 anulado)
  for (const [fin, esperado] of [
    ['999', /no existe/i],
    ['998', /anulad/i],
    ['123', /acept|válid/i],
  ] as const) {
    await cabeceraCompra(p, {
      prov: 'DISTRIBUIDORA',
      serie: 'F005',
      numero: String(Math.floor(Math.random() * 90) + 10) + fin,
    });
    await lineaArt(p, 0, 'SUS-000004', 1, 40);
    const r = await registrarCompra(p);
    if (!r.ok) {
      caso(
        'Compras › Detalle',
        `Validar en SUNAT número terminado en ${fin}`,
        'FALLA',
        r.error ?? '',
      );
      continue;
    }
    await p.getByRole('button', { name: 'Validar en SUNAT' }).click();
    await p.waitForTimeout(2500);
    const sec = (await p.locator('section[aria-label="SUNAT"]').innerText()).replace(/\s+/g, ' ');
    caso(
      'Compras › Detalle',
      `Validar en SUNAT número terminado en ${fin}`,
      esperado.test(sec) ? 'OK' : 'FALLA',
      `${r.titulo} · ${sec}`,
    );
    await foto(p, `50-validar-sunat-${fin}`);
    guardarDato(`compraSunat${fin}`, { id: r.id, numero: coDe(r.titulo) });
  }
  caso(
    'Compras › Registrar/Detalle',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | ').slice(0, 500),
  );
  await s.ctx.close();
});

// ---------- 6. Tributos: detracción y percepción ----------

async function sucursalS001(p: Page) {
  const sel = p.locator('select', { has: p.locator('option', { hasText: 'Todas' }) }).first();
  if (await sel.locator('option', { hasText: 'S001' }).count()) {
    const v = await sel.locator('option', { hasText: 'S001' }).getAttribute('value');
    await sel.selectOption(v ?? '');
  }
  await p.waitForTimeout(500);
}

test('51 tributos de compras: detracción (cat. 54), percepción y retención en la cuenta por pagar', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const s = await entrar(browser, 'admin');
  const p = s.page;
  await sucursalS001(p);
  const serv = dato<{ ruc: string; nombre: string }>('provServicios');
  // Detracción 020 sobre S/ 1,770 → 12 % = 212.40 → S/ 212
  await cabeceraCompra(p, { prov: serv.ruc, serie: 'E001', numero: num8() });
  const avisoSujeto = await p.getByText('El proveedor está sujeto a detracción.').count();
  caso(
    'Compras › Registrar',
    'Proveedor sujeto a detracción: aviso al elegirlo',
    avisoSujeto ? 'OK' : 'FALLA',
    '',
  );
  await p
    .getByLabel('Almacén donde entra')
    .selectOption({ label: 'Matriz Cusco · Almacén principal' });
  await lineaGasto(p, 0, 'Rectificado de culata Hilux 2.5', 1, 1500, {
    centro: true,
    naturaleza: '6343',
  });
  const opcionesDet = await p.getByLabel('Detracción (SPOT)').locator('option').allInnerTexts();
  await p.getByLabel('Detracción (SPOT)').selectOption('020');
  const enPantalla = (await p.locator('dl').last().innerText()).replace(/\s+/g, ' ');
  caso(
    'Compras › Registrar',
    'Catálogo 54 en el combo de detracción',
    opcionesDet.length > 1 ? 'OBSERVACIÓN' : 'FALLA',
    `${opcionesDet.length - 1} códigos: ${opcionesDet.slice(1).join(' | ')}`,
  );
  caso(
    'Compras › Registrar',
    'Detracción calculada en pantalla (12 % de 1,770 = 212)',
    /Detracción S\/ 212/.test(enPantalla) ? 'OK' : 'FALLA',
    enPantalla,
  );
  // Con percepción a la vez: debe rechazarse
  await p.getByLabel('Percepción del IGV').selectOption('2');
  const rDP = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Detracción + percepción en la misma factura',
    !rDP.ok && /detracción no está sujeta a percepción/.test(rDP.error ?? '') ? 'OK' : 'FALLA',
    rDP.error ?? rDP.titulo ?? '',
  );
  await p.getByLabel('Percepción del IGV').selectOption('');
  const rDet = await registrarCompra(p);
  if (rDet.ok) {
    const det = await p.locator('main').innerText();
    caso(
      'Compras › Registrar',
      'Factura de servicio con detracción 020 (gasto con centro de costo y naturaleza 6343)',
      /Detracción 020[\s\S]*212\.00/.test(det) ? 'OK' : 'FALLA',
      `${rDet.titulo} · ${det.match(/Sujeta a detracción[^\n]*/)?.[0] ?? ''}`,
    );
    await foto(p, '51-factura-detraccion');
    const c = await cxp(p, rDet.titulo ?? '');
    caso(
      'Compras › Cuenta por pagar',
      'Cuenta por pagar con detracción S/ 212 y cuenta BN; no retiene',
      c && Number(c.detraccionSoles) === 212 && !c.retiene ? 'OK' : 'FALLA',
      c
        ? `detracción ${c.detraccionSoles} cta ${c.cuentaDetracciones} vence ${c.detraccionVence} saldo ${c.saldo} retiene=${c.retiene}`
        : 'sin cuenta',
    );
    if (c) {
      await p.goto(`/creditos/pagar/${c.id}`);
      await p.waitForLoadState('networkidle');
      await foto(p, '51-cxp-detraccion');
    }
    guardarDato('compraDetraccion', { id: rDet.id, numero: coDe(rDet.titulo) });
  } else caso('Compras › Registrar', 'Factura con detracción 020', 'FALLA', rDet.error ?? '');
  // Bajo el umbral: S/ 590 → no hay detracción
  await cabeceraCompra(p, { prov: serv.ruc, serie: 'E001', numero: num8() });
  await p
    .getByLabel('Almacén donde entra')
    .selectOption({ label: 'Matriz Cusco · Almacén principal' });
  await lineaGasto(p, 0, 'Prueba hidráulica de radiador', 1, 500, { centro: true });
  await p.getByLabel('Detracción (SPOT)').selectOption('020');
  const rU = await registrarCompra(p);
  const detU = rU.ok ? await p.locator('main').innerText() : '';
  caso(
    'Compras › Registrar',
    'Detracción 020 en factura de S/ 590 (≤ S/ 700): no se aplica',
    rU.ok && !/Detracción 020/.test(detU) ? 'OK' : 'FALLA',
    `${rU.titulo ?? rU.error} (se descarta sin avisar al usuario)`,
  );
  // Transporte de carga 027: umbral S/ 400 → S/ 472 × 4 % = 18.88 → 19
  await cabeceraCompra(p, { prov: 'TRANSPORTES RÁPIDOS', serie: 'F001', numero: num8() });
  await p
    .getByLabel('Almacén donde entra')
    .selectOption({ label: 'Matriz Cusco · Almacén principal' });
  await lineaGasto(p, 0, 'Flete de traslado Cusco-Juliaca', 1, 400, { centro: true });
  await p.getByLabel('Detracción (SPOT)').selectOption('027');
  const rT = await registrarCompra(p);
  const detT = rT.ok ? await p.locator('main').innerText() : '';
  caso(
    'Compras › Registrar',
    'Detracción 027 transporte de carga sobre S/ 472 (umbral 400, 4 % → S/ 19)',
    /Detracción 027[\s\S]*19\.00/.test(detT) ? 'OK' : 'FALLA',
    rT.titulo ?? rT.error ?? '',
  );

  // Percepción 2 %: S/ 1,180 → 23.60 propuesto; el proveedor cobra 24.50 (tolerancia S/ 1)
  const nP = num8();
  await cabeceraCompra(p, {
    prov: 'LUBRICANTES',
    serie: 'F001',
    numero: nP,
    emision: '2026-11-25',
    contable: '2026-12-01',
  });
  await p
    .getByLabel('Almacén donde entra')
    .selectOption({ label: 'Matriz Cusco · Almacén principal' });
  await lineaArt(p, 0, 'ACC-000003', 20, 50);
  await p.getByLabel('Percepción del IGV').selectOption('2');
  const prop = await p.getByLabel('Monto percibido (S/)').getAttribute('placeholder');
  caso(
    'Compras › Registrar',
    'Percepción 2 % propuesta sobre el total con IGV (1,180 → 23.60)',
    prop === '23.60' ? 'OK' : 'FALLA',
    `placeholder=${prop}`,
  );
  await p.getByLabel('Monto percibido (S/)').fill('25');
  await p.getByLabel('Comprobante de percepción').fill('P001-889');
  await p.getByLabel('Fecha de la percepción').fill('2026-12-03');
  const rPm = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Percepción del proveedor S/ 25.00 vs 23.60 (> S/ 1 de diferencia)',
    !rPm.ok && /no cuadra/.test(rPm.error ?? '') ? 'OK' : 'FALLA',
    rPm.error ?? rPm.titulo ?? '',
  );
  await p.getByLabel('Comprobante de percepción').fill('P001');
  const rPc = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Comprobante de percepción con formato inválido ("P001")',
    !rPc.ok ? 'OK' : 'FALLA',
    rPc.error ?? rPc.titulo ?? '',
  );
  await p.getByLabel('Comprobante de percepción').fill('P001-889');
  await p.getByLabel('Monto percibido (S/)').fill('24.50');
  const rP = await registrarCompra(p);
  if (rP.ok) {
    const det = await p.locator('main').innerText();
    caso(
      'Compras › Registrar',
      'Factura de noviembre con percepción 2 % S/ 24.50, comprobante P001-889 del 03/12 (otro mes)',
      /Percepción 2 %[\s\S]*P001-889[\s\S]*24\.50/.test(det) ? 'OK' : 'FALLA',
      `${rP.titulo} · ${det.match(/El proveedor cobra[^\n]*/)?.[0] ?? ''}`,
    );
    await foto(p, '51-factura-percepcion');
    const c = await cxp(p, rP.titulo ?? '');
    caso(
      'Compras › Cuenta por pagar',
      'Cuenta por pagar suma la percepción al saldo (1,180 + 24.50) y no retiene',
      c &&
        Number(c.percepcionSoles) === 24.5 &&
        Math.abs(Number(c.saldo) - 1204.5) < 0.01 &&
        !c.retiene
        ? 'OK'
        : 'FALLA',
      c
        ? `monto ${c.monto} percepción ${c.percepcionSoles} saldo ${c.saldo} retiene=${c.retiene}`
        : 'sin cuenta',
    );
    guardarDato('compraPercepcion', {
      id: rP.id,
      numero: coDe(rP.titulo),
      comprobante: `F001-${nP}`,
    });
  } else caso('Compras › Registrar', 'Factura con percepción 2 %', 'FALLA', rP.error ?? '');
  // Percepción con fecha futura
  await cabeceraCompra(p, { prov: 'LUBRICANTES', serie: 'F001', numero: num8() });
  await lineaArt(p, 0, 'ACC-000001', 10, 30);
  await p.getByLabel('Percepción del IGV').selectOption('1');
  await p.getByLabel('Fecha de la percepción').fill('2027-01-15');
  const rPf = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Percepción 1 % con fecha futura (15/01/2027)',
    !rPf.ok ? 'OK' : 'FALLA',
    rPf.ok
      ? `Se aceptó: ${rPf.titulo}. La percepción quedaría declarada en un período que aún no existe.`
      : (rPf.error ?? ''),
  );
  if (rPf.ok) guardarDato('compraPercepcionFutura', { id: rPf.id, numero: coDe(rPf.titulo) });
  // Percepción 0.5 % con monto vacío (propuesto)
  await cabeceraCompra(p, { prov: 'LUBRICANTES', serie: 'F001', numero: num8() });
  await lineaArt(p, 0, 'ACC-000002', 10, 25);
  await p.getByLabel('Percepción del IGV').selectOption('0.5');
  const rP5 = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Percepción 0.5 % sin monto (toma el propuesto 1.48 de S/ 295)',
    rP5.ok && /1\.48/.test(await p.locator('main').innerText()) ? 'OK' : 'FALLA',
    rP5.titulo ?? rP5.error ?? '',
  );
  // Boleta ≤ S/ 100 con percepción
  await cabeceraCompra(p, { prov: 'LUBRICANTES', tipo: 'BOLETA', serie: 'B001', numero: num8() });
  await lineaArt(p, 0, 'ACC-000004', 5, 6);
  await p.getByLabel('Percepción del IGV').selectOption('2');
  const rPb = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Percepción en boleta de S/ 30 (≤ S/ 100)',
    !rPb.ok && /boleta de hasta S\/ 100/.test(rPb.error ?? '') ? 'OK' : 'FALLA',
    rPb.error ?? rPb.titulo ?? '',
  );
  // Nota de crédito con percepción (el front no muestra el campo; se prueba por la API)
  const refP = leerDatos()['compraPercepcion'] as { id: string } | undefined;
  if (refP) {
    const ref = await apiGet(p, `/compras/${refP.id}`);
    const r = await p.request.post('/api/v1/compras', {
      data: {
        proveedorId: ref.proveedor.id,
        tipoComprobante: 'NOTA_CREDITO',
        serie: 'F001',
        numero: num8(),
        fechaEmision: '2026-12-09',
        moneda: 'PEN',
        preciosIncluyenIgv: false,
        referenciaId: ref.id,
        motivoNota: '04',
        percepcion: { porcentaje: 2, monto: null, comprobante: null, fecha: null },
        lineas: [
          {
            articuloId: null,
            descripcion: 'Descuento',
            cantidad: 1,
            precio: 10,
            afectacion: 'GRAVADO',
            centroCostoId: null,
            naturaleza: null,
            ordenLinea: null,
            sumaAlCosto: false,
          },
        ],
        recepcionIds: [],
      },
      headers: { 'X-Sucursal-Id': ref.sucursalId ?? '' },
    });
    const body = await r.text();
    caso(
      'Compras › Registrar',
      'Percepción en una nota de crédito (por API; el front oculta el campo)',
      r.status() === 400 || r.status() === 422 ? 'OK' : 'FALLA',
      `${r.status()} ${body.slice(0, 200)}`,
    );
  }
  caso(
    'Compras › Tributos (admin)',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | ').slice(0, 400),
  );
  await s.ctx.close();
});

// ---------- 7. Notas del proveedor y anulación ----------

test('52 notas de crédito (cat. 09) y débito (cat. 10); anulación de compras', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const s = await entrar(browser, 'admin');
  const p = s.page;
  await sucursalS001(p);
  const A = dato<{ id: string; numero: string; comprobante: string }>('compraA');
  await p.goto(`/compras/documento/${A.id}`);
  await p.getByRole('link', { name: 'Registrar nota de crédito' }).click();
  await expect(p.getByLabel('Comprobante que modifica')).toBeVisible({ timeout: 10_000 });
  await p.waitForTimeout(1500);
  const motivos = await p.getByLabel('Motivo').locator('option').allInnerTexts();
  caso(
    'Compras › Nota de crédito',
    'Motivos del catálogo 09',
    motivos.length >= 10 ? 'OK' : 'FALLA',
    motivos.slice(1).join(' | '),
  );
  const ref = await p.getByLabel('Comprobante que modifica').locator('option:checked').innerText();
  caso(
    'Compras › Nota de crédito',
    'Desde la factura: precarga el comprobante que modifica',
    ref.includes(A.comprobante.split('-')[1]) ? 'OK' : 'FALLA',
    ref,
  );
  await p.getByLabel('Motivo').selectOption('07');
  caso(
    'Compras › Nota de crédito',
    'Motivo 07 devolución: "Lo devuelto sale del almacén"',
    (await p.getByText('Lo devuelto sale del almacén de la compra.').count()) === 1
      ? 'OK'
      : 'FALLA',
    '',
  );
  await p.getByRole('button', { name: 'Copiar los artículos del comprobante' }).click();
  await p.waitForTimeout(1500);
  // Quedarse solo con el filtro (FIL-000002), devolver 1 BX = 12 unidades… se devuelve todo el filtro
  const n = await p.locator('[id^="co-cant-"]').count();
  for (let i = n - 1; i >= 1; i--)
    await p.locator('tbody tr').nth(i).getByRole('button', { name: 'Quitar' }).click();
  const antes = await pedido(p, 'FIL-000002');
  await p.getByLabel('Serie', { exact: true }).fill('FC01');
  await p.getByLabel('Número', { exact: true }).fill(num8());
  await p.locator('#co-cant-0').fill('5');
  const rX = await registrarCompra(p);
  caso(
    'Compras › Nota de crédito',
    'Devolver 5 BX cuando se compró 1 BX',
    !rX.ok ? 'OK' : 'FALLA',
    rX.error ?? rX.titulo ?? '',
  );
  await p.locator('#co-cant-0').fill('1');
  const rN = await registrarCompra(p);
  if (rN.ok) {
    const desp = await pedido(p, 'FIL-000002');
    caso(
      'Compras › Nota de crédito',
      'NC 07 devolución de 1 BX de FIL-000002: sale del almacén (12 unidades)',
      antes.cantidad - desp.cantidad === 12 ? 'OK' : 'FALLA',
      `${rN.titulo} · stock ${antes.cantidad}→${desp.cantidad}`,
    );
    await foto(p, '52-nota-credito-devolucion');
    const c = await cxp(p, `Factura ${A.comprobante} (${A.numero})`);
    caso(
      'Compras › Cuenta por pagar',
      'La NC reduce el saldo de la cuenta por pagar de la factura',
      c && Number(c.saldo) < Number(c.monto) ? 'OK' : 'FALLA',
      c ? `monto ${c.monto} saldo ${c.saldo}` : '',
    );
    guardarDato('notaCredito', { id: rN.id, numero: coDe(rN.titulo) });
  } else caso('Compras › Nota de crédito', 'NC 07 devolución', 'FALLA', rN.error ?? '');
  // NC por importe que supera el total
  await p.goto(`/compras/registrar?referencia=${A.id}`);
  await expect(p.getByLabel('Motivo')).toBeVisible({ timeout: 10_000 });
  await p.waitForTimeout(1500);
  await p.getByLabel('Motivo').selectOption('04');
  caso(
    'Compras › Nota de crédito',
    'Motivo 04 descuento global: "Solo cambia el importe"',
    (await p.getByText('Solo cambia el importe: no mueve stock.').count()) === 1 ? 'OK' : 'FALLA',
    '',
  );
  await lineaGasto(p, 0, 'Descuento global por pronto pago', 1, 5000, { centro: true });
  await p.getByLabel('Serie', { exact: true }).fill('FC01');
  await p.getByLabel('Número', { exact: true }).fill(num8());
  const rS = await registrarCompra(p);
  caso(
    'Compras › Nota de crédito',
    'NC por S/ 5,900 sobre una factura de S/ 1,227.20',
    !rS.ok && /superarían/.test(rS.error ?? '') ? 'OK' : 'FALLA',
    rS.error ?? rS.titulo ?? '',
  );
  // Nota de débito 01 intereses
  await p.goto('/compras/registrar');
  await elegirProveedor(p, 'TOYOTA');
  await p.waitForTimeout(800);
  await p.getByLabel('Tipo', { exact: true }).selectOption('NOTA_DEBITO');
  await p.waitForTimeout(500);
  await p
    .getByLabel('Comprobante que modifica')
    .selectOption({ label: new RegExp(A.comprobante.split('-')[1]) as unknown as string })
    .catch(async () => {
      const opt = await p
        .getByLabel('Comprobante que modifica')
        .locator('option', { hasText: A.comprobante.split('-')[1] })
        .getAttribute('value');
      await p.getByLabel('Comprobante que modifica').selectOption(opt ?? '');
    });
  await p.getByLabel('Comprobante que modifica').dispatchEvent('change');
  const motND = await p.getByLabel('Motivo').locator('option').allInnerTexts();
  caso(
    'Compras › Nota de débito',
    'Motivos del catálogo 10',
    motND.length === 4 ? 'OK' : 'FALLA',
    motND.slice(1).join(' | '),
  );
  await p.getByLabel('Motivo').selectOption('01');
  await lineaGasto(p, 0, 'Intereses por pago fuera de plazo', 1, 25, { centro: true });
  await p.getByLabel('Serie', { exact: true }).fill('FD01');
  await p.getByLabel('Número', { exact: true }).fill(num8());
  const rD = await registrarCompra(p);
  caso(
    'Compras › Nota de débito',
    'ND 01 intereses por mora S/ 29.50',
    rD.ok ? 'OK' : 'FALLA',
    rD.titulo ?? rD.error ?? '',
  );
  if (rD.ok) {
    const c = await cxp(p, rD.titulo ?? '');
    caso(
      'Compras › Cuenta por pagar',
      'La ND genera su propia cuenta por pagar',
      c ? 'OK' : 'FALLA',
      c ? `${c.numero} monto ${c.monto}` : 'sin cuenta',
    );
    guardarDato('notaDebito', { id: rD.id, numero: coDe(rD.titulo) });
  }
  await s.ctx.close();

  // Anulación con el supervisor
  const sv = await entrar(browser, 'supervisor.cusco');
  const q = sv.page;
  const anular = async (id: string) => {
    await q.goto(`/compras/documento/${id}`);
    await q.waitForLoadState('networkidle');
    await q.getByRole('button', { name: 'Anular' }).click();
    await q
      .getByRole('dialog')
      .getByLabel('Motivo')
      .fill('Registro de prueba QA: comprobante anulado por el proveedor');
    await q.getByRole('dialog').getByRole('button', { name: 'Anular compra' }).click();
    await q.waitForTimeout(2000);
    return { h1: await q.locator('h1').innerText(), err: await errorApi(q) };
  };
  const a1 = await anular(A.id);
  caso(
    'Compras › Detalle',
    'Anular factura que tiene notas vigentes',
    a1.err && /Anule primero la nota/.test(a1.err) ? 'OK' : 'FALLA',
    a1.err ?? a1.h1,
  );
  const nd = leerDatos()['notaDebito'] as { id: string } | undefined;
  const nc = leerDatos()['notaCredito'] as { id: string } | undefined;
  if (nd) {
    const r = await anular(nd.id);
    caso(
      'Compras › Detalle',
      'Anular nota de débito',
      /Anulada/.test(r.h1) ? 'OK' : 'FALLA',
      r.err ?? r.h1,
    );
  }
  if (nc) {
    const antes = await pedido(q, 'FIL-000002');
    const r = await anular(nc.id);
    const desp = await pedido(q, 'FIL-000002');
    caso(
      'Compras › Detalle',
      'Anular NC de devolución: la mercadería vuelve al almacén',
      /Anulada/.test(r.h1) && desp.cantidad - antes.cantidad === 12 ? 'OK' : 'FALLA',
      `${r.err ?? r.h1} · stock ${antes.cantidad}→${desp.cantidad}`,
    );
  }
  const antesF = await pedido(q, 'FIL-000002');
  const a2 = await anular(A.id);
  const despF = await pedido(q, 'FIL-000002');
  const detA = await q.locator('main').innerText();
  caso(
    'Compras › Detalle',
    'Anular factura sin notas: revierte el ingreso al almacén y muestra quién y por qué',
    /Anulada/.test(a2.h1) &&
      antesF.cantidad - despF.cantidad === 12 &&
      /anulada por supervisor/.test(detA)
      ? 'OK'
      : 'FALLA',
    `${a2.err ?? a2.h1} · stock filtro ${antesF.cantidad}→${despF.cantidad}`,
  );
  await foto(q, '52-factura-anulada');
  const cA = await cxp(q, `Factura ${A.comprobante} (${A.numero})`);
  caso(
    'Compras › Cuenta por pagar',
    'Anular la compra anula su cuenta por pagar',
    cA && /ANULADA/i.test(cA.estado) ? 'OK' : 'FALLA',
    cA ? `estado ${cA.estado}` : 'no encontrada',
  );
  // Anular la compra que facturó la recepción: la recepción vuelve a esperar factura
  const cr = leerDatos()['compraRecepcion'] as { id: string } | undefined;
  if (cr) {
    const r = await anular(cr.id);
    const re1 = dato<{ id: string }>('re1');
    await q.goto(`/compras/recepcion/${re1.id}`);
    await q.waitForLoadState('networkidle');
    caso(
      'Compras › Detalle',
      'Anular la factura de una recepción: la recepción vuelve a Pendiente',
      /Anulada/.test(r.h1) && /Pendiente|espera/i.test(await q.locator('main').innerText())
        ? 'OK'
        : 'FALLA',
      `${r.err ?? r.h1} · recepción: ${await q.locator('h1').innerText()}`,
    );
  }
  caso(
    'Compras › Notas/Anulación',
    'Anular una compra con pagos registrados',
    'OBSERVACIÓN',
    'No probado en esta área: requiere registrar un pago (área Créditos/Caja). La regla está en cuentasPagar.anular.',
  );
  caso(
    'Compras › Notas/Anulación (supervisor)',
    'Consola sin errores',
    sv.errores.length + s.errores.length ? 'FALLA' : 'OK',
    [...s.errores, ...sv.errores].join(' | ').slice(0, 400),
  );
  await sv.ctx.close();
});

// ---------- 8. Registro de compras 8.1, listado, tipo de cambio, SIRE ----------

test('60 listado de compras con filtros y Excel; registro de compras 8.1', async ({ browser }) => {
  test.setTimeout(300_000);
  const s = await entrar(browser, 'contador');
  const p = s.page;
  await p.goto('/compras/lista');
  await p.waitForLoadState('networkidle');
  caso(
    'Compras › Lista',
    'Contador (sin compras:registrar) no ve "Registrar compra"',
    (await p.getByRole('link', { name: 'Registrar compra' }).count()) === 0 ? 'OK' : 'FALLA',
    '',
  );
  await p.getByLabel('Comprobante').selectOption('BOLETA');
  await buscar(p, /\/api\/v1\/compras\?/);
  const bol = await p.locator('table tbody tr').allInnerTexts();
  caso(
    'Compras › Lista',
    'Filtro Comprobante = Boleta',
    bol.length > 0 && bol.every((x) => /Boleta/i.test(x)) ? 'OK' : 'FALLA',
    `${bol.length} filas`,
  );
  await p.getByLabel('Comprobante').selectOption('');
  await p.getByLabel('Estado').selectOption('ANULADA');
  await buscar(p, /\/api\/v1\/compras\?/);
  const an = await p.locator('table tbody tr').allInnerTexts();
  caso(
    'Compras › Lista',
    'Filtro Estado = Anuladas',
    an.length > 0 && an.every((x) => /Anulada/i.test(x)) ? 'OK' : 'FALLA',
    `${an.length} filas`,
  );
  await p.getByLabel('Estado').selectOption('');
  await p.getByLabel('Buscar').fill('LUBRICANTES');
  await p.getByLabel('Emitidas desde').fill('2026-11-01');
  await p.getByLabel('Hasta').fill('2026-11-30');
  await buscar(p, /\/api\/v1\/compras\?/);
  const nov = await p.locator('table tbody tr').allInnerTexts();
  caso(
    'Compras › Lista',
    'Buscar proveedor + rango de fechas (noviembre)',
    nov.length >= 1 && nov.every((x) => /LUBRICANTES/.test(x) && /\/11\/2026/.test(x))
      ? 'OK'
      : 'FALLA',
    nov.join(' | ').replace(/\s+/g, ' ').slice(0, 250),
  );
  const [d1] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('link', { name: 'Exportar Excel' }).click(),
  ]);
  const f1 = `${DIR}/compras-lista.xlsx`;
  await d1.saveAs(f1);
  const x1 = leerXlsx(f1);
  fs.writeFileSync(`${DIR}/compras-lista.txt`, x1);
  caso(
    'Compras › Lista',
    'Exportar Excel respeta los filtros',
    /LUBRICANTES/.test(x1) && !/TOYOTA DEL PER/.test(x1) ? 'OK' : 'FALLA',
    `${d1.suggestedFilename()} · ${x1.split('\n').slice(0, 3).join(' / ').slice(0, 250)}`,
  );
  // Registro 8.1 de diciembre y de noviembre
  for (const mes of ['2026-12', '2026-11']) {
    await p.getByLabel('Registro de compras (8.1)').fill(mes);
    const [d] = await Promise.all([
      p.waitForEvent('download'),
      p.getByRole('link', { name: 'Descargar Excel' }).click(),
    ]);
    const f = `${DIR}/registro-compras-${mes}.xlsx`;
    await d.saveAs(f);
    const x = leerXlsx(f);
    fs.writeFileSync(`${DIR}/registro-compras-${mes}.txt`, x);
    const hojas = (x.match(/^== .*/gm) ?? []).join(', ');
    const cab = x.split('\n').find((l) => /Detracci|Percepci/i.test(l)) ?? '';
    caso(
      'Compras › Registro 8.1',
      `Descargar registro de compras ${mes}`,
      /Detracci/i.test(x) && /Percepci/i.test(x) ? 'OK' : 'FALLA',
      `${d.suggestedFilename()} · hojas: ${hojas} · ${cab.slice(0, 300)}`,
    );
  }
  const dic = fs.readFileSync(`${DIR}/registro-compras-2026-12.txt`, 'utf8');
  const nov8 = fs.readFileSync(`${DIR}/registro-compras-2026-11.txt`, 'utf8');
  const per = leerDatos()['compraPercepcion'] as { comprobante: string } | undefined;
  if (per) {
    const n = per.comprobante.split('-')[1];
    caso(
      'Compras › Registro 8.1',
      'Factura emitida en noviembre con fecha contable diciembre va en el registro de diciembre',
      dic.includes(n) && !nov8.includes(n) ? 'OK' : 'FALLA',
      `en dic=${dic.includes(n)} en nov=${nov8.includes(n)}`,
    );
    caso(
      'Compras › Registro 8.1',
      'Hoja de percepciones con P001-889',
      /P001-889/.test(dic) || /P001-889/.test(nov8) ? 'OK' : 'FALLA',
      (dic + nov8)
        .split('\n')
        .filter((l) => /P001-889/.test(l))
        .join(' / ')
        .slice(0, 300),
    );
  }
  const det = leerDatos()['compraDetraccion'] as { numero: string } | undefined;
  caso(
    'Compras › Registro 8.1',
    'Columna de detracción con el monto 212',
    det && /212/.test(dic) ? 'OK' : 'OBSERVACIÓN',
    dic
      .split('\n')
      .filter((l) => /212/.test(l))
      .slice(0, 2)
      .join(' / ')
      .slice(0, 300),
  );
  const bole = leerDatos()['boleta'] as { comprobante: string } | undefined;
  if (bole) {
    const linea = dic.split('\n').find((l) => l.includes(bole.comprobante.split('-')[1])) ?? '';
    caso(
      'Compras › Registro 8.1',
      'Boleta en el registro: tipo 03 y sin crédito fiscal (IGV no en la columna de base con derecho a crédito)',
      /'03'|"03"|\b03\b/.test(linea) ? 'OK' : 'OBSERVACIÓN',
      linea.slice(0, 300),
    );
  }
  const anu = dato<{ comprobante: string }>('compraA');
  const lA = dic.split('\n').filter((l) => l.includes(anu.comprobante.split('-')[1]));
  caso(
    'Compras › Registro 8.1',
    'Factura anulada en el registro',
    'OBSERVACIÓN',
    lA.length
      ? `aparece: ${lA.join(' / ').slice(0, 250)}`
      : 'no aparece (se excluyen las anuladas)',
  );
  await foto(p, '60-compras-lista');
  caso(
    'Compras › Lista (contador)',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();
});

test('61 tipo de cambio: registrar, corregir y vigente', async ({ browser }) => {
  const s = await entrar(browser, 'compras');
  const p = s.page;
  await p.goto('/compras/tipo-cambio');
  await p.waitForLoadState('networkidle');
  const filas = await p.locator('table tbody tr').count();
  caso(
    'Compras › Tipo de cambio',
    'Lista de los últimos 31 días',
    filas > 0 ? 'OK' : 'FALLA',
    `${filas} filas · primera: ${(await p.locator('table tbody tr').first().innerText()).replace(/\s+/g, ' ')}`,
  );
  await p.getByRole('button', { name: 'Guardar' }).click();
  caso(
    'Compras › Tipo de cambio',
    'Guardar sin valores',
    (await p
      .getByText('Indique la fecha y los dos valores.')
      .waitFor({ timeout: 3000 })
      .then(() => true)
      .catch(() => false))
      ? 'OK'
      : 'FALLA',
    '',
  );
  await p.getByLabel('Fecha', { exact: true }).fill('2026-12-06');
  await p.getByLabel('Compra', { exact: true }).fill('3.741');
  await p.getByLabel('Venta', { exact: true }).fill('3.752');
  await p.getByRole('button', { name: 'Guardar' }).click();
  await p.waitForTimeout(1500);
  caso(
    'Compras › Tipo de cambio',
    'Registrar/corregir el del 06/12/2026 (domingo)',
    /guardado/.test(await aviso(p)) ? 'OK' : 'FALLA',
    (await errorApi(p)) ?? (await aviso(p)),
  );
  await p.getByLabel('Fecha', { exact: true }).fill('2026-12-09');
  await p.getByLabel('Compra', { exact: true }).fill('3.760');
  await p.getByLabel('Venta', { exact: true }).fill('3.740');
  await p.getByRole('button', { name: 'Guardar' }).click();
  await p.waitForTimeout(1500);
  caso(
    'Compras › Tipo de cambio',
    'Compra mayor que venta (3.760 / 3.740)',
    (await errorApi(p)) ? 'OK' : 'FALLA',
    (await errorApi(p)) ?? 'se aceptó sin advertencia',
  );
  await p.getByLabel('Fecha', { exact: true }).fill('2026-12-25');
  await p.getByLabel('Compra', { exact: true }).fill('3.7');
  await p.getByLabel('Venta', { exact: true }).fill('3.71');
  await p.getByRole('button', { name: 'Guardar' }).click();
  await p.waitForTimeout(1500);
  caso(
    'Compras › Tipo de cambio',
    'Tipo de cambio de una fecha futura (25/12/2026)',
    (await errorApi(p)) ? 'OK' : 'FALLA',
    (await errorApi(p)) ?? 'se aceptó',
  );
  const v = await apiGet(p, '/compras/tipos-cambio/vigente/2026-12-07');
  caso(
    'Compras › Tipo de cambio',
    'Vigente para el 07/12 (lunes) es el último publicado ≤ esa fecha',
    v?.fecha <= '2026-12-07' ? 'OK' : 'FALLA',
    JSON.stringify(v),
  );
  caso(
    'Compras › Tipo de cambio',
    'La pantalla muestra cuál es el vigente hoy',
    (await p.getByText(/vigente/i).count()) ? 'OK' : 'OBSERVACIÓN',
    'La pestaña solo lista los registros; no indica el vigente (se ve al registrar una compra en dólares).',
  );
  await foto(p, '61-tipo-cambio');
  caso(
    'Compras › Tipo de cambio',
    'Consola sin errores',
    s.errores.length ? 'FALLA' : 'OK',
    s.errores.join(' | '),
  );
  await s.ctx.close();
});

test('62 SIRE: comparar, pedir propuesta y aceptar (permisos)', async ({ browser }) => {
  test.setTimeout(300_000);
  const s = await entrar(browser, 'compras');
  const p = s.page;
  await p.goto('/compras/sire');
  await p.waitForLoadState('networkidle');
  caso(
    'Compras › SIRE',
    'Comprador (sin compras.sire:aceptar) no ve "Pedir propuesta" ni "Aceptar"',
    (await p.getByRole('button', { name: /Pedir propuesta|Aceptar/ }).count()) === 0
      ? 'OK'
      : 'FALLA',
    '',
  );
  await s.ctx.close();
  const c = await entrar(browser, 'contador');
  const q = c.page;
  await q.goto('/compras/sire');
  await q.waitForLoadState('networkidle');
  const per = await q.getByLabel('Período').inputValue();
  caso(
    'Compras › SIRE',
    'Período propuesto: mes anterior',
    per === '2026-11' ? 'OK' : 'FALLA',
    per,
  );
  await q.getByLabel('Período').fill('2026-12');
  await q.getByRole('button', { name: 'Comparar' }).click();
  await q.waitForTimeout(2500);
  const tarj = (await q.locator('section').first().innerText()).replace(/\s+/g, ' ');
  caso(
    'Compras › SIRE',
    'Comparar diciembre (propuesta simulada vacía): compras como "No está en SUNAT"',
    /No está en SUNAT/.test(tarj) && /aún no está en el facturador/.test(tarj) ? 'OK' : 'FALLA',
    tarj.slice(0, 300),
  );
  await foto(q, '62-sire-comparar');
  await q.getByRole('button', { name: 'Pedir propuesta a SUNAT' }).click();
  await q.waitForTimeout(2500);
  const tk = await textoSi(q.getByText(/Ticket/));
  caso(
    'Compras › SIRE',
    'Pedir propuesta a SUNAT (ticket)',
    /Ticket SIM-/.test(tk) ? 'OK' : 'FALLA',
    tk || ((await errorApi(q)) ?? ''),
  );
  const acept = await q.getByRole('button', { name: 'Aceptar la propuesta en SUNAT' }).count();
  caso(
    'Compras › SIRE',
    'Aceptar la propuesta (contador)',
    acept ? 'OK' : 'OBSERVACIÓN',
    acept
      ? ''
      : 'El botón solo aparece si la propuesta de SUNAT trae comprobantes (enSunat > 0); con el simulador la propuesta viene vacía y no se puede aceptar desde la pantalla. Se prueba por la API.',
  );
  const r = await q.request.post('/api/v1/compras/sire/aceptar?anio=2026&mes=12');
  caso(
    'Compras › SIRE',
    'Aceptar por la API con el contador',
    r.ok() ? 'OK' : 'FALLA',
    `${r.status()} ${(await r.text()).slice(0, 200)}`,
  );
  await q
    .getByLabel('Mostrar también las que coinciden')
    .check()
    .catch(() => {});
  await foto(q, '62-sire-propuesta');
  caso(
    'Compras › SIRE (contador)',
    'Consola sin errores',
    c.errores.length ? 'FALLA' : 'OK',
    c.errores.join(' | '),
  );
  await c.ctx.close();
  const a = await entrar(browser, 'auditor');
  const r2 = await a.page.request.post('/api/v1/compras/sire/aceptar?anio=2026&mes=12');
  caso(
    'Compras › SIRE',
    'Aceptar por la API sin permiso (auditor) → 403',
    r2.status() === 403 ? 'OK' : 'FALLA',
    String(r2.status()),
  );
  await a.ctx.close();
});

// ---------- 9. Permisos por rol ----------

test('70 permisos por rol y consola', async ({ browser }) => {
  test.setTimeout(400_000);
  const a = await entrar(browser, 'auditor');
  const p = a.page;
  for (const ruta of [
    '/socios',
    '/compras/lista',
    '/compras/ordenes',
    '/compras/recepciones',
    '/compras/tipo-cambio',
    '/compras/sire',
  ]) {
    await p.goto(ruta);
    await p.waitForLoadState('networkidle');
    const botones =
      (await p
        .getByRole('link', {
          name: /Nuevo socio|Importar|Registrar compra|Nueva orden|Recibir con guía/,
        })
        .count()) + (await p.getByRole('button', { name: /^Guardar$|Pedir propuesta/ }).count());
    caso(
      'Permisos (auditor)',
      `${ruta} en solo lectura`,
      botones === 0 ? 'OK' : 'FALLA',
      `${botones} acciones visibles`,
    );
  }
  const oc = dato<{ id: string }>('oc1');
  await p.goto(`/compras/orden/${oc.id}`);
  await p.waitForLoadState('networkidle');
  caso(
    'Permisos (auditor)',
    'OC: sin Aprobar/Cerrar/Anular/Registrar',
    (await p.getByRole('button', { name: /Aprobar|Cerrar|Anular/ }).count()) +
      (await p.getByRole('link', { name: /Registrar compra|Recibir/ }).count()) ===
      0
      ? 'OK'
      : 'FALLA',
    '',
  );
  const cp = dato<{ id: string }>('compraOrden');
  await p.goto(`/compras/documento/${cp.id}`);
  await p.waitForLoadState('networkidle');
  caso(
    'Permisos (auditor)',
    'Compra: sin Validar SUNAT, Nota de crédito ni Anular',
    (await p.getByRole('button', { name: /Validar|Anular/ }).count()) +
      (await p.getByRole('link', { name: /nota de crédito/ }).count()) ===
      0
      ? 'OK'
      : 'FALLA',
    '',
  );
  const r = await p.request.post('/api/v1/compras/ordenes', { data: {} });
  caso(
    'Permisos (auditor)',
    'POST /compras/ordenes por la API → 403',
    r.status() === 403 ? 'OK' : 'FALLA',
    String(r.status()),
  );
  await p.goto('/compras/registrar');
  await p.waitForTimeout(1500);
  caso(
    'Permisos (auditor)',
    'Entrar por URL a /compras/registrar',
    !/registrar$/.test(p.url()) || (await p.getByText(/permiso/i).count()) ? 'OK' : 'FALLA',
    p.url(),
  );
  caso(
    'Permisos (auditor)',
    'Consola sin errores',
    a.errores.length ? 'FALLA' : 'OK',
    a.errores.join(' | ').slice(0, 300),
  );
  await a.ctx.close();

  const v = await entrar(browser, 'vendedor.cusco');
  const menu = await v.page.locator('nav[aria-label="Menú principal"]').innerText();
  caso(
    'Permisos (vendedor.cusco)',
    'Menú sin Compras',
    !/Compras/.test(menu) ? 'OK' : 'FALLA',
    menu.replace(/\s+/g, ' '),
  );
  await v.page.goto('/compras/lista');
  await v.page.waitForTimeout(1500);
  caso(
    'Permisos (vendedor.cusco)',
    'Entrar por URL a /compras/lista',
    !/compras\/lista/.test(v.page.url()) || (await v.page.getByText(/permiso/i).count())
      ? 'OK'
      : 'FALLA',
    v.page.url(),
  );
  const rv = await v.page.request.get('/api/v1/compras');
  caso(
    'Permisos (vendedor.cusco)',
    'GET /compras por la API → 403',
    rv.status() === 403 ? 'OK' : 'FALLA',
    String(rv.status()),
  );
  await v.page.goto('/socios');
  await v.page.waitForLoadState('networkidle');
  caso(
    'Permisos (vendedor.cusco)',
    'Ve socios y puede crear (Nuevo socio)',
    (await v.page.getByRole('link', { name: 'Nuevo socio' }).count()) === 1 ? 'OK' : 'FALLA',
    '',
  );
  await v.ctx.close();

  const al = await entrar(browser, 'almacen.central');
  await al.page.goto('/compras/lista');
  await al.page.waitForLoadState('networkidle');
  caso(
    'Permisos (almacen.central)',
    'Ve compras sin acciones',
    (await al.page.getByRole('link', { name: 'Registrar compra' }).count()) === 0 ? 'OK' : 'FALLA',
    '',
  );
  const rs = await al.page.request.get('/api/v1/socios');
  caso(
    'Permisos (almacen.central)',
    'Socios para el almacenero (sin socios:read)',
    'OBSERVACIÓN',
    `GET /socios → ${rs.status()}`,
  );
  await al.page.goto('/compras/sire');
  await al.page.waitForLoadState('networkidle');
  caso(
    'Permisos (almacen.central)',
    'Consola sin errores',
    al.errores.length ? 'FALLA' : 'OK',
    al.errores.join(' | ').slice(0, 300),
  );
  await al.ctx.close();

  const sv = await entrar(browser, 'supervisor.cusco');
  await sv.page.goto('/socios/nuevo');
  await sv.page.waitForTimeout(1500);
  caso(
    'Permisos (supervisor.cusco)',
    'Sin socios:create no entra a Nuevo socio',
    !/nuevo$/.test(sv.page.url()) ? 'OK' : 'FALLA',
    sv.page.url(),
  );
  await sv.ctx.close();
});

test('14 socios: proveedor bloqueado no se usa en documentos nuevos; desbloquear', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const b = dato<{ id: string; ruc: string }>('provRuc10');
  const s = await entrar(browser, 'compras');
  const p = s.page;
  await p.goto('/compras/orden/nueva');
  await p.getByLabel('Proveedor', { exact: true }).fill(b.ruc);
  await p.waitForTimeout(1500);
  const sale = await p.getByRole('listbox', { name: 'Proveedores encontrados' }).count();
  let det = sale ? 'aparece en el buscador' : 'no aparece en el buscador';
  if (sale) {
    await p
      .getByRole('listbox', { name: 'Proveedores encontrados' })
      .getByRole('option')
      .first()
      .click();
    await agregarArticulo(p, 'ACC-000005');
    await p.locator('#oc-cant-0').fill('2');
    await p.locator('#oc-precio-0').fill('30');
    await p.getByRole('button', { name: 'Crear orden' }).click();
    await p.waitForTimeout(1500);
    det += ` · al crear: ${(await errorApi(p)) ?? p.url()}`;
  }
  caso(
    'Socios › Bloqueo',
    'Proveedor bloqueado en una OC nueva',
    !/compras\/orden\/[0-9a-f-]{36}/.test(det) ? 'OK' : 'FALLA',
    det,
  );
  await s.ctx.close();
  const sv = await entrar(browser, 'supervisor.cusco');
  await sv.page.goto(`/socios/${b.id}`);
  await sv.page.waitForLoadState('networkidle');
  await sv.page.getByLabel('Bloqueado para documentos nuevos').uncheck();
  await sv.page.getByRole('button', { name: 'Guardar estado' }).click();
  await sv.page.waitForTimeout(1500);
  caso(
    'Socios › Bloqueo',
    'Desbloquear (supervisor.cusco)',
    /Estado actualizado/.test(await aviso(sv.page)) ? 'OK' : 'FALLA',
    (await errorApi(sv.page)) ?? '',
  );
  await sv.ctx.close();
});

test('54 percepción: fecha futura, 0.5 % propuesto y boleta ≤ S/ 100 (con almacén)', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const s = await entrar(browser, 'compras');
  const p = s.page;
  const alm = async () =>
    p.getByLabel('Almacén donde entra').selectOption({ label: 'Matriz Cusco · Almacén principal' });
  await cabeceraCompra(p, { prov: 'LUBRICANTES', serie: 'F001', numero: num8() });
  await alm();
  await lineaArt(p, 0, 'ACC-000001', 10, 30);
  await p.getByLabel('Percepción del IGV').selectOption('1');
  await p.getByLabel('Fecha de la percepción').fill('2027-01-15');
  const rPf = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Percepción 1 % con fecha futura (15/01/2027)',
    !rPf.ok ? 'OK' : 'FALLA',
    rPf.ok
      ? `Se aceptó: ${rPf.titulo}. La percepción quedaría para declarar en un período que aún no existe.`
      : (rPf.error ?? ''),
  );
  await cabeceraCompra(p, { prov: 'LUBRICANTES', serie: 'F001', numero: num8() });
  await alm();
  await lineaArt(p, 0, 'ACC-000002', 10, 25);
  await p.getByLabel('Percepción del IGV').selectOption('0.5');
  const rP5 = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Percepción 0.5 % sin monto (toma el propuesto 1.48 de S/ 295)',
    rP5.ok && /1\.48/.test(await p.locator('main').innerText()) ? 'OK' : 'FALLA',
    rP5.titulo ?? rP5.error ?? '',
  );
  await cabeceraCompra(p, { prov: 'LUBRICANTES', tipo: 'BOLETA', serie: 'B001', numero: num8() });
  await alm();
  await lineaArt(p, 0, 'ACC-000004', 5, 6);
  await p.getByLabel('Percepción del IGV').selectOption('2');
  const rPb = await registrarCompra(p);
  caso(
    'Compras › Registrar',
    'Percepción en boleta de S/ 30 (≤ S/ 100)',
    !rPb.ok && /boleta de hasta S\/ 100/.test(rPb.error ?? '') ? 'OK' : 'FALLA',
    rPb.error ?? rPb.titulo ?? '',
  );
  await s.ctx.close();
});

// ---------- 10. Re-verificación tras correcciones ----------

function rv(falla: string, accion: string, ok: boolean, detalle: string) {
  caso(`Re-verificación ${falla}`, accion, ok ? 'OK' : 'FALLA', detalle);
}

test('80 re-verificación socios: F-01 importación, F-02 datos personales al crear, padrones', async ({
  browser,
}) => {
  test.setTimeout(400_000);
  const s = await entrar(browser, 'compras');
  const p = s.page;
  // F-01
  await p.goto('/socios/importar');
  const [descarga] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('link', { name: 'plantilla Excel' }).click(),
  ]);
  const plantilla = `${DIR}/plantilla-socios.xlsx`;
  await descarga.saveAs(plantilla);
  const f = `${DIR}/rv-socios-error-y-correcta.xlsx`;
  llenarSocios(plantilla, f, [
    [
      'RUC',
      rucInvalido(),
      'FERRETERÍA AUTOMOTRIZ SICUANI S.A.C.',
      null,
      'NO',
      'SI',
      null,
      null,
      null,
      null,
      null,
      null,
      '30',
      'PEN',
      'DV inválido',
    ],
    [
      'RUC',
      '20158813999',
      'TOYOTA DEL PERÚ S.A.',
      null,
      'NO',
      'SI',
      null,
      null,
      null,
      null,
      null,
      null,
      '30',
      'PEN',
      'Ya registrado',
    ],
    [
      'NIT',
      '900123456',
      'IMPORTADORA BOGOTANA S.A.S.',
      null,
      'NO',
      'SI',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      'Tipo inválido',
    ],
    [
      'RUC',
      ruc('20'),
      'LLANTAS DEL SUR ANDINO S.A.C.',
      null,
      'NO',
      'SI',
      null,
      null,
      null,
      null,
      null,
      null,
      '15',
      'PEN',
      'Correcta',
    ],
  ]);
  await p.locator('input[type="file"]').setInputFiles(f);
  await p.getByRole('button', { name: 'Validar' }).click();
  await expect(
    p.locator('#titulo-resultado').or(p.locator('app-error-api [role="alert"]')),
  ).toBeVisible({ timeout: 20_000 });
  const res = (await p.locator('#titulo-resultado').count())
    ? await p.locator('#titulo-resultado').innerText()
    : `ERROR API: ${await errorApi(p)}`;
  const tabla = (await p.locator('section table tbody tr').allInnerTexts()).map((x) =>
    x.replace(/\s+/g, ' '),
  );
  await foto(p, '80-F01-importacion');
  rv(
    'F-01',
    'Validar archivo con RUC inválido, RUC registrado, tipo NIT y una fila correcta',
    /3 fila\(s\) con errores de 4/.test(res) && /Correcta/.test(tabla[3] ?? ''),
    `${res} · ${tabla.join(' | ')}`,
  );
  rv(
    'F-01',
    'Importar sigue deshabilitado con errores',
    await p.getByRole('button', { name: 'Importar' }).isDisabled(),
    '',
  );

  // F-02
  await p.goto('/socios/nuevo');
  const r = ruc('20');
  await p.getByLabel('Número').fill(r);
  await p
    .getByLabel('Razón social o nombre completo')
    .fill('SERVICIOS ELÉCTRICOS AUTOMOTRICES QUILLABAMBA S.A.C.');
  await p.getByLabel('Correo', { exact: true }).fill('ventas@seaq.pe');
  await p.getByLabel('Teléfono', { exact: true }).fill('084 281122');
  await p.getByLabel('Días de crédito').fill('15');
  await p.getByLabel('Sujeto a detracción').check();
  await p.getByLabel('Dirección 1', { exact: true }).fill('JR. ESPINAR 210, QUILLABAMBA');
  await p.getByRole('button', { name: '+ Contacto' }).click();
  await p.getByLabel('Nombre del contacto 1').fill('Hugo Ccorimanya Pillco');
  await p.getByRole('button', { name: '+ Cuenta' }).click();
  await p.getByLabel('Tipo de cuenta 1').selectOption('DETRACCIONES');
  await p.getByLabel('Número de la cuenta 1').fill('00-541-332211');
  await p.getByRole('button', { name: 'Registrar socio' }).click();
  await p.waitForURL(/\/socios\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  const id = p.url().split('/').pop() as string;
  await p.waitForTimeout(800);
  const txt = await p.locator('main').innerText();
  rv(
    'F-02',
    'Comprador crea proveedor con correo, contacto y cuenta de detracciones: sin aviso de "cuenta faltante"',
    !/no tiene registrada su cuenta/.test(txt),
    `${r} → ${id}`,
  );
  guardarDato('rvProveedor', {
    id,
    ruc: r,
    nombre: 'SERVICIOS ELÉCTRICOS AUTOMOTRICES QUILLABAMBA S.A.C.',
  });
  await p.getByLabel('Entrega (días)').fill('5');
  await p.getByRole('button', { name: 'Guardar cambios' }).click();
  await p.waitForTimeout(1500);
  // Padrones a mano (nuevo): marcar "Buen contribuyente"
  const chk = p.locator('#so-buen-contribuyente');
  rv(
    'Nuevo',
    'Ficha con casillas de padrones SUNAT (comprador con socios:update)',
    (await chk.count()) === 1,
    '',
  );
  if (await chk.count()) {
    await chk.check();
    await p.waitForTimeout(1500);
    rv(
      'Nuevo',
      'Marcar "Buen contribuyente" a mano',
      /Padrones de SUNAT actualizados/.test(await aviso(p)) &&
        /Buen contribuyente\s*Sí/.test(await p.locator('main').innerText()),
      (await errorApi(p)) ?? (await aviso(p)),
    );
  }
  await foto(p, '80-F02-padrones');
  await s.ctx.close();
  const a = await entrar(browser, 'auditor');
  await a.page.goto(`/socios/${id}`);
  await a.page.waitForLoadState('networkidle');
  const correo = await a.page.getByLabel('Correo', { exact: true }).inputValue();
  const cuentas = await a.page.locator('[id^="so-kn-"]').count();
  const contactos = await a.page.locator('[id^="so-cn-"]').count();
  rv(
    'F-02',
    'El auditor ve correo, contacto y cuenta guardados al crear (y conservados tras la edición del comprador)',
    correo === 'ventas@seaq.pe' && cuentas === 1 && contactos === 1,
    `correo="${correo}", ${contactos} contacto(s), ${cuentas} cuenta(s)`,
  );
  rv(
    'Nuevo',
    'Auditor (sin socios:update) no ve las casillas de padrones',
    (await a.page.locator('#so-buen-contribuyente').count()) === 0,
    '',
  );
  await foto(a.page, '80-F02-auditor');
  await a.ctx.close();
});

test('81 re-verificación OC: F-03 límite S/ 5,000, F-05 comentario opcional, F-04 aprobada por', async ({
  browser,
}) => {
  test.setTimeout(400_000);
  const s = await entrar(browser, 'compras');
  const oc = await nuevaOrden(
    s.page,
    'DISTRIBUIDORA',
    [{ art: 'MOT-000002', cant: 1, precio: 4237.29 }],
    'Re-verificación límite exacto S/ 5,000',
  );
  await s.page.getByRole('button', { name: 'Aprobar y emitir' }).click();
  await s.page.waitForTimeout(2000);
  const msg = (await errorApi(s.page)) ?? (await s.page.locator('h1').innerText());
  const ap = msg.match(/AP-\d+/)?.[0];
  rv('F-03', `OC de S/ 5,000.00 exactos (${oc.numero}) pide aprobación`, !!ap, msg);
  guardarDato('rvOcLimite', { ...oc, ap });
  await s.ctx.close();
  if (!ap) return;
  const sv = await entrar(browser, 'supervisor.cusco');
  await sv.page.goto('/aprobaciones');
  await sv.page.waitForLoadState('networkidle');
  const it = sv.page.locator('li.tarjeta', { hasText: ap });
  await it.getByRole('button', { name: 'Aprobar' }).click();
  await sv.page.getByRole('dialog').getByRole('button', { name: 'Aprobar' }).click();
  await sv.page.waitForTimeout(1500);
  const exige = await sv.page.getByText('Escriba el motivo.').count();
  rv(
    'F-05',
    'Aprobar con el comentario vacío',
    exige === 0 && /aprobada/.test(await aviso(sv.page)),
    exige ? 'sigue pidiendo "Escriba el motivo."' : await aviso(sv.page),
  );
  await foto(sv.page, '81-F05-aprobada-sin-comentario');
  await sv.ctx.close();
  const c = await entrar(browser, 'compras');
  await c.page.goto('/aprobaciones');
  await c.page.getByRole('button', { name: /Mis solicitudes/ }).click();
  await c.page.waitForTimeout(1200);
  await c.page
    .locator('li.tarjeta', { hasText: ap })
    .getByRole('button', { name: 'Ejecutar' })
    .click();
  await c.page.waitForTimeout(2000);
  await c.page.goto(`/compras/orden/${oc.id}`);
  await c.page.waitForLoadState('networkidle');
  const det = await c.page.locator('main').innerText();
  rv(
    'F-04',
    'OC ejecutada figura "aprobada por" el supervisor que la autorizó',
    /Emitida/.test(det) && /aprobada por supervisor\.cusco/.test(det),
    det.match(/Creada por[^\n]*/)?.[0] ?? '',
  );
  await foto(c.page, '81-F04-aprobada-por');
  await c.ctx.close();
});

test('82 re-verificación compras: F-06 TC, F-07 gastos, F-08 CPE, F-09 NC, F-10 percepción, retención con padrones', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const s = await entrar(browser, 'compras');
  const p = s.page;
  // F-06
  await cabeceraCompra(p, { prov: 'BOSCH', serie: 'F003', numero: num8() });
  await p.waitForTimeout(1500);
  const tc = await p.getByLabel('Tipo de cambio').inputValue();
  const tcDe = await textoSi(p.getByText(/Venta SBS del/));
  rv(
    'F-06',
    'Elegir proveedor en USD propone el tipo de cambio',
    Number(tc) > 3,
    `TC=${tc} · ${tcDe}`,
  );
  await foto(p, '82-F06-tc');
  // F-07
  await cabeceraCompra(p, { prov: 'SERVICIOS DE MANTENIMIENTO', serie: 'F002', numero: num8() });
  await lineaGasto(p, 0, 'Mantenimiento de montacargas', 1, 350, { centro: true });
  const n = (await p.locator('#co-centro-0 option').count()) - 1;
  const r7 = await registrarCompra(p);
  rv(
    'F-07',
    'Comprador registra un gasto con centro de costo',
    n > 0 && r7.ok,
    `centros ofrecidos: ${n} · ${r7.titulo ?? r7.error}`,
  );
  // F-08
  const l15 = await apiGet(p, '/compras?texto=F005-99999&tamanio=5');
  const id15 = l15.contenido?.[0]?.id;
  if (id15) {
    await p.goto(`/compras/documento/${id15}`);
    await p.waitForLoadState('networkidle');
    const d = await p.locator('main').innerText();
    rv(
      'F-08',
      'CO-00000015 (SUNAT: No existe) muestra aviso de crédito fiscal',
      (/no da crédito fiscal|sin crédito fiscal/i.test(d) && /Crédito fiscal\s*No/.test(d)) ||
        /aviso|no da crédito/i.test(await textoSi(p.locator('.aviso-caja'))),
      `aviso: "${await textoSi(p.locator('.aviso-caja'))}" · ${d.match(/Crédito fiscal\s*\n?[^\n]*/)?.[0] ?? ''}`,
    );
    await foto(p, '82-F08-cpe-no-existe');
  }
  // F-09: factura nueva y NC por todo lo comprado
  const nF = num8();
  await cabeceraCompra(p, { prov: 'TOYOTA', serie: 'F001', numero: nF });
  await lineaArt(p, 0, 'FIL-000002', 1, 190);
  const rF = await registrarCompra(p);
  if (rF.ok) {
    await p.getByRole('link', { name: 'Registrar nota de crédito' }).click();
    await expect(p.getByLabel('Motivo')).toBeVisible({ timeout: 10_000 });
    await p.waitForTimeout(1500);
    await p.getByLabel('Motivo').selectOption('07');
    await p.getByRole('button', { name: 'Copiar los artículos del comprobante' }).click();
    await p.waitForTimeout(1500);
    await p.getByLabel('Serie', { exact: true }).fill('FC01');
    await p.getByLabel('Número', { exact: true }).fill(num8());
    const antes = await pedido(p, 'FIL-000002');
    const rN = await registrarCompra(p);
    const desp = await pedido(p, 'FIL-000002');
    rv(
      'F-09',
      `NC 07 devuelve todo lo comprado (1 BX de FIL-000002 de F001-${nF})`,
      rN.ok && antes.cantidad - desp.cantidad === 12,
      `${rN.titulo ?? rN.error} · stock ${antes.cantidad}→${desp.cantidad}`,
    );
    await foto(p, '82-F09-nc-devolucion');
    guardarDato('rvF09', { factura: `F001-${nF} ${coDe(rF.titulo)}`, nota: rN.titulo });
  } else rv('F-09', 'Factura previa para la NC', false, rF.error ?? '');
  // F-10
  await cabeceraCompra(p, { prov: 'LUBRICANTES', serie: 'F001', numero: num8() });
  await p
    .getByLabel('Almacén donde entra')
    .selectOption({ label: 'Matriz Cusco · Almacén principal' });
  await lineaArt(p, 0, 'ACC-000001', 10, 30);
  await p.getByLabel('Percepción del IGV').selectOption('1');
  await p.getByLabel('Fecha de la percepción').fill('2027-01-15');
  const r10 = await registrarCompra(p);
  rv(
    'F-10',
    'Percepción con fecha futura (15/01/2027) se rechaza',
    !r10.ok,
    r10.error ?? `se registró ${r10.titulo}`,
  );
  // Retención: proveedor "buen contribuyente" (marcado a mano en el test 80) → no retiene
  const prov = dato<{ ruc: string }>('rvProveedor');
  const nR = num8();
  await cabeceraCompra(p, { prov: prov.ruc, serie: 'F001', numero: nR });
  await p
    .getByLabel('Almacén donde entra')
    .selectOption({ label: 'Matriz Cusco · Almacén principal' });
  await lineaArt(p, 0, 'ELE-000005', 100, 9);
  const rR = await registrarCompra(p);
  const cR = rR.ok ? await apiGet(p, `/creditos/pagar/cuentas?texto=F001-${nR}&tamanio=5`) : null;
  const cxpR = cR?.contenido?.[0]
    ? await apiGet(p, `/creditos/pagar/cuentas/${cR.contenido[0].id}`)
    : null;
  rv(
    'Nuevo',
    'Factura de S/ 1,062 de un proveedor marcado "Buen contribuyente": la cuenta por pagar NO retiene',
    !!cxpR && cxpR.retiene === false,
    `${rR.titulo ?? rR.error} · ${cxpR ? `${cxpR.numero} retiene=${cxpR.retiene} avisos: ${(cxpR.avisos ?? []).join(' / ')}` : 'sin cuenta'}`,
  );
  // Control: mismo monto con TOYOTA (sin padrones) sí retiene
  const nT = num8();
  await cabeceraCompra(p, { prov: 'TOYOTA', serie: 'F001', numero: nT });
  await lineaArt(p, 0, 'ELE-000005', 100, 9);
  const rT = await registrarCompra(p);
  const cT = rT.ok ? await apiGet(p, `/creditos/pagar/cuentas?texto=F001-${nT}&tamanio=5`) : null;
  const cxpT = cT?.contenido?.[0]
    ? await apiGet(p, `/creditos/pagar/cuentas/${cT.contenido[0].id}`)
    : null;
  rv(
    'Nuevo',
    'Control: misma factura de un proveedor sin padrones (TOYOTA) sí retiene',
    !!cxpT && cxpT.retiene === true,
    `${rT.titulo ?? rT.error} · ${cxpT ? `${cxpT.numero} retiene=${cxpT.retiene}` : 'sin cuenta'}`,
  );
  guardarDato('rvRetencion', { excluido: rR.titulo, control: rT.titulo });
  rv(
    'Consola',
    'Sin errores de consola en la re-verificación de compras',
    s.errores.length === 0,
    s.errores.join(' | ').slice(0, 300),
  );
  await s.ctx.close();
  // Agente de retención marcado a mano: otro proveedor (admin marca, compras registra)
  const ad = await entrar(browser, 'admin');
  const serv = dato<{ id: string; ruc: string }>('provRuc10');
  await ad.page.goto(`/socios/${serv.id}`);
  await ad.page.waitForLoadState('networkidle');
  await ad.page
    .locator('#so-agente-retencion')
    .check()
    .catch(() => {});
  await ad.page.waitForTimeout(1500);
  const t = await ad.page.locator('main').innerText();
  const marc = /Agente de retención\s*Sí/.test(t);
  rv(
    'Nuevo',
    'Marcar "Agente de retención" en la ficha',
    marc,
    marc
      ? ''
      : `${(await errorApi(ad.page)) ?? ''} (la casilla solo aparece en la tarjeta SUNAT, que es solo para RUC)`,
  );
  await ad.ctx.close();
});

test('83 re-verificación F-08 en el registro 8.1', async ({ browser }) => {
  const s = await entrar(browser, 'contador');
  const p = s.page;
  await p.goto('/compras/lista');
  await p.getByLabel('Registro de compras (8.1)').fill('2026-12');
  const [d] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('link', { name: 'Descargar Excel' }).click(),
  ]);
  const f = `${DIR}/rv-registro-compras-2026-12.xlsx`;
  await d.saveAs(f);
  const x = leerXlsx(f);
  fs.writeFileSync(`${DIR}/rv-registro-compras-2026-12.txt`, x);
  const fila = (n: string) => x.split('\n').find((l) => l.includes(`'${n}'`)) ?? '';
  for (const [n, txt] of [
    ['99999', 'No existe'],
    ['45998', 'Anulado'],
  ]) {
    const l = fila(n);
    const celdas = l.replace(/^\[|\]$/g, '').split(', ');
    const base = Number((celdas[9] ?? '').replace(/'/g, ''));
    const sinCred = Number((celdas[12] ?? '').replace(/'/g, ''));
    rv(
      'F-08',
      `Registro 8.1: F005-${n} (SUNAT: ${txt}) sin crédito fiscal`,
      base === 0 && sinCred > 0,
      l.slice(0, 260),
    );
  }
  const ok = fila('68123');
  rv(
    'F-08',
    'Registro 8.1: F005-68123 (Aceptado) mantiene la base con crédito (sin regresión)',
    Number((ok.split(', ')[9] ?? '').replace(/'/g, '')) > 0,
    ok.slice(0, 200),
  );
  await s.ctx.close();
});
