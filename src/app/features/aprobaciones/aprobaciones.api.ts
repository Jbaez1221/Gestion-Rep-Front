import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { API } from '../../core/http/api';
import { aParametros } from '../../core/http/parametros';
import {
  EstadoAprobacion,
  Pagina,
  PendientesAprobacion,
  SolicitudAprobacion,
  TipoAprobacion,
} from '../../core/modelos/api.modelos';

const BASE = `${API}/aprobaciones`;

@Injectable({ providedIn: 'root' })
export class AprobacionesApi {
  private readonly http = inject(HttpClient);

  /** Las que el usuario puede resolver o, con {@code propias}, las que pidió. */
  listar(f: {
    propias: boolean;
    estado?: EstadoAprobacion | '';
    tipo?: TipoAprobacion | '';
    pagina?: number;
  }): Observable<Pagina<SolicitudAprobacion>> {
    return this.http.get<Pagina<SolicitudAprobacion>>(BASE, {
      params: aParametros({
        propias: f.propias || undefined,
        estado: f.estado,
        tipo: f.tipo,
        pagina: f.pagina,
      }),
    });
  }

  pendientes(): Observable<PendientesAprobacion> {
    return this.http.get<PendientesAprobacion>(`${BASE}/pendientes`);
  }

  aprobar(id: string, motivo: string | null): Observable<SolicitudAprobacion> {
    return this.http.post<SolicitudAprobacion>(`${BASE}/${id}/aprobar`, { motivo });
  }

  rechazar(id: string, motivo: string): Observable<SolicitudAprobacion> {
    return this.http.post<SolicitudAprobacion>(`${BASE}/${id}/rechazar`, { motivo });
  }

  cancelar(id: string): Observable<SolicitudAprobacion> {
    return this.http.post<SolicitudAprobacion>(`${BASE}/${id}/cancelar`, {});
  }

  /**
   * Repite la operación aprobada tal como se pidió, con la aprobación (y una clave de idempotencia
   * nueva para las operaciones de caja).
   */
  ejecutar(s: SolicitudAprobacion): Observable<unknown> {
    return this.http.request(s.metodo, s.ruta, {
      body: s.cuerpo ? (JSON.parse(s.cuerpo) as unknown) : null,
      headers: { 'X-Aprobacion': s.id, 'Idempotency-Key': crypto.randomUUID() },
    });
  }
}
