import { TestBed } from '@angular/core/testing';

import { BorradoresService, DURACION_BORRADOR_MS } from './borradores.service';

describe('BorradoresService', () => {
  it('guarda una copia, vence a los 30 minutos y se vacía', () => {
    const s = TestBed.inject(BorradoresService);
    let ahora = 1_000;
    s.ahora = () => ahora;
    const valor = { lineas: [{ cantidad: 1 }] };
    s.guardar('cotizacion:nuevo', valor);
    valor.lineas[0].cantidad = 9;
    expect(s.leer<typeof valor>('cotizacion:nuevo')).toEqual({
      valor: { lineas: [{ cantidad: 1 }] },
      guardado: 1_000,
    });
    expect(s.existe('cotizacion:nuevo')).toBe(true);

    ahora += DURACION_BORRADOR_MS + 1;
    expect(s.existe('cotizacion:nuevo')).toBe(false);
    expect(s.leer('cotizacion:nuevo')).toBeNull();

    s.guardar('a', 1);
    s.guardar('b', 2);
    s.quitar('a');
    s.quitar('nada');
    expect(s.leer('a')).toBeNull();
    s.vaciar();
    expect(s.existe('b')).toBe(false);
  });
});
