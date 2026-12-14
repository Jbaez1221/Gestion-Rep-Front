import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { SesionService } from '../../core/auth/sesion.service';
import { MANUALES, Manual } from './manuales';

/** Manuales por rol: primero los que corresponden a los permisos del usuario. */
@Component({
  selector: 'app-ayuda',
  template: `
    <section class="space-y-4">
      <div>
        <h1 class="titulo-pagina">Ayuda</h1>
        <p class="mt-1 text-sm text-texto-2">
          Guías por rol con los pasos de cada tarea. Arriba, las que corresponden a sus permisos.
        </p>
      </div>
      <nav class="flex flex-wrap gap-2" aria-label="Manuales">
        @for (m of ordenados(); track m.id) {
          <button
            type="button"
            class="btn-secundario"
            [class.border-acento]="m.id === elegido().id"
            [attr.aria-current]="m.id === elegido().id ? 'page' : null"
            (click)="elegir(m)"
          >
            {{ m.titulo }}
            @if (propios().has(m.id)) {
              <span class="insignia-ok ml-1">Su rol</span>
            }
          </button>
        }
      </nav>
      @if (elegido(); as m) {
        <article class="tarjeta space-y-4" [attr.aria-labelledby]="'manual-' + m.id">
          <div>
            <h2 [id]="'manual-' + m.id" class="text-lg font-semibold">{{ m.titulo }}</h2>
            <p class="text-sm text-texto-2">{{ m.resumen }}</p>
          </div>
          @for (s of m.secciones; track s.titulo) {
            <section class="space-y-1">
              <h3 class="font-semibold">{{ s.titulo }}</h3>
              <ol class="list-decimal space-y-1 pl-5 text-sm">
                @for (p of s.pasos; track $index) {
                  <li>{{ p }}</li>
                }
              </ol>
              @if (s.nota) {
                <p class="aviso-caja text-sm">{{ s.nota }}</p>
              }
            </section>
          }
        </article>
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Ayuda {
  private readonly sesion = inject(SesionService);
  /**
   * El manual de su rol es el que más coincide con sus permisos (el supervisor también vende, pero lo suyo es aprobar).
   * Si empatan (un gerente lo tiene casi todo), gana el que cubre más permisos: el de supervisor, no el de vendedor.
   */
  protected readonly propios = computed(() => {
    const tiene = (m: Manual) => m.permisos.filter((p) => this.sesion.tiene(p)).length;
    const puntaje = (m: Manual) => tiene(m) / m.permisos.length;
    const mejor = Math.max(0, ...MANUALES.map(puntaje));
    if (mejor === 0) return new Set<string>();
    const empatados = MANUALES.filter((m) => puntaje(m) === mejor);
    const mas = Math.max(...empatados.map(tiene));
    return new Set(empatados.filter((m) => tiene(m) === mas).map((m) => m.id));
  });
  protected readonly ordenados = computed(() => [
    ...MANUALES.filter((m) => this.propios().has(m.id)),
    ...MANUALES.filter((m) => !this.propios().has(m.id)),
  ]);
  private readonly elegidoId = signal<string | null>(null);
  protected readonly elegido = computed(
    () => this.ordenados().find((m) => m.id === this.elegidoId()) ?? this.ordenados()[0],
  );

  protected elegir(m: Manual): void {
    this.elegidoId.set(m.id);
  }
}
