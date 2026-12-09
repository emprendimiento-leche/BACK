import { describe, expect, it } from 'vitest';
import {
  ESTADO_LABEL,
  ESTADOS_COMPROMETEN_STOCK,
  ESTADOS_FINALES,
  ESTADOS_PEDIDO,
  type EstadoPedido,
  puedeCambiarEstado,
  puedeTransicionar,
  requiereNota,
  siguientesEstados,
  siguientesEstadosPara,
  type TipoEntrega,
} from '../src/contract/pedido-estados.ts';

const validas: [TipoEntrega, EstadoPedido, EstadoPedido][] = [
  ['despacho', 'pendiente', 'confirmado'],
  ['despacho', 'confirmado', 'preparado'],
  ['despacho', 'preparado', 'enviado'],
  ['despacho', 'enviado', 'entregado'],
  ['despacho', 'enviado', 'preparado'],
  ['retiro', 'pendiente', 'confirmado'],
  ['retiro', 'confirmado', 'preparado'],
  ['retiro', 'preparado', 'listo_retiro'],
  ['retiro', 'listo_retiro', 'retirado'],
  ['despacho', 'pendiente', 'cancelado'],
  ['despacho', 'confirmado', 'cancelado'],
  ['despacho', 'preparado', 'cancelado'],
  ['retiro', 'pendiente', 'cancelado'],
  ['retiro', 'confirmado', 'cancelado'],
  ['retiro', 'preparado', 'cancelado'],
  ['retiro', 'listo_retiro', 'cancelado'],
];

describe('máquina de estados del pedido', () => {
  it.each(validas)('%s: %s → %s es válida', (t, d, h) => {
    expect(puedeTransicionar(t, d, h)).toBe(true);
  });

  it('el total de transiciones válidas es exactamente el esperado', () => {
    let n = 0;
    for (const t of ['despacho', 'retiro', 'mostrador'] as const)
      for (const d of ESTADOS_PEDIDO) n += siguientesEstados(t, d).length;
    expect(n).toBe(validas.length);
  });

  const invalidas: [TipoEntrega, EstadoPedido, EstadoPedido][] = [
    ['despacho', 'pendiente', 'entregado'],
    ['despacho', 'confirmado', 'enviado'],
    ['despacho', 'enviado', 'cancelado'],
    ['despacho', 'preparado', 'listo_retiro'],
    ['despacho', 'entregado', 'preparado'],
    ['despacho', 'cancelado', 'pendiente'],
    ['retiro', 'preparado', 'enviado'],
    ['retiro', 'listo_retiro', 'preparado'],
    ['retiro', 'retirado', 'cancelado'],
    ['mostrador', 'pendiente', 'confirmado'],
    ['mostrador', 'entregado', 'cancelado'],
  ];
  it.each(invalidas)('%s: %s → %s es inválida', (t, d, h) => {
    expect(puedeTransicionar(t, d, h)).toBe(false);
  });

  it('los estados finales no tienen salida', () => {
    for (const t of ['despacho', 'retiro', 'mostrador'] as const)
      for (const f of ESTADOS_FINALES) expect(siguientesEstados(t, f)).toEqual([]);
  });

  it('solo enviado → preparado exige nota', () => {
    expect(requiereNota('enviado', 'preparado')).toBe(true);
    expect(requiereNota('enviado', 'entregado')).toBe(false);
    expect(requiereNota('preparado', 'enviado')).toBe(false);
  });

  it('constantes y etiquetas', () => {
    expect(ESTADOS_COMPROMETEN_STOCK).toEqual([
      'confirmado',
      'preparado',
      'enviado',
      'listo_retiro',
    ]);
    for (const e of ESTADOS_PEDIDO) expect(ESTADO_LABEL[e]).toBeTruthy();
  });
});

describe('permisos por rol', () => {
  it('admin y ventas pueden todas las transiciones válidas', () => {
    for (const rol of ['admin', 'ventas'] as const) {
      expect(puedeCambiarEstado(rol, 'despacho', 'pendiente', 'confirmado')).toBe(true);
      expect(puedeCambiarEstado(rol, 'despacho', 'enviado', 'entregado')).toBe(true);
      expect(puedeCambiarEstado(rol, 'retiro', 'listo_retiro', 'cancelado')).toBe(true);
      expect(puedeCambiarEstado(rol, 'despacho', 'pendiente', 'entregado')).toBe(false);
    }
  });
  it('bodega solo hacia preparado, enviado y listo_retiro', () => {
    expect(puedeCambiarEstado('bodega', 'despacho', 'confirmado', 'preparado')).toBe(true);
    expect(puedeCambiarEstado('bodega', 'despacho', 'preparado', 'enviado')).toBe(true);
    expect(puedeCambiarEstado('bodega', 'retiro', 'preparado', 'listo_retiro')).toBe(true);
    expect(puedeCambiarEstado('bodega', 'despacho', 'enviado', 'preparado')).toBe(true);
    expect(puedeCambiarEstado('bodega', 'despacho', 'pendiente', 'confirmado')).toBe(false);
    expect(puedeCambiarEstado('bodega', 'despacho', 'enviado', 'entregado')).toBe(false);
    expect(puedeCambiarEstado('bodega', 'retiro', 'preparado', 'cancelado')).toBe(false);
  });
  it('siguientesEstadosPara filtra por rol', () => {
    expect(siguientesEstadosPara('admin', 'despacho', 'preparado')).toEqual([
      'enviado',
      'cancelado',
    ]);
    expect(siguientesEstadosPara('bodega', 'despacho', 'preparado')).toEqual(['enviado']);
    expect(siguientesEstadosPara('bodega', 'despacho', 'pendiente')).toEqual([]);
    expect(siguientesEstadosPara('ventas', 'despacho', 'entregado')).toEqual([]);
  });
});
