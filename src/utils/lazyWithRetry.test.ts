import { describe, expect, it, vi } from 'vitest';
import { importWithRetry, isDynamicImportFetchError } from './lazyWithRetry';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('lazyWithRetry', () => {
  it('recognizes dynamic import and Vite 504 optimize-dep errors', () => {
    expect(
      isDynamicImportFetchError(
        new TypeError('Failed to fetch dynamically imported module: http://localhost:5179/src/pages/ExercisesPage.tsx'),
      ),
    ).toBe(true);
    expect(isDynamicImportFetchError(new Error('504 Outdated Optimize Dep'))).toBe(true);
    expect(isDynamicImportFetchError(new Error('Importing a module script failed.'))).toBe(true);
    expect(isDynamicImportFetchError(new Error('Regular runtime bug'))).toBe(false);
  });

  it('recovers cleanly when the second attempt succeeds after a transient chunk fetch failure', async () => {
    const Dummy = () => null;
    const storage = createMemoryStorage();
    const reload = vi.fn();
    const factory = vi
      .fn<() => Promise<{ default: typeof Dummy }>>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module: /ExercisesPage.tsx'))
      .mockResolvedValueOnce({ default: Dummy });

    const mod = await importWithRetry(factory, {
      key: 'exercises',
      retryDelayMs: 0,
      reload,
      storage,
    });

    expect(mod.default).toBe(Dummy);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(reload).not.toHaveBeenCalled();
  });

  it('triggers a single guarded reload on persistent chunk error and throws if reload already ran', async () => {
    type DummyComponent = () => null;
    const storage = createMemoryStorage();
    const reload = vi.fn();
    const err = new TypeError('Failed to fetch dynamically imported module: /ExercisesPage.tsx');
    const factory = vi.fn<() => Promise<{ default: DummyComponent }>>().mockRejectedValue(err);

    // First persistent failure triggers a single self-healing reload.
    const firstAttempt = importWithRetry(factory, {
      key: 'exercises',
      retryDelayMs: 0,
      reload,
      storage,
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem('guitarist_tools_chunk_reload_exercises')).toBe('1');
    void firstAttempt;

    // Second attempt in the same session does NOT loop-reload; it surfaces the error to RouteErrorBoundary.
    await expect(
      importWithRetry(factory, {
        key: 'exercises',
        retryDelayMs: 0,
        reload,
        storage,
      }),
    ).rejects.toThrow(/Failed to fetch dynamically imported module/);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('rethrows non-chunk runtime errors immediately without retrying or reloading', async () => {
    type DummyComponent = () => null;
    const storage = createMemoryStorage();
    const reload = vi.fn();
    const factory = vi
      .fn<() => Promise<{ default: DummyComponent }>>()
      .mockRejectedValue(new ReferenceError('Unexpected undefined symbol'));

    await expect(
      importWithRetry(factory, {
        key: 'tools',
        retryDelayMs: 0,
        reload,
        storage,
      }),
    ).rejects.toThrow('Unexpected undefined symbol');

    expect(factory).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});
