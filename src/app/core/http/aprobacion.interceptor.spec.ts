import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { CODIGO_APROBACION_PENDIENTE, aprobacionInterceptor } from './aprobacion.interceptor';
import { aProblema } from './problema';

describe('aprobacionInterceptor', () => {
  let http: HttpClient;
  let controlador: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([aprobacionInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    controlador = TestBed.inject(HttpTestingController);
  });

  afterEach(() => controlador.verify());

  it('un 202 de aprobación pendiente llega a la pantalla como aviso, no como lo guardado', async () => {
    const respuesta = firstValueFrom(http.post('/api/v1/ventas/pedidos', {}));
    controlador.expectOne('/api/v1/ventas/pedidos').flush(
      {
        tipo: 'aprobacion-pendiente',
        aprobacionId: 'a1',
        numero: 'AP-00000001',
        detail: 'Descuento: requiere aprobación.',
      },
      { status: 202, statusText: 'Accepted' },
    );
    const problema = aProblema(await respuesta.catch((e: unknown) => e));
    expect(problema.status).toBe(202);
    expect(problema.title).toBe('Enviado a aprobación (AP-00000001)');
    expect(problema.codigo).toBe(CODIGO_APROBACION_PENDIENTE);
  });

  it('deja pasar las demás respuestas', async () => {
    const respuesta = firstValueFrom(http.post('/api/v1/x', {}));
    controlador.expectOne('/api/v1/x').flush({ id: 'p1' }, { status: 202, statusText: 'Accepted' });
    expect(await respuesta).toEqual({ id: 'p1' });
  });
});
