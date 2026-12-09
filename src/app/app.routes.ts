import { inject } from '@angular/core';
import { Routes } from '@angular/router';

import { autenticadoGuard, invitadoGuard, permisoGuard } from './core/auth/guards';
import { PERMISOS } from './core/auth/permisos';
import { SesionService } from './core/auth/sesion.service';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Ingresar · Repuestos',
    canActivate: [invitadoGuard],
    loadComponent: () => import('./features/auth/login/login').then((m) => m.Login),
  },
  {
    path: 'cambiar-password',
    title: 'Cambiar contraseña · Repuestos',
    canActivate: [autenticadoGuard],
    loadComponent: () =>
      import('./features/auth/cambiar-password/cambiar-password').then((m) => m.CambiarPassword),
  },
  {
    path: '',
    canActivate: [autenticadoGuard],
    canActivateChild: [permisoGuard],
    loadComponent: () => import('./layout/shell').then((m) => m.Shell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'inicio' },
      {
        path: 'inicio',
        title: 'Inicio · Repuestos',
        loadComponent: () => import('./features/inicio/inicio').then((m) => m.Inicio),
      },
      {
        path: 'sucursales',
        title: 'Sucursales · Repuestos',
        data: { permisos: [PERMISOS.sucursalesLeer] },
        loadComponent: () =>
          import('./features/sucursales/sucursales-lista').then((m) => m.SucursalesLista),
      },
      {
        path: 'sucursales/nueva',
        title: 'Nueva sucursal · Repuestos',
        data: { permisos: [PERMISOS.sucursalesCrear] },
        loadComponent: () =>
          import('./features/sucursales/sucursal-detalle').then((m) => m.SucursalDetalle),
      },
      {
        path: 'sucursales/:id',
        title: 'Sucursal · Repuestos',
        data: { permisos: [PERMISOS.sucursalesLeer] },
        loadComponent: () =>
          import('./features/sucursales/sucursal-detalle').then((m) => m.SucursalDetalle),
      },
      {
        path: 'usuarios',
        title: 'Usuarios · Repuestos',
        data: { permisos: [PERMISOS.usuariosLeer] },
        loadComponent: () =>
          import('./features/usuarios/usuarios-lista').then((m) => m.UsuariosLista),
      },
      {
        path: 'usuarios/nuevo',
        title: 'Nuevo usuario · Repuestos',
        data: { permisos: [PERMISOS.usuariosCrear] },
        loadComponent: () =>
          import('./features/usuarios/usuario-detalle').then((m) => m.UsuarioDetalle),
      },
      {
        path: 'usuarios/:id',
        title: 'Usuario · Repuestos',
        data: { permisos: [PERMISOS.usuariosLeer] },
        loadComponent: () =>
          import('./features/usuarios/usuario-detalle').then((m) => m.UsuarioDetalle),
      },
      {
        path: 'roles',
        title: 'Roles y permisos · Repuestos',
        data: { permisos: [PERMISOS.rolesLeer] },
        loadComponent: () => import('./features/roles/roles').then((m) => m.Roles),
      },
      {
        path: 'centros',
        title: 'Centros de costo · Repuestos',
        data: { permisos: [PERMISOS.centrosLeer] },
        loadComponent: () => import('./features/centros/centros').then((m) => m.Centros),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'costo' },
          {
            path: 'costo',
            data: { tipo: 'COSTO' },
            loadComponent: () =>
              import('./features/centros/catalogo-centros').then((m) => m.CatalogoCentros),
          },
          {
            path: 'beneficio',
            data: { tipo: 'BENEFICIO' },
            loadComponent: () =>
              import('./features/centros/catalogo-centros').then((m) => m.CatalogoCentros),
          },
          {
            path: 'presupuesto',
            loadComponent: () =>
              import('./features/centros/presupuesto').then((m) => m.Presupuesto),
          },
          {
            path: 'imputaciones',
            loadComponent: () =>
              import('./features/centros/imputaciones').then((m) => m.Imputaciones),
          },
          {
            path: 'reportes',
            loadComponent: () =>
              import('./features/centros/reportes').then((m) => m.ReportesCentros),
          },
          {
            path: 'periodos',
            loadComponent: () => import('./features/centros/periodos').then((m) => m.Periodos),
          },
        ],
      },
      {
        path: 'socios',
        title: 'Socios comerciales · Repuestos',
        data: { permisos: [PERMISOS.sociosLeer] },
        loadComponent: () => import('./features/socios/socios-lista').then((m) => m.SociosLista),
      },
      {
        path: 'socios/nuevo',
        title: 'Nuevo socio · Repuestos',
        data: { permisos: [PERMISOS.sociosCrear] },
        loadComponent: () => import('./features/socios/socio-detalle').then((m) => m.SocioDetalle),
      },
      {
        path: 'socios/importar',
        title: 'Carga inicial de socios · Repuestos',
        data: { permisos: [PERMISOS.sociosCrear] },
        loadComponent: () =>
          import('./features/socios/importacion-socios').then((m) => m.ImportacionSocios),
      },
      {
        path: 'socios/:id',
        title: 'Socio · Repuestos',
        data: { permisos: [PERMISOS.sociosLeer] },
        loadComponent: () => import('./features/socios/socio-detalle').then((m) => m.SocioDetalle),
      },
      {
        path: 'articulos',
        title: 'Artículos · Repuestos',
        data: { permisos: [PERMISOS.articulosLeer] },
        loadComponent: () => import('./features/articulos/articulos').then((m) => m.Articulos),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'lista' },
          {
            path: 'lista',
            loadComponent: () =>
              import('./features/articulos/articulos-lista').then((m) => m.ArticulosLista),
          },
          {
            path: 'catalogos',
            loadComponent: () =>
              import('./features/articulos/catalogos').then((m) => m.CatalogosArticulos),
          },
          {
            path: 'importar',
            data: { permisos: [PERMISOS.articulosImportar] },
            canActivate: [permisoGuard],
            loadComponent: () =>
              import('./features/articulos/importacion').then((m) => m.ImportacionArticulos),
          },
          {
            path: 'nuevo',
            data: { permisos: [PERMISOS.articulosCrear] },
            canActivate: [permisoGuard],
            loadComponent: () =>
              import('./features/articulos/articulo-detalle').then((m) => m.ArticuloDetalle),
          },
          {
            path: ':id',
            loadComponent: () =>
              import('./features/articulos/articulo-detalle').then((m) => m.ArticuloDetalle),
          },
        ],
      },
      {
        path: 'compras/registrar',
        title: 'Registrar compra · Repuestos',
        data: { permisos: [PERMISOS.comprasRegistrar] },
        loadComponent: () =>
          import('./features/compras/compra-registro').then((m) => m.CompraRegistro),
      },
      {
        path: 'compras/documento/:id',
        title: 'Compra · Repuestos',
        data: { permisos: [PERMISOS.comprasLeer] },
        loadComponent: () =>
          import('./features/compras/compra-detalle').then((m) => m.CompraDetalle),
      },
      {
        path: 'compras/recepcion/nueva',
        title: 'Recibir con guía · Repuestos',
        data: { permisos: [PERMISOS.comprasRegistrar] },
        loadComponent: () =>
          import('./features/compras/recepcion-detalle').then((m) => m.RecepcionDetalle),
      },
      {
        path: 'compras/recepcion/:id',
        title: 'Recepción · Repuestos',
        data: { permisos: [PERMISOS.comprasLeer] },
        loadComponent: () =>
          import('./features/compras/recepcion-detalle').then((m) => m.RecepcionDetalle),
      },
      {
        path: 'compras/orden/nueva',
        title: 'Nueva orden de compra · Repuestos',
        data: { permisos: [PERMISOS.comprasOrdenCrear] },
        loadComponent: () => import('./features/compras/orden-detalle').then((m) => m.OrdenDetalle),
      },
      {
        path: 'compras/orden/:id',
        title: 'Orden de compra · Repuestos',
        data: { permisos: [PERMISOS.comprasLeer] },
        loadComponent: () => import('./features/compras/orden-detalle').then((m) => m.OrdenDetalle),
      },
      {
        path: 'compras',
        title: 'Compras · Repuestos',
        data: { permisos: [PERMISOS.comprasLeer] },
        loadComponent: () => import('./features/compras/compras').then((m) => m.Compras),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'lista' },
          {
            path: 'lista',
            loadComponent: () =>
              import('./features/compras/compras-lista').then((m) => m.ComprasLista),
          },
          {
            path: 'ordenes',
            loadComponent: () =>
              import('./features/compras/ordenes-lista').then((m) => m.OrdenesLista),
          },
          {
            path: 'sugerencia',
            loadComponent: () =>
              import('./features/compras/sugerencia-compra').then((m) => m.SugerenciaCompraPagina),
          },
          {
            path: 'recepciones',
            loadComponent: () =>
              import('./features/compras/recepciones-lista').then((m) => m.RecepcionesLista),
          },
          {
            path: 'tipo-cambio',
            loadComponent: () =>
              import('./features/compras/tipos-cambio').then((m) => m.TiposCambio),
          },
          {
            path: 'sire',
            loadComponent: () =>
              import('./features/compras/sire-compras').then((m) => m.SireCompras),
          },
        ],
      },
      {
        path: 'ventas/pedido/nuevo',
        title: 'Nuevo pedido · Repuestos',
        data: { permisos: [PERMISOS.ventasPedido] },
        loadComponent: () =>
          import('./features/ventas/pedido-detalle').then((m) => m.PedidoDetalle),
      },
      {
        path: 'ventas/cotizacion/nueva',
        title: 'Nueva cotización · Repuestos',
        data: { permisos: [PERMISOS.ventasCotizar], modo: 'cotizacion' },
        loadComponent: () =>
          import('./features/ventas/pedido-detalle').then((m) => m.PedidoDetalle),
      },
      {
        path: 'ventas/cotizacion/:id',
        title: 'Cotización · Repuestos',
        data: { permisos: [PERMISOS.ventasLeer], modo: 'cotizacion' },
        loadComponent: () =>
          import('./features/ventas/pedido-detalle').then((m) => m.PedidoDetalle),
      },
      {
        path: 'ventas/pedido/:id',
        title: 'Pedido · Repuestos',
        data: { permisos: [PERMISOS.ventasLeer] },
        loadComponent: () =>
          import('./features/ventas/pedido-detalle').then((m) => m.PedidoDetalle),
      },
      {
        path: 'ventas',
        title: 'Ventas · Repuestos',
        data: { permisos: [PERMISOS.ventasLeer] },
        loadComponent: () => import('./features/ventas/ventas').then((m) => m.Ventas),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'pedidos' },
          {
            path: 'pedidos',
            loadComponent: () =>
              import('./features/ventas/pedidos-lista').then((m) => m.PedidosLista),
          },
          {
            path: 'cotizaciones',
            loadComponent: () =>
              import('./features/ventas/cotizaciones-lista').then((m) => m.CotizacionesLista),
          },
          {
            path: 'listas',
            loadComponent: () =>
              import('./features/ventas/listas-precios').then((m) => m.ListasPrecios),
          },
        ],
      },
      {
        path: 'caja/sesion/:id',
        title: 'Sesión de caja · Repuestos',
        data: { permisos: [PERMISOS.cajaLeer] },
        loadComponent: () => import('./features/caja/sesion-detalle').then((m) => m.SesionDetalle),
      },
      {
        path: 'caja',
        title: 'Caja · Repuestos',
        data: { permisos: [PERMISOS.cajaLeer] },
        loadComponent: () => import('./features/caja/caja').then((m) => m.CajaPagina),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'sesiones' },
          {
            path: 'operar',
            data: { permisos: [PERMISOS.cajaOperar] },
            loadComponent: () => import('./features/caja/caja-operar').then((m) => m.CajaOperar),
          },
          {
            path: 'sesiones',
            loadComponent: () =>
              import('./features/caja/sesiones-lista').then((m) => m.SesionesLista),
          },
          {
            path: 'configuracion',
            loadComponent: () =>
              import('./features/caja/configuracion-caja').then((m) => m.ConfiguracionCaja),
          },
        ],
      },
      {
        path: 'creditos/cuenta/:id',
        title: 'Cuenta por cobrar · Repuestos',
        data: { permisos: [PERMISOS.creditosLeer] },
        loadComponent: () =>
          import('./features/creditos/cuenta-detalle').then((m) => m.CuentaDetalle),
      },
      {
        path: 'creditos/pagar/:id',
        title: 'Cuenta por pagar · Repuestos',
        data: { permisos: [PERMISOS.creditosPagarLeer] },
        loadComponent: () =>
          import('./features/creditos/cuenta-pagar-detalle').then((m) => m.CuentaPagarDetalle),
      },
      {
        path: 'creditos',
        title: 'Créditos · Repuestos',
        data: { permisos: [PERMISOS.creditosLeer, PERMISOS.creditosPagarLeer] },
        loadComponent: () => import('./features/creditos/creditos').then((m) => m.CreditosPagina),
        children: [
          {
            path: '',
            pathMatch: 'full',
            redirectTo: () =>
              inject(SesionService).tiene(PERMISOS.creditosLeer) ? 'cobrar' : 'pagar',
          },
          {
            path: 'cobrar',
            data: { permisos: [PERMISOS.creditosLeer] },
            loadComponent: () =>
              import('./features/creditos/cuentas-cobrar').then((m) => m.CuentasCobrar),
          },
          {
            path: 'pagar',
            data: { permisos: [PERMISOS.creditosPagarLeer] },
            loadComponent: () =>
              import('./features/creditos/cuentas-pagar').then((m) => m.CuentasPagar),
          },
          {
            path: 'carga-inicial',
            data: { permisos: [PERMISOS.creditosAutorizar, PERMISOS.creditosPagarRegistrar] },
            loadComponent: () =>
              import('./features/creditos/carga-cuentas').then((m) => m.CargaCuentas),
          },
        ],
      },
      {
        path: 'facturacion/guia/:id',
        title: 'Guía de remisión · Repuestos',
        data: { permisos: [PERMISOS.facturacionLeer] },
        loadComponent: () =>
          import('./features/facturacion/guia-detalle').then((m) => m.GuiaDetalle),
      },
      {
        path: 'ayuda',
        title: 'Ayuda · Repuestos',
        loadComponent: () => import('./features/ayuda/ayuda').then((m) => m.Ayuda),
      },
      {
        path: 'aprobaciones',
        title: 'Aprobaciones · Repuestos',
        loadComponent: () =>
          import('./features/aprobaciones/aprobaciones').then((m) => m.Aprobaciones),
      },
      {
        path: 'facturacion/retenciones',
        title: 'Comprobantes de retención · Repuestos',
        data: { permisos: [PERMISOS.facturacionLeer] },
        loadComponent: () =>
          import('./features/facturacion/retenciones').then((m) => m.Retenciones),
      },
      {
        path: 'facturacion/guias',
        title: 'Guías de remisión · Repuestos',
        data: { permisos: [PERMISOS.facturacionLeer] },
        loadComponent: () => import('./features/facturacion/guias').then((m) => m.Guias),
      },
      {
        path: 'facturacion/comprobante/:id',
        title: 'Comprobante · Repuestos',
        data: { permisos: [PERMISOS.facturacionLeer] },
        loadComponent: () =>
          import('./features/facturacion/comprobante-detalle').then((m) => m.ComprobanteDetalle),
      },
      {
        path: 'reportes/comisiones',
        title: 'Comisiones · Repuestos',
        data: { permisos: [PERMISOS.reportesVentas] },
        loadComponent: () =>
          import('./features/reportes/comisiones').then((m) => m.ComisionesPagina),
      },
      {
        path: 'reportes/ventas',
        title: 'Reporte de ventas · Repuestos',
        data: { permisos: [PERMISOS.reportesVentas] },
        loadComponent: () =>
          import('./features/reportes/reporte-ventas').then((m) => m.ReporteVentasPagina),
      },
      {
        path: 'facturacion',
        title: 'Comprobantes · Repuestos',
        data: { permisos: [PERMISOS.facturacionLeer] },
        loadComponent: () =>
          import('./features/facturacion/comprobantes').then((m) => m.Comprobantes),
      },
      {
        path: 'inventario',
        title: 'Inventario · Repuestos',
        data: { permisos: [PERMISOS.inventarioLeer] },
        loadComponent: () => import('./features/inventario/inventario').then((m) => m.Inventario),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'existencias' },
          {
            path: 'existencias',
            loadComponent: () =>
              import('./features/inventario/existencias').then((m) => m.Existencias),
          },
          {
            path: 'movimientos',
            loadComponent: () =>
              import('./features/inventario/movimientos').then((m) => m.Movimientos),
          },
          {
            path: 'traslados',
            loadComponent: () => import('./features/inventario/traslados').then((m) => m.Traslados),
          },
          {
            path: 'kardex',
            loadComponent: () => import('./features/inventario/kardex').then((m) => m.Kardex),
          },
          {
            path: 'lotes-series',
            loadComponent: () =>
              import('./features/inventario/lotes-series').then((m) => m.LotesSeries),
          },
          {
            path: 'resumen',
            loadComponent: () =>
              import('./features/inventario/resumen').then((m) => m.ResumenInventario),
          },
          {
            path: 'conteos',
            loadComponent: () => import('./features/inventario/conteos').then((m) => m.Conteos),
          },
          {
            path: 'saldos-iniciales',
            data: { permisos: [PERMISOS.inventarioMover] },
            canActivate: [permisoGuard],
            loadComponent: () =>
              import('./features/inventario/saldos-iniciales').then((m) => m.SaldosIniciales),
          },
          {
            path: 'valorizacion',
            loadComponent: () =>
              import('./features/inventario/valorizacion').then((m) => m.Valorizacion),
          },
        ],
      },
      {
        path: 'auditoria',
        title: 'Auditoría · Repuestos',
        data: { permisos: [PERMISOS.auditoriaLeer, PERMISOS.auditoriaEventos] },
        loadComponent: () => import('./features/auditoria/auditoria').then((m) => m.Auditoria),
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'cambios' },
          {
            path: 'cambios',
            data: { permisos: [PERMISOS.auditoriaLeer] },
            canActivate: [permisoGuard],
            loadComponent: () => import('./features/auditoria/cambios').then((m) => m.Cambios),
          },
          {
            path: 'eventos',
            data: { permisos: [PERMISOS.auditoriaEventos] },
            canActivate: [permisoGuard],
            loadComponent: () => import('./features/auditoria/eventos').then((m) => m.Eventos),
          },
          {
            path: 'flujo',
            data: { permisos: [PERMISOS.auditoriaLeer] },
            canActivate: [permisoGuard],
            loadComponent: () => import('./features/auditoria/flujo').then((m) => m.Flujo),
          },
        ],
      },
    ],
  },
  { path: '**', redirectTo: '' },
];
