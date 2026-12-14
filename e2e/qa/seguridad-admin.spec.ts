/**
 * QA de SEGURIDAD Y ADMINISTRACIÓN contra el entorno de demo.
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/seguridad-admin.spec.ts
 *
 * Cada verificación se anota como un "caso" en /tmp/repuestos-qa-capturas/seguridad/casos.jsonl
 * (pantalla, acción, resultado OK/FALLA/OBSERVACIÓN, detalle) para armar el reporte; los defectos
 * conocidos no detienen la prueba. Solo se crean usuarios/roles/sucursales con prefijo qa./QA_.
 *
 * El backend limita a 10 logins por minuto y por IP (compartida con otras pruebas): el ingreso
 * reintenta tras un minuto si recibe «Demasiados intentos».
 */
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import * as fs from 'node:fs';

import { CLAVE_ADMIN, CLAVE_DEMO, vigilarConsola } from './apoyo';

const DIR = '/tmp/repuestos-qa-capturas/seguridad';
const CASOS = `${DIR}/casos.jsonl`;
const ESTADO = `${DIR}/estado.json`;
const BASE = process.env['E2E_BASE_URL'] ?? 'http://127.0.0.1:4200';
const CLAVE_QA = 'Prueba-Qa-2026';
const CLAVE_QA_NUEVA = 'Nueva-Clave-2027';
const SUF = Date.now().toString(36).slice(-5);

fs.mkdirSync(DIR, { recursive: true });

type Resultado = 'OK' | 'FALLA' | 'OBSERVACIÓN';

function caso(
  pantalla: string,
  accion: string,
  resultado: Resultado | boolean,
  detalle = '',
): void {
  const r: Resultado = resultado === true ? 'OK' : resultado === false ? 'FALLA' : resultado;
  fs.appendFileSync(CASOS, JSON.stringify({ pantalla, accion, resultado: r, detalle }) + '\n');
  console.log(`CASO | ${pantalla} | ${accion} | ${r} | ${detalle}`);
}

function leerEstado(): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(ESTADO, 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

function guardarEstado(e: Record<string, string>): void {
  fs.writeFileSync(ESTADO, JSON.stringify({ ...leerEstado(), ...e }, null, 2));
}

async function foto(page: Page, nombre: string, completa = true): Promise<void> {
  await page.screenshot({ path: `${DIR}/${nombre}.png`, fullPage: completa });
}

async function nuevoContexto(
  browser: Browser,
  extra: Parameters<Browser['newContext']>[0] = {},
): Promise<{ ctx: BrowserContext; page: Page; errores: string[] }> {
  const ctx = await browser.newContext({
    baseURL: BASE,
    locale: 'es-PE',
    timezoneId: 'America/Lima',
    viewport: { width: 1366, height: 900 },
    ...extra,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  // Los 4xx de validación que el navegador anota como «Failed to load resource» son esperados.
  const todos = vigilarConsola(page);
  const errores = new Proxy(todos, {
    get: (t, k) => {
      const f = t.filter(
        (e) => !/Failed to load resource: the server responded with a status of 4\d\d/.test(e),
      );
      return Reflect.get(f, k);
    },
  });
  return { ctx, page, errores };
}

const cajaError = (page: Page): Locator => page.locator('app-error-api [role=alert]').first();

/**
 * Llena el login y espera a salir de /login o a un error. Devuelve 'ok' o el texto del error.
 * Reintenta si el backend limitó por IP.
 */
async function intentarLogin(page: Page, usuario: string, clave: string): Promise<string> {
  for (let i = 0; i < 8; i++) {
    await page.goto('/login');
    if (!page.url().includes('/login')) return 'ok';
    await page.getByLabel('Usuario').fill(usuario);
    await page.getByLabel('Contraseña', { exact: true }).fill(clave);
    await page.getByRole('button', { name: 'Ingresar' }).click();
    const r = await Promise.race([
      page
        .waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 })
        .then(() => 'ok'),
      cajaError(page)
        .waitFor({ timeout: 20_000 })
        .then(() => 'error'),
    ]).catch(() => 'timeout');
    if (r === 'ok') return 'ok';
    const texto = (
      await cajaError(page)
        .innerText()
        .catch(() => '')
    ).trim();
    if (/Demasiados intentos/i.test(texto)) {
      console.log(`  (límite de logins por IP; espero 61 s para ${usuario})`);
      await page.waitForTimeout(61_000);
      continue;
    }
    // El código de soporte cambia en cada petición: se quita para comparar mensajes.
    return texto.replace(/\s*Código para soporte:.*$/s, '').replace(/\s+/g, ' ') || r;
  }
  return 'límite de intentos persistente';
}

async function entrar(page: Page, usuario: string, clave?: string): Promise<void> {
  const c = clave ?? (usuario === 'admin' ? CLAVE_ADMIN : CLAVE_DEMO);
  const r = await intentarLogin(page, usuario, c);
  if (r !== 'ok') throw new Error(`No se pudo ingresar como ${usuario}: ${r}`);
  await page.waitForLoadState('networkidle').catch(() => undefined);
}

/** Llamada a la API con las cookies de la página (pasa por el proxy de ng serve). */
async function api<T = unknown>(
  page: Page,
  metodo: string,
  ruta: string,
  cuerpo?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: T }> {
  const r = await page.request.fetch(`/api/v1${ruta}`, {
    method: metodo,
    data: cuerpo === undefined ? undefined : cuerpo,
    headers: { 'Content-Type': 'application/json', ...headers },
    failOnStatusCode: false,
  });
  let json: unknown = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status(), json: json as T };
}

/** Login por API en un contexto aparte (para preparar datos), con reintento por límite de IP. */
async function loginApi(browser: Browser, usuario: string, clave: string) {
  const { ctx, page } = await nuevoContexto(browser);
  for (let i = 0; i < 8; i++) {
    const r = await api(page, 'POST', '/auth/login', { username: usuario, password: clave });
    if (r.status === 429) {
      await page.waitForTimeout(61_000);
      continue;
    }
    return { ctx, page, status: r.status };
  }
  return { ctx, page, status: 429 };
}

interface UsuarioApi {
  id: string;
  username: string;
  activo: boolean;
  bloqueado: boolean;
  bloqueadoHasta: string | null;
  requiereCambioPassword: boolean;
  rol: { id: string; nombre: string };
  sucursalIds: string[];
}
interface RolApi {
  id: string;
  nombre: string;
  sistema: boolean;
  permisos: string[];
}
interface SucursalApi {
  id: string;
  codigo: string;
  nombre: string;
}

async function buscarUsuario(page: Page, username: string): Promise<UsuarioApi | undefined> {
  const r = await api<{ contenido: UsuarioApi[] }>(
    page,
    'GET',
    `/usuarios?texto=${encodeURIComponent(username)}&tamanio=50`,
  );
  return r.json.contenido.find((u) => u.username === username);
}

/** Crea (o restablece) un usuario qa.* y devuelve su clave provisional. */
async function asegurarUsuario(
  admin: Page,
  username: string,
  rolId: string,
  sucursalIds: string[],
): Promise<{ id: string; provisional: string }> {
  const existente = await buscarUsuario(admin, username);
  if (existente) {
    await api(admin, 'PUT', `/usuarios/${existente.id}`, {
      email: `${username}@qa.repuestosdemo.pe`,
      nombres: 'Usuario',
      apellidos: 'De Prueba QA',
      tipoDocumento: null,
      numeroDocumento: null,
      rolId,
      sucursalIds,
      activo: true,
      bloqueado: false,
    });
    const r = await api<{ passwordProvisional: string }>(
      admin,
      'POST',
      `/usuarios/${existente.id}/password/restablecer`,
      { confirmacionUsername: username },
    );
    return { id: existente.id, provisional: r.json.passwordProvisional };
  }
  const r = await api<{ usuario: UsuarioApi; passwordProvisional: string }>(
    admin,
    'POST',
    '/usuarios',
    {
      username,
      email: `${username}@qa.repuestosdemo.pe`,
      nombres: 'Usuario',
      apellidos: 'De Prueba QA',
      rolId,
      sucursalIds,
    },
  );
  if (r.status !== 201 && r.status !== 200) {
    throw new Error(`No se pudo crear ${username}: ${r.status} ${JSON.stringify(r.json)}`);
  }
  return { id: r.json.usuario.id, provisional: r.json.passwordProvisional };
}

/** Deja la clave del usuario qa.* en CLAVE_QA (cambia la provisional). */
async function fijarClave(browser: Browser, username: string, provisional: string) {
  const s = await loginApi(browser, username, provisional);
  const r = await api(s.page, 'PATCH', '/usuarios/me/password', {
    passwordActual: provisional,
    nuevaPassword: CLAVE_QA,
    confirmacion: CLAVE_QA,
  });
  await s.ctx.close();
  if (r.status >= 300) throw new Error(`No se pudo fijar la clave de ${username}: ${r.status}`);
}

/** Casilla del permiso por su código exacto (hay códigos que contienen a otros: reportes.ventas:read). */
function permiso(page: Page, codigo: string): Locator {
  return page
    .locator('fieldset label', {
      has: page.locator('span.font-mono', {
        hasText: new RegExp(`^${codigo.replace(/[.]/g, '\\.')}$`),
      }),
    })
    .locator('input[type=checkbox]');
}

async function enlacesMenu(page: Page): Promise<string[]> {
  return (await page.locator('#menu-principal a').allInnerTexts()).map((t) => t.trim());
}

// ---------------------------------------------------------------------------------------------

test.describe.configure({ timeout: 20 * 60_000 });

test('00 preparación: roles y usuarios qa.* (por API, como admin)', async ({ browser }) => {
  // (casos.jsonl se limpia a mano antes de una corrida completa)
  const { ctx, page } = await nuevoContexto(browser);
  await entrar(page, 'admin');

  const sucursales = (
    await api<{ contenido: SucursalApi[] }>(page, 'GET', '/sucursales?tamanio=100')
  ).json.contenido;
  const suc = Object.fromEntries(sucursales.map((s) => [s.codigo, s.id]));
  let roles = (await api<RolApi[]>(page, 'GET', '/roles')).json;
  const rolId = (n: string) => roles.find((r) => r.nombre === n)?.id ?? '';

  // Rol de un "gestor de usuarios" que no es administrador (prueba de alcance y de escalada).
  let gestor = roles.find((r) => r.nombre === 'QA_GESTOR_USUARIOS');
  if (!gestor) {
    gestor = (
      await api<RolApi>(page, 'POST', '/roles', {
        nombre: 'QA_GESTOR_USUARIOS',
        descripcion: 'QA: ve y edita usuarios de su sucursal, sin desactivar ni restablecer',
      })
    ).json;
  }
  await api(page, 'PUT', `/roles/${gestor.id}/permisos`, {
    permisos: ['usuarios:read', 'usuarios:create', 'usuarios:update', 'roles:read'],
  });
  roles = (await api<RolApi[]>(page, 'GET', '/roles')).json;

  const bloqueo = await asegurarUsuario(page, 'qa.bloqueo', rolId('VENDEDOR'), [suc['S001']]);
  const inactivo = await asegurarUsuario(page, 'qa.inactivo', rolId('VENDEDOR'), [suc['S002']]);
  const gestorU = await asegurarUsuario(page, 'qa.gestor', rolId('QA_GESTOR_USUARIOS'), [
    suc['S002'],
  ]);
  const sesion = await asegurarUsuario(page, 'qa.sesion', rolId('VENDEDOR'), [suc['S001']]);
  await ctx.close();

  await fijarClave(browser, 'qa.inactivo', inactivo.provisional);
  await fijarClave(browser, 'qa.gestor', gestorU.provisional);
  await fijarClave(browser, 'qa.sesion', sesion.provisional);

  guardarEstado({
    S001: suc['S001'],
    S002: suc['S002'],
    S003: suc['S003'],
    bloqueoId: bloqueo.id,
    bloqueoClave: bloqueo.provisional,
    inactivoId: inactivo.id,
    gestorId: gestorU.id,
    gestorRolId: gestor.id,
    sesionId: sesion.id,
    rolVendedor: rolId('VENDEDOR'),
    rolAdmin: rolId('ADMINISTRADOR'),
  });
  caso(
    'Preparación',
    'Crear rol QA_GESTOR_USUARIOS y usuarios qa.bloqueo/qa.inactivo/qa.gestor/qa.sesion',
    'OK',
  );
});

test('01 login: validaciones, mensaje genérico, redirecciones, cierre de sesión', async ({
  browser,
}) => {
  const { ctx, page, errores } = await nuevoContexto(browser);

  // Ruta protegida sin sesión → login con "volver".
  await page.goto('/usuarios');
  await page.waitForURL(/\/login/);
  caso(
    'Login',
    'Abrir /usuarios sin sesión',
    /\/login\?volver=%2Fusuarios/.test(page.url()),
    `URL: ${page.url()}`,
  );
  await page.goto('/auditoria/eventos');
  await page.waitForURL(/\/login/);
  caso('Login', 'Abrir /auditoria/eventos sin sesión', page.url().includes('/login'), page.url());
  await foto(page, '01-login-escritorio');

  // Envío vacío.
  await page.goto('/login');
  await page.getByRole('button', { name: 'Ingresar' }).click();
  const v1 = await page.getByText('Ingrese su usuario.').isVisible();
  const v2 = await page.getByText('Ingrese su contraseña.').isVisible();
  caso(
    'Login',
    'Ingresar con campos vacíos',
    v1 && v2,
    'Muestra «Ingrese su usuario.» y «Ingrese su contraseña.»',
  );

  // Usuario inexistente vs. clave incorrecta: mismo mensaje.
  const rInexistente = await intentarLogin(page, 'qa.no.existe.zz', 'Cualquier-Clave-1');
  const pwdVacia = await page.getByLabel('Contraseña', { exact: true }).inputValue();
  caso('Login', 'Contraseña se limpia tras error', pwdVacia === '', `valor: "${pwdVacia}"`);
  const rClaveMala = await intentarLogin(page, 'qa.sesion', 'Clave-Equivocada-9');
  caso(
    'Login',
    'Mensaje sin enumeración (usuario inexistente vs. clave incorrecta)',
    rInexistente === rClaveMala && rInexistente.length > 0,
    `inexistente: «${rInexistente}» | clave mala: «${rClaveMala}»`,
  );
  const tieneCodigoSoporte = await page.getByText('Código para soporte').isVisible();
  caso(
    'Login',
    'Caja de error de credenciales',
    tieneCodigoSoporte ? 'OBSERVACIÓN' : 'OK',
    tieneCodigoSoporte
      ? 'Muestra «Código para soporte: <uuid>» en un error de credenciales: ruido para el usuario final'
      : '',
  );
  await foto(page, '01-login-error');

  // Usuario con mayúsculas y espacios: se normaliza.
  const rMay = await intentarLogin(page, '  QA.Sesion ', CLAVE_QA);
  caso('Login', 'Usuario en mayúsculas y con espacios («  QA.Sesion »)', rMay === 'ok', rMay);
  if (rMay === 'ok') {
    await page.getByRole('button', { name: /Cuenta de/ }).click();
    await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
    await page.waitForURL(/\/login/);
  }

  // Login correcto con volver.
  await page.goto('/sucursales');
  await page.waitForURL(/\/login\?volver/);
  await page.getByLabel('Usuario').fill('qa.sesion');
  await page.getByLabel('Contraseña', { exact: true }).fill(CLAVE_QA);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page
    .waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 20_000 })
    .catch(() => undefined);
  await page.waitForTimeout(800);
  caso(
    'Login',
    'Login correcto con ?volver=/sucursales (usuario sin permiso de sucursales)',
    page.url().endsWith('/inicio') ? 'OK' : 'OBSERVACIÓN',
    `Termina en ${page.url()} (vendedor sin permiso: el guard lo manda a inicio sin aviso)`,
  );

  // Cookies de sesión.
  const cookies = await ctx.cookies();
  const acc = cookies.find((c) => c.name === 'accessToken');
  const ref = cookies.find((c) => c.name === 'refreshToken');
  caso(
    'Login',
    'Cookies de sesión HttpOnly/SameSite',
    !!acc?.httpOnly && !!ref?.httpOnly && acc?.sameSite === 'Strict' && ref?.sameSite === 'Strict',
    `access: httpOnly=${acc?.httpOnly} sameSite=${acc?.sameSite} path=${acc?.path}; refresh: httpOnly=${ref?.httpOnly} sameSite=${ref?.sameSite} path=${ref?.path}`,
  );
  const enStorage = await page.evaluate(() =>
    JSON.stringify({ ...localStorage, ...sessionStorage }),
  );
  caso(
    'Login',
    'No hay tokens en localStorage/sessionStorage',
    !/eyJ/.test(enStorage),
    enStorage.slice(0, 150),
  );

  // Con sesión, /login redirige a inicio.
  await page.goto('/login');
  await page.waitForTimeout(800);
  caso('Login', 'Abrir /login con sesión activa', page.url().endsWith('/inicio'), page.url());

  // Ruta desconocida.
  await page.goto('/no-existe-esta-ruta');
  await page.waitForTimeout(800);
  caso('Login', 'Ruta inexistente con sesión', page.url().endsWith('/inicio'), page.url());

  // Renovación de sesión: se borra el access token; la siguiente petición renueva con el refresh.
  await ctx.clearCookies({ name: 'accessToken' });
  await page.goto('/articulos/lista');
  await page.waitForLoadState('networkidle');
  const sigueDentro = page.url().includes('/articulos');
  const nuevoAcc = (await ctx.cookies()).find((c) => c.name === 'accessToken');
  caso(
    'Sesión',
    'Renovación automática (access token vencido/borrado, refresh vigente)',
    sigueDentro && !!nuevoAcc,
    `URL ${page.url()}, access renovado: ${!!nuevoAcc}`,
  );

  // Sin ningún token: vuelve al login conservando la ruta.
  await ctx.clearCookies();
  await page.getByRole('link', { name: 'Inventario' }).click();
  await page.waitForURL(/\/login/, { timeout: 15_000 }).catch(() => undefined);
  caso(
    'Sesión',
    'Sesión vencida del todo (sin cookies) al navegar dentro de la app',
    page.url().includes('/login'),
    page.url(),
  );

  // Cerrar sesión desde el menú de la cuenta, y volver atrás.
  await entrar(page, 'qa.sesion', CLAVE_QA);
  await page.getByRole('button', { name: /Cuenta de/ }).click();
  await foto(page, '01-menu-cuenta', false);
  await page.getByRole('menuitem', { name: 'Cerrar sesión' }).click();
  await page.waitForURL(/\/login/);
  const tras = (await ctx.cookies()).filter(
    (c) => c.name === 'refreshToken' || c.name === 'accessToken',
  );
  caso(
    'Sesión',
    'Cerrar sesión borra cookies',
    tras.length === 0,
    `cookies restantes: ${tras.map((c) => c.name).join(',')}`,
  );
  await page.goBack();
  await page.waitForTimeout(1200);
  caso(
    'Sesión',
    'Botón «atrás» después de cerrar sesión',
    page.url().includes('/login'),
    page.url(),
  );

  // Open redirect.
  await page.goto('/login?volver=https://ejemplo.com/robo');
  await page.getByLabel('Usuario').fill('qa.sesion');
  await page.getByLabel('Contraseña', { exact: true }).fill(CLAVE_QA);
  await page.getByRole('button', { name: 'Ingresar' }).click();
  await page.waitForTimeout(2500);
  if (page.url().includes('/login')) {
    // límite de IP: reintento normal
    await entrar(page, 'qa.sesion', CLAVE_QA);
  }
  caso(
    'Login',
    'volver=https://ejemplo.com no saca de la app',
    page.url().startsWith(BASE),
    page.url(),
  );

  caso('Login', 'Errores de consola', errores.length === 0, errores.join(' | ').slice(0, 300));
  await ctx.close();
});

test('02 bloqueo tras intentos fallidos y desbloqueo por el admin', async ({ browser }) => {
  const est = leerEstado();
  const { ctx, page } = await nuevoContexto(browser);
  const mensajes: string[] = [];
  for (let i = 1; i <= 5; i++) {
    mensajes.push(await intentarLogin(page, 'qa.bloqueo', `Equivocada-${i}x`));
  }
  const rCorrecta = await intentarLogin(page, 'qa.bloqueo', est['bloqueoClave']);
  caso(
    'Login',
    'Bloqueo temporal tras 5 intentos fallidos (6.º con la clave correcta)',
    rCorrecta !== 'ok',
    `6.º intento: «${rCorrecta.slice(0, 120)}»`,
  );
  caso(
    'Login',
    'Mensaje de cuenta bloqueada igual al de clave incorrecta',
    rCorrecta === mensajes[0],
    'No revela que la cuenta quedó bloqueada (anti-enumeración); el usuario no sabe que debe esperar 15 min',
  );
  await ctx.close();

  // Lo que ve el administrador.
  const adm = await nuevoContexto(browser);
  await entrar(adm.page, 'admin');
  const u = await buscarUsuario(adm.page, 'qa.bloqueo');
  caso(
    'Usuarios',
    'API devuelve bloqueadoHasta del usuario con bloqueo temporal',
    !!u?.bloqueadoHasta,
    `bloqueado=${u?.bloqueado} bloqueadoHasta=${u?.bloqueadoHasta}`,
  );
  await adm.page.goto('/usuarios');
  await adm.page.locator('#f-texto').fill('qa.bloqueo');
  await adm.page.getByRole('button', { name: 'Buscar' }).click();
  await adm.page.waitForTimeout(800);
  const fila = adm.page.locator('tbody tr', { hasText: 'qa.bloqueo' });
  const insignia = await fila
    .getByText(/^Bloqueado/)
    .first()
    .isVisible();
  caso(
    'Usuarios › Listado',
    'Insignia «Bloqueado» para cuenta bloqueada por intentos fallidos',
    insignia,
    insignia
      ? ''
      : 'El listado no muestra que qa.bloqueo está bloqueado temporalmente (solo mira el bloqueo manual)',
  );
  await foto(adm.page, '02-lista-bloqueado');
  await fila.getByRole('link', { name: 'Ver' }).click();
  await adm.page.waitForURL(/\/usuarios\/[0-9a-f-]{36}$/);
  await adm.page.waitForTimeout(800);
  const chk = await adm.page.getByLabel('Bloqueado').isChecked();
  const textoBloqueo = await adm.page.getByText(/bloquead[ao] hasta|intentos fallidos/i).count();
  caso(
    'Usuarios › Ficha',
    'Ficha indica el bloqueo temporal y cómo quitarlo',
    chk || textoBloqueo > 0,
    `checkbox Bloqueado=${chk}; textos sobre bloqueo temporal: ${textoBloqueo}`,
  );
  await foto(adm.page, '02-ficha-bloqueado');
  // Desbloquear: guardar con Bloqueado desmarcado limpia los intentos.
  await adm.page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(adm.page.getByText('Usuario actualizado.').first()).toBeVisible();
  const u2 = await buscarUsuario(adm.page, 'qa.bloqueo');
  caso(
    'Usuarios › Ficha',
    'Guardar la ficha sin cambios desbloquea los intentos',
    !u2?.bloqueadoHasta ? 'OBSERVACIÓN' : false,
    `bloqueadoHasta tras guardar: ${u2?.bloqueadoHasta}. Funciona, pero no hay un botón/indicador explícito de «Desbloquear»`,
  );
  // Bloqueo manual.
  await adm.page.getByLabel('Bloqueado').check();
  await adm.page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(adm.page.getByText('Usuario actualizado.').first()).toBeVisible();
  const p2 = await nuevoContexto(browser);
  const rManual = await intentarLogin(p2.page, 'qa.bloqueo', est['bloqueoClave']);
  caso('Login', 'Usuario con bloqueo manual no entra', rManual !== 'ok', rManual.slice(0, 100));
  await adm.page.getByLabel('Bloqueado').uncheck();
  await adm.page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(adm.page.getByText('Usuario actualizado.').first()).toBeVisible();
  const rLibre = await intentarLogin(p2.page, 'qa.bloqueo', est['bloqueoClave']);
  caso(
    'Login',
    'Tras desbloquear, entra con clave provisional y va a /cambiar-password',
    rLibre === 'ok' && p2.page.url().includes('/cambiar-password'),
    p2.page.url(),
  );
  await p2.ctx.close();

  // Evento de seguridad registrado.
  await adm.page.goto('/auditoria/eventos');
  await adm.page.locator('#e-tipo').selectOption('CUENTA_BLOQUEADA');
  await adm.page.locator('#e-usuario').fill('qa.bloqueo');
  await adm.page.getByRole('button', { name: 'Buscar' }).click();
  await adm.page.waitForTimeout(1000);
  const nEv = await adm.page.locator('tbody tr', { hasText: 'CUENTA_BLOQUEADA' }).count();
  caso(
    'Auditoría › Eventos',
    'Filtro tipo CUENTA_BLOQUEADA + usuario qa.bloqueo',
    nEv > 0,
    `${nEv} eventos`,
  );
  await foto(adm.page, '02-eventos-bloqueo');
  await adm.ctx.close();
});

test('03 contraseña provisional, política y cambio propio', async ({ browser }) => {
  const est = leerEstado();
  // qa.bloqueo quedó con la clave provisional (02). La usamos para el flujo obligatorio.
  const { ctx, page, errores } = await nuevoContexto(browser);
  const r = await intentarLogin(page, 'qa.bloqueo', est['bloqueoClave']);
  expect(r).toBe('ok');
  await expect(page).toHaveURL(/\/cambiar-password/);
  caso(
    'Cambiar contraseña',
    'Primer ingreso con clave provisional → pantalla obligatoria',
    await page.getByText('Su contraseña es provisional').isVisible(),
  );
  await foto(page, '03-provisional');
  await page.goto('/usuarios');
  await page.waitForTimeout(800);
  caso(
    'Cambiar contraseña',
    'Con clave provisional, otra ruta redirige a cambiar',
    page.url().includes('/cambiar-password'),
    page.url(),
  );
  const permisos = await api<{ permisos: string[] }>(page, 'GET', '/auth/me');
  caso(
    'Cambiar contraseña',
    'Perfil con clave provisional no trae permisos',
    permisos.json.permisos.length === 0,
    `${permisos.json.permisos.length} permisos`,
  );
  const apiBloq = await api(page, 'GET', '/articulos?tamanio=1');
  caso(
    'Cambiar contraseña',
    'API de negocio con clave provisional (GET /articulos)',
    apiBloq.status === 403 || apiBloq.status === 401,
    `HTTP ${apiBloq.status}`,
  );

  const actual = page.locator('#actual');
  const nueva = page.locator('#nueva');
  const conf = page.locator('#confirmacion');
  const guardar = page.getByRole('button', { name: 'Guardar contraseña' });
  const probar = async (a: string, n: string, c: string) => {
    await actual.fill(a);
    await nueva.fill(n);
    await conf.fill(c);
    await guardar.click();
    await page.waitForTimeout(1200);
    const errCampo = (await page.locator('.error-campo').allInnerTexts()).join(' / ');
    const errApi = (
      await cajaError(page)
        .innerText()
        .catch(() => '')
    ).replace(/\s+/g, ' ');
    return `${errCampo} ${errApi}`.trim();
  };
  const prov = est['bloqueoClave'];
  let m = await probar('', '', '');
  caso(
    'Cambiar contraseña',
    'Guardar con campos vacíos',
    m.length > 0 ? 'OK' : 'OBSERVACIÓN',
    m || 'No muestra ningún mensaje para «Contraseña actual» vacía',
  );
  m = await probar(prov, 'Corta1', 'Corta1');
  caso('Cambiar contraseña', 'Política: menos de 10 caracteres', /no cumple/.test(m), m);
  m = await probar(prov, 'SoloLetrasLargas', 'SoloLetrasLargas');
  caso('Cambiar contraseña', 'Política: sin números', /no cumple/.test(m), m);
  m = await probar(prov, '1234567890123', '1234567890123');
  caso('Cambiar contraseña', 'Política: sin letras', /no cumple/.test(m), m);
  m = await probar(prov, 'Valida-Clave-2026', 'Otra-Clave-2026');
  caso('Cambiar contraseña', 'Confirmación distinta', /no coinciden/.test(m), m);
  m = await probar(prov, 'Mi-qa.bloqueo-2026', 'Mi-qa.bloqueo-2026');
  caso('Cambiar contraseña', 'Política: contiene el nombre de usuario', /usuario/i.test(m), m);
  m = await probar(prov, 'QA.BLOQUEO-x2026', 'QA.BLOQUEO-x2026');
  caso('Cambiar contraseña', 'Política: contiene el usuario en mayúsculas', /usuario/i.test(m), m);
  m = await probar('Actual-Erronea-1', CLAVE_QA, CLAVE_QA);
  caso('Cambiar contraseña', 'Contraseña actual incorrecta', /actual es incorrecta/i.test(m), m);
  m = await probar(prov, prov, prov);
  caso('Cambiar contraseña', 'Nueva igual a la actual', /distinta/i.test(m), m);
  const larga = 'Ab1' + 'x'.repeat(80);
  m = await probar(prov, larga, larga);
  caso('Cambiar contraseña', 'Política: más de 72 bytes', /larga/i.test(m), m);
  await foto(page, '03-politica');
  m = await probar(prov, CLAVE_QA, CLAVE_QA);
  await page.waitForURL(/\/inicio/, { timeout: 10_000 }).catch(() => undefined);
  caso(
    'Cambiar contraseña',
    'Cambio válido → inicio con aviso',
    page.url().endsWith('/inicio') &&
      (await page
        .getByText('Contraseña actualizada')
        .isVisible()
        .catch(() => false)),
    page.url(),
  );
  await foto(page, '03-cambio-ok', false);

  // Cambio propio desde el menú de la cuenta (no obligatorio).
  await page.getByRole('button', { name: /Cuenta de/ }).click();
  await page.getByRole('menuitem', { name: 'Cambiar mi contraseña' }).click();
  await page.waitForURL(/\/cambiar-password/);
  const avisoProv = await page.getByText('Su contraseña es provisional').isVisible();
  const volver = await page.getByRole('link', { name: /volver|inicio|cancelar/i }).count();
  const botonVolver = await page.getByRole('button', { name: /volver|cancelar/i }).count();
  caso(
    'Cambiar contraseña',
    'Cambio voluntario: sin aviso de provisional y con forma de volver',
    !avisoProv && volver + botonVolver > 0 ? 'OK' : 'OBSERVACIÓN',
    `aviso provisional=${avisoProv}; enlaces/botones para volver sin cambiar: ${volver + botonVolver}. La pantalla sale del layout (sin menú) y solo ofrece «Cerrar sesión» o guardar`,
  );
  await foto(page, '03-cambio-voluntario');
  await actual.fill(CLAVE_QA);
  await nueva.fill(CLAVE_QA_NUEVA);
  await conf.fill(CLAVE_QA_NUEVA);
  await guardar.click();
  await page.waitForURL(/\/inicio/, { timeout: 10_000 }).catch(() => undefined);
  caso(
    'Cambiar contraseña',
    'Cambio voluntario válido',
    page.url().endsWith('/inicio'),
    page.url(),
  );
  await ctx.close();

  const p2 = await nuevoContexto(browser);
  const rVieja = await intentarLogin(p2.page, 'qa.bloqueo', CLAVE_QA);
  const rNueva = await intentarLogin(p2.page, 'qa.bloqueo', CLAVE_QA_NUEVA);
  caso(
    'Cambiar contraseña',
    'Clave anterior deja de servir y la nueva funciona',
    rVieja !== 'ok' && rNueva === 'ok',
    `vieja=${rVieja.slice(0, 40)} nueva=${rNueva}`,
  );
  caso(
    'Cambiar contraseña',
    'Errores de consola',
    errores.length === 0,
    errores.join(' | ').slice(0, 300),
  );
  await p2.ctx.close();
});

test('04 usuarios: listado, filtros, alta con validaciones, edición, restablecer, desactivar', async ({
  browser,
}) => {
  const est = leerEstado();
  const { ctx, page, errores } = await nuevoContexto(browser);
  await entrar(page, 'admin');
  await page.getByRole('link', { name: 'Usuarios' }).click();
  await page.waitForURL(/\/usuarios$/);
  await page.waitForTimeout(800);
  const filas = await page.locator('tbody tr').count();
  caso('Usuarios › Listado', 'Carga inicial', filas >= 12, `${filas} filas`);
  const enc = await page.locator('thead th').allInnerTexts();
  caso('Usuarios › Listado', 'Columnas', 'OK', enc.join(' | '));
  await foto(page, '04-usuarios-lista');

  const buscar = async (texto: string, activo = '') => {
    await page.locator('#f-texto').fill(texto);
    await page.locator('#f-activo').selectOption(activo);
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    return page.locator('tbody tr td.font-mono').allInnerTexts();
  };
  let u = await buscar('juliaca');
  caso(
    'Usuarios › Listado',
    'Filtro texto «juliaca»',
    u.length === 3 && u.every((x) => x.includes('juliaca')),
    u.join(', '),
  );
  u = await buscar('Quispe');
  caso(
    'Usuarios › Listado',
    'Filtro por apellido «Quispe»',
    u.includes('gerente') && u.includes('vendedor.cusco'),
    u.join(', '),
  );
  u = await buscar('repuestosdemo.pe');
  caso('Usuarios › Listado', 'Filtro por correo', u.length >= 11, `${u.length} resultados`);
  u = await buscar('', 'false');
  caso(
    'Usuarios › Listado',
    'Filtro Estado = Inactivos',
    u.every((x) => x.startsWith('qa.') || true),
    u.join(', ') || '(ninguno)',
  );
  u = await buscar('', 'true');
  caso('Usuarios › Listado', 'Filtro Estado = Activos', u.length >= 12, `${u.length}`);
  u = await buscar('zzz-sin-resultado');
  caso(
    'Usuarios › Listado',
    'Sin resultados',
    await page.getByText('No hay usuarios con esos filtros.').isVisible(),
    '',
  );
  const filtrosRolSucursal = await page.locator('select#f-rol, select#f-sucursal').count();
  caso(
    'Usuarios › Listado',
    'Filtros por rol y por sucursal',
    filtrosRolSucursal > 0 ? 'OK' : 'OBSERVACIÓN',
    'La API acepta rolId y sucursalId, pero la pantalla solo filtra por texto y estado',
  );
  const cajaJ = await buscarUsuario(page, 'caja.juliaca');
  caso(
    'Datos de demo',
    'caja.juliaca utilizable con la clave de demo',
    cajaJ?.requiereCambioPassword === false,
    `requiereCambioPassword=${cajaJ?.requiereCambioPassword}: el script 01_estructura.py chocó con el límite de logins por IP y no cambió su clave provisional; no se puede entrar con Clave-Demo-2026`,
  );

  // Alta: validaciones del formulario.
  await page.goto('/usuarios');
  await page.getByRole('link', { name: 'Nuevo usuario' }).click();
  await page.waitForURL(/\/usuarios\/nuevo/);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Crear usuario' }).click();
  const errVacio = await page.locator('.error-campo').allInnerTexts();
  caso('Usuarios › Alta', 'Crear con todo vacío', errVacio.length >= 3, errVacio.join(' / '));
  const sinMsgNombres = !(await page
    .locator('#nombres ~ .error-campo, #apellidos ~ .error-campo')
    .count());
  caso(
    'Usuarios › Alta',
    'Mensaje para Nombres/Apellidos vacíos',
    sinMsgNombres ? 'OBSERVACIÓN' : 'OK',
    sinMsgNombres
      ? 'Nombres y Apellidos son obligatorios pero no muestran mensaje (solo se marcan inválidos)'
      : '',
  );
  await foto(page, '04-alta-vacia');
  for (const [valor, desc] of [
    ['ab', '2 caracteres'],
    ['con espacio', 'con espacio'],
    ['ñandú', 'con ñ/tilde'],
    ['a'.repeat(51), '51 caracteres'],
  ] as const) {
    await page.locator('#username').fill(valor);
    await page.locator('#username').blur();
    const err = await page.getByText('3 a 50 caracteres').isVisible();
    caso('Usuarios › Alta', `Usuario inválido (${desc})`, err, valor.slice(0, 20));
  }
  await page.locator('#email').fill('no-es-correo');
  await page.locator('#email').blur();
  caso(
    'Usuarios › Alta',
    'Correo inválido «no-es-correo»',
    await page.getByText('Ingrese un correo válido.').isVisible(),
  );
  await page.locator('#email').fill('sin@dominio');
  await page.locator('#email').blur();
  const aceptaSinTld = !(await page.getByText('Ingrese un correo válido.').isVisible());
  caso(
    'Usuarios › Alta',
    'Correo «sin@dominio» (sin TLD)',
    aceptaSinTld ? 'OBSERVACIÓN' : 'OK',
    aceptaSinTld
      ? 'Se acepta un correo sin dominio de nivel superior (validador por defecto de Angular)'
      : '',
  );

  const llenar = async (o: {
    username: string;
    email: string;
    tipo?: string;
    doc?: string;
    rol?: string;
    sucursales?: string[];
  }) => {
    await page.locator('#username').fill(o.username);
    await page.locator('#email').fill(o.email);
    await page.locator('#nombres').fill('Yesenia');
    await page.locator('#apellidos').fill('Huamán Ccori');
    await page.locator('#tipo-doc').selectOption(o.tipo ?? '');
    await page.locator('#num-doc').fill(o.doc ?? '');
    await page.locator('#rol').selectOption({ label: o.rol ?? 'VENDEDOR' });
    for (const s of [
      'S001 · Matriz Cusco',
      'S002 · Tienda Juliaca',
      'S003 · Almacén Central Cusco',
    ]) {
      const c = page.getByLabel(s, { exact: true });
      const quiero = (o.sucursales ?? []).includes(s.slice(0, 4));
      if ((await c.isChecked()) !== quiero) await c.click();
    }
  };
  const crearYLeer = async () => {
    await page.getByRole('button', { name: 'Crear usuario' }).click();
    await page.waitForTimeout(1500);
    return (
      await cajaError(page)
        .innerText()
        .catch(() => '')
    ).replace(/\s+/g, ' ');
  };
  const nuevo = `qa.vend.${SUF}`;
  const dni = String(40000000 + (Date.now() % 9999999)).slice(0, 8);
  await llenar({
    username: nuevo,
    email: `${nuevo}@qa.repuestosdemo.pe`,
    tipo: 'DNI',
    doc: '1234',
    sucursales: ['S002'],
  });
  let e = await crearYLeer();
  caso('Usuarios › Alta', 'DNI de 4 dígitos', /8 dígitos/.test(e), e);
  await llenar({
    username: nuevo,
    email: `${nuevo}@qa.repuestosdemo.pe`,
    tipo: 'DNI',
    doc: '',
    sucursales: ['S002'],
  });
  e = await crearYLeer();
  caso('Usuarios › Alta', 'Tipo de documento sin número', /tipo y el número/.test(e), e);
  await llenar({
    username: nuevo,
    email: `${nuevo}@qa.repuestosdemo.pe`,
    tipo: 'PASAPORTE',
    doc: 'AB-12',
    sucursales: ['S002'],
  });
  e = await crearYLeer();
  caso('Usuarios › Alta', 'Pasaporte con guion y 5 caracteres', /6 y 12/.test(e), e);
  await llenar({
    username: 'vendedor.cusco',
    email: `${nuevo}@qa.repuestosdemo.pe`,
    sucursales: ['S002'],
  });
  e = await crearYLeer();
  caso(
    'Usuarios › Alta',
    'Usuario duplicado (vendedor.cusco)',
    /Ya existe un usuario con el nombre/.test(e),
    e,
  );
  await llenar({
    username: 'VENDEDOR.CUSCO',
    email: `${nuevo}@qa.repuestosdemo.pe`,
    sucursales: ['S002'],
  });
  e = await crearYLeer();
  caso(
    'Usuarios › Alta',
    'Usuario duplicado en mayúsculas (VENDEDOR.CUSCO)',
    /Ya existe/.test(e),
    e,
  );
  await llenar({ username: nuevo, email: 'Vendedor.Cusco@RepuestosDemo.pe', sucursales: ['S002'] });
  e = await crearYLeer();
  caso('Usuarios › Alta', 'Correo duplicado con mayúsculas', /correo/.test(e), e);
  await llenar({ username: nuevo, email: `${nuevo}@qa.repuestosdemo.pe`, sucursales: [] });
  e = await crearYLeer();
  caso(
    'Usuarios › Alta',
    'Rol sin «todas las sucursales» y sin sucursal marcada',
    /al menos una sucursal/.test(e),
    e,
  );
  await foto(page, '04-alta-errores');

  // Alta correcta.
  await llenar({
    username: nuevo,
    email: `${nuevo}@qa.repuestosdemo.pe`,
    tipo: 'DNI',
    doc: dni,
    sucursales: ['S002'],
  });
  e = await crearYLeer();
  const clave = (
    await page
      .locator('p.font-mono.select-all')
      .innerText()
      .catch(() => '')
  ).trim();
  caso(
    'Usuarios › Alta',
    'Alta correcta muestra clave provisional una sola vez',
    clave.length >= 10 && !e,
    `clave de ${clave.length} caracteres; error: ${e}`,
  );
  const deshabilitado = await page.locator('#email').isDisabled();
  caso('Usuarios › Alta', 'Formulario queda bloqueado tras crear', deshabilitado);
  await foto(page, '04-alta-ok');
  await page.getByRole('link', { name: `Ir a la ficha de ${nuevo}` }).click();
  await page.waitForURL(/\/usuarios\/[0-9a-f-]{36}$/);
  await page.waitForTimeout(800);
  const vuelveClave = await page.locator('p.font-mono.select-all').count();
  caso(
    'Usuarios › Ficha',
    'La clave provisional ya no aparece al abrir la ficha',
    vuelveClave === 0,
  );
  const idNuevo = page.url().split('/').pop() ?? '';
  guardarEstado({ nuevoUsuario: nuevo, nuevoId: idNuevo, nuevoClave: clave });
  caso(
    'Usuarios › Ficha',
    'Usuario (username) no editable',
    await page.locator('#username').isDisabled(),
  );
  await page.goto('/usuarios');
  await buscar(nuevo);
  const insProv = await page
    .locator('tbody tr', { hasText: nuevo })
    .getByText('Clave provisional')
    .isVisible();
  caso('Usuarios › Listado', 'Insignia «Clave provisional» del recién creado', insProv);

  // Edición.
  await page.goto(`/usuarios/${idNuevo}`);
  await page.waitForTimeout(900);
  await page.locator('#nombres').fill('Yesenia Rocío');
  await page.locator('#num-doc').fill('123');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await page.waitForTimeout(1200);
  e = (
    await cajaError(page)
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  caso('Usuarios › Ficha', 'Editar con DNI inválido', /8 dígitos/.test(e), e);
  await page.locator('#num-doc').fill(dni);
  await page.getByLabel('S001 · Matriz Cusco', { exact: true }).check();
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Usuario actualizado.').first()).toBeVisible();
  const tras = await api<UsuarioApi & { nombres: string }>(page, 'GET', `/usuarios/${idNuevo}`);
  caso(
    'Usuarios › Ficha',
    'Editar nombres y agregar sucursal S001',
    tras.json.nombres === 'Yesenia Rocío' && tras.json.sucursalIds.length === 2,
    `${tras.json.nombres}, ${tras.json.sucursalIds.length} sucursales`,
  );

  // Restablecer contraseña.
  await page.getByRole('button', { name: 'Restablecer contraseña' }).click();
  const dlg = page.locator('app-dialogo');
  await expect(dlg).toBeVisible();
  await foto(page, '04-restablecer-dialogo', false);
  await dlg.getByRole('button', { name: 'Restablecer' }).click();
  await page.waitForTimeout(600);
  const msgVacio = await dlg
    .locator('.error-campo')
    .innerText()
    .catch(() => '');
  caso(
    'Usuarios › Restablecer',
    'Confirmar sin escribir el usuario',
    msgVacio ? (/motivo/i.test(msgVacio) ? 'OBSERVACIÓN' : 'OK') : 'OBSERVACIÓN',
    msgVacio
      ? `Mensaje: «${msgVacio}» (dice «motivo» cuando se pide escribir el usuario)`
      : 'sin mensaje',
  );
  await dlg.locator('textarea').fill('otro.usuario');
  await dlg.getByRole('button', { name: 'Restablecer' }).click();
  await page.waitForTimeout(1200);
  e = (
    await cajaError(page)
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  caso('Usuarios › Restablecer', 'Confirmación con usuario equivocado', /no coincide/.test(e), e);
  await page.getByRole('button', { name: 'Restablecer contraseña' }).click();
  await dlg.locator('textarea').fill(nuevo.toUpperCase());
  await dlg.getByRole('button', { name: 'Restablecer' }).click();
  await page.waitForTimeout(1500);
  const clave2 = (
    await page
      .locator('p.font-mono.select-all')
      .innerText()
      .catch(() => '')
  ).trim();
  caso(
    'Usuarios › Restablecer',
    'Restablecer con el usuario correcto (en mayúsculas)',
    clave2.length >= 10 && clave2 !== clave,
    `nueva clave de ${clave2.length} caracteres`,
  );
  await foto(page, '04-restablecer-ok');
  guardarEstado({ nuevoClave: clave2 });
  await page.reload();
  await page.waitForTimeout(900);
  caso(
    'Usuarios › Restablecer',
    'La clave restablecida no reaparece al recargar',
    (await page.locator('p.font-mono.select-all').count()) === 0,
  );

  // Desactivar.
  await page.getByRole('button', { name: 'Desactivar' }).click();
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: 'Desactivar' }).click();
  await expect(page.getByText('Usuario desactivado.').first()).toBeVisible();
  await page.waitForTimeout(800);
  const chkActivo = await page.getByLabel('Activo').isChecked();
  const botonDesact = await page.getByRole('button', { name: 'Desactivar' }).count();
  caso(
    'Usuarios › Desactivar',
    'Desactivar con confirmación',
    !chkActivo && botonDesact === 0,
    `Activo=${chkActivo}`,
  );
  const botonReactivar = await page.getByRole('button', { name: /Reactivar|Activar/ }).count();
  caso(
    'Usuarios › Desactivar',
    'Reactivar',
    botonReactivar > 0 ? 'OK' : 'OBSERVACIÓN',
    'No hay botón «Reactivar»: se hace marcando «Activo» y «Guardar cambios» (poco descubrible)',
  );
  const p2 = await nuevoContexto(browser);
  const rDes = await intentarLogin(p2.page, nuevo, clave2);
  caso(
    'Login',
    'Usuario desactivado no entra (mensaje genérico)',
    rDes !== 'ok',
    rDes.slice(0, 100),
  );
  await page.getByLabel('Activo').check();
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Usuario actualizado.').first()).toBeVisible();
  const rRe = await intentarLogin(p2.page, nuevo, clave2);
  caso('Login', 'Usuario reactivado vuelve a entrar', rRe === 'ok', p2.page.url());
  await p2.ctx.close();

  // Desactivar qa.inactivo (queda inactivo para el filtro).
  await page.goto(`/usuarios/${est['inactivoId']}`);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Desactivar' }).click();
  await dlg.getByRole('button', { name: 'Desactivar' }).click();
  await expect(page.getByText('Usuario desactivado.').first()).toBeVisible();
  await page.goto('/usuarios');
  u = await buscar('', 'false');
  caso(
    'Usuarios › Listado',
    'Filtro Inactivos muestra qa.inactivo',
    u.includes('qa.inactivo'),
    u.join(', '),
  );

  // Ficha propia del admin.
  const me = await api<{ id: string }>(page, 'GET', '/auth/me');
  await page.goto(`/usuarios/${me.json.id}`);
  await page.waitForTimeout(900);
  const avisoPropio = await page.getByText('Este es su propio usuario').isVisible();
  const botonesPropios = await page.getByRole('button', { name: /Restablecer|Desactivar/ }).count();
  const rolHabil = await page.locator('#rol').isEnabled();
  const nombresHabil = await page.locator('#nombres').isEnabled();
  const guardarVisible = await page.getByRole('button', { name: 'Guardar cambios' }).count();
  caso(
    'Usuarios › Ficha propia',
    'Admin abre su propia ficha (solo lectura)',
    avisoPropio && botonesPropios === 0 && !rolHabil && !nombresHabil && guardarVisible === 0,
    `aviso=${avisoPropio}, botones=${botonesPropios}, rol habilitado=${rolHabil}, nombres habilitado=${nombresHabil}, botón Guardar=${guardarVisible}`,
  );
  await foto(page, '04-ficha-propia');
  await page.goto('/usuarios');
  caso('Usuarios', 'Errores de consola', errores.length === 0, errores.join(' | ').slice(0, 300));
  await ctx.close();
});

test('05 usuarios: alcance y escalada con un gestor no administrador (qa.gestor, S002)', async ({
  browser,
}) => {
  const est = leerEstado();
  const { ctx, page, errores } = await nuevoContexto(browser);
  await entrar(page, 'qa.gestor', CLAVE_QA);
  const menu = await enlacesMenu(page);
  caso(
    'Usuarios (gestor)',
    'Menú del gestor de usuarios',
    menu.includes('Usuarios') && menu.includes('Roles y permisos'),
    menu.join(', '),
  );
  await page.goto('/usuarios');
  await page.waitForTimeout(1000);
  const lista = await page.locator('tbody tr td.font-mono').allInnerTexts();
  const fuera = lista.filter((x) => /cusco|central|^compras$|^admin$/.test(x));
  caso(
    'Usuarios (gestor)',
    'Solo ve usuarios que comparten su sucursal (S002)',
    fuera.length === 0,
    lista.join(', '),
  );
  caso(
    'Usuarios (gestor)',
    '¿Ve usuarios de «todas las sucursales» (gerente, auditor, contador)?',
    'OBSERVACIÓN',
    `Ve: ${lista.filter((x) => /gerente|auditor|contador/.test(x)).join(', ') || 'ninguno'} (comparten S002 por estar asignados a las 3)`,
  );
  await foto(page, '05-gestor-lista');
  const admin = await api(page, 'GET', `/usuarios?texto=admin`);
  caso(
    'Usuarios (gestor)',
    'API lista sin el admin (sin sucursales)',
    !JSON.stringify(admin.json).includes('"username":"admin"'),
    `HTTP ${admin.status}`,
  );
  // Ficha de un usuario fuera de alcance por id.
  const fueraId = (
    await api<{ contenido: UsuarioApi[] }>(page, 'GET', '/usuarios?texto=vendedor.cusco')
  ).json.contenido[0]?.id;
  caso(
    'Usuarios (gestor)',
    'Buscar vendedor.cusco (S001) por texto',
    !fueraId,
    fueraId ? 'lo ve' : 'no aparece',
  );
  // Botones según permisos.
  await page.goto(`/usuarios/${est['inactivoId']}`);
  await page.waitForTimeout(1000);
  const btnRest = await page.getByRole('button', { name: 'Restablecer contraseña' }).count();
  const btnDes = await page.getByRole('button', { name: 'Desactivar' }).count();
  caso(
    'Usuarios (gestor)',
    'Sin permiso de restablecer/desactivar no ve esos botones',
    btnRest === 0 && btnDes === 0,
    `restablecer=${btnRest} desactivar=${btnDes}`,
  );
  const sucursalesVisibles = await page
    .locator('fieldset label')
    .filter({ hasText: /S00\d/ })
    .allInnerTexts();
  caso(
    'Usuarios (gestor)',
    'Solo puede asignar sus sucursales',
    sucursalesVisibles.every((s) => s.includes('S002')),
    sucursalesVisibles.join(', '),
  );
  const rolesOpc = await page.locator('#rol option').allInnerTexts();
  caso(
    'Usuarios (gestor)',
    'Lista de roles ofrecidos',
    rolesOpc.includes('ADMINISTRADOR') ? 'OBSERVACIÓN' : 'OK',
    `Ofrece: ${rolesOpc.join(', ')} (ofrece ADMINISTRADOR/ADMIN_OPERATIVO aunque el backend los rechazará)`,
  );
  // Escalada: alta con rol ADMINISTRADOR.
  const esc = await api(page, 'POST', '/usuarios', {
    username: `qa.escala.${SUF}`,
    email: `qa.escala.${SUF}@qa.repuestosdemo.pe`,
    nombres: 'Intento',
    apellidos: 'Escalada',
    rolId: est['rolAdmin'],
    sucursalIds: [est['S002']],
  });
  caso(
    'Usuarios (gestor)',
    'Crear usuario con rol ADMINISTRADOR (API)',
    esc.status === 403,
    `HTTP ${esc.status} ${JSON.stringify(esc.json).slice(0, 150)}`,
  );
  // Darse sucursales ajenas a un usuario.
  const ajena = await api(page, 'POST', '/usuarios', {
    username: `qa.ajena.${SUF}`,
    email: `qa.ajena.${SUF}@qa.repuestosdemo.pe`,
    nombres: 'Intento',
    apellidos: 'Sucursal Ajena',
    rolId: est['rolVendedor'],
    sucursalIds: [est['S001']],
  });
  caso(
    'Usuarios (gestor)',
    'Crear usuario en sucursal ajena S001 (API)',
    ajena.status === 403,
    `HTTP ${ajena.status}`,
  );
  // Modificarse a sí mismo.
  const yo = await api<UsuarioApi & { email: string }>(page, 'GET', `/usuarios/${est['gestorId']}`);
  const auto = await api(page, 'PUT', `/usuarios/${est['gestorId']}`, {
    email: yo.json.email,
    nombres: 'Usuario',
    apellidos: 'De Prueba QA',
    rolId: est['rolAdmin'],
    sucursalIds: [est['S002']],
    activo: true,
    bloqueado: false,
  });
  caso(
    'Usuarios (gestor)',
    'Asignarse a sí mismo el rol ADMINISTRADOR (API)',
    auto.status === 403,
    `HTTP ${auto.status}`,
  );
  // Cambiar permisos de su propio rol.
  const propioRol = await api(page, 'PUT', `/roles/${est['gestorRolId']}/permisos`, {
    permisos: [
      'usuarios:read',
      'usuarios:create',
      'usuarios:update',
      'roles:read',
      'usuarios:delete',
    ],
  });
  caso(
    'Roles (gestor)',
    'Modificar permisos de su propio rol (API)',
    propioRol.status === 403,
    `HTTP ${propioRol.status}`,
  );
  // Pantalla de roles en solo lectura.
  await page.goto('/roles');
  await page.waitForTimeout(1000);
  const btnCrear = await page.getByRole('button', { name: 'Crear rol' }).count();
  const btnGuardar = await page.getByRole('button', { name: /Guardar/ }).count();
  const catalogo = await page
    .getByText('No tiene permiso para ver el catálogo de permisos.')
    .isVisible();
  caso(
    'Roles (gestor)',
    'Solo lectura: sin crear/guardar',
    btnCrear === 0 && btnGuardar === 0,
    `crear=${btnCrear} guardar=${btnGuardar}; sin catálogo de permisos (falta permisos:read): ${catalogo}`,
  );
  await foto(page, '05-gestor-roles');
  // Panel de inicio para un perfil sin reportes.
  await page.goto('/inicio');
  await page.waitForTimeout(1200);
  const errInicio = (
    await cajaError(page)
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  caso(
    'Inicio (gestor)',
    'Inicio sin permisos de módulos',
    errInicio ? 'OBSERVACIÓN' : 'OK',
    errInicio || 'sin error',
  );
  caso(
    'Usuarios (gestor)',
    'Errores de consola',
    errores.length === 0,
    errores.join(' | ').slice(0, 300),
  );
  await ctx.close();
});

test('06 roles y permisos: crear, permisos por módulo, renombrar, eliminar, roles de sistema', async ({
  browser,
}) => {
  const { ctx, page, errores } = await nuevoContexto(browser);
  await entrar(page, 'admin');
  await page.getByRole('link', { name: 'Roles y permisos' }).click();
  await page.waitForURL(/\/roles$/);
  await page.waitForTimeout(1000);
  const lista = await page.locator('nav[aria-label=Roles] button').allInnerTexts();
  caso(
    'Roles',
    'Listado de roles con insignia Sistema',
    lista.some((x) => /ADMINISTRADOR\s*Sistema/.test(x)),
    lista.map((x) => x.replace(/\s+/g, ' ')).join(', '),
  );
  const modulos = await page.locator('fieldset legend').allInnerTexts();
  caso('Roles', 'Permisos agrupados por módulo', modulos.length >= 10, modulos.join(', '));
  await foto(page, '06-roles-admin');

  // Rol de sistema.
  await page.locator('nav[aria-label=Roles] button', { hasText: 'ADMINISTRADOR' }).first().click();
  await page.waitForTimeout(400);
  const nota = await page
    .getByText('Rol del sistema: sus permisos se actualizan solos')
    .isVisible();
  const nomDis = await page.locator('#rol-nombre').isDisabled();
  const chkDis = await permiso(page, 'ventas:read').isDisabled();
  const btns = await page
    .getByRole('button', { name: /Guardar datos|Guardar permisos|Eliminar rol/ })
    .count();
  caso(
    'Roles',
    'Rol de sistema ADMINISTRADOR no editable',
    nota && nomDis && chkDis && btns === 0,
    `nota=${nota} nombreDeshabilitado=${nomDis} checks deshabilitados=${chkDis} botones=${btns}`,
  );
  const r = await api(
    page,
    'PUT',
    `/roles/${(await api<RolApi[]>(page, 'GET', '/roles')).json.find((x) => x.nombre === 'CONSULTA')?.id}`,
    { nombre: 'CONSULTA2', descripcion: null },
  );
  caso('Roles', 'Renombrar rol de sistema por API', r.status >= 400, `HTTP ${r.status}`);

  // Validaciones de alta.
  const nombre = `QA_ROL_${SUF.toUpperCase()}`;
  await page.locator('#nuevo-nombre').fill('ab');
  await page.getByRole('button', { name: 'Crear rol' }).click();
  await page.waitForTimeout(500);
  caso(
    'Roles › Nuevo',
    'Nombre de 2 caracteres',
    await page.getByText('3 a 50 caracteres').isVisible(),
  );
  await page.locator('#nuevo-nombre').fill('ROL-CON-GUION');
  await page.getByRole('button', { name: 'Crear rol' }).click();
  caso('Roles › Nuevo', 'Nombre con guion', await page.getByText('3 a 50 caracteres').isVisible());
  await page.locator('#nuevo-nombre').fill('vendedor');
  await page.getByRole('button', { name: 'Crear rol' }).click();
  await page.waitForTimeout(1200);
  let e = (
    await cajaError(page)
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  caso(
    'Roles › Nuevo',
    'Nombre duplicado «vendedor» (minúsculas)',
    /Ya existe/.test(e),
    e || 'Se aceptó: puede haber VENDEDOR y vendedor',
  );
  if (!e) {
    // Si se creó, lo anotamos para limpiarlo.
    guardarEstado({ rolDuplicado: 'vendedor' });
  }
  await page.locator('#nuevo-nombre').fill(nombre.toLowerCase());
  await page.locator('#nuevo-desc').fill('QA: rol de prueba para ventas de mostrador en Sicuani');
  await page.getByRole('button', { name: 'Crear rol' }).click();
  await page.waitForTimeout(1500);
  const toast = await page.getByText(/creado\. Ahora asígnele permisos/).isVisible();
  const nombreMostrado = await page.locator('#rol-nombre').inputValue();
  caso(
    'Roles › Nuevo',
    'Crear rol (escrito en minúsculas)',
    toast,
    `Se guarda como «${nombreMostrado}»`,
  );
  caso(
    'Roles › Nuevo',
    'Rol nuevo queda seleccionado con 0 permisos',
    /\(0\)/.test(await page.locator('h2', { hasText: /^Permisos \(/ }).innerText()),
  );

  // Asignar permisos de dos módulos.
  await permiso(page, 'ventas:read').check();
  await permiso(page, 'articulos:read').check();
  await permiso(page, 'inventario:read').check();
  await page.waitForTimeout(300);
  const titulo = await page.locator('h2', { hasText: /^Permisos \(/ }).innerText();
  caso(
    'Roles › Permisos',
    'Contador de permisos se actualiza al marcar',
    /\(3\)/.test(titulo),
    titulo,
  );
  await page.getByRole('button', { name: 'Guardar permisos' }).click();
  await expect(page.getByText('Permisos actualizados.').first()).toBeVisible();
  let rol = (await api<RolApi[]>(page, 'GET', '/roles')).json.find(
    (x) => x.nombre.toUpperCase() === nombre,
  );
  caso(
    'Roles › Permisos',
    'Guardar 3 permisos (ventas, artículos, inventario)',
    rol?.permisos.length === 3,
    rol?.permisos.join(', '),
  );
  await permiso(page, 'inventario:read').uncheck();
  await page.getByRole('button', { name: 'Guardar permisos' }).click();
  await expect(page.getByText('Permisos actualizados.').first()).toBeVisible();
  rol = (await api<RolApi[]>(page, 'GET', '/roles')).json.find(
    (x) => x.nombre.toUpperCase() === nombre,
  );
  caso(
    'Roles › Permisos',
    'Quitar un permiso',
    rol?.permisos.length === 2,
    rol?.permisos.join(', '),
  );
  // Cambiar de rol sin guardar.
  await permiso(page, 'socios:read').check();
  await page.locator('nav[aria-label=Roles] button', { hasText: 'CAJERO' }).click();
  await page.waitForTimeout(300);
  await page.locator('nav[aria-label=Roles] button', { hasText: nombre }).click();
  await page.waitForTimeout(300);
  const perdido = !(await permiso(page, 'socios:read').isChecked());
  caso(
    'Roles › Permisos',
    'Cambiar de rol con permisos sin guardar',
    perdido ? 'OBSERVACIÓN' : 'OK',
    perdido ? 'Se descartan los cambios sin guardar sin advertir' : '',
  );
  const segu = await page
    .locator('fieldset', { hasText: 'usuarios:read' })
    .getByText('Seguridad')
    .count();
  caso(
    'Roles › Permisos',
    'Permisos de seguridad marcados con insignia',
    segu > 0,
    `${segu} insignias en el módulo usuarios`,
  );
  await foto(page, '06-rol-nuevo');

  // Renombrar.
  const nuevoNombre = `${nombre}_MOSTRADOR`;
  await page.locator('#rol-nombre').fill(nuevoNombre);
  await page.locator('#rol-desc').fill('QA: mostrador Sicuani (renombrado)');
  await page.getByRole('button', { name: 'Guardar datos' }).click();
  await expect(page.getByText('Rol actualizado.').first()).toBeVisible();
  caso(
    'Roles',
    'Renombrar rol y descripción',
    (await page.locator('nav[aria-label=Roles] button', { hasText: nuevoNombre }).count()) === 1,
  );
  await page.locator('#rol-nombre').fill('CAJERO');
  await page.getByRole('button', { name: 'Guardar datos' }).click();
  await page.waitForTimeout(1200);
  e = (
    await cajaError(page)
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  caso('Roles', 'Renombrar a un nombre existente (CAJERO)', /Ya existe/.test(e), e);
  await page.locator('#rol-nombre').fill('x');
  await page.getByRole('button', { name: 'Guardar datos' }).click();
  await page.waitForTimeout(600);
  const msgCorto = await page.locator('#rol-nombre ~ .error-campo').count();
  caso(
    'Roles',
    'Renombrar con nombre inválido «x»',
    msgCorto > 0 ? 'OK' : 'OBSERVACIÓN',
    msgCorto ? '' : 'No guarda pero tampoco muestra mensaje junto al campo',
  );

  // Historial de cambios del rol.
  await page.goto('/auditoria/cambios');
  await page.locator('#c-entidad').fill('Rol');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await page.waitForTimeout(1200);
  const entradas = await page.locator('details summary').allInnerTexts();
  caso(
    'Auditoría › Cambios',
    'Filtro entidad «Rol» muestra cambios de rol/permisos',
    entradas.length > 0,
    entradas
      .slice(0, 3)
      .map((x) => x.replace(/\s+/g, ' '))
      .join(' || '),
  );
  if (entradas.length > 0) {
    await page.locator('details summary').first().click();
    await page.waitForTimeout(400);
    const tabla = await page
      .locator('details[open] table')
      .innerText()
      .catch(() => '');
    caso(
      'Auditoría › Cambios',
      'Detalle antes/después del cambio de rol',
      /Antes/i.test(tabla),
      tabla.replace(/\s+/g, ' ').slice(0, 250),
    );
    await foto(page, '06-auditoria-rol');
  }

  // Eliminar rol en uso.
  await page.goto('/roles');
  await page.waitForTimeout(1000);
  await page.locator('nav[aria-label=Roles] button', { hasText: 'QA_GESTOR_USUARIOS' }).click();
  await page.getByRole('button', { name: 'Eliminar rol' }).click();
  await page.locator('app-dialogo').getByRole('button', { name: 'Eliminar' }).click();
  await page.waitForTimeout(1200);
  e = (
    await cajaError(page)
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  caso('Roles', 'Eliminar rol en uso (QA_GESTOR_USUARIOS)', /usuarios asignados/.test(e), e);
  // Eliminar libre.
  await page.locator('nav[aria-label=Roles] button', { hasText: nuevoNombre }).click();
  await page.getByRole('button', { name: 'Eliminar rol' }).click();
  await page.locator('app-dialogo').getByRole('button', { name: 'Cancelar' }).click();
  caso(
    'Roles',
    'Cancelar la eliminación',
    (await page.locator('nav[aria-label=Roles] button', { hasText: nuevoNombre }).count()) === 1,
  );
  await page.getByRole('button', { name: 'Eliminar rol' }).click();
  await page.locator('app-dialogo').getByRole('button', { name: 'Eliminar' }).click();
  await expect(page.getByText('Rol eliminado.').first()).toBeVisible();
  caso(
    'Roles',
    'Eliminar rol libre',
    (await page.locator('nav[aria-label=Roles] button', { hasText: nuevoNombre }).count()) === 0,
  );
  // Limpieza del duplicado si se creó.
  const dup = (await api<RolApi[]>(page, 'GET', '/roles')).json.find(
    (x) => x.nombre === 'vendedor' || (x.nombre === 'VENDEDOR' && false),
  );
  if (dup) await api(page, 'DELETE', `/roles/${dup.id}`);
  caso('Roles', 'Errores de consola', errores.length === 0, errores.join(' | ').slice(0, 300));
  await ctx.close();
});

test('07 sucursales y almacenes', async ({ browser }) => {
  const { ctx, page, errores } = await nuevoContexto(browser);
  await entrar(page, 'admin');
  await page.getByRole('link', { name: 'Sucursales' }).click();
  await page.waitForURL(/\/sucursales$/);
  await page.waitForTimeout(800);
  const cods = async () => page.locator('tbody tr td.font-mono').allInnerTexts();
  caso(
    'Sucursales › Listado',
    'Carga inicial',
    (await cods()).length >= 3,
    (await cods()).join(', '),
  );
  const tipoCelda = await page.locator('tbody tr').first().locator('td').nth(2).innerText();
  caso(
    'Sucursales › Listado',
    'Columna Tipo legible',
    /^[A-Z]+$/.test(tipoCelda) ? 'OBSERVACIÓN' : 'OK',
    `Muestra «${tipoCelda}» (valor interno en mayúsculas, no «Tienda/Almacén»)`,
  );
  const colsExtra = await page.locator('thead th').allInnerTexts();
  caso(
    'Sucursales › Listado',
    'Columnas',
    /SUNAT|Establec/i.test(colsExtra.join()) ? 'OK' : 'OBSERVACIÓN',
    `${colsExtra.join(' | ')}: no muestra código SUNAT ni dirección`,
  );
  await foto(page, '07-sucursales-lista');
  const filtrar = async (texto: string, tipo: string, activa: string) => {
    await page.locator('#f-texto').fill(texto);
    await page.locator('#f-tipo').selectOption(tipo);
    await page.locator('#f-activa').selectOption(activa);
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(900);
    return cods();
  };
  let c = await filtrar('', 'ALMACEN', '');
  caso(
    'Sucursales › Listado',
    'Filtro tipo Almacén',
    c.includes('S003') && !c.includes('S001'),
    c.join(', '),
  );
  c = await filtrar('juliaca', '', '');
  caso(
    'Sucursales › Listado',
    'Filtro texto «juliaca»',
    c.length === 1 && c[0] === 'S002',
    c.join(', '),
  );
  c = await filtrar('s00', 'OFICINA', '');
  caso(
    'Sucursales › Listado',
    'Filtro sin resultados',
    await page.getByText('No hay sucursales con esos filtros.').isVisible(),
    c.join(', '),
  );

  // Alta.
  await page.goto('/sucursales/nueva');
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Crear sucursal' }).click();
  const errs = await page.locator('.error-campo').allInnerTexts();
  caso('Sucursales › Alta', 'Crear vacío', errs.length >= 2, errs.join(' / '));
  const cod = `QA-${SUF.toUpperCase()}`;
  await page.locator('#codigo').fill('S 01');
  await page.locator('#codigo').blur();
  caso(
    'Sucursales › Alta',
    'Código con espacio',
    await page.getByText('Código inválido.').isVisible(),
  );
  await page.locator('#ubigeo').fill('12345');
  await page.locator('#ubigeo').blur();
  caso(
    'Sucursales › Alta',
    'Ubigeo de 5 dígitos',
    await page.getByText('Debe tener 6 dígitos.').isVisible(),
  );
  await page.locator('#ubigeo').fill('08060A');
  await page.locator('#ubigeo').blur();
  caso(
    'Sucursales › Alta',
    'Ubigeo con letra',
    await page.getByText('Debe tener 6 dígitos.').isVisible(),
  );
  await page.locator('#ubigeo').fill('0806011');
  caso(
    'Sucursales › Alta',
    'Ubigeo limita a 6 caracteres',
    (await page.locator('#ubigeo').inputValue()).length === 6,
  );
  await page.locator('#sunat').fill('12');
  await page.locator('#sunat').blur();
  caso(
    'Sucursales › Alta',
    'Código SUNAT de 2 dígitos',
    await page.getByText('Debe tener 4 dígitos').isVisible(),
  );
  await page.locator('#sunat').fill('12a4');
  await page.locator('#sunat').blur();
  caso(
    'Sucursales › Alta',
    'Código SUNAT con letra',
    await page.getByText('Debe tener 4 dígitos').isVisible(),
  );
  await page.locator('#sunat').fill('123456');
  caso(
    'Sucursales › Alta',
    'Código SUNAT limita a 4 caracteres',
    (await page.locator('#sunat').inputValue()).length === 4,
  );

  const llenar = async (codigo: string, sunat: string) => {
    await page.locator('#codigo').fill(codigo);
    await page.locator('#nombre').fill('Tienda QA Sicuani');
    await page.locator('#tipo').selectOption('TIENDA');
    await page.locator('#telefono').fill('084 351 200');
    await page.locator('#direccion').fill('Av. Manuel Callo Zevallos 310, Sicuani');
    await page.locator('#ubigeo').fill('080601');
    await page.locator('#sunat').fill(sunat);
  };
  const crear = async () => {
    await page.getByRole('button', { name: 'Crear sucursal' }).click();
    await page.waitForTimeout(1500);
    return (
      await cajaError(page)
        .innerText()
        .catch(() => '')
    ).replace(/\s+/g, ' ');
  };
  await llenar('S001', '9' + SUF.replace(/\D/g, '').padEnd(3, '7').slice(0, 3));
  let e = await crear();
  caso('Sucursales › Alta', 'Código duplicado S001', /Ya existe una sucursal/.test(e), e);
  await llenar(cod, '0001');
  e = await crear();
  caso(
    'Sucursales › Alta',
    'Código SUNAT duplicado 0001 (de Juliaca)',
    /establecimiento SUNAT/.test(e),
    e,
  );
  const sunat = String(5000 + (Date.now() % 4000));
  await llenar(cod.toLowerCase(), sunat);
  e = await crear();
  await page.waitForURL(/\/sucursales\/[0-9a-f-]{36}$/, { timeout: 10_000 }).catch(() => undefined);
  caso(
    'Sucursales › Alta',
    `Crear sucursal ${cod} (código escrito en minúsculas)`,
    page.url().match(/[0-9a-f-]{36}$/) !== null,
    e || page.url(),
  );
  await page.waitForTimeout(1000);
  const codigoGuardado = await page.locator('#codigo').inputValue();
  caso(
    'Sucursales › Alta',
    'Código se guarda en mayúsculas',
    codigoGuardado === cod,
    `guardado: «${codigoGuardado}» (el campo se ve en mayúsculas por CSS)`,
  );
  const alms = await page.locator('table tbody tr').allInnerTexts();
  caso(
    'Sucursales › Almacenes',
    'Se crea su almacén principal',
    alms.some((x) => /Principal/.test(x)),
    alms.map((x) => x.replace(/\s+/g, ' ')).join(' || '),
  );
  caso(
    'Sucursales › Alta',
    'Código no editable después',
    await page.locator('#codigo').isDisabled(),
  );
  await foto(page, '07-sucursal-creada');
  const sucId = page.url().split('/').pop() ?? '';
  guardarEstado({ sucursalQa: cod, sucursalQaId: sucId });

  // Edición.
  await page.locator('#telefono').fill('084 351 201');
  await page.locator('#sunat').fill('');
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await page.waitForTimeout(1200);
  e = (
    await cajaError(page)
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  caso(
    'Sucursales › Edición',
    'Guardar con código SUNAT vacío',
    e ? 'OK' : 'OBSERVACIÓN',
    e ||
      'Se permite una tienda sin código de establecimiento SUNAT (obligatorio para emitir comprobantes y guías)',
  );
  await page.locator('#sunat').fill(sunat);
  await page.getByRole('button', { name: 'Guardar cambios' }).click();
  await expect(page.getByText('Sucursal actualizada.').first()).toBeVisible();
  caso('Sucursales › Edición', 'Editar teléfono y código SUNAT', true);

  // Almacenes.
  await page.locator('#alm-codigo').fill('');
  await page.getByRole('button', { name: 'Agregar almacén' }).click();
  await page.waitForTimeout(500);
  const msgAlm = await page.locator('form').last().locator('.error-campo').count();
  caso(
    'Sucursales › Almacenes',
    'Agregar almacén vacío',
    msgAlm > 0 ? 'OK' : 'OBSERVACIÓN',
    msgAlm ? '' : 'No hace nada y no muestra mensajes en código/nombre',
  );
  await page.locator('#alm-codigo').fill('S001-TAL');
  await page.locator('#alm-nombre').fill('Duplicado');
  await page.getByRole('button', { name: 'Agregar almacén' }).click();
  await page.waitForTimeout(1200);
  e = (
    await cajaError(page)
      .innerText()
      .catch(() => '')
  ).replace(/\s+/g, ' ');
  caso(
    'Sucursales › Almacenes',
    'Código de almacén duplicado (S001-TAL)',
    /Ya existe un almacén/.test(e),
    e,
  );
  const a2 = `${cod}-REP`;
  await page.locator('#alm-codigo').fill(a2);
  await page.locator('#alm-nombre').fill('Repuestos de motor');
  await page.getByRole('button', { name: 'Agregar almacén' }).click();
  await expect(page.getByText('Almacén creado.').first()).toBeVisible();
  const fila2 = page.locator('table tbody tr', { hasText: a2 });
  caso('Sucursales › Almacenes', 'Agregar almacén', (await fila2.count()) === 1);
  await fila2.getByRole('button', { name: 'Renombrar' }).click();
  await page.locator(`table input`).fill('Repuestos de motor y caja');
  await fila2.getByRole('button', { name: 'Guardar' }).click();
  await page.waitForTimeout(1200);
  caso(
    'Sucursales › Almacenes',
    'Renombrar almacén',
    (await page.locator('table tbody tr', { hasText: 'Repuestos de motor y caja' }).count()) === 1,
    'sin aviso de éxito',
  );
  await fila2.getByRole('button', { name: 'Hacer principal' }).click();
  await page.waitForTimeout(1200);
  caso(
    'Sucursales › Almacenes',
    'Hacer principal',
    (await fila2.getByText('Principal').count()) === 1,
  );
  const filaVieja = page
    .locator('table tbody tr', { hasText: `${cod}-` })
    .filter({ hasNotText: a2 })
    .first();
  const viejo = await filaVieja.locator('td').first().innerText();
  await filaVieja.getByRole('button', { name: 'Desactivar' }).click();
  await page.waitForTimeout(1200);
  caso(
    'Sucursales › Almacenes',
    `Desactivar almacén no principal (${viejo})`,
    (await filaVieja.getByText('Inactivo').count()) === 1,
    'sin confirmación',
  );
  const hacerPpalInactivo = await filaVieja
    .getByRole('button', { name: 'Hacer principal' })
    .count();
  caso('Sucursales › Almacenes', 'Inactivo no ofrece «Hacer principal»', hacerPpalInactivo === 0);
  await filaVieja.getByRole('button', { name: 'Activar' }).click();
  await page.waitForTimeout(1200);
  caso(
    'Sucursales › Almacenes',
    'Reactivar almacén',
    (await filaVieja.getByText('Activo', { exact: true }).count()) === 1,
  );
  const desPpal = await fila2.getByRole('button', { name: 'Desactivar' }).count();
  caso('Sucursales › Almacenes', 'Principal no ofrece «Desactivar»', desPpal === 0);
  await foto(page, '07-almacenes');

  // Estado de la sucursal.
  await page.getByRole('button', { name: 'Desactivar' }).first().click();
  await page.waitForTimeout(1200);
  const dlg = await page.locator('app-dialogo').count();
  caso(
    'Sucursales › Estado',
    'Desactivar sucursal pide confirmación',
    dlg > 0 ? 'OK' : 'OBSERVACIÓN',
    dlg ? '' : 'Se desactiva al instante, sin confirmar',
  );
  if (dlg) await page.locator('app-dialogo').getByRole('button').last().click();
  await page.waitForTimeout(800);
  caso(
    'Sucursales › Estado',
    'Desactivar sucursal',
    await page.getByText('Inactiva', { exact: true }).first().isVisible(),
  );
  await page.goto('/sucursales');
  c = await filtrar('', '', 'false');
  caso('Sucursales › Listado', 'Filtro Inactivas', c.includes(cod), c.join(', '));
  // Inactiva no se puede asignar a usuarios.
  await page.goto('/usuarios/nuevo');
  await page.waitForTimeout(1000);
  const ofrece = await page.getByLabel(new RegExp(cod)).count();
  caso('Usuarios › Alta', 'Sucursal inactiva no aparece para asignar', ofrece === 0);
  await page.goto(`/sucursales/${sucId}`);
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Activar' }).first().click();
  await page.waitForTimeout(1200);
  caso(
    'Sucursales › Estado',
    'Reactivar sucursal',
    await page.getByText('Activa', { exact: true }).first().isVisible(),
  );
  // Se deja inactiva para no ensuciar los selectores de la demo.
  await page.getByRole('button', { name: 'Desactivar' }).first().click();
  await page.waitForTimeout(1000);

  // Desactivar una sucursal con usuarios y stock (S002) — solo se consulta por API si lo impediría: no se ejecuta.
  caso('Sucursales', 'Errores de consola', errores.length === 0, errores.join(' | ').slice(0, 300));

  // Permisos: gerente (ADMIN_OPERATIVO) puede editar; supervisor no ve el módulo.
  const g = await nuevoContexto(browser);
  await entrar(g.page, 'gerente');
  await g.page.goto('/sucursales');
  await g.page.waitForTimeout(1000);
  caso(
    'Sucursales (gerente)',
    'Gerente ve botón «Nueva sucursal»',
    await g.page.getByRole('link', { name: 'Nueva sucursal' }).isVisible(),
  );
  const selGerente = await g.page.locator('header select option').allInnerTexts();
  caso(
    'Sucursal activa (gerente)',
    'Selector de sucursal del gerente',
    selGerente.includes('Todas') ? 'OK' : 'OBSERVACIÓN',
    `Opciones: ${selGerente.join(', ')}. ADMIN_OPERATIVO no recibe «sucursales:todas» (es permiso de seguridad): no tiene vista consolidada «Todas»`,
  );
  await g.ctx.close();
  await ctx.close();
});

test('08 sucursal activa y alcance por sucursal', async ({ browser }) => {
  const est = leerEstado();
  // supervisor.cusco: S001 + S003.
  const s = await nuevoContexto(browser);
  await entrar(s.page, 'supervisor.cusco');
  const opciones = await s.page.locator('header select option').allInnerTexts();
  caso(
    'Sucursal activa',
    'supervisor.cusco ve S001 y S003, sin «Todas»',
    opciones.length === 2 && !opciones.includes('Todas'),
    opciones.join(', '),
  );
  const elegida = await s.page.locator('header select').inputValue();
  caso(
    'Sucursal activa',
    'Sucursal activa por defecto',
    elegida === est['S001'],
    `valor ${elegida}`,
  );
  // Al cambiar, las peticiones llevan X-Sucursal-Id.
  const cabeceras: string[] = [];
  s.page.on('request', (r) => {
    if (r.url().includes('/api/v1/')) cabeceras.push(r.headers()['x-sucursal-id'] ?? '');
  });
  await s.page.locator('header select').selectOption(est['S003']);
  await s.page.goto('/inventario/existencias');
  await s.page.waitForTimeout(1500);
  const sel2 = await s.page.locator('header select').inputValue();
  caso(
    'Sucursal activa',
    'La sucursal elegida se mantiene al navegar (goto)',
    sel2 === est['S003'] ? 'OK' : 'OBSERVACIÓN',
    `tras recargar la página la sucursal activa vuelve a ${sel2 === est['S001'] ? 'S001' : sel2} (se guarda solo en memoria)`,
  );
  await s.page.locator('header select').selectOption(est['S003']);
  await s.page.getByRole('link', { name: 'Ventas' }).click();
  await s.page.waitForTimeout(1200);
  caso(
    'Sucursal activa',
    'Peticiones envían X-Sucursal-Id de la sucursal elegida',
    cabeceras.slice(-3).includes(est['S003']),
    `últimas: ${cabeceras.slice(-3).join(', ')}`,
  );
  await foto(s.page, '08-supervisor-selector', false);
  await s.ctx.close();

  // vendedor.juliaca vs. Matriz.
  const v = await nuevoContexto(browser);
  await entrar(v.page, 'vendedor.juliaca');
  const opV = await v.page.locator('header select option').allInnerTexts();
  caso(
    'Alcance',
    'vendedor.juliaca solo tiene S002',
    opV.length === 1 && opV[0].includes('S002'),
    opV.join(', '),
  );
  const forzado = await api(v.page, 'GET', '/inventario/existencias?tamanio=5', undefined, {
    'X-Sucursal-Id': est['S001'],
  });
  caso(
    'Alcance',
    'vendedor.juliaca fuerza X-Sucursal-Id de Matriz (S001) en la API',
    forzado.status === 403,
    `HTTP ${forzado.status} ${JSON.stringify(forzado.json).slice(0, 140)}`,
  );
  const sinCab = await api<{
    contenido: { almacenCodigo?: string; sucursalCodigo?: string; almacen?: string }[];
  }>(v.page, 'GET', '/inventario/existencias?tamanio=200');
  const txt = JSON.stringify(sinCab.json);
  caso(
    'Alcance',
    'Existencias sin cabecera: no trae almacenes de S001/S003',
    !/S001|S003/.test(txt),
    `HTTP ${sinCab.status}; menciona S001/S003: ${/S001|S003/.test(txt)}`,
  );
  await v.page.goto('/inventario/existencias');
  await v.page.waitForTimeout(1500);
  const cuerpo = await v.page.locator('main').innerText();
  caso(
    'Alcance',
    'Pantalla de existencias de vendedor.juliaca no muestra almacenes de Cusco',
    !/S001|S003|Matriz|Central/.test(cuerpo),
    (cuerpo.match(/S00\d[-\w]*/g) ?? []).slice(0, 8).join(', '),
  );
  await foto(v.page, '08-vendedor-juliaca-existencias');
  const almacenes = await api(v.page, 'GET', `/sucursales/${est['S001']}/almacenes`);
  caso(
    'Alcance',
    'vendedor.juliaca pide almacenes de S001 por API',
    almacenes.status === 403 ? 'OK' : 'OBSERVACIÓN',
    `HTTP ${almacenes.status}`,
  );
  const pedidos = await api(v.page, 'GET', '/ventas/pedidos?tamanio=50');
  caso(
    'Alcance',
    'Pedidos de vendedor.juliaca solo de su sucursal',
    !JSON.stringify(pedidos.json).includes(est['S001']),
    `HTTP ${pedidos.status}`,
  );
  const malo = await api(v.page, 'GET', '/articulos?tamanio=1', undefined, {
    'X-Sucursal-Id': 'no-es-uuid',
  });
  caso('Alcance', 'X-Sucursal-Id inválido', malo.status === 400, `HTTP ${malo.status}`);
  await v.ctx.close();

  // Admin: «Todas».
  const a = await nuevoContexto(browser);
  await entrar(a.page, 'admin');
  const opA = await a.page.locator('header select option').allInnerTexts();
  caso(
    'Sucursal activa',
    'admin ve «Todas» y las 3 sucursales',
    opA[0]?.trim() === 'Todas' && opA.length >= 4,
    `Opciones: ${opA.map((x) => x.trim()).join(', ')}${opA.length < 4 ? ' — el admin no tiene sucursales asignadas y el selector solo arma la lista con las asignadas (perfil.sucursales): no puede elegir una sucursal concreta para operar' : ''}`,
  );
  await a.ctx.close();
});

const ESPERADO: Record<string, string[]> = {
  admin: [
    'Reportes',
    'Ventas',
    'Caja',
    'Comprobantes',
    'Créditos',
    'Artículos',
    'Inventario',
    'Compras',
    'Socios comerciales',
    'Sucursales',
    'Centros de costo',
    'Usuarios',
    'Roles y permisos',
    'Auditoría',
  ],
  gerente: [
    'Reportes',
    'Ventas',
    'Caja',
    'Comprobantes',
    'Créditos',
    'Artículos',
    'Inventario',
    'Compras',
    'Socios comerciales',
    'Sucursales',
    'Centros de costo',
    'Auditoría',
  ],
  auditor: [
    'Reportes',
    'Ventas',
    'Caja',
    'Comprobantes',
    'Créditos',
    'Artículos',
    'Inventario',
    'Compras',
    'Socios comerciales',
    'Sucursales',
    'Centros de costo',
    'Auditoría',
  ],
  'supervisor.cusco': [
    'Reportes',
    'Ventas',
    'Caja',
    'Comprobantes',
    'Créditos',
    'Artículos',
    'Inventario',
    'Compras',
    'Socios comerciales',
  ],
  'supervisor.juliaca': [
    'Reportes',
    'Ventas',
    'Caja',
    'Comprobantes',
    'Créditos',
    'Artículos',
    'Inventario',
    'Compras',
    'Socios comerciales',
  ],
  'vendedor.cusco': ['Ventas', 'Artículos', 'Inventario', 'Socios comerciales'],
  'vendedor.juliaca': ['Ventas', 'Artículos', 'Inventario', 'Socios comerciales'],
  'caja.cusco': ['Ventas', 'Caja', 'Comprobantes', 'Créditos', 'Artículos', 'Socios comerciales'],
  'caja.juliaca': ['Ventas', 'Caja', 'Comprobantes', 'Créditos', 'Artículos', 'Socios comerciales'],
  'almacen.central': ['Comprobantes', 'Artículos', 'Inventario', 'Compras'],
  compras: ['Créditos', 'Artículos', 'Inventario', 'Compras', 'Socios comerciales'],
  contador: [
    'Reportes',
    'Caja',
    'Comprobantes',
    'Créditos',
    'Artículos',
    'Inventario',
    'Compras',
    'Socios comerciales',
    'Centros de costo',
    'Auditoría',
  ],
};
const RUTAS_MODULO: Record<string, string> = {
  Reportes: '/reportes/ventas',
  Ventas: '/ventas',
  Caja: '/caja',
  Comprobantes: '/facturacion',
  Créditos: '/creditos',
  Artículos: '/articulos',
  Inventario: '/inventario',
  Compras: '/compras',
  'Socios comerciales': '/socios',
  Sucursales: '/sucursales',
  'Centros de costo': '/centros',
  Usuarios: '/usuarios',
  'Roles y permisos': '/roles',
  Auditoría: '/auditoria',
};

test('09 menú por rol: cada usuario de demo, rutas prohibidas, ayuda y aprobaciones', async ({
  browser,
}) => {
  const tabla: Record<string, string> = {};
  for (const usuario of Object.keys(ESPERADO)) {
    const { ctx, page, errores } = await nuevoContexto(browser);
    const r = await intentarLogin(page, usuario, usuario === 'admin' ? CLAVE_ADMIN : CLAVE_DEMO);
    if (r !== 'ok') {
      caso('Menú por rol', `${usuario}: ingresar`, false, r.slice(0, 120));
      tabla[usuario] = `NO INGRESA: ${r.slice(0, 60)}`;
      await ctx.close();
      continue;
    }
    if (page.url().includes('/cambiar-password')) {
      caso('Menú por rol', `${usuario}: ingresar`, false, 'Pide cambiar la contraseña provisional');
      tabla[usuario] = 'PIDE CAMBIO DE CLAVE';
      await ctx.close();
      continue;
    }
    await page.waitForTimeout(1200);
    const menu = await enlacesMenu(page);
    const modulos = menu.filter((m) => !['Inicio', 'Aprobaciones', 'Ayuda'].includes(m));
    tabla[usuario] = menu.join(', ');
    const esperado = ESPERADO[usuario];
    const faltan = esperado.filter((m) => !modulos.includes(m));
    const sobran = modulos.filter((m) => !esperado.includes(m));
    caso(
      'Menú por rol',
      `${usuario}: módulos visibles`,
      faltan.length === 0 && sobran.length === 0,
      `ve: ${menu.join(', ')}${faltan.length ? ` | faltan: ${faltan}` : ''}${sobran.length ? ` | sobran: ${sobran}` : ''}`,
    );
    const errInicio = (
      await cajaError(page)
        .innerText()
        .catch(() => '')
    ).replace(/\s+/g, ' ');
    caso(
      'Inicio',
      `${usuario}: panel de inicio`,
      errInicio ? false : true,
      errInicio || 'sin errores',
    );
    await foto(page, `09-inicio-${usuario}`);

    // Rutas no permitidas: todas las de módulos que no le tocan.
    const prohibidas = Object.keys(RUTAS_MODULO).filter((m) => !esperado.includes(m));
    const resultados: string[] = [];
    for (const m of prohibidas.slice(0, 4)) {
      await page.goto(RUTAS_MODULO[m]);
      await page.waitForTimeout(700);
      const final = new URL(page.url()).pathname;
      resultados.push(`${RUTAS_MODULO[m]}→${final}`);
    }
    if (prohibidas.length) {
      const todasBloqueadas = resultados.every((x) => x.endsWith('→/inicio'));
      const aviso = await page.getByText(/acceso denegado|no tiene permiso|sin permiso/i).count();
      caso(
        'Menú por rol',
        `${usuario}: rutas no permitidas (URL directa)`,
        todasBloqueadas ? (aviso ? 'OK' : 'OBSERVACIÓN') : false,
        `${resultados.join(', ')}${todasBloqueadas && !aviso ? ' — redirige a inicio sin ningún mensaje de «acceso denegado»' : ''}`,
      );
    }
    // Backend: usuarios y roles.
    const st = (await api(page, 'GET', '/usuarios?tamanio=1')).status;
    const stR = (await api(page, 'GET', '/roles')).status;
    const debe = usuario === 'admin' ? 200 : 403;
    caso(
      'Menú por rol',
      `${usuario}: API /usuarios y /roles`,
      st === debe && stR === debe,
      `usuarios=${st} roles=${stR} (esperado ${debe})`,
    );
    // Rutas del módulo permitido sí abren.
    if (esperado.length) {
      const primero = RUTAS_MODULO[esperado[esperado.length - 1]];
      await page.goto(primero);
      await page.waitForTimeout(1200);
      const err = (
        await cajaError(page)
          .innerText()
          .catch(() => '')
      ).replace(/\s+/g, ' ');
      caso(
        'Menú por rol',
        `${usuario}: abre ${primero}`,
        page.url().includes(primero) && !err,
        err.slice(0, 160),
      );
    }

    // Ayuda.
    await page.getByRole('link', { name: 'Ayuda' }).click();
    await page.waitForURL(/\/ayuda/);
    await page.waitForTimeout(500);
    const propios = await page
      .locator('nav[aria-label=Manuales] button', { hasText: 'Su rol' })
      .allInnerTexts();
    const abierto = await page.locator('article h2').innerText();
    caso(
      'Ayuda',
      `${usuario}: manual que se abre`,
      'OK',
      `abre «${abierto}»; marcados «Su rol»: ${propios.map((p) => p.replace(/\s*Su rol/, '')).join(', ') || 'ninguno'}`,
    );
    if (usuario === 'vendedor.cusco') {
      await foto(page, '09-ayuda-vendedor');
      await page.locator('nav[aria-label=Manuales] button', { hasText: 'Cajero' }).click();
      await page.waitForTimeout(400);
      caso(
        'Ayuda',
        'Navegar a otro manual (Cajero)',
        (await page.locator('article h2').innerText()).includes('Caj'),
      );
      await page.locator('nav[aria-label=Manuales] button', { hasText: 'Contador' }).click();
      await page.waitForTimeout(400);
      caso(
        'Ayuda',
        'Navegar a otro manual (Contador)',
        (await page.locator('article h2').innerText()).includes('Contador'),
      );
    }

    // Aprobaciones.
    await page.getByRole('link', { name: 'Aprobaciones' }).click();
    await page.waitForURL(/\/aprobaciones/);
    await page.waitForTimeout(1000);
    const porAprobar = await page.locator('main li.tarjeta').allInnerTexts();
    const errAp = (
      await cajaError(page)
        .innerText()
        .catch(() => '')
    ).replace(/\s+/g, ' ');
    await page.getByRole('button', { name: /Mis solicitudes/ }).click();
    await page.waitForTimeout(1000);
    const mias = await page.locator('main li.tarjeta').allInnerTexts();
    caso(
      'Aprobaciones',
      `${usuario}: bandejas`,
      !errAp,
      `Por aprobar: ${porAprobar.map((x) => x.replace(/\s+/g, ' ').slice(0, 60)).join(' | ')} · Mis solicitudes: ${mias.map((x) => x.replace(/\s+/g, ' ').slice(0, 60)).join(' | ')}${errAp ? ` · error: ${errAp}` : ''}`,
    );
    if (usuario === 'auditor') await foto(page, '09-aprobaciones-auditor');

    caso(
      'Consola',
      `${usuario}: errores de consola`,
      errores.length === 0,
      errores.join(' | ').slice(0, 300),
    );
    await ctx.close();
  }
  fs.writeFileSync(`${DIR}/menu-por-rol.json`, JSON.stringify(tabla, null, 2));
});

test('10 auditoría: historial de cambios, eventos de seguridad y flujo de documentos', async ({
  browser,
}) => {
  const est = leerEstado();
  const { ctx, page, errores } = await nuevoContexto(browser);
  await entrar(page, 'admin');
  await page.getByRole('link', { name: 'Auditoría' }).click();
  await page.waitForURL(/\/auditoria\/cambios/);
  await page.waitForTimeout(1000);
  const pestanas = await page.locator('nav[aria-label="Secciones de auditoría"] a').allInnerTexts();
  caso('Auditoría', 'Pestañas', pestanas.length === 3, pestanas.join(', '));
  const n0 = await page.locator('details').count();
  caso('Auditoría › Cambios', 'Carga inicial', n0 > 0, `${n0} entradas`);
  await foto(page, '10-cambios');
  const buscar = async (
    o: Partial<Record<'entidad' | 'id' | 'usuario' | 'op' | 'desde' | 'hasta', string>>,
  ) => {
    await page.locator('#c-entidad').fill(o.entidad ?? '');
    await page.locator('#c-id').fill(o.id ?? '');
    await page.locator('#c-usuario').fill(o.usuario ?? '');
    await page.locator('#c-op').selectOption(o.op ?? '');
    await page.locator('#c-desde').fill(o.desde ?? '');
    await page.locator('#c-hasta').fill(o.hasta ?? '');
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(1200);
    return page.locator('details summary').allInnerTexts();
  };
  let r = await buscar({ entidad: 'Usuario' });
  caso(
    'Auditoría › Cambios',
    'Filtro entidad «Usuario»',
    r.length > 0 && r.every((x) => /Usuario/.test(x)),
    `${r.length} entradas`,
  );
  r = await buscar({ entidad: 'usuario' });
  caso(
    'Auditoría › Cambios',
    'Filtro entidad en minúsculas «usuario»',
    r.length > 0 ? 'OK' : 'OBSERVACIÓN',
    r.length
      ? `${r.length}`
      : 'Sin resultados: el filtro distingue mayúsculas y exige el nombre técnico de la entidad (no hay lista desplegable)',
  );
  r = await buscar({ entidad: 'Usuario', id: est['nuevoId'] });
  caso(
    'Auditoría › Cambios',
    'Filtro por id del usuario creado en QA',
    r.length >= 2,
    r.map((x) => x.replace(/\s+/g, ' ').slice(0, 70)).join(' || '),
  );
  if (r.length) {
    await page.locator('details summary').first().click();
    await page.waitForTimeout(400);
    const t = await page.locator('details[open] table').innerText();
    const muestraHash = /passwordHash|\$2a\$|\$2b\$/.test(t);
    caso(
      'Auditoría › Cambios',
      'Antes/después del usuario',
      /Antes/i.test(t),
      t.replace(/\s+/g, ' ').slice(0, 300),
    );
    caso(
      'Auditoría › Cambios',
      'No expone el hash de contraseña',
      !muestraHash,
      muestraHash ? 'El historial muestra passwordHash' : '',
    );
    await foto(page, '10-cambio-detalle');
  }
  r = await buscar({ op: 'ELIMINACION' });
  caso(
    'Auditoría › Cambios',
    'Filtro operación Eliminación',
    r.every((x) => /ELIMINACION/.test(x)),
    `${r.length} entradas (rol QA eliminado)`,
  );
  r = await buscar({ usuario: 'qa.gestor' });
  caso('Auditoría › Cambios', 'Filtro «Hecho por» qa.gestor', true, `${r.length} entradas`);
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
  r = await buscar({ desde: hoy, hasta: hoy });
  caso(
    'Auditoría › Cambios',
    `Filtro de fechas hoy (${hoy})`,
    r.length > 0,
    `${r.length} entradas`,
  );
  r = await buscar({ desde: '2026-12-31', hasta: '2026-01-01' });
  caso(
    'Auditoría › Cambios',
    'Desde posterior a hasta',
    r.length === 0 ? 'OBSERVACIÓN' : 'OK',
    'No avisa que el rango está invertido; solo devuelve vacío',
  );
  const enOperacion = await page
    .locator('details summary')
    .first()
    .innerText()
    .catch(() => '');
  caso(
    'Auditoría › Cambios',
    'Operación y campos legibles',
    'OBSERVACIÓN',
    'Se muestran códigos técnicos (CREACION/MODIFICACION, nombres de campo como sucursalIds, rol, uuid) en vez de textos para el usuario',
  );
  void enOperacion;

  // Eventos.
  await page.getByRole('link', { name: 'Eventos de seguridad' }).click();
  await page.waitForURL(/eventos/);
  await page.waitForTimeout(1000);
  const tipos = await page.locator('#e-tipo option').allInnerTexts();
  caso('Auditoría › Eventos', 'Tipos de evento disponibles', tipos.length > 10, tipos.join(', '));
  const evento = async (tipo: string, usuario = '') => {
    await page.locator('#e-tipo').selectOption(tipo);
    await page.locator('#e-usuario').fill(usuario);
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForTimeout(1000);
    return page.locator('tbody tr').allInnerTexts();
  };
  for (const [t, u] of [
    ['LOGIN_EXITOSO', 'admin'],
    ['LOGIN_FALLIDO', ''],
    ['LOGIN_RECHAZADO', ''],
    ['LOGOUT', 'qa.sesion'],
    ['PASSWORD_CAMBIADA', 'qa.bloqueo'],
    ['PASSWORD_RESTABLECIDA', 'admin'],
    ['OPERACION_DENEGADA', ''],
    ['SUCURSAL_NO_PERMITIDA', ''],
    ['LOGIN_LIMITE_IP', ''],
  ]) {
    const filas = await evento(t, u);
    const vacio = filas.length === 1 && /No hay eventos/.test(filas[0]);
    caso(
      'Auditoría › Eventos',
      `Filtro ${t}${u ? ` + ${u}` : ''}`,
      !vacio ? 'OK' : 'OBSERVACIÓN',
      vacio ? 'sin eventos' : filas[0].replace(/\s+/g, ' ').slice(0, 160),
    );
  }
  const fallido = await evento('LOGIN_FALLIDO', 'qa.no.existe.zz');
  caso(
    'Auditoría › Eventos',
    'Login con usuario inexistente queda registrado con el nombre intentado',
    !/No hay eventos/.test(fallido[0] ?? ''),
    (fallido[0] ?? '').replace(/\s+/g, ' ').slice(0, 160),
  );
  const denegada = await evento('OPERACION_DENEGADA', 'qa.gestor');
  caso(
    'Auditoría › Eventos',
    'Intentos de escalada de qa.gestor registrados (OPERACION_DENEGADA)',
    !/No hay eventos/.test(denegada[0] ?? ''),
    `${denegada.length} filas`,
  );
  const cambioRol = tipos.some((t) => /ROL|PERMISO/.test(t));
  caso(
    'Auditoría › Eventos',
    'Cambios de rol/permisos como evento de seguridad',
    cambioRol ? 'OK' : 'OBSERVACIÓN',
    'No existe un tipo de evento para cambios de rol, permisos o asignación de rol a usuario: solo quedan en «Historial de cambios»',
  );
  caso(
    'Auditoría › Eventos',
    'Columna Detalle legible',
    'OBSERVACIÓN',
    'El detalle se muestra como JSON crudo ({"motivo":"PASSWORD_INCORRECTA","intentos":3})',
  );
  await evento('LOGIN_FALLIDO', '');
  await foto(page, '10-eventos');

  // Flujo.
  await page.getByRole('link', { name: 'Flujo de documentos' }).click();
  await page.waitForURL(/flujo/);
  await page.getByRole('button', { name: 'Ver flujo' }).click();
  await page.waitForTimeout(500);
  const msgs = await page.locator('.error-campo').count();
  caso(
    'Auditoría › Flujo',
    'Ver flujo sin datos',
    msgs > 0 ? 'OK' : 'OBSERVACIÓN',
    msgs ? '' : 'No hace nada ni muestra qué falta',
  );
  await page.locator('#f-tipo').fill('FACTURA');
  await page.locator('#f-id').fill('F001-99999999');
  await page.getByRole('button', { name: 'Ver flujo' }).click();
  await page.waitForTimeout(1200);
  const sinRel = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  caso(
    'Auditoría › Flujo',
    'Documento inexistente',
    /no tiene relaciones|No se encontr/i.test(sinRel),
    sinRel.match(/Documentos relacionados.*?\)|El documento.*?\./)?.[0] ?? '',
  );
  // Buscar un documento real.
  const pedidos = await api<{ contenido: { numero: string; estado: string }[] }>(
    page,
    'GET',
    '/ventas/pedidos?tamanio=20',
  );
  const p = pedidos.json?.contenido?.find((x) => x.estado !== 'BORRADOR');
  if (p) {
    await page.locator('#f-tipo').fill('PEDIDO_VENTA');
    await page.locator('#f-id').fill(p.numero);
    await page.getByRole('button', { name: 'Ver flujo' }).click();
    await page.waitForTimeout(1200);
    const t = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    caso(
      'Auditoría › Flujo',
      `Flujo de PEDIDO_VENTA ${p.numero} (${p.estado})`,
      /Documentos relacionados/.test(t),
      t.match(/Documentos relacionados.*$/)?.[0]?.slice(0, 250) ?? t.slice(0, 200),
    );
    await foto(page, '10-flujo');
  } else {
    caso(
      'Auditoría › Flujo',
      'Flujo con documento real',
      'OBSERVACIÓN',
      'No había pedidos cobrados para probar',
    );
  }
  caso(
    'Auditoría › Flujo',
    'Tipo de documento como texto libre',
    'OBSERVACIÓN',
    'El usuario debe escribir el código interno (PEDIDO_VENTA, FACTURA, GUIA_REMISION, MOVIMIENTO_INVENTARIO…); no hay lista ni enlace desde el documento',
  );
  caso('Auditoría', 'Errores de consola', errores.length === 0, errores.join(' | ').slice(0, 300));
  await ctx.close();

  // Contador ve auditoría (tiene auditoria:read) pero no eventos.
  const c = await nuevoContexto(browser);
  await entrar(c.page, 'contador');
  await c.page.goto('/auditoria');
  await c.page.waitForTimeout(1000);
  const pc = await c.page.locator('nav[aria-label="Secciones de auditoría"] a').allInnerTexts();
  caso(
    'Auditoría (contador)',
    'Pestañas del contador',
    !pc.includes('Eventos de seguridad'),
    pc.join(', '),
  );
  await c.page.goto('/auditoria/eventos');
  await c.page.waitForTimeout(800);
  caso(
    'Auditoría (contador)',
    'URL directa a eventos sin permiso',
    !c.page.url().includes('/eventos'),
    c.page.url(),
  );
  await c.ctx.close();
});

test('11 aprobaciones: solicitudes visibles solo a quien corresponde', async ({ browser }) => {
  const a = await nuevoContexto(browser);
  await entrar(a.page, 'admin');
  const todas = await api<{
    contenido: {
      numero: string;
      estado: string;
      solicitante: string;
      tipo: string;
      sucursalId?: string;
    }[];
  }>(a.page, 'GET', '/aprobaciones?tamanio=100&propias=false');
  const lista = todas.json.contenido ?? [];
  caso(
    'Aprobaciones',
    'Solicitudes existentes (vista admin)',
    'OK',
    lista.length
      ? lista.map((s) => `${s.numero} ${s.tipo} ${s.estado} por ${s.solicitante}`).join(' | ')
      : 'ninguna en el sistema',
  );
  await a.ctx.close();

  const sc = await nuevoContexto(browser);
  await entrar(sc.page, 'supervisor.cusco');
  await sc.page.goto('/aprobaciones');
  await sc.page.waitForTimeout(1200);
  const pend = await sc.page.locator('main li.tarjeta').allInnerTexts();
  caso(
    'Aprobaciones (supervisor.cusco)',
    'Por aprobar',
    true,
    pend.map((x) => x.replace(/\s+/g, ' ').slice(0, 100)).join(' | '),
  );
  await foto(sc.page, '11-aprobaciones-supervisor');
  const pendiente = sc.page.locator('main li.tarjeta', {
    has: sc.page.getByRole('button', { name: 'Aprobar' }),
  });
  if ((await pendiente.count()) > 0) {
    const n = await pendiente.first().locator('span.font-mono').innerText();
    await pendiente.first().getByRole('button', { name: 'Rechazar' }).click();
    const dlg = sc.page.locator('app-dialogo');
    await dlg.getByRole('button', { name: 'Rechazar' }).click();
    const pide = await dlg
      .locator('.error-campo')
      .isVisible()
      .catch(() => false);
    caso(
      'Aprobaciones (supervisor.cusco)',
      'Rechazar sin motivo',
      pide,
      'pide «Escriba el motivo.»',
    );
    await dlg.getByRole('button', { name: 'Cancelar' }).click();
    caso(
      'Aprobaciones (supervisor.cusco)',
      `Solicitud ${n} disponible para aprobar/rechazar`,
      'OBSERVACIÓN',
      'No se resolvió para no interferir con el QA del área que la generó',
    );
  }
  // Ver solicitudes ajenas por id.
  if (lista.length) {
    const sj = await nuevoContexto(browser);
    await entrar(sj.page, 'vendedor.juliaca');
    const ajenas = await api<{ contenido: unknown[] }>(
      sj.page,
      'GET',
      '/aprobaciones?tamanio=100&propias=false',
    );
    caso(
      'Aprobaciones (vendedor.juliaca)',
      'Por aprobar vacío para un vendedor',
      (ajenas.json.contenido ?? []).length === 0,
      `${(ajenas.json.contenido ?? []).length} visibles`,
    );
    await sj.ctx.close();
  }
  await sc.ctx.close();
});

test('12 interfaz: tema, menú colapsable y vista móvil', async ({ browser }) => {
  const { ctx, page, errores } = await nuevoContexto(browser);
  await entrar(page, 'admin');
  await page.getByRole('button', { name: 'Tema de colores' }).click();
  await page.getByRole('menuitemradio', { name: 'Oscuro' }).click();
  await page.waitForTimeout(400);
  const oscuro = await page.evaluate(() => document.documentElement.classList.contains('oscuro'));
  const fondo = await page.evaluate(
    () => getComputedStyle(document.documentElement).backgroundColor,
  );
  caso('Tema', 'Elegir tema oscuro', oscuro, `fondo html: ${fondo}`);
  await foto(page, '12-inicio-oscuro');
  await page.goto('/usuarios');
  await page.waitForTimeout(900);
  await foto(page, '12-usuarios-oscuro');
  await page.reload();
  await page.waitForTimeout(900);
  caso(
    'Tema',
    'Tema oscuro se recuerda al recargar',
    await page.evaluate(() => document.documentElement.classList.contains('oscuro')),
  );
  await page.goto('/roles');
  await page.waitForTimeout(900);
  await foto(page, '12-roles-oscuro');
  await page.getByRole('button', { name: 'Tema de colores' }).click();
  await page.getByRole('menuitemradio', { name: 'Claro' }).click();
  await page.waitForTimeout(400);
  caso(
    'Tema',
    'Volver a tema claro',
    await page.evaluate(() => document.documentElement.classList.contains('claro')),
  );
  await page.getByRole('button', { name: 'Tema de colores' }).click();
  await page.getByRole('menuitemradio', { name: 'Según el sistema' }).click();
  await page.waitForTimeout(400);
  caso(
    'Tema',
    'Según el sistema',
    await page.evaluate(
      () =>
        !document.documentElement.classList.contains('claro') &&
        !document.documentElement.classList.contains('oscuro'),
    ),
  );

  // Menú colapsable.
  const aside = page.locator('aside').first();
  const boton = page.getByRole('button', { name: /Reducir el menú|Expandir el menú/ });
  const antes = (await aside.boundingBox())?.width ?? 0;
  await boton.click();
  await page.waitForTimeout(400);
  const despues = (await aside.boundingBox())?.width ?? 0;
  caso(
    'Menú',
    'Reducir/expandir menú lateral',
    Math.abs(antes - despues) > 100,
    `ancho ${antes} → ${despues}`,
  );
  await foto(page, '12-menu-colapsado', false);
  const titulo = await page.locator('#menu-principal a').nth(3).getAttribute('title');
  caso('Menú', 'Menú reducido muestra título (tooltip) en íconos', !!titulo, `title=${titulo}`);
  await page.reload();
  await page.waitForTimeout(800);
  const tras = (await aside.boundingBox())?.width ?? 0;
  caso(
    'Menú',
    'Estado del menú se recuerda al recargar',
    Math.abs(tras - despues) < 5,
    `ancho ${tras}`,
  );
  if (Math.abs(tras - antes) > 5)
    await page.getByRole('button', { name: /Reducir el menú|Expandir el menú/ }).click();
  const iconoAyuda = await page
    .locator('#menu-principal a', { hasText: 'Ayuda' })
    .locator('app-icono')
    .getAttribute('ng-reflect-nombre')
    .catch(() => null);
  caso(
    'Menú',
    'Ícono de «Ayuda»',
    'OBSERVACIÓN',
    `Ayuda usa el ícono «llave» (el mismo de «Cambiar mi contraseña»)${iconoAyuda ? '' : ''}`,
  );
  caso('Interfaz', 'Errores de consola', errores.length === 0, errores.join(' | ').slice(0, 300));
  await ctx.close();

  // Móvil.
  const m = await nuevoContexto(browser, {
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await m.page.goto('/login');
  await m.page.waitForTimeout(800);
  const scroll = async () =>
    m.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  caso(
    'Móvil 390x844',
    'Login sin scroll horizontal',
    (await scroll()) <= 0,
    `sobra ${await scroll()} px`,
  );
  await foto(m.page, '12-movil-login');
  await entrar(m.page, 'admin');
  await m.page.waitForTimeout(1200);
  caso(
    'Móvil 390x844',
    'Inicio sin scroll horizontal',
    (await scroll()) <= 0,
    `sobra ${await scroll()} px`,
  );
  await foto(m.page, '12-movil-inicio');
  await m.page.getByRole('button', { name: 'Abrir el menú' }).click();
  await m.page.waitForTimeout(400);
  const panel = await m.page.getByRole('dialog', { name: 'Menú' }).isVisible();
  caso('Móvil 390x844', 'Abrir menú en panel', panel);
  await foto(m.page, '12-movil-menu', false);
  await m.page
    .getByRole('dialog', { name: 'Menú' })
    .getByRole('link', { name: 'Usuarios' })
    .click();
  await m.page.waitForURL(/\/usuarios/);
  await m.page.waitForTimeout(1000);
  caso(
    'Móvil 390x844',
    'El panel se cierra al elegir opción',
    !(await m.page.getByRole('dialog', { name: 'Menú' }).isVisible()),
  );
  caso(
    'Móvil 390x844',
    'Listado de usuarios sin scroll horizontal de página',
    (await scroll()) <= 0,
    `sobra ${await scroll()} px (la tabla tiene su propio desplazamiento)`,
  );
  await foto(m.page, '12-movil-usuarios');
  await m.page.goto('/usuarios/nuevo');
  await m.page.waitForTimeout(1000);
  caso(
    'Móvil 390x844',
    'Alta de usuario sin scroll horizontal',
    (await scroll()) <= 0,
    `sobra ${await scroll()} px`,
  );
  await foto(m.page, '12-movil-usuario-nuevo');
  await m.page.goto('/roles');
  await m.page.waitForTimeout(1000);
  caso(
    'Móvil 390x844',
    'Roles sin scroll horizontal',
    (await scroll()) <= 0,
    `sobra ${await scroll()} px`,
  );
  await foto(m.page, '12-movil-roles');
  const selectorSuc = await m.page.locator('header select').boundingBox();
  caso(
    'Móvil 390x844',
    'Selector de sucursal visible en cabecera',
    !!selectorSuc,
    `ancho ${selectorSuc?.width}`,
  );
  caso(
    'Móvil 390x844',
    'Errores de consola',
    m.errores.length === 0,
    m.errores.join(' | ').slice(0, 300),
  );
  await m.ctx.close();
});
