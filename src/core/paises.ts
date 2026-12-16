/** Países (código ISO de 3 letras, como los da Morningstar), su divisa y los grupos de países. */

// iso3, iso2 (prefijo del ISIN), nombre, divisa
const TABLA: [string, string, string, string][] = [
  ["USA", "US", "Estados Unidos", "USD"],
  ["CAN", "CA", "Canadá", "CAD"],
  ["MEX", "MX", "México", "MXN"],
  ["BRA", "BR", "Brasil", "BRL"],
  ["ARG", "AR", "Argentina", "ARS"],
  ["CHL", "CL", "Chile", "CLP"],
  ["COL", "CO", "Colombia", "COP"],
  ["PER", "PE", "Perú", "PEN"],
  ["URY", "UY", "Uruguay", "UYU"],
  ["ESP", "ES", "España", "EUR"],
  ["FRA", "FR", "Francia", "EUR"],
  ["DEU", "DE", "Alemania", "EUR"],
  ["ITA", "IT", "Italia", "EUR"],
  ["PRT", "PT", "Portugal", "EUR"],
  ["NLD", "NL", "Países Bajos", "EUR"],
  ["BEL", "BE", "Bélgica", "EUR"],
  ["LUX", "LU", "Luxemburgo", "EUR"],
  ["IRL", "IE", "Irlanda", "EUR"],
  ["AUT", "AT", "Austria", "EUR"],
  ["FIN", "FI", "Finlandia", "EUR"],
  ["GRC", "GR", "Grecia", "EUR"],
  ["EST", "EE", "Estonia", "EUR"],
  ["LVA", "LV", "Letonia", "EUR"],
  ["LTU", "LT", "Lituania", "EUR"],
  ["SVK", "SK", "Eslovaquia", "EUR"],
  ["SVN", "SI", "Eslovenia", "EUR"],
  ["HRV", "HR", "Croacia", "EUR"],
  ["CYP", "CY", "Chipre", "EUR"],
  ["MLT", "MT", "Malta", "EUR"],
  ["BGR", "BG", "Bulgaria", "EUR"],
  ["DNK", "DK", "Dinamarca", "DKK"],
  ["SWE", "SE", "Suecia", "SEK"],
  ["POL", "PL", "Polonia", "PLN"],
  ["CZE", "CZ", "Chequia", "CZK"],
  ["HUN", "HU", "Hungría", "HUF"],
  ["ROU", "RO", "Rumanía", "RON"],
  ["GBR", "GB", "Reino Unido", "GBP"],
  ["CHE", "CH", "Suiza", "CHF"],
  ["NOR", "NO", "Noruega", "NOK"],
  ["ISL", "IS", "Islandia", "ISK"],
  ["LIE", "LI", "Liechtenstein", "CHF"],
  ["MCO", "MC", "Mónaco", "EUR"],
  ["ALB", "AL", "Albania", "ALL"],
  ["MNE", "ME", "Montenegro", "EUR"],
  ["MKD", "MK", "Macedonia del Norte", "MKD"],
  ["SRB", "RS", "Serbia", "RSD"],
  ["TUR", "TR", "Turquía", "TRY"],
  ["RUS", "RU", "Rusia", "RUB"],
  ["UKR", "UA", "Ucrania", "UAH"],
  ["ISR", "IL", "Israel", "ILS"],
  ["SAU", "SA", "Arabia Saudí", "SAR"],
  ["ARE", "AE", "Emiratos Árabes Unidos", "AED"],
  ["QAT", "QA", "Catar", "QAR"],
  ["KWT", "KW", "Kuwait", "KWD"],
  ["EGY", "EG", "Egipto", "EGP"],
  ["ZAF", "ZA", "Sudáfrica", "ZAR"],
  ["MAR", "MA", "Marruecos", "MAD"],
  ["NGA", "NG", "Nigeria", "NGN"],
  ["JPN", "JP", "Japón", "JPY"],
  ["CHN", "CN", "China", "CNY"],
  ["HKG", "HK", "Hong Kong", "HKD"],
  ["TWN", "TW", "Taiwán", "TWD"],
  ["KOR", "KR", "Corea del Sur", "KRW"],
  ["IND", "IN", "India", "INR"],
  ["IDN", "ID", "Indonesia", "IDR"],
  ["THA", "TH", "Tailandia", "THB"],
  ["MYS", "MY", "Malasia", "MYR"],
  ["PHL", "PH", "Filipinas", "PHP"],
  ["VNM", "VN", "Vietnam", "VND"],
  ["SGP", "SG", "Singapur", "SGD"],
  ["AUS", "AU", "Australia", "AUD"],
  ["NZL", "NZ", "Nueva Zelanda", "NZD"],
  ["PAK", "PK", "Pakistán", "PKR"],
  ["BMU", "BM", "Bermudas", "USD"],
  ["CYM", "KY", "Islas Caimán", "USD"],
  ["JEY", "JE", "Jersey", "GBP"],
  ["GGY", "GG", "Guernsey", "GBP"],
  ["IMN", "IM", "Isla de Man", "GBP"],
  ["PAN", "PA", "Panamá", "USD"],
  ["GTM", "GT", "Guatemala", "GTQ"],
  ["CRI", "CR", "Costa Rica", "CRC"],
  ["ECU", "EC", "Ecuador", "USD"],
  ["KAZ", "KZ", "Kazajistán", "KZT"],
  ["OMN", "OM", "Omán", "OMR"],
  ["BHR", "BH", "Baréin", "BHD"],
  ["JOR", "JO", "Jordania", "JOD"],
  ["KEN", "KE", "Kenia", "KES"],
  ["CUW", "CW", "Curazao", "ANG"],
  ["VGB", "VG", "Islas Vírgenes Británicas", "USD"],
];

export const SIN_PAIS = "Sin país";
export const SIN_DATOS = "Sin datos";

const POR_ISO3 = new Map(TABLA.map(([i3, i2, nombre, divisa]) => [i3, { i2, nombre, divisa }]));
const POR_ISO2 = new Map(TABLA.map(([i3, i2]) => [i2, i3]));

export const nombrePais = (iso3: string) => POR_ISO3.get(iso3)?.nombre ?? iso3;
export const divisaPais = (iso3: string) => POR_ISO3.get(iso3)?.divisa ?? null;
/** País de una acción por el prefijo de su ISIN (null si no está en la tabla). */
export const paisDeIsin = (isin: string) => POR_ISO2.get(isin.slice(0, 2)) ?? null;

const UE = "AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK SVN ESP SWE";
const ZONA_EURO = "AUT BEL BGR HRV CYP EST FIN FRA DEU GRC IRL ITA LVA LTU LUX MLT NLD PRT SVK SVN ESP";
const OTAN = "ALB BEL BGR CAN HRV CZE DNK EST FIN FRA DEU GRC HUN ISL ITA LVA LTU LUX MNE NLD MKD NOR POL PRT ROU SVK SVN ESP SWE TUR GBR USA";
const G7 = "USA JPN DEU GBR FRA ITA CAN";
const EUROPA_NO_UE = "GBR CHE NOR ISL LIE";
const ASIA_PACIFICO = "JPN AUS NZL HKG SGP CHN KOR TWN IND IDN THA MYS PHL VNM";
const EMERGENTES = "BRA CHL COL MEX PER CZE EGY GRC HUN KWT POL QAT SAU ZAF TUR ARE CHN IND IDN KOR MYS PHL TWN THA";

const set = (s: string) => new Set(s.split(" "));
/** Grupos de países. Un país puede estar en varios; «Fuera de EE. UU.» es todo lo que tiene país y no es EE. UU. */
export const GRUPOS: { nombre: string; paises: Set<string> | null }[] = [
  { nombre: "EE. UU.", paises: set("USA") },
  { nombre: "Fuera de EE. UU.", paises: null },
  { nombre: "Unión Europea (27)", paises: set(UE) },
  { nombre: "Zona euro (21)", paises: set(ZONA_EURO) },
  { nombre: "Europa fuera de la UE", paises: set(EUROPA_NO_UE) },
  { nombre: "OTAN (32)", paises: set(OTAN) },
  { nombre: "G7", paises: set(G7) },
  { nombre: "Asia-Pacífico", paises: set(ASIA_PACIFICO) },
  { nombre: "Emergentes (MSCI)", paises: set(EMERGENTES) },
];
