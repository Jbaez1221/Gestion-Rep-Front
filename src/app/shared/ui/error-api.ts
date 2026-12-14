import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
} from '@angular/core';

import { ErrorCampo, Problema } from '../../core/http/problema';

let siguienteId = 0;

/**
 * Muestra un error de la API con su código de petición, para que el usuario pueda reportarlo. Si trae
 * errores por campo, además pone cada mensaje debajo de su campo en el formulario de la pantalla.
 */
@Component({
  selector: 'app-error-api',
  template: `
    @if (problema(); as p) {
      <div role="alert" [class]="p.status === 202 ? 'aviso-caja' : 'peligro-caja'">
        <p class="font-semibold">{{ p.title }}</p>
        @if (p.detail) {
          <p class="mt-1">{{ p.detail }}</p>
        }
        @if (p.errores?.length) {
          <ul class="mt-1 list-disc pl-5">
            @for (e of p.errores; track $index) {
              <li>
                @if (e.campo) {
                  <span class="font-medium">{{ etiqueta(e.campo) }}:</span>
                }
                {{ e.mensaje }}
              </li>
            }
          </ul>
        }
        @if (p.requestId) {
          <p class="mt-1 text-xs text-peligro-texto">Código para soporte: {{ p.requestId }}</p>
        }
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ErrorApi {
  readonly problema = input<Problema | null>(null);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private limpiezas: (() => void)[] = [];

  constructor() {
    afterRenderEffect(() => this.marcarCampos(this.problema()?.errores ?? []));
    inject(DestroyRef).onDestroy(() => this.limpiar());
  }

  /** "lineas[0].precioUnitario" → "Línea 1 › precio unitario". */
  protected etiqueta(campo: string): string {
    return campo
      .split('.')
      .map((parte) => {
        const coincidencia = /^([^[]+)\[(\d+)]$/.exec(parte);
        const indice = coincidencia?.[2];
        const texto = (coincidencia?.[1] ?? parte)
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .toLowerCase()
          .replace(/^lineas$/, 'línea');
        return indice === undefined ? texto : `${texto} ${Number(indice) + 1}`;
      })
      .join(' › ')
      .replace(/^./, (c) => c.toUpperCase());
  }

  private marcarCampos(errores: readonly ErrorCampo[]): void {
    this.limpiar();
    const formulario = formularioCercano(this.host.nativeElement);
    if (!formulario) return;
    for (const error of errores) {
      const campo = campoDelError(formulario, error.campo);
      if (campo) this.limpiezas.push(marcar(campo, error.mensaje));
    }
  }

  private limpiar(): void {
    this.limpiezas.forEach((quitar) => quitar());
    this.limpiezas = [];
  }
}

/** El formulario que contiene al aviso o, si el aviso va fuera, el primero de la misma pantalla. */
function formularioCercano(aviso: HTMLElement): HTMLFormElement | null {
  const propio = aviso.closest('form');
  if (propio) return propio;
  for (let nodo = aviso.parentElement; nodo; nodo = nodo.parentElement) {
    const formulario = nodo.querySelector('form');
    if (formulario) return formulario;
  }
  return null;
}

/**
 * Ubica el campo por el último tramo de la ruta del backend ("datos.nombre" → nombre); en una lista
 * ("lineas[1].cantidad"), el de esa posición.
 */
export function campoDelError(formulario: HTMLElement, ruta: string): HTMLElement | null {
  const tramos = ruta.split('.').filter(Boolean);
  const nombre = tramos.at(-1)?.replace(/\[\d+]$/, '');
  if (!nombre || !/^[A-Za-z][\w-]*$/.test(nombre)) return null;
  const indice = [...tramos]
    .reverse()
    .map((t) => /\[(\d+)]$/.exec(t)?.[1])
    .find((i) => i !== undefined);
  const candidatos = formulario.querySelectorAll<HTMLElement>(
    `[formcontrolname="${nombre}"], [name="${nombre}"]`,
  );
  return candidatos.item(indice === undefined ? 0 : Number(indice)) ?? candidatos.item(0);
}

/** Pone el mensaje debajo del campo y lo quita cuando el usuario lo corrige. */
function marcar(campo: HTMLElement, mensaje: string): () => void {
  const aviso = document.createElement('p');
  aviso.id = `error-servidor-${siguienteId++}`;
  aviso.className = 'error-campo';
  aviso.textContent = mensaje;
  const ancla = campo.closest('label') ?? campo;
  ancla.insertAdjacentElement('afterend', aviso);
  const descritoAntes = campo.getAttribute('aria-describedby');
  campo.setAttribute('aria-invalid', 'true');
  campo.setAttribute('aria-describedby', [descritoAntes, aviso.id].filter(Boolean).join(' '));
  let activo = true;
  const quitar = (): void => {
    if (!activo) return;
    activo = false;
    aviso.remove();
    campo.removeAttribute('aria-invalid');
    if (descritoAntes) campo.setAttribute('aria-describedby', descritoAntes);
    else campo.removeAttribute('aria-describedby');
    campo.removeEventListener('input', quitar);
    campo.removeEventListener('change', quitar);
  };
  campo.addEventListener('input', quitar);
  campo.addEventListener('change', quitar);
  return quitar;
}
