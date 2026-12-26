# Axis Analytics

Aplicación web para analizar las ventas de un negocio a partir de respaldos de AxisPOS (`.woback`). Procesa los datos en el navegador con TypeScript y DuckDB-Wasm, sin instalar SQL Server.

## Inicio rápido

Necesitas Node.js con npm y un navegador compatible con OPFS, como Chrome o Edge actualizado. Se recomienda Node.js 24.

Descarga o clona el repositorio. Abre una terminal en la carpeta que contiene `package.json` y ejecuta estos comandos.

```bash
npm ci
npm run dev -- --port 5173 --strictPort
```

Abre [http://localhost:5173](http://localhost:5173) y deja la terminal abierta mientras uses la aplicación. Para detenerla, pulsa `Ctrl+C`.

## Cómo usar la aplicación

1. Selecciona un respaldo completo `.woback` de AxisPOS y espera a que termine la importación.
2. Revisa el resumen de ventas y el número de filas guardadas por tabla.
3. En **Ventas por período**, elige las fechas de inicio y fin y agrupa por día, semana, mes, trimestre o año. Pulsa **Aplicar**. Para restablecer las fechas, pulsa **Todo el historial**.
4. Para actualizar los datos, selecciona un respaldo completo más reciente del mismo negocio. La aplicación reutiliza los bloques que no cambiaron.

El análisis por período muestra las ventas registradas en USD. Calcula el importe multiplicando la cantidad por el precio de salida. Un pago en CUP puede corresponder a una venta registrada en USD.

## Almacenamiento y privacidad

La aplicación mantiene una sola base local. Para recuperarla, vuelve a abrir la misma dirección y puerto con el mismo navegador y perfil. Los datos no se sincronizan entre dispositivos.

**Conserva los respaldos originales.** Borrar los datos del sitio puede eliminar la base local. Importar un respaldo antiguo o de otro negocio puede sustituir la información actual.

## Desarrollo

Ejecuta `npm run build` para comprobar los tipos de TypeScript y generar la versión de producción en `dist/`.

Incluye `package-lock.json` en el repositorio. Antes de publicar, revisa `git status` y comprueba que no se incluyan respaldos, bases locales, exportaciones con datos reales, credenciales ni la carpeta `node_modules/`.
