# Casos de prueba

Cada archivo `.mon` de esta carpeta es un programa (un ejercicio de la práctica, de un
parcial o de una clase) que declara en sus primeras líneas qué tiene que pasar. El comando
`casos` corre cada uno con muchas semillas y con las dos políticas de turnos sobre el motor
compilado, el mismo que usan los alumnos, y avisa cuál no cumple lo que declara.

```sh
node scripts/casos.mjs                 # todos: casos/ y los ejemplos del menú
node scripts/casos.mjs practica        # una carpeta, un archivo o palabras de la ruta
node scripts/casos.mjs --rapido        # 5 semillas por caso, mientras se escribe
node scripts/casos.mjs --a-fondo       # 200 semillas por caso, antes de entregar
```

Desde `frontend/` es `npm run casos` (los argumentos van después de `--`).

## Agregar un caso

1. `node scripts/casos.mjs --nuevo practica/p3-ej5` copia la plantilla a
   `casos/practica/p3-ej5.mon`.
2. Pegar la solución y completar las directivas del principio.
3. `node scripts/casos.mjs p3-ej5 --rapido` hasta que quede `OK`.

Cada ejercicio conviene cargarlo dos veces: la solución correcta, y la misma solución con el
error típico (un `if` donde va un `while`, un `signal` que falta) marcada con `defecto:`. La
segunda prueba que el caso sirve: si las directivas no distinguen la versión rota, tampoco
van a avisar el día que el simulador se rompa.

## Formato

La primera línea es el título. Las directivas van en los comentarios que siguen, una por
línea, antes de la primera línea de código; el resto de esos comentarios es texto libre
(el enunciado, aclaraciones).

```
// Práctica 3, ejercicio 5: cancha de fútbol
// origen: Práctica 3, ejercicio 5
// espera: fin
// final: Cancha.llegaron == N
// siempre: Cancha.llegaron >= 0 and Cancha.llegaron <= N
// salida: "empieza el partido" antes de "me voy"
// constantes: N=1..8
```

| Directiva | Qué declara |
|---|---|
| `espera: fin` | Todos los procesos terminan. Es obligatoria (esta u otra `espera:`). |
| `espera: fin salvo Servidor, Reloj` | Terminan todos menos esas familias, que quedan dormidas esperando trabajo. |
| `espera: deadlock` | El programa queda en deadlock. |
| `espera: no termina` | El programa sigue corriendo; se recorren `pasos:` instantes (1000 si no se indica). |
| `espera: no compila "texto"` | El programa no compila y el mensaje contiene ese texto (el texto es opcional). |
| `final: <condición>` | Se cumple cuando la ejecución termina. Se puede repetir. |
| `siempre: <condición>` | Se cumple en todos los instantes: es el invariante del monitor. Se puede repetir. |
| `salida: contiene "texto"` | Alguna línea de la salida tiene ese texto. También `no contiene`. |
| `salida: "a" antes de "b"` | Ninguna línea con `b` sale antes de la primera con `a`. |
| `salida: 12 líneas` | Cantidad exacta de líneas escritas con `write`. |
| `error: "texto"` | La ejecución tiene que cortar con un error de ejecución que contenga ese texto. |
| `semillas: 200` | Semillas de este caso (25 si no se indica). Gana sobre `--rapido` y `--a-fondo`. |
| `turnos: azar` | Solo esa política (`azar`, `ronda` o `ambos`, que es lo normal). |
| `pasos: 500` | Tope de instantes de una ejecución (20000 si no se indica). |
| `constantes: N=1..8, M=2,4` | Corre el caso con cada valor de esas constantes `#define` (hasta 64 combinaciones). |
| `defecto: <qué está mal>` | El programa tiene un error a propósito: el caso pasa solo si alguna ejecución falla. |
| `origen: <de dónde sale>` | De qué práctica, parcial o clase es el enunciado. |

Una directiva mal escrita (`siempe:`) no pasa por comentario: el caso se informa como `MAL`.

### Condiciones

Se escriben con la notación del lenguaje: `and`, `or`, `not`, `mod`, `==`, `!=`, `<`, `<=`,
`>`, `>=`, `+`, `-`, `*`, `/`.

| Se escribe | Vale |
|---|---|
| `Buffer.cantidad` | una variable permanente del monitor |
| `Caja[2].atendidos` | la de un monitor de un vector |
| `Cancha.llegaron[0]` | un elemento de un arreglo |
| `N` | una constante `#define` |
| `largo(Admin.pedidos)` | elementos de una `Cola`, `ColaOrdenada` o arreglo |
| `dormidos(Buffer.no_vacio)` | procesos dormidos en esa variable condición |
| `compitiendo(Buffer)` | procesos que esperan entrar al monitor |
| `ocupado(Buffer)` | `true` si hay un proceso dentro del monitor |
| `terminados()`, `procesos()` | procesos que terminaron y procesos del programa |

Si una condición nombra algo que el programa no tiene, el caso se informa como `MAL` con la
línea de la directiva.

## Cuando un caso falla

```
  FALLA   casos/practica/p3-ej5.mon  fallaron 3 de 50 ejecuciones
             semilla 17, turnos al azar:
               - en el instante 42 no se cumple "siempre: Cancha.llegaron <= N" (Cancha.llegaron = 5)
             repetir:  node scripts/casos.mjs casos/practica/p3-ej5.mon --semilla 17 --turnos azar --traza
             ver en el simulador:  http://localhost:5173/#nombre=...
```

`repetir` vuelve a correr esa única ejecución y lista sus eventos. El enlace abre el programa
en el simulador con esa semilla y esos turnos: con `npm run dev` levantado, la falla se ve
instante por instante. Para que el enlace apunte a otra dirección:
`URL=https://... node scripts/casos.mjs`.

Hay dos lecturas posibles de una falla: la solución está mal (lo más común al cargar un
ejercicio) o el simulador hace algo distinto de lo que dice la teoría. La segunda es un bug
del núcleo: va con test JUnit y caso en `scripts/smoke-motor.mjs`.

## Carpetas

| Carpeta | Qué va |
|---|---|
| `explicacion-3/` | Ejercicios de la Explicación 3, con los errores que marca la clase. |
| `practica/` | Ejercicios de la práctica de monitores. |
| `parciales/` | Ejercicios de parciales; el nombre lleva la fecha (`2024-1ra-fecha-ej2.mon`). |

Los ejemplos del menú (`ejemplos/`) también son casos y se corren con el mismo comando.

## Otras opciones

`--semillas 80`, `--constante N=3` (se puede repetir), `--hilos 2`, `--sin-enlaces`,
`--json informe.json` (guarda el resultado completo) y `--ayuda`. El comando termina con
código 1 si algún caso falla o está mal escrito.
