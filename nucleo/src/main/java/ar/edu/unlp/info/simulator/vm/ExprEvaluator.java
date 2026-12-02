package ar.edu.unlp.info.simulator.vm;

import ar.edu.unlp.info.simulator.lang.parser.ast.Expr;

import java.util.function.Function;

/**
 * Evalua una {@link Expr} contra un resolvedor de nombres. El resolvedor mapea el nombre de
 * una variable simple, arreglo o cola a su {@link Value} actual.
 */
public final class ExprEvaluator {

    /** Largo máximo de un text: el mismo tope que los elementos de un arreglo. */
    static final int MAX_TEXT_LENGTH = 100_000;

    private final Function<String, Value> resolver;
    /** De donde sale el azar de {@code random}; null donde no se puede usar (cotas y tamanos). */
    private final SeededRandom random;

    /** Evaluador para lo que se fija antes de ejecutar: no admite {@code random}. */
    public ExprEvaluator(Function<String, Value> resolver) {
        this(resolver, null);
    }

    ExprEvaluator(Function<String, Value> resolver, SeededRandom random) {
        this.resolver = resolver;
        this.random = random;
    }

    public Value eval(Expr e) {
        return switch (e) {
            case Expr.IntLit i -> new Value.IntVal(i.value());
            case Expr.DoubleLit d -> new Value.DoubleVal(d.value());
            case Expr.BoolLit b -> new Value.BoolVal(b.value());
            case Expr.TextLit t -> new Value.TextVal(t.value());
            case Expr.VarRef v -> resolve(v.name(), v.line());
            case Expr.ArrayAccess a -> evalArrayAccess(a);
            case Expr.EmptyQueue q -> evalEmpty(q);
            case Expr.Random r -> evalRandom(r);
            case Expr.Unary u -> evalUnary(u);
            case Expr.Binary b -> evalBinary(b);
        };
    }

    /**
     * Evalua una expresion entera sin truncar: quien la usa como indice o tamano controla el
     * rango sobre el long, asi 4294967296 no se confunde con 0.
     */
    public long evalLong(Expr e) {
        return eval(e).asLong();
    }

    public boolean evalBool(Expr e) {
        return eval(e).asBool();
    }

    // ----------------------------------------------------------------

    private Value resolve(String name, int line) {
        Value v = resolver.apply(name);
        if (v == null) {
            throw new RuntimeError("Variable no definida: " + name, line);
        }
        return v;
    }

    private Value evalArrayAccess(Expr.ArrayAccess a) {
        Value base = resolve(a.name(), a.line());
        if (!(base instanceof Value.ArrayVal arr)) {
            throw new RuntimeError("'" + a.name() + "' no es un arreglo", a.line());
        }
        long idx = evalLong(a.index());
        if (idx < 0 || idx >= arr.size()) {
            throw RuntimeError.indexOutOfRange(idx, a.name(), arr.size(), a.line());
        }
        return arr.get((int) idx);
    }

    private Value evalEmpty(Expr.EmptyQueue q) {
        Value base = resolve(q.queue(), q.line());
        if (!(base instanceof Value.QueueVal queueVal)) {
            throw new RuntimeError("'" + q.queue() + "' no es una cola", q.line());
        }
        return new Value.BoolVal(queueVal.isEmpty());
    }

    /**
     * Un entero al azar entre los dos limites, incluidos. Sale del generador de la maquina
     * virtual: con la misma semilla, la ejecucion se repite igual, tambien en el navegador.
     */
    private Value evalRandom(Expr.Random r) {
        if (random == null) {
            throw new RuntimeError("random no se puede usar acá: este valor se fija antes de "
                    + "ejecutar", r.line());
        }
        long low = evalLong(r.low());
        long high = evalLong(r.high());
        if (low > high) {
            throw new RuntimeError("random(" + low + ", " + high + "): el límite inferior es "
                    + "mayor que el superior", r.line());
        }
        long span = high - low;
        // con limites enormes la resta desborda; y span + 1 valores tienen que entrar en un long
        if (span < 0 || span == Long.MAX_VALUE) {
            throw new RuntimeError("random(" + low + ", " + high + "): el rango es demasiado "
                    + "grande", r.line());
        }
        return new Value.IntVal(low + random.nextLong(span + 1));
    }

    private Value evalUnary(Expr.Unary u) {
        Value operand = eval(u.operand());
        return switch (u.op()) {
            case "-" -> operand instanceof Value.DoubleVal
                    ? new Value.DoubleVal(-operand.asDouble())
                    : new Value.IntVal(negateExact(operand.asLong(), u.line()));
            case "not" -> new Value.BoolVal(!operand.asBool());
            default -> throw new RuntimeError("Operador unario desconocido: " + u.op(), u.line());
        };
    }

    private Value evalBinary(Expr.Binary b) {
        // corto-circuito para logicos
        if (b.op().equals("and")) {
            return new Value.BoolVal(eval(b.left()).asBool() && eval(b.right()).asBool());
        }
        if (b.op().equals("or")) {
            return new Value.BoolVal(eval(b.left()).asBool() || eval(b.right()).asBool());
        }

        Value l = eval(b.left());
        Value r = eval(b.right());

        return switch (b.op()) {
            case "+" -> {
                if (l instanceof Value.TextVal || r instanceof Value.TextVal) {
                    String text = l.asText() + r.asText();
                    // sin tope, "t = t + t" en un ciclo duplica el estado en cada vuelta
                    if (text.length() > MAX_TEXT_LENGTH) {
                        throw RuntimeError.textTooLong(MAX_TEXT_LENGTH, b.line());
                    }
                    yield new Value.TextVal(text);
                }
                yield arith(l, r, Double::sum, Math::addExact, b.line());
            }
            case "-" -> arith(l, r, (x, y) -> x - y, Math::subtractExact, b.line());
            case "*" -> arith(l, r, (x, y) -> x * y, Math::multiplyExact, b.line());
            case "/" -> {
                if (bothInt(l, r)) {
                    if (r.asLong() == 0) throw new RuntimeError("División por cero", b.line());
                    if (l.asLong() == Long.MIN_VALUE && r.asLong() == -1) {
                        throw RuntimeError.overflow(b.line());
                    }
                    yield new Value.IntVal(l.asLong() / r.asLong());
                }
                if (r.asDouble() == 0) throw new RuntimeError("División por cero", b.line());
                yield finite(l.asDouble() / r.asDouble(), b.line());
            }
            case "mod" -> {
                if (bothInt(l, r)) {
                    if (r.asLong() == 0) throw new RuntimeError("Módulo por cero", b.line());
                    yield new Value.IntVal(l.asLong() % r.asLong());
                }
                // con double, el resto real: 5.5 % 2 es 1.5 (antes truncaba a 1.0)
                if (r.asDouble() == 0) throw new RuntimeError("Módulo por cero", b.line());
                yield finite(l.asDouble() % r.asDouble(), b.line());
            }
            case "==" -> new Value.BoolVal(Value.sameValue(l, r, b.line()));
            case "!=" -> new Value.BoolVal(!Value.sameValue(l, r, b.line()));
            case "<" -> new Value.BoolVal(Value.compare(l, r, b.line()) < 0);
            case "<=" -> new Value.BoolVal(Value.compare(l, r, b.line()) <= 0);
            case ">" -> new Value.BoolVal(Value.compare(l, r, b.line()) > 0);
            case ">=" -> new Value.BoolVal(Value.compare(l, r, b.line()) >= 0);
            default -> throw new RuntimeError("Operador desconocido: " + b.op(), b.line());
        };
    }

    private interface DoubleOp { double apply(double a, double b); }
    private interface LongOp { long apply(long a, long b); }

    /**
     * Las operaciones enteras usan las variantes exactas de Math: un desborde es error del alumno.
     */
    private static Value arith(Value l, Value r, DoubleOp dOp, LongOp lOp, int line) {
        if (bothInt(l, r)) {
            try {
                return new Value.IntVal(lOp.apply(l.asLong(), r.asLong()));
            } catch (ArithmeticException e) {
                throw RuntimeError.overflow(line);
            }
        }
        return finite(dOp.apply(l.asDouble(), r.asDouble()), line);
    }

    /**
     * Un double infinito o NaN es error del alumno, igual que el desborde de un int. Ademas,
     * TeaVM no puede convertir esos valores a long y el motor del navegador fallaria.
     */
    private static Value finite(double d, int line) {
        if (!Double.isFinite(d)) throw RuntimeError.notRepresentable(line);
        return new Value.DoubleVal(d);
    }

    private static long negateExact(long v, int line) {
        if (v == Long.MIN_VALUE) throw RuntimeError.overflow(line);
        return -v;
    }

    private static boolean bothInt(Value l, Value r) {
        return l instanceof Value.IntVal && r instanceof Value.IntVal;
    }
}
