import type { Tabla } from "./esquema";

// COPY debe recibir este mismo marcador en su opción NULL.
export const nulo = "__AXIS_NULL_6942__";

function campos(linea: string, tabla: string): Map<string, string> {
    const datos = new Map<string, string>();
    const apertura = "<" + tabla + ">";
    const cierre = "</" + tabla + ">";

    if (!linea.startsWith(apertura) || !linea.endsWith(cierre)) {
        throw new Error("Se esperaba un registro de " + tabla);
    }

    // Ruta rápida para campos planos consecutivos. La bandera y exige
    // continuar exactamente donde terminó el campo anterior.
    if (!linea.includes("&") && !linea.includes("]]>")) {
        const patron = /<([A-Za-z_][A-Za-z_0-9]*)>([^<]*)<\/\1>/y;
        const fin = linea.length - cierre.length;
        patron.lastIndex = apertura.length;

        while (patron.lastIndex < fin) {
            const m = patron.exec(linea);
            if (!m) break;
            const nombre = m[1]!;
            if (datos.has(nombre)) throw new Error("Campo duplicado en " + tabla);
            datos.set(nombre, m[2]!);
        }
        if (patron.lastIndex === fin) return datos;
    }

    // Entidades como &amp;, espacios entre campos y etiquetas como <Code/>.
    datos.clear();
    const xml = new DOMParser().parseFromString(linea, "application/xml");
    const raiz = xml.documentElement;
    if (xml.querySelector("parsererror") || raiz.tagName !== tabla) {
        throw new Error("XML inválido en " + tabla);
    }

    for (const nodo of raiz.childNodes) {
        if (nodo.nodeType === Node.TEXT_NODE && !nodo.textContent?.trim()) continue;
        if (!(nodo instanceof Element) || nodo.childElementCount || datos.has(nodo.tagName)) {
            throw new Error("Estructura inesperada en " + tabla);
        }
        datos.set(nodo.tagName, nodo.textContent ?? "");
    }
    return datos;
}

// Produce texto CSV en memoria. No modifica DuckDB.
export function convertirLote(tabla: Tabla, filas: string[], bloque: number): string {
    if (!Number.isSafeInteger(bloque) || bloque < 0 || bloque > 2147483647) {
        throw new Error("Número de bloque inválido");
    }
    if (filas.length === 0) return "";

    const registros = filas.map(linea => {
        const datos = campos(linea, tabla.nombre);

        // El orden lo determina la tabla de destino, no el XML.
        const valores = tabla.columnas.map(columna => {
            const valor = datos.get(columna.nombre);
            if (valor === undefined || (valor === "" && columna.tipo !== "xs:string")) {
                if (!columna.nullable) {
                    throw new Error("Falta " + tabla.nombre + "." + columna.nombre);
                }
                return nulo;
            }
            if (valor === nulo) throw new Error("Conflicto con el marcador NULL");
            return '"' + valor.replaceAll('"', '""') + '"';
        });

        return bloque + "," + valores.join(",");
    });

    return registros.join("\n") + "\n";
}
