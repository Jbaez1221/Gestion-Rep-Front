import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { of, throwError } from 'rxjs';

import { ProductoSunat } from '../../core/modelos/api.modelos';
import { ArticulosApi } from './articulos.api';
import { CampoProductoSunat } from './campo-producto-sunat';

const ACEITE: ProductoSunat = {
  codigo: '40161504',
  descripcion: 'Filtros de aceite',
  clase: 'Filtros',
  familia: 'Filtrado y purificación industrial',
  segmento: 'Componentes y Equipos para Distribución',
};
const AIRE: ProductoSunat = { ...ACEITE, codigo: '40161505', descripcion: 'Filtros de aire' };

@Component({
  imports: [ReactiveFormsModule, CampoProductoSunat],
  template: `<app-campo-producto-sunat idCampo="sunat" [formControl]="control" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class Anfitrion {
  readonly control = new FormControl('', {
    nonNullable: true,
    validators: Validators.pattern(/^\d{8}$/),
  });
}

function montar() {
  const api = {
    productosSunat: vi.fn(() => of([ACEITE, AIRE])),
    productoSunat: vi.fn((codigo: string) =>
      codigo === ACEITE.codigo
        ? of(ACEITE)
        : throwError(
            () => new HttpErrorResponse({ status: 404, error: { status: 404, title: 'No' } }),
          ),
    ),
  };
  TestBed.configureTestingModule({ providers: [{ provide: ArticulosApi, useValue: api }] });
  const fixture = TestBed.createComponent(Anfitrion);
  fixture.detectChanges();
  const html = fixture.nativeElement as HTMLElement;
  const campo = html.querySelector<HTMLInputElement>('#sunat');
  if (!campo) throw new Error('campo');
  const escribir = (valor: string) => {
    campo.value = valor;
    campo.dispatchEvent(new Event('input'));
  };
  const tecla = (key: string) => campo.dispatchEvent(new KeyboardEvent('keydown', { key }));
  return { api, fixture, html, campo, escribir, tecla };
}

describe('CampoProductoSunat', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('busca por palabras y con el teclado elige el código', async () => {
    const { api, fixture, html, campo, escribir, tecla } = montar();
    escribir('fi');
    escribir('filtro aceite');
    await vi.advanceTimersByTimeAsync(300);
    fixture.detectChanges();
    expect(api.productosSunat).toHaveBeenCalledExactlyOnceWith('filtro aceite');
    expect(fixture.componentInstance.control.invalid).toBe(true);
    const opciones = html.querySelectorAll('[role=option]');
    expect(opciones).toHaveLength(2);
    expect(opciones[0].getAttribute('aria-selected')).toBe('true');
    tecla('ArrowDown');
    tecla('ArrowDown');
    tecla('ArrowUp');
    fixture.detectChanges();
    expect(campo.getAttribute('aria-activedescendant')).toBe('sunat-lista-1');
    tecla('Enter');
    fixture.detectChanges();
    expect(fixture.componentInstance.control.value).toBe(AIRE.codigo);
    expect(fixture.componentInstance.control.valid).toBe(true);
    expect(fixture.componentInstance.control.touched).toBe(true);
    expect(campo.value).toBe(AIRE.codigo);
    expect(html.querySelectorAll('[role=option]')).toHaveLength(0);
    expect(html.textContent).toContain('Filtros de aire');
    expect(api.productoSunat).not.toHaveBeenCalled();
  });

  it('elige con el mouse y descarta respuestas de búsquedas anteriores', async () => {
    const { api, fixture, html, escribir } = montar();
    await vi.advanceTimersByTimeAsync(0);
    const vieja = fixture.debugElement.children[0].componentInstance as CampoProductoSunat;
    api.productosSunat.mockReturnValueOnce(of([AIRE]));
    const anterior = vieja.buscar('aire');
    escribir('');
    await anterior;
    fixture.detectChanges();
    expect(html.querySelectorAll('[role=option]')).toHaveLength(0);
    escribir('aceite');
    await vi.advanceTimersByTimeAsync(300);
    fixture.detectChanges();
    html.querySelector<HTMLElement>('[role=option]')?.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.control.value).toBe(ACEITE.codigo);
  });

  it('describe el código escrito o cargado y avisa si no existe', async () => {
    const { api, fixture, html, campo, escribir } = montar();
    fixture.componentInstance.control.setValue(ACEITE.codigo);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(campo.value).toBe(ACEITE.codigo);
    expect(html.textContent).toContain('Filtros de aceite');
    escribir('25170000');
    await vi.advanceTimersByTimeAsync(300);
    fixture.detectChanges();
    expect(api.productosSunat).not.toHaveBeenCalled();
    expect(html.querySelector('[role=alert]')?.textContent).toContain('no está en el catálogo 25');
    escribir('');
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();
    expect(html.querySelector('[role=alert]')).toBeNull();
  });

  it('avisa si no hay coincidencias o si falla, y respeta el control deshabilitado', async () => {
    const { api, fixture, html, campo, escribir } = montar();
    api.productosSunat.mockReturnValueOnce(of([]));
    escribir('zzzz');
    await vi.advanceTimersByTimeAsync(300);
    fixture.detectChanges();
    expect(html.textContent).toContain('Sin coincidencias en el catálogo 25.');
    campo.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(html.textContent).not.toContain('Sin coincidencias');
    expect(fixture.componentInstance.control.touched).toBe(true);
    api.productosSunat.mockReturnValueOnce(throwError(() => new Error('x')));
    escribir('freno');
    await vi.advanceTimersByTimeAsync(300);
    fixture.detectChanges();
    expect(html.querySelector('[role=alert]')).not.toBeNull();
    fixture.componentInstance.control.disable();
    fixture.detectChanges();
    expect(campo.disabled).toBe(true);
  });
});
