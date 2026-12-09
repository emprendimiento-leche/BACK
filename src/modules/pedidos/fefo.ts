export type LoteFEFO = {
  id: number;
  fechaVencimiento: string | null;
  cantidadActual: number;
  costoUnitario: number;
};

export type Asignacion = { loteId: number; cantidad: number; costoUnitario: number };

/**
 * Asignación FEFO (primero en vencer, primero en salir) de `cantidad` sobre los lotes dados:
 * ordena por vencimiento ascendente (sin fecha al final) y luego por id, y toma de cada lote
 * lo que pueda. No modifica la entrada. `faltante` > 0 si el stock no alcanza.
 * El llamador es responsable de pasar solo lotes no vencidos.
 */
export function asignarFEFO(
  lotes: readonly LoteFEFO[],
  cantidad: number,
): { asignaciones: Asignacion[]; faltante: number } {
  const orden = [...lotes].sort((a, b) => {
    if (a.fechaVencimiento !== b.fechaVencimiento) {
      if (a.fechaVencimiento === null) return 1;
      if (b.fechaVencimiento === null) return -1;
      return a.fechaVencimiento < b.fechaVencimiento ? -1 : 1;
    }
    return a.id - b.id;
  });
  const asignaciones: Asignacion[] = [];
  let falta = cantidad;
  for (const l of orden) {
    if (falta <= 0) break;
    if (l.cantidadActual <= 0) continue;
    const n = Math.min(falta, l.cantidadActual);
    asignaciones.push({ loteId: l.id, cantidad: n, costoUnitario: l.costoUnitario });
    falta -= n;
  }
  return { asignaciones, faltante: Math.max(falta, 0) };
}
