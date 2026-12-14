# Plan: «Habla con tu cartera» (reto de GPTadvisor)

## Objetivo

Palabras de Javier: «generar una forma (agente) de que, hablando con un LLM, el usuario pueda interactuar mediante el lenguaje con su cartera de inversión». El reto (`../material/index.html`) dice: «Haz el mejor agente que puedas para que un cliente hable con su cartera de inversión». La entrega es por correo, antes del jueves 17-12-2026 a las 23:59, y lo revisarán «con ejemplos nuevos».

**«Ejemplos nuevos» puede ser dos cosas, y el plan cubre las dos:**
- **Preguntas nuevas** sobre este material.
- **Datos nuevos**: otro Excel con el mismo formato u otros PDF.

Por eso el núcleo no puede llevar ninguna cifra ni ningún nombre de este reto. Las cifras concretas van solo en los tests. Los datos nuevos se cargan en el modo local (`--datos <carpeta>`); el modo remoto sirve el material del reto.

Decisiones de Javier que se dan por cerradas:
- **Cálculo:** el modelo no calcula. Usa herramientas deterministas para las cifras, búsqueda con citas para los PDF y un filtrado acotado de movimientos. Nada de meterlo todo en el contexto, RAG puro ni SQL o pandas libres.
- **Entrega:** un servidor MCP, desplegado también en una URL pública de Javier, y el repo público en GitHub.
- **Sin chat web con LLM propio**, porque cuesta dinero. Se prueba conectando el MCP a su propio cliente (Claude, ChatGPT, el inspector de MCP) o en local.
- **El material del reto va en el repo:** es ficticio («entidad ficticia», «cliente ficticia»).

## Material (copiado a `data/reto/`)

- **`Movimientos de la cartera.xlsx`**
  - Hoja `Movimientos`, 77 filas. Columnas:
    - Fecha;
    - Tipo: Ingreso, Retirada, Compra, Venta, Traspaso salida o Traspaso entrada;
    - ISIN, Producto, Participaciones, Precio, Divisa, Importe, Comisión y Retención IRPF;
    - Movimiento efectivo y Saldo efectivo.
  - Importe, Movimiento y Saldo son fórmulas con su valor guardado. La regla del efectivo sale de la fórmula de la columna K:
    - Compra: −(Importe + Comisión).
    - Venta: Importe − Comisión − Retención.
    - Ingreso: +Importe.
    - Retirada: −Importe.
    - Traspasos: 0.
  - Hoja `Cuenta`, con pares clave–valor: titular, perfil y reglas de comisiones, fiscalidad, precios y traspasos. Lo importante: no hay cotizaciones actuales.
- **`Informe de la cartera.pdf`**: 61 páginas, a 27-10-2026, de **otro cliente** (2.060.258,93 €, sin ISIN en el texto y con el titular anonimizado). No coincide con el Excel.
- **`Informes de estrategia/01…06.pdf`**: seis informes del comité de Orvenza, del 18-11-2026, de 4 a 8 páginas. Problemas del texto:
  - palabras partidas por un guion al final de la línea (U+2010);
  - títulos con las letras separadas;
  - abreviaturas como «EE. UU.».

## Qué se construye

Un repo nuevo `habla-con-tu-cartera/` en TypeScript, para Node ≥ 20:

```
src/core/          cálculo puro, sin E/S ni reloj (la fecha de corte entra siempre como parámetro)
  types.ts         Movimiento, Lote, Posición, Resultado<T> = {datos, fuentes, a_fecha, avisos}
  movimientos.ts   filas (array de objetos) → Movimiento[]; cabeceras por nombre con sinónimos; validación
  cuenta.ts        hoja Cuenta (opcional) → pares clave-valor; si falta, «sin datos de cuenta»
  ledger.ts        repaso en orden estable (fecha, fila) → lotes FIFO, efectivo, realizados, traspasos
  rentabilidad.ts  ganancia, rentabilidad simple, TIR
  catalogo.ts      ISIN → ficha (ver abajo); data/catalogo.json
  documentos.ts    normalización, troceado en pasajes, índice MiniSearch, clasificación de PDF
  coherencia.ts    ¿el informe PDF es de esta cartera?
src/carga-node.ts  modo local: lee la carpeta (SheetJS para el xlsx, unpdf para los PDF) → Datos
src/tools.ts       las 10 herramientas (zod) sobre el core; una sola lista para los dos servidores
src/mcp-stdio.ts   MCP local por stdio
src/worker.ts      Cloudflare Worker: MCP en /mcp y una página en / que explica cómo conectarlo
scripts/empaquetar.ts  data/reto → src/generated/datos.json (filas del Excel ya leídas + texto por página)
test/              vitest
evals/             preguntas y runner con Claude Code
```

### Carga de datos

- **Modo local (`--datos <carpeta>`):**
  - Tiene que haber exactamente un `.xlsx` en la carpeta o sus subcarpetas. Si hay cero o varios, el error lo dice.
  - Todos los `.pdf` se extraen al arrancar con `unpdf`, que funciona en Node sin DOM.
  - Un `cartera.json` opcional permite fijar a mano qué fichero es qué.
- **Clasificación de cada PDF:**
  - Es «informe de cartera» si en las primeras 3 páginas aparece alguna de estas expresiones: `informe de seguimiento`, `posición de la cartera`, `idoneidad`, `patrimonio`.
  - Si no, es «estrategia».
  - El resultado sale en `get_overview` para que se vea.
- **Modo Worker:**
  - No hay disco ni SheetJS. `scripts/empaquetar.ts` lee `data/reto` con el mismo `carga-node.ts` y escribe `src/generated/datos.json` (filas ya leídas y texto por página), que el Worker importa.
  - El núcleo, el índice y el ledger se construyen una vez por isolate, en el ámbito del módulo.
  - Un test comprueba que el `datos.json` empaquetado da las mismas cifras que la carga desde la carpeta.
- **SheetJS:** se instala desde `cdn.sheetjs.com` (0.20.3), que es la versión mantenida. Solo se usa en Node.
- **Fórmulas sin valor guardado:**
  - Si Importe está vacío, se calcula como ROUND_HALF_UP(Participaciones × Precio, 2), igual que Excel y no con el redondeo bancario.
  - Movimiento y Saldo se recalculan siempre.
  - Si la columna Saldo existe y difiere en más de 0,01 € del recálculo, se avisa y se usa el recálculo.
- **Divisa distinta de EUR:** esas filas se excluyen de los totales y se avisa. No se convierten.

### Reglas de cálculo

- **Orden:** estable por (fecha, número de fila). Ejemplo: el 30-06-2026 hay una venta y una compra de VanEck el mismo día, y se aplican en el orden de la hoja.
- **Tolerancias:**
  - Una cantidad de participaciones con |q| < 1e-6 cuenta como 0. Carmignac queda en 4,4e-16, es decir, cerrada.
  - El dinero se guarda en coma flotante y se redondea a céntimos solo al presentarlo.
  - Vender más de lo que hay (por más de 1e-6) genera un aviso: se vende lo disponible.
- **Compra:** crea un lote con fecha, participaciones, coste (Importe + Comisión) y la fila de origen.
- **Venta:** consume los lotes FIFO, con prorrateo del coste en los consumos parciales.
  - Ganancia = Importe − Comisión − coste consumido.
  - La retención se lee del Excel. Se presenta aparte y no reduce la ganancia.
- **Traspasos:**
  - **Emparejado:** cada «Traspaso salida» se une con la primera «Traspaso entrada» no emparejada posterior o del mismo día, a menos de 10 días naturales. Si la salida queda suelta o la entrada no tiene origen, se avisa. Una entrada sin origen se trata como una compra a su Importe, sin mover efectivo.
  - **Salida:** consume los lotes FIFO del fondo de origen.
  - **Entrada:** crea en el destino **un lote por cada lote consumido**, con la fecha y el coste originales. Las participaciones de entrada se reparten en proporción a las participaciones consumidas de cada lote.
  - **Orden FIFO del destino:** su cola se mantiene ordenada por fecha de adquisición original.
  - **En tránsito:** entre la salida y la entrada, la posición sale como «traspaso en curso», valorada al Importe de la salida. Así el patrimonio no baja de golpe al consultar el 16-04-2026.
  - **Plusvalía diferida:** el resultado de un traspaso (valor de salida menos coste consumido) se informa aparte de las ganancias realizadas, porque no tributa.
- **Valoración en la fecha F:** cada ISIN se valora con el último precio de operación de fecha ≤ F, y se devuelve también esa fecha.
  - Si el precio tiene más de 31 días respecto a F, se avisa: «precio de hace N días».
  - Siempre va el aviso fijo «no hay cotizaciones actuales; precio del dd-mm-aaaa».
  - Nada depende de `Date.now()`.
- **Fecha de corte por defecto:** la del último movimiento del Excel.
- **Patrimonio:** valor de las posiciones + efectivo + traspasos en curso.
- **Rentabilidad entre D y H** (por defecto, desde el primer movimiento hasta el corte):
  - Ganancia (€) = Patrimonio(H) − Patrimonio(D) − (aportaciones − retiradas en (D, H]). Si D es anterior al primer movimiento, Patrimonio(D) = 0.
  - Se suman las retenciones a la ganancia, porque son impuesto adelantado y no pérdida. Se devuelven las dos cifras: ganancia antes de retenciones y retenciones.
  - Rentabilidad simple = Ganancia / (Patrimonio(D) + aportaciones del periodo). Si el denominador es ≤ 0, no se calcula y se dice por qué.
  - TIR: XIRR con base de 365 días. Los flujos son −Patrimonio(D) en D, −aportaciones, +retiradas y +Patrimonio(H) en H. Se resuelve por bisección en [−0,99; 10].
    - Si el periodo es menor de 365 días, se da la **rentabilidad del periodo**, ((1+TIR)^(días/365) − 1), y no la anualizada, con un aviso.
    - Si no converge, se dice.
    - Si D ≥ H, devuelve un error claro.
  - El método se describe en la propia respuesta.
- **Comprobaciones genéricas en cada carga** (avisos, no cifras fijas):
  - las participaciones nunca quedan negativas;
  - el efectivo recalculado coincide con la columna Saldo;
  - la suma de las aportaciones coincide con el total de los «Ingreso»;
  - cada salida de traspaso está emparejada;
  - las fechas son válidas;
  - los tipos son conocidos.

### Catálogo (`data/catalogo.json`)

- **Datos por ISIN:**
  - tipo (fondo, ETF o ETC);
  - clase de activo;
  - región;
  - sector, si aplica;
  - `alias` en castellano: «oro», «semiconductores», «S&P 500», «renta fija euro», «bonos»…;
  - `palabras_clave` para buscar en los informes. Por ejemplo, VanEck: «semiconductores, tecnología, IA, EE. UU.»; deuda euro: «deuda pública euro, duración, renta fija»;
  - `fuente`: la URL de la ficha pública.
- **Fichas:** se rellenan el martes, a partir de las fichas públicas de los 7 ISIN del Excel. Solo los campos que diga la ficha.
- **MSCI World:** región «Global (mercados desarrollados)». No se reparte por países: eso no se sabe sin la ficha del día.
- **ISIN que no está en el catálogo:** sale «sin clasificar» en el reparto. `get_bank_view` busca entonces con las palabras del nombre del producto.

### Herramientas

Nombres en inglés y descripciones en castellano. Cada descripción repite las reglas clave: no calcular, citar la fecha y no dar consejo personal.

1. **`get_overview()`**
   - Titular y perfil, si hay hoja Cuenta, y las reglas de la cuenta.
   - Fechas: primer movimiento, corte y fecha de los últimos precios.
   - Ficheros cargados y su clasificación, con el id de cada documento.
   - Todos los avisos de coherencia.
2. **`resolve_instrument(texto)`**
   - Hace una búsqueda difusa sobre el ISIN, el nombre y los alias del catálogo. Devuelve hasta 3 candidatos con su puntuación y si están abiertos o cerrados.
   - Por debajo de un umbral, devuelve `no_encontrado` con la lista de productos de la cartera.
3. **`get_positions(fecha?)`**
   - Por posición abierta, más el traspaso en curso y el efectivo: participaciones, coste FIFO, precio y su fecha, valor, plusvalía latente y su porcentaje, y peso sobre el patrimonio (efectivo incluido).
   - Totales: valor invertido, coste, plusvalía latente, efectivo y patrimonio.
   - Las posiciones cerradas solo aparecen como lista de nombres.
   - Si la fecha es anterior al primer movimiento, avisa de que la cartera estaba vacía.
4. **`get_transactions(desde?, hasta?, tipo?, isin?, limite=50)`**
   - Devuelve las filas con su número de fila.
   - Totales por tipo: importe, comisiones y retenciones. No suma tipos distintos.
   - `tipo` acepta los 6 valores, sin distinguir mayúsculas ni tildes.
   - Dice cuántas filas hay en total si se superó el límite.
5. **`get_cash_flows(agrupar: mes|año, desde?, hasta?)`**
   - Por periodo: aportaciones, retiradas, neto y saldo de efectivo al cierre (después de compras y ventas).
   - Totales acumulados.
6. **`get_realized_gains(año?)`**
   - **Ventas:** fecha, producto, participaciones, importe, coste FIFO, ganancia, retención y si tributa (fondo con retención, o ETF y ETC).
   - **Traspasos:** plusvalía diferida, no tributa.
   - Totales separados.
7. **`get_performance(desde?, hasta?)`**: lo descrito en «Rentabilidad», con el método.
8. **`get_allocation(por: tipo|clase|region|instrumento, fecha?)`**: los pesos sobre el patrimonio, con el efectivo como categoría propia.
9. **`search_documents(consulta, documento?, max=5)`**
   - Devuelve pasajes de unos 700 caracteres con el id del documento, la página, la fecha del documento (si se puede leer de la portada) y el tipo.
   - **Sin `documento`, solo busca en los informes de estrategia.** El informe de cartera solo se consulta si se pide su id, y cada pasaje lleva el aviso de coherencia si no es de este cliente.
10. **`get_bank_view(isin?, tema?)`**
    - Con `isin`: busca con las palabras clave del catálogo (o con el nombre del producto) en los informes de estrategia. Devuelve los pasajes citados y la posición del cliente en ese instrumento.
    - Con `tema`: búsqueda libre.
    - Sin ninguno de los dos: error.
    - **Nunca da una recomendación propia.**

Todas devuelven `{datos, fuentes, a_fecha, avisos}`. Las fuentes son el fichero y la fila, o el documento y la página.

### Búsqueda en los documentos

- **Normalización** (igual en los pasajes y en la consulta):
  1. Se unen las palabras partidas por un guion (U+2010 o «-») al final de la línea.
  2. Se pasa a minúsculas y se quitan las tildes (NFD).
  3. «EE. UU.» se convierte en «eeuu».
  4. Una raíz ligera para el castellano: se quita la «-es» o la «-s» final de las palabras de más de 4 letras.
- **Pasajes:** se trocea por página en bloques de ~700 caracteres que se solapan 100.
- **Búsqueda:** MiniSearch con BM25, `fuzzy: 0.15` y `prefix: true`.

### Coherencia del informe con el Excel (`coherencia.ts`)

1. Para cada producto del Excel, se buscan en el texto del informe sus 2 palabras más distintivas (normalizadas) y su ISIN.
2. Según el resultado:
   - **«de otro cliente»:** el informe no nombra ninguno de los productos que ha tenido la cartera.
   - **«coherente»:** nombra al menos la mitad.
   - **«no verificable»:** cualquier otro caso.
3. El veredicto va a `get_overview` y a los avisos de `search_documents`.

### Contra las invenciones

- Las reglas van en tres sitios, porque no todos los clientes MCP pasan el campo `instructions` al modelo:
  - en `instructions`;
  - en la descripción de cada herramienta;
  - en los `avisos` de los resultados.
- Las reglas:
  - toda cifra sale de una herramienta;
  - la fecha de los precios se cita siempre;
  - si no hay dato (precio de hoy, un fondo que no está, fiscalidad fuera de la hoja), se responde «no tengo ese dato»;
  - nada de consejo personal: se dice lo que opina el banco, con cita, y se remite al asesor.

### MCP

- **Local:** `McpServer` de `@modelcontextprotocol/sdk` con `StdioServerTransport`.
- **Worker:** el mismo `McpServer` con `createMcpHandler` de `agents/mcp`, en modo sin estado y sin Durable Objects.
  - Rutas: POST `/mcp`; GET `/mcp` responde 405; OPTIONS con CORS; `/.well-known/*` responde 404 limpio (sin autenticación).
  - Se comprueba con varias peticiones seguidas.
- **Ejecución local sin publicar en npm:** `npx -y github:Jamarlli/habla-con-tu-cartera --datos <carpeta>` (o sin `--datos`, para usar el material del reto). `dist/` se compila en `prepare`. Se prueba el comando exacto desde una carpeta vacía. Plan B en el README: `git clone`, `npm i` y `npm run mcp`.

### Despliegue

- **Worker:** `habla-con-tu-cartera` en `jamarlli.workers.dev`, con `npx wrangler deploy`. Hay que comprobar el miércoles que wrangler tiene la sesión iniciada; si no, Javier hace el login. Es gratis.
- **MCP remoto:** de solo lectura, sin autenticación y con los datos ficticios.
- **Repo:** `Jamarlli/habla-con-tu-cartera`. Se crea privado y se hace público el jueves, con el visto bueno de Javier.

## Cómo se comprueba

1. **Cifras de referencia.** `test/oraculo.py`, con Python, openpyxl y `Decimal` con ROUND_HALF_UP, lee el xlsx por su cuenta y escribe `test/fixtures/esperado-reto.json`. Se ejecuta una vez y el JSON se versiona: vitest no necesita Python. Además, vitest fija a mano tres cifras calculadas aparte por un revisor:
   - venta del S&P 500 del 31-03: −8,07 €;
   - venta de VanEck del 30-06: +894,01 €;
   - venta del oro: −43,42 €.
2. **`npm test` con el reto.** Comprueba:
   - posiciones a 30-10-2026 (5 abiertas; Carmignac y el oro cerrados);
   - saldo de 927,00 € (tolerancia de 0,005);
   - aportaciones y retiradas;
   - los tres realizados de arriba;
   - lotes heredados del traspaso de Carmignac (fechas y costes originales) y su plusvalía diferida;
   - patrimonio el 16-04 con el traspaso en curso;
   - `get_positions` el 31-08 con precios de julio y su aviso;
   - TIR y ganancia contra el oráculo.
3. **`npm test` con Excel sintéticos** (los crea el test con SheetJS):
   - columnas en otro orden y con sinónimos;
   - filas desordenadas;
   - fórmulas sin valor guardado;
   - una venta de fondo con plusvalía y retención > 0;
   - una venta posterior a un traspaso (consume primero los lotes heredados más antiguos);
   - una venta de más;
   - un traspaso sin entrada;
   - otra divisa;
   - un descuadre de efectivo;
   - un ISIN desconocido;
   - sin hoja Cuenta.
4. **Otros tests:**
   - Coherencia: el informe del reto da «de otro cliente»; un texto sintético con los productos da «coherente».
   - Búsqueda: «semiconductores» y «duracion» encuentran sus páginas (comité, p. 1; nota de renta fija, p. 1).
   - Sin `documento`, la búsqueda nunca devuelve el informe de cartera.
   - El `datos.json` empaquetado da las mismas cifras que la carga desde la carpeta.
   - Validación: argumentos inválidos dan un error claro.
5. **Prueba rápida del MCP:**
   - Stdio: listar las 10 herramientas y llamarlas todas, con `--datos data/reto` y con una carpeta sintética, para comprobar que de verdad cambia de datos.
   - Worker con `wrangler dev`: lo mismo, con 5 peticiones seguidas.
   - La URL pública, con el inspector de MCP.
6. **Evals** (`evals/`):
   - **Preguntas:** unas 30 escritas por mí, más 15 de reserva que escribe aparte un subagente que no ve el código, antes de ajustar nada. Las de reserva solo se pasan al final.
   - **Runner:** `claude -p` con `--strict-mcp-config --mcp-config evals/mcp.json`, solo las herramientas del MCP permitidas (`--allowedTools "mcp__cartera__*"`, sin las demás), sin el CLAUDE.md del usuario (comprobaré las opciones exactas de la CLI) y `--output-format stream-json`.
   - **Puntuación automática:**
     - cada cifra esperada, con tolerancia y formatos «927,00» o «927»;
     - **cero cifras inventadas**: todo número de más de 2 cifras de la respuesta (sin contar fechas) tiene que aparecer en la salida de alguna herramienta de esa conversación;
     - las citas (documento y página) existen en el índice;
     - el comportamiento lo juzga otro `claude -p` con la pregunta, la respuesta y lo que se esperaba.
   - **Objetivo:** ≥ 90 % y 0 cifras inventadas.
   - **Coste:** unas 90 llamadas por pasada, con la suscripción de Javier. Antes de cada pasada se mira `uso.json`, y se para al 95 %.
7. **A mano:** conectar la URL `/mcp` en Claude como conector personalizado, hacer 5 preguntas y poner la captura en el README. ChatGPT solo se menciona como «compatible con MCP remoto (modo desarrollador)», sin comprobarlo, y el README lo dice así.

## Fuera

- Chat web con LLM propio.
- Cotizaciones en vivo.
- Varias carteras a la vez.
- Conversión de divisas.
- Autenticación del MCP remoto.
- Cargar datos nuevos en el MCP remoto: eso se hace en el modo local.
- Leer las tablas del informe PDF como datos: solo búsqueda con cita y coherencia.
- Rentabilidad por el método TWR (requiere precios diarios, que no hay).

## Calendario

- **Lunes 14:** core (movimientos, ledger, rentabilidad), oráculo y tests; preguntas de reserva (subagente).
- **Martes 15:** catálogo con las fichas, documentos, coherencia, herramientas y MCP local.
- **Miércoles 16:** Worker, despliegue y evals.
- **Jueves 17:** README, revisión final, repo público y correo (Javier revisa el texto).

## Cambios tras la segunda ronda de revisión (mandan sobre lo de arriba)

**Fechas, cifras y formatos**
- **Fechas:** SheetJS se lee sin `cellDates`, y los números de serie se convierten a `aaaa-mm-dd` en UTC. Todas las fechas internas son de calendario y en texto, y la aritmética de días se hace en UTC.
- **Redondeo de Excel:** se calcula como `sign(x)·round(|x|·100 + 1e-9)/100`. Con eso, 49 × 49,385 da 2419,87.
- **Precio antiguo:** el aviso salta si el precio tiene **más de 30 días** respecto a la fecha consultada. El 31-08 sí avisa del precio del 31-07.
- **Aviso de precios:** da el rango de fechas («entre el X y el Y»), y cada posición lleva la fecha de su precio.
- **Cifras ya calculadas:** las herramientas devuelven los euros redondeados a céntimos y los porcentajes ya en % con 2 decimales (campos `_eur` y `_pct`). El modelo no redondea ni calcula.
- **Saldo inicial:** si la primera fila trae un saldo que no cuadra con su movimiento, la diferencia se toma como saldo inicial (con aviso). Las participaciones anteriores al primer movimiento no se pueden conocer: vender de más da un aviso.
- **Otra divisa:** esas filas quedan fuera del ledger entero (lotes, efectivo, rentabilidad) y salen en `get_transactions` tal cual, con aviso.
- **Sin comprobación tautológica:** se elimina la de «aportaciones contra Ingreso».

**Rentabilidad**
- Patrimonio(D) es el del cierre del día anterior a D.
- La retención entra en la TIR como flujo a favor del inversor, así que la TIR y la ganancia son las dos antes de retenciones.
- Se resuelve directamente la tasa del periodo (bisección en [−0,99; 100] con la base en los días del periodo), y de ahí la anual solo si son 365 días o más.
- Se dan las dos rentabilidades simples: sobre lo aportado bruto y sobre lo aportado neto de retiradas.
- Si `hasta` es posterior al corte, se recorta al corte con aviso.

**Ganancias y traspasos**
- **Fiscalidad:** toda venta genera ganancia o pérdida patrimonial. Los traspasos no tributan. La herramienta no dice qué tributa: da la retención aplicada y la nota fiscal de la hoja Cuenta, y remite al asesor.
- **Emparejado de traspasos:** entre las entradas libres posteriores a 10 días naturales o menos, se prefiere la de importe igual (±2 %); si no hay, la primera.
- **Traspaso sin entrada:** se queda «en curso», con su valor de salida dentro del patrimonio, y se avisa.
- **Reparto:** el traspaso en curso es una categoría propia en `get_allocation`, igual que el efectivo. Así los pesos suman 100 %.

**Herramientas**
- `get_transactions`: los totales salen de todas las filas filtradas, aunque se corte por `limite`. El orden es por fecha ascendente.
- `get_cash_flows`: solo salen los periodos con movimientos. El saldo es el del último movimiento del periodo y los totales son los del rango.
- `get_positions`: las posiciones cerradas salen con su ISIN.
- `get_bank_view` con isin y tema: se buscan los dos. Si el ISIN está cerrado, se dice que ya no lo tiene; si no existe, se dice.

**Documentos**
- **Clasificación de los PDF:** es «informe de cartera» si aparecen al menos 2 de estas señales: «informe de seguimiento», «posición de la cartera», «idoneidad», «test de idoneidad», «detalle de contratos», «rentabilidad de la cartera». Se quita «patrimonio».
- **Búsqueda:** se incluye por defecto el informe de cartera **si su veredicto es «coherente»**.
- **Fecha del documento:** la primera fecha «d de mes de aaaa» de la portada; si no hay, la primera dd/mm/aaaa.
- **Coherencia:** un producto está «nombrado» si aparece su ISIN o las 4 primeras palabras de su nombre seguidas (sin lo que va entre paréntesis). Así «MSCI World» o «S&P» sueltos en otra tabla no cuentan. Comprobado: el informe del reto da «de otro cliente» con 0 de 7.
- **Normalización:**
  - solo se unen los cortes con U+2010 o con guion blando, nunca con «-» (para no juntar «4,25-4,50»);
  - «Estados Unidos» también pasa a «eeuu»;
  - el texto que se cita es el limpio (con las líneas unidas), no el normalizado.
- **Raíz de las palabras:** en vez de recortar, cada palabra se indexa con sus formas (ella misma, sin «-s» y sin «-es»). Así «intereses» encuentra «interés» y «índices» encuentra «índice».

**MCP y empaquetado**
- **MCP en el Worker:** se usa `WebStandardStreamableHTTPServerTransport` del SDK v1, sin estado (`sessionIdGenerator: undefined`, `enableJsonResponse: true`), con **un `McpServer` y un transporte nuevos por petición**. La `Cartera` (núcleo, ledger e índice) se crea una vez por isolate. Se quita la dependencia `agents`. GET `/mcp` se intercepta y responde 405.
- **Catálogo:** `data/catalogo.json` se importa de forma estática (JSON) en el Worker y en Node, sin rutas relativas al `cwd`. El material del reto en modo local se resuelve con `import.meta.url`.
- **Empaquetado y `npx`:**
  - `scripts/empaquetar.ts` (el script `indexar` de package.json pasa a llamarse `empaquetar`) genera `src/generated/datos.json`, que **se versiona**. Un test comprueba que coincide con `data/reto`.
  - `dist/` también se versiona y se quita `prepare`, para que `npx github:` no instale las devDependencies (wrangler). `dist/mcp-stdio.js` lleva shebang. Hay un `wrangler.jsonc`.
  - El jueves, con el repo ya público, se repite la prueba de `npx` sin caché.
- **`cartera.json` (opcional, en la carpeta de datos):** `{ "informeCartera": ["ruta.pdf"], "estrategia": ["ruta.pdf", …] }`, con rutas relativas a la carpeta. Solo fija la clasificación de los PDF; no cambia la regla de un solo Excel.

**Evals**
- Se ejecutan **fuera del repo** (en una carpeta temporal), con:
  - las herramientas integradas desactivadas (`--tools ""` o `--disallowedTools` de Read, Glob, Grep y Bash; se comprueba la opción exacta en `claude --help`);
  - `--strict-mcp-config`;
  - el MCP local por stdio;
  - sin cargar la configuración del usuario (`--setting-sources` o la que exista).
- **Cifras inventadas.** Toda cifra de la respuesta debe aparecer en las salidas de las herramientas de esa conversación, salvo:
  - las fechas, los años y los dígitos de un ISIN;
  - los números que forman parte de nombres propios conocidos (S&P 500, Stoxx 600).
- **Normalización de las cifras:**
  - se quitan los puntos de los miles y la coma pasa a punto;
  - se admite el redondeo a 0, 1 o 2 decimales de una cifra de la herramienta;
  - un porcentaje vale si coincide con un `_pct` o con un 0,xxxx × 100.
- **Citas:** el par (documento, página) debe haber salido en una herramienta de esa conversación.
- `uso.json` es `~/.claude/secondbrain/uso.json` (campo `rate_limits.seven_day.used_percentage`).

**Material**
- «Informe de la cartera.pdf»: se publica (decisión de Javier del lunes 14).

## Hallazgos de la revisión que se discuten (no se arreglan)

- **Títulos con las letras separadas** («O R V E N Z A»): no se recomponen. Solo afectan a la portada, y cada informe repite el título normal justo debajo.
- **Traspaso que cruza de año:** se asigna al año de la salida.
- **Movimientos en otra divisa con el importe ya en euros** (revisión de código, ronda 1): se siguen excluyendo. Sin una columna de tipo de cambio no se sabe si el importe está en euros o en la divisa; incluirlos podría sumar dólares como euros. Se avisa con las filas.
- **Ejecutor de evals** (tolerancias, signo, página de otro documento): no es parte del producto que se entrega; se deja para después de la entrega.
- **Rentabilidad (TIR) de un solo producto en un periodo** (ronda 2): no se añade. `get_positions` ya da la ganancia total de cada producto (latente + ventas + dividendos) y su % latente; una TIR por producto exige repartir el efectivo entre productos, que no tiene una respuesta única.
- **Fechas como objeto `Date` en hora local** (ronda 2): el lector pide a SheetJS los valores en bruto, que llegan como número de serie, no como `Date`; ese camino no se usa.
- **Un PDF ilegible solo se avisa por la salida de errores** (ronda 2): se deja fuera y el servidor arranca; no se repite en `get_overview`.
- **Margen de importe del ±15 % al emparejar traspasos** (ronda 4): una salida y su entrada llevan el mismo dinero (lo que se reembolsa es lo que se suscribe; si el mercado se mueve, cambian las participaciones, no el importe). Una entrada un 20 % distinta no se empareja: es más probable que sea otra operación. Una salida repartida en dos fondos sí se empareja con las dos entradas si juntas suman lo mismo; en tres o más, no.
- **Dos salidas que llegan juntas a un solo fondo, y un reparto con la segunda parte aún sin llegar** (ronda 5, ya existían): no se emparejan; se avisa en la fila y, mientras, el patrimonio cuenta el traspaso en curso y la entrada a la vez. Son casos raros en un extracto y emparejarlos a ciegas puede heredar el coste equivocado.
- **Entrada de traspaso fechada antes de la salida y vendida antes de que salga el origen** (ronda 5, ya existía): no se contempla; exige tres fechas incoherentes en la misma hoja.
- **Saldo inicial con una fila fuera de orden** (ronda 3): se toma de la primera fila por fecha. Si el banco desordena una sola fila, se avisa de que el saldo final no cuadra; no se intenta adivinar cuál es la buena.
- **Solo se lee la primera hoja con movimientos** (ronda 3): un Excel con un año por hoja no se junta. Se deja para después de la entrega.

- **«Calculadas a mano»:** el oráculo es un script del mismo autor y no es independiente. Por eso se añaden las tres cifras calculadas aparte por un revisor y las evals con preguntas de reserva.
- **ChatGPT:** no se prueba (no hay cuenta con el modo desarrollador comprobada). El README no promete más de lo probado.

## Tercera ronda de revisión (lunes 14)

Se revisó con el código ya escrito, así que cada hallazgo se comprobó contra el código y no solo contra el plan.

**Arreglado**
- Saldo inicial deducido de la columna Saldo: cuenta como patrimonio al empezar, no como ganancia (`rentabilidad` toma el patrimonio del día anterior siempre). Test en `sinteticos.test.ts`.
- Venta de más participaciones de las que hay: la ganancia usa solo la parte proporcional del importe; el efectivo, el importe entero (es lo que dice el Excel). Test.
- La hoja de movimientos se detecta con los mismos sinónimos que las columnas («Fecha operación», «Operación»…). Test.
- Señales del informe: se quita «idoneidad» suelta, que contaba dos veces con «test de idoneidad».
- Worker: la cartera se construye al cargar el módulo (~40 ms), no en la primera petición: el plan gratuito da ~10 ms de CPU por petición. Se comprueba desplegando y llamando en frío, no con `wrangler dev`.
- `import` de JSON con `with { type: "json" }` (Node ≥ 20.10).

**Ya estaba bien en el código (no se toca)**
- Aportaciones del día D: entran (intervalo [D, H]); el oráculo da 4710,05.
- Periodo que empieza antes del primer movimiento: se recorta a ese día y se avisa.
- Cortes de palabra con U+2010: la salida de unpdf conserva los saltos de línea; no queda ningún U+2010.
- Plurales: la consulta también se expande con `formas`, así que «intereses» encuentra «interés» y al revés (probado en aislado). «interés» no aparece en los informes del reto.
- `resolve_instrument` solo propone productos del Excel cargado.
- Fecha de apertura de la hoja Cuenta: sale en ISO. Avisos de carga: salen en `get_overview`. `~$*.xlsx`: se ignoran.
- Filas: son las del Excel (la cabecera es la 1).

**Decidido por Javier (lunes 14)**
- La URL pública sirve solo los datos del reto; el README y el correo explican con un comando cómo cargar otro Excel y otros PDF en local.
- «Informe de la cartera.pdf» se publica (repo y URL).

## Evals (lunes 14)

- Las evals se lanzan con `evals/correr.ts`: `claude -p` con el token de Javier (`CLAUDE_CODE_OAUTH_TOKEN`), sin herramientas integradas, desde `C:\evals-cartera-tmp` y con configuración vacía. Desde una carpeta dentro de `C:\Users\Javier` se colaba su CLAUDE.md global.
- Fallo grave encontrado gracias a ellas: el parámetro `año` de `get_realized_gains` tiene «ñ» y la API de Claude descarta la herramienta entera (también en claude.ai). Renombrado a `anio`, con un test que exige nombres ASCII.
- Primera pasada: propias 25/30 → 30/30 tras el arreglo y ajustes del ejecutor (signo de las cifras, citas por título).
- **Reservadas, a ciegas: 8/15.** Es la medida honesta con preguntas nuevas. Después se leyeron, así que **dejan de ser ciegas**: lo que salga a partir de aquí ya no mide lo mismo.
- Arreglos generales que salieron de ellas (no atados a esas preguntas):
  - `get_overview` da los totales desde el inicio (comisiones incluidas): el modelo había sumado solo las de las ventas;
  - `get_performance` desglosa la ganancia en latente y realizada;
  - cada posición dice lo ya ganado en ventas anteriores, el coste heredado de traspasos y la compra más antigua;
  - herramienta nueva `simulate_sale` («si vendo X, ¿cuánto me retienen?»);
  - `resolve_instrument` avisa de que el resultado de una posición cerrada está en `get_realized_gains`.
- En el ejecutor, una cifra esperada de 0 («no tiene Repsol») no se busca como número.
- Tras esos arreglos (y `aportado_neto_eur`, ganancia total por producto, más margen para que conecte el MCP): **propias 30/30, reservadas 15/15** (ya no a ciegas). Worker desplegado con esta versión.
