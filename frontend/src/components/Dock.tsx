import { useEffect, useState, type ReactNode } from 'react';
import { separatorValues, type DragSize, type SeparatorValues } from '../useDragSize';
import s from './Dock.module.css';

interface Props {
  readonly drag: DragSize;
  /** Clase que da el tamano por defecto del panel. */
  readonly className: string;
  /** Tamano sugerido (px) mientras no se lo arrastro; sin el, manda el de la clase. */
  readonly autoSize?: number;
  readonly children: ReactNode;
}

/**
 * Envoltorio de un panel con asa de arrastre en el borde que mira al editor. Mientras no
 * se lo arrastro, el tamano lo da el CSS (o `autoSize`) y cambia con una transicion; despues
 * manda el elegido, sin transicion, para que siga al puntero.
 */
export function Dock({ drag, className, autoSize, children }: Props) {
  const style = drag.size !== null
    ? (drag.axis === 'y' ? { height: drag.size, maxHeight: 'none' } : { width: drag.size })
    : autoSize === undefined ? undefined
      : drag.axis === 'y' ? { height: autoSize } : { width: autoSize };

  // El asa es un separador con foco: informa el tamaño del panel, que se mide cada vez que
  // cambia (arrastre, teclado, tamaño automático, ventana).
  const { axis, panelRef } = drag;
  const [values, setValues] = useState<SeparatorValues | null>(null);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const measure = () => {
      const rect = panel.getBoundingClientRect();
      const next = axis === 'y'
        ? separatorValues(axis, rect.height, window.innerHeight)
        : separatorValues(axis, rect.width, window.innerWidth);
      setValues((prev) => (prev && prev.now === next.now && prev.min === next.min && prev.max === next.max ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [axis, panelRef]);

  return (
    <div ref={drag.panelRef} className={`${s.dock} ${className}${drag.size === null ? ` ${s.auto}` : ''}`}
      style={style}>
      <div className={`${s.asa} ${drag.axis === 'y' ? s.asaY : s.asaX}`} {...drag.handleProps}
        aria-valuemin={values?.min} aria-valuemax={values?.max} aria-valuenow={values?.now}
        aria-valuetext={values ? `${values.now} píxeles` : undefined} />
      {children}
    </div>
  );
}
