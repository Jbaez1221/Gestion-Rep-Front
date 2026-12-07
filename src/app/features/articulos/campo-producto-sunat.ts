import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  forwardRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { firstValueFrom } from 'rxjs';

import { aProblema } from '../../core/http/problema';
import { ProductoSunat } from '../../core/modelos/api.modelos';
import { ArticulosApi } from './articulos.api';

/**
 * Campo del código de producto SUNAT (catálogo 25): se escribe el código o palabras de la descripción
 * ("filtro aceite") y se elige de la lista. El valor del formulario es el texto del campo, así que el
 * validador de 8 dígitos sigue aplicando; con un código completo muestra a qué producto corresponde.
 */
@Component({
  selector: 'app-campo-producto-sunat',
  template: `
    <div class="relative">
      <input
        [id]="idCampo()"
        type="text"
        role="combobox"
        class="campo font-mono"
        autocomplete="off"
        placeholder="Código o palabras: filtro aceite"
        aria-autocomplete="list"
        [attr.aria-controls]="idLista()"
        [attr.aria-expanded]="resultados().length > 0"
        [attr.aria-activedescendant]="activo() < 0 ? null : idLista() + '-' + activo()"
        [value]="texto()"
        [disabled]="deshabilitado()"
        (input)="escribir($event)"
        (blur)="alSalir()"
        (keydown.arrowdown)="$event.preventDefault(); mover(1)"
        (keydown.arrowup)="$event.preventDefault(); mover(-1)"
        (keydown.enter)="confirmar($event)"
        (keydown.escape)="cerrar()"
      />
      @if (resultados().length > 0) {
        <ul
          [id]="idLista()"
          role="listbox"
          class="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-md border border-borde bg-superficie shadow-lg"
          aria-label="Códigos del catálogo 25"
        >
          @for (p of resultados(); track p.codigo; let i = $index) {
            <li
              [id]="idLista() + '-' + i"
              role="option"
              class="cursor-pointer px-3 py-2 text-sm hover:bg-superficie-3"
              [class.bg-superficie-3]="i === activo()"
              [attr.aria-selected]="i === activo()"
              tabindex="-1"
              (pointerdown)="$event.preventDefault()"
              (click)="elegir(p)"
              (keydown.enter)="elegir(p)"
            >
              <span class="font-mono">{{ p.codigo }}</span> · {{ p.descripcion }}
              <span class="block text-xs text-texto-suave">{{ p.familia }} › {{ p.clase }}</span>
            </li>
          }
        </ul>
      } @else if (buscando()) {
        <p class="mt-1 text-xs text-texto-suave" role="status">Buscando…</p>
      } @else if (sinResultados()) {
        <p class="mt-1 text-xs text-texto-suave" role="status">
          Sin coincidencias en el catálogo 25.
        </p>
      }
      @if (producto(); as p) {
        <p class="mt-1 text-xs text-texto-suave">{{ p.descripcion }} · {{ p.familia }}</p>
      } @else if (noExiste()) {
        <p class="error-campo" role="alert">Ese código no está en el catálogo 25 de SUNAT.</p>
      }
      @if (error()) {
        <p class="error-campo" role="alert">{{ error() }}</p>
      }
    </div>
  `,
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => CampoProductoSunat),
      multi: true,
    },
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CampoProductoSunat implements ControlValueAccessor, OnDestroy {
  private readonly api = inject(ArticulosApi);

  /** Id del input, para el label del formulario. */
  readonly idCampo = input.required<string>();

  protected readonly idLista = computed(() => `${this.idCampo()}-lista`);
  protected readonly texto = signal('');
  protected readonly resultados = signal<ProductoSunat[]>([]);
  protected readonly activo = signal(-1);
  protected readonly buscando = signal(false);
  protected readonly sinResultados = signal(false);
  protected readonly producto = signal<ProductoSunat | null>(null);
  protected readonly noExiste = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly deshabilitado = signal(false);

  private alCambiar: (valor: string) => void = () => undefined;
  private alTocar: () => void = () => undefined;
  private espera: ReturnType<typeof setTimeout> | undefined;
  /** Descarta respuestas de búsquedas que ya no corresponden al texto escrito. */
  private consulta = 0;

  writeValue(valor: string | null): void {
    this.texto.set(valor ?? '');
    this.cerrar();
    void this.describir(valor ?? '');
  }

  registerOnChange(fn: (valor: string) => void): void {
    this.alCambiar = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.alTocar = fn;
  }

  setDisabledState(deshabilitado: boolean): void {
    this.deshabilitado.set(deshabilitado);
  }

  protected escribir(evento: Event): void {
    const valor = (evento.target as HTMLInputElement).value;
    this.texto.set(valor);
    this.alCambiar(valor.trim());
    clearTimeout(this.espera);
    void this.describir(valor.trim());
    if (valor.trim().length < 2 || /^\d{8}$/.test(valor.trim())) {
      this.cerrar();
      return;
    }
    this.espera = setTimeout(() => void this.buscar(valor.trim()), 300);
  }

  async buscar(valor: string): Promise<void> {
    const consulta = ++this.consulta;
    this.buscando.set(true);
    this.error.set(null);
    try {
      const lista = await firstValueFrom(this.api.productosSunat(valor));
      if (consulta !== this.consulta) return;
      this.resultados.set(lista);
      this.activo.set(lista.length > 0 ? 0 : -1);
      this.sinResultados.set(lista.length === 0);
    } catch (e) {
      if (consulta === this.consulta) this.error.set(aProblema(e).title);
    } finally {
      if (consulta === this.consulta) this.buscando.set(false);
    }
  }

  protected mover(paso: number): void {
    const total = this.resultados().length;
    if (total > 0) this.activo.set((this.activo() + paso + total) % total);
  }

  protected confirmar(evento: Event): void {
    const p = this.resultados()[this.activo()];
    if (p) {
      evento.preventDefault();
      this.elegir(p);
    }
  }

  protected elegir(p: ProductoSunat): void {
    this.texto.set(p.codigo);
    this.alCambiar(p.codigo);
    this.alTocar();
    this.producto.set(p);
    this.noExiste.set(false);
    this.cerrar();
  }

  protected alSalir(): void {
    this.alTocar();
    this.cerrar();
  }

  protected cerrar(): void {
    this.consulta++;
    clearTimeout(this.espera);
    this.resultados.set([]);
    this.activo.set(-1);
    this.buscando.set(false);
    this.sinResultados.set(false);
  }

  private async describir(codigo: string): Promise<void> {
    if (this.producto()?.codigo === codigo) return;
    this.producto.set(null);
    this.noExiste.set(false);
    if (!/^\d{8}$/.test(codigo)) return;
    try {
      const p = await firstValueFrom(this.api.productoSunat(codigo));
      if (this.texto().trim() === codigo) this.producto.set(p);
    } catch (e) {
      if (this.texto().trim() === codigo && aProblema(e).status === 404) this.noExiste.set(true);
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.espera);
    this.consulta++;
  }
}
