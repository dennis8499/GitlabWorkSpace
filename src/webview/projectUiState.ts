import { savedProjectScope as savedScope, savedRootKey as savedRoot } from 'gitlab-workspace-wasm';
export { normalizeProjectRoot, projectDraftScope, scopeProjectRoot, sameHydratingIdentity } from 'gitlab-workspace-wasm';

/** Resolve a saved key while retaining the original JavaScript state values. */
export function savedProjectScope(root: string, values: object, current?: string, profile?: string): string | undefined {
  return savedScope(root, Object.keys(values), current, profile);
}

export function savedRootKey(root: string, values: object): string | undefined {
  return savedRoot(root, Object.keys(values));
}

export type ExplicitStateEdits = Record<string, unknown>;
const equal = (a: unknown, b: unknown): boolean => Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);

/** Capture only the changes made by a particular user event, including clears. */
export function recordStateEdits(edits: ExplicitStateEdits, before: object, after: object, maps: readonly string[] = []): void {
  const previous = before as ExplicitStateEdits, next = after as ExplicitStateEdits;
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (equal(previous[key], next[key])) continue;
    if (!maps.includes(key)) { edits[key] = next[key]; continue; }
    const a = (previous[key] ?? {}) as ExplicitStateEdits, b = (next[key] ?? {}) as ExplicitStateEdits;
    const patch = (edits[key] ??= {}) as ExplicitStateEdits;
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) if (!equal(a[name], b[name])) patch[name] = b[name];
  }
}

export function applyStateEdits<T extends object>(state: T, edits: ExplicitStateEdits, maps: readonly string[] = []): T {
  const result = { ...state } as ExplicitStateEdits;
  for (const [key, value] of Object.entries(edits)) {
    if (!maps.includes(key)) { if (value === undefined) delete result[key]; else result[key] = value; continue; }
    const merged = { ...(result[key] as object ?? {}) } as ExplicitStateEdits;
    for (const [name, item] of Object.entries(value as ExplicitStateEdits)) { if (item === undefined) delete merged[name]; else merged[name] = item; }
    result[key] = merged;
  }
  return result as T;
}
