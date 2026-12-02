import { useMemo, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { DeadlockTable } from './DeadlockTable';
import { MonitorCard } from './MonitorCard';
import { MonitorGroupPanel } from './MonitorGroupPanel';
import { OutputPanel } from './OutputPanel';
import { ProcessList } from './ProcessList';
import type { BlockedProcess } from '../deadlock';
import { eventsAbout } from '../monitorDiagram';
import { groupMonitors } from '../monitorGroups';
import { slideMs, travelMs } from '../motion';
import { tabAfterKey } from '../tabKeys';
import { useChangeCount } from '../useChangeCount';
import type { LogEntry, MonitorView, ProcessView, ProcRef, Snapshot } from '../types';
import s from './Inspector.module.css';

type TabId = 'monitors' | 'processes' | 'output';

interface Props {
  readonly snapshot: Snapshot | null;
  /** Eventos del ultimo instante. */
  readonly entries: readonly LogEntry[];
  /** Procesos bloqueados si la simulacion termino en deadlock; vacio si no. */
  readonly blocked: readonly BlockedProcess[];
  readonly running: boolean;
  /** Duracion de un instante, en ms: las animaciones se acompasan a la simulacion. */
  readonly pasoMs: number;
  /** true si esta ampliado: mas ancho y a toda altura, delante de la linea de tiempo. */
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
  readonly onStepProcess: (processId: number) => void;
}

/** Monitores (o vectores de monitores) que se muestran antes de ofrecer ver el resto. */
const MAX_GROUPS = 8;

const TAB_LABEL: Record<TabId, string> = {
  monitors: 'Monitores',
  processes: 'Procesos',
  output: 'Salida',
};
const TAB_IDS = Object.keys(TAB_LABEL) as TabId[];

/**
 * Panel de la derecha. Monitores, Procesos y Salida son pestanas del mismo panel: la salida
 * ya no tapa a los monitores ni a la linea de tiempo, y se puede pasar de una a otra sin
 * perder de vista el codigo. El boton de la esquina lo amplia: queda mas ancho y a toda
 * altura, delante de la linea de tiempo, que sigue a la vista debajo del editor.
 */
export function Inspector({
  snapshot, entries, blocked, running, pasoMs, expanded, onToggleExpand, onStepProcess,
}: Props) {
  const [tab, setTab] = useState<TabId>('monitors');
  // monitor elegido en el selector de cada vector de monitores, por nombre del vector; vive
  // aca y no en el panel del vector para que no se pierda al cambiar de pestana
  const [picked, setPicked] = useState<Readonly<Record<string, string | null>>>({});
  const [allGroups, setAllGroups] = useState(false);
  const processes = snapshot?.processes;

  const byId = useMemo(() => {
    const map = new Map<number, ProcessView>();
    for (const p of processes ?? []) map.set(p.id, p);
    return map;
  }, [processes]);

  // Nombre y color por id. No cambian durante una ejecucion: el mapa se conserva mientras
  // los procesos sean los mismos, para no invalidar las tarjetas memorizadas en cada paso.
  const refsKey = (processes ?? []).map((p) => `${p.id}:${p.name}:${p.color}`).join('|');
  const procRefs = useMemo(() => {
    const map = new Map<number, ProcRef>();
    for (const p of processes ?? []) map.set(p.id, { id: p.id, name: p.name, color: p.color });
    return map;
    // refsKey resume lo unico de `processes` que usa el mapa
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refsKey]);

  const monitors = snapshot?.monitors;
  const groups = useMemo(() => groupMonitors(monitors ?? []), [monitors]);

  const monitorCard = (m: MonitorView) => (
    <MonitorCard key={m.name} monitor={m}
      owner={m.lockOwner ? byId.get(m.lockOwner.id) : undefined}
      events={eventsAbout(m, entries)} procRefs={procRefs}
      deadlocked={blocked.length > 0} />
  );

  // Flechas, Inicio y Fin cambian de pestaña y llevan el foco a la elegida.
  const onTabKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const next = tabAfterKey(TAB_IDS, tab, e.key);
    if (next === null) return;
    e.preventDefault();
    setTab(next);
    e.currentTarget.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  };

  const counts: Record<TabId, number> = {
    monitors: snapshot?.monitors.length ?? 0,
    processes: processes?.length ?? 0,
    output: snapshot?.output.length ?? 0,
  };

  return (
    <section className={s.inspector} aria-label="Inspector"
      style={{ ['--desliz' as string]: `${slideMs(pasoMs)}ms`, ['--viaje' as string]: `${travelMs(pasoMs)}ms` }}>
      <div className={s.tabs}>
        {/* solo las pestañas van en la lista: el botón de ampliar queda al lado, fuera de ella */}
        <div className={s.tabList} role="tablist" aria-label="Qué mirar" onKeyDown={onTabKey}>
          {TAB_IDS.map((id) => (
            <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id}
              aria-controls="inspector-panel" tabIndex={tab === id ? 0 : -1}
              className={`${s.tab}${tab === id ? ` ${s.tabActive}` : ''}`} onClick={() => setTab(id)}>
              {TAB_LABEL[id]}
              {snapshot && <Count value={counts[id]} />}
            </button>
          ))}
        </div>
        <div className={s.tabsEnd}>
          <button type="button" className="btn btn-icono btn-plano btn-chico" onClick={onToggleExpand}
            aria-pressed={expanded}
            aria-label={expanded ? 'Volver el panel a su lugar' : 'Ampliar el panel'}
            title={expanded ? 'Volver el panel a su lugar (Esc)' : 'Ampliar el panel'}>
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>

      {/* la clave es la pestana: al cambiar, el contenido entra con un fundido */}
      <div key={tab} className={s.body} role="tabpanel" id="inspector-panel" aria-labelledby={`tab-${tab}`}>
        {!snapshot && tab !== 'output' && (
          <p className="panel-vacio">
            {tab === 'monitors'
              ? 'Con Ejecutar o Paso, acá se dibuja cada monitor con sus colas de procesos y sus variables.'
              : 'Con Ejecutar o Paso, acá se lista cada proceso con lo que está haciendo y sus variables locales.'}
          </p>
        )}

        {tab === 'monitors' && snapshot && (
          <>
            {snapshot.monitors.length === 0 && (
              <p className="panel-vacio">El programa no declara monitores.</p>
            )}
            {(allGroups ? groups : groups.slice(0, MAX_GROUPS)).map((g) => (g.isArray ? (
              <MonitorGroupPanel key={`${g.name}[]`} group={g} picked={picked[g.name] ?? null}
                onPick={(name) => setPicked((prev) => ({ ...prev, [g.name]: name }))}
                renderCard={monitorCard} />
            ) : monitorCard(g.monitors[0])))}
            {groups.length > MAX_GROUPS && (
              <div className={s.moreRow}>
                <button type="button" className="btn btn-chico" onClick={() => setAllGroups(!allGroups)}
                  aria-expanded={allGroups}>
                  {allGroups ? `Ver solo los primeros ${MAX_GROUPS}` : `Ver ${groups.length - MAX_GROUPS} monitores más`}
                </button>
              </div>
            )}
            <DeadlockTable blocked={blocked} />
          </>
        )}

        {tab === 'processes' && snapshot && (
          <>
            <ProcessList processes={snapshot.processes} running={running} onStep={onStepProcess} />
            <DeadlockTable blocked={blocked} />
          </>
        )}

        {tab === 'output' && <OutputPanel lines={snapshot?.output ?? []} />}
      </div>
    </section>
  );
}

/** Contador de una pestana; cuando cambia da un saltito, para que se note desde otra pestana. */
function Count({ value }: { value: number }) {
  const changes = useChangeCount(value);
  return <span key={changes} className={`${s.count}${changes > 0 ? ` ${s.countPop}` : ''}`}>{value}</span>;
}
