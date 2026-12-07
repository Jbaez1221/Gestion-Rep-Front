import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { BarraActividad } from './shared/ui/barra-actividad';
import { Notificaciones } from './shared/ui/notificaciones';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, BarraActividad, Notificaciones],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {}
