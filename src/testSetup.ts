import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// Node 26's fetch rejects jsdom's AbortSignal realm. Keep Request available to
// browser-oriented tests while leaving native Node environments untouched.
const NativeRequest = globalThis.Request;
if (typeof window !== "undefined" && NativeRequest) {
  const CompatibleRequest = class extends NativeRequest {
    constructor(input: RequestInfo | URL, init?: RequestInit) {
      if (init && "signal" in init) {
        const { signal: _signal, ...compatibleInit } = init;
        super(input, compatibleInit);
        return;
      }
      super(input, init);
    }
  };
  Object.defineProperty(globalThis, "Request", {
    configurable: true,
    value: CompatibleRequest,
  });
}

const localValues = new Map<string, string>();
const memoryStorage: Storage = {
  get length() {
    return localValues.size;
  },
  clear: () => localValues.clear(),
  getItem: (key) => localValues.get(key) ?? null,
  key: (index) => [...localValues.keys()][index] ?? null,
  removeItem: (key) => {
    localValues.delete(key);
  },
  setItem: (key, value) => {
    localValues.set(key, value);
  },
};
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: memoryStorage,
});

if (typeof window !== "undefined") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
}
