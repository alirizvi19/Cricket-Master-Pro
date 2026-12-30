export interface MatchLike {
  teamAId?: string;
  teamBId?: string;
  teamAName?: string;
  teamBName?: string;
  battingFirst?: 'teamA' | 'teamB' | string | null;
  status?: string;
  stage?: 'league' | 'playoff' | string | null;
  currentInnings?: number;
  maxOvers?: number;
  score?: {
    teamA?: { runs?: number; wickets?: number; overs?: number };
    teamB?: { runs?: number; wickets?: number; overs?: number };
  };
}

export interface InningsTeamInfo {
  innings: 1 | 2;
  key: 'teamA' | 'teamB';
  teamId?: string;
  name: string;
  score: { runs: number; wickets: number; overs: number };
}

export function getInningsTeams(
  match: MatchLike | null | undefined,
): [InningsTeamInfo, InningsTeamInfo] {
  const firstKey: 'teamA' | 'teamB' = match?.battingFirst === 'teamB' ? 'teamB' : 'teamA';
  const secondKey: 'teamA' | 'teamB' = firstKey === 'teamA' ? 'teamB' : 'teamA';

  const makeEntry = (innings: 1 | 2, key: 'teamA' | 'teamB'): InningsTeamInfo => {
    const rawScore = match?.score?.[key];
    return {
      innings,
      key,
      teamId: key === 'teamA' ? match?.teamAId : match?.teamBId,
      name:
        (key === 'teamA' ? match?.teamAName : match?.teamBName) ||
        (key === 'teamA' ? 'Team A' : 'Team B'),
      score: {
        runs: rawScore?.runs || 0,
        wickets: rawScore?.wickets || 0,
        overs: rawScore?.overs || 0,
      },
    };
  };

  return [makeEntry(1, firstKey), makeEntry(2, secondKey)];
}

export interface TeamLike {
  id?: string;
  players?: any[];
  fullPlayers?: any[];
}

export function getChasingMaxWickets(
  match: MatchLike | null | undefined,
  teams: TeamLike[] = [],
  chasingSquadCountOverride?: number,
): number {
  const battingFirst = match?.battingFirst === 'teamB' ? 'teamB' : 'teamA';
  const secondKey = battingFirst === 'teamA' ? 'teamB' : 'teamA';
  const secondTeamId = secondKey === 'teamA' ? match?.teamAId : match?.teamBId;
  const secondTeamDoc = teams.find((t) => t.id === secondTeamId);
  const playersCount =
    (chasingSquadCountOverride && chasingSquadCountOverride > 0 ? chasingSquadCountOverride : 0) ||
    secondTeamDoc?.fullPlayers?.length ||
    secondTeamDoc?.players?.length ||
    11;
  return playersCount > 1 ? playersCount - 1 : 1;
}

export function isMatchAwaitingFinalization(
  match: MatchLike | null | undefined,
  teams: TeamLike[] = [],
  defaultMaxOvers = 20,
  chasingSquadCountOverride?: number,
): boolean {
  if (!match || match.status !== 'live' || match.currentInnings !== 2 || !match.score) {
    return false;
  }

  const battingFirst = match.battingFirst === 'teamB' ? 'teamB' : 'teamA';
  const firstKey = battingFirst;
  const secondKey = battingFirst === 'teamA' ? 'teamB' : 'teamA';

  const firstRuns = match.score[firstKey]?.runs || 0;
  const secondScore = match.score[secondKey] || {};
  const secondRuns = secondScore.runs || 0;
  const secondWickets = secondScore.wickets || 0;
  const secondOvers = secondScore.overs || 0;

  if (secondRuns >= firstRuns + 1) return true;

  const maxOvers = match.maxOvers || defaultMaxOvers || 20;
  if (secondOvers >= maxOvers) return true;

  const maxWickets = getChasingMaxWickets(match, teams, chasingSquadCountOverride);
  return secondWickets >= maxWickets;
}

export function getMatchResultText(
  match: MatchLike | null | undefined,
  teams: TeamLike[] = [],
  chasingSquadCountOverride?: number,
): string {
  if (!match?.score) return 'Match completed';

  const scoreA = match.score.teamA || {};
  const scoreB = match.score.teamB || {};
  const runsA = scoreA.runs || 0;
  const runsB = scoreB.runs || 0;

  if (runsA === runsB) {
    return 'Match tied';
  }

  const battingFirst = match.battingFirst === 'teamB' ? 'teamB' : 'teamA';
  const firstKey = battingFirst;
  const secondKey = battingFirst === 'teamA' ? 'teamB' : 'teamA';

  const firstRuns = firstKey === 'teamA' ? runsA : runsB;
  const secondRuns = secondKey === 'teamA' ? runsA : runsB;
  const secondWickets = secondKey === 'teamA' ? (scoreA.wickets || 0) : (scoreB.wickets || 0);

  const firstTeamName = firstKey === 'teamA' ? (match.teamAName || 'Team A') : (match.teamBName || 'Team B');
  const secondTeamName = secondKey === 'teamA' ? (match.teamAName || 'Team A') : (match.teamBName || 'Team B');

  if (firstRuns > secondRuns) {
    const runDiff = firstRuns - secondRuns;
    return `${firstTeamName} won by ${runDiff} ${runDiff === 1 ? 'run' : 'runs'}`;
  }

  const maxWickets = getChasingMaxWickets(match, teams, chasingSquadCountOverride);
  const wicketsLeft = Math.max(0, maxWickets - secondWickets);

  return `${secondTeamName} won by ${wicketsLeft} ${wicketsLeft === 1 ? 'wicket' : 'wickets'}`;
}
