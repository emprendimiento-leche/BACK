import { ordenFEFO } from '../pedidos/fefo.ts';

/** Item entregado con parte sin lote, ya ordenado por entrega (más antiguo primero). */
export type Pendiente = {
  itemId: number;
  pedidoId: number;
  productoId: number;
  cantidadSinLote: number;
};
/** Lote recién comprado; `ref` es la posición del item en la compra (el id real aún no existe). */
export type LoteNuevo = {
  ref: number;
  productoId: number;
  fechaVencimiento: string | null;
  cantidad: number;
  costoUnitario: number;
};
export type Cobertura = {
  itemId: number;
  pedidoId: number;
  productoId: number;
  ref: number;
  cantidad: number;
  costoUnitario: number;
};

/**
 * Cubre lo pendiente de regularizar con los lotes nuevos: respeta el orden de `pendientes`
 * (ventas más antiguas primero) y consume los lotes por FEFO dentro de cada producto.
 * No modifica la entrada.
 */
export function planificarRegularizacion(
  pendientes: readonly Pendiente[],
  lotesNuevos: readonly LoteNuevo[],
): Cobertura[] {
  const libre = new Map(lotesNuevos.map((l) => [l.ref, l.cantidad]));
  const orden = ordenFEFO(lotesNuevos.map((l) => ({ ...l, id: l.ref })));
  const cobertura: Cobertura[] = [];
  for (const p of pendientes) {
    let falta = p.cantidadSinLote;
    for (const l of orden) {
      if (falta <= 0) break;
      if (l.productoId !== p.productoId) continue;
      const n = Math.min(falta, libre.get(l.ref) ?? 0);
      if (n <= 0) continue;
      libre.set(l.ref, (libre.get(l.ref) ?? 0) - n);
      falta -= n;
      cobertura.push({
        itemId: p.itemId,
        pedidoId: p.pedidoId,
        productoId: p.productoId,
        ref: l.ref,
        cantidad: n,
        costoUnitario: l.costoUnitario,
      });
    }
  }
  return cobertura;
}
