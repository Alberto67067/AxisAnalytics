export interface Columna { nombre: string; tipo: string; nullable: boolean; autoincremental: boolean }
export interface Tabla { nombre: string; columnas: Columna[] }

export function obtenerTablas(xml: Document): Tabla[] {
    const xs = "http://www.w3.org/2001/XMLSchema";
    const choice = xml.getElementsByTagNameNS(xs, "choice")[0];
    if (!choice || xml.querySelector("parsererror")) throw Error("Esquema XML inválido");
    return Array.from(choice.children, elemento => {
        const nombre = elemento.getAttribute("name");
        const campos = elemento.getElementsByTagNameNS(xs, "sequence")[0];
        if (!nombre || !campos?.children.length) throw Error("Tabla sin definición");
        const columnas = Array.from(campos.children, campo => {
            const nombre = campo.getAttribute("name");
            const tipo = campo.getAttribute("type");
            if (!nombre || !tipo) throw Error("Columna sin nombre o tipo");
            return { nombre, tipo, autoincremental: campo.getAttributeNS("urn:schemas-microsoft-com:xml-msdata","AutoIncrement")==="true", nullable: campo.getAttribute("minOccurs") === "0" };
        });
        return { nombre, columnas };
    });
}
