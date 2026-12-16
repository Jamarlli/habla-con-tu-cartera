# Otros datos

Quien prueba el servidor puede cargar su propio Excel de movimientos y sus PDF con `--datos <carpeta>`, en local.

## Partes

- `cargar`: lee los Excel o CSV de movimientos de la carpeta (uno por bróker) (ignora `~$*.xlsx`) y todos los PDF, también en subcarpetas.
- `cabeceras`: acepta sinónimos y otro orden de columnas.
- `sin-ficha`: un producto sin ficha en el catálogo sale como «sin clasificar».
- `instalado`: lo mismo con el paquete instalado (lo que hace `npx`).

## Cómo se llega (como usuario)

- `npx -y github:Jamarlli/habla-con-tu-cartera --datos <carpeta>` como servidor MCP de su asistente.

## Cómo se maneja

Requisitos: una carpeta temporal fuera del repo (en el scratchpad) con un `.xlsx` de cabeceras «Fecha operación, Operación, Nombre, Código ISIN, Títulos, Valor liquidativo, Moneda, Importe, Gastos, IRPF», sin hoja de cuenta, y una copia de `data/reto/Informes de estrategia/04_*.pdf`. Créalo con SheetJS (`XLSX.write(wb, {type:"buffer"})` y `writeFileSync`; `XLSX.writeFile` falla en ESM).

- **Cargar.** `node --import tsx scripts/humo.ts stdio <carpeta>` → stderr «N movimientos y 1 documentos de <carpeta>», un «ok» por herramienta y «todo bien».
- **Sin cuenta.** `… llamar.ts stdio get_overview --datos <carpeta>` → `"cuenta": "El Excel no trae hoja de datos de la cuenta."`.
- **Sin ficha.** `… llamar.ts stdio get_allocation '{"por":"region"}' --datos <carpeta>` → un grupo «sin clasificar» si hay un ISIN que no está en `data/catalogo.json`.
- **Instalado.** En una carpeta vacía del scratchpad, `npm pack <repo>` e `npm install <tgz>` (desde PowerShell); después `HUMO_BIN=<carpeta>/node_modules/habla-con-tu-cartera/dist/mcp-stdio.js node --import tsx scripts/humo.ts stdio` → «todo bien».

## Trampas

- `dist/` se versiona: si cambiaste `src/`, ejecuta antes `node node_modules/typescript/bin/tsc -p tsconfig.build.json`, o el paquete instalado tendrá el código viejo.
- Cada Excel o CSV de la carpeta cuenta como un bróker: no dejes en ella dos extractos del mismo.
- `npx github:` solo funciona si el repo es público.
