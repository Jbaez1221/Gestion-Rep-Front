import { NotificacionesService } from './notificaciones.service';

describe('NotificacionesService', () => {
  afterEach(() => vi.useRealTimers());

  it('cierra los avisos de éxito solos a los 6 segundos y los errores solo a mano', () => {
    vi.useFakeTimers();
    const servicio = new NotificacionesService();
    servicio.exito('Guardado');
    servicio.error('Falló');
    servicio.exito('Otro');
    expect(servicio.notificaciones().map((n) => n.tipo)).toEqual(['exito', 'error', 'exito']);

    servicio.cerrar(servicio.notificaciones()[0]?.id ?? 0);
    expect(servicio.notificaciones()).toHaveLength(2);

    vi.advanceTimersByTime(60_000);
    expect(servicio.notificaciones().map((n) => n.mensaje)).toEqual(['Falló']);
    servicio.cerrar(servicio.notificaciones()[0]?.id ?? 0);
    expect(servicio.notificaciones()).toHaveLength(0);
  });
});
