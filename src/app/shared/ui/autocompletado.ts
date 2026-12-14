import { signal } from '@angular/core';
import { Observable, Subscription } from 'rxjs';

export interface OpcionesAutocompletado<T> {
  /** Id de la lista (role="listbox"); cada opción lleva `${idLista}-${índice}`. */
  idLista: string;
  buscar: (texto: string) => Observable<T[]>;
  elegir: (item: T) => void;
  /** Mensaje para el usuario si la búsqueda falla (sin él, falla en silencio). */
  mensajeError?: (error: unknown) => string;
  /** Milisegundos sin escribir antes de buscar. */
  espera?: number;
  /** Caracteres mínimos para buscar. */
  minimo?: number;
}

/**
 * Estado y teclado de un buscador con lista de resultados (patrón combobox de WAI-ARIA):
 * ↑ ↓ recorren las opciones (aria-activedescendant), Enter elige la resaltada o la primera y Escape
 * cierra. Espera a que se deje de escribir y cancela la búsqueda anterior al empezar otra, así que
 * una respuesta lenta nunca pisa a la del texto actual. Si se pulsa Enter antes de que lleguen los
 * resultados del texto escrito, busca en el acto y elige el primero cuando llegan.
 */
export class Autocompletado<T> {
  readonly texto = signal('');
  readonly resultados = signal<T[]>([]);
  /** Índice de la opción resaltada (-1: ninguna). */
  readonly activo = signal(-1);
  readonly buscando = signal(false);
  readonly sinResultados = signal(false);
  readonly error = signal<string | null>(null);

  private espera: ReturnType<typeof setTimeout> | undefined;
  private peticion: Subscription | undefined;
  /** Texto al que corresponden los resultados que se muestran. */
  private consultado: string | null = null;
  private elegirAlLlegar = false;

  constructor(private readonly opciones: OpcionesAutocompletado<T>) {}

  private get minimo(): number {
    return this.opciones.minimo ?? 2;
  }

  escribir(valor: string): void {
    this.texto.set(valor);
    this.cancelar();
    this.elegirAlLlegar = false;
    this.activo.set(-1);
    if (valor.trim().length < this.minimo) {
      this.cerrar();
      return;
    }
    this.espera = setTimeout(() => this.buscar(valor), this.opciones.espera ?? 300);
  }

  /** Busca en el acto, cancelando la espera y la búsqueda en curso. */
  buscar(valor: string): void {
    this.cancelar();
    this.buscando.set(true);
    this.error.set(null);
    this.peticion = this.opciones.buscar(valor.trim()).subscribe({
      next: (lista) => {
        this.consultado = valor;
        this.resultados.set(lista);
        this.sinResultados.set(lista.length === 0);
        this.activo.set(-1);
        this.buscando.set(false);
        if (this.elegirAlLlegar) {
          this.elegirAlLlegar = false;
          this.confirmar();
        }
      },
      error: (e: unknown) => {
        this.elegirAlLlegar = false;
        this.resultados.set([]);
        this.sinResultados.set(false);
        this.buscando.set(false);
        this.error.set(this.opciones.mensajeError?.(e) ?? null);
      },
    });
  }

  teclear(evento: KeyboardEvent): void {
    switch (evento.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        evento.preventDefault();
        this.mover(evento.key === 'ArrowDown' ? 1 : -1);
        break;
      case 'Enter':
        evento.preventDefault();
        this.alEnter();
        break;
      case 'Escape':
        // Con la lista abierta solo la cierra; sin lista, el navegador borra el texto del campo.
        if (this.resultados().length > 0 || this.buscando()) evento.preventDefault();
        this.cerrar();
        break;
    }
  }

  idOpcion(indice: number): string {
    return `${this.opciones.idLista}-${indice}`;
  }

  /** Id de la opción resaltada, para aria-activedescendant. */
  idActivo(): string | null {
    return this.activo() < 0 ? null : this.idOpcion(this.activo());
  }

  elegir(item: T): void {
    this.opciones.elegir(item);
    this.texto.set('');
    this.cerrar();
  }

  cerrar(): void {
    this.cancelar();
    this.elegirAlLlegar = false;
    this.consultado = null;
    this.resultados.set([]);
    this.activo.set(-1);
    this.sinResultados.set(false);
  }

  destruir(): void {
    this.cancelar();
  }

  private mover(paso: number): void {
    const total = this.resultados().length;
    if (total === 0) return;
    const actual = this.activo();
    const siguiente = actual < 0 ? (paso > 0 ? 0 : total - 1) : (actual + paso + total) % total;
    this.activo.set(siguiente);
    document.getElementById(this.idOpcion(siguiente))?.scrollIntoView?.({ block: 'nearest' });
  }

  private alEnter(): void {
    // Lo resaltado con las flechas se elige aunque el texto haya cambiado: el usuario lo vio.
    if (this.activo() >= 0 || this.consultado === this.texto()) {
      this.confirmar();
    } else if (this.texto().trim().length >= this.minimo) {
      this.elegirAlLlegar = true;
      this.buscar(this.texto());
    }
  }

  private confirmar(): void {
    const item = this.resultados()[Math.max(this.activo(), 0)];
    if (item !== undefined) this.elegir(item);
  }

  private cancelar(): void {
    clearTimeout(this.espera);
    this.espera = undefined;
    this.peticion?.unsubscribe();
    this.peticion = undefined;
    this.buscando.set(false);
  }
}
