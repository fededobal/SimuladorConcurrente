import js from '@eslint/js';
import globals from 'globals';

// Los scripts de la raíz (smoke, casos, pruebas de punta a punta, capturas) son Node puro y
// quedan fuera de frontend/, así que tienen su propia configuración. Se corre desde la raíz:
// el directorio de trabajo es la base de los patrones (npm run lint:scripts).
export default [
  {
    files: ['scripts/**/*.mjs'],
    ...js.configs.recommended,
    languageOptions: { ecmaVersion: 2022, globals: globals.node },
  },
];
