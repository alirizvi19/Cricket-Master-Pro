import { db } from '@/src/lib/firebase';
import { collection, query, getDocs, orderBy, where } from 'firebase/firestore';
import { useState, useEffect, useMemo } from 'react';
import { Trophy, MapPin, Calendar, Search, AlertCircle, Users, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import Loading from '../components/Loading';
import StatusBadge from '../components/StatusBadge';

export default function Tournaments() {
  const [tournaments, setTournaments] = useState<any[]>([]);
  const [teamCountsByTournament, setTeamCountsByTournament] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    fetchTournaments();
  }, []);

  const fetchTournaments = async () => {
    setLoading(true);
    setError(null);
    try {
      const q = query(collection(db, 'tournaments'), orderBy('startDate', 'desc'));
      const querySnapshot = await getDocs(q);
      const fetchedTournaments = querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
      setTournaments(fetchedTournaments);

      if (fetchedTournaments.length > 0) {
        const ids = fetchedTournaments.map((t) => t.id);
        const chunks: string[][] = [];
        for (let i = 0; i < ids.length; i += 10) {
          chunks.push(ids.slice(i, i + 10));
        }

        const teamSnaps = await Promise.all(
          chunks.map((chunk) =>
            getDocs(query(collection(db, 'teams'), where('tournamentId', 'in', chunk)))
          )
        );

        const counts: Record<string, number> = {};
        teamSnaps.forEach((snap) => {
          snap.docs.forEach((teamDoc) => {
            const tId = teamDoc.data().tournamentId;
            if (tId) {
              counts[tId] = (counts[tId] || 0) + 1;
            }
          });
        });
        setTeamCountsByTournament(counts);
      } else {
        setTeamCountsByTournament({});
      }
    } catch (err) {
      console.error(err);
      setError('Could not load tournaments. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const filteredTournaments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tournaments;
    return tournaments.filter(
      (t) =>
        (t.name || '').toLowerCase().includes(q) ||
        (t.location || '').toLowerCase().includes(q)
    );
  }, [tournaments, searchQuery]);

  if (loading) return <Loading label="Loading tournaments..." />;

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-6 pt-6 md:pt-8 pb-12 space-y-6">
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-border-main">
        <div className="space-y-1">
          <h1 className="text-2xl md:text-[32px] font-bold tracking-tight text-text-primary">
            Tournaments
          </h1>
          <p className="text-sm text-text-dim">
            Browse tournaments, match schedules, standings, and live scores.
          </p>
        </div>

        <div className="relative w-full md:w-80">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim pointer-events-none"
            size={18}
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name or location"
            aria-label="Search tournaments"
            className="w-full min-h-[44px] pl-10 pr-4 bg-bg-secondary border border-border-main rounded-lg text-base text-text-primary placeholder:text-text-dim focus:border-brand transition-colors"
          />
        </div>
      </header>

      {error && (
        <div
          className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          role="alert"
        >
          <div className="flex items-center gap-2 text-sm">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={fetchTournaments}
            className="min-h-[44px] px-4 rounded-lg bg-bg-surface border border-border-main text-text-primary text-sm font-medium hover:bg-border-strong transition-colors shrink-0"
          >
            Try again
          </button>
        </div>
      )}

      {!error && filteredTournaments.length === 0 ? (
        <div className="py-16 px-4 text-center bg-bg-secondary border border-dashed border-border-strong rounded-xl space-y-3">
          <Trophy size={36} className="mx-auto text-text-dim" aria-hidden="true" />
          <h2 className="text-base font-semibold text-text-primary">
            {searchQuery.trim() ? 'No matching tournaments' : 'No tournaments yet'}
          </h2>
          <p className="text-sm text-text-dim max-w-sm mx-auto">
            {searchQuery.trim()
              ? 'Try clearing your search or checking a different location.'
              : 'New tournaments will appear here once they are created.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredTournaments.map((t) => (
            <Link
              key={t.id}
              to={`/tournament/${t.id}`}
              className="group bg-bg-secondary border border-border-main hover:border-border-strong rounded-xl p-4 flex flex-col gap-3 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-lg bg-bg-surface border border-border-main flex items-center justify-center overflow-hidden shrink-0">
                    {t.logoUrl ? (
                      <img
                        src={t.logoUrl}
                        alt={t.name || 'Tournament logo'}
                        width={44}
                        height={44}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Trophy size={20} className="text-text-secondary" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-text-primary truncate group-hover:text-brand transition-colors">
                      {t.name}
                    </h2>
                    <div className="flex items-center gap-1.5 text-xs text-text-dim mt-0.5 truncate">
                      <MapPin size={12} className="shrink-0" aria-hidden="true" />
                      <span className="truncate">{t.location || 'Location not set'}</span>
                    </div>
                  </div>
                </div>
                <StatusBadge status={t.status} className="shrink-0" />
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-border-main text-xs text-text-dim">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Calendar size={13} aria-hidden="true" />
                    {t.startDate ? new Date(t.startDate).toLocaleDateString() : 'Date not set'}
                  </span>
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Users size={13} aria-hidden="true" />
                    {teamCountsByTournament[t.id] || 0}{' '}
                    {(teamCountsByTournament[t.id] || 0) === 1 ? 'team' : 'teams'}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 font-medium text-text-secondary group-hover:text-brand transition-colors">
                  View <ArrowRight size={13} aria-hidden="true" />
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
