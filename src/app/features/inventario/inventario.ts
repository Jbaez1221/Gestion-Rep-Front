import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';

@Component({
  selector: 'app-inventario',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <section class="space-y-4">
      <div>
        <h1 class="titulo-pagina">Inventario</h1>
        <p class="mt-1 text-sm text-texto-2">
          Stock por almacén al costo promedio ponderado, movimientos con la tabla 12 de SUNAT y
          kardex valorizado (formato 13.1).
        </p>
      </div>
      <nav class="flex flex-wrap gap-1 border-b border-borde" aria-label="Secciones de inventario">
        @for (p of pestanas(); track p.ruta) {
          <a
            [routerLink]="p.ruta"
            routerLinkActive="border-acento text-texto-acento"
            ariaCurrentWhenActive="page"
            class="pestana"
            >{{ p.texto }}</a
          >
        }
      </nav>
      <router-outlet />
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Inventario {
  private readonly sesion = inject(SesionService);
  private readonly fijas = [
    { ruta: 'existencias', texto: 'Existencias' },
    { ruta: 'movimientos', texto: 'Movimientos' },
    { ruta: 'traslados', texto: 'Traslados' },
    { ruta: 'kardex', texto: 'Kardex' },
    { ruta: 'lotes-series', texto: 'Lotes y series' },
    { ruta: 'conteos', texto: 'Conteos físicos' },
    { ruta: 'resumen', texto: 'Resumen' },
    { ruta: 'valorizacion', texto: 'Valorización' },
  ];
  protected readonly pestanas = computed(() =>
    this.sesion.tiene(PERMISOS.inventarioMover)
      ? [...this.fijas, { ruta: 'saldos-iniciales', texto: 'Stock inicial' }]
      : this.fijas,
  );
}
