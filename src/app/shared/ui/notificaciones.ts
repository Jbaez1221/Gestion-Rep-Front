import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { Icono } from './icono';

/**
 * Avisos flotantes, por encima de los diálogos. Los errores se anuncian de inmediato (role=alert)
 * y quedan hasta cerrarlos; los de éxito se anuncian sin interrumpir.
 */
@Component({
  selector: 'app-notificaciones',
  imports: [Icono, NgTemplateOutlet],
  template: `
    <div class="fixed right-4 bottom-4 left-4 z-[1001] flex flex-col gap-2 sm:left-auto sm:w-96">
      <div role="alert" class="flex flex-col gap-2 empty:hidden">
        @for (n of errores(); track n.id) {
          <ng-container *ngTemplateOutlet="aviso; context: { $implicit: n }" />
        }
      </div>
      <div role="status" aria-live="polite" class="flex flex-col gap-2 empty:hidden">
        @for (n of exitos(); track n.id) {
          <ng-container *ngTemplateOutlet="aviso; context: { $implicit: n }" />
        }
      </div>
    </div>
    <ng-template #aviso let-n>
      <div
        class="flex items-start gap-3 rounded-lg border border-borde border-l-4 bg-superficie p-3 text-sm text-texto shadow-lg"
        [class.border-l-exito]="n.tipo === 'exito'"
        [class.border-l-peligro]="n.tipo !== 'exito'"
      >
        <span [class]="n.tipo === 'exito' ? 'text-exito-texto' : 'text-peligro-texto'">
          <app-icono [nombre]="n.tipo === 'exito' ? 'ok' : 'alerta'" />
        </span>
        <span class="flex-1 self-center">{{ n.mensaje }}</span>
        <button
          type="button"
          class="btn-icono -my-2 -mr-2 text-texto-suave"
          aria-label="Cerrar aviso"
          (click)="servicio.cerrar(n.id)"
        >
          <app-icono nombre="cerrar" [tamano]="16" />
        </button>
      </div>
    </ng-template>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Notificaciones {
  protected readonly servicio = inject(NotificacionesService);
  protected readonly errores = computed(() =>
    this.servicio.notificaciones().filter((n) => n.tipo === 'error'),
  );
  protected readonly exitos = computed(() =>
    this.servicio.notificaciones().filter((n) => n.tipo === 'exito'),
  );
}
