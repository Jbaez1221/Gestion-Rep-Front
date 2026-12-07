import { Subject, of, throwError } from 'rxjs';

import { EnvioUnico } from './envio-unico';

describe('EnvioUnico', () => {
  it('ignora un segundo envío mientras el primero está en curso', async () => {
    const envio = new EnvioUnico();
    const respuesta = new Subject<string>();
    const operacion = vi.fn(() => respuesta);
    const primero = envio.enviar(operacion);
    expect(envio.procesando()).toBe(true);
    expect(await envio.enviar(operacion)).toBeUndefined();
    respuesta.next('ok');
    respuesta.complete();
    expect(await primero).toBe('ok');
    expect(operacion).toHaveBeenCalledTimes(1);
    expect(envio.procesando()).toBe(false);
  });

  it('repite la clave tras un error y usa otra después de un envío exitoso', async () => {
    const envio = new EnvioUnico();
    const claves: string[] = [];
    await expect(
      envio.enviar((c) => {
        claves.push(c);
        return throwError(() => new Error('corte'));
      }),
    ).rejects.toThrow('corte');
    expect(envio.procesando()).toBe(false);
    await envio.enviar((c) => {
      claves.push(c);
      return of(1);
    });
    await envio.enviar((c) => {
      claves.push(c);
      return of(2);
    });
    expect(claves[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(claves[1]).toBe(claves[0]);
    expect(claves[2]).not.toBe(claves[1]);
  });

  it('reiniciar da una clave nueva para otra operación', async () => {
    const envio = new EnvioUnico();
    const claves: string[] = [];
    await envio
      .enviar((c) => (claves.push(c), throwError(() => new Error('x'))))
      .catch(() => undefined);
    envio.reiniciar();
    await envio.enviar((c) => (claves.push(c), of(1)));
    expect(claves[1]).not.toBe(claves[0]);
  });
});
