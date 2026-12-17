---
name: verify
description: Arranca el servidor MCP «Habla con tu cartera» de verdad (por stdio en local, como Worker con wrangler dev o contra la URL desplegada), le llama a las herramientas con el cliente MCP oficial como haría el asistente del usuario y guarda la salida como prueba. Úsala antes de dar por hecho cualquier cambio en src/, data/ o el Worker.
---

# Verificar «Habla con tu cartera»

El usuario no toca este repo directamente: conecta su asistente (Claude, ChatGPT…) a un servidor MCP y le hace preguntas. Hay tres formas de servirlo, con el mismo código:

1. **stdio en local** (`src/mcp-stdio.ts`, o `dist/mcp-stdio.js` tras instalar con npx). La principal para comprobar.
2. **Worker en local** con `wrangler dev` (`src/worker.ts`, datos empaquetados en `src/generated/datos.json`).
3. **Worker desplegado**: `https://habla-con-tu-cartera.jamarlli.workers.dev/mcp`. Solo se lee; desplegar es otra decisión.

En Git Bash, `npx` y los `.cmd` fallan («""node"" no se reconoce»). Usa siempre `node` directamente, como abajo. Todo desde la raíz del repo.

## Arrancar

- **stdio**: no hace falta arrancar nada aparte; los ayudantes lanzan el servidor como proceso hijo y lo cierran al acabar. Con otros datos, añade `--datos <carpeta>` (uno o varios Excel o CSV de movimientos, uno por bróker, y los PDF que haya).
- **Worker en local**: si cambiaste `data/reto` o la lectura de PDF/Excel, regenera antes `node --import tsx scripts/empaquetar.ts data/reto`. Después, en segundo plano y en un puerto propio para no chocar con otra copia:
  `node node_modules/wrangler/bin/wrangler.js dev --port 8799 > .verify/<fecha>/wrangler.log 2>&1`
  Está lista cuando `curl -s http://localhost:8799/salud` devuelve `{"ok":true,"movimientos":77}` (no basta con que el puerto responda).
- **Parar**: el Worker se para con la tarea en segundo plano que lo arrancó (su ID), nunca matando procesos por nombre: otra sesión puede tener su `wrangler dev`.

## Diagnóstico (solo lectura)

- stdio: `node --import tsx scripts/llamar.ts stdio get_overview` → exit 0; en stderr «77 movimientos y 7 documentos de …\data\reto»; en la salida, `"titular": "Lucía M. (cliente ficticia)"` y un aviso de que «Informe de la cartera» es de otro cliente.
- Worker: `curl -s http://localhost:8799/salud` → `{"ok":true,"movimientos":77}`. Si el puerto responde pero `/salud` no, no es nuestra copia: no la manejes.
- Desplegado: `curl -s https://habla-con-tu-cartera.jamarlli.workers.dev/salud`.
- Tipos: `node node_modules/typescript/bin/tsc --noEmit -p .` sin salida.

## Manejar

Dos ayudantes, ambos con el cliente MCP oficial (`@modelcontextprotocol/sdk`):

- `node --import tsx scripts/humo.ts stdio [carpeta]` o `… humo.ts http <url>/mcp`: lista las herramientas (deben ser 22; 19 en la web, que no ofrece find_files, load_files ni load_example), llama a todas con argumentos típicos y, en HTTP, comprueba que `GET /mcp` da 405. Termina con «todo bien» y exit 0, o «N fallos» y exit 1. Con `HUMO_BIN=<ruta>/dist/mcp-stdio.js` prueba un binario ya instalado en vez del código fuente.
- `node --import tsx scripts/llamar.ts <stdio|url> <herramienta> '<json>' [--datos carpeta]`: llama a una herramienta con los argumentos que quieras y escribe su JSON. Exit 1 si la herramienta da error (por ejemplo, validación).

Las recetas por función están en [funciones/README.md](funciones/README.md).

Tests (`node node_modules/vitest/vitest.mjs run`, 40 o más) comprueban el cálculo, pero no sustituyen a esta verify: no pasan por el protocolo MCP.

Las evals con un modelo de verdad (`node --import tsx evals/correr.ts evals/propias.yaml`) usan el `claude` instalado y gastan cuota: mira `~/.claude/secondbrain/uso.json` antes y no las lances para comprobar un cambio pequeño. Si responden «OAuth session expired», el login del CLI ha caducado y lo tiene que renovar Javier.

## Prueba

Guarda en `.verify/<aaaa-mm-dd-hhmm>/` (ignorado por git):

- la salida completa de `humo.ts` (stdio y, si tocaste el Worker, HTTP), con el exit code;
- la salida de `llamar.ts` de las funciones que cambiaste, con el comando delante;
- si cambiaste el Worker, `wrangler.log`.

Ejemplo: `{ echo '$ humo stdio'; node --import tsx scripts/humo.ts stdio; echo "exit $?"; } > .verify/$F/humo-stdio.txt 2>&1`.

Enséñale a Javier la salida, no el código.

## Limpiar

- Para el `wrangler dev` que arrancaste tú (por su ID de tarea).
- Borra las carpetas de datos sintéticos que creaste fuera del repo.
- No borres `.verify/`: es la prueba.

## Ayudantes

- `scripts/humo.ts`: todas las herramientas de una vez.
- `scripts/llamar.ts`: una herramienta con argumentos.
- `scripts/empaquetar.ts`: regenera los datos del Worker.
- `test/ayuda.ts` → `excel(filas, cabecera?, cuenta?)` crea un Excel sintético en memoria (para tests).
