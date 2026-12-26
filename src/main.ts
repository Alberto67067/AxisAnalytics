import { resumenVentas, ventasPorMoneda, ventasPorPeriodo, type Periodo } from "./consultas";
import { iniciarDB } from "./database";
import { consultar, importar, type Resumen } from "./importador";

const estado = document.getElementById("estado");
const input = document.getElementById("respaldo");

if (!estado || !(input instanceof HTMLInputElement)) {
    throw new Error("Revisa los elementos estado y respaldo en index.html");
}

const detalle = document.createElement("section");
input.after(detalle);
estado.setAttribute("role", "status");
input.disabled = true;
estado.textContent = "Abriendo DuckDB…";

function mostrarResumen(resumen: Resumen) {
    const numero = (n: number) => n.toLocaleString("es-ES");
    const titulo = document.createElement("h2");
    titulo.textContent = numero(resumen.guardadas) + " filas guardadas";

    const nota = document.createElement("p");
    nota.textContent = numero(resumen.leidas) + " registros leídos · " +
        resumen.tablas.length + " tablas · Última carga local el " +
        new Date(resumen.fecha).toLocaleString("es-ES");

    const tabla = document.createElement("table");
    const cabecera = tabla.createTHead().insertRow();
    for (const texto of ["Tabla", "Filas"]) {
        const th = document.createElement("th");
        th.textContent = texto;
        cabecera.append(th);
    }

    const cuerpo = tabla.createTBody();
    for (const item of resumen.tablas) {
        const fila = cuerpo.insertRow();
        fila.insertCell().textContent = item.tabla;
        fila.insertCell().textContent = numero(item.filas);
    }
    detalle.replaceChildren(titulo, nota, tabla);
}

iniciarDB().then(async db => {
    // Un error estadístico no debe invalidar una importación correcta.
    async function actualizarPanel(resumen: Resumen) {
        mostrarResumen(resumen);
        const ventas = document.createElement("section");
        detalle.prepend(ventas);
        const titulo = document.createElement("h2");
        titulo.textContent = "Resumen histórico de ventas";
        ventas.append(titulo);

        try {
            const datos = await resumenVentas(db);

            const periodo = document.createElement("p");
            periodo.textContent = datos.primeraFecha && datos.ultimaFecha
                ? datos.primeraFecha + " – " + datos.ultimaFecha
                : "Sin fechas de venta registradas";
            ventas.append(periodo);

            const indicadores = [
                ["Líneas de venta", datos.lineas],
                ["Valores distintos de Acct", datos.documentosDistintos],
                ["Días con ventas", datos.diasConVentas]
            ] as const;

            const tabla = document.createElement("table");
            for (const [nombre, valor] of indicadores) {
                const fila = tabla.insertRow();
                fila.insertCell().textContent = nombre;
                fila.insertCell().textContent = valor.toLocaleString("es-ES");
            }
            ventas.append(tabla);

            // Cada moneda tiene su propio total. Las líneas incompletas se señalan.
            const totales = await ventasPorMoneda(db);
            for (const total of totales) {
                const fila = tabla.insertRow();
                const etiqueta = total.incompletas ? "Ventas parciales" : "Ventas registradas";
                fila.insertCell().textContent = etiqueta + " (" + total.moneda + ")";
                const cifras = Number.isInteger(total.decimales) &&
                    total.decimales >= 0 && total.decimales <= 10 ? total.decimales : 2;
                fila.insertCell().textContent = total.importe === null
                    ? "Sin importe disponible"
                    : total.importe.toLocaleString("es-ES", {
                        minimumFractionDigits: cifras,
                        maximumFractionDigits: cifras
                    });
                if (total.incompletas) {
                    const aviso = document.createElement("p");
                    aviso.textContent = total.moneda + ": faltan cantidad o precio en " +
                        total.incompletas + " líneas.";
                    ventas.append(aviso);
                }
            }
            if (datos.primeraFecha && datos.ultimaFecha) {
                montarPeriodos(db, ventas, datos.primeraFecha, datos.ultimaFecha);
            }
        } catch {
            const aviso = document.createElement("p");
            aviso.textContent = "No se pudo completar el resumen de ventas. Revisa consultas.ts.";
            ventas.append(aviso);
        }
    }

    // Al volver a abrir la app, recuperar el resumen sin leer el respaldo.
    let actual = await consultar(db);
    if (actual) await actualizarPanel(actual);
    estado.textContent = actual
        ? "Base local abierta. Puedes consultar la última carga."
        : "Selecciona un respaldo completo de AxisPOS.";
    input.disabled = false;

    input.addEventListener("change", async () => {
        const archivo = input.files?.[0];
        if (!archivo) return;
        input.value = "";

        if (actual && !window.confirm(
            "¿Actualizar con este respaldo completo del mismo negocio? " +
            "Si es anterior, la copia local perderá los cambios posteriores."
        )) return;

        input.disabled = true;
        estado.textContent = "Comprobando el archivo…";
        const inicio = performance.now();

        try {
            // El importador coordina el lector, la selección, el esquema y los lotes.
            const resultado = await importar(db, archivo, mensaje => {
                estado.textContent = mensaje;
            });
            const segundos = (performance.now() - inicio) / 1000;
            actual = resultado.resumen;
            await actualizarPanel(actual);
            estado.textContent = resultado.mensaje + " · " + segundos.toFixed(2) + " s";
        } catch (error) {
            // No mostrar registros del negocio que puedan aparecer en errores de COPY.
            const incompleto = error instanceof Error && error.message === "Respaldo incompleto";
            estado.textContent = incompleto
                ? "Respaldo incompleto. La carga se canceló."
                : "Error al importar. Revisa el formato del respaldo y el espacio disponible.";
            // Volver a consultar lo que realmente quedó confirmado en la base.
            try {
                actual = await consultar(db);
                if (actual) await actualizarPanel(actual);
                else detalle.replaceChildren();
            } catch {
                estado.textContent += " No se pudo verificar la base. Recarga la página.";
                return;
            }
        }
        input.disabled = false;
    });
}).catch(() => {
    estado.textContent = "No se pudo abrir DuckDB. Cierra otras pestañas de la app y recarga.";
});

// Los filtros solo afectan a esta sección. El resumen histórico permanece visible.
function montarPeriodos(db: Awaited<ReturnType<typeof iniciarDB>>, panel: HTMLElement,
                        primera: string, ultima: string) {
    const iso = (fecha: string) => fecha.split("/").reverse().join("-");
    const inicio = iso(primera), fin = iso(ultima);
    const dinero = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const zona = document.createElement("section");
    // Plantilla fija. Los valores del respaldo se insertan con textContent.
    zona.innerHTML = `
        <h2>Ventas por período · USD</h2>
        <form style="display:flex;flex-wrap:wrap;gap:12px;align-items:end">
            <label>Desde<br><input type="date" name="desde" required></label>
            <label>Hasta<br><input type="date" name="hasta" required></label>
            <label>Agrupar por<br><select name="periodo">
                <option value="dia">Día</option><option value="semana">Semana</option>
                <option value="mes" selected>Mes</option><option value="trimestre">Trimestre</option>
                <option value="año">Año</option>
            </select></label>
            <button type="submit">Aplicar</button>
            <button type="button">Todo el historial</button>
        </form>
        <p role="status"></p>
        <div style="max-height:350px;overflow:auto">
            <table style="width:100%">
                <thead><tr><th>Período</th><th>Líneas</th><th>Importe (USD)</th></tr></thead>
                <tbody></tbody>
            </table>
        </div>
        <small>Solo períodos con ventas en USD. Las semanas empiezan el lunes. Los períodos parciales incluyen únicamente las fechas elegidas.</small>`;
    panel.append(zona);
    const formulario = zona.querySelector("form")!;
    const desde = formulario.elements.namedItem("desde") as HTMLInputElement;
    const hasta = formulario.elements.namedItem("hasta") as HTMLInputElement;
    const selector = formulario.querySelector("select")!;
    const texto = zona.querySelector("p")!;
    const cuerpo = zona.querySelector("tbody")!;
    desde.value = inicio;
    hasta.value = fin;

    let version = 0;
    async function actualizar() {
        const solicitud = ++version;
        cuerpo.replaceChildren();
        const periodo = selector.value as Periodo;
        const a = desde.value, b = hasta.value;
        if (!a || !b || a > b) {
            texto.textContent = "Selecciona un intervalo de fechas válido.";
            return;
        }
        texto.textContent = "Consultando ventas…";
        try {
            const datos = await ventasPorPeriodo(db, periodo, a, b);
            if (solicitud !== version) return;
            if (!datos.length) {
                texto.textContent = "Sin ventas en USD en estas fechas.";
                return;
            }
            let total = 0, faltantes = 0, lineas = 0;
            const fragmento = document.createDocumentFragment();
            for (const dato of datos) {
                const fecha = dato.inicio.split("-").reverse().join("/");
                const anio = dato.inicio.slice(0, 4), mes = dato.inicio.slice(5, 7);
                const etiqueta = {
                    dia: fecha, semana: "Lunes " + fecha, mes: mes + "/" + anio,
                    trimestre: "T" + Math.ceil(Number(mes) / 3) + " " + anio, año: anio
                }[periodo];
                const fila = document.createElement("tr");
                fila.insertCell().textContent = etiqueta;
                fila.insertCell().textContent = dato.lineas.toLocaleString("es-ES");
                fila.insertCell().textContent = dato.importe === null ? "Sin importe" :
                    dinero.format(dato.importe) + (dato.incompletas ? " *" : "");
                fragmento.append(fila);
                total += dato.importe ?? 0;
                faltantes += dato.incompletas;
                lineas += dato.lineas;
            }
            cuerpo.append(fragmento);
            texto.textContent = (lineas === faltantes ? "Sin importes disponibles" :
                (faltantes ? "Subtotal" : "Total") + " del intervalo: " + dinero.format(total) + " USD") +
                (faltantes ? " · * Líneas sin cantidad o precio: " + faltantes : "");
        } catch {
            if (solicitud === version) texto.textContent = "Error al consultar el período.";
        }
    }
    formulario.onsubmit = evento => { evento.preventDefault(); void actualizar(); };
    formulario.onchange = () => { void actualizar(); };
    formulario.querySelector<HTMLButtonElement>('button[type="button"]')!.onclick = () => {
        desde.value = inicio;
        hasta.value = fin;
        void actualizar();
    };
    void actualizar();
}
