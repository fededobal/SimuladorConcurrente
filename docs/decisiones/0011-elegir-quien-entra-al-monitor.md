# 0011. Permitir que el usuario elija quién entra al monitor cuando se libera

- Estado: aceptada
- Fecha: 2026-12-22
- Complementa a: 0006 (la entrada al monitor sin orden de llegada)

## Contexto
Desde el ADR 0006, cuando un monitor se libera entra en ese mismo instante un proceso de la
cola de entrada elegido al azar. El usuario ya podía elegir qué proceso avanza en cada
instante (la flecha junto a **Paso**), y con eso decidir quién llega primero al monitor,
pero no quién sale de la cola de entrada. Un entrelazado como el del ejercicio 2 de la
Explicación 3 (un proceso que llega después entra antes que el despertado con `signal`)
solo aparecía si el sorteo lo daba.

La explicación práctica de la cátedra dice que, con el monitor libre, todos los procesos
de la cola compiten y no entran por orden de llegada: cualquiera de ellos puede ser el
siguiente. Elegir uno es mostrar uno de esos órdenes posibles, no imponer una regla nueva.

## Alternativas
1. **Dejar solo el sorteo.** No cambia nada, pero el caso que se quiere mostrar depende de
   probar semillas hasta que aparezca.
2. **Elegir en el momento en que el monitor se libera**, pausando la ejecución para
   preguntar. El traspaso ocurre dentro del instante del proceso que libera (ADR 0005):
   habría que cortar el instante a la mitad o agregar uno, y las dos cosas cambian el
   modelo de instantes.
3. **Elegir de antemano.** El usuario marca, entre los procesos de la cola de entrada, el
   próximo en entrar; cuando el monitor se libera, entra el marcado en lugar del sorteo.

## Decisión
Se adopta la alternativa 3. En el menú de la flecha junto a **Paso**, una sección lista los
procesos que compiten por algún monitor; elegir uno lo marca como el próximo en entrar a
ese monitor, y elegirlo otra vez quita la marca. Hay una marca por monitor: marcar a otro
reemplaza la anterior. Marcar no avanza el instante ni registra eventos.

Al liberarse el monitor, si el marcado sigue en la cola de entrada, entra él y no se
consume azar; la marca vale para esa sola entrada. Sin marca, la entrada se sortea como en
el ADR 0006, así que una ejecución sin elecciones es idéntica a la de antes.

La marca la guarda el monitor (`Monitor.chosenEntrant`), la aplica
`MonitorProtocol.release` y el snapshot la informa en `ProcessView.chosenToEnter`. El puente
la expone como `SimulatorJs.toggleChosenEntrant(id)`.

## Consecuencias
- El entrelazado del ejercicio 2 se puede armar a mano, sin depender de la semilla.
- Como al elegir qué proceso avanza, **Repetir** reproduce la semilla pero no las
  elecciones hechas a mano: una ejecución con elecciones se repite eligiendo lo mismo.
- El estado de cada proceso tiene un campo más (`chosenToEnter`): cambian los hashes de las
  trazas de referencia de `CharacterizationTest` y las respuestas de
  `CompileErrorsCharacterizationTest`, sin que cambie ningún evento.
- La invariante 3 de la máquina virtual pasa a decir que el monitor se traspasa al elegido
  por el usuario o, si no hay elegido, a uno de la cola al azar.
