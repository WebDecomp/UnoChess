import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";

// Stockfish is a browser worker, not an importable application module.
// Copy its single-threaded JS/WASM pair into Vite's public assets before building.
const stockfishPublicDir = resolve("public/stockfish");
mkdirSync(stockfishPublicDir, { recursive: true });
for (const file of ["stockfish-19-lite-single.js", "stockfish-19-lite-single.wasm"]) {
  copyFileSync(resolve("node_modules/stockfish/bin", file), resolve(stockfishPublicDir, file));
}

export default defineConfig({
  plugins: [react()],
  // This project is hosted at https://webdecomp.github.io/UnoChess/
  // so generated asset URLs must include the repository path.
  base: "/UnoChess/",
});
