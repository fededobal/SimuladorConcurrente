package ar.edu.unlp.info.simulator.vm;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Arma la {@link Snapshot} del estado de la maquina virtual en un instante. */
final class SnapshotBuilder {

    private SnapshotBuilder() { }

    /**
     * @param advanced ids de los procesos que avanzaron en el ultimo instante, en orden de turno
     */
    static Snapshot build(int instant, List<Process> processes, Collection<Monitor> monitors,
                          Collection<Integer> advanced, List<Snapshot.OutputLine> output) {
        // posicion de cada proceso en el turno, armada una vez: buscarla en la coleccion por
        // cada proceso era cuadratico
        Map<Integer, Integer> turnOrder = new HashMap<>();
        for (Integer id : advanced) {
            turnOrder.put(id, turnOrder.size());
        }
        List<Snapshot.ProcessView> pv = new ArrayList<>();
        for (Process p : processes) {
            pv.add(processView(p, instant, turnOrder, monitors));
        }
        List<Snapshot.MonitorView> mv = new ArrayList<>();
        for (Monitor m : monitors) {
            mv.add(monitorView(m));
        }
        return new Snapshot(instant, pv, mv, output);
    }

    private static Snapshot.ProcessView processView(Process p, int instant,
                                                    Map<Integer, Integer> turnOrder,
                                                    Collection<Monitor> monitors) {
        List<String> holding = new ArrayList<>();
        boolean chosenToEnter = false;
        for (Monitor m : monitors) {
            if (m.lockOwner() == p) holding.add(m.name());
            if (m.chosenEntrant() == p) chosenToEnter = true;
        }
        Activation act = p.current();
        List<Snapshot.VarView> locals = new ArrayList<>();
        if (act != null) {
            for (Map.Entry<String, Value> e : act.locals().entrySet()) {
                // los nombres con '#' son internos (iterador de for (1..n), cota de rango)
                if (e.getKey().indexOf('#') >= 0) continue;
                locals.add(varView(e.getKey(), e.getValue(), null, null));
            }
        }
        return new Snapshot.ProcessView(
                p.id(), p.name(), p.color(),
                p.state().name(),
                p.blockReason() == null ? null : p.blockReason().name(),
                p.blockedOn(),
                p.currentLocation(),
                p.currentLine(),
                locals,
                p.errorMessage(),
                turnOrder.containsKey(p.id()),
                turnOrder.getOrDefault(p.id(), -1),
                holding,
                p.isDelayed() ? Math.max(0, p.delayEndsAt() - instant) : null,
                chosenToEnter);
    }

    private static Snapshot.MonitorView monitorView(Monitor m) {
        List<Snapshot.VarView> vars = new ArrayList<>();
        for (Map.Entry<String, Value> e : m.vars().entrySet()) {
            vars.add(varView(e.getKey(), e.getValue(), m.lastWriter(e.getKey()),
                    m.lastWriteInstant(e.getKey())));
        }
        List<Snapshot.CondView> conds = new ArrayList<>();
        for (ConditionVariable cv : m.conds().values()) {
            conds.add(new Snapshot.CondView(cv.name(), refs(cv.waiting())));
        }
        return new Snapshot.MonitorView(
                m.name(), vars, conds,
                m.lockOwner() == null || m.lockOwner().isSystem() ? null : ref(m.lockOwner()),
                refs(m.entryQueueSnapshot()));
    }

    private static Snapshot.VarView varView(String name, Value v, Integer writer,
                                            Integer writeInstant) {
        List<Value> items = switch (v) {
            case Value.ArrayVal a -> List.of(a.raw());
            case Value.QueueVal q -> q.snapshot();
            case Value.IntVal ignored -> null;
            case Value.DoubleVal ignored -> null;
            case Value.BoolVal ignored -> null;
            case Value.TextVal ignored -> null;
        };
        List<String> elements = null;
        if (items != null) {
            elements = new ArrayList<>();
            for (int i = 0; i < Math.min(items.size(), Value.SHOWN_ELEMENTS); i++) {
                elements.add(items.get(i).display());
            }
        }
        return new Snapshot.VarView(name, v.typeName(), v.display(), v instanceof Value.ArrayVal,
                writer, writeInstant, elements, items == null ? 0 : items.size());
    }

    private static Snapshot.ProcRef ref(Process p) {
        return new Snapshot.ProcRef(p.id(), p.name(), p.color());
    }

    private static List<Snapshot.ProcRef> refs(List<Process> ps) {
        List<Snapshot.ProcRef> out = new ArrayList<>();
        for (Process p : ps) out.add(ref(p));
        return out;
    }
}
