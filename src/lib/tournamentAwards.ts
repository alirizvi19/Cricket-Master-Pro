import { countsAsBallFaced, getBallOverIndex, isLegalBall, pluralize } from './ballStats';

export interface AwardEntry {
  id: string;
  name: string;
  team: string;
  value: string;
  detail: string;
}

export interface TournamentAwards {
  batting: Record<'highScore' | 'sixes' | 'fours', AwardEntry[]>;
  bowling: Record<'figures' | 'dots' | 'maidens', AwardEntry[]>;
  fielding: Record<'catches' | 'runOuts' | 'stumpings', AwardEntry[]>;
  fun: Record<'ducks' | 'extras', AwardEntry[]>;
  teamExtras: AwardEntry[];
  catchesWithoutFielder: number;
}

const TOP = 3;

interface Tally {
  id: string;
  name: string;
  team: string;
  runs: number;
  faced: number;
  fours: number;
  sixes: number;
  high: number;
  highBalls: number;
  highOut: boolean;
  ducks: number;
  goldenDucks: number;
  legal: number;
  conceded: number;
  wickets: number;
  dots: number;
  maidens: number;
  bestWickets: number;
  bestRuns: number;
  wides: number;
  noBalls: number;
  extraRuns: number;
  catches: number;
  runOuts: number;
  stumpings: number;
}

const norm = (v: unknown) => String(v || '').trim().toLowerCase().replace(/_/g, ' ');
const isWide = (t: unknown) => t === 'wide' || t === 'wd';
const isBye = (t: unknown) => t === 'bye' || t === 'b' || t === 'lb' || t === 'legbye';
const oversText = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;

/** Builds every award from the saved deliveries, so old matches are included too. */
export function computeTournamentAwards(
  matches: { match: any; balls: any[] }[],
  teams: any[],
): TournamentAwards {
  const players = new Map<string, Tally>();
  const roster = new Map<string, { name: string; team: string }>();
  const teamName = new Map<string, string>();
  const teamExtras = new Map<string, { wides: number; noBalls: number; runs: number }>();
  let catchesWithoutFielder = 0;

  (teams || []).forEach((t) => {
    teamName.set(t.id, t.name || 'Team');
    (t.fullPlayers || []).forEach((p: any) => roster.set(p.id, { name: p.name, team: t.name || '' }));
  });

  const get = (id?: string | null, name?: string | null, team = ''): Tally | null => {
    const key = id || (name ? `name:${norm(name)}` : '');
    if (!key) return null;
    let p = players.get(key);
    if (!p) {
      const known = roster.get(key);
      p = {
        id: key,
        name: known?.name || name || 'Unknown',
        team: known?.team || team,
        runs: 0, faced: 0, fours: 0, sixes: 0, high: -1, highBalls: 0, highOut: true,
        ducks: 0, goldenDucks: 0,
        legal: 0, conceded: 0, wickets: 0, dots: 0, maidens: 0, bestWickets: 0, bestRuns: 0,
        wides: 0, noBalls: 0, extraRuns: 0,
        catches: 0, runOuts: 0, stumpings: 0,
      };
      players.set(key, p);
    }
    return p;
  };

  matches.forEach(({ match, balls }) => {
    const firstIsA = match.battingFirst !== 'teamB';
    [1, 2].forEach((innings) => {
      const inningsBalls = (balls || []).filter((b) => (b.innings || 1) === innings);
      if (inningsBalls.length === 0) return;
      const batIsA = innings === 1 ? firstIsA : !firstIsA;
      const batTeam = teamName.get(batIsA ? match.teamAId : match.teamBId) || (batIsA ? match.teamAName : match.teamBName) || '';
      const bowlId = batIsA ? match.teamBId : match.teamAId;
      const bowlTeam = teamName.get(bowlId) || (batIsA ? match.teamBName : match.teamAName) || '';
      const bat = new Map<Tally, { runs: number; faced: number; out: boolean }>();
      const bowl = new Map<Tally, { runs: number; wickets: number }>();
      const overs = new Map<number, any[]>();
      const batLine = (p: Tally) => {
        if (!bat.has(p)) bat.set(p, { runs: 0, faced: 0, out: false });
        return bat.get(p)!;
      };

      inningsBalls.forEach((ball, idx) => {
        const runs = Number(ball.runs) || 0;
        const extra = Number(ball.extra) || 0;
        const striker = get(ball.strikerId, ball.strikerName, batTeam);
        if (striker) {
          const line = batLine(striker);
          line.runs += runs;
          if (countsAsBallFaced(ball)) line.faced += 1;
          if (runs === 4) striker.fours += 1;
          if (runs === 6) striker.sixes += 1;
        }

        const wicketType = ball.isWicket ? norm(ball.wicketType) : '';
        const isRunOut = wicketType === 'run out' || wicketType === 'runout';
        if (ball.isWicket) {
          const nonStrikerOut = Boolean(ball.outBatsmanId) && ball.outBatsmanId === ball.nonStrikerId;
          const out = get(
            ball.outBatsmanId || ball.strikerId,
            nonStrikerOut ? ball.nonStrikerName : ball.strikerName,
            batTeam,
          );
          if (out) batLine(out).out = true;
        }

        const bowler = get(ball.bowlerId, ball.bowlerName, bowlTeam);
        if (bowler) {
          if (!bowl.has(bowler)) bowl.set(bowler, { runs: 0, wickets: 0 });
          const line = bowl.get(bowler)!;
          if (isLegalBall(ball)) bowler.legal += 1;
          if (!isBye(ball.extraType)) {
            line.runs += runs + extra;
            if (runs + extra === 0) bowler.dots += 1;
          }
          if (ball.isWicket && !isRunOut) line.wickets += 1;
          if (isWide(ball.extraType)) bowler.wides += 1;
          if (ball.extraType === 'nb') bowler.noBalls += 1;
          if (isWide(ball.extraType) || ball.extraType === 'nb') bowler.extraRuns += extra;
        }
        if (isWide(ball.extraType) || ball.extraType === 'nb') {
          const t = teamExtras.get(bowlId) || { wides: 0, noBalls: 0, runs: 0 };
          if (ball.extraType === 'nb') t.noBalls += 1;
          else t.wides += 1;
          t.runs += extra;
          teamExtras.set(bowlId, t);
        }

        if (ball.isWicket) {
          const caughtAndBowled = ['c & b', 'c&b', 'caught and bowled', 'caught & bowled'].includes(wicketType);
          const fielder = caughtAndBowled ? bowler : get(ball.fielderId, ball.fielderName, bowlTeam);
          if (caughtAndBowled || wicketType === 'caught' || wicketType === 'c') {
            if (fielder) fielder.catches += 1;
            else catchesWithoutFielder += 1;
          } else if (isRunOut && fielder) fielder.runOuts += 1;
          else if ((wicketType === 'stumped' || wicketType === 'st') && fielder) fielder.stumpings += 1;
        }

        const over = getBallOverIndex(ball) ?? Math.floor(idx / 6);
        overs.set(over, [...(overs.get(over) || []), ball]);
      });

      overs.forEach((overBalls) => {
        const legal = overBalls.filter((b) => isLegalBall(b));
        const first = legal[0];
        if (legal.length !== 6 || overBalls.some((b) => b.bowlerId !== first.bowlerId)) return;
        const given = overBalls
          .filter((b) => !isBye(b.extraType))
          .reduce((sum, b) => sum + (Number(b.runs) || 0) + (Number(b.extra) || 0), 0);
        const bowler = get(first.bowlerId, first.bowlerName, bowlTeam);
        if (given === 0 && bowler) bowler.maidens += 1;
      });

      bat.forEach((line, p) => {
        p.runs += line.runs;
        p.faced += line.faced;
        if (line.runs > p.high || (line.runs === p.high && p.highOut && !line.out)) {
          p.high = line.runs;
          p.highBalls = line.faced;
          p.highOut = line.out;
        }
        if (line.out && line.runs === 0) {
          p.ducks += 1;
          if (line.faced === 1) p.goldenDucks += 1;
        }
      });
      bowl.forEach((line, p) => {
        p.conceded += line.runs;
        p.wickets += line.wickets;
        if (line.wickets > p.bestWickets || (line.wickets === p.bestWickets && line.wickets > 0 && line.runs < p.bestRuns)) {
          p.bestWickets = line.wickets;
          p.bestRuns = line.runs;
        }
      });
    });
  });

  const all = [...players.values()];
  /** Top players; the comparator decides ties, then name keeps the order stable. */
  const top = (
    include: (p: Tally) => boolean,
    compare: (a: Tally, b: Tally) => number,
    value: (p: Tally) => string,
    detail: (p: Tally) => string,
  ): AwardEntry[] =>
    all
      .filter(include)
      .sort((a, b) => compare(a, b) || a.name.localeCompare(b.name))
      .slice(0, TOP)
      .map((p) => ({ id: p.id, name: p.name, team: p.team, value: value(p), detail: detail(p) }));

  const extraBalls = (wides: number, noBalls: number) =>
    `${pluralize(wides, 'wide')}, ${pluralize(noBalls, 'no-ball')}`;

  return {
    batting: {
      highScore: top((p) => p.high > 0, (a, b) => b.high - a.high || a.highBalls - b.highBalls, (p) => `${p.high}${p.highOut ? '' : '*'}`, (p) => pluralize(p.highBalls, 'ball')),
      sixes: top((p) => p.sixes > 0, (a, b) => b.sixes - a.sixes || a.faced - b.faced, (p) => `${p.sixes}`, (p) => pluralize(p.faced, 'ball')),
      fours: top((p) => p.fours > 0, (a, b) => b.fours - a.fours || a.faced - b.faced, (p) => `${p.fours}`, (p) => pluralize(p.faced, 'ball')),
    },
    bowling: {
      figures: top((p) => p.bestWickets > 0, (a, b) => b.bestWickets - a.bestWickets || a.bestRuns - b.bestRuns, (p) => `${p.bestWickets}/${p.bestRuns}`, () => 'in one match'),
      dots: top((p) => p.dots > 0, (a, b) => b.dots - a.dots || a.legal - b.legal, (p) => `${p.dots}`, (p) => `${oversText(p.legal)} overs`),
      maidens: top((p) => p.maidens > 0, (a, b) => b.maidens - a.maidens || a.legal - b.legal, (p) => `${p.maidens}`, (p) => `${oversText(p.legal)} overs`),
    },
    fielding: {
      catches: top((p) => p.catches > 0, (a, b) => b.catches - a.catches, (p) => `${p.catches}`, () => ''),
      runOuts: top((p) => p.runOuts > 0, (a, b) => b.runOuts - a.runOuts, (p) => `${p.runOuts}`, () => ''),
      stumpings: top((p) => p.stumpings > 0, (a, b) => b.stumpings - a.stumpings, (p) => `${p.stumpings}`, () => ''),
    },
    fun: {
      ducks: top((p) => p.ducks > 0, (a, b) => b.ducks - a.ducks || b.goldenDucks - a.goldenDucks, (p) => `${p.ducks}`, (p) => (p.goldenDucks > 0 ? `${p.goldenDucks} golden` : '')),
      extras: top((p) => p.wides + p.noBalls > 0, (a, b) => b.extraRuns - a.extraRuns || b.wides + b.noBalls - a.wides - a.noBalls, (p) => `${p.extraRuns}`, (p) => extraBalls(p.wides, p.noBalls)),
    },
    teamExtras: [...teamExtras.entries()]
      .sort((a, b) => b[1].runs - a[1].runs)
      .map(([id, t]) => ({ id, name: teamName.get(id) || 'Team', team: '', value: `${t.runs}`, detail: extraBalls(t.wides, t.noBalls) })),
    catchesWithoutFielder,
  };
}
