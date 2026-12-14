# Cifras de la cartera

El cliente pregunta cuánto tiene, cuánto ha ganado o qué vendió, y recibe cifras exactas con su fecha y su fuente.

## Partes

- `patrimonio`: patrimonio total, efectivo y traspaso en curso a una fecha.
- `posiciones`: participaciones, coste FIFO, valor y plusvalía por producto.
- `rentabilidad`: ganancia y rentabilidad de un periodo; no anualiza menos de un año.
- `realizadas`: ventas con resultado FIFO y traspasos sin tributar.
- `fecha-invalida`: una fecha mal escrita da un error claro.

## Cómo se llega (como usuario)

- «¿Cuánto vale mi cartera?», «¿Qué fondos tengo?», «¿Cuánto he ganado?», «¿Qué he vendido?», «¿Cuánto tenía el 16 de abril?».

## Cómo se maneja

Requisitos: diagnóstico de stdio en verde.

- **Patrimonio al corte.** `node --import tsx scripts/llamar.ts stdio get_positions` → `"patrimonio_eur": 28910.05`, `"efectivo_eur": 927`, 5 posiciones, `a_fecha` `2026-10-30`.
- **Traspaso en curso.** `… llamar.ts stdio get_positions '{"fecha":"2026-04-16"}'` → `"traspasos_en_curso_eur": 4459.01`, `"patrimonio_eur": 23663.1`.
- **Precio antiguo.** `… llamar.ts stdio get_positions '{"fecha":"2026-08-31"}'` → un aviso que dice «hace 31 días».
- **Rentabilidad.** `… llamar.ts stdio get_performance` → `"dias": 347`, `"ganancia_eur": 4710.05`, `tir_anual_pct` null y el texto del método.
- **Realizadas.** `… llamar.ts stdio get_realized_gains` → ventas con ganancia −8.07, 894.01 y −43.42 (total 842.52) y un traspaso con `tributa: false`.
- **Fecha inválida.** `… llamar.ts stdio get_positions '{"fecha":"no-fecha"}'` → exit 1 y «Fecha no válida: «no-fecha». Usa aaaa-mm-dd.».

## Trampas

- No hay cotizaciones de hoy: cada producto se valora con su último precio del Excel. Una fecha posterior al 30-10-2026 se recorta al corte y lo avisa.
- `llamar.ts` escribe en stderr la línea de carga del servidor; filtra stdout si comparas JSON.
- Los números van en JSON con punto decimal; la redacción en castellano la hace el asistente, no el servidor.
