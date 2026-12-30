export interface BallLike {
  extraType?: string | null;
  nbCountsAsFaced?: boolean;
  over?: number | null;
  ballNum?: number | null;
}

/**
 * Returns true if this delivery counts as a legal ball in the over and for the bowler.
 * Wides and no-balls never count as legal balls.
 */
export function isLegalBall(ball: BallLike | null | undefined): boolean {
  const extraType = ball?.extraType;
  return extraType !== 'wide' && extraType !== 'wd' && extraType !== 'nb';
}

/**
 * Returns the 0-based over index for a delivery.
 * Scoring stores `over` and `ballNum` after the delivery, so the 6th legal ball
 * of an over is saved as `over: N + 1, ballNum: 0`.
 */
export function getBallOverIndex(ball: BallLike | null | undefined): number | undefined {
  const over = ball?.over;
  if (typeof over !== 'number' || Number.isNaN(over)) return undefined;
  if (isLegalBall(ball) && ball?.ballNum === 0 && over > 0) {
    return over - 1;
  }
  return over;
}

/**
 * Returns true if this delivery counts as a ball faced by the striker.
 * - Wides never count as faced.
 * - Normal deliveries, byes, and leg-byes always count as faced.
 * - No-balls count as faced only for new balls marked with `nbCountsAsFaced: true`,
 *   so old matches retain their exact historical balls faced, strike rates, and career stats.
 */
export function countsAsBallFaced(ball: BallLike | null | undefined): boolean {
  const extraType = ball?.extraType;
  if (extraType === 'wide' || extraType === 'wd') return false;
  if (extraType === 'nb') return ball?.nbCountsAsFaced === true;
  return true;
}

/**
 * Formats a count with singular/plural noun wording (e.g. "1 run", "0 runs", "2 runs").
 */
export function pluralize(count: number, singular: string, plural?: string): string {
  const word = count === 1 ? singular : (plural ?? `${singular}s`);
  return `${count} ${word}`;
}

/**
 * Formats cricket overs with singular/plural wording (e.g. "1 over", "0.1 overs", "2 overs").
 */
export function formatOversLabel(overs: number | string): string {
  const numeric = Number(overs);
  return `${overs} ${numeric === 1 ? 'over' : 'overs'}`;
}
