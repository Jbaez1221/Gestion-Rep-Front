import { TestBed } from '@angular/core/testing';

import { sesionFalsa } from '../../testing/sesion-falsa';
import { Ayuda } from './ayuda';
import { MANUALES } from './manuales';

async function crear(permisos: string[]) {
  TestBed.configureTestingModule({ providers: [sesionFalsa(permisos).proveedor] });
  const fixture = TestBed.createComponent(Ayuda);
  const html = fixture.nativeElement as HTMLElement;
  const estable = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await estable();
  return { html, estable };
}

describe('Ayuda', () => {
  it('abre primero el manual del rol del usuario y deja ver los demás', async () => {
    const { html, estable } = await crear(['caja:operar']);
    expect(html.querySelector('h2')?.textContent).toContain('Cajero');
    expect(html.querySelector('nav button')?.textContent).toContain('Su rol');
    [...html.querySelectorAll<HTMLButtonElement>('nav button')]
      .find((b) => b.textContent?.includes('Contador'))
      ?.click();
    await estable();
    expect(html.querySelector('h2')?.textContent).toContain('Contador');
    expect(html.textContent).toContain('SIRE');
  });

  it('al gerente, que tiene todo salvo la seguridad, le abre el manual de supervisor', async () => {
    const modulos = [...new Set(MANUALES.flatMap((m) => m.permisos))].filter(
      (p) => !p.startsWith('usuarios') && !p.startsWith('roles'),
    );
    const { html } = await crear(modulos);
    expect(html.querySelector('h2')?.textContent).toContain('Supervisor');
  });

  it('sin permisos muestra el primer manual', async () => {
    const { html } = await crear([]);
    expect(html.querySelector('h2')?.textContent).toContain(MANUALES[0].titulo);
    expect(html.textContent).not.toContain('Su rol');
  });

  it('cada manual tiene secciones con pasos', () => {
    for (const m of MANUALES) {
      expect(m.permisos.length).toBeGreaterThan(0);
      expect(m.secciones.every((s) => s.pasos.length > 0)).toBe(true);
    }
  });
});
