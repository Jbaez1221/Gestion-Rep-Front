import { DatePipe, DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { SesionService } from '../../core/auth/sesion.service';
import { Problema, aProblema } from '../../core/http/problema';
import {
  CuentaPorCobrarListado,
  EstadoCuenta,
  Pagina,
  ResumenCobrar,
} from '../../core/modelos/api.modelos';
import { ErrorApi } from '../../shared/ui/error-api';
import { Paginador } from '../../shared/ui/paginador';
import { CreditosApi } from './creditos.api';

/** Cuentas por cobrar de las ventas al crédito, con su vencimiento y saldo. */
@Component({
  selector: 'app-cuentas-cobrar',
  imports: [ReactiveFormsModule, RouterLink, DatePipe, DecimalPipe, ErrorApi, Paginador],
  template: `
    <div class="space-y-4">
      <p class="text-sm text-texto-2">
        Cada venta al crédito deja una cuenta por cobrar que vence según los días de crédito del
        cliente. Se cancela con abonos en caja o con notas de crédito.
      </p>
      @if (resumen(); as r) {
        <div class="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div class="tarjeta">
            <p class="etiqueta">Por vencer</p>
            <p class="text-lg font-semibold">S/ {{ r.antiguedad.porVencer | number: '1.2-2' }}</p>
          </div>
          <div class="tarjeta">
            <p class="etiqueta">Vencido 1-30 días</p>
            <p class="text-lg font-semibold">S/ {{ r.antiguedad.vencido1a30 | number: '1.2-2' }}</p>
          </div>
          <div class="tarjeta">
            <p class="etiqueta">31-60 días</p>
            <p class="text-lg font-semibold">
              S/ {{ r.antiguedad.vencido31a60 | number: '1.2-2' }}
            </p>
          </div>
          <div class="tarjeta">
            <p class="etiqueta">61-90 días</p>
            <p class="text-lg font-semibold">
              S/ {{ r.antiguedad.vencido61a90 | number: '1.2-2' }}
            </p>
          </div>
          <div class="tarjeta">
            <p class="etiqueta">Más de 90 días</p>
            <p
              class="text-lg font-semibold"
              [class.text-peligro-texto]="r.antiguedad.vencidoMas90 > 0"
            >
              S/ {{ r.antiguedad.vencidoMas90 | number: '1.2-2' }}
            </p>
          </div>
          <div class="tarjeta">
            <p class="etiqueta">Total por cobrar</p>
            <p class="text-lg font-semibold">S/ {{ r.antiguedad.total | number: '1.2-2' }}</p>
            <p class="text-xs text-texto-suave">
              {{ r.clientesConDeudaVencida }} cliente(s) con deuda vencida ·
              {{ r.vencenEn7Dias }} vencen en 7 días
            </p>
          </div>
        </div>
      }
      <form [formGroup]="filtros" (ngSubmit)="buscar(0)" class="barra-filtros">
        <div class="min-w-64">
          <label for="cr-texto" class="etiqueta">Buscar</label>
          <input
            id="cr-texto"
            type="search"
            class="campo"
            formControlName="texto"
            placeholder="Cliente, RUC/DNI o F001-…"
          />
        </div>
        <div>
          <label for="cr-estado" class="etiqueta">Estado</label>
          <select id="cr-estado" class="campo" formControlName="estado">
            <option value="">Todas</option>
            <option value="PENDIENTE">Pendientes</option>
            <option value="PAGADA">Pagadas</option>
          </select>
        </div>
        @if (sucursales().length > 1) {
          <div>
            <label for="cr-sucursal" class="etiqueta">Sucursal</label>
            <select id="cr-sucursal" class="campo" formControlName="sucursalId">
              <option value="">Todas</option>
              @for (s of sucursales(); track s.id) {
                <option [value]="s.id">{{ s.nombre }}</option>
              }
            </select>
          </div>
        }
        <label class="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" formControlName="vencidas" /> Solo vencidas
        </label>
        <button type="submit" class="btn-secundario">Buscar</button>
        <a class="btn-enlace" [href]="excel()" download>Exportar Excel</a>
      </form>
      <app-error-api [problema]="error()" />
      <div class="tarjeta tabla-contenedor p-0 sm:p-0">
        <table class="tabla">
          <thead>
            <tr>
              <th scope="col">Cuenta</th>
              <th scope="col">Cliente</th>
              <th scope="col">Comprobante</th>
              <th scope="col">Vence</th>
              <th scope="col" class="text-right">Monto</th>
              <th scope="col" class="text-right">Saldo</th>
              <th scope="col">Estado</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-borde">
            @for (c of pagina()?.contenido ?? []; track c.id) {
              <tr>
                <td>
                  <a
                    [routerLink]="['/creditos/cuenta', c.id]"
                    class="font-mono text-texto-acento hover:underline"
                    >{{ c.numero }}</a
                  >
                </td>
                <td>
                  {{ c.clienteNombre }}
                  <span class="block font-mono text-xs text-texto-suave">{{
                    c.clienteDocumento
                  }}</span>
                </td>
                <td class="font-mono">{{ c.comprobante }}</td>
                <td [class.text-peligro-texto]="c.vencida">
                  {{ c.fechaVencimiento | date: 'dd/MM/yyyy' }}
                  @if (c.vencida) {
                    <span class="block text-xs">{{ c.diasVencida }} días vencida</span>
                  }
                </td>
                <td class="text-right">{{ c.monto | number: '1.2-2' }}</td>
                <td class="text-right font-semibold">{{ c.saldo | number: '1.2-2' }}</td>
                <td>
                  @if (c.estado === 'PAGADA') {
                    <span class="insignia-ok">Pagada</span>
                  } @else if (c.vencida) {
                    <span class="insignia-peligro">Vencida</span>
                  } @else {
                    <span class="insignia-alerta">Pendiente</span>
                  }
                </td>
              </tr>
            } @empty {
              <tr>
                <td colspan="7" class="py-6 text-center text-texto-suave">
                  No hay cuentas por cobrar con esos filtros.
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <app-paginador [pagina]="pagina()" (cambiar)="buscar($event)" />
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CuentasCobrar implements OnInit {
  private readonly api = inject(CreditosApi);

  /** El Excel de la búsqueda, con los filtros puestos. */
  protected excel(): string {
    return this.api.cuentasExcel(this.filtros.getRawValue());
  }
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly sucursales = inject(SesionService).sucursales;
  protected readonly resumen = signal<ResumenCobrar | null>(null);
  protected readonly pagina = signal<Pagina<CuentaPorCobrarListado> | null>(null);
  protected readonly error = signal<Problema | null>(null);
  protected readonly filtros = this.fb.group({
    texto: [''],
    estado: ['PENDIENTE' as EstadoCuenta | ''],
    vencidas: [false],
    sucursalId: [''],
  });

  ngOnInit(): void {
    void this.buscar(0);
  }

  protected async buscar(pagina: number): Promise<void> {
    try {
      this.error.set(null);
      const f = this.filtros.getRawValue();
      const [lista, resumen] = await Promise.all([
        firstValueFrom(this.api.cuentas({ ...f, pagina })),
        firstValueFrom(this.api.resumenCobrar(f.sucursalId)),
      ]);
      this.pagina.set(lista);
      this.resumen.set(resumen);
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }
}
