import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { finalize } from 'rxjs';

import { ActividadService } from '../ui/actividad.service';

/** Registra cada llamada a la API mientras dura, incluso si se cancela o falla. */
export const actividadInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) {
    return next(req);
  }
  const actividad = inject(ActividadService);
  actividad.iniciar();
  return next(req).pipe(finalize(() => actividad.terminar()));
};
