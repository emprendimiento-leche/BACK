import type { ErrorHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { ZodError } from 'zod';
import type { AppEnv } from '../env.ts';

export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: ContentfulStatusCode,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} no encontrado`, 404);

/** Recorre `cause` para encontrar el mensaje original de SQLite/D1. */
function sqliteMessage(err: unknown): string {
  const partes: string[] = [];
  for (let e = err, i = 0; e instanceof Error && i < 5; e = e.cause, i++) partes.push(e.message);
  return partes.join(' | ');
}

export function conflictFromDb(err: unknown): AppError | null {
  const msg = sqliteMessage(err);
  if (msg.includes('UNIQUE constraint failed')) {
    const campo = /UNIQUE constraint failed: (?:\w+\.)?(\w+)/.exec(msg)?.[1];
    return new AppError('CONFLICT', 'Ya existe un registro con ese valor', 409, { campo });
  }
  // lotes.cantidad_actual fuera de [0, cantidad_inicial]: se descontó más de lo que hay.
  if (msg.includes('lotes_cantidad_actual_check')) {
    return new AppError('STOCK_INSUFICIENTE', 'No hay cantidad suficiente en el lote', 409);
  }
  // Pagado fuera de [0, total] o estado de pago incoherente: otra operación cambió el pedido.
  if (msg.includes('pedidos_total_pagado') || msg.includes('pedidos_estado_pago')) {
    return new AppError(
      'CONFLICT',
      'El pedido cambió mientras se registraba el pago; reintenta',
      409,
    );
  }
  if (msg.includes('FOREIGN KEY constraint failed')) {
    return new AppError('CONFLICT', 'Referencia a un registro que no existe', 409);
  }
  return null;
}

const body = (code: string, message: string, details?: unknown) => ({
  error: { code, message, details: details ?? null },
});

export const onError: ErrorHandler<AppEnv> = (err, c) => {
  if (err instanceof AppError) {
    return c.json(body(err.code, err.message, err.details), err.status);
  }
  if (err instanceof ZodError) {
    return c.json(body('VALIDATION_ERROR', 'Datos inválidos', err.issues), 400);
  }
  const conflicto = conflictFromDb(err);
  if (conflicto) return c.json(body(conflicto.code, conflicto.message, conflicto.details), 409);
  // Sin datos personales ni detalles internos en logs ni respuesta.
  console.error('Error no controlado:', err instanceof Error ? err.name : 'desconocido');
  return c.json(body('INTERNAL_ERROR', 'Error interno del servidor'), 500);
};
