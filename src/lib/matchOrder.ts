export function getTimestampMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === 'object') {
    const obj = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof obj.seconds === 'number') {
      const nanos = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : 0;
      return obj.seconds * 1000 + Math.floor(nanos / 1_000_000);
    }
  }
  return null;
}

function getScheduledDateMs(match: any): number | null {
  const dateStr = match?.matchDate || match?.date || '';
  if (!dateStr) return null;
  const timeStr = match?.matchTime || '';
  const combined = timeStr ? `${dateStr}T${timeStr}` : String(dateStr);
  const parsed = getTimestampMs(combined);
  if (parsed !== null) return parsed;
  return getTimestampMs(dateStr);
}

/**
 * Stable oldest-first match comparator:
 * 1. Creation time (`createdAt`) oldest first. Matches without `createdAt`
 *    (legacy matches created before timestamps were stored) sort before
 *    matches that have `createdAt`, so newly added matches always appear last.
 * 2. Scheduled date/time (`matchDate` + `matchTime` or `date`), oldest first.
 * 3. Document `id` lexicographical tie-break.
 */
export function compareMatches(a: any, b: any): number {
  const createdA = getTimestampMs(a?.createdAt);
  const createdB = getTimestampMs(b?.createdAt);

  if (createdA === null && createdB !== null) return -1;
  if (createdA !== null && createdB === null) return 1;
  if (createdA !== null && createdB !== null && createdA !== createdB) {
    return createdA - createdB;
  }

  const schedA = getScheduledDateMs(a);
  const schedB = getScheduledDateMs(b);
  if (schedA === null && schedB !== null) return 1;
  if (schedA !== null && schedB === null) return -1;
  if (schedA !== null && schedB !== null && schedA !== schedB) {
    return schedA - schedB;
  }

  return String(a?.id || '').localeCompare(String(b?.id || ''));
}

export function sortAndNumberMatches<T extends { id?: string; createdAt?: any }>(
  matches: T[]
): Array<T & { matchNumber: number; matchLabel: string }> {
  const sorted = [...matches].sort(compareMatches);
  return sorted.map((m, idx) => ({
    ...m,
    matchNumber: idx + 1,
    matchLabel: `Match ${idx + 1}`,
  }));
}

export function getMatchNumberMap(matches: Array<{ id?: string; createdAt?: any }>): Map<string, number> {
  const map = new Map<string, number>();
  const ordered = sortAndNumberMatches(matches);
  ordered.forEach((m) => {
    if (m.id) map.set(m.id, m.matchNumber);
  });
  return map;
}
