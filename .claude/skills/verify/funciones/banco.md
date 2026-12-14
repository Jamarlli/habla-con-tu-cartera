# Lo que dice el banco

El cliente pregunta qué opina el banco de un producto o tema, y recibe pasajes de los informes con documento y página, sin consejo personal.

## Partes

- `buscar`: pasajes de los informes de estrategia, con documento y página.
- `opinion-producto`: lo que dice el banco de un producto de la cartera, con la posición del cliente.
- `sin-resultados`: un tema que no sale en los informes lo dice así.
- `otro-cliente`: el informe de otro cliente nunca sale por defecto.

## Cómo se llega (como usuario)

- «¿Qué opina el banco de los semiconductores?», «¿Qué dice el banco de la renta fija?», «¿Debería vender…?».

## Cómo se maneja

Requisitos: diagnóstico de stdio en verde.

- **Buscar.** `node --import tsx scripts/llamar.ts stdio search_documents '{"consulta":"duracion"}'` → los dos primeros pasajes son de `03_Orvenza_Nota_Renta_Fija_noviembre_2026` (páginas 5 y 1).
- **Opinión de un producto.** `… llamar.ts stdio get_bank_view '{"isin":"semiconductores"}'` → `producto.isin` `IE00BMC38736`, pasajes del documento `04_Orvenza_Comite_Inversiones_18nov2026`, el valor de la posición (3792.36) y un aviso de que no es una recomendación.
- **Sin resultados.** `… llamar.ts stdio search_documents '{"consulta":"criptomonedas dogecoin"}'` → `pasajes` vacío y un aviso «Los informes no dicen nada sobre…».
- **Otro cliente.** En ninguna de las salidas anteriores aparece `"documento": "Informe de la cartera"`.

## Trampas

- Sin `documentos`, solo se busca en los informes de estrategia y en informes de cartera que sean de este cliente.
- Las páginas son las del PDF, empezando en 1.
- Algunas palabras («interés») no salen en ningún informe del reto: un resultado vacío puede ser correcto.
