import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';
import { Problema, aProblema } from '../../core/http/problema';
import { EstadoComprobante, Pagina, RetencionListado } from '../../core/modelos/api.modelos';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { ErrorApi } from '../../shared/ui/error-api';
import { Paginador } from '../../shared/ui/paginador';
import { ESTADO_COMPROBANTE } from './etiquetas';
import { FacturacionApi } from './facturacion.api';

/**
 * Comprobantes de retención del IGV (tipo 20) que emite la tienda como agente de retención al pagar a
 * proveedores; el registro mensual sirve para la declaración (PDT 626).
 */
@Component({
  selector: 'app-retenciones',
  imports: [ReactiveFormsModule, RouterLink, DatePipe, DecimalPipe, ErrorApi, Paginador],
  template: `
    <section class="space-y-4">
      <div class="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 class="titulo-pagina">Comprobantes de retención</h1>
          <p class="mt-1 text-sm text-texto-2">
            Se emiten solos al pagar a un proveedor sujeto (agente de retención): 3 % del importe
            que se cancela.
          </p>
        </div>
        <a routerLink="/facturacion" class="btn-enlace">Comprobantes de venta</a>
      </div>
      <form [formGroup]="filtros" (ngSubmit)="buscar(0)" class="barra-filtros">
        <div class="min-w-64">
          <label for="re-texto" class="etiqueta">Buscar</label>
          <input
            id="re-texto"
            type="search"
            class="campo"
            formControlName="texto"
            placeholder="Proveedor, RUC, R001-…, F001-… o CP-…"
          />
        </div>
        <div>
          <label for="re-estado" class="etiqueta">Estado</label>
          <select id="re-estado" class="campo" formControlName="estado">
            <option value="">Todos</option>
            @for (e of estadosFiltro; track e) {
              <option [value]="e">{{ estados[e].texto }}</option>
            }
          </select>
        </div>
        <div>
          <label for="re-desde" class="etiqueta">Desde</label>
          <input id="re-desde" type="date" class="campo" formControlName="desde" />
        </div>
        <div>
          <label for="re-hasta" class="etiqueta">Hasta</label>
          <input id="re-hasta" type="date" class="campo" formControlName="hasta" />
        </div>
        <button type="submit" class="btn-secundario">Buscar</button>
      </form>
      <form [formGroup]="registro" class="barra-filtros">
        <div>
          <label for="re-periodo" class="etiqueta">Registro del mes (PDT 626)</label>
          <input id="re-periodo" type="month" class="campo" formControlName="periodo" />
        </div>
        <a class="btn-enlace" [href]="urlRegistro()" download>Descargar Excel</a>
      </form>
      <app-error-api [problema]="error()" />
      <div class="tarjeta tabla-contenedor p-0 sm:p-0">
        <table class="tabla">
          <thead>
            <tr>
              <th scope="col">Comprobante</th>
              <th scope="col">Fecha</th>
              <th scope="col">Proveedor</th>
              <th scope="col">Pagó</th>
              <th scope="col" class="text-right">Importe</th>
              <th scope="col" class="text-right">Retención S/</th>
              <th scope="col">Estado</th>
              <th scope="col"><span class="sr-only">Acciones</span></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-borde">
            @for (r of pagina()?.contenido ?? []; track r.id) {
              <tr>
                <td class="font-mono">{{ r.comprobante }}</td>
                <td>{{ r.fechaEmision | date: 'dd/MM/yyyy' }}</td>
                <td>
                  {{ r.proveedorNombre }}
                  <span class="block text-xs text-texto-suave">{{ r.proveedorDocumento }}</span>
                </td>
                <td>
                  <span class="font-mono">{{ r.documentoNumero }}</span>
                  <span class="block text-xs text-texto-suave">{{ r.origenNumero }}</span>
                </td>
                <td class="text-right">
                  {{ r.moneda === 'USD' ? 'US$' : 'S/' }} {{ r.importePagado | number: '1.2-2' }}
                </td>
                <td class="text-right font-semibold">{{ r.retenidoSoles | number: '1.2-2' }}</td>
                <td>
                  <span [class]="estados[r.estado].clase">{{ estados[r.estado].texto }}</span>
                </td>
                <td class="whitespace-nowrap">
                  <a
                    class="btn-enlace"
                    [href]="api.urlArchivoRetencion(r.id, 'PDF')"
                    target="_blank"
                    rel="noopener"
                    >PDF</a
                  >
                  @if (puedeEnviar && (r.estado === 'ERROR' || r.estado === 'PENDIENTE_ENVIO')) {
                    <button type="button" class="btn-enlace ml-2" (click)="enviar(r)">
                      Enviar
                    </button>
                  }
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="8" class="py-6 text-center text-texto-suave">
                  No hay comprobantes de retención con esos filtros.
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <app-paginador [pagina]="pagina()" (cambiar)="buscar($event)" />
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Retenciones implements OnInit {
  protected readonly api = inject(FacturacionApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly avisos = inject(NotificacionesService);
  protected readonly puedeEnviar = inject(SesionService).tiene(PERMISOS.facturacionEnviar);
  protected readonly estados = ESTADO_COMPROBANTE;
  protected readonly estadosFiltro: EstadoComprobante[] = [
    'PENDIENTE_ENVIO',
    'ENVIADO',
    'ACEPTADO',
    'OBSERVADO',
    'RECHAZADO',
    'ERROR',
  ];
  protected readonly pagina = signal<Pagina<RetencionListado> | null>(null);
  protected readonly error = signal<Problema | null>(null);
  protected readonly filtros = this.fb.group({
    texto: [''],
    estado: ['' as EstadoComprobante | ''],
    desde: [''],
    hasta: [''],
  });
  /** Mes actual en hora de Lima (no en UTC: el último día del mes por la noche seguiría siendo ese mes). */
  protected readonly registro = this.fb.group({
    periodo: [new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' }).slice(0, 7)],
  });
  /** Desde el enlace del pago a proveedor (?texto=R001-…). */
  readonly texto = input<string>();

  ngOnInit(): void {
    const texto = this.texto();
    if (texto) {
      this.filtros.controls.texto.setValue(texto);
      this.filtros.controls.estado.setValue('');
    }
    void this.buscar(0);
  }

  protected urlRegistro(): string {
    const [anio, mes] = this.registro.controls.periodo.value.split('-').map(Number);
    return this.api.urlRegistroRetenciones(anio, mes);
  }

  protected async buscar(pagina: number): Promise<void> {
    try {
      this.error.set(null);
      const f = this.filtros.getRawValue();
      this.pagina.set(
        await firstValueFrom(
          this.api.retenciones({
            ...f,
            desde: f.desde || undefined,
            hasta: f.hasta || undefined,
            pagina,
          }),
        ),
      );
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected async enviar(r: RetencionListado): Promise<void> {
    try {
      this.error.set(null);
      await firstValueFrom(this.api.enviarRetencion(r.id));
      this.avisos.exito(`${r.comprobante} enviado al facturador.`);
      await this.buscar(this.pagina()?.pagina ?? 0);
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }
}
