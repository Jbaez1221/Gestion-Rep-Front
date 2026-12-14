import { PERMISOS } from '../../core/auth/permisos';

export interface SeccionManual {
  readonly titulo: string;
  readonly pasos: readonly string[];
  readonly nota?: string;
}

/** Guía de uso para un rol: se muestra a quien tiene alguno de sus permisos. */
export interface Manual {
  readonly id: string;
  readonly titulo: string;
  readonly resumen: string;
  readonly permisos: readonly string[];
  readonly secciones: readonly SeccionManual[];
}

const APROBACIONES: SeccionManual = {
  titulo: 'Cuando algo pide aprobación',
  pasos: [
    'Si una operación necesita a un supervisor, la pantalla muestra «Enviado a aprobación (AP-…)» y no se guarda nada todavía.',
    'Entre a Aprobaciones › Mis solicitudes para ver si ya la aprobaron o rechazaron (con el motivo).',
    'Aprobada, pulse «Ejecutar»: la operación se hace tal como la pidió, con los datos de ese momento. Vale 7 días.',
    'Si ya no la necesita, «Cancelar».',
  ],
};

export const MANUALES: readonly Manual[] = [
  {
    id: 'administrador',
    titulo: 'Administrador',
    resumen: 'Usuarios, roles, sucursales, cajas y series, y la configuración inicial.',
    permisos: [
      PERMISOS.usuariosCrear,
      PERMISOS.rolesEditar,
      PERMISOS.sucursalesCrear,
      PERMISOS.facturacionSeries,
    ],
    secciones: [
      {
        titulo: 'Puesta en marcha',
        pasos: [
          'Sucursales: registre cada tienda o almacén con su dirección, ubigeo y código de establecimiento SUNAT (0000 el domicilio fiscal).',
          'Caja › Cajas y series: cree las series electrónicas de cada sucursal (B…, F…, BC/FC…, BD/FD…, T… y R… si es agente de retención) y las cajas.',
          'Roles: arme los roles (vendedor, cajero, almacenero…) marcando sus permisos; los de aprobar (descuentos, ajustes, órdenes grandes, devoluciones, créditos) déjelos a los supervisores.',
          'Usuarios: cree cada usuario con su rol y sus sucursales; entregue la contraseña provisional (se muestra una sola vez).',
        ],
      },
      {
        titulo: 'Cargas iniciales (plantillas Excel)',
        pasos: [
          'Artículos › Importar, Socios › Importar, Inventario › Saldos iniciales y Créditos › Carga inicial: descargue la plantilla, llénela, pulse Validar y, sin errores, Importar.',
          'Si una fila tiene error no se guarda ninguna: corrija y vuelva a validar.',
        ],
      },
      {
        titulo: 'Seguridad',
        pasos: [
          'Un usuario que falla 5 veces queda bloqueado unos minutos: en su ficha aparece «Desbloquear».',
          'Restablecer contraseña genera una provisional y cierra sus sesiones.',
          'Auditoría muestra quién cambió qué (antes y después) y los eventos de seguridad.',
        ],
      },
    ],
  },
  {
    id: 'vendedor',
    titulo: 'Vendedor de mostrador',
    resumen: 'Cotizaciones, notas de pedido y descuentos.',
    permisos: [PERMISOS.ventasPedido, PERMISOS.ventasCotizar],
    secciones: [
      {
        titulo: 'Atender a un cliente',
        pasos: [
          'Ventas › Nueva nota de pedido. Elija el cliente (o «clientes varios» para una boleta chica) y el almacén.',
          'Busque el repuesto por código, código de barras o número de parte; el sistema muestra el disponible y los equivalentes.',
          'El precio sale de la lista del cliente. Puede dar descuento hasta el tope de la lista.',
          '«Enviar a caja» reserva el stock: el cliente paga en caja con el número del pedido.',
        ],
        nota: 'Una factura exige cliente con RUC activo; una boleta de más de S/ 700 exige DNI.',
      },
      {
        titulo: 'Cotizar',
        pasos: [
          'Ventas › Cotizaciones › Nueva. La cotización no reserva stock y tiene fecha de validez.',
          'Descárguela en PDF o Excel para el cliente.',
          'Si acepta, «Generar pedido» respeta el precio cotizado.',
        ],
      },
      {
        titulo: 'Descuento sobre el tope o precio bajo el costo',
        pasos: [
          'Sin permiso de autorizar, el pedido o la cotización va a la bandeja de aprobaciones.',
          'Cuando el supervisor lo apruebe, ejecútelo desde Aprobaciones: queda «autorizado por» él.',
        ],
      },
      APROBACIONES,
    ],
  },
  {
    id: 'cajero',
    titulo: 'Cajero',
    resumen: 'Apertura, cobros, devoluciones, pagos a proveedores y cierre.',
    permisos: [PERMISOS.cajaOperar],
    secciones: [
      {
        titulo: 'Abrir la caja',
        pasos: ['Caja › Operar › Abrir con el monto inicial en efectivo.'],
      },
      {
        titulo: 'Cobrar un pedido',
        pasos: [
          'Busque el pedido por número o cliente y elija los medios de pago (efectivo, tarjeta, Yape, transferencia, crédito).',
          'El sistema calcula el vuelto, emite la boleta o factura y la envía a SUNAT por el facturador.',
          'Imprima el comprobante en ticket o A4.',
        ],
        nota: 'Si el cliente es agente de retención, registre su comprobante de retención (serie R…) como medio de pago.',
      },
      {
        titulo: 'Devolver o anular una venta',
        pasos: [
          'Caja › Devolución: elija el cobro, el motivo (catálogo 09) y las líneas que vuelven.',
          'Se emite la nota de crédito (o la baja si es anulación total del día) y se reembolsa.',
          'Sin permiso de aprobar devoluciones, va a la bandeja: cuando la aprueben, ejecútela desde Aprobaciones con la caja abierta.',
        ],
      },
      {
        titulo: 'Pagar a un proveedor en efectivo',
        pasos: [
          'Caja › Proveedores: solo deudas en soles menores a S/ 2,000 (bancarización).',
          'Si la empresa es agente de retención, el sistema retiene el 3 % y le dice cuánto entregar.',
        ],
      },
      {
        titulo: 'Cerrar',
        pasos: [
          'Cuente el efectivo y regístrelo en el arqueo; el sistema muestra la diferencia. Imprima el arqueo y fírmelo.',
        ],
      },
      APROBACIONES,
    ],
  },
  {
    id: 'almacenero',
    titulo: 'Almacenero',
    resumen: 'Movimientos, traslados, conteos y documentos internos.',
    permisos: [
      PERMISOS.inventarioMover,
      PERMISOS.inventarioTrasladoEnviar,
      PERMISOS.inventarioTrasladoRecibir,
    ],
    secciones: [
      {
        titulo: 'Ajustes, mermas y consumo interno',
        pasos: [
          'Inventario › Movimientos › Nuevo. Elija el tipo, el almacén, los artículos (con lote o serie si corresponde) y la glosa.',
          'Sin permiso de aprobar ajustes, va a la bandeja de aprobaciones; ejecútelo cuando lo aprueben.',
          'Imprima el vale desde el detalle del movimiento y hágalo firmar.',
        ],
        nota: 'Un movimiento no se edita: se corrige anulándolo (movimiento inverso).',
      },
      {
        titulo: 'Traslados entre almacenes',
        pasos: [
          'Inventario › Traslados: se solicita, el origen lo envía (queda en tránsito) y el destino confirma lo recibido.',
          'Entre sucursales se emite la guía de remisión al enviar; dentro de la misma sucursal, la guía interna impresa.',
          'Las diferencias se devuelven al origen o quedan como faltante valorizado.',
        ],
      },
      {
        titulo: 'Inventario físico',
        pasos: [
          'Inventario › Conteos › Abrir (todo el almacén o una selección; puede congelar los artículos).',
          'Registre lo contado; al aplicar, el sistema genera los ajustes por sobrantes y faltantes.',
          'Imprima el acta del inventario y hágala firmar.',
        ],
      },
      APROBACIONES,
    ],
  },
  {
    id: 'comprador',
    titulo: 'Comprador',
    resumen: 'Órdenes de compra, recepción y registro de comprobantes de proveedores.',
    permisos: [PERMISOS.comprasRegistrar, PERMISOS.comprasOrdenCrear],
    secciones: [
      {
        titulo: 'Orden de compra',
        pasos: [
          'Compras › Sugerencia de compra propone qué reponer por proveedor.',
          'Arme la orden en borrador y apruébela. Desde S/ 5,000 necesita la autorización de un supervisor (bandeja de aprobaciones).',
        ],
      },
      {
        titulo: 'Registrar la factura del proveedor',
        pasos: [
          'Compras › Registrar: proveedor, serie y número, fechas, moneda y líneas. La mercadería entra al almacén al costo.',
          'Fletes y seguros marcados «suma al costo» se reparten entre los artículos.',
          'Detracción: elija el código (catálogo 54) si el servicio está sujeto.',
          'Percepción: si el proveedor es agente de percepción, indique la tasa y el monto de su comprobante; se suma a lo que se le paga.',
          'Si la mercadería llegó antes con guía, registre la recepción y luego facture esas recepciones.',
        ],
        nota: 'Una boleta o un proveedor no habido no dan crédito fiscal: el IGV va al costo.',
      },
      APROBACIONES,
    ],
  },
  {
    id: 'supervisor',
    titulo: 'Supervisor',
    resumen: 'Aprobaciones, créditos y control diario.',
    permisos: [
      PERMISOS.ventasAutorizar,
      PERMISOS.inventarioAjusteAprobar,
      PERMISOS.comprasOrdenAutorizar,
      PERMISOS.cajaDevolucionAprobar,
    ],
    secciones: [
      {
        titulo: 'Bandeja de aprobaciones',
        pasos: [
          'Aprobaciones › Por aprobar muestra lo que su rol puede resolver en sus sucursales.',
          'Lea el resumen (qué, cuánto y quién lo pide). Apruebe con un comentario opcional o rechace con motivo.',
          'Nadie aprueba su propia solicitud. Quien la pidió la ejecuta después; si los datos cambiaron, la operación vuelve a validarse.',
        ],
      },
      {
        titulo: 'Créditos',
        pasos: [
          'Créditos › Por cobrar: vencimientos y deuda vencida; un cliente con deuda vencida no compra al crédito salvo su autorización.',
          'Créditos › Por pagar: deudas con proveedores, detracciones por depositar (quinto día hábil) y bancarización.',
        ],
      },
    ],
  },
  {
    id: 'contador',
    titulo: 'Contador',
    resumen: 'Registros, SIRE, retenciones y comprobantes electrónicos.',
    permisos: [PERMISOS.facturacionLeer, PERMISOS.comprasLeer, PERMISOS.centrosLeer],
    secciones: [
      {
        titulo: 'Registros del mes',
        pasos: [
          'Facturación › Registro de ventas (formato 14.1) y Compras › Registro de compras (formato 8.1), en Excel por mes.',
          'El registro de compras trae la hoja de percepciones del mes (se descuentan del IGV a pagar).',
        ],
      },
      {
        titulo: 'SIRE, registro de compras',
        pasos: [
          'Compras › SIRE: elija el mes y pida la propuesta a SUNAT; cuando termine el ticket, compare.',
          'Revise lo que «falta registrar» (sin registrar no hay crédito fiscal), los importes distintos y lo que no está en SUNAT.',
          'Con todo conforme, acepte la propuesta: queda como registro preliminar en SUNAT.',
        ],
        nota: 'Requiere SIRE activado en el facturador con la Clave SOL de la empresa.',
      },
      {
        titulo: 'Comprobantes electrónicos',
        pasos: [
          'Facturación muestra el estado SUNAT de cada boleta, factura y nota; reenvíe las que quedaron con error después de corregir.',
          'Guías de remisión: si se dio de baja una guía en SUNAT Operaciones en Línea, regístrelo en su detalle.',
          'Retenciones (si la empresa es agente de retención): Facturación › Retenciones, con el registro del mes para el PDT 626.',
        ],
      },
      {
        titulo: 'Centros de costo',
        pasos: [
          'Centros › Presupuesto, imputaciones, reportes y cierre del período: lo cerrado ya no se modifica.',
        ],
      },
    ],
  },
];
