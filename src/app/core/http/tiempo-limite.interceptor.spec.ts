import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { aProblema } from './problema';
import { TIEMPO_LIMITE_MS, tiempoLimiteInterceptor } from './tiempo-limite.interceptor';

describe('tiempoLimiteInterceptor', () => {
  let http: HttpClient;
  let controlador: HttpTestingController;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([tiempoLimiteInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    controlador = TestBed.inject(HttpTestingController);
  });

  afterEach(() => vi.useRealTimers());

  it('corta una operación sin respuesta y pide revisar antes de reintentar', () => {
    let error: unknown;
    http
      .post('/api/v1/caja/sesiones/s/abonos', {})
      .subscribe({ error: (e: unknown) => (error = e) });
    vi.advanceTimersByTime(TIEMPO_LIMITE_MS);
    const problema = aProblema(error);
    expect(problema.status).toBe(408);
    expect(problema.detail).toContain('Revise si se registró');
  });

  it('en una consulta solo pide intentar de nuevo', () => {
    let error: unknown;
    http.get('/api/v1/sucursales').subscribe({ error: (e: unknown) => (error = e) });
    vi.advanceTimersByTime(TIEMPO_LIMITE_MS);
    expect(aProblema(error).detail).toContain('Intente de nuevo');
  });

  it('da más tiempo a las descargas', () => {
    let error: unknown;
    http.get('/api/v1/caja/sesiones/excel', { responseType: 'blob' }).subscribe({
      error: (e: unknown) => (error = e),
    });
    vi.advanceTimersByTime(TIEMPO_LIMITE_MS);
    expect(error).toBeUndefined();
    controlador.expectOne('/api/v1/caja/sesiones/excel').flush(new Blob());
  });

  it('no toca otros orígenes', () => {
    http.get('https://otro.example/x').subscribe();
    vi.advanceTimersByTime(TIEMPO_LIMITE_MS);
    controlador.expectOne('https://otro.example/x').flush({});
    controlador.verify();
  });
});
