// Cada fragmento puede contener varias líneas o una parte de una línea.
export async function* leerLineas(archivo: File) {
    const lector = archivo.stream()
        .pipeThrough(new DecompressionStream("gzip"))
        .pipeThrough(new TextDecoderStream("utf-8", { fatal: true }))
        .getReader();
    let pendiente = "";
    try {
        while (true) {
            const { value, done } = await lector.read();
            if (done) break;
            const lineas = (pendiente + value).split(/\r\n|\r|\n/);
            pendiente = lineas.pop() ?? "";
            if (pendiente.length > 16_777_216) throw Error("Línea demasiado larga");
            for (const linea of lineas) if (linea.trim()) yield linea;
        }
        if (pendiente.trim()) yield pendiente;
    } finally {
        await lector.cancel();
    }
}
