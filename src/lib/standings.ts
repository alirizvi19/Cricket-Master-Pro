import type { MatchLike, TeamLike } from './matchResult';

export interface StandingsTeamLike extends TeamLike {
  id: string;
  name?: string;
  [key: string]: any;
}

export interface StandingsMatchLike extends MatchLike {
  id?: string;
  winnerId?: string | null;
  stage?: 'league' | 'playoff' | string | null;
}

export interface StandingEntry {
  played: number;
  won: number;
  lost: number;
  tied: number;
  points: number;
  nrr: number;
}

/**
 * Converts cricket overs notation (e.g. 5.2 = 5 overs and 2 balls) to total balls.
 */
export function oversToBalls(overs: number | null | undefined): number {
  const o = Number(overs) || 0;
  return Math.floor(o) * 6 + Math.round((o % 1) * 10);
}

function getAllOutWickets(team: TeamLike | undefined): number {
  const squadSize = team?.fullPlayers?.length || team?.players?.length || 11;
  return squadSize > 1 ? squadSize - 1 : 1;
}

/**
 * Computes tournament standings from completed league matches (ignoring playoffs).
 * Win = 2 points, tie = 1 point.
 * All-out teams are counted as having faced the full match.maxOvers.
 * Sorted by points descending, then net run rate descending.
 */
export function computeStandings<T extends StandingsTeamLike>(
  teams: T[],
  matches: StandingsMatchLike[],
): (T & StandingEntry)[] {
  const teamMap = new Map<string, T>();
  (teams || []).forEach((team) => {
    teamMap.set(team.id, team);
  });

  const entries = (teams || []).map((team) => {
    const teamMatches = (matches || []).filter(
      (m) =>
        m.status === 'completed' &&
        m.stage !== 'playoff' &&
        (m.teamAId === team.id || m.teamBId === team.id),
    );

    const won = teamMatches.filter((m) => m.winnerId === team.id).length;
    const tied = teamMatches.filter((m) => m.winnerId === 'tie').length;
    const lost = teamMatches.filter(
      (m) => m.winnerId && m.winnerId !== team.id && m.winnerId !== 'tie',
    ).length;

    let totalRunsScored = 0;
    let totalBallsFaced = 0;
    let totalRunsConceded = 0;
    let totalBallsBowled = 0;

    teamMatches.forEach((m) => {
      const isTeamA = m.teamAId === team.id;
      const ownScore = isTeamA ? m.score?.teamA : m.score?.teamB;
      const oppScore = isTeamA ? m.score?.teamB : m.score?.teamA;
      const oppTeamId = isTeamA ? m.teamBId : m.teamAId;
      const oppTeam = oppTeamId ? teamMap.get(oppTeamId) : undefined;
      const maxOvers = Number(m.maxOvers) || 20;

      totalRunsScored += ownScore?.runs || 0;
      totalRunsConceded += oppScore?.runs || 0;

      const ownAllOut = getAllOutWickets(team);
      const oppAllOut = getAllOutWickets(oppTeam);

      if ((ownScore?.wickets || 0) >= ownAllOut) {
        totalBallsFaced += maxOvers * 6;
      } else {
        totalBallsFaced += oversToBalls(ownScore?.overs);
      }

      if ((oppScore?.wickets || 0) >= oppAllOut) {
        totalBallsBowled += maxOvers * 6;
      } else {
        totalBallsBowled += oversToBalls(oppScore?.overs);
      }
    });

    const totalOversFaced = totalBallsFaced / 6;
    const totalOversBowled = totalBallsBowled / 6;
    const nrr =
      totalOversFaced > 0 && totalOversBowled > 0
        ? totalRunsScored / totalOversFaced - totalRunsConceded / totalOversBowled
        : 0;

    const points = won * 2 + tied * 1;

    return {
      ...team,
      played: teamMatches.length,
      won,
      lost,
      tied,
      points,
      nrr,
    };
  });

  entries.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    return b.nrr - a.nrr;
  });

  return entries;
}
