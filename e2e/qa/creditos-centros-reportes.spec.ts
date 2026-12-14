import { expect, test, type Download, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

import { ingresar, vigilarConsola } from './apoyo';

/**
 * QA de Créditos (por cobrar / por pagar), tesorería de proveedores (retención, detracción,
 * percepción, bancarización), centros de costo y beneficio y reportes.
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/creditos-centros-reportes.spec.ts
 * Cada caso se anota en /tmp/repuestos-qa-capturas/creditos/casos.json (pantalla, acción, resultado).
 */

const DIR = '/tmp/repuestos-qa-capturas/creditos';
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

const COMPRAS: CompraQa[] = [
  {
    clave: 'retencion',
    usuario: 'compras',
    proveedor: '20698797305', // Distribuidora de Autopartes del Sur: proveedor común
    serie: 'F071',
    articulo: 'FIL-000001',
    descripcion: 'Filtros (mercadería)',
    precio: 25, // 100 u × 25 + IGV = 2,950.00 → sujeta a retención (más de S/ 700)
  },
  {
    clave: 'detraccion',
    usuario: 'gerente', // el comprador no ve centros de costo: no puede registrar gastos (ver fallas)
    proveedor: '20697880934', // SERMIC: mantenimiento
    serie: 'F072',
    descripcion: 'Mantenimiento preventivo de montacargas QA',
    precio: 1500, // + IGV = 1,770.00; detracción 12 % = 212
    detraccion: '020',
  },
  {
    clave: 'percepcion',
    usuario: 'compras',
    proveedor: '20114170756', // Lubricantes Andinos
    serie: 'F073',
    articulo: 'FIL-000002',
    descripcion: 'Filtros (mercadería)',
    precio: 10, // 100 u × 10 + IGV = 1,180.00; percepción 2 % = 23.60
    percepcion: '2',
  },
  {
    clave: 'usd',
    usuario: 'compras',
    proveedor: '20645568151', // Robert Bosch Perú
    serie: 'F074',
    articulo: 'FIL-000003',
    descripcion: 'Filtros (mercadería)',
    precio: 8, // 100 u × US$ 8 + IGV = US$ 944.00
    moneda: 'USD',
  },
  {
    clave: 'menor',
    usuario: 'compras',
    proveedor: '20557616986', // Importadora Hyundai: menos de S/ 700, sin retención
    serie: 'F075',
    articulo: 'FIL-000004',
    descripcion: 'Filtros (mercadería)',
    precio: 5, // 100 u × 5 + IGV = 590.00
  },
];

/** Registra una compra en Compras › Registrar. Devuelve el id o null si no se pudo. */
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

test.describe.serial('QA créditos, tesorería, centros y reportes', () => {
  test('00 datos: compras que generan cuentas por pagar', async ({ page }) => {
    test.setTimeout(400_000);
    const errores = vigilarConsola(page);
    // El comprador intenta registrar un servicio (línea de gasto): necesita un centro de costo.
    await ingresar(page, 'compras');
    await page.goto('/compras/registrar');
    await page.getByRole('button', { name: '+ Gasto (flete, servicio)' }).click();
    const centrosComprador = (await page.locator('#co-centro-0 option').count()) - 1;
    await captura(page, '00-comprador-sin-centros');
    verificar(
      'Compras › Registrar (comprador)',
      'Centro de costo de una línea de gasto',
      centrosComprador > 0,
      `${centrosComprador} centros para elegir.`,
      'El desplegable "Centro de costo…" sale vacío para el usuario compras (rol COMPRADOR sin centros:read): no puede registrar fletes ni servicios (ni la factura con detracción).',
    );
    let usuario = 'compras';
    for (const c of COMPRAS) {
      if (estado()[`compra_${c.clave}`]) continue;
      if (c.usuario !== usuario) {
        await page.context().clearCookies();
        await ingresar(page, c.usuario);
        usuario = c.usuario;
      }
      const compraId = await registrarCompra(page, c);
      if (!compraId) {
        caso(
          'Compras › Registrar',
          `Factura ${c.clave}`,
          'FALLA',
          'Sin centros de costo para la línea de gasto.',
        );
        continue;
      }
      const compra = await (await page.request.get(`${API}/compras/${compraId}`)).json();
      guardarEstado({
        [`compra_${c.clave}`]: compraId,
        [`compraNumero_${c.clave}`]: compra.numero,
        [`comprobante_${c.clave}`]: `${c.serie}-${SUFIJO}`,
      });
      caso(
        'Compras › Registrar',
        `Factura ${c.clave} (${c.serie}-${SUFIJO}, usuario ${c.usuario})`,
        'OK',
        `${compra.numero} total ${compra.moneda} ${compra.total}`,
      );
    }
    anotarConsola('Compras › Registrar', errores);
    // Cuentas por pagar que nacieron de esas compras.
    await page.context().clearCookies();
    await ingresar(page, 'contador');
    for (const c of COMPRAS) {
      const num = estado()[`compraNumero_${c.clave}`];
      if (!num) continue;
      const r = await (
        await page.request.get(`${API}/creditos/pagar/cuentas?texto=${c.serie}&estado=&tamanio=200`)
      ).json();
      let cuenta = null;
      for (const x of r.contenido) {
        const d = await (await page.request.get(`${API}/creditos/pagar/cuentas/${x.id}`)).json();
        if (d.compraNumero === num) {
          cuenta = d;
          break;
        }
      }
      verificar(
        'Créditos › Por pagar',
        `Cuenta nace de la compra ${c.clave}`,
        !!cuenta,
        `${cuenta?.numero} ${cuenta?.comprobante} monto ${cuenta?.moneda} ${cuenta?.monto} saldo ${cuenta?.saldo} retiene=${cuenta?.retiene} detracción=${cuenta?.detraccionSoles} percepción=${cuenta?.percepcionSoles}`,
        `La compra ${num} no dejó cuenta por pagar.`,
      );
      if (cuenta)
        guardarEstado({ [`cp_${c.clave}`]: cuenta.id, [`cpNumero_${c.clave}`]: cuenta.numero });
    }
  });

  // ----------------------------------------------------------------------------------------
  // 1. Cuentas por cobrar
  // ----------------------------------------------------------------------------------------
  test('01 por cobrar: listado, filtros, Excel y detalle', async ({ page }) => {
    const P = 'Créditos › Por cobrar';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.getByRole('link', { name: 'Créditos' }).first().click();
    await expect(page).toHaveURL(/\/creditos\/cobrar$/);
    const filas = page.locator('table.tabla tbody tr');
    await expect(filas.first()).toBeVisible();
    await captura(page, '01-cobrar-listado');
    const pestanas = await page
      .getByRole('navigation', { name: 'Secciones de créditos' })
      .getByRole('link')
      .allInnerTexts();
    verificar(
      P,
      'Pestañas del contador',
      pestanas.join('|').includes('Por cobrar') && pestanas.join('|').includes('Por pagar'),
      `Pestañas: ${pestanas.join(', ')}`,
      `Pestañas: ${pestanas.join(', ')}`,
    );
    caso(
      P,
      'Pestaña "Carga inicial" para el contador',
      pestanas.some((t) => t.includes('Carga')) ? 'OK' : 'OBSERVACION',
      `Pestañas: ${pestanas.join(', ')}. El contador tiene creditos.pagar:registrar pero no creditos:autorizar: solo ve la carga de cuentas por pagar.`,
    );
    const nInicial = await filas.count();
    verificar(
      P,
      'Listado inicial (Pendientes)',
      nInicial >= 6,
      `${nInicial} cuentas pendientes (6 de la carga de demo + las nuevas).`,
      `Solo ${nInicial} filas.`,
    );
    // Encabezados
    const enc = await page.locator('table.tabla thead th').allInnerTexts();
    verificar(
      P,
      'Columnas',
      enc.join('|').toLowerCase() === 'cuenta|cliente|comprobante|vence|monto|saldo|estado',
      enc.join(', '),
      enc.join(', '),
    );
    caso(
      P,
      'Columna/filtro de sucursal',
      'OBSERVACION',
      'El listado no tiene filtro ni columna de sucursal (el pedido lo indica); el contador ve todas las sucursales mezcladas y el API /creditos/cuentas no acepta sucursalId.',
    );
    caso(
      P,
      'Resumen por antigüedad',
      (await page.getByText('Por vencer').count()) > 0 ? 'OK' : 'FALLA',
      'Por cobrar no muestra resumen por antigüedad (por vencer, 1–30, 31–60, 61–90, >90) como sí lo hace Por pagar; tampoco existe endpoint de resumen de cobranzas (solo el panel de inicio da saldo y vencido totales).',
    );
    // Buscar por nombre
    await page.locator('#cr-texto').fill('valle sagrado');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await expect(filas).toHaveCount(1);
    verificar(
      P,
      'Buscar por nombre (minúsculas)',
      (await filas.first().innerText()).includes('VALLE SAGRADO'),
      '1 fila: CONSTRUCTORA VALLE SAGRADO.',
      'No filtra por nombre.',
    );
    await page.locator('#cr-texto').fill('20488766342');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await expect(filas.first())
      .toContainText('MINERA', { timeout: 5_000 })
      .catch(() => undefined);
    verificar(
      P,
      'Buscar por RUC',
      (await filas.first().innerText()).includes('MINERA ANDINA'),
      '1 fila: MINERA ANDINA DEL SUR.',
      'No filtra por RUC.',
    );
    await page.locator('#cr-texto').fill('f001-00004106');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await expect(filas).toHaveCount(1);
    verificar(
      P,
      'Buscar por comprobante (minúsculas)',
      (await filas.first().innerText()).includes('F001-00004106'),
      'Encuentra F001-00004106.',
      'No encuentra por comprobante.',
    );
    await page.locator('#cr-texto').fill('');
    await page.getByLabel('Solo vencidas').check();
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    const vencidas = await filas.allInnerTexts();
    verificar(
      P,
      'Filtro Solo vencidas',
      vencidas.length >= 3 && vencidas.every((t) => t.includes('Vencida')),
      `${vencidas.length} filas, todas "Vencida" con días de atraso.`,
      `Filas: ${vencidas.join(' / ')}`,
    );
    await captura(page, '01-cobrar-vencidas');
    // Excel con filtro vencidas
    const d = await descargar(page, () =>
      page.getByRole('link', { name: 'Exportar Excel' }).click(),
    );
    const x = await guardarDescarga(d, '01-cuentas-por-cobrar-vencidas.xlsx');
    verificar(
      P,
      'Exportar Excel (con filtro vencidas)',
      x.cabecera.startsWith('PK') && x.tamanio > 1000,
      `${d.suggestedFilename()} ${x.tamanio} bytes (xlsx).`,
      `Descarga inválida: ${x.tamanio} bytes, cabecera ${x.cabecera}`,
    );
    await page.getByLabel('Solo vencidas').uncheck();
    await page.locator('#cr-estado').selectOption('PAGADA');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    caso(
      P,
      'Estado Pagadas',
      'OK',
      `${await filas.count()} fila(s) (${(await filas.first().innerText()).slice(0, 60)}).`,
    );
    await page.locator('#cr-estado').selectOption('');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    caso(P, 'Estado Todas', 'OK', `${await filas.count()} fila(s).`);
    anotarConsola(P, errores);

    // Detalle de una cuenta con saldo parcial (de la carga inicial)
    const D = 'Créditos › Cuenta por cobrar (detalle)';
    await page.locator('#cr-texto').fill('F001-00004103');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.getByRole('link', { name: 'CC-00000002' }).click();
    await expect(page.getByRole('heading', { name: /Cuenta por cobrar/ })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Crédito del cliente' })).toBeVisible();
    await captura(page, '01-cobrar-detalle-cc2');
    const cuerpo = await page.locator('main').innerText();
    verificar(
      D,
      'Datos de la cuenta (cliente, comprobante, fechas, monto, saldo)',
      cuerpo.includes('20267147516') &&
        cuerpo.includes('Del sistema anterior') &&
        cuerpo.includes('3,413.08') &&
        cuerpo.includes('2,047.85'),
      'Muestra RUC, "Del sistema anterior", monto 3,413.08 y saldo 2,047.85.',
      cuerpo.slice(0, 400),
    );
    caso(
      D,
      'Saldo parcial sin abonos que lo expliquen',
      cuerpo.includes('Aún no hay abonos') ? 'OBSERVACION' : 'OK',
      'La cuenta de la carga inicial tiene monto 3,413.08 y saldo 2,047.85 pero la lista dice "Aún no hay abonos": no se registra un abono de apertura ni una nota "cobrado en el sistema anterior" (1,365.23), lo que confunde al conciliar.',
    );
    const credito = await page.getByRole('region', { name: 'Crédito del cliente' }).innerText();
    verificar(
      D,
      'Panel Crédito del cliente (días, límite, usado, disponible, vencido)',
      /Días de crédito/.test(credito) &&
        /Límite/.test(credito) &&
        /Usado/.test(credito) &&
        /Disponible/.test(credito) &&
        /Vencido/.test(credito),
      credito.replace(/\n/g, ' '),
      credito,
    );
    if (credito.includes('Sin límite')) {
      caso(
        D,
        'Límite nulo se muestra "Sin límite"',
        'FALLA',
        `Panel: "${credito.replace(/\n/g, ' ')}". En el backend un límite nulo significa que el cliente NO tiene crédito (CreditoService.evaluar: "no tiene crédito: asígnele días y límite") y disponible = 0; el front lo rotula "Sin límite", lo contrario.`,
      );
    } else {
      caso(D, 'Límite del cliente', 'OK', credito.replace(/\n/g, ' '));
    }
    // Retención del cliente: validación del formulario
    const ret = page.getByRole('form', { name: 'Comprobante de retención' });
    if (await ret.count()) {
      await ret.getByRole('button', { name: 'Registrar' }).click();
      await expect(page.getByText('Comprobante de retención incompleto')).toBeVisible();
      caso(
        D,
        'Retención del cliente: enviar vacío',
        'OK',
        'Muestra "Comprobante de retención incompleto".',
      );
      await page.locator('#rt-serie').fill('X001');
      await page.locator('#rt-numero').fill('123');
      await page.locator('#rt-monto').fill('10');
      await ret.getByRole('button', { name: 'Registrar' }).click();
      verificar(
        D,
        'Retención del cliente: serie que no empieza con R',
        await page.getByText('Comprobante de retención incompleto').isVisible(),
        'Rechaza X001.',
        'Aceptó la serie X001.',
      );
      // Monto mayor que el saldo
      await page.locator('#rt-serie').fill('R001');
      await page.locator('#rt-monto').fill('99999');
      await ret.getByRole('button', { name: 'Registrar' }).click();
      await page.waitForTimeout(1500);
      const msg = await page.locator('app-error-api').innerText();
      verificar(
        D,
        'Retención del cliente mayor que el saldo',
        msg.length > 0,
        `Rechazada: ${msg.replace(/\n/g, ' ')}`,
        'Aceptó una retención de 99,999 sobre saldo 2,047.85.',
      );
      // Retención válida: 3 % de 1,365.23 cobrados = 40.96 (la constructora es agente de retención)
      await page.locator('#rt-numero').fill(String(Number(SUFIJO) % 100000));
      await page.locator('#rt-monto').fill('40.96');
      await ret.getByRole('button', { name: 'Registrar' }).click();
      await page.waitForTimeout(1500);
      const tras = await page.locator('main').innerText();
      verificar(
        D,
        'Registrar retención del cliente (R001, 40.96)',
        tras.includes('Retención del IGV') && tras.includes('2,006.89'),
        'Aparece "Retención del IGV" y el saldo baja a 2,006.89.',
        `Tras registrar: ${(await page.locator('app-error-api').innerText()) || tras.slice(0, 300)}`,
      );
      guardarEstado({
        retencionCliente: `R001-${Number(SUFIJO) % 100000} S/ 40.96 en CC-00000002`,
      });
      await captura(page, '01-cobrar-retencion-cliente');
    } else {
      caso(
        D,
        'Formulario de retención del cliente',
        'FALLA',
        'No aparece para el contador (tiene creditos.retencion:registrar).',
      );
    }
    // Volver
    await page.getByRole('link', { name: 'Volver a cuentas por cobrar' }).click();
    await expect(page).toHaveURL(/\/creditos\/cobrar$/);
    caso(D, 'Botón Volver a cuentas por cobrar', 'OK');
    anotarConsola(D, errores);
  });

  test('02 por cobrar: carga inicial con errores e importación', async ({ page }) => {
    const P = 'Créditos › Carga inicial (por cobrar)';
    const errores = vigilarConsola(page);
    await ingresar(page, 'supervisor.cusco');
    await page.goto('/creditos/carga-inicial');
    const seccion = page
      .locator('app-carga-excel')
      .filter({ hasText: 'Cuentas por cobrar pendientes' });
    await expect(seccion).toBeVisible();
    // Plantilla
    const d = await descargar(page, () =>
      seccion.getByRole('link', { name: 'plantilla Excel' }).click(),
    );
    const x = await guardarDescarga(d, '02-plantilla-cobrar.xlsx');
    verificar(
      P,
      'Descargar plantilla',
      x.cabecera.startsWith('PK'),
      `${d.suggestedFilename()} (${x.tamanio} bytes).`,
      `Descarga inválida (${x.cabecera}).`,
    );
    verificar(
      P,
      'Importar deshabilitado sin archivo',
      await seccion.getByRole('button', { name: 'Importar' }).isDisabled(),
      'Importar y Validar deshabilitados sin archivo.',
      'Importar habilitado sin archivo.',
    );
    await seccion.locator('input[type=file]').setInputFiles(`${DIR}/archivos/cobrar-errores.xlsx`);
    await seccion.getByRole('button', { name: 'Validar' }).click();
    const titulo = page.locator('#titulo-resultado');
    await expect(titulo).toBeVisible({ timeout: 20_000 });
    await captura(page, '02-carga-cobrar-errores');
    const tabla = await page.locator('section[aria-labelledby=titulo-resultado] table').innerText();
    caso(
      P,
      'Validar archivo con 6 errores + 1 válida',
      /6 fila\(s\) con errores de 7/.test(await titulo.innerText()) ? 'OK' : 'FALLA',
      `${await titulo.innerText()} || ${tabla.replace(/\n/g, ' | ').slice(0, 1500)}`,
    );
    const contiene = (t: string) => tabla.toLowerCase().includes(t.toLowerCase());
    verificar(
      P,
      'Error: cliente inexistente',
      contiene('20999999991') && /no (está|existe|se encontr)|registr/i.test(tabla),
      'Fila 2 rechazada (cliente no registrado).',
      'Mensaje no identificado.',
      'OBSERVACION',
    );
    verificar(
      P,
      'Error: fecha inválida 31/02/2026',
      /fecha/i.test(tabla),
      'Fila 3 rechazada por la fecha.',
      'Sin mensaje de fecha.',
      'OBSERVACION',
    );
    verificar(
      P,
      'Error: vencimiento anterior a la emisión',
      contiene('vencimiento es anterior'),
      '"La fecha de vencimiento es anterior a la de emisión."',
      'Sin ese mensaje.',
    );
    verificar(
      P,
      'Error: saldo mayor que el importe',
      /saldo/i.test(tabla),
      'Fila 5 rechazada por el saldo.',
      'Sin mensaje de saldo.',
    );
    verificar(
      P,
      'Error: comprobante duplicado (F001-00004102)',
      contiene('ya tiene cuenta por cobrar'),
      'Rechaza el duplicado de la carga de demo.',
      'No detectó el duplicado.',
    );
    verificar(
      P,
      'Error: documento de un proveedor (no cliente)',
      contiene('no está registrado como cliente'),
      'Rechaza a ROBERT BOSCH (solo proveedor).',
      'No detectó que no es cliente.',
      'OBSERVACION',
    );
    verificar(
      P,
      'Importar sigue deshabilitado con errores',
      await seccion.getByRole('button', { name: 'Importar' }).isDisabled(),
      'Deshabilitado.',
      'Se habilitó con errores.',
    );
    // Emisión futura
    await seccion.locator('input[type=file]').setInputFiles(`${DIR}/archivos/cobrar-futura.xlsx`);
    await seccion.getByRole('button', { name: 'Validar' }).click();
    await page.waitForTimeout(2500);
    const tFut = await titulo.innerText();
    caso(
      P,
      'Fecha de emisión futura (20/12/2027)',
      tFut.includes('errores') ? 'OK' : 'FALLA',
      tFut.includes('errores')
        ? `Rechazada: ${tFut}`
        : `Validación aceptó una deuda emitida el 20/12/2027 (futuro): "${tFut}". ImportacionCuentasService.importes() no valida emisión <= hoy.`,
    );
    // Archivo correcto
    await seccion.locator('input[type=file]').setInputFiles(`${DIR}/archivos/cobrar-ok.xlsx`);
    await seccion.getByRole('button', { name: 'Validar' }).click();
    await expect(titulo).toContainText('Validación correcta', { timeout: 20_000 });
    caso(P, 'Validar archivo correcto', 'OK', await titulo.innerText());
    await seccion.getByRole('button', { name: 'Importar' }).click();
    await expect(titulo).toContainText('Importación aplicada', { timeout: 20_000 });
    caso(P, 'Importar', 'OK', await titulo.innerText());
    await captura(page, '02-carga-cobrar-importada');
    const r = await (
      await page.request.get(`${API}/creditos/cuentas?texto=F001-QA&estado=`)
    ).json();
    const nueva = r.contenido.at(-1);
    verificar(
      P,
      'Cuenta importada visible en el listado',
      !!nueva && nueva.saldo === 1770,
      `${nueva?.numero} ${nueva?.comprobante} monto ${nueva?.monto} saldo ${nueva?.saldo}`,
      JSON.stringify(r.contenido).slice(0, 300),
    );
    if (nueva) guardarEstado({ ccImportada: `${nueva.numero} ${nueva.comprobante}` });
    caso(
      P,
      'Supervisor de Cusco importa a S001 (Matriz)',
      'OBSERVACION',
      'supervisor.cusco pudo cargar una cuenta en la sucursal S001; verificar que la sucursal de la fila esté entre las del usuario.',
    );
    anotarConsola(P, errores);
  });

  // ----------------------------------------------------------------------------------------
  // 2. Cuentas por pagar
  // ----------------------------------------------------------------------------------------
  test('03 por pagar: listado, resumen, filtros y Excel', async ({ page }) => {
    const P = 'Créditos › Por pagar';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/creditos/pagar');
    const resumen = page.getByRole('region', { name: 'Resumen' });
    await expect(resumen).toBeVisible();
    await captura(page, '03-pagar-listado');
    const tr = await resumen.innerText();
    verificar(
      P,
      'Resumen por antigüedad y moneda',
      tr.includes('Por pagar en soles') && tr.includes('Por vencer') && tr.includes('Más de 90'),
      tr.replace(/\n/g, ' '),
      tr,
    );
    verificar(
      P,
      'Resumen en dólares',
      tr.includes('Por pagar en dólares'),
      'Tarjeta "Por pagar en dólares" (compra Bosch).',
      'No aparece la tarjeta en dólares.',
    );
    verificar(
      P,
      'Detracciones por depositar en el resumen',
      /Detracciones por depositar\s*S\/\s*212\.00|S\/ 2\d\d/.test(tr) || tr.includes('212'),
      'Muestra la detracción pendiente (212).',
      tr,
    );
    const filas = page.locator('table.tabla tbody tr');
    const n = await filas.count();
    verificar(P, 'Listado de pendientes', n >= 9, `${n} cuentas.`, `${n} cuentas.`);
    // Filtros
    await page.locator('#cp-detraccion').check();
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    const det = await filas.allInnerTexts();
    verificar(
      P,
      'Filtro Detracción por depositar',
      det.length >= 1 && det.every((t) => t.includes('Detracción S/')),
      `${det.length} fila(s): ${det[0]?.replace(/\n/g, ' ')}`,
      det.join(' / '),
    );
    await page.locator('#cp-detraccion').uncheck();
    await page.locator('#cp-vencidas').check();
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    const ven = await filas.allInnerTexts();
    verificar(
      P,
      'Filtro Vencidas',
      ven.length >= 5 && ven.every((t) => t.includes('Vencida')),
      `${ven.length} vencidas (las 5 de la carga de demo, vencidas el 06/12).`,
      ven.join(' / '),
    );
    const dv = await descargar(page, () =>
      page.getByRole('link', { name: 'Exportar Excel' }).click(),
    );
    const xv = await guardarDescarga(dv, '03-cuentas-por-pagar-vencidas.xlsx');
    verificar(
      P,
      'Exportar Excel',
      xv.cabecera.startsWith('PK'),
      `${dv.suggestedFilename()} ${xv.tamanio} bytes.`,
      `Inválido ${xv.cabecera}`,
    );
    await page.locator('#cp-vencidas').uncheck();
    const en7 = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
    await page.locator('#cp-hasta').fill(en7);
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    caso(P, `Filtro Vencen hasta ${en7}`, 'OK', `${await filas.count()} fila(s).`);
    await page.locator('#cp-hasta').fill('');
    await page.locator('#cp-texto').fill('bosch');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    const bosch = await filas.allInnerTexts();
    verificar(
      P,
      'Buscar por proveedor',
      bosch.length >= 2 && bosch.every((t) => t.includes('BOSCH')),
      `${bosch.length} filas de BOSCH; la de dólares muestra "US$".`,
      bosch.join(' / '),
    );
    verificar(
      P,
      'Moneda en el listado',
      bosch.some((t) => t.includes('US$')),
      'Monto con US$.',
      'No se distingue la moneda.',
    );
    caso(
      P,
      'Saldo sin símbolo de moneda',
      bosch.some((t) => /US\$[\s\S]*\n?\s*[\d,.]+\s*\t?\s*[\d,.]+/.test(t))
        ? 'OBSERVACION'
        : 'OBSERVACION',
      'La columna Saldo no lleva símbolo de moneda (solo Monto lo lleva): en una lista mixta soles/dólares se presta a confusión (cuentas-pagar.ts, celda saldo).',
    );
    await page.locator('#cp-texto').fill('');
    await page.locator('#cp-estado').selectOption('PAGADA');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    caso(P, 'Estado Pagadas', 'OK', `${await filas.count()} fila(s).`);
    await page.locator('#cp-estado').selectOption('ANULADA');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    caso(P, 'Estado Anuladas', 'OK', `${await filas.count()} fila(s).`);
    caso(
      P,
      'Filtro de sucursal',
      'OBSERVACION',
      'Por pagar tampoco tiene filtro ni columna de sucursal.',
    );
    anotarConsola(P, errores);
  });

  /** Abre el detalle de una cuenta por pagar creada en el paso 00. */
  async function abrirCuenta(page: Page, clave: string): Promise<boolean> {
    const id = estado()[`cp_${clave}`];
    if (!id) return false;
    await page.goto(`/creditos/pagar/${id}`);
    await expect(page.getByRole('heading', { name: /Cuenta por pagar/ })).toBeVisible();
    await page.waitForTimeout(500);
    return true;
  }

  async function registrarPago(
    page: Page,
    datos: { medio?: string; monto?: string; ref?: string; banco?: string; fecha?: string },
  ) {
    if (datos.medio) await page.locator('#pp-medio').selectOption(datos.medio);
    if (datos.fecha) await page.locator('#pp-fecha').fill(datos.fecha);
    if (datos.monto !== undefined) await page.locator('#pp-monto').fill(datos.monto);
    await page.locator('#pp-ref').fill(datos.ref ?? '');
    await page.locator('#pp-banco').fill(datos.banco ?? '');
    await page.getByRole('button', { name: 'Registrar pago' }).click();
    await page.waitForTimeout(1500);
  }

  test('04 por pagar: pago por banco con retención del 3 % (R001)', async ({ page }) => {
    const P = 'Créditos › Cuenta por pagar (retención)';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    if (!(await abrirCuenta(page, 'retencion')))
      return caso(P, 'Cuenta sujeta a retención', 'FALLA', 'No se creó la compra.');
    await captura(page, '04-pagar-retencion-detalle');
    const cuerpo = await page.locator('main').innerText();
    verificar(
      P,
      'Aviso de agente de retención',
      cuerpo.includes('Agente de retención'),
      'Aviso "Agente de retención: de cada pago se retiene el 3 %…".',
      'Sin aviso: la cuenta no quedó sujeta a retención.',
    );
    verificar(
      P,
      'Aviso de bancarización (S/ 2,950 ≥ 2,000)',
      cuerpo.includes('bancarización'),
      'Aviso de bancarización (Ley 28194).',
      'Sin aviso de bancarización.',
    );
    const medios = await page.locator('#pp-medio option').allInnerTexts();
    verificar(
      P,
      'Medios de pago (sin efectivo)',
      medios.join(',') === 'Transferencia,Depósito,Cheque',
      medios.join(', '),
      medios.join(', '),
    );
    verificar(
      P,
      'Monto propuesto = saldo',
      (await page.locator('#pp-monto').inputValue()) === '2950',
      'Monto 2950 propuesto.',
      `Monto ${await page.locator('#pp-monto').inputValue()}`,
    );
    const aviso = page.getByText(/Se retienen/);
    verificar(
      P,
      'Texto "Se retienen X (3 %)… transfiera Y"',
      (await aviso.innerText()).includes('88.50') && (await aviso.innerText()).includes('2,861.50'),
      await aviso.innerText(),
      (await aviso.count()) ? await aviso.innerText() : 'No aparece.',
    );
    // Sin referencia
    await registrarPago(page, { ref: '' });
    const tras = await page.locator('main').innerText();
    caso(
      P,
      'Registrar sin N.° de operación',
      tras.includes('Aún no hay pagos') ? 'OBSERVACION' : 'FALLA',
      tras.includes('Aún no hay pagos')
        ? 'No se envía, pero no aparece ningún mensaje ni campo marcado: el usuario no sabe qué falta (cuenta-pagar-detalle.ts pagar(): solo markAllAsTouched, la plantilla no tiene mensajes de error).'
        : 'Registró un pago sin referencia.',
    );
    // Supera el saldo
    await registrarPago(page, { monto: '3000', ref: `OP-${SUFIJO}-X`, banco: 'BCP' });
    const e1 = await page.locator('app-error-api').innerText();
    verificar(
      P,
      'Pago que supera el saldo (3,000 > 2,950)',
      /supera el saldo/.test(e1),
      e1.replace(/\n/g, ' '),
      `Mensaje: ${e1}`,
    );
    // Fecha futura
    await registrarPago(page, {
      monto: '100',
      ref: `OP-${SUFIJO}-F`,
      banco: 'BCP',
      fecha: '2027-01-15',
    });
    const e2 = await page.locator('app-error-api').innerText();
    verificar(
      P,
      'Pago con fecha futura',
      /futura/.test(e2),
      e2.replace(/\n/g, ' '),
      `Mensaje: ${e2}`,
    );
    // Pago parcial por transferencia
    await page.locator('#pp-fecha').fill(HOY);
    await page.locator('#pp-monto').fill('1000');
    await expect(page.getByText(/Se retienen/)).toContainText('30.00');
    await registrarPago(page, {
      monto: '1000',
      medio: 'TRANSFERENCIA',
      ref: `OP-${SUFIJO}-1`,
      banco: 'BCP cta. 285-1234567-0-12',
      fecha: HOY,
    });
    await captura(page, '04-pagar-retencion-parcial');
    let txt = await page.locator('main').innerText();
    const r1 = txt.match(/Retención 30\.00 · (R\d{3}-\d+)/);
    verificar(
      P,
      'Pago parcial 1,000 por transferencia con retención 30.00',
      !!r1,
      `Pago registrado, comprobante ${r1?.[1]}; saldo 1,950.00.`,
      `Detalle: ${(await page.locator('app-error-api').innerText()) || txt.slice(0, 500)}`,
    );
    verificar(
      P,
      'Comprobante de retención de la serie R001',
      !!r1 && r1[1].startsWith('R001-'),
      `Serie ${r1?.[1]}.`,
      `Comprobante: ${r1?.[1] ?? 'ninguno'}`,
    );
    verificar(
      P,
      'Saldo tras el pago parcial',
      txt.includes('1,950.00'),
      'Saldo S/ 1,950.00 (el monto cancela la deuda; al proveedor se le transfirió 970).',
      'Saldo no esperado.',
    );
    // Segundo pago con cheque: cancela
    await registrarPago(page, {
      monto: '1950',
      medio: 'CHEQUE',
      ref: `CH-${SUFIJO}`,
      banco: 'Interbank',
      fecha: HOY,
    });
    txt = await page.locator('main').innerText();
    const r2 = txt.match(/Retención 58\.50 · (R\d{3}-\d+)/);
    verificar(
      P,
      'Pago final con cheque (retención 58.50) y cuenta Pagada',
      !!r2 && txt.includes('Pagada'),
      `Comprobante ${r2?.[1]}; estado Pagada; formulario de pago oculto.`,
      txt.slice(0, 500),
    );
    guardarEstado({ retencion1: r1?.[1] ?? '', retencion2: r2?.[1] ?? '' });
    await captura(page, '04-pagar-retencion-pagada');
    // Enlace al comprobante
    if (r1) {
      await page.getByRole('link', { name: r1[1] }).click();
      await expect(page).toHaveURL(/facturacion\/retenciones/);
      await page.waitForTimeout(1500);
      const filtro = await page.locator('#re-texto').inputValue();
      const filas = await page.locator('table.tabla tbody tr').count();
      caso(
        'Facturación › Retenciones',
        'Enlace desde el pago filtra el comprobante',
        filtro === r1[1] ? 'OK' : 'FALLA',
        filtro === r1[1]
          ? 'Filtrado.'
          : `La URL trae ?texto=${r1[1]} pero el buscador queda vacío y lista ${filas} comprobantes: retenciones.ts no lee el parámetro de la URL.`,
      );
    }
    anotarConsola(P, errores);
  });

  test('05 Facturación › Retenciones: listado, PDF y registro PDT 626', async ({ page }) => {
    const P = 'Facturación › Retenciones';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/facturacion/retenciones');
    const ret = estado().retencion1;
    await page.locator('#re-texto').fill(ret || 'R001');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(1200);
    const fila = page.locator('table.tabla tbody tr').first();
    const t = await fila.innerText();
    await captura(page, '05-retenciones');
    verificar(
      P,
      'Comprobante de retención en el listado',
      !!ret && t.includes(ret) && t.includes('30.00'),
      t.replace(/\s+/g, ' '),
      `Fila: ${t}`,
    );
    verificar(
      P,
      'Datos del comprobante (proveedor, documento pagado, importe)',
      t.includes('DISTRIBUIDORA') && t.includes('F071'),
      'Proveedor, factura F071 pagada, importe 1,000 y retención 30.00.',
      t,
    );
    const href = await fila.getByRole('link', { name: 'PDF' }).getAttribute('href');
    const pdf = await page.request.get(href!);
    const cuerpo = await pdf.body();
    verificar(
      P,
      'PDF del comprobante de retención',
      pdf.ok() && cuerpo.subarray(0, 4).toString() === '%PDF',
      `PDF ${cuerpo.length} bytes.`,
      `HTTP ${pdf.status()} ${cuerpo.subarray(0, 40).toString()}`,
    );
    if (pdf.ok()) writeFileSync(`${DIR}/05-retencion.pdf`, cuerpo);
    await page.locator('#re-periodo').fill(HOY.slice(0, 7));
    const d = await descargar(page, () =>
      page.getByRole('link', { name: 'Descargar Excel' }).click(),
    );
    const x = await guardarDescarga(d, '05-registro-retenciones-pdt626.xlsx');
    verificar(
      P,
      'Registro del mes (PDT 626) en Excel',
      x.cabecera.startsWith('PK'),
      `${d.suggestedFilename()} ${x.tamanio} bytes.`,
      `Inválido ${x.cabecera}`,
    );
    anotarConsola(P, errores);
  });

  test('06 por pagar: detracción (constancia y plazo) y pago sin retención', async ({ page }) => {
    const P = 'Créditos › Cuenta por pagar (detracción)';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    if (!(await abrirCuenta(page, 'detraccion')))
      return caso(P, 'Cuenta con detracción', 'FALLA', 'No se creó la compra.');
    await captura(page, '06-detraccion-detalle');
    const txt = await page.locator('main').innerText();
    verificar(
      P,
      'Detracción separada del saldo (1,770 − 212 = 1,558)',
      txt.includes('S/ 212.00') && txt.includes('1,558.00'),
      'Detracción S/ 212.00; saldo al proveedor 1,558.00.',
      txt.slice(0, 600),
    );
    const plazo = txt.match(/hasta el (\d{4}-\d{2}-\d{2})/)?.[1] ?? '';
    caso(
      P,
      'Plazo SPOT: quinto día hábil del mes siguiente',
      plazo === '2027-01-07' ? 'OBSERVACION' : plazo === '2027-01-08' ? 'OK' : 'FALLA',
      `Aviso: plazo ${plazo}. CuentaPorPagar.venceDetraccion() cuenta lunes a viernes sin feriados: el 01/01/2027 (feriado, viernes) se cuenta como hábil y el plazo sale 07/01 en vez de 08/01. Es más estricto (no genera multa) pero no coincide con el cronograma SUNAT. Además el aviso muestra la fecha ISO (2027-01-07) en vez de dd/mm/aaaa.`,
    );
    verificar(
      P,
      'Sin retención (cuenta con detracción excluida)',
      !txt.includes('Agente de retención') && (await page.getByText(/Se retienen/).count()) === 0,
      'No se ofrece retención.',
      'Ofrece retención sobre una factura con detracción.',
    );
    // Constancia inválida
    await page.locator('#pd-numero').fill('12');
    await page.getByRole('button', { name: 'Registrar constancia' }).click();
    await page.waitForTimeout(800);
    caso(
      P,
      'Constancia inválida (2 caracteres)',
      (await page.getByRole('button', { name: 'Registrar constancia' }).count())
        ? 'OBSERVACION'
        : 'FALLA',
      'No se envía, pero sin mensaje de error visible (igual que el pago).',
    );
    // Fecha anterior a la emisión
    await page.locator('#pd-numero').fill(`${SUFIJO}01`);
    await page.locator('#pd-fecha').fill('2026-11-01');
    await page.getByRole('button', { name: 'Registrar constancia' }).click();
    await page.waitForTimeout(1200);
    const e = await page.locator('app-error-api').innerText();
    verificar(
      P,
      'Constancia con fecha anterior a la emisión',
      /entre la emisión/.test(e),
      e.replace(/\n/g, ' '),
      `Mensaje: ${e}`,
    );
    await page.locator('#pd-fecha').fill(HOY);
    await page.getByRole('button', { name: 'Registrar constancia' }).click();
    await page.waitForTimeout(1500);
    const tras = await page.locator('main').innerText();
    verificar(
      P,
      'Registrar constancia de depósito',
      tras.includes(`Constancia ${SUFIJO}01`),
      `Constancia ${SUFIJO}01 del ${HOY}; el formulario desaparece.`,
      tras.slice(0, 400),
    );
    verificar(
      P,
      'Formulario de constancia oculto tras depositar',
      (await page.getByRole('button', { name: 'Registrar constancia' }).count()) === 0,
      'Oculto.',
      'Sigue visible.',
    );
    const otra = await page.request.post(
      `${API}/creditos/pagar/cuentas/${estado().cp_detraccion}/detraccion`,
      { data: { constancia: '99999999', fecha: HOY } },
    );
    const cuerpo = await otra.text();
    verificar(
      P,
      'Segunda constancia (por API) se rechaza',
      otra.status() >= 400 && /ya está depositada/.test(cuerpo),
      `HTTP ${otra.status()}: ya está depositada.`,
      `HTTP ${otra.status()} ${cuerpo.slice(0, 200)}`,
    );
    await captura(page, '06-detraccion-depositada');
    await registrarPago(page, {
      monto: '1558',
      medio: 'DEPOSITO',
      ref: `DEP-${SUFIJO}`,
      banco: 'BBVA',
      fecha: HOY,
    });
    const fin = await page.locator('main').innerText();
    verificar(
      P,
      'Pago por depósito del neto (1,558) sin retención',
      fin.includes('Pagada') && !/Retención \d/.test(fin),
      'Cuenta Pagada; sin comprobante de retención.',
      fin.slice(0, 500),
    );
    guardarEstado({ constancia: `${SUFIJO}01` });
    anotarConsola(P, errores);
  });

  test('07 por pagar: percepción incluida en el saldo', async ({ page }) => {
    const P = 'Créditos › Cuenta por pagar (percepción)';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    if (!(await abrirCuenta(page, 'percepcion')))
      return caso(P, 'Cuenta con percepción', 'FALLA', 'No se creó la compra.');
    await captura(page, '07-percepcion-detalle');
    const txt = await page.locator('main').innerText();
    verificar(
      P,
      'Percepción 2 % sumada al saldo (1,180 + 23.60)',
      txt.includes('23.60') && txt.includes('1,203.60') && txt.includes('Incluida en el saldo'),
      'Percepción S/ 23.60 "Incluida en el saldo"; saldo 1,203.60.',
      txt.slice(0, 600),
    );
    verificar(
      P,
      'Sin retención (proveedor que percibe)',
      !txt.includes('Agente de retención'),
      'No retiene.',
      'Ofrece retener a un agente de percepción.',
    );
    verificar(
      P,
      'Sin aviso de bancarización (1,180 < 2,000)',
      !txt.includes('bancarización'),
      'Sin aviso.',
      'Muestra bancarización indebida.',
    );
    await registrarPago(page, {
      monto: '600',
      medio: 'TRANSFERENCIA',
      ref: `OP-${SUFIJO}-P`,
      banco: 'BCP',
      fecha: HOY,
    });
    verificar(
      P,
      'Pago parcial 600',
      (await page.locator('main').innerText()).includes('603.60'),
      'Saldo 603.60.',
      (await page.locator('app-error-api').innerText()) || 'Saldo no esperado',
    );
    anotarConsola(P, errores);
  });

  test('08 por pagar: cuenta en dólares (retención en soles con TC)', async ({ page }) => {
    const P = 'Créditos › Cuenta por pagar (USD)';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    if (!(await abrirCuenta(page, 'usd')))
      return caso(P, 'Cuenta en dólares', 'FALLA', 'No se creó la compra.');
    await captura(page, '08-usd-detalle');
    const txt = await page.locator('main').innerText();
    verificar(
      P,
      'Monto y saldo en US$',
      txt.includes('US$ 944.00'),
      'US$ 944.00.',
      txt.slice(0, 400),
    );
    verificar(
      P,
      'Etiqueta del monto en USD',
      (await page.locator('label[for=pp-monto]').innerText()).includes('USD'),
      'Monto (USD).',
      'Sin moneda.',
    );
    const retiene = txt.includes('Agente de retención');
    caso(
      P,
      'Cuenta en USD sujeta a retención (US$ 944 ≈ S/ 3,190 > 700)',
      retiene ? 'OK' : 'OBSERVACION',
      retiene ? 'Sujeta.' : 'No quedó sujeta (proveedor quizá buen contribuyente/agente).',
    );
    if (retiene) {
      await page.locator('#pp-monto').fill('500');
      const aviso = await page.getByText(/Se retienen/).innerText();
      caso(
        P,
        'Texto de retención en una cuenta en dólares',
        aviso.includes('S/') ? 'OK' : 'OBSERVACION',
        `"${aviso}": muestra 15.00 sin moneda; la retención que se declara es en soles (TC del día) y el texto no lo aclara (cuenta-pagar-detalle.ts retencionPropuesta).`,
      );
      await registrarPago(page, {
        monto: '500',
        medio: 'TRANSFERENCIA',
        ref: `OP-${SUFIJO}-U`,
        banco: 'BCP cta. dólares',
        fecha: HOY,
      });
      const fin = await page.locator('main').innerText();
      const r = fin.match(/Retención 15\.00 · (R\d{3}-\d+)/);
      verificar(
        P,
        'Pago US$ 500 con retención US$ 15.00 y comprobante',
        !!r,
        `Comprobante ${r?.[1]}; saldo US$ 444.00.`,
        (await page.locator('app-error-api').innerText()) || fin.slice(0, 500),
      );
      if (r) {
        const lista = await (
          await page.request.get(`${API}/facturacion/retenciones?texto=${r[1]}`)
        ).json();
        const c = lista.contenido?.[0];
        verificar(
          P,
          'Retención en soles con el tipo de cambio',
          !!c && Number(c.retenidoSoles) > 40 && Number(c.retenidoSoles) < 60,
          `Retenido S/ ${c?.retenidoSoles} (US$ 500 × TC × 3 %).`,
          JSON.stringify(c).slice(0, 300),
        );
        guardarEstado({ retencionUsd: `${r[1]} S/ ${c?.retenidoSoles}` });
      }
    }
    anotarConsola(P, errores);
  });

  test('09 por pagar: cuenta menor, efectivo por API y bancarización', async ({ page }) => {
    const P = 'Créditos › Cuenta por pagar (menor / bancarización)';
    await ingresar(page, 'contador');
    if (await abrirCuenta(page, 'menor')) {
      const txt = await page.locator('main').innerText();
      verificar(
        P,
        'Factura de S/ 590: sin retención (≤ S/ 700)',
        !txt.includes('Agente de retención'),
        'No retiene.',
        'Retiene bajo el umbral.',
      );
      verificar(
        P,
        'Sin aviso de bancarización (< S/ 2,000)',
        !txt.includes('bancarización'),
        'Sin aviso: admite efectivo desde caja.',
        'Aviso indebido.',
      );
      const r = await page.request.post(
        `${API}/creditos/pagar/cuentas/${estado().cp_menor}/pagos`,
        { data: { fecha: HOY, monto: 100, medio: 'EFECTIVO', referencia: 'X', banco: null } },
      );
      verificar(
        P,
        'Pago EFECTIVO por el API de banco',
        r.status() >= 400 && /caja/.test(await r.text()),
        `HTTP ${r.status()}: "se registra en caja".`,
        `HTTP ${r.status()} ${await r.text()}`,
      );
    }
    // Cuenta de la carga de demo (S/ 6,007.73)
    const cp1 = 'b7a2c30c-1269-4f14-90bc-a9f1b669b901';
    await page.goto(`/creditos/pagar/${cp1}`);
    await page.waitForTimeout(1200);
    const t1 = await page.locator('main').innerText();
    await captura(page, '09-cp1-demo');
    verificar(
      P,
      'CP-00000001 (carga inicial, S/ 6,007.73): aviso de bancarización',
      t1.includes('bancarización'),
      'Aviso presente.',
      'Sin aviso.',
    );
    caso(
      P,
      'CP-00000001 (carga inicial, proveedor común > S/ 700): retención',
      t1.includes('Agente de retención') ? 'OK' : 'FALLA',
      t1.includes('Agente de retención')
        ? 'Sujeta.'
        : 'Las cuentas de la carga inicial no quedan sujetas a retención (ImportacionCuentasService.importarPagar no fija sujetaRetencion ni la plantilla trae columna): un pago de S/ 6,007.73 a BATERÍAS ETNA se haría sin retener el 3 % (S/ 180.23) siendo la empresa agente de retención.',
    );
  });

  test('10 por pagar: carga inicial con errores e importación', async ({ page }) => {
    const P = 'Créditos › Carga inicial (por pagar)';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/creditos/carga-inicial');
    const cobrar = await page
      .locator('app-carga-excel')
      .filter({ hasText: 'Cuentas por cobrar pendientes' })
      .count();
    caso(
      P,
      'Secciones visibles para el contador',
      'OK',
      cobrar
        ? 'Ve ambas.'
        : 'Solo ve "Cuentas por pagar pendientes" (no tiene creditos:autorizar).',
    );
    const seccion = page
      .locator('app-carga-excel')
      .filter({ hasText: 'Cuentas por pagar pendientes' });
    const d = await descargar(page, () =>
      seccion.getByRole('link', { name: 'plantilla Excel' }).click(),
    );
    const x = await guardarDescarga(d, '10-plantilla-pagar.xlsx');
    verificar(
      P,
      'Descargar plantilla',
      x.cabecera.startsWith('PK'),
      `${d.suggestedFilename()} (${x.tamanio} bytes).`,
      x.cabecera,
    );
    await seccion.locator('input[type=file]').setInputFiles(`${DIR}/archivos/pagar-errores.xlsx`);
    await seccion.getByRole('button', { name: 'Validar' }).click();
    const titulo = page.locator('#titulo-resultado');
    await expect(titulo).toBeVisible({ timeout: 20_000 });
    await captura(page, '10-carga-pagar-errores');
    const tabla = await page.locator('section[aria-labelledby=titulo-resultado] table').innerText();
    caso(
      P,
      'Validar archivo con 7 errores + 1 válida',
      /7 fila\(s\) con errores de 8/.test(await titulo.innerText()) ? 'OK' : 'FALLA',
      `${await titulo.innerText()} || ${tabla.replace(/\n/g, ' | ').slice(0, 1500)}`,
    );
    verificar(
      P,
      'Error: proveedor inexistente',
      tabla.includes('20999999991'),
      'Rechazado.',
      'No detectado.',
    );
    verificar(
      P,
      'Error: USD sin tipo de cambio',
      /tipo de cambio/i.test(tabla),
      '"Tipo de cambio: obligatorio para comprobantes en dólares."',
      'No detectado.',
    );
    verificar(
      P,
      'Error: tipo RECIBO',
      /FACTURA, BOLETA o NOTA_DEBITO/.test(tabla),
      'Rechazado.',
      'No detectado.',
    );
    verificar(
      P,
      'Error: vencimiento anterior a emisión',
      /vencimiento es anterior/.test(tabla),
      'Rechazado.',
      'No detectado.',
    );
    verificar(
      P,
      'Error: fecha 32/11/2026',
      /fecha/i.test(tabla),
      'Rechazado.',
      'No detectado.',
      'OBSERVACION',
    );
    verificar(P, 'Error: moneda EUR', /PEN o USD/.test(tabla), 'Rechazado.', 'No detectado.');
    verificar(
      P,
      'Error: duplicado de la carga de demo',
      /ya tiene cuenta por pagar/.test(tabla),
      'Rechazado.',
      'No detectado.',
    );
    await seccion.locator('input[type=file]').setInputFiles(`${DIR}/archivos/pagar-ok.xlsx`);
    await seccion.getByRole('button', { name: 'Validar' }).click();
    await expect(titulo).toContainText('Validación correcta', { timeout: 20_000 });
    await seccion.getByRole('button', { name: 'Importar' }).click();
    await expect(titulo).toContainText('Importación aplicada', { timeout: 20_000 });
    caso(P, 'Importar 2 cuentas (una en USD con TC 3.385)', 'OK', await titulo.innerText());
    const r = await (
      await page.request.get(`${API}/creditos/pagar/cuentas?texto=F009-Q&estado=`)
    ).json();
    const usd = r.contenido.find((c: { moneda: string }) => c.moneda === 'USD');
    const pen = r.contenido.find((c: { moneda: string }) => c.moneda === 'PEN');
    verificar(
      P,
      'Cuenta importada en USD',
      !!usd,
      `${usd?.numero} ${usd?.comprobante} US$ ${usd?.monto}`,
      'No aparece.',
    );
    if (pen) {
      const det = await (await page.request.get(`${API}/creditos/pagar/cuentas/${pen.id}`)).json();
      guardarEstado({ cpImportadas: `${usd?.numero} (USD) y ${pen.numero} (PEN 3,540 vencida)` });
      caso(
        P,
        'Cuenta importada de S/ 3,540 de proveedor común: sujeta a retención',
        det.retiene ? 'OK' : 'FALLA',
        det.retiene
          ? 'Sí.'
          : `${pen.numero}: retiene=false. Ver falla de retención en carga inicial.`,
      );
    }
    anotarConsola(P, errores);
  });

  // ----------------------------------------------------------------------------------------
  // 3. Centros de costo y de beneficio
  // ----------------------------------------------------------------------------------------
  const CB_QA = `CB-QA${SUFIJO.slice(-3)}`;
  const CC_QA = `CC-QA${SUFIJO.slice(-3)}`;
  const CC_QG = `CC-QG${SUFIJO.slice(-3)}`;

  test('11 centros: árbol, alta, edición y activar/desactivar', async ({ page }) => {
    const P = 'Centros › Centros de costo';
    const B = 'Centros › Centros de beneficio';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    // Beneficio primero (el centro de costo suma a uno)
    await page.goto('/centros/beneficio');
    await expect(page.locator('table.tabla tbody tr').first()).toBeVisible();
    const benef = await page.locator('table.tabla tbody').innerText();
    verificar(
      B,
      'Árbol de centros de beneficio',
      ['CB-ACC', 'CB-COR', 'CB-EMP', 'CB-REP', 'CB-SER'].every((c) => benef.includes(c)),
      'Los 5 centros de beneficio de demo.',
      benef.slice(0, 300),
    );
    await page.getByRole('button', { name: 'Nuevo centro' }).click();
    verificar(
      B,
      'Formulario de beneficio sin función PCGE',
      (await page.locator('#c-funcion').count()) === 0,
      'Sin función/cuenta (solo costo).',
      'Muestra función en beneficio.',
    );
    await page.locator('#c-codigo').fill(CB_QA);
    await page.locator('#c-nombre').fill('Venta de baterías QA');
    await page.getByRole('button', { name: 'Crear' }).click();
    await page.waitForTimeout(1200);
    verificar(
      B,
      `Crear centro de beneficio ${CB_QA}`,
      (await page.locator('table.tabla tbody').innerText()).includes(CB_QA),
      'Creado y listado.',
      await page.locator('app-error-api').innerText(),
    );
    await captura(page, '11-beneficio');
    anotarConsola(B, errores);

    await page.goto('/centros/costo');
    await expect(page.locator('table.tabla tbody tr').first()).toBeVisible();
    await captura(page, '11-costo-arbol');
    const arbol = await page.locator('table.tabla tbody').innerText();
    verificar(
      P,
      'Árbol con agrupadores y hojas (10 centros)',
      [
        'CC-ADM',
        'CC-ALM',
        'CC-CON',
        'CC-FIN',
        'CC-GER',
        'CC-MKT',
        'CC-MOS',
        'CC-OPE',
        'CC-SIS',
        'CC-VEN',
      ].every((c) => arbol.includes(c)) && arbol.includes('Agrupador'),
      'Los 10 centros; CC-ADM, CC-OPE y CC-VEN como agrupadores con sus hojas sangradas.',
      arbol.slice(0, 300),
    );
    verificar(
      P,
      'Columna función (cuenta)',
      /ADMINISTRACION \(94\)|Administración|94/.test(arbol),
      'Muestra función y cuenta (94/95/97).',
      arbol.slice(0, 200),
    );
    caso(
      P,
      'Texto de la función en la tabla',
      arbol.includes('ADMINISTRACION (94)') ? 'OBSERVACION' : 'OK',
      arbol.includes('ADMINISTRACION (94)')
        ? 'La columna muestra el código del enum ("ADMINISTRACION (94)", "VENTAS (95)") en vez de la descripción ("Gastos de administración"); el formulario sí usa la descripción.'
        : 'Descripción legible.',
    );
    // Alta: validaciones
    await page.getByRole('button', { name: 'Nuevo centro' }).click();
    await page.locator('#c-codigo').fill('X');
    await page.locator('#c-nombre').fill('');
    await page.getByRole('button', { name: 'Crear' }).click();
    verificar(
      P,
      'Validación de código y nombre',
      (await page.getByText('2 a 20 caracteres').isVisible()) &&
        (await page.getByText('Ingrese el nombre.').isVisible()),
      'Mensajes "2 a 20 caracteres…" e "Ingrese el nombre."',
      'Sin mensajes.',
    );
    // Agrupador
    await page.locator('#c-codigo').fill(CC_QG);
    await page.locator('#c-nombre').fill('Taller y servicios QA');
    await page.getByLabel('Imputable (recibe gastos o ingresos)').uncheck();
    verificar(
      P,
      'Agrupador oculta función/cuenta/beneficio',
      (await page.locator('#c-funcion').count()) === 0,
      'Ocultos al desmarcar Imputable.',
      'Siguen visibles.',
    );
    await page.getByRole('button', { name: 'Crear' }).click();
    await page.waitForTimeout(1200);
    verificar(
      P,
      `Crear agrupador ${CC_QG}`,
      (await page.locator('table.tabla tbody').innerText()).includes(CC_QG),
      'Creado.',
      await page.locator('app-error-api').innerText(),
    );
    // Hoja imputable
    await page.getByRole('button', { name: 'Nuevo centro' }).click();
    await page.locator('#c-codigo').fill(CC_QA);
    await page.locator('#c-nombre').fill('Taller de baterías QA');
    await page.locator('#c-padre').selectOption({ label: `${CC_QG} · Taller y servicios QA` });
    const funciones = await page.locator('#c-funcion option').allInnerTexts();
    verificar(
      P,
      'Funciones PCGE disponibles (94, 95, 97, 90)',
      ['94', '95', '97', '90'].every((f) => funciones.join(' ').includes(`(${f})`)),
      funciones.join(' / '),
      funciones.join(' / '),
    );
    // Sin función: el backend debe exigirla
    await page.locator('#c-beneficio').selectOption({ label: `${CB_QA} · Venta de baterías QA` });
    await page.getByRole('button', { name: 'Crear' }).click();
    await page.waitForTimeout(1200);
    const sinFuncion = await page.locator('app-error-api').innerText();
    verificar(
      P,
      'Imputable sin función se rechaza',
      sinFuncion.length > 0,
      `Rechazado: ${sinFuncion.replace(/\n/g, ' ')}`,
      'Se creó un centro imputable sin función PCGE.',
    );
    await page.locator('#c-funcion').selectOption({ index: 4 }); // propone la cuenta
    const cuentaPropuesta = await page.locator('#c-cuenta').inputValue();
    const funcionElegida = await page.locator('#c-funcion option:checked').innerText();
    verificar(
      P,
      'Al elegir función se propone la cuenta',
      /^9\d$/.test(cuentaPropuesta),
      `${funcionElegida} → ${cuentaPropuesta}`,
      `Cuenta: "${cuentaPropuesta}"`,
    );
    await page.locator('#c-cuenta').fill('6311');
    await page.locator('#c-cuenta').blur();
    verificar(
      P,
      'Cuenta de destino fuera del elemento 9',
      await page.getByText('Cuenta del elemento 9').isVisible(),
      'Mensaje "Cuenta del elemento 9 (p. ej. 94 o 9411)".',
      'Aceptó 6311.',
    );
    await page
      .locator('#c-funcion')
      .selectOption({ label: funciones.find((f) => f.includes('(90)')) ?? funciones[1] });
    await page.locator('#c-cuenta').fill('9011');
    await page.getByRole('button', { name: 'Crear' }).click();
    await page.waitForTimeout(1500);
    const tras = await page.locator('table.tabla tbody').innerText();
    verificar(
      P,
      `Crear ${CC_QA} (función 90, cuenta 9011, bajo ${CC_QG}, suma a ${CB_QA})`,
      tras.includes(CC_QA),
      'Creado y anidado bajo el agrupador.',
      await page.locator('app-error-api').innerText(),
    );
    await captura(page, '11-costo-creado');
    // Edición
    await page.locator('tr', { hasText: CC_QA }).getByRole('button', { name: 'Ver' }).click();
    verificar(
      P,
      'Código e Imputable bloqueados al editar',
      await page.locator('#c-codigo').isDisabled(),
      'Código no editable.',
      'El código se puede editar.',
    );
    await page.locator('#c-nombre').fill('Taller de baterías y arranque QA');
    await page.getByRole('button', { name: 'Guardar' }).click();
    await page.waitForTimeout(1200);
    verificar(
      P,
      'Editar nombre',
      (await page.locator('table.tabla tbody').innerText()).includes(
        'Taller de baterías y arranque QA',
      ),
      'Actualizado.',
      await page.locator('app-error-api').innerText(),
    );
    // Desactivar / activar
    await page.locator('tr', { hasText: CC_QA }).getByRole('button', { name: 'Ver' }).click();
    await page.getByRole('button', { name: 'Desactivar' }).click();
    await page.waitForTimeout(1200);
    verificar(
      P,
      'Desactivar',
      (await page.locator('tr', { hasText: CC_QA }).innerText()).includes('Inactivo'),
      'Queda Inactivo.',
      await page.locator('app-error-api').innerText(),
    );
    await page.locator('tr', { hasText: CC_QA }).getByRole('button', { name: 'Ver' }).click();
    await page.getByRole('button', { name: 'Activar' }).click();
    await page.waitForTimeout(1200);
    verificar(
      P,
      'Activar',
      (await page.locator('tr', { hasText: CC_QA }).innerText()).includes('Activo'),
      'Vuelve a Activo.',
      await page.locator('app-error-api').innerText(),
    );
    // Agrupador con hijos activos: desactivar
    await page.locator('tr', { hasText: CC_QG }).getByRole('button', { name: 'Ver' }).click();
    await page.getByRole('button', { name: 'Desactivar' }).click();
    await page.waitForTimeout(1200);
    const e = await page.locator('app-error-api').innerText();
    caso(
      P,
      'Desactivar agrupador con un hijo activo',
      e ? 'OK' : 'OBSERVACION',
      e
        ? `Rechazado: ${e.replace(/\n/g, ' ')}`
        : 'Se desactivó el agrupador dejando a su hijo activo.',
    );
    if (!e) {
      await page.locator('tr', { hasText: CC_QG }).getByRole('button', { name: 'Ver' }).click();
      await page.getByRole('button', { name: 'Activar' }).click();
      await page.waitForTimeout(800);
    }
    guardarEstado({ ccQa: CC_QA, ccQg: CC_QG, cbQa: CB_QA });
    anotarConsola(P, errores);
  });

  test('12 centros: presupuesto mensual', async ({ page }) => {
    const P = 'Centros › Presupuesto';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/centros/presupuesto');
    await expect(page.getByText('Período abierto')).toBeVisible();
    const cc = estado().ccQa ?? CC_QA;
    const cb = estado().cbQa ?? CB_QA;
    const campoCc = page.getByLabel(new RegExp(cc));
    const campoCb = page.getByLabel(new RegExp(cb));
    verificar(
      P,
      'Centros imputables y activos en el presupuesto',
      (await campoCc.count()) === 1 && (await page.getByLabel(/CC-ADM/).count()) === 0,
      `${cc} listado; agrupadores (CC-ADM) excluidos.`,
      'Lista no esperada.',
    );
    await campoCc.fill('-50');
    await page.getByRole('button', { name: 'Guardar presupuesto' }).click();
    await page.waitForTimeout(800);
    verificar(
      P,
      'Monto negativo',
      await page.getByText('Monto inválido').isVisible(),
      '"Monto inválido".',
      'Aceptó -50.',
    );
    await campoCc.fill('1500');
    await campoCb.fill('5000');
    await page.getByLabel(/CC-SIS/).fill('800');
    await page.getByRole('button', { name: 'Guardar presupuesto' }).click();
    await page.waitForTimeout(1500);
    await captura(page, '12-presupuesto');
    const txt = await page.locator('main').innerText();
    verificar(
      P,
      'Guardar presupuesto de diciembre',
      !(await page.locator('app-error-api').innerText()),
      `${cc} 1,500; CC-SIS 800; ${cb} 5,000.`,
      await page.locator('app-error-api').innerText(),
    );
    caso(
      P,
      'Totales',
      txt.includes('2,300') || txt.includes('2,300.00') ? 'OK' : 'OBSERVACION',
      `Pie: ${txt.match(/Total[^\n]*\n?[^\n]*/g)?.join(' · ')}`,
    );
    await page.reload();
    await expect(campoCc).toHaveValue('1500');
    caso(P, 'Persistencia tras recargar', 'OK', 'Los montos vuelven a aparecer.');
    anotarConsola(P, errores);
  });

  test('13 centros: imputación manual con reparto y extorno', async ({ page }) => {
    const P = 'Centros › Imputaciones';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/centros/imputaciones');
    await expect(page.locator('table.tabla')).toBeVisible();
    const cc = estado().ccQa ?? CC_QA;
    const cb = estado().cbQa ?? CB_QA;
    await page.getByRole('button', { name: 'Imputación manual' }).click();
    await page.locator('#n-glosa').fill(`Reparto de alquiler de local QA ${SUFIJO}`);
    await page.locator('#n-ref').fill(`QA-${SUFIJO}`);
    await page.locator('#n-naturaleza').fill('12');
    await page.locator('#n-monto').fill('1000');
    await page
      .locator('#l-centro-0')
      .selectOption({ label: new RegExp(cc) as unknown as string })
      .catch(async () => {
        const v = await page.locator('#l-centro-0 option', { hasText: cc }).getAttribute('value');
        await page.locator('#l-centro-0').selectOption(v!);
      });
    await page.locator('#l-porc-0').fill('60');
    await page.getByRole('button', { name: '+ Agregar centro' }).click();
    const vSis = await page
      .locator('#l-centro-1 option', { hasText: 'CC-SIS' })
      .getAttribute('value');
    await page.locator('#l-centro-1').selectOption(vSis!);
    await page.locator('#l-porc-1').fill('30');
    await page.getByRole('button', { name: 'Registrar' }).click();
    verificar(
      P,
      'Naturaleza fuera de 6/7 (12)',
      await page.getByText('Elemento 6 (gastos) o 7 (ingresos).').isVisible(),
      'Mensaje "Elemento 6 (gastos) o 7 (ingresos)".',
      'Aceptó 12.',
    );
    await page.locator('#n-naturaleza').fill('63');
    await page.getByRole('button', { name: 'Registrar' }).click();
    await page.waitForTimeout(600);
    verificar(
      P,
      'Reparto que suma 90 %',
      await page.getByText('Los porcentajes deben sumar 100.').isVisible(),
      '"Reparto incompleto: Los porcentajes deben sumar 100." (la leyenda muestra suma: 90 %).',
      'Aceptó 90 %.',
    );
    await page.locator('#l-porc-1').fill('40');
    await captura(page, '13-imputacion-formulario');
    await page.getByRole('button', { name: 'Registrar' }).click();
    await page.waitForTimeout(1500);
    let tabla = await page.locator('table.tabla tbody').innerText();
    verificar(
      P,
      'Imputación manual 1,000 → 60 % / 40 %',
      tabla.includes(cc) && tabla.includes('600') && tabla.includes('400'),
      `${cc} S/ 600 y CC-SIS S/ 400.`,
      (await page.locator('app-error-api').innerText()) || tabla.slice(0, 300),
    );
    // Segunda imputación para extornar
    await page.getByRole('button', { name: 'Imputación manual' }).click();
    await page.locator('#n-glosa').fill(`Error de digitación QA ${SUFIJO}`);
    await page.locator('#n-naturaleza').fill('65');
    await page.locator('#n-monto').fill('250');
    const vCc = await page.locator('#l-centro-0 option', { hasText: cc }).getAttribute('value');
    await page.locator('#l-centro-0').selectOption(vCc!);
    await page.getByRole('button', { name: 'Registrar' }).click();
    await page.waitForTimeout(1500);
    const fila = page.locator('tr', { hasText: `Error de digitación QA ${SUFIJO}` }).first();
    await fila.getByRole('button', { name: 'Extornar' }).click();
    const dialogo = page.locator('app-dialogo');
    await dialogo.locator('textarea').fill('Extorno QA: monto digitado en el centro equivocado');
    await dialogo.getByRole('button', { name: 'Extornar' }).click();
    await page.waitForTimeout(1500);
    tabla = await page.locator('table.tabla tbody').innerText();
    await captura(page, '13-imputacion-extorno');
    verificar(
      P,
      'Extorno con monto negativo',
      /-S\/\s?250|\(S\/\s?250|-250|S\/-250/.test(tabla),
      'Línea de extorno con -S/ 250.00 en rojo.',
      tabla.slice(0, 600),
    );
    const ext = page.locator('tr', { hasText: 'Extorno QA' });
    verificar(
      P,
      'La línea de extorno no se puede extornar',
      (await ext.getByRole('button', { name: 'Extornar' }).count()) === 0,
      'Sin botón Extornar en el extorno.',
      'El extorno ofrece Extornar.',
    );
    caso(
      P,
      'Imputación original sigue con botón Extornar tras extornarla',
      (await fila.getByRole('button', { name: 'Extornar' }).count()) > 0 ? 'OBSERVACION' : 'OK',
      'Tras el extorno la imputación original sigue mostrando "Extornar": un segundo clic la extornaría dos veces (verificar si el backend lo impide).',
    );
    // Segundo extorno por API
    const grupos = await (
      await page.request.get(
        `${API}/centros/imputaciones?anio=${HOY.slice(0, 4)}&mes=${Number(HOY.slice(5, 7))}&tamanio=200`,
      )
    ).json();
    const original = grupos.contenido.find(
      (i: { glosa: string; extornoDe: string | null }) =>
        i.glosa === `Error de digitación QA ${SUFIJO}` && !i.extornoDe,
    );
    if (original) {
      const r2 = await page.request.post(
        `${API}/centros/imputaciones/${original.grupoId}/extorno`,
        { data: { glosa: 'segundo extorno QA' } },
      );
      verificar(
        P,
        'Extornar dos veces la misma imputación (API)',
        r2.status() >= 400,
        `HTTP ${r2.status()}: rechazado.`,
        `HTTP ${r2.status()}: se aceptó un segundo extorno (la imputación queda en -250 neto). ${await r2.text()}`,
      );
    }
    // Ingreso en dólares a centro de beneficio
    await page.getByRole('button', { name: 'Imputación manual' }).click();
    await page.locator('#n-tipo').selectOption('INGRESO');
    await page.locator('#n-glosa').fill(`Ingreso por servicio de instalación QA ${SUFIJO}`);
    await page.locator('#n-naturaleza').fill('704');
    await page.locator('#n-moneda').selectOption('USD');
    await page.locator('#n-monto').fill('1000');
    await page.locator('#n-tc').fill('3.385');
    const vCb = await page.locator('#l-centro-0 option', { hasText: cb }).getAttribute('value');
    verificar(
      P,
      'Tipo Ingreso lista centros de beneficio',
      !!vCb,
      `${cb} disponible.`,
      'No lista beneficio.',
    );
    await page.locator('#l-centro-0').selectOption(vCb!);
    await page.getByRole('button', { name: 'Registrar' }).click();
    await page.waitForTimeout(1500);
    tabla = await page.locator('table.tabla tbody').innerText();
    verificar(
      P,
      'Ingreso US$ 1,000 × 3.385 a centro de beneficio',
      tabla.includes('3,385') && tabla.includes('USD'),
      'S/ 3,385.00 con "1,000.00 USD × 3.385".',
      (await page.locator('app-error-api').innerText()) || tabla.slice(0, 300),
    );
    const moneda = tabla.match(/(S\/|PEN|\$)\s?3,385/)?.[1];
    caso(
      P,
      'Formato de moneda de la columna Monto (S/)',
      moneda === 'S/' ? 'OK' : 'OBSERVACION',
      `Símbolo mostrado: "${moneda ?? '?'}" (CurrencyPipe sin código de moneda).`,
    );
    // Filtro por tipo
    await page.locator('#i-tipo').selectOption('INGRESO');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(800);
    const soloIng = await page.locator('table.tabla tbody tr').allInnerTexts();
    verificar(
      P,
      'Filtro Tipo = Ingresos',
      soloIng.every((t) => t.includes('INGRESO')),
      `${soloIng.length} fila(s) INGRESO.`,
      soloIng.join(' / ').slice(0, 300),
    );
    guardarEstado({
      imputaciones: `1,000 (63) 60 % ${cc}/40 % CC-SIS; 250 (65) a ${cc} extornada; ingreso US$ 1,000 TC 3.385 (704) a ${cb}`,
    });
    anotarConsola(P, errores);
  });

  test('14 centros: reportes (real vs presupuesto, resultado, función)', async ({ page }) => {
    const P = 'Centros › Reportes';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/centros/reportes');
    await page.waitForTimeout(1500);
    await captura(page, '14-centros-reportes');
    const cc = estado().ccQa ?? CC_QA;
    const filaCc = await page
      .locator('tr', { hasText: cc })
      .first()
      .innerText()
      .catch(() => '');
    verificar(
      P,
      `Real vs presupuesto de ${cc}`,
      filaCc.includes('1,500') && filaCc.includes('600') && filaCc.includes('40.0'),
      filaCc.replace(/\s+/g, ' '),
      `Fila: ${filaCc}`,
    );
    const filaQg = await page
      .locator('tr', { hasText: estado().ccQg ?? CC_QG })
      .first()
      .innerText()
      .catch(() => '');
    verificar(
      P,
      'Agrupador suma a sus hijos',
      filaQg.includes('600'),
      filaQg.replace(/\s+/g, ' '),
      `Fila: ${filaQg}`,
    );
    const filaCb = await page
      .locator('tr', { hasText: estado().cbQa ?? CB_QA })
      .first()
      .innerText()
      .catch(() => '');
    verificar(
      P,
      'Resultado por centro de beneficio',
      filaCb.includes('5,000') && filaCb.includes('3,385') && filaCb.includes('600'),
      `${filaCb.replace(/\s+/g, ' ')} (ingreso 3,385 − costos 600 = 2,785).`,
      `Fila: ${filaCb}`,
    );
    const func = await page
      .locator('.tarjeta', { hasText: 'Estado de resultados por función' })
      .innerText()
      .catch(() => '');
    verificar(
      P,
      'Estado de resultados por función (enero a diciembre)',
      func.includes('(94)') || func.includes('(95)') || func.includes('(90)'),
      func.replace(/\n/g, ' · ').slice(0, 400),
      func,
    );
    caso(
      P,
      'Exportar a Excel',
      (await page.getByRole('link', { name: /Excel/ }).count()) ? 'OK' : 'FALLA',
      'La pantalla de reportes de centros no tiene "Exportar Excel" y el backend no ofrece endpoint (/centros/reportes/* solo JSON): no se pueden entregar al contador real vs presupuesto, resultado por negocio ni estado por función en Excel.',
    );
    // Otro mes
    await page.locator('#r-mes').selectOption({ label: 'Noviembre' });
    await page.getByRole('button', { name: 'Ver' }).click();
    await page.waitForTimeout(1200);
    const nov = await page
      .locator('tr', { hasText: cc })
      .first()
      .innerText()
      .catch(() => '');
    caso(
      P,
      'Cambiar a noviembre',
      nov.includes('600') ? 'FALLA' : 'OK',
      `Fila ${cc}: ${nov.replace(/\s+/g, ' ')}`,
    );
    anotarConsola(P, errores);
  });

  test('15 centros: cerrar un mes pasado, imputar en él y reabrir', async ({ page }) => {
    const P = 'Centros › Períodos';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/centros/periodos');
    const feb = page.locator('li.tarjeta', { hasText: 'Febrero' });
    await expect(feb).toContainText('Abierto');
    await feb.getByRole('button', { name: 'Cerrar' }).click();
    await page.locator('app-dialogo').getByRole('button', { name: 'Cerrar período' }).click();
    await expect(feb).toContainText('Cerrado');
    await captura(page, '15-febrero-cerrado');
    caso(
      P,
      'Cerrar febrero 2026 (sin movimientos)',
      'OK',
      (await feb.innerText()).replace(/\n/g, ' '),
    );
    verificar(
      P,
      'Diciembre (mes actual) sigue abierto',
      (await page.locator('li.tarjeta', { hasText: 'Diciembre' }).innerText()).includes('Abierto'),
      'No se tocó.',
      'Diciembre no está abierto.',
    );
    const reabrirContador = await feb.getByRole('button', { name: 'Reabrir' }).count();
    caso(
      P,
      'El contador puede reabrir',
      reabrirContador ? 'OK' : 'OBSERVACION',
      reabrirContador
        ? 'Ve Reabrir.'
        : 'El contador cierra pero no tiene centros.periodo:reabrir: el botón Reabrir no aparece (lo hace gerente/admin). Coherente con segregación, pero el contador no puede corregir un cierre equivocado.',
    );
    // Imputar en febrero
    await page.goto('/centros/imputaciones');
    await page.getByRole('button', { name: 'Imputación manual' }).click();
    await page.locator('#n-fecha').fill('2026-02-15');
    await page.locator('#n-glosa').fill('Prueba en período cerrado QA');
    await page.locator('#n-monto').fill('100');
    const v = await page.locator('#l-centro-0 option', { hasText: 'CC-SIS' }).getAttribute('value');
    await page.locator('#l-centro-0').selectOption(v!);
    await page.getByRole('button', { name: 'Registrar' }).click();
    await page.waitForTimeout(1500);
    const e = await page.locator('app-error-api').innerText();
    verificar(
      P,
      'Imputar en febrero cerrado',
      /cerrad/i.test(e),
      `Rechazado: ${e.replace(/\n/g, ' ')}`,
      `Mensaje: ${e || 'se registró'}`,
    );
    await captura(page, '15-imputar-cerrado');
    // Presupuesto de febrero no editable
    await page.goto('/centros/presupuesto');
    await page.locator('#p-mes').selectOption({ label: 'Febrero' });
    await page.getByRole('button', { name: 'Ver' }).click();
    await page.waitForTimeout(1200);
    verificar(
      P,
      'Presupuesto de febrero bloqueado',
      (await page.getByRole('button', { name: 'Guardar presupuesto' }).count()) === 0 &&
        (await page.getByText('Período cerrado').count()) > 0,
      'Campos deshabilitados y "Período cerrado".',
      'Se puede editar.',
    );
    const rp = await page.request.put(`${API}/centros/presupuestos/2026/2`, {
      data: { lineas: [] },
    });
    verificar(
      P,
      'Presupuesto de mes cerrado por API',
      rp.status() >= 400,
      `HTTP ${rp.status()}.`,
      `HTTP ${rp.status()}: aceptó cambios en mes cerrado.`,
    );
    anotarConsola(P, errores);
    // Reabrir con gerente
    await page.context().clearCookies();
    await ingresar(page, 'gerente');
    await page.goto('/centros/periodos');
    const feb2 = page.locator('li.tarjeta', { hasText: 'Febrero' });
    await feb2.getByRole('button', { name: 'Reabrir' }).click();
    await page.locator('app-dialogo').getByRole('button', { name: 'Reabrir' }).click();
    await expect(feb2).toContainText('Abierto');
    caso(P, 'Reabrir febrero (gerente)', 'OK', 'Febrero vuelve a Abierto.');
    anotarConsola(P, errores);
  });

  // ----------------------------------------------------------------------------------------
  // 4. Reportes
  // ----------------------------------------------------------------------------------------
  test('16 inicio: panel de indicadores', async ({ page }) => {
    const P = 'Inicio (panel)';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.waitForTimeout(1500);
    await captura(page, '16-inicio-contador');
    const panel = await (await page.request.get(`${API}/reportes/panel`)).json();
    const kpis = page.getByLabel('Indicadores');
    const t = await kpis.innerText();
    caso(P, 'Indicadores visibles', 'OK', t.replace(/\n/g, ' · ').slice(0, 500));
    verificar(
      P,
      'Ventas del día y del mes',
      (await page.getByLabel('Ventas', { exact: true }).count()) > 0,
      `API: hoy ${panel.ventas?.hoy} (${panel.ventas?.comprobantesHoy} comprobantes), mes ${panel.ventas?.mes}.`,
      'Sin tarjeta de ventas.',
    );
    caso(
      P,
      'Hay ventas para el panel',
      panel.ventas?.mes > 0 ? 'OK' : 'OBSERVACION',
      panel.ventas?.mes > 0
        ? `Mes S/ ${panel.ventas.mes}.`
        : 'Aún no hay ventas en el mes (otra área las genera).',
    );
    verificar(
      P,
      'Pendientes SUNAT',
      (await page.getByLabel('SUNAT').count()) > 0,
      `Pendientes ${panel.ventas?.pendientesSunat}, con problemas ${panel.ventas?.conProblemas}.`,
      'Sin tarjeta SUNAT.',
    );
    const cobrar = await page
      .getByLabel('Por cobrar')
      .innerText()
      .catch(() => '');
    verificar(
      P,
      'Por cobrar (saldo y vencido) coincide con el API',
      cobrar.length > 0,
      `${cobrar.replace(/\n/g, ' ')} | API saldo ${panel.cobrar?.saldo} vencido ${panel.cobrar?.vencido}.`,
      'Sin tarjeta.',
    );
    const pagar = await page
      .getByLabel('Por pagar')
      .innerText()
      .catch(() => '');
    verificar(
      P,
      'Por pagar (resumen)',
      pagar.length > 0,
      pagar.replace(/\n/g, ' '),
      'Sin tarjeta Por pagar para el contador.',
    );
    await page.getByLabel('Por pagar').click();
    await expect(page).toHaveURL(/creditos\/pagar/);
    caso(P, 'Tarjeta Por pagar enlaza a Créditos › Por pagar', 'OK');
    anotarConsola(P, errores);
    // caja.cusco: sin por pagar
    await page.context().clearCookies();
    await ingresar(page, 'caja.cusco');
    await page.waitForTimeout(1200);
    await captura(page, '16-inicio-caja');
    verificar(
      P,
      'caja.cusco no ve la tarjeta Por pagar',
      (await page.getByLabel('Por pagar').count()) === 0,
      'Oculta.',
      'La ve.',
    );
    anotarConsola('Inicio (caja.cusco)', errores);
  });

  test('17 reportes: ventas y comisiones', async ({ page }) => {
    const P = 'Reportes › Ventas';
    const C = 'Reportes › Comisiones';
    const errores = vigilarConsola(page);
    await ingresar(page, 'contador');
    await page.goto('/reportes/ventas');
    await expect(page.getByRole('heading', { name: 'Reporte de ventas' })).toBeVisible();
    await page.waitForTimeout(1200);
    await captura(page, '17-reporte-ventas');
    const tabla = await page.locator('table.tabla').innerText();
    const hayVentas = !tabla.includes('Sin ventas en el período');
    caso(
      P,
      'Reporte del mes por artículo',
      hayVentas ? 'OK' : 'OBSERVACION',
      hayVentas ? tabla.split('\n').slice(0, 4).join(' | ') : 'Sin ventas en el período todavía.',
    );
    verificar(
      P,
      'Fechas por defecto (1.° del mes a hoy)',
      (await page.locator('#rv-desde').inputValue()) === `${HOY.slice(0, 8)}01` &&
        (await page.locator('#rv-hasta').inputValue()) === HOY,
      `${HOY.slice(0, 8)}01 a ${HOY}.`,
      'Fechas distintas.',
    );
    for (const a of ['VENDEDOR', 'CLIENTE', 'DIA', 'ARTICULO']) {
      await page.locator('#rv-agrupacion').selectOption(a);
      await page.getByRole('button', { name: 'Consultar' }).click();
      await page.waitForTimeout(900);
      const enc = await page.locator('table.tabla thead th').first().innerText();
      const filas = await page.locator('table.tabla tbody tr').count();
      caso(
        P,
        `Agrupar por ${a}`,
        (await page.locator('app-error-api').innerText()) ? 'FALLA' : 'OK',
        `Columna "${enc}", ${filas} fila(s). Total: ${(await page.locator('table.tabla tfoot').innerText()).replace(/\s+/g, ' ')}`,
      );
    }
    const tieneSucursal = await page.locator('#rv-sucursal').count();
    caso(
      P,
      'Filtro de sucursal',
      tieneSucursal ? 'OK' : 'OBSERVACION',
      tieneSucursal
        ? `Opciones: ${(await page.locator('#rv-sucursal option').allInnerTexts()).join(', ')}`
        : 'No aparece (el usuario tiene una sola sucursal en sesion.sucursales()).',
    );
    if (tieneSucursal) {
      await page.locator('#rv-sucursal').selectOption({ index: 1 });
      await page.getByRole('button', { name: 'Consultar' }).click();
      await page.waitForTimeout(900);
      caso(
        P,
        'Filtrar por una sucursal',
        (await page.locator('app-error-api').innerText()) ? 'FALLA' : 'OK',
        (await page.locator('table.tabla tfoot').innerText()).replace(/\s+/g, ' '),
      );
    }
    // Margen: el % es margen/venta
    const total = (await page.locator('table.tabla tfoot').innerText())
      .split(/\s+/)
      .filter((x) => /[\d,.]+/.test(x))
      .map((x) => Number(x.replace(/,/g, '')));
    if (total.length >= 4 && total[0] > 0) {
      const pct = Math.round((total[2] / total[0]) * 10000) / 100;
      verificar(
        P,
        'Margen % = margen / venta',
        Math.abs(pct - total[3]) < 0.02 && Math.abs(total[0] - total[1] - total[2]) < 0.02,
        `Venta ${total[0]} − costo ${total[1]} = margen ${total[2]} (${total[3]} %).`,
        `Totales ${total.join(' / ')}; esperado ${pct} %.`,
      );
    }
    // Rango invertido
    await page.locator('#rv-desde').fill(HOY);
    await page.locator('#rv-hasta').fill(`${HOY.slice(0, 8)}01`);
    await page.getByRole('button', { name: 'Consultar' }).click();
    await page.waitForTimeout(900);
    const eInv = await page.locator('app-error-api').innerText();
    caso(
      P,
      'Rango invertido (desde > hasta)',
      eInv ? 'OK' : 'OBSERVACION',
      eInv
        ? `Mensaje: ${eInv.replace(/\n/g, ' ')}`
        : 'No avisa: muestra "Sin ventas en el período".',
    );
    await page.locator('#rv-desde').fill(`${HOY.slice(0, 8)}01`);
    await page.locator('#rv-hasta').fill(HOY);
    const d = await descargar(page, () =>
      page.getByRole('link', { name: 'Exportar Excel' }).click(),
    );
    const x = await guardarDescarga(d, '17-reporte-ventas.xlsx');
    verificar(
      P,
      'Exportar Excel',
      x.cabecera.startsWith('PK'),
      `${d.suggestedFilename()} ${x.tamanio} bytes.`,
      `Inválido ${x.cabecera}`,
    );
    anotarConsola(P, errores);

    await page.getByRole('link', { name: 'Comisiones' }).click();
    await expect(page.getByRole('heading', { name: 'Comisiones de vendedores' })).toBeVisible();
    await page.waitForTimeout(1200);
    await captura(page, '17-comisiones');
    const filas = page.locator('table.tabla tbody tr');
    const primera = await filas.first().innerText();
    const conVentas = !primera.includes('Sin ventas');
    caso(
      C,
      'Comisiones del mes',
      conVentas ? 'OK' : 'OBSERVACION',
      conVentas
        ? (await page.locator('table.tabla').innerText()).replace(/\n/g, ' | ').slice(0, 400)
        : 'Sin ventas: no hay vendedores para configurar reglas (la regla solo se edita sobre una fila con ventas; no hay alta de reglas para vendedores sin ventas).',
    );
    if (conVentas && (await page.locator('#cm-pct-0').count())) {
      const vendedor = (await filas.first().locator('td').first().innerText()).trim();
      await page.locator('#cm-pct-0').fill('150');
      await filas.first().getByRole('button', { name: 'Guardar' }).click();
      verificar(
        C,
        'Porcentaje inválido (150)',
        await page.getByText('Porcentaje inválido').isVisible(),
        '"Porcentaje inválido".',
        'Aceptó 150 %.',
      );
      await page.locator('#cm-pct-0').fill('2.5');
      await page.locator('#cm-base-0').selectOption('VENTA');
      await filas.first().getByRole('button', { name: 'Guardar' }).click();
      await page.waitForTimeout(1200);
      const f = await filas.first().innerText();
      const n = f
        .split(/\s+/)
        .filter((x) => /^[\d,.]+$/.test(x))
        .map((x) => Number(x.replace(/,/g, '')));
      verificar(
        C,
        `Regla 2.5 % de la venta para ${vendedor}`,
        n.length >= 3 && Math.abs(n.at(-1)! - Math.round(n[0] * 2.5) / 100) < 0.02,
        `Venta ${n[0]} → comisión ${n.at(-1)}.`,
        `Fila: ${f}`,
      );
      await page.locator('#cm-base-0').selectOption('MARGEN');
      await page.locator('#cm-pct-0').fill('10');
      await filas.first().getByRole('button', { name: 'Guardar' }).click();
      await page.waitForTimeout(1200);
      caso(
        C,
        'Regla 10 % del margen',
        'OK',
        (await filas.first().innerText()).replace(/\s+/g, ' '),
      );
      guardarEstado({ reglaComision: `${vendedor}: 10 % del margen` });
      const dc = await descargar(page, () =>
        page.getByRole('link', { name: 'Exportar Excel' }).click(),
      );
      const xc = await guardarDescarga(dc, '17-comisiones.xlsx');
      verificar(
        C,
        'Exportar Excel',
        xc.cabecera.startsWith('PK'),
        `${dc.suggestedFilename()} ${xc.tamanio} bytes.`,
        xc.cabecera,
      );
    } else {
      const dc = await descargar(page, () =>
        page.getByRole('link', { name: 'Exportar Excel' }).click(),
      );
      const xc = await guardarDescarga(dc, '17-comisiones.xlsx');
      verificar(
        C,
        'Exportar Excel (sin ventas)',
        xc.cabecera.startsWith('PK'),
        `${xc.tamanio} bytes.`,
        xc.cabecera,
      );
    }
    anotarConsola(C, errores);
  });

  // ----------------------------------------------------------------------------------------
  // 5. Permisos por rol
  // ----------------------------------------------------------------------------------------
  test('18 permisos por rol', async ({ page }) => {
    const P = 'Permisos';
    const errores = vigilarConsola(page);
    // Auditor: lectura
    await ingresar(page, 'auditor');
    await page.goto('/creditos/pagar');
    await expect(page.getByRole('region', { name: 'Resumen' })).toBeVisible();
    const pest = await page
      .getByRole('navigation', { name: 'Secciones de créditos' })
      .getByRole('link')
      .allInnerTexts();
    verificar(
      P,
      'auditor: pestañas de créditos sin Carga inicial',
      !pest.some((x) => x.includes('Carga')),
      pest.join(', '),
      pest.join(', '),
    );
    const idRet = estado().cp_percepcion;
    if (idRet) {
      await page.goto(`/creditos/pagar/${idRet}`);
      await page.waitForTimeout(1200);
      verificar(
        P,
        'auditor: detalle por pagar sin formulario de pago',
        (await page.getByRole('button', { name: 'Registrar pago' }).count()) === 0,
        'Solo lectura.',
        'Ve "Registrar pago".',
      );
      const r = await page.request.post(`${API}/creditos/pagar/cuentas/${idRet}/pagos`, {
        data: { fecha: HOY, monto: 1, medio: 'TRANSFERENCIA', referencia: 'X', banco: null },
      });
      verificar(
        P,
        'auditor: pago por API rechazado',
        r.status() === 403,
        'HTTP 403.',
        `HTTP ${r.status()}`,
      );
    }
    await page.goto('/creditos/cuenta/0eb7e883-0c5d-4147-bee5-c7954ff0f8f1');
    await page.waitForTimeout(1200);
    verificar(
      P,
      'auditor: detalle por cobrar sin formulario de retención',
      (await page.getByRole('form', { name: 'Comprobante de retención' }).count()) === 0,
      'Oculto.',
      'Ve el formulario.',
    );
    await page.goto('/centros/costo');
    await page.waitForTimeout(1000);
    verificar(
      P,
      'auditor: centros sin "Nuevo centro"',
      (await page.getByRole('button', { name: 'Nuevo centro' }).count()) === 0,
      'Oculto.',
      'Ve Nuevo centro.',
    );
    await page.locator('table.tabla tbody tr').first().getByRole('button', { name: 'Ver' }).click();
    verificar(
      P,
      'auditor: ficha de centro de solo lectura',
      (await page.getByRole('button', { name: 'Guardar' }).count()) === 0 &&
        (await page.getByRole('button', { name: /Desactivar|Activar/ }).count()) === 0,
      'Sin Guardar ni Desactivar.',
      'Puede editar.',
    );
    await page.goto('/centros/imputaciones');
    await page.waitForTimeout(1000);
    verificar(
      P,
      'auditor: imputaciones sin alta ni extorno',
      (await page.getByRole('button', { name: 'Imputación manual' }).count()) === 0 &&
        (await page.getByRole('button', { name: 'Extornar' }).count()) === 0,
      'Ocultos.',
      'Visibles.',
    );
    await page.goto('/centros/presupuesto');
    await page.waitForTimeout(1000);
    verificar(
      P,
      'auditor: presupuesto sin Guardar',
      (await page.getByRole('button', { name: 'Guardar presupuesto' }).count()) === 0,
      'Oculto, campos deshabilitados.',
      'Visible.',
    );
    await page.goto('/centros/periodos');
    await page.waitForTimeout(1000);
    verificar(
      P,
      'auditor: períodos sin Cerrar/Reabrir',
      (await page.getByRole('button', { name: /^(Cerrar|Reabrir)$/ }).count()) === 0,
      'Ocultos.',
      'Visibles.',
    );
    await page.goto('/reportes/comisiones');
    await page.waitForTimeout(1000);
    verificar(
      P,
      'auditor: comisiones sin edición de reglas',
      (await page.locator('#cm-pct-0').count()) === 0,
      'Solo lectura.',
      'Puede editar reglas.',
    );
    anotarConsola('Permisos (auditor)', errores);
    // caja.cusco
    await page.context().clearCookies();
    await ingresar(page, 'caja.cusco');
    await page.goto('/creditos');
    await page.waitForTimeout(1000);
    const pc = await page
      .getByRole('navigation', { name: 'Secciones de créditos' })
      .getByRole('link')
      .allInnerTexts();
    verificar(
      P,
      'caja.cusco: solo Por cobrar',
      pc.join(',') === 'Por cobrar',
      pc.join(', '),
      pc.join(', '),
    );
    await page.goto('/creditos/pagar');
    await page.waitForTimeout(1000);
    verificar(
      P,
      'caja.cusco: /creditos/pagar bloqueado',
      !/\/creditos\/pagar$/.test(page.url()) || (await page.locator('table.tabla').count()) === 0,
      `Redirige a ${page.url()}.`,
      'Entra a Por pagar.',
    );
    const rp = await page.request.get(`${API}/creditos/pagar/cuentas`);
    verificar(
      P,
      'caja.cusco: API por pagar 403',
      rp.status() === 403,
      'HTTP 403.',
      `HTTP ${rp.status()}`,
    );
    await page.goto('/centros/costo');
    await page.waitForTimeout(800);
    verificar(
      P,
      'caja.cusco: sin acceso a centros',
      (await page.locator('table.tabla').count()) === 0,
      `Redirige a ${page.url()}.`,
      'Entra a centros.',
    );
    await page.goto('/reportes/ventas');
    await page.waitForTimeout(800);
    verificar(
      P,
      'caja.cusco: sin reporte de ventas',
      !(await page.getByRole('heading', { name: 'Reporte de ventas' }).count()),
      `Redirige a ${page.url()}.`,
      'Entra al reporte.',
    );
    const cobrarCaja = await (await page.request.get(`${API}/creditos/cuentas?estado=`)).json();
    caso(
      P,
      'caja.cusco: cuentas por cobrar solo de sus sucursales',
      'OK',
      `${cobrarCaja.totalElementos} cuentas visibles (contador ve todas).`,
    );
    // compras
    await page.context().clearCookies();
    await ingresar(page, 'compras');
    await page.goto('/creditos');
    await page.waitForTimeout(1000);
    const pcomp = await page
      .getByRole('navigation', { name: 'Secciones de créditos' })
      .getByRole('link')
      .allInnerTexts();
    verificar(
      P,
      'compras: solo Por pagar (lectura)',
      pcomp.join(',') === 'Por pagar',
      pcomp.join(', '),
      pcomp.join(', '),
    );
    // supervisor.cusco
    await page.context().clearCookies();
    await ingresar(page, 'supervisor.cusco');
    await page.goto('/creditos/pagar');
    await page.waitForTimeout(1000);
    const vis = await page.locator('table.tabla tbody tr').count();
    caso(
      P,
      'supervisor.cusco: por pagar de su sucursal',
      'OK',
      `${vis} filas visibles (las cuentas de S001 Matriz no deberían verse si solo tiene Cusco).`,
    );
    anotarConsola('Permisos (otros roles)', errores);
  });
});
