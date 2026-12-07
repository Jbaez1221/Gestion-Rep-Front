import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';
import { CargaExcel } from '../../shared/ui/carga-excel';
import { CreditosApi, urlPlantillaCuentas } from './creditos.api';

/** Deudas pendientes del sistema anterior: lo que deben los clientes y lo que se debe a proveedores. */
@Component({
  selector: 'app-carga-cuentas',
  imports: [CargaExcel],
  template: `
    <div class="space-y-6">
      @if (sesion.tiene(permisos.creditosAutorizar)) {
        <app-carga-excel
          titulo="Cuentas por cobrar pendientes"
          [urlPlantilla]="plantillaCobrar"
          [indicaciones]="indicacionesCobrar"
          etiquetaClave="Comprobante"
          etiquetaDescripcion="Cliente"
          [enviar]="cobrar"
        />
      }
      @if (sesion.tiene(permisos.creditosPagarRegistrar)) {
        <app-carga-excel
          titulo="Cuentas por pagar pendientes"
          [urlPlantilla]="plantillaPagar"
          [indicaciones]="indicacionesPagar"
          etiquetaClave="Comprobante"
          etiquetaDescripcion="Proveedor"
          [enviar]="pagar"
        />
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CargaCuentas {
  private readonly api = inject(CreditosApi);
  protected readonly sesion = inject(SesionService);
  protected readonly permisos = PERMISOS;
  protected readonly plantillaCobrar = urlPlantillaCuentas('cobrar');
  protected readonly plantillaPagar = urlPlantillaCuentas('pagar');
  protected readonly indicacionesCobrar = [
    'Registre antes a los clientes. Una fila por documento con saldo pendiente.',
    'Las cuentas cargadas se cobran en caja con abonos, como cualquier venta al crédito.',
  ];
  protected readonly indicacionesPagar = [
    'Registre antes a los proveedores. Una fila por documento con saldo pendiente.',
    'Las detracciones pendientes no se cargan: deposítelas y registre el pago aparte.',
  ];
  protected readonly cobrar = (archivo: File, aplicar: boolean) =>
    this.api.cargarCuentas('cobrar', archivo, aplicar);
  protected readonly pagar = (archivo: File, aplicar: boolean) =>
    this.api.cargarCuentas('pagar', archivo, aplicar);
}
