import type { Tabla } from "./esquema";

export function identificador(nombre: string) {
    return '"' + nombre.replaceAll('"', '""') + '"';
}

const tipos = new Map(Object.entries({
    "xs:int": "INTEGER", "xs:long": "BIGINT", "xs:double": "DOUBLE",
    "xs:dateTime": "TIMESTAMP", "xs:string": "VARCHAR", "xs:base64Binary": "VARCHAR"
}));

export function generarSQL(tabla: Tabla) {
    const columnas = tabla.columnas.map(c => {
        const tipo = tipos.get(c.tipo);
        if (!tipo) throw Error("Tipo no soportado: " + c.tipo);
        return identificador(c.nombre) + " " + tipo + (c.nullable ? "" : " NOT NULL");
    });
    return "CREATE TABLE IF NOT EXISTS axis." + identificador(tabla.nombre) + " (_bloque INTEGER NOT NULL, " + columnas.join(", ") + ")";
}
import type { AsyncDuckDB } from "@duckdb/duckdb-wasm";
export async function crearTablas(db: AsyncDuckDB, tablas: Tabla[]) {
 const conexion=await db.connect();
 try {
 await conexion.query("BEGIN TRANSACTION");
 await conexion.query("CREATE SCHEMA IF NOT EXISTS axis;");
 for(const t of tablas) await conexion.query(generarSQL(t));
 await conexion.query("COMMIT");
 } catch(e){await conexion.query("ROLLBACK");throw e} finally{await conexion.close()}
}
