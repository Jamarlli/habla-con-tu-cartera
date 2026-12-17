# Habla con tu cartera

Un servidor MCP para que un cliente pregunte por su cartera de inversión a su propio asistente y le conteste con cifras exactas, con precios de mercado de fuentes que dice cuáles son y con lo que dicen los informes del banco, citando documento y página.

Lo hice para el reto de GPTadvisor «Habla con tu cartera». El material (un Excel de movimientos y siete PDF) es ficticio y está en `data/reto`.

## Probarlo

**Con el material del reto**, sin instalar nada. Esta es la URL del servidor:

```
https://habla-con-tu-cartera.jamarlli.workers.dev/mcp
```

- **Claude** (web o escritorio): Ajustes → Conectores → Añadir conector personalizado → pega la URL.
- **Claude Code**: `claude mcp add --transport http cartera https://habla-con-tu-cartera.jamarlli.workers.dev/mcp`
- **ChatGPT**: Ajustes → Aplicaciones → Ajustes avanzados → Modo desarrollador → Crear aplicación → pega la URL (sin autenticación).
- **Gemini CLI**: `gemini mcp add --transport http cartera https://habla-con-tu-cartera.jamarlli.workers.dev/mcp`
- **Cualquier otro asistente** que acepte un servidor MCP remoto por URL.

**Con tus datos, sin instalar nada**: en [habla-con-tu-cartera.jamarlli.workers.dev/subir](https://habla-con-tu-cartera.jamarlli.workers.dev/subir) arrastras el Excel o CSV de movimientos (uno por banco o bróker) y los PDF del banco. Se leen en tu navegador; la página te dice qué ha entendido y te da un enlace de conector personal, que se conecta igual que la URL de arriba en cualquiera de esos asistentes. Lo leído se guarda cifrado con una clave que solo está en tu enlace (en el servidor queda el hash del enlace, no la clave) y se borra solo a los 7 días o con el botón «Borrar mis datos ya». Con ese enlace el asistente también puede guardar una captura de otra cuenta (`load_positions`). Si solo tienes una captura, la página crea el enlace sin ficheros.

**Con tus datos, en local** (Node 20 o posterior). Conecta tu asistente a:

```
npx -y github:Jamarlli/habla-con-tu-cartera
```

En Claude Code: `claude mcp add cartera -- npx -y github:Jamarlli/habla-con-tu-cartera`.

Arranca vacío y el asistente te pide tus datos: la ruta del Excel de movimientos y de los PDF del banco, o lo que ves en una captura de tu app (producto, valor y, si salen, participaciones y ganancia). Los guarda en tu ordenador, en `~/.habla-con-tu-cartera/datos/` (o en `HABLA_CARTERA_DIR`), y la caché de precios en `~/.habla-con-tu-cartera/cache/` (o en `HABLA_CARTERA_CACHE`). Con `--ejemplo` arranca con el material del reto, y con `--datos <carpeta>`, con los ficheros de esa carpeta; en los dos casos no se carga ni se borra nada (solo se pueden leer al revés unas fechas ambiguas, con `load_files` y `fechas`, mientras siga el servidor).

La URL pública general solo sirve el material del reto; tus datos van en tu enlace personal o en local. El código es el mismo.

**Pensado para cualquier asistente, no solo Claude.** Los esquemas de las herramientas evitan lo que algunos clientes rechazan (Gemini no acepta un campo con dos tipos, por ejemplo) y una prueba lo vigila (`test/clientes.test.ts`). Las reglas que debe seguir el modelo van también en la descripción de `get_overview`, porque no todos los clientes leen las instrucciones del servidor. Las respuestas son texto (JSON), que entiende cualquier cliente.

Preguntas para empezar:

- ¿Cuánto llevo ganado desde que empecé?
- ¿Qué tengo ahora y cuánto pesa cada cosa?
- ¿Cuánto gané o perdí con el oro?
- ¿Qué opina el banco del fondo de semiconductores que tengo?
- ¿Cuánto vale mi cartera el 16 de abril?
- Hazme un gráfico de cómo ha evolucionado mi cartera.
- ¿Hice bien en vender el oro en octubre?

## Cómo funciona

El modelo no tiene que hacer cuentas. Cada cifra sale de una herramienta determinista que lee el Excel y devuelve el dato con su fuente (fichero, hoja y fila), la fecha a la que se refiere y los avisos que hagan falta. Las instrucciones del servidor le piden que, antes de calcular nada, busque la herramienta que da el dato, que diga siempre la fecha de los precios y que, si un dato de la cartera no está, lo diga. Si alguna vez da una cifra que no sale de una herramienta (una cuenta suya, algo de internet o de lo que sabe), tiene que decirlo en la misma frase.

| Herramienta | Para qué |
|---|---|
| `get_overview` | Qué datos hay, de qué fecha, de qué cuentas y qué avisos (por ejemplo, un PDF que es de otro cliente) |
| `resolve_instrument` | Pasar «el de semiconductores» o «el oro» al producto de la cartera |
| `get_positions` | Posiciones, coste, valor y plusvalía a una fecha, con el cierre de mercado de ese día; con la fecha de hoy, lo ganado con cada producto al último cierre. También los totales de cada captura cargada |
| `get_transactions` | Movimientos filtrados, con totales |
| `get_cash_flows` | Aportaciones, retiradas y efectivo por mes o año |
| `get_realized_gains` | Ventas con su resultado fiscal (FIFO) y traspasos; por año, la base del ahorro y una cuota de IRPF orientativa |
| `get_performance` | Ganancia y rentabilidad de un periodo, también hasta hoy: TWR (la que se compara con fondos e índices) y TIR (lo que ha rendido su dinero) |
| `get_allocation` | Reparto por clase, región, tipo o producto |
| `search_documents` | Buscar en los informes, con documento y página |
| `get_bank_view` | Qué dice el banco de un producto o tema, y la posición del cliente en él |
| `simulate_sale` | Qué pasaría al vender un producto o toda la cartera: lotes FIFO, ganancia, retención y cuota de IRPF orientativa, al último cierre de mercado o a un precio supuesto |
| `get_price_history` | Precios de cierre de un producto (de la cartera o cualquier ISIN) entre dos fechas, con su fuente |
| `get_value_history` | El valor de la cartera, o de una sola cuenta, en el tiempo con precios de mercado (por días, semanas o meses, o solo el resumen), lo aportado, la ganancia explicada y un índice de rentabilidad que no se mueve con las aportaciones, la caída máxima y, si se pide, la comparación con un índice; en el resumen, lo que vale cada posición al final, con su precio y la fecha del precio |
| `evaluate_decisions` | Qué pasó después de cada compra, venta, traspaso o retirada: cuánto valdría hoy y qué hizo el precio a 1, 3, 6 y 12 meses |
| `get_exposure` | Cuánto hay en cada país, grupo de países (EE. UU., zona euro, OTAN, emergentes…), divisa, sector o clase de activo, por dentro de los fondos |
| `check_profile` | El perfil de riesgo frente a lo que tiene y frente a la cartera modelo del banco, con el riesgo medio (el SRI del KID, y el SRRI aparte) y preguntas para revisarlo |
| `get_fund_fees` | Lo que cobra cada fondo (gastos corrientes y comisión de gestión) y cuánto le cuesta al año, más las comisiones de compraventa del último año, con el total; también de un fondo que no tiene, para comparar |
| `find_files` | Buscar los Excel, CSV y PDF recientes en Descargas, Escritorio y Documentos, si el cliente no sabe la ruta (solo en local: en la web no se ofrece) |
| `load_files` | Cargar los ficheros de movimientos (uno por banco o bróker) y los PDF del cliente por su ruta (solo en local: en la web no se ofrece) |
| `load_positions` | Cargar lo que había en una cuenta, leído de una captura o un certificado, con los totales ya sumados (en local o con el enlace personal) |
| `load_example` | Cargar la cartera de ejemplo del reto (solo en local: en la web no se ofrece) |
| `clear_data` | Borrar lo cargado (en local o con el enlace personal) |

### Reglas de cálculo

- **Coste fiscal FIFO** por lotes. La comisión de compra va al coste; la de venta resta del importe.
- **Traspasos entre fondos**: no tributan. El fondo destino hereda los lotes del origen con su fecha y su coste. Mientras el dinero está en camino, cuenta en el patrimonio como «traspaso en curso».
- **Retenciones**: son impuesto adelantado, no pérdida. Restan del efectivo pero no de la ganancia.
- **Precios**: todas las herramientas valoran cada producto con su cierre de mercado en la fecha de las cifras o el último anterior (fuentes en la sección siguiente). Si no lo hay, usan el precio de su última operación y lo dicen, con su fecha. La misma fecha da la misma cifra en todas.
- **Evolución diaria**: las participaciones y el efectivo de cada día salen del mismo cálculo que el resto; solo cambia el precio. El índice de rentabilidad es TWR: encadena la variación de cada día descontando lo que entra o sale, así que una aportación no lo mueve. Con los movimientos del reto, el valor del 30-10-2026 con precios de mercado da los mismos 28.910,05 € que con el precio de las operaciones.
- **Decisiones**: se juzgan con lo que pasó después, con un margen de ±2 % para «neutro». Una compra sale «a favor» si lo comprado vale más; una venta, si lo vendido vale menos; un traspaso, si lo que llegó al destino vale más que lo que salió; una retirada, si la cartera bajó después. No es un consejo.
- **Rentabilidad**: ganancia = patrimonio final − patrimonio inicial − (aportaciones − retiradas) + retenciones. Se da sobre lo aportado y como TIR (pondera cuánto dinero estuvo y cuánto tiempo). Un periodo de menos de un año no se anualiza. El resumen de `get_value_history` trae la cuenta escrita (valor final − valor inicial − aportado + retirado + retenciones), con los términos ya redondeados para que cuadre al céntimo.
- **Fecha de los datos frente a hoy**: si el periodo pasa de la fecha de los datos, el resumen da lo que valía la cartera ese día, lo que vale con los últimos precios y el cambio entre las dos, con lo que entró o salió en medio aparte. Así el modelo no tiene que restar cifras de dos herramientas.
- **IRPF orientativo**: escala del ahorro vigente desde 2025 (del 19 al 30 %), regla de recompra de valores homogéneos (art. 33.5 f y g LIRPF: dos meses en lo que cotiza, un año en fondos) y compensación de pérdidas entre años con lo que hay en los datos (art. 49). No conoce otras rentas del ahorro ni pérdidas de antes de los datos, y lo dice.
- **Redondeo**: como el ROUND de Excel, para que las cifras cuadren con las del extracto.
- **Saldo**: el efectivo se recalcula fila a fila y se compara con la columna Saldo del Excel. Si no cuadra, se avisa.

### Precios de mercado

Para cada producto se prueba primero la fuente más oficial y se usa la primera cuya serie cuadra con los precios de las operaciones del Excel (en un fondo, al céntimo; en un cotizado, dentro del mínimo y el máximo del día):

- **Fondos**: la gestora (Vanguard) y, si no, Morningstar.
- **Acciones**: la bolsa (BME en Madrid; Euronext en París, Ámsterdam, Bruselas y Lisboa) y, si no, Yahoo Finance, Boursorama y Morningstar.
- **ETF y ETC**: Yahoo Finance, Boursorama y Morningstar.
- **Acciones y ETF de EE. UU.**: Nasdaq y, si no, los anteriores.
- **Divisas**: el cambio de referencia del BCE.

Cada respuesta dice de qué fuente sale cada precio, si es oficial y si cuadra con las operaciones. Si ninguna fuente tiene un producto, se valora con el precio de su última operación y se avisa. Son fuentes públicas que se usan aquí para uso personal y sin ánimo comercial. `scripts/precios-vivo.ts` comprueba la cadena contra la red con precios conocidos.

### Exposición y perfil

`get_exposure` mira la última cartera publicada de cada fondo y ETF en Morningstar: qué parte es renta variable, renta fija, liquidez u otros, y en qué países está cada parte. El peso de cada país en el fondo es su peso en la parte multiplicado por lo que pesa esa parte. Una acción cuenta entera en el país de su ISIN; el oro y las materias primas, en «sin país» y en dólares; un fondo cubierto a euros, entero en euros. La composición es la última publicada, no la de la fecha de las posiciones, y se guarda hasta fin de mes. En la versión web se piden como mucho dos fondos nuevos por pregunta (cada ficha pesa unos 600 KB); la siguiente pregunta sigue por donde se quedó.

`check_profile` toma el perfil de la hoja Cuenta (o el que se le pase), busca en los informes del banco la tabla de carteras modelo por perfil (en el reto, la página 5 del comité del 18-11-2026) y la compara con el reparto real. El riesgo medio es el SRI del documento de datos fundamentales (KID PRIIPs, el indicador vigente) ponderado por valor, con el efectivo como 1, y aparte el SRRI del antiguo KIID; los dos salen de Morningstar. Si más de un 20 % del patrimonio no lo tiene (las acciones no lo tienen), no se da. No da consejo: devuelve la diferencia y unas preguntas para hablarlo con el asesor.

`get_fund_fees` saca de la misma ficha de Morningstar los gastos corrientes (el TER, que el fondo ya descuenta de su valor liquidativo) y la comisión de gestión. Con la cartera cargada da lo que cuesta cada fondo al año en euros con su valor; con una lista de ISIN, los de cualquier fondo o ETF. Aparte da las comisiones de compraventa y los gastos de la cuenta pagados en el último año según los movimientos, y el total de las dos cifras.

### Capturas

Con `load_positions`, cada posición de una captura entra como si se hubiera aportado ese día a su valor: la rentabilidad se cuenta desde la captura y la ganancia anterior se guarda aparte. Su coste es su valor en la captura, no el coste fiscal real, y las herramientas lo dicen. Un producto no puede estar a la vez en el Excel y en una captura.

La herramienta devuelve los totales ya sumados: posiciones, efectivo, total impreso y ganancia previa. El total se copia del documento, no se suma: si las posiciones no cuadran con él por más de 1 €, da error; si es de 1 € o menos, avisa de que es probablemente redondeo del documento y pide dar el total impreso. Con varias cuentas cargadas, `get_value_history` con `cuenta` da el valor de una sola. Si la captura trae participaciones, se comparan con el precio de mercado y avisa si no cuadran por más de un 5 %.

### Los informes

Los PDF se trocean por páginas y se indexan con BM25 (MiniSearch), con tildes, plurales y «EE. UU.» normalizados. Cada pasaje sale con su documento y su página.

El «Informe de la cartera.pdf» del material es de otro cliente: no nombra ninguno de los productos del Excel. El servidor lo detecta al cargar, lo avisa en `get_overview` y no lo usa para responder.

### Otros Excel

La hoja de movimientos se busca por sus cabeceras y acepta sinónimos y cabeceras largas («Fecha de operación», «Tipo de operación», «Nº de participaciones», «Valor liquidativo», «Importe comisión», «IRPF»…) en cualquier orden. Las filas pueden venir desordenadas o de la más reciente a la más antigua. Si falta el importe o el precio, se calcula; sin columna ISIN, cada producto se reconoce por su nombre. Los números valen en formato español o inglés, y las ventas en negativo. Además de los seis tipos del reto, entiende dividendos, gastos (custodia, comisiones, intereses deudores y sus devoluciones), retenciones en fila aparte y transferencias según su signo. Un traspaso que llega de otra entidad cuenta como aportación, no como ganancia; uno que sale y no vuelve en un mes, como retirada. También entiende splits y contrasplits, planes de ahorro, libros con varias hojas (las filas repetidas entre hojas no cuentan dos veces) y movimientos en otra divisa con su tipo de cambio. Una venta de más, un traspaso sin pareja, otra divisa sin tipo de cambio o un saldo que no cuadra no rompen nada: se avisa y se sigue.

También lee el CSV de transacciones de Trade Republic (`symbol`, `shares`, `price`, `amount`, `tax`…): sus transferencias entran como aportaciones o retiradas, y el bono por invitar a alguien (REFERRAL) cuenta como rendimiento, no como dinero aportado. En una venta, el importe se toma bruto.

También lee las transacciones de Degiro (sin columna de tipo: el signo de «Número» dice si es compra o venta), su Estado de cuenta (ingresos, dividendos, retenciones y costes, sin contar dos veces las compras), los CSV de Scalable y Lightyear (las órdenes canceladas o rechazadas no cuentan) y las operaciones de fondos de MyInvestor que da el portal de Inversis (un `.xls` que por dentro es HTML).

Puede haber un fichero de movimientos por cada banco o bróker: se suman, cada uno con su efectivo, y las filas se citan con su fichero («3 de degiro.csv»). Las participaciones de un mismo valor se juntan para el coste fiscal: una venta saca primero las más antiguas, estén en el bróker que estén. Un extracto más reciente del mismo bróker sustituye al anterior con `reemplazar: true`. Un traspaso de un bróker a otro no se empareja: se avisa, y cuenta como una retirada y una aportación.

Un extracto que solo trae movimientos de efectivo (como el Excel de la cuenta de MyInvestor, sin ISIN ni participaciones) da un error claro y no se carga: las posiciones de esa cuenta se pasan con `load_positions`, leídas del certificado de posiciones o de una captura.

Los productos del reto tienen una ficha en `data/catalogo.json` (clase, región, sector y alias en castellano, con la fuente). Un producto sin ficha se clasifica por su nombre (ETF, ETC o fondo) o sale como «sin clasificar». Si la carpeta de datos trae su propio `catalogo.json`, se añade al anterior.

## Cómo está comprobado

- `npm test`: 719 tests. Las cifras del reto se comparan con un cálculo independiente en Python con `Decimal` (`test/oraculo.py`); además hay Excel sintéticos con los casos raros, y los precios se prueban sin red, con respuestas de la forma de las reales.
- `scripts/humo.ts`: conecta con el cliente MCP oficial, por stdio o por HTTP, y llama a las 22 herramientas (19 por HTTP, donde no se ofrecen las que leen el ordenador del cliente). Sin carpeta, arranca vacío sobre una carpeta temporal y prueba la carga y el borrado.
- `scripts/precios-vivo.ts`: pide a las fuentes de verdad los precios de las operaciones del reto y de otros valores conocidos, y comprueba que cuadran.
- `evals/`: preguntas de cliente pasadas a Claude conectado solo a este servidor. Comprueban las cifras esperadas, que ninguna cifra salga de la nada y que las citas existan. Las de `reservadas.yaml` las escribió alguien que no vio el código y se usan solo para medir. `v2.yaml` (precios de mercado, con fechas pasadas fijas) depende de la red, y `vacio.yaml` arranca el servidor vacío con una carpeta nueva por pregunta. El corrector (`evals/corrector.ts`) tiene sus propios tests con respuestas inventadas, buenas y malas, y `evals/puntuar.ts` vuelve a puntuar un resultado guardado sin llamar al modelo.

## Desarrollo

```
npm install
npm test
npm run mcp -- --ejemplo         # servidor por stdio con data/reto
npm run empaquetar && npm run dev  # Worker en local (Cloudflare)
npm run navegador                # public/subir.js, el código de la página de subida
npm run build                    # dist/, que se versiona para que funcione npx
npm run panel                    # panel de pruebas en http://127.0.0.1:4321
```

El panel tiene un chat con Claude conectado al servidor, que usa el `claude` instalado y su cuenta. También trae las preguntas de prueba, para lanzarlas con un clic, la cartera tal como la ven las herramientas, un probador de cada herramienta y las últimas respuestas de las evals. Con `npm run panel -- --datos <carpeta>` carga otros ficheros.

## Licencia

MIT.
