import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { ActividadService } from '../../core/ui/actividad.service';

/**
 * Franja animada en el borde superior mientras hay llamadas a la API en curso. Aparece con retraso
 * para que las respuestas rápidas no parpadeen.
 */
@Component({
  selector: 'app-barra-actividad',
  template: `
    <div
      class="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden transition-opacity"
      [class]="actividad.ocupado() ? 'opacity-100 delay-300' : 'opacity-0 delay-0'"
      role="progressbar"
      aria-label="Cargando"
      [attr.aria-hidden]="!actividad.ocupado()"
    >
      <div class="barra-actividad h-full w-1/3 bg-acento"></div>
    </div>
  `,
  styles: `
    .barra-actividad {
      animation: recorrer 1.1s ease-in-out infinite;
    }
    @keyframes recorrer {
      from {
        transform: translateX(-100%);
      }
      to {
        transform: translateX(300%);
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BarraActividad {
  protected readonly actividad = inject(ActividadService);
}
