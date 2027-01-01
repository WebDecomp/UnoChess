import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // This project is hosted at https://webdecomp.github.io/UnoChess/
  // so generated asset URLs must include the repository path.
  base: "/UnoChess/",
});
