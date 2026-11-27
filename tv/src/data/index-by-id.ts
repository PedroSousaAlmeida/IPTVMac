/** Um índice por array (os catálogos são imutáveis: lista nova = array novo). */
const indexes = new WeakMap<readonly object[], ReadonlyMap<number, object>>();

/**
 * Item por id, montado uma vez por catálogo e dividido entre as telas e os hooks: favoritar ou
 * gravar progresso não percorre de novo os ~21 mil itens.
 */
export function indexById<T extends { id: number }>(items: readonly T[]): ReadonlyMap<number, T> {
  const hit = indexes.get(items) as ReadonlyMap<number, T> | undefined;
  if (hit) return hit;
  const map = new Map<number, T>();
  for (const item of items) map.set(item.id, item);
  indexes.set(items, map);
  return map;
}
