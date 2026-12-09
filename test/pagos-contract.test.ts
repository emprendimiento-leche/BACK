import {
  ESTADOS_PAGO as DB_ESTADOS_PAGO,
  METODOS_PAGO as DB_METODOS,
  TIPOS_PAGO as DB_TIPOS,
} from '@leche/db';
import { describe, expect, it } from 'vitest';
import {
  ESTADOS_PAGO,
  estadoPago,
  METODO_PAGO_LABEL,
  METODOS_PAGO,
  pagoAnular,
  pagoCreate,
  pedidosQuery,
  saldo,
  TIPOS_PAGO,
  ventaMostradorCreate,
  vuelto,
} from '../src/contract/index.ts';

describe('contract de pagos', () => {
  it('constantes alineadas con @leche/db', () => {
    expect([...TIPOS_PAGO]).toEqual([...DB_TIPOS]);
    expect([...METODOS_PAGO]).toEqual([...DB_METODOS]);
    expect([...ESTADOS_PAGO]).toEqual([...DB_ESTADOS_PAGO]);
    expect(Object.keys(METODO_PAGO_LABEL)).toEqual([...METODOS_PAGO]);
    expect(METODO_PAGO_LABEL.yape).toBe('Yape');
  });

  it.each([
    [1000, 0, 'pendiente'],
    [1000, 1, 'parcial'],
    [1000, 999, 'parcial'],
    [1000, 1000, 'pagado'],
    [0, 0, 'pendiente'], // con total 0 solo vale pendiente
  ] as const)('estadoPago(%i, %i) = %s', (total, pagado, esperado) => {
    expect(estadoPago(total, pagado)).toBe(esperado);
  });

  it('saldo y vuelto nunca son negativos', () => {
    expect(saldo(1000, 400)).toBe(600);
    expect(saldo(1000, 1000)).toBe(0);
    expect(saldo(1000, 1200)).toBe(0);
    expect(vuelto(2000, 1550)).toBe(450);
    expect(vuelto(1000, 1550)).toBe(0);
  });

  it('pagoCreate exige monto entero > 0 y método válido', () => {
    const ok = { tipo: 'pago', metodo: 'yape', monto: 100 };
    expect(pagoCreate.safeParse(ok).success).toBe(true);
    expect(pagoCreate.safeParse({ ...ok, monto: 0 }).success).toBe(false);
    expect(pagoCreate.safeParse({ ...ok, monto: 1.5 }).success).toBe(false);
    expect(pagoCreate.safeParse({ ...ok, metodo: 'cheque' }).success).toBe(false);
    expect(pagoCreate.safeParse({ ...ok, tipo: 'otro' }).success).toBe(false);
  });

  it('pagoAnular exige motivo de 5 o más caracteres', () => {
    expect(pagoAnular.safeParse({ motivo: 'error' }).success).toBe(true);
    expect(pagoAnular.safeParse({ motivo: 'no' }).success).toBe(false);
  });

  it('ventaMostradorCreate: items obligatorios, pagos opcionales', () => {
    const items = [{ productoId: 1, cantidad: 1000 }];
    expect(ventaMostradorCreate.safeParse({ items }).success).toBe(true);
    expect(ventaMostradorCreate.safeParse({ items: [] }).success).toBe(false);
    expect(
      ventaMostradorCreate.safeParse({ items, pagos: [{ metodo: 'efectivo', monto: 0 }] }).success,
    ).toBe(false);
  });

  it('pedidosQuery acepta estadoPago como lista', () => {
    const r = pedidosQuery.parse({ estadoPago: 'pendiente,parcial' });
    expect(r.estadoPago).toEqual(['pendiente', 'parcial']);
    expect(pedidosQuery.safeParse({ estadoPago: 'x' }).success).toBe(false);
  });
});
