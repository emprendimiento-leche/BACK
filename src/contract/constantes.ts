// Se re-declaran aquí (y no se importan de @leche/db) para que el contrato
// no arrastre Drizzle al navegador. Una prueba verifica que coinciden.
export const ROLES = ['admin', 'ventas', 'bodega'] as const;
export const UNIDADES = ['unidad', 'litro', 'kg', 'caja'] as const;
export type Rol = (typeof ROLES)[number];
export type Unidad = (typeof UNIDADES)[number];
