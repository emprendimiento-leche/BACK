import { z } from 'zod';
import type { DatosDocumento, TipoConsulta } from '../../contract/index.ts';
import { AppError } from '../../lib/errors.ts';

export type DatosExternos = DatosDocumento & { fuente: 'reniec' | 'sunat' | 'demo' };

/** Adaptador inyectable. Devuelve `null` si el documento no existe; lanza AppError 502 si falla. */
export interface ProveedorDocumentos {
  consultar(tipo: TipoConsulta, numero: string): Promise<DatosExternos | null>;
}

const noDisponible = () =>
  new AppError('CONSULTA_NO_DISPONIBLE', 'El servicio de consulta no está disponible', 502);

const PARTICULAS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);

/** "MARÍA PÉREZ DE LA CRUZ" -> "María Pérez de la Cruz". */
export function aTitulo(nombre: string): string {
  return nombre
    .trim()
    .toLocaleLowerCase('es')
    .split(/\s+/)
    .map((p, i) =>
      i > 0 && PARTICULAS.has(p) ? p : p.charAt(0).toLocaleUpperCase('es') + p.slice(1),
    )
    .join(' ');
}

/** "Nombres ApellidoPaterno ApellidoMaterno" en Title Case, sin partes vacías. */
export function nombreReniec(nombres: string, paterno: string, materno?: string | null): string {
  return aTitulo([nombres, paterno, materno].filter(Boolean).join(' '));
}

const str = z.string().trim().min(1);
const opc = z.string().trim().nullish();

const respuestaRuc = z.object({
  razon_social: str,
  estado: opc,
  condicion: opc,
  direccion: opc,
  distrito: opc,
  provincia: opc,
  departamento: opc,
});

// Forma de la respuesta de DNI no verificada: se aceptan varias.
const respuestaDni = z.union([
  z.object({ full_name: str }).transform((v) => v.full_name),
  z.object({ nombre_completo: str }).transform((v) => v.nombre_completo),
  z
    .object({
      first_name: str,
      first_last_name: str,
      second_last_name: z.string().trim().nullish(),
    })
    .transform((v) => nombreReniec(v.first_name, v.first_last_name, v.second_last_name)),
  z
    .object({
      nombres: str,
      apellido_paterno: str,
      apellido_materno: z.string().trim().nullish(),
    })
    .transform((v) => nombreReniec(v.nombres, v.apellido_paterno, v.apellido_materno)),
  z
    .object({ nombres: str, apellidoPaterno: str, apellidoMaterno: z.string().trim().nullish() })
    .transform((v) => nombreReniec(v.nombres, v.apellidoPaterno, v.apellidoMaterno)),
]);

const BASE = 'https://api.decolecta.com/v1';

export function proveedorDecolecta(
  token: string,
  fetcher: typeof fetch = fetch,
): ProveedorDocumentos {
  return {
    async consultar(tipo, numero) {
      const ruta = tipo === 'RUC' ? 'sunat/ruc' : 'reniec/dni';
      let res: Response;
      try {
        res = await fetcher(`${BASE}/${ruta}?numero=${encodeURIComponent(numero)}`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        // Solo el tipo de fallo (timeout o red); nunca la URL ni el documento.
        console.error('Consulta de documento: fallo de red o timeout');
        throw noDisponible();
      }
      if (res.status === 404 || res.status === 422) return null;
      if (!res.ok) {
        console.error('Consulta de documento: proveedor respondió', res.status);
        throw noDisponible();
      }
      let cuerpo: unknown;
      try {
        cuerpo = await res.json();
      } catch {
        console.error('Consulta de documento: respuesta no es JSON');
        throw noDisponible();
      }
      if (tipo === 'RUC') {
        const r = respuestaRuc.safeParse(cuerpo);
        if (!r.success) return rechazarForma(cuerpo);
        const { razon_social, ...resto } = r.data;
        return { nombre: razon_social, ...resto, fuente: 'sunat' };
      }
      const r = respuestaDni.safeParse(cuerpo);
      if (!r.success) return rechazarForma(cuerpo);
      return { nombre: aTitulo(r.data), fuente: 'reniec' };
    },
  };
}

/** Registra solo las claves de la respuesta (nunca su contenido personal). */
function rechazarForma(cuerpo: unknown): never {
  const claves =
    cuerpo && typeof cuerpo === 'object' ? Object.keys(cuerpo).join(',') : typeof cuerpo;
  console.error('Consulta de documento: forma de respuesta no reconocida; claves:', claves);
  throw noDisponible();
}

const NOMBRES = [
  'Juan Carlos',
  'María Elena',
  'José Luis',
  'Rosa Marina',
  'Luis Alberto',
  'Ana Lucía',
  'Pedro Pablo',
  'Carmen Rosa',
  'Miguel Ángel',
  'Julia Esther',
];
const APELLIDOS = [
  'Pérez Quispe',
  'Torres Llanos',
  'Díaz Cortez',
  'Vásquez Chávez',
  'Mendoza Rojas',
  'Huamán Salazar',
  'Silva Cueva',
  'Ramos Terrones',
  'Castrejón León',
  'Vargas Sánchez',
];
const EMPRESAS = [
  'Lácteos Andinos',
  'Distribuidora Cajamarca',
  'Comercial Los Pinos',
  'Inversiones Norte',
  'Agroindustrias Huacariz',
  'Bodega El Molino',
  'Servicios Cumbemayo',
  'Corporación Sierra Verde',
  'Comercializadora Porcón',
  'Negocios La Colpa',
];
const DISTRITOS = [
  'Cajamarca',
  'Baños del Inca',
  'Llacanora',
  'Chetilla',
  'Jesús',
  'Namora',
  'Encañada',
  'Matara',
  'Magdalena',
  'San Juan',
];

/** Datos ficticios deterministas: se eligen de listas según los dígitos del número. */
export function proveedorDemo(): ProveedorDocumentos {
  return {
    async consultar(tipo, numero) {
      const d = (i: number) => Number(numero.at(i) ?? 0);
      if (tipo === 'DNI') {
        const nombre = aTitulo(`${NOMBRES[d(-1)]} ${APELLIDOS[d(-2)]}`);
        return { nombre, fuente: 'demo' };
      }
      const distrito = DISTRITOS[d(-2)] ?? 'Cajamarca';
      return {
        nombre: `${EMPRESAS[d(-1)]} S.A.C.`,
        direccion: `Jr. Los Algarrobos ${100 + d(-3) * 10 + d(-4)}`,
        distrito,
        provincia: 'Cajamarca',
        departamento: 'Cajamarca',
        estado: 'ACTIVO',
        condicion: 'HABIDO',
        fuente: 'demo',
      };
    },
  };
}

type EntornoProveedor = {
  ENVIRONMENT: string;
  DOCUMENTO_API_TOKEN?: string | undefined;
  DOCUMENTO_API_MODO?: string | undefined;
};

/** Decolecta con token; demo solo en development; si no, ninguno. */
export function crearProveedor(env: EntornoProveedor): ProveedorDocumentos | null {
  if (env.DOCUMENTO_API_TOKEN) return proveedorDecolecta(env.DOCUMENTO_API_TOKEN);
  if (env.ENVIRONMENT === 'development' && env.DOCUMENTO_API_MODO === 'demo')
    return proveedorDemo();
  return null;
}
