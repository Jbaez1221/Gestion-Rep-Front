import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { PreciosArticulo as Precios } from '../../core/modelos/api.modelos';
import { sesionFalsa } from '../../testing/sesion-falsa';
import { InventarioApi } from '../inventario/inventario.api';
import { VentasApi } from '../ventas/ventas.api';
import { PreciosArticulo, conIgv, margenSobreCosto, sinIgv } from './precios-articulo';

const PRECIOS: Precios = {
  articuloId: 'a1',
  articuloCodigo: 'FIL-000001',
  afectacionIgv: 'GRAVADO',
  almacen: { id: 'al1', codigo: 'CUS01-01', nombre: 'Principal', sucursal: 'Cusco' },
  costoPromedio: 10,
  listas: [
    {
      listaId: 'l1',
      codigo: 'MOSTRADOR',
      nombre: 'Mostrador',
      porDefecto: true,
      margen: 40,
      unidades: [
        {
          unidad: 'NIU',
          factor: 1,
          precio: 16.6,
          origen: 'MARGEN',
          costoUnidad: 10,
          margenReal: 40.68,
          bajoCosto: false,
          precioFijoId: null,
        },
        {
          unidad: 'BX',
          factor: 12,
          precio: 130,
          origen: 'FIJO',
          costoUnidad: 120,
          margenReal: -8.19,
          bajoCosto: true,
          precioFijoId: 'pf1',
        },
      ],
    },
    {
      listaId: 'l2',
      codigo: 'TALLER',
      nombre: 'Talleres',
      porDefecto: false,
      margen: null,
      unidades: [
        {
          unidad: 'NIU',
          factor: 1,
          precio: null,
          origen: null,
          costoUnidad: 10,
          margenReal: null,
          bajoCosto: false,
          precioFijoId: null,
        },
      ],
    },
  ],
};

function configurar(permisos: string[]) {
  const ventas = {
    preciosDeArticulo: vi.fn(() => of(PRECIOS)),
    fijarPrecio: vi.fn(() => of({})),
    quitarPrecio: vi.fn(() => of({})),
  };
  const inventario = {
    almacenes: vi.fn(() =>
      of([
        {
          id: 'al1',
          codigo: 'CUS01-01',
          nombre: 'P',
          sucursalId: 's1',
          sucursalCodigo: 'CUS01',
          sucursalNombre: 'Cusco',
        },
        {
          id: 'al2',
          codigo: 'JUL01-01',
          nombre: 'P',
          sucursalId: 's2',
          sucursalCodigo: 'JUL01',
          sucursalNombre: 'Juliaca',
        },
      ]),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      sesionFalsa(permisos).proveedor,
      { provide: VentasApi, useValue: ventas },
      { provide: InventarioApi, useValue: inventario },
    ],
  });
  return { ventas, inventario };
}

async function crear() {
  const fixture = TestBed.createComponent(PreciosArticulo);
  fixture.componentRef.setInput('articuloId', 'a1');
  const html = fixture.nativeElement as HTMLElement;
  const estable = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await estable();
  const boton = (texto: string) =>
    [...html.querySelectorAll('button')].filter((b) => b.textContent?.trim() === texto);
  const escribir = (sel: string, v: string) => {
    const el = html.querySelector<HTMLInputElement | HTMLSelectElement>(sel);
    if (!el) throw new Error(sel);
    el.value = v;
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input'));
  };
  return { fixture, html, estable, boton, escribir };
}

describe('precio sin IGV y margen', () => {
  it('quita el IGV solo si está gravado y calcula el margen sobre el costo', () => {
    expect(sinIgv(11.8, 'GRAVADO')).toBeCloseTo(10);
    expect(sinIgv(11.8, 'EXONERADO')).toBe(11.8);
    expect(conIgv(10, 'GRAVADO')).toBeCloseTo(11.8);
    expect(conIgv(10, 'INAFECTO')).toBe(10);
    expect(margenSobreCosto(17.7, 10, 'GRAVADO')).toBeCloseTo(50);
    expect(margenSobreCosto(11, 10, 'GRAVADO')).toBeLessThan(0);
    expect(margenSobreCosto(10, 0, 'GRAVADO')).toBeNull();
  });
});

describe('PreciosArticulo', () => {
  it('como en SAP: se elige la lista y se ve compra y venta por unidad', async () => {
    const { ventas } = configurar(['ventas:read', 'inventario:read']);
    const { html, escribir, estable } = await crear();
    expect(ventas.preciosDeArticulo).toHaveBeenCalledWith('a1', null);
    // Empieza en la lista del público, una fila por unidad.
    const lista = html.querySelector<HTMLSelectElement>('#pr-lista');
    expect(lista?.selectedOptions[0]?.textContent).toContain('Mostrador (público)');
    expect(html.querySelectorAll('tbody tr')).toHaveLength(2);
    let texto = html.textContent ?? '';
    expect(texto).toContain('11.80'); // compra con IGV (10 + 18 %)
    expect(texto).toContain('16.60');
    expect(texto).toContain('sin IGV 14.07');
    expect(texto).toContain('Costo + 40 %');
    expect(texto).toContain('40.68 %');
    expect(texto).toContain('Fijo');
    expect(texto).toContain('Bajo el costo');
    expect(texto).not.toContain('Sin precio');
    expect(texto).toContain('CUS01-01');
    escribir('#pr-lista', 'l2');
    await estable();
    texto = html.textContent ?? '';
    expect(html.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(texto).toContain('Sin precio');
    expect(texto).not.toContain('16.60');
    // Sin permiso de precios no se edita
    expect(html.querySelectorAll('button')).toHaveLength(0);
  });

  it('cambia el almacén del costo', async () => {
    const { ventas } = configurar(['ventas:read', 'inventario:read']);
    const { escribir, estable } = await crear();
    escribir('#pr-almacen', 'al2');
    await estable();
    expect(ventas.preciosDeArticulo).toHaveBeenLastCalledWith('a1', 'al2');
  });

  it('fija un precio con aviso en vivo y devuelve otro al margen', async () => {
    const { ventas } = configurar(['ventas:read', 'ventas.precios:update']);
    const { html, boton, escribir, estable } = await crear();
    boton('Fijar precio')[0]?.click();
    await estable();
    const campo = html.querySelector<HTMLInputElement>('#pr-nuevo-l1\\|NIU');
    expect(campo?.value).toBe('16.6');
    escribir('#pr-nuevo-l1\\|NIU', '11');
    await estable();
    expect(html.textContent).toContain('Bajo el costo');
    escribir('#pr-nuevo-l1\\|NIU', '18');
    await estable();
    expect(html.textContent).toContain('52.54 %');
    boton('Guardar')[0]?.click();
    await estable();
    expect(ventas.fijarPrecio).toHaveBeenCalledWith('l1', 'a1', 'NIU', 18);
    expect(ventas.preciosDeArticulo).toHaveBeenCalledTimes(2);

    boton('Usar margen')[0]?.click();
    await estable();
    expect(ventas.quitarPrecio).toHaveBeenCalledWith('l1', 'pf1');
  });

  it('no guarda un precio vacío y muestra el error de la API', async () => {
    const { ventas } = configurar(['ventas:read', 'ventas.precios:update']);
    ventas.fijarPrecio.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 422,
            error: { status: 422, title: 'Regla', detail: 'Unidad inválida' },
          }),
      ),
    );
    const { html, boton, escribir, estable } = await crear();
    escribir('#pr-lista', 'l2');
    await estable();
    boton('Fijar precio')[0]?.click();
    await estable();
    escribir('#pr-nuevo-l2\\|NIU', '');
    await estable();
    boton('Guardar')[0]?.click();
    await estable();
    expect(ventas.fijarPrecio).not.toHaveBeenCalled();
    escribir('#pr-nuevo-l2\\|NIU', '20');
    boton('Guardar')[0]?.click();
    await estable();
    expect(ventas.fijarPrecio).toHaveBeenCalledWith('l2', 'a1', 'NIU', 20);
    expect(html.textContent).toContain('Unidad inválida');
    boton('Cancelar')[0]?.click();
    await estable();
    expect(html.querySelector('#pr-nuevo-l2\\|NIU')).toBeNull();
  });
});
