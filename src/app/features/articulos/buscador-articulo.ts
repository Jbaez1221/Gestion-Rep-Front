import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  inject,
  input,
  output,
} from '@angular/core';
import { map } from 'rxjs';

import { aProblema } from '../../core/http/problema';
import { ArticuloListado } from '../../core/modelos/api.modelos';
import { Autocompletado } from '../../shared/ui/autocompletado';
import { ArticulosApi } from './articulos.api';

let siguienteId = 0;

/**
 * Busca artículos por código, descripción, número de parte o código de barras y emite el elegido.
 * Lo usan las equivalencias, los movimientos de inventario, el kardex y los conteos.
 */
@Component({
  selector: 'app-buscador-articulo',
  template: `
    <div class="relative">
      <label [for]="idCampo" [class]="etiquetaVisible() ? 'etiqueta' : 'sr-only'">{{
        etiqueta()
      }}</label>
      <input
        [id]="idCampo"
        type="search"
        role="combobox"
        class="campo"
        autocomplete="off"
        placeholder="Código, descripción, N.° de parte o código de barras"
        aria-autocomplete="list"
        [value]="ac.texto()"
        [attr.aria-controls]="idLista"
        [attr.aria-expanded]="ac.resultados().length > 0"
        [attr.aria-activedescendant]="ac.idActivo()"
        (input)="ac.escribir(valorDe($event))"
        (keydown)="ac.teclear($event)"
      />
      @if (ac.resultados().length > 0) {
        <ul
          [id]="idLista"
          role="listbox"
          class="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-md border border-borde bg-superficie shadow-lg"
          [attr.aria-label]="'Resultados de ' + etiqueta()"
        >
          @for (a of ac.resultados(); track a.id; let i = $index) {
            <li
              [id]="ac.idOpcion(i)"
              role="option"
              class="cursor-pointer px-3 py-2 text-left text-sm hover:bg-superficie-3"
              [class.bg-superficie-3]="i === ac.activo()"
              [attr.aria-selected]="i === ac.activo()"
              tabindex="-1"
              (pointerdown)="$event.preventDefault()"
              (click)="ac.elegir(a)"
              (keydown.enter)="ac.elegir(a)"
            >
              <span class="font-mono">{{ a.codigo }}</span> · {{ a.descripcion }}
              <span class="block text-xs text-texto-suave">
                {{ a.numeroParte ?? 'sin N.° de parte' }} · {{ a.marca ?? 'sin marca' }} ·
                {{ a.unidad }}
              </span>
            </li>
          }
        </ul>
      } @else if (ac.buscando()) {
        <p class="mt-1 text-xs text-texto-suave" role="status">Buscando…</p>
      } @else if (ac.sinResultados()) {
        <p class="mt-1 text-xs text-texto-suave" role="status">Sin coincidencias.</p>
      }
      @if (ac.error()) {
        <p class="error-campo" role="alert">{{ ac.error() }}</p>
      }
    </div>
  `,
  host: { '(document:pointerdown)': 'tocarFuera($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuscadorArticulo implements OnDestroy {
  private readonly api = inject(ArticulosApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly etiqueta = input('Buscar artículo');
  readonly etiquetaVisible = input(true);
  /** Solo los que llevan stock (para inventario). */
  readonly soloInventariables = input(false);
  /** Ids que no deben ofrecerse (ya elegidos, o el propio artículo). */
  readonly excluir = input<string[]>([]);
  readonly elegido = output<ArticuloListado>();

  protected readonly idCampo = `buscador-articulo-${siguienteId++}`;
  protected readonly idLista = `${this.idCampo}-lista`;
  protected readonly ac = new Autocompletado<ArticuloListado>({
    idLista: this.idLista,
    buscar: (texto) =>
      this.api.listar({ texto, activo: true, tamanio: 10 }).pipe(
        map((pagina) => {
          const excluidos = new Set(this.excluir());
          return pagina.contenido.filter(
            (a) =>
              !excluidos.has(a.id) && (!this.soloInventariables() || a.tipo === 'INVENTARIABLE'),
          );
        }),
      ),
    elegir: (a) => this.elegido.emit(a),
    mensajeError: (e) => aProblema(e).title,
  });

  protected valorDe(evento: Event): string {
    return (evento.target as HTMLInputElement).value;
  }

  protected tocarFuera(evento: Event): void {
    if (!this.host.nativeElement.contains(evento.target as Node)) this.ac.cerrar();
  }

  ngOnDestroy(): void {
    this.ac.destruir();
  }
}
