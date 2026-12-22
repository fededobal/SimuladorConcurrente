# Simulador de Concurrencia (UNLP) — contexto para Claude

PPS (Analista en TIC, Facultad de Informática, UNLP) de Federico Dobal. Herramienta
didáctica para Programación Concurrente: el alumno escribe pseudocódigo con la notación de
la cátedra y lo ve ejecutarse paso a paso. **El alcance es solo monitores** (*signal and
continue*); no se suman otros conceptos (ADR 0003). Lo que viene es visualización: visor de
variables, variables condición y sus colas, estructuras de datos (`Cola`, `ColaOrdenada`,
arreglos) y un historial en forma de línea de tiempo (sin *time-travel*).

Usuarios: alumnos y docentes. La claridad de lo que se ve importa tanto como que el código
ande.

## Stack

Núcleo en **Java 21** compilado a JavaScript con **TeaVM**; interfaz en **React 19 +
TypeScript + Vite**. Todo corre en el navegador; no hay servidor en producción (Vercel
sirve estáticos). No proponer cambiar de lenguajes ni de stack.

```
nucleo/src/main/java/ar/edu/unlp/info/simulator/
  lang/   lexer → parser → AST → SemanticValidator (+ ExprTyper, Scope)  (Java puro)
  vm/     VirtualMachine y primitivas                    (Java puro, solo java.util)
  js/     SimulatorJs (@JSExport) + Json (a mano)        ← puente al navegador
        └─ TeaVM (mvn -Pweb) ─→ frontend/src/engine/simulador.js  ← GENERADO, commiteado
frontend/src/api.ts → useSimulation.ts → componentes (cada uno con su `.module.css`)
frontend/docs/.vitepress/  guía: guia.ts (capítulos), markdown.ts, tema y componentes Vue
```

## Comandos

| Qué | Dónde | Comando |
|---|---|---|
| Levantar | raíz | `./dev.sh` → http://localhost:5173 |
| Tests del núcleo | `nucleo/` | `mvn -q test` (con JDK 21: si `java` es otra versión, fijar `JAVA_HOME`) |
| Regenerar motor | `frontend/` | `npm run engine` |
| Probar motor compilado | `frontend/` | `npm run smoke` |
| Casos de la práctica, parciales y ejemplos | raíz | `node scripts/casos.mjs` (formato: `casos/LEEME.md`) |
| Tests de la interfaz (Vitest) | `frontend/` | `npm run test` |
| Tests de los scripts (`node:test`) | `frontend/` | `npm run test:scripts` |
| Pruebas de punta a punta de la interfaz | `frontend/` | `npm run e2e` (necesita Chrome; ver `scripts/navegador.mjs`) |
| Chequeo completo del front | `frontend/` | `npm run check` |
| Regenerar las capturas de la guía | raíz | `node scripts/capturas.mjs` (con el simulador levantado) |
| Control de desborde visual | raíz | `node scripts/desborde.mjs` (con el simulador levantado) |
| Estilo de un documento formal | raíz | `node scripts/revisar-estilo.mjs <archivo>` |

## Reglas que no se negocian

1. **Nunca editar `frontend/src/engine/simulador.js` a mano.** Se arregla el Java y se regenera.
2. Tocar `lang/`, `vm/`, `js/` o `pom.xml` ⇒ en el mismo commit van `simulador.js` y
   `simulador.hash` regenerados (lo verifican el hook y el CI).
3. **Todo commit**: `prefijo(alcance): mensaje`, línea en blanco y descripción siempre que
   se pueda, **más una entrada en `CHANGELOG.md` con autor y fecha**. Skill `commit`.
4. Todo cambio de comportamiento lleva test (JUnit; y caso en `scripts/smoke-motor.mjs`
   si el alumno lo ve). Un ejercicio de la práctica o de un parcial va como caso en `casos/`.
5. Todo cambio del lenguaje actualiza la referencia y la especificación (EBNF).
6. Errores que ve el alumno: español, con línea, sin nombres de clases Java. Ninguna
   función de `SimulatorJs` lanza excepción.
7. Código según la skill `convenciones-codigo` (identificadores en inglés, comentarios,
   textos y docs en español, núcleo determinista, sin dependencias nuevas sin preguntar).
8. Documentos para la PPS: formales, verificados y sin rasgos de texto de IA. Skill
   `documentar-pps`.

## Semántica

Fuente de verdad: el material de la cátedra en `docs/clases-materia/` (Teoría 4, Clase 4 y
Explicación 3 de monitores, en PDF). Nada del simulador ni de su documentación lo
contradice, y se usan sus términos: se dice *deadlock* (no «interbloqueo»), *busy waiting*,
*passing the condition*, variables condición privadas, y un proceso en una `cond` está
«dormido». Las tres zonas del dibujo del monitor se llaman Compitiendo, Bloqueado y
Ejecutando (pedido del director de la PPS, 2026-11-19); el resto de la interfaz sigue
diciendo «dormido en wait(c)». La descripción vigente del simulador es la guía (`docs/introduccion`, `lenguaje`,
`ejecucion`, `interfaz`, `operacion`, `problemas`, `referencia`) y la especificación;
`docs/monitores/` es un resumen anterior de la teoría, subordinado a los PDF. Modelo,
invariantes y casos canónicos: skill `semantica-concurrencia`.
Decisiones vigentes: *signal and continue* en monitores; la espera se puede escribir con
`while` o con `if` (el `if` falla a propósito cuando otro se adelanta al despertado); un
instante puede avanzar varios procesos (`ADVANCE_PROBABILITY`); no hay variables globales,
y las cantidades como `N` son constantes del compilador (`#define N 5`, ADR 0009); al
liberarse un monitor entra uno de la cola al azar, salvo que el usuario haya elegido cuál
desde el menú de Paso (ADR 0006 y 0011); llamadas cerradas entre
monitores (ADR 0007); `delay` se mide en instantes (ADR 0008); una `ColaOrdenada` ordena de
menor a mayor o, con `desc`, de mayor a menor (ADR 0010); tipos controlados al compilar
(solo `int`→`double` y número→`text`); el azar sale de `vm/SeededRandom` para que la JVM y
el navegador coincidan.

## Skills (`.claude/skills/`)

| Skill | Cuándo |
|---|---|
| `convenciones-codigo` | antes de escribir o revisar cualquier código |
| `commit` | cada commit: partir, CHANGELOG, mensaje con descripción |
| `motor-java-js` | cambios en `lang/`, `vm/`, `js/`: tests → regenerar → smoke |
| `extender-lenguaje` | agregar/cambiar una construcción del lenguaje |
| `semantica-concurrencia` | modificar la VM o explicar un resultado |
| `revisar-codigo` | revisar un diff antes de commitear o un PR |
| `documentar-pps` | cualquier documento, README o entregable de la PPS |

## Cómo trabajar en este repo

- Cambio de más de un archivo: plan corto primero, esperar OK.
- Mostrar diff/resumen antes de commitear; nunca `git push` sin pedido.
- Si un pedido contradice el material de la cátedra (`docs/clases-materia/`) o estas reglas,
  decirlo antes de hacerlo.
- Al cambiar un programa de `ejemplos/`, copiar la versión que se reemplaza a
  `ejemplos/anteriores/` (ver su `LEEME.md`): así el simulador actualiza la copia vieja que
  haya quedado guardada en el navegador de quien lo tenía abierto.
- Informe de revisión (bugs B1–B6, ya corregidos, y propuestas): `docs/informe-revision.md`.
  Decisiones vigentes: `docs/decisiones/`.
