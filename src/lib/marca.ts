/** Marca única por operación: ms + 3 dígitos aleatorios (evita colisiones en el mismo ms). */
export function marcaUnica(): string {
  const r = crypto.getRandomValues(new Uint16Array(1))[0] ?? 0;
  return `${new Date().toISOString().slice(0, -1)}${String(r % 1000).padStart(3, '0')}Z`;
}
