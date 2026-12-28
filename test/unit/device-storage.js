/** This device's local storage for one test, by key; refuses: every call throws, as where the browser blocks it. @param {any} t @param {{ refuses?: boolean }} [o] */
export function deviceStorage(t, { refuses = false } = {}) {
  /** @type {Map<string, string>} */
  const held = new Map();
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const no = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: refuses ? { getItem: no, setItem: no, removeItem: no }
    : { getItem: (/** @type {string} */ k) => held.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {unknown} */ v) => void held.set(k, String(v)), removeItem: (/** @type {string} */ k) => void held.delete(k) } });
  t.after(() => { if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete /** @type {any} */ (globalThis).localStorage; });
  return held;
}
