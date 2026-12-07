import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';

import { Problema, aProblema } from '../../core/http/problema';
import { FilaCarga, ResultadoCarga } from '../../core/modelos/api.modelos';
import { NotificacionesService } from '../../core/ui/notificaciones.service';
import { ErrorApi } from './error-api';

const TAMANIO_MAXIMO = 5 * 1024 * 1024;
let instancias = 0;

/**
 * Carga desde una plantilla Excel en dos pasos: Validar (no guarda) e Importar (todo o nada). Los
 * campos propios de cada carga (p. ej. la fecha) se proyectan dentro del formulario.
 */
@Component({
  selector: 'app-carga-excel',
  imports: [ErrorApi],
  host: { class: 'block space-y-4' },
  template: `
    <section class="tarjeta space-y-3">
      <h2 class="font-semibold">{{ titulo() }}</h2>
      <ol class="list-decimal space-y-1 pl-5 text-sm text-texto-2">
        <li>
          Descargue la
          <a [href]="urlPlantilla()" class="text-texto-acento underline" download>plantilla Excel</a
          >: trae las instrucciones de cada columna.
        </li>
        @for (i of indicaciones(); track i) {
          <li>{{ i }}</li>
        }
        <li>
          Súbala y use <strong>Validar</strong>: verá el resultado de cada fila sin guardar nada.
        </li>
        <li>
          Si no hay errores, use <strong>Importar</strong>. Si una fila falla, no se guarda ninguna.
        </li>
      </ol>
      <div class="flex flex-wrap items-end gap-3">
        <div>
          <label [for]="idArchivo" class="etiqueta">Archivo (.xlsx, hasta 5 MB)</label>
          <input
            [id]="idArchivo"
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            class="block text-sm"
            (change)="elegir($event)"
          />
        </div>
        <ng-content />
      </div>
      <div class="flex gap-2">
        <button
          type="button"
          class="btn-secundario"
          [disabled]="!archivo() || ocupado()"
          (click)="procesar(false)"
        >
          {{ ocupado() ? 'Procesando…' : 'Validar' }}
        </button>
        <button
          type="button"
          class="btn-primario"
          [disabled]="!archivo() || ocupado() || !validadoSinErrores()"
          (click)="procesar(true)"
        >
          Importar
        </button>
      </div>
      @if (!validadoSinErrores() && archivo()) {
        <p class="text-xs text-texto-suave">
          Valide el archivo sin errores para habilitar Importar.
        </p>
      }
    </section>

    <app-error-api [problema]="error()" />

    @if (resultado(); as r) {
      <section class="space-y-2" aria-labelledby="titulo-resultado">
        <h2 id="titulo-resultado" class="font-semibold" role="status">
          @if (r.aplicado) {
            Importación aplicada: {{ r.correctas }} fila(s) guardadas.
          } @else if (r.errores > 0) {
            {{ r.errores }} fila(s) con errores de {{ r.filas }}: no se guardó nada.
          } @else {
            Validación correcta: {{ r.correctas }} fila(s) listas. Aún no se guardó.
          }
        </h2>
        <div class="tarjeta tabla-contenedor p-0 sm:p-0">
          <table class="tabla">
            <thead>
              <tr>
                <th scope="col" class="text-right">Fila</th>
                <th scope="col">{{ etiquetaClave() }}</th>
                <th scope="col">{{ etiquetaDescripcion() }}</th>
                <th scope="col">Resultado</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-borde">
              @for (f of filas(); track f.fila) {
                <tr [class.bg-peligro-suave]="f.error">
                  <td class="text-right">{{ f.fila }}</td>
                  <td class="font-mono">{{ f.clave }}</td>
                  <td>{{ f.descripcion }}</td>
                  <td>
                    <span [class]="f.error ? 'insignia-alerta' : 'insignia-ok'">{{
                      f.error ? 'Error' : 'Correcta'
                    }}</span>
                    @for (m of f.mensajes; track m) {
                      <span class="block text-xs" [class.text-peligro-texto]="f.error">{{
                        m
                      }}</span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </section>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CargaExcel {
  private readonly avisos = inject(NotificacionesService);
  /** Único por instancia: una página puede tener varias cargas. */
  protected readonly idArchivo = `carga-archivo-${++instancias}`;
  readonly titulo = input.required<string>();
  readonly urlPlantilla = input.required<string>();
  readonly indicaciones = input<string[]>([]);
  readonly etiquetaClave = input('Clave');
  readonly etiquetaDescripcion = input('Descripción');
  /** Sube el archivo; con aplicar=false solo valida. */
  readonly enviar =
    input.required<(archivo: File, aplicar: boolean) => Observable<ResultadoCarga>>();
  readonly aplicada = output<ResultadoCarga>();

  protected readonly archivo = signal<File | null>(null);
  protected readonly resultado = signal<ResultadoCarga | null>(null);
  protected readonly error = signal<Problema | null>(null);
  protected readonly ocupado = signal(false);
  /** Errores primero. */
  protected readonly filas = computed<FilaCarga[]>(() =>
    [...(this.resultado()?.detalle ?? [])].sort(
      (a, b) => Number(b.error) - Number(a.error) || a.fila - b.fila,
    ),
  );
  protected readonly validadoSinErrores = computed(() => {
    const r = this.resultado();
    return r !== null && !r.aplicado && r.errores === 0;
  });

  /** Lo que cambie fuera (p. ej. la fecha) obliga a validar de nuevo. */
  reiniciar(): void {
    this.resultado.set(null);
  }

  protected elegir(evento: Event): void {
    const archivo = (evento.target as HTMLInputElement).files?.[0] ?? null;
    this.resultado.set(null);
    this.error.set(null);
    if (archivo && archivo.size > TAMANIO_MAXIMO) {
      this.error.set({ status: 400, title: 'Archivo muy grande', detail: 'El máximo es 5 MB.' });
      this.archivo.set(null);
      return;
    }
    this.archivo.set(archivo);
  }

  async procesar(aplicar: boolean): Promise<void> {
    const archivo = this.archivo();
    if (!archivo || this.ocupado()) {
      return;
    }
    this.ocupado.set(true);
    try {
      this.error.set(null);
      const r = await firstValueFrom(this.enviar()(archivo, aplicar));
      this.resultado.set(r);
      if (r.aplicado) {
        this.avisos.exito(`Se importaron ${r.correctas} fila(s).`);
        this.archivo.set(null);
        this.aplicada.emit(r);
      }
    } catch (e) {
      this.error.set(aProblema(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
