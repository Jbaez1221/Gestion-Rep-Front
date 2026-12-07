import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { Problema } from '../../core/http/problema';
import { Pagina } from '../../core/modelos/api.modelos';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { DescargaRegistro, mesEnLima } from './descarga-registro';
import { ErrorApi } from './error-api';
import { Notificaciones } from './notificaciones';
import { Paginador } from './paginador';
import { ValorPipe } from './valor.pipe';

@Component({
  imports: [ErrorApi, Paginador],
  template: `
    <app-error-api [problema]="problema()" />
    <form>
      <input id="f-nombre" formcontrolname="nombre" />
      <input class="cantidad" formcontrolname="cantidad" />
      <input class="cantidad" formcontrolname="cantidad" />
    </form>
    <app-paginador [pagina]="pagina()" (cambiar)="ultima.set($event)" />
  `,
})
class Anfitrion {
  readonly problema = signal<Problema | null>(null);
  readonly pagina = signal<Pagina<unknown> | null>(null);
  readonly ultima = signal<number | null>(null);
}

describe('componentes compartidos', () => {
  it('DescargaRegistro arma el enlace del mes elegido', () => {
    expect(mesEnLima(new Date('2026-12-01T03:00:00Z'))).toBe('2026-11');
    const fixture = TestBed.createComponent(DescargaRegistro);
    fixture.componentRef.setInput('id', 'rv');
    fixture.componentRef.setInput('etiqueta', 'Registro de ventas');
    fixture.componentRef.setInput('ruta', '/api/v1/facturacion/registro-ventas/excel');
    fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    const mes = html.querySelector<HTMLInputElement>('#rv-mes');
    expect(html.querySelector('label')?.textContent).toContain('Registro de ventas');
    expect(mes?.value).toBe(mesEnLima());
    if (mes) {
      mes.value = '2026-03';
      mes.dispatchEvent(new Event('change'));
    }
    fixture.detectChanges();
    expect(html.querySelector('a[download]')?.getAttribute('href')).toBe(
      '/api/v1/facturacion/registro-ventas/excel?anio=2026&mes=3',
    );
    if (mes) {
      mes.value = '';
      mes.dispatchEvent(new Event('change'));
    }
    fixture.detectChanges();
    expect(html.querySelector('a[download]')?.classList).toContain('pointer-events-none');
  });

  it('ErrorApi muestra título, detalle y el código para soporte', () => {
    const fixture = TestBed.createComponent(Anfitrion);
    fixture.componentInstance.problema.set({
      status: 403,
      title: 'Sin permiso',
      detail: 'No puede.',
      requestId: 'rid-1',
    });
    fixture.detectChanges();
    const alerta = (fixture.nativeElement as HTMLElement).querySelector('[role="alert"]');
    expect(alerta?.textContent).toContain('Sin permiso');
    expect(alerta?.textContent).toContain('No puede.');
    expect(alerta?.textContent).toContain('rid-1');
  });

  it('ErrorApi lista los datos inválidos con el nombre del campo legible', () => {
    const fixture = TestBed.createComponent(Anfitrion);
    fixture.componentInstance.problema.set({
      status: 400,
      title: 'Datos inválidos',
      errores: [
        { campo: 'lineas[0].precioUnitario', mensaje: 'debe ser mayor que 0' },
        { campo: 'nombre', mensaje: 'no debe estar vacío' },
      ],
    });
    fixture.detectChanges();
    const items = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"] li'),
    ).map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(items).toEqual([
      'Línea 1 › precio unitario: debe ser mayor que 0',
      'Nombre: no debe estar vacío',
    ]);
  });

  it('ErrorApi pone cada error bajo su campo y lo quita al corregirlo', () => {
    const fixture = TestBed.createComponent(Anfitrion);
    fixture.componentInstance.problema.set({
      status: 400,
      title: 'Datos inválidos',
      errores: [
        { campo: 'datos.nombre', mensaje: 'no debe estar vacío' },
        { campo: 'lineas[1].cantidad', mensaje: 'debe ser mayor que 0' },
        { campo: 'otro', mensaje: 'sin campo en pantalla' },
      ],
    });
    fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    const nombre = html.querySelector<HTMLInputElement>('#f-nombre');
    const [primera, segunda] = Array.from(html.querySelectorAll<HTMLInputElement>('.cantidad'));
    expect(nombre?.nextElementSibling?.textContent).toBe('no debe estar vacío');
    expect(nombre?.getAttribute('aria-invalid')).toBe('true');
    expect(nombre?.getAttribute('aria-describedby')).toBe(nombre?.nextElementSibling?.id);
    expect(primera?.nextElementSibling).toBe(segunda);
    expect(segunda?.nextElementSibling?.textContent).toBe('debe ser mayor que 0');
    expect(html.querySelectorAll('form .error-campo')).toHaveLength(2);

    nombre?.dispatchEvent(new Event('input'));
    expect(nombre?.hasAttribute('aria-invalid')).toBe(false);
    expect(html.querySelectorAll('form .error-campo')).toHaveLength(1);

    fixture.componentInstance.problema.set(null);
    fixture.detectChanges();
    expect(html.querySelectorAll('form .error-campo')).toHaveLength(0);
  });

  it('Paginador avanza, retrocede y se deshabilita en los extremos', () => {
    const fixture = TestBed.createComponent(Anfitrion);
    fixture.componentInstance.pagina.set({
      contenido: [],
      pagina: 1,
      tamanio: 20,
      totalElementos: 45,
      totalPaginas: 3,
    });
    fixture.detectChanges();
    const [anterior, siguiente] = (fixture.nativeElement as HTMLElement).querySelectorAll('button');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain(
      '45 registro(s) · página 2 de 3',
    );
    siguiente?.click();
    expect(fixture.componentInstance.ultima()).toBe(2);
    anterior?.click();
    expect(fixture.componentInstance.ultima()).toBe(0);

    fixture.componentInstance.pagina.set({
      contenido: [],
      pagina: 0,
      tamanio: 20,
      totalElementos: 1,
      totalPaginas: 1,
    });
    fixture.detectChanges();
    const botones = (fixture.nativeElement as HTMLElement).querySelectorAll('button');
    expect(botones[0]?.disabled).toBe(true);
    expect(botones[1]?.disabled).toBe(true);
  });

  it('Notificaciones lista los avisos y permite cerrarlos', () => {
    const fixture = TestBed.createComponent(Notificaciones);
    const servicio = TestBed.inject(NotificacionesService);
    servicio.exito('Guardado');
    fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    expect(html.textContent).toContain('Guardado');
    html.querySelector('button')?.click();
    fixture.detectChanges();
    expect(html.textContent).not.toContain('Guardado');

    servicio.error('No se guardó');
    fixture.detectChanges();
    expect(html.querySelector('[role=alert]')?.textContent).toContain('No se guardó');
    expect(html.querySelector('[role=status]')?.textContent).not.toContain('No se guardó');
  });

  it('ValorPipe vuelve legibles los valores del historial', () => {
    const pipe = new ValorPipe();
    expect(pipe.transform(null)).toBe('—');
    expect(pipe.transform('')).toBe('—');
    expect(pipe.transform([])).toBe('(vacío)');
    expect(pipe.transform(['a', 'b'])).toBe('a, b');
    expect(pipe.transform(true)).toBe('Sí');
    expect(pipe.transform(false)).toBe('No');
    expect(pipe.transform({ x: 1 })).toBe('{"x":1}');
    expect(pipe.transform(12.5)).toBe('12.5');
  });
});
