import { type Agrupacion, diasEntre, sumarDias } from '../../contract/index.ts';

/** Lima = UTC-5 sin horario de verano: el día de Lima empieza a las 05:00Z. */
const INICIO_DIA_UTC = 'T05:00:00.000Z';

/** Rango semiabierto [desdeUtc, hastaUtc) en UTC para un rango de días de Lima (inclusivos). */
export function rangoUtc(desde: string, hasta: string) {
  return {
    desdeUtc: `${desde}${INICIO_DIA_UTC}`,
    hastaUtc: `${sumarDias(hasta, 1)}${INICIO_DIA_UTC}`,
  };
}

/** Período inmediatamente anterior, de igual duración. */
export function periodoAnterior(desde: string, hasta: string) {
  const dias = diasEntre(desde, hasta) + 1;
  return { desde: sumarDias(desde, -dias), hasta: sumarDias(desde, -1) };
}

/** Primer día del período que contiene `fecha` (la semana empieza el lunes). */
export function inicioPeriodo(fecha: string, agrupar: Agrupacion): string {
  if (agrupar === 'dia') return fecha;
  if (agrupar === 'mes') return `${fecha.slice(0, 7)}-01`;
  const dow = new Date(`${fecha}T00:00:00Z`).getUTCDay(); // 0 = domingo
  return sumarDias(fecha, -((dow + 6) % 7));
}

export type Periodo = {
  /** Primer día del período (clave que devuelve el GROUP BY). */
  clave: string;
  /** Límites recortados al rango pedido, ambos inclusive. */
  desde: string;
  hasta: string;
};

/** Todos los períodos que tocan el rango, sin huecos. */
export function periodos(desde: string, hasta: string, agrupar: Agrupacion): Periodo[] {
  const salida: Periodo[] = [];
  let clave = inicioPeriodo(desde, agrupar);
  while (clave <= hasta) {
    const siguiente =
      agrupar === 'dia'
        ? sumarDias(clave, 1)
        : agrupar === 'semana'
          ? sumarDias(clave, 7)
          : inicioPeriodo(sumarDias(clave, 32), 'mes');
    salida.push({
      clave,
      desde: clave < desde ? desde : clave,
      hasta: sumarDias(siguiente, -1) > hasta ? hasta : sumarDias(siguiente, -1),
    });
    clave = siguiente;
  }
  return salida;
}
