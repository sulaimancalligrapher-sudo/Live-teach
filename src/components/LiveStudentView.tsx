import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Tv, Sparkles, CheckCircle2, XCircle, Clock, Send, 
  User, Hash, LogOut, ArrowRight, Volume2, HelpCircle, 
  Award, ShieldAlert, Wifi, WifiOff, Loader2,
  KeyRound, ShieldCheck, Camera, QrCode, X, MessageSquare, Hand, ThumbsUp, ThumbsDown,
  Image as ImageIcon, Zap, BookOpen, FileText, ZoomIn, ZoomOut, RotateCcw,
  Facebook, Instagram, Youtube, Vote
} from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import { 
  LiveSessionState, LiveQuestionItem, evaluateLiveAnswer, LiveStudentMessage, getQuizStudentKey,
  HeaderConfig, VotingConfigState, VoteOption, VoteSubmissionRecord, VoteExtraGroup, VoteExtraItem,
  LiveExerciseConfigState, LiveExerciseSubmissionRecord, normalizeArabicText
} from '../types';
import { 
  getLiveSessionState, joinLiveSession, pingLiveSession, leaveLiveSession, submitLiveAnswer, 
  formatDriveImageUrl, subscribeToLiveSession, sendStudentMessage, replyToStudentMessage, deleteStudentMessage, clearAllStudentMessages, toggleShowChatInRoom,
  joinQuizLobby, verifyStudentInSettings, fetchHeaderConfig,
  subscribeToVotingConfig, subscribeToVotingRoundActivity, registerVoteParticipant, submitVoteChoice, submitVoteExtraDetails, getStudentVoterId, defaultVotingConfigState,
  SPOKE2_DEFAULT_WEBHOOK_URL, fetchSpokeRegistrantsApi, fetchSpokeScheduleApi, fetchSpokeTelegramUsersApi, sendSpokeTelegramNotificationApi
} from '../api';
import {
  defaultLiveExerciseConfigState,
  subscribeToLiveExerciseConfig,
  subscribeToLiveExerciseSubmissions,
} from '../lib/firebaseLiveService';
import {
  formatTelegramTemplate,
  isRegistrantActiveStatus,
  matchRegistrantToSelection,
  recordStudentAttendanceOnJoin,
  resolveLocalizedTemplateString,
} from '../lib/attendanceTelegramUtils';
import { computeVoteAnalytics, isExtraDetailsComplete } from '../lib/voteAnalytics';
import { getLocalizedVoteText } from '../lib/voteTranslations';
import VoteChartRenderer from './VoteChartRenderer';
import VoterExtraDetailsBox from './VoterExtraDetailsBox';
import LiveMatchingStudentCard from './LiveMatchingStudentCard';
import LivePronunciationStudentCard from './LivePronunciationStudentCard';
import LiveWritingStudentCard from './LiveWritingStudentCard';
import LiveDictationStudentCard from './LiveDictationStudentCard';
import LiveChatModal from './LiveChatModal';
import StudentQuizView from './StudentQuizView';
import { NativePdfViewer } from './NativePdfViewer';
import { useLanguage } from '../translations';
import LanguageSelector from './LanguageSelector';
import LiveFloatingStreamPlayer from './LiveFloatingStreamPlayer';
import LiveSubtitleBar from './LiveSubtitleBar';

interface LiveStudentViewProps {
  onBackToMain?: () => void;
  headerConfig?: HeaderConfig | null;
}

const OPTION_COLORS = [
  'from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 border-blue-400/30 text-white shadow-blue-500/20',
  'from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 border-emerald-400/30 text-white shadow-emerald-500/20',
  'from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 border-amber-400/30 text-white shadow-amber-500/20',
  'from-purple-600 to-fuchsia-600 hover:from-purple-500 hover:to-fuchsia-500 border-purple-400/30 text-white shadow-purple-500/20',
  'from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 border-rose-400/30 text-white shadow-rose-500/20',
  'from-cyan-600 to-sky-600 hover:from-cyan-500 hover:to-sky-500 border-cyan-400/30 text-white shadow-cyan-500/20',
];

const OPTION_LETTERS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و'];

export default function LiveStudentView({ onBackToMain, headerConfig: propHeaderConfig }: LiveStudentViewProps) {
  const { t, language } = useLanguage();
  const [headerConfig, setHeaderConfig] = useState<HeaderConfig | null>(propHeaderConfig || null);
  const [isHeaderLoaded, setIsHeaderLoaded] = useState(Boolean(propHeaderConfig));

  useEffect(() => {
    let isCancelled = false;

    // Safety timeout: release preloader after 1.8s max even if slow network
    const safetyTimer = setTimeout(() => {
      if (!isCancelled) setIsHeaderLoaded(true);
    }, 1800);

    if (propHeaderConfig) {
      setHeaderConfig(propHeaderConfig);
      const logoUrl = propHeaderConfig.loginLogoUrl || propHeaderConfig.logoUrl;
      if (logoUrl) {
        const img = new Image();
        img.src = logoUrl;
        img.onload = () => { if (!isCancelled) setIsHeaderLoaded(true); };
        img.onerror = () => { if (!isCancelled) setIsHeaderLoaded(true); };
      } else {
        setIsHeaderLoaded(true);
      }
    } else {
      fetchHeaderConfig()
        .then(cfg => {
          if (isCancelled) return;
          if (cfg) {
            setHeaderConfig(cfg);
            const logoUrl = cfg.loginLogoUrl || cfg.logoUrl;
            if (logoUrl) {
              const img = new Image();
              img.src = logoUrl;
              img.onload = () => { if (!isCancelled) setIsHeaderLoaded(true); };
              img.onerror = () => { if (!isCancelled) setIsHeaderLoaded(true); };
            } else {
              setIsHeaderLoaded(true);
            }
          } else {
            setIsHeaderLoaded(true);
          }
        })
        .catch(() => {
          if (!isCancelled) setIsHeaderLoaded(true);
        });
    }

    return () => {
      isCancelled = true;
      clearTimeout(safetyTimer);
    };
  }, [propHeaderConfig]);

  const [isVerifyingRoster, setIsVerifyingRoster] = useState(false);
  const [isVideoFullscreen, setIsVideoFullscreen] = useState(false);

  // Student credentials - persisted across tabs and accidental closes
  const [username, setUsername] = useState(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      return p.get('username') || p.get('name') || sessionStorage.getItem('liveStudentUsername') || localStorage.getItem('liveStudentUsername') || '';
    }
    return '';
  });

  const [sheetNumber, setSheetNumber] = useState(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      return p.get('sheetNumber') || p.get('sheet') || p.get('id') || sessionStorage.getItem('liveStudentSheet') || localStorage.getItem('liveStudentSheet') || '';
    }
    return '';
  });

  // Two-step login: Step 1 (Name + Number) -> Step 2 (Welcome + Attendance PIN)
  const [isStudentIdentitySaved, setIsStudentIdentitySaved] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      const u = p.get('username') || p.get('name') || sessionStorage.getItem('liveStudentUsername') || localStorage.getItem('liveStudentUsername') || '';
      return Boolean(u.trim());
    }
    return false;
  });
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);

  const [isJoined, setIsJoined] = useState(false);
  const [sessionState, setSessionState] = useState<LiveSessionState | null>(null);
  const [connected, setConnected] = useState(false);
  const [studentPin, setStudentPin] = useState(() => {
    if (typeof window !== 'undefined') {
      const p = new URLSearchParams(window.location.search);
      return p.get('pin') || sessionStorage.getItem('liveStudentPin') || localStorage.getItem('liveStudentPin') || '';
    }
    return '';
  });
  const [isPinVerified, setIsPinVerified] = useState(false);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [textAnswer, setTextAnswer] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedAnswer, setSubmittedAnswer] = useState<string | null>(null);
  const [currentQuestionKey, setCurrentQuestionKey] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(30);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [hasAcceptedQuizChallenge, setHasAcceptedQuizChallenge] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return sessionStorage.getItem('hasAcceptedQuizChallenge') === 'true';
    }
    return false;
  });
  const [isSessionEndedWithGratitude, setIsSessionEndedWithGratitude] = useState(false);
  const joinTimeRef = useRef<number>(0);

  // Live Voting state for registered students
  const [votingState, setVotingState] = useState<VotingConfigState>(defaultVotingConfigState);
  const [voteRoundVotes, setVoteRoundVotes] = useState<VoteSubmissionRecord[]>([]);
  const [myVotedOptions, setMyVotedOptions] = useState<Record<string, VoteOption>>({});
  const [isSubmittingVote, setIsSubmittingVote] = useState(false);
  const [isVoteCardMinimized, setIsVoteCardMinimized] = useState(false);
  const [voteExtraChoices, setVoteExtraChoices] = useState<Record<string, { itemId: string; label: string }>>({});
  const [voteExtraNumbers, setVoteExtraNumbers] = useState<Record<string, string>>({});
  const [voteExtraCompletedLocal, setVoteExtraCompletedLocal] = useState(false);
  const [showVoteExtraPrompt, setShowVoteExtraPrompt] = useState(false);
  const [isSavingVoteExtra, setIsSavingVoteExtra] = useState(false);
  const [dismissedExitRoundId, setDismissedExitRoundId] = useState<string>(() => {
    try {
      return localStorage.getItem('liveVoteDismissedExitRoundId') || '';
    } catch {
      return '';
    }
  });

  // Live Spoke-2 Matching Exercise state (completely independent from video stream)
  const [liveExerciseConfig, setLiveExerciseConfig] = useState<LiveExerciseConfigState>(
    defaultLiveExerciseConfigState
  );
  const [myLiveExerciseSubmission, setMyLiveExerciseSubmission] =
    useState<LiveExerciseSubmissionRecord | null>(null);

  // Student local PDF viewing preferences (default 'contain' so horizontal slides fit completely without clipping)
  const [studentPdfFitMode, setStudentPdfFitMode] = useState<'contain' | 'width'>('contain');
  const [studentPdfZoom, setStudentPdfZoom] = useState<number>(1.0);

  useEffect(() => {
    if (sessionState?.pdfFitMode) {
      setStudentPdfFitMode(sessionState.pdfFitMode);
    }
  }, [sessionState?.pdfFitMode]);

  useEffect(() => {
    if (typeof sessionState?.pdfZoom === 'number') {
      setStudentPdfZoom(sessionState.pdfZoom);
    }
  }, [sessionState?.pdfZoom]);

  // Auto-join only if valid credentials AND pin are present in URL
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const urlUser = p.get('username') || p.get('name');
    const urlPin = p.get('pin');
    const effectivePin = urlPin ? urlPin.trim() : studentPin.trim();
    if (urlUser && urlUser.trim() && effectivePin) {
      handleJoin(urlUser.trim(), sheetNumber.trim(), effectivePin);
    }
  }, []);

  // Subscribe to real-time Live Voting config
  useEffect(() => {
    const unsub = subscribeToVotingConfig((state) => {
      setVotingState(state);
    });
    return () => unsub();
  }, []);

  // Subscribe to real-time Live Exercise config & own submission
  useEffect(() => {
    const unsub = subscribeToLiveExerciseConfig((state) => {
      setLiveExerciseConfig(state);
    });
    return () => unsub();
  }, []);

  const activeLiveExerciseRoundId = liveExerciseConfig.activeExercise?.roundId || '';
  useEffect(() => {
    if (!isJoined || !isPinVerified || !activeLiveExerciseRoundId) {
      setMyLiveExerciseSubmission(null);
      return;
    }
    const cleanSheet = sheetNumber.trim();
    const cleanName = normalizeArabicText(username.trim());
    const unsub = subscribeToLiveExerciseSubmissions(activeLiveExerciseRoundId, (list) => {
      const mine = list.find((s) => {
        if (cleanSheet && s.sheetNumber) return s.sheetNumber.trim() === cleanSheet;
        return normalizeArabicText(s.studentName || '') === cleanName;
      });
      setMyLiveExerciseSubmission(mine || null);
    });
    return () => unsub();
  }, [isJoined, isPinVerified, activeLiveExerciseRoundId, username, sheetNumber]);

  // Register joined student in active poll round & listen for own vote / live poll results
  const activePollRoundId = votingState.activePoll?.roundId || '';
  const activePollStatus = votingState.activePoll?.status || 'idle';
  const studentVoterId = getStudentVoterId(username, sheetNumber);

  // Cleanly reset per-round voting state ONLY when roundId actually changes
  useEffect(() => {
    setVoteRoundVotes([]);
    setVoteExtraChoices({});
    setVoteExtraNumbers({});
    setVoteExtraCompletedLocal(false);
    setShowVoteExtraPrompt(false);
    setIsSavingVoteExtra(false);
    setIsVoteCardMinimized(false);
  }, [activePollRoundId]);

  // Keep votes intact when poll closes so final results stay visible to registered students;
  // only clear myVotedOptions/votes on full session exit.
  useEffect(() => {
    if (activePollStatus === 'exited') {
      setVoteRoundVotes([]);
      setVoteExtraChoices({});
      setVoteExtraNumbers({});
      setVoteExtraCompletedLocal(false);
      setShowVoteExtraPrompt(false);
      setIsSavingVoteExtra(false);
      setIsVoteCardMinimized(false);
      setMyVotedOptions({});
    } else if (activePollStatus === 'closed') {
      setShowVoteExtraPrompt(false);
      if (votingState.activePoll?.showResultsToVoters) {
        setIsVoteCardMinimized(false);
      }
    }
  }, [activePollStatus, votingState.activePoll?.showResultsToVoters]);

  // Auto-dismiss active voting exit banner after 10s & ignore stale exits from previous sessions
  useEffect(() => {
    const poll = votingState.activePoll;
    if (!poll || poll.status !== 'exited' || !poll.roundId) return;

    const exitedAt = poll.exitedAt || 0;
    const isFreshAfterJoin =
      exitedAt > 0 &&
      Date.now() - exitedAt <= 60_000 &&
      (!joinTimeRef.current || exitedAt >= joinTimeRef.current - 3000);

    if (!isFreshAfterJoin) {
      setDismissedExitRoundId(poll.roundId);
      try {
        localStorage.setItem('liveVoteDismissedExitRoundId', poll.roundId);
      } catch {}
      return;
    }

    const timer = setTimeout(() => {
      setDismissedExitRoundId(poll.roundId);
      try {
        localStorage.setItem('liveVoteDismissedExitRoundId', poll.roundId);
      } catch {}
    }, 10_000);

    return () => clearTimeout(timer);
  }, [votingState.activePoll?.status, votingState.activePoll?.roundId, votingState.activePoll?.exitedAt]);

  useEffect(() => {
    if (!isJoined || !isPinVerified || !activePollRoundId || activePollStatus !== 'active') return;
    setIsVoteCardMinimized(false);
    registerVoteParticipant(activePollRoundId, {
      voterId: studentVoterId,
      voterType: 'student',
      name: username.trim(),
      sheetNumber: sheetNumber.trim(),
    });
  }, [isJoined, isPinVerified, activePollRoundId, activePollStatus, studentVoterId, username, sheetNumber]);

  useEffect(() => {
    if (!isJoined || !isPinVerified || !activePollRoundId) return;
    let active = true;
    const unsub = subscribeToVotingRoundActivity(activePollRoundId, ({ votes }) => {
      if (!active) return;
      const roundVotes = votes.filter((v) => v.roundId === activePollRoundId);
      setVoteRoundVotes(roundVotes);
      const mine = roundVotes.find((v) => v.voterId === studentVoterId);
      if (mine) {
        setMyVotedOptions((prev) => ({
          ...prev,
          [activePollRoundId]: { id: mine.optionId, label: mine.optionLabel },
        }));
        if (mine.extraChoices && Object.keys(mine.extraChoices).length > 0) {
          setVoteExtraChoices(mine.extraChoices);
        }
        if (mine.extraNumbers && Object.keys(mine.extraNumbers).length > 0) {
          const strNums: Record<string, string> = {};
          Object.entries(mine.extraNumbers).forEach(([k, val]) => {
            strNums[k] = String(val);
          });
          setVoteExtraNumbers(strNums);
        }
        if (mine.extraCompleted) {
          setVoteExtraCompletedLocal(true);
          setShowVoteExtraPrompt(false);
        }
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [isJoined, isPinVerified, activePollRoundId, studentVoterId]);

  // Firebase real-time subscription for live updates
  useEffect(() => {
    setConnected(true);
    const unsubscribe = subscribeToLiveSession(
      (state) => {
        setConnected(true);
        setSessionState(state);

        if (isJoined && (state.status === 'program_ended' || state.status === 'finished' || state.isProgramActive === false)) {
          setIsSessionEndedWithGratitude(true);
          setIsJoined(false);
          setIsPinVerified(false);
          setStudentPin('');
          setSubmittedAnswer(null);
          setScanSuccessMsg(null);
          setScannerError(null);
          sessionStorage.removeItem('liveStudentPin');
          sessionStorage.removeItem('hasAcceptedQuizChallenge');
          localStorage.removeItem('liveStudentPin');
          return;
        }

        // Check if teacher regenerated or changed the PIN
        if (isJoined && state.sessionPin && studentPin.trim() && state.sessionPin.trim() !== studentPin.trim()) {
          setIsJoined(false);
          setIsPinVerified(false);
          setStudentPin('');
          setScanSuccessMsg(null);
          setScannerError(null);
          setJoinError(
            t(
              'student_pin_changed_error',
              'قام المعلم بتحديث رمز الحضور في الفصل. يرجى إدخال رمز الحضور (Attendance PIN) الجديد المعروض على الشاشة.'
            )
          );
          sessionStorage.removeItem('liveStudentPin');
          localStorage.removeItem('liveStudentPin');
          return;
        }

        // Clear challenge session flag if quiz is no longer active
        if (!state.quizState?.isActive) {
          try { sessionStorage.removeItem('hasAcceptedQuizChallenge'); } catch {}
          setHasAcceptedQuizChallenge(false);
        }
      },
      (err) => {
        console.warn('Live subscription error:', err);
        setConnected(false);
      }
    );

    // Ping session periodically (only while visible) to keep student active in teacher's list
    let pingTimer: any = null;
    if (isJoined && isPinVerified) {
      pingTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        pingLiveSession(username, sheetNumber, language as 'ar' | 'th' | 'en');
      }, 60_000);
    }

    const handleBeforeUnload = () => {
      if (isJoined && isPinVerified) {
        leaveLiveSession(username, sheetNumber);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      if (unsubscribe) unsubscribe();
      if (pingTimer) clearInterval(pingTimer);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [isJoined, isPinVerified, username, sheetNumber, studentPin, language]);

  // Handle active question change & timer
  useEffect(() => {
    if (!sessionState) return;

    const q = sessionState.currentQuestion;
    const qKey = q ? `${sessionState.currentQuestionIndex}_${q.question}` : null;

    if (qKey !== currentQuestionKey) {
      setCurrentQuestionKey(qKey);
      // New question arrived!
      setSelectedOption(null);
      setTextAnswer('');
      setSubmittedAnswer(null);

      // Check if student already submitted for THIS specific active question round
      // (restore only if student refreshed the page or toggled tabs while this question is currently running)
      const u = username.trim().toLowerCase();
      const s = sheetNumber.trim();
      const studentKey = s ? `${username.trim()}_${s}` : username.trim();

      const activeAnswersMap = sessionState.answersForCurrentQuestion || {};
      const prevSub = 
        Object.values(activeAnswersMap).find(
          sub => String(sub.username || '').trim().toLowerCase() === u
        ) ||
        activeAnswersMap[studentKey] ||
        activeAnswersMap[username.trim()];

      if (prevSub) {
        const prev = typeof prevSub === 'object' ? prevSub.answer : String(prevSub);
        setSubmittedAnswer(prev);
        setSelectedOption(prev);
        setTextAnswer(prev);
      }

      // Calculate time left
      if (sessionState.status === 'question_active' && sessionState.questionTriggeredAt) {
        const elapsed = Math.floor((Date.now() - sessionState.questionTriggeredAt) / 1000);
        const rem = Math.max(0, (sessionState.timeLimit || 30) - elapsed);
        setTimeLeft(rem);
      }
    }

    // Auto-close chat modal whenever a new question is active so the question appears immediately
    if (sessionState.status === 'question_active') {
      setShowChatHistoryModal(false);
    }
  }, [sessionState, currentQuestionKey, username, sheetNumber]);

  // Local Countdown ticker
  useEffect(() => {
    if (sessionState?.status !== 'question_active') return;
    if (timeLeft <= 0) return;

    const timer = setInterval(() => {
      setTimeLeft(prev => Math.max(0, prev - 1));
    }, 1000);

    return () => clearInterval(timer);
  }, [sessionState?.status, timeLeft]);

  // Camera QR Scanner State
  const [isScanning, setIsScanning] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [scanSuccessMsg, setScanSuccessMsg] = useState<string | null>(null);
  const html5QrcodeRef = useRef<Html5Qrcode | null>(null);

  // Student Question & Reaction modal state
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [messageSuccessBanner, setMessageSuccessBanner] = useState<string | null>(null);
  const [showChatHistoryModal, setShowChatHistoryModal] = useState(false);

  // Track previous message count for audio alert & new notification badge
  const prevMessagesCountRef = useRef<number>(0);
  const [hasUnreadReplies, setHasUnreadReplies] = useState(false);

  // Stop & cleanup QR scanner
  const stopScanner = async () => {
    if (html5QrcodeRef.current) {
      try {
        if (html5QrcodeRef.current.isScanning) {
          await html5QrcodeRef.current.stop();
        }
        html5QrcodeRef.current.clear();
      } catch (err) {
        console.warn('Scanner cleanup notice:', err);
      }
      html5QrcodeRef.current = null;
    }
    setIsScanning(false);
  };

  useEffect(() => {
    return () => {
      stopScanner();
    };
  }, []);

  // Smart parser for both Classroom QR (with PIN) and Student Identity Badges (Name & Sheet)
  const parseStudentQrData = (decodedText: string): { username?: string; sheetNumber?: string; pin?: string } | null => {
    if (!decodedText) return null;
    const text = decodedText.trim();
    const result: { username?: string; sheetNumber?: string; pin?: string } = {};

    // 1. JSON Format e.g. {"username": "سليمان", "sheetNumber": "12", "pin": "5821"}
    if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('%7B') && text.endsWith('%7D'))) {
      try {
        const decodedStr = text.startsWith('%7B') ? decodeURIComponent(text) : text;
        const obj = JSON.parse(decodedStr);
        const user = obj.username || obj.name || obj.user || obj.student || obj.student_name || obj.u || '';
        const sheet = obj.sheet_number || obj.sheetNumber || obj.number || obj.sheet || obj.num || obj.id || obj.s || '';
        const p = obj.pin || obj.code || obj.pass || '';
        if (user) result.username = String(user).trim();
        if (sheet) result.sheetNumber = String(sheet).trim();
        if (p) result.pin = String(p).trim();
        if (result.username || result.sheetNumber || result.pin) return result;
      } catch (e) {}
    }

    // 2. URL Format or query string e.g. https://.../?page=live-student&pin=5821&username=سليمان&sheetNumber=12
    if (text.includes('http://') || text.includes('https://') || text.includes('?') || text.includes('pin=')) {
      try {
        const urlStr = text.startsWith('http') ? text : `https://dummy.com/${text.startsWith('/') ? text.slice(1) : text}`;
        const urlObj = new URL(urlStr);
        const p = urlObj.searchParams;
        const user = p.get('username') || p.get('name') || p.get('user') || p.get('student') || p.get('student_name');
        const sheet = p.get('sheet_number') || p.get('sheetNumber') || p.get('number') || p.get('sheet') || p.get('num') || p.get('id');
        const pinVal = p.get('pin') || p.get('code') || p.get('p');
        if (user && !user.startsWith('http')) result.username = user.trim();
        if (sheet) result.sheetNumber = sheet.trim();
        if (pinVal) result.pin = pinVal.trim();
      } catch (e) {}

      // Fallback regex for pin inside any url or string
      const pinRegexMatch = text.match(/[?&#]pin=([a-zA-Z0-9]+)/i);
      if (pinRegexMatch && !result.pin) {
        result.pin = pinRegexMatch[1].trim();
      }

      if (result.username || result.sheetNumber || result.pin) return result;
    }

    // 3. Raw Numeric PIN (4 to 6 digits, e.g. "5821")
    if (/^\d{4,6}$/.test(text)) {
      return { pin: text };
    }

    // 4. Formatted labels e.g. "الاسم: سليمان | الرقم: 12"
    if (text.includes('الاسم') || text.includes('اسم') || text.includes('رقم') || text.includes('pin') || text.includes('رمز')) {
      const pinMatch = text.match(/(?:pin|رمز|كود)[:=\s]+(\d{4,6})/i);
      const nameMatch = text.match(/(?:الاسم|اسم|الطالب|المشترك)[:=\s]+([^\n,|;]+)/i);
      const sheetMatch = text.match(/(?:الرقم|رقم|شيت|الشيت)[:=\s]+([^\n,|;]+)/i);
      if (pinMatch) result.pin = pinMatch[1].trim();
      if (nameMatch) result.username = nameMatch[1].trim();
      if (sheetMatch) result.sheetNumber = sheetMatch[1].trim();
      if (result.username || result.sheetNumber || result.pin) return result;
    }

    // 5. Delimiters e.g. "سليمان, 12" or "سليمان - 12" or "12 - سليمان"
    const delimiters = [',', '|', ':', '\n', ';', '-'];
    for (const delim of delimiters) {
      if (text.includes(delim)) {
        const parts = text.split(delim).map(s => s.trim()).filter(Boolean);
        if (parts.length >= 2) {
          let user = parts[0];
          let sheet = parts[1];
          if (!isNaN(Number(parts[0])) && isNaN(Number(parts[1]))) {
            sheet = parts[0];
            user = parts[1];
          }
          if (!user.startsWith('http')) {
            return { username: user, sheetNumber: sheet };
          }
        }
      }
    }

    // 6. Plain text fallback: assume username ONLY if not a url
    if (!text.startsWith('http') && !text.includes('://')) {
      return { username: text };
    }
    return null;
  };

  const handleScanSuccess = async (decodedText: string) => {
    const parsed = parseStudentQrData(decodedText);
    await stopScanner();

    if (!parsed || (!parsed.username && !parsed.sheetNumber && !parsed.pin)) {
      setScannerError(t('student_qr_invalid', 'رمز QR لا يحتوي على بيانات طالب أو رمز حضور صالح.'));
      return;
    }

    let updatedUser = username;
    let updatedSheet = sheetNumber;
    let updatedPin = studentPin;

    const msgs: string[] = [];

    if (parsed.username) {
      updatedUser = parsed.username;
      setUsername(parsed.username);
      msgs.push(`${t('student_qr_name_prefix', 'الاسم:')} ${parsed.username}`);
    }
    if (parsed.sheetNumber) {
      updatedSheet = parsed.sheetNumber;
      setSheetNumber(parsed.sheetNumber);
      msgs.push(`${t('student_qr_sheet_prefix', 'رقم المشترك:')} ${parsed.sheetNumber}`);
    }
    if (parsed.username) {
      try {
        sessionStorage.setItem('liveStudentUsername', parsed.username);
        sessionStorage.setItem('liveStudentSheet', updatedSheet.trim());
        localStorage.setItem('liveStudentUsername', parsed.username);
        localStorage.setItem('liveStudentSheet', updatedSheet.trim());
        localStorage.setItem('loggedInUsername', parsed.username);
        localStorage.setItem('loggedInSheetNumber', updatedSheet.trim());
      } catch {}
      setIsStudentIdentitySaved(true);
    }
    if (parsed.pin) {
      updatedPin = parsed.pin;
      setStudentPin(parsed.pin);
      msgs.push(`${t('student_qr_pin_prefix', 'رمز الحضور (PIN):')} ${parsed.pin}`);
    }

    setScanSuccessMsg(`${t('student_qr_scan_success', '✅ تم مسح الكود بنجاح:')} ${msgs.join(' • ')}`);
    setJoinError(null);

    // Auto-dismiss after 6s to avoid stuck message on session end or rescanning
    setTimeout(() => {
      setScanSuccessMsg(null);
    }, 6000);

    // Audio beep confirmation
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.18);
      }
    } catch {}

    // Auto-join if both username and pin are now filled
    if (updatedUser.trim() && updatedPin.trim()) {
      setTimeout(() => {
        handleJoin(updatedUser.trim(), updatedSheet.trim(), updatedPin.trim());
      }, 700);
    }
  };

  const handleScanFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setScannerError(null);
      let scanner = html5QrcodeRef.current;
      if (!scanner) {
        scanner = new Html5Qrcode('live-student-qr-reader', {
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
          verbose: false,
        });
        html5QrcodeRef.current = scanner;
      }
      const decodedText = await scanner.scanFile(file, true);
      if (decodedText) {
        handleScanSuccess(decodedText);
      }
    } catch (err: any) {
      console.error('File scan error:', err);
      setScannerError(t('student_qr_file_error', 'لم يتم العثور على رمز QR واضح في الصورة المختارة. يرجى تجربة صورة أوضح.'));
    }
  };

  const startScanner = () => {
    setScannerError(null);
    setScanSuccessMsg(null);
    setJoinError(null);
    setIsScanning(true);

    setTimeout(async () => {
      const elem = document.getElementById('live-student-qr-reader');
      if (!elem) return;

      try {
        if (html5QrcodeRef.current) {
          try {
            await html5QrcodeRef.current.stop();
            await html5QrcodeRef.current.clear();
          } catch {}
          html5QrcodeRef.current = null;
        }

        const html5QrCode = new Html5Qrcode('live-student-qr-reader', {
          experimentalFeatures: {
            useBarCodeDetectorIfSupported: true,
          },
          verbose: false,
        });
        html5QrcodeRef.current = html5QrCode;

        // Dynamic responsive qrbox for mobile and tablet screens
        const config = {
          fps: 15,
          qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
            const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
            const size = Math.max(160, Math.floor(minEdge * 0.8));
            return { width: size, height: size };
          },
          aspectRatio: 1.0,
        };

        // Select camera: prioritize rear / environment camera on mobile/tablets
        let cameraIdOrConfig: any = { facingMode: 'environment' };
        try {
          const cameras = await Html5Qrcode.getCameras();
          if (cameras && cameras.length > 0) {
            const backCam = cameras.find(c => /back|rear|environment|خلف/i.test(c.label)) || cameras[cameras.length - 1];
            if (backCam) {
              cameraIdOrConfig = { deviceId: { exact: backCam.id } };
            }
          }
        } catch {}

        try {
          await html5QrCode.start(
            cameraIdOrConfig,
            config,
            (decodedText) => handleScanSuccess(decodedText),
            () => {}
          );
        } catch (e) {
          try {
            await html5QrCode.start(
              { facingMode: 'environment' },
              config,
              (decodedText) => handleScanSuccess(decodedText),
              () => {}
            );
          } catch (e2) {
            await html5QrCode.start(
              { facingMode: 'user' },
              config,
              (decodedText) => handleScanSuccess(decodedText),
              () => {}
            );
          }
        }
      } catch (err: any) {
        console.error('Camera QR start error:', err);
        setScannerError(t('student_qr_camera_error', 'تعذر تشغيل الكاميرا. يرجى التأكد من السماح بصلاحية الكاميرا في إعدادات المتصفح.'));
      }
    }, 250);
  };

  const verifyStudentWithActiveRoster = async (
    cleanUser: string,
    cleanSheet: string,
    devId: string,
    coords: { lat: number | null; lng: number | null },
    stateForCheck: LiveSessionState | null
  ): Promise<{ success: boolean; errorMsg?: string }> => {
    const attCfg = stateForCheck?.attendanceConfig;
    const rosterSource = attCfg?.rosterSource === 'spoke_registrants' ? 'spoke_registrants' : 'settings';

    if (rosterSource === 'spoke_registrants') {
      const webhook = attCfg?.spokeWebhookUrl || SPOKE2_DEFAULT_WEBHOOK_URL;
      const [regRes, schedRes] = await Promise.all([
        fetchSpokeRegistrantsApi(webhook),
        fetchSpokeScheduleApi(webhook),
      ]);

      if (!regRes.success) {
        return {
          success: false,
          errorMsg: regRes.error || t('student_roster_verify_failed', 'تعذر التحقق من قائمة المسجلين حالياً'),
        };
      }

      const normInputName = normalizeArabicText(cleanUser);
      const matched = regRes.registrants.find((r) => {
        const nameOk = normalizeArabicText(r.name) === normInputName;
        if (cleanSheet) {
          return r.id === cleanSheet && nameOk;
        }
        return nameOk && !r.id;
      });

      if (!matched) {
        return {
          success: false,
          errorMsg: t(
            'student_not_in_settings_error',
            'خطأ في الاسم أو رقم التسجيل غير مطابق لقائمة spoke-2، يرجى التواصل مع الإدارة'
          ),
        };
      }

      if (!isRegistrantActiveStatus(matched.status)) {
        return {
          success: false,
          errorMsg: t('student_account_disabled_error', 'تم تعطيل دخول هذا الحساب، يرجى التواصل مع الإدارة'),
        };
      }

      const selProgId = attCfg?.programId || 'ALL';
      const selClassId = attCfg?.classroomId || 'ALL';
      const progObj = schedRes.schedule?.programs.find((p) => p.id === selProgId);
      const clsObj = schedRes.schedule?.classrooms.find((c) => c.id === selClassId);

      const fitsProgramClass = matchRegistrantToSelection(
        matched,
        selProgId,
        progObj?.name || attCfg?.programName || '',
        selClassId,
        clsObj?.name || attCfg?.classroomName || ''
      );

      if (!fitsProgramClass) {
        return {
          success: false,
          errorMsg: t('student_wrong_program_error', 'هذا الطالب مسجل في برنامج أو فصل آخر غير المحدد للحصة المباشرة الحالية.'),
        };
      }

      return { success: true };
    }

    const verifyRes = await verifyStudentInSettings(cleanUser, cleanSheet, devId, coords);
    if (!verifyRes.success) {
      const isBlocked = (verifyRes.message || '').includes('تعطيل') || (verifyRes.message || '').includes('منع');
      return {
        success: false,
        errorMsg: isBlocked
          ? t('student_account_disabled_error', 'تم تعطيل دخول هذا الحساب، يرجى التواصل مع الإدارة')
          : t('student_not_in_settings_error', 'خطأ في الاسم ورقم التسجيل، يجب التواصل مع الإدارة'),
      };
    }

    return { success: true };
  };

  const triggerStudentLoginTelegram = async (
    cleanUser: string,
    cleanSheet: string,
    stateAfterJoin: LiveSessionState
  ) => {
    try {
      const attCfg = stateAfterJoin.attendanceConfig;
      const tg = attCfg?.telegram;
      if (!tg?.enabled || !tg?.sendOnStudentLogin) return;

      const guardKey = `tg_login_sent_${stateAfterJoin.sessionId || 'live'}_${cleanSheet || normalizeArabicText(cleanUser)}`;
      try {
        if (sessionStorage.getItem(guardKey)) return;
        sessionStorage.setItem(guardKey, '1');
      } catch {}

      const webhook = attCfg?.spokeWebhookUrl || SPOKE2_DEFAULT_WEBHOOK_URL;
      const useSpokeRoster = (attCfg?.rosterSource || 'spoke_registrants') === 'spoke_registrants';
      const [tgRes, regRes] = await Promise.all([
        fetchSpokeTelegramUsersApi(webhook),
        useSpokeRoster
          ? fetchSpokeRegistrantsApi(webhook)
          : Promise.resolve({ success: false, registrants: [] }),
      ]);
      if (!tgRes.success || tgRes.users.length === 0) return;

      const normName = normalizeArabicText(cleanUser);
      const matchedTg = tgRes.users.find(
        (u) =>
          (cleanSheet && u.studentId === cleanSheet) ||
          (normName && normalizeArabicText(u.studentName) === normName)
      );
      if (!matchedTg || !matchedTg.chatId || matchedTg.notificationsEnabled === false) return;

      const matchedReg = (regRes.registrants || []).find(
        (r) =>
          (cleanSheet && r.id === cleanSheet) ||
          (normName && normalizeArabicText(r.name) === normName)
      );
      const uiLang = (language === 'th' || language === 'en' ? language : 'ar') as 'ar' | 'th' | 'en';
      const regPrefLang = matchedReg?.preferredLang;
      const effectiveStudentLang =
        regPrefLang && regPrefLang !== 'ar' ? regPrefLang : uiLang;

      const msg = formatTelegramTemplate(
        resolveLocalizedTemplateString('login', tg, effectiveStudentLang),
        {
          name: cleanUser,
          program: attCfg?.programName || 'البرنامج المباشر',
          classroom: attCfg?.classroomName || 'الفصل',
        }
      );

      await sendSpokeTelegramNotificationApi(webhook, {
        studentId: matchedTg.studentId || cleanSheet || undefined,
        studentName: cleanUser,
        chatId: matchedTg.chatId,
        message: msg,
      });
    } catch (tgErr) {
      console.warn('Telegram login confirm skipped:', tgErr);
    }
  };

  // Step 1: Verify & Save Student Identity (Name + Sheet Number) locally
  const handleSaveStudentIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = username.trim();
    const cleanSheet = sheetNumber.trim();
    if (!cleanUser) {
      setJoinError(t('login_error_missing', 'خطأ في الاسم ورقم التسجيل، يجب التواصل مع الإدارة'));
      return;
    }
    setJoinError(null);

    let effectiveState = sessionState;
    try {
      const freshState = await getLiveSessionState();
      if (freshState) {
        setSessionState(freshState);
        effectiveState = freshState;
      }
    } catch {}

    if (effectiveState?.accessMode !== 'open') {
      setIsVerifyingRoster(true);
      try {
        let devId = '';
        try {
          devId = localStorage.getItem('deviceId') || '';
          if (!devId) {
            devId = 'dev_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();
            localStorage.setItem('deviceId', devId);
          }
        } catch {
          devId = 'dev_' + Date.now();
        }
        const check = await verifyStudentWithActiveRoster(
          cleanUser,
          cleanSheet,
          devId,
          { lat: null, lng: null },
          effectiveState
        );
        if (!check.success) {
          setJoinError(check.errorMsg || t('student_not_in_settings_error', 'خطأ في الاسم ورقم التسجيل، يجب التواصل مع الإدارة'));
          setIsVerifyingRoster(false);
          return;
        }
      } catch (errVer) {
        console.warn('Step 1 roster check notice:', errVer);
      } finally {
        setIsVerifyingRoster(false);
      }
    }

    setUsername(cleanUser);
    setSheetNumber(cleanSheet);
    try {
      sessionStorage.setItem('liveStudentUsername', cleanUser);
      sessionStorage.setItem('liveStudentSheet', cleanSheet);
      localStorage.setItem('liveStudentUsername', cleanUser);
      localStorage.setItem('liveStudentSheet', cleanSheet);
      localStorage.setItem('loggedInUsername', cleanUser);
      localStorage.setItem('loggedInSheetNumber', cleanSheet);
    } catch {}
    setIsStudentIdentitySaved(true);
  };

  // Explicit Student Logout (after confirmation dialog)
  const handleConfirmStudentLogout = async () => {
    try {
      if (isJoined && username.trim()) {
        await leaveLiveSession(username, sheetNumber);
      }
    } catch {}
    try {
      sessionStorage.removeItem('liveStudentUsername');
      sessionStorage.removeItem('liveStudentSheet');
      sessionStorage.removeItem('liveStudentPin');
      sessionStorage.removeItem('hasAcceptedQuizChallenge');
      localStorage.removeItem('liveStudentUsername');
      localStorage.removeItem('liveStudentSheet');
      localStorage.removeItem('liveStudentPin');
      localStorage.removeItem('loggedInUsername');
      localStorage.removeItem('loggedInSheetNumber');
    } catch {}
    setUsername('');
    setSheetNumber('');
    setStudentPin('');
    setIsJoined(false);
    setIsPinVerified(false);
    setIsStudentIdentitySaved(false);
    setSubmittedAnswer(null);
    setScanSuccessMsg(null);
    setScannerError(null);
    setJoinError(null);
    setShowLogoutConfirm(false);
  };

  // Join Classroom (Step 2 with Attendance PIN)
  const handleJoin = async (nameToJoin: string, sheetToJoin: string, pinToJoin?: string) => {
    if (!nameToJoin.trim()) {
      setJoinError(t('login_error_missing', 'خطأ في الاسم ورقم التسجيل، يجب التواصل مع الإدارة'));
      return;
    }
    const cleanUser = nameToJoin.trim();
    const cleanSheet = sheetToJoin.trim();
    const cleanPin = (pinToJoin || '').trim();

    setJoinError(null);

    // Always pull latest attendance/access settings before verifying
    let effectiveState = sessionState;
    try {
      const freshState = await getLiveSessionState();
      if (freshState) {
        setSessionState(freshState);
        effectiveState = freshState;
      }
    } catch {}

    // If access mode is restricted (default), verify student name & registration against selected source
    if (effectiveState?.accessMode !== 'open') {
      setIsVerifyingRoster(true);
      try {
        let devId = '';
        try {
          devId = localStorage.getItem('deviceId') || '';
          if (!devId) {
            devId = 'dev_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now();
            localStorage.setItem('deviceId', devId);
          }
        } catch {
          devId = 'dev_' + Date.now();
        }

        let coords: { lat: number | null; lng: number | null } = { lat: null, lng: null };
        if (
          effectiveState?.attendanceConfig?.rosterSource !== 'spoke_registrants' &&
          typeof navigator !== 'undefined' &&
          navigator.geolocation
        ) {
          try {
            coords = await new Promise((resolve) => {
              const timer = setTimeout(() => resolve({ lat: null, lng: null }), 2500);
              navigator.geolocation.getCurrentPosition(
                (pos) => {
                  clearTimeout(timer);
                  resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
                },
                () => {
                  clearTimeout(timer);
                  resolve({ lat: null, lng: null });
                },
                { timeout: 2200, enableHighAccuracy: false, maximumAge: 300000 }
              );
            });
          } catch {}
        }

        const check = await verifyStudentWithActiveRoster(
          cleanUser,
          cleanSheet,
          devId,
          coords,
          effectiveState
        );
        if (!check.success) {
          setJoinError(check.errorMsg || t('student_not_in_settings_error', 'خطأ في الاسم ورقم التسجيل، يجب التواصل مع الإدارة'));
          setIsVerifyingRoster(false);
          return;
        }
      } catch (errVer: any) {
        console.warn('Verification exception:', errVer);
      } finally {
        setIsVerifyingRoster(false);
      }
    }

    try {
      setUsername(cleanUser);
      setSheetNumber(cleanSheet);
      setStudentPin(cleanPin);

      const res = await joinLiveSession(
        cleanUser,
        cleanSheet,
        cleanPin || undefined,
        language as 'ar' | 'th' | 'en'
      );
      if (res.success && res.state && res.pinVerified) {
        joinTimeRef.current = Date.now();
        setSessionState(res.state);
        setIsJoined(true);
        setIsPinVerified(true);
        setConnected(true);
        setJoinError(null);

        // Store credentials only upon successful verified join!
        sessionStorage.setItem('liveStudentUsername', cleanUser);
        sessionStorage.setItem('liveStudentSheet', cleanSheet);
        if (cleanPin) {
          sessionStorage.setItem('liveStudentPin', cleanPin);
          localStorage.setItem('liveStudentPin', cleanPin);
        }
        localStorage.setItem('liveStudentUsername', cleanUser);
        localStorage.setItem('liveStudentSheet', cleanSheet);
        localStorage.setItem('loggedInUsername', cleanUser);
        localStorage.setItem('loggedInSheetNumber', cleanSheet);

        // Record student attendance in Firestore & Google Sheet ('الحضور')
        void recordStudentAttendanceOnJoin({
          stateSnapshot: res.state,
          studentName: cleanUser,
          sheetNumber: cleanSheet,
          preferredLang: language as 'ar' | 'th' | 'en',
        }).catch(() => {});

        // Fire automatic Telegram #2 confirmation if enabled
        void triggerStudentLoginTelegram(cleanUser, cleanSheet, res.state);
      } else {
        // REJECT AND DO NOT ENTER!
        setIsJoined(false);
        setIsPinVerified(false);
        setConnected(false);
        setJoinError(
          res?.error ||
            t('student_pin_incorrect_error', 'رمز الدخول غير صحيح! يرجى إدخال الرمز المعروض على شاشة الفصل.')
        );
        if (res?.pinVerified === false) {
          sessionStorage.removeItem('liveStudentPin');
          localStorage.removeItem('liveStudentPin');
        }
      }
    } catch (err: any) {
      setIsJoined(false);
      setIsPinVerified(false);
      setConnected(false);
      setJoinError(err?.message || t('student_connection_error', 'تعذر الاتصال بالجلسة'));
      sessionStorage.removeItem('liveStudentPin');
      localStorage.removeItem('liveStudentPin');
    }
  };

  // Submit Student Answer (Multiple Choice or Text Input)
  const handleSendAnswer = async (answerVal: string) => {
    if (submittedAnswer || isSubmitting || sessionState?.status !== 'question_active' || !answerVal.trim()) return;

    setSelectedOption(answerVal.trim());
    setIsSubmitting(true);
    setJoinError(null);

    try {
      const currentQ = sessionState.currentQuestion;
      const qIndex = sessionState.currentQuestionIndex ?? 0;
      const evalResult = currentQ ? evaluateLiveAnswer(currentQ, answerVal.trim()) : { isCorrect: null };

      // Determine target channel strictly from current question or active mode
      const targetChannel: 'video' | 'direct' = 
        (sessionState as any)?.channel === 'direct' ||
        sessionState?.activeMode === 'direct' || 
        sessionState?.mode === 'direct' 
          ? 'direct' 
          : 'video';

      // Submit answer directly to live hub
      const res = await submitLiveAnswer({
        username: username.trim(),
        sheetNumber: sheetNumber.trim(),
        answer: answerVal.trim(),
        questionIndex: qIndex,
        isCorrect: evalResult.isCorrect,
        channel: targetChannel,
      });

      if (res && res.success) {
        setSubmittedAnswer(answerVal.trim());
      } else {
        setSelectedOption(null);
        setJoinError(res?.error || 'تعذر تسجيل الإجابة، يرجى المحاولة مرة أخرى.');
      }
    } catch (err: any) {
      console.error('Error submitting answer:', err);
      setSelectedOption(null);
      setJoinError('حدث خطأ أثناء إرسال الإجابة: ' + (err?.message || 'تحقق من الاتصال'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Play subtle notification tone for replies
  const playReplySound = () => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.1); // A5
        gain.gain.setValueAtTime(0.15, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.35);
      }
    } catch {}
  };

  // Check for new teacher replies targeted at this student
  useEffect(() => {
    if (!sessionState?.messages || !isJoined) return;
    const myCleanName = username.trim().toLowerCase();
    const myMessages = sessionState.messages.filter(
      (m) => m.senderName.trim().toLowerCase() === myCleanName
    );
    const hasAnyReply = myMessages.some((m) => m.reply?.text);
    if (hasAnyReply && prevMessagesCountRef.current < sessionState.messages.length) {
      // New reply or message received
      playReplySound();
      setHasUnreadReplies(true);
    }
    prevMessagesCountRef.current = sessionState.messages.length;
  }, [sessionState?.messages, isJoined, username]);

  // Send Student Message or Reaction
  const handleSendStudentReaction = async (
    type: 'question' | 'hand' | 'agree' | 'disagree' | 'clap',
    text?: string
  ) => {
    if (!username.trim()) return;
    try {
      setIsSendingMessage(true);
      await sendStudentMessage({
        senderName: username.trim(),
        sheetNumber: sheetNumber.trim(),
        type,
        text: text?.trim() || undefined,
      });

      let label = t('msg_sent_success', 'تم إرسال رسالتك للأستاذ بنجاح! 📨');
      if (type === 'hand') label = t('msg_hand_success', 'تم رفع يدك للأستاذ بنجاح ✋');
      if (type === 'agree') label = t('msg_agree_success', 'تم تسجيل موافقتك بنجاح 👍');
      if (type === 'disagree') label = t('msg_disagree_success', 'تم تسجيل عدم موافقتك بنجاح 👎');
      if (type === 'clap') label = t('msg_clap_success', 'تم إرسال تشجيع وتصفيق للأستاذ 👏');

      setMessageSuccessBanner(label);
      setTimeout(() => setMessageSuccessBanner(null), 4000);
    } catch (err: any) {
      console.error('Error sending student message:', err);
    } finally {
      setIsSendingMessage(false);
    }
  };

  // Dedicated Thank You & Appreciation Screen when teacher ends session
  if (isSessionEndedWithGratitude) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center items-center p-4">
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="w-full max-w-md bg-slate-900 border border-amber-500/30 rounded-3xl p-6 sm:p-8 shadow-2xl text-center space-y-6 relative"
        >
          {/* Top Rainbow Glow */}
          <div className="absolute top-0 right-0 left-0 h-1.5 bg-gradient-to-r from-amber-500 via-rose-500 to-emerald-500 rounded-t-3xl" />

          {/* Golden Icon */}
          <div className="w-20 h-20 bg-amber-500/10 border-2 border-amber-500/30 text-amber-400 rounded-3xl mx-auto flex items-center justify-center shadow-lg shadow-amber-500/10">
            <Award className="w-10 h-10" />
          </div>

          <div className="space-y-2">
            <h2 className="text-xl sm:text-2xl font-black text-slate-100">
              {t('gratitude_card_title', 'شكراً لحضوركم وتفاعلكم الرائع!')}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 font-semibold">
              {t('gratitude_well_done', 'أحسنت يا')}{' '}
              <span className="text-amber-400 font-bold">{username || t('gratitude_hero_fallback', 'بطل')}</span>
            </p>
            <p className="text-xs text-emerald-300/90 font-medium leading-relaxed">
              {t('student_gratitude_dua', 'اللهم ارزقه علماً نافعاً وعملاً صالحاً وبارك له في وقته وجهده 🤲')}
            </p>
          </div>

          <div
            className="p-4 bg-slate-950/70 border border-slate-800 rounded-2xl text-xs text-slate-300 leading-relaxed text-start space-y-2"
            dir={language === 'ar' ? 'rtl' : 'ltr'}
          >
            <div className="flex items-center gap-2 text-emerald-400 font-bold text-xs">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{t('gratitude_ended_badge', 'تم إنهاء الحصة المباشرة وتوثيق مشاركتكم بنجاح')}</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              {t('gratitude_teacher_note', 'قام المعلم بإنهاء الحصة الحالية وحفظ السجلات في النظام. نتمنى لكم دوام التفوق والنجاح، ونراكم في الحصة القادمة بإذن الله.')}
            </p>
          </div>

          <div className="space-y-3 pt-2">
            <div className="flex justify-end mb-1">
              <LanguageSelector align="left" />
            </div>
            <button
              onClick={() => {
                setIsSessionEndedWithGratitude(false);
                setJoinError(null);
              }}
              className="w-full py-3.5 px-4 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black rounded-2xl text-xs sm:text-sm shadow-xl shadow-amber-500/20 flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-98"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{t('student_new_session_btn', 'تسجيل الدخول لحصة جديدة')}</span>
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  // 1. Join Screen (if not logged in or PIN not verified)
  const uiDir = language === 'ar' ? 'rtl' : 'ltr';
  if (!isJoined || !isPinVerified) {
    if (!isHeaderLoaded) {
      return (
        <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center items-center p-4" dir={uiDir}>
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl text-center space-y-4 select-none"
          >
            <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 mx-auto flex items-center justify-center">
              <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-100">
                {t('student_portal_preparing', 'جاري تجهيز بوابة الطالب...')}
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                {t('student_portal_syncing', 'يتم الآن مزامنة بيانات الحصة والشعار الرسمي')}
              </p>
            </div>
            <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
              <motion.div 
                className="h-full bg-gradient-to-r from-amber-500 to-indigo-500" 
                initial={{ width: '25%' }}
                animate={{ width: '90%' }}
                transition={{ duration: 1.4, ease: 'easeInOut' }}
              />
            </div>
          </motion.div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center items-center p-4" dir={uiDir}>
        <motion.div 
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl relative"
        >
          {/* Header Glow */}
          <div className="absolute top-0 right-0 left-0 h-1.5 bg-gradient-to-r from-amber-500 via-indigo-500 to-emerald-500 rounded-t-3xl" />

          {/* Top Card Bar: Conditional Student Logout Button + Language Selector */}
          <div className="flex items-center justify-between gap-2 mb-4">
            {isStudentIdentitySaved ? (
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(true)}
                className="px-3 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 text-rose-400" />
                <span>{t('student_logout_btn', 'خروج الطالب')}</span>
              </button>
            ) : (
              <div />
            )}
            <LanguageSelector align="left" />
          </div>

          <div className="text-center mb-5">
            {(headerConfig?.loginLogoUrl || headerConfig?.logoUrl) ? (
              <div className="mb-4 flex items-center justify-center">
                <img
                  src={headerConfig.loginLogoUrl || headerConfig.logoUrl}
                  alt="Logo"
                  className="max-h-24 max-w-[200px] object-contain transition-all"
                  onError={(e) => { (e.currentTarget as HTMLElement).style.display = 'none'; }}
                />
              </div>
            ) : null}

            {!isStudentIdentitySaved ? (
              <>
                <h2 className="text-xl sm:text-2xl font-black text-slate-100">
                  {t('login_title', 'تسجيل دخول الطالب 👤')}
                </h2>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed font-semibold">
                  {t('student_step1_desc', 'أدخل اسمك ورقم الشيت لحفظ بياناتك على هذا الجهاز قبل إدخال رمز الحصة.')}
                </p>
              </>
            ) : (
              <div className="p-4 rounded-2xl bg-gradient-to-br from-emerald-500/15 via-indigo-500/10 to-slate-950 border border-emerald-500/35 text-center space-y-2 shadow-inner">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-black border border-emerald-500/30">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{t('student_identity_saved_badge', 'تم حفظ بياناتك بنجاح')}</span>
                </div>
                <h2 className="text-lg sm:text-xl font-black text-white">
                  {t('student_welcome_name', 'أهلاً بك يا')} <span className="text-amber-300">{username}</span>
                </h2>
                <p className="text-xs text-emerald-200/90 leading-relaxed font-semibold">
                  {t('student_dua_note', 'اللهم علمنا ما ينفعنا وانفعنا بما علمتنا وزدنا علماً نافعاً 🤲')}
                </p>
              </div>
            )}
          </div>

          {/* زر مسح رمز QR بالكاميرا */}
          <button
            type="button"
            onClick={startScanner}
            className="w-full py-3 px-4 bg-gradient-to-r from-indigo-900/60 via-purple-900/50 to-indigo-900/60 hover:from-indigo-850 hover:to-purple-850 border border-indigo-500/40 hover:border-indigo-400 text-indigo-200 font-bold rounded-2xl text-xs transition-all flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-indigo-950/40 mb-4 active:scale-98"
          >
            <Camera className="w-4 h-4 text-indigo-400" />
            <span>
              {isStudentIdentitySaved
                ? t('student_scan_pin_qr', 'مسح رمز الحضور QR بالكاميرا 📷')
                : t('live_student_scan_qr', 'مسح رمز QR بالكاميرا (بطاقة الطالب أو رمز الحضور) 📷')}
            </span>
          </button>

          {/* رسالة نجاح مسح الكود */}
          {scanSuccessMsg && (
            <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded-2xl text-xs font-bold flex items-center justify-between gap-2 mb-4 animate-in fade-in">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                <span className="leading-relaxed truncate">{scanSuccessMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setScanSuccessMsg(null)}
                className="p-1 hover:bg-emerald-500/20 rounded-lg text-emerald-400 hover:text-emerald-200 transition-colors shrink-0 cursor-pointer"
                title={t('close', 'إغلاق التنبيه')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!isStudentIdentitySaved ? (
            /* STEP 1: Student Name + Number ONLY */
            <form onSubmit={handleSaveStudentIdentity} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  {t('student_name_label', 'اسم الطالب:')}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t('student_name_placeholder', 'أدخل اسمك الكريم...')}
                    className={`w-full px-4 py-3.5 bg-slate-950 border border-slate-800 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 text-slate-100 rounded-2xl outline-none text-sm font-bold ${language === 'ar' ? 'pr-11' : 'pl-11'}`}
                  />
                  <User className={`absolute ${language === 'ar' ? 'right-3.5' : 'left-3.5'} top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500`} />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1.5">
                  {t('student_sheet_label', 'رقم الشيت (اختياري - للربط المباشر مع سجل الدرجات):')}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={sheetNumber}
                    onChange={(e) => setSheetNumber(e.target.value)}
                    placeholder="12, A1..."
                    className={`w-full px-4 py-3.5 bg-slate-950 border border-slate-800 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 text-slate-100 rounded-2xl outline-none text-sm font-mono ${language === 'ar' ? 'pr-11' : 'pl-11'}`}
                  />
                  <Hash className={`absolute ${language === 'ar' ? 'right-3.5' : 'left-3.5'} top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500`} />
                </div>
              </div>

              {joinError && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-xl text-xs font-bold flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{joinError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isVerifyingRoster}
                className="w-full bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white font-black py-4 rounded-2xl shadow-lg shadow-indigo-600/20 active:scale-98 transition-all flex items-center justify-center gap-2 text-sm cursor-pointer disabled:opacity-50"
              >
                {isVerifyingRoster ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{t('verifying_student_badge', 'جاري التحقق من بيانات الطالب...')}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-5 h-5" />
                    <span>{t('student_login_continue_btn', 'تسجيل الدخول / متابعة')}</span>
                  </>
                )}
              </button>
            </form>
          ) : (
            /* STEP 2: Attendance PIN + Enter Class ONLY */
            <form onSubmit={(e) => { e.preventDefault(); handleJoin(username, sheetNumber, studentPin); }} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-amber-300">
                    {t('student_pin_label', 'رمز الحضور (PIN):')}
                  </label>
                  <span className="text-[10px] text-amber-400/80 font-bold bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/20">
                    PIN
                  </span>
                </div>
                <div className="relative">
                  <input
                    type="text"
                    maxLength={6}
                    required
                    autoFocus
                    value={studentPin}
                    onChange={(e) => setStudentPin(e.target.value.replace(/\D/g, ''))}
                    placeholder="••••"
                    className={`w-full px-4 py-4 bg-slate-950 border-2 border-amber-500/40 focus:border-amber-400 focus:ring-1 focus:ring-amber-400 text-amber-300 placeholder:text-slate-600 rounded-2xl outline-none text-lg font-black font-mono tracking-widest text-center ${language === 'ar' ? 'pr-11' : 'pl-11'}`}
                  />
                  <KeyRound className={`absolute ${language === 'ar' ? 'right-3.5' : 'left-3.5'} top-1/2 -translate-y-1/2 w-5 h-5 text-amber-400`} />
                </div>
                <p className="text-[11px] text-slate-400 mt-2 leading-relaxed text-center font-semibold">
                  {t('student_pin_hint', 'أدخل رمز الحضور (Attendance PIN) الظاهر على شاشة المعلم للدخول إلى الحصة الحالية.')}
                </p>
              </div>

              {joinError && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-xl text-xs font-bold flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{joinError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isVerifyingRoster}
                className="w-full bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 font-black py-4 rounded-2xl shadow-lg shadow-amber-500/20 active:scale-98 transition-all flex items-center justify-center gap-2 text-sm cursor-pointer disabled:opacity-50"
              >
                {isVerifyingRoster ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{t('student_verifying_enter_btn', 'جاري التحقق والدخول للحصة...')}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-5 h-5" />
                    <span>{t('student_enter_class_btn', 'دخول الحصة 🚀')}</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* Social media links from header sheet cells E2 to H2 */}
          {headerConfig?.socials && (
            headerConfig.socials.facebook || 
            headerConfig.socials.instagram || 
            headerConfig.socials.youtube || 
            headerConfig.socials.line
          ) ? (
            <div className="pt-4 border-t border-slate-800/80 mt-4 flex items-center justify-center gap-3 flex-wrap">
              {headerConfig.socials.facebook && (
                <a
                  href={headerConfig.socials.facebook}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-9 h-9 rounded-2xl bg-blue-600/10 hover:bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center transition-all shadow-sm"
                  title="Facebook"
                >
                  <Facebook className="w-4 h-4" />
                </a>
              )}
              {headerConfig.socials.instagram && (
                <a
                  href={headerConfig.socials.instagram}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-9 h-9 rounded-2xl bg-pink-600/10 hover:bg-pink-600/20 text-pink-400 border border-pink-500/30 flex items-center justify-center transition-all shadow-sm"
                  title="Instagram"
                >
                  <Instagram className="w-4 h-4" />
                </a>
              )}
              {headerConfig.socials.youtube && (
                <a
                  href={headerConfig.socials.youtube}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-9 h-9 rounded-2xl bg-red-600/10 hover:bg-red-600/20 text-red-400 border border-red-500/30 flex items-center justify-center transition-all shadow-sm"
                  title="YouTube"
                >
                  <Youtube className="w-4 h-4" />
                </a>
              )}
              {headerConfig.socials.line && (
                <a
                  href={headerConfig.socials.line}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3 rounded-2xl bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center gap-1 text-xs font-black font-mono transition-all shadow-sm"
                  title="LINE"
                >
                  LINE
                </a>
              )}
            </div>
          ) : null}
        </motion.div>

        {/* QR Scanner Camera Modal */}
        <AnimatePresence>
          {isScanning && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex flex-col items-center justify-center p-4"
            >
              <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-5 shadow-2xl relative space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                  <div className="flex items-center gap-2 text-indigo-400 font-bold text-sm">
                    <Camera className="w-4 h-4" />
                    <span>{t('live_student_scan_modal_title', 'مسح رمز QR بالكاميرا')}</span>
                  </div>
                  <button
                    type="button"
                    onClick={stopScanner}
                    className="p-1.5 text-slate-400 hover:text-white rounded-xl bg-slate-800 hover:bg-slate-700 transition-all cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="relative rounded-2xl overflow-hidden bg-black aspect-square flex items-center justify-center border border-slate-800">
                  <div id="live-student-qr-reader" className="w-full h-full" />
                </div>

                <p className="text-center text-xs text-slate-400 font-semibold leading-relaxed">
                  {t('student_qr_modal_hint', 'وجه الكاميرا نحو رمز QR المعروض على الشاشة لقراءة رمز الدخول (PIN)، أو نحو بطاقة المشترك لقراءة الاسم ورقم المشترك.')}
                </p>

                {scannerError && (
                  <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-xl text-xs font-bold text-center">
                    {scannerError}
                  </div>
                )}

                <button
                  type="button"
                  onClick={stopScanner}
                  className="w-full py-2.5 bg-slate-800 hover:bg-slate-750 text-slate-300 font-bold text-xs rounded-xl transition-all cursor-pointer"
                >
                  {t('student_qr_cancel_btn', 'إلغاء وإدخال يدوي')}
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {/* Student Logout Confirmation Warning Modal */}
        <AnimatePresence>
          {showLogoutConfirm && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
              dir={uiDir}
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.94 }}
                className="w-full max-w-sm bg-slate-900 border border-amber-500/40 rounded-3xl p-6 shadow-2xl space-y-4 text-start"
              >
                <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <h3 className="text-base font-black text-white text-center">
                  {t('student_logout_warn_title', 'تنبيه قبل خروج الطالب')}
                </h3>
                <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/70 p-3.5 rounded-2xl border border-slate-800">
                  {t(
                    'student_logout_warn_body',
                    'تسجيل الخروج سيمسح اسمك ورقمك من هذا الجهاز. إذا انتهت الحصة أو تغيّر رقم الحضور (Attendance PIN) فقط، يُنصح بالبقاء مسجلاً لأنك تحتاج فقط لإدخال الـ PIN الجديد للحصة القادمة دون إعادة كتابة الاسم والرقم في كل مرة. هل تريد تسجيل الخروج حقاً؟'
                  )}
                </p>
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowLogoutConfirm(false)}
                    className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs transition cursor-pointer shadow-md shadow-emerald-600/20"
                  >
                    {t('student_logout_stay_btn', 'البقاء مسجلاً (موصى به)')}
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmStudentLogout}
                    className="w-full py-3 rounded-2xl bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/40 font-black text-xs transition cursor-pointer"
                  >
                    {t('student_logout_confirm_btn', 'نعم، تسجيل الخروج وتبديل الحساب')}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // 1.5. Live Challenge Quiz Mode (Quiz Arena - Questions-Qui & Answers-Qui)
  const studentQuizKey = getQuizStudentKey(username, sheetNumber);
  const isEnrolledInQuiz = Boolean(sessionState?.quizState?.participants?.[studentQuizKey]);
  const isQuizInProgress = Boolean(sessionState?.quizState?.isActive && sessionState?.quizState?.quizStatus === 'in_progress');

  if (sessionState?.quizState?.isActive && (hasAcceptedQuizChallenge || isEnrolledInQuiz || isQuizInProgress)) {
    return (
      <StudentQuizView
        key={studentQuizKey}
        quizState={sessionState.quizState}
        username={username}
        sheetNumber={sheetNumber}
        onExit={() => {
          setHasAcceptedQuizChallenge(false);
          try { sessionStorage.removeItem('hasAcceptedQuizChallenge'); } catch {}
        }}
      />
    );
  }

  // 2. Active Classroom Remote Screen (Zero Video Overhead)
  const currentQ = sessionState?.currentQuestion;
  const isQuestionActive = sessionState?.status === 'question_active' && currentQ;
  const isRevealed = sessionState?.status === 'revealed' && currentQ;
  const validOptions = (currentQ?.options || []).map(o => String(o || '').trim()).filter(Boolean);
  const isMultipleChoice = Boolean(currentQ && validOptions.length > 0 && !currentQ.isTextAnswer);
  
  const evalResult = (isRevealed && submittedAnswer && currentQ)
    ? evaluateLiveAnswer(currentQ, submittedAnswer)
    : null;
  const isCorrectAnswer = evalResult?.isCorrect ?? null;

  // Responsive layout: Expand container on tablets and desktops when PDF is showing
  const isShowingPdf = Boolean(
    sessionState && sessionState.showPdfToStudents && sessionState.pdfUrl && !isQuestionActive && !isRevealed
  );

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-between selection:bg-indigo-500/30">
      {/* Top Header Bar */}
      <header className="bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 sticky top-0 z-20">
        <div className={`mx-auto flex items-center justify-between transition-all duration-300 ${isShowingPdf ? 'max-w-6xl' : 'max-w-xl'}`}>
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${connected ? 'bg-emerald-400 animate-pulse shadow-sm shadow-emerald-400/50' : 'bg-rose-500'}`} />
            <span className="text-sm font-black text-white tracking-wide">
              {username}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <LanguageSelector iconOnly={true} align="left" />
            <button
              onClick={() => setShowLogoutConfirm(true)}
              title={t('student_logout_btn', 'خروج الطالب')}
              className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-slate-200 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 text-xs font-bold"
            >
              <LogOut className="w-4 h-4 text-rose-400" />
              <span className="hidden sm:inline">{t('student_logout_btn', 'خروج الطالب')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Student Logout Confirmation Warning Modal (Inside Active Classroom) */}
      <AnimatePresence>
        {showLogoutConfirm && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
            dir={uiDir}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              className="w-full max-w-sm bg-slate-900 border border-amber-500/40 rounded-3xl p-6 shadow-2xl space-y-4 text-start"
            >
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h3 className="text-base font-black text-white text-center">
                {t('student_logout_warn_title', 'تنبيه قبل خروج الطالب')}
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed bg-slate-950/70 p-3.5 rounded-2xl border border-slate-800">
                {t(
                  'student_logout_warn_body',
                  'تسجيل الخروج سيمسح اسمك ورقمك من هذا الجهاز. إذا انتهت الحصة أو تغيّر رقم الحضور (Attendance PIN) فقط، يُنصح بالبقاء مسجلاً لأنك تحتاج فقط لإدخال الـ PIN الجديد للحصة القادمة دون إعادة كتابة الاسم والرقم في كل مرة. هل تريد تسجيل الخروج حقاً؟'
                )}
              </p>
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowLogoutConfirm(false)}
                  className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs transition cursor-pointer shadow-md shadow-emerald-600/20"
                >
                  {t('student_logout_stay_btn', 'البقاء مسجلاً (موصى به)')}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmStudentLogout}
                  className="w-full py-3 rounded-2xl bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/40 font-black text-xs transition cursor-pointer"
                >
                  {t('student_logout_confirm_btn', 'نعم، تسجيل الخروج وتبديل الحساب')}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Dynamic Interactive Body */}
      <main className={`flex-1 w-full mx-auto p-2 sm:p-4 flex flex-col justify-center relative transition-all duration-300 ${isShowingPdf ? 'max-w-6xl' : 'max-w-xl'}`}>
        {/* Success toast after sending question or reaction */}
        <AnimatePresence>
          {messageSuccessBanner && (
            <motion.div
              initial={{ opacity: 0, y: -20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="absolute top-2 left-4 right-4 z-30 p-3 bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-bold rounded-2xl text-xs flex items-center justify-center gap-2 shadow-xl backdrop-blur-md"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{messageSuccessBanner}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Live Audio / Video Stream Player (VDO.Ninja WebRTC Integration) */}
        <LiveFloatingStreamPlayer
          streamState={sessionState?.streamState}
          subtitleState={sessionState?.subtitleState}
          isQuestionActive={Boolean(isQuestionActive)}
          isRevealed={Boolean(isRevealed)}
          sessionStatus={sessionState?.status}
          onFullscreenChange={setIsVideoFullscreen}
        />

        {/* Independent Script-Followed Multilingual Subtitles & Optional Student TTS (Works with or without Video) */}
        <LiveSubtitleBar
          subtitleState={sessionState?.subtitleState}
          streamState={sessionState?.streamState}
          variant="card"
          suspendAudio={isVideoFullscreen}
        />

        {/* LIVE POLL OVERLAY CARD FOR REGISTERED STUDENTS */}
        {(() => {
          const poll = votingState.activePoll;
          if (!poll) return null;

          const voteDir = language === 'ar' ? 'rtl' : 'ltr';

          // Exited Thank-You Card (ONLY show briefly when teacher exits voting DURING this live session)
          if (poll.status === 'exited') {
            const isFreshExitAfterJoin = Boolean(
              poll.exitedAt &&
                Date.now() - poll.exitedAt <= 60_000 &&
                (!joinTimeRef.current || poll.exitedAt >= joinTimeRef.current - 3000)
            );
            if (!isFreshExitAfterJoin || dismissedExitRoundId === poll.roundId) return null;
            return (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                className="mb-4 p-4 rounded-3xl bg-slate-900 border border-emerald-500/40 shadow-xl flex items-center justify-between gap-3 text-start"
                dir={voteDir}
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                    <Award className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-sm font-black text-white">
                      {t('vote_exited_thank_title', 'شكراً لمشاركتكم في التصويت!')}
                    </div>
                    <div className="text-xs text-slate-400">
                      {t(
                        'vote_exited_thank_desc',
                        'تم إنهاء جلسة التصويت وتصفير الذاكرة. سيظهر أي سؤال جديد تلقائياً هنا.'
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setDismissedExitRoundId(poll.roundId);
                    try {
                      localStorage.setItem('liveVoteDismissedExitRoundId', poll.roundId);
                    } catch {}
                  }}
                  className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
                  title={t('close', 'إخفاء')}
                >
                  <X className="w-4 h-4" />
                </button>
              </motion.div>
            );
          }

          if (poll.status === 'idle') return null;

          const myChosen = myVotedOptions[poll.roundId] || null;
          const myChosenMatchedOpt = myChosen
            ? poll.options.find((o) => o.id === myChosen.id) || myChosen
            : null;
          const myChosenDisplayLabel = myChosenMatchedOpt
            ? getLocalizedVoteText(myChosenMatchedOpt.label, language, myChosenMatchedOpt.i18n)
            : '';

          const isPollClosed = poll.status === 'closed';
          // Only show closed card if results are shown to voters (otherwise wait quietly for next round or exit)
          if (isPollClosed && !poll.showResultsToVoters) return null;

          const extraGroups = poll.extraGroups || [];
          const parsedNumericMap: Record<string, number> = {};
          Object.entries(voteExtraNumbers).forEach(([k, v]) => {
            const tr = String(v || '').trim();
            if (tr !== '' && !isNaN(Number(tr))) parsedNumericMap[k] = Number(tr);
          });
          const extraCheck = isExtraDetailsComplete(extraGroups, voteExtraChoices, parsedNumericMap, language);
          const isLocked = isPollClosed || (Boolean(myChosen) && !poll.allowChangeVote);
          const analytics = computeVoteAnalytics(poll, [], voteRoundVotes, language);
          const localizedPollQuestion = getLocalizedVoteText(poll.question, language, poll.questionI18n);

          const voteColorClasses: Record<string, string> = {
            emerald: 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400/60',
            rose: 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400/60',
            sky: 'bg-sky-600 hover:bg-sky-500 text-white border-sky-400/60',
            purple: 'bg-purple-600 hover:bg-purple-500 text-white border-purple-400/60',
            amber: 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-300',
            slate: 'bg-slate-700 hover:bg-slate-600 text-white border-slate-500',
          };

          const handleStudentVoteTap = async (opt: VoteOption) => {
            if (isLocked || isSubmittingVote || isPollClosed) return;
            setIsSubmittingVote(true);
            const currentCheck = isExtraDetailsComplete(extraGroups, voteExtraChoices, parsedNumericMap, language);
            try {
              const res = await submitVoteChoice(
                poll.roundId,
                {
                  voterId: studentVoterId,
                  voterType: 'student',
                  name: username.trim(),
                  sheetNumber: sheetNumber.trim(),
                },
                opt,
                Boolean(poll.allowChangeVote),
                {
                  extraChoices: voteExtraChoices,
                  extraNumbers: parsedNumericMap,
                  extraCompleted: currentCheck.complete,
                }
              );
              if (res.success) {
                setMyVotedOptions((prev) => ({ ...prev, [poll.roundId]: opt }));
                if (currentCheck.complete) {
                  setVoteExtraCompletedLocal(true);
                  setShowVoteExtraPrompt(false);
                } else {
                  setVoteExtraCompletedLocal(false);
                  setShowVoteExtraPrompt(true);
                }
              }
            } finally {
              setIsSubmittingVote(false);
            }
          };

          const saveStudentExtraToServer = async (
            nextChoices: Record<string, { itemId: string; label: string }>,
            nextNumsRaw: Record<string, string>
          ) => {
            const numRec: Record<string, number> = {};
            Object.entries(nextNumsRaw).forEach(([k, v]) => {
              const tr = String(v || '').trim();
              if (tr !== '' && !isNaN(Number(tr))) numRec[k] = Number(tr);
            });
            const chk = isExtraDetailsComplete(extraGroups, nextChoices, numRec, language);
            setIsSavingVoteExtra(true);
            try {
              await submitVoteExtraDetails(
                poll.roundId,
                {
                  voterId: studentVoterId,
                  voterType: 'student',
                  name: username.trim(),
                  sheetNumber: sheetNumber.trim(),
                },
                {
                  extraChoices: nextChoices,
                  extraNumbers: numRec,
                  extraCompleted: chk.complete,
                }
              );
              if (chk.complete) {
                setVoteExtraCompletedLocal(true);
                setShowVoteExtraPrompt(false);
              } else {
                setVoteExtraCompletedLocal(false);
                setShowVoteExtraPrompt(true);
              }
            } finally {
              setIsSavingVoteExtra(false);
            }
          };

          const handleStudentExtraChoice = (group: VoteExtraGroup, item: VoteExtraItem) => {
            const nextChoices = {
              ...voteExtraChoices,
              [group.id]: { itemId: item.id, label: item.label },
            };
            setVoteExtraChoices(nextChoices);

            if (myChosen && !isPollClosed) {
              const numRec: Record<string, number> = {};
              Object.entries(voteExtraNumbers).forEach(([k, v]) => {
                const tr = String(v || '').trim();
                if (tr !== '' && !isNaN(Number(tr))) numRec[k] = Number(tr);
              });
              const chk = isExtraDetailsComplete(extraGroups, nextChoices, numRec, language);
              const hasUnfilledNumber = extraGroups.some((g) =>
                g.items.some((i) => i.inputType === 'number' && !String(voteExtraNumbers[`${g.id}__${i.id}`] || '').trim())
              );
              if (chk.complete || !hasUnfilledNumber) {
                saveStudentExtraToServer(nextChoices, voteExtraNumbers);
              }
            }
          };

          if (myChosen && isVoteCardMinimized && !isPollClosed) {
            return (
              <div className="mb-3 px-4 py-2.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-2 text-xs" dir={voteDir}>
                <div className="flex items-center gap-2 text-emerald-300 font-bold truncate">
                  <Vote className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {t('vote_recorded_success', 'تم التصويت:')} {myChosenDisplayLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsVoteCardMinimized(false)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200 font-bold cursor-pointer shrink-0"
                >
                  {language === 'en' ? 'Show' : language === 'th' ? 'แสดง' : 'عرض'}
                </button>
              </div>
            );
          }

          return (
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              className="mb-4 p-4 sm:p-5 rounded-3xl bg-slate-900 border-2 border-emerald-500/50 shadow-2xl space-y-3.5 text-start"
              dir={voteDir}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-black">
                    <Vote className="w-4 h-4" />
                    <span>
                      {isPollClosed
                        ? t('vote_final_results_heading', 'النتائج النهائية للتصويت')
                        : t('vote_student_badge_live', 'تصويت مباشر الآن')}
                    </span>
                  </div>
                  <h4 className="text-base sm:text-lg font-black text-white leading-snug">
                    {localizedPollQuestion}
                  </h4>
                </div>
                {(myChosen || isPollClosed) && (
                  <button
                    type="button"
                    onClick={() => setIsVoteCardMinimized(true)}
                    className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer"
                    title={language === 'en' ? 'Minimize' : language === 'th' ? 'ย่อขนาด' : 'تصغير بطاقة التصويت'}
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {!isPollClosed && (
                <>
                  <div className={`grid gap-2.5 ${poll.options.length === 2 ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'}`}>
                    {poll.options.map((opt) => {
                      const chosen = myChosen?.id === opt.id;
                      const cls = voteColorClasses[opt.color || 'emerald'] || voteColorClasses.emerald;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isLocked || isSubmittingVote}
                          onClick={() => handleStudentVoteTap(opt)}
                          className={`py-3 px-4 rounded-2xl border font-black text-sm sm:text-base transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] ${
                            chosen
                              ? `${cls} ring-2 ring-white shadow-lg`
                              : isLocked
                              ? 'bg-slate-800/70 border-slate-700 text-slate-500 cursor-not-allowed'
                              : cls
                          }`}
                        >
                          {chosen && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                          <span>{getLocalizedVoteText(opt.label, language, opt.i18n)}</span>
                        </button>
                      );
                    })}
                  </div>

                  {extraGroups.length > 0 && (
                    <VoterExtraDetailsBox
                      extraGroups={extraGroups}
                      extraChoices={voteExtraChoices}
                      extraNumbers={voteExtraNumbers}
                      missingGroupIds={extraCheck.missingGroupIds}
                      missingGroupNames={extraCheck.missingGroupNames}
                      showUrgentPrompt={showVoteExtraPrompt}
                      hasPrimaryVote={Boolean(myChosen)}
                      isSavingExtra={isSavingVoteExtra}
                      extraCompleted={voteExtraCompletedLocal}
                      disabled={isPollClosed}
                      onSelectChoice={handleStudentExtraChoice}
                      onChangeNumber={(grpId, itemId, val) =>
                        setVoteExtraNumbers((prev) => ({ ...prev, [`${grpId}__${itemId}`]: val }))
                      }
                      onConfirmExtra={() => saveStudentExtraToServer(voteExtraChoices, voteExtraNumbers)}
                    />
                  )}
                </>
              )}

              {myChosen && (
                <div
                  className={`text-xs font-bold flex items-center justify-center gap-1.5 ${
                    extraGroups.length > 0 && !extraCheck.complete
                      ? 'text-amber-300'
                      : 'text-emerald-300'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {extraGroups.length > 0 && !extraCheck.complete
                      ? `(${myChosenDisplayLabel}) — ${t('vote_need_extra_notice', 'يرجى استكمال التفاصيل الإضافية أدناه:')}`
                      : `${t('vote_recorded_success', 'تم استلام صوتك بنجاح:')} ${myChosenDisplayLabel}`}
                  </span>
                </div>
              )}

              {poll.showResultsToVoters && (myChosen || isPollClosed) && (
                <div className="pt-3 border-t border-slate-800 space-y-3">
                  <div className="text-[11px] font-bold text-slate-400">
                    {isPollClosed
                      ? t('vote_final_results_heading', 'النتائج النهائية للتصويت')
                      : t('vote_live_results_count_heading', 'النتائج المباشرة')}{' '}
                    ({t('vote_total_votes_label', 'إجمالي الأصوات')}: {analytics.totalVoted})
                  </div>
                  <VoteChartRenderer
                    entries={analytics.optionStats}
                    chartType={poll.primaryChartType || 'horizontal_bar'}
                    totalVotes={analytics.totalVoted}
                    size="compact"
                  />
                  {analytics.extraGroupAnalytics.map((ga) => (
                    <div key={ga.group.id} className="pt-2 border-t border-slate-800/80 space-y-2">
                      <div className="text-[11px] font-black text-sky-300">{ga.localizedGroupName}</div>
                      {ga.hasChoiceItems && (
                        <VoteChartRenderer
                          entries={ga.choiceEntries}
                          chartType={poll.extraChartType || 'horizontal_bar'}
                          totalVotes={analytics.totalVoted}
                          size="compact"
                        />
                      )}
                      {ga.numberFields.map((nf) => (
                        <VoteChartRenderer
                          key={nf.item.id}
                          entries={nf.bracketEntries}
                          chartType={poll.extraChartType || 'horizontal_bar'}
                          totalVotes={analytics.totalVoted}
                          size="compact"
                        />
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          );
        })()}

        {/* LIVE SPOKE-2 EXERCISE #1: MATCHING CARD (Independent from Live Video Stream) */}
        <LiveMatchingStudentCard
          activeExercise={liveExerciseConfig.activeExercise}
          spokeWebhookUrl={liveExerciseConfig.spokeWebhookUrl}
          studentName={username}
          sheetNumber={sheetNumber}
          existingSubmission={myLiveExerciseSubmission}
        />

        {/* LIVE SPOKE-2 EXERCISE #2: PRONUNCIATION CARD (Independent from Live Video Stream) */}
        <LivePronunciationStudentCard
          activeExercise={liveExerciseConfig.activeExercise}
          spokeWebhookUrl={liveExerciseConfig.spokeWebhookUrl}
          studentName={username}
          sheetNumber={sheetNumber}
          existingSubmission={myLiveExerciseSubmission}
        />

        {/* LIVE SPOKE-2 EXERCISE #3: WRITING WHITEBOARD CARD (Independent from Live Video Stream) */}
        <LiveWritingStudentCard
          activeExercise={liveExerciseConfig.activeExercise}
          spokeWebhookUrl={liveExerciseConfig.spokeWebhookUrl}
          studentName={username}
          sheetNumber={sheetNumber}
          existingSubmission={myLiveExerciseSubmission}
        />

        {/* LIVE SPOKE-2 EXERCISE #4: KEYBOARD DICTATION CARD (Independent from Live Video Stream) */}
        <LiveDictationStudentCard
          activeExercise={liveExerciseConfig.activeExercise}
          spokeWebhookUrl={liveExerciseConfig.spokeWebhookUrl}
          studentName={username}
          sheetNumber={sheetNumber}
          existingSubmission={myLiveExerciseSubmission}
        />

        {/* Step 1: Floating Challenge Invitation Banner for students in "شرح مباشر" */}
        <AnimatePresence>
          {sessionState?.quizState?.isActive && !hasAcceptedQuizChallenge && !isEnrolledInQuiz && (
            <motion.div
              initial={{ opacity: 0, scale: 0.92, y: -20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: -20 }}
              transition={{ type: 'spring', damping: 20, stiffness: 280 }}
              className="mb-4 p-4 sm:p-5 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 text-slate-950 rounded-3xl shadow-2xl border-2 border-white/60 relative overflow-hidden"
              dir={uiDir}
            >
              <div className="flex items-start gap-3 sm:gap-4">
                <div className="w-11 h-11 sm:w-13 sm:h-13 rounded-2xl bg-slate-950 text-amber-400 flex items-center justify-center font-black text-2xl shrink-0 shadow-lg shadow-black/30">
                  🎯
                </div>
                <div className="flex-1 space-y-1.5 text-start min-w-0">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-950/20 text-slate-950 text-[10px] sm:text-xs font-black">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{t('live_quiz_invite_badge', 'تحدي نهاية البرنامج المباشر')}</span>
                  </div>
                  <h4 className="font-black text-sm sm:text-base leading-snug text-slate-950">
                    {t('live_quiz_invite_title', 'المعلم يستعد لإطلاق مسابقة التحدي النهائي! 🎯 هل أنت مستعد؟')}
                  </h4>
                  <p className="text-xs font-bold text-slate-900/90 leading-relaxed">
                    {t('live_quiz_invite_desc', 'اضغط أدناه لتأكيد حضورك والظهور فوراً على شاشة العرض مع زملائك ⚡')}
                  </p>
                  <div className="pt-2">
                    <button
                      onClick={async () => {
                        try {
                          sessionStorage.setItem('hasAcceptedQuizChallenge', 'true');
                        } catch {}
                        setHasAcceptedQuizChallenge(true);
                        try {
                          await joinQuizLobby(studentQuizKey, {
                            username: username.trim(),
                            sheetNumber: sheetNumber.trim(),
                          });
                        } catch {}
                      }}
                      className="w-full py-3 bg-slate-950 hover:bg-slate-900 text-amber-300 font-black text-xs sm:text-sm rounded-2xl shadow-xl flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 hover:scale-[1.01]"
                    >
                      <Zap className="w-4 h-4 fill-amber-300 text-amber-300" />
                      <span>{t('live_quiz_invite_btn', 'أنا مستعد • دخول التحدي ⚡')}</span>
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait">
          {/* CASE A: Active Question Mode (Permanently stays visible while question is active, regardless of PDF state or student submission) */}
          {isQuestionActive ? (
            <motion.div
              key={`q-${sessionState.currentQuestionIndex}`}
              initial={{ opacity: 0, y: 15, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -15, scale: 0.98 }}
              className="w-full space-y-4"
            >
              {/* Question Header & Timer */}
              <div className="bg-slate-900/90 border border-slate-800 rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 shadow-xl">
                <div className="flex items-center justify-between mb-2 sm:mb-3">
                  <span className="text-[11px] sm:text-xs font-black text-indigo-400 bg-indigo-500/10 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border border-indigo-500/20">
                    السؤال {(sessionState.currentQuestionIndex ?? 0) + 1}
                  </span>
                  
                  {/* Timer Badge */}
                  <div className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full text-xs font-black font-mono border ${
                    timeLeft <= 5 
                      ? 'bg-rose-500/20 border-rose-500/40 text-rose-400 animate-bounce' 
                      : 'bg-amber-500/10 border-amber-500/20 text-amber-400'
                  }`}>
                    <Clock className="w-3.5 h-3.5" />
                    <span>{timeLeft} ثانية</span>
                  </div>
                </div>

                {/* Optional Question Image */}
                {currentQ.image && (
                  <div className="aspect-video max-h-40 sm:max-h-48 w-full rounded-xl sm:rounded-2xl overflow-hidden border border-slate-800 mb-2 sm:mb-3 bg-slate-950">
                    <img 
                      src={formatDriveImageUrl(currentQ.image)} 
                      alt="Question Visual" 
                      className="w-full h-full object-contain"
                    />
                  </div>
                )}

                <h3 className="text-sm sm:text-lg font-black text-slate-100 leading-relaxed text-right">
                  {currentQ.question}
                </h3>
              </div>

              {/* Sub-case 1: Multiple Choice Options (تحسين هوامش الأزرار للجوالات والشاشات الصغيرة) */}
              {isMultipleChoice ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                  {currentQ.options.map((opt, idx) => {
                    const isSelected = selectedOption === opt;
                    const letter = OPTION_LETTERS[idx] || `${idx + 1}`;
                    const colorGradient = OPTION_COLORS[idx % OPTION_COLORS.length];

                    return (
                      <motion.button
                        key={idx}
                        whileTap={{ scale: 0.97 }}
                        disabled={Boolean(submittedAnswer) || isSubmitting}
                        onClick={() => handleSendAnswer(opt)}
                        className={`relative p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border text-right font-bold transition-all flex items-center justify-between cursor-pointer shadow-md ${
                          isSelected 
                            ? 'ring-3 sm:ring-4 ring-amber-400 bg-indigo-600 text-white border-white scale-[1.01] sm:scale-[1.02]' 
                            : submittedAnswer 
                              ? 'opacity-50 bg-slate-900 border-slate-800 text-slate-400 cursor-not-allowed'
                              : `bg-gradient-to-r ${colorGradient}`
                        }`}
                      >
                        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                          <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-black/20 border border-white/20 flex items-center justify-center font-black text-xs sm:text-sm shrink-0">
                            {letter}
                          </span>
                          <span className="text-xs sm:text-base leading-snug break-words">
                            {opt}
                          </span>
                        </div>

                        {isSelected && (
                          <div className="w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-white text-indigo-700 flex items-center justify-center shrink-0">
                            <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5 fill-white text-indigo-600" />
                          </div>
                        )}
                      </motion.button>
                    );
                  })}
                </div>
              ) : (
                /* Sub-case 2: Written Text Question (Column F is 'نص' or no options) */
                <div className="space-y-3 bg-slate-900/90 border border-slate-800 rounded-3xl p-5 shadow-xl">
                  <div className="flex items-center gap-2 text-indigo-400 text-xs font-bold mb-1">
                    <Sparkles className="w-4 h-4 text-indigo-400" />
                    <span>أجب كتابياً على السؤال:</span>
                  </div>
                  <textarea
                    value={textAnswer}
                    onChange={(e) => setTextAnswer(e.target.value)}
                    disabled={Boolean(submittedAnswer) || isSubmitting}
                    placeholder="اكتب إجابتك هنا بدقة..."
                    rows={3}
                    className="w-full px-4 py-3 bg-slate-950 border border-slate-800 focus:border-amber-400 rounded-2xl text-slate-100 text-sm font-bold outline-none resize-none transition-all placeholder:text-slate-600"
                  />
                  {!submittedAnswer && (
                    <button
                      onClick={() => handleSendAnswer(textAnswer.trim())}
                      disabled={!textAnswer.trim() || isSubmitting}
                      className="w-full py-4 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-2xl text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 active:scale-98 transition-all disabled:opacity-40 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      <span>إرسال الإجابة 🚀</span>
                    </button>
                  )}
                </div>
              )}

              {/* Submission State Banner */}
              {submittedAnswer && (
                <motion.div 
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="p-4 bg-emerald-500/10 border border-emerald-500/20 rounded-2xl text-center space-y-1"
                >
                  <div className="flex items-center justify-center gap-2 text-emerald-400 font-black text-sm">
                    <CheckCircle2 className="w-5 h-5" />
                    <span>تم استلام إجابتك بنجاح!</span>
                  </div>
                  <p className="text-xs text-amber-300 font-bold max-w-sm mx-auto truncate" dir="auto">
                    «{submittedAnswer}»
                  </p>
                  <p className="text-xs text-slate-400 font-semibold pt-1">
                    انتظر حتى يكشف الأستاذ الإجابة على شاشة العرض 🌟
                  </p>
                </motion.div>
              )}
            </motion.div>
          ) : isRevealed ? (
            /* CASE B: Question Answer Revealed Mode */
            <motion.div
              key="revealed"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-5 shadow-2xl"
            >
              <div className="inline-flex items-center justify-center w-20 h-20 rounded-3xl mx-auto shadow-inner">
                {isCorrectAnswer === true ? (
                  <div className="w-20 h-20 rounded-3xl bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 flex items-center justify-center animate-bounce">
                    <Award className="w-10 h-10" />
                  </div>
                ) : isCorrectAnswer === false ? (
                  <div className="w-20 h-20 rounded-3xl bg-rose-500/20 border border-rose-500/30 text-rose-400 flex items-center justify-center">
                    <XCircle className="w-10 h-10" />
                  </div>
                ) : (
                  <div className="w-20 h-20 rounded-3xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-400 flex items-center justify-center">
                    <CheckCircle2 className="w-10 h-10" />
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xl font-black text-slate-100">
                  {isCorrectAnswer === true 
                    ? '🎉 إجابة صحيحة وممتازة يا بطل!' 
                    : isCorrectAnswer === false 
                      ? 'حظاً أوفر في السؤال القادم!' 
                      : 'تم تسجيل إجابتك بنجاح! 📝'}
                </h3>
                <p className="text-xs text-slate-400 mt-1 font-semibold">
                  السؤال: {currentQ.question}
                </p>
              </div>

              <div className="p-4 bg-slate-950 border border-slate-800 rounded-2xl text-right space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-300">
                  <span>الإجابة النموذجية:</span>
                  <span className="text-emerald-400 font-extrabold text-sm bg-emerald-500/10 px-3 py-1 rounded-xl border border-emerald-500/20 font-mono">
                    {evalResult?.correctLabel || currentQ.correctAnswer || 'إجابة حرة (بدون تقييم صح/خطأ)'}
                  </span>
                </div>
                {submittedAnswer && (
                  <div className="flex items-center justify-between text-xs font-bold text-slate-300">
                    <span>إجابتك أنت:</span>
                    <span className={`font-extrabold text-sm px-3 py-1 rounded-xl border ${
                      isCorrectAnswer === true
                        ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20' 
                        : isCorrectAnswer === false
                        ? 'text-rose-400 bg-rose-500/10 border-rose-500/20'
                        : 'text-indigo-400 bg-indigo-500/10 border-indigo-500/20'
                    }`}>
                      {submittedAnswer}
                    </span>
                  </div>
                )}
              </div>

              <p className="text-xs text-indigo-400 font-bold animate-pulse">
                شاهد الشاشة الكبيرة لمتابعة شرح الأستاذ ومواصلة الدرس 👨‍🏫
              </p>
            </motion.div>
          ) : (sessionState && sessionState.showPdfToStudents && sessionState.pdfUrl) ? (
            /* CASE C-PDF: Live Synchronized PDF Viewer on Student Screen */
            <motion.div
              key="student-pdf"
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              className="w-full bg-slate-900 border border-emerald-500/30 rounded-3xl overflow-hidden shadow-2xl flex flex-col"
            >
              {/* Status Banner when student has submitted answer while PDF is shown */}
              {isQuestionActive && submittedAnswer && (
                <div className="bg-emerald-950/90 border-b border-emerald-500/30 px-4 py-2 text-center text-xs font-bold text-emerald-300 flex items-center justify-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>تم استلام إجابتك: «{submittedAnswer}» • انتظر النتيجة على الشاشة 🌟</span>
                </div>
              )}
              {isRevealed && submittedAnswer && (
                <div className={`px-4 py-2 text-center text-xs font-bold flex items-center justify-center gap-2 border-b ${
                  isCorrectAnswer === true
                    ? 'bg-emerald-950/90 border-emerald-500/30 text-emerald-300'
                    : isCorrectAnswer === false
                    ? 'bg-rose-950/90 border-rose-500/30 text-rose-300'
                    : 'bg-indigo-950/90 border-indigo-500/30 text-indigo-300'
                }`}>
                  <span>{isCorrectAnswer === true ? '🎉 إجابتك صحيحة!' : isCorrectAnswer === false ? '❌ حظاً أوفر في السؤال القادم' : '📝 إجابتك مسجلة'}</span>
                  <span className="opacity-80 font-mono">(إجابتك: {submittedAnswer} • النموذجية: {evalResult?.correctLabel || currentQ?.correctAnswer})</span>
                </div>
              )}

              {/* PDF Header Pill */}
              <div className="bg-slate-950 px-3 sm:px-4 py-2 sm:py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 truncate min-w-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                  <span className="text-emerald-400 font-bold shrink-0">{t('pdf_live_explaining_prefix', 'شرح مباشر 📖:')}</span>
                  <span className="text-slate-200 font-bold truncate">
                    {sessionState?.pdfTitle || t('pdf_default_title', 'ملف الشرح المباشر')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {/* Mode Toggle: Contain vs Width */}
                  <button
                    type="button"
                    onClick={() => setStudentPdfFitMode(prev => prev === 'contain' ? 'width' : 'contain')}
                    className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-[10px] border border-slate-700 cursor-pointer transition-all"
                    title={studentPdfFitMode === 'contain' ? t('pdf_fit_width_btn', '🔍 ملء العرض') : t('pdf_fit_contain_btn', '📐 احتواء كامل')}
                  >
                    {studentPdfFitMode === 'contain' ? t('pdf_fit_width_btn', '🔍 ملء العرض') : t('pdf_fit_contain_btn', '📐 احتواء كامل')}
                  </button>
                  {/* Zoom Controls */}
                  <button
                    type="button"
                    onClick={() => setStudentPdfZoom(z => Math.max(0.5, Math.round((z - 0.2) * 10) / 10))}
                    className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    title={t('pdf_zoom_out', 'تصغير')}
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[10px] font-mono font-bold text-slate-400 hidden sm:inline">{Math.round(studentPdfZoom * 100)}%</span>
                  <button
                    type="button"
                    onClick={() => setStudentPdfZoom(z => Math.min(3.0, Math.round((z + 0.2) * 10) / 10))}
                    className="p-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                    title={t('pdf_zoom_in', 'تكبير')}
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 font-mono text-[11px] font-bold border border-emerald-500/30">
                    {t('pdf_page_short', 'ص')} {sessionState?.pdfPage || 1}
                  </span>
                </div>
              </div>

              {/* PDF Canvas View */}
              <div className="w-full h-[65vh] sm:h-[72vh] md:h-[78vh] min-h-[350px] bg-slate-950/90 relative flex items-center justify-center overflow-auto">
                <NativePdfViewer
                  pdfUrl={sessionState?.pdfUrl || ''}
                  page={sessionState?.pdfPage || 1}
                  isTeacherControl={false}
                  readOnly={true}
                  realtimeLaser={sessionState?.pdfLaser || null}
                  realtimeAnnotations={sessionState?.pdfAnnotations || {}}
                  fitMode={studentPdfFitMode}
                  zoom={studentPdfZoom}
                />
              </div>

              {/* PDF Footer helper */}
              <div className="px-4 py-2 bg-slate-950/90 border-t border-slate-800/80 text-center text-[11px] text-slate-400">
                <span>{t('pdf_student_sync_footer', 'يتم تقليب الصفحات ومؤشر الليزر والشرح تلقائياً بالتزامن مع شاشة الأستاذ 👨‍🏫')}</span>
              </div>
            </motion.div>
          ) : (
            /* CASE C: Watching / Listening State (Video Playing on Projector) */
            <motion.div
              key="waiting"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-6 shadow-2xl relative overflow-hidden"
            >
              {/* Glowing decorative orb */}
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

              <div className="relative">
                <div className="w-24 h-24 rounded-full bg-gradient-to-tr from-indigo-600/30 to-amber-500/30 border border-indigo-500/30 mx-auto flex items-center justify-center shadow-lg relative">
                  <div className="absolute inset-0 rounded-full border border-indigo-400/40 animate-ping opacity-30" />
                  <Volume2 className="w-10 h-10 text-amber-400 animate-pulse" />
                </div>
              </div>

              <div className="space-y-2 relative">
                <span className="text-[11px] font-black uppercase tracking-wider text-amber-400 bg-amber-500/10 px-3 py-1 rounded-full border border-amber-500/20">
                  {sessionState?.mode === 'direct'
                    ? (sessionState?.status === 'playing' || sessionState?.status === 'direct_explanation' 
                        ? t('live_status_teacher_explaining', '🎙️ الأستاذ يشرح الآن') 
                        : t('live_status_waiting_direct', 'في انتظار بدء الشرح المباشر'))
                    : (sessionState?.status === 'playing' 
                        ? t('live_status_video_playing', '🔴 الفيديو يعمل على الشاشة الآن') 
                        : t('live_status_waiting_video', 'في انتظار بدء العرض'))}
                </span>
                <h3 className="text-lg sm:text-xl font-black text-slate-100">
                  {t('live_listen_focus_title', 'استمع وركز مع الأستاذ 👨‍🏫')}
                </h3>
                <p className="text-xs text-slate-400 max-w-sm mx-auto leading-relaxed font-semibold">
                  {sessionState?.mode === 'direct'
                    ? t('live_direct_instruction_desc', 'الأستاذ يلقي الشرح والملاحظات المباشرة. بمجرد أن يطرح الأستاذ سؤالاً تفاعلياً، ستظهر الخيارات هنا على جوالك فورياً لتجيب عنه مباشرة!')
                    : t('live_video_instruction_desc', 'الفيديو يُعرض أمامكم على الشاشة الكبيرة. عندما يصل الفيديو إلى سؤال تفاعلي، ستظهر الخيارات هنا على جوالك تلقائياً لتجيب عنها فوراً!')}
                </p>
              </div>

              {/* Status footer pill */}
              <div className="inline-flex flex-wrap items-center justify-center gap-2 px-4 py-2 bg-slate-950 border border-slate-800/80 rounded-2xl text-[11px] text-slate-400 font-mono font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{t('live_connected_ready', 'أنت متصل بالقاعة وجاهز للإجابة 👍')}</span>
                {isPinVerified && (
                  <span className="text-emerald-400 font-bold flex items-center gap-1 border-r border-slate-800 pr-2 mr-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{t('live_presence_confirmed', 'تم تأكيد الحضور')}</span>
                  </span>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Student Floating Interactive Action Bar (زر موحد واحد: محادثة مع الأستاذ) */}
      <div className="sticky bottom-0 z-30 p-3 bg-slate-900/95 backdrop-blur-md border-t border-slate-800">
        <div className={`mx-auto flex items-center justify-between gap-3 transition-all duration-300 ${isShowingPdf ? 'max-w-6xl' : 'max-w-xl'}`}>
          <div className="text-xs text-slate-400 font-bold flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>{t('live_footer_connected', 'متصل مباشر')}</span>
          </div>

          {/* Single Unified Action: محادثة مع الأستاذ */}
          <button
            type="button"
            onClick={() => {
              setShowChatHistoryModal(true);
              setHasUnreadReplies(false);
            }}
            className={`py-2.5 px-5 rounded-2xl font-black text-xs flex items-center gap-2 transition-all cursor-pointer shadow-lg active:scale-95 ${
              hasUnreadReplies
                ? 'bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 shadow-amber-500/30 animate-pulse'
                : 'bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-600 hover:from-indigo-500 hover:to-purple-500 text-white shadow-indigo-600/30'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            <span>{t('live_chat_with_teacher', 'محادثة مع الأستاذ 💬')}</span>
            {hasUnreadReplies && (
              <span className="px-1.5 py-0.2 rounded-full bg-slate-950 text-amber-300 text-[10px] font-mono font-bold animate-ping">
                {t('live_new_reply', 'رد جديد!')}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Unified Student Chat & Reactions Modal */}
      <LiveChatModal
        isOpen={showChatHistoryModal}
        onClose={() => setShowChatHistoryModal(false)}
        messages={sessionState?.messages || []}
        onReply={async () => {}}
        onDeleteMessage={async () => {}}
        onClearAll={async () => {}}
        showChatInRoom={Boolean(sessionState?.showChatInRoom)}
        onToggleShowInRoom={async () => {}}
        currentUserName={username}
        currentUserSheet={sheetNumber}
        isTeacher={false}
        onSendStudentMessage={async (type, text) => {
          await handleSendStudentReaction(type, text);
        }}
      />

      {/* Footer Info & Social Links (From header sheet cells E2 to H2) */}
      <footer className="p-3 text-center text-xs text-slate-500 font-sans border-t border-slate-900 bg-slate-950/80 space-y-2">
        {headerConfig?.socials && (
          headerConfig.socials.facebook || 
          headerConfig.socials.instagram || 
          headerConfig.socials.youtube || 
          headerConfig.socials.line
        ) ? (
          <div className="flex items-center justify-center gap-3 flex-wrap">
            {headerConfig.socials.facebook && (
              <a
                href={headerConfig.socials.facebook}
                target="_blank"
                rel="noopener noreferrer"
                className="w-8 h-8 rounded-full bg-blue-600/10 hover:bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center transition-all shadow-sm"
                title="Facebook"
              >
                <Facebook className="w-4 h-4" />
              </a>
            )}
            {headerConfig.socials.instagram && (
              <a
                href={headerConfig.socials.instagram}
                target="_blank"
                rel="noopener noreferrer"
                className="w-8 h-8 rounded-full bg-pink-600/10 hover:bg-pink-600/20 text-pink-400 border border-pink-500/30 flex items-center justify-center transition-all shadow-sm"
                title="Instagram"
              >
                <Instagram className="w-4 h-4" />
              </a>
            )}
            {headerConfig.socials.youtube && (
              <a
                href={headerConfig.socials.youtube}
                target="_blank"
                rel="noopener noreferrer"
                className="w-8 h-8 rounded-full bg-red-600/10 hover:bg-red-600/20 text-red-400 border border-red-500/30 flex items-center justify-center transition-all shadow-sm"
                title="YouTube"
              >
                <Youtube className="w-4 h-4" />
              </a>
            )}
            {headerConfig.socials.line && (
              <a
                href={headerConfig.socials.line}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 px-2.5 rounded-full bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 flex items-center justify-center gap-1 text-[11px] font-bold font-mono transition-all shadow-sm"
                title="LINE"
              >
                LINE
              </a>
            )}
          </div>
        ) : null}
      </footer>
    </div>
  );
}
