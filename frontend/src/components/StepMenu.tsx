import { Check, ChevronDown } from 'lucide-react';
import { IndexedName } from './IndexedName';
import { Popover } from './Popover';
import { isCompetingForEntry, STATE_LABEL, visibleState } from '../processStates';
import { processTextColor } from '../processColor';
import type { ProcessView } from '../types';

interface Props {
  /** Procesos del snapshot actual; vacio si todavia no hay simulacion. */
  readonly processes: readonly ProcessView[];
  readonly disabled: boolean;
  /** Clases del boton que abre el menu. */
  readonly className?: string;
  /** Compila el programa si todavia no hay simulacion, para tener procesos que listar. */
  readonly onOpen: () => void;
  /** Avanza un instante en el que solo se mueve el proceso elegido. */
  readonly onStep: (processId: number) => void;
  /** Marca o desmarca al proceso como el proximo en entrar al monitor por el que compite. */
  readonly onChooseEntrant: (processId: number) => void;
}

/** true si el proceso puede avanzar en el proximo instante. */
function canAdvance(p: ProcessView): boolean {
  return p.state === 'READY' || p.state === 'RUNNING';
}

/**
 * Menu pegado al boton Paso: elige que proceso avanza en el proximo instante, en vez de
 * dejarlo al azar o a la ronda. Sirve para armar a mano un entrelazado puntual ("que primero
 * entre el Consumidor"). Solo se pueden elegir los procesos que estan listos.
 *
 * Si hay procesos compitiendo por un monitor, una segunda seccion deja elegir cual entra
 * cuando se libere, en lugar del sorteo (ADR 0011). Elegir no avanza el instante: el monitor
 * se traspasa en el momento en que se libera, asi que la eleccion tiene que estar hecha antes.
 */
export function StepMenu({
  processes, disabled, className = 'btn', onOpen, onStep, onChooseEntrant,
}: Props) {
  return (
    <Popover
      className={className}
      label={<ChevronDown size={14} />}
      ariaLabel="Avanzar un proceso elegido"
      title="Elegir qué proceso avanza en el próximo instante"
      disabled={disabled}
      onOpen={onOpen}
    >
      {() => (
        <div className="menu" role="menu" aria-label="Avanzar un proceso elegido">
          <p className="menu-titulo">Avanzar un instante solo con…</p>
          {processes.length === 0 && (
            <p className="menu-vacio">El programa no tiene procesos para avanzar.</p>
          )}
          {/* el menu queda abierto: se suele dar varios pasos seguidos eligiendo cada vez */}
          {processes.map((p) => (
            <button key={p.id} type="button" role="menuitem" className="menu-item"
              disabled={!canAdvance(p)} onClick={() => onStep(p.id)}>
              <i className="punto" style={{ background: p.color }} />
              <span className="menu-item-nombre menu-item-largo" style={{ color: processTextColor(p.color) }}>
                <IndexedName name={p.name} />
              </span>
              <span className="menu-item-nota">
                {canAdvance(p) ? (p.line > 0 ? `línea ${p.line}` : 'listo') : STATE_LABEL[visibleState(p)]}
              </span>
            </button>
          ))}
          <EntrantChoices processes={processes.filter(isCompetingForEntry)} onChoose={onChooseEntrant} />
        </div>
      )}
    </Popover>
  );
}

/** Seccion del menu con los procesos de las colas de entrada; vacia si nadie compite. */
function EntrantChoices({ processes, onChoose }: {
  readonly processes: readonly ProcessView[];
  readonly onChoose: (processId: number) => void;
}) {
  if (processes.length === 0) return null;
  return (
    <>
      <p className="menu-titulo menu-seccion">Que entre primero al liberarse el monitor…</p>
      {processes.map((p) => (
        <button key={p.id} type="button" role="menuitemcheckbox" aria-checked={p.chosenToEnter}
          className={`menu-item${p.chosenToEnter ? ' actual' : ''}`} onClick={() => onChoose(p.id)}
          title={p.chosenToEnter
            ? `Quitar la elección: al liberarse ${p.blockedOn} entra uno al azar`
            : `Cuando se libere ${p.blockedOn}, entra ${p.name} en lugar de uno al azar`}>
          <i className="punto" style={{ background: p.color }} />
          <span className="menu-item-nombre menu-item-largo" style={{ color: processTextColor(p.color) }}>
            <IndexedName name={p.name} />
          </span>
          <span className="menu-item-nota">compite por {p.blockedOn}</span>
          {p.chosenToEnter && <Check size={14} />}
        </button>
      ))}
    </>
  );
}
