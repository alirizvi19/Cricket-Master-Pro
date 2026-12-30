// src/pages/Scoring.tsx
import { db, handleFirestoreError, OperationType } from '@/src/lib/firebase';
import { useAuth } from '@/src/lib/hooks';
import { doc, getDoc, updateDoc, collection, addDoc, onSnapshot, query, orderBy, deleteDoc, where, getDocs, increment, runTransaction, setDoc, writeBatch, waitForPendingWrites } from 'firebase/firestore';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowLeftRight, RotateCcw, Settings, User, AlertTriangle, Check, X, ChevronDown, Users, Share2, Activity, Trophy, MessageCircle, RefreshCcw } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Combobox } from '@headlessui/react';
import Loading from '../components/Loading';
import { getMatchNumberMap } from '@/src/lib/matchOrder';
import { getMatchResultText, isMatchAwaitingFinalization } from '@/src/lib/matchResult';
import { countsAsBallFaced, isLegalBall, pluralize } from '@/src/lib/ballStats';
import { beginScoringSave, endScoringSave } from '@/src/lib/lazyWithRetry';
import { commitOfflineSafe, isOfflineOrUnavailableError } from '@/src/lib/offlineWrite';

const FINALIZED_MATCH_MESSAGE = 'This match is finalized. Balls can no longer be undone.';
const OFFLINE_FINALIZE_MESSAGE = 'Connect to the internet to finalize this match.';
const PENDING_FINALIZE_MESSAGE = 'Wait until all balls are synced, then finalize.';

function reportFirestoreError(err: unknown, operationType: OperationType, path: string | null) {
  try {
    handleFirestoreError(err, operationType, path);
  } catch {
    // handleFirestoreError throws after logging; swallow here so setActionError stays visible
    // and callers never leave unhandled promise rejections.
  }
}

function getMatchScoreKey(matchData: any): string {
  const scoreA = matchData?.score?.teamA || {};
  const scoreB = matchData?.score?.teamB || {};
  return `${matchData?.currentInnings || 1}:${scoreA.runs || 0}/${scoreA.wickets || 0}/${scoreA.overs || 0}|${scoreB.runs || 0}/${scoreB.wickets || 0}/${scoreB.overs || 0}`;
}

export default function Scoring() {
  const { id } = useParams();
  const { user, isAdmin, userRole } = useAuth();
  const navigate = useNavigate();
  const [match, setMatch] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [balls, setBalls] = useState<any[]>([]);
  const [tournament, setTournament] = useState<any>(null);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [canChangeTeams, setCanChangeTeams] = useState(false);
  const [pendingBall, setPendingBall] = useState<{ 
    runs: number, 
    extraType: string | null, 
    isWicket: boolean, 
    region?: string | null,
    wicketType?: string | null,
    fielderId?: string | null,
    fielderName?: string | null,
    outBatsmanId?: string | null,
    scorerNotes?: string | null,
    nextStrikerType?: 'incoming' | 'remaining' | null,
    physicalRunsOverride?: number
  } | null>(null);
  const [availableTeams, setAvailableTeams] = useState<any[]>([]);
  const [showTeamSelector, setShowTeamSelector] = useState<{ type: 'batting' | 'opponent' } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showBatsmanSelection, setShowBatsmanSelection] = useState<any | null>(null);
  const [showBowlerSelection, setShowBowlerSelection] = useState(false);
  const [showSpecialRuns, setShowSpecialRuns] = useState(false);
  const [showExtrasSelection, setShowExtrasSelection] = useState<{ type: 'wide' | 'bye' | 'lb' | 'nb', label: string } | null>(null);
  const [showNetSelection, setShowNetSelection] = useState(false);
  const [selectedNetRuns, setSelectedNetRuns] = useState<number | null>(null);
  const [selectedPlayerRuns, setSelectedPlayerRuns] = useState<number | null>(null);
  const [battingSquad, setBattingSquad] = useState<any[]>([]);
  const [bowlingSquad, setBowlingSquad] = useState<any[]>([]);
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);
  const [confirmEndEarly, setConfirmEndEarly] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'wickets' | 'boundaries'>('all');
  const [dropdownOpen, setDropdownOpen] = useState<'batting' | 'opponent' | null>(null);
  const [dropdownSearch, setDropdownSearch] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [selectedPotmId, setSelectedPotmId] = useState<string | null>(null);
  const [matchNumber, setMatchNumber] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const isSubmittingRef = useRef(false);
  const isCompletingRef = useRef(false);
  const latestMatchRef = useRef<any>(null);
  const latestBallsRef = useRef<any[]>([]);
  const [isOnline, setIsOnline] = useState<boolean>(
    () => (typeof navigator === 'undefined' ? true : navigator.onLine),
  );
  const [pendingBallsCount, setPendingBallsCount] = useState(0);
  const [matchHasPendingWrites, setMatchHasPendingWrites] = useState(false);
  const [showSyncingStatus, setShowSyncingStatus] = useState(false);
  const [showAllSynced, setShowAllSynced] = useState(false);
  const pendingBallsCountRef = useRef(0);
  const matchHasPendingWritesRef = useRef(false);
  const hasPendingRef = useRef(false);
  const wasOfflineOrSyncingPendingRef = useRef(false);
  const prevHasPendingRef = useRef(false);

  const hasPending = pendingBallsCount > 0 || matchHasPendingWrites;

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!isOnline || !hasPending) {
      setShowSyncingStatus(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setShowSyncingStatus(true);
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [isOnline, hasPending]);

  useEffect(() => {
    if (hasPending && (!isOnline || showSyncingStatus)) {
      wasOfflineOrSyncingPendingRef.current = true;
    }
    if (hasPending) {
      setShowAllSynced(false);
    } else if (
      prevHasPendingRef.current &&
      isOnline &&
      wasOfflineOrSyncingPendingRef.current
    ) {
      wasOfflineOrSyncingPendingRef.current = false;
      setShowAllSynced(true);
      const timer = window.setTimeout(() => {
        setShowAllSynced(false);
      }, 3000);
      prevHasPendingRef.current = hasPending;
      return () => window.clearTimeout(timer);
    }
    prevHasPendingRef.current = hasPending;
  }, [hasPending, isOnline, showSyncingStatus]);

  const syncStatus = useMemo<{ text: string; tone: 'offline' | 'syncing' | 'synced' } | null>(() => {
    if (!isOnline) {
      if (hasPending) {
        const label =
          pendingBallsCount > 0
            ? `${pluralize(pendingBallsCount, 'ball')} saved on this phone`
            : 'changes saved on this phone';
        return { text: `Offline – ${label}`, tone: 'offline' };
      }
      return { text: 'Offline – scoring still works', tone: 'offline' };
    }
    if (hasPending && showSyncingStatus) {
      const label =
        pendingBallsCount > 0
          ? pluralize(pendingBallsCount, 'ball')
          : 'changes';
      return { text: `Syncing ${label}…`, tone: 'syncing' };
    }
    if (showAllSynced) {
      return { text: 'All synced', tone: 'synced' };
    }
    return null;
  }, [isOnline, hasPending, pendingBallsCount, showSyncingStatus, showAllSynced]);

  const potmCandidates = useMemo(() => {
    if (!match || balls.length === 0) return [];
    
    const stats: Record<string, { id: string, name: string, points: number, runs: number, wickets: number }> = {};
    
    [...battingSquad, ...bowlingSquad].forEach(p => {
      stats[p.id] = { id: p.id, name: p.name, points: 0, runs: 0, wickets: 0 };
    });

    balls.forEach(ball => {
      if (ball.strikerId) {
        if (!stats[ball.strikerId]) stats[ball.strikerId] = { id: ball.strikerId, name: ball.strikerName || 'Unknown', points: 0, runs: 0, wickets: 0 };
        stats[ball.strikerId].runs += (ball.runs || 0);
        stats[ball.strikerId].points += Number(ball.runs || 0) * 1; 
      }
      if (ball.bowlerId) {
        if (!stats[ball.bowlerId]) stats[ball.bowlerId] = { id: ball.bowlerId, name: ball.bowlerName || 'Unknown', points: 0, runs: 0, wickets: 0 };
        if (ball.isWicket && ball.wicketType !== 'run out') {
           stats[ball.bowlerId].wickets += 1;
           stats[ball.bowlerId].points += 15; 
        }
      }
    });

    return Object.values(stats)
      .filter(c => c.points > 0 || c.runs > 0 || c.wickets > 0)
      .sort((a, b) => b.points - a.points);
  }, [balls, match, battingSquad, bowlingSquad]);

  useEffect(() => {
    if (showCompleteConfirm && potmCandidates.length > 0 && !selectedPotmId) {
      setSelectedPotmId(potmCandidates[0].id);
    }
  }, [showCompleteConfirm, potmCandidates, selectedPotmId]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(null);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  useEffect(() => {
    if (match) {
      fetchSquads();
    }
  }, [match?.id, match?.teamAId, match?.teamBId, match?.currentInnings]);

  const fetchSquads = async () => {
    if (!match) return;
    try {
      const battingId = match.currentBattingTeamId;
      const bowlingId = battingId === match.teamAId ? match.teamBId : match.teamAId;

      const [battingSnap, bowlingSnap] = await Promise.all([
        getDocs(query(collection(db, 'players'), where('teamId', '==', battingId))),
        getDocs(query(collection(db, 'players'), where('teamId', '==', bowlingId)))
      ]);

      setBattingSquad(battingSnap.docs.map(d => ({ id: d.id, ...d.data() })));
      setBowlingSquad(bowlingSnap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (err) {
      console.error("Error fetching squads:", err);
    }
  };

  useEffect(() => {
    if (match?.tournamentId) {
      const fetchTournamentMeta = async () => {
        try {
          const [teamsSnap, matchesSnap] = await Promise.all([
            getDocs(query(collection(db, 'teams'), where('tournamentId', '==', match.tournamentId))),
            getDocs(query(collection(db, 'matches'), where('tournamentId', '==', match.tournamentId))),
          ]);
          setAvailableTeams(teamsSnap.docs.map(d => ({ id: d.id, ...d.data() })));
          const numberMap = getMatchNumberMap(matchesSnap.docs.map(d => ({ id: d.id, ...d.data() })));
          setMatchNumber(id ? (numberMap.get(id) ?? null) : null);
        } catch (err) {
          console.error("Error fetching tournament teams:", err);
        }
      };
      fetchTournamentMeta();
    }
  }, [match?.tournamentId, id]);

  const updateTeamAssignment = async (teamId: string, teamName: string, type: 'batting' | 'opponent') => {
    const currentMatch = latestMatchRef.current ?? match;
    if (!currentMatch || !id) return;
    if (!canChangeTeams) {
      setActionError('Only the tournament organizer or admin can change match teams.');
      setShowTeamSelector(null);
      setShowSettings(false);
      return;
    }
    if (currentMatch.status === 'completed') {
      setActionError(FINALIZED_MATCH_MESSAGE);
      setShowTeamSelector(null);
      setShowSettings(false);
      return;
    }

    const isBattingType = type === 'batting';
    // If innings 1: teamA is batting, teamB is opponent.
    // If innings 2: teamB is batting, teamA is opponent.
    const targetKey = currentMatch.currentInnings === 1
      ? (isBattingType ? 'teamA' : 'teamB')
      : (isBattingType ? 'teamB' : 'teamA');

    const updateData: any = {
      [`${targetKey}Id`]: teamId,
      [`${targetKey}Name`]: teamName
    };

    // Explicitly update opponentTeamId and opponentTeamName as requested by user
    if (!isBattingType) {
      updateData.opponentTeamId = teamId;
      updateData.opponentTeamName = teamName;
    } else {
      updateData.battingTeamId = teamId;
      updateData.battingTeamName = teamName;
      updateData.currentBattingTeamId = teamId;
    }

    try {
      await commitOfflineSafe(
        updateDoc(doc(db, 'matches', id), updateData),
        (err) => {
          setActionError('Could not update team. Please try again.');
          reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
        }
      );
      setShowTeamSelector(null);
      setShowSettings(false);
    } catch (err) {
      setActionError('Could not update team. Please try again.');
      reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
    }
  };

  const nextInnings = async () => {
    const currentMatch = latestMatchRef.current ?? match;
    if (!currentMatch || !id || isSubmittingRef.current) return;
    if (currentMatch.status === 'completed') {
      setActionError(FINALIZED_MATCH_MESSAGE);
      setShowSettings(false);
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setActionError(null);
    try {
      setBattingSquad([]);
      setBowlingSquad([]);
      const nextBattingTeamId =
        currentMatch.currentBattingTeamId === currentMatch.teamAId ? currentMatch.teamBId : currentMatch.teamAId;
      const nextBattingTeamName =
        nextBattingTeamId === currentMatch.teamAId ? currentMatch.teamAName : currentMatch.teamBName;
      const nextOpponentTeamId =
        nextBattingTeamId === currentMatch.teamAId ? currentMatch.teamBId : currentMatch.teamAId;
      const nextOpponentTeamName =
        nextOpponentTeamId === currentMatch.teamAId ? currentMatch.teamAName : currentMatch.teamBName;
      await commitOfflineSafe(
        updateDoc(doc(db, 'matches', id), {
          currentInnings: 2,
          status: 'live',
          isFreeHit: false,
          currentBattingTeamId: nextBattingTeamId,
          battingTeamId: nextBattingTeamId,
          battingTeamName: nextBattingTeamName || null,
          opponentTeamId: nextOpponentTeamId,
          opponentTeamName: nextOpponentTeamName || null,
          // Reset players for new innings
          strikerId: null,
          strikerName: null,
          strikerRole: null,
          strikerPhotoUrl: null,
          nonStrikerId: null,
          nonStrikerName: null,
          nonStrikerRole: null,
          nonStrikerPhotoUrl: null,
          bowlerId: null,
          bowlerName: null,
          bowlerRole: null,
          bowlerPhotoUrl: null,
          strikerRuns: 0,
          strikerBalls: 0,
          nonStrikerRuns: 0,
          nonStrikerBalls: 0
        }),
        (err) => {
          setActionError('Could not start the 2nd innings. Please try again.');
          reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
        }
      );
      setShowSettings(false);
      setShowBatsmanSelection({ type: 'striker' });
    } catch (err) {
      setActionError('Could not start the 2nd innings. Please try again.');
      reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const completeMatch = async () => {
    const currentMatch = latestMatchRef.current ?? match;
    if (!currentMatch || !id || isCompletingRef.current) return;
    if (currentMatch.status === 'completed') {
      setActionError(FINALIZED_MATCH_MESSAGE);
      setShowCompleteConfirm(false);
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setActionError(OFFLINE_FINALIZE_MESSAGE);
      setShowCompleteConfirm(false);
      return;
    }
    if (hasPendingRef.current) {
      setActionError(PENDING_FINALIZE_MESSAGE);
      setShowCompleteConfirm(false);
      return;
    }
    isCompletingRef.current = true;
    beginScoringSave();
    setActionError(null);
    setLoading(true);
    try {
      const syncedInTime = await new Promise<boolean>((resolve) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }, 10000);
        waitForPendingWrites(db)
          .then(() => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              resolve(true);
            }
          })
          .catch(() => {
            if (!settled) {
              settled = true;
              window.clearTimeout(timer);
              resolve(false);
            }
          });
      });

      if (!syncedInTime) {
        setActionError(PENDING_FINALIZE_MESSAGE);
        return;
      }

      const matchRef = doc(db, 'matches', id);
      const selectedPotmName = selectedPotmId
        ? potmCandidates.find(c => c.id === selectedPotmId)?.name || null
        : null;

      let commitResult:
        | { status: 'already_completed' }
        | { status: 'completed'; winnerId: string | null; latestMatch: any }
        | null = null;

      // Firestore Web SDK cannot execute collection queries inside runTransaction, so read balls
      // right before the transaction and verify inside the transaction that the score signature
      // has not changed (retrying if a ball was recorded or undone concurrently).
      for (let attempt = 0; attempt < 3; attempt++) {
        const [matchSnapBefore, ballsSnap] = await Promise.all([
          getDoc(matchRef),
          getDocs(query(collection(db, 'matches', id, 'balls'), orderBy('timestamp', 'asc')))
        ]);

        if (!matchSnapBefore.exists()) {
          throw new Error('Match not found');
        }
        if (matchSnapBefore.data().status === 'completed') {
          commitResult = { status: 'already_completed' };
          break;
        }

        const scoreKeyBefore = getMatchScoreKey(matchSnapBefore.data());
        const allBalls = ballsSnap.docs.map(d => d.data());

        const stats: Record<string, {
          runs: number;
          ballsFaced: number;
          isOut: boolean;
          wickets: number;
          runsConceded: number;
          ballsBowled: number;
        }> = {};

        allBalls.forEach(ball => {
          if (ball.strikerId) {
            if (!stats[ball.strikerId]) stats[ball.strikerId] = { runs: 0, ballsFaced: 0, isOut: false, wickets: 0, runsConceded: 0, ballsBowled: 0 };
            stats[ball.strikerId].runs += (ball.runs || 0);
            if (countsAsBallFaced(ball)) stats[ball.strikerId].ballsFaced++;
          }
          if (ball.isWicket) {
            const actualOutId = ball.outBatsmanId || ball.strikerId;
            if (actualOutId) {
              if (!stats[actualOutId]) stats[actualOutId] = { runs: 0, ballsFaced: 0, isOut: false, wickets: 0, runsConceded: 0, ballsBowled: 0 };
              stats[actualOutId].isOut = true;
            }
          }
          if (ball.bowlerId) {
            if (!stats[ball.bowlerId]) stats[ball.bowlerId] = { runs: 0, ballsFaced: 0, isOut: false, wickets: 0, runsConceded: 0, ballsBowled: 0 };
            if (isLegalBall(ball)) stats[ball.bowlerId].ballsBowled++;
            if (ball.extraType !== 'bye' && ball.extraType !== 'b' && ball.extraType !== 'lb' && ball.extraType !== 'legbye') stats[ball.bowlerId].runsConceded += (ball.runs || 0) + (ball.extra || 0);
            if (ball.isWicket && ball.wicketType !== 'run out') stats[ball.bowlerId].wickets++;
          }
        });

        const playerIds = Object.keys(stats);

        const txResult = await runTransaction(db, async (transaction) => {
          const latestMatchSnap = await transaction.get(matchRef);
          if (!latestMatchSnap.exists()) {
            throw new Error('Match not found');
          }
          const latestMatch = latestMatchSnap.data();
          if (latestMatch.status === 'completed') {
            return { status: 'already_completed' as const };
          }
          if (getMatchScoreKey(latestMatch) !== scoreKeyBefore) {
            return { status: 'score_changed' as const };
          }

          // All transaction reads must happen before any writes
          const playerRefs = playerIds.map(pid => doc(db, 'players', pid));
          const playerSnaps = await Promise.all(playerRefs.map(ref => transaction.get(ref)));

          const userStatsMap = new Map<string, {
            runs: number;
            ballsFaced: number;
            isOut: boolean;
            wickets: number;
            runsConceded: number;
            ballsBowled: number;
            matchesToAdd: number;
            highestScore: number;
            centuries: number;
            halfCenturies: number;
            fiveWicketHauls: number;
            bestWickets: number;
            bestRunsConceded: number;
          }>();

          const playerUpdates: Array<{ ref: ReturnType<typeof doc>; data: Record<string, any> }> = [];

          playerSnaps.forEach((pSnap, idx) => {
            if (!pSnap.exists()) return;
            const pid = playerIds[idx];
            const d = pSnap.data();
            const s = stats[pid];

            const newMatches = (d.matchesPlayed || 0) + 1;
            const newRuns = (d.totalRuns || 0) + s.runs;
            const newBallsFaced = (d.totalBallsFaced || 0) + s.ballsFaced;
            const newDismissals = (d.totalDismissals || 0) + (s.isOut ? 1 : 0);
            const newWickets = (d.totalWickets || 0) + s.wickets;
            const newRunsConceded = (d.totalRunsConceded || 0) + s.runsConceded;
            const newBallsBowled = (d.totalBallsBowled || 0) + s.ballsBowled;

            const update: Record<string, any> = {
              matchesPlayed: newMatches,
              totalRuns: newRuns,
              totalBallsFaced: newBallsFaced,
              totalDismissals: newDismissals,
              totalWickets: newWickets,
              totalRunsConceded: newRunsConceded,
              totalBallsBowled: newBallsBowled,
              highestScore: Math.max(d.highestScore || 0, s.runs),
              centuries: (d.centuries || 0) + (s.runs >= 100 ? 1 : 0),
              halfCenturies: (d.halfCenturies || 0) + (s.runs >= 50 && s.runs < 100 ? 1 : 0),
              fiveWicketHauls: (d.fiveWicketHauls || 0) + (s.wickets >= 5 ? 1 : 0),
              lastFinalizedMatchId: id
            };

            const currentBestStr = d.bestBowlingFigures || "0/999";
            const [cBw, cBr] = currentBestStr.includes('/') ? currentBestStr.split('/').map(Number) : [0, 999];
            if (s.wickets > cBw || (s.wickets === cBw && s.runsConceded < cBr)) {
              update.bestBowlingFigures = `${s.wickets}/${s.runsConceded}`;
            }

            if (newBallsFaced > 0) update.strikeRate = Number(((newRuns / newBallsFaced) * 100).toFixed(2));
            if (newDismissals > 0) update.battingAverage = Number((newRuns / newDismissals).toFixed(2));
            else if (newDismissals === 0 && newRuns > 0) update.battingAverage = newRuns;

            if (newBallsBowled > 0) {
              update.economyRate = Number(((newRunsConceded / newBallsBowled) * 6).toFixed(2));
              if (newWickets > 0) update.bowlingAverage = Number((newRunsConceded / newWickets).toFixed(2));
            }

            playerUpdates.push({ ref: playerRefs[idx], data: update });

            if (d.userId) {
              const prev = userStatsMap.get(d.userId);
              if (!prev) {
                userStatsMap.set(d.userId, {
                  runs: s.runs,
                  ballsFaced: s.ballsFaced,
                  isOut: s.isOut,
                  wickets: s.wickets,
                  runsConceded: s.runsConceded,
                  ballsBowled: s.ballsBowled,
                  matchesToAdd: 1,
                  highestScore: s.runs,
                  centuries: s.runs >= 100 ? 1 : 0,
                  halfCenturies: s.runs >= 50 && s.runs < 100 ? 1 : 0,
                  fiveWicketHauls: s.wickets >= 5 ? 1 : 0,
                  bestWickets: s.wickets,
                  bestRunsConceded: s.runsConceded,
                });
              } else {
                const isBetterBest =
                  s.wickets > prev.bestWickets ||
                  (s.wickets === prev.bestWickets && s.runsConceded < prev.bestRunsConceded);
                userStatsMap.set(d.userId, {
                  runs: prev.runs + s.runs,
                  ballsFaced: prev.ballsFaced + s.ballsFaced,
                  isOut: prev.isOut || s.isOut,
                  wickets: prev.wickets + s.wickets,
                  runsConceded: prev.runsConceded + s.runsConceded,
                  ballsBowled: prev.ballsBowled + s.ballsBowled,
                  matchesToAdd: prev.matchesToAdd + 1,
                  highestScore: Math.max(prev.highestScore, s.runs),
                  centuries: prev.centuries + (s.runs >= 100 ? 1 : 0),
                  halfCenturies: prev.halfCenturies + (s.runs >= 50 && s.runs < 100 ? 1 : 0),
                  fiveWicketHauls: prev.fiveWicketHauls + (s.wickets >= 5 ? 1 : 0),
                  bestWickets: isBetterBest ? s.wickets : prev.bestWickets,
                  bestRunsConceded: isBetterBest ? s.runsConceded : prev.bestRunsConceded,
                });
              }
            }
          });

          const userIds = Array.from(userStatsMap.keys());
          const userRefs = userIds.map(uid => doc(db, 'users', uid));
          const userSnaps = await Promise.all(userRefs.map(ref => transaction.get(ref)));

          // Apply all writes atomically
          playerUpdates.forEach(({ ref, data }) => {
            transaction.update(ref, data);
          });

          userSnaps.forEach((uSnap, idx) => {
            const uid = userIds[idx];
            const us = userStatsMap.get(uid)!;
            const uRef = userRefs[idx];

            if (uSnap.exists()) {
              const ud = uSnap.data();
              const uMatches = (ud.matchesPlayed || 0) + us.matchesToAdd;
              const uRuns = (ud.totalRuns || 0) + us.runs;
              const uBallsFaced = (ud.totalBallsFaced || 0) + us.ballsFaced;
              const uDismissals = (ud.totalDismissals || 0) + (us.isOut ? 1 : 0);
              const uWickets = (ud.totalWickets || 0) + us.wickets;
              const uRunsConceded = (ud.totalRunsConceded || 0) + us.runsConceded;
              const uBallsBowled = (ud.totalBallsBowled || 0) + us.ballsBowled;

              const uUpdate: Record<string, any> = {
                matchesPlayed: uMatches,
                totalRuns: uRuns,
                totalBallsFaced: uBallsFaced,
                totalDismissals: uDismissals,
                totalWickets: uWickets,
                totalRunsConceded: uRunsConceded,
                totalBallsBowled: uBallsBowled,
                highestScore: Math.max(ud.highestScore || 0, us.highestScore),
                centuries: (ud.centuries || 0) + us.centuries,
                halfCenturies: (ud.halfCenturies || 0) + us.halfCenturies,
                fiveWicketHauls: (ud.fiveWicketHauls || 0) + us.fiveWicketHauls,
                lastFinalizedMatchId: id
              };

              const cBestStr = ud.bestBowlingFigures || "0/999";
              const [cuBw, cuBr] = cBestStr.includes('/') ? cBestStr.split('/').map(Number) : [0, 999];
              if (us.bestWickets > cuBw || (us.bestWickets === cuBw && us.bestRunsConceded < cuBr)) {
                uUpdate.bestBowlingFigures = `${us.bestWickets}/${us.bestRunsConceded}`;
              }

              if (uBallsFaced > 0) uUpdate.strikeRate = Number(((uRuns / uBallsFaced) * 100).toFixed(2));
              if (uDismissals > 0) uUpdate.battingAverage = Number((uRuns / uDismissals).toFixed(2));
              else if (uDismissals === 0 && uRuns > 0) uUpdate.battingAverage = uRuns;

              if (uBallsBowled > 0) {
                uUpdate.economyRate = Number(((uRunsConceded / uBallsBowled) * 6).toFixed(2));
                if (uWickets > 0) uUpdate.bowlingAverage = Number((uRunsConceded / uWickets).toFixed(2));
              }

              transaction.update(uRef, uUpdate);
            }
          });

          let winnerId: string | null = null;
          if (latestMatch.score) {
            const scoreA = latestMatch.score['teamA']?.runs || 0;
            const scoreB = latestMatch.score['teamB']?.runs || 0;
            if (scoreA > scoreB) winnerId = latestMatch.teamAId;
            else if (scoreB > scoreA) winnerId = latestMatch.teamBId;
            else winnerId = 'tie';
          }

          transaction.update(matchRef, {
            status: 'completed',
            winnerId,
            potmId: selectedPotmId,
            potmName: selectedPotmName
          });

          return { status: 'completed' as const, winnerId, latestMatch };
        });

        if (txResult.status === 'score_changed') {
          continue;
        }
        commitResult = txResult;
        break;
      }

      if (!commitResult) {
        setActionError('The score changed while finalizing. Please try again.');
        return;
      }

      if (commitResult.status === 'already_completed') {
        setActionError(FINALIZED_MATCH_MESSAGE);
        return;
      }

      const { winnerId, latestMatch } = commitResult;

      // Trigger AI Summary Generation
      fetch("/api/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchData: {
          teamA: latestMatch.teamAName,
          teamB: latestMatch.teamBName,
          scoreA: latestMatch.score?.['teamA'],
          scoreB: latestMatch.score?.['teamB'],
          winner: winnerId === latestMatch.teamAId ? latestMatch.teamAName : winnerId === latestMatch.teamBId ? latestMatch.teamBName : 'Tie'
        } })
      }).then(res => res.json()).then(async (data) => {
        if (data.summary) {
          try {
            const matchDocRef = doc(db, 'matches', id);
            await runTransaction(db, async (transaction) => {
              const matchDoc = await transaction.get(matchDocRef);
              if (matchDoc.exists()) {
                transaction.update(matchDocRef, { aiSummary: data.summary });
              }
            });
          } catch (ignoreErr) {}
        }
      }).catch(err => console.error(err));

      navigate(`/tournament/${latestMatch.tournamentId}`);
    } catch (err) {
      console.error(err);
      if (isOfflineOrUnavailableError(err)) {
        setActionError(OFFLINE_FINALIZE_MESSAGE);
      } else {
        setActionError('Could not finalize the match. Please try again.');
      }
      reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
    } finally {
      endScoringSave();
      isCompletingRef.current = false;
      setLoading(false);
      setShowCompleteConfirm(false);
    }
  };

  useEffect(() => {
    if (!id) return;
    
    const unsubscribeMatch = onSnapshot(doc(db, 'matches', id), { includeMetadataChanges: true }, (docSnap) => {
      const matchPending = docSnap.metadata.hasPendingWrites;
      matchHasPendingWritesRef.current = matchPending;
      hasPendingRef.current = matchPending || pendingBallsCountRef.current > 0;
      setMatchHasPendingWrites(matchPending);
      if (docSnap.exists()) {
        const nextMatch = { id: docSnap.id, ...docSnap.data() };
        latestMatchRef.current = nextMatch;
        setMatch(nextMatch);
      }
      setLoading(false);
    }, (error) => {
      setActionError('Could not load live match updates.');
      reportFirestoreError(error, OperationType.GET, `matches/${id}`);
    });

    const ballsQuery = query(
      collection(db, 'matches', id, 'balls'),
      orderBy('timestamp', 'desc')
    );

    const unsubscribeBalls = onSnapshot(ballsQuery, { includeMetadataChanges: true }, (snap) => {
      const nextBalls = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      const pendingCount = snap.docs.reduce(
        (count, d) => count + (d.metadata.hasPendingWrites ? 1 : 0),
        0,
      );
      pendingBallsCountRef.current = pendingCount;
      hasPendingRef.current = pendingCount > 0 || matchHasPendingWritesRef.current;
      setPendingBallsCount(pendingCount);
      latestBallsRef.current = nextBalls;
      setBalls(nextBalls);
    }, (err) => {
      setActionError('Could not load live ball history.');
      reportFirestoreError(err, OperationType.LIST, `matches/${id}/balls`);
    });

    return () => {
      unsubscribeMatch();
      unsubscribeBalls();
    };
  }, [id]);

  useEffect(() => {
    if (!match?.tournamentId || !user) {
      setIsAuthorized(false);
      setCanChangeTeams(false);
      return;
    }

    const unsubscribeTournament = onSnapshot(
      doc(db, 'tournaments', match.tournamentId),
      (tSnap) => {
        if (tSnap.exists()) {
          const tData = tSnap.data();
          setTournament(tData);
          const isLegacyOfficial =
            isAdmin ||
            userRole === 'scorer' ||
            user.uid === tData.organizerId ||
            Boolean(Array.isArray(tData.scorers) && tData.scorers.includes(user.uid));
          const isPerTournamentScorer = Boolean(
            Array.isArray(tData.scorerIds) && tData.scorerIds.includes(user.uid)
          );
          setIsAuthorized(isLegacyOfficial || isPerTournamentScorer);
          setCanChangeTeams(isLegacyOfficial);
        } else {
          setIsAuthorized(false);
          setCanChangeTeams(false);
        }
      },
      (err) => {
        console.error("Error checking authorization:", err);
      }
    );

    return () => unsubscribeTournament();
  }, [match?.tournamentId, user, isAdmin, userRole]);

  const recordBall = async (
    runs: number, 
    extraType: string | null = null, 
    isWicket: boolean = false, 
    region: string | null = null,
    wicketType: string | null = null,
    fielderId: string | null = null,
    fielderName: string | null = null,
    outBatsmanId: string | null = null,
    scorerNotes: string | null = null,
    nextStrikerType: 'incoming' | 'remaining' | null = null,
    physicalRunsOverride: number | null = null
  ) => {
    const currentMatch = latestMatchRef.current ?? match;
    if (!currentMatch || isSubmittingRef.current) return;

    // Block new balls once the match is completed or awaiting finalization
    const isAlreadyAwaitingFinalization = isMatchAwaitingFinalization(
      currentMatch,
      availableTeams,
      tournament?.oversPerMatch,
      currentMatch.currentInnings === 2 && battingSquad.length > 0 ? battingSquad.length : undefined,
    );
    if (currentMatch.status === 'completed') {
      setActionError(FINALIZED_MATCH_MESSAGE);
      return;
    }
    if (isAlreadyAwaitingFinalization) {
      setActionError('This match is finished. Undo the last ball to continue scoring, or press Finalize match.');
      return;
    }

    // Require active batters and bowler before recording a delivery
    if (!match.strikerId) {
      setShowBatsmanSelection({ type: 'striker' });
      return;
    }
    if (!match.nonStrikerId) {
      setShowBatsmanSelection({ type: 'non-striker' });
      return;
    }
    if (!match.bowlerId) {
      setShowBowlerSelection(true);
      return;
    }

    // Prevent the same bowler from bowling two consecutive overs
    const activeTeamKey = match.currentBattingTeamId === match.teamAId ? 'teamA' : 'teamB';
    const activeOvers = match.score?.[activeTeamKey]?.overs || 0;
    const latestInningsBall = balls.find(b => b.innings === match.currentInnings);
    const latestWasLegal =
      !!latestInningsBall &&
      latestInningsBall.extraType !== 'wide' &&
      latestInningsBall.extraType !== 'nb';
    const overJustFinished =
      activeOvers > 0 && Math.round((activeOvers % 1) * 10) === 0 && latestWasLegal;
    if (overJustFinished && bowlingSquad.length > 1 && latestInningsBall?.bowlerId === match.bowlerId) {
      setShowBowlerSelection(true);
      setActionError('Over finished. Please pick a different bowler for the next over.');
      return;
    }

    // On a free hit, only run out is allowed
    if (isWicket && match.isFreeHit && wicketType && wicketType !== 'run out') {
      setActionError('On a free hit, only run out counts as a wicket.');
      return;
    }

    isSubmittingRef.current = true;
    beginScoringSave();
    setIsSubmitting(true);
    setActionError(null);

    const isTeamABatting = match.currentBattingTeamId === match.teamAId;
    const battingTeamKey = isTeamABatting ? 'teamA' : 'teamB';
    const opponentTeamKey = isTeamABatting ? 'teamB' : 'teamA';
    const currentScore = match.score[battingTeamKey];

    let extraRuns = 0;
    let batterRuns = runs;
    let ballIncrement = 0.1;
    let nextIsFreeHit = false;

    if (extraType === 'wide') {
      extraRuns = 1 + runs;
      batterRuns = 0;
      ballIncrement = 0;
    } else if (extraType === 'nb') {
      extraRuns = 1;
      batterRuns = runs;
      ballIncrement = 0;
      nextIsFreeHit = true;
    } else if (extraType === 'lb' || extraType === 'bye') {
      extraRuns = runs;
      batterRuns = 0;
      ballIncrement = 0.1;
    }

    // New no-balls count as balls faced by the striker, but never as legal balls in the over/for the bowler
    const ballFacedIncrement = countsAsBallFaced({ extraType, nbCountsAsFaced: true }) ? 1 : 0;

    const newRuns = currentScore.runs + batterRuns + extraRuns;
    const newWickets = currentScore.wickets + (isWicket ? 1 : 0);
    
    // Determine the max allowed overs and wickets
    const tournamentMaxOvers = match.maxOvers || tournament?.oversPerMatch || 20;
    
    // If we have squads, use squad length. Otherwise default to 11.
    const battingTeamDoc = availableTeams.find(t => t.id === match.currentBattingTeamId);
    const playersCount = battingSquad.length > 0 ? battingSquad.length : (battingTeamDoc?.players?.length || 11);
    
    // In cricket, you are all out when you lose (players - 1) wickets, unless it's a special rule.
    // However, if the user explicitly wants everyone out (like in some variants), we check if they are actually all gone.
    // We'll use (players - 1) as the default for matches with > 1 player.
    const maxWickets = playersCount > 1 ? playersCount - 1 : 1;
    const isAllOut = newWickets >= maxWickets;
    
    let finalOvers = currentScore.overs;
    let overEnded = false;
    if (ballIncrement > 0) {
      const newOvers = parseFloat((currentScore.overs + ballIncrement).toFixed(1));
      if (Math.round((newOvers * 10) % 10) === 6) {
        finalOvers = Math.floor(newOvers) + 1;
        overEnded = true;
      } else {
        finalOvers = newOvers;
      }
    }

    const target = match.currentInnings === 2 ? (match.score[opponentTeamKey].runs + 1) : null;
    const isTargetReached = target !== null && (currentScore.runs + batterRuns + extraRuns) >= target;

    const isInningsEnded = isAllOut || finalOvers >= tournamentMaxOvers || isTargetReached;

    let finalStatus = 'live';
    let winnerId = null;

    if (isTargetReached || (isInningsEnded && match.currentInnings === 2)) {
      // Keep status 'live' until the scorer confirms Finalize match so standings and NRR do not update early
      finalStatus = 'live';
      winnerId = null;
    } else if (isInningsEnded) {
      finalStatus = 'innings_completed';
    }

    // Determine if strikers should swap
    // Use the original 'runs' argument to determine if they crossed
    let swapBasisRuns = physicalRunsOverride !== null ? physicalRunsOverride : runs;
    let shouldSwap = swapBasisRuns % 2 !== 0;
    
    // Over end swap
    if (overEnded && !isInningsEnded) {
      shouldSwap = !shouldSwap;
    }

    if (isWicket && nextStrikerType) {
      const strikerOut = outBatsmanId === match.strikerId || !outBatsmanId;
      if (nextStrikerType === 'incoming') {
        shouldSwap = strikerOut ? false : true;
      } else if (nextStrikerType === 'remaining') {
        shouldSwap = strikerOut ? true : false;
      }
    }

    try {
      const updateData: any = {
        [`score.${battingTeamKey}.runs`]: increment(batterRuns + extraRuns),
        [`score.${battingTeamKey}.wickets`]: increment(isWicket ? 1 : 0),
        [`score.${battingTeamKey}.overs`]: finalOvers,
        status: finalStatus,
        winnerId: winnerId,
        isFreeHit: nextIsFreeHit || (!!match.isFreeHit && ballIncrement === 0),
      };

      if (isWicket) {
        const strikerOut = outBatsmanId === match.strikerId || !outBatsmanId;
        
        const remainingBatsmanId = strikerOut ? match.nonStrikerId : match.strikerId;
        const remainingBatsmanName = strikerOut ? match.nonStrikerName : match.strikerName;
        const remainingBatsmanRole = strikerOut ? match.nonStrikerRole : match.strikerRole;
        const remainingBatsmanPhotoUrl = strikerOut ? match.nonStrikerPhotoUrl : match.strikerPhotoUrl;
        
        const remainingRuns = strikerOut ? (match.nonStrikerRuns || 0) : ((match.strikerRuns || 0) + batterRuns);
        const remainingBalls = strikerOut ? (match.nonStrikerBalls || 0) : ((match.strikerBalls || 0) + ballFacedIncrement);

        if (shouldSwap && !isInningsEnded && !isAllOut && !isTargetReached) {
          if (strikerOut) {
             updateData.strikerId = remainingBatsmanId;
             updateData.strikerName = remainingBatsmanName;
             updateData.strikerRole = remainingBatsmanRole;
             updateData.strikerPhotoUrl = remainingBatsmanPhotoUrl;
             updateData.strikerRuns = remainingRuns;
             updateData.strikerBalls = remainingBalls;

             updateData.nonStrikerId = null;
             updateData.nonStrikerName = null;
             updateData.nonStrikerRole = null;
             updateData.nonStrikerPhotoUrl = null;
             updateData.nonStrikerRuns = 0;
             updateData.nonStrikerBalls = 0;
             
             setShowBatsmanSelection({ type: 'non-striker' });
          } else {
             updateData.nonStrikerId = remainingBatsmanId;
             updateData.nonStrikerName = remainingBatsmanName;
             updateData.nonStrikerRole = remainingBatsmanRole;
             updateData.nonStrikerPhotoUrl = remainingBatsmanPhotoUrl;
             updateData.nonStrikerRuns = remainingRuns;
             updateData.nonStrikerBalls = remainingBalls;

             updateData.strikerId = null;
             updateData.strikerName = null;
             updateData.strikerRole = null;
             updateData.strikerPhotoUrl = null;
             updateData.strikerRuns = 0;
             updateData.strikerBalls = 0;

             setShowBatsmanSelection({ type: 'striker' });
          }
        } else {
          if (strikerOut) {
            if (!isInningsEnded) {
              updateData.strikerId = null;
              updateData.strikerName = null;
              updateData.strikerRole = null;
              updateData.strikerPhotoUrl = null;
              updateData.strikerRuns = 0;
              updateData.strikerBalls = 0;
              setShowBatsmanSelection({ type: 'striker' });
            } else {
              updateData.strikerRuns = (match.strikerRuns || 0) + batterRuns;
              updateData.strikerBalls = (match.strikerBalls || 0) + ballFacedIncrement;
            }
          } else {
            updateData.strikerRuns = remainingRuns;
            updateData.strikerBalls = remainingBalls;
            if (!isInningsEnded) {
              updateData.nonStrikerId = null;
              updateData.nonStrikerName = null;
              updateData.nonStrikerRole = null;
              updateData.nonStrikerPhotoUrl = null;
              updateData.nonStrikerRuns = 0;
              updateData.nonStrikerBalls = 0;
              setShowBatsmanSelection({ type: 'non-striker' });
            }
          }
        }
      }

      if (overEnded && !isWicket && !isInningsEnded) {
        // Pop up bowler selection
        setShowBowlerSelection(true);
      }

      if (!isWicket) {
        if (shouldSwap && !isInningsEnded) {
          updateData.strikerId = match.nonStrikerId || null;
          updateData.strikerName = match.nonStrikerName || null;
          updateData.strikerRole = match.nonStrikerRole || null;
          updateData.strikerPhotoUrl = match.nonStrikerPhotoUrl || null;
          updateData.strikerRuns = match.nonStrikerRuns || 0;
          updateData.strikerBalls = match.nonStrikerBalls || 0;
          
          updateData.nonStrikerId = match.strikerId || null;
          updateData.nonStrikerName = match.strikerName || null;
          updateData.nonStrikerRole = match.strikerRole || null;
          updateData.nonStrikerPhotoUrl = match.strikerPhotoUrl || null;
          updateData.nonStrikerRuns = (match.strikerRuns || 0) + batterRuns;
          updateData.nonStrikerBalls = (match.strikerBalls || 0) + ballFacedIncrement;
        } else {
          // No swap and not out: just increment current striker's stats
          updateData.strikerRuns = increment(batterRuns);
          updateData.strikerBalls = increment(ballFacedIncrement);
        }
      }

      const getLocalFallback = () => {
        const striker = match.strikerName || "Unknown";
        const bowler = match.bowlerName || "Unknown";
        if (isWicket) {
          const wickets = [
            `OUT! Brilliant delivery by ${bowler}! ${striker} is dismissed! What a crucial breakthrough!`,
            `Gone! ${bowler} strikes again, sending ${striker} back to the pavilion! Magnificent bowling!`,
            `WICKET! ${striker} mistimes the shot completely and the fielders make no mistake!`,
            `OUT! Superb line and length from ${bowler} pays off. ${striker} has to walk back.`
          ];
          return wickets[Math.floor(Math.random() * wickets.length)];
        }
        if (extraType === "wide") {
          return `Wide ball! ${bowler} sprays it down the leg side, giving away an extra run.`;
        }
        if (extraType === "nb") {
          return `No ball! ${bowler} oversteps the line. Free hit opportunity coming up for ${striker}!`;
        }
        if (extraType === "b" || extraType === "bye") {
          return `Bye taken! The delivery beats both ${striker} and the wicketkeeper for a quick run.`;
        }
        if (extraType === "lb" || extraType === "legbye") {
          return `Leg bye! The ball deflects off the pads as they scramble through for a run.`;
        }
        if (runs === 0) {
          return `Solid defense by ${striker} against a well-directed delivery from ${bowler}. No run.`;
        }
        if (runs === 4) {
          return `FOUR! Gorgeous stroke by ${striker}! Pierces the infield beautifully to find the fence!`;
        }
        if (runs === 6) {
          return `SIX! Up, up, and away! ${striker} times it to perfection and clears the boundary rope!`;
        }
        return `${pluralize(runs, 'run')} worked nicely into the gaps${region ? ` at ${region}` : ""} by ${striker}.`;
      };

      const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;

      // Atomic transaction checking latest match status so finalized matches cannot be modified
      const matchRef = doc(db, 'matches', match.id);
      const ballRef = doc(collection(db, 'matches', match.id, 'balls'));
      const ballData: Record<string, any> = {
        runs: batterRuns,
        extra: extraRuns,
        extraType: extraType || null,
        nbCountsAsFaced: true,
        isWicket,
        wicketType,
        fielderId,
        fielderName,
        isFreeHit: match.isFreeHit || false,
        timestamp: new Date().toISOString(),
        innings: match.currentInnings,
        over: Math.floor(finalOvers),
        ballNum: Math.round((finalOvers % 1) * 10),
        strikerName: match.strikerName || null,
        nonStrikerName: match.nonStrikerName || null,
        bowlerName: match.bowlerName || null,
        bowlerRole: match.bowlerRole || null,
        strikerRole: match.strikerRole || null,
        nonStrikerRole: match.nonStrikerRole || null,
        strikerId: match.strikerId || null,
        nonStrikerId: match.nonStrikerId || null,
        bowlerId: match.bowlerId || null,
        strikerPhotoUrl: match.strikerPhotoUrl || null,
        nonStrikerPhotoUrl: match.nonStrikerPhotoUrl || null,
        bowlerPhotoUrl: match.bowlerPhotoUrl || null,
        swappedPlayers: shouldSwap,
        outBatsmanId: outBatsmanId || (isWicket ? match.strikerId : null),
        scorerNotes: scorerNotes || null,
        // Store pre-ball stats for exact undo
        prevStrikerRuns: match.strikerRuns || 0,
        prevStrikerBalls: match.strikerBalls || 0,
        prevNonStrikerRuns: match.nonStrikerRuns || 0,
        prevNonStrikerBalls: match.nonStrikerBalls || 0,
        region
      };

      if (isOfflineNow) {
        ballData.commentary = getLocalFallback();
      }

      const batch = writeBatch(db);
      batch.update(matchRef, updateData);
      batch.set(ballRef, ballData);

      await commitOfflineSafe(
        batch.commit(),
        (err) => {
          setActionError('Could not save that delivery. Please try again.');
          reportFirestoreError(err, OperationType.WRITE, `matches/${match.id}`);
        }
      );

      // Fire commentary in background only when online
      if (!isOfflineNow) {
        const updateCommentary = async (text: string) => {
          try {
            const ballDocRef = doc(db, 'matches', match.id, 'balls', ballRef.id);
            await runTransaction(db, async (transaction) => {
              const ballDoc = await transaction.get(ballDocRef);
              if (ballDoc.exists()) {
                transaction.update(ballDocRef, { commentary: text });
              }
            });
          } catch (ignoreErr) {
            console.warn("Failed to update ball commentary:", ignoreErr);
          }
        };

        fetch("/api/commentary", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: `Generate a single short sentence of exciting professional cricket commentary for a ball. Batsman: ${match.strikerName || 'Unknown'}, Bowler: ${match.bowlerName || 'Unknown'}. Event: ${isWicket ? "WICKET!" : (extraType ? extraType + " (" + runs + " runs)" : runs + " runs")}. Region: ${region || '-'}.`
          })
        })
          .then(async (res) => {
            if (!res.ok) {
              throw new Error(`HTTP error ${res.status}`);
            }
            return res.json();
          })
          .then((data) => {
            if (data && data.commentary) {
              updateCommentary(data.commentary);
            } else {
              updateCommentary(getLocalFallback());
            }
          })
          .catch((err) => {
            console.warn("Commentary API failed (falling back to generated offline text):", err);
            updateCommentary(getLocalFallback());
          });
      }

    } catch (err) {
      setActionError('Could not save that delivery. Please try again.');
      reportFirestoreError(err, OperationType.WRITE, `matches/${match.id}`);
    } finally {
      endScoringSave();
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleUndo = async () => {
    const currentMatch = latestMatchRef.current ?? match;
    const currentBalls = latestBallsRef.current.length > 0 ? latestBallsRef.current : balls;
    if (!currentMatch || currentBalls.length === 0 || !id || isSubmittingRef.current) return;
    if (currentMatch.status === 'completed') {
      setActionError(FINALIZED_MATCH_MESSAGE);
      setShowBatsmanSelection(null);
      setShowBowlerSelection(false);
      return;
    }
    isSubmittingRef.current = true;
    beginScoringSave();
    setIsSubmitting(true);
    setActionError(null);

    const lastBall = currentBalls[0];
    const ballInnings = lastBall.innings || 1;
    const isTeamABattingFirst = currentMatch.battingFirst
      ? currentMatch.battingFirst === 'teamA'
      : ballInnings === 1
        ? currentMatch.currentBattingTeamId === currentMatch.teamAId
        : currentMatch.currentBattingTeamId !== currentMatch.teamAId;
    const battingTeamId = ballInnings === 1
      ? (isTeamABattingFirst ? currentMatch.teamAId : currentMatch.teamBId)
      : (isTeamABattingFirst ? currentMatch.teamBId : currentMatch.teamAId);
    const opponentTeamId = battingTeamId === currentMatch.teamAId ? currentMatch.teamBId : currentMatch.teamAId;
    const battingTeamName = battingTeamId === currentMatch.teamAId ? currentMatch.teamAName : currentMatch.teamBName;
    const opponentTeamName = opponentTeamId === currentMatch.teamAId ? currentMatch.teamAName : currentMatch.teamBName;

    const battingTeamKey = battingTeamId === currentMatch.teamAId ? 'teamA' : 'teamB';
    const currentScore = currentMatch.score?.[battingTeamKey] || { runs: 0, wickets: 0, overs: 0 };

    const runsToSubtract = (lastBall.runs || 0) + (lastBall.extra || 0);
    const wicketsToSubtract = lastBall.isWicket ? 1 : 0;
    const isLegitimateBall = isLegalBall(lastBall);

    // Precision-calculate new overs
    const totalCurrentBalls = Math.floor(currentScore.overs || 0) * 6 + Math.round(((currentScore.overs || 0) % 1) * 10);
    const newTotalBalls = isLegitimateBall ? Math.max(0, totalCurrentBalls - 1) : totalCurrentBalls;
    const newOvers = Math.floor(newTotalBalls / 6) + (newTotalBalls % 6) / 10;

    try {
      const updateData: any = {
        [`score.${battingTeamKey}.runs`]: increment(-runsToSubtract),
        [`score.${battingTeamKey}.wickets`]: increment(-wicketsToSubtract),
        [`score.${battingTeamKey}.overs`]: newOvers,
        status: 'live',
        winnerId: null,
        currentInnings: ballInnings,
        currentBattingTeamId: battingTeamId,
        battingTeamId,
        battingTeamName: battingTeamName || null,
        opponentTeamId,
        opponentTeamName: opponentTeamName || null,
        isFreeHit: lastBall.isFreeHit || false,
        // Restore player state from the moment this ball was recorded
        strikerId: lastBall.strikerId || null,
        strikerName: lastBall.strikerName || null,
        strikerRole: lastBall.strikerRole || null,
        strikerPhotoUrl: lastBall.strikerPhotoUrl || null,
        strikerRuns: lastBall.prevStrikerRuns || 0,
        strikerBalls: lastBall.prevStrikerBalls || 0,
        nonStrikerId: lastBall.nonStrikerId || null,
        nonStrikerName: lastBall.nonStrikerName || null,
        nonStrikerRole: lastBall.nonStrikerRole || null,
        nonStrikerPhotoUrl: lastBall.nonStrikerPhotoUrl || null,
        nonStrikerRuns: lastBall.prevNonStrikerRuns || 0,
        nonStrikerBalls: lastBall.prevNonStrikerBalls || 0,
        bowlerId: lastBall.bowlerId || null,
        bowlerName: lastBall.bowlerName || null,
        bowlerRole: lastBall.bowlerRole || null,
        bowlerPhotoUrl: lastBall.bowlerPhotoUrl || null
      };

      // Atomic offline-capable undo so score/state and ball deletion stay synced
      const batch = writeBatch(db);
      batch.delete(doc(db, 'matches', id, 'balls', lastBall.id));
      batch.update(doc(db, 'matches', id), updateData);

      await commitOfflineSafe(
        batch.commit(),
        (err) => {
          setActionError('Could not undo the last delivery. Please try again.');
          reportFirestoreError(err, OperationType.WRITE, `matches/${id}/balls/${lastBall.id}`);
        }
      );

      setShowBatsmanSelection(null);
      setShowBowlerSelection(false);
    } catch (err) {
      setActionError('Could not undo the last delivery. Please try again.');
      reportFirestoreError(err, OperationType.WRITE, `matches/${id}/balls/${lastBall.id}`);
    } finally {
      endScoringSave();
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleRecordBall = (runs: number, extraType: string | null = null, isWicket: boolean = false, overrideNotes?: string, physicalRunsOverride?: number) => {
    if (isSubmittingRef.current) return;
    if (isWicket) {
      setPendingBall({
        runs,
        extraType,
        isWicket,
        wicketType: match?.isFreeHit ? 'run out' : 'bowled',
        outBatsmanId: match?.isFreeHit ? (match?.strikerId || null) : null,
        scorerNotes: overrideNotes,
        physicalRunsOverride,
      });
    } else {
      recordBall(runs, extraType, isWicket, null, null, null, null, null, overrideNotes || null, null, physicalRunsOverride ?? null);
    }
  };

  const handleSelectNewBatsman = async (player: any) => {
    const currentMatch = latestMatchRef.current ?? match;
    if (!currentMatch || !id || !showBatsmanSelection || isSubmittingRef.current) return;
    if (currentMatch.status === 'completed') {
      setActionError(FINALIZED_MATCH_MESSAGE);
      setShowBatsmanSelection(null);
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setActionError(null);

    try {
      const updateData: any = {};

      let isOverEnded = false;
      if (currentMatch.score && currentMatch.score[battingTeamKey]) {
        const oversVal = currentMatch.score[battingTeamKey].overs || 0;
        const lastBallInInnings = balls.find(b => b.innings === currentMatch.currentInnings);
        const lastBallWasLegal = !!lastBallInInnings && lastBallInInnings.extraType !== 'wide' && lastBallInInnings.extraType !== 'nb';
        isOverEnded = oversVal > 0 && Math.round((oversVal % 1) * 10) === 0 && lastBallWasLegal;
      }

      const playerBalls = balls.filter(b => b.innings === currentMatch.currentInnings && b.strikerId === player.id);
      let existingRuns = 0;
      let existingBalls = 0;
      playerBalls.forEach(b => {
        existingRuns += b.runs;
        if (countsAsBallFaced(b)) {
          existingBalls += 1;
        }
      });

      if (showBatsmanSelection.type === 'striker') {
        updateData.strikerId = player.id;
        updateData.strikerName = player.name;
        updateData.strikerRole = player.role || 'batsman';
        updateData.strikerPhotoUrl = player.photoUrl || null;
        updateData.strikerRuns = existingRuns;
        updateData.strikerBalls = existingBalls;
      } else {
        updateData.nonStrikerId = player.id;
        updateData.nonStrikerName = player.name;
        updateData.nonStrikerRole = player.role || 'batsman';
        updateData.nonStrikerPhotoUrl = player.photoUrl || null;
        updateData.nonStrikerRuns = existingRuns;
        updateData.nonStrikerBalls = existingBalls;
      }

      await commitOfflineSafe(
        updateDoc(doc(db, 'matches', id), updateData),
        (err) => {
          setActionError('Could not update batter. Please try again.');
          reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
        }
      );

      if (showBatsmanSelection.type === 'striker' && !currentMatch.nonStrikerId) {
        setShowBatsmanSelection({ type: 'non-striker' });
      } else {
        setShowBatsmanSelection(null);
        if (!currentMatch.bowlerId || isOverEnded) {
          setShowBowlerSelection(true);
        }
      }
    } catch (err) {
      setActionError('Could not update batter. Please try again.');
      reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSelectNewBowler = async (player: any) => {
    const currentMatch = latestMatchRef.current ?? match;
    if (!currentMatch || !id || isSubmittingRef.current) return;
    if (currentMatch.status === 'completed') {
      setActionError(FINALIZED_MATCH_MESSAGE);
      setShowBowlerSelection(false);
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setActionError(null);

    try {
      const updateData: any = {
        bowlerId: player.id,
        bowlerName: player.name,
        bowlerRole: player.role || 'bowler',
        bowlerPhotoUrl: player.photoUrl || null
      };

      await commitOfflineSafe(
        updateDoc(doc(db, 'matches', id), updateData),
        (err) => {
          setActionError('Could not update bowler. Please try again.');
          reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
        }
      );
      setShowBowlerSelection(false);
    } catch (err) {
      setActionError('Could not update bowler. Please try again.');
      reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSwapStrike = async () => {
    const currentMatch = latestMatchRef.current ?? match;
    if (!currentMatch || !id || !isAuthorized || isSubmittingRef.current) return;
    if (currentMatch.status === 'completed') {
      setActionError(FINALIZED_MATCH_MESSAGE);
      return;
    }
    if (currentMatch.status === 'innings_completed') return;
    const currentChasingSquadCount =
      currentMatch.currentInnings === 2 && battingSquad.length > 0 ? battingSquad.length : undefined;
    if (
      isMatchAwaitingFinalization(
        currentMatch,
        availableTeams,
        tournament?.oversPerMatch,
        currentChasingSquadCount,
      )
    ) {
      return;
    }
    if (!currentMatch.strikerId || !currentMatch.nonStrikerId) return;

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setActionError(null);

    try {
      const updateData = {
        strikerId: currentMatch.nonStrikerId || null,
        strikerName: currentMatch.nonStrikerName || null,
        strikerRole: currentMatch.nonStrikerRole || null,
        strikerPhotoUrl: currentMatch.nonStrikerPhotoUrl || null,
        strikerRuns: currentMatch.nonStrikerRuns || 0,
        strikerBalls: currentMatch.nonStrikerBalls || 0,
        nonStrikerId: currentMatch.strikerId || null,
        nonStrikerName: currentMatch.strikerName || null,
        nonStrikerRole: currentMatch.strikerRole || null,
        nonStrikerPhotoUrl: currentMatch.strikerPhotoUrl || null,
        nonStrikerRuns: currentMatch.strikerRuns || 0,
        nonStrikerBalls: currentMatch.strikerBalls || 0,
      };

      await commitOfflineSafe(
        updateDoc(doc(db, 'matches', id), updateData),
        (err) => {
          setActionError('Could not swap batters. Please try again.');
          reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
        }
      );
    } catch (err) {
      setActionError('Could not swap batters. Please try again.');
      reportFirestoreError(err, OperationType.WRITE, `matches/${id}`);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (loading) return <Loading />;
  if (!match) return <div className="min-h-screen bg-bg-main flex items-center justify-center text-text-primary font-semibold text-base p-4">Match not found</div>;

  const isTeamABatting = match.currentBattingTeamId === match.teamAId;
  const battingTeamKey = isTeamABatting ? 'teamA' : 'teamB';
  const opponentTeamKey = isTeamABatting ? 'teamB' : 'teamA';
  const score = match.score[battingTeamKey];
  const currentBatting = match[battingTeamKey + 'Name'];
  const currentOpponent = match[opponentTeamKey + 'Name'];

  // Stats calculation
  const totalBalls = Math.floor(score.overs) * 6 + (Math.round((score.overs % 1) * 10));
  const displayMaxOvers = match.maxOvers || tournament?.oversPerMatch || 20;
  const crr = totalBalls > 0 ? (score.runs / (totalBalls / 6)).toFixed(2) : "0.00";
  const projected = crr !== "0.00" ? Math.round(parseFloat(crr) * displayMaxOvers) : 0;

  // Win probability calculation
  const activeTeamDoc = availableTeams.find(t => t.id === match.currentBattingTeamId);
  const activePlayersCount = battingSquad.length > 0 ? battingSquad.length : (activeTeamDoc?.players?.length || 11);
  const activeMaxWickets = activePlayersCount > 1 ? activePlayersCount - 1 : 1;

  const getWinProbability = () => {
    const wickets = score.wickets;
    const runs = score.runs;
    const oversBowled = Math.floor(score.overs) + (Math.round((score.overs % 1) * 10)) / 6;
    const oversRemaining = displayMaxOvers - oversBowled;
    const ballsRemaining = Math.max(0, Math.floor(oversRemaining * 6));
    const wicketsInHand = Math.max(0, activeMaxWickets - wickets);
    
    if (match.currentInnings === 2) {
      const target = match.score[opponentTeamKey].runs + 1;
      const runsRequired = target - runs;
      
      if (runsRequired <= 0) return { bat: 100, bowl: 0 };
      if (wicketsInHand === 0 || ballsRemaining === 0) return { bat: 0, bowl: 100 };
      
      const rrr = (runsRequired / ballsRemaining) * 6;
      const crrValue = parseFloat(crr) || 0;
      
      let prob = 50;
      if (crrValue > 0) prob += (crrValue - rrr) * 5; 
      prob += (wicketsInHand - activeMaxWickets / 2) * 4;
      
      const progress = oversBowled / displayMaxOvers;
      prob = 50 + (prob - 50) * Math.max(0.2, progress * 1.5);
      
      prob = Math.min(Math.max(Math.round(prob), 1), 99);
      return { bat: prob, bowl: 100 - prob };
    }
    
    return null; // Don't show for 1st innings easily to avoid confusion
  };
  const winProb = getWinProbability();

  // Innings completion status
  const isInningsCompleted = match.status === 'innings_completed';
  const isMatchCompleted = match.status === 'completed';
  const chasingSquadCount =
    match.currentInnings === 2 && battingSquad.length > 0 ? battingSquad.length : undefined;
  const isAwaitingFinalization = isMatchAwaitingFinalization(
    match,
    availableTeams,
    tournament?.oversPerMatch,
    chasingSquadCount,
  );
  const isSwapDisabled =
    !match.strikerId ||
    !match.nonStrikerId ||
    isSubmitting ||
    isInningsCompleted ||
    isMatchCompleted ||
    isAwaitingFinalization;

  const runsNeeded = match.currentInnings === 2
    ? Math.max(0, (match.score[opponentTeamKey].runs + 1) - score.runs)
    : 0;
  const ballsRemaining = Math.max(0, (displayMaxOvers * 6) - totalBalls);
  const showNeedLine =
    match.currentInnings === 2 &&
    !isMatchCompleted &&
    !isAwaitingFinalization &&
    runsNeeded > 0;
  const matchResultText =
    isMatchCompleted || isAwaitingFinalization
      ? getMatchResultText(match, availableTeams, chasingSquadCount)
      : '';

  const currentInningsBalls = balls.filter(b => b.innings === match.currentInnings);

  // Dismissed batters in current innings (so Select Batter avoids already-out players)
  const dismissedIds = new Set<string>(
    currentInningsBalls
      .filter(b => b.isWicket)
      .map(b => b.outBatsmanId || b.strikerId)
      .filter(Boolean)
  );

  // Match dismissals summary
  const matchDismissalsSummary = currentInningsBalls.filter(b => b.isWicket && b.wicketType).reduce((acc: Record<string, number>, curr) => {
    acc[curr.wicketType as string] = (acc[curr.wicketType as string] || 0) + 1;
    return acc;
  }, {});

  // Exact current over balls (all deliveries in the current over, including wides & no-balls)
  const legalBallsInCurrentOver = Math.round(((score.overs || 0) % 1) * 10);
  const currentOverBalls: any[] = [];
  let legalSeen = 0;
  for (const b of currentInningsBalls) {
    const isLegal = isLegalBall(b);
    if (legalBallsInCurrentOver === 0) {
      if (isLegal) break;
      currentOverBalls.push(b);
    } else {
      if (isLegal) {
        legalSeen += 1;
        if (legalSeen > legalBallsInCurrentOver) break;
      }
      currentOverBalls.push(b);
    }
  }
  currentOverBalls.reverse();

  // Current bowler figures for this innings derived strictly from ball history
  let currentBowlerBalls = 0;
  let currentBowlerRuns = 0;
  let currentBowlerWickets = 0;
  if (match.bowlerId) {
    currentInningsBalls.forEach((b) => {
      if (b.bowlerId !== match.bowlerId) return;
      if (isLegalBall(b)) {
        currentBowlerBalls += 1;
      }
      if (b.extraType !== 'bye' && b.extraType !== 'b' && b.extraType !== 'lb' && b.extraType !== 'legbye') {
        currentBowlerRuns += (b.runs || 0) + (b.extra || 0);
      }
      if (b.isWicket && b.wicketType !== 'run out') {
        currentBowlerWickets += 1;
      }
    });
  }
  const currentBowlerOvers = `${Math.floor(currentBowlerBalls / 6)}.${currentBowlerBalls % 6}`;

  let defaultNextStriker: 'incoming' | 'remaining' = 'incoming';
  if (pendingBall?.isWicket && match) {
    const isTeamABatting = match.currentBattingTeamId === match.teamAId;
    const battingTeamKey = isTeamABatting ? 'teamA' : 'teamB';
    const currentScore = match.score?.[battingTeamKey];
    
    let overEnded = false;
    if (currentScore) {
       const ballIncrement = (pendingBall.extraType === 'wide' || pendingBall.extraType === 'nb') ? 0 : 0.1;
       if (ballIncrement > 0) {
         const newOvers = parseFloat((currentScore.overs + ballIncrement).toFixed(1));
         if (Math.round((newOvers * 10) % 10) === 6) {
           overEnded = true;
         }
       }
    }
    
    const swapBasisRuns = pendingBall.physicalRunsOverride ?? pendingBall.runs;
    let shouldSwap = swapBasisRuns % 2 !== 0;
    if (overEnded) {
      shouldSwap = !shouldSwap;
    }
    
    const outBatsmanId = pendingBall.outBatsmanId || match.strikerId;
    const strikerOut = outBatsmanId === match.strikerId;
    
    if (strikerOut) {
      defaultNextStriker = shouldSwap ? 'remaining' : 'incoming';
    } else {
      defaultNextStriker = shouldSwap ? 'incoming' : 'remaining';
    }
  }

  const getShareableUrl = (path: string) => {
    const { protocol, host } = window.location;
    const shareableHost = host.replace("ais-dev-", "ais-pre-");
    return `${protocol}//${shareableHost}${path}`;
  };

  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (err) {
        console.warn("navigator.clipboard.writeText failed, trying fallback:", err);
      }
    }

    // Fallback using temporary textarea
    try {
      const textArea = document.createElement("textarea");
      textArea.value = text;
      
      // Position it offscreen
      textArea.style.position = "fixed";
      textArea.style.top = "0";
      textArea.style.left = "0";
      textArea.style.opacity = "0";
      
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      
      const successful = document.execCommand("copy");
      document.body.removeChild(textArea);
      return successful;
    } catch (fallbackErr) {
      console.error("Clipboard copy completely failed:", fallbackErr);
      return false;
    }
  };

  const shareLink = `/tournament/${match?.tournamentId}?liveMatchId=${id}`;

  const handleCopyLink = async () => {
    const link = getShareableUrl(shareLink);
    const success = await copyTextToClipboard(link);
    if (success) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleWhatsAppShare = () => {
    if (!match) return;
    const link = getShareableUrl(shareLink);
    
    const isTeamABatting = match.currentBattingTeamId === match.teamAId;
    const battingTeamKey = isTeamABatting ? 'teamA' : 'teamB';
    const score = match.score?.[battingTeamKey] || { runs: 0, wickets: 0, overs: 0 };
    
    const text = `🏏 Follow Live Match: ${match.teamAName} vs ${match.teamBName}\n\nCurrent Score: ${score.runs}/${score.wickets} (${score.overs})\n\nWatch live ball-by-ball action here: ${link}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  const filteredBattingTeams = dropdownSearch === ''
    ? availableTeams
    : availableTeams.filter((team) =>
        team.name?.toLowerCase().includes(dropdownSearch.toLowerCase())
      );

  const filteredOpponentTeams = dropdownSearch === ''
    ? availableTeams
    : availableTeams.filter((team) =>
        team.name?.toLowerCase().includes(dropdownSearch.toLowerCase())
      );

  return (
    <div className="w-full h-[calc(100dvh-4rem-env(safe-area-inset-top))] flex flex-col bg-bg-main text-text-primary overflow-hidden">
      {/* Header */}
      <header className="px-3 sm:px-4 h-14 flex items-center justify-between gap-2 z-20 bg-bg-secondary border-b border-border-main shrink-0 pt-safe">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className="w-11 h-11 -ml-1.5 rounded-lg inline-flex items-center justify-center text-text-secondary hover:text-text-primary hover:bg-bg-surface shrink-0 transition-colors"
          >
            <ArrowLeft size={20} />
          </button>
          <div className="flex flex-col relative min-w-0 flex-1" ref={dropdownRef}>
            {/* Batting Team */}
            {canChangeTeams ? (
              <div className="relative inline-block text-left min-w-0">
                <Combobox
                  value={availableTeams.find(t => t.name === currentBatting) || null}
                  onChange={async (team: any) => {
                    if (team) {
                      await updateTeamAssignment(team.id, team.name, 'batting');
                      setDropdownSearch('');
                    }
                  }}
                >
                  <div className="relative">
                    <div className="flex items-center gap-1 min-w-0">
                      <Combobox.Input
                        className="bg-transparent border-none outline-none text-sm font-semibold text-amber-300 focus:ring-0 w-full max-w-[160px] sm:max-w-[220px] truncate cursor-pointer placeholder:text-amber-300/50"
                        onChange={(event) => setDropdownSearch(event.target.value)}
                        displayValue={(team: any) => team?.name || currentBatting || ''}
                        placeholder="Batting team"
                        aria-label="Batting team"
                      />
                      <Combobox.Button aria-label="Choose batting team" className="p-0.5 text-amber-300 flex items-center shrink-0">
                        <ChevronDown size={14} />
                      </Combobox.Button>
                    </div>

                    <Combobox.Options className="absolute left-0 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-xl bg-bg-secondary border border-border-strong shadow-2xl p-2 z-50 flex flex-col gap-1 max-h-56 overflow-y-auto">
                      {filteredBattingTeams.length === 0 ? (
                        <div className="py-2 text-center text-xs text-text-dim font-medium">
                          No teams found
                        </div>
                      ) : (
                        filteredBattingTeams.map((team) => (
                          <Combobox.Option
                            key={team.id}
                            value={team}
                            className={({ active, selected }) =>
                              `w-full min-h-[40px] px-3 py-2 rounded-lg text-sm font-medium text-left flex items-center justify-between transition-colors cursor-pointer ${
                                selected
                                  ? 'bg-brand text-black font-semibold'
                                  : active
                                  ? 'bg-bg-surface text-text-primary'
                                  : 'text-text-secondary'
                              }`
                            }
                          >
                            {({ selected }) => (
                              <>
                                <span className="block truncate">{team.name}</span>
                                {selected && <Check size={14} className="shrink-0" />}
                              </>
                            )}
                          </Combobox.Option>
                        ))
                      )}
                    </Combobox.Options>
                  </div>
                </Combobox>
              </div>
            ) : (
              <div className="text-sm font-semibold text-amber-300 truncate max-w-[180px] sm:max-w-[240px]">
                {currentBatting || 'Batting team'}
              </div>
            )}

            <div className="flex items-center gap-2 min-w-0">
              {/* Opponent Team */}
              {canChangeTeams ? (
                <div className="relative inline-block text-left min-w-0">
                  <Combobox
                    value={availableTeams.find(t => t.name === currentOpponent) || null}
                    onChange={async (team: any) => {
                      if (team) {
                        await updateTeamAssignment(team.id, team.name, 'opponent');
                        setDropdownSearch('');
                      }
                    }}
                  >
                    <div className="relative">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="text-xs text-text-dim shrink-0">vs</span>
                        <Combobox.Input
                          className="bg-transparent border-none outline-none text-xs font-medium text-text-dim focus:text-text-primary focus:ring-0 w-full max-w-[130px] sm:max-w-[180px] truncate cursor-pointer placeholder:text-text-dim/60"
                          onChange={(event) => setDropdownSearch(event.target.value)}
                          displayValue={(team: any) => team?.name || currentOpponent || ''}
                          placeholder="Opponent"
                          aria-label="Opponent team"
                        />
                        <Combobox.Button aria-label="Choose opponent team" className="p-0.5 text-text-dim flex items-center shrink-0">
                          <ChevronDown size={12} />
                        </Combobox.Button>
                      </div>

                      <Combobox.Options className="absolute left-0 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-xl bg-bg-secondary border border-border-strong shadow-2xl p-2 z-50 flex flex-col gap-1 max-h-56 overflow-y-auto">
                        {filteredOpponentTeams.length === 0 ? (
                          <div className="py-2 text-center text-xs text-text-dim font-medium">
                            No teams found
                          </div>
                        ) : (
                          filteredOpponentTeams.map((team) => (
                            <Combobox.Option
                              key={team.id}
                              value={team}
                              className={({ active, selected }) =>
                                `w-full min-h-[40px] px-3 py-2 rounded-lg text-sm font-medium text-left flex items-center justify-between transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-brand text-black font-semibold'
                                    : active
                                    ? 'bg-bg-surface text-text-primary'
                                    : 'text-text-secondary'
                                }`
                              }
                            >
                              {({ selected }) => (
                                <>
                                  <span className="block truncate">{team.name}</span>
                                  {selected && <Check size={14} className="shrink-0" />}
                                </>
                              )}
                            </Combobox.Option>
                          ))
                        )}
                      </Combobox.Options>
                    </div>
                  </Combobox>
                </div>
              ) : (
                <div className="flex items-center gap-1 min-w-0 text-xs font-medium text-text-dim">
                  <span className="shrink-0">vs</span>
                  <span className="truncate max-w-[140px] sm:max-w-[200px]">
                    {currentOpponent || 'Opponent'}
                  </span>
                </div>
              )}

              {matchNumber && (
                <span className="hidden sm:inline-block text-xs font-semibold text-text-secondary tabular-nums shrink-0">
                  Match {matchNumber}
                </span>
              )}
              {match.venue && (
                <span className="hidden sm:inline-block text-xs text-text-dim truncate max-w-[140px]">
                  · {match.venue}
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowShareModal(true)}
            aria-label="Share match"
            className="min-w-[44px] min-h-[44px] px-1.5 sm:px-2.5 rounded-lg inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-colors text-text-secondary hover:text-brand hover:bg-bg-surface"
          >
            <Share2 size={18} aria-hidden="true" />
            <span className="text-xs font-medium leading-none">Share</span>
          </button>
          {isAuthorized && (
            <>
              {!isMatchCompleted && (
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={balls.length === 0 || isSubmitting}
                  aria-label="Undo last delivery"
                  className={`min-w-[44px] min-h-[44px] px-1.5 sm:px-2.5 rounded-lg inline-flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 transition-colors ${balls.length === 0 || isSubmitting ? 'opacity-30 cursor-not-allowed' : 'text-brand hover:text-text-primary hover:bg-bg-surface'}`}
                >
                  <RotateCcw size={18} aria-hidden="true" />
                  <span className="text-xs font-medium leading-none">Undo</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowSettings(true)}
                aria-label="Match settings"
                className="w-11 h-11 rounded-lg inline-flex items-center justify-center text-text-secondary hover:text-brand hover:bg-bg-surface transition-colors"
              >
                <Settings size={18} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Board */}
      <div className="flex-1 flex flex-col min-h-0 overflow-y-auto w-full max-w-4xl mx-auto md:border-x md:border-border-main">
        {/* Score Display */}
        <section className="relative px-3 sm:px-6 py-2 sm:py-3.5 flex flex-col items-center justify-center bg-bg-secondary border-b border-border-main shrink-0">
          {/* Live Indicator */}
          <div className={`absolute top-2 left-3 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-semibold border ${
            isMatchCompleted
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
              : isAwaitingFinalization
                ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                : 'bg-red-500/15 border-red-500/35 text-red-300'
          }`}>
            <span className={`w-1.5 h-1.5 rounded-full ${
              isMatchCompleted ? 'bg-emerald-400' : isAwaitingFinalization ? 'bg-amber-400' : 'bg-red-400'
            }`} aria-hidden="true" />
            {isMatchCompleted ? 'Final' : isAwaitingFinalization ? 'Awaiting finalization' : isInningsCompleted ? 'Break' : 'Live'}
          </div>

          <div className="relative z-10 text-center space-y-1 tabular-nums">
            {matchNumber && (
              <div className="sm:hidden text-xs font-semibold text-text-secondary">
                Match {matchNumber}
              </div>
            )}
            <div className="flex items-center justify-center gap-1 h-[40px] sm:h-[48px] md:h-[54px] overflow-hidden select-none">
              <div className="relative flex items-center justify-center min-w-[28px] h-full">
                <AnimatePresence mode="popLayout">
                  <motion.span
                    key={`runs-${score.runs}`}
                    initial={{ y: 16, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -16, opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="text-[36px] md:text-[48px] font-bold tracking-tight leading-none inline-block text-text-primary"
                  >
                    {score.runs}
                  </motion.span>
                </AnimatePresence>
              </div>

              <span className="text-[36px] md:text-[48px] font-bold tracking-tight leading-none text-text-dim">/</span>

              <div className="relative flex items-center justify-center min-w-[22px] h-full">
                <AnimatePresence mode="popLayout">
                  <motion.span
                    key={`wickets-${score.wickets}`}
                    initial={{ y: 16, opacity: 0 }}
                    animate={{ y: 0, opacity: 1 }}
                    exit={{ y: -16, opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="text-[36px] md:text-[48px] font-bold tracking-tight leading-none inline-block text-text-primary"
                  >
                    {score.wickets}
                  </motion.span>
                </AnimatePresence>
              </div>

              <div className="relative flex items-end h-full">
                <AnimatePresence mode="popLayout">
                  <motion.span
                    key={`overs-${score.overs}`}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    className="text-sm sm:text-base font-medium text-text-dim ml-1.5 pb-1 inline-block"
                    transition={{ duration: 0.18 }}
                  >
                    ({score.overs}/{displayMaxOvers})
                  </motion.span>
                </AnimatePresence>
              </div>
            </div>
            <div className="text-xs font-medium text-text-dim leading-tight">
              CRR: {crr} · Projected: {projected} (at {crr} RPO)
            </div>
            {syncStatus && (
              <div
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium leading-none border max-w-full truncate ${
                  syncStatus.tone === 'offline'
                    ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                    : syncStatus.tone === 'syncing'
                      ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                      : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    syncStatus.tone === 'offline'
                      ? 'bg-amber-400'
                      : syncStatus.tone === 'syncing'
                        ? 'bg-sky-400 animate-pulse'
                        : 'bg-emerald-400'
                  }`}
                />
                <span className="truncate">{syncStatus.text}</span>
              </div>
            )}
            {match.currentInnings === 2 && !isMatchCompleted && (
              <div className="pt-1 space-y-0.5">
                {showNeedLine && (
                  <div className="text-sm font-semibold text-amber-300 leading-tight">
                    Need {runsNeeded} {runsNeeded === 1 ? 'run' : 'runs'} from {ballsRemaining} {ballsRemaining === 1 ? 'ball' : 'balls'}
                  </div>
                )}
                <div className="text-xs text-text-dim leading-tight">
                  Target: {match.score[opponentTeamKey].runs + 1}
                </div>
                {winProb && showNeedLine && (
                  <div className="pt-1 max-w-[240px] mx-auto w-full space-y-0.5">
                    <div className="flex justify-between text-xs font-medium text-text-secondary">
                      <span className="truncate pr-2">{match.battingTeamName} {winProb.bat}%</span>
                      <span className="truncate pl-2">{match.opponentTeamName} {winProb.bowl}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-bg-surface rounded-full overflow-hidden flex">
                      <motion.div
                        initial={{ width: '50%' }}
                        animate={{ width: `${winProb.bat}%` }}
                        transition={{ duration: 0.25 }}
                        className="h-full bg-brand"
                      />
                      <motion.div
                        initial={{ width: '50%' }}
                        animate={{ width: `${winProb.bowl}%` }}
                        transition={{ duration: 0.25 }}
                        className="h-full bg-sky-400"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          {match.isFreeHit && (
            <motion.div
              initial={{ opacity: 0, scale: 0.92 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.15 }}
              className="absolute top-2 right-3 bg-red-600 text-white px-2.5 py-1 rounded-md text-xs font-bold border border-red-400 z-20 flex items-center gap-1.5"
            >
              Free Hit
            </motion.div>
          )}
        </section>

        {/* Players Mini Stats */}
        <div
          className={`bg-bg-elevated border-b border-border-main shrink-0 ${
            isAuthorized
              ? 'grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-stretch'
              : 'grid grid-cols-2 divide-x divide-border-main'
          }`}
        >
          <div
            className={`py-1.5 sm:p-2.5 flex items-center justify-between gap-1.5 sm:gap-2 bg-bg-secondary/60 transition-colors min-w-0 ${
              isAuthorized ? 'px-2 cursor-pointer hover:bg-bg-surface group' : 'px-3'
            }`}
            onClick={isAuthorized ? () => setShowBatsmanSelection({ type: 'striker' }) : undefined}
          >
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              <div className={`w-6 h-6 sm:w-7 sm:h-7 rounded-md bg-brand-muted border border-brand-border overflow-hidden items-center justify-center shrink-0 ${isAuthorized ? 'hidden min-[400px]:flex' : 'flex'}`}>
                {match.strikerPhotoUrl ? (
                  <img src={match.strikerPhotoUrl} alt={match.strikerName || 'Striker'} width={28} height={28} loading="lazy" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <div className="w-2 h-2 bg-brand rotate-45 rounded-[1px]" />
                )}
              </div>
              <div className="flex flex-col flex-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-sm font-semibold text-amber-300 leading-tight truncate">{match.strikerName || 'Select striker'}</span>
                  {isAuthorized && <span title="Change/Retire Player" className="inline-flex shrink-0"><RefreshCcw size={11} className="text-amber-300/60 group-hover:opacity-100 transition-opacity" /></span>}
                </div>
                {match.strikerRole && (
                  <span className="text-xs text-text-dim leading-tight truncate">{match.strikerRole}</span>
                )}
              </div>
            </div>
            <div className="text-sm sm:text-base font-bold tabular-nums text-text-primary shrink-0">
              {match.strikerRuns || 0} <span className="text-xs font-normal text-text-dim">({match.strikerBalls || 0})</span>
            </div>
          </div>

          {isAuthorized && (
            <div className="relative flex items-center justify-center w-11 shrink-0 bg-bg-elevated">
              <div aria-hidden="true" className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-border-main" />
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSwapStrike();
                }}
                disabled={isSwapDisabled}
                aria-label="Swap striker and non-striker"
                title="Swap striker and non-striker"
                className={`relative z-10 min-w-[44px] min-h-[44px] w-11 h-11 rounded-full flex items-center justify-center group focus:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                  isSwapDisabled ? 'cursor-not-allowed' : 'cursor-pointer'
                }`}
              >
                <span
                  className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors ${
                    isSwapDisabled
                      ? 'bg-bg-elevated border-border-main text-text-dim/40'
                      : 'bg-bg-surface border-border-strong text-brand group-hover:bg-brand group-hover:text-black'
                  }`}
                >
                  <ArrowLeftRight size={14} aria-hidden="true" />
                </span>
              </button>
            </div>
          )}

          <div
            className={`py-1.5 sm:p-2.5 flex items-center justify-between gap-1.5 sm:gap-2 transition-colors min-w-0 ${
              isAuthorized ? 'px-2 cursor-pointer hover:bg-bg-surface group' : 'px-3'
            }`}
            onClick={isAuthorized ? () => setShowBatsmanSelection({ type: 'non-striker' }) : undefined}
          >
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              <div className={`w-6 h-6 sm:w-7 sm:h-7 rounded-md bg-bg-surface border border-border-main overflow-hidden items-center justify-center shrink-0 ${isAuthorized ? 'hidden min-[400px]:flex' : 'flex'}`}>
                {match.nonStrikerPhotoUrl ? (
                  <img src={match.nonStrikerPhotoUrl} alt={match.nonStrikerName || 'Non-striker'} width={28} height={28} loading="lazy" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <div className="w-2 h-2 bg-text-dim rotate-45 rounded-[1px]" />
                )}
              </div>
              <div className="flex flex-col flex-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-sm font-semibold text-text-secondary leading-tight truncate">{match.nonStrikerName || 'Select non-striker'}</span>
                  {isAuthorized && <span title="Change/Retire Player" className="inline-flex shrink-0"><RefreshCcw size={11} className="text-text-dim group-hover:text-text-primary transition-colors" /></span>}
                </div>
                {match.nonStrikerRole && (
                  <span className="text-xs text-text-dim leading-tight truncate">{match.nonStrikerRole}</span>
                )}
              </div>
            </div>
            <div className="text-sm sm:text-base font-bold tabular-nums text-text-secondary shrink-0">
              {match.nonStrikerRuns || 0} <span className="text-xs font-normal text-text-dim">({match.nonStrikerBalls || 0})</span>
            </div>
          </div>
        </div>

        {/* Bowler & Over Tracker */}
        <div className="bg-bg-secondary px-3 sm:px-4 py-1.5 sm:py-2 flex flex-col gap-1.5 border-b border-border-main shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div
              className={`flex items-center gap-2 px-1 py-0.5 -ml-1 rounded-lg transition-colors min-w-0 ${isAuthorized ? 'cursor-pointer hover:bg-bg-surface group' : ''}`}
              onClick={isAuthorized ? () => setShowBowlerSelection(true) : undefined}
            >
              <div className="w-7 h-7 rounded-md bg-bg-surface border border-border-main overflow-hidden flex items-center justify-center shrink-0">
                {match.bowlerPhotoUrl ? (
                  <img src={match.bowlerPhotoUrl} alt={match.bowlerName || 'Bowler'} width={28} height={28} loading="lazy" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <User size={13} className="text-text-dim" />
                )}
              </div>
              <div className="flex flex-col min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-semibold text-text-primary leading-tight truncate">{match.bowlerName || 'Select bowler'}</span>
                  {isAuthorized && <span title="Change bowler" className="inline-flex shrink-0"><RefreshCcw size={12} className="text-text-dim group-hover:text-text-primary transition-colors" /></span>}
                </div>
                {match.bowlerRole && (
                  <span className="text-xs text-text-dim leading-tight">{match.bowlerRole}</span>
                )}
              </div>
            </div>
            {match.bowlerId && (
              <div className="text-xs font-medium tabular-nums text-text-secondary shrink-0 text-right">
                {currentBowlerOvers} ov, {currentBowlerWickets} {currentBowlerWickets === 1 ? 'wkt' : 'wkts'}, {currentBowlerRuns} {currentBowlerRuns === 1 ? 'run' : 'runs'}
              </div>
            )}
          </div>

          <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {currentOverBalls.map((ball, i) => (
              <div
                key={`ball-${ball.id || i}`}
                className={`min-w-[28px] h-7 sm:min-w-[32px] sm:h-8 px-1 rounded-full flex items-center justify-center text-xs font-bold tabular-nums shrink-0 ${
                  ball.isWicket
                    ? 'bg-red-500 text-white'
                    : ball.runs >= 4
                      ? 'bg-emerald-400 text-black'
                      : ball.extraType
                        ? 'bg-amber-400 text-black'
                        : 'bg-bg-surface text-text-primary border border-border-strong'
                }`}
              >
                {ball.isWicket
                  ? 'W'
                  : ball.extraType
                    ? `${ball.runs + (ball.extra || 0)}${ball.extraType === 'wide' ? 'wd' : ball.extraType === 'bye' ? 'b' : ball.extraType}`
                    : ball.runs}
              </div>
            ))}
            {[...Array(Math.max(0, 6 - legalBallsInCurrentOver))].map((_, i) => (
              <div key={`empty-${i}`} className="w-7 h-7 sm:w-8 sm:h-8 rounded-full border border-border-main bg-bg-elevated shrink-0" />
            ))}
          </div>
          {actionError && (
            <div role="alert" className="text-xs font-medium text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-1.5 flex items-center justify-between gap-2">
              <span>{actionError}</span>
              <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss error" className="shrink-0 text-red-200 hover:text-white">
                <X size={14} />
              </button>
            </div>
          )}
        </div>

        {/* Ball by Ball Commentary Log */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-bg-main p-2 sm:p-3 space-y-2 border-t border-border-main flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1 pb-2 border-b border-border-main shrink-0">
            <span className="text-xs font-semibold text-text-secondary">Commentary</span>
            <div className="flex gap-1 bg-bg-secondary p-1 rounded-lg border border-border-main">
              {(['all', 'wickets', 'boundaries'] as const).map(filter => (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setTimelineFilter(filter)}
                  className={`min-h-[32px] px-2.5 text-xs font-medium rounded-md transition-colors capitalize ${
                    timelineFilter === filter
                      ? 'bg-brand text-black font-semibold'
                      : 'text-text-dim hover:text-text-primary hover:bg-bg-surface'
                  }`}
                >
                  {filter}
                </button>
              ))}
            </div>
          </div>
          {balls.filter(b => b.innings === match.currentInnings).filter(b => {
             if (timelineFilter === 'wickets') return b.isWicket;
             if (timelineFilter === 'boundaries') return b.runs >= 4;
             return true;
          }).map((ball, i) => (
            <div key={`log-${ball.id || i}`} className="flex items-start gap-3 p-2.5 sm:p-3 bg-bg-secondary rounded-xl border border-border-main">
              <div className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold tabular-nums shrink-0 ${
                ball.isWicket
                  ? 'bg-red-500 text-white'
                  : ball.runs >= 4
                    ? 'bg-emerald-400 text-black'
                    : ball.extraType
                      ? 'bg-amber-400 text-black'
                      : 'bg-bg-surface text-text-primary'
              }`}>
                {ball.isWicket ? 'W' : ball.extraType ? `${ball.runs + (ball.extra || 0)}${ball.extraType === 'wide' ? 'wd' : ball.extraType}` : ball.runs}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-text-primary truncate">
                    <span className="font-semibold text-amber-300">{ball.bowlerName?.split(' ')[0] || 'Bowler'}</span>{' '}
                    to <span className="font-semibold">{ball.strikerName?.split(' ')[0] || 'Batter'}</span>
                  </span>
                  {ball.over !== undefined && ball.ballNum !== undefined && (
                    <span className="text-xs tabular-nums text-text-dim shrink-0">
                      {ball.over}.{ball.ballNum}
                    </span>
                  )}
                </div>
                <div className="text-xs text-text-secondary mt-0.5 space-x-1">
                  {ball.isWicket && (
                    <span className="text-red-300 font-semibold">Wicket</span>
                  )}
                  {ball.extraType && (
                    <span className="text-amber-300 font-semibold capitalize">{ball.extraType}</span>
                  )}
                  {ball.runs > 0 && !ball.isWicket && !ball.extraType && (
                    <span className="tabular-nums">{ball.runs} {ball.runs === 1 ? 'run' : 'runs'}{ball.scorerNotes ? ` (${ball.scorerNotes})` : ''}</span>
                  )}
                  {ball.runs === 0 && !ball.isWicket && !ball.extraType && (
                    <span>Dot ball</span>
                  )}
                  {ball.runs > 0 && ball.extraType && (
                    <span className="tabular-nums">({ball.runs} {ball.runs === 1 ? 'run' : 'runs'} + {ball.extra || 0} extra)</span>
                  )}
                  {ball.runs === 0 && ball.extraType && (
                    <span className="tabular-nums">· {ball.extra || 0} {(ball.extra || 0) === 1 ? 'run' : 'runs'}</span>
                  )}
                </div>
                {ball.commentary && (
                  <p className="mt-1.5 text-xs text-text-dim leading-relaxed">
                    {ball.commentary}
                  </p>
                )}
                {i === 0 && ball.id === balls[0]?.id && ball.isWicket && isAuthorized && !isMatchCompleted && (
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={isSubmitting}
                    className="mt-2 min-h-[36px] px-3 rounded-lg bg-red-500/15 text-red-300 border border-red-500/30 font-semibold text-xs hover:bg-red-500 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors inline-flex items-center gap-1.5"
                  >
                    <RotateCcw size={13} /> Revert wicket
                  </button>
                )}
              </div>
            </div>
          ))}
          {balls.filter(b => b.innings === match.currentInnings).filter(b => {
             if (timelineFilter === 'wickets') return b.isWicket;
             if (timelineFilter === 'boundaries') return b.runs >= 4;
             return true;
          }).length === 0 && (
            <div className="text-sm text-text-dim text-center py-6">
              {timelineFilter === 'all' ? 'No deliveries recorded yet.' : `No ${timelineFilter} logged yet.`}
            </div>
          )}
        </div>
      </div>

      {/* Control Grid */}
      {isAuthorized && (
        <div className="w-full max-w-4xl mx-auto shrink-0 pb-safe bg-bg-secondary border-t border-border-main md:border-x">
          {(isInningsCompleted || isMatchCompleted || isAwaitingFinalization) ? (
            <div className="bg-brand p-4 sm:p-5 text-center space-y-3">
              <div className="flex flex-col items-center gap-1">
                <Trophy size={32} className="text-black" aria-hidden="true" />
                <h2 className="text-lg sm:text-xl font-bold text-black">
                  {isMatchCompleted || isAwaitingFinalization ? matchResultText : 'Innings completed'}
                </h2>
                <p className="text-black/75 text-sm font-medium">
                  {isMatchCompleted
                    ? FINALIZED_MATCH_MESSAGE
                    : isAwaitingFinalization
                      ? 'Press Finalize match to update standings and player stats'
                      : `${currentBatting} scored ${score.runs}/${score.wickets} (${score.overs} ov)`}
                </p>
              </div>

              {match.currentInnings === 1 && !isMatchCompleted && !isAwaitingFinalization ? (
                <div className="flex flex-col items-center gap-2">
                  <button
                    type="button"
                    onClick={nextInnings}
                    className="w-full min-h-[48px] bg-black text-brand rounded-xl font-semibold text-sm hover:bg-black/85 transition-colors"
                  >
                    Start 2nd innings
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmEndEarly(true)}
                    className="min-h-[36px] px-3 text-xs font-semibold text-black/75 hover:text-black underline underline-offset-4 transition-colors"
                  >
                    End match early
                  </button>
                </div>
              ) : isAwaitingFinalization ? (
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowCompleteConfirm(true)}
                    className="flex-1 min-h-[48px] bg-black text-brand rounded-xl font-semibold text-sm hover:bg-black/85 transition-colors"
                  >
                    Finalize match
                  </button>
                  <button
                    type="button"
                    disabled={balls.length === 0 || isSubmitting}
                    onClick={handleUndo}
                    className="sm:w-44 min-h-[48px] bg-black/15 text-black border border-black/25 rounded-xl font-semibold text-sm hover:bg-black/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    <RotateCcw size={16} /> Undo last ball
                  </button>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="button"
                    onClick={() => navigate(`/tournament/${match.tournamentId}`)}
                    className="flex-1 min-h-[48px] bg-black text-brand rounded-xl font-semibold text-sm hover:bg-black/85 transition-colors"
                  >
                    Back to tournament
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-4 bg-border-main gap-px">
              <GridBtn value="0" disabled={isSubmitting} onClick={() => handleRecordBall(0)} />
              <GridBtn value="1" disabled={isSubmitting} onClick={() => handleRecordBall(1)} />
              <GridBtn value="2" disabled={isSubmitting} onClick={() => handleRecordBall(2)} />
              <GridBtn value="3" disabled={isSubmitting} onClick={() => handleRecordBall(3)} />

              <GridBtn value="4" label="Four" disabled={isSubmitting} onClick={() => handleRecordBall(4)} />
              <GridBtn value="6" label="Six" disabled={isSubmitting} onClick={() => handleRecordBall(6)} />
              <GridBtn value="WD" label="Wide" disabled={isSubmitting} onClick={() => setShowExtrasSelection({ type: 'wide', label: 'Wide' })} small />
              <GridBtn value="NB" label="No ball" disabled={isSubmitting} onClick={() => setShowExtrasSelection({ type: 'nb', label: 'No ball' })} small />

              <GridBtn value="B" label="Bye" disabled={isSubmitting} onClick={() => setShowExtrasSelection({ type: 'bye', label: 'Byes' })} small />
              <GridBtn value="LB" label="Leg bye" disabled={isSubmitting} onClick={() => setShowExtrasSelection({ type: 'lb', label: 'Leg byes' })} small />
              <GridBtn value="5/7" label="Custom" disabled={isSubmitting} onClick={() => setShowSpecialRuns(true)} small />
              <GridBtn value="OUT" label="Wicket" disabled={isSubmitting} onClick={() => handleRecordBall(0, null, true)} small isDanger />

              <div className="col-span-2 bg-bg-secondary">
                <SideBtn
                  label="Net runs"
                  color="text-amber-300"
                  disabled={isSubmitting}
                  onClick={() => {
                    setSelectedNetRuns(null);
                    setSelectedPlayerRuns(null);
                    setShowNetSelection(true);
                  }}
                />
              </div>
              <div className="col-span-2 bg-bg-secondary">
                <SideBtn
                  label="Undo last ball"
                  color={balls.length > 0 && !isSubmitting ? "text-red-300" : "text-text-dim/40"}
                  disabled={balls.length === 0 || isSubmitting}
                  onClick={handleUndo}
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Batsman Selection Modal */}
      <AnimatePresence>
        {showBatsmanSelection && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/85 backdrop-blur-sm" onClick={() => setShowBatsmanSelection(null)} />
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="Select batter"
              className="relative bg-bg-secondary border border-border-strong rounded-2xl w-full max-w-sm max-h-[88dvh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-border-main shrink-0">
                <div>
                  <h3 className="text-lg font-bold text-text-primary">Select batter</h3>
                  <p className="text-xs text-text-dim mt-0.5">Choose the batter for this end</p>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setShowBatsmanSelection(null)}
                  className="w-11 h-11 -mr-2 text-text-dim hover:text-text-primary hover:bg-bg-surface rounded-lg flex items-center justify-center transition-colors"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="overflow-y-auto p-4 space-y-2 flex-1">
                {battingSquad
                  .filter(p => p.id !== match.strikerId && p.id !== match.nonStrikerId && !dismissedIds.has(p.id))
                  .map(p => (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => handleSelectNewBatsman(p)}
                      className="w-full min-h-[56px] p-3 bg-bg-elevated border border-border-main rounded-xl flex items-center gap-3 hover:bg-brand hover:text-black transition-colors group"
                    >
                      <div className="w-10 h-10 rounded-lg bg-bg-surface border border-border-main overflow-hidden shrink-0 flex items-center justify-center">
                        {p.photoUrl ? <img src={p.photoUrl} alt={p.name || ''} width={40} height={40} loading="lazy" className="w-full h-full object-cover" /> : <User size={16} />}
                      </div>
                      <div className="text-left flex-1 min-w-0">
                        <div className="font-semibold text-sm group-hover:text-black truncate">{p.name}</div>
                        <div className="text-xs text-text-dim group-hover:text-black/75 capitalize">{p.role}</div>
                      </div>
                    </button>
                  ))}
                {battingSquad.filter(p => p.id !== match.strikerId && p.id !== match.nonStrikerId && !dismissedIds.has(p.id)).length === 0 && (
                  <p className="text-sm text-text-dim text-center py-6">
                    No remaining batters in this team.
                  </p>
                )}
              </div>
              {!isMatchCompleted && balls.length > 0 && balls[0].isWicket && balls[0].innings === match.currentInnings && (
                <div className="p-4 border-t border-border-main shrink-0 pb-safe">
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => {
                      handleUndo();
                      setShowBatsmanSelection(null);
                    }}
                    className="w-full min-h-[44px] rounded-lg bg-red-500/15 text-red-300 border border-red-500/30 font-semibold text-sm hover:bg-red-500 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
                  >
                    <RotateCcw size={15} /> Revert wicket
                  </button>
                </div>
              )}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Bowler Selection Modal */}
      <AnimatePresence>
        {showBowlerSelection && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-0 bg-black/85 backdrop-blur-sm" onClick={() => setShowBowlerSelection(false)} />
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 16 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="Select bowler"
              className="relative bg-bg-secondary border border-border-strong rounded-2xl w-full max-w-sm max-h-[88dvh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-border-main shrink-0">
                <div>
                  <h3 className="text-lg font-bold text-text-primary">Select bowler</h3>
                  <p className="text-xs text-text-dim mt-0.5">Choose the next bowler</p>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setShowBowlerSelection(false)}
                  className="w-11 h-11 -mr-2 text-text-dim hover:text-text-primary hover:bg-bg-surface rounded-lg flex items-center justify-center transition-colors"
                >
                  <X size={20} />
                </button>
              </div>
              <div className="overflow-y-auto p-4 space-y-2 flex-1 pb-safe">
                {bowlingSquad
                  .filter(p => bowlingSquad.length > 1 ? p.id !== match.bowlerId : true)
                  .map(p => (
                    <button
                      type="button"
                      key={p.id}
                      onClick={() => handleSelectNewBowler(p)}
                      className="w-full min-h-[56px] p-3 bg-bg-elevated border border-border-main rounded-xl flex items-center gap-3 hover:bg-sky-500 hover:text-white transition-colors group"
                    >
                      <div className="w-10 h-10 rounded-lg bg-bg-surface border border-border-main overflow-hidden shrink-0 flex items-center justify-center">
                        {p.photoUrl ? <img src={p.photoUrl} alt={p.name || ''} width={40} height={40} loading="lazy" className="w-full h-full object-cover" /> : <User size={16} />}
                      </div>
                      <div className="text-left flex-1 min-w-0">
                        <div className="font-semibold text-sm group-hover:text-white truncate">{p.name}</div>
                        <div className="text-xs text-text-dim group-hover:text-white/80 capitalize">{p.role}</div>
                      </div>
                    </button>
                  ))}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Team Selection Modal */}
      <AnimatePresence>
        {showTeamSelector && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
              onClick={() => setShowTeamSelector(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="Select team"
              className="relative bg-bg-secondary border border-border-strong rounded-2xl w-full max-w-sm max-h-[88dvh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-border-main shrink-0">
                <div>
                  <h3 className="text-lg font-bold text-text-primary">
                    Select {showTeamSelector.type === 'batting' ? 'batting' : 'opponent'} team
                  </h3>
                  <p className="text-xs text-text-dim mt-0.5">Choose from tournament teams</p>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => setShowTeamSelector(null)}
                  className="w-11 h-11 -mr-2 text-text-dim hover:text-text-primary hover:bg-bg-surface rounded-lg flex items-center justify-center transition-colors"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="overflow-y-auto p-4 space-y-2 flex-1">
                {availableTeams.length > 0 ? (
                  availableTeams.map((team) => {
                    const isSelected =
                      (showTeamSelector.type === 'batting' && team.name === currentBatting) ||
                      (showTeamSelector.type === 'opponent' && team.name === currentOpponent);
                    return (
                      <button
                        type="button"
                        key={team.id}
                        onClick={() => updateTeamAssignment(team.id, team.name, showTeamSelector.type)}
                        className={`w-full min-h-[48px] px-4 py-3 rounded-xl border text-left flex items-center justify-between transition-colors ${
                          isSelected
                            ? 'bg-brand border-brand text-black font-semibold'
                            : 'bg-bg-elevated border-border-main text-text-primary hover:bg-bg-surface'
                        }`}
                      >
                        <span className="text-sm font-semibold truncate">{team.name}</span>
                        {isSelected && <Check size={16} className="shrink-0" />}
                      </button>
                    );
                  })
                ) : (
                  <div className="py-8 text-center bg-bg-elevated rounded-xl border border-dashed border-border-strong">
                    <p className="text-sm text-text-dim">No other teams found</p>
                  </div>
                )}
              </div>

              <div className="p-4 border-t border-border-main shrink-0 pb-safe">
                <button
                  type="button"
                  onClick={() => setShowTeamSelector(null)}
                  className="w-full min-h-[44px] rounded-lg border border-border-strong text-sm font-semibold text-text-primary hover:bg-bg-surface transition-colors"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Confirmation / Out Modal */}
      <AnimatePresence>
        {pendingBall && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
              onClick={() => setPendingBall(null)}
            />
            <motion.div
              id="out-modal"
              initial={{ opacity: 0, scale: 0.85, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 16 }}
              transition={{ type: "spring", damping: 24, stiffness: 360 }}
              role="dialog"
              aria-modal="true"
              aria-label="Confirm delivery"
              className="relative bg-bg-secondary border border-border-strong rounded-2xl w-full max-w-sm max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="overflow-y-auto p-5 sm:p-6 space-y-5 flex-1">
                <div className="flex flex-col items-center text-center gap-2">
                  <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${pendingBall.isWicket ? 'bg-red-500/15 text-red-300' : 'bg-brand-muted text-amber-300'}`}>
                    {pendingBall.isWicket ? <AlertTriangle size={24} /> : <Check size={24} />}
                  </div>
                  <h3 className="text-lg font-bold text-text-primary">
                    {pendingBall.isWicket ? 'Confirm wicket' : 'Confirm delivery'}
                  </h3>
                  <p className="text-sm text-text-secondary">
                    Record <span className="font-semibold text-text-primary">{pendingBall.isWicket ? 'wicket' : pluralize(pendingBall.runs, 'run')}</span>?
                  </p>
                </div>

                {pendingBall.isWicket && (
                  <div className="space-y-4">
                    {Object.keys(matchDismissalsSummary).length > 0 && (
                      <div className="p-3 bg-bg-elevated rounded-xl border border-border-main space-y-2">
                        <p className="text-xs font-medium text-text-dim text-center">Match dismissals</p>
                        <div className="flex flex-wrap gap-1.5 justify-center">
                          {Object.entries(matchDismissalsSummary).map(([type, count]) => (
                            <span key={type} className="px-2 py-0.5 bg-red-500/15 text-red-300 border border-red-500/30 rounded-md text-xs font-medium capitalize tabular-nums">
                              {type}: {count as number}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    <div className="space-y-1.5">
                      <label htmlFor="out-wicket-type" className="text-xs font-medium text-text-secondary block">Wicket type</label>
                      {match?.isFreeHit && (
                        <p className="text-xs text-amber-300">Free hit: only run out counts.</p>
                      )}
                      <div className="relative">
                        <select
                          id="out-wicket-type"
                          value={match?.isFreeHit ? 'run out' : (pendingBall.wicketType || 'bowled')}
                          onChange={e => {
                            const wType = e.target.value;
                            setPendingBall({
                              ...pendingBall,
                              wicketType: wType,
                              fielderId: null,
                              fielderName: null,
                              outBatsmanId: wType === 'run out' ? (match?.strikerId || null) : null
                            });
                          }}
                          className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-base text-text-primary outline-none focus:border-red-400 appearance-none cursor-pointer"
                        >
                          {match?.isFreeHit ? (
                            <option value="run out">Run out</option>
                          ) : (
                            <>
                              <option value="bowled">Bowled</option>
                              <option value="caught">Caught</option>
                              <option value="lbw">LBW</option>
                              <option value="run out">Run out</option>
                              <option value="stumped">Stumped</option>
                              <option value="hit wicket">Hit wicket</option>
                            </>
                          )}
                        </select>
                        <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                      </div>
                    </div>

                    {['caught', 'run out', 'stumped'].includes(pendingBall.wicketType || 'bowled') && (
                      <div className="space-y-1.5">
                        <label htmlFor="out-fielder" className="text-xs font-medium text-text-secondary block">Fielder (optional)</label>
                        <div className="relative">
                          <select
                            id="out-fielder"
                            value={pendingBall.fielderId || ''}
                            onChange={e => {
                              const fielder = bowlingSquad.find(p => p.id === e.target.value);
                              setPendingBall({ ...pendingBall, fielderId: fielder?.id || null, fielderName: fielder?.name || null });
                            }}
                            className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-red-400 appearance-none cursor-pointer"
                          >
                            <option value="">Select fielder</option>
                            {bowlingSquad.map(p => (
                              <option key={p.id} value={p.id}>{p.name}</option>
                            ))}
                          </select>
                          <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                        </div>
                      </div>
                    )}

                    {pendingBall.wicketType === 'run out' && (
                      <div className="space-y-4">
                        <div className="space-y-1.5">
                          <label htmlFor="out-batter" className="text-xs font-medium text-text-secondary block">Batter dismissed</label>
                          <div className="relative">
                            <select
                              id="out-batter"
                              value={pendingBall.outBatsmanId || match?.strikerId || ''}
                              onChange={e => setPendingBall({ ...pendingBall, outBatsmanId: e.target.value })}
                              className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-red-400 appearance-none cursor-pointer"
                            >
                              {match?.strikerId && (
                                <option value={match.strikerId}>{match.strikerName} (Striker)</option>
                              )}
                              {match?.nonStrikerId && (
                                <option value={match.nonStrikerId}>{match.nonStrikerName} (Non-striker)</option>
                              )}
                            </select>
                            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <label htmlFor="out-runs" className="text-xs font-medium text-text-secondary block">Completed runs</label>
                          <div className="relative">
                            <select
                              id="out-runs"
                              value={pendingBall.runs || 0}
                              onChange={e => setPendingBall({ ...pendingBall, runs: Number(e.target.value) })}
                              className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-red-400 appearance-none cursor-pointer"
                            >
                              <option value={0}>0 runs</option>
                              <option value={1}>1 run</option>
                              <option value={2}>2 runs</option>
                              <option value={3}>3 runs</option>
                              <option value={4}>4 runs</option>
                            </select>
                            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                          </div>
                        </div>
                        <div className="space-y-3 pt-1">
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-text-secondary block">Credit runs to</label>
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => setPendingBall({ ...pendingBall, extraType: null })}
                                className={`min-h-[44px] rounded-lg border text-sm font-semibold transition-colors ${!pendingBall.extraType ? 'bg-brand-muted border-brand-border text-amber-300' : 'bg-bg-elevated border-border-main text-text-secondary hover:bg-bg-surface'}`}
                              >
                                Batter
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingBall({ ...pendingBall, extraType: pendingBall.extraType || 'bye' })}
                                className={`min-h-[44px] rounded-lg border text-sm font-semibold transition-colors ${pendingBall.extraType ? 'bg-brand-muted border-brand-border text-amber-300' : 'bg-bg-elevated border-border-main text-text-secondary hover:bg-bg-surface'}`}
                              >
                                Extras
                              </button>
                            </div>
                          </div>
                          {pendingBall.extraType && (
                            <div className="space-y-1.5">
                              <label htmlFor="out-extra-type" className="text-xs font-medium text-text-secondary block">Extra type</label>
                              <div className="relative">
                                <select
                                  id="out-extra-type"
                                  value={pendingBall.extraType}
                                  onChange={e => setPendingBall({ ...pendingBall, extraType: e.target.value as any })}
                                  className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                                >
                                  <option value="wide">Wide (WD)</option>
                                  <option value="nb">No ball (NB)</option>
                                  <option value="lb">Leg bye (LB)</option>
                                  <option value="bye">Bye (B)</option>
                                </select>
                                <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {!pendingBall.isWicket && pendingBall.runs > 0 && (
                  <div className="space-y-1.5">
                    <label htmlFor="out-region" className="text-xs font-medium text-text-secondary block">Shot region (optional)</label>
                    <div className="relative">
                      <select
                        id="out-region"
                        value={pendingBall.region || ''}
                        onChange={e => setPendingBall({ ...pendingBall, region: e.target.value })}
                        className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                      >
                        <option value="">Select region</option>
                        <option value="Third Man">Third Man</option>
                        <option value="Point">Point</option>
                        <option value="Covers">Covers</option>
                        <option value="Mid Off">Mid Off</option>
                        <option value="Straight">Straight</option>
                        <option value="Long On">Long On</option>
                        <option value="Mid Wicket">Mid Wicket</option>
                        <option value="Square Leg">Square Leg</option>
                        <option value="Fine Leg">Fine Leg</option>
                      </select>
                      <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary" aria-hidden="true" />
                    </div>
                  </div>
                )}

                {pendingBall.isWicket && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label htmlFor="out-notes" className="text-xs font-medium text-text-secondary block">Notes (optional)</label>
                      <input
                        id="out-notes"
                        type="text"
                        value={pendingBall.scorerNotes || ''}
                        onChange={e => setPendingBall({ ...pendingBall, scorerNotes: e.target.value })}
                        placeholder="e.g. Caught near boundary"
                        className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg px-3.5 text-sm text-text-primary outline-none focus:border-red-400"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-text-secondary block">Next batter on strike</label>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingBall({ ...pendingBall, nextStrikerType: 'incoming' })}
                          className={`min-h-[44px] px-2 rounded-lg border text-sm font-semibold transition-colors ${
                            (pendingBall.nextStrikerType || defaultNextStriker) === 'incoming'
                              ? 'bg-brand-muted border-brand-border text-amber-300'
                              : 'bg-bg-elevated border-border-main text-text-secondary hover:bg-bg-surface'
                          }`}
                        >
                          New batter
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingBall({ ...pendingBall, nextStrikerType: 'remaining' })}
                          className={`min-h-[44px] px-2 rounded-lg border text-sm font-semibold transition-colors ${
                            (pendingBall.nextStrikerType || defaultNextStriker) === 'remaining'
                              ? 'bg-brand-muted border-brand-border text-amber-300'
                              : 'bg-bg-elevated border-border-main text-text-secondary hover:bg-bg-surface'
                          }`}
                        >
                          Remaining
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex gap-3 p-4 border-t border-border-main bg-bg-secondary shrink-0 pb-safe">
                <button
                  type="button"
                  onClick={() => setPendingBall(null)}
                  className="flex-1 min-h-[44px] bg-bg-surface text-text-primary border border-border-strong rounded-lg font-semibold text-sm hover:bg-border-strong transition-colors flex items-center justify-center gap-1.5"
                >
                  <X size={16} /> Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    recordBall(
                      pendingBall.runs,
                      pendingBall.extraType,
                      pendingBall.isWicket,
                      pendingBall.region || null,
                      pendingBall.wicketType || 'bowled',
                      pendingBall.fielderId || null,
                      pendingBall.fielderName || null,
                      pendingBall.outBatsmanId || null,
                      pendingBall.scorerNotes || null,
                      pendingBall.nextStrikerType || null,
                      pendingBall.physicalRunsOverride ?? null
                    );
                    setPendingBall(null);
                  }}
                  className={`flex-1 min-h-[44px] rounded-lg font-semibold text-sm transition-colors flex items-center justify-center gap-1.5 ${pendingBall.isWicket ? 'bg-red-500 text-white hover:bg-red-600' : 'bg-brand text-black hover:bg-brand-hover'}`}
                >
                  <Check size={16} /> Confirm
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Match Settings Modal */}
      <AnimatePresence>
        {showSettings && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
              onClick={() => setShowSettings(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="Match settings"
              className="relative bg-bg-secondary border border-border-strong rounded-2xl w-full max-w-sm max-h-[88dvh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 py-4 border-b border-border-main shrink-0">
                <div>
                  <h3 className="text-lg font-bold text-text-primary">Match settings</h3>
                  <p className="text-xs text-text-dim mt-0.5">Configure teams and innings</p>
                </div>
                <button
                  type="button"
                  aria-label="Close match settings"
                  onClick={() => setShowSettings(false)}
                  className="w-11 h-11 -mr-2 text-text-dim hover:text-text-primary hover:bg-bg-surface rounded-lg flex items-center justify-center transition-colors"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="overflow-y-auto p-5 space-y-3 flex-1">
                {canChangeTeams ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowTeamSelector({ type: 'batting' })}
                      className="w-full min-h-[56px] px-4 py-3 bg-bg-elevated border border-border-main rounded-xl flex items-center justify-between hover:bg-bg-surface transition-colors"
                    >
                      <div className="flex flex-col items-start min-w-0">
                        <span className="text-xs text-text-dim">Current batting team</span>
                        <span className="text-sm font-semibold text-amber-300 truncate">{currentBatting}</span>
                      </div>
                      <ChevronDown size={16} className="text-text-secondary shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowTeamSelector({ type: 'opponent' })}
                      className="w-full min-h-[56px] px-4 py-3 bg-bg-elevated border border-border-main rounded-xl flex items-center justify-between hover:bg-bg-surface transition-colors"
                    >
                      <div className="flex flex-col items-start min-w-0">
                        <span className="text-xs text-text-dim">Current bowling team</span>
                        <span className="text-sm font-semibold text-text-primary truncate">{currentOpponent}</span>
                      </div>
                      <ChevronDown size={16} className="text-text-secondary shrink-0" />
                    </button>
                  </>
                ) : (
                  <div className="space-y-2">
                    <div className="w-full px-4 py-3 bg-bg-elevated/60 border border-border-main rounded-xl flex flex-col items-start min-w-0">
                      <span className="text-xs text-text-dim">Current batting team</span>
                      <span className="text-sm font-semibold text-amber-300 truncate">{currentBatting}</span>
                    </div>
                    <div className="w-full px-4 py-3 bg-bg-elevated/60 border border-border-main rounded-xl flex flex-col items-start min-w-0">
                      <span className="text-xs text-text-dim">Current bowling team</span>
                      <span className="text-sm font-semibold text-text-primary truncate">{currentOpponent}</span>
                    </div>
                  </div>
                )}

                <div className="pt-2">
                  {match.currentInnings === 1 && !isMatchCompleted ? (
                    <button
                      type="button"
                      onClick={nextInnings}
                      className="w-full min-h-[48px] bg-brand text-black rounded-xl font-semibold text-sm hover:bg-brand-hover transition-colors"
                    >
                      Start 2nd innings
                    </button>
                  ) : !isMatchCompleted ? (
                    <button
                      type="button"
                      onClick={() => setShowCompleteConfirm(true)}
                      className="w-full min-h-[48px] bg-red-500 text-white rounded-xl font-semibold text-sm hover:bg-red-600 transition-colors"
                    >
                      Complete match
                    </button>
                  ) : (
                    <div className="w-full min-h-[44px] flex items-center justify-center rounded-xl bg-bg-elevated border border-border-main text-xs font-medium text-text-secondary">
                      Match already finalized
                    </div>
                  )}
                </div>
              </div>

              <div className="p-4 border-t border-border-main shrink-0 pb-safe">
                <button
                  type="button"
                  onClick={() => setShowSettings(false)}
                  className="w-full min-h-[44px] rounded-lg border border-border-strong text-sm font-semibold text-text-primary hover:bg-bg-surface transition-colors"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Special Runs Selector */}
      <AnimatePresence>
        {showSpecialRuns && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
              onClick={() => setShowSpecialRuns(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="Special runs"
              className="relative bg-bg-secondary border border-border-strong rounded-2xl p-5 sm:p-6 w-full max-w-xs shadow-2xl space-y-5"
            >
              <div className="text-center space-y-1">
                <h3 className="text-lg font-bold text-text-primary">Special runs</h3>
                <p className="text-xs text-text-dim">Record rare scoring events</p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {[5, 7].map(run => (
                  <button
                    type="button"
                    key={run}
                    onClick={() => {
                      handleRecordBall(run);
                      setShowSpecialRuns(false);
                    }}
                    className="h-20 bg-bg-elevated border border-border-main rounded-xl flex flex-col items-center justify-center group hover:bg-brand transition-colors"
                  >
                    <span className="text-2xl font-bold tabular-nums text-text-primary group-hover:text-black">{run}</span>
                    <span className="text-xs text-text-dim group-hover:text-black/70">Runs</span>
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowSpecialRuns(false)}
                className="w-full min-h-[44px] rounded-lg border border-border-strong text-sm font-semibold text-text-primary hover:bg-bg-surface transition-colors"
              >
                Cancel
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Extras Runs Selector */}
      <AnimatePresence>
        {showExtrasSelection && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
              onClick={() => setShowExtrasSelection(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label={showExtrasSelection.label}
              className="relative bg-bg-secondary border border-border-strong rounded-2xl p-5 sm:p-6 w-full max-w-sm shadow-2xl space-y-5"
            >
              <div className="text-center space-y-1">
                <h3 className="text-lg font-bold text-text-primary">{showExtrasSelection.label}</h3>
                <p className="text-xs text-text-dim">
                  {showExtrasSelection.type === 'wide'
                    ? 'Extra runs taken (plus 1 penalty run for wide)'
                    : showExtrasSelection.type === 'nb'
                      ? 'Runs off bat (plus 1 penalty run for no ball)'
                      : 'How many runs were scored?'}
                </p>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {[0, 1, 2, 3, 4, 5, 6].map(run => (
                  <button
                    type="button"
                    key={run}
                    onClick={() => {
                      handleRecordBall(run, showExtrasSelection.type);
                      setShowExtrasSelection(null);
                    }}
                    className="h-14 bg-bg-elevated border border-border-main rounded-xl flex items-center justify-center font-bold tabular-nums text-lg text-text-primary hover:bg-brand hover:text-black transition-colors"
                  >
                    {run}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowExtrasSelection(null)}
                className="w-full min-h-[44px] rounded-lg border border-border-strong text-sm font-semibold text-text-primary hover:bg-bg-surface transition-colors"
              >
                Cancel
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Net Runs Modal */}
      <AnimatePresence>
        {showNetSelection && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
              onClick={() => setShowNetSelection(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="Indoor net runs"
              className="relative bg-bg-secondary border border-border-strong rounded-2xl w-full max-w-sm max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="overflow-y-auto p-5 sm:p-6 space-y-5 flex-1">
                <div className="text-center space-y-1">
                  <h3 className="text-lg font-bold text-text-primary">Indoor net runs</h3>
                  <p className="text-xs text-text-dim">Select net hit runs and player runs completed</p>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-medium text-text-secondary text-center block">Hit on net</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[1, 2, 3].map(n => (
                      <button
                        type="button"
                        key={`net-${n}`}
                        onClick={() => setSelectedNetRuns(n)}
                        className={`h-13 rounded-xl flex items-center justify-center font-bold tabular-nums text-lg transition-colors border ${
                          selectedNetRuns === n
                            ? 'bg-brand text-black border-brand'
                            : 'bg-bg-elevated border-border-strong text-text-primary hover:bg-bg-surface'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-medium text-text-secondary text-center block">Player runs</label>
                  <div className="grid grid-cols-4 gap-2">
                    {[0, 1, 2, 3, 4, 5, 6].map(n => (
                      <button
                        type="button"
                        key={`player-${n}`}
                        onClick={() => setSelectedPlayerRuns(n)}
                        className={`h-13 rounded-xl flex items-center justify-center font-bold tabular-nums text-lg transition-colors border ${
                          selectedPlayerRuns === n
                            ? 'bg-brand text-black border-brand'
                            : 'bg-bg-elevated border-border-strong text-text-primary hover:bg-bg-surface'
                        }`}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="min-h-[40px] rounded-lg bg-bg-elevated border border-border-main px-3.5 py-2 flex items-center justify-center text-center text-xs tabular-nums">
                  {selectedNetRuns !== null && selectedPlayerRuns !== null ? (
                    <span className="text-text-secondary">
                      Total: <span className="font-semibold text-amber-300">{pluralize(selectedNetRuns + selectedPlayerRuns, 'run')}</span>
                      {' · '}Legal ball
                      {' · '}Strike {selectedPlayerRuns % 2 !== 0 ? 'swaps' : 'stays'}
                    </span>
                  ) : (
                    <span className="text-text-dim">Select hit on net and player runs</span>
                  )}
                </div>
              </div>

              <div className="flex gap-3 p-4 border-t border-border-main bg-bg-secondary shrink-0 pb-safe">
                <button
                  type="button"
                  onClick={() => setShowNetSelection(false)}
                  className="flex-1 min-h-[44px] bg-bg-surface text-text-primary border border-border-strong rounded-lg font-semibold text-sm hover:bg-border-strong transition-colors flex items-center justify-center gap-1.5"
                >
                  <X size={16} /> Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedNetRuns === null || selectedPlayerRuns === null}
                  onClick={() => {
                    if (selectedNetRuns === null || selectedPlayerRuns === null) return;
                    const totalRuns = selectedNetRuns + selectedPlayerRuns;
                    handleRecordBall(totalRuns, null, false, `Net: ${selectedNetRuns}, Player: ${selectedPlayerRuns}`, selectedPlayerRuns);
                    setShowNetSelection(false);
                    setSelectedNetRuns(null);
                    setSelectedPlayerRuns(null);
                  }}
                  className={`flex-1 min-h-[44px] rounded-lg font-semibold text-sm transition-colors flex items-center justify-center gap-1.5 ${
                    selectedNetRuns !== null && selectedPlayerRuns !== null
                      ? 'bg-brand text-black hover:bg-brand-hover'
                      : 'bg-bg-surface text-text-dim cursor-not-allowed'
                  }`}
                >
                  <Check size={16} /> Confirm
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Complete Match Confirmation Modal */}
      <AnimatePresence>
        {showCompleteConfirm && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
              onClick={() => !loading && setShowCompleteConfirm(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="Complete match"
              className="relative bg-bg-secondary rounded-2xl w-full max-w-sm max-h-[90dvh] flex flex-col shadow-2xl border border-border-strong overflow-hidden"
            >
              <div className="overflow-y-auto p-5 sm:p-6 flex flex-col items-center text-center gap-3 flex-1">
                <div className="w-12 h-12 rounded-xl bg-brand-muted flex items-center justify-center text-amber-300">
                  <Trophy size={24} />
                </div>
                <h3 className="text-lg font-bold text-text-primary">Complete match?</h3>
                <p className="text-sm text-text-secondary leading-relaxed">
                  This finalizes the match result and updates career stats for all players. This action cannot be undone.
                </p>

                {potmCandidates.length > 0 && (
                  <div className="w-full text-left space-y-1.5 mt-2">
                    <label htmlFor="potm-select" className="text-xs font-medium text-text-secondary block">Player of the match</label>
                    <div className="relative">
                      <select
                        id="potm-select"
                        value={selectedPotmId || ''}
                        onChange={(e) => setSelectedPotmId(e.target.value)}
                        className="w-full min-h-[44px] appearance-none bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-brand cursor-pointer"
                      >
                        {potmCandidates.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({pluralize(c.runs, 'run')}, {pluralize(c.wickets, 'wkt')})
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-secondary pointer-events-none" aria-hidden="true" />
                    </div>
                  </div>
                )}
              </div>
              <div className="flex gap-3 p-4 border-t border-border-main bg-bg-secondary shrink-0 pb-safe">
                <button
                  type="button"
                  onClick={() => setShowCompleteConfirm(false)}
                  disabled={loading}
                  className="flex-1 min-h-[44px] bg-bg-surface hover:bg-border-strong border border-border-strong rounded-lg font-semibold text-sm text-text-primary disabled:opacity-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={completeMatch}
                  disabled={loading}
                  className="flex-1 min-h-[44px] bg-brand hover:bg-brand-hover text-black rounded-lg font-semibold text-sm disabled:opacity-50 transition-colors"
                >
                  {loading ? 'Finalizing...' : 'Finalize match'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* End Match Early Confirmation Modal */}
      <AnimatePresence>
        {confirmEndEarly && (
          <div className="fixed inset-0 z-[105] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
              onClick={() => setConfirmEndEarly(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="End match early"
              className="relative bg-bg-secondary rounded-2xl w-full max-w-sm shadow-2xl border border-border-strong overflow-hidden"
            >
              <div className="p-5 sm:p-6 flex flex-col items-center text-center gap-3">
                <div className="w-12 h-12 rounded-xl bg-red-500/15 flex items-center justify-center text-red-300 border border-red-500/30">
                  <AlertTriangle size={24} />
                </div>
                <h3 className="text-lg font-bold text-text-primary">End match early?</h3>
                <p className="text-sm text-text-secondary leading-relaxed">
                  The second innings has not been played yet. Ending now completes the match with only the first innings recorded and updates player stats. This cannot be undone.
                </p>
              </div>
              <div className="flex gap-3 p-4 border-t border-border-main bg-bg-secondary pb-safe">
                <button
                  type="button"
                  onClick={() => setConfirmEndEarly(false)}
                  disabled={loading}
                  className="flex-1 min-h-[44px] bg-bg-surface hover:bg-border-strong border border-border-strong rounded-lg font-semibold text-sm text-text-primary disabled:opacity-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmEndEarly(false);
                    completeMatch();
                  }}
                  disabled={loading}
                  className="flex-1 min-h-[44px] bg-red-600 hover:bg-red-500 text-white rounded-lg font-semibold text-sm disabled:opacity-50 transition-colors"
                >
                  {loading ? 'Ending...' : 'End match'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Share Modal */}
      <AnimatePresence>
        {showShareModal && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
              onClick={() => setShowShareModal(false)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              role="dialog"
              aria-modal="true"
              aria-label="Share live link"
              className="relative bg-bg-secondary border border-border-strong rounded-2xl p-6 w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-2xl text-center space-y-5"
            >
              <button
                type="button"
                aria-label="Close share modal"
                onClick={() => setShowShareModal(false)}
                className="absolute top-3 right-3 w-11 h-11 text-text-dim hover:text-text-primary hover:bg-bg-surface rounded-lg flex items-center justify-center transition-colors"
              >
                <X size={20} />
              </button>

              <div className="w-14 h-14 bg-brand-muted text-amber-300 rounded-xl flex items-center justify-center mx-auto border border-brand-border">
                <Share2 size={26} />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold text-text-primary">
                  Share live link
                </h2>
                <p className="text-text-dim text-sm leading-relaxed">
                  Share the live scorecard with viewers without edit access.
                </p>
              </div>
              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handleWhatsAppShare}
                  className="w-full min-h-[44px] bg-[#25D366] text-black rounded-lg font-semibold text-sm hover:bg-[#1ebe5a] transition-colors flex items-center justify-center gap-2"
                >
                  <MessageCircle size={18} /> Share via WhatsApp
                </button>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="w-full min-h-[44px] bg-bg-surface border border-border-strong text-text-primary rounded-lg font-semibold text-sm hover:bg-border-strong transition-colors flex items-center justify-center gap-2"
                >
                  {copiedLink ? <Check size={18} className="text-brand" /> : <Share2 size={18} />}
                  {copiedLink ? 'Link copied' : 'Copy read-only link'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function GridBtn({ value, label, onClick, small, isDanger, disabled }: { value: string, label?: string, onClick: () => void, small?: boolean, isDanger?: boolean, disabled?: boolean }) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.96 }}
      onClick={onClick}
      className={`min-h-[48px] sm:min-h-[58px] px-1 flex flex-col items-center justify-center bg-bg-secondary hover:bg-bg-elevated active:bg-bg-surface disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${
        isDanger ? 'text-red-300 hover:text-red-200' : 'text-text-primary'
      }`}
    >
      <span className={`${small ? 'text-base sm:text-lg' : 'text-xl sm:text-2xl'} font-bold tabular-nums leading-none`}>{value}</span>
      {label && (
        <span className={`text-xs font-medium mt-0.5 leading-none ${isDanger ? 'text-red-300/90' : 'text-text-dim'}`}>
          {label}
        </span>
      )}
    </motion.button>
  );
}

function SideBtn({ label, color = "text-text-secondary", disabled, onClick }: { label: string, color?: string, disabled?: boolean, onClick: () => void }) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.98 }}
      onClick={onClick}
      className={`min-h-[44px] sm:min-h-[50px] w-full flex items-center justify-center bg-bg-secondary hover:bg-bg-elevated active:bg-bg-surface disabled:cursor-not-allowed transition-colors ${color} font-semibold text-sm`}
    >
      {label}
    </motion.button>
  );
}
