import {
  type EstadoPedido,
  hoyLima,
  METODOS_PAGO,
  type RangoAgrupadoQuery,
  type RangoQuery,
  type RangoSerieQuery,
  sumarDias,
  TIPOS_ENTREGA,
} from '../../contract/index.ts';
import type { AuthUser, Db } from '../../env.ts';
import * as configuracion from '../configuracion/service.ts';
import * as inventario from '../inventario/service.ts';
import { periodoAnterior, periodos, rangoUtc } from './periodos.ts';
import * as repo from './repo.ts';

const esAdmin = (u: AuthUser) => u.rol === 'admin';
const ticket = (ventas: number, pedidos: number) =>
  pedidos > 0 ? Math.round(ventas / pedidos) : 0;
const pct = (parte: number, total: number) =>
  total > 0 ? Math.round((parte / total) * 1000) / 10 : 0;
const horas = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);
const mapa = <K extends string, V>(claves: readonly K[], valor: () => V) =>
  Object.fromEntries(claves.map((k) => [k, valor()])) as Record<K, V>;

export async function resumen(db: Db, user: AuthUser, q: RangoQuery) {
  const ant = periodoAnterior(q.desde, q.hasta);
  const actual = rangoUtc(q.desde, q.hasta);
  const previo = rangoUtc(ant.desde, ant.hasta);
  const hoy = hoyLima();
  const admin = esAdmin(user);
  const args = [previo.desdeUtc, actual.desdeUtc, actual.hastaUtc] as const;

  const [v, cobrado, unidades, costo, sinCosto, deuda, abiertos, dias, stock] = await Promise.all([
    repo.resumenVentas(db, ...args),
    repo.resumenCobrado(db, ...args),
    repo.resumenUnidades(db, ...args),
    admin ? repo.resumenCosto(db, ...args) : Promise.resolve(null),
    admin ? repo.ventasSinCosto(db, actual.desdeUtc, actual.hastaUtc) : Promise.resolve(null),
    repo.porCobrar(db),
    repo.abiertosPorEstado(db),
    configuracion.diasPorVencer(db),
    inventario.stock(db, { incluirInactivos: false }),
  ]);
  const lotes = await repo.lotesEnAlerta(db, hoy, sumarDias(hoy, dias));

  const metricas = (
    rango: { desde: string; hasta: string },
    vt: number,
    n: number,
    cob: number,
    c?: number,
  ) => ({
    ...rango,
    ventas: vt,
    pedidos: n,
    ticketPromedio: ticket(vt, n),
    cobradoNeto: cob,
    ...(c === undefined ? {} : { costo: c, margen: vt - c }),
  });

  const pedidosAbiertos = mapa(repo.ESTADOS_ABIERTOS, () => 0) as Record<string, number>;
  for (const a of abiertos) pedidosAbiertos[a.estado as EstadoPedido] = a.n;

  return {
    periodo: metricas(
      { desde: q.desde, hasta: q.hasta },
      v.ventas,
      v.pedidos,
      cobrado.actual,
      costo?.actual,
    ),
    // Solo admin: ventas sin lote aún no regularizadas (el margen del período está inflado).
    ...(sinCosto === null ? {} : { ventasSinCosto: sinCosto }),
    anterior: metricas(ant, v.ventasAnt, v.pedidosAnt, cobrado.anterior, costo?.anterior),
    unidades: unidades
      .filter((u) => u.actual > 0 || u.anterior > 0)
      .map((u) => ({
        productoId: u.productoId,
        nombre: u.nombre,
        unidad: u.unidad,
        cantidad: u.actual,
        cantidadAnterior: u.anterior,
      })),
    porCobrar: deuda,
    pedidosAbiertos,
    alertas: {
      lotesPorVencer: lotes.porVencer,
      lotesVencidos: lotes.vencidos,
      bajoMinimo: stock
        .filter((s) => s.bajoMinimo)
        .map((s) => ({
          productoId: s.productoId,
          nombre: s.nombre,
          unidad: s.unidad,
          disponible: s.disponible,
          stockMinimo: s.stockMinimo,
        })),
    },
  };
}

export async function ventas(db: Db, user: AuthUser, q: RangoAgrupadoQuery) {
  const { desdeUtc, hastaUtc } = rangoUtc(q.desde, q.hasta);
  const admin = esAdmin(user);
  const [filas, costos] = await Promise.all([
    repo.ventas(db, q.agrupar, desdeUtc, hastaUtc),
    admin ? repo.costoPorPeriodo(db, q.agrupar, desdeUtc, hastaUtc) : Promise.resolve([]),
  ]);
  const costoDe = new Map(costos.map((c) => [c.periodo, c.costo]));

  const vacio = () => ({ pedidos: 0, ventas: 0 });
  const nuevo = () => ({
    pedidos: 0,
    ventas: 0,
    descuentos: 0,
    envios: 0,
    porTipo: mapa(TIPOS_ENTREGA, vacio),
  });
  const serie = periodos(q.desde, q.hasta, q.agrupar).map((p) => {
    const fila = { periodo: p.clave, desde: p.desde, hasta: p.hasta, ...nuevo() };
    for (const f of filas) {
      if (f.periodo !== p.clave) continue;
      fila.pedidos += f.pedidos;
      fila.ventas += f.ventas;
      fila.descuentos += f.descuentos;
      fila.envios += f.envios;
      const t = fila.porTipo[f.tipo as keyof typeof fila.porTipo];
      t.pedidos = f.pedidos;
      t.ventas = f.ventas;
    }
    if (!admin) return fila;
    const costo = costoDe.get(p.clave) ?? 0;
    return { ...fila, costo, margen: fila.ventas - costo };
  });

  const totales = nuevo();
  for (const s of serie) {
    totales.pedidos += s.pedidos;
    totales.ventas += s.ventas;
    totales.descuentos += s.descuentos;
    totales.envios += s.envios;
    for (const t of TIPOS_ENTREGA) {
      totales.porTipo[t].pedidos += s.porTipo[t].pedidos;
      totales.porTipo[t].ventas += s.porTipo[t].ventas;
    }
  }
  const costoTotal = costos.reduce((a, c) => a + c.costo, 0);
  return {
    desde: q.desde,
    hasta: q.hasta,
    agrupar: q.agrupar,
    serie,
    totales: admin
      ? {
          ...totales,
          ticketPromedio: ticket(totales.ventas, totales.pedidos),
          costo: costoTotal,
          margen: totales.ventas - costoTotal,
        }
      : { ...totales, ticketPromedio: ticket(totales.ventas, totales.pedidos) },
  };
}

export async function productos(db: Db, user: AuthUser, q: RangoQuery) {
  const { desdeUtc, hastaUtc } = rangoUtc(q.desde, q.hasta);
  const admin = esAdmin(user);
  const [filas, costos] = await Promise.all([
    repo.productos(db, desdeUtc, hastaUtc),
    admin ? repo.costoPorProducto(db, desdeUtc, hastaUtc) : Promise.resolve([]),
  ]);
  const costoDe = new Map(costos.map((c) => [c.productoId, c.costo]));
  const total = filas.reduce((a, f) => a + f.ingreso, 0);
  return {
    desde: q.desde,
    hasta: q.hasta,
    totalIngreso: total,
    productos: filas.map((f) => {
      const base = { ...f, porcentaje: pct(f.ingreso, total) };
      if (!admin) return base;
      const costo = costoDe.get(f.productoId) ?? 0;
      return { ...base, costo, margen: f.ingreso - costo };
    }),
  };
}

export async function cobros(db: Db, q: RangoAgrupadoQuery) {
  const { desdeUtc, hastaUtc } = rangoUtc(q.desde, q.hasta);
  const filas = await repo.cobros(db, q.agrupar, desdeUtc, hastaUtc);
  const porMetodo = mapa(METODOS_PAGO, () => ({ cobrado: 0, devuelto: 0, neto: 0 }));
  const serie = periodos(q.desde, q.hasta, q.agrupar).map((p) => {
    const metodos = mapa(METODOS_PAGO, () => 0);
    let cobrado = 0;
    let devuelto = 0;
    for (const f of filas) {
      if (f.periodo !== p.clave) continue;
      const m = f.metodo as keyof typeof metodos;
      metodos[m] += f.cobrado - f.devuelto;
      cobrado += f.cobrado;
      devuelto += f.devuelto;
      porMetodo[m].cobrado += f.cobrado;
      porMetodo[m].devuelto += f.devuelto;
      porMetodo[m].neto += f.cobrado - f.devuelto;
    }
    return {
      periodo: p.clave,
      desde: p.desde,
      hasta: p.hasta,
      cobrado,
      devuelto,
      neto: cobrado - devuelto,
      metodos,
    };
  });
  const cobrado = serie.reduce((a, s) => a + s.cobrado, 0);
  const devuelto = serie.reduce((a, s) => a + s.devuelto, 0);
  return {
    desde: q.desde,
    hasta: q.hasta,
    agrupar: q.agrupar,
    serie,
    porMetodo,
    totales: { cobrado, devuelto, neto: cobrado - devuelto },
  };
}

export async function pedidos(db: Db, q: RangoQuery) {
  const { desdeUtc, hastaUtc } = rangoUtc(q.desde, q.hasta);
  const [filas, tiempos] = await Promise.all([
    repo.pedidosPorEstadoTipo(db, desdeUtc, hastaUtc),
    repo.tiempos(db, desdeUtc, hastaUtc),
  ]);
  const porEstado: Record<string, number> = {};
  const porTipo = mapa(TIPOS_ENTREGA, () => 0);
  let total = 0;
  for (const f of filas) {
    porEstado[f.estado] = (porEstado[f.estado] ?? 0) + f.n;
    porTipo[f.tipo as keyof typeof porTipo] += f.n;
    total += f.n;
  }
  const tiempoDe = (t: string) => tiempos.find((x) => x.tipo === t);
  return {
    desde: q.desde,
    hasta: q.hasta,
    total,
    cancelados: porEstado.cancelado ?? 0,
    porEstado,
    porTipo,
    tiemposHoras: Object.fromEntries(
      TIPOS_ENTREGA.map((t) => [
        t,
        {
          entregados: tiempoDe(t)?.entregados ?? 0,
          creacionAEntrega: horas(tiempoDe(t)?.creacionAEntrega ?? null),
          confirmadoAEntrega: horas(tiempoDe(t)?.confirmadoAEntrega ?? null),
        },
      ]),
    ) as Record<
      (typeof TIPOS_ENTREGA)[number],
      { entregados: number; creacionAEntrega: number | null; confirmadoAEntrega: number | null }
    >,
  };
}

/** Cantidades (milésimas) por producto en cada período del rango, con ceros. */
export async function serieProductos(db: Db, q: RangoSerieQuery) {
  const { desdeUtc, hastaUtc } = rangoUtc(q.desde, q.hasta);
  const filas = await repo.serieProductos(db, q.agrupar, desdeUtc, hastaUtc);

  const total = new Map<number, number>();
  const info = new Map<number, { productoId: number; nombre: string; unidad: string }>();
  for (const f of filas) {
    total.set(f.productoId, (total.get(f.productoId) ?? 0) + f.cantidad);
    info.set(f.productoId, { productoId: f.productoId, nombre: f.nombre, unidad: f.unidad });
  }
  // Los más vendidos primero: el orden estable ayuda a asignar colores en el gráfico.
  const productos = [...info.values()].sort(
    (a, b) =>
      (total.get(b.productoId) ?? 0) - (total.get(a.productoId) ?? 0) ||
      a.nombre.localeCompare(b.nombre),
  );

  const porPeriodo = new Map<string, Record<number, number>>();
  for (const f of filas) {
    const c = porPeriodo.get(f.periodo) ?? {};
    c[f.productoId] = f.cantidad;
    porPeriodo.set(f.periodo, c);
  }
  const serie = periodos(q.desde, q.hasta, q.agrupar).map((p) => {
    const hay = porPeriodo.get(p.clave) ?? {};
    return {
      periodo: p.clave,
      desde: p.desde,
      hasta: p.hasta,
      cantidades: Object.fromEntries(productos.map((x) => [x.productoId, hay[x.productoId] ?? 0])),
    };
  });
  return { productos, serie };
}

export async function inventarioReporte(db: Db, q: RangoQuery) {
  const { desdeUtc, hastaUtc } = rangoUtc(q.desde, q.hasta);
  const [mermas, ajustes, proveedores, items, stock] = await Promise.all([
    repo.mermas(db, desdeUtc, hastaUtc),
    repo.ajustes(db, desdeUtc, hastaUtc),
    repo.comprasPorProveedor(db, q.desde, q.hasta),
    repo.comprasPorProducto(db, q.desde, q.hasta),
    inventario.stock(db, { incluirInactivos: false }),
  ]);
  return {
    desde: q.desde,
    hasta: q.hasta,
    mermas: { items: mermas, totalValor: mermas.reduce((a, m) => a + m.valor, 0) },
    ajustes: { items: ajustes, totalValor: ajustes.reduce((a, m) => a + m.valor, 0) },
    compras: {
      total: proveedores.reduce((a, p) => a + p.total, 0),
      proveedores: proveedores.map((p) => ({
        ...p,
        productos: items
          .filter((i) => i.proveedorId === p.proveedorId)
          .map(({ proveedorId: _, importe, ...i }) => ({
            ...i,
            importe,
            // Costo promedio ponderado por unidad (céntimos por litro o unidad).
            costoPromedio: i.cantidad > 0 ? Math.round((importe * 1000) / i.cantidad) : 0,
          })),
      })),
    },
    stockValorizado: {
      total: stock.reduce((a, s) => a + s.valorizado, 0),
      productos: stock
        .filter((s) => s.fisico > 0)
        .map((s) => ({
          productoId: s.productoId,
          nombre: s.nombre,
          unidad: s.unidad,
          fisico: s.fisico,
          valorizado: s.valorizado,
        })),
    },
  };
}
