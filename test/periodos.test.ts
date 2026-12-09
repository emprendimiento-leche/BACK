import { describe, expect, it } from 'vitest';
import { rucValido } from '../src/contract/index.ts';
import {
  inicioPeriodo,
  periodoAnterior,
  periodos,
  rangoUtc,
} from '../src/modules/reportes/periodos.ts';

describe('rangoUtc', () => {
  it('el día de Lima empieza a las 05:00Z y el rango es semiabierto', () => {
    expect(rangoUtc('2026-03-01', '2026-03-07')).toEqual({
      desdeUtc: '2026-03-01T05:00:00.000Z',
      hastaUtc: '2026-03-08T05:00:00.000Z',
    });
  });
  it('cruza fin de mes y de año', () => {
    expect(rangoUtc('2026-12-31', '2026-12-31').hastaUtc).toBe('2027-01-01T05:00:00.000Z');
    expect(rangoUtc('2026-02-28', '2026-02-28').hastaUtc).toBe('2026-03-01T05:00:00.000Z');
  });
});

describe('periodoAnterior', () => {
  it('tiene igual duración y termina el día previo', () => {
    expect(periodoAnterior('2026-03-01', '2026-03-07')).toEqual({
      desde: '2026-02-22',
      hasta: '2026-02-28',
    });
    expect(periodoAnterior('2026-01-01', '2026-01-01')).toEqual({
      desde: '2025-12-31',
      hasta: '2025-12-31',
    });
  });
});

describe('periodos', () => {
  it('día: uno por día, sin huecos, con cambio de mes', () => {
    const p = periodos('2026-02-27', '2026-03-02', 'dia').map((x) => x.clave);
    expect(p).toEqual(['2026-02-27', '2026-02-28', '2026-03-01', '2026-03-02']);
  });
  it('semana: empieza el lunes y se recorta al rango', () => {
    // 2026-03-01 es domingo: su semana empieza el lunes 2026-02-23.
    const p = periodos('2026-03-01', '2026-03-09', 'semana');
    expect(p.map((x) => x.clave)).toEqual(['2026-02-23', '2026-03-02', '2026-03-09']);
    expect(p[0]).toEqual({ clave: '2026-02-23', desde: '2026-03-01', hasta: '2026-03-01' });
    expect(p[1]).toEqual({ clave: '2026-03-02', desde: '2026-03-02', hasta: '2026-03-08' });
    expect(p[2]).toEqual({ clave: '2026-03-09', desde: '2026-03-09', hasta: '2026-03-09' });
  });
  it('semana que cruza años', () => {
    // 2027-01-01 es viernes: semana del lunes 2026-12-28.
    expect(inicioPeriodo('2027-01-01', 'semana')).toBe('2026-12-28');
    const p = periodos('2026-12-30', '2027-01-04', 'semana');
    expect(p.map((x) => x.clave)).toEqual(['2026-12-28', '2027-01-04']);
    expect(p[0]?.hasta).toBe('2027-01-03');
  });
  it('mes: incluye meses sin ventas y cruza años', () => {
    const p = periodos('2026-11-15', '2027-02-10', 'mes');
    expect(p.map((x) => x.clave)).toEqual(['2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01']);
    expect(p[0]).toEqual({ clave: '2026-11-01', desde: '2026-11-15', hasta: '2026-11-30' });
    expect(p[3]?.hasta).toBe('2027-02-10');
  });
});

describe('rucValido', () => {
  it.each(['20100070970', '20131312955', '10123456781', '20601234565', '15123456782'])(
    'acepta %s',
    (r) => expect(rucValido(r)).toBe(true),
  );
  it.each([
    ['20100070971', 'dígito verificador'],
    ['30100070970', 'prefijo'],
    ['2010007097', 'longitud corta'],
    ['201000709700', 'longitud larga'],
    ['2010007097a', 'no numérico'],
    ['', 'vacío'],
  ])('rechaza %s (%s)', (r) => expect(rucValido(r)).toBe(false));
});
