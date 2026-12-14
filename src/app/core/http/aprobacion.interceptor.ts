import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { map } from 'rxjs';

/** Respuesta 202 del backend: la operación quedó esperando la aprobación de un supervisor. */
export interface AprobacionPendiente {
  readonly tipo: 'aprobacion-pendiente';
  readonly aprobacionId: string;
  readonly numero: string;
  readonly detail: string;
}

export const CODIGO_APROBACION_PENDIENTE = 'APROBACION_PENDIENTE';

function esPendiente(cuerpo: unknown): cuerpo is AprobacionPendiente {
  return (
    typeof cuerpo === 'object' &&
    cuerpo !== null &&
    (cuerpo as AprobacionPendiente).tipo === 'aprobacion-pendiente'
  );
}

/**
 * Una operación que espera aprobación no devolvió lo que la pantalla esperaba (el pedido, el
 * movimiento): se convierte en un "error" con status 202 para que cada pantalla lo muestre como aviso
 * y no avance como si se hubiera guardado.
 */
export const aprobacionInterceptor: HttpInterceptorFn = (req, next) =>
  next(req).pipe(
    map((evento) => {
      if (evento instanceof HttpResponse && evento.status === 202 && esPendiente(evento.body)) {
        throw new HttpErrorResponse({
          status: 202,
          statusText: 'Accepted',
          url: evento.url ?? undefined,
          headers: evento.headers,
          error: {
            status: 202,
            title: `Enviado a aprobación (${evento.body.numero})`,
            detail: evento.body.detail,
            codigo: CODIGO_APROBACION_PENDIENTE,
          },
        });
      }
      return evento;
    }),
  );
