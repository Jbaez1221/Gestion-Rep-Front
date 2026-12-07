import { Injectable, computed, signal } from '@angular/core';

/** Cuenta las llamadas a la API en curso para avisar que la aplicación está trabajando. */
@Injectable({ providedIn: 'root' })
export class ActividadService {
  private readonly enCurso = signal(0);
  readonly ocupado = computed(() => this.enCurso() > 0);

  iniciar(): void {
    this.enCurso.update((n) => n + 1);
  }

  terminar(): void {
    this.enCurso.update((n) => Math.max(0, n - 1));
  }
}
