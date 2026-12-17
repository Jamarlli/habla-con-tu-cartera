<div align="center">

<img src="docs/media/icono.svg" width="88" alt="Habla con tu cartera">

# Habla con tu cartera

**Un servidor MCP para preguntarle a tu propio asistente por tu cartera de inversión.**<br>
Claude, ChatGPT, Gemini o el que uses te contesta con cifras exactas, precios de mercado con su fuente y lo que dicen los informes del banco, con documento y página.

[Probarlo](#probarlo) · [Qué responde](#qué-le-puedes-preguntar) · [Cómo funciona](#cómo-funciona) · [Lo comprobado](#lo-comprobado) · [Límites](#límites)

![tests](https://img.shields.io/badge/tests-726-9DB2D6)
![herramientas](https://img.shields.io/badge/herramientas-22-9DB2D6)
[![licencia](https://img.shields.io/badge/licencia-MIT-E6DCC4)](LICENSE)

</div>

<p align="center">
  <a href="docs/media/demo.mp4"><img src="docs/media/demo.gif" width="820" alt="Claude contesta tres preguntas sobre la cartera del reto: cuánto vale hoy, cuánto pagaría a Hacienda si vende el fondo de semiconductores y qué dice el banco del oro. Encima de cada respuesta se ven las herramientas a las que ha llamado."></a><br>
  <sub>▶️ <a href="docs/media/demo.mp4">Ver la demo en vídeo (38 s)</a>. Grabada en el panel de pruebas del repo (<code>npm run panel</code>): Claude Sonnet conectado solo a este servidor, sin ver los ficheros, con la cartera del reto. 17-12-2026, precios al cierre del 16-12-2026.</sub>
</p>

---

> **Las cifras no las pone el modelo.** Cada número sale de una herramienta determinista que lee tus movimientos y devuelve el dato con su fuente (fichero, hoja y fila, o la web del precio) y la fecha a la que se refiere. Si un dato no está, el asistente lo dice. Si alguna vez da una cifra que no sale de una herramienta, tiene que decirlo en la misma frase.

Lo hice para el reto «Habla con tu cartera» de GPTadvisor. El material del reto (un Excel de movimientos y siete PDF del banco, de una clienta ficticia) está en [`data/reto`](data/reto).

## Por qué existe

Pregúntale a un asistente cuánto has ganado con tu cartera y te dará una cifra. Puede que cuadre, o puede que haya sumado mal, que use un precio de hace meses o que mezcle un informe del banco que no es tuyo. Desde fuera no se distingue.

Aquí las cuentas las hacen las herramientas, y las cifras del reto se comparan con un segundo cálculo, escrito aparte en Python ([`test/oraculo.py`](test/oraculo.py)).

Funciona con el asistente que ya usas, no con uno nuevo.

## Probarlo

Hay tres vías, con el mismo código:

| Vía | Para qué |
|---|---|
| **URL pública** | Probar con la cartera del reto, sin instalar nada. |
| **[/subir](https://habla-con-tu-cartera.jamarlli.workers.dev/subir)** | Tus datos, sin instalar nada: te da un enlace de conector personal. |
| **En local con `npx`** | Tus datos, sin que salgan de tu ordenador. |

### Con el material del reto

Esta es la URL del servidor:

```
https://habla-con-tu-cartera.jamarlli.workers.dev/mcp
```

| Cliente | Cómo se conecta |
|---|---|
| **Claude** (web o escritorio) | Ajustes → Conectores → Añadir conector personalizado → pega la URL. |
| **Claude Code** | `claude mcp add --transport http cartera https://habla-con-tu-cartera.jamarlli.workers.dev/mcp` |
| **ChatGPT** | Ajustes → Aplicaciones → Ajustes avanzados → Modo desarrollador → Crear aplicación → pega la URL (sin autenticación). |
| **Gemini CLI** | `gemini mcp add --transport http cartera https://habla-con-tu-cartera.jamarlli.workers.dev/mcp` |
| **Cualquier otro** | Cualquier asistente que acepte un servidor MCP remoto por URL. |

Y pregúntale, por ejemplo:

- ¿Cuánto vale mi cartera hoy y cuánto llevo ganado?
- Si vendo el de semiconductores, ¿cuánto pagaría a Hacienda?
- ¿Qué dice el banco del oro? Dime el informe y la página.
- ¿Hice bien en vender el oro en octubre?
- ¿Cuánto tengo en EE. UU.?

Hay más [abajo](#qué-le-puedes-preguntar). La URL pública solo sirve el material del reto y no guarda nada. Tus datos van en tu enlace personal o en local.

### Con tus datos, sin instalar nada

En [habla-con-tu-cartera.jamarlli.workers.dev/subir](https://habla-con-tu-cartera.jamarlli.workers.dev/subir) arrastras el Excel o CSV de movimientos (uno por banco o bróker) y los PDF del banco. Se leen en tu navegador. La página te dice qué ha entendido y te da un enlace de conector personal, que se conecta igual que la URL de arriba.

<p align="center">
  <img src="docs/media/subir.png" width="600" alt="La página de subida: arrastrar los ficheros, qué se guarda y cuándo se borra">
</p>

- Lo leído se guarda cifrado con una clave que solo está en tu enlace. En el servidor queda el hash del enlace, no la clave.
- Se borra solo a los 7 días sin usarlo (cada día que lo usas vuelve a contar el plazo) o con el botón «Borrar mis datos ya».
- Con ese enlace el asistente también puede guardar una captura de otra cuenta (`load_positions`).
- Si solo tienes una captura, la página crea el enlace sin ficheros.

### Con tus datos, en local

Necesitas Node 20 o posterior. Conecta tu asistente a:

```
npx -y github:Jamarlli/habla-con-tu-cartera
```

En Claude Code: `claude mcp add cartera -- npx -y github:Jamarlli/habla-con-tu-cartera`.

Arranca vacío y el asistente te pide tus datos: la ruta del Excel de movimientos y de los PDF del banco, o lo que ves en una captura de tu app (producto, valor y, si salen, participaciones y ganancia). Si no sabes la ruta, `find_files` busca en Descargas, Escritorio y Documentos.

<details>
<summary>Dónde se guardan los datos y otras opciones</summary>

- Los datos se guardan en tu ordenador, en `~/.habla-con-tu-cartera/datos/` (o en la carpeta de `HABLA_CARTERA_DIR`), y la caché de precios en `~/.habla-con-tu-cartera/cache/` (o en `HABLA_CARTERA_CACHE`).
- Con `--ejemplo` arranca con el material del reto, y con `--datos <carpeta>`, con los ficheros de esa carpeta. En los dos casos los datos son fijos: no se puede cargar ni borrar nada. Solo una cosa: si una fecha del Excel se puede leer de dos maneras (03/02/2026), `load_files` con `fechas` la lee al revés hasta que se cierre el servidor.

</details>

## Qué le puedes preguntar

Con la cartera del reto:

| Pregunta | Herramienta que da la cifra |
|---|---|
| ¿Cuánto llevo ganado desde que empecé? | `get_performance` |
| ¿Qué tengo ahora y cuánto pesa cada cosa? | `get_positions`, `get_allocation` |
| ¿Cuánto vale mi cartera el 16 de abril? | `get_positions` con esa fecha |
| ¿Cuánto gané o perdí con el oro? | `resolve_instrument`, `get_realized_gains` |
| ¿Hice bien en vender el oro en octubre? | `evaluate_decisions` |
| Hazme un gráfico de cómo ha evolucionado mi cartera. | `get_value_history` |
| ¿Cuál fue mi peor momento? ¿Y comparado con el MSCI World? | `get_value_history` con `comparar_con` |
| ¿Qué opina el banco del fondo de semiconductores que tengo? | `get_bank_view`, con documento y página |
| ¿Qué dicen los informes de las criptomonedas? | `search_documents`: no dicen nada, y lo dice |
| ¿Cuánto pagaría a Hacienda si lo vendo todo hoy? | `simulate_sale` |
| ¿Cuánto tengo en EE. UU.? ¿Y en países de la OTAN? | `get_exposure` |
| ¿Encaja mi cartera con mi perfil moderado? | `check_profile` |
| ¿Cuánto me cobran los fondos al año? | `get_fund_fees` |

Esto es parte de lo que recibe el asistente de `get_performance` desde la URL pública. Va a la fecha de los datos del reto (30-10-2026); la demo valora a precios del 16-12-2026, por eso sus cifras son otras.

```json
{
  "datos": {
    "hasta": "2026-10-30",
    "patrimonio_final_eur": 28910.05,
    "aportaciones_eur": 27200,
    "retiradas_eur": 3000,
    "ganancia_eur": 4710.05,
    "rentabilidad_twr_pct": 20.42,
    "que_cifra_dar": "«¿Qué rentabilidad llevo?»: rentabilidad_twr_pct (…)"
  },
  "fuentes": [
    { "fichero": "Movimientos de la cartera.xlsx" },
    { "fichero": "Vanguard (gestora) (vanguard.co.uk)" },
    { "fichero": "Morningstar (morningstar.com)" },
    { "fichero": "Yahoo Finance (finance.yahoo.com)" }
  ],
  "a_fecha": "2026-10-30",
  "avisos": ["El periodo es de 347 días (menos de un año): se da la rentabilidad del periodo, no la anualizada, …"]
}
```

## Qué hace y qué no hace

**Qué hace**

- **Lee tus movimientos** de Excel o CSV de bancos y brókers (también Trade Republic, Degiro, Scalable, Lightyear y MyInvestor), uno por cuenta, y los suma.
- **Calcula con las reglas del extracto**: coste fiscal FIFO por lotes, traspasos sin tributar, retenciones, TWR y TIR, redondeo como el de Excel.
- **Valora a precio de mercado** en cualquier fecha, con la fuente de cada precio y si es oficial.
- **Cita los informes del banco** con documento y página, y avisa si un informe es de otro cliente.
- **Simula una venta**: lotes, ganancia, retención y una cuota de IRPF orientativa, con sus supuestos.
- **Mira dentro de los fondos**: países, zonas, divisas y sectores, y el riesgo medio frente a tu perfil.

**Qué no hace**

- **No da consejo de comprar o vender.** Explica lo que dicen los informes del banco y remite al asesor.
- **No inventa lo que falta.** Si los informes no tratan un tema o falta un precio, lo dice.
- **No hace la declaración de la renta.** El IRPF es orientativo: no conoce tus otras rentas del ahorro ni pérdidas de antes de los datos.
- **No lleva un modelo dentro.** El servidor es determinista; el que razona es tu asistente.
- **No ve tu ordenador desde la web.** Para eso está la versión local.

## Cómo funciona

**Excel, CSV y PDF** → **herramientas deterministas** → **precios con su fuente** → **tu asistente** → **respuesta con fuentes**

1. Se leen los movimientos (Excel o CSV) y los PDF del banco: en tu ordenador, o en tu navegador si usas la página de subida.
2. El asistente empieza por `get_overview`: qué datos hay, de qué fecha y qué avisos.
3. Para cada pregunta llama a la herramienta que da el dato. Las instrucciones del servidor le piden que no reste cifras de dos herramientas, sino que pida la que ya da el resultado.
4. Cada herramienta devuelve el dato con su fuente (fichero, hoja y fila, la web de cada precio o el documento y la página), la fecha a la que se refiere y los avisos que hagan falta.
5. El asistente responde diciendo la fecha de los precios, de dónde salen y si son oficiales.

Está pensado para cualquier asistente, no solo Claude:

- Los esquemas de las herramientas evitan lo que algunos clientes rechazan (Gemini no acepta un campo con dos tipos, por ejemplo). Una prueba lo vigila: [`test/clientes.test.ts`](test/clientes.test.ts).
- Las reglas que debe seguir el modelo van también en la descripción de `get_overview` y de las herramientas que dan las cifras principales, porque no todos los clientes leen las instrucciones del servidor.
- Las respuestas son texto (JSON), que entiende cualquier cliente.

## Lo comprobado

Todo esto se ha hecho de verdad el 17-12-2026, sobre el código de este repositorio:

| Qué | Cómo | Resultado |
|---|---|---|
| Tests | `npm test` (vitest), sin red: Excel sintéticos con los casos raros, y precios con respuestas de la forma de las reales | 726 tests en 23 ficheros, todos en verde |
| Cifras del reto frente a un segundo cálculo | [`test/oraculo.py`](test/oraculo.py) recalcula el reto en Python con `Decimal` y deja el resultado en `test/fixtures/esperado-reto.json`; los tests comparan con él | Al volver a ejecutarlo, el fichero sale idéntico (ganancia de 4.710,05 € en 347 días) |
| Tipos | `tsc --noEmit` | Sin errores |
| Servidor por stdio | [`scripts/humo.ts`](scripts/humo.ts) `stdio`: el cliente MCP oficial arranca el servidor vacío, comprueba que ofrece las 22 herramientas y llama a 21 (todas menos `find_files`, que mira tus carpetas), con carga y borrado | Todo bien, desde el código fuente y desde `dist/` (lo que instala `npx`) |
| Servidor público por HTTP | `scripts/humo.ts http https://habla-con-tu-cartera.jamarlli.workers.dev/mcp` | 19 herramientas, todas responden; `load_positions` y `clear_data` dan error porque la URL pública no guarda nada; `GET /mcp` da 405 |
| Claude Code | Conectado a la URL pública, pidiendo la rentabilidad hasta el 16-12-2026 | Responde, con los cierres de ese día y sus fuentes |
| La demo | Claude Sonnet en el panel de pruebas, por stdio, con la cartera del reto | Cada cifra con decimales o miles de las tres respuestas sale de lo que devolvieron las herramientas en esa conversación (alguna redondeada, como 2.909 € de 2.908,60 €) |
| Precios de mercado | [`scripts/precios-vivo.ts`](scripts/precios-vivo.ts) pide a las fuentes de verdad los precios de las operaciones del reto y de otros valores conocidos | 10 de 11 cuadran: los siete productos del reto (con la gestora, Morningstar o Yahoo Finance), una acción en BME, otra en Euronext y una en dólares. La de Unilever (libras a euros) no se pudo comprobar: el cambio del BCE no respondía |
| Página de subida | `GET /subir` y `/salud` en la URL pública | Responden; `/salud` confirma que el servidor tiene cargados los 77 movimientos del reto |
| Preguntas a un modelo de verdad | [`evals/`](evals): Claude conectado solo a este servidor; se comprueban las cifras, que ninguna salga de la nada y que las citas existan | 25 de 31 en `propias.yaml`, 11 de 15 en `reservadas.yaml`, 7 de 7 en `v2.yaml` y 5 de 6 en `vacio.yaml`. Los resultados se guardan en `evals/resultados/`, que no se sube al repo |
| Claude web, ChatGPT y Gemini CLI | Los esquemas pasan [`test/clientes.test.ts`](test/clientes.test.ts) | Sin prueba guardada de una conversación real |

Las preguntas de `evals/reservadas.yaml` las escribió alguien que no vio el código. A ciegas salieron 8 de 15; después se leyeron para arreglar los fallos, así que el 11 de 15 de arriba ya no es a ciegas. El corrector marca como fallo cualquier cifra de la respuesta que no salga de una herramienta, aunque sea correcta.

## Límites

- **Parte de los precios no son oficiales.** Para los fondos de Vanguard se usa la gestora; para el resto, a menudo Yahoo Finance, Boursorama o Morningstar. Cada respuesta dice cuál y si es oficial. Una fuente puede no responder: entonces se avisa y no se inventa el precio. Son fuentes públicas, para uso personal y sin ánimo comercial.
- **Los movimientos llegan hasta la fecha del extracto.** Después se supone que la cartera no cambió y se valora a los cierres posteriores; la respuesta lo dice.
- **La composición de los fondos es la última publicada en Morningstar**, no la de la fecha de las posiciones.
- **Una captura no es un extracto.** Con `load_positions`, la rentabilidad se cuenta desde la captura y su coste es su valor ese día, no el coste fiscal real; las herramientas lo dicen.
- **Un extracto solo de efectivo no vale** (como el Excel de la cuenta de MyInvestor, sin ISIN ni participaciones): da un error claro y las posiciones se pasan con `load_positions`.
- **El modelo puede equivocarse al elegir herramienta o al redactar.** Las evals de arriba muestran cuántas veces pasa. Son de la mañana del 17-12-2026 y no se han repetido después de los últimos cambios del código de ese día.

---

<details>
<summary><strong>Las 22 herramientas</strong></summary>

| Herramienta | Para qué |
|---|---|
| `get_overview` | Qué datos hay, de qué fecha, de qué cuentas y qué avisos (por ejemplo, un PDF que es de otro cliente) |
| `resolve_instrument` | Pasar «el de semiconductores» o «el oro» al producto de la cartera |
| `get_positions` | Posiciones, coste, valor y plusvalía a una fecha, con el cierre de mercado de ese día; con la fecha de hoy, lo ganado con cada producto |
| `get_transactions` | Movimientos filtrados, con totales |
| `get_cash_flows` | Aportaciones, retiradas y efectivo por mes o año |
| `get_realized_gains` | Ventas con su resultado fiscal (FIFO) y traspasos; por año, la base del ahorro y una cuota de IRPF orientativa |
| `get_performance` | Ganancia y rentabilidad de un periodo, también hasta hoy: TWR y TIR |
| `get_allocation` | Reparto por clase, región, tipo o producto |
| `search_documents` | Buscar en los informes, con documento y página |
| `get_bank_view` | Qué dice el banco de un producto o tema, y la posición del cliente en él |
| `simulate_sale` | Qué pasaría al vender un producto o toda la cartera: lotes FIFO, ganancia, retención y cuota de IRPF orientativa |
| `get_price_history` | Precios de cierre de un producto (de la cartera o cualquier ISIN) entre dos fechas, con su fuente |
| `get_value_history` | El valor de la cartera, o de una cuenta, en el tiempo, con la ganancia explicada, la caída máxima y, si se pide, la comparación con un índice |
| `evaluate_decisions` | Qué pasó después de cada compra, venta, traspaso o retirada |
| `get_exposure` | Cuánto hay en cada país, grupo de países, divisa, sector o clase de activo, por dentro de los fondos |
| `check_profile` | El perfil de riesgo frente a lo que tiene y frente a la cartera modelo del banco |
| `get_fund_fees` | Lo que cobra cada fondo y cuánto le cuesta al año, más las comisiones de compraventa |
| `find_files` | Buscar los Excel, CSV y PDF recientes en Descargas, Escritorio y Documentos (solo en local) |
| `load_files` | Cargar los ficheros de movimientos y los PDF por su ruta (solo en local) |
| `load_positions` | Cargar lo que había en una cuenta, leído de una captura o un certificado (en local o con el enlace personal) |
| `load_example` | Cargar la cartera de ejemplo del reto (solo en local) |
| `clear_data` | Borrar lo cargado (en local o con el enlace personal) |

</details>

<details>
<summary><strong>Reglas de cálculo</strong></summary>

- **Coste fiscal FIFO** por lotes. La comisión de compra va al coste; la de venta resta del importe.
- **Traspasos entre fondos**: no tributan. El fondo destino hereda los lotes del origen con su fecha y su coste. Mientras el dinero está en camino, cuenta en el patrimonio como «traspaso en curso».
- **Retenciones**: son impuesto adelantado, no pérdida. Restan del efectivo pero no de la ganancia.
- **Precios**: todas las herramientas valoran cada producto con su cierre de mercado en la fecha de las cifras o el último anterior. Si no lo hay, usan el precio de su última operación y lo dicen, con su fecha. La misma fecha da la misma cifra en todas.
- **Rentabilidad**: ganancia = patrimonio final − patrimonio inicial − (aportaciones − retiradas) + retenciones. Se da sobre lo aportado, como TWR y como TIR (pondera cuánto dinero estuvo y cuánto tiempo). Un periodo de menos de un año no se anualiza.
- **Redondeo**: como el ROUND de Excel, para que las cifras cuadren con las del extracto.
- **Saldo**: el efectivo se recalcula fila a fila y se compara con la columna Saldo del Excel. Si no cuadra, se avisa.
- **Evolución diaria**: las participaciones y el efectivo de cada día salen del mismo cálculo que el resto; solo cambia el precio. El índice de rentabilidad es TWR: encadena la variación de cada día descontando lo que entra o sale, así que una aportación no lo mueve. Con los movimientos del reto, el valor del 30-10-2026 con precios de mercado da los mismos 28.910,05 € que con el precio de las operaciones.
- **Decisiones**: se juzgan con lo que pasó después, con un margen de ±2 % para «neutro». Una compra sale «a favor» si lo comprado vale más; una venta, si lo vendido vale menos; un traspaso, si lo que llegó al destino vale más que lo que salió; una retirada, si la cartera bajó después. No es un consejo.
- **Fecha de los datos frente a hoy**: si el periodo pasa de la fecha de los datos, el resumen de `get_value_history` da lo que valía la cartera ese día, lo que vale con los últimos precios y el cambio entre las dos, con lo que entró o salió en medio aparte. Así el modelo no tiene que restar cifras de dos herramientas.
- **IRPF orientativo**: escala del ahorro vigente desde 2025 (del 19 al 30 %), regla de recompra de valores homogéneos (art. 33.5 f y g LIRPF: dos meses en lo que cotiza, un año en fondos) y compensación de pérdidas entre años con lo que hay en los datos (art. 49).

</details>

<details>
<summary><strong>Precios de mercado</strong></summary>

Para cada producto se prueba primero la fuente más oficial y se usa la primera cuya serie cuadra con los precios de las operaciones del Excel (en un fondo, al céntimo; en un cotizado, dentro del mínimo y el máximo del día):

| Producto | Fuentes, por orden |
|---|---|
| Fondos | La gestora (Vanguard) y, si no, Morningstar |
| Acciones | La bolsa (BME en Madrid; Euronext en París, Ámsterdam, Bruselas y Lisboa) y, si no, Yahoo Finance, Boursorama y Morningstar |
| ETF y ETC | Yahoo Finance, Boursorama y Morningstar |
| Acciones y ETF de EE. UU. | Nasdaq y, si no, los anteriores |
| Divisas | El cambio de referencia del BCE |

Cada respuesta dice de qué fuente sale cada precio, si es oficial y si cuadra con las operaciones. Si ninguna fuente tiene un producto, se valora con el precio de su última operación y se avisa.

</details>

<details>
<summary><strong>Exposición, perfil y comisiones</strong></summary>

`get_exposure` mira la última cartera publicada de cada fondo y ETF en Morningstar: qué parte es renta variable, renta fija, liquidez u otros, y en qué países está cada parte. El peso de cada país en el fondo es su peso en la parte multiplicado por lo que pesa esa parte. Una acción cuenta entera en el país de su ISIN; el oro y las materias primas, en «sin país» y en dólares; un fondo cubierto a euros, entero en euros. La composición se guarda hasta fin de mes. En la versión web se piden como mucho dos fondos nuevos por pregunta (cada ficha pesa unos 600 KB); la siguiente pregunta sigue por donde se quedó.

`check_profile` toma el perfil de la hoja Cuenta (o el que se le pase), busca en los informes del banco la tabla de carteras modelo por perfil (en el reto, la página 5 del comité del 18-11-2026) y la compara con el reparto real. El riesgo medio es el SRI del documento de datos fundamentales (KID PRIIPs, el indicador vigente) ponderado por valor, con el efectivo como 1, y aparte el SRRI del antiguo KIID; los dos salen de Morningstar. Si más de un 20 % del patrimonio no lo tiene (las acciones no lo tienen), no se da. No da consejo: devuelve la diferencia y unas preguntas para hablarlo con el asesor.

`get_fund_fees` saca de la misma ficha de Morningstar los gastos corrientes (el TER, que el fondo ya descuenta de su valor liquidativo) y la comisión de gestión. Con la cartera cargada da lo que cuesta cada fondo al año en euros con su valor; con una lista de ISIN, los de cualquier fondo o ETF. Aparte da las comisiones de compraventa y los gastos de la cuenta pagados en el último año según los movimientos, y el total de las dos cifras.

</details>

<details>
<summary><strong>Capturas</strong></summary>

Con `load_positions`, cada posición de una captura entra como si se hubiera aportado ese día a su valor: la rentabilidad se cuenta desde la captura y la ganancia anterior se guarda aparte. Un producto no puede estar a la vez en el Excel y en una captura.

La herramienta devuelve los totales ya sumados: posiciones, efectivo, total impreso y ganancia previa. El total se copia del documento, no se suma: si las posiciones no cuadran con él por más de 1 €, da error; si es de 1 € o menos, avisa de que es probablemente redondeo del documento y pide dar el total impreso. Con varias cuentas cargadas, `get_value_history` con `cuenta` da el valor de una sola. Si la captura trae participaciones, se comparan con el precio de mercado y avisa si no cuadran por más de un 5 %.

</details>

<details>
<summary><strong>Los informes</strong></summary>

Los PDF se trocean por páginas y se indexan con BM25 (MiniSearch), con tildes, plurales y «EE. UU.» normalizados. Cada pasaje sale con su documento y su página.

El «Informe de la cartera.pdf» del material es de otro cliente: no nombra ninguno de los productos del Excel. El servidor lo detecta al cargar, lo avisa en `get_overview` y no lo usa para responder.

</details>

<details>
<summary><strong>Otros Excel y brókers</strong></summary>

La hoja de movimientos se busca por sus cabeceras y acepta sinónimos y cabeceras largas («Fecha de operación», «Tipo de operación», «Nº de participaciones», «Valor liquidativo», «Importe comisión», «IRPF»…) en cualquier orden. Las filas pueden venir desordenadas o de la más reciente a la más antigua. Si falta el importe o el precio, se calcula; sin columna ISIN, cada producto se reconoce por su nombre. Los números valen en formato español o inglés, y las ventas en negativo. Además de los seis tipos del reto, entiende dividendos, gastos (custodia, comisiones, intereses deudores y sus devoluciones), retenciones en fila aparte y transferencias según su signo. Un traspaso que llega de otra entidad cuenta como aportación, no como ganancia; uno que sale y no vuelve en un mes, como retirada. También entiende splits y contrasplits, planes de ahorro, libros con varias hojas (las filas repetidas entre hojas no cuentan dos veces) y movimientos en otra divisa con su tipo de cambio. Una venta de más, un traspaso sin pareja, otra divisa sin tipo de cambio o un saldo que no cuadra no rompen nada: se avisa y se sigue.

También lee el CSV de transacciones de Trade Republic (`symbol`, `shares`, `price`, `amount`, `tax`…): sus transferencias entran como aportaciones o retiradas, y el bono por invitar a alguien (REFERRAL) cuenta como rendimiento, no como dinero aportado. En una venta, el importe se toma bruto.

También lee las transacciones de Degiro (sin columna de tipo: el signo de «Número» dice si es compra o venta), su Estado de cuenta (ingresos, dividendos, retenciones y costes, sin contar dos veces las compras), los CSV de Scalable y Lightyear (las órdenes canceladas o rechazadas no cuentan) y las operaciones de fondos de MyInvestor que da el portal de Inversis (un `.xls` que por dentro es HTML).

Puede haber un fichero de movimientos por cada banco o bróker: se suman, cada uno con su efectivo, y las filas se citan con su fichero («3 de degiro.csv»). Las participaciones de un mismo valor se juntan para el coste fiscal: una venta saca primero las más antiguas, estén en el bróker que estén. Un extracto más reciente del mismo bróker sustituye al anterior con `reemplazar: true`. Un traspaso de un bróker a otro no se empareja: se avisa, y cuenta como una retirada y una aportación.

Los productos del reto tienen una ficha en `data/catalogo.json` (clase, región, sector y alias en castellano, con la fuente). Un producto sin ficha se clasifica por su nombre (ETF, ETC o fondo) o sale como «sin clasificar». Si la carpeta de datos trae su propio `catalogo.json`, se añade al anterior.

</details>

<details>
<summary><strong>Cómo está comprobado, en detalle</strong></summary>

- `npm test`: las cifras del reto se comparan con un segundo cálculo, escrito aparte en Python con `Decimal` (`test/oraculo.py`, que se ejecuta a mano con `python -I test/oraculo.py` cuando cambian los datos; necesita `pip install openpyxl`). Además hay Excel sintéticos con los casos raros, y los precios se prueban sin red, con respuestas de la forma de las reales.
- `scripts/humo.ts`: conecta con el cliente MCP oficial, por stdio o por HTTP, comprueba que se ofrecen las 22 herramientas (19 por HTTP, donde no están las que leen el ordenador del cliente) y llama a todas menos `find_files`. Sin carpeta, arranca vacío sobre una carpeta temporal y prueba la carga y el borrado. Con `HUMO_BIN=dist/mcp-stdio.js` prueba lo compilado.
- `scripts/llamar.ts`: llama a una herramienta con los argumentos que quieras y escribe su JSON (`stdio` o una URL).
- `scripts/precios-vivo.ts`: pide a las fuentes de verdad los precios de las operaciones del reto y de otros valores conocidos, y comprueba que cuadran.
- `evals/`: preguntas de cliente pasadas a Claude conectado solo a este servidor. Comprueban las cifras esperadas, que ninguna cifra salga de la nada y que las citas existan. `v2.yaml` (precios de mercado, con fechas pasadas fijas) depende de la red, y `vacio.yaml` arranca el servidor vacío con una carpeta nueva por pregunta. El corrector (`evals/corrector.ts`) tiene sus propios tests con respuestas inventadas, buenas y malas, y `evals/puntuar.ts` vuelve a puntuar un resultado guardado sin llamar al modelo.

</details>

<details>
<summary><strong>Desarrollo</strong></summary>

```sh
npm install
npm test
npm run mcp -- --ejemplo           # servidor por stdio con data/reto
npm run empaquetar && npm run dev  # Worker en local (Cloudflare)
npm run navegador                  # public/subir.js, el código de la página de subida
npm run build                      # dist/, que se versiona para que funcione npx
npm run panel                      # panel de pruebas en http://127.0.0.1:4321
```

El panel tiene un chat con Claude conectado al servidor, que usa el `claude` instalado y su cuenta. También trae las preguntas de prueba, para lanzarlas con un clic, la cartera tal como la ven las herramientas, un probador de cada herramienta y las últimas respuestas de las evals. Con `npm run panel -- --datos <carpeta>` carga otros ficheros.

La versión web es un Worker de Cloudflare (`src/worker.ts`, configurado en `wrangler.jsonc`) con los datos del reto empaquetados en `src/generated/` por `npm run empaquetar`. Se publica con `npm run deploy`.

</details>

<details>
<summary><strong>Estructura del repositorio</strong></summary>

| Carpeta | Qué hay |
|---|---|
| `src/` | El servidor: herramientas (`tools.ts`, `tools-v2.ts`), cálculo (`core/`), precios (`precios/`), exposición y perfil, la entrada por stdio (`mcp-stdio.ts`) y el Worker (`worker.ts`, `remoto.ts`) |
| `src/navegador/` | El código de la página de subida, que lee los ficheros en el navegador |
| `public/` | La página de subida (`subir.html` y `subir.js`, compilado) |
| `dist/` | El servidor compilado, que se versiona para que funcione `npx` |
| `data/` | El material del reto (`reto/`) y las fichas de sus productos (`catalogo.json`) |
| `test/` | Los tests, el oráculo en Python y los ficheros de prueba |
| `scripts/` | Humo, llamadas sueltas, precios en vivo, empaquetado y panel |
| `evals/` | Las preguntas para un modelo de verdad y su corrector |

</details>

## Licencia

[MIT](LICENSE). El material de `data/reto` es el del reto de GPTadvisor.
