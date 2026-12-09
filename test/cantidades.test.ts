import { describe, expect, it } from 'vitest';
import {
  esCantidadValida,
  formatCantidad,
  hoyLima,
  importe,
  parseCantidad,
  sumarDias,
} from '../src/contract/index.ts';

describe('parseCantidad', () => {
  it('litro: acepta coma o punto y hasta 3 decimales', () => {
    expect(parseCantidad('0,5', 'litro')).toBe(500);
    expect(parseCantidad('1.5', 'litro')).toBe(1500);
    expect(parseCantidad(' 12 ', 'litro')).toBe(12000);
    expect(parseCantidad('0.001', 'litro')).toBe(1);
    expect(parseCantidad('50,505', 'litro')).toBe(50505);
  });
  it('rechaza 4 decimales, negativos, vacío, 0 y texto', () => {
    for (const t of ['0.0001', '-1', '', '0', '0,000', 'abc', '1,2,3', '1e3', '.5']) {
      expect(parseCantidad(t, 'litro'), t).toBeNull();
    }
  });
  it('unidad: solo enteros', () => {
    expect(parseCantidad('3', 'unidad')).toBe(3000);
    expect(parseCantidad('1.5', 'unidad')).toBeNull();
    expect(parseCantidad('1,0', 'unidad')).toBeNull();
  });
});

describe('esCantidadValida / formatCantidad / importe', () => {
  it('valida según la unidad', () => {
    expect(esCantidadValida(1, 'litro')).toBe(true);
    expect(esCantidadValida(1500, 'unidad')).toBe(false);
    expect(esCantidadValida(2000, 'unidad')).toBe(true);
    expect(esCantidadValida(0, 'litro')).toBe(false);
    expect(esCantidadValida(-1000, 'litro')).toBe(false);
    expect(esCantidadValida(1.5, 'litro')).toBe(false);
  });
  it('formatea con abreviatura', () => {
    expect(formatCantidad(1500, 'litro')).toBe('1.5 L');
    expect(formatCantidad(3000, 'unidad')).toBe('3 u');
    expect(formatCantidad(50505, 'litro')).toBe('50.505 L');
  });
  it('importe redondea al céntimo', () => {
    expect(importe(300, 50500)).toBe(15150);
    expect(importe(333, 1500)).toBe(500); // 499.5 -> 500
    expect(importe(1, 499)).toBe(0);
    expect(importe(1, 500)).toBe(1);
  });
});

describe('fechas', () => {
  it('hoyLima a las 23:30 UTC sigue siendo el mismo día; a las 04:59 UTC, el anterior', () => {
    expect(hoyLima(new Date('2026-03-10T23:30:00Z'))).toBe('2026-03-10');
    expect(hoyLima(new Date('2026-03-11T04:59:00Z'))).toBe('2026-03-10');
    expect(hoyLima(new Date('2026-03-11T05:00:00Z'))).toBe('2026-03-11');
  });
  it('sumarDias cruza mes y año', () => {
    expect(sumarDias('2026-12-30', 3)).toBe('2027-01-02');
    expect(sumarDias('2026-03-01', -1)).toBe('2026-02-28');
  });
});
