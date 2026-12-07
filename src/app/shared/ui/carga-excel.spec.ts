import { Provider, Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { ResultadoCarga } from '../../core/modelos/api.modelos';
import { SaldosIniciales } from '../../features/inventario/saldos-iniciales';
import { InventarioApi } from '../../features/inventario/inventario.api';
import { ImportacionSocios } from '../../features/socios/importacion-socios';
import { SociosApi } from '../../features/socios/socios.api';

const CON_ERRORES: ResultadoCarga = {
  aplicado: false,
  filas: 2,
  correctas: 1,
  errores: 1,
  detalle: [
    { fila: 2, clave: '20100070970', descripcion: 'BUENO', error: false, mensajes: [] },
    { fila: 3, clave: '20100070971', descripcion: 'MALO', error: true, mensajes: ['RUC inválido'] },
  ],
};
const VALIDO: ResultadoCarga = { ...CON_ERRORES, correctas: 2, errores: 0, detalle: [] };

async function montar<T>(componente: Type<T>, providers: Provider[]) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), ...providers] });
  const fixture = TestBed.createComponent(componente);
  fixture.detectChanges();
  await fixture.whenStable();
  const html = fixture.nativeElement as HTMLElement;
  const estable = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const boton = (texto: string) =>
    Array.from(html.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === texto,
    );
  const elegir = async (nombre: string) => {
    const entrada = html.querySelector<HTMLInputElement>('input[type=file]');
    if (!entrada) throw new Error('archivo');
    const archivo = new File(['x'], nombre);
    Object.defineProperty(entrada, 'files', { value: [archivo], configurable: true });
    entrada.dispatchEvent(new Event('change'));
    await estable();
    return archivo;
  };
  return { html, estable, boton, elegir };
}

describe('CargaExcel', () => {
  it('importa socios: valida, muestra errores primero y aplica sin errores', async () => {
    const api = {
      importar: vi.fn((_: File, aplicar: boolean) =>
        of(aplicar ? { ...VALIDO, aplicado: true } : CON_ERRORES),
      ),
    };
    const { html, estable, boton, elegir } = await montar(ImportacionSocios, [
      { provide: SociosApi, useValue: api },
    ]);
    expect(html.querySelector('a[download]')?.getAttribute('href')).toBe(
      '/api/v1/socios/importacion/plantilla',
    );
    expect(boton('Validar')?.disabled).toBe(true);
    const archivo = await elegir('socios.xlsx');
    boton('Validar')?.click();
    await estable();
    expect(api.importar).toHaveBeenCalledWith(archivo, false);
    expect(html.textContent).toContain('1 fila(s) con errores de 2');
    expect(html.querySelector('tbody tr')?.textContent).toContain('RUC inválido');
    expect(boton('Importar')?.disabled).toBe(true);

    api.importar.mockImplementation((_: File, aplicar: boolean) =>
      of(aplicar ? { ...VALIDO, aplicado: true } : VALIDO),
    );
    boton('Validar')?.click();
    await estable();
    expect(html.textContent).toContain('Validación correcta: 2 fila(s)');
    boton('Importar')?.click();
    await estable();
    expect(api.importar).toHaveBeenLastCalledWith(archivo, true);
    expect(html.textContent).toContain('Importación aplicada: 2 fila(s)');
    expect(boton('Validar')?.disabled).toBe(true);
  });

  it('rechaza archivos grandes y muestra el error del servidor', async () => {
    const api = { importar: vi.fn(() => throwError(() => new Error('x'))) };
    const { html, estable, boton, elegir } = await montar(ImportacionSocios, [
      { provide: SociosApi, useValue: api },
    ]);
    const entrada = html.querySelector<HTMLInputElement>('input[type=file]');
    if (!entrada) throw new Error('archivo');
    const grande = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'grande.xlsx');
    Object.defineProperty(entrada, 'files', { value: [grande], configurable: true });
    entrada.dispatchEvent(new Event('change'));
    await estable();
    expect(html.textContent).toContain('El máximo es 5 MB');
    expect(boton('Validar')?.disabled).toBe(true);
    await elegir('socios.xlsx');
    boton('Validar')?.click();
    await estable();
    expect(html.querySelector('[role=alert]')).not.toBeNull();
  });

  it('carga el stock inicial con la fecha elegida y pide validar de nuevo al cambiarla', async () => {
    const api = { importarSaldos: vi.fn(() => of(VALIDO)) };
    const { html, estable, boton, elegir } = await montar(SaldosIniciales, [
      { provide: InventarioApi, useValue: api },
    ]);
    expect(html.querySelector('a[download]')?.getAttribute('href')).toBe(
      '/api/v1/inventario/saldos-iniciales/plantilla',
    );
    const fecha = html.querySelector<HTMLInputElement>('#saldo-fecha');
    if (!fecha) throw new Error('fecha');
    fecha.value = '2026-12-01';
    fecha.dispatchEvent(new Event('change'));
    const archivo = await elegir('saldos.xlsx');
    boton('Validar')?.click();
    await estable();
    expect(api.importarSaldos).toHaveBeenCalledWith(archivo, '2026-12-01', false);
    expect(boton('Importar')?.disabled).toBe(false);
    fecha.value = '2026-12-02';
    fecha.dispatchEvent(new Event('change'));
    await estable();
    expect(boton('Importar')?.disabled).toBe(true);
  });
});
