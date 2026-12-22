import { db, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import { useAuth } from '@/src/lib/hooks';
import {
  collection,
  query,
  where,
  getDocs,
  addDoc,
  deleteDoc,
  doc,
  onSnapshot,
  updateDoc,
  arrayUnion,
  writeBatch,
} from 'firebase/firestore';
import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Trophy, Users, Calendar, ArrowRight, Activity, Trash2, MapPin, AlertCircle, Globe, Lock } from 'lucide-react';
import { motion } from 'motion/react';
import Loading from '../components/Loading';
import StatusBadge from '../components/StatusBadge';

export default function Dashboard() {
  const { user, dbUser, loading: authLoading, isAdmin } = useAuth();
  const [tournaments, setTournaments] = useState<any[]>([]);
  const [teamCountsByTournament, setTeamCountsByTournament] = useState<Record<string, number>>({});
  const [invitations, setInvitations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [processingInviteId, setProcessingInviteId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTournamentName, setNewTournamentName] = useState('');
  const [newTournamentLocation, setNewTournamentLocation] = useState('');
  const [isCreating, setIsCreating] = useState(false);
  const navigate = useNavigate();

  // Fetch tournaments visible to user (admin sees all; others see organizer/member/scorer)
  useEffect(() => {
    if (authLoading || !user) return;
    fetchUserTournaments();
  }, [user, isAdmin, authLoading]);

  // Properly subscribe & unsubscribe to pending invitations
  useEffect(() => {
    if (!user?.email) {
      setInvitations([]);
      return;
    }
    const q = query(
      collection(db, 'invitations'),
      where('invitedEmail', '==', user.email),
      where('status', '==', 'pending')
    );
    const unsubscribe = onSnapshot(
      q,
      (s) => {
        setInvitations(s.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'invitations');
      }
    );
    return () => unsubscribe();
  }, [user?.email]);

  const handleAcceptInvite = async (invite: any) => {
    if (processingInviteId) return;
    setInviteError(null);

    if (!user?.uid || !user?.email) {
      setInviteError('Please sign in to accept this invitation.');
      return;
    }
    if (!user.emailVerified) {
      setInviteError('Please verify your email address before accepting this invitation.');
      return;
    }
    if (!invite?.id || !invite?.teamId || !invite?.tournamentId) {
      setInviteError('This invitation is missing team or tournament details. Please ask the organizer to send a new one.');
      return;
    }
    if (invite.status && invite.status !== 'pending') {
      setInviteError('This invitation is no longer pending.');
      return;
    }

    setProcessingInviteId(invite.id);
    try {
      const displayName = (user.displayName || user.email.split('@')[0] || 'Player').slice(0, 100);
      const rawPhoto = dbUser?.photoUrl || user.photoURL || null;
      const safePhotoUrl =
        typeof rawPhoto === 'string' &&
        rawPhoto.length > 0 &&
        rawPhoto.length <= 1000 &&
        !rawPhoto.trim().toLowerCase().startsWith('data:')
          ? rawPhoto
          : typeof user.photoURL === 'string' && user.photoURL.length <= 1000
            ? user.photoURL
            : null;

      const playerId = `inv_${invite.id}`;
      const batch = writeBatch(db);

      batch.set(doc(db, 'players', playerId), {
        name: displayName,
        email: user.email.toLowerCase(),
        userId: user.uid,
        teamId: invite.teamId,
        tournamentId: invite.tournamentId,
        invitationId: invite.id,
        role: 'batsman',
        photoUrl: safePhotoUrl,
        matchesPlayed: 0,
        totalRuns: 0,
        totalBallsFaced: 0,
        totalDismissals: 0,
        centuries: 0,
        halfCenturies: 0,
        highestScore: 0,
        totalWickets: 0,
        totalRunsConceded: 0,
        totalBallsBowled: 0,
        fiveWicketHauls: 0,
        bestBowlingFigures: '0/0',
        strikeRate: 0,
        economyRate: 0,
        battingAverage: 0,
        bowlingAverage: 0,
      });

      batch.update(doc(db, 'teams', invite.teamId), {
        players: arrayUnion({
          id: playerId,
          name: displayName,
          photoUrl: safePhotoUrl,
        }),
      });

      batch.update(doc(db, 'invitations', invite.id), {
        status: 'accepted',
      });

      batch.set(doc(db, 'tournaments', invite.tournamentId, 'inviteClaims', user.uid), {
        invitationId: invite.id,
        claimedAt: new Date().toISOString(),
      });

      batch.update(doc(db, 'tournaments', invite.tournamentId), {
        memberIds: arrayUnion(user.uid),
      });

      await batch.commit();
      await fetchUserTournaments();
    } catch (err: any) {
      handleFirestoreError(err, OperationType.WRITE, `invitations/${invite.id}`);
      const code = err?.code || '';
      if (code === 'permission-denied') {
        setInviteError(
          'Could not accept invitation. Make sure your email is verified, matches the invited email, and this invitation is still pending.'
        );
      } else if (code === 'already-exists') {
        setInviteError('This invitation has already been accepted.');
      } else {
        setInviteError('Could not accept invitation. Please try again.');
      }
    } finally {
      setProcessingInviteId(null);
    }
  };

  const handleDeclineInvite = async (inviteId: string) => {
    if (processingInviteId) return;
    setInviteError(null);
    setProcessingInviteId(inviteId);
    try {
      await updateDoc(doc(db, 'invitations', inviteId), { status: 'declined' });
    } catch (err: any) {
      handleFirestoreError(err, OperationType.WRITE, `invitations/${inviteId}`);
      if (err?.code === 'permission-denied') {
        setInviteError('Could not decline invitation. Make sure your email is verified and this invitation is still pending.');
      } else {
        setInviteError('Could not decline invitation. Please try again.');
      }
    } finally {
      setProcessingInviteId(null);
    }
  };

  const fetchUserTournaments = async () => {
    if (!user) return;
    setError(null);
    setLoading(true);
    try {
      let fetchedTournaments: any[] = [];
      if (isAdmin) {
        const querySnapshot = await getDocs(collection(db, 'tournaments'));
        fetchedTournaments = querySnapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      } else {
        const [orgSnap, memberSnap, scorerSnap] = await Promise.all([
          getDocs(query(collection(db, 'tournaments'), where('organizerId', '==', user.uid))),
          getDocs(query(collection(db, 'tournaments'), where('memberIds', 'array-contains', user.uid))),
          getDocs(query(collection(db, 'tournaments'), where('scorerIds', 'array-contains', user.uid))),
        ]);
        const byId = new Map<string, any>();
        [orgSnap, memberSnap, scorerSnap].forEach((snap) => {
          snap.docs.forEach((d) => {
            if (!byId.has(d.id)) {
              byId.set(d.id, { id: d.id, ...d.data() });
            }
          });
        });
        fetchedTournaments = Array.from(byId.values());
      }

      fetchedTournaments.sort((a: any, b: any) => {
        const dateA = a.startDate ? new Date(a.startDate).getTime() : 0;
        const dateB = b.startDate ? new Date(b.startDate).getTime() : 0;
        return dateB - dateA;
      });

      setTournaments(fetchedTournaments);

      if (fetchedTournaments.length > 0) {
        const countsEntries = await Promise.all(
          fetchedTournaments.map(async (t: any) => {
            try {
              const snap = await getDocs(
                query(collection(db, 'teams'), where('tournamentId', '==', t.id))
              );
              return [t.id, snap.size] as const;
            } catch {
              return [t.id, 0] as const;
            }
          })
        );
        const counts: Record<string, number> = {};
        countsEntries.forEach(([tId, count]) => {
          counts[tId] = count;
        });
        setTeamCountsByTournament(counts);
      } else {
        setTeamCountsByTournament({});
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'tournaments');
      setError('Could not load your tournaments. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setIsCreating(true);
    setError(null);
    const path = 'tournaments';
    try {
      const docRef = await addDoc(collection(db, path), {
        name: newTournamentName,
        location: newTournamentLocation,
        organizerId: user.uid,
        organizerName: user.displayName || user.email?.split('@')[0],
        startDate: new Date().toISOString(),
        status: 'upcoming',
        isPublic: false,
        memberIds: [user.uid],
        teams: [],
        matches: [],
      });
      setShowCreateModal(false);
      navigate(`/tournament/${docRef.id}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
      setError('Could not create tournament. Please try again.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteTournament = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this tournament? This cannot be undone.')) return;
    const path = `tournaments/${id}`;
    try {
      await deleteDoc(doc(db, 'tournaments', id));
      setTournaments((prev) => prev.filter((t) => t.id !== id));
      setTeamCountsByTournament((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
      setError('Could not delete tournament. Please try again.');
    }
  };

  const totalTeams = useMemo(
    () => Object.values(teamCountsByTournament).reduce((sum, count) => sum + count, 0),
    [teamCountsByTournament]
  );
  const upcomingCount = useMemo(
    () => tournaments.filter((t) => t.status === 'upcoming').length,
    [tournaments]
  );

  if (authLoading || loading) return <Loading label="Loading dashboard..." />;

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-6 pt-6 md:pt-8 pb-12 space-y-6 md:space-y-8">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-border-main">
        <div className="space-y-1">
          <h1 className="text-2xl md:text-[32px] font-bold tracking-tight text-text-primary">
            Dashboard
          </h1>
          <p className="text-sm text-text-dim">
            Manage your tournaments, teams, and invitations.
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="min-h-[44px] w-full sm:w-auto justify-center bg-brand hover:bg-brand-hover text-black px-5 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-colors"
          >
            <Plus size={18} aria-hidden="true" />
            Create tournament
          </button>
        )}
      </header>

      {error && (
        <div
          className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 flex items-center justify-between gap-3"
          role="alert"
        >
          <div className="flex items-center gap-2 text-sm">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={fetchUserTournaments}
            className="min-h-[44px] px-4 rounded-lg bg-bg-surface border border-border-main text-text-primary text-sm font-medium hover:bg-border-strong transition-colors"
          >
            Try again
          </button>
        </div>
      )}

      {/* Stats Summary */}
      <section aria-label="Summary" className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard icon={<Trophy size={16} aria-hidden="true" />} label="Tournaments" value={tournaments.length} />
        <StatCard icon={<Activity size={16} aria-hidden="true" />} label="Invitations" value={invitations.length} />
        <StatCard icon={<Users size={16} aria-hidden="true" />} label="Total teams" value={totalTeams} />
        <StatCard icon={<Calendar size={16} aria-hidden="true" />} label="Upcoming" value={upcomingCount} />
      </section>

      {(invitations.length > 0 || inviteError) && (
        <section className="space-y-4">
          <h2 className="text-lg md:text-xl font-semibold text-text-primary">Team invitations</h2>
          {inviteError && (
            <div
              className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 flex items-center justify-between gap-3"
              role="alert"
            >
              <div className="flex items-center gap-2 text-sm">
                <AlertCircle size={18} className="shrink-0" aria-hidden="true" />
                <span>{inviteError}</span>
              </div>
              <button
                type="button"
                onClick={() => setInviteError(null)}
                className="min-h-[36px] px-3 rounded-lg bg-bg-surface border border-border-main text-text-primary text-xs font-medium hover:bg-border-strong transition-colors shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {invitations.map((invite) => (
              <div
                key={invite.id}
                className="bg-bg-secondary border border-border-strong rounded-xl p-4 flex flex-col gap-4"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-brand-muted text-amber-300 border border-brand-border rounded-lg flex items-center justify-center shrink-0">
                    <Users size={18} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-text-primary">Team invitation</h3>
                    <p className="text-xs text-text-dim truncate">You were invited to join a team</p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={processingInviteId !== null}
                    onClick={() => handleAcceptInvite(invite)}
                    className="flex-1 min-h-[44px] bg-brand hover:bg-brand-hover disabled:opacity-60 disabled:cursor-not-allowed text-black rounded-lg text-sm font-semibold transition-colors"
                  >
                    {processingInviteId === invite.id ? 'Processing...' : 'Accept'}
                  </button>
                  <button
                    type="button"
                    disabled={processingInviteId !== null}
                    onClick={() => handleDeclineInvite(invite.id)}
                    className="flex-1 min-h-[44px] bg-bg-surface hover:bg-border-strong disabled:opacity-60 disabled:cursor-not-allowed border border-border-main text-text-primary rounded-lg text-sm font-medium transition-colors"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Tournament List */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg md:text-xl font-semibold text-text-primary">My tournaments</h2>
          <span className="text-xs text-text-dim tabular-nums">
            {tournaments.length} {tournaments.length === 1 ? 'tournament' : 'tournaments'}
          </span>
        </div>

        {tournaments.length === 0 ? (
          <div className="py-14 px-4 text-center bg-bg-secondary border border-dashed border-border-strong rounded-xl space-y-3">
            <Trophy size={36} className="mx-auto text-text-dim" aria-hidden="true" />
            <p className="text-sm text-text-secondary font-medium">No tournaments yet</p>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="min-h-[44px] px-4 rounded-lg text-sm font-semibold text-brand hover:text-brand-hover inline-flex items-center gap-1.5 mx-auto transition-colors"
              >
                Create your first tournament <ArrowRight size={15} aria-hidden="true" />
              </button>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-text-dim">Ask your organizer for an invite link</p>
                <Link
                  to="/tournaments"
                  className="min-h-[44px] px-4 rounded-lg text-sm font-semibold text-brand hover:text-brand-hover inline-flex items-center gap-1.5 mx-auto transition-colors"
                >
                  Browse tournaments <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {tournaments.map((t) => (
              <TournamentCard
                key={t.id}
                tournament={t}
                teamCount={teamCountsByTournament[t.id] ?? (t.teams?.length || 0)}
                canDelete={Boolean(isAdmin || t.organizerId === user?.uid)}
                onDelete={() => handleDeleteTournament(t.id)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Create Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-tournament-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15 }}
            className="bg-bg-secondary rounded-xl p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full max-w-md max-h-[90dvh] overflow-y-auto border border-border-strong shadow-2xl"
          >
            <h2 id="create-tournament-title" className="text-xl font-bold text-text-primary mb-5">
              New tournament
            </h2>
            <form onSubmit={handleCreateTournament} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="tournament-name" className="block text-xs font-medium text-text-secondary">
                  Tournament name
                </label>
                <input
                  id="tournament-name"
                  type="text"
                  value={newTournamentName}
                  onChange={(e) => setNewTournamentName(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 bg-bg-main border border-border-main rounded-lg text-base text-text-primary placeholder:text-text-dim focus:border-brand transition-colors"
                  placeholder="e.g. Summer Premier League"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="tournament-location" className="block text-xs font-medium text-text-secondary">
                  Location
                </label>
                <input
                  id="tournament-location"
                  type="text"
                  value={newTournamentLocation}
                  onChange={(e) => setNewTournamentLocation(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 bg-bg-main border border-border-main rounded-lg text-base text-text-primary placeholder:text-text-dim focus:border-brand transition-colors"
                  placeholder="e.g. London, UK"
                  required
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  disabled={isCreating}
                  className="flex-1 min-h-[44px] bg-bg-surface hover:bg-border-strong border border-border-main rounded-lg text-sm font-medium text-text-primary transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="flex-1 min-h-[44px] bg-brand hover:bg-brand-hover text-black rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                >
                  {isCreating ? 'Creating...' : 'Create'}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: number;
}) {
  return (
    <div className="bg-bg-secondary border border-border-main rounded-xl p-4 sm:p-5">
      <div className="flex items-center gap-2 text-text-dim mb-2">
        {icon}
        <span className="text-xs font-medium">{label}</span>
      </div>
      <div className="text-2xl sm:text-3xl font-bold text-text-primary tabular-nums">
        {value}
      </div>
    </div>
  );
}

function TournamentCard({
  tournament,
  teamCount,
  canDelete,
  onDelete,
}: {
  tournament: any;
  teamCount: number;
  canDelete: boolean;
  onDelete: () => void | Promise<void>;
}) {
  return (
    <div className="relative group bg-bg-secondary border border-border-main hover:border-border-strong rounded-xl p-4 flex flex-col gap-3 transition-colors">
      <Link to={`/tournament/${tournament.id}`} className="flex flex-col gap-3 flex-1 min-w-0">
        <div className="flex items-start justify-between gap-3">
          <div className={`flex items-center gap-3 min-w-0 ${canDelete ? 'pr-10' : ''}`}>
            <div className="w-11 h-11 rounded-lg bg-bg-surface border border-border-main flex items-center justify-center overflow-hidden shrink-0">
              {tournament.logoUrl ? (
                <img
                  src={tournament.logoUrl}
                  alt={tournament.name || 'Tournament logo'}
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
              <h3 className="text-base font-semibold text-text-primary truncate group-hover:text-brand transition-colors">
                {tournament.name}
              </h3>
              <div className="flex items-center gap-1.5 text-xs text-text-dim mt-0.5 truncate">
                <MapPin size={12} className="shrink-0" aria-hidden="true" />
                <span className="truncate">{tournament.location || 'Location not set'}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          <StatusBadge status={tournament.status} />
          {tournament.isPublic ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-bg-surface text-text-secondary border border-border-main">
              <Globe size={11} aria-hidden="true" />
              Public
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium bg-bg-surface text-text-secondary border border-border-main">
              <Lock size={11} aria-hidden="true" />
              Private
            </span>
          )}
        </div>

        <div className="mt-auto pt-3 border-t border-border-main flex items-center justify-between text-xs text-text-dim">
          <span className="inline-flex items-center gap-1.5 tabular-nums">
            <Users size={13} aria-hidden="true" />
            {teamCount} {teamCount === 1 ? 'team' : 'teams'}
          </span>
          <span className="inline-flex items-center gap-1 font-medium text-text-secondary group-hover:text-brand transition-colors">
            View <ArrowRight size={13} aria-hidden="true" />
          </span>
        </div>
      </Link>

      {canDelete && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDelete();
          }}
          aria-label={`Delete ${tournament.name}`}
          title={`Delete ${tournament.name}`}
          className="absolute top-3 right-3 w-10 h-10 inline-flex items-center justify-center rounded-lg text-text-dim hover:text-red-300 hover:bg-red-500/10 transition-colors"
        >
          <Trash2 size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
