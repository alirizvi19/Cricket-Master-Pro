import React, { useEffect, useState, useMemo } from 'react';
import { db } from '../lib/firebase';
import { collection, getDocs, doc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../lib/hooks';
import Loading from '../components/Loading';
import { Shield, Users, User, Search, ChevronLeft, ChevronRight, AlertCircle } from 'lucide-react';
import { Navigate } from 'react-router-dom';

export default function Admin() {
  const { user, isAdmin, loading: authLoading } = useAuth();
  const [users, setUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updating, setUpdating] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const ITEMS_PER_PAGE = 10;

  useEffect(() => {
    if (authLoading) return;
    if (isAdmin) {
      fetchUsers();
    } else {
      setLoading(false);
    }
  }, [isAdmin, authLoading]);

  const fetchUsers = async () => {
    setError(null);
    setLoading(true);
    try {
      const snap = await getDocs(collection(db, 'users'));
      setUsers(snap.docs.map((d) => ({ uid: d.id, ...d.data() })));
    } catch (err) {
      console.error('Error fetching users:', err);
      setError('Could not load users.');
    } finally {
      setLoading(false);
    }
  };

  const updateUserAccess = async (uid: string, accessRole: string) => {
    setUpdating(uid);
    setError(null);
    try {
      await updateDoc(doc(db, 'users', uid), { role: accessRole });
      setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, role: accessRole } : u)));
    } catch (err) {
      console.error('Error updating user:', err);
      setError('Could not update user role. Please try again.');
    } finally {
      setUpdating(null);
    }
  };

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        (u.email || '').toLowerCase().includes(q) ||
        (u.displayName || '').toLowerCase().includes(q)
    );
  }, [users, searchQuery]);

  const totalPages = Math.ceil(filteredUsers.length / ITEMS_PER_PAGE);

  const paginatedUsers = useMemo(() => {
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredUsers.slice(startIndex, startIndex + ITEMS_PER_PAGE);
  }, [filteredUsers, currentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery]);

  if (authLoading || loading) return <Loading label="Loading users..." />;
  if (!isAdmin) return <Navigate to="/dashboard" replace />;

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-6 pt-6 md:pt-8 pb-12 space-y-6">
      <header className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-border-main">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-brand">
            <Shield size={15} aria-hidden="true" />
            Admin
          </div>
          <h1 className="text-2xl md:text-[32px] font-bold tracking-tight text-text-primary">
            Users
          </h1>
          <p className="text-sm text-text-dim">
            Choose who can view, score, or manage tournaments.
          </p>
        </div>

        <div className="relative w-full md:w-80">
          <Search
            size={18}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-text-dim pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            placeholder="Search by name or email"
            aria-label="Search users"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full min-h-[44px] bg-bg-secondary border border-border-main rounded-lg pl-10 pr-4 text-base text-text-primary placeholder:text-text-dim focus:border-brand transition-colors"
          />
        </div>
      </header>

      {error && (
        <div
          className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-center gap-2"
          role="alert"
        >
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-2.5">
        {paginatedUsers.map((u) => (
          <div
            key={u.uid}
            className="bg-bg-secondary border border-border-main rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-full bg-bg-surface border border-border-main flex items-center justify-center overflow-hidden shrink-0">
                {u.photoUrl ? (
                  <img
                    src={u.photoUrl}
                    alt={u.displayName || 'User avatar'}
                    width={44}
                    height={44}
                    loading="lazy"
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <User size={18} className="text-text-secondary" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-text-primary truncate">
                  {u.displayName || 'Unknown user'}
                </h2>
                <p className="text-xs text-text-dim truncate">{u.email}</p>
                {u.playerRole && (
                  <span className="inline-block mt-1 px-2 py-0.5 bg-bg-surface border border-border-main text-text-secondary text-xs font-medium rounded">
                    {u.playerRole}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <label htmlFor={`role-${u.uid}`} className="text-xs font-medium text-text-dim">
                Role
              </label>
              <select
                id={`role-${u.uid}`}
                value={u.role || 'viewer'}
                onChange={(e) => updateUserAccess(u.uid, e.target.value)}
                disabled={updating === u.uid || u.email === user?.email}
                className="min-h-[44px] px-3 bg-bg-main border border-border-main rounded-lg text-base text-text-primary focus:border-brand disabled:opacity-50 transition-colors"
              >
                <option value="viewer">Viewer</option>
                <option value="scorer">Scorer</option>
                <option value="admin">Admin</option>
              </select>
            </div>
          </div>
        ))}

        {filteredUsers.length === 0 && (
          <div className="text-center py-14 bg-bg-secondary border border-dashed border-border-strong rounded-xl space-y-2">
            <Users size={36} className="mx-auto text-text-dim" aria-hidden="true" />
            <h3 className="text-base font-semibold text-text-primary">
              {searchQuery.trim() ? 'No matching users' : 'No users found'}
            </h3>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2 pt-4">
          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            aria-label="Previous page"
            className="w-11 h-11 inline-flex items-center justify-center border border-border-main bg-bg-secondary rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-elevated disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronLeft size={18} />
          </button>

          <span className="px-3 text-sm text-text-secondary tabular-nums">
            Page {currentPage} of {totalPages}
          </span>

          <button
            type="button"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage === totalPages}
            aria-label="Next page"
            className="w-11 h-11 inline-flex items-center justify-center border border-border-main bg-bg-secondary rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-elevated disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <ChevronRight size={18} />
          </button>
        </div>
      )}
    </div>
  );
}
