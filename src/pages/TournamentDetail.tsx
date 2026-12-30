// src/pages/TournamentDetail.tsx
import { db, handleFirestoreError, OperationType } from "@/src/lib/firebase";
import { useAuth } from "@/src/lib/hooks";
import { sendMatchStartNotifications } from "@/src/lib/notifications";
import { sortAndNumberMatches, getMatchNumberMap } from "@/src/lib/matchOrder";
import { getInningsTeams, getMatchResultText, isMatchAwaitingFinalization } from "@/src/lib/matchResult";
import { countsAsBallFaced, getBallOverIndex, isLegalBall, pluralize, formatOversLabel } from "@/src/lib/ballStats";
import { DismissalIcon, DuckIcon } from "../components/CricketIcons";
import { computeStandings, oversToBalls } from "@/src/lib/standings";
import {
  doc,
  getDoc,
  getDocFromCache,
  collection,
  query,
  where,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  arrayUnion,
  deleteDoc,
  arrayRemove,
  orderBy,
  onSnapshot,
  runTransaction,
  writeBatch,
} from "firebase/firestore";
import { commitOfflineSafe, isOfflineOrUnavailableError } from "@/src/lib/offlineWrite";
import React, { useState, useEffect, useRef, useMemo, Suspense } from "react";
import { lazyWithRetry, importWithRetry } from "@/src/lib/lazyWithRetry";
import { useParams, Link, useSearchParams } from "react-router-dom";
import {
  Users,
  Info,
  Settings,
  Plus,
  Trophy,
  ArrowLeft,
  UserPlus,
  UserMinus,
  Play,
  Calendar,
  Trash2,
  X,
  Edit,
  BarChart2,
  ChevronDown,
  ArrowUpDown,
  User,
  Activity,
  Camera,
  Share2,
  Link2,
  Check,
  MessageCircle,
  MapPin,
  AlertTriangle,
  Mail,
  FileSpreadsheet,
  FileDown,
  Star,
  Award,
  Target,
  Medal,
  Crown,
  TrendingUp,
  ShieldCheck,
  Lock,
  Globe,
  Copy,
  RefreshCw,
} from "lucide-react";
import { compressAndResizeFile } from "../lib/imageUtils";
import StatusBadge from "../components/StatusBadge";
import Markdown from "react-markdown";
import { motion, AnimatePresence } from "motion/react";
import Loading from "../components/Loading";
import { useNavigate } from "react-router-dom";
import { ref, uploadBytes, uploadString, getDownloadURL } from "firebase/storage";
import { storage } from "@/src/lib/firebase";
import { getAccessToken, googleSignIn } from "@/src/lib/authGoogle";

const ImageCropper = lazyWithRetry(() => import("../components/ImageCropper"));
const MatchAnalyticsChart = lazyWithRetry(() => import("../components/MatchAnalyticsChart"));
const StandingsAnalyticsChart = lazyWithRetry(() =>
  import("../components/TournamentCharts").then((m) => ({ default: m.StandingsAnalyticsChart }))
);
const TournamentAwards = lazyWithRetry(() => import("../components/TournamentAwards"));
const PlayerPerformanceRadar = lazyWithRetry(() =>
  import("../components/TournamentCharts").then((m) => ({ default: m.PlayerPerformanceRadar }))
);
const WagonWheelChart = lazyWithRetry(() =>
  import("../components/TournamentCharts").then((m) => ({ default: m.WagonWheelChart }))
);
const WormChart = lazyWithRetry(() =>
  import("../components/TournamentCharts").then((m) => ({ default: m.WormChart }))
);
const PlayerComparisonRadar = lazyWithRetry(() =>
  import("../components/TournamentCharts").then((m) => ({ default: m.PlayerComparisonRadar }))
);

const getShareableUrl = (path: string) => {
  const { protocol, host } = window.location;
  // AI Studio uses -dev- for private development and -pre- for public shared apps
  // We want shared links to always use the public -pre- host if we are in the dev environment
  const shareableHost = host.replace("ais-dev-", "ais-pre-");
  return `${protocol}//${shareableHost}${path}`;
};

const generateInviteCode = (): string => {
  const bytes = new Uint8Array(18);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
};

const isUploadedImageDataUrl = (url?: string | null): boolean =>
  typeof url === "string" && url.trim().toLowerCase().startsWith("data:image");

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

export default function TournamentDetail() {
  const { id } = useParams();
  const { user, dbUser, isAdmin, userRole, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [tournament, setTournament] = useState<any>(null);
  const [teams, setTeams] = useState<any[]>([]);
  const [matches, setMatches] = useState<any[]>([]);
  const [usersMap, setUsersMap] = useState<Record<string, any>>({});
  const [togglingScorerId, setTogglingScorerId] = useState<string | null>(null);
  const [scorerError, setScorerError] = useState<string | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [inviteConfig, setInviteConfig] = useState<{ code: string; enabled: boolean; updatedAt?: string } | null>(null);
  const [loadingInviteConfig, setLoadingInviteConfig] = useState(false);
  const [savingInviteConfig, setSavingInviteConfig] = useState(false);
  const [inviteConfigError, setInviteConfigError] = useState<string | null>(null);
  const [inviteConfigSuccess, setInviteConfigSuccess] = useState<string | null>(null);
  const [copiedInviteLink, setCopiedInviteLink] = useState(false);
  const [joiningViaInvite, setJoiningViaInvite] = useState(false);
  const [joinInviteError, setJoinInviteError] = useState<string | null>(null);
  const [joinInviteSuccess, setJoinInviteSuccess] = useState<string | null>(null);
  const [dismissedPublicInviteModal, setDismissedPublicInviteModal] = useState(false);
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  const [memberError, setMemberError] = useState<string | null>(null);
  const backfilledTournamentIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!user) {
      setUsersMap({});
      return;
    }
    let cancelled = false;
    getDocs(collection(db, "users"))
      .then((snapshot) => {
        if (cancelled) return;
        const uMap: Record<string, any> = {};
        snapshot.docs.forEach((docSnap) => {
          uMap[docSnap.id] = { uid: docSnap.id, ...docSnap.data() };
        });
        setUsersMap(uMap);
      })
      .catch((err) => {
        console.error("Error fetching users map:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const mappedTeams = useMemo(() => {
    return teams.map((team) => {
      const mappedFullPlayers = (team.fullPlayers || []).map((p: any) => {
        const u = p.userId ? usersMap[p.userId] : null;
        if (u) {
          return {
            ...p,
            name: u.displayName || p.name,
            photoUrl: u.photoUrl || p.photoUrl,
          };
        }
        return p;
      });

      const mappedPlayers = (team.players || []).map((p: any) => {
        const u = p.userId ? usersMap[p.userId] : null;
        if (u) {
          return {
            ...p,
            name: u.displayName || p.name,
          };
        }
        return p;
      });

      return {
        ...team,
        fullPlayers: mappedFullPlayers,
        players: mappedPlayers,
      };
    });
  }, [teams, usersMap]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<
    "info" | "standings" | "teams" | "matches"
  >("standings");

  const [showTeamModal, setShowTeamModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsForm, setSettingsForm] = useState({
    name: "",
    location: "",
    startDate: "",
    endDate: "",
    logoUrl: "",
    status: "upcoming",
    isPublic: false,
    oversPerMatch: 20,
  });
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSuccess, setSettingsSuccess] = useState<string | null>(null);
  const [cropSettingsLogo, setCropSettingsLogo] = useState<string | null>(null);
  const [uploadingSettingsLogo, setUploadingSettingsLogo] = useState(false);
  const [showScorerJoinConfirmation, setShowScorerJoinConfirmation] =
    useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamShortName, setNewTeamShortName] = useState("");
  const [newTeamLogoUrl, setNewTeamLogoUrl] = useState("");
  const [newTeamColor, setNewTeamColor] = useState("#98D22C");
  const [isExporting, setIsExporting] = useState(false);
  const [isExportingPDF, setIsExportingPDF] = useState(false);

  const [searchParams, setSearchParams] = useSearchParams();

  const [joinConfirmation, setJoinConfirmation] = useState<{
    teamId: string;
    teamName: string;
    tournamentId: string;
  } | null>(null);

  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [cropTournamentLogo, setCropTournamentLogo] = useState<string | null>(null);

  const [uploadingNewTeamLogo, setUploadingNewTeamLogo] = useState(false);
  const [cropNewTeamLogo, setCropNewTeamLogo] = useState<string | null>(null);

  const toDateInputValue = (value?: string | null) => {
    if (!value) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "";
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, "0");
    const dd = String(parsed.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  };

  const loadInviteConfig = async () => {
    if (!id) return;
    setLoadingInviteConfig(true);
    setInviteConfigError(null);
    try {
      const inviteSnap = await getDoc(doc(db, "tournaments", id, "private", "invite"));
      if (inviteSnap.exists()) {
        const data = inviteSnap.data() as any;
        setInviteConfig({
          code: data.code || "",
          enabled: Boolean(data.enabled),
          updatedAt: data.updatedAt,
        });
      } else {
        setInviteConfig(null);
      }
    } catch (err) {
      console.error("Failed to load invite config:", err);
      setInviteConfigError("Could not load invite link settings.");
    } finally {
      setLoadingInviteConfig(false);
    }
  };

  const handleSaveInviteConfig = async (next: { code: string; enabled: boolean }, successMsg: string) => {
    if (!id) return;
    setSavingInviteConfig(true);
    setInviteConfigError(null);
    setInviteConfigSuccess(null);
    try {
      const payload = {
        code: next.code,
        enabled: next.enabled,
        updatedAt: new Date().toISOString(),
      };
      await setDoc(doc(db, "tournaments", id, "private", "invite"), payload);
      setInviteConfig(payload);
      setInviteConfigSuccess(successMsg);
    } catch (err) {
      console.error("Failed to save invite config:", err);
      setInviteConfigError("Could not update invite link. Please try again.");
    } finally {
      setSavingInviteConfig(false);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!id || !inviteConfig?.code) return;
    const link = getShareableUrl(`/tournament/${id}?invite=${inviteConfig.code}`);
    const ok = await copyTextToClipboard(link);
    if (ok) {
      setCopiedInviteLink(true);
      setTimeout(() => setCopiedInviteLink(false), 2000);
    } else {
      setInviteConfigError("Could not copy link. Please copy it manually.");
    }
  };

  const handleRemoveMember = async (memberUid: string) => {
    if (!id || !memberUid || removingMemberId) return;
    setRemovingMemberId(memberUid);
    setMemberError(null);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "tournaments", id), {
        memberIds: arrayRemove(memberUid),
      });
      batch.delete(doc(db, "tournaments", id, "inviteClaims", memberUid));
      await batch.commit();
      setTournament((prev: any) => {
        if (!prev) return prev;
        const prevList: string[] = Array.isArray(prev.memberIds) ? prev.memberIds : [];
        return { ...prev, memberIds: prevList.filter((uid) => uid !== memberUid) };
      });
    } catch (err) {
      console.error("Failed to remove member:", err);
      setMemberError("Could not remove member. Please try again.");
    } finally {
      setRemovingMemberId(null);
    }
  };

  const openSettingsModal = () => {
    if (!tournament) return;
    setSettingsForm({
      name: tournament.name || "",
      location: tournament.location || "",
      startDate: toDateInputValue(tournament.startDate),
      endDate: toDateInputValue(tournament.endDate),
      logoUrl: tournament.logoUrl || "",
      status: tournament.status || "upcoming",
      isPublic: Boolean(tournament.isPublic),
      oversPerMatch: Number(tournament.oversPerMatch) || 20,
    });
    setSettingsError(null);
    setSettingsSuccess(null);
    setInviteConfigError(null);
    setInviteConfigSuccess(null);
    setMemberError(null);
    setShowSettingsModal(true);
    loadInviteConfig();
  };

  const handleSettingsLogoSelect = async (file: File) => {
    setUploadingSettingsLogo(true);
    setSettingsError(null);
    try {
      const compressedSrc = await compressAndResizeFile(file, 800, 0.85);
      setCropSettingsLogo(compressedSrc);
    } catch (err) {
      console.error("Settings logo pre-compression failed:", err);
      setSettingsError("Could not read that image file. Please try another image.");
    } finally {
      setUploadingSettingsLogo(false);
    }
  };

  const handleApplySettingsLogoCrop = async (croppedImage: string) => {
    if (!id) return;
    setCropSettingsLogo(null);
    setUploadingSettingsLogo(true);
    setSettingsError(null);

    const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number = 3000): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Upload timed out")), timeoutMs);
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
    };

    try {
      let logoUrl = croppedImage;
      try {
        const storageRef = ref(storage, `tournaments/${id}/${Date.now()}_logo.jpg`);
        await withTimeout(uploadString(storageRef, croppedImage, "data_url"), 3000);
        logoUrl = await withTimeout(getDownloadURL(storageRef), 3000);
      } catch (storageError) {
        console.warn("Storage upload failed for settings logo, using data URI fallback:", storageError);
      }
      setSettingsForm((prev) => ({ ...prev, logoUrl }));
    } catch (err) {
      console.error("Settings logo apply failed:", err);
      setSettingsError("Could not prepare the logo image. Please try again.");
    } finally {
      setUploadingSettingsLogo(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setSettingsError(null);
    setSettingsSuccess(null);

    const trimmedName = settingsForm.name.trim();
    const trimmedLocation = settingsForm.location.trim();
    const parsedOvers = Math.round(Number(settingsForm.oversPerMatch));

    if (!trimmedName) {
      setSettingsError("Tournament name is required.");
      return;
    }
    if (trimmedName.length > 100) {
      setSettingsError("Tournament name must be 100 characters or fewer.");
      return;
    }
    if (trimmedLocation.length > 100) {
      setSettingsError("Location must be 100 characters or fewer.");
      return;
    }
    if (!Number.isFinite(parsedOvers) || parsedOvers < 1 || parsedOvers > 50) {
      setSettingsError("Overs per match must be between 1 and 50.");
      return;
    }
    if (settingsForm.startDate && settingsForm.endDate && settingsForm.endDate < settingsForm.startDate) {
      setSettingsError("End date cannot be earlier than start date.");
      return;
    }

    const payload: Record<string, any> = {
      name: trimmedName,
      location: trimmedLocation,
      startDate: settingsForm.startDate ? new Date(`${settingsForm.startDate}T00:00:00.000Z`).toISOString() : "",
      endDate: settingsForm.endDate ? new Date(`${settingsForm.endDate}T00:00:00.000Z`).toISOString() : "",
      logoUrl: settingsForm.logoUrl.trim() || null,
      status: settingsForm.status,
      isPublic: Boolean(settingsForm.isPublic),
      oversPerMatch: parsedOvers,
    };

    setSavingSettings(true);
    try {
      await updateDoc(doc(db, "tournaments", id), payload);
      setTournament((prev: any) => (prev ? { ...prev, ...payload } : prev));
      setSettingsSuccess("Settings saved successfully.");
    } catch (err: any) {
      console.error("Failed to save tournament settings:", err);
      setSettingsError(
        err?.message
          ? `Could not save settings: ${err.message}`
          : "Could not save tournament settings. Please check your permissions and try again."
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleApplyNewTeamLogoCrop = async (croppedImage: string) => {
    setCropNewTeamLogo(null);
    setUploadingNewTeamLogo(true);

    const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number = 3000): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("Timeout: Operation took too long."));
        }, timeoutMs);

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
    };

    try {
      let finalUrl = croppedImage;
      try {
        const storageRef = ref(storage, `teams/temp/${Date.now()}_logo.jpg`);
        await withTimeout(uploadString(storageRef, croppedImage, 'data_url'), 3000);
        finalUrl = await withTimeout(getDownloadURL(storageRef), 3000);
      } catch (err) {
        console.warn("Storage upload failed for new team logo base64 fallback:", err);
      }
      setNewTeamLogoUrl(finalUrl);
    } catch (e) {
      console.error("New team logo apply failed", e);
    } finally {
      setUploadingNewTeamLogo(false);
    }
  };

  const handleTournamentLogoSelect = async (file: File) => {
    setUploadingLogo(true);
    try {
      const compressedSrc = await compressAndResizeFile(file, 800, 0.85);
      setCropTournamentLogo(compressedSrc);
    } catch (err) {
      console.error("Tournament logo pre-compression failed, using standard reader instead:", err);
      try {
        const reader = new FileReader();
        reader.onload = (event) => {
          setCropTournamentLogo(event.target?.result as string);
        };
        reader.readAsDataURL(file);
      } catch (innerErr) {
        alert("Failed to read tournament logo image.");
      }
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleApplyLogoCrop = async (croppedImage: string) => {
    if (!id) return;
    setCropTournamentLogo(null);
    setUploadingLogo(true);

    const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number = 3000): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("Timeout: Operation took too long."));
        }, timeoutMs);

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
    };

    try {
      let logoUrl = croppedImage;
      try {
        const storageRef = ref(storage, `tournaments/${id}/${Date.now()}_logo.jpg`);
        await withTimeout(uploadString(storageRef, croppedImage, 'data_url'), 3000);
        logoUrl = await withTimeout(getDownloadURL(storageRef), 3000);
      } catch (storageError) {
        console.warn("Firebase Storage upload failed or timed out for tournament logo, using base64 data URI directly:", storageError);
      }

      await updateDoc(doc(db, "tournaments", id), { logoUrl });
      setTournament((prev: any) => ({ ...prev, logoUrl }));
    } catch (err) {
      console.error("Tournament logo save failed", err);
      alert("Failed to save tournament logo.");
    } finally {
      setUploadingLogo(false);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    const inviteCode = searchParams.get("invite")?.trim();
    if (inviteCode && !user) {
      const target = {
        pathname: window.location.pathname,
        search: window.location.search,
      };
      try {
        sessionStorage.setItem("cricmaster_pending_redirect", target.pathname + target.search);
      } catch {
        // Ignore storage errors in restricted browsing modes
      }
      navigate(`/login`, {
        replace: true,
        state: { from: target },
      });
      return;
    }
    if (inviteCode && user) {
      try {
        sessionStorage.removeItem("cricmaster_pending_redirect");
      } catch {
        // Ignore storage errors
      }
    }
    fetchTournamentData();
  }, [id, user, authLoading, searchParams]);

  useEffect(() => {
    if (authLoading) return;
    checkJoinLink();
  }, [id, user, authLoading, searchParams]);

  useEffect(() => {
    if (authLoading) return;
    if (tournament && searchParams.get("joinScorer") === "true") {
      if (!user) {
        // Redirect to login but keep the current URL as redirect target
        const currentUrl = encodeURIComponent(
          window.location.pathname + window.location.search,
        );
        navigate(`/login`, {
          state: {
            from: {
              pathname: window.location.pathname,
              search: window.location.search,
            },
          },
        });
        return;
      }
      if (
        user.uid !== tournament.organizerId &&
        (!tournament.scorers || !tournament.scorers.includes(user.uid))
      ) {
        setShowScorerJoinConfirmation(true);
      }
    }
  }, [tournament, user, authLoading, searchParams, navigate]);

  const checkJoinLink = async () => {
    if (authLoading) return;
    const joinTeamId = searchParams.get("joinTeam");
    if (joinTeamId) {
      if (!user) {
        navigate(`/login`, {
          state: {
            from: {
              pathname: window.location.pathname,
              search: window.location.search,
            },
          },
        });
        return;
      }

      // Clear the param
      const newParams = new URLSearchParams(searchParams);
      newParams.delete("joinTeam");
      setSearchParams(newParams);

      // Trigger join request modal
      try {
        const teamSnap = await getDoc(doc(db, "teams", joinTeamId));
        if (teamSnap.exists()) {
          setJoinConfirmation({
            teamId: joinTeamId,
            teamName: teamSnap.data().name,
            tournamentId: id || "",
          });
        }
      } catch (err) {
        console.error("Join link error:", err);
      }
    }
  };

  const handleConfirmJoinLink = async () => {
    if (!joinConfirmation || !user) return;
    try {
      await addDoc(collection(db, "joinRequests"), {
        teamId: joinConfirmation.teamId,
        tournamentId: joinConfirmation.tournamentId,
        userId: user.uid,
        userName: user.displayName || user.email?.split("@")[0],
        userPhotoUrl: dbUser?.photoUrl || user.photoURL || null,
        status: "pending",
        createdAt: new Date().toISOString(),
      });
      setJoinConfirmation(null);
      alert(`Successfully submitted request to join team "${joinConfirmation.teamName}"! The tournament organizer will review your request.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "joinRequests");
    }
  };

  const fetchTournamentData = async () => {
    if (!id) return;
    setAccessDenied(false);
    try {
      const docSnap = await getDoc(doc(db, "tournaments", id));

      if (!docSnap.exists()) {
        setTournament(null);
        setTeams([]);
        return;
      }

      setTournament({ id: docSnap.id, ...docSnap.data() });

      const teamsSnap = await getDocs(
        query(collection(db, "teams"), where("tournamentId", "==", id))
      );
      const teamsData = teamsSnap.docs.map((d) => ({
        id: d.id,
        ...d.data(),
      }));

      if (teamsData.length > 0) {
        const playerSnaps = await Promise.all(
          teamsData.map((team) =>
            getDocs(query(collection(db, "players"), where("teamId", "==", team.id)))
          )
        );
        const allPlayers: any[] = [];
        playerSnaps.forEach((snap) => {
          snap.docs.forEach((d) => allPlayers.push({ id: d.id, ...d.data() }));
        });

        const teamsWithPlayers = teamsData.map((team) => ({
          ...team,
          fullPlayers: allPlayers.filter((p) => p.teamId === team.id),
        }));
        setTeams(teamsWithPlayers);
      } else {
        setTeams(teamsData);
      }
    } catch (err: any) {
      if (err?.code === "permission-denied") {
        setAccessDenied(true);
        setTournament(null);
        setTeams([]);
      } else {
        handleFirestoreError(err, OperationType.GET, `tournaments/${id}`);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleJoinViaInvite = async () => {
    const inviteCode = searchParams.get("invite")?.trim();
    if (!id || !user || !inviteCode || joiningViaInvite) return;
    setJoiningViaInvite(true);
    setJoinInviteError(null);
    setJoinInviteSuccess(null);
    const wasAccessDenied = accessDenied || !tournament;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "tournaments", id, "inviteClaims", user.uid), {
        code: inviteCode,
        claimedAt: new Date().toISOString(),
      });
      batch.update(doc(db, "tournaments", id), {
        memberIds: arrayUnion(user.uid),
      });
      await batch.commit();

      try {
        sessionStorage.removeItem("cricmaster_pending_redirect");
      } catch {
        // Ignore storage errors
      }

      setDismissedPublicInviteModal(false);
      setTournament((prev: any) => {
        if (!prev) return prev;
        const prevMembers: string[] = Array.isArray(prev.memberIds) ? prev.memberIds : [];
        if (prevMembers.includes(user.uid)) return prev;
        return { ...prev, memberIds: [...prevMembers, user.uid] };
      });
      setJoinInviteSuccess(
        `You joined ${tournament?.name || "this tournament"} as a member.`
      );

      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("invite");
      setSearchParams(nextParams, { replace: true });
      setAccessDenied(false);
      if (wasAccessDenied) {
        setLoading(true);
      }
      await fetchTournamentData();
    } catch (err: any) {
      console.error("Failed to join via invite link:", err);
      const code = err?.code || "";
      if (code === "permission-denied") {
        setJoinInviteError(
          "Could not join: this invite link is invalid, expired, or has been turned off. Ask your organizer for a new link."
        );
      } else if (
        code === "unavailable" ||
        String(err?.message || "").toLowerCase().includes("offline") ||
        String(err?.message || "").toLowerCase().includes("network")
      ) {
        setJoinInviteError(
          "Could not join: check your internet connection and try again."
        );
      } else {
        setJoinInviteError(
          `Could not join tournament${code ? ` (${code})` : ""}. Please try again.`
        );
      }
    } finally {
      setJoiningViaInvite(false);
    }
  };

  // One-time-per-load additive backfill for existing tournaments when opened by organizer or admin
  useEffect(() => {
    if (authLoading || loading || !id || !tournament) return;
    const isTourneyOrganizer = Boolean(isAdmin || user?.uid === tournament.organizerId);
    if (!isTourneyOrganizer) return;
    if (backfilledTournamentIdRef.current === id) return;
    backfilledTournamentIdRef.current = id;

    const existingMemberIds = new Set<string>(
      Array.isArray(tournament.memberIds) ? tournament.memberIds.filter((u: any) => typeof u === "string") : []
    );
    const candidates = new Set<string>();
    if (typeof tournament.organizerId === "string" && tournament.organizerId) {
      candidates.add(tournament.organizerId);
    }
    if (Array.isArray(tournament.scorerIds)) {
      tournament.scorerIds.forEach((uid: any) => {
        if (typeof uid === "string" && uid) candidates.add(uid);
      });
    }
    if (Array.isArray(tournament.scorers)) {
      tournament.scorers.forEach((uid: any) => {
        if (typeof uid === "string" && uid) candidates.add(uid);
      });
    }
    teams.forEach((team: any) => {
      (team.fullPlayers || []).forEach((p: any) => {
        if (typeof p.userId === "string" && p.userId) candidates.add(p.userId);
      });
    });

    const missing = Array.from(candidates).filter((uid) => !existingMemberIds.has(uid));
    if (missing.length === 0) return;

    updateDoc(doc(db, "tournaments", id), {
      memberIds: arrayUnion(...missing),
    })
      .then(() => {
        setTournament((prev: any) => {
          if (!prev) return prev;
          const merged = Array.from(
            new Set([
              ...(Array.isArray(prev.memberIds) ? prev.memberIds : []),
              ...missing,
            ])
          );
          return { ...prev, memberIds: merged };
        });
      })
      .catch((err) => {
        console.error("Failed to backfill memberIds:", err);
      });
  }, [authLoading, loading, id, tournament?.id, isAdmin, user?.uid, teams]);

  useEffect(() => {
    if (!id || authLoading || !tournament?.id) {
      setMatches([]);
      return;
    }
    const matchesQ = query(
      collection(db, "matches"),
      where("tournamentId", "==", id),
    );
    const unsubscribe = onSnapshot(matchesQ, (snap) => {
      setMatches(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    }, (err) => {
      console.error("Error listening to matches:", err);
    });
    return () => unsubscribe();
  }, [id, authLoading, tournament?.id]);

  const [isAddingTeam, setIsAddingTeam] = useState(false);

  const handleAddTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id || !newTeamName) return;
    setIsAddingTeam(true);
    const path = "teams";
    try {
      const teamRef = await addDoc(collection(db, path), {
        name: newTeamName,
        shortName: newTeamShortName.trim() || null,
        logoUrl: newTeamLogoUrl.trim() || null,
        primaryColor: newTeamColor || null,
        tournamentId: id,
        players: [],
        createdAt: new Date().toISOString(),
      });
      setTeams([
        ...teams,
        { 
          id: teamRef.id, 
          name: newTeamName, 
          shortName: newTeamShortName.trim() || null,
          logoUrl: newTeamLogoUrl.trim() || null,
          primaryColor: newTeamColor || null,
          tournamentId: id, 
          players: [] 
        },
      ]);
      setNewTeamName("");
      setNewTeamShortName("");
      setNewTeamLogoUrl("");
      setNewTeamColor("#98D22C");
      setShowTeamModal(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setIsAddingTeam(false);
    }
  };

  if (loading || authLoading) return <Loading />;
  if (!tournament) {
    const inviteCodeParam = searchParams.get("invite")?.trim();
    if (accessDenied && inviteCodeParam && user) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[60vh] px-4">
          <div className="w-full max-w-md bg-bg-secondary border border-border-strong rounded-xl p-6 space-y-5 text-center">
            <div className="w-14 h-14 mx-auto bg-brand-muted border border-brand-border rounded-xl flex items-center justify-center text-brand">
              <Lock size={26} aria-hidden="true" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-text-primary">
                Join private tournament
              </h2>
              <p className="text-sm text-text-secondary">
                You were invited to view this tournament. Join as a member to see teams, matches, standings, and live scores.
              </p>
            </div>
            {joinInviteError && (
              <div
                className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs text-left"
                role="alert"
              >
                {joinInviteError}
              </div>
            )}
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleJoinViaInvite}
                disabled={joiningViaInvite}
                className="w-full min-h-[44px] px-5 bg-brand hover:bg-brand-hover text-black rounded-lg text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {joiningViaInvite ? "Joining..." : "Join tournament"}
              </button>
              <Link
                to="/dashboard"
                className="w-full min-h-[44px] px-5 bg-bg-surface hover:bg-border-strong border border-border-main text-text-primary rounded-lg text-sm font-medium inline-flex items-center justify-center transition-colors"
              >
                Back to dashboard
              </Link>
            </div>
          </div>
        </div>
      );
    }

    if (accessDenied) {
      return (
        <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-5 px-4 text-center">
          <div className="w-16 h-16 bg-bg-secondary rounded-full flex items-center justify-center border border-border-strong">
            <Lock size={28} className="text-text-dim" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl sm:text-2xl font-bold text-text-primary">
              Private tournament
            </h2>
            <p className="text-text-secondary text-sm max-w-xs mx-auto">
              Ask your organizer for an invite link to view this tournament.
            </p>
          </div>
          <Link
            to={user ? "/dashboard" : "/tournaments"}
            className="inline-flex items-center justify-center min-h-[44px] px-6 bg-brand text-black rounded-lg text-sm font-semibold hover:bg-brand-hover transition-colors"
          >
            {user ? "Return to dashboard" : "Browse public tournaments"}
          </Link>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-6">
        <div className="w-20 h-20 bg-white/5 rounded-full flex items-center justify-center border border-white/10 group">
          <Trophy
            size={40}
            className="text-white/20 group-hover:text-brand transition-colors"
          />
        </div>
        <div className="text-center space-y-2 px-4">
          <h2 className="text-xl sm:text-2xl font-bold text-text-primary">
            Tournament not found
          </h2>
          <p className="text-text-secondary text-sm max-w-xs mx-auto">
            The league you are looking for does not exist or has been archived.
          </p>
        </div>
        <Link
          to="/dashboard"
          className="inline-flex items-center justify-center min-h-[44px] px-6 bg-brand text-black rounded-lg text-sm font-semibold hover:bg-brand-hover transition-colors"
        >
          Return to dashboard
        </Link>
      </div>
    );
  }

  const handleConfirmScorerJoin = async () => {
    if (!id || !user) return;
    try {
      await updateDoc(doc(db, "tournaments", id), {
        scorers: arrayUnion(user.uid),
      });
      setShowScorerJoinConfirmation(false);
      fetchTournamentData();

      // Clear the param
      const newParams = new URLSearchParams(searchParams);
      newParams.delete("joinScorer");
      setSearchParams(newParams);
      alert("Successfully joined as a match scorer for this tournament!");
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `tournaments/${id}`);
    }
  };

  const handleCopyLink = async () => {
    try {
      const link = getShareableUrl(
        `${window.location.pathname}?joinScorer=true`,
      );
      const success = await copyTextToClipboard(link);
      if (success) {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2000);
      }
    } catch (err) {
      console.error("Failed to copy link:", err);
    }
  };

  const handleWhatsAppShare = () => {
    try {
      const link = getShareableUrl(
        `${window.location.pathname}?joinScorer=true`,
      );
      const text = `Join as a Scorer for ${tournament.name} on Antigravity Cricket: ${link}`;
      window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
    } catch (err) {
      console.error("Failed to share on WhatsApp:", err);
    }
  };

  const handleExportToSheets = async () => {
    try {
      if (!id) return;
      setIsExporting(true);
      let token = await getAccessToken();
      if (!token) {
        const result = await googleSignIn();
        if (result && result.accessToken) {
          token = result.accessToken;
        } else {
          setIsExporting(false);
          return;
        }
      }
      const { exportTournamentToSheets } = await importWithRetry(() => import("@/src/lib/exportToSheets"));
      const url = await exportTournamentToSheets(id, token);
      window.open(url, "_blank");
    } catch (err) {
      console.error("Export failed:", err);
      alert("Failed to export to Google Sheets");
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportToPDF = async () => {
    try {
      if (!id) return;
      setIsExportingPDF(true);
      const { exportTournamentToPDF } = await importWithRetry(() => import("@/src/lib/exportToPdf"));
      await exportTournamentToPDF(id);
    } catch (err) {
      console.error("PDF Export failed:", err);
      alert("Failed to export to PDF");
    } finally {
      setIsExportingPDF(false);
    }
  };

  const isOrganizer = isAdmin || user?.uid === tournament?.organizerId;
  const isLegacyScorer =
    isOrganizer ||
    userRole === 'scorer' ||
    Boolean(Array.isArray(tournament?.scorers) && tournament.scorers.includes(user?.uid));
  const scorerIds: string[] = Array.isArray(tournament?.scorerIds) ? tournament.scorerIds : [];
  const memberIds: string[] = Array.isArray(tournament?.memberIds) ? tournament.memberIds : [];
  const isTournamentScorer = Boolean(user?.uid && scorerIds.includes(user.uid));
  const isScorer = isLegacyScorer || isTournamentScorer;

  const handleAddMember = async (targetUserId: string) => {
    if (!id || !isOrganizer || !targetUserId) return;
    try {
      await updateDoc(doc(db, "tournaments", id), {
        memberIds: arrayUnion(targetUserId),
      });
      setTournament((prev: any) => {
        if (!prev) return prev;
        const prevList: string[] = Array.isArray(prev.memberIds) ? prev.memberIds : [];
        if (prevList.includes(targetUserId)) return prev;
        return { ...prev, memberIds: [...prevList, targetUserId] };
      });
    } catch (err) {
      console.error("Failed to add member to tournament:", err);
    }
  };

  const handleRemoveMemberIfOrphaned = async (targetUserId: string) => {
    if (!id || !isOrganizer || !targetUserId) return;
    if (targetUserId === tournament?.organizerId || scorerIds.includes(targetUserId)) return;
    try {
      await updateDoc(doc(db, "tournaments", id), {
        memberIds: arrayRemove(targetUserId),
      });
      setTournament((prev: any) => {
        if (!prev) return prev;
        const prevList: string[] = Array.isArray(prev.memberIds) ? prev.memberIds : [];
        return { ...prev, memberIds: prevList.filter((uid) => uid !== targetUserId) };
      });
    } catch (err) {
      console.error("Failed to remove orphaned member:", err);
    }
  };

  const handleToggleScorer = async (targetUserId: string) => {
    if (!id || !isOrganizer || !targetUserId || togglingScorerId) return;
    const isCurrentlyScorer = scorerIds.includes(targetUserId);
    if (!isCurrentlyScorer) {
      const isRegisteredPlayer = mappedTeams.some((t: any) =>
        (t.fullPlayers || []).some((p: any) => p.userId === targetUserId)
      );
      if (!isRegisteredPlayer) {
        setScorerError("Only a player linked to a user account in this tournament can be assigned as a scorer.");
        return;
      }
    }
    setScorerError(null);
    setTogglingScorerId(targetUserId);
    try {
      const updates: Record<string, any> = {
        scorerIds: isCurrentlyScorer ? arrayRemove(targetUserId) : arrayUnion(targetUserId),
      };
      if (!isCurrentlyScorer) {
        updates.memberIds = arrayUnion(targetUserId);
      }
      await updateDoc(doc(db, "tournaments", id), updates);
      setTournament((prev: any) => {
        if (!prev) return prev;
        const prevList: string[] = Array.isArray(prev.scorerIds) ? prev.scorerIds : [];
        const nextList = isCurrentlyScorer
          ? prevList.filter((uid) => uid !== targetUserId)
          : prevList.includes(targetUserId)
          ? prevList
          : [...prevList, targetUserId];
        const prevMembers: string[] = Array.isArray(prev.memberIds) ? prev.memberIds : [];
        const nextMembers =
          !isCurrentlyScorer && !prevMembers.includes(targetUserId)
            ? [...prevMembers, targetUserId]
            : prevMembers;
        return { ...prev, scorerIds: nextList, memberIds: nextMembers };
      });
    } catch (err: any) {
      console.error("Failed to update tournament scorer:", err);
      setScorerError("Could not update scorer permission. Please try again.");
    } finally {
      setTogglingScorerId(null);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 md:px-6 pt-5 md:pt-7 pb-12 space-y-6">
      {cropTournamentLogo && (
        <Suspense fallback={<Loading label="Loading cropper..." />}>
          <ImageCropper
            imageSrc={cropTournamentLogo}
            onCropCompleteAction={handleApplyLogoCrop}
            onCancel={() => setCropTournamentLogo(null)}
            aspectRatio={1}
          />
        </Suspense>
      )}
      {cropSettingsLogo && (
        <Suspense fallback={<Loading label="Loading cropper..." />}>
          <ImageCropper
            imageSrc={cropSettingsLogo}
            onCropCompleteAction={handleApplySettingsLogoCrop}
            onCancel={() => setCropSettingsLogo(null)}
            aspectRatio={1}
          />
        </Suspense>
      )}
      {cropNewTeamLogo && (
        <Suspense fallback={<Loading label="Loading cropper..." />}>
          <ImageCropper
            imageSrc={cropNewTeamLogo}
            onCropCompleteAction={handleApplyNewTeamLogoCrop}
            onCancel={() => setCropNewTeamLogo(null)}
            aspectRatio={1}
          />
        </Suspense>
      )}
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/dashboard"
          className="min-h-[44px] inline-flex items-center gap-2 text-sm font-medium text-text-dim hover:text-text-primary transition-colors"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back
        </Link>
        <StatusBadge status={tournament.status} />
      </div>

      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5 min-w-0">
          <div className="relative group/logo shrink-0 w-20 h-20 sm:w-24 sm:h-24 rounded-xl bg-bg-secondary border border-border-main flex items-center justify-center overflow-hidden">
            {tournament.logoUrl ? (
              <img
                src={tournament.logoUrl}
                alt={tournament.name || "Tournament logo"}
                width={96}
                height={96}
                loading="lazy"
                className="w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <Trophy size={30} className="text-text-dim" aria-hidden="true" />
            )}

            {isOrganizer && (
              <label
                aria-label={tournament.logoUrl ? "Update tournament logo" : "Upload tournament logo"}
                className="absolute inset-0 bg-black/75 opacity-0 group-hover/logo:opacity-100 focus-within:opacity-100 transition-opacity flex flex-col items-center justify-center cursor-pointer text-brand text-center select-none"
              >
                <Camera size={20} className="mb-1" aria-hidden="true" />
                <span className="text-xs font-medium leading-none">
                  {tournament.logoUrl ? "Update" : "Upload"}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      await handleTournamentLogoSelect(file);
                    }
                  }}
                />
              </label>
            )}

            {uploadingLogo && (
              <div className="absolute inset-0 bg-black/80 flex items-center justify-center">
                <div className="w-5 h-5 border-2 border-brand border-t-transparent rounded-full animate-spin" />
              </div>
            )}
          </div>

          <div className="space-y-2 min-w-0">
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-text-primary break-words">
              {tournament.name}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm text-text-dim">
              {tournament.location && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-bg-secondary rounded-md border border-border-main">
                  <MapPin size={13} aria-hidden="true" />
                  {tournament.location}
                </span>
              )}
              {tournament.organizerName && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-bg-secondary rounded-md border border-border-main">
                  <User size={13} aria-hidden="true" />
                  {tournament.organizerName}
                </span>
              )}
              {tournament.oversPerMatch && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-bg-secondary rounded-md border border-border-main tabular-nums">
                  {formatOversLabel(tournament.oversPerMatch)}
                </span>
              )}
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-bg-secondary rounded-md border border-border-main">
                {tournament.isPublic ? (
                  <>
                    <Globe size={13} aria-hidden="true" />
                    Public
                  </>
                ) : (
                  <>
                    <Lock size={13} aria-hidden="true" />
                    Private
                  </>
                )}
              </span>
              {isOrganizer && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-bg-secondary rounded-md border border-border-main tabular-nums">
                  <Users size={13} aria-hidden="true" />
                  {memberIds.length} {pluralize(memberIds.length, "member", "members")}
                </span>
              )}
            </div>
          </div>
        </div>

        {isOrganizer && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center p-1 bg-bg-secondary border border-border-main rounded-lg">
              <button
                type="button"
                onClick={openSettingsModal}
                aria-label="Tournament settings"
                title="Tournament settings"
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-text-dim hover:text-text-primary hover:bg-bg-surface rounded-md transition-colors"
              >
                <Settings className="w-4.5 h-4.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={handleExportToPDF}
                disabled={isExportingPDF}
                aria-label="Export to PDF"
                title="Export to PDF"
                className="min-h-[40px] px-2.5 text-text-secondary hover:text-red-300 hover:bg-bg-surface rounded-md transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 text-xs font-medium"
              >
                <FileDown className="w-4.5 h-4.5" aria-hidden="true" />
                <span className="hidden sm:inline">PDF</span>
              </button>
              <button
                type="button"
                onClick={handleExportToSheets}
                disabled={isExporting}
                aria-label="Export to Google Sheets"
                title="Export to Google Sheets"
                className="min-h-[40px] px-2.5 text-text-secondary hover:text-emerald-300 hover:bg-bg-surface rounded-md transition-colors disabled:opacity-50 inline-flex items-center gap-1.5 text-xs font-medium"
              >
                <FileSpreadsheet className="w-4.5 h-4.5" aria-hidden="true" />
                <span className="hidden sm:inline">Sheets</span>
              </button>
              <button
                type="button"
                onClick={handleCopyLink}
                aria-label="Copy scorer joining link"
                title="Copy scorer joining link"
                className="w-10 h-10 inline-flex items-center justify-center text-text-dim hover:text-brand hover:bg-bg-surface rounded-md transition-colors"
              >
                {copiedLink ? (
                  <Check className="w-4.5 h-4.5 text-brand" aria-hidden="true" />
                ) : (
                  <Link2 className="w-4.5 h-4.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={handleWhatsAppShare}
                aria-label="Share scorer link on WhatsApp"
                title="Share scorer link on WhatsApp"
                className="w-10 h-10 inline-flex items-center justify-center text-emerald-400 hover:bg-bg-surface rounded-md transition-colors"
              >
                <Share2 className="w-4.5 h-4.5" aria-hidden="true" />
              </button>
            </div>
            {tournament.status !== "completed" && (
              <button
                type="button"
                onClick={() => setShowTeamModal(true)}
                className="min-h-[44px] bg-brand hover:bg-brand-hover text-black px-5 rounded-lg text-sm font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Register team
              </button>
            )}
          </div>
        )}
      </header>

      {joinInviteSuccess && (
        <div
          className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-center justify-between gap-3"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2 text-sm font-medium">
            <Check size={18} className="shrink-0" aria-hidden="true" />
            <span>{joinInviteSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setJoinInviteSuccess(null)}
            aria-label="Dismiss message"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-emerald-500/15 transition-colors shrink-0"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      {user &&
        searchParams.get("invite")?.trim() &&
        !isOrganizer &&
        !memberIds.includes(user.uid) && (
          <>
            {!dismissedPublicInviteModal && (
              <div
                className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
                role="dialog"
                aria-modal="true"
                aria-labelledby="join-tournament-invite-title"
              >
                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.16 }}
                  className="w-full max-w-md bg-bg-secondary border border-border-strong rounded-2xl p-6 space-y-5 text-center shadow-2xl"
                >
                  <div className="w-14 h-14 mx-auto bg-brand-muted border border-brand-border rounded-xl flex items-center justify-center text-brand">
                    {tournament.isPublic ? (
                      <Users size={26} aria-hidden="true" />
                    ) : (
                      <Lock size={26} aria-hidden="true" />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <h2
                      id="join-tournament-invite-title"
                      className="text-xl font-bold text-text-primary"
                    >
                      Join {tournament.name || "tournament"}
                    </h2>
                    <p className="text-sm text-text-secondary">
                      Tap Join tournament below to be added as a member. You have not joined until you confirm.
                    </p>
                  </div>
                  {joinInviteError && (
                    <div
                      className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 text-xs text-left"
                      role="alert"
                    >
                      {joinInviteError}
                    </div>
                  )}
                  <div className="flex flex-col gap-2.5">
                    <button
                      type="button"
                      onClick={handleJoinViaInvite}
                      disabled={joiningViaInvite}
                      className="w-full min-h-[44px] px-5 bg-brand hover:bg-brand-hover text-black rounded-lg text-sm font-semibold transition-colors disabled:opacity-60"
                    >
                      {joiningViaInvite ? "Joining..." : "Join tournament"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissedPublicInviteModal(true)}
                      disabled={joiningViaInvite}
                      className="w-full min-h-[44px] px-5 bg-bg-surface hover:bg-border-strong border border-border-main text-text-primary rounded-lg text-sm font-medium transition-colors disabled:opacity-60"
                    >
                      Continue viewing
                    </button>
                  </div>
                </motion.div>
              </div>
            )}

            <div className="p-4 rounded-xl bg-bg-secondary border border-brand-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-text-primary">
                  You were invited to join {tournament.name || "this tournament"}
                </p>
                <p className="text-xs text-text-dim">
                  You are not a member yet. Click Join tournament to confirm.
                </p>
                {joinInviteError && (
                  <p className="text-xs text-red-300 pt-1" role="alert">{joinInviteError}</p>
                )}
              </div>
              <button
                type="button"
                onClick={handleJoinViaInvite}
                disabled={joiningViaInvite}
                className="min-h-[44px] px-5 bg-brand hover:bg-brand-hover text-black rounded-lg text-sm font-semibold shrink-0 disabled:opacity-60 transition-colors"
              >
                {joiningViaInvite ? "Joining..." : "Join tournament"}
              </button>
            </div>
          </>
        )}

      {user &&
        searchParams.get("invite")?.trim() &&
        !isOrganizer &&
        memberIds.includes(user.uid) &&
        !joinInviteSuccess && (
          <div
            className="p-4 rounded-xl bg-bg-secondary border border-border-main flex items-center justify-between gap-3"
            role="status"
          >
            <div className="flex items-center gap-2 text-sm text-text-secondary">
              <Check size={16} className="text-brand shrink-0" aria-hidden="true" />
              <span>You are already a member of this tournament.</span>
            </div>
            <button
              type="button"
              onClick={() => {
                const nextParams = new URLSearchParams(searchParams);
                nextParams.delete("invite");
                setSearchParams(nextParams, { replace: true });
              }}
              aria-label="Dismiss message"
              className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors shrink-0"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        )}

      {/* Tabs */}
      <div className="flex gap-1 sm:gap-2 overflow-x-auto no-scrollbar border-b border-border-main -mx-4 px-4 md:mx-0 md:px-0">
        <TabButton
          active={activeTab === "standings"}
          onClick={() => setActiveTab("standings")}
          icon={<BarChart2 size={16} aria-hidden="true" />}
          label="Standings"
        />
        <TabButton
          active={activeTab === "info"}
          onClick={() => setActiveTab("info")}
          icon={<Info size={16} aria-hidden="true" />}
          label="Overview"
        />
        <TabButton
          active={activeTab === "teams"}
          onClick={() => setActiveTab("teams")}
          icon={<Users size={16} aria-hidden="true" />}
          label="Teams"
        />
        <TabButton
          active={activeTab === "matches"}
          onClick={() => setActiveTab("matches")}
          icon={<Calendar size={16} aria-hidden="true" />}
          label="Matches"
        />
        <TabButton
          active={activeTab === ("analytics" as any)}
          onClick={() => setActiveTab("analytics" as any)}
          icon={<Award size={16} aria-hidden="true" />}
          label="Stats & Awards"
        />
      </div>

      <div className="pt-2 pb-6">
        {activeTab === "standings" && (
          <StandingsSection teams={mappedTeams} matches={matches} />
        )}
        {activeTab === "info" && (
          <InfoSection
            tournament={tournament}
            stats={{ teams: mappedTeams.length, matches: matches.length }}
          />
        )}
        {activeTab === "teams" && (
          <TeamsSection
            teams={mappedTeams}
            usersMap={usersMap}
            isOrganizer={isOrganizer}
            scorerIds={scorerIds}
            onToggleScorer={isOrganizer ? handleToggleScorer : undefined}
            togglingScorerId={togglingScorerId}
            scorerError={scorerError}
            onAddPlayer={fetchTournamentData}
            onAddTeam={() => setShowTeamModal(true)}
            onAddMember={isOrganizer ? handleAddMember : undefined}
            onRemoveMemberIfOrphaned={isOrganizer ? handleRemoveMemberIfOrphaned : undefined}
            tournamentId={id!}
            tournamentName={tournament?.name || ""}
          />
        )}
        {activeTab === "matches" && (
          <MatchesSection
            matches={matches}
            teams={mappedTeams}
            isOrganizer={isLegacyScorer}
            canScore={isScorer}
            tournamentId={id!}
            onUpdate={fetchTournamentData}
            defaultOvers={tournament.oversPerMatch}
            tournamentName={tournament?.name || ""}
          />
        )}
        {activeTab === ("analytics" as any) && (
          <TournamentAnalyticsSection teams={mappedTeams} matches={matches} />
        )}
      </div>

      {/* Join Request Confirmation Modal */}
      {joinConfirmation && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setJoinConfirmation(null)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Join team request"
            className="bg-bg-secondary border border-border-strong rounded-2xl p-5 sm:p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto shadow-2xl relative"
          >
            <button
              type="button"
              onClick={() => setJoinConfirmation(null)}
              aria-label="Close modal"
              className="absolute top-4 right-4 w-11 h-11 flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors"
            >
              <X size={20} />
            </button>
            <h2 className="text-xl font-bold mb-3 pr-10 text-text-primary">
              Join team request
            </h2>
            <div className="space-y-3 text-sm text-text-secondary">
              <p className="leading-relaxed">
                You have been invited to join <span className="text-amber-300 font-semibold">{joinConfirmation.teamName}</span> in <span className="text-text-primary font-semibold">{tournament?.name || "this tournament"}</span>.
              </p>
              <p className="text-xs text-text-dim">
                Confirming this request will notify the tournament organizer for approval.
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-3 mt-6">
              <button
                type="button"
                onClick={() => setJoinConfirmation(null)}
                className="flex-1 min-h-[44px] px-4 bg-bg-surface text-text-primary rounded-lg text-sm font-semibold hover:bg-border-strong transition-colors border border-border-main"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmJoinLink}
                className="flex-1 min-h-[44px] px-4 bg-brand text-black rounded-lg text-sm font-semibold hover:bg-brand-hover transition-colors"
              >
                Request to join
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Scorer Join Confirmation Modal */}
      {showScorerJoinConfirmation && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setShowScorerJoinConfirmation(false)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Join as match scorer"
            className="bg-bg-secondary border border-border-strong rounded-2xl p-5 sm:p-6 w-full max-w-md max-h-[90dvh] overflow-y-auto shadow-2xl relative"
          >
            <button
              type="button"
              onClick={() => setShowScorerJoinConfirmation(false)}
              aria-label="Close modal"
              className="absolute top-4 right-4 w-11 h-11 flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors"
            >
              <X size={20} />
            </button>
            <h2 className="text-xl font-bold mb-3 pr-10 text-text-primary">
              Join as match scorer
            </h2>
            <div className="space-y-3 text-sm text-text-secondary">
              <p className="leading-relaxed">
                You have been invited to join <span className="text-amber-300 font-semibold">{tournament?.name}</span> as a match scorer.
              </p>
              <p className="text-xs text-text-dim">
                You will be able to score live matches, update match statuses, and record stats for this tournament.
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row gap-3 mt-6">
              <button
                type="button"
                onClick={() => setShowScorerJoinConfirmation(false)}
                className="flex-1 min-h-[44px] px-4 bg-bg-surface text-text-primary rounded-lg text-sm font-semibold hover:bg-border-strong transition-colors border border-border-main"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmScorerJoin}
                className="flex-1 min-h-[44px] px-4 bg-brand text-black rounded-lg text-sm font-semibold hover:bg-brand-hover transition-colors"
              >
                Accept invite
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Add Team Modal */}
      {showTeamModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setShowTeamModal(false)}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.16 }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Register new team"
            className="bg-bg-secondary border border-border-strong rounded-2xl w-full max-w-md max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-border-main shrink-0">
              <h2 className="text-lg font-bold text-text-primary">
                Register new team
              </h2>
              <button
                type="button"
                onClick={() => setShowTeamModal(false)}
                aria-label="Close modal"
                className="w-11 h-11 -mr-2 flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleAddTeam} className="flex flex-col flex-1 min-h-0">
              <div className="overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="new-team-name" className="block text-xs font-medium text-text-secondary">
                    Team name
                  </label>
                  <input
                    id="new-team-name"
                    type="text"
                    value={newTeamName}
                    onChange={(e) => setNewTeamName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                    placeholder="e.g. Royal Challengers"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="new-team-abbr" className="block text-xs font-medium text-text-secondary">
                      Abbreviation
                    </label>
                    <input
                      id="new-team-abbr"
                      type="text"
                      value={newTeamShortName}
                      onChange={(e) => setNewTeamShortName(e.target.value.slice(0, 5))}
                      className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand text-center"
                      placeholder="RCB"
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="new-team-logo" className="text-xs font-medium text-text-secondary">
                        Team logo
                      </label>
                      <label className="text-xs font-semibold text-brand inline-flex items-center gap-1 cursor-pointer hover:underline">
                        <Camera size={13} aria-hidden="true" />
                        {uploadingNewTeamLogo ? "Uploading..." : "Upload"}
                        <input
                          type="file"
                          className="hidden"
                          accept="image/*"
                          disabled={uploadingNewTeamLogo}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              try {
                                const compressedSrc = await compressAndResizeFile(file, 800, 0.85);
                                setCropNewTeamLogo(compressedSrc);
                              } catch (err) {
                                const reader = new FileReader();
                                reader.onload = (event) => {
                                  setCropNewTeamLogo(event.target?.result as string);
                                };
                                reader.readAsDataURL(file);
                              }
                            }
                          }}
                        />
                      </label>
                    </div>
                    {isUploadedImageDataUrl(newTeamLogoUrl) ? (
                      <div className="min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={newTeamLogoUrl}
                            alt="Team logo preview"
                            width={32}
                            height={32}
                            className="w-8 h-8 rounded-md object-cover border border-border-main bg-bg-surface shrink-0"
                          />
                          <span className="text-sm text-text-primary truncate">Uploaded image</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setNewTeamLogoUrl("")}
                          className="text-xs font-medium text-text-secondary hover:text-red-300 transition-colors shrink-0"
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <div className="relative">
                        <input
                          id="new-team-logo"
                          type="url"
                          value={newTeamLogoUrl}
                          onChange={(e) => setNewTeamLogoUrl(e.target.value)}
                          className="w-full min-h-[44px] pl-3.5 pr-12 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                          placeholder="https://..."
                        />
                        {newTeamLogoUrl && (
                          <div className="absolute right-1.5 top-1.5 w-8 h-8 rounded-md overflow-hidden border border-border-main bg-bg-surface">
                            <img
                              src={newTeamLogoUrl}
                              alt="Team logo preview"
                              width={32}
                              height={32}
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-medium text-text-secondary">
                    Primary color
                  </label>
                  <div className="flex flex-wrap gap-2.5">
                    {[
                      "#98D22C",
                      "#3B82F6",
                      "#EF4444",
                      "#F59E0B",
                      "#10B981",
                      "#EC4899",
                      "#8B5CF6",
                      "#14B8A6",
                    ].map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={`Select color ${color}`}
                        onClick={() => setNewTeamColor(color)}
                        className={`w-9 h-9 rounded-full border-2 transition-transform ${
                          newTeamColor === color
                            ? "scale-110 border-white"
                            : "border-transparent hover:scale-105"
                        }`}
                        style={{ backgroundColor: color }}
                        title={color}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-3 px-5 sm:px-6 py-4 border-t border-border-main bg-bg-secondary shrink-0 pb-safe">
                <button
                  type="button"
                  onClick={() => setShowTeamModal(false)}
                  disabled={isAddingTeam}
                  className="flex-1 min-h-[44px] border border-border-strong rounded-lg font-semibold text-sm text-text-primary hover:bg-bg-surface disabled:opacity-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAddingTeam}
                  className="flex-1 min-h-[44px] bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover disabled:opacity-50 transition-colors"
                >
                  {isAddingTeam ? "Registering..." : "Register team"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Tournament Settings Modal */}
      <AnimatePresence>
        {showSettingsModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => !savingSettings && setShowSettingsModal(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-label="Tournament settings"
              className="bg-bg-secondary border border-border-strong rounded-2xl w-full max-w-lg max-h-[90dvh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-border-main shrink-0">
                <div>
                  <h2 className="text-lg font-bold text-text-primary">
                    Tournament settings
                  </h2>
                  <p className="text-xs text-text-dim mt-0.5">
                    Update details, schedule, status, and visibility.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !savingSettings && setShowSettingsModal(false)}
                  aria-label="Close settings"
                  disabled={savingSettings}
                  className="w-11 h-11 -mr-2 flex items-center justify-center rounded-lg text-text-dim hover:text-text-primary hover:bg-bg-surface transition-colors disabled:opacity-50"
                >
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleSaveSettings} className="flex flex-col flex-1 min-h-0">
                <div className="overflow-y-auto px-5 sm:px-6 py-4 space-y-4">
                  {settingsError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-200 flex items-start gap-2"
                    >
                      <AlertTriangle size={16} className="shrink-0 mt-0.5 text-red-300" aria-hidden="true" />
                      <span>{settingsError}</span>
                    </div>
                  )}
                  {settingsSuccess && (
                    <div
                      role="status"
                      className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-200 flex items-start gap-2"
                    >
                      <Check size={16} className="shrink-0 mt-0.5 text-emerald-300" aria-hidden="true" />
                      <span>{settingsSuccess}</span>
                    </div>
                  )}

                  {/* Logo editor */}
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-text-secondary">
                      Tournament logo
                    </label>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="w-16 h-16 rounded-xl bg-bg-elevated border border-border-main flex items-center justify-center overflow-hidden shrink-0">
                        {settingsForm.logoUrl ? (
                          <img
                            src={settingsForm.logoUrl}
                            alt="Tournament logo preview"
                            width={64}
                            height={64}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <Trophy size={24} className="text-text-dim" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-2">
                        {isUploadedImageDataUrl(settingsForm.logoUrl) ? (
                          <div className="min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg flex items-center text-sm text-text-primary">
                            Uploaded image
                          </div>
                        ) : (
                          <input
                            type="url"
                            value={settingsForm.logoUrl}
                            onChange={(e) => {
                              setSettingsForm((prev) => ({ ...prev, logoUrl: e.target.value }));
                              setSettingsSuccess(null);
                            }}
                            placeholder="Paste logo URL or upload an image"
                            aria-label="Tournament logo URL"
                            className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                          />
                        )}
                        <div className="flex flex-wrap gap-2">
                          <label className="min-h-[38px] px-3 rounded-lg bg-bg-surface border border-border-main text-xs font-semibold text-text-primary hover:bg-border-strong transition-colors inline-flex items-center gap-1.5 cursor-pointer">
                            <Camera size={14} aria-hidden="true" />
                            {uploadingSettingsLogo ? "Processing..." : "Upload logo"}
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              disabled={uploadingSettingsLogo || savingSettings}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (file) await handleSettingsLogoSelect(file);
                              }}
                            />
                          </label>
                          {settingsForm.logoUrl && (
                            <button
                              type="button"
                              onClick={() => {
                                setSettingsForm((prev) => ({ ...prev, logoUrl: "" }));
                                setSettingsSuccess(null);
                              }}
                              className="min-h-[38px] px-3 rounded-lg border border-border-main text-xs font-medium text-text-secondary hover:text-red-300 hover:border-red-500/40 transition-colors"
                            >
                              Remove logo
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Tournament name */}
                  <div className="space-y-1.5">
                    <label htmlFor="settings-name" className="block text-xs font-medium text-text-secondary">
                      Tournament name
                    </label>
                    <input
                      id="settings-name"
                      type="text"
                      maxLength={100}
                      required
                      value={settingsForm.name}
                      onChange={(e) => {
                        setSettingsForm((prev) => ({ ...prev, name: e.target.value }));
                        setSettingsSuccess(null);
                      }}
                      className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                      placeholder="Enter tournament name"
                    />
                  </div>

                  {/* Location */}
                  <div className="space-y-1.5">
                    <label htmlFor="settings-location" className="block text-xs font-medium text-text-secondary">
                      Location
                    </label>
                    <input
                      id="settings-location"
                      type="text"
                      maxLength={100}
                      value={settingsForm.location}
                      onChange={(e) => {
                        setSettingsForm((prev) => ({ ...prev, location: e.target.value }));
                        setSettingsSuccess(null);
                      }}
                      className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                      placeholder="City, venue, or stadium"
                    />
                  </div>

                  {/* Dates */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="settings-start-date" className="block text-xs font-medium text-text-secondary">
                        Start date
                      </label>
                      <input
                        id="settings-start-date"
                        type="date"
                        value={settingsForm.startDate}
                        onChange={(e) => {
                          setSettingsForm((prev) => ({ ...prev, startDate: e.target.value }));
                          setSettingsSuccess(null);
                        }}
                        className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="settings-end-date" className="block text-xs font-medium text-text-secondary">
                        End date
                      </label>
                      <input
                        id="settings-end-date"
                        type="date"
                        value={settingsForm.endDate}
                        onChange={(e) => {
                          setSettingsForm((prev) => ({ ...prev, endDate: e.target.value }));
                          setSettingsSuccess(null);
                        }}
                        className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                      />
                    </div>
                  </div>

                  {/* Status & Visibility */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="settings-status" className="block text-xs font-medium text-text-secondary">
                        Status
                      </label>
                      <div className="relative">
                        <select
                          id="settings-status"
                          value={settingsForm.status}
                          onChange={(e) => {
                            setSettingsForm((prev) => ({ ...prev, status: e.target.value }));
                            setSettingsSuccess(null);
                          }}
                          className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                        >
                          <option value="upcoming">Upcoming</option>
                          <option value="ongoing">Ongoing (Live)</option>
                          <option value="completed">Completed</option>
                        </select>
                        <ChevronDown
                          size={16}
                          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary"
                          aria-hidden="true"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="settings-visibility" className="block text-xs font-medium text-text-secondary">
                        Visibility
                      </label>
                      <div className="relative">
                        <select
                          id="settings-visibility"
                          value={settingsForm.isPublic ? "public" : "private"}
                          onChange={(e) => {
                            setSettingsForm((prev) => ({ ...prev, isPublic: e.target.value === "public" }));
                            setSettingsSuccess(null);
                          }}
                          className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                        >
                          <option value="private">Private (members &amp; invite link only)</option>
                          <option value="public">Public (visible to everyone)</option>
                        </select>
                        <ChevronDown
                          size={16}
                          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Overs per match */}
                  <div className="space-y-1.5">
                    <label htmlFor="settings-overs" className="block text-xs font-medium text-text-secondary">
                      Overs per match (default)
                    </label>
                    <input
                      id="settings-overs"
                      type="number"
                      min={1}
                      max={50}
                      required
                      value={settingsForm.oversPerMatch}
                      onChange={(e) => {
                        setSettingsForm((prev) => ({
                          ...prev,
                          oversPerMatch: e.target.value === "" ? 0 : Number(e.target.value),
                        }));
                        setSettingsSuccess(null);
                      }}
                      className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary tabular-nums outline-none focus:border-brand"
                    />
                  </div>

                  {/* Invite link section */}
                  <div className="pt-4 border-t border-border-main space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-text-primary">Invite link</h3>
                        <p className="text-xs text-text-dim">
                          Anyone signed in with this link can join as a viewer member.
                        </p>
                      </div>
                      {inviteConfig && (
                        <span
                          className={`px-2 py-0.5 rounded-md text-xs font-medium border shrink-0 ${
                            inviteConfig.enabled
                              ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                              : "bg-bg-surface text-text-dim border-border-main"
                          }`}
                        >
                          {inviteConfig.enabled ? "Active" : "Off"}
                        </span>
                      )}
                    </div>

                    {inviteConfigError && (
                      <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2" role="alert">
                        {inviteConfigError}
                      </p>
                    )}
                    {inviteConfigSuccess && (
                      <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2">
                        {inviteConfigSuccess}
                      </p>
                    )}

                    {loadingInviteConfig ? (
                      <p className="text-xs text-text-dim">Loading invite link...</p>
                    ) : !inviteConfig ? (
                      <button
                        type="button"
                        disabled={savingInviteConfig}
                        onClick={() =>
                          handleSaveInviteConfig(
                            { code: generateInviteCode(), enabled: true },
                            "Invite link created."
                          )
                        }
                        className="w-full min-h-[44px] px-4 bg-bg-elevated hover:bg-bg-surface border border-border-strong rounded-lg text-sm font-medium text-text-primary inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                      >
                        <Link2 size={15} aria-hidden="true" />
                        {savingInviteConfig ? "Creating..." : "Create invite link"}
                      </button>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            readOnly
                            aria-label="Invite link URL"
                            value={getShareableUrl(`/tournament/${id}?invite=${inviteConfig.code}`)}
                            className="flex-1 min-w-0 min-h-[44px] px-3 bg-bg-main border border-border-main rounded-lg text-xs text-text-secondary font-mono"
                          />
                          <button
                            type="button"
                            onClick={handleCopyInviteLink}
                            className="min-h-[44px] px-3.5 bg-bg-elevated hover:bg-bg-surface border border-border-strong rounded-lg text-xs font-semibold text-text-primary inline-flex items-center gap-1.5 shrink-0 transition-colors"
                          >
                            {copiedInviteLink ? (
                              <>
                                <Check size={14} className="text-brand" aria-hidden="true" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy size={14} aria-hidden="true" />
                                Copy
                              </>
                            )}
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={savingInviteConfig}
                            onClick={() =>
                              handleSaveInviteConfig(
                                { code: inviteConfig.code, enabled: !inviteConfig.enabled },
                                inviteConfig.enabled ? "Invite link turned off." : "Invite link turned on."
                              )
                            }
                            className="flex-1 min-w-[120px] min-h-[40px] px-3 bg-bg-surface hover:bg-border-strong border border-border-main rounded-lg text-xs font-medium text-text-primary transition-colors disabled:opacity-50"
                          >
                            {inviteConfig.enabled ? "Turn off link" : "Turn on link"}
                          </button>
                          <button
                            type="button"
                            disabled={savingInviteConfig}
                            onClick={() =>
                              handleSaveInviteConfig(
                                { code: generateInviteCode(), enabled: true },
                                "New invite link created. Previous links no longer work."
                              )
                            }
                            className="flex-1 min-w-[140px] min-h-[40px] px-3 bg-bg-surface hover:bg-border-strong border border-border-main rounded-lg text-xs font-medium text-text-primary inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                          >
                            <RefreshCw size={13} aria-hidden="true" />
                            Regenerate link
                          </button>
                        </div>
                        <p className="text-[11px] text-text-dim">
                          Regenerating creates a new link and immediately stops old links from working.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Members section */}
                  <div className="pt-4 border-t border-border-main space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-text-primary">
                        Members ({memberIds.length})
                      </h3>
                    </div>
                    {memberError && (
                      <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2" role="alert">
                        {memberError}
                      </p>
                    )}
                    {memberIds.length === 0 ? (
                      <p className="text-xs text-text-dim">No members yet.</p>
                    ) : (
                      <ul className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {memberIds.map((mUid) => {
                          const mUser = usersMap[mUid];
                          const isOrg = mUid === tournament.organizerId;
                          const isMemberScorer = scorerIds.includes(mUid);
                          const displayName = mUser?.displayName || mUser?.email || mUid;
                          return (
                            <li
                              key={mUid}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-bg-main border border-border-main"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-text-primary truncate">
                                  {displayName}
                                </p>
                                {mUser?.email && mUser?.displayName && (
                                  <p className="text-[11px] text-text-dim truncate">{mUser.email}</p>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {isOrg ? (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-brand-muted text-amber-300 border border-brand-border">
                                    Organizer
                                  </span>
                                ) : isMemberScorer ? (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-bg-surface text-text-secondary border border-border-main">
                                    Scorer
                                  </span>
                                ) : (
                                  <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-bg-surface text-text-dim border border-border-main">
                                    Member
                                  </span>
                                )}
                                {!isOrg && (
                                  <button
                                    type="button"
                                    disabled={removingMemberId === mUid}
                                    onClick={() => handleRemoveMember(mUid)}
                                    className="min-h-[32px] px-2.5 rounded-md text-xs font-medium text-red-300 hover:bg-red-500/10 border border-transparent hover:border-red-500/30 transition-colors disabled:opacity-50"
                                  >
                                    {removingMemberId === mUid ? "..." : "Remove"}
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    <p className="text-[11px] text-text-dim">
                      If a removed member is still ticked as a Scorer, untick them in the Teams tab to revoke access too.
                    </p>
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row gap-3 px-5 sm:px-6 py-4 border-t border-border-main bg-bg-secondary shrink-0 pb-safe">
                  <button
                    type="button"
                    onClick={() => setShowSettingsModal(false)}
                    disabled={savingSettings}
                    className="flex-1 min-h-[44px] px-4 rounded-lg border border-border-strong text-sm font-semibold text-text-primary hover:bg-bg-surface disabled:opacity-50 transition-colors"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingSettings || uploadingSettingsLogo}
                    className="flex-1 min-h-[44px] px-4 bg-brand text-black rounded-lg text-sm font-semibold hover:bg-brand-hover disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2"
                  >
                    {savingSettings ? (
                      <>
                        <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                        Saving...
                      </>
                    ) : (
                      "Save changes"
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function StatInput({
  label,
  value,
  onChange,
  type = "number",
  step,
  placeholder,
  readOnly,
}: {
  label: string;
  value: any;
  onChange?: (v: any) => void;
  type?: string;
  step?: string;
  placeholder?: string;
  readOnly?: boolean;
}) {
  if (readOnly) {
    return (
      <div className="space-y-1 bg-bg-elevated p-3.5 rounded-lg border border-border-main flex flex-col justify-center">
        <div className="text-xs font-medium text-text-dim">
          {label}
        </div>
        <div className="text-sm font-semibold text-text-primary tabular-nums mt-0.5">
          {value !== undefined && value !== "" ? value : "-"}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-medium text-text-secondary">
        {label}
      </label>
      <input
        type={type}
        step={step}
        value={value}
        onChange={(e) => onChange && onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-text-primary outline-none transition-colors text-sm tabular-nums focus:border-brand"
      />
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-[44px] px-3 sm:px-4 py-2.5 flex items-center gap-2 text-sm font-medium transition-colors border-b-2 shrink-0 whitespace-nowrap ${
        active
          ? "border-brand text-text-primary"
          : "border-transparent text-text-dim hover:text-text-primary"
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function InfoSection({ tournament, stats }: { tournament: any; stats: any }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      <div className="bg-bg-secondary border border-border-main rounded-xl p-5 space-y-5">
        <div className="flex items-center gap-3.5 pb-4 border-b border-border-main">
          <div className="w-10 h-10 bg-bg-surface border border-border-main rounded-lg flex items-center justify-center text-text-secondary shrink-0">
            <MapPin size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-medium text-text-dim">Location</h3>
            <p className="text-base font-semibold text-text-primary truncate">
              {tournament.location || "Location not set"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 bg-bg-surface border border-border-main rounded-lg flex items-center justify-center text-text-secondary shrink-0">
            <Calendar size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-medium text-text-dim">Start date</h3>
            <p className="text-base font-semibold text-text-primary tabular-nums">
              {tournament.startDate
                ? new Date(tournament.startDate).toLocaleDateString(undefined, {
                    dateStyle: "long",
                  })
                : "Date not set"}
            </p>
          </div>
        </div>
      </div>

      <div className="bg-bg-secondary border border-border-main rounded-xl p-5 space-y-5">
        <div className="flex items-center gap-3.5 pb-4 border-b border-border-main">
          <div className="w-10 h-10 bg-bg-surface border border-border-main rounded-lg flex items-center justify-center text-text-secondary shrink-0">
            <Users size={18} aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-xs font-medium text-text-dim">Teams</h3>
            <p className="text-base font-semibold text-text-primary tabular-nums">
              {stats.teams} registered
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 bg-bg-surface border border-border-main rounded-lg flex items-center justify-center text-text-secondary shrink-0">
            <Activity size={18} aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-xs font-medium text-text-dim">Status</h3>
            <div className="mt-1">
              <StatusBadge status={tournament.status} />
            </div>
          </div>
        </div>
      </div>

      <div className="bg-bg-secondary border border-border-main rounded-xl p-5 space-y-5">
        <div className="flex items-center gap-3.5 pb-4 border-b border-border-main">
          <div className="w-10 h-10 bg-bg-surface border border-border-main rounded-lg flex items-center justify-center text-text-secondary shrink-0">
            <Trophy size={18} aria-hidden="true" />
          </div>
          <div>
            <h3 className="text-xs font-medium text-text-dim">Matches</h3>
            <p className="text-base font-semibold text-text-primary tabular-nums">
              {stats.matches} scheduled
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 bg-bg-surface border border-border-main rounded-lg flex items-center justify-center text-text-secondary shrink-0">
            <User size={18} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-medium text-text-dim">Organizer</h3>
            <p className="text-base font-semibold text-text-primary truncate">
              {tournament.organizerName || "—"}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function StandingsSection({
  teams,
  matches,
}: {
  teams: any[];
  matches: any[];
}) {
  const [sortConfig, setSortConfig] = useState<{
    key: string;
    direction: "asc" | "desc";
  }>({ key: "points", direction: "desc" });

  const prevRankingsRef = useRef<{ [teamId: string]: number }>({});
  const [movedUpTeams, setMovedUpTeams] = useState<{ [teamId: string]: boolean }>({});

  const standings = useMemo(
    () => computeStandings(teams, matches),
    [teams, matches]
  );

  const sortedStandings = useMemo(
    () =>
      [...standings].sort((a: any, b: any) => {
        const aValue = a[sortConfig.key];
        const bValue = b[sortConfig.key];

        if (aValue === bValue) {
          if (sortConfig.key !== "points") {
            if (a.points !== b.points) return b.points - a.points;
          }
          return b.nrr - a.nrr;
        }

        return sortConfig.direction === "asc"
          ? aValue > bValue
            ? 1
            : -1
          : aValue < bValue
            ? 1
            : -1;
      }),
    [standings, sortConfig]
  );

  useEffect(() => {
    // Only detect rank changes if we are sorted by normal point basis
    if (sortConfig.key !== "points" || sortConfig.direction !== "desc") {
      return;
    }

    const currentRankings: { [teamId: string]: number } = {};
    const newlyMovedUp: { [teamId: string]: boolean } = {};

    sortedStandings.forEach((team, idx) => {
      currentRankings[team.id] = idx;
      const prevRank = prevRankingsRef.current[team.id];
      // Team exists in prev ranks and their index decreased (moved up the leaderboard)
      if (prevRank !== undefined && idx < prevRank) {
        newlyMovedUp[team.id] = true;
      }
    });

    if (Object.keys(newlyMovedUp).length > 0) {
      setMovedUpTeams(newlyMovedUp);
      const timer = setTimeout(() => {
        setMovedUpTeams({});
      }, 4000);
      prevRankingsRef.current = currentRankings;
      return () => clearTimeout(timer);
    } else {
      prevRankingsRef.current = currentRankings;
    }
  }, [sortedStandings, sortConfig]);

  const handleSort = (key: string) => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === "desc" ? "asc" : "desc",
    }));
  };

  const SortHeader = ({
    label,
    sortKey,
    align = "center",
  }: {
    label: string;
    sortKey: string;
    align?: "left" | "center" | "right";
  }) => (
    <th
      className={`py-3 px-2.5 sm:py-3.5 sm:px-4 cursor-pointer hover:bg-bg-surface/60 transition-colors group/header whitespace-nowrap ${align === "center" ? "text-center" : align === "right" ? "text-right" : "text-left"}`}
      onClick={() => handleSort(sortKey)}
    >
      <div
        className={`flex items-center gap-1 sm:gap-2 ${align === "center" ? "justify-center" : align === "right" ? "justify-end" : "justify-start"}`}
      >
        <span>{label}</span>
        <ArrowUpDown
          size={10}
          className={`transition-opacity ${sortConfig.key === sortKey ? "opacity-100 text-brand" : "opacity-20 group-hover/header:opacity-50"}`}
        />
      </div>
    </th>
  );

  const chartData = useMemo(
    () =>
      sortedStandings.map((t) => ({
        name: t.name,
        Points: t.points,
        NRR: Number(t.nrr.toFixed(3)),
      })),
    [sortedStandings]
  );

  return (
    <div className="space-y-6">
      {sortedStandings.length > 0 && (
        <div className="bg-bg-secondary p-5 sm:p-6 rounded-xl border border-border-main space-y-3">
          <div>
            <h3 className="text-base font-semibold text-text-primary">Standings chart</h3>
            <p className="text-xs text-text-dim mt-0.5">
              Points and net run rate by team
            </p>
          </div>
          <Suspense fallback={<Loading label="Loading chart..." />}>
            <StandingsAnalyticsChart chartData={chartData} />
          </Suspense>
        </div>
      )}

      <div className="bg-bg-secondary rounded-xl border border-border-main overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left tabular-nums">
            <thead>
              <tr className="text-xs font-semibold text-text-dim border-b border-border-main bg-bg-elevated/60">
                <th className="py-3.5 px-4">#</th>
                <SortHeader label="Team" sortKey="name" align="left" />
                <SortHeader label="P" sortKey="played" />
                <SortHeader label="W" sortKey="won" />
                <SortHeader label="L" sortKey="lost" />
                <SortHeader label="T" sortKey="tied" />
                <SortHeader label="NRR" sortKey="nrr" align="right" />
                <SortHeader label="Pts" sortKey="points" align="right" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border-main">
              {sortedStandings.map((team, idx) => (
                <tr
                  key={team.id}
                  className={`transition-colors hover:bg-bg-elevated/50 ${
                    movedUpTeams[team.id] ? "bg-brand-muted" : ""
                  }`}
                >
                  <td className="py-3.5 px-4">
                    <span
                      className={`w-7 h-7 rounded-md inline-flex items-center justify-center text-xs font-semibold ${
                        idx === 0 && sortConfig.key === "points" && sortConfig.direction === "desc"
                          ? "bg-brand text-black"
                          : "bg-bg-surface text-text-secondary"
                      }`}
                    >
                      {idx + 1}
                    </span>
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-9 h-9 rounded-lg items-center justify-center shrink-0 overflow-hidden border border-border-main hidden sm:flex bg-bg-surface"
                      >
                        {team.logoUrl ? (
                          <img
                            src={team.logoUrl}
                            alt={team.name}
                            width={36}
                            height={36}
                            loading="lazy"
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <span className="text-xs font-semibold text-text-primary">
                            {team.shortName || team.name.slice(0, 2)}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-text-primary truncate">
                            {team.name}
                          </span>
                          {team.shortName && (
                            <span className="text-xs px-1.5 py-0.5 rounded bg-bg-surface text-text-dim">
                              {team.shortName}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-text-dim">
                          {team.fullPlayers?.length || 0} players
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-3 text-center text-sm text-text-secondary">
                    {team.played}
                  </td>
                  <td className="py-3.5 px-3 text-center text-sm font-semibold text-emerald-300">
                    {team.won}
                  </td>
                  <td className="py-3.5 px-3 text-center text-sm text-text-secondary">
                    {team.lost}
                  </td>
                  <td className="py-3.5 px-3 text-center text-sm text-text-secondary">
                    {team.tied}
                  </td>
                  <td className="py-3.5 px-4 text-right text-sm font-medium">
                    <span className={team.nrr >= 0 ? "text-emerald-300" : "text-red-300"}>
                      {team.nrr > 0 ? "+" : ""}
                      {team.nrr.toFixed(3)}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right text-base font-bold text-text-primary">
                    {team.points}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {standings.length === 0 && (
          <div className="py-16 px-4 text-center space-y-2">
            <Trophy size={36} className="mx-auto text-text-dim" aria-hidden="true" />
            <div className="text-base font-semibold text-text-primary">No standings yet</div>
            <div className="text-sm text-text-dim">
              Complete matches to populate standings.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function TeamsSection({
  teams,
  usersMap,
  isOrganizer,
  scorerIds = [],
  onToggleScorer,
  togglingScorerId = null,
  scorerError = null,
  onAddPlayer,
  onAddTeam,
  onAddMember,
  onRemoveMemberIfOrphaned,
  tournamentId,
  tournamentName,
}: {
  teams: any[];
  usersMap: Record<string, any>;
  isOrganizer: boolean;
  scorerIds?: string[];
  onToggleScorer?: (userId: string) => void;
  togglingScorerId?: string | null;
  scorerError?: string | null;
  onAddPlayer: () => void;
  onAddTeam?: () => void;
  onAddMember?: (userId: string) => Promise<void> | void;
  onRemoveMemberIfOrphaned?: (userId: string) => Promise<void> | void;
  tournamentId: string;
  tournamentName: string;
}) {
  const { user, dbUser } = useAuth();
  const [copiedTeamId, setCopiedTeamId] = useState<string | null>(null);
  const [showPlayerModal, setShowPlayerModal] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<
    "all" | "batsman" | "bowler" | "all-rounder"
  >("all");
  const [expandedPlayers, setExpandedPlayers] = useState<Set<string>>(
    new Set(),
  );
  const [showInviteModal, setShowInviteModal] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");

  const [showShareNotificationModal, setShowShareNotificationModal] = useState<{ teamId: string; teamName: string } | null>(null);
  const [selectedNotifyUser, setSelectedNotifyUser] = useState<string>("");
  const [sendingNotification, setSendingNotification] = useState(false);
  const [searchVal, setSearchVal] = useState("");

  const [userSearchText, setUserSearchText] = useState("");
  const [selectedRegUserId, setSelectedRegUserId] = useState("");

  const registeredUsers = useMemo(() => Object.values(usersMap || {}), [usersMap]);
  const appUsers = useMemo(
    () => registeredUsers.filter((u: any) => u.uid !== user?.uid),
    [registeredUsers, user?.uid]
  );

  useEffect(() => {
    if (showPlayerModal) {
      setSelectedRegUserId("");
      setUserSearchText("");
    }
  }, [showPlayerModal]);

  const [copiedLinkShareModal, setCopiedLinkShareModal] = useState(false);
  
  const handleCopyLinkLocal = async () => {
    if (!showShareNotificationModal) return;
    const shareUrl = getShareableUrl(
      `${window.location.pathname}?joinTeam=${showShareNotificationModal.teamId}`
    );
    const success = await copyTextToClipboard(shareUrl);
    if (success) {
      setCopiedLinkShareModal(true);
      setTimeout(() => setCopiedLinkShareModal(false), 2000);
    }
  };

  const handleSendShareNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showShareNotificationModal || !selectedNotifyUser) return;
    setSendingNotification(true);
    try {
      const selectedUserObj = appUsers.find((u) => u.uid === selectedNotifyUser);
      const recipientName = selectedUserObj?.displayName || selectedUserObj?.email || "User";
      
      const shareUrl = getShareableUrl(
        `${window.location.pathname}?joinTeam=${showShareNotificationModal.teamId}`
      );
      
      await addDoc(collection(db, "notifications"), {
        userId: selectedNotifyUser,
        title: "Team Invitation 🏏",
        message: `${user?.displayName || "An organizer"} invited you to join the team "${showShareNotificationModal.teamName}" in the tournament "${tournamentName}"!`,
        tournamentId: tournamentId || "",
        teamId: showShareNotificationModal.teamId,
        type: "team_invite",
        read: false,
        createdAt: new Date().toISOString(),
      });
      
      alert(`Success! Invitation notification sent to ${recipientName}.`);
      setShowShareNotificationModal(null);
      setSelectedNotifyUser("");
      setSearchVal("");
    } catch (err) {
      console.error("Error sending share notification:", err);
      alert("Failed to send notification. Please try again.");
    } finally {
      setSendingNotification(false);
    }
  };

  const [userRequests, setUserRequests] = useState<any[]>([]);
  const [invitations, setInvitations] = useState<any[]>([]);
  const [newPlayerName, setNewPlayerName] = useState("");
  const [newPlayerRole, setNewPlayerRole] = useState<
    "batsman" | "bowler" | "all-rounder"
  >("batsman");
  const [confirmDeleteTeam, setConfirmDeleteTeam] = useState<string | null>(
    null,
  );
  const [confirmDeletePlayer, setConfirmDeletePlayer] = useState<{
    teamId: string;
    player: any;
  } | null>(null);
  const [showEditTeamModal, setShowEditTeamModal] = useState<any | null>(null);
  const [editTeamName, setEditTeamName] = useState("");
  const [editTeamShortName, setEditTeamShortName] = useState("");
  const [editTeamLogoUrl, setEditTeamLogoUrl] = useState("");
  const [editTeamColor, setEditTeamColor] = useState("#98D22C");
  const [showStatsModal, setShowStatsModal] = useState<any | null>(null);
  const [statsForm, setStatsForm] = useState({
    matchesPlayed: 0,
    totalRuns: 0,
    totalBallsFaced: 0,
    totalDismissals: 0,
    centuries: 0,
    halfCenturies: 0,
    highestScore: 0,
    fours: 0,
    sixes: 0,
    totalWickets: 0,
    totalRunsConceded: 0,
    totalBallsBowled: 0,
    maidens: 0,
    fourWicketHauls: 0,
    fiveWicketHauls: 0,
    bestBowlingFigures: "",
    strikeRate: 0,
    economyRate: 0,
    battingAverage: 0,
    bowlingAverage: 0,
    matchLogs: [] as any[],
  });
  const [uploadingPlayerId, setUploadingPlayerId] = useState<string | null>(
    null,
  );
  const [cropPlayerPhoto, setCropPlayerPhoto] = useState<{ src: string, playerId: string, teamId: string } | null>(null);

  const [uploadingTeamId, setUploadingTeamId] = useState<string | null>(null);
  const [cropTeamLogo, setCropTeamLogo] = useState<{ src: string, teamId: string } | null>(null);

  const [uploadingEditLogo, setUploadingEditLogo] = useState(false);
  const [cropEditTeamLogo, setCropEditTeamLogo] = useState<string | null>(null);

  const handleApplyTeamLogoCrop = async (croppedImage: string) => {
    if (!cropTeamLogo) return;
    const { teamId } = cropTeamLogo;
    setCropTeamLogo(null);
    setUploadingTeamId(teamId);

    const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number = 3000): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("Timeout: Operation took too long."));
        }, timeoutMs);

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
    };

    try {
      let logoUrl = croppedImage;
      try {
        const storageRef = ref(storage, `teams/${teamId}/${Date.now()}_logo.jpg`);
        await withTimeout(uploadString(storageRef, croppedImage, 'data_url'), 3000);
        logoUrl = await withTimeout(getDownloadURL(storageRef), 3000);
      } catch (storageError) {
        console.warn("Firebase Storage upload failed or timed out for team logo, using base64 data URI directly:", storageError);
      }

      await updateDoc(doc(db, "teams", teamId), { logoUrl });
      if (onAddPlayer) onAddPlayer();
    } catch (err) {
      console.error("Team logo update failed", err);
      alert("Failed to update team logo.");
    } finally {
      setUploadingTeamId(null);
    }
  };

  const handleApplyEditLogoCrop = async (croppedImage: string) => {
    setCropEditTeamLogo(null);
    setUploadingEditLogo(true);
    let finalUrl = croppedImage;
    try {
      if (showEditTeamModal?.id) {
        const storageRef = ref(storage, `teams/${showEditTeamModal.id}/${Date.now()}_logo.jpg`);
        await uploadString(storageRef, croppedImage, 'data_url');
        finalUrl = await getDownloadURL(storageRef);
      }
    } catch (err) {
      console.warn("Storage upload failed for edit team logo, using base64:", err);
    }
    setEditTeamLogoUrl(finalUrl);
    setUploadingEditLogo(false);
  };

  const handleApplyPlayerCrop = async (croppedImage: string) => {
    if (!cropPlayerPhoto) return;
    const { playerId, teamId } = cropPlayerPhoto;
    setCropPlayerPhoto(null);
    setUploadingPlayerId(playerId);

    const withTimeout = <T,>(promise: Promise<T>, timeoutMs: number = 3000): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error("Timeout: Operation took too long."));
        }, timeoutMs);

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
    };

    try {
      let photoUrl = croppedImage;
      try {
        const storageRef = ref(storage, `players/${playerId}/${Date.now()}_avatar.jpg`);
        await withTimeout(uploadString(storageRef, croppedImage, 'data_url'), 3000);
        photoUrl = await withTimeout(getDownloadURL(storageRef), 3000);
      } catch (storageError) {
        console.warn("Firebase Storage upload failed or timed out for player, falling back to base64 data URI directly:", storageError);
      }

      // Update player document
      try {
        await updateDoc(doc(db, "players", playerId), { photoUrl });
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `players/${playerId}`);
      }

      // Update team document (denormalized cache)
      const teamRef = doc(db, "teams", teamId);
      try {
        const teamSnap = await getDoc(teamRef);
        if (teamSnap.exists()) {
          const currentPlayers = teamSnap.data().players || [];
          const updatedPlayers = currentPlayers.map((p: any) =>
            p.id === playerId ? { ...p, photoUrl } : p,
          );
          await updateDoc(teamRef, { players: updatedPlayers });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `teams/${teamId}`);
      }
      
      // Update local state if needed
      if (onAddPlayer) onAddPlayer();
      setUploadingPlayerId(null);
    } catch (err) {
      console.error("Photo upload failed", err);
      alert("Failed to save photo.");
      setUploadingPlayerId(null);
    }
  };

  const handleUpdateStats = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showStatsModal) return;
    try {
      await updateDoc(doc(db, "players", showStatsModal.id), statsForm);
      onAddPlayer();
      setShowStatsModal(null);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `players/${showStatsModal.id}`,
      );
    }
  };

  const handleEditTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showEditTeamModal || !editTeamName.trim()) return;
    try {
      const teamId = showEditTeamModal.id;
      const newName = editTeamName.trim();

      // Update team document
      await updateDoc(doc(db, "teams", teamId), {
        name: newName,
        shortName: editTeamShortName.trim() || null,
        logoUrl: editTeamLogoUrl.trim() || null,
        primaryColor: editTeamColor || null,
      });

      // Update match documents where this team is involved (denormalized name cache)
      const matchesQA = query(
        collection(db, "matches"),
        where("tournamentId", "==", tournamentId),
        where("teamAId", "==", teamId),
      );
      const matchesQB = query(
        collection(db, "matches"),
        where("tournamentId", "==", tournamentId),
        where("teamBId", "==", teamId),
      );

      const [snapA, snapB] = await Promise.all([
        getDocs(matchesQA),
        getDocs(matchesQB),
      ]);

      const batchUpdates = [
        ...snapA.docs.map((d) =>
          updateDoc(doc(db, "matches", d.id), { teamAName: newName }),
        ),
        ...snapB.docs.map((d) =>
          updateDoc(doc(db, "matches", d.id), { teamBName: newName }),
        ),
      ];

      await Promise.all(batchUpdates);

      onAddPlayer();
      setShowEditTeamModal(null);
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `teams/${showEditTeamModal.id}`,
      );
    }
  };

  const [isAddingPlayer, setIsAddingPlayer] = useState(false);

  const handleAddPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showPlayerModal || !newPlayerName) return;
    setIsAddingPlayer(true);
    const playerPath = "players";
    try {
      const playerRef = await addDoc(collection(db, playerPath), {
        name: newPlayerName,
        teamId: showPlayerModal,
        role: newPlayerRole,
        photoUrl: null,
        userId: selectedRegUserId || null,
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
        bestBowlingFigures: "0/0",
        strikeRate: 0,
        economyRate: 0,
        battingAverage: 0,
        bowlingAverage: 0,
      });

      const playerObj: any = { id: playerRef.id, name: newPlayerName };
      if (selectedRegUserId) {
        playerObj.userId = selectedRegUserId;
      }

      await updateDoc(doc(db, "teams", showPlayerModal), {
        players: arrayUnion(playerObj),
      });
      if (selectedRegUserId && onAddMember) {
        await onAddMember(selectedRegUserId);
      }
      onAddPlayer();
      setShowPlayerModal(null);
      setNewPlayerName("");
      setSelectedRegUserId("");
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, playerPath);
    } finally {
      setIsAddingPlayer(false);
    }
  };

  const handleDeletePlayer = async () => {
    if (!confirmDeletePlayer) return;
    const { teamId, player } = confirmDeletePlayer;
    const teamPath = `teams/${teamId}`;
    try {
      const teamRef = doc(db, "teams", teamId);
      const teamSnap = await getDoc(teamRef);
      if (teamSnap.exists()) {
        const currentPlayers = teamSnap.data().players || [];
        const updatedPlayers = currentPlayers.filter(
          (p: any) => p.id !== player.id,
        );
        await updateDoc(teamRef, { players: updatedPlayers });
      }

      await deleteDoc(doc(db, "players", player.id));
      if (player.userId && onRemoveMemberIfOrphaned) {
        const stillInAnyTeam = teams.some((t: any) =>
          (t.fullPlayers || []).some(
            (p: any) => p.id !== player.id && p.userId === player.userId
          )
        );
        if (!stillInAnyTeam) {
          await onRemoveMemberIfOrphaned(player.userId);
        }
      }
      onAddPlayer();
      setConfirmDeletePlayer(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, teamPath);
    }
  };

  const handleDeleteTeam = async () => {
    if (!confirmDeleteTeam) return;
    const teamId = confirmDeleteTeam;
    const path = `teams/${teamId}`;
    try {
      await deleteDoc(doc(db, "teams", teamId));
      setConfirmDeleteTeam(null);
      onAddPlayer();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  const currentTournamentId = teams[0]?.tournamentId || tournamentId;

  useEffect(() => {
    if (user && isOrganizer && currentTournamentId) {
      return fetchUserRequests(currentTournamentId);
    }
    setUserRequests([]);
    setInvitations([]);
  }, [user, isOrganizer, currentTournamentId]);

  const fetchUserRequests = (tId: string) => {
    try {
      const q = query(
        collection(db, "joinRequests"),
        where("tournamentId", "==", tId),
      );
      const snap1 = onSnapshot(
        q,
        (s) => {
          setUserRequests(s.docs.map((d) => ({ id: d.id, ...d.data() })));
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, "joinRequests");
        },
      );

      const qInv = query(
        collection(db, "invitations"),
        where("tournamentId", "==", tId),
      );
      const snap2 = onSnapshot(
        qInv,
        (s) => {
          setInvitations(s.docs.map((d) => ({ id: d.id, ...d.data() })));
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, "invitations");
        },
      );

      return () => {
        snap1();
        snap2();
      };
    } catch (err) {
      console.error("Error fetching requests:", err);
    }
  };

  const handleJoinRequest = async (teamId: string) => {
    if (!user) return alert("Please login to join a team");
    try {
      await addDoc(collection(db, "joinRequests"), {
        teamId,
        tournamentId: teams[0].tournamentId,
        userId: user.uid,
        userName: user.displayName || user.email?.split("@")[0],
        userPhotoUrl: dbUser?.photoUrl || user.photoURL || null,
        status: "pending",
        createdAt: new Date().toISOString(),
      });
      alert("Join request sent!");
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "joinRequests");
    }
  };

  const handleInviteUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!showInviteModal || !inviteEmail) return;
    try {
      // In a real app, you'd search for the user by email first.
      // For this prototype, we'll just create an invitation.
      const team = teams.find(t => t.id === showInviteModal);
      if (!team) throw new Error("Team not found");
      
      await addDoc(collection(db, "invitations"), {
        teamId: showInviteModal,
        tournamentId: team.tournamentId,
        invitedEmail: inviteEmail.trim().toLowerCase(),
        status: "pending",
        createdAt: new Date().toISOString(),
        invitedBy: user?.uid,
      });
      setShowInviteModal(null);
      setInviteEmail("");
      alert("Invitation sent!");
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, "invitations");
    }
  };

  const handleApproveRequest = async (request: any) => {
    try {
      // 1. Create player from request
      const playerRef = await addDoc(collection(db, "players"), {
        name: request.userName,
        teamId: request.teamId,
        role: "batsman", // Default role
        photoUrl: request.userPhotoUrl,
        userId: request.userId,
        // ... other default stats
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
        bestBowlingFigures: "0/0",
        strikeRate: 0,
        economyRate: 0,
        battingAverage: 0,
        bowlingAverage: 0,
      });

      // 2. Add to team's players array
      await updateDoc(doc(db, "teams", request.teamId), {
        players: arrayUnion({
          id: playerRef.id,
          name: request.userName,
          photoUrl: request.userPhotoUrl,
        }),
      });

      // 3. Mark request as approved
      await updateDoc(doc(db, "joinRequests", request.id), {
        status: "approved",
      });

      // 4. Add approved player's userId to tournament memberIds
      if (request.userId && onAddMember) {
        await onAddMember(request.userId);
      }
      onAddPlayer();
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `joinRequests/${request.id}`,
      );
    }
  };

  const handleRejectRequest = async (requestId: string) => {
    try {
      await updateDoc(doc(db, "joinRequests", requestId), {
        status: "rejected",
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `joinRequests/${requestId}`,
      );
    }
  };

  const handleMakeCaptain = async (teamId: string, playerId: string) => {
    try {
      await updateDoc(doc(db, "teams", teamId), { captainId: playerId });
      if (onAddPlayer) onAddPlayer();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `teams/${teamId}`);
    }
  };

  const handlePhotoUpload = async (
    playerId: string,
    teamId: string,
    file: File,
  ) => {
    setUploadingPlayerId(playerId);
    try {
      const compressedSrc = await compressAndResizeFile(file, 1200, 0.82);
      setCropPlayerPhoto({
        src: compressedSrc,
        playerId,
        teamId,
      });
    } catch (err) {
      console.error("Image pre-compression failed, falling back to standard reader:", err);
      try {
        const reader = new FileReader();
        reader.onload = (event) => {
          setCropPlayerPhoto({
            src: event.target?.result as string,
            playerId,
            teamId,
          });
        };
        reader.readAsDataURL(file);
      } catch (innerErr) {
        alert("Failed to read image.");
      }
    } finally {
      setUploadingPlayerId(null);
    }
  };

  const roleCounts = {
    all: teams.reduce((acc, t) => acc + (t.players?.length || 0), 0),
    batsman: teams.reduce(
      (acc, t) =>
        acc +
        (t.fullPlayers?.filter((p: any) => p.role === "batsman").length || 0),
      0,
    ),
    bowler: teams.reduce(
      (acc, t) =>
        acc +
        (t.fullPlayers?.filter((p: any) => p.role === "bowler").length || 0),
      0,
    ),
    "all-rounder": teams.reduce(
      (acc, t) =>
        acc +
        (t.fullPlayers?.filter((p: any) => p.role === "all-rounder").length ||
          0),
      0,
    ),
  };

  return (
    <div className="space-y-6">
      {cropPlayerPhoto && (
        <Suspense fallback={<Loading label="Loading cropper..." />}>
          <ImageCropper
            imageSrc={cropPlayerPhoto.src}
            onCropCompleteAction={handleApplyPlayerCrop}
            onCancel={() => setCropPlayerPhoto(null)}
            aspectRatio={1}
          />
        </Suspense>
      )}
      {cropTeamLogo && (
        <Suspense fallback={<Loading label="Loading cropper..." />}>
          <ImageCropper
            imageSrc={cropTeamLogo.src}
            onCropCompleteAction={handleApplyTeamLogoCrop}
            onCancel={() => setCropTeamLogo(null)}
            aspectRatio={1}
          />
        </Suspense>
      )}
      {cropEditTeamLogo && (
        <Suspense fallback={<Loading label="Loading cropper..." />}>
          <ImageCropper
            imageSrc={cropEditTeamLogo}
            onCropCompleteAction={handleApplyEditLogoCrop}
            onCancel={() => setCropEditTeamLogo(null)}
            aspectRatio={1}
          />
        </Suspense>
      )}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-bg-secondary p-4 sm:p-5 rounded-xl border border-border-main">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-brand/10 border border-brand/20 rounded-lg flex items-center justify-center text-brand shrink-0">
            <Activity size={18} />
          </div>
          <div>
            <span className="text-sm font-semibold text-text-primary block leading-tight">
              Team filter
            </span>
            <span className="text-xs font-medium text-brand">
              {roleFilter === "all"
                ? "All roles"
                : roleFilter === "batsman"
                  ? "Batters"
                  : roleFilter === "bowler"
                    ? "Bowlers"
                    : "All-rounders"}
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
          {isOrganizer && onAddTeam && (
            <button
              onClick={onAddTeam}
              className="w-full sm:w-auto min-h-[44px] px-4 bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover transition-colors flex items-center justify-center gap-2 shrink-0"
            >
              <Plus size={16} />
              Add team
            </button>
          )}
          <div className="relative w-full sm:min-w-[220px]">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as any)}
              aria-label="Filter players by role"
              className="w-full min-h-[44px] appearance-none bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm font-medium text-text-primary outline-none focus:border-brand hover:border-text-dim transition-colors cursor-pointer"
            >
              <option value="all" className="bg-bg-secondary text-white">
                All players ({roleCounts.all})
              </option>
              <option value="batsman" className="bg-bg-secondary text-white">
                Batsmen ({roleCounts.batsman})
              </option>
              <option value="bowler" className="bg-bg-secondary text-white">
                Bowlers ({roleCounts.bowler})
              </option>
              <option
                value="all-rounder"
                className="bg-bg-secondary text-white"
              >
                All-rounders ({roleCounts["all-rounder"]})
              </option>
            </select>
            <ChevronDown
              size={16}
              className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
            />
          </div>
        </div>
      </div>

      {scorerError && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-sm flex items-center gap-2"
        >
          <AlertTriangle size={16} className="shrink-0" aria-hidden="true" />
          <span>{scorerError}</span>
        </div>
      )}

      {isOrganizer && userRequests.filter((r) => r.status === "pending").length > 0 && (
        <div className="bg-brand/5 border border-brand/20 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-brand/10 border border-brand/25 rounded-lg flex items-center justify-center text-brand shrink-0">
              <User size={18} />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-brand">
                Pending join requests
              </h3>
              <p className="text-xs text-text-secondary">
                Approve or reject team enrollments
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {userRequests
              .filter((r) => r.status === "pending")
              .map((req) => {
                const teamName = teams.find(t => t.id === req.teamId)?.name || 'Unknown team';
                return (
                  <div
                    key={req.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between bg-bg-secondary p-3.5 rounded-lg border border-border-main gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-bg-elevated overflow-hidden flex items-center justify-center border border-border-main shrink-0">
                        {req.userPhotoUrl ? (
                          <img
                            src={req.userPhotoUrl}
                            alt=""
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User size={16} className="text-text-dim" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <span className="text-sm font-semibold text-text-primary block truncate">
                          {req.userName}
                        </span>
                        <span className="text-xs text-text-secondary block truncate">
                          Joining <span className="text-brand font-medium">{teamName}</span>
                        </span>
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button
                        onClick={() => handleApproveRequest(req)}
                        className="flex-1 sm:flex-none min-h-[44px] px-3.5 bg-brand/15 hover:bg-brand text-brand hover:text-black rounded-lg transition-colors font-semibold text-xs flex items-center justify-center gap-1.5"
                      >
                        <Check size={14} /> Approve
                      </button>
                      <button
                        onClick={() => handleRejectRequest(req.id)}
                        className="flex-1 sm:flex-none min-h-[44px] px-3.5 bg-red-500/10 hover:bg-red-500 text-red-400 hover:text-white rounded-lg transition-colors font-semibold text-xs flex items-center justify-center gap-1.5"
                      >
                        <X size={14} /> Reject
                      </button>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-4 sm:gap-5">
        {teams.map((team) => (
          <div
            key={team.id}
            className="bg-bg-secondary border border-border-main rounded-xl p-4 sm:p-5 space-y-4 group hover:border-border-strong transition-colors flex flex-col"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 w-full sm:w-auto min-w-0">
                {/* Team Branding Logo / Avatar */}
                <div
                  className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl flex items-center justify-center shrink-0 overflow-hidden border border-border-strong relative group/teamlogo"
                  style={{ backgroundColor: team.primaryColor ? `${team.primaryColor}15` : '#f59e0b15', borderColor: team.primaryColor || undefined }}
                >
                  {uploadingTeamId === team.id ? (
                    <div className="w-5 h-5 border-2 border-brand border-t-transparent rounded-full animate-spin" />
                  ) : team.logoUrl ? (
                    <img
                      src={team.logoUrl}
                      alt={team.name}
                      className="w-full h-full object-cover"
                      loading="lazy"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <span
                      className="text-base sm:text-lg font-bold"
                      style={{ color: team.primaryColor || '#f59e0b' }}
                    >
                      {team.shortName || team.name.slice(0, 2)}
                    </span>
                  )}

                  {isOrganizer && (
                    <label
                      className="absolute inset-0 bg-black/75 opacity-0 group-hover/teamlogo:opacity-100 flex flex-col items-center justify-center cursor-pointer transition-opacity select-none text-brand"
                      onClick={(e) => e.stopPropagation()}
                      title="Upload team logo"
                    >
                      <Camera size={14} className="mb-0.5 text-brand" />
                      <span className="text-xs font-medium leading-none text-white">Logo</span>
                      <input
                        type="file"
                        className="hidden"
                        accept="image/*"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            try {
                              const compressedSrc = await compressAndResizeFile(file, 800, 0.85);
                              setCropTeamLogo({ src: compressedSrc, teamId: team.id });
                            } catch (err) {
                              const reader = new FileReader();
                              reader.onload = (event) => {
                                setCropTeamLogo({ src: event.target?.result as string, teamId: team.id });
                              };
                              reader.readAsDataURL(file);
                            }
                          }
                        }}
                      />
                    </label>
                  )}
                </div>

                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-lg sm:text-xl font-bold text-text-primary truncate group-hover:text-brand transition-colors">
                      {team.name}
                    </h3>
                    {team.shortName && (
                      <span className="text-xs font-semibold px-2 py-0.5 rounded bg-bg-elevated border border-border-main text-text-secondary">
                        {team.shortName}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: team.primaryColor || '#f59e0b' }}
                    />
                    <span className="text-xs text-text-secondary tabular-nums">
                      {team.players?.length || 0} registered players
                    </span>
                  </div>
                </div>
              </div>
              {isOrganizer && (
                <div className="shrink-0 flex gap-1.5 p-1 bg-bg-main rounded-lg border border-border-main w-full sm:w-auto overflow-x-auto no-scrollbar">
                  <button
                    onClick={() => {
                      setShowEditTeamModal(team);
                      setEditTeamName(team.name);
                      setEditTeamShortName(team.shortName || "");
                      setEditTeamLogoUrl(team.logoUrl || "");
                      setEditTeamColor(team.primaryColor || "#98D22C");
                    }}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-bg-elevated text-text-secondary hover:text-text-primary transition-colors rounded-lg shrink-0"
                    title="Edit team"
                    aria-label={`Edit ${team.name}`}
                  >
                    <Edit size={16} />
                  </button>
                  <button
                    onClick={() => setShowPlayerModal(team.id)}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-brand/10 text-brand/80 hover:text-brand transition-colors rounded-lg shrink-0"
                    title="Add player"
                    aria-label={`Add player to ${team.name}`}
                  >
                    <UserPlus size={16} />
                  </button>
                  <button
                    onClick={() => setShowInviteModal(team.id)}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-blue-500/10 text-blue-400/80 hover:text-blue-400 transition-colors rounded-lg shrink-0"
                    title="Invite via email"
                    aria-label={`Invite player to ${team.name}`}
                  >
                    <Mail size={16} />
                  </button>
                  <button
                    onClick={() => {
                      setShowShareNotificationModal({ teamId: team.id, teamName: team.name });
                      setSelectedNotifyUser("");
                      setSearchVal("");
                    }}
                    className={`min-w-[44px] min-h-[44px] flex items-center justify-center transition-colors rounded-lg shrink-0 ${
                      showShareNotificationModal?.teamId === team.id
                        ? "bg-brand text-black"
                        : "hover:bg-brand/10 text-brand/80 hover:text-brand"
                    }`}
                    title="Share team and notify user"
                    aria-label={`Share ${team.name}`}
                  >
                    <Share2 size={16} />
                  </button>
                  <button
                    onClick={() => setConfirmDeleteTeam(team.id)}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center hover:bg-red-500/10 text-red-400/80 hover:text-red-400 transition-colors rounded-lg shrink-0"
                    title="Delete team"
                    aria-label={`Delete ${team.name}`}
                  >
                    <Trash2 size={16} />
                  </button>
                </div>
              )}
            </div>

            {isOrganizer &&
              invitations.filter(
                (r) => r.teamId === team.id && r.status === "pending",
              ).length > 0 && (
                <div className="bg-blue-500/5 rounded-xl p-4 space-y-3 border border-blue-500/20 border-dashed">
                  <div className="flex items-center gap-2">
                    <Mail size={14} className="text-blue-400" />
                    <span className="text-xs font-semibold text-blue-400">
                      Pending invitations
                    </span>
                  </div>
                  <div className="space-y-2">
                    {invitations
                      .filter(
                        (r) => r.teamId === team.id && r.status === "pending",
                      )
                      .map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between gap-3 bg-bg-main p-2.5 rounded-lg border border-border-main"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-lg bg-bg-elevated flex items-center justify-center border border-border-main shrink-0">
                              <Mail size={14} className="text-text-dim" />
                            </div>
                            <span className="text-sm font-medium text-text-primary truncate">
                              {inv.invitedEmail}
                            </span>
                          </div>
                          <span className="text-xs font-medium text-text-secondary shrink-0">
                            Sent
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}

            {team.players && team.players.length > 0 ? (
              <div className="grid grid-cols-1 gap-2.5">
                {(team.fullPlayers || team.players)
                  .filter(
                    (p: any) => roleFilter === "all" || p.role === roleFilter,
                  )
                  .map((p: any) => {
                    const fullPlayer =
                      team.fullPlayers?.find((fp: any) => fp.id === p.id) || p;
                    const isExpanded = expandedPlayers.has(p.id);
                    const toggleExpand = (e: React.MouseEvent) => {
                      e.stopPropagation();
                      const newSet = new Set(expandedPlayers);
                      if (newSet.has(p.id)) newSet.delete(p.id);
                      else newSet.add(p.id);
                      setExpandedPlayers(newSet);
                    };

                    return (
                      <div
                        key={p.id}
                        className="flex flex-col gap-2 p-3 sm:p-3.5 bg-bg-main/60 border border-border-main rounded-xl hover:border-border-strong transition-colors group/player"
                      >
                        <div
                          className="flex items-center justify-between gap-2 cursor-pointer group/name"
                          onClick={toggleExpand}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="relative group/avatar shrink-0">
                              <div className="w-11 h-11 rounded-xl bg-bg-elevated border border-border-main overflow-hidden flex items-center justify-center relative">
                                {uploadingPlayerId === p.id ? (
                                  <div className="w-5 h-5 border-2 border-brand border-t-transparent rounded-full animate-spin" />
                                ) : fullPlayer.photoUrl ? (
                                  <img
                                    src={fullPlayer.photoUrl}
                                    alt={fullPlayer.name}
                                    className="w-full h-full object-cover"
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                  />
                                ) : (
                                  <User size={18} className="text-text-dim" />
                                )}
                              </div>
                              {isOrganizer && (
                                <label
                                  className="absolute inset-0 bg-black/60 opacity-0 group-hover/avatar:opacity-100 flex items-center justify-center rounded-xl cursor-pointer transition-opacity"
                                  onClick={(e) => e.stopPropagation()}
                                  title="Upload photo"
                                >
                                  <Camera size={14} className="text-brand" />
                                  <input
                                    type="file"
                                    className="hidden"
                                    accept="image/*"
                                    onChange={(e) => {
                                      const file = e.target.files?.[0];
                                      if (file)
                                        handlePhotoUpload(p.id, team.id, file);
                                    }}
                                  />
                                </label>
                              )}
                            </div>
                            <div className="flex flex-col min-w-0">
                              <span className="truncate font-semibold text-sm text-text-primary group-hover/name:text-brand transition-colors">
                                {fullPlayer.name}
                              </span>
                              <div className="flex items-center flex-wrap gap-1.5 mt-1">
                                <span className={`px-2 py-0.5 rounded text-xs font-medium capitalize ${
                                  (fullPlayer.role || "batsman") === "all-rounder"
                                    ? "bg-brand/10 text-brand border border-brand/20"
                                    : (fullPlayer.role || "batsman") === "bowler"
                                    ? "bg-blue-500/10 text-blue-400 border border-blue-500/20"
                                    : "bg-red-500/10 text-red-400 border border-red-500/20"
                                }`}>
                                  {fullPlayer.role || "batsman"}
                                </span>
                                {team.captainId === p.id && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
                                    <Crown size={11} /> Captain
                                  </span>
                                )}
                                {fullPlayer.userId && scorerIds.includes(fullPlayer.userId) && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                                    <ShieldCheck size={11} aria-hidden="true" /> Scorer
                                  </span>
                                )}
                                {fullPlayer.totalRuns > 0 && (
                                  <span className="text-xs font-medium text-brand tabular-nums">
                                    R: {fullPlayer.totalRuns}
                                  </span>
                                )}
                                {fullPlayer.totalWickets > 0 && (
                                  <span className="text-xs font-medium text-blue-400 tabular-nums">
                                    W: {fullPlayer.totalWickets}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                            {isOrganizer && fullPlayer.userId && onToggleScorer && (
                              <label
                                onClick={(e) => e.stopPropagation()}
                                title={
                                  scorerIds.includes(fullPlayer.userId)
                                    ? "Remove tournament scorer role"
                                    : "Allow this player to score matches in this tournament"
                                }
                                className="min-h-[40px] px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium text-text-secondary hover:text-emerald-300 hover:bg-bg-elevated transition-colors cursor-pointer select-none"
                              >
                                <input
                                  type="checkbox"
                                  checked={scorerIds.includes(fullPlayer.userId)}
                                  disabled={togglingScorerId === fullPlayer.userId}
                                  onChange={() => onToggleScorer(fullPlayer.userId)}
                                  aria-label={`Assign ${fullPlayer.name} as tournament scorer`}
                                  className="w-4 h-4 accent-emerald-500 rounded cursor-pointer disabled:opacity-50"
                                />
                                <span className="hidden sm:inline">Scorer</span>
                              </label>
                            )}
                            {isOrganizer && (
                              <label
                                className="hidden sm:flex min-w-[36px] min-h-[36px] hover:text-brand hover:bg-bg-elevated transition-colors cursor-pointer rounded-lg items-center justify-center text-text-secondary"
                                title="Upload photo"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Camera size={15} />
                                <input
                                  type="file"
                                  className="hidden"
                                  accept="image/*"
                                  onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file)
                                      handlePhotoUpload(p.id, team.id, file);
                                  }}
                                />
                              </label>
                            )}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                const pData = fullPlayer;
                                setShowStatsModal(pData);
                                setStatsForm({
                                  matchesPlayed: pData.matchesPlayed || 0,
                                  totalRuns: pData.totalRuns || 0,
                                  totalBallsFaced: pData.totalBallsFaced || 0,
                                  totalDismissals: pData.totalDismissals || 0,
                                  centuries: pData.centuries || 0,
                                  halfCenturies: pData.halfCenturies || 0,
                                  highestScore: pData.highestScore || 0,
                                  fours: pData.fours || 0,
                                  sixes: pData.sixes || 0,
                                  totalWickets: pData.totalWickets || 0,
                                  totalRunsConceded:
                                    pData.totalRunsConceded || 0,
                                  totalBallsBowled: pData.totalBallsBowled || 0,
                                  maidens: pData.maidens || 0,
                                  fourWicketHauls: pData.fourWicketHauls || 0,
                                  fiveWicketHauls: pData.fiveWicketHauls || 0,
                                  bestBowlingFigures:
                                    pData.bestBowlingFigures || "",
                                  strikeRate: pData.strikeRate || 0,
                                  economyRate: pData.economyRate || 0,
                                  battingAverage: pData.battingAverage || 0,
                                  bowlingAverage: pData.bowlingAverage || 0,
                                  matchLogs: pData.matchLogs || [],
                                });
                              }}
                              className="min-w-[40px] min-h-[40px] hover:text-brand hover:bg-bg-elevated transition-colors flex items-center justify-center rounded-lg text-text-secondary"
                              title="Detailed profile"
                              aria-label={`View stats for ${fullPlayer.name}`}
                            >
                              <BarChart2 size={15} />
                            </button>
                            {isOrganizer && team.captainId !== p.id && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleMakeCaptain(team.id, p.id);
                                }}
                                className="min-w-[36px] min-h-[36px] flex items-center justify-center hover:text-amber-400 hover:bg-bg-elevated transition-colors rounded-lg text-text-secondary sm:opacity-0 sm:group-hover/player:opacity-100"
                                title="Make captain"
                                aria-label={`Make ${fullPlayer.name} captain`}
                              >
                                <Crown size={15} />
                              </button>
                            )}
                            {isOrganizer && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeletePlayer({
                                    teamId: team.id,
                                    player: p,
                                  });
                                }}
                                className="min-w-[36px] min-h-[36px] flex items-center justify-center hover:text-red-400 hover:bg-red-500/10 transition-colors rounded-lg text-text-secondary sm:opacity-0 sm:group-hover/player:opacity-100"
                                title="Remove player"
                                aria-label={`Remove ${fullPlayer.name}`}
                              >
                                <UserMinus size={15} />
                              </button>
                            )}
                            <motion.div
                              animate={{ rotate: isExpanded ? 180 : 0 }}
                              className="p-1.5 text-text-secondary"
                            >
                              <ChevronDown size={15} />
                            </motion.div>
                          </div>
                        </div>

                        <motion.div
                          initial={false}
                          animate={{
                            height: isExpanded ? "auto" : 0,
                            opacity: isExpanded ? 1 : 0,
                          }}
                          className="overflow-hidden"
                        >
                          {fullPlayer && (
                            <div className="space-y-3 border-t border-border-main pt-3">
                              {/* Batting Stats */}
                              <div className="space-y-2">
                                <div className="flex items-center gap-1.5">
                                  <Activity size={12} className="text-brand" />
                                  <span className="text-xs font-semibold text-brand">
                                    Batting
                                  </span>
                                </div>
                                <div className="grid grid-cols-3 gap-2">
                                  <div className="p-2.5 bg-bg-secondary rounded-lg border border-border-main">
                                    <span className="block text-xs text-text-secondary mb-0.5">
                                      Runs
                                    </span>
                                    <span className="block font-bold text-text-primary text-sm tabular-nums">
                                      {fullPlayer.totalRuns || 0}
                                    </span>
                                  </div>
                                  <div className="p-2.5 bg-bg-secondary rounded-lg border border-border-main">
                                    <span className="block text-xs text-text-secondary mb-0.5">
                                      100s
                                    </span>
                                    <span className="block font-bold text-text-primary text-sm tabular-nums">
                                      {fullPlayer.centuries || 0}
                                    </span>
                                  </div>
                                  <div className="p-2.5 bg-bg-secondary rounded-lg border border-border-main">
                                    <span className="block text-xs text-text-secondary mb-0.5">
                                      HS
                                    </span>
                                    <span className="block font-bold text-text-primary text-sm tabular-nums">
                                      {fullPlayer.highestScore || 0}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {/* Bowling Stats */}
                              <div className="space-y-2">
                                <div className="flex items-center gap-1.5">
                                  <Activity size={12} className="text-blue-400" />
                                  <span className="text-xs font-semibold text-blue-400">
                                    Bowling
                                  </span>
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                  <div className="p-2.5 bg-bg-secondary rounded-lg border border-border-main">
                                    <span className="block text-xs text-text-secondary mb-0.5">
                                      Wickets
                                    </span>
                                    <span className="block font-bold text-text-primary text-sm tabular-nums">
                                      {fullPlayer.totalWickets || 0}
                                    </span>
                                  </div>
                                  <div className="p-2.5 bg-bg-secondary rounded-lg border border-border-main">
                                    <span className="block text-xs text-text-secondary mb-0.5">
                                      Best figures
                                    </span>
                                    <span className="block font-bold text-text-primary text-sm tabular-nums">
                                      {fullPlayer.bestBowlingFigures || "-"}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              <div className="flex flex-wrap justify-between items-center gap-2 text-xs text-text-secondary px-1 pt-0.5 tabular-nums">
                                <span>
                                  Matches: {fullPlayer.matchesPlayed || 0}
                                </span>
                                <span>
                                  Avg: {fullPlayer.battingAverage || 0} /{" "}
                                  {fullPlayer.bowlingAverage || 0}
                                </span>
                              </div>
                            </div>
                          )}
                        </motion.div>
                      </div>
                    );
                  })}
              </div>
            ) : (
              <p className="text-text-secondary text-sm text-center py-6 bg-bg-main/50 rounded-lg border border-dashed border-border-strong">
                No players registered yet
              </p>
            )}

            {isOrganizer && (
              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                <button
                  onClick={() => setShowPlayerModal(team.id)}
                  className="w-full min-h-[44px] border border-dashed border-border-strong rounded-lg text-sm font-medium text-text-secondary hover:text-brand hover:border-brand/50 hover:bg-brand/5 transition-colors flex items-center justify-center gap-2"
                >
                  <UserPlus size={16} />
                  Add player
                </button>
                <button
                  onClick={() => setShowInviteModal(team.id)}
                  className="w-full min-h-[44px] border border-dashed border-border-strong rounded-lg text-sm font-medium text-text-secondary hover:text-blue-400 hover:border-blue-400/50 hover:bg-blue-500/5 transition-colors flex items-center justify-center gap-2"
                >
                  <Mail size={16} />
                  Invite user
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Add Player Modal */}
      {showPlayerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15 }}
            className="bg-bg-secondary border border-border-strong rounded-xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Add player to team"
          >
            <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-border-main">
              <h2 className="text-lg font-bold text-text-primary">
                Add player to team
              </h2>
              <button
                type="button"
                onClick={() => setShowPlayerModal(null)}
                aria-label="Close modal"
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleAddPlayer} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                <div className="space-y-2 border-b border-border-main pb-4">
                  <label className="text-xs font-medium text-text-secondary block">
                    Autofill from registered user (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Search registered users by name or email..."
                    value={userSearchText}
                    onChange={(e) => setUserSearchText(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary placeholder:text-text-dim outline-none focus:border-brand"
                  />
                  <div className="relative">
                    <select
                      value={selectedRegUserId}
                      onChange={(e) => {
                        const uid = e.target.value;
                        setSelectedRegUserId(uid);
                        if (uid) {
                          const matchedUser = registeredUsers.find((u) => u.uid === uid);
                          if (matchedUser) {
                            setNewPlayerName(matchedUser.displayName || matchedUser.email?.split("@")[0] || "");
                          }
                        }
                      }}
                      aria-label="Select registered user"
                      className="w-full min-h-[44px] appearance-none pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand cursor-pointer"
                    >
                      <option value="" className="bg-bg-secondary text-text-dim">
                        Select registered user
                      </option>
                      {registeredUsers
                        .filter((u) => {
                          const term = userSearchText.toLowerCase();
                          return (
                            (u.displayName || "").toLowerCase().includes(term) ||
                            (u.email || "").toLowerCase().includes(term)
                          );
                        })
                        .map((u) => (
                          <option key={u.uid} value={u.uid} className="bg-bg-secondary text-white">
                            {u.displayName || u.email?.split("@")[0] || "User"} ({u.email})
                          </option>
                        ))}
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Player name
                  </label>
                  <input
                    type="text"
                    value={newPlayerName}
                    onChange={(e) => setNewPlayerName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary placeholder:text-text-dim outline-none focus:border-brand"
                    placeholder="e.g. Virat Kohli"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Player role
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {(["batsman", "bowler", "all-rounder"] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setNewPlayerRole(r)}
                        className={`min-h-[44px] px-2 rounded-lg border text-xs font-semibold capitalize transition-colors ${newPlayerRole === r ? "bg-brand text-black border-brand" : "bg-bg-elevated text-text-secondary border-border-strong hover:text-text-primary"}`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="shrink-0 flex gap-3 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border-main bg-bg-secondary">
                <button
                  type="button"
                  onClick={() => setShowPlayerModal(null)}
                  disabled={isAddingPlayer}
                  className="flex-1 min-h-[44px] border border-border-strong rounded-lg font-medium text-sm text-text-primary hover:bg-bg-elevated disabled:opacity-50 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isAddingPlayer}
                  className="flex-1 min-h-[44px] bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover disabled:opacity-50 transition-colors"
                >
                  {isAddingPlayer ? "Adding..." : "Add player"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Edit Team Modal */}
      {showEditTeamModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15 }}
            className="bg-bg-secondary border border-border-strong rounded-xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Edit team branding"
          >
            <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-border-main">
              <h2 className="text-lg font-bold text-text-primary">
                Edit team
              </h2>
              <button
                type="button"
                onClick={() => setShowEditTeamModal(null)}
                aria-label="Close modal"
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleEditTeam} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Team name
                  </label>
                  <input
                    type="text"
                    value={editTeamName}
                    onChange={(e) => setEditTeamName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary placeholder:text-text-dim outline-none focus:border-brand"
                    placeholder="e.g. Royal Challengers"
                    required
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-1 space-y-1.5">
                    <label className="text-xs font-medium text-text-secondary block">
                      Abbreviation
                    </label>
                    <input
                      type="text"
                      value={editTeamShortName}
                      onChange={(e) => setEditTeamShortName(e.target.value.toUpperCase().slice(0, 5))}
                      className="w-full min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand sm:text-center"
                      placeholder="RCB"
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium text-text-secondary">
                        Team logo
                      </label>
                      <label className="text-xs font-medium text-brand flex items-center gap-1 cursor-pointer hover:underline">
                        <Camera size={13} />
                        {uploadingEditLogo ? "Uploading..." : "Upload"}
                        <input
                          type="file"
                          className="hidden"
                          accept="image/*"
                          disabled={uploadingEditLogo}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              try {
                                const compressedSrc = await compressAndResizeFile(file, 800, 0.85);
                                setCropEditTeamLogo(compressedSrc);
                              } catch (err) {
                                const reader = new FileReader();
                                reader.onload = (event) => {
                                  setCropEditTeamLogo(event.target?.result as string);
                                };
                                reader.readAsDataURL(file);
                              }
                            }
                          }}
                        />
                      </label>
                    </div>
                    {isUploadedImageDataUrl(editTeamLogoUrl) ? (
                      <div className="min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <img
                            src={editTeamLogoUrl}
                            alt="Team logo preview"
                            width={32}
                            height={32}
                            className="w-8 h-8 rounded-md object-cover border border-border-strong bg-bg-main shrink-0"
                          />
                          <span className="text-sm text-text-primary truncate">Uploaded image</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setEditTeamLogoUrl("")}
                          className="text-xs font-medium text-text-secondary hover:text-red-300 transition-colors shrink-0"
                        >
                          Remove
                        </button>
                      </div>
                    ) : (
                      <div className="relative">
                        <input
                          type="url"
                          value={editTeamLogoUrl}
                          onChange={(e) => setEditTeamLogoUrl(e.target.value)}
                          className="w-full min-h-[44px] pl-3.5 pr-12 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary placeholder:text-text-dim outline-none focus:border-brand"
                          placeholder="Or enter logo URL..."
                        />
                        {editTeamLogoUrl && (
                          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-md overflow-hidden border border-border-strong bg-bg-main">
                            <img
                              src={editTeamLogoUrl}
                              alt="Preview"
                              className="w-full h-full object-cover"
                              referrerPolicy="no-referrer"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {editTeamLogoUrl.trim() && (
                  <div className="flex items-center justify-center p-3 border border-border-main bg-bg-main rounded-lg gap-3">
                    <span className="text-xs font-medium text-text-secondary">
                      {isUploadedImageDataUrl(editTeamLogoUrl) ? "Uploaded image" : "Preview"}
                    </span>
                    <div className="w-10 h-10 rounded-lg overflow-hidden border border-border-strong">
                      <img
                        src={editTeamLogoUrl}
                        alt="Logo preview"
                        className="w-full h-full object-cover"
                        onError={(e) => {
                          (e.target as HTMLElement).style.display = 'none';
                        }}
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <label className="text-xs font-medium text-text-secondary block">
                    Primary color
                  </label>
                  <div className="flex flex-wrap gap-2.5">
                    {[
                      "#98D22C",
                      "#3B82F6",
                      "#EF4444",
                      "#F59E0B",
                      "#10B981",
                      "#EC4899",
                      "#8B5CF6",
                      "#14B8A6",
                    ].map((color) => (
                      <button
                        key={color}
                        type="button"
                        onClick={() => setEditTeamColor(color)}
                        aria-label={`Select color ${color}`}
                        className={`w-9 h-9 rounded-full border-2 transition-transform ${
                          editTeamColor === color
                            ? "scale-110 border-white"
                            : "border-transparent hover:scale-105"
                        }`}
                        style={{ backgroundColor: color }}
                        title={color}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div className="shrink-0 flex gap-3 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border-main bg-bg-secondary">
                <button
                  type="button"
                  onClick={() => setShowEditTeamModal(null)}
                  className="flex-1 min-h-[44px] border border-border-strong rounded-lg font-medium text-sm text-text-primary hover:bg-bg-elevated transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[44px] bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover transition-colors"
                >
                  Save changes
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Player Stats Modal */}
      {showStatsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/80 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15 }}
            className="bg-bg-secondary border border-border-strong rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Player statistics"
          >
            <div className="shrink-0 flex justify-between items-center gap-3 px-5 py-4 border-b border-border-main">
              <div className="min-w-0">
                <h2 className="text-lg sm:text-xl font-bold text-text-primary">
                  Player statistics
                </h2>
                <p className="text-xs font-medium text-brand truncate">
                  {showStatsModal.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowStatsModal(null)}
                aria-label="Close modal"
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors shrink-0"
              >
                <X size={20} />
              </button>
            </div>

            <form onSubmit={handleUpdateStats} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
              {/* Radar Chart Section */}
              {(() => {
                const getRadarData = (stats: any) => {
                  const batAvg = Math.min(100, ((stats.battingAverage || 0) / 50) * 100);
                  const batSR = Math.min(100, ((stats.strikeRate || 0) / 200) * 100);
                  const boundMatch = stats.matchesPlayed ? ((stats.fours || 0) + (stats.sixes || 0)) / stats.matchesPlayed : 0;
                  const power = Math.min(100, (boundMatch / 5) * 100);
              
                  let bowAvg = 0;
                  if (stats.wicketsTaken > 0) {
                    const avg = stats.bowlingAverage || 0;
                    bowAvg = Math.max(0, Math.min(100, ((50 - avg) / 35) * 100)); // Lower avg is better
                  }
                  
                  let econ = 0;
                  if (stats.oversBowled > 0) {
                    const ec = stats.economyRate || 0;
                    econ = Math.max(0, Math.min(100, ((12 - ec) / 7) * 100)); // Lower economy is better
                  }
                  
                  const wpm = stats.matchesPlayed ? (stats.wicketsTaken || 0) / stats.matchesPlayed : 0;
                  const wicketThreat = Math.min(100, (wpm / 3) * 100);
              
                  return [
                    { subject: 'Bat Avg', A: batAvg, fullMark: 100 },
                    { subject: 'Bat SR', A: batSR, fullMark: 100 },
                    { subject: 'Power', A: power, fullMark: 100 },
                    { subject: 'Wicket Threat', A: wicketThreat, fullMark: 100 },
                    { subject: 'Bowl Econ', A: econ, fullMark: 100 },
                    { subject: 'Bowl Avg', A: bowAvg, fullMark: 100 },
                  ];
                };
                const radarData = getRadarData(statsForm);

                return (
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-text-secondary border-b border-border-main pb-2">
                      Performance profile
                    </h3>
                    <Suspense fallback={<Loading label="Loading chart..." />}>
                      <PlayerPerformanceRadar radarData={radarData} />
                    </Suspense>
                  </div>
                );
              })()}

              {/* General Section */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-text-secondary border-b border-border-main pb-2">
                  General stats
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                  <StatInput
                    label="Matches Played"
                    value={statsForm.matchesPlayed}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, matchesPlayed: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                </div>
              </div>

              {/* Batting Section */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-brand border-b border-brand/20 pb-2">
                  Batting career stats
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <StatInput
                    label="Total Runs"
                    value={statsForm.totalRuns}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, totalRuns: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Balls Faced"
                    value={statsForm.totalBallsFaced}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, totalBallsFaced: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Highest Score"
                    value={statsForm.highestScore}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, highestScore: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Batting Avg"
                    value={statsForm.battingAverage}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, battingAverage: Number(v) })
                    }
                    type="number"
                    step="0.01"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Batting SR"
                    value={statsForm.strikeRate}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, strikeRate: Number(v) })
                    }
                    type="number"
                    step="0.01"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Dismissals"
                    value={statsForm.totalDismissals}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, totalDismissals: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Centuries"
                    value={statsForm.centuries}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, centuries: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Half Centuries"
                    value={statsForm.halfCenturies}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, halfCenturies: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Fours"
                    value={statsForm.fours}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, fours: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Sixes"
                    value={statsForm.sixes}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, sixes: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                </div>
              </div>

              {/* Bowling Section */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-blue-400 border-b border-blue-400/20 pb-2">
                  Bowling career stats
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <StatInput
                    label="Total Wickets"
                    value={statsForm.totalWickets}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, totalWickets: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Balls Bowled"
                    value={statsForm.totalBallsBowled}
                    onChange={(v) =>
                      setStatsForm({
                        ...statsForm,
                        totalBallsBowled: Number(v),
                      })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Runs Conceded"
                    value={statsForm.totalRunsConceded}
                    onChange={(v) =>
                      setStatsForm({
                        ...statsForm,
                        totalRunsConceded: Number(v),
                      })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Maidens"
                    value={statsForm.maidens}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, maidens: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Economy"
                    value={statsForm.economyRate}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, economyRate: Number(v) })
                    }
                    type="number"
                    step="0.01"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Bowling Avg"
                    value={statsForm.bowlingAverage}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, bowlingAverage: Number(v) })
                    }
                    type="number"
                    step="0.01"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="4 Wicket Hauls"
                    value={statsForm.fourWicketHauls}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, fourWicketHauls: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="5 Wicket Hauls"
                    value={statsForm.fiveWicketHauls}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, fiveWicketHauls: Number(v) })
                    }
                    type="number"
                    readOnly={!isOrganizer}
                  />
                  <StatInput
                    label="Best Figures"
                    value={statsForm.bestBowlingFigures}
                    onChange={(v) =>
                      setStatsForm({ ...statsForm, bestBowlingFigures: v })
                    }
                    type="text"
                    placeholder="e.g. 5/12"
                    readOnly={!isOrganizer}
                  />
                </div>
              </div>

              {/* Match Logs Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 border-b border-border-main pb-2">
                  <h3 className="text-sm font-semibold text-emerald-400">
                    Match logs
                  </h3>
                  {isOrganizer && (
                    <button
                      type="button"
                      onClick={() =>
                        setStatsForm({
                          ...statsForm,
                          matchLogs: [
                            ...statsForm.matchLogs,
                            {
                              opponent: "",
                              date: "",
                              runsScored: 0,
                              ballsFaced: 0,
                              fours: 0,
                              sixes: 0,
                              wickets: 0,
                              runsConceded: 0,
                              ballsBowled: 0,
                              maidens: 0,
                            },
                          ],
                        })
                      }
                      className="min-h-[36px] text-xs font-semibold text-emerald-400 hover:text-white transition-colors bg-emerald-400/10 px-3 rounded-lg"
                    >
                      + Add log
                    </button>
                  )}
                </div>
                {statsForm.matchLogs.length > 0 ? (
                  <div className="space-y-3">
                    {statsForm.matchLogs.map((log: any, idx: number) => (
                      <div
                        key={idx}
                        className="p-3.5 bg-bg-main rounded-xl border border-border-main space-y-3 relative group"
                      >
                        {isOrganizer && (
                          <button
                            type="button"
                            onClick={() =>
                              setStatsForm({
                                ...statsForm,
                                matchLogs: statsForm.matchLogs.filter(
                                  (_, i) => i !== idx,
                                ),
                              })
                            }
                            aria-label="Remove match log"
                            className="absolute top-2.5 right-2.5 min-w-[32px] min-h-[32px] flex items-center justify-center bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white rounded-lg transition-colors"
                          >
                            <X size={14} />
                          </button>
                        )}
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pr-8 md:pr-0">
                          <StatInput
                            label="Opponent"
                            value={log.opponent}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].opponent = v;
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="text"
                            readOnly={!isOrganizer}
                            placeholder="e.g. Eagles"
                          />
                          <StatInput
                            label="Date"
                            value={log.date}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].date = v;
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="date"
                            readOnly={!isOrganizer}
                          />
                          <StatInput
                            label="Runs"
                            value={log.runsScored}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].runsScored = Number(v);
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="number"
                            readOnly={!isOrganizer}
                          />
                          <StatInput
                            label="Balls"
                            value={log.ballsFaced}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].ballsFaced = Number(v);
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="number"
                            readOnly={!isOrganizer}
                          />
                          <StatInput
                            label="Fours"
                            value={log.fours}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].fours = Number(v);
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="number"
                            readOnly={!isOrganizer}
                          />
                          <StatInput
                            label="Sixes"
                            value={log.sixes}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].sixes = Number(v);
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="number"
                            readOnly={!isOrganizer}
                          />
                          <StatInput
                            label="Wickets"
                            value={log.wickets}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].wickets = Number(v);
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="number"
                            readOnly={!isOrganizer}
                          />
                          <StatInput
                            label="Runs Conceded"
                            value={log.runsConceded}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].runsConceded = Number(v);
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="number"
                            readOnly={!isOrganizer}
                          />
                          <StatInput
                            label="Balls Bowled"
                            value={log.ballsBowled}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].ballsBowled = Number(v);
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="number"
                            readOnly={!isOrganizer}
                          />
                          <StatInput
                            label="Maidens"
                            value={log.maidens}
                            onChange={(v) => {
                              const ne = [...statsForm.matchLogs];
                              ne[idx].maidens = Number(v);
                              setStatsForm({ ...statsForm, matchLogs: ne });
                            }}
                            type="number"
                            readOnly={!isOrganizer}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-text-secondary text-center py-8 border border-border-main border-dashed rounded-xl">
                    No match logs recorded
                  </p>
                )}
              </div>
              </div>

              <div className="shrink-0 flex gap-3 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border-main bg-bg-secondary">
                <button
                  type="button"
                  onClick={() => setShowStatsModal(null)}
                  className="flex-1 min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg font-medium text-sm text-text-primary hover:bg-border-strong transition-colors"
                >
                  Close
                </button>
                {isOrganizer && (
                  <button
                    type="submit"
                    className="flex-1 min-h-[44px] bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover transition-colors"
                  >
                    Save statistics
                  </button>
                )}
              </div>
            </form>
          </motion.div>
        </div>
      )}
      <AnimatePresence>
        {confirmDeleteTeam && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
              onClick={() => setConfirmDeleteTeam(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.15 }}
              className="relative bg-bg-secondary border border-border-strong rounded-xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-2xl text-center space-y-5"
              role="dialog"
              aria-modal="true"
            >
              <div className="w-14 h-14 bg-red-500/10 text-red-400 rounded-full flex items-center justify-center mx-auto">
                <Trash2 size={28} />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-text-primary">
                  Delete team?
                </h2>
                <p className="text-text-secondary text-sm leading-relaxed">
                  This action is permanent and will remove all players from this team.
                </p>
              </div>
              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  onClick={handleDeleteTeam}
                  className="w-full min-h-[44px] bg-red-500 text-white rounded-lg font-semibold text-sm hover:bg-red-600 transition-colors"
                >
                  Confirm delete
                </button>
                <button
                  onClick={() => setConfirmDeleteTeam(null)}
                  className="w-full min-h-[44px] text-sm font-medium text-text-secondary hover:text-text-primary hover:bg-bg-elevated rounded-lg transition-colors"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Player Confirmation Modal */}
      <AnimatePresence>
        {confirmDeletePlayer && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
              onClick={() => setConfirmDeletePlayer(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.15 }}
              className="relative bg-bg-secondary border border-border-strong rounded-xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-2xl text-center space-y-5"
              role="dialog"
              aria-modal="true"
            >
              <div className="w-14 h-14 bg-red-500/10 text-red-400 rounded-full flex items-center justify-center mx-auto">
                <UserMinus size={28} />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-text-primary">
                  Remove player?
                </h2>
                <p className="text-text-secondary text-sm leading-relaxed">
                  Are you sure you want to remove{" "}
                  <span className="text-text-primary font-semibold">
                    {confirmDeletePlayer.player.name}
                  </span>{" "}
                  from the team?
                </p>
              </div>
              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  onClick={handleDeletePlayer}
                  className="w-full min-h-[44px] bg-red-500 text-white rounded-lg font-semibold text-sm hover:bg-red-600 transition-colors"
                >
                  Confirm removal
                </button>
                <button
                  onClick={() => setConfirmDeletePlayer(null)}
                  className="w-full min-h-[44px] text-sm font-medium text-text-secondary hover:text-text-primary hover:bg-bg-elevated rounded-lg transition-colors"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Invite User Modal */}
      <AnimatePresence>
        {showInviteModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
              onClick={() => setShowInviteModal(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.15 }}
              className="relative bg-bg-secondary border border-border-strong rounded-xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] w-full max-w-sm max-h-[90dvh] overflow-y-auto shadow-2xl space-y-5"
              role="dialog"
              aria-modal="true"
            >
              <h2 className="text-lg font-bold text-text-primary">
                Invite user
              </h2>
              <form onSubmit={handleInviteUser} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    User email
                  </label>
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary placeholder:text-text-dim outline-none focus:border-brand"
                    placeholder="user@example.com"
                    required
                  />
                </div>
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(null)}
                    className="flex-1 min-h-[44px] border border-border-strong rounded-lg font-medium text-sm text-text-primary hover:bg-bg-elevated transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 min-h-[44px] bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover transition-colors"
                  >
                    Invite
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Invite & Notify User Modal */}
      <AnimatePresence>
        {showShareNotificationModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 bg-black/85 backdrop-blur-sm"
              onClick={() => setShowShareNotificationModal(null)}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.15 }}
              className="relative bg-bg-secondary border border-border-strong rounded-xl w-full max-w-sm max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
              role="dialog"
              aria-modal="true"
            >
              <div className="shrink-0 flex items-start justify-between gap-2 px-5 py-4 border-b border-border-main">
                <div className="min-w-0">
                  <h2 className="text-lg font-bold text-text-primary">
                    Share and invite
                  </h2>
                  <p className="text-xs text-text-secondary mt-0.5 truncate">
                    Invite players to join <span className="text-brand font-semibold">{showShareNotificationModal.teamName}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowShareNotificationModal(null)}
                  aria-label="Close modal"
                  className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 flex items-center justify-center hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors shrink-0"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
                {/* Option A: Copy invite link directly */}
                <div className="space-y-2 border-b border-border-main pb-5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Shareable join link
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      readOnly
                      onClick={(e) => (e.target as HTMLInputElement).select()}
                      value={getShareableUrl(`${window.location.pathname}?joinTeam=${showShareNotificationModal.teamId}`)}
                      className="flex-1 min-w-0 min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg text-xs text-text-secondary outline-none select-all truncate font-mono"
                    />
                    <button
                      type="button"
                      onClick={handleCopyLinkLocal}
                      className={`min-h-[44px] px-3.5 rounded-lg font-semibold text-xs transition-colors shrink-0 flex items-center gap-1.5 border ${
                        copiedLinkShareModal
                          ? "bg-emerald-500 text-black border-emerald-500"
                          : "bg-bg-elevated text-text-primary border-border-strong hover:bg-border-strong"
                      }`}
                    >
                      {copiedLinkShareModal ? (
                        <>
                          <Check size={14} /> Copied
                        </>
                      ) : (
                        <>
                          <Link2 size={14} /> Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Option B: Choose user from list to send in-app notification */}
                <form id="notify-user-form" onSubmit={handleSendShareNotification} className="space-y-3">
                  <label className="text-xs font-medium text-text-secondary block">
                    Notify registered user in-app
                  </label>
                  <input
                    type="text"
                    placeholder="Search users by name or email..."
                    value={searchVal}
                    onChange={(e) => setSearchVal(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary placeholder:text-text-dim outline-none focus:border-brand"
                  />
                  <div className="relative">
                    <select
                      value={selectedNotifyUser}
                      onChange={(e) => setSelectedNotifyUser(e.target.value)}
                      required
                      aria-label="Select user to notify"
                      className="w-full min-h-[44px] appearance-none pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand cursor-pointer"
                    >
                      <option value="" className="bg-bg-secondary text-text-dim">
                        Select user
                      </option>
                      {appUsers
                        .filter((u) => {
                          const term = searchVal.toLowerCase();
                          return (
                            (u.displayName || "").toLowerCase().includes(term) ||
                            (u.email || "").toLowerCase().includes(term)
                          );
                        })
                        .map((u) => (
                          <option key={u.uid} value={u.uid} className="bg-bg-secondary text-white">
                            {u.displayName || u.email?.split("@")[0] || "User"} ({u.email})
                          </option>
                        ))}
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                </form>
              </div>

              <div className="shrink-0 flex gap-3 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border-main bg-bg-secondary">
                <button
                  type="button"
                  onClick={() => setShowShareNotificationModal(null)}
                  className="flex-1 min-h-[44px] border border-border-strong rounded-lg font-medium text-sm text-text-primary hover:bg-bg-elevated transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="notify-user-form"
                  disabled={sendingNotification || !selectedNotifyUser}
                  className="flex-1 min-h-[44px] bg-brand disabled:opacity-50 text-black rounded-lg font-semibold text-sm hover:bg-brand-hover transition-colors disabled:pointer-events-none"
                >
                  {sendingNotification ? "Sending..." : "Notify user"}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MatchDetailsModal({
  match,
  balls,
  loading,
  onClose,
  matchNumber,
  teams = [],
  defaultOvers,
}: {
  match: any;
  balls: any[];
  loading: boolean;
  onClose: () => void;
  matchNumber?: number;
  teams?: any[];
  defaultOvers?: number;
}) {
  const awaitingFinalization = isMatchAwaitingFinalization(match, teams, defaultOvers);
  const [activeTab, setActiveTab] = React.useState<
    "scorecard" | "stats" | "summary" | "timeline" | "players"
  >("scorecard");

  const inningsTeams = getInningsTeams(match);

  const isSamePerson = (
    idA?: string | null,
    nameA?: string | null,
    idB?: string | null,
    nameB?: string | null,
  ) => {
    if (idA && idB) return idA === idB;
    const a = (nameA || "").trim().toLowerCase();
    const b = (nameB || "").trim().toLowerCase();
    return Boolean(a && b && a === b);
  };

  const formatDismissal = (ball: any): string => {
    const bowlerName = ball.bowlerName || "Unknown";
    const fielderName = (ball.fielderName || "").trim();
    const wType = (ball.wicketType || "").trim().toLowerCase();

    if (wType === "run out" || wType === "runout" || wType === "run_out") {
      return fielderName ? `run out (${fielderName})` : "run out";
    }
    if (
      wType === "c & b" ||
      wType === "c&b" ||
      wType === "caught and bowled" ||
      wType === "caught & bowled"
    ) {
      return `c & b ${bowlerName}`;
    }
    if (wType === "caught" || wType === "c") {
      if (
        fielderName &&
        isSamePerson(ball.fielderId, fielderName, ball.bowlerId, ball.bowlerName)
      ) {
        return `c & b ${bowlerName}`;
      }
      return fielderName ? `c ${fielderName} b ${bowlerName}` : `caught b ${bowlerName}`;
    }
    if (wType === "stumped" || wType === "st") {
      return fielderName ? `st ${fielderName} b ${bowlerName}` : `st b ${bowlerName}`;
    }
    if (wType === "bowled" || wType === "b") {
      return `b ${bowlerName}`;
    }
    if (wType === "hit wicket" || wType === "hitwicket" || wType === "hit_wicket") {
      return `hit wicket b ${bowlerName}`;
    }
    return wType ? `${wType} b ${bowlerName}` : `b ${bowlerName}`;
  };

  const isBowlerExemptExtra = (extraType?: string | null) =>
    extraType === "bye" ||
    extraType === "b" ||
    extraType === "lb" ||
    extraType === "legbye";

  // Aggregation logic for individual stats
  const getInningsStats = (innings: number) => {
    const inningsBalls = balls.filter((b) => b.innings === innings);
    const batsmenMap = new Map<string, any>();
    const bowlersMap = new Map<string, any>();
    const oversMap = new Map<number, any[]>();
    const extras = { total: 0, b: 0, lb: 0, w: 0, nb: 0 };
    const fallOfWickets: string[] = [];

    let runningRuns = 0;
    let runningWickets = 0;
    let runningLegalBalls = 0;

    const ensureBatter = (id: string, name?: string | null, photoUrl?: string | null) => {
      if (!batsmenMap.has(id)) {
        batsmenMap.set(id, {
          id,
          name: name || "Unknown",
          photoUrl: photoUrl || null,
          runs: 0,
          balls: 0,
          fours: 0,
          sixes: 0,
          out: false,
          dismissal: "",
          wicketType: null,
        });
      }
      return batsmenMap.get(id);
    };

    inningsBalls.forEach((ball, idx) => {
      // Batting order: register striker first, then non-striker (even if they haven't faced a ball)
      const strikerId = ball.strikerId || "unknown_bat";
      const striker = ensureBatter(strikerId, ball.strikerName, ball.strikerPhotoUrl);
      if (ball.nonStrikerId) {
        ensureBatter(ball.nonStrikerId, ball.nonStrikerName, ball.nonStrikerPhotoUrl);
      }

      if (countsAsBallFaced(ball)) {
        striker.balls += 1;
      }

      // Batsman runs (exclude extras for their personal tally)
      striker.runs += ball.runs || 0;
      if (ball.runs === 4) striker.fours += 1;
      if (ball.runs === 6) striker.sixes += 1;

      // Extras breakdown
      const extraRuns = ball.extra || 0;
      if (extraRuns > 0 || ball.extraType) {
        extras.total += extraRuns;
        if (ball.extraType === "b" || ball.extraType === "bye") extras.b += extraRuns;
        if (ball.extraType === "lb" || ball.extraType === "legbye") extras.lb += extraRuns;
        if (ball.extraType === "wd" || ball.extraType === "wide") extras.w += extraRuns;
        if (ball.extraType === "nb") extras.nb += extraRuns;
      }

      // Team running totals for fall of wickets
      runningRuns += (ball.runs || 0) + extraRuns;
      if (isLegalBall(ball)) {
        runningLegalBalls += 1;
      }

      if (ball.isWicket) {
        const outId = ball.outBatsmanId || strikerId;
        const isNonStrikerOut =
          Boolean(ball.outBatsmanId) && ball.outBatsmanId === ball.nonStrikerId;
        const outBatter = ensureBatter(
          outId,
          isNonStrikerOut ? ball.nonStrikerName : ball.strikerName,
          isNonStrikerOut ? ball.nonStrikerPhotoUrl : ball.strikerPhotoUrl,
        );
        outBatter.out = true;
        outBatter.dismissal = formatDismissal(ball);
        outBatter.wicketType = ball.wicketType || "bowled";

        runningWickets += 1;
        const overStr = `${Math.floor(runningLegalBalls / 6)}.${runningLegalBalls % 6}`;
        fallOfWickets.push(`${runningWickets}-${runningRuns} (${outBatter.name}, ${overStr} ov)`);
      }

      // Bowling Stats (insertion order = order first bowled)
      const bowlerId = ball.bowlerId || "unknown_bowl";
      if (!bowlersMap.has(bowlerId)) {
        bowlersMap.set(bowlerId, {
          id: bowlerId,
          name: ball.bowlerName || "Unknown",
          photoUrl: ball.bowlerPhotoUrl || null,
          balls: 0,
          maidens: 0,
          runs: 0,
          wickets: 0,
          dots: 0,
          wides: 0,
          noBalls: 0,
          fours: 0,
          sixes: 0,
        });
      }
      const bowler = bowlersMap.get(bowlerId);

      if (isLegalBall(ball)) {
        bowler.balls += 1;
      }
      if (ball.extraType === "wd" || ball.extraType === "wide") {
        bowler.wides += 1;
      }
      if (ball.extraType === "nb") {
        bowler.noBalls += 1;
      }

      // Runs conceded: includes extras except byes/leg-byes
      if (!isBowlerExemptExtra(ball.extraType)) {
        const totalConceded = (ball.runs || 0) + extraRuns;
        bowler.runs += totalConceded;
        if (totalConceded === 0) bowler.dots += 1;
        if (ball.runs === 4) bowler.fours += 1;
        if (ball.runs === 6) bowler.sixes += 1;
      }

      if (ball.isWicket && ball.wicketType !== "run out") {
        bowler.wickets += 1;
      }

      // Group deliveries by over index for maiden calculation
      const computedOver = getBallOverIndex(ball);
      const overIdx = computedOver !== undefined ? computedOver : Math.floor(idx / 6);
      if (!oversMap.has(overIdx)) {
        oversMap.set(overIdx, []);
      }
      oversMap.get(overIdx)!.push(ball);
    });

    // Maiden = complete over (6 legal balls) by the same bowler conceding 0 runs (excluding byes/leg-byes)
    oversMap.forEach((overBalls) => {
      const legalBalls = overBalls.filter((b) => isLegalBall(b));
      if (legalBalls.length !== 6) return;
      const firstBowlerId = legalBalls[0].bowlerId || "unknown_bowl";
      const sameBowler = legalBalls.every(
        (b) => (b.bowlerId || "unknown_bowl") === firstBowlerId,
      );
      if (!sameBowler) return;
      const conceded = overBalls
        .filter((b) => (b.bowlerId || "unknown_bowl") === firstBowlerId && !isBowlerExemptExtra(b.extraType))
        .reduce((sum, b) => sum + (b.runs || 0) + (b.extra || 0), 0);
      if (conceded === 0 && bowlersMap.has(firstBowlerId)) {
        bowlersMap.get(firstBowlerId).maidens += 1;
      }
    });

    return {
      batsmen: Array.from(batsmenMap.values()),
      bowlers: Array.from(bowlersMap.values()),
      extras,
      fallOfWickets,
      totalLegalBalls: runningLegalBalls,
    };
  };

  const getMatchPlayerStats = () => {
    const inn1 = getInningsStats(1);
    const inn2 = getInningsStats(2);

    const combined: Record<string, any> = {};

    const processStats = (stats: any[], type: "batting" | "bowling") => {
      stats.forEach((s: any) => {
        if (!combined[s.id]) {
          combined[s.id] = {
            id: s.id,
            name: s.name,
            photoUrl: s.photoUrl,
            batting: null,
            bowling: null,
          };
        }
        combined[s.id][type] = s;
      });
    };

    processStats(inn1.batsmen, "batting");
    processStats(inn1.bowlers, "bowling");
    processStats(inn2.batsmen, "batting");
    processStats(inn2.bowlers, "bowling");

    return Object.values(combined).sort((a: any, b: any) => {
      const scoreA = (a.batting?.runs || 0) + (a.bowling?.wickets || 0) * 20;
      const scoreB = (b.batting?.runs || 0) + (b.bowling?.wickets || 0) * 20;
      return scoreB - scoreA;
    });
  };

  const getMatchSummary = () => {
    const inn1 = getInningsStats(1);
    const inn2 = getInningsStats(2);

    const allPerformers: any[] = [];

    [...inn1.batsmen, ...inn2.batsmen].forEach((p) => {
      allPerformers.push({ ...p, type: "batting", score: p.runs });
    });

    [...inn1.bowlers, ...inn2.bowlers].forEach((p) => {
      // Wicket is worth roughly 20-30 runs in performance weight
      allPerformers.push({
        ...p,
        type: "bowling",
        score: p.wickets * 25 - p.runs / 2,
      });
    });

    return allPerformers.sort((a, b) => b.score - a.score).slice(0, 4);
  };

  const getMatchStats = () => {
    const [inn1Team, inn2Team] = getInningsTeams(match);
    const stats = {
      teamA: {
        dots: 0,
        fours: 0,
        sixes: 0,
        extras: { wd: 0, nb: 0, b: 0, lb: 0 },
        totalExtras: 0,
      },
      teamB: {
        dots: 0,
        fours: 0,
        sixes: 0,
        extras: { wd: 0, nb: 0, b: 0, lb: 0 },
        totalExtras: 0,
      },
    };

    balls.forEach((ball) => {
      const teamKey = ball.innings === 1 ? inn1Team.key : inn2Team.key;
      const team = stats[teamKey];
      if (ball.runs === 0 && !ball.extraType) team.dots += 1;
      if (ball.runs === 4) team.fours += 1;
      if (ball.runs === 6) team.sixes += 1;
      if (ball.extraType) {
        team.totalExtras += ball.extra || 0;
        if (ball.extraType === "wd" || ball.extraType === "wide") team.extras.wd += ball.extra || 0;
        if (ball.extraType === "nb") team.extras.nb += ball.extra || 0;
        if (ball.extraType === "b" || ball.extraType === "bye") team.extras.b += ball.extra || 0;
        if (ball.extraType === "lb" || ball.extraType === "legbye") team.extras.lb += ball.extra || 0;
      }
    });

    return stats;
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={awaitingFinalization ? "Scorecard" : match.status === "live" ? "Live scorecard" : "Match details"}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.15 }}
        onClick={(e) => e.stopPropagation()}
        className="bg-bg-secondary border border-border-strong rounded-xl w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl relative"
      >
        <div className="shrink-0 px-4 sm:px-6 pt-4 sm:pt-5 border-b border-border-main">
          <div className="flex justify-between items-start gap-3 mb-4">
            <div className="min-w-0">
              <div className="flex items-center flex-wrap gap-2 mb-1">
                {matchNumber && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-bg-elevated border border-border-strong text-xs font-semibold text-text-secondary tabular-nums">
                    Match {matchNumber}
                  </span>
                )}
                <h2 className="text-lg md:text-xl font-bold text-text-primary">
                  {awaitingFinalization ? "Scorecard" : match.status === "live" ? "Live scorecard" : "Match details"}
                </h2>
                {awaitingFinalization ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-amber-500/15 border border-amber-500/30 rounded-full text-xs font-semibold text-amber-400">
                    <span className="w-1.5 h-1.5 bg-amber-400 rounded-full" />
                    Awaiting finalization
                  </span>
                ) : match.status === "live" ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-red-500/15 border border-red-500/30 rounded-full text-xs font-semibold text-red-400">
                    <span className="w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse" />
                    Live
                  </span>
                ) : null}
              </div>
              <p className="text-sm font-medium text-text-secondary truncate">
                {match.teamAName} <span className="text-brand">vs</span> {match.teamBName}
              </p>
              {awaitingFinalization && (
                <p className="mt-1.5 text-sm font-semibold text-amber-300">
                  {getMatchResultText(match, teams)}
                </p>
              )}
              {match.status === "completed" && match.potmName && (
                <div className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-amber-500/10 border border-amber-500/25 rounded-full">
                  <Trophy size={12} className="text-amber-400" />
                  <span className="text-xs font-medium text-amber-400">
                    Player of the match: {match.potmName}
                  </span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close match details"
              className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 flex items-center justify-center bg-bg-elevated/60 hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors shrink-0"
            >
              <X size={20} />
            </button>
          </div>

          <div className="flex gap-2 sm:gap-6 overflow-x-auto no-scrollbar -mb-px">
            {[
              { id: "scorecard", label: "Scorecard", icon: <BarChart2 size={15} /> },
              { id: "stats", label: "Stats", icon: <Activity size={15} /> },
              { id: "players", label: "Players", icon: <Users size={15} /> },
              { id: "summary", label: "Impact", icon: <Trophy size={15} /> },
              {
                id: "timeline",
                label: match.status === "live" ? "Commentary" : "Timeline",
                icon: <Calendar size={15} />,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`flex items-center gap-1.5 min-h-[44px] px-2 text-sm font-medium transition-colors border-b-2 shrink-0 whitespace-nowrap ${
                  activeTab === tab.id
                    ? "border-brand text-brand"
                    : "border-transparent text-text-secondary hover:text-text-primary"
                }`}
              >
                {tab.icon} {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {loading ? (
            <div className="py-20 flex flex-col items-center gap-3">
              <div className="w-10 h-10 border-4 border-brand border-t-transparent rounded-full animate-spin"></div>
              <p className="text-sm font-medium text-text-secondary">
                Loading match data...
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {activeTab === "scorecard" && (
                <div className="space-y-8">
                  {match.status === "completed" && (
                    <motion.div
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="p-4 sm:p-5 bg-brand text-black rounded-xl text-center font-bold text-base sm:text-lg"
                    >
                      {getMatchResultText(match, teams)}
                    </motion.div>
                  )}

                  {inningsTeams.map((t) => {
                    const { batsmen, bowlers, extras, fallOfWickets, totalLegalBalls } = getInningsStats(t.innings);

                    if (batsmen.length === 0 && bowlers.length === 0)
                      return null;

                    const teamDoc = teams.find((tm: any) => tm.id === t.teamId);
                    const squad =
                      (teamDoc?.fullPlayers?.length ? teamDoc.fullPlayers : teamDoc?.players) || [];
                    const battedIds = new Set(batsmen.map((b: any) => b.id));
                    const didNotBat = squad.filter(
                      (p: any) => p?.id && !battedIds.has(p.id),
                    );
                    const isInProgress =
                      match.status === "live" && (match.currentInnings || 1) === t.innings;
                    const totalBalls = oversToBalls(t.score.overs) || totalLegalBalls;
                    const runRate =
                      totalBalls > 0
                        ? ((t.score.runs || 0) / (totalBalls / 6)).toFixed(2)
                        : "0.00";
                    const targetRuns = (inningsTeams[0].score.runs || 0) + 1;
                    const targetOvers = match.maxOvers || defaultOvers;

                    return (
                      <div key={`innings-${t.innings}`} className="space-y-5">
                        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border-main pb-3">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-brand mb-0.5">
                              Innings {t.innings}
                            </div>
                            <h3 className="text-xl sm:text-2xl font-bold text-text-primary">
                              {t.name}
                              {t.innings === 2 && (
                                <span className="ml-2 text-sm sm:text-base font-medium text-text-secondary tabular-nums whitespace-nowrap">
                                  (T: {targetRuns} {targetRuns === 1 ? "run" : "runs"}
                                  {targetOvers ? ` from ${targetOvers} ov` : ""})
                                </span>
                              )}
                            </h3>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-2xl sm:text-3xl font-bold text-text-primary tabular-nums">
                              {t.score.runs}
                              <span className="text-brand">/</span>
                              {t.score.wickets}
                            </div>
                            <div className="text-xs text-text-secondary tabular-nums">
                              {formatOversLabel(t.score.overs)}
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-6">
                          {/* Batting Card */}
                          <div className="space-y-2">
                            <div className="text-xs font-semibold text-text-secondary">
                              Batting
                            </div>
                            <div className="overflow-x-auto no-scrollbar rounded-lg border border-border-main bg-bg-main/40">
                              <table className="w-full min-w-[420px] text-left">
                                <thead>
                                  <tr className="text-xs font-semibold text-text-secondary border-b border-border-main">
                                    <th className="py-2.5 px-3">Batter</th>
                                    <th className="py-2.5 px-2 text-right">R</th>
                                    <th className="py-2.5 px-2 text-right">B</th>
                                    <th className="py-2.5 px-2 text-right">4s</th>
                                    <th className="py-2.5 px-2 text-right">6s</th>
                                    <th className="py-2.5 px-3 text-right">SR</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border-main">
                                  {batsmen.map((b, idx) => (
                                    <tr key={idx} className="text-sm hover:bg-bg-elevated/40 transition-colors">
                                      <td className="py-2.5 px-3">
                                        <div className="font-semibold text-text-primary flex items-center gap-1.5">
                                          {b.name}
                                          {b.out && b.runs === 0 && (
                                            <span title="Duck" className="inline-flex">
                                              <DuckIcon size={18} />
                                              <span className="sr-only">Duck</span>
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-xs text-text-secondary mt-0.5 flex items-center gap-1.5">
                                          {b.out && <DismissalIcon type={b.wicketType} size={16} />}
                                          <span>{b.out ? b.dismissal : "Not out"}</span>
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-2 text-right font-bold text-text-primary tabular-nums">
                                        {b.runs}
                                      </td>
                                      <td className="py-2.5 px-2 text-right text-text-secondary tabular-nums">
                                        {b.balls}
                                      </td>
                                      <td className="py-2.5 px-2 text-right text-text-secondary tabular-nums">
                                        {b.fours}
                                      </td>
                                      <td className="py-2.5 px-2 text-right text-text-secondary tabular-nums">
                                        {b.sixes}
                                      </td>
                                      <td className="py-2.5 px-3 text-right text-brand font-semibold tabular-nums">
                                        {b.balls > 0
                                          ? ((b.runs / b.balls) * 100).toFixed(1)
                                          : "0.0"}
                                      </td>
                                    </tr>
                                  ))}
                                  <tr className="text-xs font-semibold bg-bg-elevated/40">
                                    <td className="py-2.5 px-3 text-text-secondary">
                                      Extras
                                    </td>
                                    <td colSpan={5} className="py-2.5 px-3 text-right text-text-primary tabular-nums">
                                      {extras.total}{" "}
                                      <span className="text-text-secondary font-normal ml-1">
                                        (b {extras.b}, lb {extras.lb}, w {extras.w}, nb {extras.nb})
                                      </span>
                                    </td>
                                  </tr>
                                  <tr className="text-xs font-bold bg-bg-elevated/70">
                                    <td className="py-2.5 px-3 text-text-primary">
                                      Total
                                    </td>
                                    <td colSpan={5} className="py-2.5 px-3 text-right text-text-primary tabular-nums">
                                      {t.score.runs}/{t.score.wickets}{" "}
                                      <span className="text-text-secondary font-normal ml-1">
                                        ({t.score.overs} ov, RR {runRate})
                                      </span>
                                    </td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                            {didNotBat.length > 0 && (
                              <div className="text-xs text-text-secondary px-1 leading-relaxed">
                                <span className="font-semibold text-text-primary">
                                  {isInProgress ? "Yet to bat:" : "Did not bat:"}
                                </span>{" "}
                                {didNotBat.map((p: any) => p.name).join(", ")}
                              </div>
                            )}
                            {fallOfWickets.length > 0 && (
                              <div className="text-xs text-text-secondary px-1 leading-relaxed">
                                <span className="font-semibold text-text-primary">
                                  Fall of wickets:
                                </span>{" "}
                                <span className="tabular-nums">
                                  {fallOfWickets.join(", ")}
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Bowling Card */}
                          <div className="space-y-2">
                            <div className="text-xs font-semibold text-blue-400">
                              Bowling
                            </div>
                            <div className="overflow-x-auto no-scrollbar rounded-lg border border-border-main bg-bg-main/40">
                              <table className="w-full min-w-[500px] text-left">
                                <thead>
                                  <tr className="text-xs font-semibold text-text-secondary border-b border-border-main">
                                    <th className="py-2.5 px-3">Bowler</th>
                                    <th className="py-2.5 px-2 text-right">O</th>
                                    <th className="py-2.5 px-2 text-right">M</th>
                                    <th className="py-2.5 px-2 text-right">R</th>
                                    <th className="py-2.5 px-2 text-right">W</th>
                                    <th className="py-2.5 px-2 text-right">0s</th>
                                    <th className="py-2.5 px-2 text-right">WD</th>
                                    <th className="py-2.5 px-2 text-right">NB</th>
                                    <th className="py-2.5 px-3 text-right">Econ</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border-main">
                                  {bowlers.map((b, idx) => {
                                    const overs = `${Math.floor(b.balls / 6)}.${b.balls % 6}`;
                                    return (
                                      <tr key={idx} className="text-sm hover:bg-bg-elevated/40 transition-colors">
                                        <td className="py-2.5 px-3 font-semibold text-text-primary">
                                          {b.name}
                                        </td>
                                        <td className="py-2.5 px-2 text-right text-text-secondary tabular-nums">
                                          {overs}
                                        </td>
                                        <td className="py-2.5 px-2 text-right text-text-secondary tabular-nums">
                                          {b.maidens}
                                        </td>
                                        <td className="py-2.5 px-2 text-right font-medium text-text-primary tabular-nums">
                                          {b.runs}
                                        </td>
                                        <td className="py-2.5 px-2 text-right font-bold text-brand tabular-nums">
                                          {b.wickets}
                                        </td>
                                        <td className="py-2.5 px-2 text-right text-text-secondary tabular-nums">
                                          {b.dots}
                                        </td>
                                        <td className="py-2.5 px-2 text-right text-text-secondary tabular-nums">
                                          {b.wides}
                                        </td>
                                        <td className="py-2.5 px-2 text-right text-text-secondary tabular-nums">
                                          {b.noBalls}
                                        </td>
                                        <td className="py-2.5 px-3 text-right text-text-secondary tabular-nums">
                                          {b.balls > 0
                                            ? ((b.runs / b.balls) * 6).toFixed(2)
                                            : "0.00"}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {activeTab === "stats" && (
                <div className="space-y-8">
                  <Suspense fallback={<Loading label="Loading chart..." />}>
                    <MatchAnalyticsChart balls={balls} match={match} />
                  </Suspense>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {inningsTeams.map((t) => ({
                      name: t.name,
                      stats: getMatchStats()[t.key],
                    })).map((t, idx) => (
                      <div key={idx} className="space-y-4">
                        <h3 className="text-lg font-bold text-text-primary border-b border-border-main pb-2">
                          {t.name}
                        </h3>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="bg-bg-main p-4 rounded-xl border border-border-main text-center">
                            <div className="text-xl sm:text-2xl font-bold text-brand tabular-nums">
                              {t.stats.dots}
                            </div>
                            <div className="text-xs font-medium text-text-secondary mt-0.5">
                              Dot balls
                            </div>
                          </div>
                          <div className="bg-bg-main p-4 rounded-xl border border-border-main text-center">
                            <div className="text-xl sm:text-2xl font-bold text-text-primary tabular-nums">
                              {t.stats.fours}
                            </div>
                            <div className="text-xs font-medium text-text-secondary mt-0.5">
                              Fours (4s)
                            </div>
                          </div>
                          <div className="bg-bg-main p-4 rounded-xl border border-border-main text-center">
                            <div className="text-xl sm:text-2xl font-bold text-text-primary tabular-nums">
                              {t.stats.sixes}
                            </div>
                            <div className="text-xs font-medium text-text-secondary mt-0.5">
                              Sixes (6s)
                            </div>
                          </div>
                          <div className="bg-bg-main p-4 rounded-xl border border-border-main text-center">
                            <div className="text-xl sm:text-2xl font-bold text-brand tabular-nums">
                              {t.stats.totalExtras}
                            </div>
                            <div className="text-xs font-medium text-text-secondary mt-0.5">
                              Extra runs
                            </div>
                          </div>
                        </div>
                        <div className="bg-bg-main p-4 rounded-xl border border-border-main space-y-2.5">
                          <div className="text-xs font-semibold text-text-secondary border-b border-border-main pb-2">
                            Extras breakdown
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-text-secondary">Wide (WD)</span>
                            <span className="font-semibold text-text-primary tabular-nums">
                              {t.stats.extras.wd}
                            </span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-text-secondary">No ball (NB)</span>
                            <span className="font-semibold text-text-primary tabular-nums">
                              {t.stats.extras.nb}
                            </span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-text-secondary">Bye (B)</span>
                            <span className="font-semibold text-text-primary tabular-nums">
                              {t.stats.extras.b}
                            </span>
                          </div>
                          <div className="flex justify-between text-sm">
                            <span className="text-text-secondary">Leg bye (LB)</span>
                            <span className="font-semibold text-text-primary tabular-nums">
                              {t.stats.extras.lb}
                            </span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeTab === "players" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {getMatchPlayerStats().map((p: any, idx: number) => (
                    <div
                      key={idx}
                      className="bg-bg-main border border-border-main rounded-xl p-4 flex items-center gap-3.5"
                    >
                      <div className="w-12 h-12 rounded-xl bg-bg-elevated border border-border-main overflow-hidden shrink-0 flex items-center justify-center">
                        {p.photoUrl ? (
                          <img
                            src={p.photoUrl}
                            alt={p.name}
                            className="w-full h-full object-cover"
                            loading="lazy"
                            referrerPolicy="no-referrer"
                          />
                        ) : (
                          <User size={22} className="text-text-dim" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="text-sm font-bold text-text-primary truncate mb-2">
                          {p.name}
                        </h4>
                        <div className="grid grid-cols-2 gap-4">
                          {p.batting ? (
                            <div className="space-y-0.5">
                              <div className="text-xs font-semibold text-brand">
                                Batting
                              </div>
                              <div className="flex items-baseline gap-1 tabular-nums">
                                <span className="text-base font-bold text-text-primary">
                                  {p.batting.runs}
                                </span>
                                <span className="text-xs text-text-secondary">
                                  ({p.batting.balls})
                                </span>
                              </div>
                              <div className="text-xs text-text-secondary tabular-nums">
                                {p.batting.fours}x4 • {p.batting.sixes}x6
                              </div>
                            </div>
                          ) : (
                            <div className="text-xs text-text-dim">DNB</div>
                          )}
                          {p.bowling ? (
                            <div className="space-y-0.5">
                              <div className="text-xs font-semibold text-blue-400">
                                Bowling
                              </div>
                              <div className="flex items-baseline gap-1 tabular-nums">
                                <span className="text-base font-bold text-text-primary">
                                  {p.bowling.wickets}/{p.bowling.runs}
                                </span>
                              </div>
                              <div className="text-xs text-text-secondary tabular-nums">
                                {Math.floor(p.bowling.balls / 6)}.{p.bowling.balls % 6} ov •{" "}
                                {p.bowling.balls > 0
                                  ? ((p.bowling.runs / p.bowling.balls) * 6).toFixed(1)
                                  : "0.0"}{" "}
                                eco
                              </div>
                            </div>
                          ) : (
                            <div className="text-xs text-text-dim">DNB</div>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {activeTab === "summary" && (
                <div className="space-y-8">
                  {match.aiSummary && (
                    <div className="bg-brand/5 border border-brand/20 rounded-xl p-5 space-y-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-brand/15 text-brand rounded-lg flex items-center justify-center shrink-0">
                          <Star size={20} />
                        </div>
                        <div>
                          <h3 className="text-base font-bold text-text-primary">
                            Match summary
                          </h3>
                          <p className="text-xs text-text-secondary">
                            Generated recap
                          </p>
                        </div>
                      </div>
                      <div className="prose prose-invert max-w-none text-sm leading-relaxed text-text-secondary">
                        <Markdown>{match.aiSummary}</Markdown>
                      </div>
                    </div>
                  )}

                  <div className="text-center space-y-1">
                    <Trophy size={32} className="mx-auto text-brand mb-2" />
                    <h3 className="text-xl font-bold text-text-primary">
                      Top performers
                    </h3>
                    <p className="text-xs text-text-secondary">
                      Key contributions from this match
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    {getMatchSummary().map((p, idx) => (
                      <div
                        key={idx}
                        className="bg-bg-main border border-border-main rounded-xl p-5 text-center space-y-3"
                      >
                        <div
                          className={`w-12 h-12 mx-auto rounded-xl flex items-center justify-center font-bold text-xs ${
                            p.type === "batting"
                              ? "bg-brand text-black"
                              : "bg-blue-500 text-white"
                          }`}
                        >
                          {p.type === "batting" ? "BAT" : "BWL"}
                        </div>
                        <div>
                          <div className="font-bold text-base text-text-primary truncate">
                            {p.name}
                          </div>
                          <div className="text-xs text-text-secondary">
                            {p.type === "batting" ? "Batter" : "Bowler"}
                          </div>
                        </div>
                        <div className="pt-3 border-t border-border-main space-y-1">
                          {p.type === "batting" ? (
                            <>
                              <div className="text-2xl font-bold text-brand tabular-nums">
                                {p.runs}
                              </div>
                              <div className="text-xs text-text-secondary tabular-nums">
                                {pluralize(p.balls, "ball")} • {p.fours}x4 • {p.sixes}x6
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="text-2xl font-bold text-blue-400 tabular-nums">
                                {p.wickets}/{p.runs}
                              </div>
                              <div className="text-xs text-text-secondary tabular-nums">
                                {Math.floor(p.balls / 6)}.{p.balls % 6} ov • {p.dots} dots
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {balls.length > 0 && (
                    <div className="space-y-5">
                      <div className="text-center space-y-1">
                        <Activity size={28} className="mx-auto text-blue-400 mb-1" />
                        <h3 className="text-lg font-bold text-text-primary">
                          Visualizations
                        </h3>
                        <p className="text-xs text-text-secondary">
                          Wagon wheel and cumulative run rate
                        </p>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        {(() => {
                          const regions: Record<string, number> = {};
                          balls.forEach((b) => {
                            if (b.region && b.runs > 0 && !b.isWicket) {
                              regions[b.region] =
                                (regions[b.region] || 0) + b.runs;
                            }
                          });
                          const pieData = Object.entries(regions).map(
                            ([name, value]) => ({ name, value }),
                          );
                          const COLORS = [
                            "#E2FF00",
                            "#3b82f6",
                            "#10b981",
                            "#f59e0b",
                            "#ef4444",
                            "#8b5cf6",
                            "#ec4899",
                            "#14b8a6",
                            "#f97316",
                          ];
                          if (pieData.length === 0)
                            return (
                              <div className="bg-bg-main border border-border-main rounded-xl p-6 flex flex-col items-center justify-center text-center h-[320px]">
                                <MapPin size={32} className="mb-3 text-text-dim" />
                                <h4 className="text-sm font-semibold text-text-primary">
                                  Wagon wheel
                                </h4>
                                <p className="text-xs text-text-secondary mt-1">
                                  No region data recorded for this match.
                                </p>
                              </div>
                            );
                          return (
                            <div className="bg-bg-main border border-border-main rounded-xl p-4 h-[340px] flex flex-col min-w-0">
                              <h4 className="text-center text-sm font-semibold text-text-secondary mb-3">
                                Wagon wheel (runs)
                              </h4>
                              <Suspense fallback={<Loading label="Loading chart..." />}>
                                <WagonWheelChart pieData={pieData} colors={COLORS} />
                              </Suspense>
                            </div>
                          );
                        })()}

                        {(() => {
                          const [inn1Info, inn2Info] = inningsTeams;
                          const inn1Balls = balls.filter((b) => b.innings === 1);
                          const inn2Balls = balls.filter((b) => b.innings === 2);
                          const overRuns1: Record<number, number> = {};
                          const overRuns2: Record<number, number> = {};

                          inn1Balls.forEach((b, idx) => {
                            const oRaw = getBallOverIndex(b);
                            const o = oRaw !== undefined ? oRaw : Math.floor(idx / 6);
                            overRuns1[o] = (overRuns1[o] || 0) + (b.runs || 0) + (b.extra || 0);
                          });
                          inn2Balls.forEach((b, idx) => {
                            const oRaw = getBallOverIndex(b);
                            const o = oRaw !== undefined ? oRaw : Math.floor(idx / 6);
                            overRuns2[o] = (overRuns2[o] || 0) + (b.runs || 0) + (b.extra || 0);
                          });

                          const keys1 = Object.keys(overRuns1).map(Number);
                          const keys2 = Object.keys(overRuns2).map(Number);
                          const maxInn1Over = keys1.length > 0 ? Math.max(...keys1) : -1;
                          const maxInn2Over = keys2.length > 0 ? Math.max(...keys2) : -1;
                          const maxOver = Math.max(maxInn1Over, maxInn2Over, 0);

                          let cum1 = 0;
                          let cum2 = 0;
                          const chartData: { over: number; teamA?: number; teamB?: number }[] = [];
                          for (let o = 0; o <= maxOver; o++) {
                            cum1 += overRuns1[o] || 0;
                            cum2 += overRuns2[o] || 0;
                            chartData.push({
                              over: o + 1,
                              teamA: o <= maxInn1Over ? cum1 : undefined,
                              teamB: o <= maxInn2Over ? cum2 : undefined,
                            });
                          }

                          return (
                            <div className="bg-bg-main border border-border-main rounded-xl p-4 h-[340px] flex flex-col min-w-0">
                              <h4 className="text-center text-sm font-semibold text-text-secondary mb-3">
                                Worm chart (cumulative runs)
                              </h4>
                              <Suspense fallback={<Loading label="Loading chart..." />}>
                                <WormChart
                                  chartData={chartData}
                                  teamAName={inn1Info.name}
                                  teamBName={inn2Info.name}
                                />
                              </Suspense>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {activeTab === "timeline" && (
                <div className="space-y-6">
                  {balls.length > 0 ? (
                    <div className="space-y-8">
                      {[...inningsTeams].reverse().map((innTeam) => {
                        const inn = innTeam.innings;
                        const innBalls = balls.filter((b) => b.innings === inn);
                        if (innBalls.length === 0) return null;

                        const oversMap: Record<number, any[]> = {};
                        innBalls.forEach((ball, idx) => {
                          const computedOver = getBallOverIndex(ball);
                          const overNum =
                            computedOver !== undefined
                              ? computedOver
                              : Math.floor(idx / 6);
                          if (!oversMap[overNum]) oversMap[overNum] = [];
                          oversMap[overNum].push(ball);
                        });
                        const sortedOverNums = Object.keys(oversMap)
                          .map(Number)
                          .sort((a, b) => b - a);

                        return (
                          <div key={inn} className="space-y-3">
                            <div className="sticky top-0 z-10 bg-bg-secondary/95 backdrop-blur-sm py-2 border-b border-brand/25">
                              <div className="text-xs font-semibold text-brand">
                                Innings {inn} · {innTeam.name}
                              </div>
                            </div>
                            <div className="space-y-3">
                              {sortedOverNums.map((overNum) => {
                                const overBalls = oversMap[overNum];
                                let legalCount = 0;
                                return (
                                  <div
                                    key={overNum}
                                    className="bg-bg-main border border-border-main rounded-xl p-4"
                                  >
                                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                                      <div className="flex items-center gap-3 shrink-0">
                                        <div className="w-12 h-12 bg-brand text-black rounded-xl flex flex-col items-center justify-center font-bold tabular-nums">
                                          <span className="text-xs opacity-75 leading-none">
                                            Ov
                                          </span>
                                          <span className="text-base leading-tight">
                                            {overNum}
                                          </span>
                                        </div>
                                        <div>
                                          <p className="text-sm font-semibold text-text-primary">
                                            {overBalls[overBalls.length - 1]
                                              ?.bowlerName || "Bowler"}
                                          </p>
                                          <p className="text-xs text-text-secondary tabular-nums">
                                            Conceded:{" "}
                                            {overBalls.reduce(
                                              (acc: any, b: any) =>
                                                acc +
                                                (b.runs || 0) +
                                                (b.extra || 0),
                                              0,
                                            )}{" "}
                                            runs
                                          </p>
                                        </div>
                                      </div>
                                      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                                        {overBalls.map(
                                          (ball: any, bIdx: number) => {
                                            if (isLegalBall(ball)) {
                                              legalCount += 1;
                                            }
                                            return (
                                              <div
                                                key={bIdx}
                                                className="flex flex-col items-center gap-1 shrink-0"
                                              >
                                                <div
                                                  className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold tabular-nums ${
                                                    ball.isWicket
                                                      ? "bg-red-500 text-white"
                                                      : ball.runs >= 4
                                                        ? "bg-brand text-black"
                                                        : ball.extraType
                                                          ? "bg-blue-500 text-white"
                                                          : "bg-bg-elevated text-text-primary border border-border-strong"
                                                  }`}
                                                  title={`${ball.strikerName} faced ${ball.bowlerName}${ball.extraType ? ` (${ball.extraType})` : ""}`}
                                                >
                                                  {ball.isWicket
                                                    ? "W"
                                                    : ball.extraType
                                                      ? ball.extraType.toUpperCase()
                                                      : ball.runs || 0}
                                                </div>
                                                <div className="text-xs text-text-secondary text-center leading-tight max-w-[56px] truncate">
                                                  {ball.strikerName?.split(" ")[0]}
                                                </div>
                                                <span className="text-xs font-medium text-brand tabular-nums leading-none">
                                                  {overNum}.{legalCount}
                                                </span>
                                              </div>
                                            );
                                          },
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-10 text-center bg-bg-main border border-dashed border-border-strong rounded-xl">
                      <BarChart2 size={36} className="mx-auto text-text-dim mb-3" />
                      <p className="text-sm font-medium text-text-secondary">
                        Awaiting the first delivery
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}

function MatchSetupModal({
  match,
  teams,
  onClose,
  onStart,
}: {
  match: any;
  teams: any[];
  onClose: () => void;
  onStart: (data: any) => void;
}) {
  const [battingFirst, setBattingFirst] = useState<"teamA" | "teamB">("teamA");
  const [striker, setStriker] = useState("");
  const [nonStriker, setNonStriker] = useState("");
  const [bowler, setBowler] = useState("");
  const [error, setError] = useState<string | null>(null);

  const battingTeam =
    battingFirst === "teamA"
      ? teams.find((t) => t.id === match.teamAId)
      : teams.find((t) => t.id === match.teamBId);
  const bowlingTeam =
    battingFirst === "teamA"
      ? teams.find((t) => t.id === match.teamBId)
      : teams.find((t) => t.id === match.teamAId);

  const handleStart = () => {
    setError(null);
    if (!striker || !nonStriker || !bowler) {
      setError("Incomplete Selection: Please assign all opening roles.");
      return;
    }
    if (striker === nonStriker) {
      setError(
        "Selection Error: Striker and Non-Striker must be distinct players.",
      );
      return;
    }

    const strikerPlayer = battingTeam?.fullPlayers.find(
      (p: any) => p.id === striker,
    );
    const nonStrikerPlayer = battingTeam?.fullPlayers.find(
      (p: any) => p.id === nonStriker,
    );
    const bowlerPlayer = bowlingTeam?.fullPlayers.find(
      (p: any) => p.id === bowler,
    );

    onStart({
      battingFirst,
      strikerId: striker || null,
      strikerName: strikerPlayer?.name || null,
      strikerRole: strikerPlayer?.role || null,
      strikerPhotoUrl: strikerPlayer?.photoUrl || null,
      nonStrikerId: nonStriker || null,
      nonStrikerName: nonStrikerPlayer?.name || null,
      nonStrikerRole: nonStrikerPlayer?.role || null,
      nonStrikerPhotoUrl: nonStrikerPlayer?.photoUrl || null,
      bowlerId: bowler || null,
      bowlerName: bowlerPlayer?.name || null,
      bowlerRole: bowlerPlayer?.role || null,
      bowlerPhotoUrl: bowlerPlayer?.photoUrl || null,
    });
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-2.5 sm:p-4 bg-black/85 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Start match setup"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.15 }}
        onClick={(e) => e.stopPropagation()}
        className="bg-bg-secondary border border-border-strong rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl relative"
      >
        <div className="shrink-0 flex items-start justify-between gap-3 px-5 py-4 border-b border-border-main">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-text-primary">
              Start match
            </h2>
            <p className="text-xs text-text-secondary mt-0.5">
              Choose batting order and opening players
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close match setup"
            className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 flex items-center justify-center hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors shrink-0"
          >
            <X size={20} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-6">
          <div className="space-y-2.5">
            <label className="text-xs font-semibold text-text-secondary block">
              Batting first
            </label>
            <div className="grid grid-cols-2 gap-3">
              {[
                { id: "teamA", name: match.teamAName },
                { id: "teamB", name: match.teamBName },
              ].map((team) => (
                <button
                  key={team.id}
                  type="button"
                  onClick={() => {
                    setBattingFirst(team.id as any);
                    setStriker("");
                    setNonStriker("");
                    setBowler("");
                    setError(null);
                  }}
                  className={`min-h-[60px] p-3.5 rounded-xl border text-center transition-colors ${
                    battingFirst === team.id
                      ? "border-brand bg-brand text-black"
                      : "border-border-strong bg-bg-elevated text-text-primary hover:border-text-dim"
                  }`}
                >
                  <div className="text-sm font-bold truncate">{team.name}</div>
                  <div
                    className={`text-xs mt-0.5 ${
                      battingFirst === team.id ? "text-black/70" : "text-text-secondary"
                    }`}
                  >
                    Batting first
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <label className="text-xs font-semibold text-text-secondary block">
              Opening batters ({battingTeam?.name || "Batting team"})
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative">
                <select
                  value={striker}
                  onChange={(e) => {
                    const value = e.target.value;
                    setStriker(value);
                    if (value && value === nonStriker) setNonStriker("");
                    setError(null);
                  }}
                  aria-label="Select striker"
                  className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                >
                  <option value="" className="bg-bg-secondary text-text-dim">
                    Select striker
                  </option>
                  {battingTeam?.fullPlayers
                    ?.filter((p: any) => p.id !== nonStriker)
                    .map((p: any) => (
                      <option key={p.id} value={p.id} className="bg-bg-secondary text-white">
                        {p.name}
                      </option>
                    ))}
                </select>
                <ChevronDown
                  size={16}
                  className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                />
              </div>

              <div className="relative">
                <select
                  value={nonStriker}
                  onChange={(e) => {
                    const value = e.target.value;
                    setNonStriker(value);
                    if (value && value === striker) setStriker("");
                    setError(null);
                  }}
                  aria-label="Select non-striker"
                  className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                >
                  <option value="" className="bg-bg-secondary text-text-dim">
                    Select non-striker
                  </option>
                  {battingTeam?.fullPlayers
                    ?.filter((p: any) => p.id !== striker)
                    .map((p: any) => (
                      <option key={p.id} value={p.id} className="bg-bg-secondary text-white">
                        {p.name}
                      </option>
                    ))}
                </select>
                <ChevronDown
                  size={16}
                  className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                />
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            <label className="text-xs font-semibold text-text-secondary block">
              Opening bowler ({bowlingTeam?.name || "Bowling team"})
            </label>
            <div className="relative">
              <select
                value={bowler}
                onChange={(e) => setBowler(e.target.value)}
                aria-label="Select opening bowler"
                className="w-full min-h-[44px] bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
              >
                <option value="" className="bg-bg-secondary text-text-dim">
                  Select opening bowler
                </option>
                {bowlingTeam?.fullPlayers?.map((p: any) => (
                  <option key={p.id} value={p.id} className="bg-bg-secondary text-white">
                    {p.name}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={16}
                className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
              />
            </div>
          </div>

          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="p-3.5 bg-red-500/10 border border-red-500/30 rounded-lg flex items-center gap-2.5 text-sm text-red-400"
              >
                <AlertTriangle size={16} className="shrink-0" />
                <span>{error}</span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="shrink-0 flex flex-col-reverse sm:flex-row gap-2.5 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border-main bg-bg-secondary">
          <button
            type="button"
            onClick={onClose}
            className="sm:w-32 min-h-[44px] border border-border-strong rounded-lg text-sm font-medium text-text-primary hover:bg-bg-elevated transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleStart}
            disabled={!striker || !nonStriker || !bowler || striker === nonStriker}
            className={`flex-1 min-h-[48px] rounded-lg font-semibold text-base transition-colors ${
              !striker || !nonStriker || !bowler || striker === nonStriker
                ? "bg-bg-surface text-text-dim cursor-not-allowed"
                : "bg-brand text-black hover:bg-brand-hover"
            }`}
          >
            Start match
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function MatchesSection({
  matches,
  teams,
  isOrganizer,
  canScore,
  tournamentId,
  onUpdate,
  defaultOvers,
  tournamentName,
}: {
  matches: any[];
  teams: any[];
  isOrganizer: boolean;
  canScore?: boolean;
  tournamentId: string;
  onUpdate: () => void;
  defaultOvers?: number;
  tournamentName?: string;
}) {
  const allowScore = canScore ?? isOrganizer;
  const [showMatchModal, setShowMatchModal] = useState(false);
  const [showPlayoffsModal, setShowPlayoffsModal] = useState(false);
  const [qualifiersCount, setQualifiersCount] = useState<number>(4);
  const [generationMode, setGenerationMode] = useState<"round-robin" | "playoffs">("round-robin");
  const [roundRobinCount, setRoundRobinCount] = useState<string>("all");
  const [isGeneratingPlayoffs, setIsGeneratingPlayoffs] = useState(false);
  const [matchToDelete, setMatchToDelete] = useState<string | null>(null);
  const [editCompletedMatch, setEditCompletedMatch] = useState<any | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [teamA, setTeamA] = useState("");
  const [teamB, setTeamB] = useState("");
  const [venue, setVenue] = useState("");
  const [matchDate, setMatchDate] = useState("");
  const [matchTime, setMatchTime] = useState("");
  const [maxOvers, setMaxOvers] = useState(defaultOvers?.toString() || "20");
  const [matchStage, setMatchStage] = useState<"league" | "playoff">("league");
  const [matchError, setMatchError] = useState("");

  const [autoVenue, setAutoVenue] = useState("");
  const [autoStartDate, setAutoStartDate] = useState("");
  const [autoTime, setAutoTime] = useState("");
  const [autoInterval, setAutoInterval] = useState("1");

  useEffect(() => {
    if (defaultOvers) {
      setMaxOvers(defaultOvers.toString());
    }
  }, [defaultOvers]);
  const [selectedMatchStats, setSelectedMatchStats] = useState<any | null>(
    null,
  );
  const [matchBalls, setMatchBalls] = useState<any[]>([]);
  const [loadingStats, setLoadingStats] = useState(false);
  const [setupMatch, setSetupMatch] = useState<any | null>(null);
  const [startMatchError, setStartMatchError] = useState("");
  const [offlineStartConfirm, setOfflineStartConfirm] = useState<{
    match: any;
    updateData: Record<string, any>;
  } | null>(null);
  const [statusFilter, setStatusFilter] = useState<
    "all" | "scheduled" | "live" | "completed"
  >("all");
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  useEffect(() => {
    if (matches.length > 0) {
      const liveId = searchParams.get("liveMatchId");
      if (liveId && !selectedMatchStats) {
        const targetMatch = matches.find((m: any) => m.id === liveId);
        if (targetMatch) {
          fetchMatchStats(targetMatch);
        }
      }
    }
  }, [matches, searchParams, selectedMatchStats]);

  const [activeInningsToggle, setActiveInningsToggle] = useState<Record<string, number>>({});
  const orderedMatches = useMemo(() => sortAndNumberMatches(matches), [matches]);
  const matchNumberMap = useMemo(() => getMatchNumberMap(matches), [matches]);

  const statusCounts = useMemo(
    () => ({
      all: orderedMatches.length,
      scheduled: orderedMatches.filter((m) => m.status === "scheduled").length,
      live: orderedMatches.filter((m) => m.status === "live").length,
      completed: orderedMatches.filter((m) => m.status === "completed").length,
    }),
    [orderedMatches],
  );

  const filteredMatches = useMemo(
    () =>
      orderedMatches.filter(
        (m) => statusFilter === "all" || m.status === statusFilter,
      ),
    [orderedMatches, statusFilter],
  );

  const buildStartMatchUpdateData = (match: any, setupData: any) => ({
    status: "live",
    currentInnings: 1,
    isFreeHit: false,
    battingFirst: setupData.battingFirst,
    // If teamA bats first, currentBatting is teamA
    currentBattingTeamId:
      setupData.battingFirst === "teamA" ? match.teamAId : match.teamBId,
    strikerId: setupData.strikerId || null,
    strikerName: setupData.strikerName || null,
    strikerRole: setupData.strikerRole || null,
    strikerPhotoUrl: setupData.strikerPhotoUrl || null,
    nonStrikerId: setupData.nonStrikerId || null,
    nonStrikerName: setupData.nonStrikerName || null,
    nonStrikerRole: setupData.nonStrikerRole || null,
    nonStrikerPhotoUrl: setupData.nonStrikerPhotoUrl || null,
    bowlerId: setupData.bowlerId || null,
    bowlerName: setupData.bowlerName || null,
    bowlerRole: setupData.bowlerRole || null,
    bowlerPhotoUrl: setupData.bowlerPhotoUrl || null,
    strikerRuns: 0,
    strikerBalls: 0,
    nonStrikerRuns: 0,
    nonStrikerBalls: 0,
  });

  const handleConfirmOfflineStart = async () => {
    if (!offlineStartConfirm) return;
    const { match: targetMatch, updateData } = offlineStartConfirm;
    const matchRef = doc(db, "matches", targetMatch.id);
    setOfflineStartConfirm(null);
    setSetupMatch(null);

    if (typeof navigator !== "undefined" && navigator.onLine) {
      setStartMatchError("You are back online. Tap Start match again.");
      return;
    }

    try {
      const cachedSnap = await getDocFromCache(matchRef);
      if (!cachedSnap.exists() || cachedSnap.data().status !== "scheduled") {
        setStartMatchError("This match has already started or finished.");
        return;
      }
    } catch {
      setStartMatchError("This match has already started or finished.");
      return;
    }

    setStartMatchError("");

    await commitOfflineSafe(updateDoc(matchRef, updateData), (err) => {
      handleFirestoreError(err, OperationType.WRITE, `matches/${targetMatch.id}`);
    });

    navigate(`/scoring/${targetMatch.id}`);
  };

  const handleStartMatch = async (setupData: any) => {
    if (!setupMatch) return;
    setStartMatchError("");
    const matchRef = doc(db, "matches", setupMatch.id);
    const updateData = buildStartMatchUpdateData(setupMatch, setupData);

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      try {
        const cachedSnap = await getDocFromCache(matchRef);
        if (!cachedSnap.exists()) {
          setSetupMatch(null);
          setStartMatchError(
            "Match data is not saved on this phone yet. Connect to the internet to start it.",
          );
          return;
        }
        if (cachedSnap.data().status !== "scheduled") {
          setSetupMatch(null);
          setStartMatchError("This match has already started or finished.");
          return;
        }
      } catch {
        setSetupMatch(null);
        setStartMatchError(
          "Match data is not saved on this phone yet. Connect to the internet to start it.",
        );
        return;
      }

      const teamA = teams.find((t: any) => t.id === setupMatch.teamAId);
      const teamB = teams.find((t: any) => t.id === setupMatch.teamBId);
      const teamAHasPlayers = (teamA?.fullPlayers?.length ?? 0) > 0;
      const teamBHasPlayers = (teamB?.fullPlayers?.length ?? 0) > 0;
      if (!teamAHasPlayers || !teamBHasPlayers) {
        setSetupMatch(null);
        setStartMatchError(
          "Both teams' players must be loaded on this phone before starting offline.",
        );
        return;
      }

      setOfflineStartConfirm({ match: setupMatch, updateData });
      return;
    }

    try {
      const started = await runTransaction(db, async (transaction) => {
        const matchSnap = await transaction.get(matchRef);
        if (!matchSnap.exists() || matchSnap.data().status !== "scheduled") {
          return false;
        }

        // Update match with initialization data
        transaction.update(matchRef, updateData);
        return true;
      });

      if (!started) {
        setSetupMatch(null);
        setStartMatchError("This match has already started or finished.");
        return;
      }

      // Dispatch match start notifications asynchronously without blocking navigation
      sendMatchStartNotifications(setupMatch, tournamentName || "Cricket Tournament").catch(console.error);

      setSetupMatch(null);
      navigate(`/scoring/${setupMatch.id}`);
    } catch (err) {
      if (isOfflineOrUnavailableError(err)) {
        setSetupMatch(null);
        setStartMatchError("No internet connection. Try again.");
        return;
      }
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `matches/${setupMatch.id}`,
      );
    }
  };

  const fetchMatchStats = async (match: any) => {
    setSelectedMatchStats(match);
    setLoadingStats(true);
    try {
      const ballsQ = query(
        collection(db, "matches", match.id, "balls"),
        orderBy("timestamp", "asc"),
      );
      const ballsSnap = await getDocs(ballsQ);
      setMatchBalls(ballsSnap.docs.map((d) => d.data()));
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `matches/${match.id}/balls`);
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    if (!selectedMatchStats?.id || selectedMatchStats.status !== "live") return;

    const unsubscribeMatch = onSnapshot(
      doc(db, "matches", selectedMatchStats.id),
      (snap) => {
        if (snap.exists()) {
          setSelectedMatchStats({ id: snap.id, ...snap.data() });
        }
      },
    );

    const ballsQ = query(
      collection(db, "matches", selectedMatchStats.id, "balls"),
      orderBy("timestamp", "asc"),
    );
    const unsubscribeBalls = onSnapshot(ballsQ, (snap) => {
      setMatchBalls(snap.docs.map((d) => d.data()));
    });

    return () => {
      unsubscribeMatch();
      unsubscribeBalls();
    };
  }, [selectedMatchStats?.id]);

  const handleGeneratePlayoffs = async () => {
    setIsGeneratingPlayoffs(true);
    setMatchError("");

    try {
      // 1. Calculate Standings
      const standings = computeStandings(teams, matches);

      const getShiftedDate = (baseDateStr: string, daysToAdd: number) => {
        if (!baseDateStr) return "";
        try {
          const parts = baseDateStr.split("-");
          if (parts.length !== 3) return baseDateStr;
          const year = parseInt(parts[0], 10);
          const month = parseInt(parts[1], 10) - 1;
          const day = parseInt(parts[2], 10);
          
          const date = new Date(Date.UTC(year, month, day));
          date.setUTCDate(date.getUTCDate() + daysToAdd);
          
          const yyyy = date.getUTCFullYear();
          const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
          const dd = String(date.getUTCDate()).padStart(2, "0");
          return `${yyyy}-${mm}-${dd}`;
        } catch (err) {
          return baseDateStr;
        }
      };

      const batchBaseMs = Date.now();
      const createScheduledMatch = async (
        team1: any,
        team2: any,
        matchIdx: number,
        stage: "league" | "playoff",
      ) => {
        if (!team1?.id || !team2?.id || team1.id === team2.id) {
          throw new Error("A match must have two different teams.");
        }
        let finalDate = autoStartDate || "";
        if (autoStartDate && autoInterval !== "0") {
          const daysToAdd = matchIdx * Number(autoInterval || "1");
          finalDate = getShiftedDate(autoStartDate, daysToAdd);
        }

        await addDoc(collection(db, "matches"), {
          tournamentId,
          teamAId: team1.id,
          teamAName: team1.name,
          teamBId: team2.id,
          teamBName: team2.name,
          venue: autoVenue || "",
          matchDate: finalDate,
          matchTime: autoTime || "",
          status: "scheduled",
          stage,
          maxOvers: Number(maxOvers),
          currentInnings: 1,
          isFreeHit: false,
          score: {
            teamA: { runs: 0, wickets: 0, overs: 0 },
            teamB: { runs: 0, wickets: 0, overs: 0 },
          },
          createdAt: new Date(batchBaseMs + matchIdx).toISOString(),
        });
      };

      if (generationMode === "round-robin") {
        let targetTeams = [...teams];
        if (roundRobinCount !== "all") {
          const limit = Number(roundRobinCount);
          if (teams.length < limit) {
            setMatchError(`You have only registered ${teams.length} teams. Please register at least ${limit} teams to auto-schedule matches for them.`);
            setIsGeneratingPlayoffs(false);
            return;
          }
          const topIds = standings.slice(0, limit).map((t) => t.id);
          targetTeams = teams.filter((t) => topIds.includes(t.id));
        }

        if (targetTeams.length < 2) {
          setMatchError("Please register at least 2 teams to schedule round-robin matches.");
          setIsGeneratingPlayoffs(false);
          return;
        }

        let scheduleCreated = 0;
        for (let i = 0; i < targetTeams.length; i++) {
          for (let j = i + 1; j < targetTeams.length; j++) {
            const teamAUnit = targetTeams[i];
            const teamBUnit = targetTeams[j];

            // Prevent duplicating existing league matches (ignore playoff matches)
            const exists = matches.some(
              (m) =>
                m.stage !== "playoff" &&
                ((m.teamAId === teamAUnit.id && m.teamBId === teamBUnit.id) ||
                  (m.teamAId === teamBUnit.id && m.teamBId === teamAUnit.id))
            );

            if (!exists) {
              await createScheduledMatch(teamAUnit, teamBUnit, scheduleCreated, "league");
              scheduleCreated++;
            }
          }
        }

        setShowPlayoffsModal(false);
      } else {
        const topTeams = standings.slice(0, qualifiersCount);
        if (topTeams.length < qualifiersCount) {
          setMatchError("Not enough teams to generate playoffs.");
          setIsGeneratingPlayoffs(false);
          return;
        }

        if (qualifiersCount === 2) {
          await createScheduledMatch(topTeams[0], topTeams[1], 0, "playoff");
        } else if (qualifiersCount === 3) {
          await createScheduledMatch(topTeams[1], topTeams[2], 0, "playoff");
        } else if (qualifiersCount === 4) {
          await createScheduledMatch(topTeams[0], topTeams[3], 0, "playoff");
          await createScheduledMatch(topTeams[1], topTeams[2], 1, "playoff");
        } else if (qualifiersCount === 5) {
          await createScheduledMatch(topTeams[3], topTeams[4], 0, "playoff");
        } else if (qualifiersCount === 8) {
          await createScheduledMatch(topTeams[0], topTeams[7], 0, "playoff");
          await createScheduledMatch(topTeams[1], topTeams[6], 1, "playoff");
          await createScheduledMatch(topTeams[2], topTeams[5], 2, "playoff");
          await createScheduledMatch(topTeams[3], topTeams[4], 3, "playoff");
        }

        setShowPlayoffsModal(false);
      }
    } catch (err) {
      console.error(err);
      setMatchError("Failed to generate schedule.");
    } finally {
      setIsGeneratingPlayoffs(false);
    }
  };

  const handleCreateMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setMatchError("");
    if (!teamA || !teamB) {
      setMatchError("Select both teams");
      return;
    }
    if (teamA === teamB) {
      setMatchError("Select different teams");
      return;
    }
    const path = "matches";
    try {
      await addDoc(collection(db, path), {
        tournamentId,
        teamAId: teamA,
        teamAName: teams.find((t) => t.id === teamA)?.name || null,
        teamBId: teamB,
        teamBName: teams.find((t) => t.id === teamB)?.name || null,
        venue,
        matchDate,
        matchTime,
        status: "scheduled",
        stage: matchStage,
        maxOvers: Number(maxOvers),
        currentInnings: 1,
        isFreeHit: false,
        score: {
          teamA: { runs: 0, wickets: 0, overs: 0 },
          teamB: { runs: 0, wickets: 0, overs: 0 },
        },
        createdAt: new Date().toISOString(),
      });
      setMatchStage("league");
      setShowMatchModal(false);
      onUpdate();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const confirmDeleteMatch = async () => {
    if (!matchToDelete) return;
    setIsDeleting(true);
    const path = `matches/${matchToDelete}`;
    try {
      // First delete all balls in the subcollection
      const ballsQ = query(collection(db, "matches", matchToDelete, "balls"));
      const ballsSnap = await getDocs(ballsQ);
      const ballDeletions = ballsSnap.docs.map((d) =>
        deleteDoc(doc(db, "matches", matchToDelete, "balls", d.id)),
      );
      await Promise.all(ballDeletions);

      // Then delete the match itself
      await deleteDoc(doc(db, "matches", matchToDelete));
      onUpdate();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    } finally {
      setIsDeleting(false);
      setMatchToDelete(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 bg-bg-secondary p-4 sm:p-5 rounded-xl border border-border-main">
        {/* Top / Filter Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 w-full">
          <div className="flex items-center gap-2.5">
            <Trophy size={16} className="text-brand shrink-0" />
            <span className="text-sm font-semibold text-text-primary">
              Matches
            </span>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-none sm:min-w-[190px]">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                aria-label="Filter matches by status"
                className="w-full min-h-[44px] appearance-none bg-bg-elevated border border-border-strong rounded-lg pl-3.5 pr-10 text-sm font-medium text-text-primary outline-none focus:border-brand cursor-pointer"
              >
                <option value="all" className="bg-bg-secondary text-white">
                  All matches ({statusCounts.all})
                </option>
                <option value="scheduled" className="bg-bg-secondary text-white">
                  Scheduled ({statusCounts.scheduled})
                </option>
                <option value="live" className="bg-bg-secondary text-white">
                  Live ({statusCounts.live})
                </option>
                <option value="completed" className="bg-bg-secondary text-white">
                  Completed ({statusCounts.completed})
                </option>
              </select>
              <ChevronDown
                size={16}
                className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
              />
            </div>

            {isOrganizer && (
              <div className="hidden sm:flex items-center gap-2 shrink-0">
                <button
                  onClick={() => { setMatchError(""); setShowPlayoffsModal(true); }}
                  className="min-h-[44px] px-3.5 bg-purple-500/15 hover:bg-purple-500 border border-purple-500/30 text-purple-300 hover:text-white rounded-lg font-semibold text-sm transition-colors"
                >
                  Auto-schedule
                </button>
                <button
                  onClick={() => { setMatchError(""); setShowMatchModal(true); }}
                  className="min-h-[44px] px-4 bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover transition-colors flex items-center gap-1.5"
                >
                  <Plus size={16} /> Schedule
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Live Matches Indicator */}
        {orderedMatches.filter((m) => m.status === "live").length > 0 && (
          <div className="w-full grid grid-cols-1 gap-2 border-t border-border-main pt-3">
            {orderedMatches.filter((m) => m.status === "live").map((m) => {
              const currentInnings = m.currentInnings || 1;
              const isFirstInnings = currentInnings === 1;
              const isBattingA = (m.battingFirst || 'teamA') === 'teamA';
              const battingTeamName = isFirstInnings
                  ? (isBattingA ? m.teamAName : m.teamBName)
                  : (isBattingA ? m.teamBName : m.teamAName);

              return (
                <div
                  key={m.id}
                  className={`grid grid-cols-3 items-center gap-2 px-3.5 py-2.5 rounded-lg border text-xs font-semibold ${
                    isFirstInnings
                      ? 'bg-orange-500/10 border-orange-500/25 text-orange-400'
                      : 'bg-blue-500/10 border-blue-500/25 text-blue-400'
                  }`}
                >
                  <div className="truncate text-left" title={`${m.matchLabel} · ${battingTeamName}`}>
                    {m.matchLabel} · {battingTeamName}
                  </div>
                  <div className="text-center whitespace-nowrap tabular-nums">
                    Innings {currentInnings}
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <span className={`w-2 h-2 animate-pulse rounded-full ${isFirstInnings ? 'bg-orange-400' : 'bg-blue-400'}`} />
                    <span>Live</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {isOrganizer && (
          <div className="grid grid-cols-2 sm:hidden gap-2 border-t border-border-main pt-3">
            <button
              onClick={() => { setMatchError(""); setShowPlayoffsModal(true); }}
              className="min-h-[44px] px-3 bg-purple-500/15 hover:bg-purple-500 border border-purple-500/30 text-purple-300 hover:text-white rounded-lg font-semibold text-xs transition-colors text-center"
            >
              Auto-schedule
            </button>
            <button
              onClick={() => { setMatchError(""); setShowMatchModal(true); }}
              className="min-h-[44px] px-3 bg-brand text-black rounded-lg font-semibold text-xs hover:bg-brand-hover transition-colors text-center"
            >
              + Schedule match
            </button>
          </div>
        )}
      </div>

      {startMatchError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-sm"
        >
          <span>{startMatchError}</span>
          <button
            type="button"
            onClick={() => setStartMatchError("")}
            aria-label="Dismiss message"
            className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg hover:bg-amber-500/15 transition-colors shrink-0"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="flex flex-col gap-4">
        {filteredMatches.map((match) => {
          const awaitingFinalization = isMatchAwaitingFinalization(match, teams, defaultOvers);
          return (
          <div
            key={match.id}
            className="bg-bg-secondary border border-border-main rounded-xl p-4 sm:p-5 space-y-4 group hover:border-border-strong transition-colors cursor-pointer"
            onClick={() => {
              fetchMatchStats(match);
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center flex-wrap gap-2 min-w-0">
                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-bg-elevated text-text-primary border border-border-strong tabular-nums">
                  {match.matchLabel}
                </span>
                {match.stage === "playoff" && (
                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-500/15 text-purple-300 border border-purple-500/30">
                    Final / playoff
                  </span>
                )}
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                  awaitingFinalization
                    ? "bg-amber-500/15 text-amber-400 border-amber-500/30"
                    : match.status === "live"
                      ? "bg-brand/15 text-brand border-brand/30 capitalize"
                      : match.status === "completed"
                        ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/25 capitalize"
                        : "bg-bg-elevated text-text-secondary border-border-strong capitalize"
                }`}>
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      awaitingFinalization
                        ? "bg-amber-400"
                        : match.status === "live"
                          ? "bg-brand animate-pulse"
                          : match.status === "completed"
                            ? "bg-emerald-400"
                            : "bg-text-dim"
                    }`}
                  />
                  {awaitingFinalization
                    ? "Awaiting finalization"
                    : match.status === "innings_completed"
                      ? "Innings break"
                      : match.status}
                </span>
                {match.status === "completed" && match.aiSummary && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-brand/10 text-brand border border-brand/20">
                    <Check size={12} /> Summary
                  </span>
                )}
                {match.status === "completed" && match.potmName && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-500/10 text-amber-400 border border-amber-500/20">
                    <Trophy size={12} /> {match.potmName}
                  </span>
                )}
              </div>
              <div className="flex items-start gap-2 shrink-0">
                <div className="hidden sm:flex flex-col items-end gap-0.5 text-xs text-text-secondary">
                  <div className="flex items-center gap-1">
                    <MapPin size={12} className="text-text-dim" />
                    <span>{match.venue || "Venue not set"}</span>
                  </div>
                  {(match.matchDate || match.matchTime) && (
                    <div className="flex items-center gap-1 text-text-dim tabular-nums">
                      <Calendar size={12} />
                      <span>{match.matchDate || ""} {match.matchTime || ""}</span>
                    </div>
                  )}
                </div>
                {isOrganizer && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setMatchToDelete(match.id);
                    }}
                    aria-label="Delete match"
                    className="min-w-[40px] min-h-[40px] flex items-center justify-center text-text-secondary hover:text-red-400 bg-bg-elevated hover:bg-red-500/10 rounded-lg transition-colors"
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            </div>

            <div className="flex sm:hidden flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-secondary">
              <div className="flex items-center gap-1">
                <MapPin size={12} className="text-text-dim" />
                <span>{match.venue || "Venue not set"}</span>
              </div>
              {(match.matchDate || match.matchTime) && (
                <div className="flex items-center gap-1 tabular-nums">
                  <Calendar size={12} className="text-text-dim" />
                  <span>{match.matchDate || ""} {match.matchTime || ""}</span>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-4 items-center">
              <div className="flex items-center justify-between w-full gap-3">
                {(() => {
                  const teamAObj = teams.find((t) => t.id === match.teamAId);
                  const teamBObj = teams.find((t) => t.id === match.teamBId);
                  return (
                    <>
                      <div className="flex-1 min-w-0 text-center space-y-2">
                        <div className="w-12 h-12 sm:w-14 sm:h-14 bg-bg-elevated border border-border-strong rounded-xl mx-auto flex items-center justify-center font-bold text-brand text-xl overflow-hidden">
                          {teamAObj?.logoUrl ? (
                            <img
                              src={teamAObj.logoUrl}
                              alt={match.teamAName || "Team A"}
                              className="w-full h-full object-cover"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            match.teamAName?.charAt(0)
                          )}
                        </div>
                        <div className="text-sm font-bold text-text-primary leading-tight truncate px-1">
                          {match.teamAName}
                        </div>
                      </div>

                      <div className="shrink-0 flex flex-col items-center">
                        <span className="text-xs font-semibold text-text-dim">vs</span>
                        <div className="w-px h-8 bg-border-main my-1" />
                      </div>

                      <div className="flex-1 min-w-0 text-center space-y-2">
                        <div className="w-12 h-12 sm:w-14 sm:h-14 bg-bg-elevated border border-border-strong rounded-xl mx-auto flex items-center justify-center font-bold text-brand text-xl overflow-hidden">
                          {teamBObj?.logoUrl ? (
                            <img
                              src={teamBObj.logoUrl}
                              alt={match.teamBName || "Team B"}
                              className="w-full h-full object-cover"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            match.teamBName?.charAt(0)
                          )}
                        </div>
                        <div className="text-sm font-bold text-text-primary leading-tight truncate px-1">
                          {match.teamBName}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>

              {(match.status === "completed" || match.status === "live") && (() => {
                const currentInningsNum = activeInningsToggle[match.id] || 1;
                const isFirstInnings = currentInningsNum === 1;
                const isBattingA = (match.battingFirst || 'teamA') === 'teamA';
                const isTeamA = isFirstInnings ? isBattingA : !isBattingA;
                const score = isTeamA ? match.score.teamA : match.score.teamB;
                const battingName = isTeamA ? match.teamAName : match.teamBName;

                return (
                  <div className="w-full flex flex-col gap-3">
                    <div className="flex bg-bg-main p-1 rounded-lg border border-border-main gap-1">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveInningsToggle((prev) => ({ ...prev, [match.id]: 1 }));
                        }}
                        className={`flex-1 min-h-[38px] rounded-md text-xs font-semibold transition-colors ${
                          currentInningsNum === 1
                            ? "bg-brand text-black"
                            : "text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        Innings 1
                      </button>
                      {(match.currentInnings > 1 || match.status === "completed") && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveInningsToggle((prev) => ({ ...prev, [match.id]: 2 }));
                          }}
                          className={`flex-1 min-h-[38px] rounded-md text-xs font-semibold transition-colors ${
                            currentInningsNum === 2
                              ? "bg-brand text-black"
                              : "text-text-secondary hover:text-text-primary"
                          }`}
                        >
                          Innings 2
                        </button>
                      )}
                    </div>

                    <div className="flex items-center justify-center bg-bg-main p-4 rounded-xl border border-border-main">
                      <div className="text-center">
                        <div className="text-xs font-medium text-text-secondary mb-1">
                          {battingName} (batting)
                        </div>
                        <div className="text-2xl sm:text-3xl font-bold text-text-primary tabular-nums flex items-center justify-center">
                          <span>{score.runs}</span>
                          <span className="text-brand mx-0.5">/</span>
                          <span>{score.wickets}</span>
                        </div>
                        <div className="text-xs font-medium text-brand tabular-nums mt-0.5">
                          {formatOversLabel(score.overs)}
                        </div>
                      </div>
                    </div>
                    {match.status === "completed" && (
                      <div className="px-3 py-2 rounded-lg bg-brand/10 border border-brand/25 text-center text-xs sm:text-sm font-semibold text-amber-300">
                        {getMatchResultText(match, teams)}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="pt-3 border-t border-border-main flex flex-col sm:flex-row gap-2.5">
              {(match.status === "completed" || match.status === "live") && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    fetchMatchStats(match);
                  }}
                  className="flex-1 min-h-[44px] px-4 bg-bg-elevated hover:bg-border-strong text-text-primary rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2 border border-border-strong"
                >
                  {match.status === "live" && !awaitingFinalization ? (
                    <>
                      <span className="w-2 h-2 rounded-full bg-brand animate-pulse" />
                      Live scorecard
                    </>
                  ) : (
                    <>
                      <BarChart2 size={16} /> Scorecard
                    </>
                  )}
                </button>
              )}
              {allowScore && match.status === "scheduled" && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setSetupMatch(match);
                  }}
                  className="flex-1 min-h-[44px] px-4 bg-brand text-black rounded-lg text-sm font-semibold hover:bg-brand-hover transition-colors flex items-center justify-center gap-2"
                >
                  <Play size={15} fill="currentColor" /> Start match
                </button>
              )}
              {match.status === "live" && (
                <div className="flex-1" onClick={(e) => e.stopPropagation()}>
                  <Link
                    to={`/scoring/${match.id}`}
                    className="w-full min-h-[44px] px-4 bg-brand text-black rounded-lg text-sm font-semibold hover:bg-brand-hover transition-colors flex items-center justify-center gap-2"
                  >
                    {awaitingFinalization ? (
                      <>
                        <Check size={15} />{" "}
                        {allowScore ? "Finalize match" : "View result"}
                      </>
                    ) : (
                      <>
                        <Play size={15} fill="currentColor" />{" "}
                        {allowScore ? "Resume scoring" : "View live score"}
                      </>
                    )}
                  </Link>
                </div>
              )}
              {match.status === "completed" && (
                <div className="flex-1" onClick={(e) => e.stopPropagation()}>
                  {isOrganizer ? (
                    <button
                      onClick={() => { setMatchError(""); setEditCompletedMatch(match); }}
                      className="w-full min-h-[44px] px-4 bg-bg-elevated text-text-primary rounded-lg text-sm font-medium hover:bg-border-strong transition-colors flex items-center justify-center gap-2 border border-border-strong"
                    >
                      <Edit size={15} /> Edit score
                    </button>
                  ) : (
                    <Link
                      to={`/scoring/${match.id}`}
                      className="w-full min-h-[44px] px-4 bg-bg-elevated text-text-primary rounded-lg text-sm font-medium hover:bg-border-strong transition-colors flex items-center justify-center gap-2 border border-border-strong"
                    >
                      <Play size={15} fill="currentColor" /> View details
                    </Link>
                  )}
                </div>
              )}
              {match.status === "scheduled" && !allowScore && (
                <div className="w-full min-h-[44px] flex items-center justify-center bg-bg-main border border-border-main rounded-lg text-sm text-text-secondary">
                  Scheduled
                </div>
              )}
            </div>
          </div>
          );
        })}
      </div>
      {filteredMatches.length === 0 && (
        <div className="flex flex-col items-center justify-center p-8 sm:p-10 bg-bg-secondary border border-border-main rounded-xl text-center space-y-4">
          <Calendar size={36} className="text-brand/80" />
          <div className="space-y-1.5 max-w-md">
            <h3 className="text-lg font-bold text-text-primary">
              No matches yet
            </h3>
            <p className="text-sm text-text-secondary leading-relaxed">
              {isOrganizer
                ? "Get started by scheduling the first match. Choose teams, venue, and time."
                : "No matches have been scheduled for this tournament yet. Check back later."}
            </p>
          </div>
          {isOrganizer && (
            <button
              onClick={() => { setMatchError(""); setShowMatchModal(true); }}
              className="min-h-[44px] px-5 bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover transition-colors flex items-center gap-2"
            >
              <Plus size={16} /> Schedule first match
            </button>
          )}
        </div>
      )}
      {selectedMatchStats && (
        <MatchDetailsModal
          match={selectedMatchStats}
          balls={matchBalls}
          loading={loadingStats}
          matchNumber={matchNumberMap.get(selectedMatchStats.id)}
          teams={teams}
          defaultOvers={defaultOvers}
          onClose={() => setSelectedMatchStats(null)}
        />
      )}

      {/* Match Setup Modal */}
      <AnimatePresence>
        {setupMatch && (
          <MatchSetupModal
            match={setupMatch}
            teams={teams}
            onClose={() => setSetupMatch(null)}
            onStart={handleStartMatch}
          />
        )}
      </AnimatePresence>

      {/* Offline Start Confirmation Modal */}
      <AnimatePresence>
        {offlineStartConfirm && (
          <div
            className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm"
            onClick={() => setOfflineStartConfirm(null)}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="offline-start-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.15 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm bg-bg-secondary border border-border-strong rounded-xl p-5 shadow-2xl"
            >
              <div className="flex items-start gap-3 mb-4">
                <div className="w-9 h-9 shrink-0 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-300">
                  <AlertTriangle size={18} aria-hidden="true" />
                </div>
                <div>
                  <h3
                    id="offline-start-title"
                    className="text-base font-semibold text-text-primary mb-1"
                  >
                    Start match offline?
                  </h3>
                  <p className="text-sm text-text-secondary leading-relaxed">
                    You are offline. Score this match on this phone only. If another phone also starts it, scores can clash.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOfflineStartConfirm(null)}
                  className="min-h-[44px] px-4 rounded-lg text-sm font-medium text-text-secondary hover:text-text-primary hover:bg-bg-surface border border-border-main transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmOfflineStart}
                  className="min-h-[44px] px-4 rounded-lg text-sm font-semibold text-black bg-brand hover:bg-brand-hover transition-colors"
                >
                  Start offline
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {showPlayoffsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm"
          onClick={() => setShowPlayoffsModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Auto-schedule matches"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-bg-secondary border border-border-strong rounded-xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 flex items-start justify-between gap-2 px-5 py-4 border-b border-border-main">
              <div>
                <h2 className="text-lg font-bold text-text-primary">
                  Auto-schedule matches
                </h2>
                <p className="text-xs text-text-secondary mt-0.5">
                  Create a round-robin or playoff schedule
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPlayoffsModal(false)}
                aria-label="Close modal"
                className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 flex items-center justify-center hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors shrink-0"
              >
                <X size={20} />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              <div className="flex bg-bg-main p-1 rounded-lg border border-border-main gap-1">
                <button
                  type="button"
                  onClick={() => setGenerationMode("round-robin")}
                  className={`flex-1 min-h-[40px] rounded-md text-xs font-semibold transition-colors ${
                    generationMode === "round-robin"
                      ? "bg-purple-500 text-white"
                      : "text-text-secondary hover:text-text-primary"
                  }`}
                >
                  Round robin
                </button>
                <button
                  type="button"
                  onClick={() => setGenerationMode("playoffs")}
                  className={`flex-1 min-h-[40px] rounded-md text-xs font-semibold transition-colors ${
                    generationMode === "playoffs"
                      ? "bg-purple-500 text-white"
                      : "text-text-secondary hover:text-text-primary"
                  }`}
                >
                  Playoffs
                </button>
              </div>

              {matchError && (
                <div className="p-3 bg-red-500/10 border border-red-500/30 text-red-400 rounded-lg text-xs font-medium">
                  {matchError}
                </div>
              )}

              {generationMode === "round-robin" ? (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-text-secondary block">
                    Number of round-robin teams
                  </label>
                  <div className="relative">
                    <select
                      value={roundRobinCount}
                      onChange={(e) => setRoundRobinCount(e.target.value)}
                      className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                    >
                      <option value="all" className="bg-bg-secondary">
                        All registered teams ({teams.length})
                      </option>
                      <option value="3" className="bg-bg-secondary">Top 3 teams (standings)</option>
                      <option value="4" className="bg-bg-secondary">Top 4 teams (standings)</option>
                      <option value="5" className="bg-bg-secondary">Top 5 teams (standings)</option>
                      <option value="6" className="bg-bg-secondary">Top 6 teams (standings)</option>
                      <option value="8" className="bg-bg-secondary">Top 8 teams (standings)</option>
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                  <p className="text-xs text-text-secondary leading-relaxed">
                    Every selected team plays every other team once. Existing pairings are skipped.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  <label className="text-xs font-medium text-text-secondary block">
                    Number of qualified teams
                  </label>
                  <div className="relative">
                    <select
                      value={qualifiersCount}
                      onChange={(e) => setQualifiersCount(Number(e.target.value))}
                      className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                    >
                      <option value={2} className="bg-bg-secondary">Top 2 (final)</option>
                      <option value={3} className="bg-bg-secondary">Top 3 (eliminator and final)</option>
                      <option value={4} className="bg-bg-secondary">Top 4 (semi-finals)</option>
                      <option value={5} className="bg-bg-secondary">Top 5 (eliminators)</option>
                      <option value={8} className="bg-bg-secondary">Top 8 (quarter-finals)</option>
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                  <p className="text-xs text-text-secondary leading-relaxed">
                    Schedules playoff matches based on the current standings.
                  </p>
                </div>
              )}

              <div className="border-t border-border-main pt-4 space-y-3">
                <div className="text-xs font-semibold text-brand">
                  Scheduling options
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Default venue
                  </label>
                  <input
                    type="text"
                    value={autoVenue}
                    onChange={(e) => setAutoVenue(e.target.value)}
                    placeholder="e.g. Ground A"
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary placeholder:text-text-dim outline-none focus:border-brand"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-text-secondary block">
                      Start date
                    </label>
                    <input
                      type="date"
                      value={autoStartDate}
                      onChange={(e) => setAutoStartDate(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-text-secondary block">
                      Start time
                    </label>
                    <input
                      type="time"
                      value={autoTime}
                      onChange={(e) => setAutoTime(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Spacing
                  </label>
                  <div className="relative">
                    <select
                      value={autoInterval}
                      onChange={(e) => setAutoInterval(e.target.value)}
                      className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                    >
                      <option value="0" className="bg-bg-secondary text-white">Same day</option>
                      <option value="1" className="bg-bg-secondary text-white">Every day (1 day apart)</option>
                      <option value="2" className="bg-bg-secondary text-white">Every 2 days</option>
                      <option value="3" className="bg-bg-secondary text-white">Every 3 days</option>
                      <option value="7" className="bg-bg-secondary text-white">Weekly (7 days apart)</option>
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="shrink-0 flex gap-3 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border-main bg-bg-secondary">
              <button
                type="button"
                onClick={() => setShowPlayoffsModal(false)}
                disabled={isGeneratingPlayoffs}
                className="flex-1 min-h-[44px] border border-border-strong rounded-lg font-medium text-sm text-text-primary hover:bg-bg-elevated disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleGeneratePlayoffs}
                disabled={isGeneratingPlayoffs}
                className="flex-1 min-h-[44px] bg-purple-500 text-white rounded-lg font-semibold text-sm hover:bg-purple-400 disabled:opacity-50 transition-colors"
              >
                {isGeneratingPlayoffs ? "Generating..." : "Generate"}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {showMatchModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm"
          onClick={() => setShowMatchModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Schedule match"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-bg-secondary border border-border-strong rounded-xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-border-main">
              <h2 className="text-lg font-bold text-text-primary">
                Schedule match
              </h2>
              <button
                type="button"
                onClick={() => setShowMatchModal(false)}
                aria-label="Close modal"
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <form onSubmit={handleCreateMatch} className="flex flex-col flex-1 min-h-0">
              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
                {matchError && (
                  <div className="p-3 bg-red-500/10 border border-red-500/30 text-red-400 rounded-lg text-xs font-medium">
                    {matchError}
                  </div>
                )}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Team A
                  </label>
                  <div className="relative">
                    <select
                      value={teamA}
                      onChange={(e) => {
                        const value = e.target.value;
                        setTeamA(value);
                        if (value && value === teamB) setTeamB("");
                        setMatchError("");
                      }}
                      className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                      required
                    >
                      <option value="" className="bg-bg-secondary">Select team</option>
                      {teams
                        .filter((t) => t.id !== teamB)
                        .map((t) => (
                          <option key={t.id} value={t.id} className="bg-bg-secondary">{t.name}</option>
                        ))}
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Team B
                  </label>
                  <div className="relative">
                    <select
                      value={teamB}
                      onChange={(e) => {
                        const value = e.target.value;
                        setTeamB(value);
                        if (value && value === teamA) setTeamA("");
                        setMatchError("");
                      }}
                      className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                      required
                    >
                      <option value="" className="bg-bg-secondary">Select team</option>
                      {teams
                        .filter((t) => t.id !== teamA)
                        .map((t) => (
                          <option key={t.id} value={t.id} className="bg-bg-secondary">{t.name}</option>
                        ))}
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Total overs
                  </label>
                  <input
                    type="number"
                    value={maxOvers}
                    onChange={(e) => setMaxOvers(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand tabular-nums"
                    placeholder="e.g. 20"
                    required
                    min="1"
                    max="50"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Match type
                  </label>
                  <div className="relative">
                    <select
                      value={matchStage}
                      onChange={(e) => setMatchStage(e.target.value as "league" | "playoff")}
                      className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                    >
                      <option value="league" className="bg-bg-secondary">League</option>
                      <option value="playoff" className="bg-bg-secondary">Final or playoff</option>
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Venue
                  </label>
                  <input
                    type="text"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary placeholder:text-text-dim outline-none focus:border-brand"
                    placeholder="e.g. Lords Cricket Ground"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-text-secondary block">
                      Date
                    </label>
                    <input
                      type="date"
                      value={matchDate}
                      onChange={(e) => setMatchDate(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-text-secondary block">
                      Time
                    </label>
                    <input
                      type="time"
                      value={matchTime}
                      onChange={(e) => setMatchTime(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand"
                    />
                  </div>
                </div>
              </div>
              <div className="shrink-0 flex gap-3 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border-main bg-bg-secondary">
                <button
                  type="button"
                  onClick={() => setShowMatchModal(false)}
                  className="flex-1 min-h-[44px] border border-border-strong rounded-lg font-medium text-sm text-text-primary hover:bg-bg-elevated transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!teamA || !teamB || teamA === teamB}
                  className={`flex-1 min-h-[44px] rounded-lg font-semibold text-sm transition-colors ${
                    !teamA || !teamB || teamA === teamB
                      ? "bg-bg-surface text-text-dim cursor-not-allowed"
                      : "bg-brand text-black hover:bg-brand-hover"
                  }`}
                >
                  Schedule
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Edit Completed Match Modal */}
      {editCompletedMatch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Edit match score"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15 }}
            className="bg-bg-secondary border border-border-strong rounded-xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-border-main">
              <h2 className="text-lg font-bold text-text-primary">
                Edit match score
              </h2>
              <button
                type="button"
                onClick={() => setEditCompletedMatch(null)}
                aria-label="Close modal"
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center hover:bg-bg-elevated rounded-lg text-text-secondary hover:text-text-primary transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setIsDeleting(true);
                setMatchError("");
                try {
                  const tA = editCompletedMatch.teamAId;
                  const tB = editCompletedMatch.teamBId;

                  const targetScore = {
                    teamA: {
                      runs: Number((e.target as any).teamARuns.value),
                      wickets: Number((e.target as any).teamAWickets.value),
                      overs: Number((e.target as any).teamAOvers.value),
                    },
                    teamB: {
                      runs: Number((e.target as any).teamBRuns.value),
                      wickets: Number((e.target as any).teamBWickets.value),
                      overs: Number((e.target as any).teamBOvers.value),
                    }
                  };

                  let winnerId: string = "tie";
                  if (targetScore.teamA.runs > targetScore.teamB.runs) {
                    winnerId = tA;
                  } else if (targetScore.teamB.runs > targetScore.teamA.runs) {
                    winnerId = tB;
                  }

                  const stageValue =
                    (e.target as any).stage?.value === "playoff" ? "playoff" : "league";

                  await updateDoc(doc(db, "matches", editCompletedMatch.id), {
                    score: targetScore,
                    winnerId: winnerId,
                    stage: stageValue,
                  });
                  onUpdate();
                  setEditCompletedMatch(null);
                } catch (err) {
                  console.error(err);
                  setMatchError("Failed to update score. Please try again.");
                } finally {
                  setIsDeleting(false);
                }
              }}
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-5">
                {matchError && (
                  <div className="p-3 bg-red-500/10 border border-red-500/30 text-red-400 rounded-lg text-xs font-medium">
                    {matchError}
                  </div>
                )}
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-secondary block">
                    Match type
                  </label>
                  <div className="relative">
                    <select
                      name="stage"
                      defaultValue={editCompletedMatch.stage === "playoff" ? "playoff" : "league"}
                      className="w-full min-h-[44px] pl-3.5 pr-10 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand appearance-none cursor-pointer"
                    >
                      <option value="league" className="bg-bg-secondary">League</option>
                      <option value="playoff" className="bg-bg-secondary">Final or playoff</option>
                    </select>
                    <ChevronDown
                      size={16}
                      className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-text-secondary"
                    />
                  </div>
                </div>
                <div className="space-y-2.5">
                  <h3 className="text-sm font-semibold text-brand">{editCompletedMatch.teamAName}</h3>
                  <div className="grid grid-cols-3 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-xs text-text-secondary">Runs</span>
                      <input type="number" name="teamARuns" defaultValue={editCompletedMatch.score.teamA.runs} required className="w-full min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand tabular-nums" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-text-secondary">Wickets</span>
                      <input type="number" name="teamAWickets" defaultValue={editCompletedMatch.score.teamA.wickets} required className="w-full min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand tabular-nums" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-text-secondary">Overs</span>
                      <input type="number" step="0.1" name="teamAOvers" defaultValue={editCompletedMatch.score.teamA.overs} required className="w-full min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand tabular-nums" />
                    </label>
                  </div>
                </div>
                <div className="space-y-2.5 pt-4 border-t border-border-main">
                  <h3 className="text-sm font-semibold text-brand">{editCompletedMatch.teamBName}</h3>
                  <div className="grid grid-cols-3 gap-2.5">
                    <label className="space-y-1">
                      <span className="text-xs text-text-secondary">Runs</span>
                      <input type="number" name="teamBRuns" defaultValue={editCompletedMatch.score.teamB.runs} required className="w-full min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand tabular-nums" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-text-secondary">Wickets</span>
                      <input type="number" name="teamBWickets" defaultValue={editCompletedMatch.score.teamB.wickets} required className="w-full min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand tabular-nums" />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs text-text-secondary">Overs</span>
                      <input type="number" step="0.1" name="teamBOvers" defaultValue={editCompletedMatch.score.teamB.overs} required className="w-full min-h-[44px] px-3 bg-bg-elevated border border-border-strong rounded-lg text-sm text-text-primary outline-none focus:border-brand tabular-nums" />
                    </label>
                  </div>
                </div>
              </div>

              <div className="shrink-0 flex gap-3 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border-main bg-bg-secondary">
                <button
                  type="button"
                  onClick={() => setEditCompletedMatch(null)}
                  className="flex-1 min-h-[44px] border border-border-strong rounded-lg font-medium text-sm text-text-primary hover:bg-bg-elevated transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isDeleting}
                  className="flex-1 min-h-[44px] bg-brand text-black rounded-lg font-semibold text-sm hover:bg-brand-hover disabled:opacity-50 transition-colors"
                >
                  {isDeleting ? "Saving..." : "Save score"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Delete Match Confirmation Modal */}
      {matchToDelete && (
        <div
          className="fixed inset-0 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 z-50"
          role="dialog"
          aria-modal="true"
          aria-label="Delete match"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.15 }}
            className="bg-bg-secondary w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] border border-border-strong shadow-2xl space-y-5"
          >
            <div className="flex flex-col items-center text-center gap-3">
              <div className="w-14 h-14 rounded-full bg-red-500/10 flex items-center justify-center text-red-400">
                <AlertTriangle size={28} />
              </div>
              <h3 className="text-lg font-bold text-text-primary">
                Delete match?
              </h3>
              <p className="text-sm text-text-secondary leading-relaxed">
                This action will permanently remove the match and all of its ball-by-ball scoring data. This cannot be undone.
              </p>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setMatchToDelete(null)}
                disabled={isDeleting}
                className="flex-1 min-h-[44px] bg-bg-elevated hover:bg-border-strong border border-border-strong rounded-lg font-medium text-sm text-text-primary disabled:opacity-50 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={confirmDeleteMatch}
                disabled={isDeleting}
                className="flex-1 min-h-[44px] bg-red-500 hover:bg-red-600 text-white rounded-lg font-semibold text-sm disabled:opacity-50 transition-colors"
              >
                {isDeleting ? "Deleting..." : "Delete"}
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}

function TournamentAnalyticsSection({ teams, matches }: { teams: any[]; matches: any[] }) {
  // Orange Cap (Most Runs)
  const allPlayers = teams.flatMap(
    (t) => (t.fullPlayers || t.players)?.map((p: any) => ({ ...p, teamName: t.name })) || [],
  );

  const orangeCap = [...allPlayers]
    .sort((a, b) => (b.totalRuns || 0) - (a.totalRuns || 0))
    .slice(0, 10);
  const purpleCap = [...allPlayers]
    .sort((a, b) => (b.totalWickets || 0) - (a.totalWickets || 0))
    .slice(0, 10);
  const highestStrikeRate = [...allPlayers]
    .filter((p) => (p.totalBallsFaced || 0) > 0)
    .sort((a, b) => (b.strikeRate || 0) - (a.strikeRate || 0))
    .slice(0, 10);
  const bestEconomy = [...allPlayers]
    .filter((p) => (p.totalBallsBowled || 0) > 0)
    .sort((a, b) => (a.economyRate || 99) - (b.economyRate || 99))
    .slice(0, 10);

  const playerOfTournament = [...allPlayers]
    .sort((a, b) => {
      const scoreA = (a.totalRuns || 0) + (a.totalWickets || 0) * 25;
      const scoreB = (b.totalRuns || 0) + (b.totalWickets || 0) * 25;
      return scoreB - scoreA;
    })
    .slice(0, 5);

  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>([]);

  useEffect(() => {
    if (selectedPlayerIds.length === 0 && playerOfTournament.length > 0) {
      setSelectedPlayerIds(playerOfTournament.slice(0, 3).map((p) => p.id));
    }
  }, [playerOfTournament]);

  const handleAddPlayerCompare = (id: string) => {
    if (selectedPlayerIds.includes(id)) {
      setSelectedPlayerIds(selectedPlayerIds.filter((pid) => pid !== id));
    } else {
      if (selectedPlayerIds.length >= 4) return;
      setSelectedPlayerIds([...selectedPlayerIds, id]);
    }
  };

  const selectedPlayers = selectedPlayerIds
    .map((id) => allPlayers.find((p) => p.id === id))
    .filter(Boolean);

  const COMPARE_COLORS = ["#98D22C", "#3B82F6", "#EC4899", "#14B8A6"];

  const getStrikeRateScore = (sr: number) => {
    if (!sr || isNaN(sr)) return 0;
    return Math.min(100, (sr / 200) * 100);
  };

  const getAvgScore = (avg: number) => {
    if (!avg || isNaN(avg)) return 0;
    return Math.min(100, (avg / 60) * 100);
  };

  const getEconRateScore = (econ: number) => {
    if (econ === undefined || econ === null || econ === 0 || isNaN(econ)) return 0;
    const econScore = ((12 - econ) / 8) * 100;
    return Math.max(0, Math.min(100, econScore));
  };

  const getWicketsScore = (w: number) => {
    if (!w || isNaN(w)) return 0;
    return Math.min(100, (w / 10) * 100);
  };

  const getRunsScore = (r: number) => {
    if (!r || isNaN(r)) return 0;
    return Math.min(100, (r / 250) * 100);
  };

  const radarChartData = [
    {
      subject: "Strike Rate",
      ...selectedPlayers.reduce((acc, p, idx) => ({ ...acc, [`player_${idx}`]: getStrikeRateScore(p.strikeRate || 0) }), {}),
    },
    {
      subject: "Batting Avg",
      ...selectedPlayers.reduce((acc, p, idx) => ({ ...acc, [`player_${idx}`]: getAvgScore(p.battingAverage || 0) }), {}),
    },
    {
      subject: "Total Runs",
      ...selectedPlayers.reduce((acc, p, idx) => ({ ...acc, [`player_${idx}`]: getRunsScore(p.totalRuns || 0) }), {}),
    },
    {
      subject: "Econ Rating",
      ...selectedPlayers.reduce((acc, p, idx) => ({ ...acc, [`player_${idx}`]: getEconRateScore(p.economyRate || 0) }), {}),
    },
    {
      subject: "Wickets",
      ...selectedPlayers.reduce((acc, p, idx) => ({ ...acc, [`player_${idx}`]: getWicketsScore(p.totalWickets || 0) }), {}),
    },
  ];

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 pb-2 border-b border-border-subtle">
        <div className="w-10 h-10 rounded-xl bg-brand/10 border border-brand/20 flex items-center justify-center shrink-0">
          <Award size={20} className="text-brand" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-semibold text-text-primary tracking-tight">
            Tournament awards
          </h2>
          <p className="text-sm text-text-secondary">
            Top performers and head-to-head comparison
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-5 sm:gap-6">
        <div className="bg-bg-secondary border border-border-subtle rounded-2xl p-4 sm:p-6">
          <h3 className="text-base font-semibold text-brand mb-4 flex items-center gap-2">
            <Star size={18} aria-hidden="true" /> Player of the tournament
          </h3>
          <div className="space-y-2.5">
            {playerOfTournament.map((p, i) => (
              <div
                key={p.id || i}
                className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                  i === 0
                    ? "bg-brand/10 border-brand/30"
                    : "bg-bg-elevated/60 border-border-subtle hover:border-border-strong"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold tabular-nums shrink-0 ${
                      i === 0
                        ? "bg-brand text-black"
                        : "bg-brand/15 text-brand"
                    }`}
                  >
                    {i + 1}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-text-primary text-sm truncate">
                        {p.name || "Unknown Player"}
                      </span>
                      {i === 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-brand text-black shrink-0">
                          MVP
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-text-secondary flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span className="truncate">{p.teamName}</span>
                      {i === 0 && (
                        <>
                          <span className="text-text-muted" aria-hidden="true">·</span>
                          <span className="text-text-dim tabular-nums">
                            {pluralize(p.totalRuns || 0, "run")} + {pluralize(p.totalWickets || 0, "wkt")} × 25
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-base sm:text-lg font-semibold text-brand tabular-nums leading-tight">
                    {((p.totalRuns || 0) + (p.totalWickets || 0) * 25).toFixed(0)}
                  </div>
                  <div className="text-xs text-text-dim leading-tight">pts</div>
                </div>
              </div>
            ))}
            {playerOfTournament.length === 0 && (
              <div className="text-center text-text-secondary py-6 text-sm">
                No data yet
              </div>
            )}
          </div>
        </div>

        <Suspense fallback={<p role="status" className="text-sm text-text-secondary py-4">Loading awards…</p>}>
          <TournamentAwards matches={matches} teams={teams} />
        </Suspense>

        {/* Radar Chart Player Comparison Card */}
        <div className="bg-bg-secondary border border-border-subtle rounded-2xl p-4 sm:p-6 flex flex-col gap-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border-subtle pb-4">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-text-primary flex items-center gap-2">
                <Target size={18} className="text-brand shrink-0" aria-hidden="true" /> Player comparison
              </h3>
              <p className="text-xs text-text-secondary mt-0.5">
                Side-by-side performance radar (up to 4 players)
              </p>
            </div>
            {allPlayers.length > 0 && (
              <div className="relative w-full md:w-72 shrink-0">
                <label htmlFor="compare-player-select" className="sr-only">
                  Add player to compare
                </label>
                <select
                  id="compare-player-select"
                  defaultValue=""
                  onChange={(e) => {
                    const id = e.target.value;
                    if (id) {
                      handleAddPlayerCompare(id);
                      e.target.value = "";
                    }
                  }}
                  className="w-full min-h-[44px] appearance-none bg-bg-elevated border border-border-strong rounded-xl pl-3.5 pr-10 text-sm text-text-primary outline-none focus:border-brand focus:ring-1 focus:ring-brand cursor-pointer"
                >
                  <option value="">Add player to compare...</option>
                  {allPlayers
                    .filter((p) => !selectedPlayerIds.includes(p.id))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.teamName})
                      </option>
                    ))}
                </select>
                <ChevronDown
                  size={16}
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-text-secondary"
                  aria-hidden="true"
                />
              </div>
            )}
          </div>

          {/* Selected Players list */}
          <div className="flex flex-wrap gap-2.5">
            {selectedPlayers.map((p, idx) => (
              <div
                key={p.id}
                className="flex items-center gap-2.5 bg-bg-elevated px-3 py-2 rounded-xl border min-w-0 max-w-full"
                style={{ borderColor: `${COMPARE_COLORS[idx % COMPARE_COLORS.length]}40` }}
              >
                <div
                  className="w-3 h-3 rounded-full shrink-0"
                  style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-text-primary leading-tight truncate">
                    {p.name}
                  </div>
                  <div className="text-xs text-text-secondary leading-tight truncate">
                    {p.teamName}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleAddPlayerCompare(p.id)}
                  aria-label={`Remove ${p.name} from comparison`}
                  className="ml-0.5 min-w-[28px] min-h-[28px] hover:bg-white/10 rounded-full text-text-secondary hover:text-text-primary transition-colors flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            ))}
            {selectedPlayers.length === 0 && (
              <p className="text-sm text-text-secondary py-1">
                Select players from the dropdown above to compare their stats.
              </p>
            )}
          </div>

          {selectedPlayers.length > 0 ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Radar Chart Visual */}
              <Suspense fallback={<Loading label="Loading comparison chart..." />}>
                <PlayerComparisonRadar
                  radarChartData={radarChartData}
                  selectedPlayers={selectedPlayers}
                  colors={COMPARE_COLORS}
                />
              </Suspense>

              {/* Stats Table / Comparison Details */}
              <div className="lg:col-span-5 space-y-3 min-w-0">
                <div className="text-sm font-semibold text-text-secondary">
                  Head-to-head stats
                </div>
                <div className="space-y-2.5">
                  {selectedPlayers.map((p, idx) => (
                    <div
                      key={p.id}
                      className="bg-bg-elevated/60 border border-border-subtle rounded-xl p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <div
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: COMPARE_COLORS[idx % COMPARE_COLORS.length] }}
                            aria-hidden="true"
                          />
                          <span className="text-sm font-semibold text-text-primary truncate">
                            {p.name}
                          </span>
                        </div>
                        <span className="text-xs text-text-secondary bg-bg-secondary border border-border-subtle px-2 py-0.5 rounded-md truncate max-w-[45%]">
                          {p.teamName}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                        <div className="bg-bg-secondary border border-border-subtle p-2 rounded-lg">
                          <div className="text-xs text-text-dim">Runs</div>
                          <div className="text-sm font-semibold text-text-primary tabular-nums mt-0.5">
                            {p.totalRuns || 0}
                          </div>
                        </div>
                        <div className="bg-bg-secondary border border-border-subtle p-2 rounded-lg">
                          <div className="text-xs text-text-dim">Avg</div>
                          <div className="text-sm font-semibold text-text-primary tabular-nums mt-0.5">
                            {(p.battingAverage || 0).toFixed(1)}
                          </div>
                        </div>
                        <div className="bg-bg-secondary border border-border-subtle p-2 rounded-lg">
                          <div className="text-xs text-text-dim">Wkts</div>
                          <div className="text-sm font-semibold text-text-primary tabular-nums mt-0.5">
                            {p.totalWickets || 0}
                          </div>
                        </div>
                        <div className="bg-bg-secondary border border-border-subtle p-2 rounded-lg">
                          <div className="text-xs text-text-dim">Econ</div>
                          <div className="text-sm font-semibold text-text-primary tabular-nums mt-0.5">
                            {p.economyRate ? p.economyRate.toFixed(1) : "N/A"}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center py-10 bg-bg-elevated/40 border border-dashed border-border-strong rounded-xl">
              <p className="text-sm text-text-secondary">
                Add players to view the comparison chart
              </p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6">
          <div className="bg-bg-secondary border border-border-subtle rounded-2xl p-4 sm:p-6">
            <h3 className="text-base font-semibold text-orange-400 mb-4 flex items-center gap-2">
              <Trophy size={18} aria-hidden="true" /> Most runs
            </h3>
            <div className="space-y-2.5">
              {orangeCap.map((p, i) => (
                <div
                  key={p.id || i}
                  className="flex items-center justify-between gap-3 p-3 bg-bg-elevated/60 border border-border-subtle rounded-xl"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-orange-500/15 text-orange-400 flex items-center justify-center text-xs font-semibold tabular-nums shrink-0">
                      {i + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium text-text-primary text-sm truncate">
                        {p.name || "Unknown Player"}
                      </div>
                      <div className="text-xs text-text-secondary truncate">
                        {p.teamName}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-semibold text-orange-400 tabular-nums leading-tight">
                      {p.totalRuns || 0}
                    </div>
                    <div className="text-xs text-text-dim leading-tight">runs</div>
                  </div>
                </div>
              ))}
              {orangeCap.length === 0 && (
                <div className="text-center text-text-secondary py-6 text-sm">
                  No data yet
                </div>
              )}
            </div>
          </div>

          <div className="bg-bg-secondary border border-border-subtle rounded-2xl p-4 sm:p-6">
            <h3 className="text-base font-semibold text-purple-400 mb-4 flex items-center gap-2">
              <Medal size={18} aria-hidden="true" /> Most wickets
            </h3>
            <div className="space-y-2.5">
              {purpleCap.map((p, i) => (
                <div
                  key={p.id || i}
                  className="flex items-center justify-between gap-3 p-3 bg-bg-elevated/60 border border-border-subtle rounded-xl"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-purple-500/15 text-purple-400 flex items-center justify-center text-xs font-semibold tabular-nums shrink-0">
                      {i + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium text-text-primary text-sm truncate">
                        {p.name || "Unknown Player"}
                      </div>
                      <div className="text-xs text-text-secondary truncate">
                        {p.teamName}
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-base font-semibold text-purple-400 tabular-nums leading-tight">
                      {p.totalWickets || 0}
                    </div>
                    <div className="text-xs text-text-dim leading-tight">wkts</div>
                  </div>
                </div>
              ))}
              {purpleCap.length === 0 && (
                <div className="text-center text-text-secondary py-6 text-sm">
                  No data yet
                </div>
              )}
            </div>
          </div>

          <div className="bg-bg-secondary border border-border-subtle rounded-2xl p-4 sm:p-6">
            <h3 className="text-base font-semibold text-blue-400 mb-4 flex items-center gap-2">
              <Activity size={18} aria-hidden="true" /> Highest strike rate
            </h3>
            <div className="space-y-2.5">
              {highestStrikeRate.map((p, i) => (
                <div
                  key={p.id || i}
                  className="flex items-center justify-between gap-3 p-3 bg-bg-elevated/60 border border-border-subtle rounded-xl"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-blue-500/15 text-blue-400 flex items-center justify-center text-xs font-semibold tabular-nums shrink-0">
                      {i + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium text-text-primary text-sm truncate">
                        {p.name || "Unknown Player"}
                      </div>
                      <div className="text-xs text-text-secondary tabular-nums truncate">
                        {pluralize(p.totalRuns || 0, "run")} / {pluralize(p.totalBallsFaced || 0, "ball")}
                      </div>
                    </div>
                  </div>
                  <div className="text-base font-semibold text-blue-400 tabular-nums shrink-0">
                    {p.strikeRate || 0}
                  </div>
                </div>
              ))}
              {highestStrikeRate.length === 0 && (
                <div className="text-center text-text-secondary py-6 text-sm">
                  Minimum 10 balls faced
                </div>
              )}
            </div>
          </div>

          <div className="bg-bg-secondary border border-border-subtle rounded-2xl p-4 sm:p-6">
            <h3 className="text-base font-semibold text-emerald-400 mb-4 flex items-center gap-2">
              <Target size={18} aria-hidden="true" /> Best economy rate
            </h3>
            <div className="space-y-2.5">
              {bestEconomy.map((p, i) => (
                <div
                  key={p.id || i}
                  className="flex items-center justify-between gap-3 p-3 bg-bg-elevated/60 border border-border-subtle rounded-xl"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-7 h-7 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center text-xs font-semibold tabular-nums shrink-0">
                      {i + 1}
                    </div>
                    <div className="min-w-0">
                      <div className="font-medium text-text-primary text-sm truncate">
                        {p.name || "Unknown Player"}
                      </div>
                      <div className="text-xs text-text-secondary tabular-nums truncate">
                        {pluralize(p.totalRunsConceded || 0, "run")} /{" "}
                        {formatOversLabel(`${Math.floor((p.totalBallsBowled || 0) / 6)}.${(p.totalBallsBowled || 0) % 6}`)}
                      </div>
                    </div>
                  </div>
                  <div className="text-base font-semibold text-emerald-400 tabular-nums shrink-0">
                    {p.economyRate || 0}
                  </div>
                </div>
              ))}
              {bestEconomy.length === 0 && (
                <div className="text-center text-text-secondary py-6 text-sm">
                  Minimum 2 overs bowled
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
