import { expect, test } from '@playwright/test';

import {
  aceptarDialogo,
  agregarArticulo,
  apiGet,
  archivo,
  aviso,
  caso,
  elegirCliente,
  errorPantalla,
  estado,
  foto,
  guardar,
  paso,
  sesion,
} from './ventas-apoyo';

/**
 * Re-verificación de las fallas F1–F7 del QA de ventas, caja y facturación tras las correcciones.
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/ventas-reverificacion.spec.ts --output /tmp/repuestos-qa-resultados-ventas
 * Los casos van a /tmp/repuestos-qa-capturas/ventas/casos.jsonl con pantalla "RV · …".
 */
test.setTimeout(900_000);

interface Item {
  q: string;
  unidad?: string;
  cant?: number;
  desc?: number;
}

/** Arma un pedido en el mostrador y lo envía a caja (o lo deja en borrador). Devuelve su número. */
async function crearPedido(
  page: import('@playwright/test').Page,
  o: {
    cliente?: string;
    comprobante?: 'BOLETA' | 'FACTURA';
    items: Item[];
    enviar?: boolean;
    clave: string;
    obs?: string;
  },
): Promise<string> {
  await page.goto('/ventas/pedido/nuevo');
  await expect(page.locator('#pv-almacen')).not.toHaveValue('');
  if (o.cliente) await elegirCliente(page, o.cliente);
  if (o.comprobante) await page.locator('#pv-comprobante').selectOption(o.comprobante);
  if (o.obs) await page.locator('#pv-observacion').fill(o.obs);
  for (const [i, it] of o.items.entries()) {
    await agregarArticulo(page, it.q, it.unidad ?? 'NIU');
    if (it.cant) await page.locator(`#pv-cant-${i}`).fill(String(it.cant));
    if (it.desc) await page.locator(`#pv-desc-${i}`).fill(String(it.desc));
  }
  await page
    .getByRole('button', { name: o.enviar === false ? 'Guardar borrador' : 'Enviar a caja' })
    .click();
  await expect(page).toHaveURL(/\/ventas\/pedido\/[0-9a-f-]{36}/, { timeout: 15_000 });
  await expect(page.locator('h1 .font-mono')).toBeVisible();
  const numero = (await page.locator('h1 .font-mono').innerText()).trim();
  guardar(o.clave, numero);
  guardar(`${o.clave}Url`, page.url());
  const total = (await page.locator('dd.text-lg').innerText()).trim();
  guardar(`${o.clave}Total`, total);
  return `${numero} ${total}`;
}

interface ArticuloMostrador {
  codigo: string;
  disponible: number | null;
  alternativas: { codigo: string; disponible: number }[];
  unidades: { unidad: string; precio: number }[];
}

async function mostrador(
  ctx: import('@playwright/test').BrowserContext,
  texto: string,
  cliente = '',
) {
  const almacenes = await apiGet<{ id: string; nombre: string; sucursalNombre: string }[]>(
    ctx,
    '/inventario/almacenes',
  );
  const alm = almacenes.find(
    (a) => a.sucursalNombre === 'Matriz Cusco' && a.nombre === 'Almacén principal',
  )!;
  return apiGet<{ articulos: ArticuloMostrador[] }>(
    ctx,
    `/ventas/mostrador?almacenId=${alm.id}&texto=${encodeURIComponent(texto)}${cliente ? `&clienteId=${cliente}` : ''}`,
  );
}

type Pg = import('@playwright/test').Page;

/** Abre el panel de cobro del pedido guardado con esa clave. */
async function empezarCobro(page: Pg, clave: string) {
  const numero = estado()[clave];
  await page.getByRole('button', { name: 'Pedidos', exact: true }).click();
  await page.getByRole('button', { name: 'Actualizar' }).click();
  const li = page
    .locator('li', { hasText: numero })
    .filter({ has: page.getByRole('button', { name: 'Cobrar' }) });
  await li.getByRole('button', { name: 'Cobrar' }).click();
  const panel = page.getByRole('region', { name: new RegExp(`Cobrar ${numero}`) });
  await expect(panel).toBeVisible();
  return panel;
}

/** Pulsa "Cobrar y emitir" y devuelve el comprobante emitido (B001-…/F001-…). */
async function cobrarYEmitir(page: Pg, clave: string): Promise<string> {
  await page.getByRole('button', { name: 'Cobrar y emitir' }).click();
  const banner = page.locator('[role="status"]', { hasText: /emitida a/ }).first();
  await expect(banner).toBeVisible({ timeout: 20_000 });
  const txt = (await banner.innerText()).replace(/\s+/g, ' ');
  const comp = txt.match(/[BF]\d{3}-\d+/)![0];
  guardar(`${clave}Comprobante`, comp);
  return txt.replace(/Imprimir.*$/, '').trim();
}

test('R1 re-verificación F1–F7 y regresión', async ({ browser }) => {
  const v = await sesion(browser, 'vendedor.cusco');
  const s = await sesion(browser, 'supervisor.cusco');
  const c = await sesion(browser, 'caja.cusco');

  // ---- Pedidos de la re-verificación
  const crear = async (nombre: string, datos: Parameters<typeof crearPedido>[1]) => {
    if (estado()[datos.clave]) return;
    await paso(v.page, 'RV · Pedidos', nombre, async () => crearPedido(v.page, datos));
  };
  await crear('Pedido con batería ELE-000002 (serie), boleta DNI', {
    clave: 'rvSerie',
    cliente: '76671545',
    items: [{ q: 'ELE-000002' }],
  });
  await crear('Pedido factura > S/ 700 a INKA EXPRESS (agente de retención)', {
    clave: 'rvRet',
    cliente: '20317784865',
    items: [{ q: 'MOT-000004', cant: 2 }],
  });
  await crear('Pedido factura > S/ 700 a TAXIS SEGURO (no agente)', {
    clave: 'rvNoAgente',
    cliente: '20045717845',
    items: [{ q: 'SUS-000001', unidad: 'PR' }, { q: 'SUS-000003' }],
  });
  await crear('Pedido crédito a CONSTRUCTORA VALLE SAGRADO (deuda vencida)', {
    clave: 'rvCred',
    cliente: '20267147516',
    items: [{ q: 'FIL-000005', cant: 2 }],
  });
  await crear('Pedido de regresión: clientes varios efectivo', {
    clave: 'rvReg',
    items: [{ q: 'ACC-000002' }, { q: 'ELE-000004', cant: 2 }],
  });

  // ---- F4: servicios con precio (dato) y F2: aprobación sin bucle
  await paso(
    v.page,
    'RV · F7/datos',
    'Servicio SER-000001 con precio en el mostrador',
    async () => {
      await v.page.goto('/ventas/pedido/nuevo');
      await v.page.locator('#pv-buscar').fill('SER-000001');
      await v.page.getByRole('button', { name: 'Buscar', exact: true }).click();
      const li = v.page.locator('section li', { hasText: 'SER-000001' }).first();
      await expect(li.getByRole('button', { name: /\+ ZZ · S\// })).toBeVisible();
      return (await li.innerText()).replace(/\s+/g, ' ');
    },
  );
  let ap = estado()['rvAp'] ?? '';
  if (!ap)
    await paso(
      v.page,
      'RV · F2',
      'Vendedor: 10 % sobre tope 5 % → Enviado a aprobación',
      async () => {
        await v.page.goto('/ventas/pedido/nuevo');
        await elegirCliente(v.page, '63974684');
        await agregarArticulo(v.page, 'MOT-000003');
        await v.page.locator('#pv-desc-0').fill('10');
        await v.page.getByRole('button', { name: 'Enviar a caja' }).click();
        const e = await errorPantalla(v.page);
        ap = e.match(/AP-\d+/)![0];
        guardar('rvAp', ap);
        return e.slice(0, 200);
      },
    );
  await paso(s.page, 'RV · F6', `Supervisor aprueba ${ap} con el comentario vacío`, async () => {
    await s.page.goto('/aprobaciones');
    const t = s.page.locator('li.tarjeta', { hasText: ap });
    await expect(t).toBeVisible();
    if (!(await t.getByRole('button', { name: 'Aprobar', exact: true }).count()))
      return 'ya aprobada';
    await t.getByRole('button', { name: 'Aprobar', exact: true }).click();
    const dlg = s.page.locator('app-dialogo');
    await dlg.getByRole('button', { name: 'Aprobar', exact: true }).click();
    await expect(dlg).toBeHidden({ timeout: 5000 });
    return await aviso(s.page, /aprobada/);
  });
  await paso(
    v.page,
    'RV · F2',
    `Vendedor ejecuta ${ap} y envía el pedido a caja sin nueva solicitud`,
    async () => {
      await v.page.goto('/aprobaciones');
      await v.page.getByRole('button', { name: /Mis solicitudes/ }).click();
      const t = v.page.locator('li.tarjeta', { hasText: ap });
      await expect(t).toBeVisible();
      if (await t.getByRole('button', { name: 'Ejecutar' }).count()) {
        await t.getByRole('button', { name: 'Ejecutar' }).click();
        await aviso(v.page, new RegExp(ap));
      }
      await v.page.goto('/ventas/pedidos');
      await v.page.locator('#pv-texto').fill('MEDINA');
      await v.page.getByRole('button', { name: 'Buscar' }).click();
      await v.page.locator('tbody tr').first().getByRole('link').click();
      await expect(v.page.locator('h1 .font-mono')).toBeVisible();
      const num = (await v.page.locator('h1 .font-mono').innerText()).trim();
      guardar('rvDesc', num);
      const btn = v.page.getByRole('button', { name: 'Enviar a caja' });
      if (await btn.count()) {
        await btn.click();
        const r = await aviso(v.page, /enviado a caja/).catch(
          async () => `ERROR ${await errorPantalla(v.page)}`,
        );
        if (r.startsWith('ERROR')) throw new Error(r);
      }
      await expect(v.page.locator('h1')).toContainText(/En caja/i);
      const p = await apiGet<{ autorizadoPor: string }>(
        v.ctx,
        `/ventas/pedidos/${v.page.url().split('/').pop()}`,
      );
      const visible = /autoriz/i.test(await v.page.locator('main').innerText());
      return `${num} en caja; autorizadoPor=${p.autorizadoPor}; pantalla muestra "autorizado": ${visible}`;
    },
  );

  // ---- F7 mensajes
  await paso(v.page, 'RV · F7', 'Cotización con validez 0: mensaje claro', async () => {
    await v.page.goto('/ventas/cotizacion/nueva');
    await agregarArticulo(v.page, 'ACC-000001');
    await v.page.locator('#pv-validez').fill('0');
    await v.page.getByRole('button', { name: 'Guardar cotización' }).click();
    const e = await errorPantalla(v.page);
    expect(e).toMatch(/validez|1.*60/i);
    return e;
  });
  await paso(s.page, 'RV · F7', 'Nueva lista de precios vacía: mensaje claro', async () => {
    await s.page.goto('/ventas/listas');
    await s.page.getByRole('button', { name: 'Nueva lista' }).click();
    await s.page.getByRole('button', { name: 'Guardar lista' }).click();
    const e = await errorPantalla(s.page, 5000);
    return e;
  });

  // ---- Caja
  await c.page.goto('/caja/operar');
  await expect(
    c.page.getByRole('heading', { name: /Abrir caja|Cerrar caja/ }).first(),
  ).toBeVisible();
  if (await c.page.getByRole('heading', { name: 'Abrir caja' }).count())
    await paso(c.page, 'RV · Caja', 'Abrir CAJA-01 con S/ 200', async () => {
      await c.page.locator('#cj-monto-apertura').fill('200');
      await c.page.getByRole('button', { name: 'Abrir' }).click();
      await aviso(c.page, /abierta/);
      const n = (await c.page.locator('section.tarjeta .font-mono').first().innerText()).trim();
      guardar('rvSesion', n);
      return n;
    });
  if (!estado()['rvSerieComprobante']) {
    await paso(
      c.page,
      'RV · F1',
      'Cobro de batería: la caja lista las series y exige elegir 1',
      async () => {
        const panel = await empezarCobro(c.page, 'rvSerie');
        const fs = panel.locator('fieldset', { hasText: 'Series de ELE-000002' });
        await expect(fs).toBeVisible();
        const series = await fs.locator('input[type=checkbox]').count();
        await c.page.getByRole('button', { name: 'Cobrar y emitir' }).click();
        await c.page.waitForTimeout(1000);
        const sinElegir = await c.page
          .locator('app-error-api [role="alert"]')
          .innerText()
          .catch(() => '');
        const emitido = await c.page.locator('[role="status"]', { hasText: /emitida a/ }).count();
        if (emitido) throw new Error('Emitió sin elegir serie');
        await fs.locator('input[type=checkbox]').first().check();
        const segunda = fs.locator('input[type=checkbox]').nth(1);
        const bloqueada = (await segunda.count()) ? await segunda.isDisabled() : true;
        await foto(c.page, 'rv-series');
        const t = await cobrarYEmitir(c.page, 'rvSerie');
        return `${series} series disponibles; sin elegir: "${sinElegir.replace(/\s+/g, ' ').slice(0, 120) || 'botón no emite'}"; 2.ª casilla bloqueada: ${bloqueada}; ${t}`;
      },
    );
  }
  await paso(
    c.page,
    'RV · F4',
    'Factura > S/ 700 a cliente NO agente: sin botón "retener 3 %"',
    async () => {
      const panel = await empezarCobro(c.page, 'rvNoAgente');
      expect(await panel.getByRole('button', { name: /retener 3 %/ }).count()).toBe(0);
      await panel.locator('#cj-medio-0').selectOption('TRANSFERENCIA');
      await panel.locator('#cj-ref-0').fill('BCP-RV-1001');
      return await cobrarYEmitir(c.page, 'rvNoAgente');
    },
  );
  if (!estado()['rvRetComprobante'])
    await paso(
      c.page,
      'RV · F4',
      'Cobro con retención a INKA EXPRESS (agente): 97 % transferencia + 3 % retención',
      async () => {
        const panel = await empezarCobro(c.page, 'rvRet');
        await panel.getByRole('button', { name: /retener 3 %/ }).click();
        await panel.locator('#cj-medio-0').selectOption('TRANSFERENCIA');
        await panel.locator('#cj-ref-0').fill('BBVA-RV-2002');
        const ret = await panel.locator('#cj-monto-1').inputValue();
        const t = await cobrarYEmitir(c.page, 'rvRet');
        const cc = await apiGet<{
          contenido: {
            comprobante: string;
            monto: number;
            saldo: number;
            fechaVencimiento: string;
          }[];
        }>(c.ctx, `/creditos/cuentas?texto=${estado()['rvRetComprobante']}`);
        return `retención S/ ${ret}; ${t}; cuenta por cobrar: ${JSON.stringify(cc.contenido.map((x) => [x.comprobante, x.monto, x.saldo, x.fechaVencimiento]))}`;
      },
    );
  let apCred = estado()['rvApCred'] ?? '';
  if (!apCred)
    await paso(
      c.page,
      'RV · F5',
      'Crédito con deuda vencida pedido por el cajero → Enviado a aprobación',
      async () => {
        const panel = await empezarCobro(c.page, 'rvCred');
        await panel.locator('#cj-medio-0').selectOption('CREDITO');
        await c.page.getByRole('button', { name: 'Cobrar y emitir' }).click();
        const e = await errorPantalla(c.page);
        apCred = e.match(/AP-\d+/)?.[0] ?? '';
        if (!apCred) throw new Error(e);
        guardar('rvApCred', apCred);
        return e.slice(0, 250);
      },
    );
  await paso(s.page, 'RV · F5', `Supervisor aprueba ${apCred} (venta al crédito)`, async () => {
    await s.page.goto('/aprobaciones');
    const t = s.page.locator('li.tarjeta', { hasText: apCred });
    await expect(t).toBeVisible();
    const txt = (await t.innerText()).replace(/\s+/g, ' ');
    if (!(await t.getByRole('button', { name: 'Aprobar', exact: true }).count()))
      return `ya resuelta: ${txt.slice(0, 150)}`;
    await t.getByRole('button', { name: 'Aprobar', exact: true }).click();
    await aceptarDialogo(
      s.page,
      'Aprobar',
      'Cliente se compromete a pagar la deuda vencida esta semana',
    );
    return `${txt.slice(0, 200)} → ${await aviso(s.page, /aprobada/)}`;
  });
  await paso(
    c.page,
    'RV · F5',
    `Cajero ejecuta ${apCred} con la caja abierta: factura al crédito autorizada`,
    async () => {
      if (estado()['rvCredOk']) return estado()['rvCredOk'];
      await c.page.goto('/aprobaciones');
      await c.page.getByRole('button', { name: /Mis solicitudes/ }).click();
      const t = c.page.locator('li.tarjeta', { hasText: apCred });
      await t.getByRole('button', { name: 'Ejecutar' }).click();
      const r = await aviso(c.page, new RegExp(apCred)).catch(
        async () => `ERROR ${await errorPantalla(c.page)}`,
      );
      if (r.startsWith('ERROR')) throw new Error(r);
      const l = await apiGet<{
        contenido: { comprobante: string; estado: string; total: number }[];
      }>(c.ctx, `/facturacion/comprobantes?texto=${estado()['rvCred']}`);
      const res = `${r}; comprobante: ${JSON.stringify(l.contenido.map((x) => [x.comprobante, x.total]))}`;
      guardar('rvCredOk', res);
      return res;
    },
  );
  await c.page.goto('/caja/operar');
  await expect(
    c.page.getByRole('heading', { name: /Abrir caja|Cerrar caja/ }).first(),
  ).toBeVisible();
  await paso(
    c.page,
    'RV · Regresión',
    'Cobro en efectivo con vuelto e impresión ticket',
    async () => {
      if (estado()['rvRegComprobante']) return 'ya cobrado';
      const panel = await empezarCobro(c.page, 'rvReg');
      await panel.locator('#cj-monto-0').fill('100');
      const t = await cobrarYEmitir(c.page, 'rvReg');
      const href = await c.page.getByRole('link', { name: /Imprimir ticket/ }).getAttribute('href');
      return `${t} · ${await archivo(c.ctx, href!, 'rv-ticket', 'pdf')}`;
    },
  );
  await paso(
    c.page,
    'RV · Regresión',
    'Doble clic en cobrar el pedido aprobado (no duplica)',
    async () => {
      if (estado()['rvDescComprobante']) return 'ya cobrado';
      const panel = await empezarCobro(c.page, 'rvDesc');
      await panel.locator('#cj-monto-0').fill('1000');
      await c.page.getByRole('button', { name: 'Cobrar y emitir' }).dblclick();
      await expect(c.page.locator('[role="status"]', { hasText: /emitida a/ }).first()).toBeVisible(
        { timeout: 20000 },
      );
      await c.page.waitForTimeout(1500);
      const l = await apiGet<{ contenido: unknown[] }>(
        c.ctx,
        `/facturacion/comprobantes?texto=${estado()['rvDesc']}`,
      );
      expect(l.contenido.length).toBe(1);
      guardar('rvDescComprobante', 'ok');
      return `comprobantes del pedido: ${l.contenido.length}`;
    },
  );
  await paso(
    c.page,
    'RV · Regresión',
    'Devolución por ítem de la batería (07): pide aprobación',
    async () => {
      if (estado()['rvApDev']) return estado()['rvApDev'];
      await c.page.getByRole('button', { name: 'Devoluciones' }).click();
      await c.page.locator('#dv-comprobante').fill(estado()['rvSerieComprobante']);
      await c.page.getByRole('button', { name: 'Buscar', exact: true }).click();
      await expect(c.page.locator('app-devolucion-caja form.tarjeta')).toContainText(
        estado()['rvSerieComprobante'],
      );
      await c.page.waitForTimeout(300);
      await c.page.locator('#dv-desc').fill('Batería no corresponde al borne del vehículo');
      await c.page.locator('#dv-cant-0').fill('1');
      await c.page.locator('app-devolucion-caja form.tarjeta button[type="submit"]').click();
      await c.page.locator('app-dialogo button[type="submit"]').click();
      const e = await errorPantalla(c.page);
      const apd = e.match(/AP-\d+/)?.[0] ?? '';
      guardar('rvApDev', apd);
      return e.slice(0, 200);
    },
  );
  const apDev = estado()['rvApDev'];
  if (apDev && !estado()['rvDevOk']) {
    await paso(
      s.page,
      'RV · Regresión',
      `Supervisor aprueba la devolución ${apDev} (comentario vacío)`,
      async () => {
        await s.page.goto('/aprobaciones');
        const t = s.page.locator('li.tarjeta', { hasText: apDev });
        await t.getByRole('button', { name: 'Aprobar', exact: true }).click();
        await s.page
          .locator('app-dialogo')
          .getByRole('button', { name: 'Aprobar', exact: true })
          .click();
        return await aviso(s.page, /aprobada/);
      },
    );
    await paso(
      c.page,
      'RV · Regresión',
      `Cajero ejecuta ${apDev}: nota de crédito y la serie vuelve al stock`,
      async () => {
        await c.page.goto('/aprobaciones');
        await c.page.getByRole('button', { name: /Mis solicitudes/ }).click();
        await c.page
          .locator('li.tarjeta', { hasText: apDev })
          .getByRole('button', { name: 'Ejecutar' })
          .click();
        const r = await aviso(c.page, new RegExp(apDev)).catch(
          async () => `ERROR ${await errorPantalla(c.page)}`,
        );
        if (r.startsWith('ERROR')) throw new Error(r);
        guardar('rvDevOk', r);
        const m = await mostrador(s.ctx, 'ELE-000002');
        return `${r}; disponible ELE-000002: ${m.articulos[0].disponible}`;
      },
    );
  }
  // Cierre
  await c.page.goto('/caja/operar');
  await expect(
    c.page.getByRole('heading', { name: /Abrir caja|Cerrar caja/ }).first(),
  ).toBeVisible();
  if (await c.page.getByRole('heading', { name: 'Cerrar caja' }).count())
    await paso(c.page, 'RV · Caja', 'Cerrar CAJA-01 cuadrada e imprimir arqueo', async () => {
      const esperado = (
        await c.page.locator('section.tarjeta p.font-semibold').first().innerText()
      ).replace(/[^\d.]/g, '');
      await c.page.locator('#cj-contado').fill(esperado);
      await c.page.getByRole('button', { name: 'Cerrar caja' }).click();
      await aceptarDialogo(c.page, 'Cerrar caja');
      const b = c.page.locator('[role="status"]', { hasText: /cerrada/ }).first();
      await expect(b).toBeVisible();
      const a4 = await c.page.getByRole('link', { name: 'Imprimir arqueo' }).getAttribute('href');
      return `${(await b.innerText()).replace(/\s+/g, ' ').slice(0, 80)} · ${await archivo(c.ctx, a4!, 'rv-arqueo', 'pdf')}`;
    });
  caso(
    'RV · Consola',
    'Errores de consola (vendedor, supervisor, cajero)',
    v.errores.length + s.errores.length + c.errores.length ? 'FALLA' : 'OK',
    [...v.errores, ...s.errores, ...c.errores].join(' | ').slice(0, 600),
  );
});

test('R2 re-verificación F3/F7 configuración y Juliaca', async ({ browser }) => {
  const a = await sesion(browser, 'admin');
  await a.page.goto('/caja/configuracion');
  await expect(a.page.getByRole('heading', { name: 'Series de comprobantes' })).toBeVisible();
  await a.page.waitForTimeout(1000);
  await paso(
    a.page,
    'RV · F3',
    'Admin: combo Sucursal de series y de cajas con todas las sucursales',
    async () => {
      const o1 = await a.page.locator('#cf-sucursal option').allInnerTexts();
      const o2 = await a.page.locator('#cf-csucursal option').allInnerTexts();
      expect(o1.length).toBeGreaterThan(1);
      return `series: ${o1.join(', ')} · cajas: ${o2.join(', ')}`;
    },
  );
  const serie = async (valor: string, tipo: string, suc: string) => {
    await a.page.locator('#cf-serie').fill(valor);
    await a.page.locator('#cf-tipo').selectOption(tipo);
    await a.page.locator('#cf-sucursal').selectOption({ label: suc });
    await a.page.getByRole('button', { name: 'Agregar serie' }).click();
    await a.page.waitForTimeout(1000);
    const al = a.page.locator('app-error-api [role="alert"]');
    return (await al.count()) ? (await al.first().innerText()).replace(/\s+/g, ' ') : '';
  };
  for (const [v, t, d] of [
    ['X001', 'BOLETA', 'boleta sin B'],
    ['F009', 'RETENCION', 'retención sin R'],
    ['X009', 'GUIA_REMISION', 'guía sin T'],
    ['B001', 'BOLETA', 'duplicada'],
  ]) {
    await paso(a.page, 'RV · F3/F7', `Serie inválida desde la pantalla: ${d} (${v})`, async () => {
      const e = await serie(v, t, 'Matriz Cusco');
      if (!e) throw new Error('sin mensaje');
      if (/retencion |guia_remision/.test(e)) throw new Error(`nombre interno en el mensaje: ${e}`);
      return e;
    });
  }
  for (const [v, t] of [
    ['BD02', 'NOTA_DEBITO'],
    ['FD02', 'NOTA_DEBITO'],
  ]) {
    await paso(
      a.page,
      'RV · F3',
      `Crear serie ${v} (${t}, Tienda Juliaca) desde la pantalla`,
      async () => {
        if (await a.page.getByRole('cell', { name: v, exact: true }).count()) return 'ya existía';
        const e = await serie(v, t, 'Tienda Juliaca');
        await expect(a.page.getByRole('cell', { name: v, exact: true })).toBeVisible();
        return e || 'creada';
      },
    );
  }
  await paso(a.page, 'RV · F7', 'Nueva caja sin series: explica qué falta', async () => {
    await a.page.locator('#cf-codigo').fill('CAJA-99');
    await a.page.locator('#cf-csucursal').selectOption({ index: 0 });
    await a.page.locator('#cf-nombre').fill('Prueba sin series');
    await a.page.getByRole('button', { name: 'Crear caja' }).click();
    await a.page.waitForTimeout(800);
    expect(await a.page.getByText('(CAJA-99)').count()).toBe(0);
    return await errorPantalla(a.page, 5000);
  });
  await foto(a.page, 'rv-configuracion');
  // Juliaca: caja.juliaca entra
  await paso(
    a.page,
    'RV · Juliaca',
    'caja.juliaca puede iniciar sesión y abrir/cerrar CAJA-02',
    async () => {
      const j = await sesion(browser, 'caja.juliaca');
      await j.page.goto('/caja/operar');
      await expect(
        j.page.getByRole('heading', { name: /Abrir caja|Cerrar caja/ }).first(),
      ).toBeVisible();
      if (await j.page.getByRole('heading', { name: 'Abrir caja' }).count()) {
        const o = await j.page.locator('#cj-caja option').allInnerTexts();
        expect(o.join()).not.toContain('CAJA-01');
        await j.page.locator('#cj-monto-apertura').fill('100');
        await j.page.getByRole('button', { name: 'Abrir' }).click();
        await aviso(j.page, /abierta/);
      }
      await j.page
        .locator('#cj-contado')
        .fill(
          (await j.page.locator('section.tarjeta p.font-semibold').first().innerText()).replace(
            /[^\d.]/g,
            '',
          ),
        );
      await j.page.getByRole('button', { name: 'Cerrar caja' }).click();
      await aceptarDialogo(j.page, 'Cerrar caja');
      await expect(j.page.locator('[role="status"]', { hasText: /cerrada/ }).first()).toBeVisible();
      return 'abrió y cerró CAJA-02 cuadrada';
    },
  );
  // ND en Juliaca con la serie nueva
  const ct = await sesion(browser, 'contador');
  await paso(ct.page, 'RV · F3', 'ND sobre B002-00000001 ofrece la serie BD02', async () => {
    await ct.page.goto('/facturacion');
    await ct.page.locator('#fc-texto').fill('B002-00000001');
    await ct.page.getByRole('button', { name: 'Buscar' }).click();
    await ct.page
      .getByRole('link', { name: /B002-00000001/ })
      .first()
      .click();
    await ct.page.getByRole('button', { name: 'Emitir nota de débito' }).click();
    const op = await ct.page.locator('#nd-serie option').allInnerTexts();
    expect(op.join()).toContain('BD02');
    return op.join(', ');
  });
  caso(
    'RV · Consola',
    'Errores de consola (admin, contador)',
    a.errores.length + ct.errores.length ? 'FALLA' : 'OK',
    [...a.errores, ...ct.errores].join(' | ').slice(0, 600),
  );
});
