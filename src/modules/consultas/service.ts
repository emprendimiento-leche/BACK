import { clientes, consultasDocumento, proveedores } from '@leche/db';
import { and, eq } from 'drizzle-orm';
import type {
  ConsultaDocumentoQuery,
  DatosDocumento,
  FuenteDocumento,
} from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { AppError } from '../../lib/errors.ts';
import type { ProveedorDocumentos } from './proveedor.ts';

const DIA_MS = 86_400_000;
export const VIGENCIA_RUC_DIAS = 30;

type Existente = { tipo: 'cliente' | 'proveedor'; id: number; nombre: string; activo: boolean };

async function buscarExistente(db: Db, q: ConsultaDocumentoQuery): Promise<Existente | null> {
  const [c] = await db
    .select({ id: clientes.id, nombre: clientes.nombre, activo: clientes.activo })
    .from(clientes)
    .where(and(eq(clientes.documentoTipo, q.tipo), eq(clientes.documento, q.numero)))
    .limit(1);
  if (c) return { tipo: 'cliente', ...c };
  if (q.tipo !== 'RUC') return null;
  const [p] = await db
    .select({ id: proveedores.id, nombre: proveedores.nombre, activo: proveedores.activo })
    .from(proveedores)
    .where(eq(proveedores.documento, q.numero))
    .limit(1);
  return p ? { tipo: 'proveedor', ...p } : null;
}

const aDatos = (f: typeof consultasDocumento.$inferSelect): DatosDocumento => ({
  nombre: f.nombre,
  direccion: f.direccion,
  distrito: f.distrito,
  provincia: f.provincia,
  departamento: f.departamento,
  estado: f.estado,
  condicion: f.condicion,
});

async function leerCache(db: Db, q: ConsultaDocumentoQuery, ahora: Date) {
  const [f] = await db
    .select()
    .from(consultasDocumento)
    .where(and(eq(consultasDocumento.tipo, q.tipo), eq(consultasDocumento.numero, q.numero)))
    .limit(1);
  if (!f) return null;
  // Los datos de prueba nunca se sirven como caché: perderían la advertencia de "demo".
  if (f.fuente === 'demo') return null;
  if (
    q.tipo === 'RUC' &&
    ahora.getTime() - Date.parse(f.consultadoAt) >= VIGENCIA_RUC_DIAS * DIA_MS
  ) {
    return null;
  }
  return f;
}

export async function consultar(
  db: Db,
  q: ConsultaDocumentoQuery,
  proveedor: ProveedorDocumentos | null,
  ahora: Date = new Date(),
) {
  const existente = await buscarExistente(db, q);
  const base = { tipo: q.tipo, numero: q.numero, existente, externoDisponible: proveedor !== null };

  const cache = await leerCache(db, q, ahora);
  if (cache) {
    return { ...base, datos: aDatos(cache), fuente: 'cache' as FuenteDocumento };
  }
  if (!proveedor) return { ...base, datos: null, fuente: null };

  const externo = await proveedor.consultar(q.tipo, q.numero);
  if (!externo) {
    // El existente del sistema sigue siendo útil aunque el documento no figure afuera.
    if (existente) return { ...base, datos: null, fuente: null };
    throw new AppError('DOCUMENTO_NO_ENCONTRADO', 'No se encontró el documento', 404);
  }
  const { fuente, ...datos } = externo;
  const fila = {
    nombre: datos.nombre,
    direccion: datos.direccion ?? null,
    distrito: datos.distrito ?? null,
    provincia: datos.provincia ?? null,
    departamento: datos.departamento ?? null,
    estado: datos.estado ?? null,
    condicion: datos.condicion ?? null,
    fuente,
    consultadoAt: ahora.toISOString(),
  };
  // Los resultados demo no se guardan: se devuelven siempre con `fuente: 'demo'`.
  if (fuente !== 'demo') {
    await db
      .insert(consultasDocumento)
      .values({ tipo: q.tipo, numero: q.numero, ...fila })
      .onConflictDoUpdate({
        target: [consultasDocumento.tipo, consultasDocumento.numero],
        set: fila,
      });
  }
  return { ...base, datos: aDatos({ tipo: q.tipo, numero: q.numero, ...fila }), fuente };
}
