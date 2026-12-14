import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Observable, firstValueFrom } from 'rxjs';

import { Problema, aProblema } from '../../core/http/problema';
import {
  EstadoAprobacion,
  Pagina,
  PendientesAprobacion,
  SolicitudAprobacion,
  TipoAprobacion,
} from '../../core/modelos/api.modelos';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { DialogosService } from '../../shared/ui/dialogos';
import { ErrorApi } from '../../shared/ui/error-api';
import { Paginador } from '../../shared/ui/paginador';
import { AprobacionesApi } from './aprobaciones.api';

export const NOMBRE_TIPO_APROBACION: Record<TipoAprobacion, string> = {
  DESCUENTO: 'Descuento sobre el tope',
  ORDEN_COMPRA: 'Orden de compra',
  AJUSTE_INVENTARIO: 'Ajuste de inventario',
  DEVOLUCION: 'Devolución o anulación',
  CREDITO: 'Venta al crédito',
};

export const ESTADO_APROBACION: Record<EstadoAprobacion, { texto: string; clase: string }> = {
  PENDIENTE: { texto: 'Pendiente', clase: 'insignia-alerta' },
  APROBADA: { texto: 'Aprobada', clase: 'insignia-ok' },
  RECHAZADA: { texto: 'Rechazada', clase: 'insignia-peligro' },
  EJECUTADA: { texto: 'Ejecutada', clase: 'insignia-neutra' },
  CANCELADA: { texto: 'Cancelada', clase: 'insignia-neutra' },
};

/**
 * Operaciones que esperan a un supervisor: quien tiene el permiso las aprueba o rechaza (nunca las
 * propias) y quien las pidió, una vez aprobadas, las ejecuta.
 */
@Component({
  selector: 'app-aprobaciones',
  imports: [ReactiveFormsModule, DatePipe, DecimalPipe, ErrorApi, Paginador],
  template: `
    <section class="space-y-4">
      <div>
        <h1 class="titulo-pagina">Aprobaciones</h1>
        <p class="mt-1 text-sm text-texto-2">
          Descuentos sobre el tope, órdenes de compra grandes, ajustes de inventario y devoluciones
          que esperan a un supervisor. Aprobada, quien la pidió la ejecuta (vale 7 días).
        </p>
      </div>
      <nav class="flex flex-wrap gap-1 border-b border-borde" aria-label="Bandejas">
        <button
          type="button"
          class="pestana"
          [class.border-acento]="!propias()"
          [class.text-texto-acento]="!propias()"
          [attr.aria-current]="!propias() ? 'page' : null"
          (click)="ver(false)"
        >
          Por aprobar
          @if (pendientes()?.porAprobar; as n) {
            <span class="insignia-alerta ml-1">{{ n }}</span>
          }
        </button>
        <button
          type="button"
          class="pestana"
          [class.border-acento]="propias()"
          [class.text-texto-acento]="propias()"
          [attr.aria-current]="propias() ? 'page' : null"
          (click)="ver(true)"
        >
          Mis solicitudes
          @if (pendientes()?.aprobadasPorEjecutar; as n) {
            <span class="insignia-ok ml-1">{{ n }}</span>
          }
        </button>
      </nav>
      <form [formGroup]="filtros" (ngSubmit)="buscar(0)" class="barra-filtros">
        <div>
          <label for="ap-estado" class="etiqueta">Estado</label>
          <select id="ap-estado" class="campo" formControlName="estado">
            <option value="">Todos</option>
            @for (e of estadosFiltro; track e) {
              <option [value]="e">{{ estados[e].texto }}</option>
            }
          </select>
        </div>
        <div>
          <label for="ap-tipo" class="etiqueta">Tipo</label>
          <select id="ap-tipo" class="campo" formControlName="tipo">
            <option value="">Todos</option>
            @for (t of tipos; track t) {
              <option [value]="t">{{ nombres[t] }}</option>
            }
          </select>
        </div>
        <button type="submit" class="btn-secundario">Buscar</button>
      </form>
      <app-error-api [problema]="error()" />
      <ul class="space-y-2">
        @for (s of pagina()?.contenido ?? []; track s.id) {
          <li class="tarjeta space-y-2">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p class="font-semibold">
                  <span class="font-mono">{{ s.numero }}</span> · {{ nombres[s.tipo] }}
                  <span [class]="estados[s.estado].clase + ' ml-1'">{{
                    s.vencida ? 'Vencida' : estados[s.estado].texto
                  }}</span>
                </p>
                <p class="text-sm">{{ s.resumen }}</p>
                <p class="text-xs text-texto-suave">
                  Pidió {{ s.solicitante }} el {{ s.fechaSolicitud | date: 'dd/MM/yyyy HH:mm' }}
                  @if (s.monto !== null) {
                    · S/ {{ s.monto | number: '1.2-2' }}
                  }
                  @if (s.resueltoPor && s.estado !== 'CANCELADA') {
                    · {{ s.estado === 'RECHAZADA' ? 'rechazó' : 'aprobó' }} {{ s.resueltoPor }}
                  }
                </p>
                @if (s.motivo) {
                  <p class="text-xs" [class.text-peligro-texto]="s.estado === 'RECHAZADA'">
                    {{ s.motivo }}
                  </p>
                }
              </div>
              <div class="flex flex-wrap gap-2">
                @if (s.puedeAprobar) {
                  <button type="button" class="btn-primario" (click)="aprobar(s)">Aprobar</button>
                  <button type="button" class="btn-secundario" (click)="rechazar(s)">
                    Rechazar
                  </button>
                }
                @if (s.propia && s.estado === 'APROBADA' && !s.vencida) {
                  <button type="button" class="btn-primario" (click)="ejecutar(s)">Ejecutar</button>
                }
                @if (s.propia && (s.estado === 'PENDIENTE' || s.estado === 'APROBADA')) {
                  <button type="button" class="btn-enlace" (click)="cancelar(s)">Cancelar</button>
                }
              </div>
            </div>
          </li>
        } @empty {
          <li class="tarjeta py-6 text-center text-texto-suave">
            {{ propias() ? 'No ha pedido aprobaciones.' : 'No hay solicitudes por resolver.' }}
          </li>
        }
      </ul>
      <app-paginador [pagina]="pagina()" (cambiar)="buscar($event)" />
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Aprobaciones implements OnInit {
  private readonly api = inject(AprobacionesApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly avisos = inject(NotificacionesService);
  private readonly dialogos = inject(DialogosService);
  protected readonly nombres = NOMBRE_TIPO_APROBACION;
  protected readonly estados = ESTADO_APROBACION;
  protected readonly tipos = Object.keys(NOMBRE_TIPO_APROBACION) as TipoAprobacion[];
  protected readonly estadosFiltro = Object.keys(ESTADO_APROBACION) as EstadoAprobacion[];
  protected readonly propias = signal(false);
  protected readonly pagina = signal<Pagina<SolicitudAprobacion> | null>(null);
  protected readonly pendientes = signal<PendientesAprobacion | null>(null);
  protected readonly error = signal<Problema | null>(null);
  protected readonly filtros = this.fb.group({
    estado: ['PENDIENTE' as EstadoAprobacion | ''],
    tipo: ['' as TipoAprobacion | ''],
  });

  ngOnInit(): void {
    void this.buscar(0);
  }

  protected ver(propias: boolean): void {
    this.propias.set(propias);
    this.filtros.controls.estado.setValue(propias ? '' : 'PENDIENTE');
    void this.buscar(0);
  }

  protected async buscar(pagina: number): Promise<void> {
    try {
      this.error.set(null);
      const [lista, pendientes] = await Promise.all([
        firstValueFrom(
          this.api.listar({ propias: this.propias(), ...this.filtros.getRawValue(), pagina }),
        ),
        firstValueFrom(this.api.pendientes()),
      ]);
      this.pagina.set(lista);
      this.pendientes.set(pendientes);
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected async aprobar(s: SolicitudAprobacion): Promise<void> {
    const motivo = await this.dialogos.pedirTexto({
      titulo: `Aprobar ${s.numero}`,
      mensaje: s.resumen,
      etiqueta: 'Comentario (opcional)',
      aceptar: 'Aprobar',
      opcional: true,
    });
    if (motivo === null) return;
    await this.resolver(() => this.api.aprobar(s.id, motivo || null), `${s.numero} aprobada.`);
  }

  protected async rechazar(s: SolicitudAprobacion): Promise<void> {
    const motivo = await this.dialogos.pedirTexto({
      titulo: `Rechazar ${s.numero}`,
      mensaje: s.resumen,
      aceptar: 'Rechazar',
      peligro: true,
    });
    if (!motivo) return;
    await this.resolver(() => this.api.rechazar(s.id, motivo), `${s.numero} rechazada.`);
  }

  protected async cancelar(s: SolicitudAprobacion): Promise<void> {
    const ok = await this.dialogos.confirmar({
      titulo: `Cancelar ${s.numero}`,
      mensaje: 'La operación no se hará.',
      aceptar: 'Cancelar solicitud',
      peligro: true,
    });
    if (!ok) return;
    await this.resolver(() => this.api.cancelar(s.id), `${s.numero} cancelada.`);
  }

  /** Repite la operación aprobada: si falla (cambió el stock, se cerró la caja), sigue aprobada. */
  protected async ejecutar(s: SolicitudAprobacion): Promise<void> {
    await this.resolver(() => this.api.ejecutar(s), `${s.numero}: operación realizada.`);
  }

  private async resolver(accion: () => Observable<unknown>, exito: string): Promise<void> {
    try {
      this.error.set(null);
      await firstValueFrom(accion());
      this.avisos.exito(exito);
      await this.buscar(this.pagina()?.pagina ?? 0);
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }
}
