import { DatePipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';
import { Problema, aProblema } from '../../core/http/problema';
import { CuentaPagar, MedioPagoProveedor } from '../../core/modelos/api.modelos';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { ErrorApi } from '../../shared/ui/error-api';
import { hoyEnLima } from '../centros/arbol';
import { CreditosApi } from './creditos.api';
import { SIMBOLO } from './cuentas-pagar';

const MEDIOS: Record<MedioPagoProveedor, string> = {
  EFECTIVO: 'Efectivo',
  TRANSFERENCIA: 'Transferencia',
  DEPOSITO: 'Depósito',
  CHEQUE: 'Cheque',
};

const TIPOS = {
  PAGO: 'Pago',
  NOTA_CREDITO: 'Nota de crédito',
  ANULACION_NOTA: 'Anulación de nota',
};

/** La deuda con el proveedor: pagos, detracción y avisos (plazo SPOT, bancarización). */
@Component({
  selector: 'app-cuenta-pagar-detalle',
  imports: [ReactiveFormsModule, RouterLink, DatePipe, DecimalPipe, ErrorApi],
  template: `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h1 class="titulo-pagina">
          Cuenta por pagar <span class="font-mono">{{ cuenta()?.numero }}</span>
        </h1>
        <a routerLink="/creditos/pagar" class="btn-enlace">Volver a cuentas por pagar</a>
      </div>
      <app-error-api [problema]="error()" />
      @if (cuenta(); as c) {
        @for (a of c.avisos; track $index) {
          <p class="aviso-caja" role="status">
            {{ a }}
          </p>
        }
        <section class="tarjeta grid gap-3 text-sm sm:grid-cols-4">
          <div class="sm:col-span-2">
            <p class="etiqueta">Proveedor</p>
            <p>
              <span class="font-mono">{{ c.proveedorDocumento }}</span> · {{ c.proveedorNombre }}
            </p>
          </div>
          <div>
            <p class="etiqueta">Comprobante</p>
            <p class="font-mono">{{ c.comprobante }}</p>
            <p class="text-xs text-texto-suave">{{ c.compraNumero ?? 'Del sistema anterior' }}</p>
          </div>
          <div>
            <p class="etiqueta">Emisión · vencimiento</p>
            <p [class.text-peligro-texto]="c.vencida">
              {{ c.fechaEmision | date: 'dd/MM/yyyy' }} ·
              {{ c.fechaVencimiento | date: 'dd/MM/yyyy' }}
            </p>
          </div>
          <div>
            <p class="etiqueta">Monto</p>
            <p>{{ simbolo[c.moneda] }} {{ c.monto | number: '1.2-2' }}</p>
          </div>
          <div>
            <p class="etiqueta">Saldo al proveedor</p>
            <p class="font-semibold">{{ simbolo[c.moneda] }} {{ c.saldo | number: '1.2-2' }}</p>
          </div>
          <div>
            <p class="etiqueta">Estado</p>
            <p>{{ estado() }}</p>
          </div>
          @if (c.detraccionSoles !== null) {
            <div>
              <p class="etiqueta">Detracción</p>
              <p>
                S/ {{ c.detraccionSoles | number: '1.2-2' }}
                @if (c.detraccionEstado === 'DEPOSITADA') {
                  <span class="block text-xs text-exito-texto">
                    Constancia {{ c.detraccionConstancia }} del
                    {{ c.detraccionFecha | date: 'dd/MM/yyyy' }}
                  </span>
                } @else {
                  <span class="block text-xs text-aviso-texto">
                    Hasta el {{ c.detraccionVence | date: 'dd/MM/yyyy' }}
                    {{ c.cuentaDetracciones ? '· cta. ' + c.cuentaDetracciones : '' }}
                  </span>
                }
              </p>
            </div>
          }
          @if (c.percepcionSoles !== null) {
            <div>
              <p class="etiqueta">Percepción</p>
              <p>
                S/ {{ c.percepcionSoles | number: '1.2-2' }}
                <span class="block text-xs text-texto-suave">Incluida en el saldo</span>
              </p>
            </div>
          }
        </section>

        <div class="grid gap-4 lg:grid-cols-[1fr_22rem]">
          <section class="tarjeta space-y-2">
            <h2 class="font-semibold">Pagos y notas de crédito</h2>
            <ul class="divide-y divide-borde text-sm">
              @for (p of c.pagos; track p.id) {
                <li class="flex justify-between gap-2 py-2">
                  <span>
                    {{ p.fecha | date: 'dd/MM/yyyy' }} · {{ tipos[p.tipo] }}
                    {{ p.medio ? '· ' + medios[p.medio] : '' }}
                    <span class="block text-xs text-texto-suave">
                      {{ p.referencia }}{{ p.banco ? ' · ' + p.banco : '' }} · {{ p.usuario }}
                    </span>
                    @if (p.retencion !== null) {
                      <span class="block text-xs text-texto-suave">
                        Retención {{ p.retencion | number: '1.2-2' }} ·
                        <a
                          class="text-texto-acento hover:underline"
                          routerLink="/facturacion/retenciones"
                          [queryParams]="{ texto: p.comprobanteRetencion }"
                          >{{ p.comprobanteRetencion }}</a
                        >
                      </span>
                    }
                  </span>
                  <span
                    class="font-semibold"
                    [class.text-texto-suave]="p.tipo === 'ANULACION_NOTA'"
                  >
                    {{ p.tipo === 'ANULACION_NOTA' ? '+' : '' }}{{ p.monto | number: '1.2-2' }}
                  </span>
                </li>
              } @empty {
                <li class="py-4 text-center text-texto-suave">Aún no hay pagos.</li>
              }
            </ul>
          </section>
          @if (puedeRegistrar()) {
            <div class="space-y-4">
              @if (c.estado === 'PENDIENTE') {
                <form [formGroup]="pago" (ngSubmit)="pagar()" class="tarjeta space-y-2" novalidate>
                  <h2 class="font-semibold">Pago por banco</h2>
                  <div class="grid grid-cols-2 gap-2">
                    <div>
                      <label for="pp-medio" class="etiqueta">Medio</label>
                      <select id="pp-medio" class="campo" formControlName="medio">
                        <option value="TRANSFERENCIA">Transferencia</option>
                        <option value="DEPOSITO">Depósito</option>
                        <option value="CHEQUE">Cheque</option>
                      </select>
                    </div>
                    <div>
                      <label for="pp-fecha" class="etiqueta">Fecha</label>
                      <input id="pp-fecha" type="date" class="campo" formControlName="fecha" />
                    </div>
                    <div>
                      <label for="pp-monto" class="etiqueta">Monto ({{ c.moneda }})</label>
                      <input
                        id="pp-monto"
                        type="number"
                        min="0.01"
                        step="0.01"
                        class="campo text-right"
                        formControlName="monto"
                      />
                    </div>
                    <div>
                      <label for="pp-ref" class="etiqueta">N.° de operación</label>
                      <input id="pp-ref" class="campo" formControlName="referencia" />
                    </div>
                    <div class="col-span-2">
                      <label for="pp-banco" class="etiqueta">Banco / cuenta</label>
                      <input id="pp-banco" class="campo" formControlName="banco" />
                    </div>
                  </div>
                  @if (retencionPropuesta(); as r) {
                    <p class="text-xs text-aviso-texto">
                      Se retienen {{ simbolo[c.moneda] }} {{ r.retencion | number: '1.2-2' }} (3 %;
                      en soles al tipo de cambio del día) y se emite el comprobante de retención:
                      transfiera {{ simbolo[c.moneda] }} {{ r.neto | number: '1.2-2' }} al
                      proveedor.
                    </p>
                  }
                  <button type="submit" class="btn-primario">Registrar pago</button>
                </form>
              }
              @if (c.detraccionEstado === 'PENDIENTE' && c.estado !== 'ANULADA') {
                <form
                  [formGroup]="constancia"
                  (ngSubmit)="depositar()"
                  class="tarjeta space-y-2"
                  novalidate
                >
                  <h2 class="font-semibold">Depósito de la detracción</h2>
                  <div class="grid grid-cols-2 gap-2">
                    <div>
                      <label for="pd-numero" class="etiqueta">N.° de constancia</label>
                      <input id="pd-numero" class="campo font-mono" formControlName="numero" />
                    </div>
                    <div>
                      <label for="pd-fecha" class="etiqueta">Fecha</label>
                      <input id="pd-fecha" type="date" class="campo" formControlName="fecha" />
                    </div>
                  </div>
                  <button type="submit" class="btn-secundario">Registrar constancia</button>
                </form>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CuentaPagarDetalle implements OnInit {
  private readonly api = inject(CreditosApi);
  private readonly sesion = inject(SesionService);
  private readonly avisos = inject(NotificacionesService);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly simbolo = SIMBOLO;
  protected readonly medios = MEDIOS;
  protected readonly tipos = TIPOS;
  readonly id = input.required<string>();
  protected readonly cuenta = signal<CuentaPagar | null>(null);
  protected readonly error = signal<Problema | null>(null);
  protected readonly puedeRegistrar = computed(() =>
    this.sesion.tiene(PERMISOS.creditosPagarRegistrar),
  );
  protected readonly estado = computed(() => {
    const c = this.cuenta();
    if (!c) return '';
    if (c.estado === 'PAGADA') return 'Pagada';
    if (c.estado === 'ANULADA') return 'Anulada';
    return c.vencida ? 'Vencida' : 'Pendiente';
  });

  protected readonly pago = this.fb.group({
    medio: ['TRANSFERENCIA' as MedioPagoProveedor],
    fecha: [hoyEnLima(), Validators.required],
    monto: [null as number | null, [Validators.required, Validators.min(0.01)]],
    referencia: ['', [Validators.required, Validators.maxLength(60)]],
    banco: ['', Validators.maxLength(60)],
  });
  private readonly montoPago = toSignal(this.pago.controls.monto.valueChanges, {
    initialValue: null,
  });
  /** Agente de retención: el monto cancela la deuda y al proveedor se le entrega el 97 %. */
  protected readonly retencionPropuesta = computed(() => {
    const monto = Number(this.montoPago() ?? 0);
    if (!this.cuenta()?.retiene || !(monto > 0)) return null;
    const retencion = Math.round(monto * 3) / 100;
    return { retencion, neto: Math.round((monto - retencion) * 100) / 100 };
  });
  protected readonly constancia = this.fb.group({
    numero: ['', [Validators.required, Validators.pattern(/^[0-9A-Za-z-]{4,20}$/)]],
    fecha: [hoyEnLima(), Validators.required],
  });

  ngOnInit(): void {
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      const c = await firstValueFrom(this.api.cuentaPagar(this.id()));
      this.cuenta.set(c);
      this.pago.controls.monto.setValue(c.saldo);
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected async pagar(): Promise<void> {
    if (this.pago.invalid) {
      this.pago.markAllAsTouched();
      this.error.set({
        status: 400,
        title: 'Pago incompleto',
        detail:
          'Indique el medio, la fecha, el monto (mayor que cero) y el N.° de operación o de cheque.',
      });
      return;
    }
    const v = this.pago.getRawValue();
    try {
      this.error.set(null);
      const c = await firstValueFrom(
        this.api.pagar(this.id(), {
          fecha: v.fecha,
          monto: Number(v.monto),
          medio: v.medio,
          referencia: v.referencia,
          banco: v.banco || null,
        }),
      );
      this.cuenta.set(c);
      this.pago.patchValue({ monto: c.saldo, referencia: '', banco: '' });
      this.avisos.exito(
        c.estado === 'PAGADA' ? `${c.comprobante} quedó pagada.` : 'Pago registrado.',
      );
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected async depositar(): Promise<void> {
    if (this.constancia.invalid) {
      this.constancia.markAllAsTouched();
      this.error.set({
        status: 400,
        title: 'Constancia incompleta',
        detail:
          'Escriba el N.° de constancia del depósito en el Banco de la Nación (4 a 20 letras o números) y su fecha.',
      });
      return;
    }
    const v = this.constancia.getRawValue();
    try {
      this.error.set(null);
      this.cuenta.set(await firstValueFrom(this.api.detraccion(this.id(), v.numero, v.fecha)));
      this.avisos.exito('Constancia de detracción registrada.');
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }
}
