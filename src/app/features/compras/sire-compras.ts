import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';
import { Problema, aProblema } from '../../core/http/problema';
import {
  ConciliacionSire,
  EstadoConciliacionSire,
  TicketSire,
} from '../../core/modelos/api.modelos';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { DialogosService } from '../../shared/ui/dialogos';
import { ErrorApi } from '../../shared/ui/error-api';
import { ComprasApi } from './compras.api';

export const ESTADO_SIRE: Record<EstadoConciliacionSire, { texto: string; clase: string }> = {
  COINCIDE: { texto: 'Coincide', clase: 'insignia-ok' },
  IMPORTE_DISTINTO: { texto: 'Importe distinto', clase: 'insignia-alerta' },
  FALTA_REGISTRAR: { texto: 'Falta registrar', clase: 'insignia-peligro' },
  OTRO_PERIODO: { texto: 'Registrada en otro mes', clase: 'insignia-info' },
  NO_ESTA_EN_SUNAT: { texto: 'No está en SUNAT', clase: 'insignia-alerta' },
};

/**
 * SIRE, registro de compras: se pide a SUNAT la propuesta del mes, se compara con las compras
 * registradas y, si todo cuadra, se acepta (queda como registro preliminar en SUNAT).
 */
@Component({
  selector: 'app-sire-compras',
  imports: [ReactiveFormsModule, RouterLink, DatePipe, DecimalPipe, ErrorApi],
  template: `
    <section class="space-y-4">
      <p class="text-sm text-texto-2">
        SUNAT arma la propuesta del registro de compras con los comprobantes electrónicos emitidos a
        la empresa. Compárela con lo registrado: lo que falta registrar no da crédito fiscal.
        Requiere SIRE activado en el facturador.
      </p>
      <form [formGroup]="filtros" (ngSubmit)="conciliar()" class="barra-filtros">
        <div>
          <label for="sire-periodo" class="etiqueta">Período</label>
          <input id="sire-periodo" type="month" class="campo" formControlName="periodo" />
        </div>
        <button type="submit" class="btn-secundario" [disabled]="ocupado()">Comparar</button>
        @if (puedeOperar) {
          <button type="button" class="btn-secundario" [disabled]="ocupado()" (click)="pedir()">
            Pedir propuesta a SUNAT
          </button>
        }
        @if (ticket(); as t) {
          <span class="text-sm">
            Ticket {{ t.numero }}: {{ t.descripcion ?? t.estado }}
            @if (!t.finalizado) {
              <button type="button" class="btn-enlace ml-1" (click)="refrescar(t)">
                Actualizar
              </button>
            }
          </span>
        }
      </form>
      <app-error-api [problema]="error()" />
      @if (conciliacion(); as c) {
        <div class="grid gap-2 sm:grid-cols-4">
          <div class="tarjeta">
            <p class="etiqueta">En SUNAT</p>
            <p class="text-xl font-semibold">{{ c.enSunat }}</p>
          </div>
          <div class="tarjeta">
            <p class="etiqueta">Registradas</p>
            <p class="text-xl font-semibold">{{ c.enSistema }}</p>
          </div>
          <div class="tarjeta">
            <p class="etiqueta">Coinciden</p>
            <p class="text-xl font-semibold">{{ c.coinciden }}</p>
          </div>
          <div class="tarjeta">
            <p class="etiqueta">Por revisar</p>
            <p class="text-xl font-semibold" [class.text-peligro-texto]="c.diferencias > 0">
              {{ c.diferencias }}
            </p>
          </div>
        </div>
        @if (c.enSunat === 0) {
          <p class="aviso-caja">
            La propuesta de SUNAT de este mes aún no está en el facturador: pídala y vuelva a
            comparar cuando termine el ticket.
          </p>
        }
        <div class="tarjeta tabla-contenedor p-0 sm:p-0">
          <table class="tabla">
            <thead>
              <tr>
                <th scope="col">Estado</th>
                <th scope="col">Comprobante</th>
                <th scope="col">Proveedor</th>
                <th scope="col">Emisión</th>
                <th scope="col" class="text-right">SUNAT</th>
                <th scope="col" class="text-right">Sistema</th>
                <th scope="col">Compra</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-borde">
              @for (f of filasVisibles(); track f.rucProveedor + f.tipo + f.comprobante) {
                <tr>
                  <td>
                    <span [class]="estados[f.estado].clase">{{ estados[f.estado].texto }}</span>
                  </td>
                  <td class="font-mono">{{ f.tipo }} · {{ f.comprobante }}</td>
                  <td>
                    {{ f.proveedor }}
                    <span class="block text-xs text-texto-suave">{{ f.rucProveedor }}</span>
                  </td>
                  <td>{{ f.fechaEmision | date: 'dd/MM/yyyy' }}</td>
                  <td class="text-right">{{ f.totalSunat | number: '1.2-2' }}</td>
                  <td class="text-right">{{ f.totalSistema | number: '1.2-2' }}</td>
                  <td>
                    @if (f.compraId) {
                      <a
                        [routerLink]="['/compras/documento', f.compraId]"
                        class="font-mono text-texto-acento hover:underline"
                        >{{ f.compraNumero }}</a
                      >
                      @if (f.estado === 'OTRO_PERIODO') {
                        <span class="block text-xs text-texto-suave">
                          contable {{ f.fechaContable | date: 'MM/yyyy' }}
                        </span>
                      }
                    } @else if (f.estado === 'FALTA_REGISTRAR') {
                      <a routerLink="/compras/registrar" class="btn-enlace">Registrar</a>
                    }
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="7" class="py-6 text-center text-texto-suave">Nada que comparar.</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <label class="flex items-center gap-2 text-sm">
            <input
              id="sire-todas"
              type="checkbox"
              [checked]="verTodas()"
              (change)="verTodas.set(!verTodas())"
            />
            Mostrar también las que coinciden
          </label>
          @if (puedeOperar && c.enSunat > 0) {
            <button
              type="button"
              class="btn-primario ml-auto"
              [disabled]="ocupado()"
              (click)="aceptar(c)"
            >
              Aceptar la propuesta en SUNAT
            </button>
          }
        </div>
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SireCompras {
  private readonly api = inject(ComprasApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly avisos = inject(NotificacionesService);
  private readonly dialogos = inject(DialogosService);
  protected readonly puedeOperar = inject(SesionService).tiene(PERMISOS.comprasSire);
  protected readonly estados = ESTADO_SIRE;
  protected readonly conciliacion = signal<ConciliacionSire | null>(null);
  protected readonly ticket = signal<TicketSire | null>(null);
  protected readonly error = signal<Problema | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly verTodas = signal(false);
  protected readonly filtros = this.fb.group({ periodo: [mesAnterior()] });
  protected readonly filasVisibles = computed(() =>
    (this.conciliacion()?.filas ?? []).filter((f) => this.verTodas() || f.estado !== 'COINCIDE'),
  );

  protected async conciliar(): Promise<void> {
    const [anio, mes] = this.periodo();
    await this.correr(async () =>
      this.conciliacion.set(await firstValueFrom(this.api.conciliacionSire(anio, mes))),
    );
  }

  protected async pedir(): Promise<void> {
    const [anio, mes] = this.periodo();
    await this.correr(async () =>
      this.ticket.set(await firstValueFrom(this.api.propuestaSire(anio, mes))),
    );
  }

  protected async refrescar(t: TicketSire): Promise<void> {
    if (!t.numero) return;
    const numero = t.numero;
    await this.correr(async () => {
      const nuevo = await firstValueFrom(this.api.ticketSire(numero));
      this.ticket.set(nuevo);
      if (nuevo.finalizado && nuevo.exitoso) await this.conciliar();
    });
  }

  protected async aceptar(c: ConciliacionSire): Promise<void> {
    const ok = await this.dialogos.confirmar({
      titulo: `Aceptar la propuesta de ${c.periodo}`,
      mensaje:
        c.diferencias > 0
          ? `Hay ${c.diferencias} comprobantes por revisar. Aceptar deja la propuesta de SUNAT como registro preliminar.`
          : 'La propuesta de SUNAT queda como registro preliminar del mes.',
      aceptar: 'Aceptar en SUNAT',
      peligro: c.diferencias > 0,
    });
    if (!ok) return;
    const [anio, mes] = this.periodo();
    await this.correr(async () => {
      const t = await firstValueFrom(this.api.aceptarSire(anio, mes));
      this.ticket.set(t);
      this.avisos.exito(`Propuesta de ${c.periodo} enviada a SUNAT (ticket ${t.numero ?? '—'}).`);
    });
  }

  private periodo(): [number, number] {
    const [anio, mes] = this.filtros.controls.periodo.value.split('-').map(Number);
    return [anio, mes];
  }

  private async correr(accion: () => Promise<void>): Promise<void> {
    try {
      this.ocupado.set(true);
      this.error.set(null);
      await accion();
    } catch (e) {
      this.error.set(aProblema(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}

/** El registro de compras se trabaja después de cerrar el mes. */
function mesAnterior(): string {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
