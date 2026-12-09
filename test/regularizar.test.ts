import { describe, expect, it } from 'vitest';
import { planificarRegularizacion } from '../src/modules/compras/regularizar.ts';

const pend = (itemId: number, productoId: number, n: number) => ({
  itemId,
  pedidoId: itemId * 10,
  productoId,
  cantidadSinLote: n,
});
const lote = (ref: number, productoId: number, n: number, c: number, fv: string | null = null) => ({
  ref,
  productoId,
  fechaVencimiento: fv,
  cantidad: n,
  costoUnitario: c,
});

describe('planificarRegularizacion', () => {
  it('cubre primero al pendiente más antiguo y deja el saldo en el lote', () => {
    const r = planificarRegularizacion([pend(1, 1, 4), pend(2, 1, 4)], [lote(0, 1, 6, 100)]);
    expect(r.map((x) => [x.itemId, x.ref, x.cantidad])).toEqual([
      [1, 0, 4],
      [2, 0, 2],
    ]);
  });
  it('un pendiente puede repartirse entre lotes (FEFO) con el costo de cada uno', () => {
    const r = planificarRegularizacion(
      [pend(1, 1, 5)],
      [lote(0, 1, 3, 300, '2026-12-30'), lote(1, 1, 3, 200, '2026-12-10')],
    );
    expect(r.map((x) => [x.ref, x.cantidad, x.costoUnitario])).toEqual([
      [1, 3, 200],
      [0, 2, 300],
    ]);
  });
  it('ignora lotes de otro producto y lo que no alcanza queda pendiente', () => {
    const r = planificarRegularizacion([pend(1, 1, 5)], [lote(0, 2, 9, 100), lote(1, 1, 2, 100)]);
    expect(r).toEqual([
      { itemId: 1, pedidoId: 10, productoId: 1, ref: 1, cantidad: 2, costoUnitario: 100 },
    ]);
  });
  it('sin pendientes o sin lotes no hay cobertura', () => {
    expect(planificarRegularizacion([], [lote(0, 1, 5, 1)])).toEqual([]);
    expect(planificarRegularizacion([pend(1, 1, 5)], [])).toEqual([]);
  });
});
