import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { ConciliacionSire } from '../../core/modelos/api.modelos';
import { DialogosService } from '../../shared/ui/dialogos';
import { sesionFalsa } from '../../testing/sesion-falsa';
import { ComprasApi } from './compras.api';
import { SireCompras } from './sire-compras';

const CONCILIACION: ConciliacionSire = {
  periodo: '2026-11',
  enSunat: 2,
  enSistema: 2,
  coinciden: 1,
  diferencias: 2,
  igvSunat: 36,
  filas: [
    {
      estado: 'FALTA_REGISTRAR',
      tipo: '01',
      comprobante: 'F001-9',
      rucProveedor: '20100070970',
      proveedor: 'PROV SAC',
      fechaEmision: '2026-11-03',
      moneda: 'PEN',
      totalSunat: 59,
      totalSistema: null,
      compraId: null,
      compraNumero: null,
      fechaContable: null,
    },
    {
      estado: 'NO_ESTA_EN_SUNAT',
      tipo: '01',
      comprobante: 'F001-8',
      rucProveedor: '20100070970',
      proveedor: 'PROV SAC',
      fechaEmision: '2026-11-02',
      moneda: 'PEN',
      totalSunat: null,
      totalSistema: 59,
      compraId: 'c8',
      compraNumero: 'CO-00000008',
      fechaContable: '2026-11-02',
    },
    {
      estado: 'COINCIDE',
      tipo: '01',
      comprobante: 'F001-7',
      rucProveedor: '20100070970',
      proveedor: 'PROV SAC',
      fechaEmision: '2026-11-01',
      moneda: 'PEN',
      totalSunat: 118,
      totalSistema: 118,
      compraId: 'c7',
      compraNumero: 'CO-00000007',
      fechaContable: '2026-11-01',
    },
  ],
};

function configurar(permisos: string[], confirma = true) {
  const api = {
    conciliacionSire: vi.fn(() => of(CONCILIACION)),
    propuestaSire: vi.fn(() =>
      of({
        numero: 'T1',
        estado: '01',
        descripcion: 'En proceso',
        finalizado: false,
        exitoso: false,
      }),
    ),
    ticketSire: vi.fn(() =>
      of({ numero: 'T1', estado: '06', descripcion: 'Terminado', finalizado: true, exitoso: true }),
    ),
    aceptarSire: vi.fn(() =>
      of({
        numero: 'T2',
        estado: '01',
        descripcion: 'Aceptando',
        finalizado: false,
        exitoso: false,
      }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      sesionFalsa(permisos).proveedor,
      { provide: ComprasApi, useValue: api },
      { provide: DialogosService, useValue: { confirmar: vi.fn(() => Promise.resolve(confirma)) } },
    ],
  });
  return api;
}

async function crear() {
  const fixture = TestBed.createComponent(SireCompras);
  const html = fixture.nativeElement as HTMLElement;
  const estable = async () => {
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  await estable();
  const boton = (t: string) =>
    [...html.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(t));
  return { html, estable, boton };
}

describe('SIRE de compras', () => {
  it('compara, pide la propuesta, sigue el ticket y acepta', async () => {
    const api = configurar(['compras:read', 'compras.sire:aceptar']);
    const { html, estable, boton } = await crear();
    html.querySelector('form')?.dispatchEvent(new Event('submit'));
    await estable();
    expect(api.conciliacionSire).toHaveBeenCalled();
    expect(html.textContent).toContain('Falta registrar');
    expect(html.textContent).toContain('No está en SUNAT');
    expect(html.textContent).not.toContain('F001-7');
    html.querySelector<HTMLInputElement>('#sire-todas')?.click();
    await estable();
    expect(html.textContent).toContain('F001-7');
    boton('Pedir propuesta')?.click();
    await estable();
    expect(html.textContent).toContain('Ticket T1: En proceso');
    boton('Actualizar')?.click();
    await estable();
    expect(api.ticketSire).toHaveBeenCalledWith('T1');
    expect(api.conciliacionSire).toHaveBeenCalledTimes(2);
    boton('Aceptar la propuesta')?.click();
    await estable();
    expect(api.aceptarSire).toHaveBeenCalled();
  });

  it('sin permiso solo compara; sin propuesta avisa; los errores se muestran', async () => {
    const api = configurar(['compras:read'], false);
    api.conciliacionSire.mockReturnValue(of({ ...CONCILIACION, enSunat: 0, filas: [] }));
    const { html, estable, boton } = await crear();
    expect(boton('Pedir propuesta')).toBeUndefined();
    html.querySelector('form')?.dispatchEvent(new Event('submit'));
    await estable();
    expect(html.textContent).toContain('aún no está en el facturador');
    expect(boton('Aceptar la propuesta')).toBeUndefined();
    api.conciliacionSire.mockReturnValue(throwError(() => new Error('x')));
    html.querySelector('form')?.dispatchEvent(new Event('submit'));
    await estable();
    expect(html.querySelector('[role=alert]')).not.toBeNull();
  });

  it('no acepta si el usuario no confirma', async () => {
    const api = configurar(['compras:read', 'compras.sire:aceptar'], false);
    const { html, estable, boton } = await crear();
    html.querySelector('form')?.dispatchEvent(new Event('submit'));
    await estable();
    boton('Aceptar la propuesta')?.click();
    await estable();
    expect(api.aceptarSire).not.toHaveBeenCalled();
  });
});

describe('ComprasApi SIRE (contrato)', () => {
  it('usa las rutas del backend', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const api = TestBed.inject(ComprasApi);
    const http = TestBed.inject(HttpTestingController);
    api.conciliacionSire(2026, 11).subscribe();
    http.expectOne('/api/v1/compras/sire/conciliacion?anio=2026&mes=11').flush({});
    api.propuestaSire(2026, 11).subscribe();
    expect(http.expectOne('/api/v1/compras/sire/propuesta?anio=2026&mes=11').request.method).toBe(
      'POST',
    );
    api.ticketSire('T 1').subscribe();
    http.expectOne('/api/v1/compras/sire/tickets/T%201').flush({});
    api.aceptarSire(2026, 11).subscribe();
    expect(http.expectOne('/api/v1/compras/sire/aceptar?anio=2026&mes=11').request.method).toBe(
      'POST',
    );
    http.verify();
  });
});
