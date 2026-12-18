/** Optional properties with `undefined` removed from their type. */
export type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/**
 * Drops properties whose value is `undefined`, e.g. to turn a validated partial update into
 * a column patch. `null` is kept: it means "clear this field".
 */
export function withoutUndefined<T extends object>(value: T): Defined<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Defined<T>;
}
