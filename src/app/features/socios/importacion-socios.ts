import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { CargaExcel } from '../../shared/ui/carga-excel';
import { SociosApi, URL_PLANTILLA_SOCIOS } from './socios.api';

@Component({
  selector: 'app-importacion-socios',
  imports: [RouterLink, CargaExcel],
  template: `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 class="titulo-pagina">Carga inicial de clientes y proveedores</h1>
        <a routerLink="/socios" class="btn-enlace">Volver a socios</a>
      </div>
      <app-carga-excel
        titulo="Importar desde Excel"
        [urlPlantilla]="urlPlantilla"
        [indicaciones]="indicaciones"
        etiquetaClave="Documento"
        etiquetaDescripcion="Nombre"
        [enviar]="enviar"
      />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportacionSocios {
  private readonly api = inject(SociosApi);
  protected readonly urlPlantilla = URL_PLANTILLA_SOCIOS;
  protected readonly indicaciones = [
    'Un documento por fila (máximo 5.000). Los que ya estén registrados se rechazan.',
    'Los datos de SUNAT se completan después con "Actualizar SUNAT" en cada ficha.',
  ];
  protected readonly enviar = (archivo: File, aplicar: boolean) =>
    this.api.importar(archivo, aplicar);
}
