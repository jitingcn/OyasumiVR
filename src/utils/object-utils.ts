export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Pure TypeScript deep clone compatible with QuickJS (where `structuredClone` is absent).
 * Rejects functions and symbols to match `structuredClone` error semantics.
 */
export function deepClone<T>(value: T): T {
  return cloneInternal(value, new WeakMap()) as T;
}

function cloneInternal(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string' ||
    typeof value === 'bigint'
  ) {
    return value;
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    throw new TypeError(`Cannot clone value of type ${typeof value}`);
  }
  if (typeof value !== 'object') {
    return value;
  }
  const existing = seen.get(value);
  if (existing !== undefined) return existing;

  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags);
  }
  if (value instanceof ArrayBuffer) {
    return value.slice(0);
  }
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const copied = new Uint8Array(bytes.byteLength);
    copied.set(bytes);
    const Ctor = value.constructor as new (buffer: ArrayBuffer) => ArrayBufferView;
    if (value instanceof DataView) {
      return new DataView(copied.buffer);
    }
    return new Ctor(copied.buffer);
  }
  if (Array.isArray(value)) {
    const arr: unknown[] = new Array(value.length);
    seen.set(value, arr);
    for (let i = 0; i < value.length; i++) {
      arr[i] = cloneInternal(value[i], seen);
    }
    return arr;
  }
  if (value instanceof Map) {
    const map = new Map();
    seen.set(value, map);
    for (const [k, v] of value.entries()) {
      map.set(cloneInternal(k, seen), cloneInternal(v, seen));
    }
    return map;
  }
  if (value instanceof Set) {
    const set = new Set();
    seen.set(value, set);
    for (const v of value.values()) {
      set.add(cloneInternal(v, seen));
    }
    return set;
  }
  const obj: Record<string, unknown> = {};
  seen.set(value, obj);
  for (const key of Object.keys(value)) {
    obj[key] = cloneInternal((value as Record<string, unknown>)[key], seen);
  }
  return obj;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== 'object') return false;

  if (a instanceof Date && b instanceof Date) {
    return Object.is(a.getTime(), b.getTime());
  }
  if (a instanceof RegExp && b instanceof RegExp) {
    return a.source === b.source && a.flags === b.flags;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (a instanceof Map && b instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a.entries()) {
      if (!b.has(k) || !deepEqual(v, b.get(k))) return false;
    }
    return true;
  }
  if (a instanceof Set && b instanceof Set) {
    if (a.size !== b.size) return false;
    for (const v of a.values()) {
      if (!b.has(v)) return false;
    }
    return true;
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.byteLength !== b.byteLength) return false;
    for (let i = 0; i < a.byteLength; i++) {
      if (a[i] !== b[i]) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) {
      return false;
    }
  }
  return true;
}

export type MergeCustomizer = (
  targetValue: unknown,
  sourceValue: unknown,
  key: string
) => unknown;

/**
 * Pure TypeScript equivalent of lodash `mergeWith`, mutating `target` in place with cloned
 * values from `source`.
 */
export function mergeWithCustomizer<T>(
  target: T,
  source: unknown,
  customizer?: MergeCustomizer
): T {
  if (!isPlainObject(target) || !isPlainObject(source)) {
    return target;
  }
  mergeObjectInto(target, source, customizer);
  return target;
}

function mergeObjectInto(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  customizer?: MergeCustomizer
): void {
  for (const key of Object.keys(source)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const sourceValue = source[key];
    const targetValue = target[key];
    if (customizer) {
      const customized = customizer(targetValue, sourceValue, key);
      if (customized !== undefined) {
        target[key] = deepClone(customized);
        continue;
      }
    }
    if (sourceValue === undefined) {
      if (!(key in target)) target[key] = undefined;
      continue;
    }
    if (isPlainObject(targetValue) && isPlainObject(sourceValue)) {
      mergeObjectInto(targetValue, sourceValue, customizer);
    } else {
      target[key] = deepClone(sourceValue);
    }
  }
}
