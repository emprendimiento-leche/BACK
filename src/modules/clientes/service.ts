import type {
  ClienteCreate,
  ClientesQuery,
  ClienteUpdate,
  DireccionInput,
  DireccionUpdate,
} from '../../contract/index.ts';
import type { Db } from '../../env.ts';
import { AppError, notFound } from '../../lib/errors.ts';
import { paginar } from '../../lib/page.ts';
import * as repo from './repo.ts';

export async function listar(db: Db, f: ClientesQuery) {
  return paginar(await repo.listar(db, f), f.limit);
}

export async function obtener(db: Db, id: number) {
  const [cliente] = await repo.obtener(db, id);
  if (!cliente) throw notFound('Cliente');
  const [direcciones, pedidosCount, saldo] = await Promise.all([
    repo.direccionesActivas(db, id),
    repo.contarPedidos(db, id),
    repo.saldoDe(db, id),
  ]);
  return { ...cliente, direcciones, pedidosCount, saldo };
}

const direccion = (d: DireccionInput): repo.DatosDireccion => ({
  direccion: d.direccion,
  distrito: d.distrito ?? null,
  referencia: d.referencia ?? null,
});

export async function crear(db: Db, input: ClienteCreate) {
  const [creado] = await repo.crear(
    db,
    {
      nombre: input.nombre,
      telefono: input.telefono ?? null,
      documentoTipo: input.documentoTipo ?? null,
      documento: input.documento ?? null,
      email: input.email ?? null,
      notas: input.notas ?? null,
    },
    input.direccion ? direccion(input.direccion) : undefined,
  );
  const id = creado[0]?.id;
  if (id === undefined) throw new AppError('INTERNAL_ERROR', 'No se pudo crear el cliente', 500);
  return obtener(db, id);
}

export async function actualizar(db: Db, id: number, input: ClienteUpdate) {
  const cambios: repo.CambiosCliente = {};
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined) (cambios as Record<string, unknown>)[k] = v;
  }
  const [fila] = await repo.actualizar(db, id, cambios);
  if (!fila) throw notFound('Cliente');
  return obtener(db, id);
}

export async function agregarDireccion(db: Db, clienteId: number, input: DireccionInput) {
  const [cliente] = await repo.obtener(db, clienteId);
  if (!cliente) throw notFound('Cliente');
  await repo.agregarDireccion(db, clienteId, direccion(input));
  return obtener(db, clienteId);
}

export async function actualizarDireccion(
  db: Db,
  clienteId: number,
  id: number,
  input: DireccionUpdate,
) {
  const [actual] = await repo.obtenerDireccion(db, clienteId, id);
  if (!actual) throw notFound('Dirección');
  if (input.principal && input.activo === false) {
    throw new AppError('VALIDATION_ERROR', 'Una dirección inactiva no puede ser principal', 400);
  }
  if (input.principal && !actual.activo && input.activo !== true) {
    throw new AppError('VALIDATION_ERROR', 'Una dirección inactiva no puede ser principal', 400);
  }
  const { principal, ...cambios } = input;
  const limpios: repo.CambiosDireccion = {};
  for (const [k, v] of Object.entries(cambios)) {
    if (v !== undefined) (limpios as Record<string, unknown>)[k] = v;
  }
  await repo.actualizarDireccion(db, clienteId, id, limpios, principal === true);
  return obtener(db, clienteId);
}
