import { expect, test } from '@playwright/test';

import {
  aceptarDialogo,
  agregarArticulo,
  apiGet,
  archivo,
  aviso,
  caso,
  descargar,
  elegirCliente,
  errorPantalla,
  estado,
  foto,
  guardar,
  paso,
  sesion,
  unico,
} from './ventas-apoyo';

/**
 * QA de VENTAS, CAJA Y FACTURACIÓN ELECTRÓNICA contra el entorno de demo. Cada prueba deja sus casos en
 * /tmp/repuestos-qa-capturas/ventas/casos.jsonl (base del reporte) y no se detiene en la primera falla.
 *   pnpm exec playwright test -c e2e/qa/qa.config.ts e2e/qa/ventas-caja-facturacion.spec.ts [-g "01"]
 */
test.setTimeout(600_000);

interface Lista {
  id: string;
  codigo: string;
  nombre: string;
  margenDefecto: number;
  descuentoMaximo: number;
}

test('01 listas de precios', async ({ browser }) => {
  const P = 'Ventas › Listas de precios';
  const { page, ctx, errores } = await sesion(browser, 'supervisor.cusco');
  await page.goto('/ventas/listas');
  await paso(page, P, 'Ver las listas MOSTRADOR / TALLER / MAYORISTA', async () => {
    for (const n of ['Mostrador', 'Taller', 'Mayorista']) {
      await expect(page.getByRole('button', { name: new RegExp(n, 'i') }).first()).toBeVisible();
    }
    await expect(page.getByText('Por defecto').first()).toBeVisible();
  });
  await paso(
    page,
    P,
    'Abrir MOSTRADOR: margen 40 %, tope 5 %, márgenes por categoría',
    async () => {
      await page
        .getByRole('button', { name: /Mostrador/i })
        .first()
        .click();
      await expect(page.locator('#lp-margen')).toHaveValue('40');
      await expect(page.locator('#lp-descuento')).toHaveValue('5');
      const cats = await page.locator('[id^="lp-cat-"]').count();
      expect(cats).toBeGreaterThan(0);
      return `${cats} categorías con campo de margen`;
    },
  );
  await foto(page, '01-lista-mostrador');

  // Lista nueva propia del QA: margen por categoría y precio fijo.
  const previo = estado()['listaCodigo'];
  const codigo = previo ?? `QA${unico()}`;
  guardar('listaCodigo', codigo);
  if (!previo) {
    await paso(page, P, 'Nueva lista: validación de código vacío', async () => {
      await page.getByRole('button', { name: 'Nueva lista' }).click();
      await page.getByRole('button', { name: 'Guardar lista' }).click();
      const err = await errorPantalla(page, 5_000).catch(() => '(sin mensaje visible)');
      return `Al guardar vacía: ${err}`;
    });
    await paso(page, P, `Crear lista ${codigo} (margen 20 %, tope 8 %, Filtros 18 %)`, async () => {
      await page.locator('#lp-codigo').fill(codigo);
      await page.locator('#lp-nombre').fill(`Flotas corporativas ${codigo}`);
      await page.locator('#lp-margen').fill('20');
      await page.locator('#lp-descuento').fill('8');
      const filtros = page.getByLabel(/Filtros/).first();
      await filtros.fill('18');
      await page.getByRole('button', { name: 'Guardar lista' }).click();
      return await aviso(page);
    });
    await paso(page, P, 'Precio fijo FRE-000001 en la lista nueva (S/ 199.90)', async () => {
      await page.getByRole('button', { name: new RegExp(`Flotas corporativas ${codigo}`) }).click();
      const b = page.getByRole('searchbox', { name: 'Artículo con precio fijo' });
      await b.fill('FRE-000001');
      await page
        .getByRole('button', { name: /FRE-000001/ })
        .first()
        .click();
      await page.locator('#lp-precio').fill('199.90');
      await page.getByRole('button', { name: 'Fijar precio' }).click();
      await expect(page.getByRole('cell', { name: 'FRE-000001' })).toBeVisible();
      await expect(page.getByRole('cell', { name: '199.90' })).toBeVisible();
    });
    await paso(page, P, 'Precio fijo con monto 0 (validación)', async () => {
      const b = page.getByRole('searchbox', { name: 'Artículo con precio fijo' });
      await b.fill('FRE-000002');
      await page
        .getByRole('button', { name: /FRE-000002/ })
        .first()
        .click();
      await page.locator('#lp-precio').fill('0');
      await page.getByRole('button', { name: 'Fijar precio' }).click();
      await page.waitForTimeout(800);
      const fijado = await page.getByRole('cell', { name: 'FRE-000002' }).count();
      if (fijado) throw new Error('Aceptó un precio fijo de S/ 0');
      return 'No se fija un precio 0';
    });
  }

  // Lista de un cliente: SERVICIOS DE MANTENIMIENTO INDUSTRIAL CUSCO pasa a la lista QA.
  await paso(
    page,
    P,
    'Lista de un cliente: asignar la lista nueva a MUNICIPALIDAD DE SAN SEBASTIÁN',
    async () => {
      await elegirCliente(page, '20347787681');
      await expect(page.getByText(/usa/)).toContainText('(por defecto)');
      await page.locator('#lp-asignar').selectOption({ label: `Flotas corporativas ${codigo}` });
      await page.getByRole('button', { name: 'Asignar' }).click();
      await expect(page.getByText(/usa/)).toContainText('(asignada)');
      return await page.getByText(/usa/).innerText();
    },
  );

  // Precio esperado según la regla: costo + margen de la categoría, con IGV, redondeado arriba a 0.10.
  await paso(
    page,
    P,
    'Precio en mostrador con la lista asignada (fijo y por margen de categoría)',
    async () => {
      const listas = await apiGet<Lista[]>(ctx, '/ventas/listas');
      const lista = listas.find((l) => l.codigo === codigo)!;
      const socios = await apiGet<{ contenido: { id: string }[] }>(
        ctx,
        '/socios?texto=20347787681',
      );
      const almacenes = await apiGet<{ id: string; nombre: string; sucursalNombre: string }[]>(
        ctx,
        '/inventario/almacenes',
      );
      const alm = almacenes.find(
        (a) => a.sucursalNombre === 'Matriz Cusco' && a.nombre === 'Almacén principal',
      )!;
      const m = await apiGet<{
        lista: { nombre: string };
        descuentoMaximo: number;
        articulos: { codigo: string; unidades: { unidad: string; precio: number }[] }[];
      }>(
        ctx,
        `/ventas/mostrador?almacenId=${alm.id}&clienteId=${socios.contenido[0].id}&texto=FRE-000001`,
      );
      const p = m.articulos[0].unidades[0].precio;
      expect(m.lista.nombre).toContain(codigo);
      expect(m.descuentoMaximo).toBe(8);
      expect(p).toBe(199.9);
      const f = await apiGet<typeof m>(
        ctx,
        `/ventas/mostrador?almacenId=${alm.id}&clienteId=${socios.contenido[0].id}&texto=FIL-000004`,
      );
      const g = await apiGet<typeof m>(
        ctx,
        `/ventas/mostrador?almacenId=${alm.id}&texto=FIL-000004`,
      );
      return `FRE-000001 = S/ ${p} (precio fijo); FIL-000004: lista QA (18 %) S/ ${f.articulos[0].unidades[0].precio} vs MOSTRADOR (40 %) S/ ${g.articulos[0].unidades[0].precio}; tope ${m.descuentoMaximo} %; lista ${lista.nombre}`;
    },
  );
  await foto(page, '01-lista-qa');

  // El vendedor no edita listas.
  const v = await sesion(browser, 'vendedor.cusco');
  await paso(
    v.page,
    P,
    'vendedor.cusco: sin "Nueva lista" ni "Guardar lista" (solo lectura)',
    async () => {
      await v.page.goto('/ventas/listas');
      await v.page.waitForLoadState('networkidle');
      const visible = await v.page.getByRole('link', { name: /Listas/ }).count();
      expect(await v.page.getByRole('button', { name: 'Nueva lista' }).count()).toBe(0);
      return `pestaña Listas visible: ${visible > 0}`;
    },
  );
  caso(
    P,
    'Errores de consola',
    errores.length + v.errores.length ? 'FALLA' : 'OK',
    [...errores, ...v.errores].join(' | '),
  );
});

test('02 cotizaciones', async ({ browser }) => {
  const P = 'Ventas › Cotizaciones';
  const { page, ctx, errores } = await sesion(browser, 'vendedor.cusco');
  await page.goto('/ventas/cotizaciones');
  await paso(page, P, 'Listado de cotizaciones con filtros y Exportar Excel', async () => {
    await expect(page.locator('#ct-texto')).toBeVisible();
    const opciones = await page.locator('#ct-estado option').allInnerTexts();
    const x = await descargar(
      page,
      page.getByRole('link', { name: 'Exportar Excel' }),
      '02-cotizaciones',
    );
    return `estados: ${opciones.join(', ')}; ${x}`;
  });
  await page.getByRole('link', { name: 'Nueva cotización' }).click();
  await expect(page).toHaveURL(/cotizacion\/nueva/);
  await paso(page, P, 'Guardar sin artículos (validación)', async () => {
    await page.getByRole('button', { name: 'Guardar cotización' }).click();
    return await errorPantalla(page);
  });
  await paso(
    page,
    P,
    'Crear cotización: TALLER EL ROSARIO, factura, 2 artículos, validez 10 días, condiciones',
    async () => {
      await elegirCliente(page, 'ROSARIO');
      await expect(page.locator('#pv-comprobante')).toHaveValue('FACTURA');
      await expect(page.getByText(/Lista de precios: Taller/)).toBeVisible();
      await page.locator('#pv-validez').fill('10');
      await page
        .locator('#pv-condiciones')
        .fill('Pago al contado o crédito 30 días. Entrega inmediata en tienda. Garantía 6 meses.');
      await page.locator('#pv-observacion').fill('Mantenimiento flota Hilux');
      await agregarArticulo(page, 'FRE-000001', 'SET');
      await agregarArticulo(page, 'FIL-000008');
      await page.locator('#pv-cant-1').fill('4');
      await page.locator('#pv-desc-0').fill('5');
      await page.getByRole('button', { name: 'Guardar cotización' }).click();
      const t = await aviso(page);
      await expect(page).toHaveURL(/\/ventas\/cotizacion\/[0-9a-f-]{36}/);
      const numero = (await page.locator('h1 .font-mono').innerText()).trim();
      guardar('cotizacion1', numero);
      guardar('cotizacion1Url', page.url());
      return `${numero}: ${t}`;
    },
  );
  await foto(page, '02-cotizacion-creada');
  await paso(page, P, 'Validez: fecha "válida hasta" = hoy + 10', async () => {
    const txt = await page.getByText(/válida hasta/).innerText();
    const d = new Date(Date.now() + 10 * 86400000).toLocaleDateString('en-GB', {
      timeZone: 'America/Lima',
    });
    expect(txt).toContain(d);
    return txt;
  });
  await paso(page, P, 'Editar cotización (cantidad 4 → 6 en el filtro) y guardar', async () => {
    await page.locator('#pv-cant-1').fill('6');
    await page.getByRole('button', { name: 'Guardar cotización' }).click();
    return await aviso(page);
  });
  const totalCot = (await page.locator('dd.text-lg').innerText()).trim();
  guardar('cotizacion1Total', totalCot);
  await paso(page, P, 'Ver PDF de la cotización', async () => {
    const href = await page.getByRole('link', { name: 'Ver PDF' }).getAttribute('href');
    return await archivo(ctx, href!, '02-cotizacion', 'pdf');
  });
  await paso(page, P, 'Descargar Excel de la cotización', async () =>
    descargar(page, page.getByRole('link', { name: 'Descargar Excel' }), '02-cotizacion'),
  );
  await paso(page, P, `Convertir en pedido respetando el precio (${totalCot})`, async () => {
    await page.getByRole('button', { name: 'Convertir en pedido' }).click();
    await expect(page).toHaveURL(/\/ventas\/pedido\/[0-9a-f-]{36}/, { timeout: 15_000 });
    await expect(page.getByText('Generado desde una')).toBeVisible();
    const totalPed = (await page.locator('dd.text-lg').innerText()).trim();
    const numero = (await page.locator('h1 .font-mono').innerText()).trim();
    guardar('pedidoDesdeCot', numero);
    guardar('pedidoDesdeCotUrl', page.url());
    expect(totalPed).toBe(totalCot);
    return `${numero} total ${totalPed}`;
  });
  await foto(page, '02-pedido-desde-cotizacion');
  await paso(
    page,
    P,
    'La cotización queda "Convertida" con enlace al pedido y sin edición',
    async () => {
      await page.goto(estado()['cotizacion1Url']);
      await expect(page.getByText('convertida en el pedido')).toBeVisible();
      expect(await page.getByRole('button', { name: 'Guardar cotización' }).count()).toBe(0);
      return (await page.locator('h1').innerText()).replace(/\s+/g, ' ');
    },
  );

  // Segunda cotización: se anula.
  await page.goto('/ventas/cotizacion/nueva');
  await paso(page, P, 'Crear y anular una cotización (clientes varios, boleta)', async () => {
    await agregarArticulo(page, 'ACC-000003', 'SET');
    await page.getByRole('button', { name: 'Guardar cotización' }).click();
    await aviso(page);
    await expect(page).toHaveURL(/\/ventas\/cotizacion\/[0-9a-f-]{36}/);
    const numero = (await page.locator('h1 .font-mono').innerText()).trim();
    await page.getByRole('button', { name: 'Anular', exact: true }).click();
    await aceptarDialogo(page, 'Anular cotización', 'Cliente compró en otra tienda');
    await expect(page.locator('h1')).toContainText(/Anulada/i);
    await expect(page.getByText('anulada: Cliente compró en otra tienda')).toBeVisible();
    guardar('cotizacionAnulada', numero);
    return numero;
  });
  await paso(page, P, 'Validez fuera de rango (0 y 61 días)', async () => {
    await page.goto('/ventas/cotizacion/nueva');
    await agregarArticulo(page, 'ACC-000001');
    await page.locator('#pv-validez').fill('0');
    await page.getByRole('button', { name: 'Guardar cotización' }).click();
    const e0 = await errorPantalla(page);
    await page.locator('#pv-validez').fill('61');
    await page.getByRole('button', { name: 'Guardar cotización' }).click();
    const e61 = await errorPantalla(page);
    return `0 → ${e0} / 61 → ${e61}`;
  });
  await paso(page, P, 'Filtro de estado "Vencida" en el listado', async () => {
    await page.goto('/ventas/cotizaciones');
    const opcion = page.locator('#ct-estado option', { hasText: /Vencida/i });
    expect(await opcion.count()).toBeGreaterThan(0);
    await page
      .locator('#ct-estado')
      .selectOption({ label: (await opcion.first().innerText()).trim() });
    await page.getByRole('button', { name: 'Buscar' }).click();
    await page.waitForLoadState('networkidle');
    const filas = await page.locator('tbody tr').allInnerTexts();
    return `vencidas: ${filas.join(' / ').slice(0, 200)}`;
  });
  caso(P, 'Errores de consola', errores.length ? 'FALLA' : 'OK', errores.join(' | '));
});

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

test('03 notas de pedido (mostrador)', async ({ browser }) => {
  const P = 'Ventas › Nota de pedido';
  const { page, ctx, errores } = await sesion(browser, 'vendedor.cusco');
  await page.goto('/ventas/pedido/nuevo');
  await paso(
    page,
    P,
    'Almacén propuesto (S001 · Almacén principal) y clientes varios por defecto',
    async () => {
      await expect(page.locator('#pv-almacen')).not.toHaveValue('');
      const alm = await page.locator('#pv-almacen option:checked').innerText();
      await expect(page.getByText('Sin elegir: clientes varios (boleta).')).toBeVisible();
      await expect(page.locator('#pv-comprobante')).toHaveValue('BOLETA');
      const opciones = await page.locator('#pv-almacen option').allInnerTexts();
      return `${alm}; opciones: ${opciones.join(' | ')}`;
    },
  );
  const busquedas: [string, string][] = [
    ['por código', 'SUS-000001'],
    ['por código de barras', '7750000000335'],
    ['por N.° de parte', '48510-09N40'],
    ['por descripción', 'amortiguador'],
  ];
  for (const [como, texto] of busquedas) {
    await paso(
      page,
      P,
      `Buscar ${como} (${texto}) con disponible y precio por unidad`,
      async () => {
        await page.locator('#pv-buscar').fill(texto);
        await page.getByRole('button', { name: 'Buscar', exact: true }).click();
        const item = page.locator('section li', { hasText: 'SUS-000001' }).first();
        await expect(item).toBeVisible();
        const txt = (await item.innerText()).replace(/\s+/g, ' ');
        expect(txt).toMatch(/disponible \d+/);
        return txt.slice(0, 160);
      },
    );
  }
  await paso(page, P, 'Buscar sin resultados', async () => {
    await page.locator('#pv-buscar').fill('ZZZ-NO-EXISTE');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await expect(page.getByText('Sin resultados.')).toBeVisible();
  });
  await paso(
    page,
    P,
    'Servicio sin precio (SER-000001): "ZZ: sin precio", no se puede agregar',
    async () => {
      await page.locator('#pv-buscar').fill('SER-000001');
      await page.getByRole('button', { name: 'Buscar', exact: true }).click();
      const li = page.locator('section li', { hasText: 'SER-000001' }).first();
      await expect(li).toBeVisible();
      return (await li.innerText()).replace(/\s+/g, ' ');
    },
  );
  await paso(
    page,
    P,
    'Unidades de venta: agregar SUS-000001 por PR (par) y cambiar a NIU',
    async () => {
      await agregarArticulo(page, 'SUS-000001', 'PR');
      const pr = (await page.locator('tbody tr').first().locator('td').nth(4).innerText()).trim();
      await page.locator('#pv-unidad-0').selectOption('NIU');
      await page.waitForTimeout(300);
      const niu = (await page.locator('tbody tr').first().locator('td').nth(4).innerText()).trim();
      return `PR ${pr} → NIU ${niu} (la línea solo trae las unidades con precio)`;
    },
  );
  await paso(page, P, 'Descuento dentro del tope (5 % MOSTRADOR): sin aviso', async () => {
    await page.locator('#pv-desc-0').fill('5');
    await expect(page.getByText('Requiere autorización')).toHaveCount(0);
    await expect(page.getByText(/descuento sin autorización hasta 5 %/)).toBeVisible();
  });
  await paso(page, P, 'Descuento sobre el tope (7 %): aviso "Requiere autorización"', async () => {
    await page.locator('#pv-desc-0').fill('7');
    await expect(page.getByText('Requiere autorización')).toBeVisible();
    await page.locator('#pv-desc-0').fill('0');
  });
  await paso(page, P, 'Cantidad mayor que el disponible: "Sin stock suficiente"', async () => {
    await page.locator('#pv-cant-0').fill('999');
    await expect(page.getByText('Sin stock suficiente')).toBeVisible();
    await page.locator('#pv-cant-0').fill('1');
  });
  await paso(page, P, 'Factura con cliente DNI: aviso y rechazo del servidor', async () => {
    await elegirCliente(page, '45574435');
    await page.locator('#pv-comprobante').selectOption('FACTURA');
    await expect(page.getByText('La factura requiere un cliente con RUC.')).toBeVisible();
    await page.getByRole('button', { name: 'Guardar borrador' }).click();
    return await errorPantalla(page);
  });
  await paso(page, P, 'Boleta > S/ 700 a clientes varios: aviso y rechazo', async () => {
    await page.getByRole('button', { name: 'Clientes varios' }).click();
    await page.locator('#pv-cant-0').fill('3');
    await expect(
      page.getByText('Una boleta de más de S/ 700 debe identificar al comprador (DNI).'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Enviar a caja' }).click();
    return await errorPantalla(page);
  });
  await paso(page, P, 'Elegir cliente RUC cambia a factura automáticamente', async () => {
    await elegirCliente(page, '20045717845');
    await expect(page.locator('#pv-comprobante')).toHaveValue('FACTURA');
    await expect(page.getByText(/Lista de precios: Taller/)).toBeVisible();
  });
  await foto(page, '03-pedido-validaciones');

  // Reserva de stock: lo enviado a caja deja de estar disponible.
  const antes = (await mostrador(ctx, 'FIL-000001')).articulos[0];
  guardar('fil1DisponibleAntes', String(antes.disponible));
  await paso(
    page,
    P,
    `Enviar a caja reserva stock (FIL-000001 disponible ${antes.disponible})`,
    async () => {
      const r = await crearPedido(page, {
        clave: 'pedidoReserva',
        items: [{ q: 'FIL-000001', cant: antes.disponible ?? 1 }],
        obs: 'Reserva de todo el stock de FIL-000001',
      });
      const despues = (await mostrador(ctx, 'FIL-000001')).articulos[0];
      expect(despues.disponible).toBe(0);
      return `${r}; disponible después: ${despues.disponible}`;
    },
  );
  await paso(
    page,
    P,
    'Sin stock: el mostrador ofrece equivalentes disponibles (FIL-000002)',
    async () => {
      await page.goto('/ventas/pedido/nuevo');
      await page.locator('#pv-buscar').fill('FIL-000001');
      await page.getByRole('button', { name: 'Buscar', exact: true }).click();
      await expect(page.getByText('Sin stock. Equivalentes disponibles:')).toBeVisible();
      const li = page.locator('section li', { hasText: 'FIL-000001' }).first();
      await expect(li).toContainText('FIL-000002');
      await foto(page, '03-equivalentes');
      return (await li.innerText()).replace(/\s+/g, ' ').slice(0, 200);
    },
  );
  await paso(page, P, 'Devolver a borrador libera la reserva', async () => {
    await page.goto(estado()['pedidoReservaUrl']);
    await page.getByRole('button', { name: 'Devolver a borrador' }).click();
    const t = await aviso(page);
    await expect(page.locator('h1')).toContainText(/Borrador/i);
    const despues = (await mostrador(ctx, 'FIL-000001')).articulos[0];
    expect(despues.disponible).toBe(antes.disponible);
    return `${t}; disponible: ${despues.disponible}`;
  });
  await paso(page, P, 'Vendedor: botón "Anular" (sin ventas.pedido:anular)', async () => {
    const n = await page.getByRole('button', { name: 'Anular', exact: true }).count();
    return n ? 'El vendedor ve "Anular"' : 'El vendedor no ve "Anular": lo anula el supervisor';
  });
  await paso(page, P, 'Editar borrador (cantidad 1) y guardar', async () => {
    await page.locator('#pv-cant-0').fill('1');
    await page.getByRole('button', { name: 'Guardar borrador' }).click();
    return await aviso(page);
  });

  // Listado
  await paso(
    page,
    P,
    'Listado de pedidos: buscar por número, filtro de estado, "Solo mis pedidos", Excel',
    async () => {
      await page.goto('/ventas/pedidos');
      await page.locator('#pv-texto').fill(estado()['pedidoReserva']);
      await page.getByRole('button', { name: 'Buscar' }).click();
      await expect(page.getByRole('link', { name: estado()['pedidoReserva'] })).toBeVisible();
      await page.locator('#pv-texto').fill('');
      await page.locator('#pv-estado').selectOption({ index: 1 });
      await page.getByRole('checkbox', { name: /Solo mis pedidos/ }).check();
      await page.getByRole('button', { name: 'Buscar' }).click();
      await page.waitForLoadState('networkidle');
      const estados = await page.locator('#pv-estado option').allInnerTexts();
      const x = await descargar(
        page,
        page.getByRole('link', { name: 'Exportar Excel' }),
        '03-pedidos',
      );
      return `estados: ${estados.join(', ')}; ${x}`;
    },
  );
  caso(P, 'Errores de consola', errores.length ? 'FALLA' : 'OK', errores.join(' | '));
});

test('04 descuento sobre el tope con aprobación', async ({ browser }) => {
  const P = 'Aprobaciones › Descuento';
  const v = await sesion(browser, 'vendedor.cusco');
  let ap = '';
  await paso(
    v.page,
    P,
    'Vendedor: pedido con 10 % (tope 5 %) → "Enviado a aprobación (AP-…)"',
    async () => {
      await v.page.goto('/ventas/pedido/nuevo');
      await elegirCliente(v.page, '53340685');
      await agregarArticulo(v.page, 'MOT-000002', 'SET');
      await v.page.locator('#pv-desc-0').fill('10');
      await v.page.getByRole('button', { name: 'Enviar a caja' }).click();
      const e = await errorPantalla(v.page);
      expect(e).toMatch(/Enviado a aprobación \(AP-\d+\)/);
      ap = e.match(/AP-\d+/)![0];
      guardar('apDescuento', ap);
      await foto(v.page, '04-enviado-aprobacion');
      return e;
    },
  );
  await paso(v.page, P, 'Repetir el envío no duplica la solicitud', async () => {
    await v.page.getByRole('button', { name: 'Enviar a caja' }).click();
    const e = await errorPantalla(v.page);
    expect(e).toContain(ap);
    return e;
  });
  // Rechazo: segunda solicitud.
  let apRechazo = '';
  await paso(
    v.page,
    P,
    'Vendedor: segunda solicitud (15 % en una batería) para rechazar',
    async () => {
      await v.page.goto('/ventas/pedido/nuevo');
      await agregarArticulo(v.page, 'ELE-000002');
      await v.page.locator('#pv-desc-0').fill('15');
      await v.page.getByRole('button', { name: 'Guardar borrador' }).click();
      const e = await errorPantalla(v.page);
      apRechazo = e.match(/AP-\d+/)?.[0] ?? '';
      guardar('apRechazo', apRechazo);
      return e;
    },
  );
  await paso(
    v.page,
    P,
    'El vendedor no puede aprobar su propia solicitud (bandeja "Por aprobar")',
    async () => {
      await v.page.goto('/aprobaciones');
      await v.page.waitForLoadState('networkidle');
      const n = await v.page.getByRole('button', { name: 'Aprobar', exact: true }).count();
      expect(n).toBe(0);
    },
  );

  const s = await sesion(browser, 'supervisor.cusco');
  await s.page.goto('/aprobaciones');
  await paso(s.page, P, `Supervisor aprueba ${ap} con comentario`, async () => {
    const tarjeta = s.page.locator('li.tarjeta', { hasText: ap });
    await expect(tarjeta).toBeVisible();
    const resumen = (await tarjeta.innerText()).replace(/\s+/g, ' ');
    await tarjeta.getByRole('button', { name: 'Aprobar' }).click();
    await aceptarDialogo(s.page, 'Aprobar', 'Cliente frecuente, campaña de diciembre');
    const t = await aviso(s.page);
    return `${resumen.slice(0, 200)} → ${t}`;
  });
  await paso(s.page, P, `Supervisor rechaza ${apRechazo}: motivo obligatorio`, async () => {
    const tarjeta = s.page.locator('li.tarjeta', { hasText: apRechazo });
    await tarjeta.getByRole('button', { name: 'Rechazar' }).click();
    const dlg = s.page.locator('app-dialogo');
    await dlg.getByRole('button', { name: 'Rechazar', exact: true }).click();
    await expect(dlg.getByText('Escriba el motivo.')).toBeVisible();
    await aceptarDialogo(s.page, 'Rechazar', 'Descuento excesivo para una batería, máximo 5 %');
    return await aviso(s.page);
  });
  await foto(s.page, '04-supervisor-aprobaciones');

  await paso(
    v.page,
    P,
    `Vendedor ve ${apRechazo} rechazada con motivo, sin "Ejecutar"`,
    async () => {
      await v.page.goto('/aprobaciones');
      await v.page.getByRole('button', { name: /Mis solicitudes/ }).click();
      const t = v.page.locator('li.tarjeta', { hasText: apRechazo });
      await expect(t).toContainText('Descuento excesivo');
      expect(await t.getByRole('button', { name: 'Ejecutar' }).count()).toBe(0);
      return (await t.innerText()).replace(/\s+/g, ' ').slice(0, 220);
    },
  );
  await paso(v.page, P, `Vendedor ejecuta ${ap} desde Mis solicitudes`, async () => {
    const t = v.page.locator('li.tarjeta', { hasText: ap });
    await t.getByRole('button', { name: 'Ejecutar' }).click();
    const msg = await aviso(v.page);
    await foto(v.page, '04-ejecutada');
    return msg;
  });
  await paso(
    v.page,
    P,
    'El pedido queda con el descuento y "autorizado por" el supervisor',
    async () => {
      await v.page.goto('/ventas/pedidos');
      await v.page.locator('#pv-texto').fill('HUAMÁN');
      await v.page.getByRole('button', { name: 'Buscar' }).click();
      const fila = v.page.locator('tbody tr').first();
      await fila.getByRole('link').click();
      await expect(v.page.locator('h1 .font-mono')).toBeVisible();
      const numero = (await v.page.locator('h1 .font-mono').innerText()).trim();
      guardar('pedidoDescuento', numero);
      guardar('pedidoDescuentoUrl', v.page.url());
      const estadoP = (await v.page.locator('h1').innerText()).replace(/\s+/g, ' ');
      await expect(v.page.locator('#pv-desc-0')).toHaveValue('10');
      const cuerpo = (await v.page.locator('main').innerText()).replace(/\s+/g, ' ');
      const autorizado = /autoriz/i.test(cuerpo);
      const p = await apiGet<{ autorizadoPor: string | null; estado: string }>(
        v.ctx,
        `/ventas/pedidos/${v.page.url().split('/').pop()}`,
      );
      if (!autorizado) {
        caso(
          P,
          'Pantalla del pedido muestra "autorizado por"',
          'OBSERVACIÓN',
          `La pantalla no muestra quién autorizó; API autorizadoPor=${p.autorizadoPor}`,
        );
      }
      expect(p.autorizadoPor).toBeTruthy();
      return `${estadoP}; autorizadoPor=${p.autorizadoPor}; estado=${p.estado}`;
    },
  );
  await paso(
    v.page,
    P,
    'Si quedó en borrador, enviarlo a caja (ya autorizado, sin nueva solicitud)',
    async () => {
      const btn = v.page.getByRole('button', { name: 'Enviar a caja' });
      if (await btn.count()) {
        await btn.click();
        const t = await aviso(v.page).catch(async () => await errorPantalla(v.page));
        return `Quedó en borrador tras ejecutar; al enviarlo: ${t}`;
      }
      return 'Ya estaba enviado a caja';
    },
  );
  caso(
    P,
    'Errores de consola',
    v.errores.length + s.errores.length ? 'FALLA' : 'OK',
    [...v.errores, ...s.errores].join(' | '),
  );
});

test('05 pedidos para caja (vendedor.cusco)', async ({ browser }) => {
  const P = 'Ventas › Nota de pedido';
  const { page, errores } = await sesion(browser, 'vendedor.cusco');
  const e = estado();
  const pedidos: [string, Parameters<typeof crearPedido>[1]][] = [
    [
      'efectivo con vuelto (clientes varios, boleta)',
      {
        clave: 'pEfectivo',
        items: [
          { q: 'ACC-000005', cant: 2 },
          { q: 'ELE-000004', cant: 4 },
        ],
      },
    ],
    [
      'tarjeta (DNI, boleta)',
      {
        clave: 'pTarjeta',
        cliente: '76671545',
        items: [
          { q: 'SUS-000005', unidad: 'PR' },
          { q: 'FRE-000005', cant: 2 },
        ],
      },
    ],
    [
      'Yape/Plin (DNI, boleta)',
      { clave: 'pYape', cliente: '42997019', items: [{ q: 'ACC-000001' }] },
    ],
    [
      'transferencia (RUC con lista QA, factura)',
      {
        clave: 'pTransf',
        cliente: '20347787681',
        items: [{ q: 'FRE-000001', unidad: 'SET', cant: 2 }],
      },
    ],
    [
      'mixto efectivo + tarjeta (RUC, factura)',
      { clave: 'pMixto', cliente: '20045717845', items: [{ q: 'SUS-000003', cant: 2 }] },
    ],
    [
      'crédito bloqueado por deuda vencida (CONSTRUCTORA VALLE SAGRADO)',
      { clave: 'pCredVencido', cliente: '20267147516', items: [{ q: 'MOT-000003' }] },
    ],
    [
      'crédito sin línea (REPUESTOS Y SERVICIOS PUNO)',
      { clave: 'pSinCredito', cliente: '20627010797', items: [{ q: 'MOT-000005', cant: 2 }] },
    ],
    [
      'factura > S/ 700 para retención (INKA EXPRESS)',
      { clave: 'pRetencion', cliente: '20317784865', items: [{ q: 'ELE-000006' }] },
    ],
    [
      'boleta > S/ 700 con DNI (QUISPE MAMANI)',
      { clave: 'pBoleta700', cliente: '45574435', items: [{ q: 'ELE-000001', cant: 2 }] },
    ],
    [
      'boleta > S/ 700 con DNI, sin series (CONDORI APAZA)',
      { clave: 'pBoleta700b', cliente: '56632100', items: [{ q: 'MOT-000003', cant: 2 }] },
    ],
    [
      'doble clic en cobrar (clientes varios)',
      { clave: 'pDoble', items: [{ q: 'ACC-000004', cant: 3 }] },
    ],
    [
      'para anular boleta (DNI TTITO)',
      { clave: 'pAnulaBoleta', cliente: '48108019', items: [{ q: 'ELE-000003', cant: 2 }] },
    ],
    [
      'para anular factura (RUC TAXIS)',
      { clave: 'pAnulaFactura', cliente: '20045717845', items: [{ q: 'FIL-000005' }] },
    ],
    [
      'para devolución parcial (RUC TAXIS, factura)',
      {
        clave: 'pDevolucion',
        cliente: '20045717845',
        items: [
          { q: 'SUS-000004', cant: 4 },
          { q: 'FIL-000006', cant: 2 },
        ],
      },
    ],
    [
      'para anular por supervisor',
      { clave: 'pSupervisorAnula', cliente: '63974684', items: [{ q: 'ACC-000002' }] },
    ],
  ];
  for (const [nombre, datos] of pedidos) {
    if (e[datos.clave]) continue;
    await paso(page, P, `Pedido ${nombre}: enviar a caja`, async () => crearPedido(page, datos));
  }
  await paso(
    page,
    P,
    'Pedido desde cotización (crédito TALLER EL ROSARIO): enviar a caja',
    async () => {
      await page.goto(estado()['pedidoDesdeCotUrl']);
      const btn = page.getByRole('button', { name: 'Enviar a caja' });
      if (!(await btn.count())) return 'ya estaba en caja';
      await btn.click();
      return await aviso(page);
    },
  );
  await paso(
    page,
    P,
    `Cancelar la solicitud repetida ${'AP-00000003'} (Mis solicitudes › Cancelar)`,
    async () => {
      await page.goto('/aprobaciones');
      await page.getByRole('button', { name: /Mis solicitudes/ }).click();
      const t = page.locator('li.tarjeta', { hasText: 'AP-00000003' });
      if (!(await t.getByRole('button', { name: 'Cancelar' }).count()))
        return 'ya no está pendiente';
      await t.getByRole('button', { name: 'Cancelar' }).click();
      await aceptarDialogo(page, 'Cancelar solicitud');
      return await aviso(page);
    },
  );
  caso(
    P,
    'Errores de consola (pedidos para caja)',
    errores.length ? 'FALLA' : 'OK',
    errores.join(' | '),
  );

  // El supervisor anula un pedido en caja.
  const s = await sesion(browser, 'supervisor.cusco');
  await paso(
    s.page,
    P,
    'Supervisor anula un pedido en caja (libera reserva) con motivo',
    async () => {
      await s.page.goto(estado()['pSupervisorAnulaUrl']);
      await s.page.getByRole('button', { name: 'Anular', exact: true }).click();
      await aceptarDialogo(s.page, 'Anular pedido', 'Cliente desistió de la compra');
      await expect(s.page.locator('h1')).toContainText(/Anulado/i);
      return await aviso(s.page);
    },
  );
});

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

test('06 caja: apertura y cobros con cada medio', async ({ browser }) => {
  const P = 'Caja › Operar';
  const { page, ctx, errores } = await sesion(browser, 'caja.cusco');
  await page.goto('/caja/operar');
  await page.waitForLoadState('networkidle');
  if (await page.getByRole('heading', { name: 'Abrir caja' }).count()) {
    await paso(page, P, 'Abrir caja: solo CAJA-01 (su sucursal) en la lista', async () => {
      const opciones = await page.locator('#cj-caja option').allInnerTexts();
      expect(opciones.join()).toContain('CAJA-01');
      expect(opciones.join()).not.toContain('CAJA-02');
      return opciones.join(' | ');
    });
    await paso(page, P, 'Abrir caja con monto negativo (validación)', async () => {
      await page.locator('#cj-monto-apertura').fill('-10');
      await page.getByRole('button', { name: 'Abrir' }).click();
      await page.waitForTimeout(800);
      const sigue = await page.getByRole('heading', { name: 'Abrir caja' }).count();
      expect(sigue).toBe(1);
      return 'No abre con monto negativo';
    });
    await paso(page, P, 'Abrir CAJA-01 con S/ 200.00 de sencillo', async () => {
      await page.locator('#cj-monto-apertura').fill('200');
      await page.getByRole('button', { name: 'Abrir' }).click();
      const t = await aviso(page);
      await expect(page.getByText(/con S\/ 200.00/)).toBeVisible();
      const num = (await page.locator('section.tarjeta .font-mono').first().innerText()).trim();
      guardar('sesionCusco', num);
      return `${t} ${num}`;
    });
  }
  await foto(page, '06-caja-abierta');
  await paso(
    page,
    P,
    'Pedidos en caja: lista con número, cliente, comprobante, vendedor y total',
    async () => {
      const n = await page.getByRole('button', { name: 'Cobrar' }).count();
      expect(n).toBeGreaterThan(5);
      return `${n} pedidos esperando`;
    },
  );

  // Efectivo con vuelto
  if (!estado()['pEfectivoComprobante'])
    await paso(page, P, 'Cobrar en efectivo con vuelto (recibe S/ 150)', async () => {
      const panel = await empezarCobro(page, 'pEfectivo');
      await panel.locator('#cj-monto-0').fill('150');
      await expect(panel.getByText('Vuelto')).toBeVisible();
      const vuelto = (await panel.locator('dd').last().innerText()).trim();
      const t = await cobrarYEmitir(page, 'pEfectivo');
      expect(t).toMatch(/Vuelto: S\/ \d/);
      return `panel vuelto ${vuelto}; ${t}`;
    });
  await foto(page, '06-cobro-efectivo');
  await paso(page, P, 'Imprimir ticket 80 mm del cobro (PDF)', async () => {
    const href = await page.getByRole('link', { name: /Imprimir ticket/ }).getAttribute('href');
    guardar('urlTicket', href!);
    return `${href} → ${await archivo(ctx, href!, '06-ticket80', 'pdf')}`;
  });
  await paso(page, P, 'PDF A4 del cobro', async () => {
    const href = await page.getByRole('link', { name: 'PDF A4' }).getAttribute('href');
    return await archivo(ctx, href!, '06-a4', 'pdf');
  });
  for (const f of ['TICKET_58', 'A5']) {
    await paso(page, P, `Impresión en formato ${f} (misma URL con formato=${f})`, async () => {
      const href = estado()['urlTicket'].replace(/formato=[A-Z0-9_]+/, `formato=${f}`);
      return await archivo(ctx, href, `06-${f}`, 'pdf');
    });
  }

  if (!estado()['pTarjetaComprobante']) {
    await paso(page, P, 'Tarjeta por más del total (validación: no da vuelto)', async () => {
      const panel = await empezarCobro(page, 'pTarjeta');
      await panel.locator('#cj-medio-0').selectOption('TARJETA');
      await panel.locator('#cj-monto-0').fill('200');
      await panel.locator('#cj-ref-0').fill('VISA-483920');
      await page.getByRole('button', { name: 'Cobrar y emitir' }).click();
      return await errorPantalla(page);
    });
    await paso(page, P, 'Cobrar con tarjeta (N.° de operación)', async () => {
      const panel = page.getByRole('region', { name: /Cobrar PV-/ });
      await panel.locator('#cj-monto-0').fill(estado()['pTarjetaTotal'].replace(/[^\d.]/g, ''));
      return await cobrarYEmitir(page, 'pTarjeta');
    });
  }
  if (!estado()['pYapeComprobante'])
    await paso(page, P, 'Cobrar con Yape / Plin', async () => {
      const panel = await empezarCobro(page, 'pYape');
      await panel.locator('#cj-medio-0').selectOption('YAPE_PLIN');
      await panel.locator('#cj-ref-0').fill('YP-77120934');
      return await cobrarYEmitir(page, 'pYape');
    });
  if (!estado()['pTransfComprobante'])
    await paso(page, P, 'Cobrar factura con transferencia', async () => {
      const panel = await empezarCobro(page, 'pTransf');
      await panel.locator('#cj-medio-0').selectOption('TRANSFERENCIA');
      await panel.locator('#cj-ref-0').fill('BCP-000918273');
      return await cobrarYEmitir(page, 'pTransf');
    });
  if (!estado()['pMixtoComprobante'])
    await paso(
      page,
      P,
      'Cobro mixto: S/ 100 en efectivo + resto con tarjeta ("+ Otro medio de pago")',
      async () => {
        const panel = await empezarCobro(page, 'pMixto');
        await panel.locator('#cj-monto-0').fill('100');
        await expect(panel.getByText('Falta')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Cobrar y emitir' })).toBeDisabled();
        await panel.getByRole('button', { name: '+ Otro medio de pago' }).click();
        await expect(panel.locator('#cj-medio-1')).toHaveValue('TARJETA');
        const resto = await panel.locator('#cj-monto-1').inputValue();
        await panel.locator('#cj-ref-1').fill('MC-220011');
        return `resto propuesto ${resto}; ${await cobrarYEmitir(page, 'pMixto')}`;
      },
    );

  // Crédito
  await paso(
    page,
    P,
    'Crédito a cliente con deuda vencida: bloqueado; el cajero no ve "Autorizo…"',
    async () => {
      const panel = await empezarCobro(page, 'pCredVencido');
      await panel.locator('#cj-medio-0').selectOption('CREDITO');
      await expect(panel.getByText(/quedan como deuda del cliente/)).toBeVisible();
      const autorizo = await panel.getByText('Autorizo si supera el límite').count();
      await page.getByRole('button', { name: 'Cobrar y emitir' }).click();
      const e = await errorPantalla(page);
      await page.getByRole('button', { name: 'Cancelar' }).first().click();
      return `checkbox autorizar visible: ${autorizo > 0}; ${e}`;
    },
  );
  await paso(page, P, 'Crédito a cliente sin línea de crédito: rechazado', async () => {
    const panel = await empezarCobro(page, 'pSinCredito');
    await panel.locator('#cj-medio-0').selectOption('CREDITO');
    await page.getByRole('button', { name: 'Cobrar y emitir' }).click();
    const e = await errorPantalla(page);
    await panel.locator('#cj-medio-0').selectOption('EFECTIVO');
    const t = await cobrarYEmitir(page, 'pSinCredito');
    return `${e} → cobrado en efectivo: ${t}`;
  });
  if (!estado()['pedidoDesdeCotComprobante'])
    await paso(
      page,
      P,
      'Cobro al crédito dentro del límite (TALLER EL ROSARIO, 30 días)',
      async () => {
        const panel = await empezarCobro(page, 'pedidoDesdeCot');
        await panel.locator('#cj-medio-0').selectOption('CREDITO');
        const t = await cobrarYEmitir(page, 'pedidoDesdeCot');
        expect(t).toMatch(/Al crédito: S\//);
        return t;
      },
    );

  // Retención del cliente agente
  if (!estado()['pRetencionComprobante'] && !estado()['retencionProbada'])
    await paso(page, P, 'Factura > S/ 700: botón "retener 3 %" y cobro con retención', async () => {
      const panel = await empezarCobro(page, 'pRetencion');
      const boton = panel.getByRole('button', { name: /retener 3 %/ });
      await expect(boton).toBeVisible();
      await boton.click();
      await expect(panel.locator('#cj-medio-1')).toHaveValue('RETENCION');
      const ret = await panel.locator('#cj-monto-1').inputValue();
      await page.getByRole('button', { name: 'Cobrar y emitir' }).click();
      const e = await errorPantalla(page).catch(() => '');
      guardar('retencionProbada', '1');
      if (e) {
        caso(
          P,
          'Retención IGV en el cobro a cliente no marcado como agente',
          'OBSERVACIÓN',
          `El botón aparece para cualquier factura > S/ 700; retención propuesta S/ ${ret}; el servidor responde: ${e}`,
        );
        await panel.getByRole('button', { name: 'Quitar' }).last().click();
        await panel.locator('#cj-medio-0').selectOption('TRANSFERENCIA');
        await panel.locator('#cj-monto-0').fill(estado()['pRetencionTotal'].replace(/[^\d.]/g, ''));
        await panel.locator('#cj-ref-0').fill('IBK-5512093');
        return `Sin retención (cliente no agente): ${await cobrarYEmitir(page, 'pRetencion')}`;
      }
      const banner = page.locator('[role="status"]', { hasText: /emitida a/ }).first();
      return (await banner.innerText()).replace(/\s+/g, ' ');
    });
  if (!estado()['pBoleta700bComprobante'])
    await paso(page, P, 'Boleta > S/ 700 con DNI en efectivo (recibe S/ 1,100)', async () => {
      const panel = await empezarCobro(page, 'pBoleta700b');
      await panel.locator('#cj-monto-0').fill('1100');
      return await cobrarYEmitir(page, 'pBoleta700b');
    });

  // Idempotencia
  if (!estado()['pDobleComprobante'])
    await paso(page, P, 'Doble clic en "Cobrar y emitir" no duplica el comprobante', async () => {
      await empezarCobro(page, 'pDoble');
      await page.getByRole('button', { name: 'Cobrar y emitir' }).dblclick();
      const banner = page.locator('[role="status"]', { hasText: /emitida a/ }).first();
      await expect(banner).toBeVisible({ timeout: 20_000 });
      const comp = (await banner.innerText()).match(/[BF]\d{3}-\d+/)![0];
      guardar('pDobleComprobante', comp);
      await page.waitForTimeout(1500);
      const lista = await apiGet<{ contenido: { comprobante: string }[] }>(
        ctx,
        `/facturacion/comprobantes?texto=${estado()['pDoble']}`,
      );
      expect(lista.contenido.length).toBe(1);
      const e = await page.locator('app-error-api [role="alert"]').count();
      return `${comp}; comprobantes del pedido: ${lista.contenido.length}; error visible: ${e > 0}`;
    });

  // Al cobrar el pedido con descuento aprobado
  if (!estado()['pedidoDescuentoComprobante'])
    await paso(page, P, 'Cobrar el pedido con descuento autorizado (PV con AP)', async () => {
      const panel = await empezarCobro(page, 'pedidoDescuento');
      await panel.locator('#cj-medio-0').selectOption('YAPE_PLIN');
      await panel.locator('#cj-ref-0').fill('PL-99812');
      return await cobrarYEmitir(page, 'pedidoDescuento');
    });

  // Movimientos de efectivo
  await paso(page, P, 'Movimiento sin monto ni motivo (validación)', async () => {
    await page.getByRole('button', { name: 'Registrar', exact: true }).click();
    await page.waitForTimeout(500);
    const invalidos = await page.locator('#cj-mmonto.ng-invalid, #cj-mmotivo.ng-invalid').count();
    expect(invalidos).toBe(2);
    return 'Campos marcados inválidos, no se envía';
  });
  if (!estado()['egreso']) {
    await paso(page, P, 'Egreso S/ 25.50 (útiles de limpieza)', async () => {
      await page.locator('#cj-mtipo').selectOption('EGRESO');
      await page.locator('#cj-mmonto').fill('25.50');
      await page.locator('#cj-mmotivo').fill('Compra de útiles de limpieza para la tienda');
      await page.getByRole('button', { name: 'Registrar', exact: true }).click();
      guardar('egreso', '25.50');
      return await aviso(page, /Egreso/);
    });
    await paso(page, P, 'Ingreso S/ 100.00 (sencillo de bóveda)', async () => {
      await page.locator('#cj-mtipo').selectOption('INGRESO');
      await page.locator('#cj-mmonto').fill('100');
      await page.locator('#cj-mmotivo').fill('Sencillo traído de bóveda');
      await page.getByRole('button', { name: 'Registrar', exact: true }).click();
      return await aviso(page, /Ingreso/);
    });
  }
  await paso(page, P, 'Resumen de la sesión (cobros, efectivo en caja)', async () => {
    const r = (await page.locator('section.tarjeta').first().innerText()).replace(/\s+/g, ' ');
    return r;
  });
  await foto(page, '06-caja-tras-cobros');
  caso(P, 'Errores de consola (cobros)', errores.length ? 'FALLA' : 'OK', errores.join(' | '));
});

test('07 caja: abonos, pagos a proveedores y devoluciones', async ({ browser }) => {
  const P = 'Caja › Operar';
  const { page, ctx, errores } = await sesion(browser, 'caja.cusco');
  await page.goto('/caja/operar');
  await page.waitForLoadState('networkidle');
  for (const clave of ['pAnulaBoleta', 'pAnulaFactura', 'pDevolucion']) {
    if (!estado()[`${clave}Comprobante`])
      await paso(page, P, `Cobrar ${clave} en efectivo`, async () => {
        await empezarCobro(page, clave);
        return await cobrarYEmitir(page, clave);
      });
  }

  // Abonos
  const PA = 'Caja › Abonos de crédito';
  await page.getByRole('button', { name: 'Abonos de crédito' }).click();
  await paso(page, PA, 'Buscar cuentas por cobrar iniciales (AUTOSERVICIOS JULIACA)', async () => {
    await page.locator('#ab-texto').fill('AUTOSERVICIOS');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    const li = page.locator('li', { hasText: 'F001-00004102' });
    await expect(li).toBeVisible();
    return (await li.innerText()).replace(/\s+/g, ' ');
  });
  await paso(page, PA, 'Abono mayor que el saldo (validación)', async () => {
    await page
      .locator('li', { hasText: 'F001-00004102' })
      .getByRole('button', { name: 'Abonar' })
      .click();
    await page.locator('#ab-monto').fill('99999');
    await page.getByRole('button', { name: 'Registrar abono' }).click();
    return await errorPantalla(page);
  });
  if (!estado()['abono1'])
    await paso(page, PA, 'Abono S/ 300 en efectivo a la cuenta inicial F001-00004102', async () => {
      await page.locator('#ab-monto').fill('300');
      await page.getByRole('button', { name: 'Registrar abono' }).click();
      guardar('abono1', '300');
      return await aviso(page, /bono|AB-/);
    });
  if (!estado()['abono2'])
    await paso(
      page,
      PA,
      'Abono S/ 200 por transferencia a la factura al crédito del día (TALLER EL ROSARIO)',
      async () => {
        await page.locator('#ab-texto').fill(estado()['pedidoDesdeCotComprobante']);
        await page.getByRole('button', { name: 'Buscar', exact: true }).click();
        await page
          .locator('li', { hasText: estado()['pedidoDesdeCotComprobante'] })
          .getByRole('button', { name: 'Abonar' })
          .click();
        await page.locator('#ab-medio').selectOption('TRANSFERENCIA');
        await page.locator('#ab-monto').fill('200');
        await page.locator('#ab-ref').fill('BBVA-7781');
        await page.getByRole('button', { name: 'Registrar abono' }).click();
        guardar('abono2', '200');
        return await aviso(page, /bono|AB-/);
      },
    );

  // Pagos a proveedores
  const PP = 'Caja › Pagos a proveedores';
  await page.getByRole('button', { name: 'Pagos a proveedores' }).click();
  await paso(
    page,
    PP,
    'Buscar deudas: las de S/ 2,000 o más salen "Por banco" (bancarización)',
    async () => {
      await page.locator('#pv-texto').fill('');
      await page.getByRole('button', { name: 'Buscar', exact: true }).click();
      await expect(page.getByText('Por banco').first()).toBeVisible();
      const banco = await page.getByText('Por banco').count();
      const items = (await page.locator('ul li').allInnerTexts())
        .map((x) => x.replace(/\s+/g, ' '))
        .join(' / ');
      expect(banco).toBeGreaterThan(0);
      return `${banco} por banco; ${items.slice(0, 400)}`;
    },
  );
  if (!estado()['pagoRetencion'])
    await paso(
      page,
      PP,
      'Pagar en efectivo F010-00004521 (S/ 1,416, sujeta a retención): se entrega el 97 %',
      async () => {
        await page
          .locator('li', { hasText: 'F010-4521' })
          .getByRole('button', { name: 'Pagar' })
          .click();
        await expect(page.locator('#pv-monto')).toHaveValue('1416');
        await page.getByRole('button', { name: 'Pagar y registrar egreso' }).click();
        const t = await aviso(page, /Pagado|Pago/);
        guardar('pagoRetencion', t);
        expect(t).toContain('42.48');
        expect(t).toContain('1373.52');
        return t;
      },
    );
  if (!estado()['pagoParcial'])
    await paso(
      page,
      PP,
      'Pago parcial S/ 200 de F010-00004522 (S/ 495.60, sin retención)',
      async () => {
        const tras = await page.locator('li', { hasText: 'F010-' }).count();
        caso(
          PP,
          'Tras registrar un pago la lista de deudas queda vacía (hay que volver a Buscar)',
          tras ? 'OK' : 'OBSERVACIÓN',
          `filas visibles tras el pago anterior: ${tras}`,
        );
        await page.getByRole('button', { name: 'Buscar', exact: true }).click();
        await page
          .locator('li', { hasText: 'F010-4522' })
          .getByRole('button', { name: 'Pagar' })
          .click();
        await page.locator('#pv-monto').fill('200');
        await page.getByRole('button', { name: 'Pagar y registrar egreso' }).click();
        const t = await aviso(page, /Pagado|Pago/);
        guardar('pagoParcial', t);
        return t;
      },
    );

  // Devoluciones (el cajero no tiene caja.devolucion:aprobar → aprobación)
  const PD = 'Caja › Devoluciones';
  await page.getByRole('button', { name: 'Devoluciones' }).click();
  await paso(page, PD, 'Buscar comprobante inexistente', async () => {
    await page.locator('#dv-comprobante').fill('B001-99999');
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    return await errorPantalla(page);
  });
  const pedir = async (
    clave: string,
    motivo: string,
    sustento: string,
    cant?: [number, number],
  ) => {
    await page.locator('#dv-comprobante').fill(estado()[`${clave}Comprobante`]);
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await expect(page.locator('app-devolucion-caja form.tarjeta')).toContainText(
      estado()[`${clave}Comprobante`],
    );
    await page.waitForTimeout(300);
    await page.locator('#dv-motivo').selectOption(motivo);
    await page.locator('#dv-desc').fill(sustento);
    if (cant) await page.locator(`#dv-cant-${cant[0]}`).fill(String(cant[1]));
    const info = (await page.locator('app-devolucion-caja form.tarjeta').innerText()).replace(
      /\s+/g,
      ' ',
    );
    await page.locator('app-devolucion-caja form.tarjeta button[type="submit"]').click();
    await page.locator('app-dialogo button[type="submit"]').click();
    const e = await errorPantalla(page);
    const ap = e.match(/AP-\d+/)?.[0] ?? '';
    guardar(`ap_${clave}`, ap);
    return `${info.slice(0, 250)} → ${e.slice(0, 250)}`;
  };
  if (!estado()['ap_pDevolucion'])
    await paso(
      page,
      PD,
      'Devolución parcial por ítem (07): 1 de 4 SUS-000004 → pide aprobación',
      () => pedir('pDevolucion', '07', 'Terminal no corresponde al modelo del vehículo', [0, 1]),
    );
  if (!estado()['ap_pAnulaBoleta'])
    await paso(page, PD, 'Anulación total de boleta del día (01) → pide aprobación', () =>
      pedir('pAnulaBoleta', '01', 'Error en el registro de la venta'),
    );
  if (!estado()['ap_pAnulaFactura'])
    await paso(page, PD, 'Anulación de factura del día (01) → pide aprobación', () =>
      pedir('pAnulaFactura', '01', 'Cliente anuló el pedido'),
    );
  await foto(page, '07-devolucion-aprobacion');

  const s = await sesion(browser, 'supervisor.cusco');
  await s.page.goto('/aprobaciones');
  for (const clave of ['pDevolucion', 'pAnulaBoleta', 'pAnulaFactura']) {
    const ap = estado()[`ap_${clave}`];
    if (!ap) continue;
    await paso(
      s.page,
      'Aprobaciones › Devolución',
      `Supervisor aprueba ${ap} (${clave})`,
      async () => {
        const t = s.page.locator('li.tarjeta', { hasText: ap });
        await expect(t).toBeVisible();
        if (!(await t.getByRole('button', { name: 'Aprobar', exact: true }).count()))
          return 'ya resuelta';
        const txt = (await t.innerText()).replace(/\s+/g, ' ');
        await t.getByRole('button', { name: 'Aprobar', exact: true }).click();
        const dlg = s.page.locator('app-dialogo');
        await dlg.getByRole('button', { name: 'Aprobar', exact: true }).click();
        const exige = await dlg
          .getByText('Escriba el motivo.')
          .isVisible()
          .catch(() => false);
        if (exige)
          caso(
            'Aprobaciones',
            'Aprobar con "Comentario (opcional)" vacío',
            'FALLA',
            'El diálogo exige texto ("Escriba el motivo.") aunque la etiqueta dice opcional',
          );
        await aceptarDialogo(s.page, 'Aprobar', 'Verificado con el cliente en tienda');
        return `${txt.slice(0, 200)} → ${await aviso(s.page)}`;
      },
    );
  }
  const stockAntes = (await mostrador(s.ctx, 'SUS-000004')).articulos[0].disponible;
  await page.goto('/aprobaciones');
  await page.getByRole('button', { name: /Mis solicitudes/ }).click();
  for (const clave of ['pDevolucion', 'pAnulaBoleta', 'pAnulaFactura']) {
    const ap = estado()[`ap_${clave}`];
    if (!ap || estado()[`ej_${clave}`]) continue;
    await paso(
      page,
      'Aprobaciones › Devolución',
      `Cajero ejecuta ${ap} (${clave}) con la caja abierta`,
      async () => {
        const t = page.locator('li.tarjeta', { hasText: ap });
        await t.getByRole('button', { name: 'Ejecutar' }).click();
        const r = await aviso(page, new RegExp(ap)).catch(
          async () => `ERROR: ${await errorPantalla(page)}`,
        );
        guardar(`ej_${clave}`, r);
        if (r.startsWith('ERROR')) throw new Error(r);
        return r;
      },
    );
  }
  await paso(
    page,
    PD,
    'El stock vuelve al almacén tras la devolución por ítem (SUS-000004 +1)',
    async () => {
      const despues = (await mostrador(s.ctx, 'SUS-000004')).articulos[0].disponible;
      return `antes ${stockAntes} → después ${despues}`;
    },
  );
  await paso(page, PD, 'Notas de crédito y bajas generadas (API comprobantes)', async () => {
    const l = await apiGet<{
      contenido: {
        tipo: string;
        comprobante: string;
        estado: string;
        total: number;
        origenNumero: string;
      }[];
    }>(ctx, '/facturacion/comprobantes?tipo=NOTA_CREDITO');
    const r = l.contenido
      .map((c) => `${c.comprobante} ${c.estado} ${c.total} (${c.origenNumero})`)
      .join('; ');
    for (const k of ['pAnulaBoleta', 'pAnulaFactura']) {
      const c = await apiGet<{ contenido: { id: string; estado: string }[] }>(
        ctx,
        `/facturacion/comprobantes?texto=${estado()[`${k}Comprobante`]}`,
      );
      const d = await apiGet<{ estado: string; baja: unknown }>(
        ctx,
        `/facturacion/comprobantes/${c.contenido[0].id}`,
      );
      caso(
        PD,
        `Estado de ${estado()[`${k}Comprobante`]} tras anular`,
        'OK',
        `${d.estado}; baja: ${JSON.stringify(d.baja)}`,
      );
    }
    return r || 'sin notas';
  });
  caso(
    P,
    'Errores de consola (abonos/pagos/devoluciones)',
    errores.length + s.errores.length ? 'FALLA' : 'OK',
    [...errores, ...s.errores].join(' | '),
  );
});

test('08 caja: cierre con diferencia, arqueo y sesiones', async ({ browser }) => {
  const P = 'Caja › Cierre';
  // Pedidos que no se pueden cobrar (artículos con serie / crédito bloqueado): los anula el supervisor.
  const s = await sesion(browser, 'supervisor.cusco');
  for (const clave of ['pRetencion', 'pBoleta700', 'pCredVencido']) {
    await paso(
      s.page,
      'Ventas › Nota de pedido',
      `Supervisor anula ${estado()[clave]} (${clave}) que quedó en caja`,
      async () => {
        await s.page.goto(estado()[`${clave}Url`]);
        await expect(s.page.locator('h1 .font-mono')).toBeVisible();
        await s.page.waitForLoadState('networkidle');
        const b = s.page.getByRole('button', { name: 'Anular', exact: true });
        if (!(await b.count())) return 'ya no está en caja';
        await b.click();
        await aceptarDialogo(
          s.page,
          'Anular pedido',
          clave === 'pCredVencido'
            ? 'Crédito bloqueado por deuda vencida'
            : 'No se puede cobrar: el artículo exige número de serie y la caja no lo pide',
        );
        await expect(s.page.locator('h1')).toContainText(/Anulado/i);
        return 'Pedido anulado';
      },
    );
  }
  const { page, ctx, errores } = await sesion(browser, 'caja.cusco');
  await page.goto('/caja/operar');
  await page.waitForLoadState('networkidle');
  if (await page.getByRole('heading', { name: 'Cerrar caja' }).count()) {
    const esperado = Number(
      (await page.locator('section.tarjeta p.font-semibold').first().innerText()).replace(
        /[^\d.]/g,
        '',
      ),
    );
    guardar('esperadoCusco', String(esperado));
    await paso(
      page,
      P,
      'Contado − S/ 10: muestra "Faltante: S/ 10.00" antes de cerrar',
      async () => {
        await page.locator('#cj-contado').fill((esperado - 10).toFixed(2));
        await expect(page.getByText('Faltante: S/ 10.00')).toBeVisible();
        await page.locator('#cj-contado').fill(esperado.toFixed(2));
        await expect(page.getByText('Cuadra.')).toBeVisible();
        await page.locator('#cj-contado').fill((esperado - 10).toFixed(2));
        return `esperado S/ ${esperado}`;
      },
    );
    await paso(
      page,
      P,
      'Cerrar caja: confirmación con esperado/contado/diferencia; cancelar no cierra',
      async () => {
        await page.locator('#cj-obs').fill('Faltante de S/ 10 por vuelto mal entregado');
        await page.getByRole('button', { name: 'Cerrar caja' }).click();
        const dlg = page.locator('app-dialogo');
        const txt = (await dlg.innerText()).replace(/\s+/g, ' ');
        await dlg.getByRole('button', { name: 'Cancelar' }).click();
        await expect(page.getByRole('heading', { name: 'Cerrar caja' })).toBeVisible();
        return txt;
      },
    );
    await paso(page, P, 'Cerrar caja con faltante de S/ 10', async () => {
      await page.getByRole('button', { name: 'Cerrar caja' }).click();
      await aceptarDialogo(page, 'Cerrar caja');
      const banner = page.locator('[role="status"]', { hasText: /cerrada/ }).first();
      await expect(banner).toBeVisible();
      return (await banner.innerText()).replace(/\s+/g, ' ');
    });
    await foto(page, '08-caja-cerrada');
    await paso(page, P, 'Imprimir arqueo A4 y en ticket (PDF)', async () => {
      const a4 = await page.getByRole('link', { name: 'Imprimir arqueo' }).getAttribute('href');
      const tk = await page.getByRole('link', { name: 'Arqueo en ticket' }).getAttribute('href');
      return `${await archivo(ctx, a4!, '08-arqueo-a4', 'pdf')} / ${await archivo(ctx, tk!, '08-arqueo-ticket', 'pdf')}`;
    });
  }
  const PS = 'Caja › Sesiones';
  await page.goto('/caja/sesiones');
  await paso(page, PS, 'Sesiones anteriores: lista con diferencia y Excel', async () => {
    await expect(page.getByRole('link', { name: /CJ-/ }).first()).toBeVisible();
    const filas = (await page.locator('tbody tr').allInnerTexts())
      .map((x) => x.replace(/\s+/g, ' '))
      .join(' / ');
    const x = await descargar(
      page,
      page.getByRole('link', { name: 'Exportar Excel' }),
      '08-sesiones',
    );
    return `${filas.slice(0, 300)}; ${x}`;
  });
  await paso(page, PS, 'Detalle de la sesión: cobros, movimientos, arqueo', async () => {
    await page.getByRole('link', { name: estado()['sesionCusco'] }).click();
    await expect(page.getByRole('heading', { name: 'Arqueo' })).toBeVisible();
    await foto(page, '08-sesion-detalle');
    const t = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
    const a4 = await page
      .getByRole('link', { name: /arqueo/i })
      .first()
      .getAttribute('href');
    return `${t.slice(0, 600)} … PDF: ${await archivo(ctx, a4!, '08-arqueo-detalle', 'pdf')}`;
  });
  caso(P, 'Errores de consola (cierre)', errores.length ? 'FALLA' : 'OK', errores.join(' | '));
});

test('09 Juliaca: vendedor y caja con impresión A4, alcance por sucursal', async ({ browser }) => {
  const P = 'Juliaca (S002)';
  const v = await sesion(browser, 'vendedor.juliaca');
  await paso(v.page, P, 'vendedor.juliaca no ve pedidos de Cusco', async () => {
    await v.page.goto('/ventas/pedidos');
    await v.page.locator('#pv-texto').fill(estado()['pEfectivo']);
    await v.page.getByRole('button', { name: 'Buscar' }).click();
    await expect(v.page.getByText('No hay pedidos con esos filtros.')).toBeVisible();
    const r = await v.ctx.request.get(
      `http://127.0.0.1:4200${new URL(estado()['pEfectivoUrl']).pathname.replace('/ventas/pedido/', '/api/v1/ventas/pedidos/')}`,
    );
    return `listado sin ${estado()['pEfectivo']}; GET directo al pedido de Cusco → HTTP ${r.status()}`;
  });
  await paso(v.page, P, 'vendedor.juliaca: almacén solo de Juliaca', async () => {
    await v.page.goto('/ventas/pedido/nuevo');
    const o = await v.page.locator('#pv-almacen option').allInnerTexts();
    expect(o.join()).not.toContain('Cusco');
    return o.join(' | ');
  });
  if (!estado()['pJuliaca'])
    await paso(v.page, P, 'Pedido en Juliaca (DNI YUPANQUI, boleta) a caja', async () =>
      crearPedido(v.page, {
        clave: 'pJuliaca',
        cliente: '58021175',
        items: [{ q: 'FIL-000007', cant: 2 }, { q: 'ELE-000005' }],
      }),
    );
  await paso(v.page, P, 'vendedor.juliaca no entra a /caja/operar', async () => {
    await v.page.goto('/caja/operar');
    await v.page.waitForLoadState('networkidle');
    return `URL final ${v.page.url()}`;
  });
  let c: Awaited<ReturnType<typeof sesion>>;
  let porAdmin = false;
  try {
    c = await sesion(browser, 'caja.juliaca');
  } catch (e) {
    caso(
      P,
      'Ingreso de caja.juliaca',
      'OBSERVACIÓN',
      `${(e as Error).message}; la caja de Juliaca se opera con admin (sucursal S002)`,
    );
    c = await sesion(browser, 'admin');
    const ops = await c.page
      .locator('select')
      .filter({ has: c.page.locator('option', { hasText: 'Todas' }) })
      .locator('option')
      .allInnerTexts();
    caso(
      P,
      'Selector de sucursal del admin',
      ops.length > 1 ? 'OK' : 'OBSERVACIÓN',
      `opciones: ${ops.join(', ')} (no puede elegir una sucursal concreta)`,
    );
    porAdmin = true;
  }
  if (porAdmin) {
    await c.page.getByRole('link', { name: 'Caja', exact: true }).click();
    await c.page.getByRole('link', { name: 'Mi caja' }).click();
  } else await c.page.goto('/caja/operar');
  await expect(
    c.page.getByRole('heading', { name: /Abrir caja|Cerrar caja/ }).first(),
  ).toBeVisible();
  if (await c.page.getByRole('heading', { name: 'Abrir caja' }).count())
    await paso(c.page, P, 'Abrir CAJA-02 con S/ 150 (cajero de Juliaca o admin)', async () => {
      const o = await c.page.locator('#cj-caja option').allInnerTexts();
      if (!porAdmin) expect(o.join()).not.toContain('CAJA-01');
      await c.page.locator('#cj-caja').selectOption({ label: 'Caja Juliaca (CAJA-02)' });
      await c.page.locator('#cj-monto-apertura').fill('150');
      await c.page.getByRole('button', { name: 'Abrir' }).click();
      await aviso(c.page);
      guardar(
        'sesionJuliaca',
        (await c.page.locator('section.tarjeta .font-mono').first().innerText()).trim(),
      );
      return o.join(' | ');
    });
  await paso(c.page, P, 'caja.juliaca no ve pedidos de Cusco en su caja', async () => {
    await expect(c.page.getByText(estado()['pJuliaca'])).toBeVisible();
    expect(await c.page.getByText(estado()['pTarjeta']).count()).toBe(0);
  });
  if (!estado()['pJuliacaComprobante'])
    await paso(
      c.page,
      P,
      'Cobro en Juliaca (serie B002) e impresión A4 (formato de la caja)',
      async () => {
        await empezarCobro(c.page, 'pJuliaca');
        await c.page.locator('#cj-monto-0').fill('100');
        const t = await cobrarYEmitir(c.page, 'pJuliaca');
        expect(t).toContain('B002-');
        const href = await c.page
          .getByRole('link', { name: /Imprimir comprobante/ })
          .getAttribute('href');
        expect(href).toContain('A4');
        return `${t} · ${await archivo(c.ctx, href!, '09-juliaca-a4', 'pdf')}`;
      },
    );
  await paso(c.page, P, 'Cerrar CAJA-02 cuadrada', async () => {
    if (!(await c.page.getByRole('heading', { name: 'Cerrar caja' }).count())) return 'ya cerrada';
    const esperado = (
      await c.page.locator('section.tarjeta p.font-semibold').first().innerText()
    ).replace(/[^\d.]/g, '');
    await c.page.locator('#cj-contado').fill(esperado);
    await c.page.getByRole('button', { name: 'Cerrar caja' }).click();
    await aceptarDialogo(c.page, 'Cerrar caja');
    const b = c.page.locator('[role="status"]', { hasText: /cerrada/ }).first();
    await expect(b).toBeVisible();
    return (await b.innerText()).replace(/\s+/g, ' ');
  });
  await paso(c.page, P, 'caja.juliaca: Sesiones solo de su caja', async () => {
    await c.page.goto('/caja/sesiones');
    await expect(c.page.getByRole('link', { name: /CJ-/ }).first()).toBeVisible();
    const filas = (await c.page.locator('tbody tr').allInnerTexts()).join(' / ');
    return `${filas.includes('Cusco') ? 'VE sesiones de Cusco' : 'solo Juliaca'}: ${filas.replace(/\s+/g, ' ').slice(0, 200)}`;
  });
  caso(
    P,
    'Errores de consola',
    v.errores.length + c.errores.length ? 'FALLA' : 'OK',
    [...v.errores, ...c.errores].join(' | '),
  );
});

async function abrirComprobante(page: Pg, comp: string) {
  await page.goto('/facturacion');
  await page.locator('#fc-texto').fill(comp);
  await page.getByRole('button', { name: 'Buscar' }).click();
  await page
    .getByRole('link', { name: new RegExp(comp) })
    .first()
    .click();
  await expect(page.locator('h1')).toContainText(comp);
}

test('10 facturación: comprobantes, nota de débito, guía, registro y retenciones', async ({
  browser,
}) => {
  const P = 'Facturación › Comprobantes';
  const { page, ctx, errores } = await sesion(browser, 'contador');
  await page.goto('/facturacion');
  await paso(page, P, 'Listado: columnas y estados SUNAT', async () => {
    await expect(page.getByRole('link', { name: /B001-/ }).first()).toBeVisible();
    const filas = (await page.locator('tbody tr').allInnerTexts()).map((x) =>
      x.replace(/\s+/g, ' '),
    );
    const estados = [...new Set(filas.map((f) => f.split(' ').slice(-1)[0]))];
    return `${filas.length} filas; estados vistos: ${estados.join(', ')}`;
  });
  for (const [tipo, etiqueta] of [
    ['BOLETA', 'B'],
    ['FACTURA', 'F'],
    ['NOTA_CREDITO', 'Nota de crédito'],
  ] as const) {
    await paso(page, P, `Filtro tipo ${tipo}`, async () => {
      await page.locator('#fc-tipo').selectOption(tipo);
      await page.getByRole('button', { name: 'Buscar' }).click();
      await page.waitForTimeout(800);
      const filas = await page.locator('tbody tr').allInnerTexts();
      return `${filas.length} filas: ${filas
        .map((f) => f.split('\n')[0])
        .join(', ')
        .slice(0, 200)} (${etiqueta})`;
    });
  }
  await paso(page, P, 'Filtro por fechas (hoy) y texto PV-', async () => {
    await page.locator('#fc-tipo').selectOption('');
    const h = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
    await page.locator('#fc-desde').fill(h);
    await page.locator('#fc-hasta').fill(h);
    await page.locator('#fc-texto').fill(estado()['pMixto']);
    await page.getByRole('button', { name: 'Buscar' }).click();
    await expect(
      page.getByRole('link', { name: new RegExp(estado()['pMixtoComprobante']) }),
    ).toBeVisible();
    return `${estado()['pMixto']} → ${estado()['pMixtoComprobante']}`;
  });
  await paso(page, P, 'Exportar Excel del listado', async () =>
    descargar(page, page.getByRole('link', { name: 'Exportar Excel' }), '10-comprobantes'),
  );
  await paso(page, P, 'Registro de ventas 14.1 (Excel)', async () => {
    const reg = page.locator('app-descarga-registro');
    const txt = (await reg.innerText()).replace(/\s+/g, ' ');
    const link = reg.getByRole('link').first();
    if (await link.count()) return `${txt} → ${await descargar(page, link, '10-registro-14-1')}`;
    const btn = reg.getByRole('button').first();
    const [d] = await Promise.all([page.waitForEvent('download'), btn.click()]);
    await d.saveAs(`/tmp/repuestos-qa-capturas/ventas/archivos/10-${d.suggestedFilename()}`);
    return `${txt} → ${d.suggestedFilename()}`;
  });

  // Detalle de una factura al crédito
  await abrirComprobante(page, estado()['pedidoDesdeCotComprobante']);
  await foto(page, '10-detalle-factura-credito');
  await paso(
    page,
    P,
    'Detalle de factura al crédito: estado, cuota, totales, archivos PDF/XML/CDR',
    async () => {
      const est = (await page.getByRole('region', { name: 'Estado en SUNAT' }).innerText()).replace(
        /\s+/g,
        ' ',
      );
      await expect(page.getByText(/Cuota 1:/)).toBeVisible();
      const pdf = await archivo(
        ctx,
        (await page.getByRole('link', { name: 'PDF A4' }).getAttribute('href'))!,
        '10-factura-a4',
        'pdf',
      );
      const xml = await archivo(
        ctx,
        (await page.getByRole('link', { name: 'XML' }).getAttribute('href'))!,
        '10-factura',
        'xml',
      );
      const cdr = await archivo(
        ctx,
        (await page.getByRole('link', { name: 'CDR' }).getAttribute('href'))!,
        '10-factura-cdr',
        'cdr',
      );
      return `${est.slice(0, 150)} · PDF ${pdf} · XML ${xml} · CDR ${cdr}`;
    },
  );

  // Nota de débito: los 3 motivos del catálogo 10
  const motivos: [string, string, string, number][] = [
    ['01', 'Intereses por 15 días de atraso', 'Intereses moratorios', 25],
    ['02', 'Ajuste de precio por tipo de cambio pactado', 'Aumento de valor', 40],
    ['03', 'Flete de envío a obra', 'Flete', 30],
  ];
  for (const [m, sustento, concepto, precio] of motivos) {
    if (estado()[`nd${m}`]) continue;
    await paso(
      page,
      'Facturación › Nota de débito',
      `Nota de débito motivo ${m} (catálogo 10) sobre ${estado()['pedidoDesdeCotComprobante']}`,
      async () => {
        await abrirComprobante(page, estado()['pedidoDesdeCotComprobante']);
        await page.getByRole('button', { name: 'Emitir nota de débito' }).click();
        const form = page.getByRole('form', { name: 'Nota de débito' });
        await expect(form.locator('#nd-serie')).toHaveValue('FD01');
        if (m === '01') {
          await form.getByRole('button', { name: 'Emitir nota de débito' }).click();
          caso(
            'Facturación › Nota de débito',
            'Emitir sin sustento ni conceptos (validación)',
            'OK',
            await errorPantalla(page),
          );
        }
        await form.locator('#nd-motivo').selectOption(m);
        await form.locator('#nd-descripcion').fill(sustento);
        await form.locator('#nd-concepto-0').fill(concepto);
        await form.locator('#nd-precio-0').fill(String(precio));
        const total = (await form.locator('strong').last().innerText()).trim();
        await form.getByRole('button', { name: 'Emitir nota de débito' }).click();
        const t = await aviso(page, /Nota de débito/);
        guardar(`nd${m}`, t);
        return `total ${total}; ${t}`;
      },
    );
  }
  await paso(
    page,
    'Facturación › Nota de débito',
    'Detalle de la ND: "Modifica a", motivo, vence y queda por cobrar',
    async () => {
      await expect(page.getByText('Modifica a')).toBeVisible();
      return (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 500);
    },
  );
  await paso(
    page,
    'Facturación › Nota de débito',
    'ND sobre boleta de Juliaca: sin serie BD en S002',
    async () => {
      if (!estado()['pJuliacaComprobante']) return 'sin boleta de Juliaca';
      await abrirComprobante(page, estado()['pJuliacaComprobante']);
      await page.getByRole('button', { name: 'Emitir nota de débito' }).click();
      const op = await page.locator('#nd-serie option').allInnerTexts();
      return op.join(', ');
    },
  );

  // Enviar ahora (comprobante pendiente)
  await paso(page, P, 'Botón "Enviar ahora" en un comprobante pendiente', async () => {
    await page.goto('/facturacion');
    await page.waitForLoadState('networkidle');
    const pend = page.locator('tbody tr', { hasText: /Pendiente/ }).first();
    if (!(await pend.count()))
      return 'No hay pendientes (el proceso programado ya los envió: todos aceptados)';
    await pend.getByRole('link').first().click();
    await page.getByRole('button', { name: 'Enviar ahora' }).click();
    return await aviso(page);
  });

  // Guía de remisión de la venta (almacen.central)
  const a = await sesion(browser, 'almacen.central');
  const PG = 'Facturación › Guía de remisión';
  await abrirComprobante(a.page, estado()['pMixtoComprobante']);
  await paso(a.page, PG, 'Validación: privado sin placa ni conductor', async () => {
    await a.page.getByRole('button', { name: 'Emitir guía de remisión' }).click();
    await a.page.locator('#gv-ubigeo').fill('080108');
    await a.page.locator('#gv-direccion').fill('Av. de la Cultura 1520, Wanchaq, Cusco');
    await a.page.getByRole('button', { name: 'Emitir guía' }).click();
    return await errorPantalla(a.page);
  });
  await paso(a.page, PG, 'Validación: transporte público con RUC inválido', async () => {
    await a.page.locator('#gv-modalidad').selectOption('01');
    await a.page.locator('#gv-ruc').fill('12345');
    await a.page.locator('#gv-razon').fill('Transportes QA');
    await a.page.getByRole('button', { name: 'Emitir guía' }).click();
    await a.page.waitForTimeout(800);
    const e = await errorPantalla(a.page, 3000).catch(
      () => 'sin mensaje: el formulario se marca inválido y no envía',
    );
    return e;
  });
  if (!estado()['guia1'])
    await paso(a.page, PG, 'Emitir guía (transporte público, peso 12.5 kg, 2 bultos)', async () => {
      await a.page.locator('#gv-ruc').fill('20100070970');
      await a.page.locator('#gv-razon').fill('Transportes Cruz del Sur Cargo S.A.C.');
      await a.page.locator('#gv-mtc').fill('1550123CNG');
      await a.page.locator('#gv-peso').fill('12.5');
      await a.page.locator('#gv-bultos').fill('2');
      await a.page.getByRole('button', { name: 'Emitir guía' }).click();
      const t = await aviso(a.page, /Guía/);
      await expect(a.page).toHaveURL(/facturacion\/guia\//);
      guardar('guia1', t);
      guardar('guia1Url', a.page.url());
      return t;
    });
  if (!estado()['guia2']) {
    await abrirComprobante(a.page, estado()['pedidoDesdeCotComprobante']);
    await paso(
      a.page,
      PG,
      'Emitir guía (privado, vehículo M1/L sin placa ni conductor)',
      async () => {
        await a.page.getByRole('button', { name: 'Emitir guía de remisión' }).click();
        await a.page.locator('#gv-ubigeo').fill('080104');
        if (!(await a.page.locator('#gv-direccion').inputValue()))
          await a.page.locator('#gv-direccion').fill('Av. Huayruropata 1102, Wanchaq');
        await a.page.locator('#gv-m1l').check();
        await a.page.locator('#gv-bultos').fill('1');
        await a.page.getByRole('button', { name: 'Emitir guía' }).click();
        const t = await aviso(a.page, /Guía/);
        guardar('guia2', t);
        guardar('guia2Url', a.page.url());
        return t;
      },
    );
  }
  if (!estado()['guia3']) {
    await abrirComprobante(a.page, estado()['pTransfComprobante']);
    await paso(a.page, PG, 'Emitir guía (privado con placa y conductor)', async () => {
      await a.page.getByRole('button', { name: 'Emitir guía de remisión' }).click();
      await a.page.locator('#gv-ubigeo').fill('080105');
      await a.page.locator('#gv-direccion').fill('Plaza de Armas s/n, San Sebastián');
      await a.page.locator('#gv-placa').fill('X4K821');
      await a.page.locator('#gv-cdoc').fill('42350987');
      await a.page.locator('#gv-licencia').fill('Q42350987');
      await a.page.locator('#gv-cnombres').fill('Wilber');
      await a.page.locator('#gv-capellidos').fill('Mamani Quispe');
      await a.page.getByRole('button', { name: 'Emitir guía' }).click();
      const t = await aviso(a.page, /Guía/);
      guardar('guia3', t);
      return t;
    });
  }
  await paso(
    a.page,
    PG,
    'Detalle de guía: motivo 01, partida/llegada, transporte, PDF/XML/CDR',
    async () => {
      await a.page.goto(estado()['guia1Url']);
      await expect(a.page.getByRole('region', { name: 'Estado en SUNAT' })).toBeVisible();
      await a.page.waitForLoadState('networkidle');
      await expect(a.page.getByText(/01 · Venta/)).toBeVisible();
      await a.page.waitForTimeout(500);
      const t = (await a.page.locator('main').innerText()).replace(/\s+/g, ' ');
      let arch = '';
      for (const n of ['PDF', 'XML', 'CDR']) {
        const l = a.page.getByRole('link', { name: n, exact: true });
        if (await l.count())
          arch += ` ${n}: ${await archivo(a.ctx, (await l.getAttribute('href'))!, `10-guia-${n}`, n === 'PDF' ? 'pdf' : n === 'XML' ? 'xml' : 'cdr')}`;
        else arch += ` ${n}: no visible`;
      }
      await foto(a.page, '10-guia-detalle');
      return `${t.slice(0, 400)} …${arch}`;
    },
  );
  await paso(a.page, PG, 'Registrar baja de guía con motivo', async () => {
    await a.page.goto(estado()['guia2Url']);
    await expect(a.page.getByRole('region', { name: 'Estado en SUNAT' })).toBeVisible();
    await a.page.waitForLoadState('networkidle');
    const b = a.page.getByRole('button', { name: 'Registrar baja' });
    if (!(await b.count()))
      return `sin botón (estado: ${(await a.page.getByRole('region', { name: 'Estado en SUNAT' }).innerText()).slice(0, 60)})`;
    await b.click();
    await aceptarDialogo(
      a.page,
      'Registrar baja',
      'Cliente recogió en tienda; el traslado no se inició',
    );
    await expect(a.page.getByText(/Dada de baja en SUNAT/)).toBeVisible();
    return await aviso(a.page);
  });
  await paso(a.page, PG, 'Listado de guías con filtros', async () => {
    await a.page.goto('/facturacion/guias');
    await expect(a.page.locator('tbody tr').first()).toBeVisible();
    const op = await a.page.locator('#gr-motivo option').allInnerTexts();
    const filas = (await a.page.locator('tbody tr').allInnerTexts())
      .map((x) => x.replace(/\s+/g, ' '))
      .join(' / ');
    return `motivos: ${op.join(', ')}; ${filas.slice(0, 300)}`;
  });

  // Retenciones
  const PR = 'Facturación › Retenciones';
  await page.goto('/facturacion/retenciones');
  await paso(
    page,
    PR,
    'Listado: retención del pago en efectivo (R001, 3 % de S/ 1,416 = 42.48)',
    async () => {
      await expect(page.locator('tbody tr').first()).toBeVisible();
      const filas = (await page.locator('tbody tr').allInnerTexts()).map((x) =>
        x.replace(/\s+/g, ' '),
      );
      expect(filas.join()).toContain('42.48');
      return filas.join(' / ').slice(0, 300);
    },
  );
  await paso(page, PR, 'PDF del comprobante de retención', async () => {
    const href = await page.getByRole('link', { name: 'PDF' }).first().getAttribute('href');
    return await archivo(ctx, href!, '10-retencion', 'pdf');
  });
  await paso(page, PR, 'Registro del mes (PDT 626) en Excel', async () =>
    descargar(page, page.getByRole('link', { name: 'Descargar Excel' }), '10-registro-retenciones'),
  );
  caso(
    P,
    'Errores de consola (facturación)',
    errores.length + a.errores.length ? 'FALLA' : 'OK',
    [...errores, ...a.errores].join(' | '),
  );
});

test('11 configuración de cajas y series', async ({ browser }) => {
  const P = 'Caja › Configuración';
  const { page, errores } = await sesion(browser, 'admin');
  await page.goto('/caja/configuracion');
  await expect(page.getByRole('heading', { name: 'Series de comprobantes' })).toBeVisible();
  const serie = async (valor: string, tipo: string, suc: string) => {
    await page.locator('#cf-serie').fill(valor);
    await page.locator('#cf-tipo').selectOption(tipo);
    await page.locator('#cf-sucursal').selectOption({ label: suc });
    await page.getByRole('button', { name: 'Agregar serie' }).click();
    await page.waitForTimeout(800);
    const err = await page
      .locator('app-error-api [role="alert"]')
      .innerText()
      .catch(() => '');
    const creada = await page.getByRole('cell', { name: valor.toUpperCase(), exact: true }).count();
    return { err: err.replace(/\s+/g, ' '), creada };
  };
  const invalidas: [string, string, string][] = [
    ['X001', 'BOLETA', 'boleta que no empieza con B'],
    ['B001', 'FACTURA', 'factura que no empieza con F'],
    ['F01', 'FACTURA', 'serie de 3 caracteres'],
    ['B003', 'NOTA_CREDITO', 'nota de crédito sin letra C (BC/FC)'],
    ['F003', 'RETENCION', 'retención que no empieza con R'],
    ['B001', 'BOLETA', 'serie duplicada'],
  ];
  for (const [v, t, d] of invalidas) {
    await paso(page, P, `Serie inválida: ${d} (${v} ${t})`, async () => {
      const r = await serie(v, t, 'Matriz Cusco');
      if (!r.err && r.creada && v !== 'B001') throw new Error(`Se creó la serie inválida ${v}`);
      if (!r.err) throw new Error('Sin mensaje de error visible');
      return r.err;
    });
  }
  const nuevas: [string, string, string][] = [
    ['B003', 'BOLETA', 'Matriz Cusco'],
    ['F003', 'FACTURA', 'Matriz Cusco'],
    ['BC03', 'NOTA_CREDITO', 'Matriz Cusco'],
    ['FC03', 'NOTA_CREDITO', 'Matriz Cusco'],
    ['BD02', 'NOTA_DEBITO', 'Tienda Juliaca'],
    ['FD02', 'NOTA_DEBITO', 'Tienda Juliaca'],
    ['T004', 'GUIA_REMISION', 'Matriz Cusco'],
    ['R002', 'RETENCION', 'Tienda Juliaca'],
  ];
  for (const [v, t, suc] of nuevas) {
    if (await page.getByRole('cell', { name: v, exact: true }).count()) continue;
    await paso(page, P, `Crear serie ${v} (${t}, ${suc})`, async () => {
      const r = await serie(v, t, suc);
      if (!r.creada) throw new Error(r.err || 'no aparece en la tabla');
      return r.err || 'creada';
    });
  }
  await paso(
    page,
    P,
    'Crear caja CAJA-03 "Caja 2 Matriz Cusco" con B003/F003/BC03/FC03, ticket 58',
    async () => {
      if (await page.getByText('(CAJA-03)').count()) return 'ya existía';
      await page.locator('#cf-codigo').fill('CAJA-03');
      await page.locator('#cf-csucursal').selectOption({ label: 'Matriz Cusco' });
      await page.locator('#cf-nombre').fill('Caja 2 Matriz Cusco');
      await page.locator('#cf-sboleta').selectOption('B003');
      await page.locator('#cf-sfactura').selectOption('F003');
      await page.locator('#cf-ncboleta').selectOption('BC03');
      await page.locator('#cf-ncfactura').selectOption('FC03');
      const formatos = await page.locator('#cf-formato option').allInnerTexts();
      await page
        .locator('#cf-formato')
        .selectOption({ index: formatos.findIndex((f) => /58/.test(f)) });
      await page.getByRole('button', { name: 'Crear caja' }).click();
      await expect(page.getByText('(CAJA-03)')).toBeVisible();
      return `formatos: ${formatos.join(', ')}`;
    },
  );
  await paso(page, P, 'Crear caja sin series (validación)', async () => {
    await page.locator('#cf-codigo').fill('CAJA-99');
    await page.locator('#cf-nombre').fill('Sin series');
    await page.getByRole('button', { name: 'Crear caja' }).click();
    await page.waitForTimeout(800);
    const creada = await page.getByText('(CAJA-99)').count();
    if (creada) throw new Error('Creó una caja sin series');
    return (
      await page
        .locator('app-error-api [role="alert"]')
        .innerText()
        .catch(() => 'formulario inválido, sin mensaje')
    ).replace(/\s+/g, ' ');
  });
  await paso(page, P, 'Editar CAJA-03: desactivarla', async () => {
    await page
      .locator('li', { hasText: '(CAJA-03)' })
      .getByRole('button', { name: 'Editar' })
      .click();
    await page.getByRole('checkbox', { name: 'Activa' }).uncheck();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(page.locator('li', { hasText: '(CAJA-03)' })).toContainText('Inactiva');
  });
  await foto(page, '11-configuracion');
  const c = await sesion(browser, 'caja.cusco');
  await paso(c.page, P, 'caja.cusco: configuración en solo lectura', async () => {
    await c.page.goto('/caja/configuracion');
    await c.page.waitForLoadState('networkidle');
    return `Agregar serie: ${await c.page.getByRole('button', { name: 'Agregar serie' }).count()}, Crear caja: ${await c.page.getByRole('button', { name: 'Crear caja' }).count()}, URL ${c.page.url()}`;
  });
  caso(P, 'Errores de consola', errores.length ? 'FALLA' : 'OK', errores.join(' | '));
});

test('12 permisos por rol y consola en cada pantalla', async ({ browser }) => {
  const P = 'Permisos';
  const pantallas = [
    '/ventas/pedidos',
    '/ventas/cotizaciones',
    '/ventas/listas',
    '/caja/operar',
    '/caja/sesiones',
    '/caja/configuracion',
    '/facturacion',
    '/facturacion/guias',
    '/facturacion/retenciones',
    '/aprobaciones',
  ];
  for (const u of (
    process.env['QA_USUARIOS'] ?? 'auditor,vendedor.cusco,caja.cusco,contador,almacen.central'
  ).split(',')) {
    const s = await sesion(browser, u);
    const res: string[] = [];
    for (const p of pantallas) {
      await s.page.goto(p);
      await s.page.waitForTimeout(2500);
      const fin = new URL(s.page.url()).pathname;
      const al = s.page.locator('app-error-api [role="alert"]');
      const err = (await al.count()) ? await al.first().innerText() : '';
      res.push(
        `${p}→${fin === p ? 'entra' : fin}${err ? ` (error: ${err.replace(/\s+/g, ' ').slice(0, 60)})` : ''}`,
      );
    }
    if (u === 'auditor') {
      await s.page.goto('/ventas/pedidos');
      const botones = await s.page
        .getByRole('link', { name: /Nuevo pedido|Nueva cotización/ })
        .count();
      res.push(`botones crear: ${botones}`);
    }
    caso(P, `Acceso de ${u} a las pantallas del área`, 'OK', res.join(' · '));
    caso(
      P,
      `Errores de consola de ${u} recorriendo pantallas`,
      s.errores.length ? 'FALLA' : 'OK',
      s.errores.join(' | ').slice(0, 600),
    );
    await s.ctx.close();
  }
});
