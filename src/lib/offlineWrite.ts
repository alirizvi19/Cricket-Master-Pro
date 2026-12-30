export const DOUBLE_TAP_LOCK_MS = 250;

export function isOfflineOrUnavailableError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as any).code) : '';
  const message = 'message' in err ? String((err as any).message).toLowerCase() : '';
  return (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    message.includes('offline') ||
    message.includes('network') ||
    message.includes('unavailable') ||
    message.includes('could not reach cloud firestore backend')
  );
}

export async function commitOfflineSafe(
  writePromise: Promise<void>,
  onError: (err: unknown) => void,
): Promise<void> {
  const guardedPromise = writePromise.catch((err) => {
    onError(err);
  });
  await Promise.race([
    guardedPromise,
    new Promise<void>((resolve) => window.setTimeout(resolve, DOUBLE_TAP_LOCK_MS)),
  ]);
}
