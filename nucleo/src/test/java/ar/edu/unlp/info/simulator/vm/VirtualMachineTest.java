package ar.edu.unlp.info.simulator.vm;

import ar.edu.unlp.info.simulator.TestSupport;
import ar.edu.unlp.info.simulator.TestSupport.RunResult;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class VirtualMachineTest {

    // Cada proceso llama una vez a sumar(); si hubiera dos procesos a la vez dentro del
    // monitor, 'dentro' llegaria a 2. La exclusion mutua implicita garantiza maxDentro == 1.
    private static final String EXCLUSION = """
            monitor Cuenta {
                int x = 0;
                int dentro = 0;
                int maxDentro = 0;
                procedure sumar() {
                    dentro = dentro + 1;
                    if (dentro > maxDentro) maxDentro = dentro;
                    x = x + 1;
                    dentro = dentro - 1;
                }
            }
            process P[i: 0..3] { Cuenta.sumar(); }
            """;

    @Test
    void implicitMutualExclusionRandom() {
        for (int seed = 0; seed < 25; seed++) {
            RunResult r = TestSupport.run(EXCLUSION, SchedulingPolicy.RANDOM, seed, 5000);
            assertTrue(r.finished(), "seed " + seed + " no termino");
            assertEquals("4", TestSupport.finalVar(r, "Cuenta", "x"), "seed " + seed);
            assertEquals("1", TestSupport.finalVar(r, "Cuenta", "maxDentro"), "seed " + seed);
        }
    }

    @Test
    void implicitMutualExclusionRoundRobin() {
        RunResult r = TestSupport.run(EXCLUSION, SchedulingPolicy.ROUND_ROBIN, 1, 5000);
        assertTrue(r.finished());
        assertEquals("4", TestSupport.finalVar(r, "Cuenta", "x"));
        assertEquals("1", TestSupport.finalVar(r, "Cuenta", "maxDentro"));
    }

    // Buffer de un dato con cond P/C: un productor envia 1..5, un consumidor los recibe.
    // Independiente del interleaving: suma == 15, recibidos == 5.
    private static final String BUFFER = """
            monitor Buf {
                int dato = 0;
                bool hay = false;
                int recibidos = 0;
                int suma = 0;
                cond p;
                cond c;
                procedure enviar(d: in int) {
                    while (hay) wait(p);
                    dato = d; hay = true;
                    signal(c);
                }
                procedure recibir() {
                    while (not hay) wait(c);
                    suma = suma + dato;
                    recibidos = recibidos + 1;
                    hay = false;
                    signal(p);
                }
            }
            process Prod { for (int i = 1..5) { Buf.enviar(i); } }
            process Cons { int k = 0; for (k = 1; k <= 5; k++) { Buf.recibir(); } }
            """;

    @Test
    void singleSlotBufferSignalAndContinue() {
        for (int seed = 0; seed < 25; seed++) {
            RunResult r = TestSupport.run(BUFFER, SchedulingPolicy.RANDOM, seed, 20000);
            assertTrue(r.finished(), "seed " + seed + " no termino");
            assertEquals("5", TestSupport.finalVar(r, "Buf", "recibidos"), "seed " + seed);
            assertEquals("15", TestSupport.finalVar(r, "Buf", "suma"), "seed " + seed);
        }
    }

    // signal_all despierta a todos: los 5 W pasan la barrera.
    private static final String BROADCAST = """
            monitor Gate {
                bool open = false;
                int through = 0;
                cond g;
                procedure esperar() {
                    while (not open) wait(g);
                    through = through + 1;
                }
                procedure abrir() {
                    open = true;
                    signal_all(g);
                }
            }
            process W[i: 0..4] { Gate.esperar(); }
            process Opener { Gate.abrir(); }
            """;

    @Test
    void signalAllWakesEveryone() {
        for (int seed = 0; seed < 25; seed++) {
            RunResult r = TestSupport.run(BROADCAST, SchedulingPolicy.RANDOM, seed, 20000);
            assertTrue(r.finished(), "seed " + seed + " no termino");
            assertEquals("5", TestSupport.finalVar(r, "Gate", "through"), "seed " + seed);
        }
    }

    @Test
    void detectsDeadlock() {
        RunResult r = TestSupport.run("""
                monitor M { cond c; procedure bloquear() { wait(c); } }
                process P { M.bloquear(); }
                """, SchedulingPolicy.RANDOM, 0, 1000);
        assertTrue(r.deadlock());
        assertTrue(r.logs().stream().anyMatch(l -> l.kind().equals("DEADLOCK")));
    }

    @Test
    void outParameterReturnsValue() {
        RunResult r = TestSupport.run("""
                monitor TOTAL {
                    int cant = 0;
                    procedure incrementar() { cant = cant + 1; }
                    procedure verificar(R: out int) { R = cant; }
                }
                process Suma { for (int i = 1..3) { TOTAL.incrementar(); } }
                process Chequeo {
                    int leido = 0;
                    TOTAL.verificar(leido);
                    TOTAL.verificar(leido);
                }
                """, SchedulingPolicy.ROUND_ROBIN, 0, 5000);
        assertTrue(r.finished());
        assertEquals("3", TestSupport.finalVar(r, "TOTAL", "cant"));
    }

    @Test
    void fifoQueueInsideMonitor() {
        RunResult r = TestSupport.run("""
                monitor BufferN {
                    Cola items(int);
                    int suma = 0;
                    cond noVacio;
                    procedure poner(v: in int) { push(items, v); signal(noVacio); }
                    procedure sacar() {
                        while (empty items) wait(noVacio);
                        int x = 0;
                        pop(items, x);
                        suma = suma + x;
                    }
                }
                process Prod { for (int i = 1..4) { BufferN.poner(i * 10); } }
                process Cons { for (int i = 1..4) { BufferN.sacar(); } }
                """, SchedulingPolicy.RANDOM, 3, 20000);
        assertTrue(r.finished());
        assertEquals("100", TestSupport.finalVar(r, "BufferN", "suma"));
    }

    @Test
    void processFamilyExpands() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                monitor M { int x = 0; procedure inc() { x = x + 1; } }
                process W[k: 1..6] { M.inc(); }
                """, 0);
        assertEquals(6, vm.snapshot().processes().size());
    }

    /** En {@code int a, b = 5;} el valor inicial es solo de {@code b}; {@code a} queda en 0. */
    @Test
    void listDeclarationInitializesEachNameSeparately() {
        RunResult r = TestSupport.run("""
                monitor M {
                    int a, b = 5;
                    int recibido = 0;
                    procedure guardar(v: in int) { recibido = v; }
                }
                process P { int x, y = 7; M.guardar(x + y); }
                """, SchedulingPolicy.RANDOM, 1, 1000);
        assertTrue(r.finished());
        assertEquals("0", TestSupport.finalVar(r, "M", "a"));
        assertEquals("5", TestSupport.finalVar(r, "M", "b"));
        assertEquals("7", TestSupport.finalVar(r, "M", "recibido"));
    }

    /** VI-7: con double, mod es el resto real y no trunca los operandos. */
    @Test
    void moduloWithDouble() {
        RunResult r = TestSupport.run("""
                process P { write(5.5 mod 2, " ", 7.5 mod 2.5, " ", 5 mod 0.5, " ", -7 mod 2); }
                """, SchedulingPolicy.ROUND_ROBIN, 0, 100);
        assertEquals("1.5 0.0 0.0 -1", r.vm().snapshot().output().get(0).text());
    }

    /** VI-8: dos int se comparan exactos, aun por encima de 2^53. */
    @Test
    void largeIntegerComparisonIsExact() {
        RunResult r = TestSupport.run("""
                process P { int a = 9007199254740993; int b = 9007199254740992;
                            write(a == b, " ", a > b, " ", 1 == 1.0, " ", "b" > "a"); }
                """, SchedulingPolicy.ROUND_ROBIN, 0, 100);
        assertEquals("false true true true", r.vm().snapshot().output().get(0).text());
    }

    /**
     * VI-8: una ColaOrdenada no mezcla claves de clases distintas. Con la cola declarada con
     * sus tipos, eso se rechaza al compilar: la clave es int y se quiere encolar un text.
     */
    @Test
    void sortedQueueWithMixedKeysIsCompileError() {
        var ex = assertThrows(ar.edu.unlp.info.simulator.lang.CompilationException.class,
                () -> ar.edu.unlp.info.simulator.lang.Compiler.compile("""
                monitor M { ColaOrdenada c(int); procedure f() { push(c, 9); push(c, "10"); } }
                process P { M.f(); }
                """));
        assertTrue(ex.getMessage().contains("componente 1 de 'c' es int"), ex.getMessage());
    }

    /** Cada componente se guarda con el tipo declarado: un int en un double, un numero en un text. */
    @Test
    void pushConvertsEachComponentToDeclaredType() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                monitor M {
                  Cola c(double, text); double d = 0; text t = "";
                  push(c, 1, 2);
                  procedure f() { skip; }
                }
                process P { M.f(); }
                """, 0);
        assertEquals(List.of("(1.0, 2)"), var(vm.snapshot().monitors().get(0), "c").elements());
        assertEquals("Cola(double, text)", var(vm.snapshot().monitors().get(0), "c").type());
    }

    /** D-3: la cota del for de rango se evalua una sola vez, al entrar. */
    @Test
    void rangeForBoundIsEvaluatedOnce() {
        RunResult r = TestSupport.run("""
                monitor M { int n = 3; int vueltas = 0; procedure f() { for (int i = 1..n) { n = 6; vueltas++; } } }
                process P { M.f(); }
                """, SchedulingPolicy.ROUND_ROBIN, 0, 1000);
        assertEquals("3", TestSupport.finalVar(r, "M", "vueltas"));
    }

    /** VI-10: la salida conserva las ultimas lineas y avisa cuantas descarto. */
    @Test
    void outputKeepsTheLastLines() {
        RunResult r = TestSupport.run("process P { for (int i = 1..600) { write(\"linea \", i); } }",
                SchedulingPolicy.ROUND_ROBIN, 0, 5000);
        java.util.List<Snapshot.OutputLine> out = r.vm().snapshot().output();
        assertEquals(501, out.size());
        assertTrue(out.get(0).text().contains("se descartaron 100"), out.get(0).text());
        assertEquals("linea 101", out.get(1).text());
        assertEquals("linea 600", out.get(500).text());
    }

    /**
     * ADR 0007, llamada cerrada: P llama de A a B y espera en B; Q necesita A para avisarle.
     * P retiene A mientras espera en B, asi que Q no entra nunca: es el deadlock del que
     * advierte la catedra, y el mensaje dice quien retiene que.
     */
    @Test
    void closedCallKeepsCallerMonitor() {
        String program = """
                monitor B { bool listo = false; cond c;
                  procedure esperar() { while (not listo) wait(c); }
                  procedure abrir() { listo = true; signal(c); } }
                monitor A { int vueltas = 0;
                  procedure f() { vueltas++; B.esperar(); vueltas++; }
                  procedure g() { B.abrir(); } }
                process P { A.f(); }
                process Q { skip; skip; A.g(); }
                """;
        int deadlocks = 0;
        for (int seed = 0; seed < 25; seed++) {
            RunResult r = TestSupport.run(program, SchedulingPolicy.RANDOM, seed, 5000);
            // si Q llega a A antes que P, abre B primero y el programa termina
            if (!r.deadlock()) continue;
            deadlocks++;
            String lastMessage = r.logs().get(r.logs().size() - 1).message();
            assertTrue(lastMessage.contains("P espera en B.c y retiene A"), lastMessage);
            assertEquals(java.util.List.of("A"), r.vm().snapshot().processes().get(0).holding());
        }
        assertTrue(deadlocks >= 20, "deadlocks: " + deadlocks);
        assertTrue(TestSupport.run(program, SchedulingPolicy.ROUND_ROBIN, 0, 5000).deadlock());
    }

    /** ADR 0007: mientras dura la llamada a B, A sigue tomado y nadie mas entra. */
    @Test
    void closedCallDoesNotReleaseCallerMonitor() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                monitor B { int n = 0; procedure f() { n++; n++; } }
                monitor A { procedure f() { B.f(); } procedure g() { skip; } }
                process P { A.f(); }
                process Q { skip; A.g(); }
                """, 0);
        for (int i = 0; i < 3; i++) vm.step(1, SchedulingPolicy.ROUND_ROBIN);   // P entra a A y a B
        vm.step(2, SchedulingPolicy.ROUND_ROBIN);
        vm.step(2, SchedulingPolicy.ROUND_ROBIN);   // Q pide A
        Snapshot s = vm.snapshot();
        assertEquals(1, TestSupport.monitor(s, "A").lockOwner().id());
        assertEquals(1, TestSupport.monitor(s, "B").lockOwner().id());
        assertEquals(java.util.List.of("B", "A"), s.processes().get(0).holding());
        assertEquals("MONITOR_ENTRY", s.processes().get(1).blockReason());
    }

    /** ADR 0007: un out hacia una permanente del llamador se escribe al retornar, sin soltar A. */
    @Test
    void outOfClosedCallReachesCaller() {
        RunResult r = TestSupport.run("""
                monitor B { int n = 0; procedure dar(r: out int) { n++; r = 100 + n; } }
                monitor A { int guardado = 0; int copia = 0;
                  procedure f() { B.dar(guardado); copia = guardado; } }
                process P[i: 1..3] { A.f(); }
                """, SchedulingPolicy.RANDOM, 3, 5000);
        assertTrue(r.finished());
        assertEquals("103", TestSupport.finalVar(r, "A", "guardado"));
        assertEquals("103", TestSupport.finalVar(r, "A", "copia"));
        assertTrue(r.logs().stream().noneMatch(l -> l.kind().equals("RELEASE")));
    }

    /** Un ciclo entre monitores (A llama a B, que llama a A) es error del proceso, no un cuelgue. */
    @Test
    void cycleBetweenMonitorsIsRuntimeError() {
        RunResult r = TestSupport.run("""
                monitor A { procedure f() { B.g(); } procedure h() { skip; } }
                monitor B { procedure g() { A.h(); } }
                process P { A.f(); }
                """, SchedulingPolicy.ROUND_ROBIN, 0, 100);
        assertTrue(r.finished());
        assertEquals("P ya está dentro de A y no puede volver a llamarlo desde otro monitor",
                r.vm().snapshot().processes().get(0).error());
    }

    /** VS-11: el snapshot marca que procesos avanzaron en el ultimo instante. */
    @Test
    void snapshotMarksAdvancedProcesses() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                monitor M { cond c; procedure f() { wait(c); } }
                process A { M.f(); }
                process B { skip; skip; skip; }
                """, 0);
        vm.step(1, SchedulingPolicy.ROUND_ROBIN);
        java.util.List<Snapshot.ProcessView> ps = vm.snapshot().processes();
        assertTrue(ps.get(0).advanced());
        assertTrue(!ps.get(1).advanced());
    }

    /**
     * La linea de tiempo ordena a los que avanzaron segun su turno: advanceOrder numera sin
     * huecos (0, 1, ...) a los que avanzaron y deja -1 a los demas.
     */
    @Test
    void snapshotNumbersTheTurnOfAdvancedProcesses() {
        for (long seed = 0; seed < 20; seed++) {
            VirtualMachine vm = TestSupport.compileAndBuild(
                    "process P[i: 0..4] { skip; skip; skip; }", seed);
            vm.step(null, SchedulingPolicy.RANDOM);
            java.util.List<Integer> turns = new java.util.ArrayList<>();
            for (Snapshot.ProcessView p : vm.snapshot().processes()) {
                assertEquals(p.advanced(), p.advanceOrder() >= 0);
                if (p.advanced()) turns.add(p.advanceOrder());
            }
            java.util.Collections.sort(turns);
            for (int k = 0; k < turns.size(); k++) {
                assertEquals(k, turns.get(k));
            }
            assertTrue(!turns.isEmpty());
        }
    }

    /**
     * Rojo, ambar y verde son del error y de los estados en la interfaz, y el violeta es el
     * de "en wait": ningun proceso los recibe. Se controla el tono (HSL) de los colores de
     * doce procesos, uno por color de la paleta.
     */
    @Test
    void processColorsAvoidStateColors() {
        VirtualMachine vm = TestSupport.compileAndBuild("process P[i: 0..11] { skip; }", 0);
        for (Snapshot.ProcessView p : vm.snapshot().processes()) {
            double hue = hue(p.color());
            assertTrue(hue >= 180 && hue <= 335, p.name() + " tiene el color " + p.color());
            assertTrue(hue < 245 || hue > 270,
                    p.name() + " tiene el violeta de los procesos en wait: " + p.color());
        }
    }

    /** Los dos primeros colores, los de un programa de dos procesos, no se parecen. */
    @Test
    void firstTwoProcessColorsAreFarApart() {
        VirtualMachine vm = TestSupport.compileAndBuild("process A { skip; } process B { skip; }", 0);
        double a = hue(vm.snapshot().processes().get(0).color());
        double b = hue(vm.snapshot().processes().get(1).color());
        assertTrue(Math.abs(a - b) >= 90, "tonos " + a + " y " + b);
    }

    /**
     * El nombre de cada proceso se escribe con su color sobre fondo blanco (salida, linea de
     * tiempo, colas del monitor): el contraste tiene que llegar al 4,5:1 que pide WCAG AA
     * para texto comun. Un color claro de proceso no se leeria.
     */
    @Test
    void processColorsAreReadableOnWhite() {
        VirtualMachine vm = TestSupport.compileAndBuild("process P[i: 0..11] { skip; }", 0);
        for (Snapshot.ProcessView p : vm.snapshot().processes()) {
            double contrast = 1.05 / (luminance(p.color()) + 0.05);
            assertTrue(contrast >= 4.5,
                    p.name() + " tiene el color " + p.color() + " con contraste " + contrast);
        }
    }

    /**
     * La interfaz dibuja colas y arreglos como celdas: el snapshot trae los elementos uno por
     * uno ademas del texto. Un escalar no trae elementos.
     */
    @Test
    void snapshotIncludesQueueAndArrayElements() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                monitor M {
                  Cola c(int); ColaOrdenada o(int, int); int a[3]; int n = 7;
                  push(c, 5); push(c, 9); push(o, (2, 20)); push(o, (1, 10)); a[1] = 4;
                  procedure f() { skip; }
                }
                process P { M.f(); }
                """, 0);
        Snapshot.MonitorView m = vm.snapshot().monitors().get(0);
        assertEquals(List.of("5", "9"), var(m, "c").elements());
        assertEquals(2, var(m, "c").size());
        assertEquals(List.of("(1, 10)", "(2, 20)"), var(m, "o").elements());
        assertEquals(List.of("0", "4", "0"), var(m, "a").elements());
        assertEquals(3, var(m, "a").size());
        assertNull(var(m, "n").elements());
        assertEquals(0, var(m, "n").size());
    }

    private static Snapshot.VarView var(Snapshot.MonitorView m, String name) {
        return m.vars().stream().filter((v) -> v.name().equals(name)).findFirst().orElseThrow();
    }

    /** Luminancia relativa (WCAG) de un color #rrggbb, entre 0 (negro) y 1 (blanco). */
    private static double luminance(String hex) {
        double[] rgb = new double[3];
        for (int i = 0; i < 3; i++) {
            double c = Integer.parseInt(hex.substring(1 + 2 * i, 3 + 2 * i), 16) / 255.0;
            rgb[i] = c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        }
        return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    }

    /** Tono en grados (0 rojo, 60 amarillo, 120 verde, 240 azul) de un color #rrggbb. */
    private static double hue(String hex) {
        double r = Integer.parseInt(hex.substring(1, 3), 16) / 255.0;
        double g = Integer.parseInt(hex.substring(3, 5), 16) / 255.0;
        double b = Integer.parseInt(hex.substring(5, 7), 16) / 255.0;
        double max = Math.max(r, Math.max(g, b));
        double d = max - Math.min(r, Math.min(g, b));
        double h;
        if (max == r) h = ((g - b) / d) % 6;
        else if (max == g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        return (h * 60 + 360) % 360;
    }

    // A entra primero; B y C quedan en la cola de entrada, en ese orden (ronda: A, B, C).
    private static final String ENTRY_QUEUE = """
            monitor M { int x = 0; procedure f() { x = x + 1; } }
            process A { M.f(); }
            process B { M.f(); }
            process C { M.f(); }
            """;

    /** ADR 0005: uno de los que esperan en la cola de entrada entra en el mismo instante. */
    @Test
    void onExitOneEntrantEntersInTheSameInstant() {
        VirtualMachine vm = TestSupport.compileAndBuild(ENTRY_QUEUE, 0);
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);   // A entra, B y C a la cola
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);   // A: x = x + 1
        java.util.List<LogEntry> ev = vm.step(null, SchedulingPolicy.ROUND_ROBIN);

        Snapshot s = vm.snapshot();
        int owner = s.monitors().get(0).lockOwner().id();
        assertTrue(owner == 2 || owner == 3, "entro " + owner);
        java.util.List<String> kinds = ev.stream().map(e -> e.kind() + ":" + e.processId()).toList();
        int returned = kinds.indexOf("RETURN:1");
        int entry = kinds.indexOf("ENTER:" + owner);
        assertTrue(returned >= 0 && entry > returned, "eventos del instante: " + kinds);

        Snapshot.ProcessView enteredProcess = s.processes().get(owner - 1);
        assertEquals("READY", enteredProcess.state());
        assertTrue(enteredProcess.advanced(), "la entrada por traspaso es su accion en este instante");
        int other = owner == 2 ? 3 : 2;
        assertEquals(java.util.List.of(other),
                s.monitors().get(0).entryQueue().stream().map(Snapshot.ProcRef::id).toList());
    }

    /**
     * ADR 0006: cuando el monitor se libera compiten todos los de la cola de entrada y entra
     * cualquiera, no el que llego primero. B llega antes que C y aun asi, segun la semilla,
     * a veces entra C. Las semillas son como las del reloj que usa la interfaz: con turnos en
     * ronda este es el primer sorteo, y el generador (el de java.util.Random) da el mismo
     * primer valor para semillas chicas consecutivas.
     */
    @Test
    void monitorEntryIgnoresArrivalOrder() {
        java.util.Set<Integer> enteredIds = new java.util.HashSet<>();
        for (int k = 0; k < 25; k++) {
            long seed = 1_763_000_000_000L + k * 7_919L;
            VirtualMachine vm = TestSupport.compileAndBuild(ENTRY_QUEUE, seed);
            for (int i = 0; i < 3; i++) vm.step(null, SchedulingPolicy.ROUND_ROBIN);
            enteredIds.add(vm.snapshot().monitors().get(0).lockOwner().id());
        }
        assertEquals(java.util.Set.of(2, 3), enteredIds);
    }

    /** Semillas espaciadas, como las del reloj que usa la interfaz (ver el test anterior). */
    private static long spacedSeed(int k) {
        return 1_763_000_000_000L + k * 7_919L;
    }

    /** El que tiene el monitor despues de que A retorna, con B y C en la cola de entrada. */
    private static int ownerAfterRelease(VirtualMachine vm) {
        for (int i = 0; i < 2; i++) vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        return vm.snapshot().monitors().get(0).lockOwner().id();
    }

    /** ADR 0011: el proceso que el usuario elige de la cola de entrada es el que entra. */
    @Test
    void chosenEntrantEntersWhenMonitorIsReleased() {
        for (int chosen : new int[] {2, 3}) {
            for (int k = 0; k < 25; k++) {
                VirtualMachine vm = TestSupport.compileAndBuild(ENTRY_QUEUE, spacedSeed(k));
                vm.step(null, SchedulingPolicy.ROUND_ROBIN);   // A entra, B y C a la cola
                assertTrue(vm.toggleChosenEntrant(chosen));
                assertTrue(vm.snapshot().processes().get(chosen - 1).chosenToEnter());
                assertEquals(chosen, ownerAfterRelease(vm), "semilla " + spacedSeed(k));
                assertFalse(vm.snapshot().processes().get(chosen - 1).chosenToEnter(),
                        "la eleccion vale para una sola entrada");
            }
        }
    }

    /** ADR 0011: elegir a otro reemplaza la eleccion anterior del mismo monitor. */
    @Test
    void choosingAnotherEntrantReplacesThePreviousChoice() {
        VirtualMachine vm = TestSupport.compileAndBuild(ENTRY_QUEUE, spacedSeed(0));
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        vm.toggleChosenEntrant(2);
        vm.toggleChosenEntrant(3);
        assertFalse(vm.snapshot().processes().get(1).chosenToEnter());
        assertEquals(3, ownerAfterRelease(vm));
    }

    /**
     * ADR 0011: desmarcar deja todo como si no se hubiera elegido: se sortea y el azar se
     * consume igual, asi que con la misma semilla entra el mismo proceso.
     */
    @Test
    void unchoosingRestoresTheDraw() {
        for (int k = 0; k < 25; k++) {
            VirtualMachine plain = TestSupport.compileAndBuild(ENTRY_QUEUE, spacedSeed(k));
            plain.step(null, SchedulingPolicy.ROUND_ROBIN);
            VirtualMachine toggled = TestSupport.compileAndBuild(ENTRY_QUEUE, spacedSeed(k));
            toggled.step(null, SchedulingPolicy.ROUND_ROBIN);
            toggled.toggleChosenEntrant(2);
            toggled.toggleChosenEntrant(2);
            assertEquals(ownerAfterRelease(plain), ownerAfterRelease(toggled));
        }
    }

    /** ADR 0011: solo se puede elegir a un proceso que esta en una cola de entrada. */
    @Test
    void onlyProcessesInAnEntryQueueCanBeChosen() {
        VirtualMachine vm = TestSupport.compileAndBuild(ENTRY_QUEUE, spacedSeed(0));
        assertFalse(vm.toggleChosenEntrant(2), "antes del primer paso nadie compite");
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        assertFalse(vm.toggleChosenEntrant(1), "A tiene el monitor");
        assertFalse(vm.toggleChosenEntrant(99), "no existe");
        assertTrue(vm.snapshot().processes().stream().noneMatch(Snapshot.ProcessView::chosenToEnter));
    }

    /** ADR 0011: el despertado por signal compite en la cola de entrada y tambien se puede elegir. */
    @Test
    void signaledProcessCanBeChosenToEnter() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                monitor M { bool listo = false; cond c;
                  procedure esperar() { while (not listo) { wait(c); } }
                  procedure avisar() { listo = true; signal(c); } }
                process W { M.esperar(); }
                process S { M.avisar(); }
                process X { M.esperar(); }
                """, spacedSeed(0));
        vm.step(1, SchedulingPolicy.ROUND_ROBIN);   // W entra
        vm.step(1, SchedulingPolicy.ROUND_ROBIN);   // W: wait(c), libera el monitor
        vm.step(2, SchedulingPolicy.ROUND_ROBIN);   // S entra
        vm.step(2, SchedulingPolicy.ROUND_ROBIN);   // S: listo = true
        vm.step(3, SchedulingPolicy.ROUND_ROBIN);   // X a la cola de entrada
        vm.step(2, SchedulingPolicy.ROUND_ROBIN);   // S: signal(c), W a la cola de entrada
        assertEquals(java.util.List.of(3, 1), vm.snapshot().monitors().get(0).entryQueue()
                .stream().map(Snapshot.ProcRef::id).toList());
        assertTrue(vm.toggleChosenEntrant(1));
        vm.step(2, SchedulingPolicy.ROUND_ROBIN);   // S retorna y entra el elegido
        assertEquals(1, vm.snapshot().monitors().get(0).lockOwner().id());
    }

    /** VI-1: un proceso que falla queda con su error y la linea donde ocurrio. */
    @Test
    void runtimeErrorKeepsItsLine() {
        RunResult r = TestSupport.run("""
                monitor M { int x = 0;
                  procedure f() {
                    x = 1 / x;
                  } }
                process P { M.f(); }
                """, SchedulingPolicy.ROUND_ROBIN, 0, 100);
        Snapshot.ProcessView p = r.vm().snapshot().processes().get(0);
        assertEquals("División por cero", p.error());
        assertEquals(3, p.line());
    }

    /** VS-6: los nombres internos (for (1..n), cota del rango) no aparecen en el snapshot. */
    @Test
    void internalVariablesAreNotShown() {
        VirtualMachine vm = TestSupport.compileAndBuild("process P { for (1..3) { skip; } }", 0);
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        assertTrue(vm.snapshot().processes().get(0).locals().isEmpty());
    }

    /** Como en la catedra, push y pop aceptan la tupla entre parentesis o sin ellos. */
    @Test
    void tuplesWithAndWithoutParentheses() {
        RunResult r = TestSupport.run("""
                monitor M { Cola c(int, text); int id = 0; text s = ""; int suma = 0;
                  procedure f() {
                    push(c, (7, "adn"));
                    push(c, (1 + 2) * 3, "x");
                    pop(c, (id, s));
                    int a; text b;
                    pop(c, a, b);
                    suma = id + a;
                  } }
                process P { M.f(); }
                """, SchedulingPolicy.ROUND_ROBIN, 0, 100);
        assertTrue(r.finished());
        assertEquals("16", TestSupport.finalVar(r, "M", "suma"));
        assertEquals("adn", TestSupport.finalVar(r, "M", "s"));
    }

    /**
     * Ejercicio 4 de la explicacion practica (banco con tres escritorios), con la notacion de
     * la catedra: arreglo de monitores, parametros con ';', bool y Monitor con mayuscula.
     */
    static final String BANK = """
            Monitor Banco {
              Cola elibres(int); cond esperaC; int esperando = 0, cantLibres = 0;
              Procedure llegada(idE: out int) {
                if (cantLibres == 0) { esperando++; wait(esperaC); }
                else cantLibres--;
                pop(elibres, idE);
              }
              Procedure proximo(idE: in int) {
                push(elibres, idE);
                if (esperando > 0) { esperando--; signal(esperaC); }
                else cantLibres++;
              }
            }
            Monitor Escritorio[id: 0..2] {
              cond vcCliente, vcEmpleado; text datos, resultados; bool listo = false;
              int atendidos = 0;
              Procedure atencion(D: in text; R: out text) {
                datos = D; listo = true; signal(vcEmpleado);
                wait(vcCliente); R = resultados; signal(vcEmpleado);
              }
              Procedure esperarDatos(D: out text) { if (not listo) wait(vcEmpleado); D = datos; }
              Procedure enviarResultados(R: in text) {
                resultados = R; signal(vcCliente); wait(vcEmpleado); listo = false; atendidos++;
              }
            }
            Process Cliente[c: 0..5] {
              int idE; text res;
              Banco.llegada(idE);
              Escritorio[idE].atencion("papel", res);
            }
            Process Empleado[e: 0..2] {
              text d;
              for (1..2) {
                Banco.proximo(e);
                Escritorio[e].esperarDatos(d);
                Escritorio[e].enviarResultados(d + " sellado");
              }
            }
            """;

    @Test
    void monitorArrayWithTheBankExercise() {
        for (int seed = 0; seed < 25; seed++) {
            RunResult r = TestSupport.run(BANK, SchedulingPolicy.RANDOM, seed, 20000);
            assertTrue(r.finished(), "seed " + seed);
            int total = 0;
            for (int i = 0; i < 3; i++) {
                Snapshot.MonitorView m = TestSupport.monitor(r.vm().snapshot(), "Escritorio[" + i + "]");
                assertEquals(String.valueOf(i), TestSupport.varValue(m, "id"));
                total += Integer.parseInt(TestSupport.varValue(m, "atendidos"));
            }
            assertEquals(6, total, "seed " + seed);
        }
    }

    /** Un indice fuera del arreglo de monitores es error de ejecucion del proceso que llama. */
    @Test
    void indexOutsideMonitorArray() {
        RunResult r = TestSupport.run("""
                monitor M[i: 1..2] { int x = 0; procedure f() { x = i; } }
                process P { M[3].f(); }
                """, SchedulingPolicy.ROUND_ROBIN, 0, 100);
        assertEquals("Índice 3 fuera de rango para el monitor 'M' (va de 1 a 2)",
                r.vm().snapshot().processes().get(0).error());
    }

    /** Cada variable permanente dice quien la escribio por ultima vez y en que instante. */
    @Test
    void snapshotTellsWhenEachVariableWasWritten() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                monitor M { int a = 7; int b = 0; procedure f() { b = 1; b = 2; } }
                process P { skip; M.f(); }
                """, 0);
        Snapshot.MonitorView before = vm.snapshot().monitors().get(0);
        assertEquals(null, before.vars().get(1).lastWriterId(), "b todavia no se escribio");
        assertEquals(null, before.vars().get(1).lastWriteInstant());

        // skip (1), entra (2), b = 1 (3), b = 2 (4)
        for (int i = 0; i < 4; i++) vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        Snapshot.VarView b = vm.snapshot().monitors().get(0).vars().get(1);
        assertEquals("2", b.value());
        assertEquals(1, b.lastWriterId());
        assertEquals(4, b.lastWriteInstant(), "el instante de la ultima escritura, no de la primera");
        // a nunca se escribio despues de declararla
        assertEquals(null, vm.snapshot().monitors().get(0).vars().get(0).lastWriteInstant());
    }

    /** delay(n) ocupa un instante y despues el proceso no avanza durante los n siguientes (ADR 0008). */
    @Test
    void delayLastsTheGivenInstants() {
        VirtualMachine vm = TestSupport.compileAndBuild("process P { delay(2); write(\"listo\"); }", 0);
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);   // instante 1: ejecuta el delay
        Snapshot s = vm.snapshot();
        assertEquals("DELAY", s.processes().get(0).blockReason());
        assertEquals(2, s.processes().get(0).delayRemaining());

        // instantes 2 y 3: nadie avanza, pero el tiempo pasa
        java.util.List<LogEntry> ev = vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        assertTrue(ev.isEmpty());
        assertTrue(vm.isWaitingForDelay());
        assertTrue(!vm.isDeadlocked());
        assertEquals(2, vm.instant(), "el instante pasa aunque nadie avance");
        assertEquals(1, vm.snapshot().processes().get(0).delayRemaining());
        assertTrue(!vm.snapshot().processes().get(0).advanced(), "demorado no es haber avanzado");

        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        assertEquals(0, vm.snapshot().processes().get(0).delayRemaining());
        assertTrue(vm.snapshot().output().isEmpty(), "todavia demorado en el instante 3");

        vm.step(null, SchedulingPolicy.ROUND_ROBIN);   // instante 4: sigue
        assertEquals(4, vm.instant());
        assertEquals("listo", vm.snapshot().output().get(0).text());
        assertEquals(null, vm.snapshot().processes().get(0).delayRemaining());
    }

    /** delay(0) no demora: el proceso sigue en el instante siguiente, como con skip. */
    @Test
    void delayZeroIsLikeSkip() {
        VirtualMachine vm = TestSupport.compileAndBuild("process P { delay(0); write(\"listo\"); }", 0);
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        assertEquals(2, vm.instant());
        assertEquals("listo", vm.snapshot().output().get(0).text());
    }

    /** Mientras un proceso esta demorado, los demas siguen avanzando en esos instantes. */
    @Test
    void othersAdvanceDuringADelay() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                process Lento { delay(3); write("lento"); }
                process Rapido { write("a"); write("b"); write("c"); }
                """, 0);
        for (int i = 0; i < 4; i++) vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        // Rapido escribio en los instantes 1 a 3; Lento recien puede seguir en el 5
        assertEquals(java.util.List.of("a", "b", "c"),
                vm.snapshot().output().stream().map(Snapshot.OutputLine::text).toList());
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        assertEquals("lento", vm.snapshot().output().get(3).text());
    }

    /** Con delay el tiempo ya no depende del reloj: una semilla repite la ejecucion entera. */
    @Test
    void delayIsDeterministic() {
        String code = """
                monitor M { int n = 0; procedure f() { n++; delay(2); } }
                process P[i: 1..4] { delay(i); M.f(); write("fin ", i); }
                """;
        for (long seed = 0; seed < 5; seed++) {
            RunResult a = TestSupport.run(code, SchedulingPolicy.RANDOM, seed, 400);
            RunResult b = TestSupport.run(code, SchedulingPolicy.RANDOM, seed, 400);
            assertTrue(a.vm().isFinished(), "semilla " + seed);
            assertEquals(a.vm().instant(), b.vm().instant(), "semilla " + seed);
            assertEquals(a.vm().snapshot().output(), b.vm().snapshot().output(), "semilla " + seed);
        }
    }

    /** Un delay dentro del monitor no lo suelta: el otro proceso espera en la cola de entrada. */
    @Test
    void delayInsideMonitorKeepsIt() {
        VirtualMachine vm = TestSupport.compileAndBuild("""
                monitor M { int n = 0; procedure f() { delay(3); n++; } }
                process P { M.f(); }
                process Q { skip; M.f(); }
                """, 0);
        vm.step(1, SchedulingPolicy.ROUND_ROBIN);   // P entra
        vm.step(1, SchedulingPolicy.ROUND_ROBIN);   // P: delay(3)
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        Snapshot s = vm.snapshot();
        assertEquals(1, s.monitors().get(0).lockOwner().id());
        assertEquals("MONITOR_ENTRY", s.processes().get(1).blockReason());
        assertTrue(vm.isWaitingForDelay());
        for (int i = 0; !vm.isFinished() && i < 50; i++) {
            vm.step(null, SchedulingPolicy.ROUND_ROBIN);
        }
        assertTrue(vm.isFinished());
        assertEquals("2", TestSupport.varValue(vm.snapshot().monitors().get(0), "n"));
    }

    @Test
    void delayOutOfRangeIsRuntimeError() {
        RunResult r = TestSupport.run("process P { int s = -1; delay(s); }",
                SchedulingPolicy.ROUND_ROBIN, 0, 10);
        assertEquals("El delay tiene que ser de 0 a 3600 instantes y es de -1",
                r.vm().snapshot().processes().get(0).error());
    }

    /** {@code :=:} intercambia escalares, elementos de arreglo y locales con permanentes. */
    @Test
    void swapExchangesValuesInOneStep() {
        String src = """
                monitor Disco {
                  int actual = 0, proxima = 1; int a[3]; int x = 0, y = 0; text s = "uno";
                  a[0] = 10; a[2] = 30;
                  actual :=: proxima;
                  procedure f(v: in int) {
                    text t = "dos"; int k = 2;
                    a[0] :=: a[k]; x = a[0]; y = a[2];
                    s :=: t;
                  }
                }
                process P { Disco.f(1); }
                """;
        RunResult r = TestSupport.run(src, SchedulingPolicy.ROUND_ROBIN, 1, 100);
        assertTrue(r.finished());
        assertEquals("1", TestSupport.finalVar(r, "Disco", "actual"));
        assertEquals("0", TestSupport.finalVar(r, "Disco", "proxima"));
        assertEquals("30", TestSupport.finalVar(r, "Disco", "x"));
        assertEquals("10", TestSupport.finalVar(r, "Disco", "y"));
        assertEquals("dos", TestSupport.finalVar(r, "Disco", "s"));
    }

    /** Un intercambio es una sola sentencia: ocupa un instante, igual que una asignacion. */
    @Test
    void swapTakesOneInstant() {
        RunResult swap = TestSupport.run("process P { int a = 1, b = 2; a :=: b; }",
                SchedulingPolicy.ROUND_ROBIN, 1, 100);
        RunResult assign = TestSupport.run("process P { int a = 1, b = 2; a = b; }",
                SchedulingPolicy.ROUND_ROBIN, 1, 100);
        assertEquals(assign.vm().snapshot().instant(), swap.vm().snapshot().instant());
    }

    /** Un indice fuera de rango en cualquier lado es error de ejecucion, sin cambiar nada. */
    @Test
    void swapWithIndexOutOfRangeIsRuntimeError() {
        RunResult r = TestSupport.run("process P { int a[2]; int x = 5; x :=: a[4]; }",
                SchedulingPolicy.ROUND_ROBIN, 1, 100);
        assertEquals("Índice 4 fuera de rango para 'a' (tamaño 2)",
                r.vm().snapshot().processes().get(0).error());
    }

    // Anota el menor y el mayor de 200 valores de random(3, 6), y cuantos cayeron afuera.
    private static final String RANDOM_RANGE = """
            monitor M {
                int menor = 99; int mayor = -99; int fuera = 0;
                procedure anotar(v: in int) {
                    if (v < menor) menor = v;
                    if (v > mayor) mayor = v;
                    if (v < 3 or v > 6) fuera = fuera + 1;
                }
            }
            process P { for (1..200) { M.anotar(random(3, 6)); } }
            """;

    /** random(inf, sup) da un entero entre los dos limites, y los dos limites salen. */
    @Test
    void randomStaysInsideItsLimitsAndReachesBoth() {
        for (int seed = 0; seed < 10; seed++) {
            RunResult r = TestSupport.run(RANDOM_RANGE, SchedulingPolicy.RANDOM, seed, 5000);
            assertEquals("0", TestSupport.finalVar(r, "M", "fuera"), "seed " + seed);
            assertEquals("3", TestSupport.finalVar(r, "M", "menor"), "seed " + seed);
            assertEquals("6", TestSupport.finalVar(r, "M", "mayor"), "seed " + seed);
        }
    }

    /** Con la misma semilla la ejecucion se repite igual; con otra, los valores cambian. */
    @Test
    void sameSeedGivesTheSameRandomValues() {
        String src = """
                monitor M { text valores = ""; procedure anotar(v: in int) { valores = valores + v + " "; } }
                process P { for (1..12) { M.anotar(random(0, 1000)); } }
                """;
        java.util.Set<String> distinct = new java.util.HashSet<>();
        for (int seed = 0; seed < 8; seed++) {
            String first = TestSupport.finalVar(
                    TestSupport.run(src, SchedulingPolicy.RANDOM, seed, 5000), "M", "valores");
            String again = TestSupport.finalVar(
                    TestSupport.run(src, SchedulingPolicy.RANDOM, seed, 5000), "M", "valores");
            assertEquals(first, again, "seed " + seed);
            distinct.add(first);
        }
        assertTrue(distinct.size() > 1, "todas las semillas dieron los mismos valores");
    }

    /** Limites iguales, negativos, y un rango que no entra en un int. */
    @Test
    void randomAcceptsEqualNegativeAndWideLimits() {
        String src = """
                monitor M {
                    int igual = 0; int negativo = 0; int ancho = 0; int inicial = random(10, 20);
                    procedure anotar() {
                        igual = random(7, 7);
                        negativo = random(-3, -1);
                        ancho = random(-5, 4000000000);
                    }
                }
                process P { M.anotar(); }
                """;
        for (int seed = 0; seed < 20; seed++) {
            RunResult r = TestSupport.run(src, SchedulingPolicy.RANDOM, seed, 100);
            assertEquals("7", TestSupport.finalVar(r, "M", "igual"));
            long negative = Long.parseLong(TestSupport.finalVar(r, "M", "negativo"));
            assertTrue(negative >= -3 && negative <= -1, "negativo = " + negative);
            long wide = Long.parseLong(TestSupport.finalVar(r, "M", "ancho"));
            assertTrue(wide >= -5 && wide <= 4_000_000_000L, "ancho = " + wide);
            long initial = Long.parseLong(TestSupport.finalVar(r, "M", "inicial"));
            assertTrue(initial >= 10 && initial <= 20, "inicial = " + initial);
        }
    }

    /** Los limites al reves, o un rango que no entra en un entero, son error de ejecucion. */
    @Test
    void randomWithInvalidLimitsIsARuntimeError() {
        RunResult backwards = TestSupport.run("process P { int x = random(5, 2); }",
                SchedulingPolicy.ROUND_ROBIN, 0, 100);
        assertEquals("random(5, 2): el límite inferior es mayor que el superior",
                backwards.vm().snapshot().processes().get(0).error());
        RunResult huge = TestSupport.run(
                "process P { int x = random(-9000000000000000000, 9000000000000000000); }",
                SchedulingPolicy.ROUND_ROBIN, 0, 100);
        assertEquals("random(-9000000000000000000, 9000000000000000000): el rango es demasiado grande",
                huge.vm().snapshot().processes().get(0).error());
    }
}
