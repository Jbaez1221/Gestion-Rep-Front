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

import { SocioListado } from '../../core/modelos/api.modelos';
import { Autocompletado } from '../../shared/ui/autocompletado';
import { SociosApi } from '../socios/socios.api';

let siguienteId = 0;

/** Busca proveedores activos por nombre o RUC y emite el elegido. */
@Component({
  selector: 'app-buscador-proveedor',
  template: `
    <div class="relative">
      <label [for]="idCampo" class="etiqueta">{{ etiqueta() }}</label>
      <input
        [id]="idCampo"
        type="search"
        role="combobox"
        class="campo"
        autocomplete="off"
        placeholder="Nombre o RUC"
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
          aria-label="Proveedores encontrados"
        >
          @for (s of ac.resultados(); track s.id; let i = $index) {
            <li
              [id]="ac.idOpcion(i)"
              role="option"
              class="cursor-pointer px-3 py-2 text-left text-sm hover:bg-superficie-3"
              [class.bg-superficie-3]="i === ac.activo()"
              [attr.aria-selected]="i === ac.activo()"
              tabindex="-1"
              (pointerdown)="$event.preventDefault()"
              (click)="ac.elegir(s)"
              (keydown.enter)="ac.elegir(s)"
            >
              <span class="font-mono">{{ s.numeroDocumento }}</span> · {{ s.nombre }}
              @if (s.condicionSunat && s.condicionSunat !== 'HABIDO') {
                <span class="insignia-alerta ml-1">{{ s.condicionSunat }}</span>
              }
            </li>
          }
        </ul>
      } @else if (ac.buscando()) {
        <p class="mt-1 text-xs text-texto-suave" role="status">Buscando…</p>
      } @else if (ac.sinResultados()) {
        <p class="mt-1 text-xs text-texto-suave" role="status">
          No hay proveedores con ese nombre o RUC.
        </p>
      }
    </div>
  `,
  host: { '(document:pointerdown)': 'tocarFuera($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BuscadorProveedor implements OnDestroy {
  private readonly api = inject(SociosApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly etiqueta = input('Proveedor');
  readonly elegido = output<SocioListado>();

  protected readonly idCampo = `buscador-proveedor-${siguienteId++}`;
  protected readonly idLista = `${this.idCampo}-lista`;
  protected readonly ac = new Autocompletado<SocioListado>({
    idLista: this.idLista,
    espera: 250,
    buscar: (texto) =>
      this.api
        .listar({ texto, rol: 'PROVEEDOR', activo: true, pagina: 0 })
        .pipe(map((pagina) => pagina.contenido.filter((s) => !s.bloqueado))),
    elegir: (s) => this.elegido.emit(s),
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
