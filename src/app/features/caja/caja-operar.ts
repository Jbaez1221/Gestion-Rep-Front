import { DatePipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';
import { Problema, aProblema } from '../../core/http/problema';
import {
  Caja,
  Cobro,
  DevolucionCaja,
  FormatoImpreso,
  MedioPago,
  PedidoPendiente,
  SesionCaja,
  TipoMovimientoCaja,
} from '../../core/modelos/api.modelos';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { DialogosService } from '../../shared/ui/dialogos';
import { ErrorApi } from '../../shared/ui/error-api';
import { Icono } from '../../shared/ui/icono';
import { FacturacionApi } from '../facturacion/facturacion.api';
import { AbonoCajaPanel } from './abono-caja';
import { CajaApi } from './caja.api';
import { DevolucionCajaPanel } from './devolucion-caja';
import { EnvioUnico } from './envio-unico';
import { PagoProveedorCajaPanel } from './pago-proveedor-caja';
import { NOMBRE_MEDIO, centimos, porCobrar, soles } from './medios';

export { NOMBRE_MEDIO } from './medios';

type Seccion = 'pedidos' | 'abonos' | 'devoluciones' | 'proveedores';

/** El turno del cajero: abrir, cobrar los pedidos en caja, mover efectivo y cerrar con arqueo. */
@Component({
  selector: 'app-caja-operar',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    DatePipe,
    DecimalPipe,
    ErrorApi,
    Icono,
    AbonoCajaPanel,
    DevolucionCajaPanel,
    PagoProveedorCajaPanel,
  ],
  templateUrl: './caja-operar.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CajaOperar implements OnInit {
  private readonly api = inject(CajaApi);
  private readonly avisos = inject(NotificacionesService);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly permisos = inject(SesionService);
  private readonly dialogos = inject(DialogosService);
  private readonly facturacion = inject(FacturacionApi);
  protected readonly medios = NOMBRE_MEDIO;
  protected readonly listaMedios = Object.keys(NOMBRE_MEDIO) as MedioPago[];

  protected readonly cargando = signal(true);
  protected readonly sesion = signal<SesionCaja | null>(null);
  protected readonly cajas = signal<Caja[]>([]);
  protected readonly pendientes = signal<PedidoPendiente[]>([]);
  protected readonly cobrando = signal<PedidoPendiente | null>(null);
  protected readonly ultimoCobro = signal<Cobro | null>(null);
  protected readonly ultimoCierre = signal<SesionCaja | null>(null);
  protected readonly ultimaDevolucion = signal<DevolucionCaja | null>(null);
  protected readonly error = signal<Problema | null>(null);
  protected readonly seccion = signal<Seccion>('pedidos');
  protected readonly autorizarCredito = signal(false);
  /** Series elegidas por artículo, para los controlados por serie. */
  protected readonly series = signal<Record<string, string[]>>({});
  protected readonly lineasConSerie = computed(() =>
    (this.cobrando()?.lineas ?? []).filter((l) => l.seriesDisponibles !== null),
  );
  /** Formato de la impresora de esta caja (ticket o A4). */
  protected readonly formatoCaja = computed<FormatoImpreso>(
    () => this.sesion()?.formatoImpresion ?? 'TICKET_80',
  );
  private readonly botonImprimir = viewChild<ElementRef<HTMLAnchorElement>>('imprimir');
  protected readonly envioCobro = new EnvioUnico();
  protected readonly envioMovimiento = new EnvioUnico();
  protected readonly envioCierre = new EnvioUnico();
  protected readonly puedeAutorizar = computed(() =>
    this.permisos.tiene(PERMISOS.creditosAutorizar),
  );
  protected readonly puedeDevolver = computed(() => this.permisos.tiene(PERMISOS.cajaDevolver));
  protected readonly puedePagarProveedores = computed(() =>
    this.permisos.tiene(PERMISOS.cajaPagarProveedores),
  );
  protected readonly cajasLibres = computed(() =>
    this.cajas().filter((c) => c.activo && !c.sesionAbierta),
  );

  protected readonly apertura = this.fb.group({
    cajaId: ['', Validators.required],
    monto: [0, [Validators.required, Validators.min(0)]],
  });
  protected readonly pagos = this.fb.array([] as ReturnType<CajaOperar['nuevoPago']>[]);
  protected readonly movimiento = this.fb.group({
    tipo: ['EGRESO' as TipoMovimientoCaja],
    monto: [null as number | null, [Validators.required, Validators.min(0.01)]],
    motivo: ['', [Validators.required, Validators.maxLength(250)]],
  });
  protected readonly cierre = this.fb.group({
    contado: [null as number | null, [Validators.required, Validators.min(0)]],
    observacion: ['', Validators.maxLength(250)],
  });

  private readonly valoresPagos = toSignal(this.pagos.valueChanges, {
    initialValue: this.pagos.getRawValue(),
  });
  private readonly valoresCierre = toSignal(this.cierre.valueChanges, {
    initialValue: this.cierre.getRawValue(),
  });
  protected readonly recibido = computed(() =>
    centimos((this.valoresPagos() ?? []).reduce((s, p) => s + Number(p.monto ?? 0), 0)),
  );
  protected readonly vuelto = computed(() => {
    const total = this.cobrando()?.total ?? 0;
    return Math.max(0, centimos(this.recibido() - total));
  });
  protected readonly alCredito = computed(() =>
    centimos(
      (this.valoresPagos() ?? [])
        .filter((p) => p.medio === 'CREDITO')
        .reduce((s, p) => s + Number(p.monto ?? 0), 0),
    ),
  );
  /** Lo que retiene el cliente agente de retención (queda por cobrar hasta su comprobante). */
  protected readonly retenido = computed(() =>
    centimos(
      (this.valoresPagos() ?? [])
        .filter((p) => p.medio === 'RETENCION')
        .reduce((s, p) => s + Number(p.monto ?? 0), 0),
    ),
  );
  /** Régimen de retenciones del IGV: facturas de más de S/ 700. */
  protected readonly admiteRetencion = computed(() => {
    const p = this.cobrando();
    return !!p && p.clienteAgenteRetencion && p.tipoComprobante === 'FACTURA' && p.total > 700;
  });
  protected readonly falta = computed(() => {
    const total = this.cobrando()?.total ?? 0;
    return Math.max(0, centimos(total - this.recibido()));
  });
  protected readonly diferencia = computed(() => {
    const contado = this.valoresCierre().contado;
    const s = this.sesion();
    return contado === null || contado === undefined || String(contado) === '' || !s
      ? null
      : centimos(Number(contado) - s.efectivoEsperado);
  });

  ngOnInit(): void {
    void this.cargar();
  }

  private nuevoPago(medio: MedioPago = 'EFECTIVO', monto: number | null = null) {
    return this.fb.group({
      medio: [medio],
      monto: [monto, [Validators.required, Validators.min(0.01)]],
      referencia: ['', Validators.maxLength(60)],
    });
  }

  private async cargar(): Promise<void> {
    try {
      this.cargando.set(true);
      this.error.set(null);
      const actual = await firstValueFrom(this.api.actual());
      this.sesion.set(actual);
      if (actual) {
        this.pendientes.set(await firstValueFrom(this.api.pendientes(actual.id)));
      } else {
        this.cajas.set(await firstValueFrom(this.api.cajas()));
        const libres = this.cajasLibres();
        if (libres.length === 1 && !this.apertura.controls.cajaId.value) {
          this.apertura.controls.cajaId.setValue(libres[0].id);
        }
      }
    } catch (e) {
      this.error.set(aProblema(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async abrir(): Promise<void> {
    if (this.apertura.invalid) {
      this.apertura.markAllAsTouched();
      return;
    }
    const v = this.apertura.getRawValue();
    try {
      this.error.set(null);
      await firstValueFrom(this.api.abrir(v.cajaId, Number(v.monto)));
      this.avisos.exito('Caja abierta.');
      this.ultimoCierre.set(null);
      await this.cargar();
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected urlImpresion(comprobanteId: string, formato: FormatoImpreso): string {
    return this.facturacion.urlArchivo(comprobanteId, 'PDF', formato);
  }

  protected urlArqueo(s: SesionCaja, formato: FormatoImpreso): string {
    return this.api.urlArqueo(s.id, formato);
  }

  protected creditoDe(c: Cobro): number {
    return c.pagos.filter((p) => p.medio === 'CREDITO').reduce((s, p) => s + p.monto, 0);
  }

  protected async actualizar(): Promise<void> {
    await this.cargar();
  }

  protected async devuelto(d: DevolucionCaja): Promise<void> {
    this.ultimoCobro.set(null);
    this.ultimaDevolucion.set(d);
    await this.cargar();
  }

  protected empezarCobro(p: PedidoPendiente): void {
    this.cobrando.set(p);
    this.envioCobro.reiniciar();
    this.ultimoCobro.set(null);
    this.ultimaDevolucion.set(null);
    this.autorizarCredito.set(false);
    this.series.set({});
    this.pagos.clear();
    this.pagos.push(this.nuevoPago('EFECTIVO', p.total));
  }

  /** El 3 % como retención y el resto en efectivo (el cajero puede cambiar el medio del resto). */
  protected aplicarRetencion(): void {
    const p = this.cobrando();
    if (!p) return;
    const retencion = centimos(p.total * 0.03);
    this.pagos.clear();
    this.pagos.push(this.nuevoPago('EFECTIVO', centimos(p.total - retencion)));
    this.pagos.push(this.nuevoPago('RETENCION', retencion));
  }

  protected serieElegida(articuloId: string, serie: string): boolean {
    return (this.series()[articuloId] ?? []).includes(serie);
  }

  /** Marca o desmarca una serie, sin pasar de las que pide la línea. */
  protected alternarSerie(articuloId: string, serie: string, maximo: number): void {
    const actuales = this.series()[articuloId] ?? [];
    const nuevas = actuales.includes(serie)
      ? actuales.filter((x) => x !== serie)
      : actuales.length < maximo
        ? [...actuales, serie]
        : actuales;
    this.series.set({ ...this.series(), [articuloId]: nuevas });
  }

  protected agregarPago(): void {
    this.pagos.push(this.nuevoPago('TARJETA', this.falta() || null));
  }

  protected async cobrar(): Promise<void> {
    const s = this.sesion();
    const p = this.cobrando();
    if (!s || !p || this.pagos.invalid) {
      this.pagos.markAllAsTouched();
      return;
    }
    const sinSeries = this.lineasConSerie().find(
      (l) => (this.series()[l.articuloId] ?? []).length !== l.cantidadBase,
    );
    if (sinSeries) {
      this.error.set({
        status: 422,
        title: 'Faltan series',
        detail: `Elija ${sinSeries.cantidadBase} número(s) de serie para ${sinSeries.codigo}.`,
      });
      return;
    }
    try {
      this.error.set(null);
      const pagos = this.pagos.getRawValue().map((x) => ({
        medio: x.medio,
        monto: Number(x.monto),
        referencia: porCobrar(x.medio) ? null : x.referencia || null,
      }));
      const cobro = await this.envioCobro.enviar((clave) =>
        this.api.cobrar(s.id, p.id, pagos, this.autorizarCredito(), clave, this.series()),
      );
      if (!cobro) return;
      this.ultimoCobro.set(cobro);
      this.cobrando.set(null);
      this.avisos.exito(`${cobro.comprobante} emitida.`);
      await this.cargar();
      // Listo para imprimir con Enter: el foco queda en el botón de impresión.
      setTimeout(() => this.botonImprimir()?.nativeElement.focus());
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected async registrarMovimiento(): Promise<void> {
    const s = this.sesion();
    if (!s || this.movimiento.invalid) {
      this.movimiento.markAllAsTouched();
      return;
    }
    const v = this.movimiento.getRawValue();
    try {
      this.error.set(null);
      const hecho = await this.envioMovimiento.enviar((clave) =>
        this.api.movimiento(s.id, v.tipo, Number(v.monto), v.motivo, clave),
      );
      if (!hecho) return;
      this.avisos.exito(v.tipo === 'INGRESO' ? 'Ingreso registrado.' : 'Egreso registrado.');
      this.movimiento.reset({ tipo: 'EGRESO', monto: null, motivo: '' });
      await this.cargar();
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected async cerrar(): Promise<void> {
    const s = this.sesion();
    if (!s || this.cierre.invalid) {
      this.cierre.markAllAsTouched();
      return;
    }
    const v = this.cierre.getRawValue();
    if (this.envioCierre.procesando() || !(await this.confirmarCierre(s, Number(v.contado)))) {
      return;
    }
    try {
      this.error.set(null);
      const cerrada = await this.envioCierre.enviar(() =>
        this.api.cerrar(s.id, Number(v.contado), v.observacion || null),
      );
      if (!cerrada) return;
      this.avisos.exito(`Caja ${cerrada.numero} cerrada.`);
      this.ultimoCierre.set(cerrada);
      this.ultimoCobro.set(null);
      this.ultimaDevolucion.set(null);
      this.cierre.reset({ contado: null, observacion: '' });
      await this.cargar();
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  private confirmarCierre(s: SesionCaja, contado: number): Promise<boolean> {
    const diferencia = centimos(contado - s.efectivoEsperado);
    const cuadre =
      diferencia === 0
        ? 'Cuadra.'
        : `${diferencia < 0 ? 'Faltante' : 'Sobrante'}: ${soles(Math.abs(diferencia))}.`;
    const pendientes = this.pendientes().length;
    const aviso =
      pendientes > 0
        ? ` ${pendientes === 1 ? 'Queda 1 pedido' : `Quedan ${pendientes} pedidos`} por cobrar en la caja.`
        : '';
    return this.dialogos.confirmar({
      titulo: `¿Cerrar la caja ${s.numero}?`,
      mensaje: `Esperado ${soles(s.efectivoEsperado)} · contado ${soles(contado)}. ${cuadre}${aviso} Después de cerrar no se puede cobrar en este turno.`,
      aceptar: 'Cerrar caja',
      peligro: diferencia !== 0 || pendientes > 0,
    });
  }
}
