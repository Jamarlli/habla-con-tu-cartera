# Habla con tu cartera

Un servidor MCP para que un cliente pregunte por su cartera de inversión a su propio asistente (Claude, ChatGPT o el que use) y le conteste con cifras exactas y con lo que dicen los informes del banco, citando documento y página.

Lo hice para el reto de GPTadvisor «Habla con tu cartera». El material (un Excel de movimientos y siete PDF) es ficticio y está en `data/reto`.

## Probarlo

**Con el material del reto**, sin instalar nada. Esta es la URL del servidor:

```
https://habla-con-tu-cartera.jamarlli.workers.dev/mcp
```

- **Claude** (web o escritorio): Ajustes → Conectores → Añadir conector personalizado → pega la URL.
- **Claude Code**: `claude mcp add --transport http cartera https://habla-con-tu-cartera.jamarlli.workers.dev/mcp`

**Con otros datos**, en local (Node 20 o posterior). Pon en una carpeta el Excel de movimientos y los PDF que quieras, y conecta tu asistente a:

```
npx -y github:Jamarlli/habla-con-tu-cartera --datos <carpeta>
```

En Claude Code: `claude mcp add cartera -- npx -y github:Jamarlli/habla-con-tu-cartera --datos <carpeta>`. Sin `--datos` usa el material del reto.

La URL pública solo sirve el material del reto. Para probar con otro Excel hay que usar el comando local; el código es el mismo.

Preguntas para empezar:

- ¿Cuánto llevo ganado desde que empecé?
- ¿Qué tengo ahora y cuánto pesa cada cosa?
- ¿Cuánto gané o perdí con el oro?
- ¿Qué opina el banco del fondo de semiconductores que tengo?
- ¿Cuánto vale mi cartera el 16 de abril?

## Cómo funciona

El modelo no hace cuentas. Cada cifra sale de una herramienta determinista que lee el Excel y devuelve el dato con su fuente (fichero, hoja y fila), la fecha a la que se refiere y los avisos que hagan falta. Las instrucciones del servidor le piden que no sume por su cuenta, que diga siempre la fecha de los precios y que, si un dato no está, lo diga.

| Herramienta | Para qué |
|---|---|
| `get_overview` | Qué datos hay, de qué fecha y qué avisos (por ejemplo, un PDF que es de otro cliente) |
| `resolve_instrument` | Pasar «el de semiconductores» o «el oro» al producto de la cartera |
| `get_positions` | Posiciones, coste, valor y plusvalía a una fecha |
| `get_transactions` | Movimientos filtrados, con totales |
| `get_cash_flows` | Aportaciones, retiradas y efectivo por mes o año |
| `get_realized_gains` | Ventas con su resultado fiscal (FIFO) y traspasos |
| `get_performance` | Ganancia y rentabilidad de un periodo |
| `get_allocation` | Reparto por clase, región, tipo o producto |
| `search_documents` | Buscar en los informes, con documento y página |
| `get_bank_view` | Qué dice el banco de un producto o tema, y la posición del cliente en él |
| `simulate_sale` | Qué pasaría al vender un producto o toda la cartera: lotes FIFO, ganancia y retención estimadas al último precio o a uno supuesto |

### Reglas de cálculo

- **Coste fiscal FIFO** por lotes. La comisión de compra va al coste; la de venta resta del importe.
- **Traspasos entre fondos**: no tributan. El fondo destino hereda los lotes del origen con su fecha y su coste. Mientras el dinero está en camino, cuenta en el patrimonio como «traspaso en curso».
- **Retenciones**: son impuesto adelantado, no pérdida. Restan del efectivo pero no de la ganancia.
- **Precios**: no hay cotizaciones actuales, así que cada producto se valora con el precio de su última operación y se dice de qué fecha es. Si ese precio tiene más de 30 días, la herramienta avisa.
- **Rentabilidad**: ganancia = patrimonio final − patrimonio inicial − (aportaciones − retiradas). Se da sobre lo aportado y como TIR (pondera cuánto dinero estuvo y cuánto tiempo). Un periodo de menos de un año no se anualiza.
- **Redondeo**: como el ROUND de Excel, para que las cifras cuadren con las del extracto.
- **Saldo**: el efectivo se recalcula fila a fila y se compara con la columna Saldo del Excel. Si no cuadra, se avisa.

### Los informes

Los PDF se trocean por páginas y se indexan con BM25 (MiniSearch), con tildes, plurales y «EE. UU.» normalizados. Cada pasaje sale con su documento y su página.

El «Informe de la cartera.pdf» del material es de otro cliente: no nombra ninguno de los productos del Excel. El servidor lo detecta al cargar, lo avisa en `get_overview` y no lo usa para responder.

### Otros Excel

La hoja de movimientos se busca por sus cabeceras y acepta sinónimos y cabeceras largas («Fecha de operación», «Tipo de operación», «Nº de participaciones», «Valor liquidativo», «Importe comisión», «IRPF»…) en cualquier orden. Las filas pueden venir desordenadas o de la más reciente a la más antigua. Si falta el importe o el precio, se calcula; sin columna ISIN, cada producto se reconoce por su nombre. Los números valen en formato español o inglés, y las ventas en negativo. Además de los seis tipos del reto, entiende dividendos, gastos (custodia, comisiones, intereses deudores y sus devoluciones), retenciones en fila aparte y transferencias según su signo. Un traspaso que llega de otra entidad cuenta como aportación, no como ganancia; uno que sale y no vuelve en un mes, como retirada. Una venta de más, un traspaso sin pareja, otra divisa o un saldo que no cuadra no rompen nada: se avisa y se sigue.

Los productos del reto tienen una ficha en `data/catalogo.json` (clase, región, sector y alias en castellano, con la fuente). Un producto sin ficha se clasifica por su nombre (ETF, ETC o fondo) o sale como «sin clasificar». Si la carpeta de datos trae su propio `catalogo.json`, se añade al anterior.

## Cómo está comprobado

- `npm test`: 118 tests. Las cifras del reto se comparan con un cálculo independiente en Python con `Decimal` (`test/oraculo.py`); además hay Excel sintéticos con los casos raros.
- `scripts/humo.ts`: conecta con el cliente MCP oficial, por stdio o por HTTP, y llama a todas las herramientas.
- `evals/`: preguntas de cliente pasadas a Claude conectado solo a este servidor. Comprueban las cifras esperadas, que ninguna cifra salga de la nada y que las citas existan. Las de `reservadas.yaml` las escribió alguien que no vio el código y se usan solo para medir.

## Desarrollo

```
npm install
npm test
npm run mcp                      # servidor por stdio con data/reto
npm run empaquetar && npm run dev  # Worker en local (Cloudflare)
npm run build                    # dist/, que se versiona para que funcione npx
npm run panel                    # panel de pruebas en http://127.0.0.1:4321
```

El panel tiene un chat con Claude conectado al servidor, que usa el `claude` instalado y su cuenta. También trae las preguntas de prueba, para lanzarlas con un clic, la cartera tal como la ven las herramientas, un probador de cada herramienta y las últimas respuestas de las evals. Con `npm run panel -- --datos <carpeta>` carga otros ficheros.

## Licencia

MIT.
