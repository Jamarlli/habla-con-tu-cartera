import { describe, expect, it } from "vitest";
import { muestrear } from "../src/historia.js";

// un año de días hábiles
const dias: { fecha: string }[] = [];
for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2026, 11, 31); t += 86400_000) {
  const d = new Date(t);
  if (d.getUTCDay() % 6) dias.push({ fecha: d.toISOString().slice(0, 10) });
}

describe("serie corta para cualquier asistente", () => {
  it("un año con tope de 60 puntos sale semanal, con el último día", () => {
    const r = muestrear(dias, 60);
    expect(r.frecuencia).toBe("semanal");
    expect(r.puntos.length).toBeLessThanOrEqual(60);
    expect(r.puntos.at(-1)).toEqual(dias.at(-1));
  });

  it("se puede pedir otra frecuencia", () => {
    expect(muestrear(dias, 60, "diaria").puntos).toHaveLength(dias.length);
    expect(muestrear(dias, 60, "mensual").puntos).toHaveLength(12);
  });
});
