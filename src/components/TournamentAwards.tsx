import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import { db } from '@/src/lib/firebase';
import { computeTournamentAwards, type AwardEntry } from '@/src/lib/tournamentAwards';
import {
  BallIcon,
  BatIcon,
  CaughtIcon,
  DotBallIcon,
  DuckIcon,
  ExtrasIcon,
  FourIcon,
  MaidenIcon,
  RunOutIcon,
  SixIcon,
  StumpedIcon,
} from './CricketIcons';

type Icon = React.ComponentType<{ size?: number; className?: string }>;

function AwardCard({ icon: IconCmp, title, note, entries }: { icon: Icon; title: string; note?: string; entries: AwardEntry[] }) {
  return (
    <div className="bg-bg-secondary border border-border-subtle rounded-2xl p-4 min-w-0">
      <div className="flex items-center gap-3 mb-3">
        <div className="w-10 h-10 rounded-xl bg-bg-elevated border border-border-main flex items-center justify-center shrink-0">
          <IconCmp size={24} />
        </div>
        <div className="min-w-0">
          <h4 className="text-sm font-semibold text-text-primary">{title}</h4>
          {note && <p className="text-xs text-text-secondary">{note}</p>}
        </div>
      </div>
      {entries.length === 0 ? (
        <p className="text-sm text-text-secondary py-2">None yet</p>
      ) : (
        <ol className="space-y-1.5">
          {entries.map((e, i) => (
            <li
              key={e.id}
              className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg ${i === 0 ? 'bg-brand/10' : 'bg-bg-elevated/60'}`}
            >
              <div className="min-w-0">
                <div className="text-sm font-medium text-text-primary truncate">{e.name}</div>
                <div className="text-xs text-text-secondary truncate">
                  {[e.team, e.detail].filter(Boolean).join(' · ')}
                </div>
              </div>
              <span className={`text-base font-bold tabular-nums shrink-0 ${i === 0 ? 'text-brand' : 'text-text-primary'}`}>
                {e.value}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold text-text-primary">{title}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">{children}</div>
    </section>
  );
}

export default function TournamentAwards({ matches, teams }: { matches: any[]; teams: any[] }) {
  const completed = useMemo(() => (matches || []).filter((m) => m.status === 'completed'), [matches]);
  const loadKey = completed
    .map((m) => `${m.id}:${m.score?.teamA?.runs}/${m.score?.teamB?.runs}`)
    .sort()
    .join('|');
  const [ballsByMatch, setBallsByMatch] = useState<Record<string, any[]> | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(false);
    Promise.all(
      completed.map(async (m) => {
        const snap = await getDocs(query(collection(db, 'matches', m.id, 'balls'), orderBy('timestamp', 'asc')));
        return [m.id, snap.docs.map((d) => ({ id: d.id, ...d.data() }))] as const;
      }),
    )
      .then((rows) => {
        if (!cancelled) setBallsByMatch(Object.fromEntries(rows));
      })
      .catch((err) => {
        console.error('Could not load awards:', err);
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
    // loadKey changes whenever a match is completed or its score is edited
  }, [loadKey, attempt]);

  const awards = useMemo(
    () =>
      ballsByMatch
        ? computeTournamentAwards(completed.map((match) => ({ match, balls: ballsByMatch[match.id] || [] })), teams)
        : null,
    [ballsByMatch, completed, teams],
  );

  if (error) {
    return (
      <div role="alert" className="bg-bg-secondary border border-border-subtle rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-secondary">Could not load the awards.</p>
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="min-h-[44px] px-4 rounded-lg bg-brand text-black text-sm font-semibold hover:bg-brand-hover transition-colors"
        >
          Try again
        </button>
      </div>
    );
  }
  if (!awards) {
    return <p role="status" className="text-sm text-text-secondary py-4">Loading awards…</p>;
  }
  if (completed.length === 0) {
    return <p className="text-sm text-text-secondary py-4">Awards appear after the first match is completed.</p>;
  }

  const { batting, bowling, fielding, fun, teamExtras, catchesWithoutFielder } = awards;
  return (
    <div className="space-y-6 sm:space-y-8">
      <Group title="Batting">
        <AwardCard icon={BatIcon} title="Highest score" note="* not out" entries={batting.highScore} />
        <AwardCard icon={SixIcon} title="Most sixes" entries={batting.sixes} />
        <AwardCard icon={FourIcon} title="Most fours" entries={batting.fours} />
      </Group>
      <Group title="Bowling">
        <AwardCard icon={BallIcon} title="Best bowling" entries={bowling.figures} />
        <AwardCard icon={DotBallIcon} title="Most dot balls" entries={bowling.dots} />
        <AwardCard icon={MaidenIcon} title="Most maidens" entries={bowling.maidens} />
      </Group>
      <Group title="Fielding">
        <AwardCard
          icon={CaughtIcon}
          title="Most catches"
          note={catchesWithoutFielder > 0 ? `${catchesWithoutFielder} saved without a fielder` : undefined}
          entries={fielding.catches}
        />
        <AwardCard icon={RunOutIcon} title="Most run outs" entries={fielding.runOuts} />
        <AwardCard icon={StumpedIcon} title="Most stumpings" entries={fielding.stumpings} />
      </Group>
      <Group title="Ducks and extras">
        <AwardCard icon={DuckIcon} title="Most ducks" note="Out for 0" entries={fun.ducks} />
        <AwardCard icon={ExtrasIcon} title="Most extras bowled" note="Runs from wides and no-balls" entries={fun.extras} />
        <AwardCard icon={ExtrasIcon} title="Extras by team" note="Runs from wides and no-balls" entries={teamExtras} />
      </Group>
    </div>
  );
}
