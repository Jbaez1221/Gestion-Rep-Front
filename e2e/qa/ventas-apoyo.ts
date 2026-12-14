import { existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';

import {
  expect,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';

import { CLAVE_ADMIN, CLAVE_DEMO } from './apoyo';

/** Apoyo del QA de ventas, caja y facturación: sesiones reutilizables, registro de casos y archivos. */
export const DIR = '/tmp/repuestos-qa-capturas/ventas';
const DIR_SESIONES = '/tmp/repuestos-qa-estado';
const ARCHIVO_CASOS = `${DIR}/casos.jsonl`;
const ARCHIVO_ESTADO = `${DIR}/estado.json`;
export const API = 'http://127.0.0.1:4200/api/v1';

mkdirSync(DIR, { recursive: true });
mkdirSync(`${DIR}/archivos`, { recursive: true });
mkdirSync(DIR_SESIONES, { recursive: true });

export type Resultado = 'OK' | 'FALLA' | 'OBSERVACIÓN';

/** Un caso de la tabla del reporte. */
export function caso(pantalla: string, accion: string, resultado: Resultado, detalle = ''): void {
  appendFileSync(
    ARCHIVO_CASOS,
    JSON.stringify({ t: new Date().toISOString(), pantalla, accion, resultado, detalle }) + '\n',
  );
}

/** Datos creados que se comparten entre pruebas (números de pedidos, comprobantes…). */
export function estado(): Record<string, string> {
  return existsSync(ARCHIVO_ESTADO) ? JSON.parse(readFileSync(ARCHIVO_ESTADO, 'utf8')) : {};
}
export function guardar(clave: string, valor: string): void {
  const e = estado();
  e[clave] = valor;
  writeFileSync(ARCHIVO_ESTADO, JSON.stringify(e, null, 2));
}

/** Corre un paso: si falla, lo registra como FALLA con captura y sigue con el resto. */
export async function paso(
  page: Page,
  pantalla: string,
  accion: string,
  fn: () => Promise<string | void>,
): Promise<boolean> {
  try {
    const detalle = await fn();
    caso(pantalla, accion, 'OK', detalle ?? '');
    return true;
  } catch (e) {
    const nombre = `falla-${Date.now()}`;
    await page.screenshot({ path: `${DIR}/${nombre}.png`, fullPage: true }).catch(() => undefined);
    const msg = (e as Error).message.split('\n').slice(0, 4).join(' ').slice(0, 400);
    caso(pantalla, accion, 'FALLA', `${msg} (captura ${nombre}.png)`);
    return false;
  }
}

export async function foto(page: Page, nombre: string): Promise<void> {
  await page.screenshot({ path: `${DIR}/${nombre}.png`, fullPage: true });
}

export interface Sesion {
  ctx: BrowserContext;
  page: Page;
  errores: string[];
}

/** Abre un contexto con la sesión del usuario (cookies guardadas: el login está limitado a 10/min). */
export async function sesion(browser: Browser, usuario: string): Promise<Sesion> {
  const archivo = `${DIR_SESIONES}/${usuario}.json`;
  const opciones = { locale: 'es-PE', timezoneId: 'America/Lima', acceptDownloads: true };
  const ctx = existsSync(archivo)
    ? await browser.newContext({ ...opciones, storageState: archivo })
    : await browser.newContext(opciones);
  ctx.setDefaultTimeout(20_000);
  const page = await ctx.newPage();
  const errores: string[] = [];
  const vigilar = (p: Page) => {
    p.on('console', (m) => {
      const t = m.text();
      // Los 4xx de validaciones provocadas a propósito no cuentan; los 5xx y errores de JS sí.
      if (m.type() === 'error' && !/status of 4\d\d/.test(t)) errores.push(`${p.url()} → ${t}`);
    });
    p.on('pageerror', (e) => errores.push(`${p.url()} → ${e.message}`));
  };
  vigilar(page);
  await page.goto('/inicio');
  await page.waitForLoadState('networkidle').catch(() => undefined);
  if (page.url().includes('/login')) {
    for (let intento = 0; intento < 4; intento++) {
      await page.getByLabel('Usuario').fill(usuario);
      await page
        .getByLabel('Contraseña', { exact: true })
        .fill(usuario === 'admin' ? CLAVE_ADMIN : CLAVE_DEMO);
      await page.getByRole('button', { name: 'Ingresar' }).click();
      try {
        await expect(page).toHaveURL(/\/(inicio|cambiar-password)$/, { timeout: 10_000 });
        if (page.url().includes('cambiar-password'))
          throw new Error(`${usuario} exige cambio de contraseña`);
        break;
      } catch (e) {
        if ((e as Error).message.includes('cambio de contraseña')) throw e;
        if (await page.getByText('Credenciales inválidas').count())
          throw new Error(`${usuario}: credenciales inválidas o cuenta bloqueada`);
        // Límite de inicios de sesión por minuto: se espera y se reintenta.
        await page.waitForTimeout(62_000);
        await page.goto('/login');
      }
    }
    await expect(page).toHaveURL(/\/inicio$/);
    await ctx.storageState({ path: archivo });
  }
  return { ctx, page, errores };
}

const vistos = new WeakMap<Page, Set<string>>();

/** Texto del aviso de éxito (toast) nuevo: ignora los que ya se leyeron en esta página. */
export async function aviso(page: Page, patron?: RegExp): Promise<string> {
  const ya = vistos.get(page) ?? new Set<string>();
  vistos.set(page, ya);
  const toasts = page.locator('[role="status"][aria-live="polite"] > div');
  const fin = Date.now() + 15_000;
  while (Date.now() < fin) {
    for (const t of (await toasts.allInnerTexts()).map((x) => x.trim())) {
      if (!ya.has(t) && (!patron || patron.test(t))) {
        ya.add(t);
        return t;
      }
    }
    await page.waitForTimeout(200);
  }
  throw new Error('No apareció un aviso de éxito nuevo');
}

/** Mensaje de error de la pantalla (app-error-api) o del toast de error. */
export async function errorPantalla(page: Page, timeout = 10_000): Promise<string> {
  const e = page.locator('app-error-api [role="alert"], [role="alert"] > div').first();
  await e.waitFor({ timeout });
  return (await e.innerText()).trim().replace(/\s+/g, ' ');
}

/** Descarga por un enlace con download: valida que no esté vacía y guarda el archivo. */
export async function descargar(page: Page, enlace: Locator, nombre: string): Promise<string> {
  const [d] = await Promise.all([
    page.waitForEvent('download', { timeout: 30_000 }),
    enlace.click(),
  ]);
  const ruta = `${DIR}/archivos/${nombre}-${d.suggestedFilename()}`;
  await d.saveAs(ruta);
  const datos = readFileSync(ruta);
  expect(datos.length, 'archivo vacío').toBeGreaterThan(100);
  return `${d.suggestedFilename()} (${datos.length} bytes)`;
}

/** Pide un archivo con la sesión del contexto y valida su tipo (PDF, XLSX, XML, ZIP del CDR). */
export async function archivo(
  ctx: BrowserContext,
  url: string,
  nombre: string,
  tipo: 'pdf' | 'xlsx' | 'xml' | 'cdr',
): Promise<string> {
  const absoluta = url.startsWith('http') ? url : `http://127.0.0.1:4200${url}`;
  const r = await ctx.request.get(absoluta);
  const cuerpo = await r.body();
  expect(r.status(), `HTTP ${r.status()} ${cuerpo.toString('utf8').slice(0, 200)}`).toBe(200);
  const ext = tipo === 'cdr' ? 'zip' : tipo;
  writeFileSync(`${DIR}/archivos/${nombre}.${ext}`, cuerpo);
  const inicio = cuerpo.subarray(0, 5).toString('latin1');
  if (tipo === 'pdf') expect(inicio, 'no es PDF').toBe('%PDF-');
  if (tipo === 'xlsx') expect(inicio.slice(0, 2), 'no es XLSX').toBe('PK');
  if (tipo === 'xml')
    expect(cuerpo.toString('utf8'), 'no es XML').toMatch(/<\?xml|<Invoice|<[A-Za-z]/);
  if (tipo === 'cdr') expect(cuerpo.length).toBeGreaterThan(50);
  return `${r.headers()['content-type']} ${cuerpo.length} bytes`;
}

/** Llamada directa al API con la sesión del navegador (para leer datos de apoyo). */
export async function apiGet<T>(ctx: BrowserContext, ruta: string): Promise<T> {
  const r = await ctx.request.get(`${API}${ruta}`);
  expect(r.status(), `${ruta} → ${r.status()}`).toBeLessThan(300);
  return (await r.json()) as T;
}

/** Elige un cliente en el buscador (escribe y pulsa el resultado). */
export async function elegirCliente(
  page: Page,
  texto: string,
  etiqueta = 'Cliente',
): Promise<void> {
  const campo = page.getByRole('combobox', { name: etiqueta }).first();
  await campo.fill(texto);
  const lista = page.getByRole('listbox', { name: 'Clientes encontrados' });
  await lista.getByRole('option').first().click();
}

/** Busca en el mostrador y agrega la primera unidad indicada. */
export async function agregarArticulo(page: Page, busqueda: string, unidad = 'NIU'): Promise<void> {
  await page.locator('#pv-buscar').fill(busqueda);
  await page.getByRole('button', { name: 'Buscar', exact: true }).click();
  const boton = page.getByRole('button', { name: new RegExp(`^\\+ ${unidad} · S/`) }).first();
  await boton.click();
}

/** Abre un diálogo propio (pedirTexto/confirmar) y lo acepta. */
export async function aceptarDialogo(page: Page, boton: string, texto?: string): Promise<void> {
  const dlg = page.locator('app-dialogo');
  await dlg.waitFor();
  if (texto !== undefined) await dlg.locator('#dialogo-texto').fill(texto);
  await dlg.getByRole('button', { name: boton, exact: true }).click();
  await dlg.waitFor({ state: 'detached' });
}

export function hoy(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
}

export function unico(): string {
  return Date.now().toString(36).slice(-5).toUpperCase();
}
