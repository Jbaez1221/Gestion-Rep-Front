import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { ActividadService } from '../ui/actividad.service';
import { BarraActividad } from '../../shared/ui/barra-actividad';
import { actividadInterceptor } from './actividad.interceptor';

describe('actividadInterceptor', () => {
  let http: HttpClient;
  let controlador: HttpTestingController;
  let actividad: ActividadService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([actividadInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpClient);
    controlador = TestBed.inject(HttpTestingController);
    actividad = TestBed.inject(ActividadService);
  });

  afterEach(() => controlador.verify());

  it('queda ocupado hasta que terminan todas las llamadas, aun las fallidas o canceladas', () => {
    http.get('/api/v1/a').subscribe();
    http.get('/api/v1/b').subscribe({ error: () => undefined });
    const cancelada = http.get('/api/v1/c').subscribe();
    expect(actividad.ocupado()).toBe(true);
    controlador.expectOne('/api/v1/a').flush({});
    controlador.expectOne('/api/v1/b').flush(null, { status: 500, statusText: 'Error' });
    expect(actividad.ocupado()).toBe(true);
    cancelada.unsubscribe();
    controlador.expectOne('/api/v1/c');
    expect(actividad.ocupado()).toBe(false);
  });

  it('no cuenta recursos que no son de la API', () => {
    http.get('/assets/i18n.json').subscribe();
    expect(actividad.ocupado()).toBe(false);
    controlador.expectOne('/assets/i18n.json').flush({});
  });

  it('la barra se muestra solo mientras hay actividad', () => {
    const fixture = TestBed.createComponent(BarraActividad);
    fixture.detectChanges();
    const barra = (fixture.nativeElement as HTMLElement).querySelector('[role=progressbar]');
    expect(barra?.classList).toContain('opacity-0');
    actividad.iniciar();
    fixture.detectChanges();
    expect(barra?.classList).toContain('opacity-100');
    expect(barra?.classList).toContain('fixed');
  });
});
