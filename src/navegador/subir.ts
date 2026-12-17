// La página /subir: lee en el navegador los ficheros del cliente (Excel, CSV y PDF) y manda al servidor lo leído.
// El servidor lo guarda cifrado y devuelve un enlace de conector personal. Se empaqueta en public/subir.js (scripts/navegador.ts).
import { leerExcel, leerPdf } from "../carga.js";
import type { Datos, Hoja, OrdenFechas } from "../core/types.js";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const elegidos: File[] = [];
// el orden de las fechas que elige el cliente para cada Excel o CSV ("": automático); cada bróker puede escribirlas a su manera
const ordenes = new Map<string, OrdenFechas | "">();
const ORDENES =
  '<option value="">Orden de las fechas: automático (día/mes si hay duda)</option><option value="dia/mes">día/mes (03/02 es el 3 de febrero)</option><option value="mes/dia">mes/día (03/02 es el 2 de marzo)</option>';
const esPdf = (f: File) => /\.pdf$/i.test(f.name);

function pintarLista() {
  $("lista").innerHTML = elegidos
    .map((f, i) => `<li>${esc(f.name)} <span class="gris">(${Math.ceil(f.size / 1024)} KB)</span>${esPdf(f) ? "" : ` <select id="fechas-${i}" aria-label="Orden de las fechas de ${esc(f.name)}">${ORDENES}</select>`}</li>`)
    .join("");
  elegidos.forEach((f, i) => {
    if (esPdf(f)) return;
    const s = $<HTMLSelectElement>(`fechas-${i}`);
    s.value = ordenes.get(f.name) ?? "";
    s.onchange = () => ordenes.set(f.name, s.value as OrdenFechas | "");
  });
  // sin ficheros también: con solo una captura, se crea el enlace vacío y la captura se le da al chat
  $("enviar").textContent = elegidos.length ? "Leer y crear mi enlace" : "Crear mi enlace sin ficheros";
}

function anadir(fs: FileList | null) {
  for (const f of Array.from(fs ?? [])) {
    if (!/\.(xlsx|xls|csv|pdf)$/i.test(f.name)) {
      estado(`${f.name}: aquí solo se leen Excel (.xlsx, .xls), CSV y PDF. Una captura de pantalla no se sube: crea tu enlace (vale sin ficheros), conéctalo a tu asistente y dale la captura en el chat.`, true);
      continue;
    }
    const i = elegidos.findIndex((x) => x.name === f.name);
    if (i >= 0) elegidos.splice(i, 1);
    elegidos.push(f);
  }
  pintarLista();
}

function estado(texto: string, error = false) {
  const e = $("estado");
  e.textContent = texto;
  e.className = error ? "error" : "gris";
}

async function enviar() {
  $<HTMLButtonElement>("enviar").disabled = true;
  try {
    const hojas: Hoja[] = [];
    const datos: Datos = { cuenta: null, documentos: [] };
    for (const f of [...elegidos].sort((a, b) => (a.name < b.name ? -1 : 1))) {
      estado(`Leyendo ${f.name}…`);
      const buf = new Uint8Array(await f.arrayBuffer());
      try {
        if (esPdf(f)) datos.documentos.push(await leerPdf(buf, f.name));
        else {
          const l = leerExcel(buf, f.name);
          const fechas = ordenes.get(f.name);
          hojas.push(fechas ? { ...l.movimientos, fechas } : l.movimientos);
          datos.cuenta ??= l.cuenta;
        }
      } catch (e) {
        throw new Error(`${f.name}: ${(e as Error).message}`);
      }
    }
    if (hojas.length) datos.movimientos = hojas[0];
    if (hojas.length > 1) datos.otrosMovimientos = hojas.slice(1);
    estado("Comprobando y guardando…");
    const r = await fetch("/api/subir", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
    mostrar(j);
  } catch (e) {
    estado((e as Error).message, true);
    $<HTMLButtonElement>("enviar").disabled = false;
  }
}

interface Respuesta {
  enlace: string;
  borrar: string;
  resumen: { movimientos?: number; primer_movimiento?: string; fecha_corte?: string; productos_abiertos?: unknown[]; documentos?: unknown[] };
  avisos: string[];
}

function mostrar(j: Respuesta) {
  estado("");
  const r = j.resumen;
  const fechas = r.primer_movimiento && r.fecha_corte ? ` del ${r.primer_movimiento} al ${r.fecha_corte}` : "";
  const abiertos = r.productos_abiertos?.length ?? 0;
  $("resultado").hidden = false;
  const pdf = r.documentos?.length ?? 0;
  $("leido").innerHTML =
    (r.movimientos
      ? `<p>He leído <b>${r.movimientos} movimientos</b>${fechas}, <b>${abiertos} productos</b> en cartera y <b>${pdf} PDF</b>.</p>`
      : `<p>Sin movimientos${pdf ? ` (con <b>${pdf} PDF</b>)` : ""}: conecta el enlace y dale a tu asistente una captura de tus posiciones; la guardará en este enlace.</p>`) +
    (j.avisos.length ? `<details><summary>${j.avisos.length} avisos</summary><ul>${j.avisos.map((a) => `<li>${esc(a)}</li>`).join("")}</ul></details>` : "");
  $<HTMLInputElement>("enlace").value = j.enlace;
  $<HTMLButtonElement>("borrar").onclick = async () => {
    if (!confirm("¿Borrar los datos del servidor? El enlace dejará de funcionar.")) return;
    const b = await fetch(j.borrar, { method: "POST" }).catch(() => null);
    if (b?.ok || b?.status === 404) {
      $("leido").innerHTML = "<p><b>Borrado.</b> El enlace ya no funciona.</p>";
      $<HTMLInputElement>("enlace").value = "";
    } else $("leido").innerHTML = "<p class='error'>No se pudo borrar; prueba otra vez (el enlace sigue abajo).</p>";
  };
}

$<HTMLInputElement>("ficheros").addEventListener("change", (e) => anadir((e.target as HTMLInputElement).files));
const zona = $("zona");
zona.addEventListener("dragover", (e) => {
  e.preventDefault();
  zona.classList.add("encima");
});
zona.addEventListener("dragleave", () => zona.classList.remove("encima"));
zona.addEventListener("drop", (e) => {
  e.preventDefault();
  zona.classList.remove("encima");
  anadir(e.dataTransfer?.files ?? null);
});
$("enviar").addEventListener("click", () => void enviar());
$("copiar").addEventListener("click", () => {
  void navigator.clipboard.writeText($<HTMLInputElement>("enlace").value);
  $("copiar").textContent = "Copiado";
});
