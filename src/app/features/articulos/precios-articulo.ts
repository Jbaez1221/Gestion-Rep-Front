import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';
import { Problema, aProblema } from '../../core/http/problema';
import {
  AfectacionIgv,
  AlmacenOpcion,
  PrecioArticulo,
  PreciosArticulo as Precios,
  PreciosEnLista,
} from '../../core/modelos/api.modelos';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { ErrorApi } from '../../shared/ui/error-api';
import { InventarioApi } from '../inventario/inventario.api';
import { VentasApi } from '../ventas/ventas.api';

const TASA_IGV = 0.18;

/** Valor sin IGV de un precio con IGV (para compararlo con el costo). */
export function sinIgv(precio: number, afectacion: AfectacionIgv): number {
  return afectacion === 'GRAVADO' ? precio / (1 + TASA_IGV) : precio;
}

/** Precio con IGV de un valor sin IGV (para mostrar la compra como en la factura). */
export function conIgv(valor: number, afectacion: AfectacionIgv): number {
  return afectacion === 'GRAVADO' ? valor * (1 + TASA_IGV) : valor;
}

/** % sobre el costo de un precio con IGV; null sin costo. */
export function margenSobreCosto(
  precio: number,
  costo: number,
  afectacion: AfectacionIgv,
): number | null {
  return costo > 0 ? ((sinIgv(precio, afectacion) - costo) / costo) * 100 : null;
}

/**
 * Precios de venta del artículo como en SAP: se elige la lista y se ve, por unidad, a cuánto se
 * compra y a cuánto se vende. Quien configura precios fija uno a mano (manda sobre el margen) o
 * lo devuelve al margen.
 */
@Component({
  selector: 'app-precios-articulo',
  imports: [ReactiveFormsModule, DecimalPipe, ErrorApi],
  templateUrl: './precios-articulo.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PreciosArticulo {
  private readonly api = inject(VentasApi);
  private readonly inventarioApi = inject(InventarioApi);
  private readonly avisos = inject(NotificacionesService);
  protected readonly sesion = inject(SesionService);

  readonly articuloId = input.required<string>();

  protected readonly datos = signal<Precios | null>(null);
  protected readonly almacenes = signal<AlmacenOpcion[]>([]);
  protected readonly error = signal<Problema | null>(null);
  protected readonly guardando = signal(false);
  /** Fila en edición: lista + unidad. */
  protected readonly editando = signal<string | null>(null);
  protected readonly puedeEditar = computed(() => this.sesion.tiene(PERMISOS.ventasPrecios));
  protected readonly almacen = new FormControl('', { nonNullable: true });
  /** Lista elegida en el desplegable; por defecto la del público. */
  protected readonly listaId = signal<string | null>(null);
  protected readonly lista = computed(() => {
    const listas = this.datos()?.listas ?? [];
    return (
      listas.find((l) => l.listaId === this.listaId()) ??
      listas.find((l) => l.porDefecto) ??
      listas[0] ??
      null
    );
  });
  protected readonly conIgv = conIgv;
  protected readonly sinIgv = sinIgv;
  protected readonly nuevoPrecio = new FormControl<number | null>(null, [
    Validators.required,
    Validators.min(0.01),
  ]);
  private readonly valorNuevo = signal<number | null>(null);

  /** Aviso en vivo mientras se escribe un precio fijo. */
  protected readonly avisoNuevo = computed(() => {
    const d = this.datos();
    const clave = this.editando();
    const precio = this.valorNuevo();
    if (!d || !clave || precio === null || !(precio > 0)) return null;
    const fila = this.filaDe(clave);
    if (!fila) return null;
    const margen = margenSobreCosto(precio, fila.costoUnidad, d.afectacionIgv);
    if (margen === null) return { bajo: false, margen: null };
    return { bajo: margen < 0, margen };
  });

  constructor() {
    this.nuevoPrecio.valueChanges.subscribe((v) =>
      this.valorNuevo.set(v === null || String(v) === '' ? null : Number(v)),
    );
    effect(() => {
      const id = this.articuloId();
      untracked(() => void this.cargar(id));
    });
    if (this.sesion.tiene(PERMISOS.inventarioLeer)) {
      void this.cargarAlmacenes();
    }
  }

  protected clave(l: PreciosEnLista, u: PrecioArticulo): string {
    return `${l.listaId}|${u.unidad}`;
  }

  private filaDe(clave: string): PrecioArticulo | undefined {
    const [listaId, unidad] = clave.split('|');
    return this.datos()
      ?.listas.find((l) => l.listaId === listaId)
      ?.unidades.find((u) => u.unidad === unidad);
  }

  private async cargarAlmacenes(): Promise<void> {
    try {
      this.almacenes.set(await firstValueFrom(this.inventarioApi.almacenes()));
    } catch {
      // Sin almacenes a la vista: el costo sale del que elige el servidor.
    }
  }

  protected async cargar(id = this.articuloId()): Promise<void> {
    try {
      this.error.set(null);
      const d = await firstValueFrom(this.api.preciosDeArticulo(id, this.almacen.value || null));
      this.datos.set(d);
      if (!this.almacen.value && d.almacen) {
        this.almacen.setValue(d.almacen.id, { emitEvent: false });
      }
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected elegirLista(evento: Event): void {
    this.listaId.set((evento.target as HTMLSelectElement).value);
    this.editando.set(null);
  }

  protected editar(l: PreciosEnLista, u: PrecioArticulo): void {
    this.editando.set(this.clave(l, u));
    this.nuevoPrecio.reset(u.precio);
    this.valorNuevo.set(u.precio);
  }

  protected cancelar(): void {
    this.editando.set(null);
  }

  protected async fijar(l: PreciosEnLista, u: PrecioArticulo): Promise<void> {
    if (this.nuevoPrecio.invalid) {
      this.nuevoPrecio.markAsTouched();
      return;
    }
    const precio = Number(this.nuevoPrecio.value);
    this.guardando.set(true);
    try {
      await firstValueFrom(this.api.fijarPrecio(l.listaId, this.articuloId(), u.unidad, precio));
      this.avisos.exito(`Precio fijado en ${l.nombre} (${u.unidad}).`);
      this.editando.set(null);
      await this.cargar();
    } catch (e) {
      this.error.set(aProblema(e));
    } finally {
      this.guardando.set(false);
    }
  }

  protected async usarMargen(l: PreciosEnLista, u: PrecioArticulo): Promise<void> {
    if (!u.precioFijoId) return;
    this.guardando.set(true);
    try {
      await firstValueFrom(this.api.quitarPrecio(l.listaId, u.precioFijoId));
      this.avisos.exito(`${l.nombre} (${u.unidad}) vuelve al margen.`);
      await this.cargar();
    } catch (e) {
      this.error.set(aProblema(e));
    } finally {
      this.guardando.set(false);
    }
  }
}
