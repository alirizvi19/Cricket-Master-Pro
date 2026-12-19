import React, { useState, useEffect, Suspense } from 'react';
import { db, handleFirestoreError, OperationType, storage } from '@/src/lib/firebase';
import { useAuth } from '@/src/lib/hooks';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { updateProfile } from 'firebase/auth';
import { ref, uploadString, getDownloadURL } from 'firebase/storage';
import { Camera, Save, User, Calendar, Mail, ArrowLeft, CheckCircle2, AlertCircle } from 'lucide-react';
import { Link, Navigate } from 'react-router-dom';
import Loading from '../components/Loading';
import { compressAndResizeFile } from '../lib/imageUtils';
import { lazyWithRetry } from '../lib/lazyWithRetry';

const ImageCropper = lazyWithRetry(() => import('../components/ImageCropper'));

export default function Profile() {
  const { user, loading: authLoading } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState({
    displayName: '',
    age: '',
    location: '',
    bio: '',
    photoUrl: '',
    playerRole: '',
  });
  const [playerStats, setPlayerStats] = useState<any>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [cropImageSrc, setCropImageSrc] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading) return;
    if (user) {
      fetchProfile();
    } else {
      setLoading(false);
    }
  }, [user, authLoading]);

  const fetchProfile = async () => {
    if (!user) return;
    try {
      const docSnap = await getDoc(doc(db, 'users', user.uid));
      if (docSnap.exists()) {
        const data = docSnap.data();
        setProfile({
          displayName: user.displayName || '',
          age: data.age || '',
          location: data.location || '',
          bio: data.bio || '',
          playerRole: data.playerRole || '',
          photoUrl: data.photoUrl || user.photoURL || '',
        });
        setPlayerStats({
          totalRuns: data.totalRuns || 0,
          totalWickets: data.totalWickets || 0,
          matchesPlayed: data.matchesPlayed || 0,
          highestScore: data.highestScore || 0,
          centuries: data.centuries || 0,
          halfCenturies: data.halfCenturies || 0,
          battingAverage: data.battingAverage || 0,
          strikeRate: data.strikeRate || 0,
          bestBowlingFigures: data.bestBowlingFigures || '',
          economyRate: data.economyRate || 0,
        });
      } else {
        setProfile((prev) => ({
          ...prev,
          displayName: user.displayName || '',
          photoUrl: user.photoURL || '',
        }));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      setStatusMessage({ type: 'error', text: 'Could not load profile.' });
    } finally {
      setLoading(false);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;

    setUploading(true);
    setStatusMessage({ type: 'success', text: 'Preparing image...' });
    try {
      const compressedSrc = await compressAndResizeFile(file, 1200, 0.82);
      setCropImageSrc(compressedSrc);
      setStatusMessage(null);
    } catch {
      const reader = new FileReader();
      reader.onload = () => {
        setCropImageSrc(reader.result as string);
        setStatusMessage(null);
      };
      reader.readAsDataURL(file);
    } finally {
      setUploading(false);
    }
    e.target.value = '';
  };

  const handleCropComplete = async (croppedImage: string) => {
    setCropImageSrc(null);
    if (!user) return;

    setUploading(true);
    setUploadProgress(10);
    setStatusMessage(null);

    const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number = 3000): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timeout')), timeoutMs);
        promise
          .then((res) => {
            clearTimeout(timer);
            resolve(res);
          })
          .catch((err) => {
            clearTimeout(timer);
            reject(err);
          });
      });

    try {
      let url = croppedImage;
      try {
        const storageRef = ref(storage, `users/${user.uid}/avatar`);
        await withTimeout(uploadString(storageRef, croppedImage, 'data_url'), 3000);
        setUploadProgress(70);
        url = await withTimeout(getDownloadURL(storageRef), 3000);
        setUploadProgress(90);
      } catch {
        setUploadProgress(80);
      }

      if (!url.startsWith('data:')) {
        await updateProfile(user, { photoURL: url });
      }
      await setDoc(doc(db, 'users', user.uid), { photoUrl: url }, { merge: true });
      setProfile((prev) => ({ ...prev, photoUrl: url }));
      setUploadProgress(100);
      setStatusMessage({ type: 'success', text: 'Photo updated.' });
    } catch (error) {
      console.error('Avatar upload failed:', error);
      setStatusMessage({ type: 'error', text: 'Upload failed. Please try again.' });
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;

    setSaving(true);
    setStatusMessage(null);
    try {
      await updateProfile(user, { displayName: profile.displayName });
      await setDoc(
        doc(db, 'users', user.uid),
        {
          displayName: profile.displayName,
          age: profile.age,
          location: profile.location,
          bio: profile.bio,
          playerRole: profile.playerRole,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      setStatusMessage({ type: 'success', text: 'Profile updated.' });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
      setStatusMessage({ type: 'error', text: 'Could not save profile changes.' });
    } finally {
      setSaving(false);
    }
  };

  if (authLoading || loading) return <Loading label="Loading profile..." />;
  if (!user) return <Navigate to="/login" replace />;

  return (
    <div className="max-w-5xl mx-auto px-4 md:px-6 pt-6 md:pt-8 pb-12 space-y-6">
      {cropImageSrc && (
        <Suspense fallback={<Loading label="Loading cropper..." />}>
          <ImageCropper
            imageSrc={cropImageSrc}
            onCropCompleteAction={handleCropComplete}
            onCancel={() => setCropImageSrc(null)}
            aspectRatio={1}
          />
        </Suspense>
      )}

      <header className="space-y-2 pb-5 border-b border-border-main">
        <Link
          to="/dashboard"
          className="min-h-[44px] inline-flex items-center gap-1.5 text-sm font-medium text-text-dim hover:text-text-primary transition-colors"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back
        </Link>
        <h1 className="text-2xl md:text-[32px] font-bold tracking-tight text-text-primary">
          Profile
        </h1>
        <p className="text-sm text-text-dim">Manage your details and player stats.</p>
      </header>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-lg border text-sm flex items-center gap-2 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
          role={statusMessage.type === 'error' ? 'alert' : 'status'}
        >
          {statusMessage.type === 'success' ? (
            <CheckCircle2 size={16} aria-hidden="true" />
          ) : (
            <AlertCircle size={16} aria-hidden="true" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Profile Summary */}
        <div className="space-y-4">
          <div className="bg-bg-secondary border border-border-main rounded-xl p-6 text-center space-y-4">
            <div className="relative inline-block">
              <div className="w-28 h-28 rounded-xl bg-bg-surface border border-border-strong overflow-hidden flex items-center justify-center">
                {uploading ? (
                  <div className="flex flex-col items-center justify-center gap-1.5">
                    <div className="w-6 h-6 border-2 border-brand border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs font-medium text-brand tabular-nums">{uploadProgress}%</span>
                  </div>
                ) : profile.photoUrl ? (
                  <img
                    src={profile.photoUrl}
                    alt={profile.displayName || 'Profile photo'}
                    width={112}
                    height={112}
                    loading="lazy"
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <User size={40} className="text-text-dim" aria-hidden="true" />
                )}
              </div>
              <label
                aria-label="Upload profile photo"
                title="Upload profile photo"
                className="absolute -bottom-2 -right-2 w-10 h-10 bg-brand hover:bg-brand-hover text-black rounded-lg cursor-pointer flex items-center justify-center transition-colors shadow"
              >
                <Camera size={18} aria-hidden="true" />
                <input
                  type="file"
                  className="hidden"
                  accept="image/*"
                  onChange={handlePhotoUpload}
                  disabled={uploading}
                />
              </label>
            </div>

            <div>
              <h2 className="text-lg font-semibold text-text-primary">
                {profile.displayName || 'Player'}
              </h2>
              <p className="text-xs text-text-dim mt-0.5 break-all">{user.email}</p>
            </div>

            <div className="pt-4 border-t border-border-main grid grid-cols-2 gap-3 text-center">
              <div>
                <div className="text-xs text-text-dim">Age</div>
                <div className="text-base font-semibold text-text-primary tabular-nums mt-0.5">
                  {profile.age || '—'}
                </div>
              </div>
              <div>
                <div className="text-xs text-text-dim">Location</div>
                <div className="text-base font-semibold text-text-primary truncate mt-0.5">
                  {profile.location || '—'}
                </div>
              </div>
            </div>
          </div>

          {playerStats && (
            <div className="bg-bg-secondary border border-border-main rounded-xl p-5 space-y-4">
              <h3 className="text-base font-semibold text-text-primary">Player stats</h3>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-bg-elevated border border-border-main rounded-lg p-3">
                  <div className="text-xs text-text-dim">Runs</div>
                  <div className="text-xl font-bold text-text-primary tabular-nums mt-0.5">
                    {playerStats.totalRuns || 0}
                  </div>
                  <div className="text-xs text-text-dim tabular-nums mt-1">
                    Avg {playerStats.battingAverage || 0} · SR {playerStats.strikeRate || 0}
                  </div>
                </div>
                <div className="bg-bg-elevated border border-border-main rounded-lg p-3">
                  <div className="text-xs text-text-dim">Wickets</div>
                  <div className="text-xl font-bold text-text-primary tabular-nums mt-0.5">
                    {playerStats.totalWickets || 0}
                  </div>
                  <div className="text-xs text-text-dim tabular-nums mt-1">
                    Best {playerStats.bestBowlingFigures || '—'}
                  </div>
                </div>
                <div className="bg-bg-elevated border border-border-main rounded-lg p-3">
                  <div className="text-xs text-text-dim">Matches</div>
                  <div className="text-xl font-bold text-text-primary tabular-nums mt-0.5">
                    {playerStats.matchesPlayed || 0}
                  </div>
                </div>
                <div className="bg-bg-elevated border border-border-main rounded-lg p-3">
                  <div className="text-xs text-text-dim">Highest score</div>
                  <div className="text-xl font-bold text-brand tabular-nums mt-0.5">
                    {playerStats.highestScore || 0}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Edit Form */}
        <div className="lg:col-span-2">
          <form
            onSubmit={handleSave}
            className="bg-bg-secondary border border-border-main rounded-xl p-5 sm:p-6 space-y-5"
          >
            <h2 className="text-lg md:text-xl font-semibold text-text-primary">Account details</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="profile-name" className="block text-xs font-medium text-text-secondary">
                  Name
                </label>
                <div className="relative">
                  <input
                    id="profile-name"
                    type="text"
                    value={profile.displayName}
                    onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
                    className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-main border border-border-main rounded-lg text-base text-text-primary focus:border-brand transition-colors"
                    placeholder="Your name"
                    required
                  />
                  <User size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-dim pointer-events-none" aria-hidden="true" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="profile-age" className="block text-xs font-medium text-text-secondary">
                  Age
                </label>
                <div className="relative">
                  <input
                    id="profile-age"
                    type="number"
                    value={profile.age}
                    onChange={(e) => setProfile({ ...profile, age: e.target.value })}
                    className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-main border border-border-main rounded-lg text-base text-text-primary tabular-nums focus:border-brand transition-colors"
                    placeholder="25"
                  />
                  <Calendar size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-dim pointer-events-none" aria-hidden="true" />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="profile-location" className="block text-xs font-medium text-text-secondary">
                  Location
                </label>
                <input
                  id="profile-location"
                  type="text"
                  value={profile.location}
                  onChange={(e) => setProfile({ ...profile, location: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 bg-bg-main border border-border-main rounded-lg text-base text-text-primary focus:border-brand transition-colors"
                  placeholder="City, Country"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="profile-role" className="block text-xs font-medium text-text-secondary">
                  Role
                </label>
                <select
                  id="profile-role"
                  value={profile.playerRole}
                  onChange={(e) => setProfile({ ...profile, playerRole: e.target.value })}
                  className="w-full min-h-[44px] px-3.5 bg-bg-main border border-border-main rounded-lg text-base text-text-primary focus:border-brand transition-colors"
                >
                  <option value="">Select role</option>
                  <option value="Batsman">Batter</option>
                  <option value="Bowling">Bowler</option>
                  <option value="All-rounder">All-rounder</option>
                </select>
              </div>

              <div className="space-y-1.5 md:col-span-2">
                <label htmlFor="profile-email" className="block text-xs font-medium text-text-secondary">
                  Email
                </label>
                <div className="relative">
                  <input
                    id="profile-email"
                    type="email"
                    value={user.email || ''}
                    disabled
                    className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-main rounded-lg text-base text-text-dim cursor-not-allowed"
                  />
                  <Mail size={16} className="absolute right-3 top-1/2 -translate-y-1/2 text-text-dim pointer-events-none" aria-hidden="true" />
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="profile-bio" className="block text-xs font-medium text-text-secondary">
                About you
              </label>
              <textarea
                id="profile-bio"
                value={profile.bio}
                onChange={(e) => setProfile({ ...profile, bio: e.target.value })}
                rows={4}
                className="w-full p-3.5 bg-bg-main border border-border-main rounded-lg text-base text-text-primary focus:border-brand transition-colors resize-none"
                placeholder="Share a bit about your playing experience..."
              />
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={saving}
                className="w-full sm:w-auto min-h-[44px] px-6 bg-brand hover:bg-brand-hover text-black rounded-lg text-sm font-semibold transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                <Save size={16} aria-hidden="true" />
                {saving ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
