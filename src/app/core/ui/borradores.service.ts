import { Injectable, signal } from '@angular/core';

/** Cuánto se conserva un borrador sin tocar. */
export const DURACION_BORRADOR_MS = 30 * 60 * 1000;

interface Entrada {
  readonly valor: unknown;
  readonly guardado: number;
}

/**
 * Trabajo sin guardar (p. ej. una cotización a medio armar) mientras el usuario consulta otra
 * pantalla, como Artículos. Solo en memoria: puede llevar datos personales del cliente, así que no
 * va al almacenamiento del navegador; se pierde al recargar la página, vence a los 30 minutos y se
 * vacía al cerrar la sesión.
 */
@Injectable({ providedIn: 'root' })
export class BorradoresService {
  private readonly entradas = signal<ReadonlyMap<string, Entrada>>(new Map());

  /** Reloj inyectable para las pruebas. */
  ahora: () => number = () => Date.now();

  guardar(clave: string, valor: unknown): void {
    const copia = new Map(this.entradas());
    copia.set(clave, { valor: structuredClone(valor), guardado: this.ahora() });
    this.entradas.set(copia);
  }

  /** El borrador vigente (una copia) y cuándo se guardó; null si no hay o ya venció. */
  leer<T>(clave: string): { valor: T; guardado: number } | null {
    const e = this.entradas().get(clave);
    if (!e) return null;
    if (this.ahora() - e.guardado > DURACION_BORRADOR_MS) {
      this.quitar(clave);
      return null;
    }
    return { valor: structuredClone(e.valor) as T, guardado: e.guardado };
  }

  /** Reactivo: si hay un borrador vigente con esa clave (para avisar "continuar"). */
  existe(clave: string): boolean {
    const e = this.entradas().get(clave);
    return !!e && this.ahora() - e.guardado <= DURACION_BORRADOR_MS;
  }

  quitar(clave: string): void {
    if (!this.entradas().has(clave)) return;
    const copia = new Map(this.entradas());
    copia.delete(clave);
    this.entradas.set(copia);
  }

  vaciar(): void {
    this.entradas.set(new Map());
  }
}
