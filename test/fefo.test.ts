import { describe, expect, it } from 'vitest';
import { asignarFEFO, type LoteFEFO, planificarFEFO } from '../src/modules/pedidos/fefo.ts';

const l = (id: number, fv: string | null, n: number, c = 100): LoteFEFO => ({
  id,
  fechaVencimiento: fv,
  cantidadActual: n,
  costoUnitario: c,
});

describe('asignarFEFO', () => {
  it('toma primero el lote que vence antes', () => {
    const r = asignarFEFO([l(1, '2026-12-30', 10), l(2, '2026-12-10', 10)], 4);
    expect(r).toEqual({
      asignaciones: [{ loteId: 2, cantidad: 4, costoUnitario: 100 }],
      sinLote: 0,
    });
  });
  it('reparte entre lotes cuando uno no alcanza', () => {
    const r = asignarFEFO([l(1, '2026-12-30', 10, 300), l(2, '2026-12-10', 6, 200)], 9);
    expect(r.asignaciones).toEqual([
      { loteId: 2, cantidad: 6, costoUnitario: 200 },
      { loteId: 1, cantidad: 3, costoUnitario: 300 },
    ]);
    expect(r.sinLote).toBe(0);
  });
  it('los lotes sin vencimiento van al final y el empate se resuelve por id', () => {
    const r = asignarFEFO([l(5, null, 5), l(4, '2026-12-10', 2), l(3, '2026-12-10', 2)], 6);
    expect(r.asignaciones.map((a) => [a.loteId, a.cantidad])).toEqual([
      [3, 2],
      [4, 2],
      [5, 2],
    ]);
  });
  it('informa lo que queda sin lote y omite lotes vacíos', () => {
    const r = asignarFEFO([l(1, '2026-12-10', 0), l(2, '2026-12-11', 3)], 5);
    expect(r.asignaciones).toEqual([{ loteId: 2, cantidad: 3, costoUnitario: 100 }]);
    expect(r.sinLote).toBe(2);
  });
  it('no muta la entrada', () => {
    const e = [l(2, '2026-12-30', 1), l(1, '2026-12-10', 1)];
    asignarFEFO(e, 1);
    expect(e.map((x) => x.id)).toEqual([2, 1]);
  });
});

describe('planificarFEFO', () => {
  const lp = (id: number, productoId: number, fv: string | null, n: number) => ({
    ...l(id, fv, n),
    productoId,
  });
  it('dos items del mismo producto no toman el mismo stock y el resto queda sin lote', () => {
    const r = planificarFEFO(
      [
        { id: 10, productoId: 1, cantidad: 4 },
        { id: 11, productoId: 1, cantidad: 4 },
        { id: 12, productoId: 2, cantidad: 3 },
      ],
      [lp(1, 1, '2026-12-10', 6)],
    );
    expect(r.map((x) => [x.itemId, x.asignaciones.map((a) => a.cantidad), x.sinLote])).toEqual([
      [10, [4], 0],
      [11, [2], 2],
      [12, [], 3],
    ]);
  });
});
