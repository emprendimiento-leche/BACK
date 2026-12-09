export type LoteFEFO = {
  id: number;
  fechaVencimiento: string | null;
  cantidadActual: number;
  costoUnitario: number;
};

export type Asignacion = { loteId: number; cantidad: number; costoUnitario: number };

/** Orden FEFO: vencimiento ascendente (sin fecha al final) y luego id. */
export function ordenFEFO<T extends { id: number; fechaVencimiento: string | null }>(
  lotes: readonly T[],
): T[] {
  return [...lotes].sort((a, b) => {
    if (a.fechaVencimiento !== b.fechaVencimiento) {
      if (a.fechaVencimiento === null) return 1;
      if (b.fechaVencimiento === null) return -1;
      return a.fechaVencimiento < b.fechaVencimiento ? -1 : 1;
    }
    return a.id - b.id;
  });
}

/**
 * Asignación FEFO (primero en vencer, primero en salir) de `cantidad` sobre los lotes dados:
 * toma de cada lote lo que pueda. No modifica la entrada. `sinLote` > 0 es lo que no alcanzó
 * (queda por regularizar; la venta nunca se bloquea por stock).
 * El llamador es responsable de pasar solo lotes no vencidos.
 */
export function asignarFEFO(
  lotes: readonly LoteFEFO[],
  cantidad: number,
): { asignaciones: Asignacion[]; sinLote: number } {
  const asignaciones: Asignacion[] = [];
  let falta = cantidad;
  for (const l of ordenFEFO(lotes)) {
    if (falta <= 0) break;
    if (l.cantidadActual <= 0) continue;
    const n = Math.min(falta, l.cantidadActual);
    asignaciones.push({ loteId: l.id, cantidad: n, costoUnitario: l.costoUnitario });
    falta -= n;
  }
  return { asignaciones, sinLote: Math.max(falta, 0) };
}

export type ItemASalir = { id: number; productoId: number; cantidad: number };
export type SalidaItem = {
  itemId: number;
  productoId: number;
  asignaciones: Asignacion[];
  sinLote: number;
};

/**
 * FEFO para varios items: cada item descuenta de una copia en memoria lo ya asignado a los
 * anteriores (dos items del mismo producto no pueden tomar el mismo stock dos veces).
 */
export function planificarFEFO(
  items: readonly ItemASalir[],
  lotes: readonly (LoteFEFO & { productoId: number })[],
): SalidaItem[] {
  const restante = new Map(lotes.map((l) => [l.id, l.cantidadActual]));
  return items.map((item) => {
    const delProducto = lotes
      .filter((l) => l.productoId === item.productoId)
      .map((l) => ({ ...l, cantidadActual: restante.get(l.id) ?? 0 }));
    const { asignaciones, sinLote } = asignarFEFO(delProducto, item.cantidad);
    for (const a of asignaciones)
      restante.set(a.loteId, (restante.get(a.loteId) ?? 0) - a.cantidad);
    return { itemId: item.id, productoId: item.productoId, asignaciones, sinLote };
  });
}
