export type AppToastTone = 'success' | 'info' | 'danger';

export interface AppToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface AppToastItem {
  readonly id: number;
  readonly tone: AppToastTone;
  readonly message: string;
  readonly action?: AppToastAction;
}

export interface ShowAppToastOptions {
  readonly message: string;
  readonly tone?: AppToastTone;
  readonly action?: AppToastAction;
  readonly durationMs?: number;
}

const DEFAULT_DURATION_MS = 4200;
const MAX_VISIBLE_TOASTS = 3;

let nextToastId = 1;
let toasts: readonly AppToastItem[] = [];
const listeners = new Set<() => void>();
const timers = new Map<number, number>();

function notifyListeners(): void {
  listeners.forEach((listener) => listener());
}

/** Dismisses a specific toast notification by id. */
export function dismissAppToast(id: number): void {
  const timerId = timers.get(id);
  if (timerId !== undefined) {
    window.clearTimeout(timerId);
    timers.delete(id);
  }
  const next = toasts.filter((item) => item.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  notifyListeners();
}

/** Shows a non-blocking, zero-layout-shift toast notification in the fixed overlay stack. */
export function showAppToast({
  message,
  tone = 'info',
  action,
  durationMs = DEFAULT_DURATION_MS,
}: ShowAppToastOptions): number {
  const id = nextToastId++;
  const item: AppToastItem = { id, tone, message, action };

  const trimmed = toasts.length >= MAX_VISIBLE_TOASTS ? toasts.slice(-(MAX_VISIBLE_TOASTS - 1)) : toasts;
  toasts = [...trimmed, item];
  notifyListeners();

  if (typeof window !== 'undefined' && durationMs > 0) {
    const timerId = window.setTimeout(() => {
      dismissAppToast(id);
    }, durationMs);
    timers.set(id, timerId);
  }
  return id;
}

/** Subscribes a React external store listener to toast list changes. */
export function subscribeAppToasts(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Returns the current immutable toast list snapshot. */
export function getAppToastsSnapshot(): readonly AppToastItem[] {
  return toasts;
}
