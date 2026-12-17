# Servidor web

La URL pública sirve el MCP por HTTP sin sesiones, una página que explica cómo conectarlo y un punto de salud.

## Partes

- `mcp`: `POST /mcp` responde a 19 herramientas (las 22 menos find_files, load_files y load_example, que solo tienen sentido en local); `GET /mcp` da 405.
- `pagina`: `/` explica cómo conectarlo.
- `salud`: `/salud` dice cuántos movimientos tiene cargados.

## Cómo se llega (como usuario)

- Pega `https://habla-con-tu-cartera.jamarlli.workers.dev/mcp` como conector personalizado en Claude, o abre la URL raíz en el navegador.

## Cómo se maneja

Requisitos: `wrangler dev --port 8799` arrancado por esta verify y `/salud` en verde (ver SKILL.md).

- **MCP.** `node --import tsx scripts/humo.ts http http://localhost:8799/mcp` → 19 «ok», «GET /mcp → 405» y «todo bien».
- **Seguidas.** Cinco `curl -s -X POST http://localhost:8799/mcp -H "content-type: application/json" -H "accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_positions","arguments":{}}}'` → las cinco con `"result"`.
- **Página.** `curl -s http://localhost:8799/` → HTML con la URL `/mcp` y «77 movimientos».
- **Desplegado.** Lo mismo contra `https://habla-con-tu-cartera.jamarlli.workers.dev`, solo lectura.

## Trampas

- `wrangler dev` no aplica el límite de CPU del plan gratuito (~10 ms por petición). La cartera se construye al cargar el módulo; si alguien la mueve a dentro de `fetch`, en local seguirá funcionando y en producción puede fallar con el error 1102. Compruébalo contra la URL desplegada.
- Si cambiaste datos o la lectura de documentos, regenera `src/generated/datos.json` antes de arrancar.
- `wrangler deploy` publica: no forma parte de verificar.
