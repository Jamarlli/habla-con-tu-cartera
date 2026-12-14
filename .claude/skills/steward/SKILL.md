---
name: steward
description: Cómo cuidar un PR abierto de «Habla con tu cartera»: qué comprobaciones cuentan y qué se deja a Javier.
user-invocable: false
disable-model-invocation: true
---

- Comprobaciones que cuentan, desde la raíz y con `node` directo (en Git Bash `npx` falla):
  - `node node_modules/typescript/bin/tsc --noEmit -p .` sin salida;
  - `node node_modules/vitest/vitest.mjs run`, todos en verde;
  - `node --import tsx scripts/humo.ts stdio` con «todo bien»;
  - si se toca `src/`: `node node_modules/typescript/bin/tsc -p tsconfig.build.json` y `dist/` en el commit (se versiona para `npx`);
  - si se toca el Worker o los datos: `scripts/empaquetar.ts` y la receta de `verify/funciones/worker.md`.
- Una cifra del reto que cambia es un fallo hasta que el oráculo (`test/oraculo.py`) diga lo mismo. No se cambia el test para que pase.
- Fallos intermitentes: no debería haber (todo es determinista y sin red). Si un test falla a veces, se investiga; no se reintenta hasta que pase.
- Desplegar (`wrangler deploy`) y hacer público el repo se hacen con el visto bueno de Javier.
- Para Javier: el texto del README y del correo, el tono de las respuestas y cualquier cambio de alcance.
