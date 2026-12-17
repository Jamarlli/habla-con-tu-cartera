// Llama a una herramienta del MCP como lo haría el asistente del usuario e imprime la respuesta.
//   node --import tsx scripts/llamar.ts stdio get_positions '{"fecha":"2026-04-16"}' [--datos carpeta]   (sin --datos, el ejemplo)
//   node --import tsx scripts/llamar.ts https://…/mcp get_bank_view '{"isin":"oro"}'
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const args = process.argv.slice(2);
const datos = args.includes("--datos") ? args[args.indexOf("--datos") + 1] : undefined;
const [destino, nombre, json = "{}"] = args.filter((a, i) => a !== "--datos" && args[i - 1] !== "--datos");

const cliente = new Client({ name: "llamar", version: "1.0.0" });
await cliente.connect(
  destino === "stdio"
    ? new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "src/mcp-stdio.ts", ...(datos ? ["--datos", datos] : ["--ejemplo"])], env: { ...process.env } as Record<string, string> })
    : new StreamableHTTPClientTransport(new URL(destino)),
);
const r = (await cliente.callTool({ name: nombre, arguments: JSON.parse(json) })) as { isError?: boolean; content: { text: string }[] };
console.log(r.content.map((c) => c.text).join("\n"));
await cliente.close();
process.exit(r.isError ? 1 : 0);
