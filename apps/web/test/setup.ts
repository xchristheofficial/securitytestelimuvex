import 'fake-indexeddb/auto';
// The few browser globals the library code touches when it loads.
const store = new Map<string, string>(), events = new EventTarget();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), clear: () => store.clear() },
  location: { origin: 'https://school.example' },
  window: { addEventListener: events.addEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events) },
});
