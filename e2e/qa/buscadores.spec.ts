import { appendFileSync, mkdirSync } from 'node:fs';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { sesion, type Sesion } from './ventas-apoyo';

/**
 * QA de buscadores y autocompletado: teclado (↑ ↓ Enter Escape) con accesibilidad, tildes y
 * mayúsculas, varias palabras en cualquier orden, escritura rápida (sin consultas de más ni
 * resultados de un texto anterior) y los buscadores de clientes y proveedores.
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/buscadores.spec.ts
 * Cada caso queda en /tmp/repuestos-qa-capturas/buscadores/casos.jsonl para el reporte.
 */
const DIR = '/tmp/repuestos-qa-capturas/buscadores';
mkdirSync(DIR, { recursive: true });

type Resultado = 'OK' | 'FALLA' | 'OBSERVACIÓN';
const fallas: string[] = [];

function registrar(pantalla: string, caso: string, resultado: Resultado, evidencia: string): void {
  appendFileSync(
    `${DIR}/casos.jsonl`,
    JSON.stringify({ t: new Date().toISOString(), pantalla, caso, resultado, evidencia }) + '\n',
  );
  if (resultado === 'FALLA') fallas.push(`${pantalla} · ${caso}: ${evidencia}`);
}

/** Corre un caso: lo que devuelve es la evidencia; si lanza, queda como FALLA con captura. */
async function caso(
  page: Page,
  pantalla: string,
  nombre: string,
  fn: () => Promise<string>,
): Promise<void> {
  try {
    registrar(pantalla, nombre, 'OK', await fn());
  } catch (e) {
    const captura = `falla-${Date.now()}.png`;
    await page.screenshot({ path: `${DIR}/${captura}`, fullPage: true }).catch(() => undefined);
    const msg = (e as Error).message.split('\n').slice(0, 3).join(' ').slice(0, 300);
    registrar(pantalla, nombre, 'FALLA', `${msg} (captura ${captura})`);
  }
}

/** Un buscador con autocompletado (combobox) y su lista de resultados. */
function buscador(page: Page, etiqueta: string, lista: string) {
  // Tolerante a la versión anterior (searchbox, list y button) para medir el comportamiento de
  // ambas; el caso de accesibilidad exige combobox, listbox y option.
  const campo = page
    .getByRole('combobox', { name: etiqueta, exact: true })
    .or(page.getByRole('searchbox', { name: etiqueta, exact: true }))
    .first();
  const listbox = page
    .getByRole('listbox', { name: lista })
    .or(page.getByRole('list', { name: lista }));
  const opciones = listbox.locator('[role=option], li > button');
  return {
    campo,
    listbox,
    opciones,
    /** Escribe como una persona (tecla por tecla) y espera la lista. */
    async escribir(texto: string, retraso = 30): Promise<void> {
      await campo.fill('');
      await campo.pressSequentially(texto, { delay: retraso });
    },
    async textos(): Promise<string[]> {
      await opciones.first().waitFor({ timeout: 10_000 });
      return (await opciones.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    },
    /**
     * Espera a que la opción resaltada (aria-activedescendant → role=option con aria-selected) sea
     * la esperada: Angular repinta después de la tecla, así que se sondea en vez de leer una vez.
     */
    async resaltada(esperada: string | undefined): Promise<void> {
      await expect
        .poll(async () => {
          const id = await campo.getAttribute('aria-activedescendant');
          if (!id) return 'sin aria-activedescendant';
          const op = page.locator(`[id="${id}"]`);
          if ((await op.getAttribute('role')) !== 'option') return `${id} no es role=option`;
          if ((await op.getAttribute('aria-selected')) !== 'true') return `${id} sin aria-selected`;
          return (await op.innerText()).replace(/\s+/g, ' ').trim();
        })
        .toBe(esperada);
    },
  };
}

/** Cuenta las consultas al API que coinciden con el patrón mientras corre fn. */
async function contar(page: Page, patron: RegExp, fn: () => Promise<void>): Promise<string[]> {
  const urls: string[] = [];
  const oir = (r: { url(): string }) => {
    if (patron.test(r.url())) urls.push(decodeURIComponent(r.url()));
  };
  page.on('request', oir);
  await fn();
  await page.waitForTimeout(800);
  page.off('request', oir);
  return urls;
}

const textoDe = (url: string) => /texto=([^&]*)/.exec(url)?.[1]?.replace(/\+/g, ' ') ?? '';

/** Casos comunes de cualquier buscador de artículos (autocompletado). */
async function casosArticulo(
  page: Page,
  pantalla: string,
  etiqueta: string,
  elegido: (codigo: string) => Locator,
): Promise<void> {
  const b = buscador(page, etiqueta, `Resultados de ${etiqueta}`);

  await caso(page, pantalla, 'Es un combobox con listbox/option y aria-controls', async () => {
    await b.escribir('filtro');
    await b.textos();
    await expect(b.campo).toHaveAttribute('role', 'combobox', { timeout: 2000 });
    await expect(b.listbox).toHaveAttribute('role', 'listbox', { timeout: 2000 });
    await expect(b.campo).toHaveAttribute('aria-expanded', 'true');
    const controla = await b.campo.getAttribute('aria-controls');
    await expect(page.locator(`[id="${controla}"]`)).toHaveAttribute('role', 'listbox');
    return `role=combobox, aria-expanded=true, aria-controls=${controla} (listbox), ${await b.opciones.count()} opciones`;
  });

  await caso(page, pantalla, '↓ ↓ ↑ recorre las opciones (aria-activedescendant)', async () => {
    await b.escribir('filtro');
    const textos = await b.textos();
    expect(textos.length).toBeGreaterThan(2);
    await b.campo.press('ArrowDown');
    await b.resaltada(textos[0]);
    await b.campo.press('ArrowDown');
    await b.resaltada(textos[1]);
    await b.campo.press('ArrowUp');
    await b.resaltada(textos[0]);
    await b.campo.press('ArrowUp');
    await b.resaltada(textos[textos.length - 1]);
    return `1.ª → 2.ª → 1.ª → última (vuelta): «${textos[textos.length - 1].slice(0, 40)}»`;
  });

  await caso(page, pantalla, 'Enter elige la opción resaltada con las flechas', async () => {
    await b.escribir('filtro');
    const textos = await b.textos();
    await b.campo.press('ArrowDown');
    await b.campo.press('ArrowDown');
    await b.campo.press('Enter');
    const codigo = textos[1].split(' ')[0];
    await expect(b.listbox).toHaveCount(0);
    await expect(elegido(codigo)).toBeVisible();
    await expect(b.campo).toHaveValue('');
    return `eligió la 2.ª: ${codigo}`;
  });

  await caso(page, pantalla, 'Enter sin resaltar elige el primer resultado', async () => {
    await b.escribir('FIL-000002');
    await b.textos();
    await b.campo.press('Enter');
    await expect(elegido('FIL-000002')).toBeVisible();
    return 'eligió FIL-000002';
  });

  await caso(page, pantalla, 'Escape cierra la lista sin elegir', async () => {
    await b.escribir('LUB-000001');
    await b.textos();
    await b.campo.press('Escape');
    await expect(b.listbox).toHaveCount(0);
    await expect(b.campo).toHaveAttribute('aria-expanded', 'false');
    await expect(elegido('LUB-000001')).toHaveCount(0);
    return 'lista cerrada, aria-expanded=false, nada elegido';
  });

  for (const [texto, esperado] of [
    ['bateria', 'Batería'],
    ['AMORTIGUADOR', 'Amortiguador'],
    ['filtro hilux', 'Filtro de aceite Toyota Hilux'],
    ['hilux filtro', 'Filtro de aceite Toyota Hilux'],
    ['BATERÍA 75', 'Batería 13 placas 75 Ah'],
  ] as const) {
    await caso(page, pantalla, `«${texto}» encuentra «${esperado}»`, async () => {
      await b.escribir(texto);
      const textos = await b.textos();
      expect(textos.some((t) => t.includes(esperado))).toBe(true);
      return `${textos.length} resultado(s): ${textos.map((t) => t.split(' ')[0]).join(', ')}`;
    });
  }

  await caso(page, pantalla, 'Escribir rápido: una sola consulta, la del texto final', async () => {
    await b.campo.fill('');
    const urls = await contar(page, /\/api\/v1\/articulos\?/, async () => {
      await b.campo.pressSequentially('amortiguador', { delay: 40 });
      await b.textos();
    });
    expect(urls.map(textoDe)).toEqual(['amortiguador']);
    return `${urls.length} consulta: texto=${urls.map(textoDe).join(', ')}`;
  });

  await caso(
    page,
    pantalla,
    'Respuesta lenta de un texto anterior no pisa la del actual',
    async () => {
      // La consulta «filtro» tarda 2,5 s; la de «filtro hilux» responde en el acto.
      await page.route(/\/api\/v1\/articulos\?.*texto=filtro(&|$)/, async (ruta) => {
        await new Promise((r) => setTimeout(r, 2500));
        await ruta.continue().catch(() => undefined);
      });
      try {
        await b.escribir('filtro');
        await page.waitForTimeout(450);
        await b.campo.pressSequentially(' hilux', { delay: 30 });
        await b.textos();
        await page.waitForTimeout(3000);
        const textos = await b.textos();
        expect(textos.every((t) => /hilux/i.test(t))).toBe(true);
        return `tras la respuesta lenta siguen solo los de «filtro hilux»: ${textos.map((t) => t.split(' ')[0]).join(', ')}`;
      } finally {
        await page.unroute(/\/api\/v1\/articulos\?.*texto=filtro(&|$)/);
      }
    },
  );

  await caso(
    page,
    pantalla,
    'Enter antes de que lleguen los resultados elige del texto actual',
    async () => {
      await b.escribir('filtro');
      await b.textos();
      await b.campo.fill('amortiguador delantero');
      await b.campo.press('Enter');
      await expect(elegido('SUS-000001')).toBeVisible();
      return 'eligió SUS-000001 (no el primer «filtro» que seguía en pantalla)';
    },
  );

  await caso(page, pantalla, 'Sin coincidencias', async () => {
    await b.escribir('zzqqxx');
    await expect(page.getByText('Sin coincidencias.')).toBeVisible();
    await b.campo.press('Enter');
    return 'muestra «Sin coincidencias.» y Enter no elige nada';
  });
}

/** Casos de un buscador de socios (clientes o proveedores). */
async function casosSocio(
  page: Page,
  pantalla: string,
  etiqueta: string,
  lista: string,
  casos: readonly (readonly [string, string])[],
  sinResultados: string,
  elegido: (nombre: string) => Locator,
  limpiar: () => Promise<void>,
): Promise<void> {
  const b = buscador(page, etiqueta, lista);
  for (const [texto, esperado] of casos) {
    await caso(page, pantalla, `«${texto}» encuentra «${esperado}»`, async () => {
      await b.escribir(texto);
      const textos = await b.textos();
      expect(textos.some((t) => t.includes(esperado))).toBe(true);
      return `${textos.length} resultado(s), incluye «${esperado}»`;
    });
  }
  await caso(page, pantalla, 'Sin resultados', async () => {
    await b.escribir('zzqqxx');
    await expect(page.getByText(sinResultados)).toBeVisible();
    return `muestra «${sinResultados}»`;
  });
  await caso(page, pantalla, 'Escape cierra la lista', async () => {
    await b.escribir(casos[0][0]);
    await b.textos();
    await b.campo.press('Escape');
    await expect(b.listbox).toHaveCount(0);
    return 'lista cerrada';
  });
  await caso(page, pantalla, 'Escribir rápido: una sola consulta', async () => {
    await b.campo.fill('');
    const urls = await contar(page, /\/api\/v1\/socios\?/, async () => {
      await b.campo.pressSequentially(casos[0][0], { delay: 40 });
      await b.textos();
    });
    expect(urls.length).toBe(1);
    return `${urls.length} consulta: texto=${urls.map(textoDe).join(', ')}`;
  });
  await caso(page, pantalla, '↓ ↓ + Enter elige la 2.ª opción', async () => {
    await b.escribir(casos.at(-1)?.[0] ?? '');
    const textos = await b.textos();
    expect(textos.length).toBeGreaterThan(1);
    await b.campo.press('ArrowDown');
    await b.campo.press('ArrowDown');
    await b.resaltada(textos[1]);
    await b.campo.press('Enter');
    const nombre = textos[1].replace(/^\S+ · /, '').replace(/ (NO HABIDO|NO HALLADO)$/, '');
    await expect(elegido(nombre)).toBeVisible();
    await limpiar();
    return `eligió «${nombre}»`;
  });
}

test.describe.configure({ mode: 'serial' });

test.describe('QA buscadores', () => {
  let s: Sesion;

  test.beforeEach(() => {
    test.setTimeout(600_000);
  });

  test.afterEach(async () => {
    await s?.ctx.close();
  });

  test('artículos · kardex (almacén)', async ({ browser }) => {
    s = await sesion(browser, 'almacen.central');
    await s.page.goto('/inventario/kardex');
    await casosArticulo(s.page, 'Inventario › Kardex', 'Artículo', (codigo) =>
      s.page.locator('p', { hasText: 'Elegido:' }).filter({ hasText: codigo }),
    );
  });

  test('artículos · movimientos y traslados (almacén)', async ({ browser }) => {
    s = await sesion(browser, 'almacen.central');
    for (const [ruta, pantalla] of [
      ['/inventario/movimientos', 'Inventario › Movimientos'],
      ['/inventario/traslados', 'Inventario › Traslados'],
    ] as const) {
      await s.page.goto(ruta);
      if (ruta.endsWith('traslados')) {
        await s.page
          .getByRole('button', { name: /Nuevo traslado|Solicitar/ })
          .first()
          .click();
      } else {
        await s.page
          .getByRole('button', { name: /Nuevo movimiento/ })
          .first()
          .click();
      }
      const b = buscador(s.page, 'Agregar artículo', 'Resultados de Agregar artículo');
      await caso(s.page, pantalla, '«bateria» + ↓ + Enter agrega la batería', async () => {
        await b.escribir('bateria');
        const textos = await b.textos();
        await b.campo.press('ArrowDown');
        await b.resaltada(textos[0]);
        await b.campo.press('Enter');
        await expect(s.page.getByText(textos[0].split(' ')[0]).first()).toBeVisible();
        return `agregó ${textos[0].split(' ')[0]}`;
      });
    }
  });

  test('clientes · pedido de venta', async ({ browser }) => {
    s = await sesion(browser, 'vendedor.cusco');
    const page = s.page;
    await page.goto('/ventas/pedido/nuevo');
    await casosSocio(
      page,
      'Ventas › Pedido',
      'Cliente',
      'Clientes encontrados',
      [
        ['rosario', 'TALLER MECÁNICO EL ROSARIO'],
        ['taller rosario', 'TALLER MECÁNICO EL ROSARIO'],
        ['mecanico', 'TALLER MECÁNICO EL ROSARIO'],
        ['inka express', 'INKA EXPRESS'],
        ['20208196724', 'TALLER MECÁNICO EL ROSARIO'],
        ['2020819', 'TALLER MECÁNICO EL ROSARIO'],
        ['8196724', 'TALLER MECÁNICO EL ROSARIO'],
        ['45574435', 'QUISPE MAMANI, JUAN CARLOS'],
        ['huaman', 'HUAMÁN CCAHUANA'],
        ['rosa', 'ROSA'],
      ],
      'No hay clientes con ese nombre o documento.',
      (nombre) => page.locator('p', { hasText: nombre }).first(),
      async () => {
        await page.getByRole('button', { name: 'Clientes varios' }).click();
      },
    );

    const buscar = page.locator('#pv-buscar');
    for (const [texto, codigo] of [
      ['bateria', 'ELE-000001'],
      ['AMORTIGUADOR', 'SUS-000001'],
      ['filtro hilux', 'FIL-000001'],
    ] as const) {
      await caso(page, 'Ventas › Pedido (mostrador)', `«${texto}» muestra ${codigo}`, async () => {
        await buscar.fill(texto);
        await page.getByRole('button', { name: 'Buscar', exact: true }).click();
        await expect(page.locator('li', { hasText: codigo }).first()).toBeVisible();
        return `${codigo} en los resultados del mostrador`;
      });
    }
  });

  test('clientes · cotización', async ({ browser }) => {
    s = await sesion(browser, 'vendedor.cusco');
    const page = s.page;
    await page.goto('/ventas/cotizacion/nueva');
    await casosSocio(
      page,
      'Ventas › Cotización',
      'Cliente',
      'Clientes encontrados',
      [
        ['expres', 'INKA EXPRESS'],
        ['20317784865', 'INKA EXPRESS'],
        ['turisticos inka', 'INKA EXPRESS'],
        ['quispe', 'QUISPE'],
      ],
      'No hay clientes con ese nombre o documento.',
      (nombre) => page.locator('p', { hasText: nombre }).first(),
      async () => {
        await page.getByRole('button', { name: 'Clientes varios' }).click();
      },
    );
  });

  test('proveedores y artículos · registro de compra', async ({ browser }) => {
    s = await sesion(browser, 'compras');
    const page = s.page;
    await page.goto('/compras/registrar');
    await casosSocio(
      page,
      'Compras › Registrar',
      'Proveedor',
      'Proveedores encontrados',
      [
        ['bosch', 'ROBERT BOSCH PERÚ'],
        ['bosch peru', 'ROBERT BOSCH PERÚ'],
        ['20645568151', 'ROBERT BOSCH PERÚ'],
        ['5568151', 'ROBERT BOSCH PERÚ'],
        ['toyota', 'TOYOTA DEL PERÚ'],
        ['sermic', 'SERVICIOS DE MANTENIMIENTO INDUSTRIAL CUSCO'],
        ['electricos', 'SERVICIOS ELÉCTRICOS AUTOMOTRICES'],
        ['importa', 'IMPORTA'],
      ],
      'No hay proveedores con ese nombre o RUC.',
      (nombre) => page.getByText(nombre, { exact: false }).first(),
      async () => {
        await page.reload();
      },
    );
    const b = buscador(page, 'Agregar artículo', 'Resultados de Agregar artículo');
    await caso(page, 'Compras › Registrar', '«BATERIA» + ↑ + Enter agrega la última', async () => {
      await b.escribir('BATERIA');
      const textos = await b.textos();
      await b.campo.press('ArrowUp');
      await b.resaltada(textos.at(-1));
      await b.campo.press('Enter');
      const codigo = textos.at(-1)?.split(' ')[0] ?? '';
      await expect(page.getByText(codigo).first()).toBeVisible();
      return `agregó ${codigo}`;
    });
  });

  test('sin fallas', () => {
    expect(fallas).toEqual([]);
  });
});
