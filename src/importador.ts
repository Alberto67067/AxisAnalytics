import type { AsyncDuckDB } from "@duckdb/duckdb-wasm";
import { leerLineas } from "./lector";
import { obtenerTablas, type Tabla } from "./esquema";
import { seleccionar } from "./seleccion";
import { generarSQL, identificador } from "./creadorTablas";
import { convertirLote, nulo } from "./lote";

const MAX_FILAS = 4000;
const MAX_CARACTERES = 4_000_000;
const codificador = new TextEncoder();
const activos = new WeakSet<AsyncDuckDB>();

export interface Resumen {
    firma: string;
    fecha: string;
    leidas: number;
    guardadas: number;
    tablas: { tabla: string; filas: number }[];
}

async function huella(datos: ArrayBuffer) {
    const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", datos));
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function interpretarEsquema(linea: string) {
    const inicio = linea.indexOf("<xs:schema");
    const cierre = "</xs:schema>";
    const fin = linea.indexOf(cierre);
    if (inicio < 0 || fin <= inicio) throw Error("Falta el esquema de AxisPOS");
    const texto = linea.slice(inicio, fin + cierre.length);
    const xml = new DOMParser().parseFromString(texto, "application/xml");
    if (xml.querySelector("parsererror")) throw Error("Esquema XML inválido");
    return obtenerTablas(xml);
}

// Permite mostrar la última carga al volver a abrir la aplicación.
export async function consultar(db: AsyncDuckDB): Promise<Resumen | null> {
    const con = await db.connect();
    try {
        await con.query("CREATE TABLE IF NOT EXISTS main.estado (datos VARCHAR)");
        const r = await con.query("SELECT datos FROM main.estado");
        return r.numRows ? JSON.parse(r.get(0)!.datos) : null;
    } finally {
        await con.close();
    }
}

// Usar solo respaldos completos del mismo negocio. Se mantiene una copia vigente.
export async function importar(
    db: AsyncDuckDB,
    archivo: File,
    progreso: (mensaje: string) => void = () => {}
) {
    if (activos.has(db)) throw Error("Ya hay una importación en curso");
    activos.add(db);
    try {
        const anterior = await consultar(db);
        // Archivos grandes: evitar cargar todo el archivo para comparar su firma.
        const firma = archivo.size <= 64 * 1024 * 1024
            ? await huella(await archivo.arrayBuffer()) : "";
        if (firma && anterior?.firma === firma) {
            return { resumen: anterior, mensaje: "Archivo idéntico. Sin cambios." };
        }
        return await procesar(db, archivo, firma, progreso);
    } finally {
        activos.delete(db);
    }
}

async function procesar(
    db: AsyncDuckDB, archivo: File, firma: string, progreso: (mensaje: string) => void
) {
    const con = await db.connect();
    const lineas = leerLineas(archivo);
    let transaccion = false;
    try {
        const primera = await lineas.next();
        const segunda = await lineas.next();
        if (primera.done || segunda.done || !/^\d+$/.test(primera.value.trim())) {
            throw Error("Cabecera incorrecta");
        }
        const esperado = Number(primera.value);
        if (!Number.isSafeInteger(esperado) || esperado < 1) throw Error("Cantidad inválida");
        const todas = interpretarEsquema(segunda.value);
        const conocidas = new Set(todas.map(t => t.nombre));
        const tablas = seleccionar(todas);
        const indice = new Map(tablas.map(t => [t.nombre, t]));
        const conteos = new Map<string, number>();
        const bloques = new Map<string, number>();
        const previos = new Map<string, string>();
        const nuevasFirmas: string[] = [];
        let leidas = 0, guardadas = 0, escritos = 0, reutilizados = 0;

        // Una transacción incluye estructura, datos, firmas y resumen.
        await con.query("BEGIN TRANSACTION");
        transaccion = true;
        await con.query("CREATE SCHEMA IF NOT EXISTS axis");
        await con.query("CREATE TABLE IF NOT EXISTS main.bloques (clave VARCHAR, firma VARCHAR)");
        const hashes = await con.query("SELECT clave, firma FROM main.bloques");
        for (const r of hashes.toArray()) previos.set(r.clave, r.firma);

        for (const tabla of tablas) {
            await con.query(generarSQL(tabla));
            const estructura = await con.query("DESCRIBE axis." + identificador(tabla.nombre));
            const campos = estructura.toArray().map(r => r.toJSON());
            const nombres = ["_bloque", ...tabla.columnas.map(c => c.nombre)];
            if (campos.length !== nombres.length ||
                campos.some((c, i) => c.column_name !== nombres[i]) ||
                campos[0]?.column_type !== "INTEGER" || campos[0]?.null !== "NO") {
                throw Error("Estructura incompatible en axis." + tabla.nombre);
            }
        }

        let actual: Tabla | undefined;
        let lote: string[] = [];
        let caracteres = 0;

        async function guardarLote() {
            if (!actual || !lote.length) return;
            const tabla = actual;
            const nombre = tabla.nombre;
            const id = bloques.get(nombre) ?? 0;
            const clave = nombre + ":" + id;
            const texto = JSON.stringify(tabla) + "\n" + lote.join("\n");
            const hash = await huella(codificador.encode(texto).buffer);
            bloques.set(nombre, id + 1);
            nuevasFirmas.push("('" + clave.replaceAll("'", "''") + "','" + hash + "')");

            if (previos.get(clave) === hash) {
                reutilizados++;
            } else {
                const destino = "axis." + identificador(nombre);
                const csv = convertirLote(tabla, lote, id);
                if (previos.has(clave)) {
                    await con.query("DELETE FROM " + destino + " WHERE _bloque = " + id);
                }
                await db.registerFileText("lote.csv", csv);
                try {
                    await con.query("COPY " + destino +
                        " FROM 'lote.csv' (FORMAT CSV, HEADER FALSE, DELIMITER ',', NULL '" + nulo + "')");
                } finally {
                    await db.dropFile("lote.csv");
                }
                escritos++;
            }

            guardadas += lote.length;
            conteos.set(nombre, (conteos.get(nombre) ?? 0) + lote.length);
            progreso(nombre + " · " + leidas + " / " + esperado);
            lote = [];
            caracteres = 0;
        }

        // Todas las filas cuentan para validar el respaldo. Solo se convierten las elegidas.
        for await (const linea of lineas) {
            const nombre = linea.slice(1, linea.indexOf(">"));
            if (!linea.startsWith("<") || !conocidas.has(nombre) ||
                !linea.endsWith("</" + nombre + ">")) {
                throw Error("Registro no reconocido en la fila " + (leidas + 1));
            }
            if (++leidas > esperado) throw Error("Más registros de los declarados");
            const tabla = indice.get(nombre);
            if (!tabla) continue;
            if (actual !== tabla || lote.length >= MAX_FILAS || caracteres >= MAX_CARACTERES) {
                await guardarLote();
            }
            actual = tabla;
            lote.push(linea);
            caracteres += linea.length;
        }
        if (leidas !== esperado) throw Error("Respaldo incompleto");
        await guardarLote();
        if (!conteos.get("operations")) throw Error("Sin operaciones. Se cancela la carga.");

        const resumen: Resumen = {
            firma, fecha: new Date().toISOString(), leidas, guardadas, tablas: []
        };
        for (const t of tablas) {
            const destino = "axis." + identificador(t.nombre);
            const limite = bloques.get(t.nombre) ?? 0;
            // Si el archivo nuevo contiene menos bloques, quitar los sobrantes.
            if (previos.has(t.nombre + ":" + limite)) {
                await con.query("DELETE FROM " + destino + " WHERE _bloque >= " + limite);
            }
            const resultado = await con.query("SELECT count(*) AS n FROM " + destino);
            const filas = Number(resultado.get(0)?.n);
            if (filas !== (conteos.get(t.nombre) ?? 0)) throw Error("Conteo distinto en " + t.nombre);
            resumen.tablas.push({ tabla: t.nombre, filas });
        }

        await con.query("DELETE FROM main.bloques");
        await con.query("INSERT INTO main.bloques VALUES " + nuevasFirmas.join(","));
        await con.query("DELETE FROM main.estado");
        const guardar = await con.prepare("INSERT INTO main.estado VALUES (?)");
        try {
            await guardar.query(JSON.stringify(resumen));
        } finally {
            await guardar.close();
        }
        await con.query("COMMIT");
        transaccion = false;

        let mensaje = escritos + " bloques escritos · " + reutilizados + " reutilizados";
        try {
            await con.query("CHECKPOINT");
            await db.flushFiles();
        } catch {
            mensaje += ". Cambio confirmado, pero verifica la persistencia al reabrir.";
        }
        return { resumen, mensaje };
    } catch (error) {
        if (transaccion) await con.query("ROLLBACK");
        throw error;
    } finally {
        await con.close();
        await lineas.return(undefined);
    }
}
