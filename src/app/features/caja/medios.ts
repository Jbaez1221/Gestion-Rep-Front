import { MedioPago } from '../../core/modelos/api.modelos';

export const NOMBRE_MEDIO: Record<MedioPago, string> = {
  EFECTIVO: 'Efectivo',
  TARJETA: 'Tarjeta',
  YAPE_PLIN: 'Yape / Plin',
  TRANSFERENCIA: 'Transferencia',
  CREDITO: 'Crédito',
  RETENCION: 'Retención IGV (3 %)',
};

/** Lo que no se cobra en el momento y queda en la cuenta por cobrar del cliente. */
export function porCobrar(medio: MedioPago): boolean {
  return medio === 'CREDITO' || medio === 'RETENCION';
}

/** Medios con que se recibe o devuelve dinero (sin el crédito). */
export const MEDIOS_DINERO: MedioPago[] = ['EFECTIVO', 'TARJETA', 'YAPE_PLIN', 'TRANSFERENCIA'];

export function centimos(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

const FORMATO_SOLES = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Monto como lo muestra el resto de la caja: S/ 2,499.90. */
export function soles(monto: number): string {
  return `S/ ${FORMATO_SOLES.format(monto)}`;
}
