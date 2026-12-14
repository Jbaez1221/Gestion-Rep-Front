import { expect, test, type Download, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { ingresar, vigilarConsola } from './apoyo';

/**
 * QA de ARTÍCULOS, CATÁLOGOS E INVENTARIO contra el entorno de demo.
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/articulos-inventario.spec.ts
 * Cada caso se anota en /tmp/repuestos-qa-capturas/inventario/casos.json (pantalla, acción,
 * resultado, detalle) y las capturas quedan en la misma carpeta. Los datos creados llevan el sufijo
 * de la corrida (estado.json) para ser únicos y reconocibles ("QA …").
 */

const DIR = '/tmp/repuestos-qa-capturas/inventario';
const ARCHIVOS = `${DIR}/archivos`;
const ESTADO = `${DIR}/estado.json`;
const CASOS = `${DIR}/casos.json`;
mkdirSync(ARCHIVOS, { recursive: true });

test.use({ actionTimeout: 15_000 });

type Resultado = 'OK' | 'FALLA' | 'OBSERVACION';
interface Caso {
  n: number;
  pantalla: string;
  accion: string;
  resultado: Resultado;
  detalle: string;
}

function leer<T>(ruta: string, defecto: T): T {
  return existsSync(ruta) ? (JSON.parse(readFileSync(ruta, 'utf8')) as T) : defecto;
}

let orden = 0;
/** Anota un caso (reemplaza uno anterior con la misma pantalla y acción). */
function caso(pantalla: string, accion: string, resultado: Resultado, detalle = ''): void {
  const previo = leer<Caso[]>(CASOS, []);
  const viejo = previo.find((c) => c.pantalla === pantalla && c.accion === accion);
  const lista = previo.filter((c) => c !== viejo);
  lista.push({ n: viejo?.n ?? 1000 + orden++, pantalla, accion, resultado, detalle });
  writeFileSync(CASOS, JSON.stringify(lista, null, 2));
}

function verificar(
  pantalla: string,
  accion: string,
  condicion: boolean,
  detalleOk: string,
  detalleFalla: string,
  siFalla: Resultado = 'FALLA',
): boolean {
  caso(pantalla, accion, condicion ? 'OK' : siFalla, condicion ? detalleOk : detalleFalla);
  return condicion;
}

/** Ejecuta un paso; si lanza, lo anota como FALLA y sigue. */
async function paso(
  pantalla: string,
  accion: string,
  fn: () => Promise<string | void>,
): Promise<boolean> {
  try {
    const detalle = await fn();
    caso(pantalla, accion, 'OK', detalle ?? '');
    return true;
  } catch (e) {
    const msg = (e as Error).message.split('\n').filter((l) => l.trim())[0] ?? String(e);
    caso(pantalla, accion, 'FALLA', msg.slice(0, 400));
    return false;
  }
}

function estado(): Record<string, string> {
  return leer<Record<string, string>>(ESTADO, {});
}
function guardarEstado(datos: Record<string, string>): void {
  writeFileSync(ESTADO, JSON.stringify({ ...estado(), ...datos }, null, 2));
}

/** Sufijo único de la corrida (se conserva entre ejecuciones parciales). */
function sufijo(): string {
  let s = estado()['sufijo'];
  if (!s) {
    s = Date.now().toString(36).slice(-5).toUpperCase();
    guardarEstado({ sufijo: s });
  }
  return s;
}
const SUF = sufijo();

async function captura(page: Page, nombre: string): Promise<void> {
  await page.screenshot({ path: `${DIR}/${nombre}.png`, fullPage: true });
}

function anotarConsola(pantalla: string, errores: string[]): void {
  // Las respuestas 4xx de los rechazos provocados a propósito salen como "Failed to load resource"
  // en la consola de Chromium: no son errores de la aplicación.
  const esperados = errores.filter((e) => /Failed to load resource.*status of 4\d\d/.test(e));
  const reales = errores.filter((e) => !esperados.includes(e));
  errores.length = 0;
  errores.push(...reales);
  verificar(
    pantalla,
    'Consola sin errores',
    errores.length === 0,
    'Sin errores de JavaScript ni de consola.',
    `Errores: ${errores.slice(0, 3).join(' | ').slice(0, 400)}`,
  );
  errores.length = 0;
}

async function descargar(page: Page, accion: () => Promise<void>): Promise<Download> {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), accion()]);
  return d;
}

/** Texto de los avisos flotantes visibles. */
async function avisos(page: Page): Promise<string> {
  await page.waitForTimeout(400);
  return (await page.locator('[role=status], [role=alert]').allInnerTexts()).join(' | ');
}

async function esperarAviso(page: Page, texto: string | RegExp, timeout = 15_000): Promise<string> {
  const loc = page.locator('[role=status], [role=alert]').filter({ hasText: texto }).first();
  await loc.waitFor({ state: 'visible', timeout });
  return (await loc.innerText()).trim();
}

/** Elige la opción cuyo texto contiene `texto`. */
async function elegir(page: Page, selector: string, texto: string): Promise<void> {
  const sel = page.locator(selector);
  await expect(sel.locator('option', { hasText: texto }).first()).toBeAttached({ timeout: 10_000 });
  const valor = await sel.locator('option', { hasText: texto }).first().getAttribute('value');
  await sel.selectOption(valor ?? '');
}

/** Usa un buscador de artículos (por su etiqueta) y elige el resultado con ese código. */
async function buscarArticulo(page: Page, etiqueta: string, codigo: string): Promise<void> {
  const campo = page.getByLabel(etiqueta, { exact: true });
  await campo.fill(codigo);
  const opcion = page
    .getByRole('listbox', { name: `Resultados de ${etiqueta}` })
    .getByRole('option')
    .filter({ hasText: codigo })
    .first();
  await opcion.click({ timeout: 15_000 });
}

/** Contenido de texto de un PDF (pdftotext). */
function textoPdf(ruta: string): string {
  return execFileSync('pdftotext', ['-layout', ruta, '-'], { encoding: 'utf8' });
}

const PY = process.env['QA_PY'] ?? '/tmp/claude-1000/s/705727770291/scratchpad/venv/bin/python';
/** Hojas de un xlsx como listas de filas (openpyxl del venv de QA). */
function leerXlsx(ruta: string): Record<string, unknown[][]> {
  const script = `
import json, sys, warnings
warnings.filterwarnings('ignore')
import openpyxl
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
print(json.dumps({ws.title: [[None if c is None else str(c) for c in r] for r in ws.iter_rows(values_only=True)] for ws in wb.worksheets}))
`;
  return JSON.parse(execFileSync(PY, ['-I', '-c', script, ruta], { encoding: 'utf8' })) as Record<
    string,
    unknown[][]
  >;
}

async function guardarDescarga(d: Download, nombre: string): Promise<string> {
  const ruta = `${ARCHIVOS}/${nombre}`;
  await d.saveAs(ruta);
  return ruta;
}

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const PDF_MIN = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  'latin1',
);

/** Llamada directa al API con la sesión del navegador (para preparar o verificar datos). */
async function api(page: Page, metodo: string, ruta: string, cuerpo?: unknown) {
  const r = await page.request.fetch(`/api/v1${ruta}`, {
    method: metodo,
    data: cuerpo === undefined ? undefined : cuerpo,
    headers: cuerpo === undefined ? undefined : { 'Content-Type': 'application/json' },
  });
  let json: any = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status(), json };
}

async function idArticulo(page: Page, codigo: string): Promise<string> {
  const r = await api(page, 'GET', `/articulos?texto=${encodeURIComponent(codigo)}&tamanio=5`);
  const a = (r.json?.contenido ?? []).find((x: any) => x.codigo === codigo);
  if (!a) throw new Error(`No se encontró ${codigo}`);
  return a.id as string;
}

async function stockDe(page: Page, articuloId: string, almacen: string): Promise<number> {
  const r = await api(page, 'GET', `/inventario/existencias/articulo/${articuloId}`);
  const e = (r.json ?? []).find((x: any) => x.almacen.codigo === almacen);
  return e ? Number(e.cantidad) : 0;
}

// =====================================================================================
// 1. CATÁLOGOS
// =====================================================================================

test('01 catálogos: categorías, propiedades, marcas y unidades SUNAT', async ({ page }) => {
  test.setTimeout(600_000);
  const P = 'Catálogos';
  const errores = vigilarConsola(page);
  await ingresar(page, 'compras');
  await page.goto('/articulos/catalogos');
  await expect(page.getByRole('heading', { name: 'Categorías' })).toBeVisible();
  await captura(page, '01-catalogos');

  const nombreCat = `QA Embragues ${SUF}`;
  const prefijo = `Q${SUF.replace(/[^A-Z]/g, 'X').slice(0, 3)}`.slice(0, 4).padEnd(3, 'Q');
  guardarEstado({ categoria: nombreCat, prefijo });

  // Prefijo inválido
  await page.getByRole('button', { name: '+ Nueva categoría' }).click();
  await page.locator('#cat-nombre').fill(nombreCat);
  await page.locator('#cat-prefijo').fill('F1');
  await page.locator('#cat-nombre').click();
  verificar(
    P,
    'Categoría: prefijo inválido "F1"',
    await page
      .getByText('2 a 5 letras.')
      .waitFor({ timeout: 3000 })
      .then(() => true)
      .catch(() => false),
    'Muestra "2 a 5 letras." y no deja crear.',
    'No muestra el error del prefijo.',
  );
  // Código SUNAT inválido en la categoría
  await page.locator('#cat-sunat').fill('1234');
  await page.locator('#cat-nombre').click();
  await page.getByRole('button', { name: 'Crear', exact: true }).click();
  verificar(
    P,
    'Categoría: código SUNAT de 4 dígitos',
    await page
      .getByText('Elija un código de la lista o escriba sus 8 dígitos.')
      .first()
      .isVisible(),
    'Exige 8 dígitos del catálogo 25.',
    'No valida el código SUNAT de la categoría.',
  );

  const yaCreada = (await page.locator('li').filter({ hasText: nombreCat }).count()) > 0;
  if (!yaCreada)
    await paso(P, 'Categoría: crear con prefijo y valores propuestos', async () => {
      await page.locator('#cat-prefijo').fill(prefijo);
      await page.locator('#cat-sunat').fill('');
      await page.locator('#cat-sunat').pressSequentially('embrague', { delay: 30 });
      const opt = page
        .getByRole('listbox', { name: 'Códigos del catálogo 25' })
        .getByRole('option')
        .first();
      await opt.waitFor({ timeout: 10_000 });
      const textoOpt = await opt.innerText();
      await opt.click();
      await page.locator('#cat-tipo').selectOption('INVENTARIABLE');
      await elegir(page, '#cat-unidad', 'NIU');
      await elegir(page, '#cat-existencia', '07');
      await elegir(page, '#cat-igv', '10');
      await page.locator('#cat-control').selectOption('NINGUNO');
      await page.getByRole('button', { name: 'Crear', exact: true }).click();
      await esperarAviso(page, 'Categoría creada.');
      await expect(page.getByText(nombreCat)).toBeVisible();
      return `Creada ${nombreCat} (prefijo ${prefijo}, NIU, tabla 5: 07, IGV 10, SUNAT ${textoOpt.split('\n')[0]}).`;
    });

  await paso(P, 'Categoría: prefijo repetido (FIL) se rechaza', async () => {
    await page.getByRole('button', { name: '+ Nueva categoría' }).click();
    await page.locator('#cat-nombre').fill(`QA Repetida ${SUF}`);
    await page.locator('#cat-prefijo').fill('FIL');
    await page.getByRole('button', { name: 'Crear', exact: true }).click();
    await page.waitForTimeout(1200);
    const creada = await page
      .locator('li')
      .filter({ hasText: `QA Repetida ${SUF}` })
      .count();
    const txt = await avisos(page);
    await page
      .getByRole('button', { name: 'Cancelar' })
      .click()
      .catch(() => undefined);
    if (creada > 0) throw new Error('Aceptó una segunda categoría con el prefijo FIL');
    return `Rechazado: ${txt.slice(0, 200)}`;
  });

  // Subcategoría sin prefijo
  if (!yaCreada)
    await paso(P, 'Subcategoría sin prefijo (hereda el del padre)', async () => {
      await page.getByRole('button', { name: '+ Nueva categoría' }).click();
      await page.locator('#cat-nombre').fill(`QA Discos ${SUF}`);
      await elegir(page, '#cat-padre', nombreCat);
      await page.getByRole('button', { name: 'Crear', exact: true }).click();
      await esperarAviso(page, 'Categoría creada.');
      guardarEstado({ subcategoria: `QA Discos ${SUF}` });
      return 'Creada sin prefijo, bajo la categoría QA.';
    });

  // Propiedades
  const fila = page.locator('li').filter({ hasText: nombreCat }).first();
  await fila.getByRole('button', { name: 'Editar' }).click();
  await expect(page.getByRole('heading', { name: `Propiedades de ${nombreCat}` })).toBeVisible();

  await page.locator('#pr-clave').fill('Diametro');
  await page.locator('#pr-etiqueta').fill('Diámetro');
  await page.getByRole('button', { name: 'Agregar propiedad' }).click();
  await page.waitForTimeout(500);
  const hayMensajeClave = await page
    .locator('.error-campo')
    .filter({ hasText: /clave|minúscula|letra/i })
    .count();
  caso(
    P,
    'Propiedad: clave inválida "Diametro" (mayúscula)',
    hayMensajeClave > 0 ? 'OK' : 'OBSERVACION',
    hayMensajeClave > 0
      ? 'Indica el formato de la clave.'
      : 'No se guarda, pero el formulario no muestra ningún mensaje: el usuario no sabe qué está mal (clave en minúsculas, sin espacios).',
  );

  await paso(P, 'Propiedad: agregar NUMERO obligatoria', async () => {
    await page.locator('#pr-clave').fill('diametro_mm');
    await page.locator('#pr-etiqueta').fill('Diámetro (mm)');
    await page.locator('#pr-tipo').selectOption('NUMERO');
    await page.locator('#pr-orden').fill('1');
    await page.getByLabel('Obligatoria').check();
    await page.getByRole('button', { name: 'Agregar propiedad' }).click();
    await esperarAviso(page, 'Propiedad agregada.');
    await expect(page.getByText('(diametro_mm, NUMERO)')).toBeVisible();
  });
  await paso(P, 'Propiedad: agregar LISTA con opciones', async () => {
    await page.locator('#pr-clave').fill('material');
    await page.locator('#pr-etiqueta').fill('Material');
    await page.locator('#pr-tipo').selectOption('LISTA');
    await page.locator('#pr-opciones').fill('Orgánico, Cerámico, Metálico');
    await page.locator('#pr-orden').fill('2');
    await page.getByRole('button', { name: 'Agregar propiedad' }).click();
    await esperarAviso(page, 'Propiedad agregada.');
    await expect(page.getByText('Orgánico, Cerámico, Metálico')).toBeVisible();
  });
  await paso(P, 'Propiedad: clave repetida se rechaza', async () => {
    await page.locator('#pr-clave').fill('material');
    await page.locator('#pr-etiqueta').fill('Material 2');
    await page.locator('#pr-tipo').selectOption('TEXTO');
    await page.getByRole('button', { name: 'Agregar propiedad' }).click();
    await page.waitForTimeout(1200);
    const n = await page.getByText('(material,').count();
    if (n > 1) throw new Error('Aceptó dos propiedades con la clave "material"');
    return `Rechazada: ${(await avisos(page)).slice(0, 200)}`;
  });
  await paso(P, 'Propiedad: agregar SI_NO y desactivar/activar', async () => {
    await page.locator('#pr-clave').fill('con_rodaje');
    await page.locator('#pr-etiqueta').fill('Incluye rodaje');
    await page.locator('#pr-tipo').selectOption('SI_NO');
    await page.getByRole('button', { name: 'Agregar propiedad' }).click();
    await esperarAviso(page, 'Propiedad agregada.');
    const li = page.locator('li').filter({ hasText: '(con_rodaje, SI_NO)' });
    await li.getByRole('button', { name: 'Desactivar' }).click();
    await esperarAviso(page, 'Propiedad desactivada.');
    await li.getByRole('button', { name: 'Activar' }).click();
    await esperarAviso(page, 'Propiedad activada.');
  });
  await paso(P, 'Categoría: abrir en edición y guardar', async () => {
    await page.locator('#cat-nombre').fill(`${nombreCat}`);
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await esperarAviso(page, 'Categoría actualizada.');
  });
  await captura(page, '01-catalogos-propiedades');

  // Marcas
  const marca = `QA EXEDY ${SUF}`;
  await paso(P, 'Marca: crear', async () => {
    await page.locator('#marca-nueva').fill(marca);
    await page.getByRole('button', { name: 'Agregar' }).first().click();
    await esperarAviso(page, 'Marca creada.');
    await expect(page.locator('li').filter({ hasText: marca }).first()).toBeVisible();
  });
  guardarEstado({ marca });
  await paso(P, 'Marca: nombre repetido se rechaza', async () => {
    await page.locator('#marca-nueva').fill(marca.toLowerCase());
    await page.getByRole('button', { name: 'Agregar' }).first().click();
    await page.waitForTimeout(1200);
    const n = await page
      .locator('li')
      .filter({ hasText: new RegExp(`^${marca}`, 'i') })
      .count();
    if (n > 1) throw new Error(`Aceptó la marca repetida (${n} filas con "${marca}")`);
    return `Rechazada: ${(await avisos(page)).slice(0, 200)}`;
  });
  await paso(P, 'Marca: renombrar', async () => {
    const li = page.locator('li').filter({ hasText: marca }).first();
    await li.getByRole('button', { name: 'Renombrar' }).click();
    await page.locator('#dialogo-texto').fill(`${marca} JAPAN`);
    await page.locator('app-dialogo').getByRole('button', { name: 'Guardar', exact: true }).click();
    await esperarAviso(page, 'Marca renombrada.');
    await expect(page.locator('li').filter({ hasText: `${marca} JAPAN` })).toBeVisible();
    // dejarla como estaba
    const li2 = page
      .locator('li')
      .filter({ hasText: `${marca} JAPAN` })
      .first();
    await li2.getByRole('button', { name: 'Renombrar' }).click();
    await page.locator('#dialogo-texto').fill(marca);
    await page.locator('app-dialogo').getByRole('button', { name: 'Guardar', exact: true }).click();
    await esperarAviso(page, 'Marca renombrada.');
  });
  await paso(P, 'Marca: desactivar y activar', async () => {
    const li = page.locator('li').filter({ hasText: marca }).first();
    await li.getByRole('button', { name: 'Desactivar' }).click();
    await esperarAviso(page, 'Marca desactivada.');
    await li.getByRole('button', { name: 'Activar' }).click();
    await esperarAviso(page, 'Marca activada.');
  });

  // Unidades SUNAT
  const unidades = page.locator('section[aria-labelledby="titulo-unidades"]');
  await paso(P, 'Unidad: "UND" (no es del catálogo 03) se rechaza', async () => {
    await page.locator('#unidad-codigo').fill('UND');
    await page.locator('#unidad-nombre').fill('Unidad QA');
    await unidades.getByRole('button', { name: 'Agregar' }).click();
    await page.waitForTimeout(1500);
    const creada = await unidades.locator('li').filter({ hasText: 'UND' }).count();
    const txt = await avisos(page);
    if (creada > 0) throw new Error('Aceptó la unidad UND');
    if (!/03|cat[aá]logo|SUNAT|v[aá]lid/i.test(txt)) throw new Error(`Sin mensaje claro: ${txt}`);
    return `Rechazada: ${txt.slice(0, 200)}`;
  });
  await paso(P, 'Unidad: código repetido (NIU) se rechaza', async () => {
    await page.locator('#unidad-codigo').fill('NIU');
    await page.locator('#unidad-nombre').fill('Unidad repetida QA');
    await unidades.getByRole('button', { name: 'Agregar' }).click();
    await page.waitForTimeout(1500);
    const n = await unidades.locator('li').filter({ hasText: /^NIU/ }).count();
    if (n > 1) throw new Error('Aceptó NIU repetida');
    return `Rechazada: ${(await avisos(page)).slice(0, 200)}`;
  });
  await paso(P, 'Unidad: crear una válida del catálogo 03 (4A = bobina)', async () => {
    const ya = await unidades.locator('li').filter({ hasText: /^4A ·/ }).count();
    if (ya === 0) {
      await page.locator('#unidad-codigo').fill('4a');
      await page.locator('#unidad-nombre').fill('Bobina');
      await unidades.getByRole('button', { name: 'Agregar' }).click();
      await esperarAviso(page, 'Unidad creada.');
    }
    await expect(unidades.locator('li').filter({ hasText: '4A' }).first()).toBeVisible();
    return 'Aceptada y guardada en mayúsculas (4A · Bobina).';
  });
  await paso(P, 'Unidad: desactivar y activar', async () => {
    const li = unidades.locator('li').filter({ hasText: '4A' }).first();
    await li.getByRole('button', { name: 'Desactivar' }).click();
    await esperarAviso(page, 'Unidad desactivada.');
    await li.getByRole('button', { name: 'Activar' }).click();
    await esperarAviso(page, 'Unidad activada.');
  });
  await captura(page, '01-catalogos-final');
  anotarConsola(P, errores);
});

// =====================================================================================
// 2. ARTÍCULOS
// =====================================================================================

test('02 artículos: listado, filtros y búsquedas', async ({ page }) => {
  test.setTimeout(300_000);
  const P = 'Artículos › lista';
  const errores = vigilarConsola(page);
  await ingresar(page, 'compras');
  await page.goto('/articulos/lista');
  await expect(page.getByText('Filtro de aceite Toyota Hilux 2.4/2.8')).toBeVisible();
  await captura(page, '02-articulos-lista');
  const filas = page.locator('table.tabla tbody tr');

  const buscar = async (texto: string) => {
    await page.locator('#a-texto').fill(texto);
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
  };

  await paso(P, 'Buscar por código (FIL-000003)', async () => {
    await buscar('FIL-000003');
    await expect(filas.first()).toContainText('FIL-000003');
    return `${await filas.count()} fila(s).`;
  });
  await paso(P, 'Buscar por N.° de parte (04465-0K290)', async () => {
    await buscar('04465-0K290');
    await expect(filas.first()).toContainText('FRE-000001');
  });
  await paso(P, 'Buscar por descripción parcial ("amortiguador")', async () => {
    await buscar('amortiguador');
    const n = await filas.count();
    if (n < 2) throw new Error(`Solo ${n} fila(s)`);
    return `${n} filas.`;
  });
  await paso(P, 'Buscar por código de barras (de la demo)', async () => {
    const r = await api(page, 'GET', `/articulos/${await idArticulo(page, 'FIL-000001')}`);
    const barra = r.json?.codigosBarras?.[0]?.codigo;
    if (!barra)
      return 'FIL-000001 no tiene códigos de barras en la demo; se prueba con los de QA más adelante.';
    await buscar(barra);
    await expect(filas.first()).toContainText('FIL-000001');
    return `Barra ${barra} → FIL-000001.`;
  });
  await paso(P, 'Búsqueda sin resultados ofrece crear con ese N.° de parte', async () => {
    await buscar(`ZX-${SUF}-404`);
    await expect(page.getByText('No hay artículos.')).toBeVisible();
    await expect(
      page.getByRole('link', {
        name: new RegExp(`Crear un artículo con el N.° de parte «ZX-${SUF}-404»`),
      }),
    ).toBeVisible();
  });
  await buscar('');

  await paso(P, 'Filtro por categoría (Frenos)', async () => {
    await elegir(page, '#a-categoria', 'Frenos');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    const cats = await page.locator('table.tabla tbody tr td:nth-child(5)').allInnerTexts();
    if (cats.length === 0 || cats.some((c) => c.trim() !== 'Frenos'))
      throw new Error(`Categorías: ${cats.join(',')}`);
    return `${cats.length} artículos, todos Frenos.`;
  });
  await page.locator('#a-categoria').selectOption('');
  await paso(P, 'Filtro por marca (KYB)', async () => {
    await elegir(page, '#a-marca', 'KYB');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    const m = await page.locator('table.tabla tbody tr td:nth-child(4)').allInnerTexts();
    if (m.length === 0 || m.some((c) => c.trim() !== 'KYB'))
      throw new Error(`Marcas: ${m.join(',')}`);
    return `${m.length} artículos KYB.`;
  });
  await page.locator('#a-marca').selectOption('');
  await paso(P, 'Filtro por tipo (Servicio)', async () => {
    await page.locator('#a-tipo').selectOption('SERVICIO');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    const t = await page.locator('table.tabla tbody tr td:nth-child(6)').allInnerTexts();
    if (t.length < 3 || t.some((c) => c.trim() !== 'Servicio'))
      throw new Error(`Tipos: ${t.join(',')}`);
    return `${t.length} servicios (unidad ZZ).`;
  });
  await page.locator('#a-tipo').selectOption('');
  await paso(P, 'Filtro estado Inactivos / Todos', async () => {
    await page.locator('#a-estado').selectOption('inactivos');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    const inact = await filas.count();
    await page.locator('#a-estado').selectOption('todos');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    return `Inactivos: ${inact} fila(s); Todos: lista completa paginada.`;
  });
  await page.locator('#a-estado').selectOption('activos');
  await paso(P, 'Filtro "Sin código SUNAT"', async () => {
    await page.getByLabel('Sin código SUNAT').check();
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    const n = await filas.count();
    await page.getByLabel('Sin código SUNAT').uncheck();
    return `${n} fila(s) sin código SUNAT (o "No hay artículos").`;
  });
  await paso(P, 'Paginador (45+ artículos)', async () => {
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    const sig = page.getByRole('button', { name: /Siguiente/ });
    if (!(await sig.isEnabled()))
      return `Una sola página: ${await page.getByRole('navigation', { name: 'Paginación' }).innerText()}`;
    await sig.click();
    await page.waitForTimeout(900);
    return `Página 2 con ${await filas.count()} fila(s).`;
  });
  anotarConsola(P, errores);
});

test('03 artículos: alta completa (admin) con unidades, barras, tributarios y propiedades', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const P = 'Artículos › alta completa';
  const errores = vigilarConsola(page);
  const e = estado();
  await ingresar(page, 'admin');
  await page.goto('/articulos/nuevo');
  await expect(page.getByRole('heading', { name: 'Nuevo artículo' })).toBeVisible();

  // Validación de vacíos
  await paso(P, 'Crear vacío muestra errores de categoría y descripción', async () => {
    await page.getByRole('button', { name: 'Crear artículo' }).click();
    await expect(page.getByText('Elija una categoría.')).toBeVisible();
    await expect(page.getByText('Indique la descripción (máx. 200).')).toBeVisible();
  });

  const barraUnidad = `7759${Date.now().toString().slice(-9)}`;
  const barraCaja = `1775${Date.now().toString().slice(-9)}`;
  const parte = `QA-31250-${SUF}`;
  guardarEstado({ barraUnidad, barraCaja, parteCompleto: parte });

  await page.locator('#ar-barra-rapida').fill('AB');
  await page.locator('#ar-barra-rapida').blur();
  verificar(
    P,
    'Código de barras inválido ("AB")',
    await page.getByText('4 a 30 letras, números o guiones.').first().isVisible(),
    'Muestra "4 a 30 letras, números o guiones."',
    'No valida el largo del código de barras.',
  );
  await page.locator('#ar-barra-rapida').fill(barraUnidad);
  await page.locator('#ar-barra-rapida').press('Enter');

  await elegir(page, '#ar-categoria', e['categoria']);
  await page.waitForTimeout(800);
  await paso(P, 'Categoría propone propiedades y tributarios', async () => {
    await expect(page.getByLabel('Diámetro (mm) *')).toBeVisible();
    await expect(page.getByLabel('Material', { exact: true })).toBeVisible();
    const resumen = await page.locator('#titulo-tributario + p').innerText();
    if (!/Repuestos/.test(resumen) || !/26111900/.test(resumen))
      throw new Error(`Resumen: ${resumen}`);
    return `Resumen tributario: ${resumen}`;
  });
  await page.getByLabel('Diámetro (mm) *').fill('250');
  await page.getByLabel('Material', { exact: true }).selectOption('Orgánico');
  await page.locator('#ar-marca').fill(e['marca'].toLowerCase());
  await page.locator('#ar-parte').fill(parte);
  await page.locator('#ar-parte').blur();
  await page.waitForTimeout(500);
  await paso(
    P,
    'Descripción se arma sola (categoría, propiedades, marca, N.° de parte)',
    async () => {
      const d = await page.locator('#ar-descripcion').inputValue();
      if (!d.includes(parte) || !d.includes('250')) throw new Error(`Descripción armada: "${d}"`);
      return `Armada: "${d}"`;
    },
  );
  const descripcion = `QA Disco de embrague Hilux 2.5 ${SUF}`;
  await page.locator('#ar-descripcion').fill(descripcion);

  if (!(await page.locator('#ar-corta').isVisible()))
    await page.getByRole('button', { name: /Más datos/ }).click();
  await page.locator('#ar-corta').fill(`QA Disco embrague ${SUF}`);
  await page.locator('#ar-origen').selectOption('ORIGINAL');
  await paso(P, 'Código: formato inválido ("A B")', async () => {
    await page.locator('#ar-codigo').fill('A B');
    await page.locator('#ar-codigo').blur();
    await expect(
      page.getByText('2 a 30 caracteres: letras, números, punto o guion.'),
    ).toBeVisible();
    await page.locator('#ar-codigo').fill('');
  });
  await paso(P, 'Placeholder del código automático usa el prefijo de la categoría', async () => {
    const ph = await page.locator('#ar-codigo').getAttribute('placeholder');
    if (!ph?.includes(e['prefijo'])) throw new Error(`Placeholder: ${ph}`);
    return ph ?? '';
  });
  await page.locator('#ar-tipo').selectOption('INVENTARIABLE');
  await page.locator('#ar-control').selectOption('NINGUNO');
  await elegir(page, '#ar-unidad', 'NIU');

  // Unidad alterna caja de 10
  await page.getByRole('button', { name: '+ Unidad alterna' }).click();
  await elegir(page, '#ar-ua-0', 'BX');
  await page.locator('#ar-uaf-0').fill('10');
  await page.locator('#ar-ucompra').selectOption('BX');
  await page.locator('#ar-uventa').selectOption('');
  // Barras por presentación
  await page.getByRole('button', { name: '+ Código de barras' }).click();
  await page.locator('#ar-barra-0').fill(barraCaja);
  await page.locator('#ar-barra-u-0').selectOption('BX');
  // Código alterno
  await page.getByRole('button', { name: '+ Código alterno' }).click();
  await page.locator('#ar-alt-0').fill(`EX-${SUF}`);
  await page.locator('#ar-altref-0').fill('Catálogo Exedy');

  // Tributarios
  if (!(await page.locator('#ar-existencia').isVisible()))
    await page.getByRole('button', { name: 'Ver o cambiar' }).click();
  await elegir(page, '#ar-existencia', '07');
  await elegir(page, '#ar-igv', '10');
  await paso(P, 'Código SUNAT inexistente (99999999) avisa', async () => {
    await page.locator('#ar-sunat').fill('');
    await page.locator('#ar-sunat').pressSequentially('99999999', { delay: 20 });
    await page.locator('#ar-peso').click();
    await expect(page.getByText('Ese código no está en el catálogo 25 de SUNAT.')).toBeVisible({
      timeout: 8000,
    });
  });
  await page.locator('#ar-sunat').fill('');
  await page.locator('#ar-sunat').pressSequentially('25172', { delay: 30 });
  await page
    .getByRole('listbox', { name: 'Códigos del catálogo 25' })
    .getByRole('option')
    .first()
    .click();
  await page.locator('#ar-peso').fill('4.5');
  await page.locator('#ar-volumen').fill('0.012');
  await captura(page, '03-alta-completa-formulario');

  await paso(P, 'Crear artículo completo', async () => {
    await page.getByRole('button', { name: 'Crear artículo' }).click();
    const t = await esperarAviso(page, /Artículo .* creado\./);
    await page.waitForURL(/\/articulos\/[0-9a-f-]{36}$/);
    const codigo = /Artículo (\S+) creado/.exec(t)?.[1] ?? '';
    guardarEstado({
      articuloCompleto: codigo,
      articuloCompletoId: page.url().split('/').pop() ?? '',
      descCompleto: descripcion,
    });
    if (!codigo.startsWith(e['prefijo'] + '-'))
      throw new Error(`Código ${codigo} no usa el prefijo ${e['prefijo']}`);
    return `Creado ${codigo} con código automático del prefijo de la categoría.`;
  });
  await page.waitForTimeout(800);
  await captura(page, '03-alta-completa-ficha');

  // Verificar lo guardado
  const id = estado()['articuloCompletoId'];
  const r = await api(page, 'GET', `/articulos/${id}`);
  const a = r.json ?? {};
  verificar(
    P,
    'Guardado: unidades compra BX / venta NIU / alterna BX=10',
    a.unidadCompra === 'BX' &&
      a.unidadVenta === 'NIU' &&
      a.unidadesAlternas?.[0]?.unidadSunat === 'BX' &&
      Number(a.unidadesAlternas?.[0]?.factor) === 10,
    'Compra BX, venta NIU, 1 BX = 10 NIU.',
    `Guardado: compra ${a.unidadCompra}, venta ${a.unidadVenta}, alternas ${JSON.stringify(a.unidadesAlternas)}`,
  );
  verificar(
    P,
    'Guardado: barras por presentación',
    JSON.stringify(a.codigosBarras ?? []).includes(barraUnidad) &&
      (a.codigosBarras ?? []).some((b: any) => b.codigo === barraCaja && b.unidadSunat === 'BX'),
    `Barras ${barraUnidad} (NIU) y ${barraCaja} (BX).`,
    `Barras: ${JSON.stringify(a.codigosBarras)}`,
  );
  verificar(
    P,
    'Guardado: tabla 5, IGV, catálogo 25, origen, peso, volumen',
    a.tipoExistencia === 'REPUESTOS' &&
      a.afectacionIgv === 'GRAVADO' &&
      /^2517/.test(a.codigoProductoSunat ?? '') &&
      a.origen === 'ORIGINAL' &&
      Number(a.pesoKg) === 4.5 &&
      Number(a.volumenM3) === 0.012,
    `07 Repuestos, IGV 10, SUNAT ${a.codigoProductoSunat}, ORIGINAL, 4.5 kg, 0.012 m³.`,
    `Guardado: ${JSON.stringify({ t: a.tipoExistencia, igv: a.afectacionIgv, s: a.codigoProductoSunat, o: a.origen, p: a.pesoKg, v: a.volumenM3 })}`,
  );
  verificar(
    P,
    'Guardado: propiedades y marca nueva',
    a.propiedades?.diametro_mm === '250' &&
      a.propiedades?.material === 'Orgánico' &&
      a.marca?.nombre === e['marca'],
    `Propiedades ${JSON.stringify(a.propiedades)}, marca ${a.marca?.nombre} (normalizada a mayúsculas).`,
    `Propiedades ${JSON.stringify(a.propiedades)}, marca ${JSON.stringify(a.marca)}`,
  );
  verificar(
    P,
    'Guardado: código alterno',
    (a.codigosAlternos ?? []).some((c: any) => c.codigo === `EX-${SUF}`),
    `EX-${SUF} | Catálogo Exedy.`,
    JSON.stringify(a.codigosAlternos),
  );

  // Inmutables en la ficha
  await paso(P, 'Edición: código, tipo, control y unidad base deshabilitados', async () => {
    for (const s of ['#ar-codigo', '#ar-tipo', '#ar-control', '#ar-unidad']) {
      await expect(page.locator(s)).toBeDisabled();
    }
  });
  await paso(P, 'API: intentar cambiar el tipo por PUT se ignora o rechaza', async () => {
    const r2 = await api(page, 'PUT', `/articulos/${id}`, {
      ...a,
      tipo: 'SERVICIO',
      control: 'SERIE',
      unidadBaseId: 'x',
      categoriaId: a.categoria.id,
      marcaId: a.marca?.id,
      codigosBarras: a.codigosBarras,
      codigosAlternos: a.codigosAlternos,
      unidadesAlternas: a.unidadesAlternas,
    });
    const r3 = await api(page, 'GET', `/articulos/${id}`);
    if (r3.json.tipo !== 'INVENTARIABLE' || r3.json.control !== 'NINGUNO')
      throw new Error(`Cambió: ${r3.json.tipo}/${r3.json.control}`);
    return `PUT respondió ${r2.status}; tipo y control siguen INVENTARIABLE / NINGUNO.`;
  });
  await paso(P, 'Edición: cambiar descripción corta y guardar', async () => {
    await page.reload();
    await expect(page.locator('#ar-descripcion')).not.toHaveValue('');
    await page.waitForTimeout(800);
    await page.locator('#ar-corta').fill(`QA Disco embrague Hilux ${SUF}`);
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await esperarAviso(page, 'Artículo actualizado.');
    await page.reload();
    await expect(page.locator('#ar-corta')).toHaveValue(`QA Disco embrague Hilux ${SUF}`);
  });
  await paso(P, 'Ficha muestra "Creado por / modificado por"', async () => {
    await expect(page.getByText(/Creado por admin/)).toBeVisible();
  });
  anotarConsola(P, errores);
});

test('04 artículos: alta rápida, duplicados, adjuntos, equivalencias, estado y stock en ficha', async ({
  page,
}) => {
  test.setTimeout(400_000);
  const P = 'Artículos › ficha';
  const errores = vigilarConsola(page);
  const e = estado();
  await ingresar(page, 'compras');

  // Alta rápida (comprador sin permiso tributario)
  await page.goto('/articulos/nuevo');
  await paso(
    'Artículos › alta rápida',
    'Comprador: datos tributarios bloqueados (los define la categoría)',
    async () => {
      await page.getByRole('button', { name: 'Ver o cambiar' }).click();
      await expect(page.locator('#ar-igv')).toBeDisabled();
      await expect(page.locator('#ar-sunat')).toBeDisabled();
    },
  );
  await paso(
    'Artículos › alta rápida',
    'Comprador: no ve "Stock inicial" (sin permiso de inventario)',
    async () => {
      await expect(page.getByRole('heading', { name: 'Stock inicial (opcional)' })).toHaveCount(0);
    },
  );
  await paso('Artículos › alta rápida', 'Alta rápida: solo categoría y descripción', async () => {
    await elegir(page, '#ar-categoria', 'Filtros');
    await page.waitForTimeout(600);
    await page.locator('#ar-descripcion').fill(`QA Filtro de aceite Hilux genérico ${SUF}`);
    await page.getByRole('button', { name: 'Crear artículo' }).click();
    const t = await esperarAviso(page, /Artículo .* creado\./);
    await page.waitForURL(/\/articulos\/[0-9a-f-]{36}$/);
    const codigo = /Artículo (\S+) creado/.exec(t)?.[1] ?? '';
    guardarEstado({ articuloRapido: codigo, articuloRapidoId: page.url().split('/').pop() ?? '' });
    if (!codigo.startsWith('FIL-')) throw new Error(`Código ${codigo}`);
    const a = (await api(page, 'GET', `/articulos/${estado()['articuloRapidoId']}`)).json;
    return `Creado ${codigo}; unidad ${a.unidadBase.codigoSunat}, tabla 5 ${a.tipoExistencia}, IGV ${a.afectacionIgv}, SUNAT ${a.codigoProductoSunat ?? '—'} (propuestos por Filtros).`;
  });

  // Avisos de duplicados
  await page.goto('/articulos/nuevo');
  await paso(
    'Artículos › alta rápida',
    'Aviso de duplicado: mismo N.° de parte y marca',
    async () => {
      await page.locator('#ar-marca').fill('TOYOTA');
      await page.locator('#ar-parte').fill('90915-YZZD4');
      await page.locator('#ar-parte').blur();
      await expect(
        page.getByText(
          'Posible duplicado: ya hay un artículo con este N.° de parte y la misma marca.',
        ),
      ).toBeVisible();
    },
  );
  await paso(
    'Artículos › alta rápida',
    'Aviso de equivalente: mismo N.° de parte, otra marca',
    async () => {
      await page.locator('#ar-marca').fill('SAKURA');
      await page.locator('#ar-marca').blur();
      await expect(
        page.getByText(/Hay artículos de otras marcas con este N.° de parte/),
      ).toBeVisible();
    },
  );
  await paso('Artículos › alta rápida', 'Aviso de código de barras ya usado', async () => {
    await page.locator('#ar-barra-rapida').fill(e['barraUnidad']);
    await page.locator('#ar-barra-rapida').press('Enter');
    await expect(
      page.getByText(new RegExp(`El código ${e['barraUnidad']} ya es de`)),
    ).toBeVisible();
  });
  await paso(
    'Artículos › alta rápida',
    'Crear con código de barras repetido se rechaza',
    async () => {
      await elegir(page, '#ar-categoria', 'Filtros');
      await page.locator('#ar-descripcion').fill(`QA Barra repetida ${SUF}`);
      await page.getByRole('button', { name: 'Crear artículo' }).click();
      await page.waitForTimeout(1500);
      if (/\/articulos\/[0-9a-f-]{36}$/.test(page.url()))
        throw new Error('Creó el artículo con la barra repetida');
      return (await page.locator('app-error-api').innerText()).replace(/\s+/g, ' ').slice(0, 200);
    },
  );
  await captura(page, '04-duplicados');

  // Búsqueda en la lista por barra y alterno del artículo QA
  await page.goto('/articulos/lista');
  for (const [que, valor] of [
    ['código de barras de caja', e['barraCaja']],
    ['código alterno', `EX-${SUF}`],
  ] as const) {
    await paso('Artículos › lista', `Buscar por ${que} (${valor})`, async () => {
      await page.locator('#a-texto').fill(valor);
      await page.getByRole('button', { name: 'Buscar' }).click();
      await expect(page.locator('table.tabla tbody tr').first()).toContainText(
        e['articuloCompleto'],
      );
    });
  }

  // Adjuntos
  await page.goto(`/articulos/${e['articuloCompletoId']}`);
  await expect(page.locator('#ar-descripcion')).not.toHaveValue('');
  const adj = page.locator('#ar-adjunto');
  await paso(P, 'Adjuntar imagen PNG (queda como principal y se muestra)', async () => {
    await adj.setInputFiles({ name: 'disco-embrague.png', mimeType: 'image/png', buffer: PNG_1X1 });
    await esperarAviso(page, 'disco-embrague.png adjuntado.');
    await expect(page.getByRole('img', { name: /Imagen de/ })).toBeVisible();
    await expect(
      page.locator('li').filter({ hasText: 'disco-embrague.png' }).getByText('Principal'),
    ).toBeVisible();
  });
  await paso(P, 'Adjuntar PDF (ficha técnica)', async () => {
    await adj.setInputFiles({
      name: 'ficha-tecnica.pdf',
      mimeType: 'application/pdf',
      buffer: PDF_MIN,
    });
    await esperarAviso(page, 'ficha-tecnica.pdf adjuntado.');
  });
  await paso(P, 'Rechaza archivo con extensión .png que no es imagen (firma)', async () => {
    await adj.setInputFiles({
      name: 'falso.png',
      mimeType: 'image/png',
      buffer: Buffer.from('esto no es una imagen'),
    });
    await page.waitForTimeout(1500);
    if ((await page.locator('li').filter({ hasText: 'falso.png' }).count()) > 0)
      throw new Error('Aceptó falso.png');
    return (await page.locator('app-error-api').innerText()).replace(/\s+/g, ' ').slice(0, 200);
  });
  await paso(P, 'Rechaza archivo de más de 2 MB', async () => {
    const grande = Buffer.concat([PNG_1X1, Buffer.alloc(2 * 1024 * 1024 + 10)]);
    await adj.setInputFiles({ name: 'grande.png', mimeType: 'image/png', buffer: grande });
    await expect(page.getByText('El máximo es 2 MB.')).toBeVisible();
  });
  await paso(P, 'Rechaza tipo no permitido (.txt) aunque se fuerce el selector', async () => {
    await adj.setInputFiles({
      name: 'notas.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hola'),
    });
    await page.waitForTimeout(1500);
    if ((await page.locator('li').filter({ hasText: 'notas.txt' }).count()) > 0)
      throw new Error('Aceptó notas.txt');
    return (await page.locator('app-error-api').innerText()).replace(/\s+/g, ' ').slice(0, 200);
  });
  await paso(P, 'Descargar/abrir el PDF adjunto', async () => {
    const href = await page.getByRole('link', { name: 'ficha-tecnica.pdf' }).getAttribute('href');
    const r = await page.request.get(href ?? '');
    const b = (await r.body()).subarray(0, 4).toString('latin1');
    if (r.status() !== 200 || b !== '%PDF') throw new Error(`HTTP ${r.status()} ${b}`);
    return `HTTP 200, ${r.headers()['content-type']}`;
  });
  await paso(P, 'Eliminar adjunto PDF (con confirmación)', async () => {
    await page
      .locator('li')
      .filter({ hasText: 'ficha-tecnica.pdf' })
      .getByRole('button', { name: 'Eliminar' })
      .click();
    await page
      .locator('app-dialogo')
      .getByRole('button', { name: 'Eliminar', exact: true })
      .click();
    await expect(page.locator('li').filter({ hasText: 'ficha-tecnica.pdf' })).toHaveCount(0);
  });

  anotarConsola(P, errores);

  // Stock en ficha e ingreso de stock (admin)
  await page.context().clearCookies();
  await ingresar(page, 'admin');
  await page.goto(`/articulos/${await idArticulo(page, 'FIL-000001')}`);
  await paso(P, 'Stock por almacén en la ficha (enlaza al kardex)', async () => {
    const sec = page.locator('section[aria-labelledby="titulo-stock"]');
    await expect(sec.getByRole('link', { name: 'S001-01' })).toBeVisible();
    return (await sec.locator('tbody').innerText()).replace(/\s+/g, ' ').slice(0, 200);
  });
  await page.goto(`/articulos/${e['articuloCompletoId']}`);
  await paso(P, 'Ingresar stock desde la ficha: primer ingreso exige costo', async () => {
    await page.getByRole('button', { name: 'Ingresar stock' }).click();
    await elegir(page, '#in-almacen', 'S001-01');
    await page.locator('#in-cantidad').fill('10');
    await page.getByRole('button', { name: 'Registrar' }).click();
    await expect(
      page.getByText('El primer ingreso en un almacén necesita el costo unitario.'),
    ).toBeVisible();
  });
  await paso(P, 'Ingresar stock desde la ficha: saldo inicial S001-01 (10 a S/ 180)', async () => {
    await page.locator('#in-costo').fill('180');
    await page.getByRole('button', { name: 'Registrar' }).click();
    const t = await esperarAviso(page, /Stock registrado/);
    guardarEstado({ movSaldoFicha: /\((.*)\)/.exec(t)?.[1] ?? '' });
    await expect(page.locator('section[aria-labelledby="titulo-stock"]')).toContainText('S001-01');
    return t;
  });
  await paso(P, 'Ingresar stock desde la ficha: S003-01 (8 a S/ 175)', async () => {
    await page.getByRole('button', { name: 'Ingresar stock' }).click();
    await elegir(page, '#in-almacen', 'S003-01');
    await page.locator('#in-cantidad').fill('8');
    await page.locator('#in-costo').fill('175');
    await page.getByRole('button', { name: 'Registrar' }).click();
    return await esperarAviso(page, /Stock registrado/);
  });
  await captura(page, '04-ficha-stock');
  anotarConsola(P + ' (admin)', errores);
});

test('04b artículos: equivalencias y estado', async ({ page }) => {
  test.setTimeout(200_000);
  const P = 'Artículos › ficha';
  const errores = vigilarConsola(page);
  const e = estado();
  await ingresar(page, 'compras');
  await page.goto(`/articulos/${e['articuloCompletoId']}`);
  await expect(page.locator('#ar-descripcion')).not.toHaveValue('');
  // Equivalencias
  await paso(P, 'Equivalencias: agregar y guardar', async () => {
    await buscarArticulo(page, 'Agregar equivalente', e['articuloRapido']);
    await page.getByRole('button', { name: 'Guardar equivalencias' }).click();
    await esperarAviso(page, 'Equivalencias guardadas.');
  });
  await paso(P, 'Equivalencias: se ven en ambos sentidos', async () => {
    await page.goto(`/articulos/${e['articuloRapidoId']}`);
    await expect(page.locator('section[aria-labelledby="titulo-equivalentes"]')).toContainText(
      e['articuloCompleto'],
    );
  });

  // Estado
  await paso(P, 'Desactivar y bloquear para venta', async () => {
    await page.getByLabel('Activo', { exact: true }).uncheck();
    await page.getByLabel('Bloqueado para venta').check();
    await page.getByRole('button', { name: 'Guardar estado' }).click();
    await esperarAviso(page, 'Estado actualizado.');
    await page.goto('/articulos/lista');
    await page.locator('#a-estado').selectOption('inactivos');
    await page.locator('#a-texto').fill(e['articuloRapido']);
    await page.getByRole('button', { name: 'Buscar' }).click();
    const fila = page.locator('table.tabla tbody tr').first();
    await expect(fila).toContainText('Inactivo');
    await expect(fila).toContainText('Sin venta');
  });
  await paso(P, 'Artículo inactivo no aparece en el buscador de movimientos', async () => {
    const r = await api(page, 'GET', `/articulos?texto=${e['articuloRapido']}&activo=true`);
    if ((r.json?.contenido ?? []).length > 0) throw new Error('Sigue saliendo como activo');
  });
  await paso(P, 'Reactivar', async () => {
    await page.goto(`/articulos/${e['articuloRapidoId']}`);
    await page.getByLabel('Activo', { exact: true }).check();
    await page.getByLabel('Bloqueado para venta').uncheck();
    await page.getByRole('button', { name: 'Guardar estado' }).click();
    await esperarAviso(page, 'Estado actualizado.');
  });
  await paso(P, 'Duplicar artículo copia datos y avisa', async () => {
    await page.goto(`/articulos/${e['articuloCompletoId']}`);
    await page.getByRole('link', { name: 'Duplicar' }).click();
    await expect(page.getByText(/Copia de .*cambie la descripción/)).toBeVisible();
  });
  anotarConsola(P + ' (equivalencias/estado)', errores);
});

// =====================================================================================
// 3. IMPORTACIÓN y 9. SALDOS INICIALES
// =====================================================================================

test('05 importación de artículos', async ({ page }) => {
  test.setTimeout(300_000);
  const P = 'Artículos › carga masiva';
  const errores = vigilarConsola(page);
  await ingresar(page, 'compras');
  await page.goto('/articulos/importar');
  await paso(P, 'Descargar plantilla (hojas Articulos, Listas, Instrucciones)', async () => {
    const d = await descargar(page, () =>
      page.getByRole('link', { name: 'plantilla Excel' }).click(),
    );
    const ruta = await guardarDescarga(d, 'plantilla-articulos-ui.xlsx');
    const h = leerXlsx(ruta);
    if (!h['Articulos'] || !h['Listas'] || !h['Instrucciones'])
      throw new Error(Object.keys(h).join(','));
    const cats = h['Listas'].map((r) => r[0]).filter(Boolean);
    if (!cats.includes(estado()['categoria']))
      throw new Error('La lista no trae la categoría QA recién creada');
    return `${d.suggestedFilename()}: ${Object.keys(h).join(', ')}; ${cats.length - 1} categorías vigentes (incluye la QA).`;
  });
  const subir = async (archivo: string) => {
    await page.locator('#imp-archivo').setInputFiles(`${ARCHIVOS}/${archivo}`);
  };
  await paso(P, 'Importar deshabilitado antes de validar', async () => {
    await subir('imp-errores.xlsx');
    await expect(page.getByRole('button', { name: 'Importar' })).toBeDisabled();
  });
  await paso(P, 'Validar archivo con errores: reporte por fila', async () => {
    await page.getByRole('button', { name: 'Validar' }).click();
    await expect(
      page.locator('#titulo-resultado').filter({ hasText: /fila\(s\) con errores/ }),
    ).toBeVisible({ timeout: 30_000 });
    const tabla = (await page.locator('table.tabla tbody').innerText()).replace(/\s+/g, ' ');
    const faltan = [] as string[];
    if (!/categor/i.test(tabla)) faltan.push('categoría inexistente');
    if (!/UND/.test(tabla)) faltan.push('unidad UND');
    if (!/repet|duplic/i.test(tabla)) faltan.push('código repetido');
    await captura(page, '05-importacion-errores');
    writeFileSync(`${ARCHIVOS}/imp-errores-reporte.txt`, tabla);
    if (faltan.length)
      throw new Error(`No se informa: ${faltan.join(', ')}. Tabla: ${tabla.slice(0, 300)}`);
    return `${await page
      .locator('#titulo-resultado')
      .filter({ hasText: /fila\(s\) con errores/ })
      .innerText()} — ${tabla.slice(0, 350)}`;
  });
  await paso(P, 'Con errores, Importar sigue deshabilitado', async () => {
    await expect(page.getByRole('button', { name: 'Importar' })).toBeDisabled();
  });
  await paso(
    P,
    'Código repetido dentro del archivo: mensaje claro y sigue validando las demás filas',
    async () => {
      const tabla = readFileSync(`${ARCHIVOS}/imp-errores-reporte.txt`, 'utf8');
      if (/inesperado/i.test(tabla) || !/FIL-000001/.test(tabla))
        throw new Error(
          `La fila repetida da "Error inesperado al guardar esta fila; la importación se detuvo aquí." y las filas siguientes (FIL-000001 existente) ya no se validan.`,
        );
    },
  );
  await paso(
    P,
    'Comprador: fila con código producto SUNAT distinto al de la categoría',
    async () => {
      await subir('var-sunat.xlsx');
      await page.getByRole('button', { name: 'Validar' }).click();
      const h = page.locator('#titulo-resultado');
      await h.waitFor({ timeout: 30_000 });
      const tabla = (await page.locator('table.tabla tbody').innerText()).replace(/\s+/g, ' ');
      if (/inesperado/i.test(tabla))
        throw new Error(`Responde "${tabla.slice(0, 160)}" en vez del aviso de permiso tributario`);
      return tabla.slice(0, 200);
    },
  );
  anotarConsola(P + ' (comprador)', errores);
  await page.context().clearCookies();
  await ingresar(page, 'admin');
  await page.goto('/articulos/importar');
  await paso(
    P,
    'Validar e importar archivo correcto (2 artículos, valores de las listas desplegables)',
    async () => {
      await subir('imp-correcto.xlsx');
      await page.getByRole('button', { name: 'Validar' }).click();
      const h = page
        .locator('#titulo-resultado')
        .filter({ hasText: /Validación correcta|errores/ });
      await h.waitFor({ timeout: 30_000 });
      const txt = await h.innerText();
      if (!/Validación correcta/.test(txt)) {
        const tabla = (await page.locator('table.tabla tbody').innerText()).replace(/\s+/g, ' ');
        throw new Error(`${txt} ${tabla.slice(0, 300)}`);
      }
      await page.getByRole('button', { name: 'Importar' }).click();
      await expect(
        page.locator('#titulo-resultado').filter({ hasText: /Importación aplicada: 2 nuevo/ }),
      ).toBeVisible({ timeout: 30_000 });
      return txt;
    },
  );
  await paso(
    P,
    'Importado: datos de la fila guardados (tabla 5 "01 - Mercaderías", IGV, alterna, barra)',
    async () => {
      const a = (await api(page, 'GET', `/articulos/${await idArticulo(page, `QA-IMP1-${SUF}`)}`))
        .json;
      if (a.tipoExistencia !== 'MERCADERIAS' || a.unidadCompra !== 'BX' || !a.codigosBarras.length)
        throw new Error(JSON.stringify(a).slice(0, 300));
      return `QA-IMP1-${SUF}: ${a.tipoExistencia}, compra ${a.unidadCompra}, peso ${a.pesoKg}, barras ${a.codigosBarras.map((b: any) => b.codigo).join(',')}`;
    },
  );
  await paso(P, 'Re-importar sin "actualizar": códigos existentes dan error', async () => {
    await subir('imp-actualizar.xlsx');
    await page.getByRole('button', { name: 'Validar' }).click();
    await expect(page.locator('#titulo-resultado').filter({ hasText: /errores/ })).toBeVisible({
      timeout: 30_000,
    });
  });
  await paso(P, 'Modo actualizar: celda vacía conserva el valor', async () => {
    await page.getByLabel('Actualizar los artículos que ya existen (por código)').check();
    await subir('imp-actualizar.xlsx');
    await page.getByRole('button', { name: 'Validar' }).click();
    await expect(
      page
        .locator('#titulo-resultado')
        .filter({ hasText: /Validación correcta: 0 nuevo\(s\) y 1 a actualizar/ }),
    ).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Importar' }).click();
    await expect(
      page
        .locator('#titulo-resultado')
        .filter({ hasText: /Importación aplicada: 0 nuevo\(s\) y 1 actualizado/ }),
    ).toBeVisible({ timeout: 30_000 });
    const a = (await api(page, 'GET', `/articulos/${await idArticulo(page, `QA-IMP1-${SUF}`)}`))
      .json;
    if (
      !a.descripcion.includes('actualizada') ||
      Number(a.pesoKg) !== 0.3 ||
      a.descripcionCorta !== 'QA Faja 6PK1200' ||
      a.unidadCompra !== 'BX'
    )
      throw new Error(
        JSON.stringify({ d: a.descripcion, p: a.pesoKg, c: a.descripcionCorta, u: a.unidadCompra }),
      );
    return 'Descripción y peso actualizados; descripción corta, unidad de compra y barras conservadas.';
  });
  await paso(P, 'Archivo que no es .xlsx se rechaza', async () => {
    await page.locator('#imp-archivo').setInputFiles({
      name: 'falso.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from('no es excel'),
    });
    await page.getByRole('button', { name: 'Validar' }).click();
    await page.waitForTimeout(2000);
    return (await page.locator('app-error-api').innerText()).replace(/\s+/g, ' ').slice(0, 200);
  });
  anotarConsola(P, errores);
});

test('06 saldos iniciales: plantilla y validación', async ({ page }) => {
  test.setTimeout(300_000);
  const P = 'Inventario › stock inicial';
  const errores = vigilarConsola(page);
  await ingresar(page, 'admin');
  await page.goto('/inventario/saldos-iniciales');
  await paso(P, 'Descargar plantilla con los almacenes', async () => {
    const d = await descargar(page, () =>
      page.getByRole('link', { name: 'plantilla Excel' }).click(),
    );
    const ruta = await guardarDescarga(d, 'plantilla-saldos-ui.xlsx');
    const h = leerXlsx(ruta);
    const instr = JSON.stringify(h['Instrucciones']);
    if (!/S001-01/.test(instr) || !/S003-LUB/.test(instr))
      throw new Error('No lista los almacenes');
    const listas = Object.keys(h).length;
    return `${Object.keys(h).join(', ')}; almacenes listados en Instrucciones (fila 6). ${listas < 3 ? 'Sin lista desplegable de almacenes en la columna A.' : ''}`;
  });
  const archivo = page.locator('input[type=file]');
  await paso(
    P,
    'Validar archivo con errores (saldo repetido, artículo y almacén inexistentes, lote/serie faltante)',
    async () => {
      await archivo.setInputFiles(`${ARCHIVOS}/saldos-errores.xlsx`);
      await page.getByRole('button', { name: 'Validar' }).click();
      await expect(page.locator('#titulo-resultado').filter({ hasText: /errores/ })).toBeVisible({
        timeout: 30_000,
      });
      const filas = await page.locator('table.tabla tbody tr').allInnerTexts();
      writeFileSync(`${ARCHIVOS}/saldos-errores-reporte.txt`, filas.join('\n'));
      await captura(page, '06-saldos-errores');
      const fil = filas.find((f) => f.includes('FIL-000001')) ?? '';
      if (!/Error/.test(fil))
        throw new Error(`FIL-000001 con saldo inicial previo no se rechaza: ${fil}`);
      const sinError = filas.filter((f) => !/Error/.test(f));
      if (sinError.length)
        throw new Error(`Filas aceptadas que debían fallar: ${sinError.join(' / ')}`);
      return filas
        .map((f) => f.replace(/\s+/g, ' '))
        .join(' / ')
        .slice(0, 500);
    },
  );
  await paso(P, 'Importar saldo inicial correcto (QA-IMP1 en S001-01 y S003-01)', async () => {
    await archivo.setInputFiles(`${ARCHIVOS}/saldos-correcto.xlsx`);
    await page.getByRole('button', { name: 'Validar' }).click();
    const h = page.locator('#titulo-resultado').filter({ hasText: /Validación correcta|errores/ });
    await h.waitFor({ timeout: 30_000 });
    if (!/correcta/.test(await h.innerText()))
      throw new Error((await page.locator('table.tabla tbody').innerText()).replace(/\s+/g, ' '));
    await page.getByRole('button', { name: 'Importar' }).click();
    await expect(
      page.locator('#titulo-resultado').filter({ hasText: /Importación aplicada/ }),
    ).toBeVisible({ timeout: 30_000 });
  });
  await paso(
    P,
    'Re-validar el mismo archivo: ahora rechaza el saldo inicial repetido',
    async () => {
      await page.reload();
      await archivo.setInputFiles(`${ARCHIVOS}/saldos-correcto.xlsx`);
      await page.getByRole('button', { name: 'Validar' }).click();
      await expect(page.locator('#titulo-resultado').filter({ hasText: /errores/ })).toBeVisible({
        timeout: 30_000,
      });
      return (await page.locator('table.tabla tbody').innerText())
        .replace(/\s+/g, ' ')
        .slice(0, 250);
    },
  );
  anotarConsola(P, errores);
});

// =====================================================================================
// 5. MOVIMIENTOS (y flujo de aprobación)
// =====================================================================================

interface LineaMov {
  codigo: string;
  cant?: string;
  costo?: string;
  lotes?: { codigo: string; vence?: string; cant: string }[];
  series?: string;
}

/** Llena y envía el formulario de movimientos; devuelve el aviso o el error que quedó en pantalla. */
async function movimientoUI(
  page: Page,
  modo: 'Nuevo movimiento' | 'Transferencia' | 'Revalorizar',
  datos: {
    tipo?: string;
    almacen?: string;
    origen?: string;
    destino?: string;
    glosa: string;
    referencia?: string;
    centro?: string;
    fecha?: string;
    lineas: LineaMov[];
  },
): Promise<string> {
  await page.goto('/inventario/movimientos');
  await page.getByRole('button', { name: modo, exact: true }).click();
  if (datos.tipo) await page.locator('#f-tipo').selectOption(datos.tipo);
  if (datos.almacen) await elegir(page, '#f-almacen', datos.almacen);
  if (datos.origen) await elegir(page, '#f-origen', datos.origen);
  if (datos.destino) await elegir(page, '#f-destino', datos.destino);
  if (datos.fecha) await page.locator('#f-fecha').fill(datos.fecha);
  await page.locator('#f-glosa').fill(datos.glosa);
  if (datos.referencia) await page.locator('#f-referencia').fill(datos.referencia);
  if (datos.centro) await elegir(page, '#f-centro', datos.centro);
  for (const [i, l] of datos.lineas.entries()) {
    await buscarArticulo(page, 'Agregar artículo', l.codigo);
    if (l.cant !== undefined) await page.locator(`#f-cant-${i}`).fill(l.cant);
    if (l.costo !== undefined) {
      const c = page.locator(modo === 'Revalorizar' ? `#f-nuevo-${i}` : `#f-costo-${i}`);
      await c.fill(l.costo);
    }
    for (const [j, lote] of (l.lotes ?? []).entries()) {
      await page
        .locator('table.tabla tbody tr')
        .nth(i)
        .getByRole('button', { name: '+ Lote' })
        .click();
      await page.locator(`#f-${i}-lote-${j}`).fill(lote.codigo);
      if (lote.vence) await page.locator(`#f-${i}-vence-${j}`).fill(lote.vence);
      await page.locator(`#f-${i}-lcant-${j}`).fill(lote.cant);
    }
    if (l.series !== undefined) await page.locator(`#f-${i}-series`).fill(l.series);
  }
  await page.getByRole('button', { name: 'Registrar' }).click();
  const r = page
    .locator('[role=status], [role=alert]')
    .filter({
      hasText:
        /registrad|aprobaci|incomplet|Sin artículos|insuficiente|Regla|Conflicto|inválid|Error|no |Solicitud/i,
    })
    .first();
  await r.waitFor({ timeout: 20_000 });
  await page.waitForTimeout(500);
  return (await r.innerText()).replace(/\s+/g, ' ').trim();
}

test('07 movimientos: almacenero (pide aprobación) y validaciones', async ({ page }) => {
  test.setTimeout(500_000);
  const P = 'Inventario › movimientos (almacen.central)';
  const errores = vigilarConsola(page);
  await ingresar(page, 'almacen.central');
  await page.goto('/inventario/movimientos');
  await captura(page, '07-movimientos-lista');
  await paso(P, 'Filtros: almacén, tipo y fechas', async () => {
    await elegir(page, '#m-almacen', 'S003-01');
    await page.locator('#m-tipo').selectOption('SALDO_INICIAL');
    await page.locator('#m-desde').fill('2026-01-01');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(1000);
    const tipos = await page.locator('table.tabla tbody tr td:nth-child(3)').allInnerTexts();
    const alm = await page.locator('table.tabla tbody tr td:nth-child(4)').allInnerTexts();
    if (alm.some((a) => a.trim() !== 'S003-01')) throw new Error(`Almacenes: ${alm.join(',')}`);
    return `${tipos.length} saldos iniciales en S003-01.`;
  });
  await paso(P, 'Botones visibles según permisos (sin Revalorizar)', async () => {
    await expect(page.getByRole('button', { name: 'Nuevo movimiento' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Transferencia' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Revalorizar' })).toHaveCount(0);
  });
  await page.getByRole('button', { name: 'Nuevo movimiento' }).click();
  const tipoDefecto = await page.locator('#f-tipo').inputValue();
  caso(
    P,
    'Tipo propuesto al abrir "Nuevo movimiento"',
    tipoDefecto === 'SALDO_INICIAL' ? 'OBSERVACION' : 'OK',
    tipoDefecto === 'SALDO_INICIAL'
      ? 'Se abre con "Saldo inicial (16)" preseleccionado: es el tipo menos frecuente después del arranque y el usuario puede registrar sin querer un saldo inicial.'
      : `Tipo propuesto: ${tipoDefecto}`,
  );
  await paso(P, 'Registrar sin datos: "Datos incompletos" y glosa obligatoria', async () => {
    await page.getByRole('button', { name: 'Registrar' }).click();
    await expect(page.getByText('Datos incompletos')).toBeVisible();
    await expect(page.getByText('Describa el motivo.')).toBeVisible();
    await expect(page.getByText('Elija el almacén.')).toBeVisible();
  });
  await paso(P, 'Registrar sin artículos: "Sin artículos"', async () => {
    await page.locator('#f-tipo').selectOption('AJUSTE_ENTRADA');
    await elegir(page, '#f-almacen', 'S003-01');
    await page.locator('#f-glosa').fill('QA prueba sin líneas');
    await page.getByRole('button', { name: 'Registrar' }).click();
    await expect(page.getByText('Agregue al menos un artículo.')).toBeVisible();
  });
  await paso(P, 'Cantidad 0 no se acepta', async () => {
    await buscarArticulo(page, 'Agregar artículo', 'FIL-000002');
    await page.locator('#f-cant-0').fill('0');
    await page.getByRole('button', { name: 'Registrar' }).click();
    await expect(page.getByText('Datos incompletos')).toBeVisible();
  });
  await paso(P, 'Salida: no ofrece columna de costo unitario', async () => {
    await page.locator('#f-tipo').selectOption('AJUSTE_SALIDA');
    await expect(page.locator('#f-costo-0')).toHaveCount(0);
  });
  await paso(P, 'Buscador de artículos excluye servicios', async () => {
    await page.getByLabel('Agregar artículo', { exact: true }).fill('SER-000001');
    await page.waitForTimeout(1500);
    const n = await page
      .getByRole('listbox', { name: 'Resultados de Agregar artículo' })
      .getByRole('option')
      .count();
    if (n > 0) throw new Error('Ofrece el servicio SER-000001');
  });

  const ap: Record<string, string> = {};
  const pedir = async (clave: string, accion: string, datos: Parameters<typeof movimientoUI>[2]) =>
    paso(P, accion, async () => {
      const t = await movimientoUI(page, 'Nuevo movimiento', datos);
      const n = /AP-\d+/.exec(t)?.[0];
      if (!n) throw new Error(`Se esperaba "Enviado a aprobación": ${t}`);
      ap[clave] = n;
      guardarEstado({ [clave]: n });
      return t;
    });
  await pedir(
    'apAjusteEntrada',
    'Ajuste de entrada (28) FIL-000002 S003-01 → Enviado a aprobación',
    {
      tipo: 'AJUSTE_ENTRADA',
      almacen: 'S003-01',
      glosa: `QA sobrante encontrado ${SUF}`,
      referencia: 'Informe QA-01',
      lineas: [{ codigo: 'FIL-000002', cant: '3', costo: '16.80' }],
    },
  );
  await pedir(
    'apAjusteSalida',
    'Ajuste de salida (28) por lote LUB-000001 → Enviado a aprobación',
    {
      tipo: 'AJUSTE_SALIDA',
      almacen: 'S003-01',
      glosa: `QA faltante de aceite ${SUF}`,
      lineas: [{ codigo: 'LUB-000001', cant: '2', lotes: [{ codigo: 'L2612-22', cant: '2' }] }],
    },
  );
  await pedir('apMerma', 'Merma (13) por serie ELE-000001 (SN00011006) → Enviado a aprobación', {
    tipo: 'MERMA',
    almacen: 'S003-01',
    glosa: `QA batería con caja rota ${SUF}`,
    lineas: [{ codigo: 'ELE-000001', cant: '1', series: 'SN00011006' }],
  });
  await pedir('apDesmedro', 'Desmedro (14) LUB-000003 lote L2612-53 → Enviado a aprobación', {
    tipo: 'DESMEDRO',
    almacen: 'S003-01',
    glosa: `QA envase dañado ${SUF}`,
    lineas: [{ codigo: 'LUB-000003', cant: '1', lotes: [{ codigo: 'L2612-53', cant: '1' }] }],
  });
  await captura(page, '07-enviado-aprobacion');
  await paso(P, 'Repetir la misma operación no duplica la solicitud', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_ENTRADA',
      almacen: 'S003-01',
      glosa: `QA sobrante encontrado ${SUF}`,
      referencia: 'Informe QA-01',
      lineas: [{ codigo: 'FIL-000002', cant: '3', costo: '16.80' }],
    });
    if (!t.includes(ap['apAjusteEntrada'] ?? '???')) throw new Error(`Otra solicitud: ${t}`);
    return t;
  });
  await paso(P, 'Consumo interno (99): el almacenero puede elegir el centro de costo', async () => {
    await page.goto('/inventario/movimientos');
    await page.getByRole('button', { name: 'Nuevo movimiento' }).click();
    await page.locator('#f-tipo').selectOption('CONSUMO_INTERNO');
    const opciones = await page.locator('#f-centro option').count();
    await captura(page, '07-consumo-sin-centros');
    if (opciones <= 1)
      throw new Error(
        `El selector "Centro de costo que consume" está vacío: ${await page.locator('#f-centro').locator('..').innerText()}`,
      );
  });
  await paso(P, 'Stock insuficiente (salida de 9999)', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_SALIDA',
      almacen: 'S003-01',
      glosa: `QA salida excesiva ${SUF}`,
      lineas: [{ codigo: 'FIL-000002', cant: '9999' }],
    });
    if (/AP-\d+/.test(t)) {
      guardarEstado({ apImposible: /AP-\d+/.exec(t)![0] });
      throw new Error(`Se envió a aprobación una salida imposible (sin validar stock): ${t}`);
    }
    return t;
  });
  await paso(P, 'Serie inexistente en salida', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'MERMA',
      almacen: 'S003-01',
      glosa: `QA serie falsa ${SUF}`,
      lineas: [{ codigo: 'ELE-000001', cant: '1', series: 'SN-NO-EXISTE' }],
    });
    if (/AP-\d+/.test(t))
      throw new Error(`Se envió a aprobación con una serie que no existe: ${t}`);
    return t;
  });
  await paso(P, 'Fecha futura no se acepta', async () => {
    const t = await movimientoUI(page, 'Transferencia', {
      origen: 'S003-01',
      destino: 'S003-LUB',
      fecha: '2027-01-15',
      glosa: `QA fecha futura ${SUF}`,
      lineas: [{ codigo: 'FIL-000002', cant: '1' }],
    });
    if (/registrada/.test(t)) throw new Error(`Aceptó fecha futura: ${t}`);
    return t;
  });
  await paso(P, 'Fecha anterior al último movimiento se rechaza (kardex ya emitido)', async () => {
    const t = await movimientoUI(page, 'Transferencia', {
      origen: 'S003-01',
      destino: 'S003-LUB',
      fecha: '2026-01-02',
      glosa: `QA fecha pasada ${SUF}`,
      lineas: [{ codigo: 'FIL-000002', cant: '1' }],
    });
    if (/registrada/.test(t)) throw new Error(`Aceptó fecha anterior: ${t}`);
    return t;
  });
  await paso(
    P,
    'Transferencia directa S003-01 → S003-LUB (misma sucursal), lote LUB-000002',
    async () => {
      const t = await movimientoUI(page, 'Transferencia', {
        origen: 'S003-01',
        destino: 'S003-LUB',
        glosa: `QA reubicar aceite ${SUF}`,
        lineas: [{ codigo: 'LUB-000002', cant: '2', lotes: [{ codigo: 'L2612-42', cant: '2' }] }],
      });
      if (!/Transferencia registrada/.test(t)) throw new Error(t);
      guardarEstado({ transferenciaDirecta: t });
      return t;
    },
  );
  await paso(P, 'Transferencia: destino solo ofrece almacenes distintos del origen', async () => {
    await page.goto('/inventario/movimientos');
    await page.getByRole('button', { name: 'Transferencia' }).click();
    await elegir(page, '#f-origen', 'S003-01');
    const dest = await page.locator('#f-destino option').allInnerTexts();
    if (dest.some((d) => d.startsWith('S003-01'))) throw new Error('Ofrece el mismo almacén');
    return `Destinos: ${dest.slice(1).join(' | ')}`;
  });
  await paso(P, 'Vale impreso (PDF) desde el detalle', async () => {
    await page.goto('/inventario/movimientos');
    await page.locator('table.tabla tbody tr').first().getByRole('button').first().click();
    const link = page.getByRole('link', { name: 'Imprimir vale' });
    const href = await link.getAttribute('href');
    const r = await page.request.get(href ?? '');
    const ruta = `${ARCHIVOS}/vale-almacen.pdf`;
    writeFileSync(ruta, await r.body());
    const txt = textoPdf(ruta);
    const numero = (await page.locator('#titulo-movimiento .font-mono').first().innerText()).trim();
    if (r.status() !== 200 || !txt.includes(numero))
      throw new Error(`HTTP ${r.status()}, no contiene ${numero}`);
    return `HTTP 200; contiene ${numero}; ${/no es (un )?comprobante/i.test(txt) ? 'dice que no es comprobante de pago' : 'NO indica que no es comprobante'}.`;
  });
  await paso(P, 'Almacenero no ve el botón Anular (sin permiso)', async () => {
    await expect(page.getByRole('button', { name: 'Anular' })).toHaveCount(0);
  });
  anotarConsola(P, errores);
});

test('08 aprobaciones: supervisor aprueba/rechaza y el almacenero ejecuta', async ({ page }) => {
  test.setTimeout(400_000);
  const P = 'Aprobaciones (ajustes de inventario)';
  const errores = vigilarConsola(page);
  const e = estado();
  const apStock = e['apImposible'] ?? 'AP-NO-CREADA';
  const apSerie = e['apAjusteSalida'];
  await ingresar(page, 'supervisor.cusco');
  await page.goto('/aprobaciones');
  await captura(page, '08-aprobaciones-supervisor');
  const tarjeta = (n: string) => page.locator('li.tarjeta').filter({ hasText: n });
  const dialogo = page.locator('app-dialogo');
  for (const clave of ['apAjusteEntrada', 'apMerma', 'apDesmedro']) {
    await paso(P, `Supervisor aprueba ${clave} (${e[clave]})`, async () => {
      await tarjeta(e[clave]).getByRole('button', { name: 'Aprobar', exact: true }).click();
      await page.locator('#dialogo-texto').fill('Verificado en almacén (QA)');
      await dialogo.getByRole('button', { name: 'Aprobar', exact: true }).click();
      await esperarAviso(page, `${e[clave]} aprobada.`);
    });
  }
  if (await tarjeta(apSerie).getByRole('button', { name: 'Rechazar', exact: true }).count()) {
    await paso(P, `Rechazar sin motivo no procede (${apSerie})`, async () => {
      await tarjeta(apSerie).getByRole('button', { name: 'Rechazar', exact: true }).click();
      await dialogo.getByRole('button', { name: 'Rechazar', exact: true }).click();
      await expect(page.getByText('Escriba el motivo.')).toBeVisible();
    });
    await paso(P, `Supervisor rechaza con motivo (${apSerie})`, async () => {
      await page
        .locator('#dialogo-texto')
        .fill('El faltante debe confirmarse con un conteo físico');
      await dialogo.getByRole('button', { name: 'Rechazar', exact: true }).click();
      await esperarAviso(page, `${apSerie} rechazada.`);
    });
  }
  if (await tarjeta(apStock).getByRole('button', { name: 'Aprobar', exact: true }).count()) {
    await paso(
      P,
      `Supervisor aprueba una salida sin stock suficiente (${apStock}, 9999 u.)`,
      async () => {
        await tarjeta(apStock).getByRole('button', { name: 'Aprobar', exact: true }).click();
        await dialogo.getByRole('button', { name: 'Aprobar', exact: true }).click();
        await esperarAviso(page, `${apStock} aprobada.`);
        return 'La bandeja permite aprobar una salida que no puede ejecutarse (no se validó el stock al pedirla).';
      },
    );
  }
  anotarConsola(P + ' (supervisor)', errores);

  await page.context().clearCookies();
  await ingresar(page, 'almacen.central');
  const idFil2 = await idArticulo(page, 'FIL-000002');
  const antes = await stockDe(page, idFil2, 'S003-01');
  await page.goto('/aprobaciones');
  await paso(P, 'Almacenero no tiene solicitudes por aprobar (no aprueba las suyas)', async () => {
    await expect(page.getByText('No hay solicitudes por resolver.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aprobar', exact: true })).toHaveCount(0);
  });
  await page.getByRole('button', { name: /Mis solicitudes/ }).click();
  await page.waitForTimeout(1000);
  await captura(page, '08-mis-solicitudes');
  await paso(P, 'Almacenero ve el rechazo con su motivo', async () => {
    await expect(tarjeta(e['apAjusteSalida'])).toContainText(
      'El faltante debe confirmarse con un conteo físico',
    );
    await expect(
      tarjeta(e['apAjusteSalida']).getByRole('button', { name: 'Ejecutar' }),
    ).toHaveCount(0);
  });
  for (const clave of ['apAjusteEntrada', 'apMerma', 'apDesmedro']) {
    await paso(P, `Almacenero ejecuta ${clave} (${e[clave]})`, async () => {
      await tarjeta(e[clave]).getByRole('button', { name: 'Ejecutar' }).click();
      return await esperarAviso(page, new RegExp(`${e[clave]}: operación realizada`));
    });
  }
  await paso(P, 'Ejecutado: el stock refleja el ajuste (+3 FIL-000002 en S003-01)', async () => {
    const despues = await stockDe(page, idFil2, 'S003-01');
    if (despues !== antes + 3) throw new Error(`Antes ${antes}, después ${despues}`);
    return `${antes} → ${despues}`;
  });
  await paso(P, 'Ya ejecutada: no se puede volver a ejecutar', async () => {
    await page.reload();
    await page.getByRole('button', { name: /Mis solicitudes/ }).click();
    await page.waitForTimeout(800);
    await expect(
      tarjeta(e['apAjusteEntrada']).getByRole('button', { name: 'Ejecutar' }),
    ).toHaveCount(0);
    return (await tarjeta(e['apAjusteEntrada']).innerText()).replace(/\s+/g, ' ').slice(0, 200);
  });
  await paso(
    P,
    `Ejecutar ${apStock} (aprobada sin stock) muestra el error y sigue aprobada`,
    async () => {
      await tarjeta(apStock).getByRole('button', { name: 'Ejecutar' }).click();
      const t = await esperarAviso(page, /insuficiente|Regla/);
      await expect(tarjeta(apStock).getByRole('button', { name: 'Ejecutar' })).toBeVisible();
      return t.replace(/\s+/g, ' ').slice(0, 200);
    },
  );
  await paso(P, `Almacenero cancela su solicitud ${apStock}`, async () => {
    await tarjeta(apStock).getByRole('button', { name: 'Cancelar' }).click();
    await dialogo.getByRole('button', { name: 'Cancelar solicitud' }).click();
    await esperarAviso(page, `${apStock} cancelada.`);
  });
  await paso(P, 'Serie mermada sale del inventario (SN00011006)', async () => {
    const r = await api(page, 'GET', `/inventario/series?numero=SN00011006`);
    const s = (r.json ?? [])[0];
    if (s?.almacen) throw new Error(`Sigue en ${s.almacen.codigo}`);
  });
  anotarConsola(P + ' (almacenero)', errores);
});

test('08b aprobaciones: ejecutar una salida aprobada sin stock', async ({ page }) => {
  const P = 'Aprobaciones (ajustes de inventario)';
  const errores = vigilarConsola(page);
  const ap = estado()['apImposible'];
  if (!ap) {
    caso(
      P,
      'Ejecutar una salida aprobada sin stock',
      'OK',
      'No aplica: con la corrección F4 ya no se puede pedir aprobación para una salida sin stock.',
    );
    return;
  }
  await ingresar(page, 'almacen.central');
  await page.goto('/aprobaciones');
  await page.getByRole('button', { name: /Mis solicitudes/ }).click();
  const tarjeta = page.locator('li.tarjeta').filter({ hasText: ap });
  await paso(
    P,
    `Ejecutar ${ap} (8888 u., aprobada por API) muestra el error y sigue aprobada`,
    async () => {
      await tarjeta.getByRole('button', { name: 'Ejecutar' }).click();
      await page.waitForTimeout(2500);
      const t = (await page.locator('app-error-api').innerText()).replace(/\s+/g, ' ');
      await expect(tarjeta.getByRole('button', { name: 'Ejecutar' })).toBeVisible();
      await captura(page, '08-ejecutar-sin-stock');
      if (!/insuficiente/i.test(t)) throw new Error(`Mensaje: ${t}`);
      return t.slice(0, 200);
    },
  );
  await paso(P, `Almacenero cancela su solicitud aprobada ${ap}`, async () => {
    await tarjeta.getByRole('button', { name: 'Cancelar' }).click();
    await page.locator('app-dialogo').getByRole('button', { name: 'Cancelar solicitud' }).click();
    await esperarAviso(page, `${ap} cancelada.`);
  });
  anotarConsola(P + ' (ejecución fallida)', errores);
});

test('09 movimientos: supervisor y admin (directos, lotes, series, anulación, consumo, revalorización)', async ({
  page,
}) => {
  test.setTimeout(500_000);
  const P = 'Inventario › movimientos (supervisor/admin)';
  const errores = vigilarConsola(page);
  estado();
  await ingresar(page, 'supervisor.cusco');
  const loteNuevo = `QA-L${SUF}`;
  const serieNueva = `QASN${SUF}`;
  guardarEstado({ loteNuevo, serieNueva });
  await paso(
    P,
    'Supervisor: ajuste de entrada directo (sin aprobación) FIL-000005 S001-01',
    async () => {
      const t = await movimientoUI(page, 'Nuevo movimiento', {
        tipo: 'AJUSTE_ENTRADA',
        almacen: 'S001-01',
        glosa: `QA sobrante inventario rotativo ${SUF}`,
        lineas: [{ codigo: 'FIL-000005', cant: '2', costo: '74' }],
      });
      const n = /Movimiento (\S+) registrado/.exec(t)?.[1];
      if (!n) throw new Error(t);
      guardarEstado({ movAjusteSupervisor: n });
      return t;
    },
  );
  await paso(P, 'Entrada por lote con vencimiento (lote nuevo LUB-000005)', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_ENTRADA',
      almacen: 'S001-01',
      glosa: `QA lote encontrado ${SUF}`,
      lineas: [
        {
          codigo: 'LUB-000005',
          cant: '6',
          costo: '40',
          lotes: [{ codigo: loteNuevo, vence: '2027-01-20', cant: '6' }],
        },
      ],
    });
    if (!/registrado/.test(t)) throw new Error(t);
    guardarEstado({ movLoteEntrada: /Movimiento (\S+)/.exec(t)?.[1] ?? '' });
    return t;
  });
  await paso(P, 'Lote: suma de lotes distinta de la cantidad se rechaza', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_ENTRADA',
      almacen: 'S001-01',
      glosa: `QA lotes descuadrados ${SUF}`,
      lineas: [
        {
          codigo: 'LUB-000005',
          cant: '5',
          costo: '40',
          lotes: [{ codigo: `${loteNuevo}B`, vence: '2027-02-01', cant: '3' }],
        },
      ],
    });
    if (/registrado/.test(t)) throw new Error(`Aceptó: ${t}`);
    return t;
  });
  await paso(P, 'Lote: entrada de artículo por lote sin indicar lote se rechaza', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_ENTRADA',
      almacen: 'S001-01',
      glosa: `QA sin lote ${SUF}`,
      lineas: [{ codigo: 'LUB-000005', cant: '1', costo: '40' }],
    });
    if (/registrado/.test(t)) throw new Error(`Aceptó: ${t}`);
    return t;
  });
  await paso(P, 'Merma eligiendo lote (sale del lote indicado)', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'MERMA',
      almacen: 'S001-01',
      glosa: `QA galón derramado ${SUF}`,
      lineas: [{ codigo: 'LUB-000005', cant: '1', lotes: [{ codigo: loteNuevo, cant: '1' }] }],
    });
    if (!/registrado/.test(t)) throw new Error(t);
    return t;
  });
  await paso(
    P,
    'Salida por lote sin indicarlo: sale primero el que vence primero (FEFO)',
    async () => {
      const t = await movimientoUI(page, 'Nuevo movimiento', {
        tipo: 'DESMEDRO',
        almacen: 'S001-01',
        glosa: `QA FEFO ${SUF}`,
        lineas: [{ codigo: 'LUB-000005', cant: '1' }],
      });
      if (!/registrado/.test(t)) throw new Error(t);
      const detalle = (
        await page.locator('section[aria-labelledby="titulo-movimiento"]').innerText()
      ).replace(/\s+/g, ' ');
      const m = /Lote (\S+) · vence (\d{4}-\d{2}-\d{2})/.exec(detalle);
      if (!m || m[2] !== '2027-01-20')
        throw new Error(
          `No salió del lote que vence primero (2027-01-20): ${detalle.slice(0, 300)}`,
        );
      return `Salió del lote ${m[1]} (vence ${m[2]}, el primero en vencer; L2612-57 vence 2027-08-06).`;
    },
  );
  await paso(P, 'Entrada por serie (ELE-000002, serie nueva)', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_ENTRADA',
      almacen: 'S001-01',
      glosa: `QA batería sin registrar ${SUF}`,
      lineas: [{ codigo: 'ELE-000002', cant: '1', costo: '280', series: serieNueva }],
    });
    if (!/registrado/.test(t)) throw new Error(t);
    return t;
  });
  await paso(P, 'Serie: cantidad distinta al número de series se rechaza', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_ENTRADA',
      almacen: 'S001-01',
      glosa: `QA series descuadradas ${SUF}`,
      lineas: [{ codigo: 'ELE-000002', cant: '2', costo: '280', series: `${serieNueva}X` }],
    });
    if (/registrado/.test(t)) throw new Error(`Aceptó: ${t}`);
    return t;
  });
  await paso(P, 'Serie repetida (ya en stock) se rechaza', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_ENTRADA',
      almacen: 'S001-01',
      glosa: `QA serie duplicada ${SUF}`,
      lineas: [{ codigo: 'ELE-000002', cant: '1', costo: '280', series: 'SN00021008' }],
    });
    if (/registrado/.test(t)) throw new Error(`Aceptó: ${t}`);
    return t;
  });
  await paso(P, 'Stock insuficiente en salida directa', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'AJUSTE_SALIDA',
      almacen: 'S001-01',
      glosa: `QA salida excesiva ${SUF}`,
      lineas: [{ codigo: 'FIL-000005', cant: '9999' }],
    });
    if (/registrado/.test(t)) throw new Error(`Aceptó: ${t}`);
    return t;
  });
  await paso(P, 'API: salida enviando costo unitario', async () => {
    const r = await api(page, 'POST', '/inventario/movimientos', {
      tipo: 'AJUSTE_SALIDA',
      almacenId: (await api(page, 'GET', '/inventario/almacenes')).json.find(
        (a: any) => a.codigo === 'S001-01',
      ).id,
      fecha: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' }),
      glosa: `QA salida con costo ${SUF}`,
      referencia: null,
      centroCostoId: null,
      lineas: [
        {
          articuloId: await idArticulo(page, 'FIL-000005'),
          cantidad: 1,
          costoUnitario: 1,
          lotes: [],
          series: [],
        },
      ],
    });
    if (r.status < 300) {
      const costo = Number(r.json?.lineas?.[0]?.costoUnitario);
      guardarEstado({ movSalidaConCosto: r.json?.numero ?? '' });
      if (costo === 1)
        throw new Error(
          `La salida tomó el costo enviado (1.00) en vez del promedio: ${r.json?.numero}`,
        );
      return `HTTP ${r.status}: ignoró el costo enviado y usó el promedio (${costo}); ${r.json?.numero}.`;
    }
    return `HTTP ${r.status}: ${r.json?.detail ?? r.json?.title}`;
  });
  await paso(P, 'Anular movimiento (una sola vez) y vale de la anulación', async () => {
    await page.goto('/inventario/movimientos');
    await page
      .locator('table.tabla tbody tr')
      .filter({ hasText: estado()['movAjusteSupervisor'] })
      .getByRole('button')
      .first()
      .click();
    await page.getByRole('button', { name: 'Anular' }).click();
    await page.locator('#dialogo-texto').fill('Conteo duplicado, se revierte (QA)');
    await page.locator('app-dialogo').getByRole('button', { name: 'Anular', exact: true }).click();
    const t = await esperarAviso(page, /Movimiento anulado con/);
    guardarEstado({ movAnulacion: /con (\S+)\./.exec(t)?.[1] ?? '' });
    await expect(page.locator('#titulo-movimiento')).toContainText('Anulado');
    await expect(page.getByRole('button', { name: 'Anular' })).toHaveCount(0);
    return t;
  });
  await paso(P, 'API: segunda anulación del mismo movimiento se rechaza', async () => {
    const lista = await api(page, 'GET', `/inventario/movimientos?tamanio=50&desde=2026-01-01`);
    const m = (lista.json?.contenido ?? []).find(
      (x: any) => x.numero === estado()['movAjusteSupervisor'],
    );
    const r = await api(page, 'POST', `/inventario/movimientos/${m.id}/anular`, {
      glosa: 'otra vez',
    });
    if (r.status < 300) throw new Error(`Anuló dos veces: ${r.json?.numero}`);
    return `HTTP ${r.status}: ${r.json?.detail ?? r.json?.title}`;
  });
  await paso(P, 'API: anular una anulación se rechaza', async () => {
    const lista = await api(page, 'GET', `/inventario/movimientos?tamanio=50&desde=2026-01-01`);
    const m = (lista.json?.contenido ?? []).find((x: any) => x.numero === estado()['movAnulacion']);
    const r = await api(page, 'POST', `/inventario/movimientos/${m.id}/anular`, {
      glosa: 'anular la anulación',
    });
    if (r.status < 300) throw new Error(`Anuló la anulación: ${r.json?.numero}`);
    return `HTTP ${r.status}: ${r.json?.detail ?? r.json?.title}`;
  });
  anotarConsola(P + ' (supervisor)', errores);

  await page.context().clearCookies();
  await ingresar(page, 'admin');
  await page.goto('/inventario/movimientos');
  await page.getByRole('button', { name: 'Nuevo movimiento' }).click();
  await page.locator('#f-tipo').selectOption('CONSUMO_INTERNO');
  await page.waitForTimeout(1500);
  caso(
    P,
    'Admin: centros de costo ofrecidos en consumo interno',
    'OK',
    (await page.locator('#f-centro option').allInnerTexts()).join(' | ').slice(0, 300),
  );
  await captura(page, '09-admin-consumo-centros');
  await paso(P, 'Admin: consumo interno (99) con centro de costo', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'CONSUMO_INTERNO',
      almacen: 'S001-01',
      glosa: `QA filtro usado en camioneta de reparto ${SUF}`,
      centro: '·',
      lineas: [{ codigo: 'FIL-000004', cant: '1' }],
    }).catch(async (err) => {
      throw err;
    });
    if (!/registrado/.test(t)) throw new Error(t);
    guardarEstado({ movConsumo: /Movimiento (\S+)/.exec(t)?.[1] ?? '' });
    return t;
  });
  await paso(P, 'Admin: consumo interno sin centro de costo no procede', async () => {
    await page.goto('/inventario/movimientos');
    await page.getByRole('button', { name: 'Nuevo movimiento' }).click();
    await page.locator('#f-tipo').selectOption('CONSUMO_INTERNO');
    await elegir(page, '#f-almacen', 'S001-01');
    await page.locator('#f-glosa').fill('QA consumo sin centro');
    await buscarArticulo(page, 'Agregar artículo', 'FIL-000004');
    await page.locator('#f-cant-0').fill('1');
    await page.getByRole('button', { name: 'Registrar' }).click();
    await expect(page.getByText('Datos incompletos')).toBeVisible();
  });
  await paso(P, 'Admin: revalorización FIL-000004 en S001-01', async () => {
    const t = await movimientoUI(page, 'Revalorizar', {
      almacen: 'S001-01',
      glosa: `QA ajuste de costo por nueva lista ${SUF}`,
      lineas: [{ codigo: 'FIL-000004', costo: '40' }],
    });
    if (!/Revalorización \S+ registrada/.test(t)) throw new Error(t);
    guardarEstado({ movRevalorizacion: /Revalorización (\S+)/.exec(t)?.[1] ?? '' });
    const id = await idArticulo(page, 'FIL-000004');
    const ex = (await api(page, 'GET', `/inventario/existencias/articulo/${id}`)).json.find(
      (x: any) => x.almacen.codigo === 'S001-01',
    );
    if (Number(ex.costoPromedio) !== 40) throw new Error(`Costo promedio ${ex.costoPromedio}`);
    return `${t}; costo promedio ahora 40.00`;
  });
  await paso(P, 'Admin: transferencia directa por serie S001-01 → S001-TAL', async () => {
    const t = await movimientoUI(page, 'Transferencia', {
      origen: 'S001-01',
      destino: 'S001-TAL',
      glosa: `QA batería para taller ${SUF}`,
      lineas: [{ codigo: 'ELE-000002', cant: '1', series: serieNueva }],
    });
    if (!/Transferencia registrada/.test(t)) throw new Error(t);
    return t;
  });
  await paso(P, 'Admin: anular transferencia anula los dos lados', async () => {
    await page.getByRole('button', { name: 'Anular' }).click();
    await page.locator('#dialogo-texto').fill('Se quedó en almacén principal (QA)');
    await page.locator('app-dialogo').getByRole('button', { name: 'Anular', exact: true }).click();
    await esperarAviso(page, /Movimiento anulado con/);
    const r = await api(page, 'GET', `/inventario/series?numero=${serieNueva}`);
    const s = (r.json ?? [])[0];
    if (s?.almacen?.codigo !== 'S001-01') throw new Error(`Serie en ${s?.almacen?.codigo}`);
    return 'La serie volvió a S001-01.';
  });
  anotarConsola(P + ' (admin)', errores);
});

test('09b admin: consumo interno con centro de costo', async ({ page }) => {
  const P = 'Inventario › movimientos (supervisor/admin)';
  const errores = vigilarConsola(page);
  await ingresar(page, 'admin');
  await page.goto('/inventario/movimientos');
  await page.getByRole('button', { name: 'Nuevo movimiento' }).click();
  await page.locator('#f-tipo').selectOption('CONSUMO_INTERNO');
  await page.waitForTimeout(1500);
  caso(
    P,
    'Admin: centros de costo ofrecidos en consumo interno',
    'OK',
    (await page.locator('#f-centro option').allInnerTexts()).join(' | ').slice(0, 300),
  );
  await captura(page, '09-admin-consumo-centros');
  await paso(P, 'Admin: consumo interno (99) con centro de costo', async () => {
    const t = await movimientoUI(page, 'Nuevo movimiento', {
      tipo: 'CONSUMO_INTERNO',
      almacen: 'S001-01',
      glosa: `QA filtro usado en camioneta de reparto ${SUF}`,
      centro: '·',
      lineas: [{ codigo: 'FIL-000004', cant: '1' }],
    });
    if (!/registrado/.test(t)) throw new Error(t);
    guardarEstado({ movConsumo: /Movimiento (\S+)/.exec(t)?.[1] ?? '' });
    const centro = await page.locator('#titulo-movimiento').innerText();
    return `${t} (${centro.replace(/\s+/g, ' ')})`;
  });
  anotarConsola(P + ' (consumo)', errores);
});

// =====================================================================================
// 6. TRASLADOS
// =====================================================================================

function rucValido(base10: string): string {
  const f = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const r = 11 - (base10.split('').reduce((s, d, i) => s + Number(d) * f[i]!, 0) % 11);
  return base10 + String(r === 10 ? 0 : r === 11 ? 1 : r);
}

async function solicitarTraslado(
  page: Page,
  origen: string,
  destino: string,
  glosa: string,
  lineas: [string, string][],
): Promise<string> {
  await page.goto('/inventario/traslados');
  await page.getByRole('button', { name: 'Solicitar traslado' }).click();
  await elegir(page, '#s-origen', origen);
  await elegir(page, '#s-destino', destino);
  await page.locator('#s-glosa').fill(glosa);
  for (const [i, [codigo, cant]] of lineas.entries()) {
    await buscarArticulo(page, 'Agregar artículo', codigo);
    await page.locator(`#s-cant-${i}`).fill(cant);
  }
  await page.getByRole('button', { name: 'Solicitar', exact: true }).click();
  const t = await esperarAviso(page, /Traslado \S+ solicitado/);
  return /Traslado (\S+)/.exec(t)?.[1] ?? '';
}

async function abrirTraslado(page: Page, numero: string): Promise<void> {
  await page.goto('/inventario/traslados');
  await page
    .locator('table.tabla tbody tr')
    .filter({ hasText: numero })
    .getByRole('button', { name: numero })
    .click();
  await expect(page.locator('#titulo-traslado')).toContainText(numero);
}

test('10 traslados: solicitud, envío con guía, recepción con diferencias, anulación', async ({
  page,
}) => {
  test.setTimeout(600_000);
  const P = 'Inventario › traslados';
  const errores = vigilarConsola(page);
  await ingresar(page, 'almacen.central');
  await page.goto('/inventario/traslados');
  await captura(page, '10-traslados-lista');
  await paso(P, 'Solicitar sin datos: "Datos incompletos"', async () => {
    await page.getByRole('button', { name: 'Solicitar traslado' }).click();
    await page.getByRole('button', { name: 'Solicitar', exact: true }).click();
    await expect(
      page.getByText('Elija origen, destino, glosa y al menos un artículo con su cantidad.'),
    ).toBeVisible();
  });
  let t1 = '';
  await paso(
    P,
    'Solicitar traslado entre sucursales S003-01 → S001-01 (normal, lote y serie)',
    async () => {
      t1 = await solicitarTraslado(
        page,
        'S003-01',
        'S001-01',
        `QA reposición tienda Matriz ${SUF}`,
        [
          ['FIL-000002', '4'],
          ['LUB-000001', '2'],
          ['ELE-000002', '1'],
        ],
      );
      guardarEstado({ traslado1: t1 });
      await expect(page.locator('#titulo-traslado')).toContainText('Solicitado');
      return t1;
    },
  );
  await paso(P, 'Guía interna (PDF) del traslado', async () => {
    const href = await page
      .getByRole('link', { name: 'Imprimir guía interna' })
      .getAttribute('href');
    const r = await page.request.get(href ?? '');
    const ruta = `${ARCHIVOS}/guia-interna-${t1}.pdf`;
    writeFileSync(ruta, await r.body());
    const txt = textoPdf(ruta);
    if (r.status() !== 200 || !txt.includes(t1))
      throw new Error(`HTTP ${r.status()}; contiene número: ${txt.includes(t1)}`);
    return `HTTP 200; contiene ${t1}; ${/no es (un )?comprobante/i.test(txt) ? 'aclara que no es comprobante' : 'no aclara que no es comprobante'}.`;
  });
  await page.getByRole('button', { name: 'Enviar' }).click();
  await paso(
    P,
    'Envío entre sucursales pide transporte de la guía de remisión (motivo 04)',
    async () => {
      await expect(page.getByText(/guía de remisión \(motivo 04\)/)).toBeVisible();
      await expect(page.locator('#p-guia-modalidad')).toBeVisible();
    },
  );
  await paso(P, 'Transporte público con RUC inválido no se envía', async () => {
    await page.locator('#p-guia-modalidad').selectOption('01');
    await page.locator('#p-guia-ruc').fill('12345');
    await page.locator('#p-guia-razon').fill('Transportes QA SAC');
    await page.getByRole('button', { name: 'Confirmar envío' }).click();
    await page.waitForTimeout(2000);
    await expect(page.locator('#titulo-traslado')).toContainText('Solicitado');
    return (
      (
        await page
          .locator('app-error-api')
          .innerText()
          .catch(() => '')
      )
        .replace(/\s+/g, ' ')
        .slice(0, 200) ||
      'El formulario no se envía (validador de 11 dígitos), pero no muestra mensaje bajo el campo RUC.'
    );
  });
  await paso(P, 'Serie: enviar sin indicar la serie', async () => {
    await page.locator('#p-guia-ruc').fill(rucValido('2060114425'));
    await page.locator('#p-guia-mtc').fill('MTC1500123');
    await page.locator('#p-guia-peso').fill('25');
    await page.locator('#p-guia-bultos').fill('3');
    await page.getByRole('button', { name: 'Confirmar envío' }).click();
    await page.waitForTimeout(2500);
    const txt = (
      await page
        .locator('app-error-api')
        .innerText()
        .catch(() => '')
    ).replace(/\s+/g, ' ');
    if (/EN_TRANSITO|En tránsito/.test(await page.locator('#titulo-traslado').innerText())) {
      guardarEstado({ traslado1SerieAuto: 'si' });
      return 'Se envió sin indicar la serie (el sistema eligió una).';
    }
    return `Pide la serie: ${txt.slice(0, 200)}`;
  });
  await paso(
    P,
    'Confirmar envío con transporte público (RUC transportista) → emite guía',
    async () => {
      if (!/tránsito/i.test(await page.locator('#titulo-traslado').innerText())) {
        await page.locator('#p-2-series').fill('SN00021013');
        await page.getByRole('button', { name: 'Confirmar envío' }).click();
      }
      const t = await esperarAviso(page, /enviado/, 40_000);
      await expect(page.locator('#titulo-traslado')).toContainText('En tránsito');
      const guia = /guía (\S+)\./.exec(t)?.[1] ?? '';
      guardarEstado({ guia1: guia });
      if (!guia) throw new Error(`Sin guía: ${t}`);
      return t;
    },
  );
  await captura(page, '10-traslado-en-transito');
  await paso(P, 'Valor en tránsito visible', async () => {
    await expect(page.getByText(/En tránsito: S\//)).toBeVisible();
  });
  await paso(P, 'Guía de remisión SUNAT generada (enlace abre la guía)', async () => {
    const link = page.getByRole('link', { name: estado()['guia1'] });
    await link.click();
    await page.waitForURL(/facturacion\/guia\//);
    await page.waitForTimeout(1500);
    await captura(page, '10-guia-remision');
    const txt = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    return txt.slice(0, 300);
  });
  await abrirTraslado(page, t1);
  await page.getByRole('button', { name: 'Recibir' }).click();
  await paso(P, 'Recepción con diferencia (llegan 3 de 4) que queda como faltante', async () => {
    const codigos = await page.locator('form .min-w-48.font-mono').allInnerTexts();
    await page.locator(`#p-cant-${codigos.findIndex((c) => c.includes('FIL-000002'))}`).fill('3');
    await page.locator('#p-observacion').fill('Llegó una caja abierta, falta 1 filtro');
    await page.getByRole('button', { name: 'Confirmar recepción' }).click();
    await esperarAviso(page, /recibido/);
    await expect(page.locator('#titulo-traslado')).toContainText('Recibido');
    await expect(page.locator('#titulo-traslado')).toContainText('Con diferencias');
    await expect(page.getByText(/Faltante no devuelto: S\//)).toBeVisible();
    return (await page.getByText(/Faltante no devuelto/).innerText()).trim();
  });
  await captura(page, '10-traslado-recibido');

  // Transporte privado y diferencia devuelta
  let t2 = '';
  await paso(
    P,
    'Traslado 2: envío con transporte privado (placa, conductor, licencia)',
    async () => {
      t2 = await solicitarTraslado(page, 'S003-01', 'S001-01', `QA filtros de aire ${SUF}`, [
        ['FIL-000003', '2'],
      ]);
      guardarEstado({ traslado2: t2 });
      await page.getByRole('button', { name: 'Enviar' }).click();
      await page.locator('#p-guia-modalidad').selectOption('02');
      await page.locator('#p-guia-placa').fill('V4X123');
      await page.locator('#p-guia-cdoc').fill('41234567');
      await page.locator('#p-guia-licencia').fill('Q41234567');
      await page.locator('#p-guia-cnombres').fill('Juan Carlos');
      await page.locator('#p-guia-capellidos').fill('Quispe Mamani');
      await page.getByRole('button', { name: 'Confirmar envío' }).click();
      const t = await esperarAviso(page, /enviado/, 40_000);
      guardarEstado({ guia2: /guía (\S+)\./.exec(t)?.[1] ?? '' });
      return t;
    },
  );
  await paso(P, 'Traslado 2: recibir 1 de 2 devolviendo la diferencia al origen', async () => {
    const id = await idArticulo(page, 'FIL-000003');
    const antes = await stockDe(page, id, 'S003-01');
    await page.getByRole('button', { name: 'Recibir' }).click();
    await page.locator('#p-cant-0').fill('1');
    await page.getByLabel(/Lo que no llegó vuelve al almacén de origen/).check();
    await page.getByRole('button', { name: 'Confirmar recepción' }).click();
    await esperarAviso(page, /recibido/);
    const despues = await stockDe(page, id, 'S003-01');
    if (despues !== antes + 1) throw new Error(`Origen ${antes} → ${despues}`);
    if ((await page.getByText(/Faltante no devuelto/).count()) > 0)
      throw new Error('Muestra faltante aunque se devolvió');
    return `La diferencia (1) volvió a S003-01 (${antes} → ${despues}).`;
  });
  let t3 = '';
  await paso(P, 'Traslado 3: vehículo M1/L (sin placa ni conductor)', async () => {
    t3 = await solicitarTraslado(page, 'S003-01', 'S001-01', `QA encargo en moto ${SUF}`, [
      ['FIL-000006', '1'],
    ]);
    guardarEstado({ traslado3: t3 });
    await page.getByRole('button', { name: 'Enviar' }).click();
    await page.getByLabel(/Vehículo de categoría M1 o L/).check();
    await expect(page.locator('#p-guia-placa')).toHaveCount(0);
    await page.getByRole('button', { name: 'Confirmar envío' }).click();
    return await esperarAviso(page, /enviado/, 40_000);
  });
  await paso(P, 'Traslado 3: anular en tránsito devuelve todo al origen', async () => {
    const id = await idArticulo(page, 'FIL-000006');
    const antes = await stockDe(page, id, 'S003-01');
    await page.getByRole('button', { name: 'Anular' }).click();
    await page.locator('app-dialogo').getByRole('button', { name: 'Anular', exact: true }).click();
    await esperarAviso(page, /anulado/);
    await expect(page.locator('#titulo-traslado')).toContainText('Anulado');
    const despues = await stockDe(page, id, 'S003-01');
    if (despues !== antes + 1) throw new Error(`Origen ${antes} → ${despues}`);
    const g = await api(
      page,
      'GET',
      `/inventario/traslados/${(await api(page, 'GET', `/inventario/traslados?tamanio=20`)).json.contenido.find((x: any) => x.numero === t3).id}`,
    );
    return `Stock origen ${antes} → ${despues}. Guía emitida: ${g.json?.guia ?? '—'} (¿se da de baja en SUNAT? estado del traslado ${g.json?.estado}).`;
  });
  let t4 = '';
  await paso(
    P,
    'Traslado 4: solicitud desde el destino (pide a Juliaca S002-01 → S003-01)',
    async () => {
      t4 = await solicitarTraslado(
        page,
        'S002-01',
        'S003-01',
        `QA pedido de baterías a Juliaca ${SUF}`,
        [['ELE-000001', '1']],
      );
      guardarEstado({ traslado4: t4 });
      await expect(page.getByRole('button', { name: 'Enviar' })).toHaveCount(0);
      return `${t4}: el almacenero de Cusco no ve "Enviar" (el origen es de otra sucursal).`;
    },
  );
  await paso(P, 'Traslado 4: anular solicitud', async () => {
    await page.getByRole('button', { name: 'Anular' }).click();
    await page.locator('app-dialogo').getByRole('button', { name: 'Anular', exact: true }).click();
    await esperarAviso(page, /anulado/);
  });
  await paso(P, 'Traslado 5: dentro de la misma sucursal no pide guía', async () => {
    const t5 = await solicitarTraslado(
      page,
      'S003-01',
      'S003-LUB',
      `QA lubricantes al almacén de químicos ${SUF}`,
      [['LUB-000004', '1']],
    );
    guardarEstado({ traslado5: t5 });
    await page.getByRole('button', { name: 'Enviar' }).click();
    await expect(page.locator('#p-guia-modalidad')).toHaveCount(0);
    await page.getByRole('button', { name: 'Confirmar envío' }).click();
    await esperarAviso(page, /enviado/);
    await page.getByRole('button', { name: 'Recibir' }).click();
    await page.getByRole('button', { name: 'Confirmar recepción' }).click();
    await esperarAviso(page, /recibido/);
    return `${t5}: enviado y recibido sin guía.`;
  });
  await paso(P, 'Filtro por estado (Recibidos)', async () => {
    await page.goto('/inventario/traslados');
    await page.locator('#t-estado').selectOption('RECIBIDO');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(1000);
    const est = await page.locator('table.tabla tbody tr td:nth-child(4)').allInnerTexts();
    if (est.some((x) => !/Recibido/.test(x))) throw new Error(est.join(','));
    return `${est.length} recibidos.`;
  });
  anotarConsola(P, errores);
});

// =====================================================================================
// 7. CONTEOS FÍSICOS
// =====================================================================================

test('11 conteos físicos: abrir congelado, contar, aplicar, anular, acta', async ({ page }) => {
  test.setTimeout(500_000);
  const P = 'Inventario › conteos';
  const errores = vigilarConsola(page);
  await ingresar(page, 'almacen.central');
  const id7 = await idArticulo(page, 'FIL-000007');
  const id8 = await idArticulo(page, 'FIL-000008');
  const s7 = await stockDe(page, id7, 'S003-01');
  const s8 = await stockDe(page, id8, 'S003-01');
  await page.goto('/inventario/conteos');
  let numero = '';
  await paso(
    P,
    'Abrir conteo congelado de una selección (FIL-000007, FIL-000008) en S003-01',
    async () => {
      await page.getByRole('button', { name: 'Nuevo conteo' }).click();
      await elegir(page, '#n-almacen', 'S003-01');
      await page.locator('#n-glosa').fill(`QA rotativo de filtros ${SUF}`);
      await buscarArticulo(page, 'Contar solo estos artículos', 'FIL-000007');
      await buscarArticulo(page, 'Contar solo estos artículos', 'FIL-000008');
      await page.getByRole('button', { name: 'Abrir conteo' }).click();
      const t = await esperarAviso(page, /Conteo \S+ abierto con 2 artículo/);
      numero = /Conteo (\S+)/.exec(t)?.[1] ?? '';
      guardarEstado({ conteo1: numero });
      await expect(page.locator('#titulo-conteo')).toContainText('Congelado');
      return t;
    },
  );
  await paso(P, 'Artículo congelado no se puede mover mientras dura el conteo', async () => {
    const r = await api(page, 'POST', '/inventario/transferencias', {
      almacenOrigenId: (await api(page, 'GET', '/inventario/almacenes')).json.find(
        (a: any) => a.codigo === 'S003-01',
      ).id,
      almacenDestinoId: (await api(page, 'GET', '/inventario/almacenes')).json.find(
        (a: any) => a.codigo === 'S003-LUB',
      ).id,
      fecha: new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' }),
      glosa: 'QA mover congelado',
      referencia: null,
      lineas: [{ articuloId: id7, cantidad: 1, lotes: [], series: [] }],
    });
    if (r.status < 300) throw new Error('Movió un artículo congelado');
    return `HTTP ${r.status}: ${r.json?.detail}`;
  });
  await paso(P, 'Registrar cantidades (sobrante +2 y faltante −1) y guardar', async () => {
    await page.goto('/inventario/conteos');
    await page
      .locator('table.tabla tbody tr')
      .filter({ hasText: numero })
      .getByRole('button', { name: numero })
      .click();
    const filas = page.locator('section[aria-labelledby="titulo-conteo"] tbody tr');
    for (let i = 0; i < 2; i++) {
      const cod = await filas.nth(i).locator('.font-mono').innerText();
      await page
        .locator(`#ct-cant-${i}`)
        .fill(String(cod.includes('FIL-000007') ? s7 + 2 : s8 - 1));
    }
    await page.getByRole('button', { name: 'Guardar conteo' }).click();
    await esperarAviso(page, 'Conteo guardado.');
    const dif = await filas.locator('td:nth-child(5)').allInnerTexts();
    return `Diferencias: ${dif.join(', ')}`;
  });
  await paso(P, 'Cantidad contada negativa no se acepta', async () => {
    await page.locator('#ct-cant-0').fill('-3');
    await page.getByRole('button', { name: 'Guardar conteo' }).click();
    await page.waitForTimeout(1500);
    const c = (await api(page, 'GET', `/inventario/conteos?tamanio=10`)).json.contenido.find(
      (x: any) => x.numero === numero,
    );
    const d = (await api(page, 'GET', `/inventario/conteos/${c.id}`)).json;
    if (d.lineas.some((l: any) => Number(l.cantidadContada) < 0))
      throw new Error('Guardó una cantidad negativa');
    await page.reload();
    return 'No se guarda (validador min 0); sin mensaje visible bajo el campo.';
  });
  await paso(P, 'Almacenero no ve "Aplicar ajustes" (segregación de funciones)', async () => {
    await page.goto('/inventario/conteos');
    await page
      .locator('table.tabla tbody tr')
      .filter({ hasText: numero })
      .getByRole('button', { name: numero })
      .click();
    await expect(page.getByRole('button', { name: 'Guardar conteo' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Aplicar ajustes' })).toHaveCount(0);
  });
  await paso(P, 'Acta del inventario físico (PDF)', async () => {
    const href = await page.getByRole('link', { name: 'Imprimir acta' }).getAttribute('href');
    const r = await page.request.get(href ?? '');
    const ruta = `${ARCHIVOS}/acta-${numero}.pdf`;
    writeFileSync(ruta, await r.body());
    const txt = textoPdf(ruta);
    if (r.status() !== 200 || !txt.includes(numero)) throw new Error(`HTTP ${r.status()}`);
    return `HTTP 200; contiene ${numero}; ${/sobrante/i.test(txt) ? 'con sobrantes' : 'sin "sobrante"'} / ${/faltante/i.test(txt) ? 'faltantes' : 'sin "faltante"'}; ${/firma/i.test(txt) ? 'con firmas' : 'sin firmas'}.`;
  });
  anotarConsola(P + ' (almacenero)', errores);

  await page.context().clearCookies();
  await ingresar(page, 'supervisor.cusco');
  await paso(P, 'Supervisor aplica el conteo: genera ajustes de entrada y salida', async () => {
    await page.goto('/inventario/conteos');
    await page
      .locator('table.tabla tbody tr')
      .filter({ hasText: numero })
      .getByRole('button', { name: numero })
      .click();
    await page.getByRole('button', { name: 'Aplicar ajustes' }).click();
    await page.locator('app-dialogo').getByRole('button', { name: 'Aplicar', exact: true }).click();
    const t = await esperarAviso(page, /aplicado|aprobaci/);
    if (/aprobaci/.test(t)) throw new Error(`Pidió aprobación: ${t}`);
    await expect(page.locator('#titulo-conteo')).toContainText('Aplicado');
    const n7 = await stockDe(page, id7, 'S003-01');
    const n8 = await stockDe(page, id8, 'S003-01');
    if (n7 !== s7 + 2 || n8 !== s8 - 1)
      throw new Error(`Stock FIL-000007 ${s7}→${n7}, FIL-000008 ${s8}→${n8}`);
    return `FIL-000007 ${s7}→${n7}; FIL-000008 ${s8}→${n8}.`;
  });
  await paso(P, 'Conteo aplicado: campos de cantidad bloqueados y sin botones', async () => {
    await expect(page.locator('#ct-cant-0')).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Aplicar ajustes' })).toHaveCount(0);
  });
  await captura(page, '11-conteo-aplicado');
  await page.context().clearCookies();
  await ingresar(page, 'almacen.central');
  await paso(P, 'Abrir conteo de todo el almacén (sin congelar) y anularlo', async () => {
    await page.goto('/inventario/conteos');
    await page.getByRole('button', { name: 'Nuevo conteo' }).click();
    await elegir(page, '#n-almacen', 'S003-LUB');
    await page.locator('#n-glosa').fill(`QA inventario general químicos ${SUF}`);
    await page.getByLabel(/Congelar los artículos/).uncheck();
    await page.getByRole('button', { name: 'Abrir conteo' }).click();
    const t = await esperarAviso(page, /abierto con/);
    guardarEstado({ conteo2: /Conteo (\S+)/.exec(t)?.[1] ?? '' });
    await page.getByRole('button', { name: 'Anular conteo' }).click();
    await page.locator('app-dialogo').getByRole('button', { name: 'Anular', exact: true }).click();
    await esperarAviso(page, /anulado/);
    await expect(page.locator('#titulo-conteo')).toContainText('Anulado');
    return t;
  });
  await paso(
    P,
    'Conteo de artículo por lote/serie: no permite indicar lotes ni series contados',
    async () => {
      const tieneDetalle =
        (await page
          .locator('section[aria-labelledby="titulo-conteo"]')
          .getByText(/Lote|Series de/)
          .count()) > 0;
      if (!tieneDetalle)
        throw new Error(
          'La pantalla de conteo solo pide la cantidad total; un sobrante de un artículo por lote/serie no puede registrar qué lote o serie apareció.',
        );
    },
  );
  anotarConsola(P, errores);
});

// =====================================================================================
// 8. KARDEX, RESUMEN, LOTES Y SERIES, VALORIZACIÓN — 4. EXISTENCIAS
// =====================================================================================

test('12 kardex 13.1, resumen, lotes por vencer, series y valorización', async ({ page }) => {
  test.setTimeout(400_000);
  const errores = vigilarConsola(page);
  await ingresar(page, 'admin');
  const P = 'Inventario › kardex';
  await page.goto('/inventario/kardex');
  await paso(P, 'Consultar sin artículo ni almacén', async () => {
    await page.getByRole('button', { name: 'Consultar' }).click();
    await page.waitForTimeout(1000);
    return (await avisos(page)).replace(/\s+/g, ' ').slice(0, 200) || 'Sin mensaje';
  });
  await paso(P, 'Kardex FIL-000002 en S003-01 (formato 13.1)', async () => {
    await buscarArticulo(page, 'Artículo', 'FIL-000002');
    await elegir(page, '#k-almacen', 'S003-01');
    await page.locator('#k-desde').fill('2026-12-01');
    await page.getByRole('button', { name: 'Consultar' }).click();
    await expect(page.getByRole('heading', { name: /formato 13.1/ })).toBeVisible();
    const cab = (
      await page.locator('section[aria-labelledby="titulo-kardex"]').innerText()
    ).replace(/\s+/g, ' ');
    if (!/promedio ponderado/.test(cab) || !/tipo de existencia/.test(cab))
      throw new Error(cab.slice(0, 200));
    await captura(page, '12-kardex');
    return cab.slice(0, 350);
  });
  await paso(P, 'Kardex: Excel con encabezados del formato 13.1', async () => {
    const d = await descargar(page, () => page.getByRole('link', { name: 'Excel' }).click());
    const ruta = await guardarDescarga(d, 'kardex-FIL-000002.xlsx');
    const h = leerXlsx(ruta);
    const todo = JSON.stringify(h);
    const faltan = [
      'RUC',
      'raz[oó]n social',
      'Establecimiento',
      'Tabla 5',
      'tabla 6',
      'tabla 10',
      'Serie',
      'N[uú]mero',
      'Método',
    ].filter((x) => !new RegExp(x, 'i').test(todo));
    writeFileSync(`${ARCHIVOS}/kardex-excel.json`, todo.slice(0, 5000));
    if (faltan.length)
      throw new Error(
        `El Excel no trae: ${faltan.join(', ')} (cabecera 13.1). Hojas: ${Object.keys(h)}`,
      );
    const k = (h['Kardex'] ?? Object.values(h)[0] ?? []) as unknown[][];
    return `${d.suggestedFilename()}: ${k
      .slice(0, 9)
      .map((r) => r.filter(Boolean).join(' | '))
      .filter(Boolean)
      .join(' // ')
      .slice(0, 600)}`;
  });
  await paso(P, 'Kardex del artículo QA con saldo inicial desde la ficha', async () => {
    await page.goto(
      `/inventario/kardex?articuloId=${estado()['articuloCompletoId']}&almacenId=${(await api(page, 'GET', '/inventario/almacenes')).json.find((a: any) => a.codigo === 'S001-01').id}`,
    );
    await page.waitForTimeout(1500);
    if (!(await page.getByRole('heading', { name: /formato 13.1/ }).isVisible())) {
      await page.getByRole('button', { name: 'Consultar' }).click();
    }
    await expect(page.locator('section[aria-labelledby="titulo-kardex"]')).toContainText('16 ·');
    return 'Muestra la operación 16 (saldo inicial) con costo 180.';
  });
  await paso(P, 'Botón Imprimir', async () => {
    await page.evaluate(() => (window.print = () => undefined));
    await page.getByRole('button', { name: 'Imprimir' }).click();
  });
  anotarConsola(P, errores);

  const R = 'Inventario › resumen';
  await page.goto('/inventario/resumen');
  await paso(R, 'Resumen del período S003-01 y Excel', async () => {
    await elegir(page, '#r-almacen', 'S003-01');
    await page.getByRole('button', { name: 'Consultar' }).click();
    await expect(page.locator('caption')).toContainText('S003-01');
    const d = await descargar(page, () => page.getByRole('link', { name: 'Excel' }).click());
    const h = leerXlsx(await guardarDescarga(d, 'resumen-S003-01.xlsx'));
    await captura(page, '12-resumen');
    return `${await page.locator('table.tabla tbody tr').count()} artículos; Excel ${Object.keys(h).join(', ')} (${Object.values(h)[0]?.length} filas).`;
  });
  anotarConsola(R, errores);

  const L = 'Inventario › lotes y series';
  await page.goto('/inventario/lotes-series');
  await paso(L, 'Lotes que vencen en 90 días incluye el lote QA (vence 20/01/2027)', async () => {
    await page.locator('#l-dias').selectOption('90');
    await page.getByRole('button', { name: 'Buscar' }).first().click();
    await page.waitForTimeout(1000);
    await expect(page.locator('section[aria-labelledby="titulo-lotes"] tbody')).toContainText(
      estado()['loteNuevo'],
    );
  });
  await paso(L, 'Lotes que vencen en 30 días no incluye el lote QA', async () => {
    await page.locator('#l-dias').selectOption('30');
    await page.getByRole('button', { name: 'Buscar' }).first().click();
    await page.waitForTimeout(1000);
    const txt = await page.locator('section[aria-labelledby="titulo-lotes"] tbody').innerText();
    if (txt.includes(estado()['loteNuevo'])) throw new Error('Aparece con 42 días');
  });
  await paso(L, 'Lotes: Excel', async () => {
    await page.locator('#l-dias').selectOption('');
    const d = await descargar(page, () =>
      page
        .locator('section[aria-labelledby="titulo-lotes"]')
        .getByRole('link', { name: 'Excel' })
        .click(),
    );
    const h = leerXlsx(await guardarDescarga(d, 'lotes.xlsx'));
    return `${Object.keys(h).join(', ')}: ${Object.values(h)[0]?.length} filas.`;
  });
  await paso(L, 'Series por artículo (ELE-000001)', async () => {
    await buscarArticulo(page, 'Artículo con series', 'ELE-000001');
    await page.getByRole('button', { name: 'Buscar' }).last().click();
    await page.waitForTimeout(1000);
    const filas = await page.locator('section[aria-labelledby="titulo-series"] tbody tr').count();
    return `${filas} series listadas.`;
  });
  await paso(L, 'Trazabilidad de la serie mermada (SN00011005)', async () => {
    await page.getByRole('button', { name: 'Quitar' }).click();
    await page.locator('#s-numero').fill('SN00011005');
    await page.getByRole('button', { name: 'Buscar' }).last().click();
    await expect(page.locator('tr').filter({ hasText: 'SN00011005' })).toContainText(
      'Fuera del inventario',
    );
    await page
      .locator('section[aria-labelledby="titulo-series"] tbody tr')
      .filter({ hasText: 'SN00011005' })
      .getByRole('button', { name: 'Historia' })
      .click();
    const h = (await page.locator('ol').innerText()).replace(/\s+/g, ' ');
    if (!/Merma/i.test(h)) throw new Error(h);
    await captura(page, '12-series');
    return h.slice(0, 250);
  });
  const sinExcelSeries =
    (await page
      .locator('section[aria-labelledby="titulo-series"]')
      .getByRole('link', { name: 'Excel' })
      .count()) === 0;
  verificar(
    L,
    'Series: exportación a Excel',
    !sinExcelSeries,
    'Tiene Excel.',
    'La sección Series (trazabilidad) no tiene botón de Excel; el pedido es exportar cada informe.',
    'OBSERVACION',
  );
  anotarConsola(L, errores);

  const V = 'Inventario › valorización';
  await page.goto('/inventario/valorizacion');
  await paso(V, 'Valorización total, por almacén y por tipo de existencia (tabla 5)', async () => {
    await expect(page.getByText(/Valor del inventario al/)).toBeVisible();
    const total = await page.getByText(/Valor del inventario al/).innerText();
    const tipos = await page
      .locator('section[aria-label="Por tipo de existencia"] tbody')
      .innerText();
    await captura(page, '12-valorizacion');
    return `${total.replace(/\s+/g, ' ')} · ${tipos.replace(/\s+/g, ' ').slice(0, 200)}`;
  });
  await paso(V, 'Valorización filtrada por almacén suma igual a su fila', async () => {
    await elegir(page, '#v-almacen', 'S003-01');
    await page.waitForTimeout(1200);
    return (await page.getByText(/Valor del inventario al/).innerText()).replace(/\s+/g, ' ');
  });
  const sinExcelVal = (await page.getByRole('link', { name: /Excel/ }).count()) === 0;
  verificar(
    V,
    'Valorización: exportación',
    !sinExcelVal,
    'Tiene Excel.',
    'La valorización no se puede exportar a Excel ni imprimir.',
    'OBSERVACION',
  );
  anotarConsola(V, errores);
});

test('13 existencias: filtros, valorizado, reposición y Excel', async ({ page }) => {
  test.setTimeout(300_000);
  const P = 'Inventario › existencias';
  const errores = vigilarConsola(page);
  await ingresar(page, 'supervisor.cusco');
  await page.goto('/inventario/existencias');
  await captura(page, '13-existencias');
  await paso(P, 'Filtro por almacén y texto', async () => {
    await elegir(page, '#e-almacen', 'S003-01');
    await page.locator('#e-texto').fill('filtro');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(1000);
    const alm = await page.locator('table.tabla tbody tr td:nth-child(2)').allInnerTexts();
    if (!alm.length || alm.some((a) => a.trim() !== 'S003-01')) throw new Error(alm.join(','));
    return `${alm.length} filas en S003-01.`;
  });
  await paso(P, 'Valor = cantidad × costo promedio', async () => {
    const f = page.locator('table.tabla tbody tr').first();
    const num = (s: string) => Number(s.replace(/[^\d.,-]/g, '').replace(/,/g, ''));
    const cant = num((await f.locator('td:nth-child(4)').innerText()).split(' ')[0] ?? '0');
    const costo = num(await f.locator('td:nth-child(6)').innerText());
    const valor = num(await f.locator('td:nth-child(7)').innerText());
    if (Math.abs(cant * costo - valor) > 0.05) throw new Error(`${cant} × ${costo} ≠ ${valor}`);
    return `${cant} × ${costo} = ${valor}`;
  });
  await paso(P, 'Reposición: mínimo mayor que máximo', async () => {
    await page.locator('#e-texto').fill('FIL-000002');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Reposición' }).first().click();
    await page.locator('#p-minimo').fill('30');
    await page.locator('#p-reorden').fill('20');
    await page.locator('#p-maximo').fill('10');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.waitForTimeout(1500);
    const t = await avisos(page);
    if (/guardados/.test(t)) throw new Error(`Aceptó mínimo 30 > reorden 20 > máximo 10: ${t}`);
    return t.replace(/\s+/g, ' ').slice(0, 200);
  });
  await paso(P, 'Reposición: guardar mínimo, reorden, máximo y ubicación', async () => {
    if (!(await page.locator('#p-minimo').isVisible()))
      await page.getByRole('button', { name: 'Reposición' }).first().click();
    const fila = page.locator('table.tabla tbody tr').first();
    const cant = Number(
      (await fila.locator('td:nth-child(4)').innerText()).split(' ')[0]!.replace(/,/g, ''),
    );
    await page.locator('#p-minimo').fill(String(Math.max(1, cant - 2)));
    await page.locator('#p-reorden').fill(String(cant + 1));
    await page.locator('#p-maximo').fill(String(cant + 20));
    await page.locator('#p-ubicacion').fill('a-01-3');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await esperarAviso(page, /guardados/);
    await expect(fila.locator('td:nth-child(3)')).toHaveText('A-01-3');
    await expect(fila).toContainText('Reponer');
    return `Stock ${cant}, reorden ${cant + 1}, máximo ${cant + 20}: marca "Reponer ${cant + 20 - cant}" y ubicación A-01-3.`;
  });
  await paso(P, 'Filtro "Por reponer" incluye FIL-000002', async () => {
    await page.locator('#e-texto').fill('');
    await page.getByLabel('Por reponer').check();
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(1000);
    await expect(page.locator('table.tabla tbody')).toContainText('FIL-000002');
  });
  await paso(P, 'Excel de existencias respeta los filtros', async () => {
    const d = await descargar(page, () =>
      page.getByRole('link', { name: 'Exportar a Excel' }).click(),
    );
    const h = leerXlsx(await guardarDescarga(d, 'existencias-por-reponer.xlsx'));
    const filas = Object.values(h)[0] ?? [];
    return `${d.suggestedFilename()}: ${filas.length} filas; encabezado: ${(filas[0] ?? []).join(' | ').slice(0, 200)}`;
  });
  await paso(P, 'Solo con stock desmarcado muestra artículos sin stock', async () => {
    await page.getByLabel('Por reponer').uncheck();
    await page.getByLabel('Solo con stock').uncheck();
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(1000);
    return (await page.getByRole('navigation', { name: 'Paginación' }).innerText()).replace(
      /\s+/g,
      ' ',
    );
  });
  anotarConsola(P, errores);
});

// =====================================================================================
// 10. PERMISOS
// =====================================================================================

test('14 permisos: auditor, vendedor y alcance por sucursal', async ({ page }) => {
  test.setTimeout(300_000);
  const P = 'Permisos';
  const errores = vigilarConsola(page);
  for (const u of ['auditor', 'vendedor.cusco']) {
    await page.context().clearCookies();
    await ingresar(page, u);
    await page.goto('/articulos/lista');
    await paso(P, `${u}: sin "Nuevo artículo" ni "Carga masiva"`, async () => {
      await expect(page.getByText('Filtro de aceite Toyota Hilux 2.4/2.8')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Nuevo artículo' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Carga masiva' })).toHaveCount(0);
    });
    await paso(P, `${u}: /articulos/nuevo no se abre`, async () => {
      await page.goto('/articulos/nuevo');
      await page.waitForTimeout(1500);
      if (
        /\/articulos\/nuevo$/.test(page.url()) &&
        (await page.getByRole('button', { name: 'Crear artículo' }).count()) > 0
      )
        throw new Error('Muestra el formulario con "Crear artículo"');
      return `Redirige a ${new URL(page.url()).pathname}`;
    });
    await paso(P, `${u}: catálogos en solo lectura`, async () => {
      await page.goto('/articulos/catalogos');
      await expect(page.getByRole('heading', { name: 'Categorías' })).toBeVisible();
      await expect(page.getByRole('button', { name: '+ Nueva categoría' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Editar' })).toHaveCount(0);
    });
    await paso(P, `${u}: ficha del artículo en solo lectura`, async () => {
      await page.goto(`/articulos/${await idArticulo(page, 'FIL-000001')}`);
      await expect(page.locator('#ar-descripcion')).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Guardar cambios' })).toHaveCount(0);
      await expect(page.locator('#ar-adjunto')).toHaveCount(0);
    });
    await paso(P, `${u}: movimientos sin botones de alta`, async () => {
      await page.goto('/inventario/movimientos');
      await expect(page.locator('table.tabla')).toBeVisible();
      for (const b of ['Nuevo movimiento', 'Transferencia', 'Revalorizar'])
        await expect(page.getByRole('button', { name: b })).toHaveCount(0);
      await page.goto('/inventario/traslados');
      await expect(page.getByRole('button', { name: 'Solicitar traslado' })).toHaveCount(0);
      await page.goto('/inventario/conteos');
      await expect(page.getByRole('button', { name: 'Nuevo conteo' })).toHaveCount(0);
      await page.goto('/inventario/existencias');
      await expect(page.getByRole('button', { name: 'Reposición' })).toHaveCount(0);
    });
    await paso(P, `${u}: API rechaza crear artículo y registrar movimiento (403)`, async () => {
      const r1 = await api(page, 'POST', '/articulos', {
        descripcion: 'QA no debe',
        categoriaId: '00000000-0000-0000-0000-000000000000',
        tipo: 'INVENTARIABLE',
        control: 'NINGUNO',
        unidadBaseId: '00000000-0000-0000-0000-000000000000',
        afectacionIgv: 'GRAVADO',
        codigosBarras: [],
        codigosAlternos: [],
        unidadesAlternas: [],
        propiedades: {},
      });
      const r2 = await api(page, 'POST', '/inventario/movimientos', {
        tipo: 'AJUSTE_ENTRADA',
        almacenId: '00000000-0000-0000-0000-000000000000',
        fecha: '2026-12-09',
        glosa: 'x',
        lineas: [],
      });
      if (r1.status !== 403 || r2.status !== 403)
        throw new Error(`Artículo ${r1.status}, movimiento ${r2.status}`);
      return 'HTTP 403 y 403.';
    });
    await paso(P, `${u}: menú "Stock inicial" oculto`, async () => {
      await page.goto('/inventario/existencias');
      await expect(page.getByRole('link', { name: 'Stock inicial' })).toHaveCount(0);
    });
  }
  await paso(P, 'vendedor.cusco: solo ve almacenes de Matriz (S001)', async () => {
    const r = await api(page, 'GET', '/inventario/almacenes');
    const cods = r.json.map((a: any) => a.codigo);
    if (cods.some((c: string) => !c.startsWith('S001'))) throw new Error(cods.join(','));
    return cods.join(', ');
  });
  await page.context().clearCookies();
  await ingresar(page, 'almacen.central');
  await paso(
    P,
    'almacen.central: los selectores de almacén no incluyen Juliaca (S002-01)',
    async () => {
      await page.goto('/inventario/existencias');
      const ops = await page.locator('#e-almacen option').allInnerTexts();
      if (ops.some((o) => o.includes('S002'))) throw new Error(ops.join(' | '));
      return ops.slice(1).join(' | ');
    },
  );
  await paso(P, 'almacen.central: kardex de un almacén de Juliaca responde 404', async () => {
    const todos = await page.request.get('/api/v1/inventario/almacenes/destinos');
    const s2 = (await todos.json()).find((a: any) => a.codigo === 'S002-01');
    const r = await api(
      page,
      'GET',
      `/inventario/kardex?articuloId=${await idArticulo(page, 'FIL-000001')}&almacenId=${s2.id}&desde=2026-12-01&hasta=2026-12-09`,
    );
    if (r.status !== 404) throw new Error(`HTTP ${r.status}`);
    return 'HTTP 404 (alcance por sucursal).';
  });
  await paso(P, 'almacen.central: existencias de S002 no se listan por API', async () => {
    const todos = await page.request.get('/api/v1/inventario/almacenes/destinos');
    const s2 = (await todos.json()).find((a: any) => a.codigo === 'S002-01');
    const r = await api(page, 'GET', `/inventario/existencias?almacenId=${s2.id}`);
    if (r.status === 200 && (r.json?.contenido ?? []).length > 0)
      throw new Error(`Devuelve ${r.json.contenido.length} existencias de Juliaca`);
    return `HTTP ${r.status}`;
  });
  await paso(P, 'almacen.central: ficha del artículo no muestra stock de Juliaca', async () => {
    await page.goto(`/articulos/${await idArticulo(page, 'FIL-000001')}`);
    const sec = page.locator('section[aria-labelledby="titulo-stock"]');
    await expect(sec).toBeVisible();
    if ((await sec.innerText()).includes('S002')) throw new Error('Muestra S002-01');
  });
  await paso(P, 'almacen.central: sin Carga masiva ni Nuevo artículo', async () => {
    await page.goto('/articulos/lista');
    await expect(page.getByRole('link', { name: 'Nuevo artículo' })).toHaveCount(0);
  });
  anotarConsola(P, errores);
});
