import { expect, test, type Download, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { ingresar, vigilarConsola } from './apoyo';

/**
 * QA de Créditos (por cobrar / por pagar), tesorería de proveedores (retención, detracción,
 * percepción, bancarización), centros de costo y beneficio y reportes.
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/creditos-centros-reportes.spec.ts
 * Cada caso se anota en /tmp/repuestos-qa-capturas/creditos/casos.json (pantalla, acción, resultado).
 */

const DIR = '/tmp/repuestos-qa-capturas/creditos/reverif';
const ESTADO = `${DIR}/estado.json`;
const CASOS = `${DIR}/casos.json`;
mkdirSync(DIR, { recursive: true });

type Resultado = 'OK' | 'FALLA' | 'OBSERVACION';
interface Caso {
  pantalla: string;
  accion: string;
  resultado: Resultado;
  detalle: string;
}

function leer<T>(ruta: string, defecto: T): T {
  return existsSync(ruta) ? (JSON.parse(readFileSync(ruta, 'utf8')) as T) : defecto;
}

/** Anota un caso (reemplaza uno anterior con la misma pantalla y acción). */
function caso(pantalla: string, accion: string, resultado: Resultado, detalle = ''): void {
  const lista = leer<Caso[]>(CASOS, []).filter(
    (c) => !(c.pantalla === pantalla && c.accion === accion),
  );
  lista.push({ pantalla, accion, resultado, detalle });
  writeFileSync(CASOS, JSON.stringify(lista, null, 2));
}

/** Verifica una condición sin cortar la prueba y la anota como caso. */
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

function estado(): Record<string, string> {
  return leer<Record<string, string>>(ESTADO, {});
}
function guardarEstado(datos: Record<string, string>): void {
  writeFileSync(ESTADO, JSON.stringify({ ...estado(), ...datos }, null, 2));
}

async function captura(page: Page, nombre: string): Promise<void> {
  await page.screenshot({ path: `${DIR}/${nombre}.png`, fullPage: true });
}

/** Errores de consola anotados como caso por pantalla. */
function anotarConsola(pantalla: string, errores: string[]): void {
  verificar(
    pantalla,
    'Consola sin errores',
    errores.length === 0,
    'Sin errores de JavaScript ni de consola.',
    `Errores: ${errores.slice(0, 3).join(' | ')}`,
  );
  errores.length = 0;
}

async function descargar(page: Page, accion: () => Promise<void>): Promise<Download> {
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), accion()]);
  return d;
}

/** Guarda la descarga y devuelve su ruta, tamaño y primeros bytes (PK = xlsx, %PDF = pdf). */
async function guardarDescarga(d: Download, nombre: string) {
  const ruta = `${DIR}/${nombre}`;
  await d.saveAs(ruta);
  const datos = readFileSync(ruta);
  return { ruta, tamanio: datos.length, cabecera: datos.subarray(0, 4).toString('latin1') };
}

const API = '/api/v1';
const HOY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
const SUFIJO = String(Date.now()).slice(-6);

// ------------------------------------------------------------------------------------------
// 0. Datos: compras que generan deudas nuevas (Compras › Registrar, usuario compras)
// ------------------------------------------------------------------------------------------

interface CompraQa {
  clave: string;
  usuario: 'compras' | 'gerente';
  proveedor: string;
  serie: string;
  descripcion: string;
  precio: number;
  /** Con artículo: entra al almacén (no pide centro de costo). Sin él: línea de gasto. */
  articulo?: string;
  moneda?: 'USD';
  detraccion?: string;
  percepcion?: string;
}

async function registrarCompra(page: Page, c: CompraQa): Promise<string | null> {
  await page.goto('/compras/registrar');
  await page.getByLabel('Proveedor').fill(c.proveedor);
  await page
    .getByRole('listbox', { name: 'Proveedores encontrados' })
    .getByRole('option')
    .first()
    .click({ timeout: 15_000 });
  await page.locator('#co-tipo').selectOption('FACTURA');
  await page.locator('#co-serie').fill(c.serie);
  await page.locator('#co-numero').fill(SUFIJO);
  await page.locator('#co-emision').fill(HOY);
  await page.locator('#co-emision').blur();
  if (c.moneda) {
    await page.locator('#co-moneda').selectOption(c.moneda);
    await expect(page.locator('#co-tc')).not.toHaveValue('', { timeout: 10_000 });
  }
  if (c.detraccion) await page.locator('#co-detraccion').selectOption(c.detraccion);
  if (c.percepcion) await page.locator('#co-percepcion').selectOption(c.percepcion);
  if (c.articulo) {
    await page.getByLabel('Agregar artículo').fill(c.articulo);
    await page
      .getByRole('listbox', { name: 'Resultados de Agregar artículo' })
      .getByRole('option')
      .first()
      .click({ timeout: 15_000 });
    await page.locator('#co-cant-0').fill('100');
  } else {
    await page.getByRole('button', { name: '+ Gasto (flete, servicio)' }).click();
    await page.locator('#co-desc-0').fill(c.descripcion);
    const opciones = await page.locator('#co-centro-0 option').count();
    if (opciones <= 1) return null;
    await page.locator('#co-centro-0').selectOption({ index: 1 }, { timeout: 5_000 });
    await page.locator('#co-nat-0').fill('63');
    await page.locator('#co-cant-0').fill('1');
  }
  await page.locator('#co-precio-0').fill(String(c.precio));
  await page.locator('#co-glosa').fill(`QA créditos ${c.clave} ${SUFIJO}`);
  await captura(page, `00-compra-${c.clave}-formulario`);
  await page.getByRole('button', { name: 'Registrar', exact: true }).click();
  try {
    await expect(page).toHaveURL(/\/compras\/documento\//, { timeout: 30_000 });
  } catch {
    await captura(page, `00-compra-${c.clave}-error`);
    throw new Error(
      `No se registró la compra ${c.clave}: ${await page.locator('app-error-api').innerText()}`,
    );
  }
  return page.url().split('/').pop()!;
}

const R = 'Re-verificación';
const ARCH = `${DIR}/archivos`;

async function cuentaDe(
  page: Page,
  comprobante: string,
): Promise<{ id: string; numero: string } | null> {
  const r = await (
    await page.request.get(`${API}/creditos/pagar/cuentas?texto=${comprobante}&estado=`)
  ).json();
  return r.contenido?.find((c: { comprobante: string }) => c.comprobante === comprobante) ?? null;
}

async function pagar(
  page: Page,
  d: { monto?: string; ref: string; banco?: string; medio?: string },
) {
  if (d.medio) await page.locator('#pp-medio').selectOption(d.medio);
  if (d.monto) await page.locator('#pp-monto').fill(d.monto);
  await page.locator('#pp-ref').fill(d.ref);
  await page.locator('#pp-banco').fill(d.banco ?? '');
  await page.getByRole('button', { name: 'Registrar pago' }).click();
  await page.waitForTimeout(1500);
}

test.describe.serial('Re-verificación QA créditos, centros y reportes', () => {
  test('R01 ALTA-1 comprador registra servicios con centro de costo; BAJA-4 plazo SPOT', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const errores = vigilarConsola(page);
    await ingresar(page, 'compras');
    await page.goto('/compras/registrar');
    await page.getByRole('button', { name: '+ Gasto (flete, servicio)' }).click();
    const n = (await page.locator('#co-centro-0 option').count()) - 1;
    await captura(page, 'R01-comprador-centros');
    verificar(
      R,
      'ALTA-1 comprador ve centros de costo en una línea de gasto',
      n > 0,
      `CORREGIDA: ${n} centros imputables en el desplegable.`,
      'PERSISTE: desplegable vacío.',
    );
    const servicios: CompraQa[] = [
      {
        clave: 'servicio',
        usuario: 'compras',
        proveedor: '20698797305',
        serie: 'F081',
        descripcion: 'Rectificado de culata (servicio) QA',
        precio: 2500,
      },
      {
        clave: 'detraccion',
        usuario: 'compras',
        proveedor: '20697880934',
        serie: 'F082',
        descripcion: 'Mantenimiento de elevador hidráulico QA',
        precio: 1500,
        detraccion: '020',
      },
    ];
    for (const c of servicios) {
      const id = await registrarCompra(page, c);
      const compra = id ? await (await page.request.get(`${API}/compras/${id}`)).json() : null;
      verificar(
        R,
        `ALTA-1 comprador registra ${c.descripcion}`,
        !!compra,
        `CORREGIDA: ${compra?.numero} ${c.serie}-${SUFIJO} S/ ${compra?.total}.`,
        'PERSISTE: no se pudo registrar.',
      );
      if (compra)
        guardarEstado({
          [`rv_${c.clave}`]: `${c.serie}-${SUFIJO}`,
          [`rv_${c.clave}_compra`]: compra.numero,
        });
    }
    anotarConsola(`${R} · Compras`, errores);
    await page.context().clearCookies();
    await ingresar(page, 'contador');
    const cDet = await cuentaDe(page, estado().rv_detraccion);
    if (cDet) {
      await page.goto(`/creditos/pagar/${cDet.id}`);
      await page.waitForTimeout(1500);
      const t = await page.locator('main').innerText();
      await captura(page, 'R01-detraccion-plazo');
      const aviso = t.match(/hasta el ([0-9/-]+)/)?.[1];
      verificar(
        R,
        'BAJA-4 plazo SPOT descuenta el feriado y sale dd/MM/yyyy',
        aviso === '08/01/2027',
        `CORREGIDA: aviso "hasta el ${aviso}" (${cDet.numero}).`,
        `PERSISTE: aviso "hasta el ${aviso}".`,
      );
      // BAJA-3 constancia vacía
      await page.locator('#pd-numero').fill('12');
      await page.getByRole('button', { name: 'Registrar constancia' }).click();
      await page.waitForTimeout(800);
      const msg = await page.locator('.error-campo, app-error-api').allInnerTexts();
      caso(
        R,
        'BAJA-3 constancia inválida muestra mensaje',
        msg.join('').trim() ? 'OK' : 'OBSERVACION',
        msg.join('').trim()
          ? `CORREGIDA: ${msg.join(' ')}`
          : 'PERSISTE: no se envía y no aparece ningún mensaje.',
      );
      guardarEstado({ rv_cpDet: cDet.numero });
    }
  });

  test('R02 retención: BAJA-7 texto con moneda, BAJA-1 enlace R001, BAJA-3, BAJA-8, BAJA-5', async ({
    page,
  }) => {
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    const c = await cuentaDe(page, estado().rv_servicio);
    if (!c)
      return caso(R, 'Cuenta del servicio con retención', 'FALLA', 'No se encontró la cuenta.');
    await page.goto(`/creditos/pagar/${c.id}`);
    await page.waitForTimeout(1500);
    const t = await page.locator('main').innerText();
    verificar(
      R,
      'Regresión: factura de servicio S/ 2,950 sujeta a retención',
      t.includes('Agente de retención'),
      `OK (${c.numero}).`,
      'No retiene.',
    );
    await page.locator('#pp-monto').fill('1000');
    const aviso = await page.getByText(/Se retienen/).innerText();
    verificar(
      R,
      'BAJA-7 texto de retención con moneda (PEN)',
      aviso.includes('S/ 30.00') && aviso.includes('S/ 970.00'),
      `CORREGIDA: "${aviso}"`,
      `PERSISTE: "${aviso}"`,
    );
    await pagar(page, { monto: '1000', ref: '' });
    const msg = (await page.locator('.error-campo, app-error-api').allInnerTexts())
      .join(' ')
      .trim();
    caso(
      R,
      'BAJA-3 pago sin N.° de operación muestra mensaje',
      msg ? 'OK' : 'OBSERVACION',
      msg
        ? `CORREGIDA: ${msg}`
        : 'PERSISTE (no se tocó): no se envía y no aparece mensaje ni campo marcado.',
    );
    await pagar(page, {
      monto: '1000',
      ref: `OP-RV-${SUFIJO}`,
      banco: 'BCP',
      medio: 'TRANSFERENCIA',
    });
    const fin = await page.locator('main').innerText();
    const r = fin.match(/Retención[^\n]*?(R\d{3}-\d+)/)?.[1];
    verificar(
      R,
      'Regresión: pago con retención y comprobante R001',
      !!r && r.startsWith('R001-'),
      `OK: ${r}; saldo S/ 1,950.00.`,
      (await page.locator('app-error-api').innerText()) || fin.slice(0, 300),
    );
    await captura(page, 'R02-pago-retencion');
    if (r) {
      guardarEstado({ rv_r001: r });
      await page.getByRole('link', { name: r }).click();
      await expect(page).toHaveURL(/facturacion\/retenciones/);
      await page.waitForTimeout(1800);
      const filtro = await page.locator('#re-texto').inputValue();
      const filas = await page.locator('table.tabla tbody tr').allInnerTexts();
      await captura(page, 'R02-retenciones-filtrado');
      verificar(
        R,
        'BAJA-1 enlace al R001 filtra el listado',
        filtro === r && filas.length === 1 && filas[0].includes(r),
        `CORREGIDA: buscador "${filtro}", 1 fila.`,
        `PERSISTE: buscador "${filtro}", ${filas.length} filas.`,
      );
      const periodo = await page.locator('#re-periodo').inputValue();
      verificar(
        R,
        'BAJA-5 mes del PDT 626 en hora de Lima',
        periodo === HOY.slice(0, 7),
        `CORREGIDA: ${periodo}.`,
        `PERSISTE: ${periodo} (hoy en Lima ${HOY}).`,
      );
      const href = await page
        .locator('table.tabla tbody tr')
        .first()
        .getByRole('link', { name: 'PDF' })
        .getAttribute('href');
      const pdf = await page.request.get(href!);
      verificar(
        R,
        'Regresión: PDF del comprobante de retención',
        (await pdf.body()).subarray(0, 4).toString() === '%PDF',
        'OK.',
        `HTTP ${pdf.status()}`,
      );
      const d = await descargar(page, () =>
        page.getByRole('link', { name: 'Descargar Excel' }).click(),
      );
      const x = await guardarDescarga(d, 'R02-registro-pdt626.xlsx');
      verificar(
        R,
        'Regresión: registro PDT 626 en Excel',
        x.cabecera.startsWith('PK'),
        `OK ${x.tamanio} bytes.`,
        x.cabecera,
      );
    }
    // Cuenta en USD (CP-00000011 de la primera ronda)
    const usd = await cuentaDe(page, 'F074-876699');
    if (usd) {
      await page.goto(`/creditos/pagar/${usd.id}`);
      await page.waitForTimeout(1500);
      await page.locator('#pp-monto').fill('100');
      const a = await page
        .getByText(/Se retienen/)
        .innerText()
        .catch(() => '');
      verificar(
        R,
        'BAJA-7 texto de retención en USD con moneda y aclaración en soles',
        a.includes('US$') && /soles/.test(a),
        `CORREGIDA: "${a}"`,
        `PERSISTE: "${a}"`,
      );
    }
    await page.goto('/creditos/pagar');
    await page.locator('#cp-texto').fill('bosch');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await expect(page.locator('table.tabla tbody tr').first()).toContainText('BOSCH');
    const filas = await page.locator('table.tabla tbody tr').allInnerTexts();
    const fUsd = filas.find((f) => f.includes('F074')) ?? '';
    verificar(
      R,
      'BAJA-8 saldo con símbolo de moneda',
      (fUsd.match(/US\$/g) ?? []).length >= 2,
      `CORREGIDA: ${fUsd.replace(/\s+/g, ' ')}`,
      `PERSISTE: ${fUsd.replace(/\s+/g, ' ')}`,
    );
    anotarConsola(`${R} · Por pagar`, errores);
  });

  test('R03 ALTA-2 retención en cuentas de la carga inicial; MEDIA-1/2 fechas', async ({
    page,
  }) => {
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    const cp1 = await cuentaDe(page, 'F002-00007802');
    if (cp1) {
      await page.goto(`/creditos/pagar/${cp1.id}`);
      await page.waitForTimeout(1500);
      const t = await page.locator('main').innerText();
      await page.locator('#pp-monto').fill('1000');
      const aviso = await page
        .getByText(/Se retienen/)
        .innerText()
        .catch(() => '');
      await captura(page, 'R03-cp1-retencion');
      verificar(
        R,
        'ALTA-2 CP-00000001 (carga de demo, ETNA S/ 6,007.73) retiene',
        t.includes('Agente de retención') && aviso.includes('30.00'),
        `CORREGIDA: aviso de agente de retención; "${aviso}".`,
        'PERSISTE: no retiene.',
      );
    }
    await page.goto('/creditos/carga-inicial');
    const sec = page.locator('app-carga-excel').filter({ hasText: 'Cuentas por pagar pendientes' });
    const titulo = page.locator('#titulo-resultado');
    await sec.locator('input[type=file]').setInputFiles(`${ARCH}/pagar-fechas.xlsx`);
    await sec.getByRole('button', { name: 'Validar' }).click();
    await expect(titulo).toBeVisible({ timeout: 20_000 });
    const tp = await page.locator('section[aria-labelledby=titulo-resultado] table').innerText();
    await captura(page, 'R03-carga-pagar-fechas');
    verificar(
      R,
      'MEDIA-1 carga por pagar rechaza 31/02/2026',
      /2 fila\(s\) con errores/.test(await titulo.innerText()),
      `CORREGIDA: ${await titulo.innerText()} · ${tp.replace(/\n/g, ' | ').slice(0, 400)}`,
      `PERSISTE: ${await titulo.innerText()} · ${tp.replace(/\n/g, ' | ').slice(0, 300)}`,
    );
    await sec.locator('input[type=file]').setInputFiles(`${ARCH}/pagar-ok.xlsx`);
    await sec.getByRole('button', { name: 'Validar' }).click();
    await expect(titulo).toContainText('Validación correcta', { timeout: 20_000 });
    await sec.getByRole('button', { name: 'Importar' }).click();
    await expect(titulo).toContainText('Importación aplicada', { timeout: 20_000 });
    const r = await (
      await page.request.get(`${API}/creditos/pagar/cuentas?texto=F009-R&estado=`)
    ).json();
    const det = [];
    for (const c of r.contenido)
      det.push(await (await page.request.get(`${API}/creditos/pagar/cuentas/${c.id}`)).json());
    const grande = det.find((d) => d.monto === 2360);
    const chica = det.find((d) => d.monto === 590);
    verificar(
      R,
      'ALTA-2 cuenta importada S/ 2,360 de proveedor común queda sujeta',
      grande?.retiene === true,
      `CORREGIDA: ${grande?.numero} retiene=true.`,
      `PERSISTE: ${grande?.numero} retiene=${grande?.retiene}.`,
    );
    verificar(
      R,
      'ALTA-2 cuenta importada S/ 590 (≤ 700) no queda sujeta',
      chica?.retiene === false,
      `OK: ${chica?.numero} retiene=false.`,
      `${chica?.numero} retiene=${chica?.retiene}.`,
    );
    guardarEstado({
      rv_importadas: `${grande?.numero} (S/ 2,360, retiene) y ${chica?.numero} (S/ 590)`,
    });
    anotarConsola(`${R} · Carga por pagar`, errores);
    await page.context().clearCookies();
    await ingresar(page, 'supervisor.cusco');
    await page.goto('/creditos/carga-inicial');
    const sc = page.locator('app-carga-excel').filter({ hasText: 'Cuentas por cobrar pendientes' });
    await sc.locator('input[type=file]').setInputFiles(`${ARCH}/cobrar-fechas.xlsx`);
    await sc.getByRole('button', { name: 'Validar' }).click();
    await expect(titulo).toBeVisible({ timeout: 20_000 });
    const tc = await page.locator('section[aria-labelledby=titulo-resultado] table').innerText();
    await captura(page, 'R03-carga-cobrar-fechas');
    const filas = tc.split('\n');
    const f31 = filas.find((l) => l.includes('F001-8')) ?? '';
    const fut = tc.slice(tc.indexOf('F001-FUT'), tc.indexOf('F001-FUT') + 200);
    verificar(
      R,
      'MEDIA-1 carga por cobrar rechaza 31/02/2026',
      /Error/.test(tc.slice(tc.indexOf('F001-8'), tc.indexOf('F001-8') + 200)),
      `CORREGIDA: ${tc.slice(tc.indexOf('F001-8'), tc.indexOf('F001-8') + 160).replace(/\n/g, ' ')}`,
      `PERSISTE: ${f31}`,
    );
    verificar(
      R,
      'MEDIA-2 carga por cobrar rechaza emisión futura',
      /Error/.test(fut),
      `CORREGIDA: ${fut.replace(/\n/g, ' ')}`,
      `PERSISTE: ${fut.replace(/\n/g, ' ')}`,
    );
    verificar(
      R,
      'Regresión: la fila válida sigue correcta',
      /2 fila\(s\) con errores de 3/.test(await titulo.innerText()),
      `OK: ${await titulo.innerText()}`,
      await titulo.innerText(),
    );
    anotarConsola(`${R} · Carga por cobrar`, errores);
  });

  test('R04 MEDIA-4 por cobrar: resumen por antigüedad y sucursal; por pagar sucursal', async ({
    page,
  }) => {
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/creditos/cobrar');
    await page.waitForTimeout(1500);
    await captura(page, 'R04-cobrar');
    const txt = await page.locator('main').innerText();
    verificar(
      R,
      'MEDIA-4 resumen por antigüedad en Por cobrar',
      /Por vencer/.test(txt) && /1–30|1-30/.test(txt) && /90/.test(txt),
      `CORREGIDA: ${txt.slice(txt.indexOf('Por vencer') - 40, txt.indexOf('Por vencer') + 220).replace(/\n/g, ' ')}`,
      'PERSISTE: sin resumen.',
    );
    const ops = await page.locator('#cr-sucursal option').allInnerTexts();
    verificar(
      R,
      'MEDIA-4 filtro de sucursal en Por cobrar',
      ops.length > 1,
      `CORREGIDA: ${ops.join(', ')}`,
      'PERSISTE: sin filtro.',
    );
    const filas = page.locator('table.tabla tbody tr');
    const total = await filas.count();
    const juliaca = ops.findIndex((o) => /Juliaca/.test(o));
    if (juliaca > 0) {
      await page.locator('#cr-sucursal').selectOption({ index: juliaca });
      await page.getByRole('button', { name: 'Buscar' }).click();
      await page.waitForTimeout(1200);
      const fj = await filas.allInnerTexts();
      caso(
        R,
        'MEDIA-4 filtrar Por cobrar por Tienda Juliaca',
        fj.length < total ? 'OK' : 'OBSERVACION',
        `${fj.length} fila(s) de ${total}: ${fj.map((x) => x.split('\t')[0]).join(', ')}`,
      );
      const d = await descargar(page, () =>
        page.getByRole('link', { name: 'Exportar Excel' }).click(),
      );
      const x = await guardarDescarga(d, 'R04-cobrar-juliaca.xlsx');
      verificar(
        R,
        'Regresión: Excel de por cobrar con filtro de sucursal',
        x.cabecera.startsWith('PK'),
        `OK ${x.tamanio} bytes.`,
        x.cabecera,
      );
    }
    await page.goto('/creditos/pagar');
    await page.waitForTimeout(1200);
    const opp = await page.locator('#cp-sucursal option').allInnerTexts();
    verificar(
      R,
      'MEDIA-4 filtro de sucursal en Por pagar',
      opp.length > 1,
      `CORREGIDA: ${opp.join(', ')}`,
      'PERSISTE: sin filtro.',
    );
    const resumen = await page.getByRole('region', { name: 'Resumen' }).innerText();
    verificar(
      R,
      'Regresión: resumen de Por pagar',
      resumen.includes('Por pagar en soles') && resumen.includes('dólares'),
      'OK.',
      resumen,
    );
    anotarConsola(`${R} · Créditos`, errores);
  });

  test('R05 BAJA-2 caja.cusco abre /creditos', async ({ page }) => {
    await ingresar(page, 'caja.cusco');
    await page.goto('/creditos');
    await page.waitForTimeout(2000);
    await captura(page, 'R05-caja-creditos');
    verificar(
      R,
      'BAJA-2 caja.cusco con URL /creditos',
      /creditos\/cobrar/.test(page.url()),
      `CORREGIDA: llega a ${page.url()}.`,
      `PERSISTE: ${page.url()}.`,
    );
    await page.goto('/creditos/pagar');
    await page.waitForTimeout(1200);
    verificar(
      R,
      'Regresión: caja.cusco sigue sin Por pagar',
      !/creditos\/pagar/.test(page.url()) || (await page.locator('table.tabla').count()) === 0,
      `OK: ${page.url()}.`,
      'Entra a Por pagar.',
    );
    await page.context().clearCookies();
    await ingresar(page, 'contador');
    await page.goto('/creditos');
    await page.waitForTimeout(1500);
    verificar(
      R,
      'Regresión: contador con URL /creditos va a Por cobrar',
      /creditos\/cobrar/.test(page.url()),
      `OK: ${page.url()}.`,
      page.url(),
    );
  });

  test('R06 centros: BAJA-9, BAJA-6, MEDIA-3, artículos con centro de beneficio', async ({
    page,
  }) => {
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/centros/costo');
    await page.waitForTimeout(1500);
    const t = await page.locator('table.tabla tbody').innerText();
    await captura(page, 'R06-centros-costo');
    verificar(
      R,
      'BAJA-9 tabla de centros con la descripción de la función',
      t.includes('Gastos de administración (94)') && !t.includes('ADMINISTRACION (94)'),
      'CORREGIDA: "Gastos de administración (94)", "Gastos de ventas (95)".',
      `PERSISTE: ${t.slice(0, 200)}`,
    );
    // Extorno en la misma página
    await page.goto('/centros/imputaciones');
    await page.getByRole('button', { name: 'Imputación manual' }).click();
    const glosa = `Ajuste re-verificación QA ${SUFIJO}`;
    await page.locator('#n-glosa').fill(glosa);
    await page.locator('#n-naturaleza').fill('65');
    await page.locator('#n-monto').fill('120');
    const v = await page.locator('#l-centro-0 option', { hasText: 'CC-SIS' }).getAttribute('value');
    await page.locator('#l-centro-0').selectOption(v!);
    await page.getByRole('button', { name: 'Registrar' }).click();
    await page.waitForTimeout(1500);
    await page
      .locator('tr', { hasText: glosa })
      .first()
      .getByRole('button', { name: 'Extornar' })
      .click();
    await page.locator('app-dialogo textarea').fill('Extorno de re-verificación QA');
    await page.locator('app-dialogo').getByRole('button', { name: 'Extornar' }).click();
    await page.waitForTimeout(1800);
    await captura(page, 'R06-extorno');
    const botones = await page
      .locator('tr', { hasText: glosa })
      .getByRole('button', { name: 'Extornar' })
      .count();
    verificar(
      R,
      'BAJA-6 imputación extornada ya no ofrece Extornar',
      botones === 0,
      'CORREGIDA: sin botón en la original ni en el extorno.',
      `PERSISTE: ${botones} botón(es).`,
    );
    const ext = await page.locator('tr', { hasText: 'Extorno de re-verificación QA' }).count();
    verificar(
      R,
      'Regresión: línea de extorno negativa',
      ext > 0,
      'OK: aparece el extorno.',
      'No aparece el extorno.',
    );
    // Reportes Excel
    await page.goto('/centros/reportes');
    await page.waitForTimeout(1500);
    const enlaces = page.getByRole('link', { name: 'Exportar Excel' });
    const nEnl = await enlaces.count();
    verificar(
      R,
      'MEDIA-3 tres "Exportar Excel" en reportes de centros',
      nEnl === 3,
      `CORREGIDA: ${nEnl} enlaces.`,
      `PERSISTE: ${nEnl}.`,
    );
    const nombres = ['costos', 'resultado', 'funcion'];
    for (let i = 0; i < nEnl; i++) {
      const d = await descargar(page, () => enlaces.nth(i).click());
      const x = await guardarDescarga(d, `R06-centros-${nombres[i] ?? i}.xlsx`);
      verificar(
        R,
        `MEDIA-3 Excel ${nombres[i]}`,
        x.cabecera.startsWith('PK') && x.tamanio > 1000,
        `CORREGIDA: ${d.suggestedFilename()} ${x.tamanio} bytes.`,
        `PERSISTE: ${x.cabecera} ${x.tamanio}`,
      );
    }
    const res = await page
      .locator('.tarjeta', { hasText: 'Resultado por centro de beneficio' })
      .innerText();
    const func = await page
      .locator('.tarjeta', { hasText: 'Estado de resultados por función' })
      .innerText();
    caso(
      R,
      'Datos: ventas imputan ingresos (artículos con centro de beneficio)',
      /CB-REP[^\n]*S\/\s?[1-9]/.test(res) ? 'OK' : 'OBSERVACION',
      `${res
        .split('\n')
        .filter((l) => /CB-(REP|ACC|SER|EMP)/.test(l))
        .join(' · ')} || ${func.split('\n').slice(1, 3).join(' ')}`,
    );
    const art = await (
      await page.request.get(`${API}/articulos?tamanio=1&texto=MOT-000003`)
    ).json();
    const a = await (await page.request.get(`${API}/articulos/${art.contenido[0].id}`)).json();
    verificar(
      R,
      'Datos: artículo MOT-000003 con centro de beneficio',
      !!a.centroBeneficioId,
      `OK: centroBeneficioId ${a.centroBeneficioId}.`,
      'Sin centro de beneficio.',
    );
    anotarConsola(`${R} · Centros`, errores);
  });

  test('R07 regresión: reportes, inicio y permisos', async ({ page }) => {
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.waitForTimeout(1200);
    verificar(
      R,
      'Regresión: inicio con tarjetas Por cobrar y Por pagar',
      (await page.getByLabel('Por cobrar').count()) > 0 &&
        (await page.getByLabel('Por pagar').count()) > 0,
      'OK.',
      'Faltan tarjetas.',
    );
    await page.goto('/reportes/ventas');
    await page.waitForTimeout(1500);
    const tot = await page.locator('table.tabla tfoot').innerText();
    verificar(
      R,
      'Regresión: reporte de ventas',
      /Total/.test(tot),
      `OK: ${tot.replace(/\s+/g, ' ')}`,
      tot,
    );
    const d = await descargar(page, () =>
      page.getByRole('link', { name: 'Exportar Excel' }).click(),
    );
    verificar(
      R,
      'Regresión: Excel de ventas',
      (await guardarDescarga(d, 'R07-ventas.xlsx')).cabecera.startsWith('PK'),
      'OK.',
      'Inválido.',
    );
    await page.goto('/reportes/comisiones');
    await page.waitForTimeout(1500);
    verificar(
      R,
      'Regresión: comisiones',
      (await page.locator('table.tabla').innerText()).includes('vendedor.cusco') ||
        (await page.locator('table.tabla').innerText()).includes('Sin ventas'),
      'OK.',
      'Error.',
    );
    anotarConsola(`${R} · Reportes`, errores);
    await page.context().clearCookies();
    await ingresar(page, 'auditor');
    await page.goto('/creditos/pagar');
    await page.waitForTimeout(1200);
    const id = (await cuentaDe(page, 'F073-876699'))?.id;
    if (id) {
      await page.goto(`/creditos/pagar/${id}`);
      await page.waitForTimeout(1200);
      verificar(
        R,
        'Regresión: auditor sin Registrar pago',
        (await page.getByRole('button', { name: 'Registrar pago' }).count()) === 0,
        'OK.',
        'Ve el formulario.',
      );
    }
    await page.goto('/centros/reportes');
    await page.waitForTimeout(1200);
    caso(
      R,
      'Auditor ve los Excel de centros',
      (await page.getByRole('link', { name: 'Exportar Excel' }).count()) === 3
        ? 'OK'
        : 'OBSERVACION',
      `${await page.getByRole('link', { name: 'Exportar Excel' }).count()} enlaces.`,
    );
    anotarConsola(`${R} · Auditor`, errores);
  });
});
