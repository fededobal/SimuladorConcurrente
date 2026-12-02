// Teclas de una lista de pestañas (role="tablist"): con las flechas se pasa a la de al lado,
// dando la vuelta en los extremos, y con Inicio y Fin a la primera y a la última.

/**
 * Pestaña a la que lleva una tecla, o null si la tecla no mueve la selección.
 *
 * @param ids pestañas en el orden en que se ven
 * @param current la seleccionada
 * @param key `KeyboardEvent.key`
 */
export function tabAfterKey<T>(ids: readonly T[], current: T, key: string): T | null {
  const index = ids.indexOf(current);
  if (index < 0 || ids.length === 0) return null;
  switch (key) {
    case 'ArrowRight': return ids[(index + 1) % ids.length];
    case 'ArrowLeft': return ids[(index - 1 + ids.length) % ids.length];
    case 'Home': return ids[0];
    case 'End': return ids[ids.length - 1];
    default: return null;
  }
}
