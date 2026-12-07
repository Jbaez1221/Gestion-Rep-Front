import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { SocioListado } from '../../core/modelos/api.modelos';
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
        class="campo"
        autocomplete="off"
        placeholder="Nombre o RUC"
        [value]="texto()"
        (input)="escribir($event)"
        (keydown.escape)="cerrar()"
        (keydown.enter)="$event.preventDefault(); elegirPrimero()"
      />
      @if (resultados().length > 0) {
        <ul
          class="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-md border border-borde bg-superficie shadow-lg"
          aria-label="Proveedores encontrados"
        >
          @for (s of resultados(); track s.id) {
            <li>
              <button
                type="button"
                class="block w-full px-3 py-2 text-left text-sm hover:bg-superficie-3"
                (click)="elegir(s)"
              >
                <span class="font-mono">{{ s.numeroDocumento }}</span> · {{ s.nombre }}
                @if (s.condicionSunat && s.condicionSunat !== 'HABIDO') {
                  <span class="insignia-alerta ml-1">{{ s.condicionSunat }}</span>
                }
              </button>
            </li>
          }
        </ul>
      }
      @if (buscando() && resultados().length === 0) {
        <p class="mt-1 text-xs text-texto-suave" role="status">Buscando…</p>
      } @else if (sinResultados()) {
        <p class="mt-1 text-xs text-texto-suave">No hay proveedores con ese nombre o RUC.</p>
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
  protected readonly texto = signal('');
  protected readonly resultados = signal<SocioListado[]>([]);
  protected readonly sinResultados = signal(false);
  protected readonly buscando = signal(false);
  private espera: ReturnType<typeof setTimeout> | undefined;

  protected escribir(evento: Event): void {
    const texto = (evento.target as HTMLInputElement).value;
    this.texto.set(texto);
    clearTimeout(this.espera);
    if (texto.trim().length < 2) {
      this.cerrar();
      return;
    }
    this.espera = setTimeout(() => void this.buscar(texto), 250);
  }

  private async buscar(texto: string): Promise<void> {
    this.buscando.set(true);
    try {
      const pagina = await firstValueFrom(
        this.api.listar({ texto, rol: 'PROVEEDOR', activo: true, pagina: 0 }),
      );
      this.resultados.set(pagina.contenido.filter((s) => !s.bloqueado));
      this.sinResultados.set(this.resultados().length === 0);
    } catch {
      this.resultados.set([]);
    } finally {
      this.buscando.set(false);
    }
  }

  protected elegirPrimero(): void {
    const primero = this.resultados()[0];
    if (primero) this.elegir(primero);
  }

  protected elegir(s: SocioListado): void {
    this.elegido.emit(s);
    this.texto.set('');
    this.cerrar();
  }

  protected cerrar(): void {
    this.resultados.set([]);
    this.sinResultados.set(false);
  }

  protected tocarFuera(evento: Event): void {
    if (!this.host.nativeElement.contains(evento.target as Node)) this.cerrar();
  }

  ngOnDestroy(): void {
    clearTimeout(this.espera);
  }
}
