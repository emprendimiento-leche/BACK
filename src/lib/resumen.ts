import { formatCantidad, type Unidad } from '../contract/index.ts';

/** JSON `[{ n, u, c }]` de líneas de pedido → "2 u Queso · 1.5 L Yogurt". */
export function resumenDeItems(itemsJson: string): { count: number; resumen: string } {
  const lineas = JSON.parse(itemsJson) as { n: string; u: Unidad; c: number }[];
  return {
    count: lineas.length,
    resumen: lineas.map((l) => `${formatCantidad(l.c, l.u)} ${l.n}`).join(' · '),
  };
}
