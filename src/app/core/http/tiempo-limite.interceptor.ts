import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { TimeoutError, catchError, throwError, timeout } from 'rxjs';

import { Problema } from './problema';

export const TIEMPO_LIMITE_MS = 30_000;
/** Las descargas (Excel, PDF) pueden tardar más que una consulta u operación. */
export const TIEMPO_LIMITE_DESCARGA_MS = 120_000;

/**
 * Corta la espera de una llamada a la API que no responde. En una operación (POST, PUT, DELETE) el
 * servidor pudo haberla registrado igual: el mensaje pide revisarlo antes de reintentar.
 */
export const tiempoLimiteInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) {
    return next(req);
  }
  const limite = req.responseType === 'blob' ? TIEMPO_LIMITE_DESCARGA_MS : TIEMPO_LIMITE_MS;
  return next(req).pipe(
    timeout(limite),
    catchError((error: unknown) => {
      if (!(error instanceof TimeoutError)) {
        return throwError(() => error);
      }
      const consulta = req.method === 'GET';
      const problema: Problema = {
        status: 408,
        title: 'El servidor no respondió',
        detail: consulta
          ? 'El servidor tardó demasiado en responder. Intente de nuevo.'
          : 'La operación tardó demasiado. Revise si se registró antes de reintentar.',
      };
      return throwError(
        () =>
          new HttpErrorResponse({
            status: 408,
            statusText: 'Timeout',
            url: req.url,
            error: problema,
          }),
      );
    }),
  );
};
