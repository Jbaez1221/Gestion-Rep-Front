import { inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { PERMISOS } from '../../core/auth/permisos';
import { SesionService } from '../../core/auth/sesion.service';
import { SucursalesApi } from '../sucursales/sucursales.api';

export interface OpcionSede {
  readonly id: string;
  readonly codigo: string;
  readonly nombre: string;
}

/**
 * Sedes para elegir: todas las activas si el usuario puede ver sucursales; si no, las suyas. Se
 * llama en el contexto de inyección del componente.
 */
export function cargadorDeSedes(): () => Promise<OpcionSede[]> {
  const sesion = inject(SesionService);
  const api = inject(SucursalesApi);
  return async () => {
    if (sesion.tiene(PERMISOS.sucursalesLeer)) {
      const pagina = await firstValueFrom(api.listar({ activa: true, tamanio: 100 }));
      return pagina.contenido.map((s) => ({ id: s.id, codigo: s.codigo, nombre: s.nombre }));
    }
    return sesion.sucursales().map((s) => ({ id: s.id, codigo: s.codigo, nombre: s.nombre }));
  };
}
