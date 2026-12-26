import type { AsyncDuckDB } from "@duckdb/duckdb-wasm";

// En este respaldo, OperType = 2 identifica las ventas.
// Una compra con tres productos puede ocupar tres líneas del mismo documento.
export async function resumenVentas(db: AsyncDuckDB) {
    const conexion = await db.connect();

    try {
        const resultado = await conexion.query(`
            SELECT
                COUNT(*) AS lineas,
                COUNT(DISTINCT Acct) AS documentos_distintos,
                COUNT(DISTINCT CAST("Date" AS DATE)) AS dias_con_ventas,
                strftime(MIN("Date"), '%d/%m/%Y') AS primera_fecha,
                strftime(MAX("Date"), '%d/%m/%Y') AS ultima_fecha
            FROM axis.operations
            WHERE OperType = 2
        `);

        const fila = resultado.get(0);
        if (!fila) throw new Error("No se pudo obtener el resumen de ventas");

        return {
            lineas: Number(fila.lineas),
            documentosDistintos: Number(fila.documentos_distintos),
            diasConVentas: Number(fila.dias_con_ventas),
            primeraFecha: fila.primera_fecha as string | null,
            ultimaFecha: fila.ultima_fecha as string | null
        };
    } finally {
        await conexion.close();
    }
}

// Importe de ventas en la moneda de la operación. No suma pagos ni descuenta
// de nuevo Discount. Conservamos la precisión disponible hasta la presentación.
export async function ventasPorMoneda(db: AsyncDuckDB) {
    const conexion = await db.connect();
    try {
        const resultado = await conexion.query(`
            WITH ventas AS (
                SELECT CurrencyID,
                       SUM(Qtty * PriceOut) AS importe,
                       COUNT(*) - COUNT(Qtty * PriceOut) AS incompletas
                FROM axis.operations
                WHERE OperType = 2
                GROUP BY CurrencyID
            )
            SELECT v.CurrencyID AS id_moneda, c.Currency AS moneda,
                   c.MinorUnitDigits AS decimales, v.importe, v.incompletas
            FROM ventas v
            LEFT JOIN axis.currencies c ON c.ID = v.CurrencyID
            ORDER BY v.CurrencyID
        `);

        return resultado.toArray().map(fila => ({
            moneda: String(fila.moneda || ("Moneda ID " + (fila.id_moneda ?? "desconocido"))),
            decimales: Number(fila.decimales ?? 2),
            importe: fila.importe == null ? null : Number(fila.importe),
            incompletas: Number(fila.incompletas)
        }));
    } finally {
        await conexion.close();
    }
}

const unidades = {
    dia: "day", semana: "week", mes: "month",
    trimestre: "quarter", año: "year"
} as const;

export type Periodo = keyof typeof unidades;

// Filtra la fecha de la venta antes de agrupar. Ambas fechas son inclusivas.
export async function ventasPorPeriodo(
    db: AsyncDuckDB, periodo: Periodo, fechaInicio: string, fechaFin: string
) {
    if (!Object.hasOwn(unidades, periodo)) throw Error("Período desconocido");
    const esFecha = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) &&
        Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
    if (!esFecha(fechaInicio) || !esFecha(fechaFin) || fechaInicio > fechaFin)
        throw Error("Revisa el intervalo de fechas");

    const conexion = await db.connect();
    try {
        const consulta = await conexion.prepare(`
            SELECT
                strftime(date_trunc('${unidades[periodo]}', o."Date"), '%Y-%m-%d') AS inicio,
                COUNT(*) AS lineas,
                COUNT(*) - COUNT(o.Qtty * o.PriceOut) AS incompletas,
                SUM(o.Qtty * o.PriceOut) AS importe
            FROM axis.operations o
            WHERE o.OperType = 2
              AND o."Date" >= CAST(? AS DATE)
              AND o."Date" < CAST(? AS DATE) + INTERVAL '1 day'
              AND o.CurrencyID IN (
                  SELECT ID FROM axis.currencies WHERE upper(trim(Currency)) = 'USD'
              )
            GROUP BY 1
            ORDER BY 1
        `);
        try {
            const resultado = await consulta.query(fechaInicio, fechaFin);
            return resultado.toArray().map(fila => ({
                inicio: String(fila.inicio),
                lineas: Number(fila.lineas),
                incompletas: Number(fila.incompletas),
                importe: fila.importe == null ? null : Number(fila.importe)
            }));
        } finally {
            await consulta.close();
        }
    } finally {
        await conexion.close();
    }
}
