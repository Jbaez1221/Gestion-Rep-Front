import { DatePipe, DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  FormControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { debounceTime, firstValueFrom } from 'rxjs';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';
import { Problema, aProblema } from '../../core/http/problema';
import {
  AfectacionCompra,
  AlmacenOpcion,
  ArticuloVenta,
  ClienteRef,
  Cotizacion,
  CotizacionGuardar,
  Mostrador,
  PedidoGuardar,
  PedidoVenta,
  PrecioUnidad,
  SocioListado,
  TipoComprobanteVenta,
} from '../../core/modelos/api.modelos';
import { BorradoresService } from '../../core/ui/borradores.service';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { DialogosService } from '../../shared/ui/dialogos';
import { ErrorApi } from '../../shared/ui/error-api';
import { Icono } from '../../shared/ui/icono';
import { InventarioApi } from '../inventario/inventario.api';
import { BuscadorCliente } from './buscador-cliente';
import {
  NOMBRE_ESTADO_COTIZACION,
  NOMBRE_ESTADO_PEDIDO,
  claseEstadoCotizacion,
  claseEstadoPedido,
  conDescuento,
  importeVenta,
  siglaDocumento,
} from './calculo-venta';
import { VentasApi } from './ventas.api';

/** Lo que se guarda al salir sin grabar, para retomarlo al volver. */
interface Borrador {
  cliente: ClienteRef | null;
  cabecera: ReturnType<PedidoDetalle['cabecera']['getRawValue']>;
  lineas: ReturnType<PedidoDetalle['lineas']['getRawValue']>;
}

/** Clave del borrador: la cotización (o pedido) nueva o la que se está editando. */
export function claveBorrador(modo: 'pedido' | 'cotizacion', id?: string | null): string {
  return `${modo}:${id ?? 'nuevo'}`;
}

/**
 * Mostrador: busca, agrega al pedido con el precio de la lista del cliente y lo pasa a caja. En modo
 * cotización arma la proforma con la misma búsqueda y la convierte en pedido cuando el cliente acepta.
 */
@Component({
  selector: 'app-pedido-detalle',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    RouterLink,
    DecimalPipe,
    ErrorApi,
    BuscadorCliente,
    Icono,
  ],
  templateUrl: './pedido-detalle.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PedidoDetalle implements OnInit, OnDestroy {
  private readonly dialogos = inject(DialogosService);
  private readonly api = inject(VentasApi);
  private readonly inventarioApi = inject(InventarioApi);
  private readonly router = inject(Router);
  private readonly avisos = inject(NotificacionesService);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly borradores = inject(BorradoresService);
  protected readonly sesion = inject(SesionService);
  protected readonly permisos = PERMISOS;
  protected readonly nombres = NOMBRE_ESTADO_PEDIDO;
  protected readonly clase = claseEstadoPedido;
  protected readonly sigla = siglaDocumento;
  protected readonly nombresCotizacion = NOMBRE_ESTADO_COTIZACION;
  protected readonly claseCotizacion = claseEstadoCotizacion;

  readonly id = input<string>();
  /** Viene de la ruta: las de cotización lo fijan en 'cotizacion'. */
  readonly modo = input<'pedido' | 'cotizacion'>('pedido');

  protected readonly pedido = signal<PedidoVenta | null>(null);
  protected readonly cotizacion = signal<Cotizacion | null>(null);
  protected readonly esCotizacion = computed(() => this.modo() === 'cotizacion');
  protected readonly documento = computed(() =>
    this.esCotizacion() ? this.cotizacion() : this.pedido(),
  );
  /** null: clientes varios (boleta sin identificar, hasta S/ 700). */
  protected readonly cliente = signal<ClienteRef | null>(null);
  protected readonly almacenes = signal<AlmacenOpcion[]>([]);
  protected readonly resultado = signal<Mostrador | null>(null);
  protected readonly error = signal<Problema | null>(null);
  protected readonly guardando = signal(false);
  /** Cuándo se guardó el borrador recuperado (para el aviso); null si no se recuperó nada. */
  protected readonly recuperado = signal<number | null>(null);
  /** Cambios que no pasan por los formularios (cliente, líneas agregadas o quitadas). */
  private cambios = false;

  protected readonly editable = computed(() =>
    this.esCotizacion()
      ? (this.cotizacion()?.estado ?? 'VIGENTE') === 'VIGENTE' &&
        this.sesion.tiene(PERMISOS.ventasCotizar)
      : (this.pedido()?.estado ?? 'BORRADOR') === 'BORRADOR' &&
        this.sesion.tiene(PERMISOS.ventasPedido),
  );

  protected readonly busqueda = this.fb.control('');
  /** Resultados desplegados bajo la fila de búsqueda de la tabla. */
  protected readonly abierto = signal(false);
  /** El resultado resaltado (flechas): Enter lo agrega. */
  protected readonly activo = signal(0);
  protected readonly sugerencias = computed(() =>
    this.abierto() ? (this.resultado()?.articulos ?? []) : [],
  );
  /** Sin almacén no hay precios ni stock que buscar: la fila de búsqueda lo avisa. */
  protected readonly sinAlmacen = computed(() => !this.valoresCabecera().almacenId);
  private readonly campoBusqueda = viewChild<ElementRef<HTMLInputElement>>('campoBusqueda');
  /** Texto de la última búsqueda: si no cambió, Enter agrega en vez de volver a buscar. */
  private ultimaBusqueda: string | null = null;
  protected readonly cabecera = this.fb.group({
    almacenId: ['', Validators.required],
    tipoComprobante: ['BOLETA' as TipoComprobanteVenta],
    observacion: ['', Validators.maxLength(250)],
    diasValidez: [7, [Validators.required, Validators.min(1), Validators.max(60)]],
    condiciones: ['', Validators.maxLength(500)],
  });
  protected readonly lineas = this.fb.array([] as ReturnType<PedidoDetalle['nuevaLinea']>[]);
  private readonly valores = toSignal(this.lineas.valueChanges, {
    initialValue: this.lineas.getRawValue(),
  });
  private readonly valoresCabecera = toSignal(this.cabecera.valueChanges, {
    initialValue: this.cabecera.getRawValue(),
  });

  protected readonly importes = computed(() =>
    (this.valores() ?? []).map((l) => {
      const precio = (l.unidades ?? []).find((u) => u.unidad === l.unidad)?.precio ?? 0;
      const unitario = conDescuento(precio, Number(l.descuento ?? 0));
      return {
        unitario,
        ...importeVenta(Number(l.cantidad ?? 0), unitario, l.afectacion ?? 'GRAVADO'),
      };
    }),
  );
  protected readonly total = computed(
    () => Math.round(this.importes().reduce((s, i) => s + i.total, 0) * 100) / 100,
  );
  protected readonly igv = computed(
    () => Math.round(this.importes().reduce((s, i) => s + i.igv, 0) * 100) / 100,
  );
  protected readonly descuentoMaximo = computed(() => this.resultado()?.descuentoMaximo ?? null);
  /** Lo que el backend exigirá para el comprobante (SUNAT), avisado antes de guardar. */
  protected readonly avisoComprobante = computed(() => {
    const tipo = this.valoresCabecera().tipoComprobante;
    const cliente = this.cliente();
    if (tipo === 'FACTURA' && cliente?.tipoDocumento !== '6') {
      return 'La factura requiere un cliente con RUC.';
    }
    if (tipo === 'BOLETA' && (!cliente || cliente.tipoDocumento === '0') && this.total() > 700) {
      return 'Una boleta de más de S/ 700 debe identificar al comprador (DNI).';
    }
    return null;
  });

  constructor() {
    // Busca mientras escribe (con una pausa), sin tener que pulsar Enter.
    this.busqueda.valueChanges.pipe(debounceTime(350), takeUntilDestroyed()).subscribe((texto) => {
      if (texto.trim().length >= 2 && texto !== this.ultimaBusqueda) void this.buscar();
      if (!texto.trim()) this.abierto.set(false);
    });
  }

  ngOnInit(): void {
    void this.cargarAlmacenes();
    const id = this.id();
    if (id) void this.cargar(id);
    else this.recuperar();
  }

  /**
   * Al irse a otra pantalla (p. ej. a Artículos a consultar algo) sin guardar, deja el trabajo en
   * memoria un rato para retomarlo al volver.
   */
  ngOnDestroy(): void {
    const clave = this.clave();
    const hayAlgo = this.lineas.length > 0 || this.cliente() !== null;
    const tocado = this.cambios || this.cabecera.dirty || this.lineas.dirty;
    if (this.editable() && hayAlgo && tocado) {
      this.borradores.guardar(clave, {
        cliente: this.cliente(),
        cabecera: this.cabecera.getRawValue(),
        lineas: this.lineas.getRawValue(),
      } satisfies Borrador);
    }
  }

  private clave(): string {
    return claveBorrador(this.modo(), this.id());
  }

  /** Retoma lo que quedó sin guardar en esta misma pantalla, si aún está vigente. */
  private recuperar(): void {
    if (!this.editable()) return;
    const b = this.borradores.leer<Borrador>(this.clave());
    if (!b) return;
    this.cliente.set(b.valor.cliente);
    this.cabecera.patchValue(b.valor.cabecera);
    this.lineas.clear();
    b.valor.lineas.forEach((l) => this.lineas.push(this.nuevaLinea(l)));
    this.cambios = true;
    this.recuperado.set(b.guardado);
  }

  /** Minutos desde que se dejó el borrador (para el aviso). */
  protected haceMinutos(guardado: number): number {
    return Math.max(0, Math.round((Date.now() - guardado) / 60_000));
  }

  /** Descarta lo recuperado y vuelve a lo guardado (o a la pantalla en blanco). */
  protected async descartarBorrador(): Promise<void> {
    this.borradores.quitar(this.clave());
    this.recuperado.set(null);
    this.cambios = false;
    const id = this.id();
    if (id) {
      await this.cargar(id);
      return;
    }
    this.cliente.set(null);
    this.lineas.clear();
    this.cabecera.reset();
    this.cabecera.markAsPristine();
    await this.cargarAlmacenes();
  }

  protected quitarLinea(i: number): void {
    this.lineas.removeAt(i);
    this.cambios = true;
  }

  /** Ya quedó grabado: no hay nada que retomar. */
  private olvidarBorrador(): void {
    this.borradores.quitar(this.clave());
    this.recuperado.set(null);
    this.cambios = false;
    this.cabecera.markAsPristine();
    this.lineas.markAsPristine();
  }

  private nuevaLinea(d: {
    articuloId: string;
    codigo: string;
    descripcion: string;
    unidades: PrecioUnidad[];
    unidad: string;
    afectacion: AfectacionCompra;
    disponible: number | null;
    cantidad?: number;
    descuento?: number;
  }) {
    return this.fb.group({
      articuloId: [d.articuloId],
      codigo: [d.codigo],
      descripcion: [d.descripcion],
      unidades: new FormControl<PrecioUnidad[]>(d.unidades, { nonNullable: true }),
      unidad: [d.unidad],
      afectacion: [d.afectacion],
      disponible: [d.disponible],
      cantidad: [d.cantidad ?? 1, [Validators.required, Validators.min(0.0001)]],
      descuento: [d.descuento ?? 0, [Validators.min(0), Validators.max(100)]],
    });
  }

  private async cargarAlmacenes(): Promise<void> {
    try {
      const almacenes = await firstValueFrom(this.inventarioApi.almacenes());
      this.almacenes.set(almacenes);
      const propio =
        almacenes.length === 1
          ? almacenes[0]
          : almacenes.find((a) => a.sucursalId === this.sesion.sucursalActiva()?.id);
      if (propio && !this.cabecera.controls.almacenId.value) {
        this.cabecera.controls.almacenId.setValue(propio.id);
      }
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  private async cargar(id: string): Promise<void> {
    try {
      if (this.esCotizacion()) {
        this.mostrarCotizacion(await firstValueFrom(this.api.cotizacion(id)));
      } else {
        this.mostrar(await firstValueFrom(this.api.pedido(id)));
      }
      if (this.recuperado() === null) this.recuperar();
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  private mostrar(p: PedidoVenta): void {
    this.pedido.set(p);
    this.llenar(p);
  }

  private mostrarCotizacion(c: Cotizacion): void {
    this.cotizacion.set(c);
    const dias = Math.round((Date.parse(c.validaHasta) - Date.parse(c.fecha)) / 86_400_000);
    this.cabecera.patchValue({ diasValidez: dias, condiciones: c.condiciones ?? '' });
    this.llenar(c);
  }

  private llenar(p: PedidoVenta | Cotizacion): void {
    this.cliente.set(p.cliente.tipoDocumento === '0' ? null : p.cliente);
    this.cabecera.patchValue({
      almacenId: p.almacen?.id ?? '',
      tipoComprobante: p.tipoComprobante,
      observacion: p.observacion ?? '',
    });
    this.lineas.clear();
    p.lineas.forEach((l) =>
      this.lineas.push(
        this.nuevaLinea({
          articuloId: l.articuloId,
          codigo: l.articuloCodigo,
          descripcion: l.descripcion,
          unidades: [
            {
              unidad: l.unidad,
              factor: l.factor,
              precio: l.precioLista,
              origen: l.origenPrecio,
              bajoCosto: false,
            },
          ],
          unidad: l.unidad,
          afectacion: l.afectacion,
          disponible: null,
          cantidad: l.cantidad,
          descuento: l.descuento,
        }),
      ),
    );
    if (this.editable()) {
      this.cabecera.enable();
      this.lineas.enable();
    } else {
      this.cabecera.disable();
      this.lineas.disable();
    }
    this.cambios = false;
    this.cabecera.markAsPristine();
    this.lineas.markAsPristine();
  }

  protected elegirCliente(s: SocioListado): void {
    this.cliente.set({
      id: s.id,
      tipoDocumento: s.tipoDocumento === 'RUC' ? '6' : s.tipoDocumento === 'DNI' ? '1' : '0',
      documento: s.numeroDocumento,
      nombre: s.nombre,
    });
    if (this.cliente()?.tipoDocumento === '6') {
      this.cabecera.controls.tipoComprobante.setValue('FACTURA');
    }
    this.cambios = true;
    void this.buscar();
  }

  protected clientesVarios(): void {
    this.cambios = true;
    this.cliente.set(null);
    this.cabecera.controls.tipoComprobante.setValue('BOLETA');
    void this.buscar();
  }

  /** Enter: busca, o si ya se ven los resultados de este texto, agrega el resaltado. */
  protected alBuscar(evento: Event): void {
    evento.preventDefault();
    if (
      this.abierto() &&
      this.busqueda.value === this.ultimaBusqueda &&
      this.sugerencias().length > 0
    ) {
      this.agregarResaltado();
      return;
    }
    void this.buscar();
  }

  protected teclas(evento: KeyboardEvent): void {
    const total = this.sugerencias().length;
    if (evento.key === 'ArrowDown' && total) {
      evento.preventDefault();
      this.activo.update((k) => Math.min(total - 1, k + 1));
    } else if (evento.key === 'ArrowUp' && total) {
      evento.preventDefault();
      this.activo.update((k) => Math.max(0, k - 1));
    } else if (evento.key === 'Escape' && this.abierto()) {
      evento.preventDefault();
      this.abierto.set(false);
    }
  }

  /** La primera unidad con precio del resultado resaltado (o de su primer equivalente). */
  private agregarResaltado(): void {
    const a = this.sugerencias()[this.activo()];
    if (!a) return;
    const conPrecio = (x: ArticuloVenta) => x.unidades.find((u) => u.precio !== null);
    const u = conPrecio(a);
    if (u) {
      this.agregar(a, u);
      return;
    }
    for (const e of a.alternativas) {
      const ue = conPrecio(e);
      if (ue) {
        this.agregar(e, ue);
        return;
      }
    }
  }

  protected async buscar(): Promise<void> {
    const almacen = this.cabecera.controls.almacenId.value;
    if (!almacen) return;
    const texto = this.busqueda.value;
    try {
      this.error.set(null);
      this.resultado.set(
        await firstValueFrom(this.api.mostrador(almacen, this.cliente()?.id ?? null, texto)),
      );
      this.ultimaBusqueda = texto;
      this.activo.set(0);
      this.abierto.set(texto.trim().length > 0);
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected agregar(a: ArticuloVenta, unidad: PrecioUnidad): void {
    const existente = this.lineas.controls.find(
      (l) =>
        l.controls.articuloId.value === a.articuloId && l.controls.unidad.value === unidad.unidad,
    );
    this.cambios = true;
    this.listoParaOtro();
    if (existente) {
      existente.controls.cantidad.setValue(Number(existente.controls.cantidad.value ?? 0) + 1);
      return;
    }
    this.lineas.push(
      this.nuevaLinea({
        articuloId: a.articuloId,
        codigo: a.codigo,
        descripcion: a.descripcion,
        unidades: a.unidades.filter((u) => u.precio !== null),
        unidad: unidad.unidad,
        afectacion: a.afectacionIgv,
        disponible: a.disponible,
      }),
    );
  }

  /** Tras agregar: la fila de búsqueda queda vacía y con el foco, debajo de la nueva línea. */
  private listoParaOtro(): void {
    this.busqueda.setValue('', { emitEvent: false });
    this.ultimaBusqueda = null;
    this.abierto.set(false);
    this.campoBusqueda()?.nativeElement.focus();
  }

  /** Unidades base que pide la línea frente a lo disponible (para avisar antes de enviar). */
  protected sinStock(i: number): boolean {
    const l = this.lineas.at(i).getRawValue();
    if (l.disponible === null) return false;
    const factor = l.unidades.find((u) => u.unidad === l.unidad)?.factor ?? 1;
    return Number(l.cantidad) * factor > l.disponible;
  }

  protected sobreTope(i: number): boolean {
    const tope = this.descuentoMaximo();
    return tope !== null && Number(this.lineas.at(i).controls.descuento.value) > tope;
  }

  private datos(): PedidoGuardar | null {
    if (this.cabecera.invalid || this.lineas.invalid || this.lineas.length === 0) {
      // El mensaje dice qué falta (y "cotización" o "pedido" según la pantalla).
      const validez = this.cabecera.get('diasValidez');
      this.error.set({
        status: 400,
        title: this.esCotizacion() ? 'Cotización incompleta' : 'Pedido incompleto',
        detail: validez?.invalid
          ? 'La validez de la cotización va de 1 a 60 días.'
          : this.cabecera.controls.almacenId.invalid
            ? 'Elija el almacén.'
            : 'Agregue al menos un artículo con su cantidad (mayor que cero).',
      });
      return null;
    }
    const v = this.cabecera.getRawValue();
    return {
      almacenId: v.almacenId,
      clienteId: this.cliente()?.id ?? null,
      tipoComprobante: v.tipoComprobante,
      observacion: v.observacion || null,
      lineas: this.lineas.getRawValue().map((l) => ({
        articuloId: l.articuloId,
        unidad: l.unidad,
        cantidad: Number(l.cantidad),
        descuento: Number(l.descuento ?? 0),
      })),
    };
  }

  /** Guarda el borrador; con {@code enviar} además lo pasa a caja (reserva el stock). */
  protected async guardar(enviar = false): Promise<void> {
    const datos = this.datos();
    if (!datos) return;
    if (this.esCotizacion()) {
      const v = this.cabecera.getRawValue();
      await this.guardarCotizacion({
        ...datos,
        diasValidez: Number(v.diasValidez),
        condiciones: v.condiciones || null,
      });
      return;
    }
    this.guardando.set(true);
    try {
      this.error.set(null);
      const id = this.id() ?? this.pedido()?.id;
      let p = id
        ? await firstValueFrom(this.api.actualizar(id, datos))
        : await firstValueFrom(this.api.crear(datos));
      this.olvidarBorrador();
      if (enviar) {
        p = await firstValueFrom(this.api.enviar(p.id));
        this.avisos.exito(`Pedido ${p.numero} enviado a caja.`);
      } else {
        this.avisos.exito(`Pedido ${p.numero} guardado.`);
      }
      this.mostrar(p);
      if (!this.id()) await this.router.navigate(['/ventas/pedido', p.id]);
    } catch (e) {
      this.error.set(aProblema(e));
    } finally {
      this.guardando.set(false);
    }
  }

  private async guardarCotizacion(datos: CotizacionGuardar): Promise<void> {
    this.guardando.set(true);
    try {
      this.error.set(null);
      const id = this.id() ?? this.cotizacion()?.id;
      const c = id
        ? await firstValueFrom(this.api.actualizarCotizacion(id, datos))
        : await firstValueFrom(this.api.crearCotizacion(datos));
      this.olvidarBorrador();
      this.avisos.exito(`Cotización ${c.numero} guardada: vale hasta el ${c.validaHasta}.`);
      this.mostrarCotizacion(c);
      if (!this.id()) await this.router.navigate(['/ventas/cotizacion', c.id]);
    } catch (e) {
      this.error.set(aProblema(e));
    } finally {
      this.guardando.set(false);
    }
  }

  /** El cliente aceptó: genera el pedido con los precios cotizados y lo abre. */
  protected async convertir(): Promise<void> {
    const c = this.cotizacion();
    if (!c) return;
    this.guardando.set(true);
    try {
      this.error.set(null);
      const p = await firstValueFrom(this.api.convertirCotizacion(c.id));
      this.olvidarBorrador();
      this.avisos.exito(`Pedido ${p.numero} generado desde la cotización ${c.numero}.`);
      await this.router.navigate(['/ventas/pedido', p.id]);
    } catch (e) {
      this.error.set(aProblema(e));
    } finally {
      this.guardando.set(false);
    }
  }

  protected pdfCotizacion(id: string): string {
    return this.api.cotizacionPdf(id);
  }

  protected excelCotizacion(id: string): string {
    return this.api.cotizacionExcel(id);
  }

  protected async devolver(): Promise<void> {
    const p = this.pedido();
    if (!p) return;
    try {
      this.error.set(null);
      this.mostrar(await firstValueFrom(this.api.devolver(p.id)));
      this.avisos.exito('Pedido devuelto a borrador: la reserva se liberó.');
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  protected async anular(): Promise<void> {
    if (this.esCotizacion()) {
      await this.anularCotizacion();
      return;
    }
    const p = this.pedido();
    const motivo = await this.dialogos.pedirTexto({
      titulo: 'Anular pedido',
      mensaje: 'Si estaba en caja, se libera la reserva de stock.',
      aceptar: 'Anular pedido',
      peligro: true,
    });
    if (!p || !motivo) return;
    try {
      this.error.set(null);
      this.mostrar(await firstValueFrom(this.api.anular(p.id, motivo)));
      this.avisos.exito('Pedido anulado.');
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }

  private async anularCotizacion(): Promise<void> {
    const c = this.cotizacion();
    const motivo = await this.dialogos.pedirTexto({
      titulo: 'Anular cotización',
      aceptar: 'Anular cotización',
      peligro: true,
    });
    if (!c || !motivo) return;
    try {
      this.error.set(null);
      this.mostrarCotizacion(await firstValueFrom(this.api.anularCotizacion(c.id, motivo)));
      this.avisos.exito('Cotización anulada.');
    } catch (e) {
      this.error.set(aProblema(e));
    }
  }
}
