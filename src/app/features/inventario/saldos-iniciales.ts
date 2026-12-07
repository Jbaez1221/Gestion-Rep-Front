import { ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core';

import { CargaExcel } from '../../shared/ui/carga-excel';
import { hoyEnLima } from '../centros/arbol';
import { InventarioApi, URL_PLANTILLA_SALDOS } from './inventario.api';

/** Stock con que arranca cada almacén: un saldo inicial por artículo y almacén. */
@Component({
  selector: 'app-saldos-iniciales',
  imports: [CargaExcel],
  template: `
    <app-carga-excel
      titulo="Carga del stock inicial"
      [urlPlantilla]="urlPlantilla"
      [indicaciones]="indicaciones"
      etiquetaClave="Artículo"
      etiquetaDescripcion="Almacén"
      [enviar]="enviar"
    >
      <div>
        <label for="saldo-fecha" class="etiqueta">Fecha del saldo inicial</label>
        <input
          id="saldo-fecha"
          type="date"
          class="campo"
          [value]="fecha()"
          (change)="cambiarFecha($event)"
        />
      </div>
    </app-carga-excel>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SaldosIniciales {
  private readonly api = inject(InventarioApi);
  private readonly carga = viewChild(CargaExcel);
  protected readonly urlPlantilla = URL_PLANTILLA_SALDOS;
  protected readonly fecha = signal(hoyEnLima());
  protected readonly indicaciones = [
    'Una fila por artículo y almacén (o por lote), con la cantidad en unidad base y el costo unitario sin IGV.',
    'Cada artículo admite un solo saldo inicial por almacén: lo que falte después se corrige con un ajuste o un conteo.',
  ];
  protected readonly enviar = (archivo: File, aplicar: boolean) =>
    this.api.importarSaldos(archivo, this.fecha(), aplicar);

  protected cambiarFecha(evento: Event): void {
    this.fecha.set((evento.target as HTMLInputElement).value || hoyEnLima());
    this.carga()?.reiniciar();
  }
}
