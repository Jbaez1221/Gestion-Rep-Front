import { signal } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';

/**
 * Envía una operación de caja una sola vez: mientras procesa, un segundo clic no hace nada, y la
 * misma clave (Idempotency-Key) acompaña los reintentos hasta que una respuesta llega. Así, si el
 * servidor la registró pero la respuesta se perdió, reintentar devuelve la operación ya hecha.
 */
export class EnvioUnico {
  readonly procesando = signal(false);
  private clave = crypto.randomUUID();

  /** Lo devuelto por el servidor, o undefined si ya había un envío en curso. */
  async enviar<T>(operacion: (clave: string) => Observable<T>): Promise<T | undefined> {
    if (this.procesando()) {
      return undefined;
    }
    this.procesando.set(true);
    try {
      const respuesta = await firstValueFrom(operacion(this.clave));
      this.clave = crypto.randomUUID();
      return respuesta;
    } finally {
      this.procesando.set(false);
    }
  }

  /** Otra operación (otro pedido, cuenta o comprobante): una clave nueva. */
  reiniciar(): void {
    this.clave = crypto.randomUUID();
  }
}
