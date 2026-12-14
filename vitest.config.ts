import { defineConfig } from "vitest/config";

// Leer los PDF del reto tarda unos segundos; en un equipo ocupado pasa de los 5-10 s por defecto.
export default defineConfig({ test: { testTimeout: 30000, hookTimeout: 60000 } });
