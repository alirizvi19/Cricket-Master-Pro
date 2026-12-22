import React, { createContext, useContext, useState, useEffect, useMemo, useCallback } from 'react';
import {
  collection,
  query,
  where,
  getDocs,
  getDoc,
  addDoc,
  updateDoc,
  doc,
  deleteDoc,
  onSnapshot,
  writeBatch,
} from 'firebase/firestore';
import { db, auth, handleFirestoreError, OperationType } from './firebase';

export interface Notification {
  id: string;
  userId: string;
  title: string;
  message: string;
  matchId?: string;
  tournamentId?: string;
  teamId?: string;
  type: 'match_start' | 'match_scheduled' | 'general' | 'team_invite';
  read: boolean;
  createdAt: string;
}

interface NotificationsContextValue {
  notifications: Notification[];
  unreadCount: number;
  loading: boolean;
  markAsRead: (notificationId: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  deleteNotification: (notificationId: string) => Promise<void>;
  clearAll: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

/**
 * Creates notification documents in Firestore for all participants, organizer,
 * and scorers of a match when it goes live.
 */
export async function sendMatchStartNotifications(match: any, tournamentName: string) {
  try {
    const userIdsToNotify = new Set<string>();

    const tournamentPromise = match.tournamentId
      ? getDoc(doc(db, 'tournaments', match.tournamentId))
      : Promise.resolve(null);
    const teamAPlayersPromise = match.teamAId
      ? getDocs(query(collection(db, 'players'), where('teamId', '==', match.teamAId)))
      : Promise.resolve(null);
    const teamBPlayersPromise = match.teamBId
      ? getDocs(query(collection(db, 'players'), where('teamId', '==', match.teamBId)))
      : Promise.resolve(null);

    const [tournamentSnap, teamAPlayersSnap, teamBPlayersSnap] = await Promise.all([
      tournamentPromise,
      teamAPlayersPromise,
      teamBPlayersPromise,
    ]);

    if (tournamentSnap && tournamentSnap.exists()) {
      const tournamentData = tournamentSnap.data();
      if (tournamentData.organizerId) {
        userIdsToNotify.add(tournamentData.organizerId);
      }
      if (Array.isArray(tournamentData.scorers)) {
        tournamentData.scorers.forEach((scorerId: string) => {
          if (scorerId) userIdsToNotify.add(scorerId);
        });
      }
      if (Array.isArray(tournamentData.scorerIds)) {
        tournamentData.scorerIds.forEach((scorerId: string) => {
          if (scorerId) userIdsToNotify.add(scorerId);
        });
      }
    }

    teamAPlayersSnap?.docs.forEach((d) => {
      const pData = d.data();
      if (pData.userId) userIdsToNotify.add(pData.userId);
    });

    teamBPlayersSnap?.docs.forEach((d) => {
      const pData = d.data();
      if (pData.userId) userIdsToNotify.add(pData.userId);
    });

    const promises = Array.from(userIdsToNotify).map((userId) =>
      addDoc(collection(db, 'notifications'), {
        userId,
        title: 'Match is Live',
        message: `${match.teamAName || 'Team A'} vs ${match.teamBName || 'Team B'} is starting now in "${tournamentName}".`,
        matchId: match.id || '',
        tournamentId: match.tournamentId || '',
        type: 'match_start',
        read: false,
        createdAt: new Date().toISOString(),
      })
    );

    await Promise.all(promises);
  } catch (err) {
    console.error('Error sending match start notifications:', err);
  }
}

/**
 * Custom React Hook to listen and interact with a user's notifications in real-time.
 */
export function useNotifications(userId: string | undefined): NotificationsContextValue {
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!userId) {
      setNotifications([]);
      setLoading(false);
      return;
    }

    if (!auth.currentUser || auth.currentUser.uid !== userId) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const q = query(collection(db, 'notifications'), where('userId', '==', userId));

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: Notification[] = snapshot.docs.map(
          (docSnap) => ({ id: docSnap.id, ...docSnap.data() } as Notification)
        );

        list.sort((a, b) => {
          const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return timeB - timeA;
        });

        setNotifications(list);
        setLoading(false);
      },
      (err) => {
        console.error('Error listening to notifications:', err);
        setLoading(false);
        try {
          handleFirestoreError(err, OperationType.GET, 'notifications');
        } catch {
          // Swallow formatted error inside listener
        }
      }
    );

    return () => unsubscribe();
  }, [userId]);

  const markAsRead = useCallback(async (notificationId: string) => {
    try {
      await updateDoc(doc(db, 'notifications', notificationId), { read: true });
    } catch (err) {
      console.error('Error marking notification as read:', err);
    }
  }, []);

  const markAllAsRead = useCallback(async () => {
    try {
      const unreadNotifications = notifications.filter((n) => !n.read);
      if (unreadNotifications.length === 0) return;

      const batch = writeBatch(db);
      unreadNotifications.forEach((n) => {
        batch.update(doc(db, 'notifications', n.id), { read: true });
      });
      await batch.commit();
    } catch (err) {
      console.error('Error marking all notifications as read:', err);
    }
  }, [notifications]);

  const deleteNotification = useCallback(async (notificationId: string) => {
    try {
      await deleteDoc(doc(db, 'notifications', notificationId));
    } catch (err) {
      console.error('Error deleting notification:', err);
    }
  }, []);

  const clearAll = useCallback(async () => {
    try {
      if (notifications.length === 0) return;
      const batch = writeBatch(db);
      notifications.forEach((n) => {
        batch.delete(doc(db, 'notifications', n.id));
      });
      await batch.commit();
    } catch (err) {
      console.error('Error clearing notifications:', err);
    }
  }, [notifications]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  return useMemo(
    () => ({
      notifications,
      unreadCount,
      loading,
      markAsRead,
      markAllAsRead,
      deleteNotification,
      clearAll,
    }),
    [notifications, unreadCount, loading, markAsRead, markAllAsRead, deleteNotification, clearAll]
  );
}

export function NotificationsProvider({
  userId,
  children,
}: {
  userId: string | undefined;
  children: React.ReactNode;
}) {
  const value = useNotifications(userId);
  return React.createElement(NotificationsContext.Provider, { value }, children);
}

export function useSharedNotifications(): NotificationsContextValue {
  const ctx = useContext(NotificationsContext);
  if (!ctx) {
    throw new Error('useSharedNotifications must be used within a NotificationsProvider');
  }
  return ctx;
}
