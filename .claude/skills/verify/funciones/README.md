# Mapa de funciones

Lo que el usuario puede preguntarle a su asistente, y cómo comprobarlo llamando a las herramientas como lo hace el asistente.

## Punto de partida

- Datos: `data/reto` (77 movimientos del 17-11-2025 al 30-10-2026, 6 informes de estrategia y un informe de otro cliente).
- Servidor por stdio con `scripts/llamar.ts stdio …` o `scripts/humo.ts stdio`, salvo que la receta diga Worker.
- Las cifras esperadas salen del oráculo en Python (`test/fixtures/esperado-reto.json`). Si no coinciden, es un fallo del producto: no cambies la receta.

## Convenciones

- Cada respuesta trae `datos`, `fuentes`, `a_fecha` y `avisos`. Comprueba las cuatro cosas, no solo la cifra.
- Una herramienta que falla devuelve error MCP y `llamar.ts` sale con exit 1.
- Si una receta no se puede seguir (falta un dato de partida), apunta el comando y el motivo; no la des por buena por otro camino.

## Funciones

- [Cifras de la cartera](cifras.md): patrimonio, posiciones, rentabilidad y realizadas.
- [Lo que dice el banco](banco.md): búsqueda en informes y opinión del banco con citas.
- [Otros datos](otros-datos.md): cargar otro Excel y otros PDF con `--datos`.
- [Servidor web](worker.md): el Worker por HTTP.
