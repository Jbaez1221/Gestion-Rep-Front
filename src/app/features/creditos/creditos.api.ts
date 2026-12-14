import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

import { API } from '../../core/http/api';
import { aParametros, conParametros } from '../../core/http/parametros';
import {
  ResultadoCarga,
  CuentaPagar,
  CuentaPagarListado,
  CuentaPorCobrar,
  CuentaPorCobrarListado,
  EstadoCredito,
  EstadoCuenta,
  EstadoCuentaPagar,
  MedioPagoProveedor,
  Pagina,
  ResumenPagar,
  RetencionGuardar,
  ResumenCobrar,
} from '../../core/modelos/api.modelos';

const BASE = `${API}/creditos`;

export function urlPlantillaCuentas(tipo: 'cobrar' | 'pagar'): string {
  return `${BASE}/carga-inicial/${tipo}/plantilla`;
}

interface FiltroCobrar {
  texto?: string;
  clienteId?: string;
  estado?: EstadoCuenta | '';
  vencidas?: boolean;
  sucursalId?: string;
  pagina?: number;
}

interface FiltroPagar {
  texto?: string;
  estado?: EstadoCuentaPagar | '';
  vencidas?: boolean;
  venceHasta?: string;
  detraccionPendiente?: boolean;
  sucursalId?: string;
  pagina?: number;
}

function paramsCobrar(f: FiltroCobrar): HttpParams {
  return aParametros({
    texto: f.texto?.trim(),
    clienteId: f.clienteId,
    estado: f.estado,
    vencidas: f.vencidas || undefined,
    sucursalId: f.sucursalId || undefined,
    pagina: f.pagina,
  });
}

function paramsPagar(f: FiltroPagar): HttpParams {
  return aParametros({
    texto: f.texto?.trim(),
    estado: f.estado,
    vencidas: f.vencidas || undefined,
    venceHasta: f.venceHasta || undefined,
    detraccionPendiente: f.detraccionPendiente || undefined,
    sucursalId: f.sucursalId || undefined,
    pagina: f.pagina,
  });
}

@Injectable({ providedIn: 'root' })
export class CreditosApi {
  private readonly http = inject(HttpClient);

  cuentas(f: FiltroCobrar): Observable<Pagina<CuentaPorCobrarListado>> {
    return this.http.get<Pagina<CuentaPorCobrarListado>>(`${BASE}/cuentas`, {
      params: paramsCobrar(f),
    });
  }

  /** Las cuentas por cobrar de la búsqueda en Excel. */
  cuentasExcel(f: FiltroCobrar): string {
    return conParametros(`${BASE}/cuentas/excel`, paramsCobrar({ ...f, pagina: undefined }));
  }

  /** Registra el comprobante de retención del cliente; devuelve la cuenta con el saldo descontado. */
  registrarRetencion(cuentaId: string, datos: RetencionGuardar): Observable<CuentaPorCobrar> {
    return this.http.post<CuentaPorCobrar>(`${BASE}/cuentas/${cuentaId}/retenciones`, datos);
  }

  cuenta(id: string): Observable<CuentaPorCobrar> {
    return this.http.get<CuentaPorCobrar>(`${BASE}/cuentas/${id}`);
  }

  estadoCliente(socioId: string): Observable<EstadoCredito> {
    return this.http.get<EstadoCredito>(`${BASE}/clientes/${socioId}`);
  }

  // --- Por pagar ---

  cuentasPagar(f: FiltroPagar): Observable<Pagina<CuentaPagarListado>> {
    return this.http.get<Pagina<CuentaPagarListado>>(`${BASE}/pagar/cuentas`, {
      params: paramsPagar(f),
    });
  }

  /** Las cuentas por pagar de la búsqueda en Excel. */
  cuentasPagarExcel(f: FiltroPagar): string {
    return conParametros(`${BASE}/pagar/cuentas/excel`, paramsPagar({ ...f, pagina: undefined }));
  }

  /** Cuentas por cobrar por antigüedad, las que vencen en 7 días y clientes con deuda vencida. */
  resumenCobrar(sucursalId?: string): Observable<ResumenCobrar> {
    return this.http.get<ResumenCobrar>(`${BASE}/resumen`, {
      params: aParametros({ sucursalId: sucursalId || undefined }),
    });
  }

  resumenPagar(): Observable<ResumenPagar> {
    return this.http.get<ResumenPagar>(`${BASE}/pagar/resumen`);
  }

  cuentaPagar(id: string): Observable<CuentaPagar> {
    return this.http.get<CuentaPagar>(`${BASE}/pagar/cuentas/${id}`);
  }

  pagar(
    id: string,
    pago: {
      fecha: string;
      monto: number;
      medio: MedioPagoProveedor;
      referencia: string;
      banco: string | null;
    },
  ): Observable<CuentaPagar> {
    return this.http.post<CuentaPagar>(`${BASE}/pagar/cuentas/${id}/pagos`, pago);
  }

  detraccion(id: string, constancia: string, fecha: string): Observable<CuentaPagar> {
    return this.http.post<CuentaPagar>(`${BASE}/pagar/cuentas/${id}/detraccion`, {
      constancia,
      fecha,
    });
  }

  /** Cuentas pendientes del sistema anterior; con aplicar=false solo valida. */
  cargarCuentas(
    tipo: 'cobrar' | 'pagar',
    archivo: File,
    aplicar: boolean,
  ): Observable<ResultadoCarga> {
    const datos = new FormData();
    datos.append('archivo', archivo, archivo.name);
    return this.http.post<ResultadoCarga>(`${BASE}/carga-inicial/${tipo}`, datos, {
      params: aParametros({ aplicar }),
    });
  }
}
