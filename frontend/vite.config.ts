import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// El simulador corre entero en el navegador (src/engine/simulador.js, generado por TeaVM
// desde el nucleo Java), asi que no hay servidor de la aplicacion. En desarrollo, /docs/ se
// redirige al servidor de VitePress (npm run docs:dev, puerto 5174), que dev.sh levanta
// junto con este; en produccion el sitio ya esta construido en dist/docs.
export default defineConfig({
  plugins: [react()],
  // Tests de la interfaz (npm run test): lógica pura, sin navegador. Lo que se ve en pantalla
  // se prueba con scripts/e2e.mjs (npm run e2e), sobre el simulador compilado.
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
  build: {
    rollupOptions: {
      output: {
        // React y el motor casi no cambian entre una publicación y la siguiente: en archivos
        // aparte, el navegador de quien ya usó el simulador los toma de su caché y solo baja
        // de nuevo el código de la interfaz (una cuarta parte del total).
        manualChunks(id) {
          if (id.includes('/engine/simulador')) return 'motor';
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    // ejemplos/ esta fuera de frontend/: el servidor de desarrollo tiene que poder leerlo.
    fs: { allow: ['..'] },
    // ws: la recarga en caliente de VitePress tambien pasa por aca
    proxy: { '/docs': { target: 'http://localhost:5174', ws: true } },
  },
});
