import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { SolicitudAprobacion } from '../../core/modelos/api.modelos';
import { DialogosService } from '../../shared/ui/dialogos';
import { sesionFalsa } from '../../testing/sesion-falsa';
import { Aprobaciones } from './aprobaciones';
import { AprobacionesApi } from './aprobaciones.api';

const SOLICITUD: SolicitudAprobacion = {
  id: 'a1',
  numero: 'AP-00000001',
  tipo: 'DESCUENTO',
  estado: 'PENDIENTE',
  sucursalId: 's1',
  monto: 12.5,
  resumen: 'Descuento para Juan: 15 % en FIL-000001 (tope 10 %)',
  documentoNumero: null,
  metodo: 'POST',
  ruta: '/api/v1/ventas/pedidos',
  cuerpo: '{"clienteId":"c1"}',
  solicitante: 'vendedor',
  fechaSolicitud: '2026-12-09T15:00:00Z',
  resueltoPor: null,
  fechaResolucion: null,
  motivo: null,
  fechaEjecucion: null,
  vencida: false,
  propia: false,
  puedeAprobar: true,
};

function pagina<T>(contenido: T[]) {
  return { contenido, pagina: 0, tamanio: 50, totalElementos: contenido.length, totalPaginas: 1 };
}

function configurar(respuestas: { texto?: string | null; confirma?: boolean } = {}) {
  const api = {
    listar: vi.fn(() => of(pagina([SOLICITUD]))),
    pendientes: vi.fn(() => of({ porAprobar: 1, aprobadasPorEjecutar: 2 })),
    aprobar: vi.fn(() => of({ ...SOLICITUD, estado: 'APROBADA' as const })),
    rechazar: vi.fn(() => of({ ...SOLICITUD, estado: 'RECHAZADA' as const })),
    cancelar: vi.fn(() => of({ ...SOLICITUD, estado: 'CANCELADA' as const })),
    ejecutar: vi.fn(() => of({})),
  };
  const dialogos = {
    pedirTexto: vi.fn(() =>
      Promise.resolve(respuestas.texto === undefined ? 'ok' : respuestas.texto),
    ),
    confirmar: vi.fn(() => Promise.resolve(respuestas.confirma ?? true)),
  };
  TestBed.configureTestingModule({
    providers: [
      sesionFalsa([]).proveedor,
      { provide: AprobacionesApi, useValue: api },
      { provide: DialogosService, useValue: dialogos },
    ],
  });
  return { api, dialogos };
}

async function crear<T>(componente: Type<T>) {
  const fixture = TestBed.createComponent(componente);
  const html = fixture.nativeElement as HTMLElement;
  const estable = async () => {
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  await estable();
  const boton = (texto: string) =>
    [...html.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(texto));
  return { html, estable, boton };
}

describe('AprobacionesApi (contrato)', () => {
  it('usa las rutas del backend y repite la operación aprobada', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(AprobacionesApi);
    const http = TestBed.inject(HttpTestingController);
    api.listar({ propias: true, estado: 'APROBADA', pagina: 1 }).subscribe();
    http.expectOne('/api/v1/aprobaciones?propias=true&estado=APROBADA&pagina=1').flush({});
    api.listar({ propias: false, tipo: 'DESCUENTO' }).subscribe();
    http.expectOne('/api/v1/aprobaciones?tipo=DESCUENTO').flush({});
    api.pendientes().subscribe();
    http.expectOne('/api/v1/aprobaciones/pendientes').flush({});
    api.aprobar('a1', null).subscribe();
    expect(http.expectOne('/api/v1/aprobaciones/a1/aprobar').request.body).toEqual({
      motivo: null,
    });
    api.rechazar('a1', 'no').subscribe();
    expect(http.expectOne('/api/v1/aprobaciones/a1/rechazar').request.body).toEqual({
      motivo: 'no',
    });
    api.cancelar('a1').subscribe();
    http.expectOne('/api/v1/aprobaciones/a1/cancelar').flush({});
    api.ejecutar({ ...SOLICITUD, estado: 'APROBADA' }).subscribe();
    const r = http.expectOne('/api/v1/ventas/pedidos');
    expect(r.request.method).toBe('POST');
    expect(r.request.body).toEqual({ clienteId: 'c1' });
    expect(r.request.headers.get('X-Aprobacion')).toBe('a1');
    expect(r.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    r.flush({});
    api
      .ejecutar({
        ...SOLICITUD,
        metodo: 'POST',
        ruta: '/api/v1/compras/ordenes/o1/aprobar',
        cuerpo: null,
      })
      .subscribe();
    expect(http.expectOne('/api/v1/compras/ordenes/o1/aprobar').request.body).toBeNull();
    http.verify();
  });
});

describe('Aprobaciones', () => {
  it('el supervisor aprueba con comentario y rechaza con motivo', async () => {
    const { api } = configurar();
    const { html, estable, boton } = await crear(Aprobaciones);
    expect(html.textContent).toContain('AP-00000001');
    expect(html.textContent).toContain('Descuento sobre el tope');
    expect(html.textContent).toContain('S/ 12.50');
    expect(html.textContent).toContain('Pidió vendedor');
    expect(api.listar).toHaveBeenCalledWith(
      expect.objectContaining({ propias: false, estado: 'PENDIENTE' }),
    );
    boton('Aprobar')?.click();
    await estable();
    expect(api.aprobar).toHaveBeenCalledWith('a1', 'ok');
    boton('Rechazar')?.click();
    await estable();
    expect(api.rechazar).toHaveBeenCalledWith('a1', 'ok');
  });

  it('quien la pidió la ejecuta o la cancela y ve el motivo del rechazo', async () => {
    const { api } = configurar();
    api.listar.mockReturnValue(
      of(
        pagina([
          {
            ...SOLICITUD,
            estado: 'APROBADA' as const,
            propia: true,
            puedeAprobar: false,
            resueltoPor: 'jefe',
          },
          {
            ...SOLICITUD,
            id: 'a2',
            numero: 'AP-00000002',
            estado: 'RECHAZADA' as const,
            propia: true,
            puedeAprobar: false,
            resueltoPor: 'jefe',
            motivo: 'Sin sustento',
          },
          {
            ...SOLICITUD,
            id: 'a3',
            numero: 'AP-00000003',
            estado: 'APROBADA' as const,
            propia: true,
            puedeAprobar: false,
            vencida: true,
            resueltoPor: 'jefe',
          },
        ]),
      ),
    );
    const { html, estable, boton } = await crear(Aprobaciones);
    boton('Mis solicitudes')?.click();
    await estable();
    expect(api.listar).toHaveBeenLastCalledWith(
      expect.objectContaining({ propias: true, estado: '' }),
    );
    expect(html.textContent).toContain('Sin sustento');
    expect(html.textContent).toContain('Vencida');
    expect(html.textContent).toContain('aprobó jefe');
    expect(
      [...html.querySelectorAll('button')].filter((b) => b.textContent?.trim() === 'Ejecutar')
        .length,
    ).toBe(1);
    boton('Ejecutar')?.click();
    await estable();
    expect(api.ejecutar).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
    boton('Cancelar')?.click();
    await estable();
    expect(api.cancelar).toHaveBeenCalledWith('a1');
  });

  it('sin respuesta del diálogo no hace nada y muestra los errores', async () => {
    const { api } = configurar({ texto: null, confirma: false });
    api.listar.mockReturnValue(of(pagina([{ ...SOLICITUD, propia: true, puedeAprobar: true }])));
    const { html, estable, boton } = await crear(Aprobaciones);
    boton('Aprobar')?.click();
    boton('Rechazar')?.click();
    boton('Cancelar')?.click();
    await estable();
    expect(api.aprobar).not.toHaveBeenCalled();
    expect(api.rechazar).not.toHaveBeenCalled();
    expect(api.cancelar).not.toHaveBeenCalled();
    api.ejecutar.mockReturnValue(throwError(() => new Error('x')));
    api.listar.mockReturnValue(
      of(
        pagina([{ ...SOLICITUD, estado: 'APROBADA' as const, propia: true, puedeAprobar: false }]),
      ),
    );
    html.querySelector('form')?.dispatchEvent(new Event('submit'));
    await estable();
    boton('Ejecutar')?.click();
    await estable();
    expect(html.querySelector('[role=alert]')).not.toBeNull();
    api.listar.mockReturnValue(throwError(() => new Error('x')));
    html.querySelector('form')?.dispatchEvent(new Event('submit'));
    await estable();
    expect(html.querySelector('[role=alert]')).not.toBeNull();
  });
});
