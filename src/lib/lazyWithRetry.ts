import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

const RELOAD_GUARD_KEY = 'cricmaster_chunk_reload_attempted';
const DEFAULT_RETRIES = 3;
const DEFAULT_DELAY_MS = 500;
const RELOAD_FALLBACK_TIMEOUT_MS = 5000;

let activeScoringSaves = 0;

export function beginScoringSave(): void {
  activeScoringSaves += 1;
}

export function endScoringSave(): void {
  activeScoringSaves = Math.max(0, activeScoringSaves - 1);
}

export function isScoringSaveInProgress(): boolean {
  return activeScoringSaves > 0;
}

export function isDynamicImportError(error: unknown): boolean {
  if (!error) return false;
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
        ? error
        : String(error);

  return (
    message.includes('Failed to fetch dynamically imported module') ||
    message.includes('Importing a module script failed') ||
    message.includes('error loading dynamically imported module') ||
    message.includes('Loading chunk') ||
    message.includes('ChunkLoadError')
  );
}

function readReloadGuard(): boolean {
  try {
    return window.sessionStorage.getItem(RELOAD_GUARD_KEY) === '1';
  } catch {
    return false;
  }
}

function writeReloadGuard(): boolean {
  try {
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

export function clearChunkReloadGuard(): void {
  try {
    window.sessionStorage.removeItem(RELOAD_GUARD_KEY);
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export interface RetryOptions {
  retries?: number;
  delayMs?: number;
}

export async function importWithRetry<T>(
  importer: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const retries = options.retries ?? DEFAULT_RETRIES;
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;

  let lastError: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const module = await importer();
      clearChunkReloadGuard();
      return module;
    } catch (error) {
      lastError = error;

      const hasMoreAttempts = attempt < retries;
      if (hasMoreAttempts) {
        await wait(delayMs * (attempt + 1));
        continue;
      }
    }
  }

  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  const shouldAutoReload =
    typeof window !== 'undefined' &&
    isOnline &&
    isDynamicImportError(lastError) &&
    !isScoringSaveInProgress() &&
    !readReloadGuard();

  if (shouldAutoReload) {
    const guardSaved = writeReloadGuard();
    if (guardSaved) {
      window.location.reload();
      // Keep the promise pending while the browser navigates away to avoid flashing the error UI
      return new Promise<T>((_resolve, reject) => {
        window.setTimeout(() => reject(lastError), RELOAD_FALLBACK_TIMEOUT_MS);
      });
    }
  }

  throw lastError;
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  options?: RetryOptions,
): LazyExoticComponent<T> {
  return lazy(() => importWithRetry(importer, options));
}
