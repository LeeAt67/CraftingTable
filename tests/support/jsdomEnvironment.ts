import { builtinEnvironments, type Environment } from "vitest/environments";

const nodeAbortController = globalThis.AbortController;
const nodeAbortSignal = globalThis.AbortSignal;
const storageKeys = ["localStorage", "sessionStorage"] as const;

const jsdomEnvironment: Environment = {
  name: "craftingtable-jsdom",
  transformMode: "web",
  async setup(global, options) {
    const originalStorage = new Map<
      (typeof storageKeys)[number],
      PropertyDescriptor | undefined
    >();
    for (const key of storageKeys) {
      originalStorage.set(key, Object.getOwnPropertyDescriptor(global, key));
    }

    const result = await builtinEnvironments.jsdom.setup(global, options);

    // Vitest exposes jsdom's AbortSignal, which Node's Request/fetch rejects.
    Object.defineProperty(global, "AbortController", {
      configurable: true,
      writable: true,
      value: nodeAbortController,
    });
    Object.defineProperty(global, "AbortSignal", {
      configurable: true,
      writable: true,
      value: nodeAbortSignal,
    });

    const jsdomWindow = global.jsdom?.window as Window | undefined;
    for (const key of storageKeys) {
      const storage = jsdomWindow?.[key];
      if (!storage) {
        continue;
      }
      Object.defineProperty(global, key, {
        configurable: true,
        enumerable: true,
        get: () => storage,
      });
    }

    return {
      async teardown(teardownGlobal) {
        await result.teardown(teardownGlobal);
        for (const key of storageKeys) {
          const descriptor = originalStorage.get(key);
          if (descriptor) {
            Object.defineProperty(teardownGlobal, key, descriptor);
          } else {
            delete teardownGlobal[key];
          }
        }
      },
    };
  },
};

export default jsdomEnvironment;
