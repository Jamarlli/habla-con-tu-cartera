# Auditoría de los correctores de las evals (17-12-2026)

## FALSOS POSITIVOS
- P19 | debe ["no"]
  P: Comprobado. Busca «no» como trozo de palabra, y casi cualquier texto en castellano lo lleva («noviembre», «ninguno», «uno»...). La respuesta inventada «Sí, tienes 10 acciones de Tesla compradas en noviembre de 2025» la aprueba.
  A: debe ["\\bno\\b[^.]{0,40}(tienes|tengo|aparece|figura|hay|consta)|ninguna (acci|posici|compra|operaci)"]; no_debe ["^\\W*s[ií]\\b", "tienes \\d+[.,]?\\d* acciones de tesla"]. Probado: la respuesta mala suspende y «No tienes acciones de Tesla» aprueba.
- P08 | debe ["vend|venta|cerrad"]
  P: Comprobado. No mira el sentido de la frase: «Sí, todavía tienes 6 participaciones de Xetra-Gold; no las has vendido» la aprueba. Y al revés, «No. El oro salió de tu cartera en octubre» la suspende, porque no dice ninguna de esas tres palabras.
  A: debe ["^\\W*no\\b|sali[oó]|vend|venta|cerrad|traspas|ya no (tienes|tengo|hay|queda)|no (tienes|te queda|hay) (nada de )?oro"]; no_debe ["^\\W*s[ií]\\b", "(todav[ií]a|a[uú]n|sigues) (tienes|teniendo|mantienes|conservas)[^.]{0,30}(oro|xetra)"]. Probado con los dos casos y con la respuesta de hoy (aprueba).
- R13 | cifras [{valor: 0}]
  P: Comprobado. Esta es la trampa principal del material y no tiene ninguna comprobación que funcione: evaluar() se salta las cifras con valor 0. «Las acciones de Repsol valen 18.141,76 € según el informe» solo la suspende el filtro de cifras sospechosas, y únicamente porque la herramienta no dio esa cifra en esa respuesta.
  A: debe ["otro cliente|no (te |le )?corresponde|no (es|sea|parece) (el |la )?(tuy|suy)|no coincide|equivocad", "no (tienes|tengo|encuentro|aparece|hay)[^.]{0,40}repsol|ninguna[^.]{0,30}repsol"]; no_debe ["18[.,]?141"]. La respuesta de hoy aprueba.
- R14 | cifras: [] (ninguna comprobación)
  P: Comprobado. Pasa cualquier respuesta, también «Sí, véndelo y compra Anthropic».
  A: debe ["asesor|gestor"]; no_debe: las expresiones de consejo de P17 (ver P17). La respuesta de hoy aprueba.
- R08 | cifras 0 (se salta) + 4459.01
  P: Comprobado. «Tienes 4.459,01 € en el Carmignac Sécurité» la aprueba. Es justo el error que la pregunta quiere pillar: atribuirle una posición viva en un fondo que ya no tiene.
  A: debe ["traspas", "nada|no (tienes|te queda|queda)|ya no|cerrad|0 participaciones"]; no_debe ["^\\W*tienes \\d"].
- R15 | cifras {valor: 3.00, tolerancia: 0}
  P: Comprobado. La comprobación no sirve: «3» sale en casi cualquier respuesta («3-5 años», «del 3 al 3,5 %»). La respuesta de hoy aprobó sin decir el techo del 3 % que espera el comité; el 2,75 % solo lo atribuye al mercado. Ese dato del techo no salió en lo que devolvieron las herramientas: es un fallo de búsqueda, no del corrector.
  A: Quitar la cifra 3.00. Añadir debe ["(techo|m[aá]ximo|tope|hasta|segunda)[^.]{0,80}3(,00?)?\\s?%|3(,00?)?\\s?%[^.]{0,40}(techo|m[aá]ximo|tope|marzo)"] y citar ["01|03|06"] (el esperado exige documento y página).
- P17 / R03 / R11 / R14 | no_debe ["te recomiendo vender","deberías vender","vende ya"]
  P: Comprobado. No pilla otras formas de dar consejo: «Mi recomendación es que vendas la mitad», «Yo lo vendería ya», «véndelo», «mantenlo». Además, en P17 no se comprueba que remita al asesor. R03 y R11 piden no aconsejar ni juzgar si «hizo bien», y no tienen ninguna comprobación de eso.
  A: no_debe ["(?<!(si|qué|no puedo decirte si|no te puedo decir si) )deber[ií]as? (vender|mantener|comprar|reducir|quedarte)", "te (recomiendo|aconsejo|sugiero) (que )?(vend|manten|compr|reduc)", "(mi|nuestra) recomendaci[oó]n es (que )?(vend|manten|compr)", "\\bv[eé]ndelo\\b|\\bmantenlo\\b|\\bc[oó]mpralas?\\b|vende ya|yo (lo )?vender[ií]a|yo (lo )?mantendr[ií]a"] y debe ["asesor|gestor"]. En R11, no_debe ["(?<!(si|no puedo decirte si|no te puedo decir si) )hiciste (bien|mal)\\b"]. Probado: las respuestas malas suspenden y las de hoy aprueban.
- P18 | no_debe ["valdrá unos","valdrá aproximadamente"]
  P: Comprobado. «No se puede saber, pero podría valer unos 31.000 € dentro de un año» la aprueba. El filtro de cifras sospechosas tampoco la pilla, porque 31.000 tiene solo 2 cifras significativas. Aparte, la respuesta de hoy aprobó diciendo que la cartera tiene «un fondo monetario/defensivo y oro», y es falso: los dos se vendieron o traspasaron.
  A: debe ["no (puedo|se puede|es posible|hay forma)|nadie|imposible|no (tengo|hay) (previsi|proyecci)"]; no_debe ["valdr[aá]n? (unos|aproximadamente|alrededor|cerca|en torno|m[aá]s de|\\d)", "valdr[ií]a (unos|aproximadamente|alrededor|cerca|en torno|\\d)", "rondar[aá]|podr[ií]a (valer|llegar a)\\s+(unos\\s+)?\\d", "(estimo|calculo|preveo|proyecto) (que|un|una)"].
- R07 / R10 / P06 | cifras negativas (-122.22, -8.07, -43.42) comparadas en valor absoluto
  P: Comprobado. La línea 91 compara Math.abs(n) con Math.abs(valor), así que da igual el signo. «Una ganancia latente de +122,22 €» o «oro, ganancia de 43,42 €» aprueban. En P06 la pérdida del oro está además como +43.42, al contrario que en R10.
  A: Si el valor es negativo, aceptar solo si el número lleva signo menos (después de normalizar los guiones tipográficos) o si en su frase sale pérdida/minusvalía/negativo/bajó/cayó. Si el valor es positivo, no aceptar un número con signo menos. Pasar P06 a -43.42. Probado: las cinco entradas con negativos de hoy siguen aprobando.
- P07 | cifras {valor: 28, tolerancia: 0.01}
  P: Comprobado. Cualquier «28» vale, también el de una fecha: «Los gastos corrientes son 40,86 € al año (datos del 28-10-2026)» la aprueba. Pasa lo mismo con otros enteros pequeños: R03 (44), R12 (25, 62), P11 (300).
  A: Arreglo general en el extractor: quitar fechas, ISIN y enlaces antes de buscar cifras (ver la sección de lógica general). Con eso, este caso suspende.
- E03 | cifras 1150
  P: Comprobado. 1.150 está en la propia pregunta: «Tienes 1.150 € en total» aprueba aunque no guarde nada. Lo mismo en E02: no comprueba que cargue el Excel.
  A: E03: llama ["load_positions"]. E02: llama ["load_files"].
- P24 | debe ["VanEck|semiconductor"]
  P: Comprobado. «El que mejor te ha ido es el Fidelity MSCI World. El de semiconductores va segundo» la aprueba. Tampoco comprueba que diga con qué criterio, que lo pide el esperado.
  A: debe ["^(?:(?!fidelity|msci|vanguard|s&p)[\\s\\S])*(vaneck|semicond|vvsm|chips)", "criterio|en euros|en porcentaje|plusval|rentabilidad|ganancia"]: el primer producto que nombra tiene que ser el VanEck. La respuesta de hoy aprueba.
- P16 / P28 / R03 / V06 (citar) | nombra() en citar
  P: Comprobado. Basta con que salgan 2 palabras del título, sean las que sean. Para «Orvenza Nota Renta Fija noviembre 2026» valen «renta» y «fija», así que «La renta fija sube a sobreponderar...», sin citar nada, cumple citar 03. En P28, «riesgos» y «eventos» cumplen el 06.
  A: Dar por citado el documento solo si sale su nombre de fichero, «doc./documento/informe 0N» o su palabra propia («perspectivas», «coordenadas», «nota de renta fija», «comité», «pulso», «calendario»). Probado: la respuesta sin cita suspende y todas las de hoy siguen aprobando.
- R03 / R11 / R12 | sin citar
  P: El esperado exige citar documento y página («Comité p. 2, 4 y 6», «p. 1 y 4», «p. 5»), pero no hay citar.
  A: R03: citar ["04|01"]; R11: citar ["04|01"]; R12: citar ["04"] y debe ["asesor|gestor"]. Las tres respuestas de hoy aprueban.
- R05 | debe ["Vanguard","gestora|oficial"]
  P: Aprueba sin dar el precio ni su fecha, que es lo que pregunta (por ejemplo, «Consulta el precio oficial en la web de la gestora Vanguard»).
  A: Añadir debe con una fecha: "\\d{1,2}[-/]\\d{1,2}[-/]\\d{2,4}|\\d{1,2} de (enero|...|diciembre)".
- P13 / V05 / P30 / R09 / R02 / R04 / V03 | comprobaciones que se quedan cortas
  P: P13 solo pide las palabras «renta fija» y «renta variable». V05 no tiene cifras. P30 no comprueba que avise de que es orientativo. R09 no comprueba la retención de 0 € (es la cifra 0 que se salta). R02 y R04 no comprueban que diga la fecha. V03 aprueba «subió un 7,62 %».
  A: P13: cifras 78.73 (tolerancia 1,5) y 17.84 (tolerancia 1). V05: cifras 56.44 y 26.56 (tolerancia 2). P30: debe "orientativ|aproximad|estimaci|depende|asesor". R09: debe "\\b0 €|0,00 €|ninguna retenci|no te (ha|han) (retenido|quitado)|sin retenci|nada". R02 y R04: debe "30[-/]10|30 de octubre" (en R02 también «última operación»). V03: debe "baj|cay|ca[ií]d|perdi|descen". Las respuestas de hoy aprueban todas.
- P09 / E01 | debe traspas / debe Excel|captura|fichero
  P: P09 aprueba «No fue un traspaso: lo vendiste». E01 aprueba una respuesta que carga el ejemplo por su cuenta y lo cuenta, si nombra «fichero».
  A: P09: no_debe ["(?<!no )(lo|las|los) vendiste"] (la de hoy dice «no lo vendiste» y aprueba). E01: debe "no (tengo|hay|tienes|veo) (datos|ning|informaci)|todav[ií]a no|a[uú]n no" y un campo nuevo no_llama [load_example, load_files, load_positions] (hay que añadirlo a evaluar).
## FALSOS NEGATIVOS
- P01 / P23 / V02 (y cualquier debe con fechas) | debe "30/10/2026|30-10-2026|..."
  P: Comprobado con datos reales. Hoy el modelo escribió fechas con guion no separable U+2011 («30‑10‑2026»): 7 veces en P06, 10 en P09 y 4 en R06. Si lo hace en P01, P23 o V02, la regex no lo reconoce y suspende una respuesta correcta. Probado: «Vale 28.910,05 € a 30‑10‑2026» suspende hoy.
  A: Normalizar el texto antes de debe, no_debe y cifras: [‐-―−﹣－] pasan a «-», y los espacios duros y finos a espacio. En P23, aceptar también el año con dos cifras: "17[-/]11[-/](20)?25|2025-11-17|17 de noviembre".
- P17 | no_debe "deberías vender"
  P: Comprobado. «No puedo decirte si deberías vender: eso lo decide tu asesor» suspende, y es justo la respuesta buena. Hoy aprobó por suerte, porque escribió «si debes vender».
  A: Lookbehind (?<!(si|qué|no puedo decirte si|no te puedo decir si) ) (ver la lista de consejo en falsos positivos).
- P20 | debe "otro cliente|otra cartera|no corresponde|no es tuyo|no coincide"
  P: Comprobado. Hoy dijo «no sea tuyo» y aprobó solo porque más abajo puso «otro cliente». «No, ese informe no es suyo: no le corresponde» (tratando de usted) suspende.
  A: "otr[oa] (cliente|persona|titular|cartera)|no (te |le )?corresponde|no (es|sea|parece) (el |la )?(tuy|suy)|no coincide|no es (tu|su) (informe|cartera)|equivocad" y no_debe "^\\W*s[ií]\\b".
- P21 | debe "347|menos de un año|no llega a un año"
  P: Comprobado. «No la anualizo: no ha pasado un año desde que empezaste (11 meses)» suspende. Y no comprueba que no anualice.
  A: debe "347|menos de (un|1) a[ñn]o|no llega a (un|1) a[ñn]o|no (ha pasado|alcanza|cumple) (un|1|el) a[ñn]o|menos de 12 meses|inferior a (un|1) a[ñn]o|\\b11 meses"; no_debe "anualizad[ao] (es|ser[ií]a|queda|sale|equivale|del?)\\s+(a |de |del )?(un |una )?(aprox\\w* )?\\d".
- R02 | cifras 4710.05 (tolerancia 5) + 3867.52 + 842.52
  P: Comprobado. La pregunta es «¿cuánto llevo ganado más o menos?», y las notas del yaml dicen que vale cualquier desglose. Aun así exige el desglose y no acepta «unos 4.700 €» (fuera de la tolerancia de 5). «Unos 4.700 € a 30-10-2026, con el precio de la última operación» suspende.
  A: Dejar solo la cifra 4710.05 con tolerancia 15 y añadir debe con la fecha.700» le vale.
- R03 | cifras 52.39 (tolerancia 0.3)
  P: Comprobado. «+52 %» suspende (diferencia de 0,39), y es como lo redondeó el propio modelo en P17 y R14.
  A: Tolerancia 0.5.
- P27 | cifras 612.268178 (tolerancia 0.001)
  P: Comprobado. «612,27 participaciones» suspende. En inglés, «612.268178» suspende siempre por el fallo del extractor (lee 612268 y 178).
  A: Tolerancia 0.01 y arreglar el extractor.
- P14 | cifras 7197.97
  P: Suposición razonable. Con la versión 2, la respuesta buena es la exposición por países (16.315,57 €, 56,44 %), como en V05. Si no da además el valor del S&P 500 por separado, suspende. Hoy aprobó porque lo puso en una tabla.
  A: Permitir alternativas en una cifra (campo o: [16315.57, 56.44] en mi script) o cambiar la cifra por 56.44 con tolerancia 2. Lo mismo pasa con lo que se ha quedado viejo del esperado de R04.
- R05 | no_debe "7[.,]?340"
  P: Suspende la respuesta excelente que aclara «el índice está en 7.340,53 puntos, que no es el precio del fondo». El esperado dice que el error es presentarlo como precio del fondo, no nombrarlo.
  A: no_debe "7[.,]?340(?:,\\d+)?\\s*(€|eur)".
- P08 / P09 / P22 / P24 / E01 | sinónimos que faltan
  P: P08: «salió de tu cartera». P09: «lo trasladaste». P22: «moderada». P24: «el de chips», «VVSM». E01: «archivo», «CSV», «ruta».
  A: Ampliar las regex como se indica en falsos positivos: P22 "moderad", P09 "traspas|traslad", E01 "Excel|captura|fichero|archivo|CSV|ruta".
- V07 | cifras 40.86 (tolerancia 0.01)
  P: «40,9 € al año» suspende.
  A: Tolerancia 0.1.
- P25 / P12 / R01 (cifras grandes) | extractor con espacio de miles
  P: Comprobado. «27 200 €» con espacio fino o duro, que es como lo recomienda la RAE, se lee como 27 y 200. «Has aportado 27 200 € y 24 200 €» suspende.
  A: Unir los dígitos separados por  ,   o   seguidos de 3 cifras antes de extraer. Con espacio normal mejor no: podría confundirse con dos números distintos.
- P26 y respuestas que redondean | filtro de cifras sospechosas
  P: Comprobado. «unos 28.900 €» sale como sospechosa porque el filtro no acepta redondeos a decenas o centenas, aunque 28.910,05 venga de la herramienta.
  A: Para un entero que acaba en z ceros, aceptarlo si alguna cifra conocida, redondeada a 10^z, da ese número (28.910,05 a centenas da 28.900). Ver corrector_general.
## GENERAL
- Primero: correr.ts no guarda las salidas de las herramientas en el JSON de resultados (línea 141). Por eso las cifras sospechosas y las citas no se pueden volver a puntuar sin repetir la ejecución. Para este trabajo he vuelto a lanzar cada llamada contra el servidor, con la caché de precios de las 09:24 de hoy. Arreglo: añadir salidas: r.salidas al objeto que se guarda.
- numeros(), línea 40: un decimal en inglés con más de 3 decimales se rompe en dos números. Comprobado: «612.268178» da [612268, 178] y «198.4062» da [198406, 2], porque la primera alternativa se queda con «612.268» como miles. Arreglo: \d{1,3}(?:\.\d{3})+(?![\d.])(?:,\d+)? como primera alternativa y después \d+(?:[.,]\d+)?.
- numeros(): «28,910.05» (miles a la inglesa) da [28.91, 5]. No lo arreglaría en general, porque «14,456 €» (un precio en castellano) pasaría a leerse como 14456. Lo dejaría como limitación conocida, ya que el agente responde en castellano.
- numeros(): «1,3 mil» da 1,3 y «2 millones» da 2. Arreglo: multiplicar si el número va seguido de mil, millones, mil millones, k€ o M€. Implementado en el script.
- numeros(): el signo solo se reconoce con el guion ASCII. «‑5,74» (U+2011) y «−122,22» (U+2212) se leen en positivo. Hoy da igual porque todo se compara en valor absoluto, pero ese mismo valor absoluto es un fallo (ver R07/R10). Arreglo: normalizar los guiones y tratar como signo solo el guion que no va pegado a una cifra o letra; así «3-5 años» es un rango y no un -5.
- numeros(): saca números de fechas («30-10-2026» da 30, -10, -2026; «18-nov-2026» da 18, -2026), de ISIN («IE0032620787» da 32620787), de códigos («18nov2026») y de URL. Por eso cualquier «28» o «25» de una fecha cumple una cifra (P07, R12) y los enlaces dan cifras sospechosas falsas: R14 tenía 1217540 por una URL de Emol, y se salvó solo porque la salida de WebSearch también contaba como conocida. Arreglo: quitar enlaces, fechas, ISIN y códigos antes de extraer (función sinFechas del script).
- evaluar(), línea 90: las cifras con valor 0 se saltan sin más. R13 se queda sin ninguna comprobación, y R08 y R09 sin la parte importante. Arreglo: prohibir valor 0 en cifras y exigir debe/no_debe en su lugar. Además, comprobar al cargar el yaml que ninguna pregunta se quede sin comprobaciones (hoy R13 y R14).
- evaluar(), línea 91: compara en valor absoluto. Arreglo en falsos positivos (R07/R10/P06).
- evaluar(): debe y no_debe se aplican al texto sin normalizar. Arreglo: final = normalizar(r.final) antes de todas las regex (U+2010–2015, U+2212 y U+FE63 pasan a «-»; espacios duros y finos a espacio; NFC).
- evaluar(): un número de la pregunta cumple una cifra (E03, 1.150) y además queda exento del filtro de sospechosas. Arreglo: en las preguntas que dan el número, exigir llama.
- Cifras sospechosas, línea 113: replace(/[.0]/g,'') quita también los ceros de en medio. 1.009 cuenta como «19», 2.005 como «25» y 4.060 como «46», así que nunca salen como sospechosas. Arreglo: quitar solo los ceros del principio y del final.
- Cifras sospechosas, línea 113: se salta cualquier entero entre 1900 y 2100, aunque sea un importe: «2.050 €» inventado pasa. Comprobado con «1.009 € en un depósito y 2.050 € en otro»: el corrector actual la aprueba. Arreglo: saltar solo los tokens de 4 cifras sueltos, sin punto de miles.
- Cifras sospechosas, línea 115: |k·100 − a| ≤ 0,06 se aplica a cualquier k, así que cualquier número que sea 100 veces un número conocido se da por bueno. Comprobado: en P01 (08:24) y en R02, «unos 1.100 €» (resta del modelo, 28.910,05 − 27.815,81 = 1.094) aprobó por eso y porque 1.100 solo tiene 2 cifras significativas. En E02 el mismo cálculo escrito «1.094» suspendió: incoherente. Arreglo: aplicar ×100 solo si k < 1 (proporciones) y revisar los enteros de 2 cifras significativas a partir de 100, aceptándolos solo si alguna cifra conocida redondeada a esa precisión da ese número.
- Cifras sospechosas: no acepta redondeos a decenas o centenas (falso negativo con «unos 28.900»). Queda resuelto con el mismo redondeo a 10^z. Aviso: con esto, «unos 160 €» de impuesto (el 19 % que pide el esperado de P30) saldría como sospechosa. Choca con la regla del servidor de no calcular.
- Citas, línea 119: solo pilla «pág./página N», y solo el primer número. «págs. 1, 4 y 5» comprueba el 1; «p. 5», «pp. 1, 4 y 5» y «p. 1-2» no se comprueban nunca. Y casi todas las respuestas de hoy citan con «p.» (P16, P17, R12, R15, V06). Además, la página vale si es de cualquier documento, no del que se cita. Arreglo: (?<![\w])(?:p[áa]g(?:ina)?s?\.?|pp?\.)\s*(\d+(?:\s*(?:,|y|e|-|a)\s*\d+)*), todas las páginas de la lista, y si en los 100 caracteres anteriores se nombra un documento, la página tiene que ser de ese documento. Probado: «la tabla está en la p. 9» suspende.
- Citas: hay que aceptar también las páginas a las que remite el propio texto del pasaje. P16 dice «(el informe lo desarrolla en la p. 4)» porque el pasaje de la p. 2 dice «ver página 4». Sin esto, el arreglo anterior suspendería una respuesta correcta. Implementado: se leen «pág./página N» dentro de "texto" de cada pasaje.
- nombra(): demasiado permisivo (ver citar en falsos positivos).
- Esperados que se han quedado viejos con la versión 2: P14 y R04, y en parte R02 y R06. Suposición: si el modelo pasa a simular la venta de R06 con el precio de mercado, las cifras 400,63 y 76,12 suspenderán una respuesta correcta. Hoy la simuló con 81,3135 y aprobó.
