import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import QRCode from 'qrcode';
import { 
  Trophy, ShieldCheck, Lock, Unlock,
  Sun, Moon, Users, 
  Copy, ArrowLeft, Monitor,
  Radio, LayoutGrid, Film, Power, QrCode, Link as LinkIcon,
  X, CheckCircle2, Check,
  BookOpen, Video, Captions, MessageSquare, ExternalLink,
  LogOut, KeyRound, Eye, EyeOff, Loader2, User, Hash, AlertCircle,
  Facebook, Instagram, Youtube, Vote, Link2
} from 'lucide-react';
import { HeaderConfig, LiveLessonRow, LiveSessionState, AdminSheetUser, AdminAccessConfig, VotingConfigState, LiveExerciseConfigState } from './types';
import { 
  fetchHeaderConfig, 
  formatDriveImageUrl,
  getWebAppUrl, 
  isApiConfigured,
  fetchLiveQuestionsT,
  subscribeToLiveSession,
  startLiveProgram,
  endLiveProgram,
  toggleLiveAccessMode,
  replyToStudentMessage,
  deleteStudentMessage,
  clearAllStudentMessages,
  toggleShowChatInRoom,
  sendTeacherBroadcastMessage,
  verifyAdminCredentials,
  subscribeToAdminAccessConfig,
  matchAdminUserFromList,
  defaultAdminAccessConfig,
  fetchAdminUsersFromSheet,
  subscribeToVotingConfig,
  SPOKE2_DEFAULT_WEBHOOK_URL,
  fetchSettingsStudentsFromSheet,
  fetchSpokeRegistrantsApi,
  fetchSpokeScheduleApi,
  fetchSpokeTelegramUsersApi
} from './api';
import { showAppConfirm } from './components/AppDialog';
import AdminPanel from './components/AdminPanel';
import LiveTeacherRoom from './components/LiveTeacherRoom';
import LiveStudentView from './components/LiveStudentView';
import LiveDirectDisplayRoom from './components/LiveDirectDisplayRoom';
import LiveQuizArenaDisplay from './components/LiveQuizArenaDisplay';
import SmartHubDisplayRoom from './components/SmartHubDisplayRoom';
import StudentQuizView from './components/StudentQuizView';
import LanguageSelector from './components/LanguageSelector';
import StandaloneChatRoom from './components/StandaloneChatRoom';
import ScriptPrompterPanel from './components/ScriptPrompterPanel';
import QuizManagerPanel from './components/QuizManagerPanel';
import LiveClassManager from './components/LiveClassManager';
import LiveDirectManager from './components/LiveDirectManager';
import LiveCameraManager from './components/LiveCameraManager';
import LiveChatModal from './components/LiveChatModal';
import VotingManagerPanel from './components/VotingManagerPanel';
import GuestVoteView from './components/GuestVoteView';
import LiveExerciseManagerPanel from './components/LiveExerciseManagerPanel';
import LiveAttendanceTelegramPanel from './components/LiveAttendanceTelegramPanel';
import {
  defaultLiveAttendanceConfig,
  subscribeToLiveExerciseConfig,
  updateLiveAttendanceConfig,
} from './lib/firebaseLiveService';
import {
  DEFAULT_TELEGRAM_TEMPLATES,
  computePresentAndAbsentRoster,
  dispatchSpokeTelegramToRecipients,
  getProgramAndClassroomLabels,
  resolveExpectedAttendanceRoster,
} from './lib/attendanceTelegramUtils';
import { useLanguage } from './translations';

export default function App() {
  const { t, language } = useLanguage();
  const [webAppUrl, setWebAppUrl] = useState(getWebAppUrl());
  const [isConfigured, setIsConfigured] = useState(isApiConfigured());
  const [headerConfig, setHeaderConfig] = useState<HeaderConfig | null>(null);

  // Page Routing Mode:
  // 'public-home' (/) | 'control' (?live=control) | 'admin' (?Admin=controlroom2026) | 'live-teacher' | 'live-student' | 'live-direct-display' | 'quiz-arena' | 'student-quiz' | 'display' | 'chat' | 'script-prompter'
  type AppPageMode = 'public-home' | 'control' | 'admin' | 'live-teacher' | 'live-student' | 'live-direct-display' | 'quiz-arena' | 'student-quiz' | 'display' | 'chat' | 'script-prompter' | 'vote' | 'vote-teacher';

  const resolvePageModeFromSearch = (search: string): AppPageMode => {
    const params = new URLSearchParams(search);
    const p = (params.get('page') || '').trim();
    const mode = (params.get('mode') || '').trim();
    const live = (params.get('live') || '').trim().toLowerCase();
    const adminParam = (params.get('Admin') || params.get('admin') || '').trim();

    if (p === 'vote') return 'vote';
    if (p === 'vote-teacher') return 'vote-teacher';
    if (p === 'chat' || mode === 'chat') return 'chat';
    if (p === 'script-prompter' || p === 'prompter') return 'script-prompter';
    if (adminParam.toLowerCase() === 'controlroom2026' || p === 'admin') return 'admin';
    if (live === 'control') return 'control';
    if (p === 'display' || p === 'smart-display') return 'display';
    if (p === 'live-teacher') return 'live-teacher';
    if (p === 'live-student') return 'live-student';
    if (p === 'live-direct-display' || p === 'live-direct' || p === 'live-display') return 'live-direct-display';
    if (p === 'quiz-arena' || p === 'quiz-display') return 'quiz-arena';
    if (p === 'student-quiz') return 'student-quiz';
    return 'public-home';
  };

  const [pageMode, setPageMode] = useState<AppPageMode>(() => {
    if (typeof window !== 'undefined') {
      return resolvePageModeFromSearch(window.location.search);
    }
    return 'public-home';
  });

  // Separate Authentication States: Quick Control (?live=control) vs Central Admin (?Admin=controlroom2026) backed by Admin sheet + Firestore
  const [adminAccessConfig, setAdminAccessConfig] = useState<AdminAccessConfig>(defaultAdminAccessConfig);

  const [homeAuthUser, setHomeAuthUser] = useState<AdminSheetUser | null>(() => {
    try {
      const raw = localStorage.getItem('homeAuthUser');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const [homeInputName, setHomeInputName] = useState('');
  const [homeInputNumber, setHomeInputNumber] = useState('');
  const [homeShowNumber, setHomeShowNumber] = useState(false);
  const [homeAuthError, setHomeAuthError] = useState<string | null>(null);
  const [isVerifyingHome, setIsVerifyingHome] = useState(false);

  const [adminAuthUser, setAdminAuthUser] = useState<AdminSheetUser | null>(() => {
    try {
      const raw = localStorage.getItem('adminAuthUser');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  });
  const hasAdminRoleFromHome = Boolean(
    homeAuthUser && homeAuthUser.status !== 'لا' && homeAuthUser.allowAdmin === 'نعم'
  );
  const effectiveAdminUser = adminAuthUser || (hasAdminRoleFromHome ? homeAuthUser : null);
  const isAdminUnlocked = Boolean(effectiveAdminUser) || adminAccessConfig.requireAdminLogin === false;
  const canShowControlAdminButton = homeAuthUser
    ? hasAdminRoleFromHome
    : adminAccessConfig.requireHomeLogin === false || Boolean(adminAuthUser);
  const [adminInputName, setAdminInputName] = useState('');
  const [adminInputPassword, setAdminInputPassword] = useState('');
  const [adminShowNumber, setAdminShowNumber] = useState(false);
  const [isVerifyingAdmin, setIsVerifyingAdmin] = useState(false);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [showAdminPassModal, setShowAdminPassModal] = useState(false);
  const [adminPassError, setAdminPassError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);

  // Master Quick-Control Bar & Stackable Open Cards (ordered by opening)
  type QuickPanelId = 'screen' | 'start' | 'login' | 'video-questions' | 'live-direct' | 'quiz' | 'pdf' | 'camera' | 'translation' | 'voting' | 'exercises' | 'chat';
  const [openPanels, setOpenPanels] = useState<QuickPanelId[]>([]);
  const [votingConfig, setVotingConfig] = useState<VotingConfigState | null>(null);
  const [liveExerciseConfig, setLiveExerciseConfig] = useState<LiveExerciseConfigState | null>(null);
  const [programTelegramNotice, setProgramTelegramNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const telegramWarningBusyRef = useRef(false);

  // Unread student chat notifications (highlights Chat button & shows top alert banner)
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [chatTopNotice, setChatTopNotice] = useState<{
    visible: boolean;
    count: number;
    latestSender: string;
    latestText: string;
  }>({ visible: false, count: 0, latestSender: '', latestText: '' });
  const lastSeenStudentMsgCountRef = useRef(0);
  const openPanelsRef = useRef<QuickPanelId[]>([]);
  openPanelsRef.current = openPanels;

  const toggleQuickPanel = (id: QuickPanelId) => {
    setOpenPanels((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const closeQuickPanel = (id: QuickPanelId) => {
    setOpenPanels((prev) => prev.filter((item) => item !== id));
  };

  // Live Session Controls & QR Modal State
  const [liveSession, setLiveSession] = useState<LiveSessionState | null>(null);
  const liveSessionRef = useRef<LiveSessionState | null>(null);
  liveSessionRef.current = liveSession;
  const [isTogglingProgram, setIsTogglingProgram] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  // Live Classroom Lessons
  const [allLiveLessons, setAllLiveLessons] = useState<LiveLessonRow[]>([]);
  const [activeLiveLesson, setActiveLiveLesson] = useState<LiveLessonRow | null>(null);

  // Student credentials state (for lessons display)
  const [studentName, setStudentName] = useState(() => {
    return localStorage.getItem('liveStudentUsername') || localStorage.getItem('loggedInUsername') || '';
  });
  const [studentNumber, setStudentNumber] = useState(() => {
    return localStorage.getItem('liveStudentSheet') || localStorage.getItem('loggedInSheetNumber') || '';
  });
  const [isEditingStudent, setIsEditingStudent] = useState(false);

  // Dark Mode State
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('theme') === 'dark';
  });

  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [darkMode]);

  // Load Header Config + Subscribe to Live Session
  useEffect(() => {
    fetchHeaderConfig().then(cfg => {
      if (cfg) setHeaderConfig(cfg);
    }).catch(() => {});

    fetchLiveQuestionsT().then(data => {
      if (data && data.length > 0) setAllLiveLessons(data);
    }).catch(() => {});

    const unsub = subscribeToLiveSession((st) => {
      setLiveSession(st);
    });
    const unsubAdmin = subscribeToAdminAccessConfig((cfg) => {
      setAdminAccessConfig(cfg);
    });
    const unsubVoting = subscribeToVotingConfig((vCfg) => {
      setVotingConfig(vCfg);
    });
    const unsubLiveEx = subscribeToLiveExerciseConfig((exCfg) => {
      setLiveExerciseConfig(exCfg);
    });
    // Quietly sync ورقة أدمن from Google Sheet on load so Sheet edits apply immediately
    fetchAdminUsersFromSheet().catch(() => {});

    return () => {
      unsub();
      unsubAdmin();
      unsubVoting();
      unsubLiveEx();
    };
  }, [webAppUrl, isConfigured]);

  const showProgramNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setProgramTelegramNotice({ text, type });
    setTimeout(() => {
      setProgramTelegramNotice((curr) => (curr?.text === text ? null : curr));
    }, 6000);
  };

  // Helper to resolve current expected roster and send automated Telegram event (#1 start / #3 warning / #4 end)
  const triggerAutomatedRosterTelegram = async (params: {
    eventType: 'start' | 'warning' | 'end';
    stateSnapshot: LiveSessionState;
    pinOverride?: string;
    waveNumber?: number;
  }) => {
    const { eventType, stateSnapshot, pinOverride, waveNumber } = params;
    const attCfg = stateSnapshot.attendanceConfig || defaultLiveAttendanceConfig;
    const tg = attCfg.telegram;
    if (!tg?.enabled) return null;

    const webhook = attCfg.spokeWebhookUrl || SPOKE2_DEFAULT_WEBHOOK_URL;
    const [schedRes, regRes, tgRes, setRes] = await Promise.all([
      fetchSpokeScheduleApi(webhook),
      attCfg.rosterSource === 'spoke_registrants'
        ? fetchSpokeRegistrantsApi(webhook)
        : Promise.resolve({ success: true, registrants: [] }),
      fetchSpokeTelegramUsersApi(webhook),
      attCfg.rosterSource === 'settings'
        ? fetchSettingsStudentsFromSheet()
        : Promise.resolve({ success: true, students: [] }),
    ]);

    if (!tgRes.success) {
      return {
        attempted: 1,
        succeeded: 0,
        failed: 1,
        lastMessage: tgRes.error || 'تعذر قراءة قائمة تيليغرام_الطلاب من spoke-2',
      };
    }
    if (tgRes.users.length === 0) {
      return {
        attempted: 0,
        succeeded: 0,
        failed: 0,
        lastMessage: 'لا يوجد طلاب مربوطون في ورقة تيليغرام_الطلاب',
      };
    }

    const expected = resolveExpectedAttendanceRoster({
      rosterSource: attCfg.rosterSource,
      registrants: regRes.registrants || [],
      settingsStudents: setRes.students || [],
      telegramUsers: tgRes.users,
      schedule: schedRes.schedule,
      selectedProgramId: attCfg.programId,
      selectedClassroomId: attCfg.classroomId,
    });

    const { absentRoster } = computePresentAndAbsentRoster(
      expected,
      stateSnapshot.connectedStudents || []
    );

    const { programLabel, classroomLabel } = getProgramAndClassroomLabels(attCfg, schedRes.schedule);
    const activePin = pinOverride || stateSnapshot.sessionPin || '';
    const linkWithPin =
      typeof window !== 'undefined'
        ? `${window.location.origin}/?page=live-student${activePin ? `&pin=${encodeURIComponent(activePin)}` : ''}`
        : '';

    const recipients = eventType === 'start' ? expected : absentRoster;
    const template =
      eventType === 'start'
        ? tg.customStartTemplate || DEFAULT_TELEGRAM_TEMPLATES.start
        : eventType === 'warning'
          ? tg.customWarningTemplate || DEFAULT_TELEGRAM_TEMPLATES.warning
          : tg.customEndAbsentTemplate || DEFAULT_TELEGRAM_TEMPLATES.endAbsent;

    if (recipients.length === 0) {
      return { attempted: 0, succeeded: 0, failed: 0 };
    }

    return dispatchSpokeTelegramToRecipients({
      webhookUrl: webhook,
      recipients,
      template,
      vars: {
        program: programLabel,
        classroom: classroomLabel,
        link: linkWithPin,
        pin: activePin || '---',
        wave: waveNumber || 1,
        maxWaves: tg.absenceMaxWarnings || 2,
      },
    });
  };

  // Automatic Absence Warning Timer (#3) while program is running
  useEffect(() => {
    if (!liveSession?.isProgramActive) return;
    const attCfgInitial = liveSession.attendanceConfig || defaultLiveAttendanceConfig;
    const tgInitial = attCfgInitial.telegram;
    if (!tgInitial?.enabled || !tgInitial?.absenceWarningEnabled) return;

    const intervalMs = Math.max(1, tgInitial.absenceIntervalMinutes || 10) * 60_000;
    const maxWaves = Math.max(1, tgInitial.absenceMaxWarnings || 2);

    const checkAndDispatchWarning = async () => {
      if (telegramWarningBusyRef.current) return;
      const snapshot = liveSessionRef.current;
      if (!snapshot?.isProgramActive) return;
      const attCfg = snapshot.attendanceConfig || defaultLiveAttendanceConfig;
      const tg = attCfg.telegram;
      if (!tg?.enabled || !tg?.absenceWarningEnabled) return;

      const tracker = attCfg.warningTracker;
      const activeSessionId = snapshot.sessionId || '';
      const isSameSession = tracker?.sessionId === activeSessionId;
      const wavesSent = isSameSession ? tracker?.wavesSent || 0 : 0;
      if (wavesSent >= maxWaves) return;

      const baselineTs =
        isSameSession && tracker?.lastWaveAt
          ? tracker.lastWaveAt
          : snapshot.streamState?.startedAt || snapshot.questionTriggeredAt || Date.now();

      if (Date.now() - baselineTs < intervalMs) return;

      telegramWarningBusyRef.current = true;
      try {
        const nextWave = wavesSent + 1;
        const res = await triggerAutomatedRosterTelegram({
          eventType: 'warning',
          stateSnapshot: snapshot,
          waveNumber: nextWave,
        });
        if (res && res.attempted > 0) {
          if (res.succeeded > 0) {
            await updateLiveAttendanceConfig({
              warningTracker: {
                sessionId: activeSessionId,
                wavesSent: nextWave,
                lastWaveAt: Date.now(),
                perStudentCounts: tracker?.perStudentCounts || {},
              },
            });
            showProgramNotice(
              res.failed > 0
                ? `تحذير غياب تلقائي (${nextWave}/${maxWaves}): أُرسل إلى ${res.succeeded} من ${res.attempted} (فشل ${res.failed}: ${res.lastMessage || ''})`
                : `تحذير غياب تلقائي (${nextWave}/${maxWaves}): تم إرسال تنبيه تيليغرام إلى ${res.succeeded} طالب غائب.`,
              res.failed > 0 ? 'error' : 'success'
            );
          } else {
            showProgramNotice(
              `فشل تحذير الغياب التلقائي (0 من ${res.attempted}): ${res.lastMessage || 'تأكد من تفعيل البوت وبدء الطالب محادثة /start'}`,
              'error'
            );
          }
        }
      } catch (warnErr) {
        console.warn('Auto Telegram warning timer error:', warnErr);
      } finally {
        telegramWarningBusyRef.current = false;
      }
    };

    const timerId = setInterval(checkAndDispatchWarning, 20_000);
    return () => clearInterval(timerId);
  }, [
    liveSession?.isProgramActive,
    liveSession?.sessionId,
    liveSession?.attendanceConfig?.telegram?.enabled,
    liveSession?.attendanceConfig?.telegram?.absenceWarningEnabled,
    liveSession?.attendanceConfig?.telegram?.absenceIntervalMinutes,
    liveSession?.attendanceConfig?.telegram?.absenceMaxWarnings,
  ]);

  // Auto-revalidate cached Home/Admin sessions when ورقة أدمن user list updates
  useEffect(() => {
    if (!adminAccessConfig.users || adminAccessConfig.users.length === 0) return;

    if (homeAuthUser) {
      const checkHome = matchAdminUserFromList(
        adminAccessConfig.users,
        homeAuthUser.name,
        homeAuthUser.number,
        'home'
      );
      if (!checkHome.success) {
        setHomeAuthUser(null);
        localStorage.removeItem('homeAuthUser');
        if (!adminAuthUser) setIsAdminPanelOpen(false);
      } else if (
        checkHome.user &&
        (checkHome.user.allowAdmin !== homeAuthUser.allowAdmin ||
          checkHome.user.status !== homeAuthUser.status ||
          checkHome.user.allowHome !== homeAuthUser.allowHome)
      ) {
        setHomeAuthUser(checkHome.user);
        localStorage.setItem('homeAuthUser', JSON.stringify(checkHome.user));
        if (checkHome.user.allowAdmin !== 'نعم' && !adminAuthUser) {
          setIsAdminPanelOpen(false);
        }
      }
    }

    if (adminAuthUser) {
      const checkAdmin = matchAdminUserFromList(
        adminAccessConfig.users,
        adminAuthUser.name,
        adminAuthUser.number,
        'admin'
      );
      if (!checkAdmin.success) {
        setAdminAuthUser(null);
        localStorage.removeItem('adminAuthUser');
        setIsAdminPanelOpen(false);
      }
    }
  }, [adminAccessConfig.users]);

  // Sync Admin panel state when routed directly via ?Admin=controlroom2026
  useEffect(() => {
    if (pageMode === 'admin') {
      setShowAdminPassModal(false);
      setIsAdminPanelOpen(isAdminUnlocked);
    }
  }, [pageMode, isAdminUnlocked]);

  // Track incoming student chat messages -> highlight Chat button + show top notification banner
  useEffect(() => {
    const msgs = liveSession?.messages || [];
    const studentMsgs = msgs.filter(
      (m) => !m.senderName?.includes('الأستاذ') && !m.id?.startsWith('teach_')
    );
    const isChatOpen = openPanels.includes('chat');

    if (studentMsgs.length < lastSeenStudentMsgCountRef.current) {
      lastSeenStudentMsgCountRef.current = studentMsgs.length;
      if (studentMsgs.length === 0) {
        setUnreadChatCount(0);
        setChatTopNotice((prev) => ({ ...prev, visible: false, count: 0 }));
      }
      return;
    }

    if (isChatOpen) {
      lastSeenStudentMsgCountRef.current = studentMsgs.length;
      setUnreadChatCount(0);
      setChatTopNotice((prev) => (prev.visible ? { ...prev, visible: false, count: 0 } : prev));
      return;
    }

    if (studentMsgs.length > lastSeenStudentMsgCountRef.current) {
      const addedCount = studentMsgs.length - lastSeenStudentMsgCountRef.current;
      const latest = studentMsgs[studentMsgs.length - 1];
      lastSeenStudentMsgCountRef.current = studentMsgs.length;

      setUnreadChatCount((prev) => prev + addedCount);
      setChatTopNotice((prev) => ({
        visible: true,
        count: prev.visible ? prev.count + addedCount : addedCount,
        latestSender: latest?.senderName || 'طالب',
        latestText: latest?.text || 'أرسل رسالة أو تفاعلاً جديداً',
      }));
    }
  }, [liveSession?.messages, openPanels]);

  // Generate QR code when modal opens OR when live PIN changes
  const effectivePin = liveSession?.sessionPin ? liveSession.sessionPin.trim() : '';
  const studentJoinUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?page=live-student${effectivePin ? `&pin=${encodeURIComponent(effectivePin)}` : ''}`
      : '';
  const chatStandaloneUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?mode=chat`
      : '?mode=chat';

  useEffect(() => {
    if (!studentJoinUrl) return;
    QRCode.toDataURL(studentJoinUrl, { width: 240, margin: 1 })
      .then((url) => setQrDataUrl(url))
      .catch(() => {});
  }, [showQrModal, studentJoinUrl]);

  const handleToggleProgramHome = async () => {
    const running = Boolean(liveSession?.isProgramActive);
    if (running) {
      const ok = await showAppConfirm(
        'هل تريد إنهاء البرنامج المباشر وتصفير التمارين وإغلاق دخول الطلاب؟',
        'إنهاء البرنامج',
        'warning',
        'نعم، إنهاء'
      );
      if (!ok) return;
    }
    setIsTogglingProgram(true);
    try {
      if (running) {
        // Trigger Telegram #4 (Absent summary notice) before clearing live session
        if (
          liveSession &&
          liveSession.attendanceConfig?.telegram?.enabled &&
          liveSession.attendanceConfig?.telegram?.sendAbsentSummaryOnEnd
        ) {
          try {
            const tgEndRes = await triggerAutomatedRosterTelegram({
              eventType: 'end',
              stateSnapshot: liveSession,
            });
            if (tgEndRes && tgEndRes.attempted > 0) {
              if (tgEndRes.succeeded === 0) {
                showProgramNotice(
                  `فشل إرسال إشعار الغياب (0 من ${tgEndRes.attempted}): ${tgEndRes.lastMessage || 'تأكد من تفعيل البوت وبدء الطالب محادثة /start'}`,
                  'error'
                );
              } else if (tgEndRes.failed > 0) {
                showProgramNotice(
                  `تم إنهاء البرنامج وإرسال إشعار الغياب إلى ${tgEndRes.succeeded} من ${tgEndRes.attempted} (فشل ${tgEndRes.failed}: ${tgEndRes.lastMessage || ''})`,
                  'error'
                );
              } else {
                showProgramNotice(
                  `تم إنهاء البرنامج وإرسال إشعار الغياب إلى ${tgEndRes.succeeded} طالب في تيليغرام.`
                );
              }
            }
          } catch (tgErr) {
            console.warn('Telegram end absence summary error:', tgErr);
          }
        }
        await endLiveProgram();
      } else {
        const res = await startLiveProgram();
        if (
          res.success &&
          res.state &&
          res.state.attendanceConfig?.telegram?.enabled &&
          res.state.attendanceConfig?.telegram?.sendOnProgramStart
        ) {
          triggerAutomatedRosterTelegram({
            eventType: 'start',
            stateSnapshot: res.state,
            pinOverride: res.pin,
          })
            .then((tgStartRes) => {
              if (!tgStartRes) return;
              if (tgStartRes.attempted === 0 && tgStartRes.lastMessage) {
                showProgramNotice(tgStartRes.lastMessage, 'error');
              } else if (tgStartRes.attempted > 0 && tgStartRes.succeeded === 0) {
                showProgramNotice(
                  `فشل إرسال دعوة البث عبر تيليغرام (0 من ${tgStartRes.attempted}): ${tgStartRes.lastMessage || 'تأكد من تفعيل البوت'}`,
                  'error'
                );
              } else if (tgStartRes.attempted > 0 && tgStartRes.failed > 0) {
                showProgramNotice(
                  `تم بدء البرنامج وإرسال الدعوة إلى ${tgStartRes.succeeded} من ${tgStartRes.attempted} (فشل ${tgStartRes.failed}: ${tgStartRes.lastMessage || ''})`,
                  'error'
                );
              } else if (tgStartRes.attempted > 0) {
                showProgramNotice(
                  `تم بدء البرنامج وإرسال دعوة البث لـ ${tgStartRes.succeeded} طالب عبر تيليغرام ✅`
                );
              }
            })
            .catch(() => {});
        }
      }
    } catch (err) {
      console.warn('Program toggle failed:', err);
    } finally {
      setIsTogglingProgram(false);
    }
  };

  // URL sync & history navigation
  const navigateToPage = (mode: 'public-home' | 'control' | 'admin' | 'live-teacher' | 'live-student' | 'live-direct-display' | 'quiz-arena' | 'student-quiz' | 'display' | 'script-prompter' | 'vote' | 'vote-teacher') => {
    setPageMode(mode);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('page');
      url.searchParams.delete('mode');
      url.searchParams.delete('live');
      url.searchParams.delete('Admin');
      url.searchParams.delete('admin');

      if (mode === 'admin') {
        url.searchParams.set('Admin', 'controlroom2026');
      } else if (mode === 'control') {
        url.searchParams.set('live', 'control');
      } else if (mode !== 'public-home') {
        url.searchParams.set('page', mode);
      }
      window.history.pushState({}, '', url.toString());
    }
  };

  useEffect(() => {
    const handlePopState = () => {
      setPageMode(resolvePageModeFromSearch(window.location.search));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const handleHomeLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setHomeAuthError(null);
    if (!homeInputName.trim() || !homeInputNumber.trim()) {
      setHomeAuthError('يرجى إدخال الاسم والرقم للدخول.');
      return;
    }
    setIsVerifyingHome(true);
    try {
      const res = await verifyAdminCredentials(homeInputName, homeInputNumber, 'home');
      if (res.success && res.user) {
        setHomeAuthUser(res.user);
        localStorage.setItem('homeAuthUser', JSON.stringify(res.user));
        if (res.user.allowAdmin !== 'نعم') {
          setAdminAuthUser(null);
          localStorage.removeItem('adminAuthUser');
          setIsAdminPanelOpen(false);
        }
        setHomeInputName('');
        setHomeInputNumber('');
      } else {
        setHomeAuthError(res.message || 'الاسم أو الرقم غير صحيح!');
      }
    } catch (err: any) {
      setHomeAuthError(err?.message || 'تعذر التحقق من بيانات الدخول');
    } finally {
      setIsVerifyingHome(false);
    }
  };

  const handleHomeLogout = () => {
    setHomeAuthUser(null);
    localStorage.removeItem('homeAuthUser');
    setHomeInputName('');
    setHomeInputNumber('');
    setHomeAuthError(null);
    setOpenPanels([]);
    setIsAdminPanelOpen(false);
  };

  const handleAdminUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPassError(null);
    if (!adminInputName.trim() || !adminInputPassword.trim()) {
      setAdminPassError('يرجى إدخال الاسم والرقم الخاص بلوحة التحكم.');
      return;
    }
    setIsVerifyingAdmin(true);
    try {
      const res = await verifyAdminCredentials(adminInputName, adminInputPassword, 'admin');
      if (res.success && res.user) {
        setAdminAuthUser(res.user);
        localStorage.setItem('adminAuthUser', JSON.stringify(res.user));
        setAdminInputName('');
        setAdminInputPassword('');
        setShowAdminPassModal(false);
        setIsAdminPanelOpen(true);
      } else {
        setAdminPassError(res.message || 'الاسم أو الرقم غير مصرح له بلوحة التحكم المركزية.');
      }
    } catch (err: any) {
      setAdminPassError(err?.message || 'تعذر التحقق من صلاحية لوحة التحكم');
    } finally {
      setIsVerifyingAdmin(false);
    }
  };

  const handleAdminLock = () => {
    setAdminAuthUser(null);
    localStorage.removeItem('adminAuthUser');
    setAdminInputName('');
    setAdminInputPassword('');
    setIsAdminPanelOpen(false);
  };

  const handleSaveStudentProfile = (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentName.trim()) return;
    localStorage.setItem('liveStudentUsername', studentName.trim());
    localStorage.setItem('loggedInUsername', studentName.trim());
    localStorage.setItem('liveStudentSheet', studentNumber.trim());
    localStorage.setItem('loggedInSheetNumber', studentNumber.trim());
    setIsEditingStudent(false);
  };

  const copyLink = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedLink(id);
    setTimeout(() => setCopiedLink(null), 2500);
  };

  // Route: Public Guest Voting (?page=vote) - Zero registration
  if (pageMode === 'vote') {
    return <GuestVoteView />;
  }

  // Route: Teacher Dedicated Voting Results Page (?page=vote-teacher)
  if (pageMode === 'vote-teacher') {
    return (
      <VotingManagerPanel
        mode="teacher-monitor"
        connectedStudents={liveSession?.connectedStudents || []}
        onBack={() => navigateToPage('control')}
      />
    );
  }

  // Route: Standalone Teacher Chat Window
  if (pageMode === 'chat') {
    return (
      <StandaloneChatRoom
        onBack={() => navigateToPage('control')}
      />
    );
  }

  // Route: Standalone Script Prompter & Subtitle Control Window
  if (pageMode === 'script-prompter') {
    return (
      <ScriptPrompterPanel
        isStandalone={true}
        onBack={() => navigateToPage('control')}
      />
    );
  }

  // Route: Live Classroom Teacher Theater
  if (pageMode === 'live-teacher') {
    return (
      <LiveTeacherRoom
        initialLesson={activeLiveLesson || undefined}
        allLessons={allLiveLessons}
        onBack={() => navigateToPage('control')}
      />
    );
  }

  // Route: Live Student Interactive Device
  if (pageMode === 'live-student') {
    return (
      <LiveStudentView
        onBackToMain={() => navigateToPage('public-home')}
      />
    );
  }

  // Route: Live Direct Display Room
  if (pageMode === 'live-direct-display') {
    return (
      <div className="relative min-h-screen bg-slate-950">
        <button
          onClick={() => navigateToPage('control')}
          className="fixed top-3 right-3 z-50 px-3 py-1.5 rounded-xl bg-slate-800/90 text-slate-300 hover:text-white border border-slate-700 text-xs flex items-center gap-1.5 backdrop-blur-md cursor-pointer transition shadow-lg"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          العودة للتحكم السريع
        </button>
        <LiveDirectDisplayRoom />
      </div>
    );
  }

  // Route: Unified Smart Hub Display (الشاشة الرابعة الجامعة للبروجكتر مع التحويل التلقائي والتبديل السريع)
  if (pageMode === 'display') {
    return (
      <SmartHubDisplayRoom
        initialMode="auto"
        onBackToMain={() => navigateToPage('control')}
      />
    );
  }

  // Route: Quiz Arena Big Screen Display (ساحة تحدي كويز ومنصة التتويج المستقلة)
  if (pageMode === 'quiz-arena') {
    return (
      <SmartHubDisplayRoom
        initialMode="quiz"
        onBackToMain={() => navigateToPage('control')}
      />
    );
  }

  // Route: Student Quiz Fast Mobile View
  if (pageMode === 'student-quiz') {
    return (
      <LiveStudentView
        onBackToMain={() => navigateToPage('public-home')}
        headerConfig={headerConfig}
      />
    );
  }

  // Route: Dedicated Central Admin Panel (?Admin=controlroom2026)
  if (pageMode === 'admin') {
    if (!isAdminUnlocked) {
      return (
        <div className="min-h-screen bg-gradient-to-br from-[#faf7f2] via-[#f5efe5] to-[#ebf3ed] dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 text-slate-800 dark:text-slate-100 flex flex-col justify-center items-center p-4 font-sans" dir="rtl">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-amber-200/70 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-right space-y-5"
          >
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center mx-auto">
                <ShieldCheck className="w-7 h-7" />
              </div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white">
                تسجيل الدخول — لوحة التحكم المركزية
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                أدخل الاسم والرقم المصرح بهما لفتح لوحة التحكم المركزية والإعدادات.
              </p>
            </div>

            <form onSubmit={handleAdminUnlock} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  الاسم:
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    autoFocus
                    autoComplete="off"
                    value={adminInputName}
                    onChange={(e) => setAdminInputName(e.target.value)}
                    placeholder="أدخل الاسم"
                    className="w-full pr-10 pl-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                  />
                  <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  الرقم:
                </label>
                <div className="relative">
                  <input
                    type={adminShowNumber ? 'text' : 'password'}
                    required
                    autoComplete="off"
                    value={adminInputPassword}
                    onChange={(e) => setAdminInputPassword(e.target.value)}
                    placeholder="أدخل الرقم"
                    className="w-full pr-10 pl-10 py-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center font-mono text-base font-bold tracking-widest text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                  />
                  <Hash className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                  <button
                    type="button"
                    onClick={() => setAdminShowNumber((v) => !v)}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {adminShowNumber ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {adminPassError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{adminPassError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isVerifyingAdmin}
                className="w-full py-3.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition cursor-pointer disabled:opacity-60"
              >
                {isVerifyingAdmin ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري التحقق...</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>دخول لوحة التحكم</span>
                  </>
                )}
              </button>
            </form>
          </motion.div>
        </div>
      );
    }

    return (
      <div className="min-h-screen bg-slate-950" dir="rtl">
        <AdminPanel
          adminUserName={adminAuthUser?.name}
          onLockAdmin={adminAuthUser ? handleAdminLock : undefined}
          onClose={() => navigateToPage('control')}
          onStartTeacherTheater={(lesson) => {
            setActiveLiveLesson(lesson);
            navigateToPage('live-teacher');
          }}
          onOpenLiveDirectDisplay={() => {
            navigateToPage('live-direct-display');
          }}
          onOpenQuizArenaDisplay={() => {
            navigateToPage('quiz-arena');
          }}
          onOpenSmartDisplay={() => {
            navigateToPage('display');
          }}
        />
      </div>
    );
  }

  // Route: Clean Public Home Showcase (/)
  // - Classic Top Bar from `header` sheet: Logo (C2) + Title (B2) + Subtitle (B3) — NO connected action/nav buttons
  // - Flexible Main Content from `header` sheet rows B5:B12 (Text) & C5:C12 (Image, Google Drive supported) — Image ABOVE text without border/shadow
  // - Bottom Social Channels Bar from E2:H2 (Facebook, Instagram, YouTube, LINE)
  if (pageMode === 'public-home') {
    const topLogoUrl = formatDriveImageUrl(headerConfig?.logoUrl || '');
    const topTitle = headerConfig?.title || '';
    const topSubtitle = headerConfig?.subtitle || '';
    const homeSections = (headerConfig?.homeSections || []).filter(
      (sec) => Boolean((sec.text && sec.text.trim()) || (sec.imageUrl && sec.imageUrl.trim()))
    );
    const socials = headerConfig?.socials;
    const hasSocials = Boolean(socials && (socials.facebook || socials.instagram || socials.youtube || socials.line));

    return (
      <div
        className="min-h-screen bg-gradient-to-br from-[#faf7f2] via-[#f5efe5] to-[#ebf3ed] dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 text-slate-800 dark:text-slate-100 flex flex-col justify-between font-sans transition-colors duration-300 selection:bg-amber-500/20"
        dir="rtl"
      >
        {/* Classic Top Header Bar (Header Sheet: C2 logo, B2 title, B3 subtitle) — No Action/Nav Buttons */}
        {(topLogoUrl || topTitle || topSubtitle) && (
          <header className="bg-[#fefdfa]/90 dark:bg-slate-900/90 border-b border-amber-100/60 dark:border-slate-800 sticky top-0 z-30 backdrop-blur-md px-4 py-3.5 shadow-sm">
            <div className="max-w-5xl mx-auto flex items-center gap-3.5">
              {topLogoUrl ? (
                <img
                  src={topLogoUrl}
                  alt={topTitle || 'الشعار'}
                  className="w-11 h-11 rounded-2xl object-cover shadow-md border border-amber-200/60 dark:border-slate-700 bg-white dark:bg-slate-800 shrink-0"
                  onError={(e) => { (e.currentTarget as HTMLElement).style.display = 'none'; }}
                />
              ) : null}
              {(topTitle || topSubtitle) ? (
                <div className="min-w-0">
                  {topTitle && (
                    <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-slate-50 tracking-tight truncate">
                      {topTitle}
                    </h1>
                  )}
                  {topSubtitle && (
                    <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
                      {topSubtitle}
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          </header>
        )}

        {/* Flexible Main Content (Header Sheet Rows B5:B12 Text & C5:C12 Image — Image Above Text, No Border, No Shadow) */}
        <main className="flex-1 flex flex-col items-center justify-center px-4 py-10 sm:py-14">
          {homeSections.length > 0 && (
            <div className="w-full max-w-3xl mx-auto space-y-10">
              {homeSections.map((sec, idx) => {
                const sectionImgUrl = formatDriveImageUrl(sec.imageUrl || '');
                const sectionText = sec.text?.trim() || '';
                if (!sectionImgUrl && !sectionText) return null;

                return (
                  <motion.section
                    key={sec.row ?? idx}
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: idx * 0.05 }}
                    className="flex flex-col items-center text-center gap-4"
                  >
                    {sectionImgUrl && (
                      <img
                        src={sectionImgUrl}
                        alt={sectionText || `عرض ${idx + 1}`}
                        className="max-w-full max-h-[460px] object-contain border-0 shadow-none"
                        onError={(e) => { (e.currentTarget as HTMLElement).style.display = 'none'; }}
                      />
                    )}
                    {sectionText && (
                      <p className="text-base sm:text-lg text-slate-800 dark:text-slate-100 leading-loose font-bold whitespace-pre-line max-w-2xl">
                        {sectionText}
                      </p>
                    )}
                  </motion.section>
                );
              })}
            </div>
          )}
        </main>

        {/* Bottom Social Channels Bar ONLY (Header Sheet Cols E2:H2) */}
        <footer className="py-5 px-4 border-t border-amber-200/50 dark:border-slate-800/80 bg-[#fefdfa]/80 dark:bg-slate-950/80 backdrop-blur-md">
          {hasSocials && (
            <div className="max-w-4xl mx-auto flex items-center justify-center gap-3.5 flex-wrap">
              {socials?.facebook && (
                <a
                  href={socials.facebook}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Facebook"
                  title="Facebook"
                  className="w-11 h-11 rounded-2xl bg-blue-600/10 hover:bg-blue-600/20 text-blue-600 dark:text-blue-400 border border-blue-500/25 flex items-center justify-center transition-all shadow-sm hover:-translate-y-0.5"
                >
                  <Facebook className="w-5 h-5" />
                </a>
              )}
              {socials?.instagram && (
                <a
                  href={socials.instagram}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Instagram"
                  title="Instagram"
                  className="w-11 h-11 rounded-2xl bg-pink-600/10 hover:bg-pink-600/20 text-pink-600 dark:text-pink-400 border border-pink-500/25 flex items-center justify-center transition-all shadow-sm hover:-translate-y-0.5"
                >
                  <Instagram className="w-5 h-5" />
                </a>
              )}
              {socials?.youtube && (
                <a
                  href={socials.youtube}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="YouTube"
                  title="YouTube"
                  className="w-11 h-11 rounded-2xl bg-red-600/10 hover:bg-red-600/20 text-red-600 dark:text-red-400 border border-red-500/25 flex items-center justify-center transition-all shadow-sm hover:-translate-y-0.5"
                >
                  <Youtube className="w-5 h-5" />
                </a>
              )}
              {socials?.line && (
                <a
                  href={socials.line}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="LINE"
                  title="LINE"
                  className="h-11 px-4 rounded-2xl bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 flex items-center justify-center text-xs font-black font-mono transition-all shadow-sm hover:-translate-y-0.5"
                >
                  LINE
                </a>
              )}
            </div>
          )}
        </footer>
      </div>
    );
  }

  return (
    <div className="bg-gradient-to-br from-[#faf7f2] via-[#f5efe5] to-[#ebf3ed] dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 text-slate-800 dark:text-slate-100 min-h-screen flex flex-col font-sans transition-colors duration-300 selection:bg-amber-500/20" dir="rtl">
      
      {/* ----------------- TOP NAVBAR ----------------- */}
      <header className="bg-[#fefdfa]/90 dark:bg-slate-900/90 border-b border-amber-100/60 dark:border-slate-800 sticky top-0 z-40 backdrop-blur-md px-4 py-3 shadow-sm transition-colors duration-300">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          
          {/* Logo & Branding - Strictly based on header sheet (no hardcoded fallbacks) */}
          <div className="flex items-center gap-3">
            {headerConfig?.logoUrl ? (
              <img
                src={headerConfig.logoUrl}
                alt="Logo"
                className="w-10 h-10 rounded-2xl object-cover shadow-md border border-amber-200/60 dark:border-slate-700 bg-white dark:bg-slate-800"
                onError={(e) => { (e.currentTarget as HTMLElement).style.display = 'none'; }}
              />
            ) : null}
            {(headerConfig?.title || headerConfig?.subtitle) ? (
              <div>
                {headerConfig.title && (
                  <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-slate-50 tracking-tight">
                    {headerConfig.title}
                  </h1>
                )}
                {headerConfig.subtitle && (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                    {headerConfig.subtitle}
                  </p>
                )}
              </div>
            ) : null}
          </div>

          {/* Quick Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Signed-in Home User Badge & Logout */}
            {homeAuthUser && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs font-bold">
                <User className="w-3.5 h-3.5 shrink-0" />
                <span className="max-w-[120px] truncate">{homeAuthUser.name}</span>
                {adminAccessConfig.requireHomeLogin !== false && (
                  <button
                    type="button"
                    onClick={handleHomeLogout}
                    title="تسجيل الخروج من الصفحة الرئيسية"
                    className="p-1 rounded-lg hover:bg-rose-500/20 text-slate-400 hover:text-rose-500 transition cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Admin Access Button — shown ONLY when signed-in user has allowAdmin='نعم' */}
            {canShowControlAdminButton && (
              isAdminUnlocked ? (
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setIsAdminPanelOpen(true)}
                    className="px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 shadow-md shadow-amber-500/10 transition cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4 text-slate-950" />
                    <span>لوحة التحكم المركزية والإعدادات</span>
                  </button>
                  {adminAuthUser && adminAccessConfig.requireAdminLogin !== false && (
                    <button
                      type="button"
                      onClick={handleAdminLock}
                      title="قفل لوحة التحكم المركزية"
                      className="p-1.5 rounded-xl bg-slate-200/80 hover:bg-rose-500/20 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-rose-500 transition cursor-pointer"
                    >
                      <Lock className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ) : (
                <button
                  onClick={() => setShowAdminPassModal(true)}
                  className="px-3 py-1.5 rounded-xl bg-slate-200/80 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-500" />
                  <span>دخول لوحة التحكم</span>
                </button>
              )
            )}

            {/* Dark Mode Toggle */}
            <button
              onClick={() => setDarkMode(!darkMode)}
              className="p-2 rounded-xl bg-slate-200/80 hover:bg-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
              title={darkMode ? 'الوضع الفاتح' : 'الوضع الليلي'}
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
            </button>
          </div>

        </div>
      </header>

      {/* ----------------- QUICK CONTROL LOGIN GATE (?live=control) OR CONTENT ----------------- */}
      {adminAccessConfig.requireHomeLogin !== false && !homeAuthUser ? (
        <main className="flex-grow flex items-center justify-center px-4 py-10">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-amber-200/70 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-right space-y-5"
          >
            <div className="text-center space-y-2">
              {headerConfig?.loginLogoUrl || headerConfig?.logoUrl ? (
                <img
                  src={headerConfig.loginLogoUrl || headerConfig.logoUrl}
                  alt="Logo"
                  className="w-16 h-16 rounded-2xl object-cover mx-auto shadow-md border border-amber-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              ) : (
                <div className="w-14 h-14 rounded-2xl bg-amber-500/15 text-amber-500 flex items-center justify-center mx-auto">
                  <KeyRound className="w-7 h-7" />
                </div>
              )}
              <h2 className="text-xl font-black text-slate-900 dark:text-white">
                تسجيل الدخول — التحكم السريع
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                أدخل الاسم والرقم المصرح بهما لفتح أدوات العرض والتحكم السريع بالحصص.
              </p>
            </div>

            <form onSubmit={handleHomeLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  الاسم:
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    autoFocus
                    autoComplete="off"
                    value={homeInputName}
                    onChange={(e) => setHomeInputName(e.target.value)}
                    placeholder="أدخل الاسم"
                    className="w-full pr-10 pl-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                  />
                  <User className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  الرقم:
                </label>
                <div className="relative">
                  <input
                    type={homeShowNumber ? 'text' : 'password'}
                    required
                    autoComplete="off"
                    value={homeInputNumber}
                    onChange={(e) => setHomeInputNumber(e.target.value)}
                    placeholder="أدخل الرقم"
                    className="w-full pr-10 pl-10 py-3 rounded-2xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center font-mono text-base font-bold tracking-widest text-slate-900 dark:text-white focus:outline-none focus:border-amber-500"
                  />
                  <Hash className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
                  <button
                    type="button"
                    onClick={() => setHomeShowNumber((v) => !v)}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {homeShowNumber ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {homeAuthError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-600 dark:text-rose-400 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{homeAuthError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isVerifyingHome}
                className="w-full py-3.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition cursor-pointer disabled:opacity-60"
              >
                {isVerifyingHome ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري التحقق...</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4" />
                    <span>دخول التحكم السريع</span>
                  </>
                )}
              </button>
            </form>
          </motion.div>
        </main>
      ) : (
      <main className="flex-grow max-w-5xl mx-auto w-full px-4 py-6 sm:py-8 space-y-4">
        {(() => {
          const connectedList = liveSession?.connectedStudents || [];
          const answersMap = liveSession?.answersForCurrentQuestion || {};
          const answerEntries = Object.values(answersMap);
          const answeredNames = new Set(
            answerEntries.map((sub) => String(sub.username || '').trim().toLowerCase()).filter(Boolean)
          );
          const unansweredList = connectedList.filter(
            (s) => !answeredNames.has(String(s.username || '').trim().toLowerCase())
          );
          const isProgramRunning = Boolean(liveSession?.isProgramActive);
          const currentPin = effectivePin;
          const isQuizLiveActive = Boolean(
            liveSession?.quizState?.isActive &&
            (liveSession?.quizState?.quizStatus === 'in_progress' || liveSession?.quizState?.quizStatus === 'waiting')
          );
          const isVideoQuestionActive = liveSession?.status === 'question_active';
          const isCameraActive = Boolean(liveSession?.streamState?.isActive);
          const isSubtitlesShown = Boolean(liveSession?.subtitleState?.showToStudents);

          const mainButtons: Array<{
            id: QuickPanelId;
            label: string;
            renderIcon: (isOpen: boolean) => React.ReactNode;
            activeClass: string;
            inactiveOverrideClass?: string;
            badge?: React.ReactNode;
          }> = [
            {
              id: 'screen',
              label: 'الشاشة',
              renderIcon: (isOpen) => <Monitor className={`w-4 h-4 ${isOpen ? 'text-slate-950' : 'text-amber-500'}`} />,
              activeClass: 'bg-amber-500 text-slate-950 border-amber-400 shadow-md shadow-amber-500/20',
            },
            {
              id: 'start',
              label: 'ابدأ',
              renderIcon: (isOpen) => (
                <Power className={`w-4 h-4 ${isOpen ? 'text-white' : isProgramRunning ? 'text-emerald-500' : 'text-indigo-500'}`} />
              ),
              activeClass: 'bg-emerald-600 text-white border-emerald-500 shadow-md shadow-emerald-600/20',
              badge: isProgramRunning && currentPin ? (
                <span className="px-1.5 py-0.5 rounded-md bg-black/20 font-mono text-[10px] font-black">
                  {currentPin}
                </span>
              ) : undefined,
            },
            {
              id: 'login',
              label: 'الدخول والحضور',
              renderIcon: (isOpen) => <Users className={`w-4 h-4 ${isOpen ? 'text-white' : 'text-blue-500'}`} />,
              activeClass: 'bg-blue-600 text-white border-blue-500 shadow-md shadow-blue-600/20',
              badge: (
                <span className="px-1.5 py-0.5 rounded-md bg-black/15 dark:bg-white/10 font-mono text-[10px] font-black">
                  {connectedList.length}
                </span>
              ),
            },
            {
              id: 'video-questions',
              label: 'فيديو',
              renderIcon: (isOpen) => <Film className={`w-4 h-4 ${isOpen ? 'text-slate-950' : 'text-orange-500'}`} />,
              activeClass: 'bg-orange-500 text-slate-950 border-orange-400 shadow-md shadow-orange-500/20',
              badge: isVideoQuestionActive ? (
                <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
              ) : undefined,
            },
            {
              id: 'live-direct',
              label: 'البث',
              renderIcon: (isOpen) => <Radio className={`w-4 h-4 ${isOpen ? 'text-white' : 'text-rose-500'}`} />,
              activeClass: 'bg-rose-600 text-white border-rose-500 shadow-md shadow-rose-600/20',
              badge: liveSession?.mode === 'direct' && isVideoQuestionActive ? (
                <span className="w-2 h-2 rounded-full bg-amber-300 animate-ping" />
              ) : undefined,
            },
            {
              id: 'quiz',
              label: 'تحدي',
              renderIcon: (isOpen) => <Trophy className={`w-4 h-4 ${isOpen ? 'text-white' : 'text-purple-500'}`} />,
              activeClass: 'bg-purple-600 text-white border-purple-500 shadow-md shadow-purple-600/20',
              badge: isQuizLiveActive ? (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              ) : undefined,
            },
            {
              id: 'pdf',
              label: 'PDF',
              renderIcon: (isOpen) => <BookOpen className={`w-4 h-4 ${isOpen ? 'text-white' : 'text-emerald-500'}`} />,
              activeClass: 'bg-teal-600 text-white border-teal-500 shadow-md shadow-teal-600/20',
              badge: liveSession?.showPdfInRoom ? (
                <span className="w-2 h-2 rounded-full bg-emerald-300 animate-pulse" />
              ) : undefined,
            },
            {
              id: 'camera',
              label: 'كاميرا',
              renderIcon: (isOpen) => <Video className={`w-4 h-4 ${isOpen ? 'text-white' : 'text-sky-500'}`} />,
              activeClass: 'bg-sky-600 text-white border-sky-500 shadow-md shadow-sky-600/20',
              badge: isCameraActive ? (
                <span className="w-2 h-2 rounded-full bg-rose-400 animate-ping" />
              ) : undefined,
            },
            {
              id: 'translation',
              label: 'الترجمة',
              renderIcon: (isOpen) => <Captions className={`w-4 h-4 ${isOpen ? 'text-white' : 'text-indigo-500'}`} />,
              activeClass: 'bg-indigo-500 text-white border-indigo-400 shadow-md shadow-indigo-500/20',
              badge: isSubtitlesShown ? (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              ) : undefined,
            },
            {
              id: 'voting',
              label: 'تصويت',
              renderIcon: (isOpen) => <Vote className={`w-4 h-4 ${isOpen ? 'text-white' : 'text-emerald-500'}`} />,
              activeClass: 'bg-emerald-600 text-white border-emerald-500 shadow-md shadow-emerald-600/20',
              badge: votingConfig?.activePoll?.status === 'active' ? (
                <span className="w-2 h-2 rounded-full bg-emerald-300 animate-ping" />
              ) : undefined,
            },
            {
              id: 'exercises',
              label: 'تمارين',
              renderIcon: (isOpen) => <Link2 className={`w-4 h-4 ${isOpen ? 'text-white' : 'text-teal-500'}`} />,
              activeClass: 'bg-teal-600 text-white border-teal-500 shadow-md shadow-teal-600/20',
              badge: liveExerciseConfig?.activeExercise?.status === 'active' ? (
                <span className="w-2 h-2 rounded-full bg-teal-300 animate-ping" />
              ) : undefined,
            },
            {
              id: 'chat',
              label: 'المحادثة',
              renderIcon: (isOpen) => (
                <MessageSquare
                  className={`w-4 h-4 ${
                    isOpen || unreadChatCount > 0 ? 'text-white' : 'text-pink-500'
                  }`}
                />
              ),
              activeClass: 'bg-pink-600 text-white border-pink-500 shadow-md shadow-pink-600/20',
              inactiveOverrideClass:
                unreadChatCount > 0
                  ? 'bg-gradient-to-r from-rose-600 to-amber-500 hover:from-rose-500 hover:to-amber-400 text-white border-rose-400 shadow-lg shadow-rose-500/30 animate-pulse'
                  : undefined,
              badge:
                unreadChatCount > 0 ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-white text-rose-600 font-mono text-[10px] font-black shadow-sm">
                    {unreadChatCount}
                  </span>
                ) : (liveSession?.messages || []).length > 0 ? (
                  <span className="px-1.5 py-0.5 rounded-md bg-black/15 dark:bg-white/10 font-mono text-[10px] font-black">
                    {(liveSession?.messages || []).length}
                  </span>
                ) : undefined,
            },
          ];

          return (
            <>
              {/* ========== TOP CHAT NOTIFICATION BANNER ABOVE HOME PAGE ========== */}
              <AnimatePresence>
                {chatTopNotice.visible && (
                  <motion.div
                    initial={{ opacity: 0, y: -12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -12 }}
                    className="rounded-2xl bg-gradient-to-r from-rose-600 via-pink-600 to-amber-500 p-[1px] shadow-xl shadow-rose-500/20"
                  >
                    <div className="rounded-2xl bg-slate-950/95 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-slate-100">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-400 flex items-center justify-center shrink-0">
                          <MessageSquare className="w-4 h-4 animate-bounce" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-black text-amber-300">
                              {chatTopNotice.count > 1
                                ? `رسائل جديدة من الطلاب (${chatTopNotice.count})`
                                : 'رسالة جديدة من طالب'}
                            </span>
                            <span className="text-xs font-bold text-white">
                              • {chatTopNotice.latestSender}
                            </span>
                          </div>
                          <p className="text-xs text-slate-300 truncate mt-0.5">
                            {chatTopNotice.latestText}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (!openPanels.includes('chat')) {
                              toggleQuickPanel('chat');
                            }
                            setUnreadChatCount(0);
                            setChatTopNotice((prev) => ({ ...prev, visible: false, count: 0 }));
                          }}
                          className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs cursor-pointer transition shadow-sm"
                        >
                          فتح المحادثة
                        </button>
                        <a
                          href={chatStandaloneUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => {
                            setUnreadChatCount(0);
                            setChatTopNotice((prev) => ({ ...prev, visible: false, count: 0 }));
                          }}
                          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs flex items-center gap-1 transition cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-amber-400" />
                          <span>رابط المحادثة</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => setChatTopNotice((prev) => ({ ...prev, visible: false, count: 0 }))}
                          title="إغلاق التنبيه"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {programTelegramNotice && (
                <div
                  className={`px-4 py-2.5 rounded-2xl border text-xs font-bold flex items-center justify-between gap-2 ${
                    programTelegramNotice.type === 'error'
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-300'
                      : 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-200'
                  }`}
                >
                  <span>✈️ {programTelegramNotice.text}</span>
                  <button
                    type="button"
                    onClick={() => setProgramTelegramNotice(null)}
                    className="p-1 hover:opacity-75 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* ========== MASTER CARD: TOP QUICK-CONTROL BUTTON BAR ========== */}
              <section className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm p-3.5 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2 flex-1">
                    {mainButtons.map((btn) => {
                      const isOpen = openPanels.includes(btn.id);
                      return (
                        <button
                          key={btn.id}
                          type="button"
                          onClick={() => toggleQuickPanel(btn.id)}
                          className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-black flex items-center gap-2 border transition-all cursor-pointer active:scale-[0.98] ${
                            isOpen
                              ? btn.activeClass
                              : btn.inactiveOverrideClass
                              ? btn.inactiveOverrideClass
                              : 'bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-800'
                          }`}
                        >
                          {btn.renderIcon(isOpen)}
                          <span>{btn.label}</span>
                          {btn.badge}
                        </button>
                      );
                    })}
                  </div>

                  {openPanels.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setOpenPanels([])}
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-500 hover:text-rose-500 text-xs font-bold flex items-center gap-1 border border-slate-200 dark:border-slate-700 transition cursor-pointer shrink-0"
                      title="إغلاق جميع البطاقات المفتوحة"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>إغلاق الكل</span>
                    </button>
                  )}
                </div>
              </section>

              {/* ========== STACKABLE OPEN CARDS BELOW MASTER CARD ========== */}
              {openPanels.map((panelId) => {
                if (panelId === 'screen') {
                  return (
                    <section
                      key="screen"
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden"
                    >
                      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                            <Monitor className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                            الشاشة
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('screen')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-500 hover:text-rose-500 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4 flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => navigateToPage('display')}
                          className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center gap-1.5 transition shadow-sm cursor-pointer active:scale-[0.98]"
                        >
                          <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                          <span>جميع الشاشات</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => navigateToPage('live-direct-display')}
                          className="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-700 dark:text-amber-300 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer active:scale-[0.98]"
                        >
                          <Film className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          <span>فيديو مباشر</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            if (homeAuthUser || isAdminUnlocked) {
                              navigateToPage('live-teacher');
                            } else {
                              setShowAdminPassModal(true);
                            }
                          }}
                          className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center gap-1.5 transition shadow-sm cursor-pointer active:scale-[0.98]"
                        >
                          <Radio className="w-3.5 h-3.5 shrink-0" />
                          <span>بث مباشر</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => navigateToPage('quiz-arena')}
                          className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center gap-1.5 transition shadow-sm cursor-pointer active:scale-[0.98]"
                        >
                          <Trophy className="w-3.5 h-3.5 shrink-0" />
                          <span>التحدي</span>
                        </button>
                      </div>
                    </section>
                  );
                }

                if (panelId === 'start') {
                  return (
                    <section
                      key="start"
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden"
                    >
                      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                              isProgramRunning
                                ? 'bg-emerald-500/15 text-emerald-500'
                                : 'bg-indigo-500/15 text-indigo-500'
                            }`}
                          >
                            <Power className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                            ابدأ
                          </span>
                          {isProgramRunning && currentPin && (
                            <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-mono text-[11px] font-black border border-emerald-500/30">
                              PIN: {currentPin}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('start')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-500 hover:text-rose-500 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4 flex flex-wrap items-center gap-2.5">
                        {/* 1. Start / End + PIN + Copy PIN */}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={handleToggleProgramHome}
                            disabled={isTogglingProgram}
                            className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm transition cursor-pointer active:scale-[0.98] disabled:opacity-50 ${
                              isProgramRunning
                                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                                : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            }`}
                          >
                            <Power className={`w-3.5 h-3.5 ${isTogglingProgram ? 'animate-spin' : ''}`} />
                            <span>{isTogglingProgram ? 'جارٍ...' : isProgramRunning ? 'إنهاء' : 'ابدأ'}</span>
                          </button>

                          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 rounded-xl font-mono text-xs">
                            <span className="text-slate-500 dark:text-slate-400">PIN:</span>
                            <span className="font-black text-amber-600 dark:text-amber-300">
                              {currentPin || '----'}
                            </span>
                            <button
                              type="button"
                              onClick={() => currentPin && copyLink(currentPin, 'pin-code')}
                              disabled={!currentPin}
                              title="نسخ رقم PIN"
                              className="p-0.5 text-slate-500 hover:text-amber-500 transition cursor-pointer disabled:opacity-40"
                            >
                              {copiedLink === 'pin-code' ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        {/* 2. Copy Student Join Link (includes PIN automatically) */}
                        <button
                          type="button"
                          onClick={() => copyLink(studentJoinUrl, 'home-student-link')}
                          className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center gap-1.5 border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                        >
                          {copiedLink === 'home-student-link' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <LinkIcon className="w-3.5 h-3.5 text-indigo-500" />
                          )}
                          <span>{copiedLink === 'home-student-link' ? 'تم النسخ' : 'نسخ رابط'}</span>
                        </button>

                        {/* 3. Quick QR Code Modal (embeds live PIN dynamically) */}
                        <button
                          type="button"
                          onClick={() => setShowQrModal(true)}
                          className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center gap-1.5 border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5 text-amber-500" />
                          <span>رمز الدخول السريع (QR Code)</span>
                        </button>

                        {/* 4. Toggle Verification (تحقيق / إلغاء التحقق) after QR Code */}
                        <button
                          type="button"
                          onClick={async () => {
                            const nextMode = liveSession?.accessMode === 'open' ? 'restricted' : 'open';
                            setLiveSession((prev) => (prev ? { ...prev, accessMode: nextMode } : prev));
                            await toggleLiveAccessMode(nextMode);
                          }}
                          className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-sm transition cursor-pointer active:scale-[0.98] border ${
                            liveSession?.accessMode === 'open'
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-400/50'
                              : 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-400'
                          }`}
                          title={
                            liveSession?.accessMode === 'open'
                              ? 'الدخول حالياً مفتوح للجميع بدون قيود. اضغط على "تحقيق" لتفعيل التحقق'
                              : 'التحقق مفعل حالياً. اضغط على "إلغاء التحقق" لجعل الدخول مفتوحاً بدون قيود'
                          }
                        >
                          {liveSession?.accessMode === 'open' ? (
                            <>
                              <Lock className="w-3.5 h-3.5" />
                              <span>تحقيق 🔒</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="w-3.5 h-3.5" />
                              <span>إلغاء التحقق 🔓</span>
                            </>
                          )}
                        </button>
                      </div>
                    </section>
                  );
                }

                if (panelId === 'login') {
                  return (
                    <section
                      key="login"
                      className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden"
                    >
                      <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-blue-500/15 text-blue-500 flex items-center justify-center shrink-0">
                            <Users className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                            تسجيل الدخول والحضور وتيليغرام
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[11px] font-bold">
                            {connectedList.length}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('login')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-500 hover:text-rose-500 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4">
                        <LiveAttendanceTelegramPanel
                          sessionState={liveSession}
                          connectedStudents={connectedList}
                          studentJoinUrl={studentJoinUrl}
                          isProgramRunning={isProgramRunning}
                          unansweredList={unansweredList}
                          answerEntries={answerEntries}
                          onNotice={(txt, type) => showProgramNotice(txt, type)}
                        />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'quiz') {
                  return (
                    <section
                      key="quiz"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-950/60">
                        <div className="flex items-center gap-2">
                          <div className="w-7 h-7 rounded-lg bg-purple-500/15 text-purple-400 flex items-center justify-center shrink-0">
                            <Trophy className="w-3.5 h-3.5" />
                          </div>
                          <span className="text-sm font-black text-white">
                            تحدي الكويز — غرفة التحكم المباشرة
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('quiz')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-2.5 sm:p-3">
                        <QuizManagerPanel
                          sessionState={liveSession}
                          embeddedControlOnly={true}
                        />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'video-questions') {
                  return (
                    <section
                      key="video-questions"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-orange-500/15 text-orange-400 flex items-center justify-center shrink-0">
                            <Film className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-white">
                            فيديو
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('video-questions')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4">
                        <LiveClassManager embeddedVideoQuestionsOnly={true} />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'live-direct') {
                  return (
                    <section
                      key="live-direct"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-rose-500/15 text-rose-400 flex items-center justify-center shrink-0">
                            <Radio className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-white">
                            البث — قائمة الدروس وبنك الأسئلة المباشرة
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('live-direct')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4">
                        <LiveDirectManager
                          embeddedView="broadcast"
                          onOpenDisplayScreen={() => navigateToPage('live-direct-display')}
                        />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'pdf') {
                  return (
                    <section
                      key="pdf"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                            <BookOpen className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-white">
                            PDF — مكتبة أدوات التعليم وعرض الملفات
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('pdf')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4">
                        <LiveDirectManager
                          embeddedView="pdf"
                          onOpenDisplayScreen={() => navigateToPage('live-direct-display')}
                        />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'camera') {
                  return (
                    <section
                      key="camera"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-sky-500/15 text-sky-400 flex items-center justify-center shrink-0">
                            <Video className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-white">
                            كاميرا — الكاميرا والبث المباشر
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('camera')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4">
                        <LiveCameraManager embeddedCompact={true} />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'translation') {
                  return (
                    <section
                      key="translation"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center shrink-0">
                            <Captions className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-white">
                            الترجمة — التحكم السريع بالترجمة والتتبع الصوتي
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('translation')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4">
                        <ScriptPrompterPanel embeddedTranslationQuickOnly={true} />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'voting') {
                  return (
                    <section
                      key="voting"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center shrink-0">
                            <Vote className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-white">
                            تصويت — استطلاع سريع للمسجلين والضيوف
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('voting')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4">
                        <VotingManagerPanel
                          mode="quick"
                          connectedStudents={connectedList}
                          onOpenBigScreen={() => navigateToPage('display')}
                        />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'exercises') {
                  return (
                    <section
                      key="exercises"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-teal-500/15 text-teal-400 flex items-center justify-center shrink-0">
                            <Link2 className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-white">
                            تمارين مباشرة (spoke-2) — تمرين الوصل والمطابقة
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => closeQuickPanel('exercises')}
                          title="إغلاق"
                          className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="p-4">
                        <LiveExerciseManagerPanel
                          mode="quick"
                          connectedStudents={connectedList}
                        />
                      </div>
                    </section>
                  );
                }

                if (panelId === 'chat') {
                  return (
                    <section
                      key="chat"
                      className="rounded-2xl bg-slate-900 border border-slate-800 shadow-lg overflow-hidden text-slate-100"
                    >
                      <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2.5 bg-slate-950/60">
                        <div className="flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-xl bg-pink-500/15 text-pink-400 flex items-center justify-center shrink-0">
                            <MessageSquare className="w-4 h-4" />
                          </div>
                          <span className="text-sm sm:text-base font-black text-white">
                            المحادثة — التواصل المباشر مع الطلاب
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 font-mono text-[11px] font-bold">
                            {(liveSession?.messages || []).length}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <a
                            href={chatStandaloneUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs flex items-center gap-1.5 shadow-sm transition cursor-pointer"
                            title="فتح صفحة المحادثة في نافذة مستقلة"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>فتح رابط المحادثة</span>
                          </a>

                          <button
                            type="button"
                            onClick={() => copyLink(chatStandaloneUrl, 'home-chat-link')}
                            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs flex items-center gap-1.5 transition cursor-pointer"
                            title="نسخ رابط صفحة المحادثة"
                          >
                            {copiedLink === 'home-chat-link' ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5 text-slate-400" />
                            )}
                            <span>{copiedLink === 'home-chat-link' ? 'تم النسخ' : 'نسخ الرابط'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => closeQuickPanel('chat')}
                            title="إغلاق"
                            className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="p-3 sm:p-4">
                        <LiveChatModal
                          isOpen={true}
                          embeddedInline={true}
                          onClose={() => closeQuickPanel('chat')}
                          messages={liveSession?.messages || []}
                          connectedStudents={liveSession?.connectedStudents || []}
                          isTeacher={true}
                          showChatInRoom={Boolean(liveSession?.showChatInRoom)}
                          onToggleShowInRoom={async (show) => {
                            await toggleShowChatInRoom(show);
                          }}
                          onReply={async (messageId, replyText, replyType) => {
                            await replyToStudentMessage(messageId, replyText, replyType);
                          }}
                          onDeleteMessage={async (messageId) => {
                            await deleteStudentMessage(messageId);
                          }}
                          onClearAll={async () => {
                            await clearAllStudentMessages();
                          }}
                          onSendTeacherBroadcast={async (text, recipientStudent, recipientSheet) => {
                            await sendTeacherBroadcastMessage({ text, recipientStudent, recipientSheet });
                          }}
                        />
                      </div>
                    </section>
                  );
                }

                return null;
              })}
            </>
          );
        })()}
      </main>
      )}

      {/* ----------------- MODAL: QUICK ENTRY QR CODE ----------------- */}
      <AnimatePresence>
        {showQrModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 max-w-sm w-full text-center space-y-4 shadow-2xl relative"
              dir={language === 'ar' ? 'rtl' : 'ltr'}
            >
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="absolute top-4 left-4 p-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded-xl bg-slate-100 dark:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <h3 className="text-base font-black text-slate-900 dark:text-slate-100">
                {t('qr_quick_entry_title', 'رمز الدخول السريع (QR Code)')}
              </h3>
              <div className="p-3 bg-white rounded-2xl inline-block border border-slate-200 shadow-inner">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt="QR Code" className="w-48 h-48 object-contain" />
                ) : (
                  <div className="w-48 h-48 flex items-center justify-center text-xs text-slate-400">
                    {t('qr_preparing', 'جارٍ التجهيز...')}
                  </div>
                )}
              </div>
              <div className="font-mono text-base font-black text-amber-600 dark:text-amber-400 tracking-widest bg-slate-100 dark:bg-slate-950 p-2 rounded-xl border border-slate-200 dark:border-slate-800">
                PIN: {effectivePin || '----'}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                {effectivePin
                  ? t('qr_quick_entry_ready', 'رمز PIN مدمج تلقائياً داخل هذا الباركود ورابط النسخ للدخول السريع.')
                  : t('qr_quick_entry_idle', 'اضغط على زر "ابدأ" لتوليد رقم PIN ودمجه تلقائياً في الباركود.')}
              </p>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ----------------- MODAL: STUDENT PROFILE EDIT ----------------- */}
      <AnimatePresence>
        {isEditingStudent && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-2xl text-right"
            >
              <h3 className="text-base font-black text-slate-900 dark:text-white mb-2 flex items-center gap-2">
                <Users className="w-5 h-5 text-amber-500" />
                بيانات الطالب لحفظ الإجابات
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
                يتم تسجيل اسمك ورقمك المدرسي في أوراق الشيت عند الإجابة على أي سؤال تفاعلي.
              </p>

              <form onSubmit={handleSaveStudentProfile} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    اسم الطالب (ثلاثي أو ثنائي):
                  </label>
                  <input
                    type="text"
                    required
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder="مثال: أحمد محمد علي"
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    رقم الطالب المدرسي / رقم الورقة (اختياري):
                  </label>
                  <input
                    type="text"
                    value={studentNumber}
                    onChange={(e) => setStudentNumber(e.target.value)}
                    placeholder="مثال: 101 أو 12"
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="submit"
                    className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition cursor-pointer"
                  >
                    حفظ ومتابعة
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingStudent(false)}
                    className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold transition cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ----------------- MODAL: ADMIN ACCESS LOGIN (الاسم والرقم من ورقة أدمن) ----------------- */}
      <AnimatePresence>
        {showAdminPassModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-2xl text-right"
            >
              <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mb-3">
                <ShieldCheck className="w-6 h-6" />
              </div>

              <h3 className="text-base font-black text-slate-900 dark:text-white mb-1">
                تسجيل الدخول — لوحة التحكم المركزية
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                أدخل الاسم والرقم المصرح لهما بدخول لوحة التحكم المركزية.
              </p>

              <form onSubmit={handleAdminUnlock} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الاسم:
                  </label>
                  <input
                    type="text"
                    required
                    autoFocus
                    autoComplete="off"
                    value={adminInputName}
                    onChange={(e) => setAdminInputName(e.target.value)}
                    placeholder="أدخل الاسم"
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-right text-sm font-bold focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الرقم:
                  </label>
                  <div className="relative">
                    <input
                      type={adminShowNumber ? 'text' : 'password'}
                      required
                      autoComplete="off"
                      value={adminInputPassword}
                      onChange={(e) => setAdminInputPassword(e.target.value)}
                      placeholder="أدخل الرقم"
                      className="w-full px-10 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center font-mono text-base font-bold tracking-widest focus:outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      onClick={() => setAdminShowNumber((v) => !v)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {adminShowNumber ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  {adminPassError && (
                    <p className="text-xs text-rose-500 font-bold mt-2 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{adminPassError}</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={isVerifyingAdmin}
                    className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {isVerifyingAdmin ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>جاري التحقق...</span>
                      </>
                    ) : (
                      <span>دخول لوحة التحكم</span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAdminPassModal(false);
                      setAdminPassError(null);
                      setAdminInputPassword('');
                    }}
                    className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold transition cursor-pointer"
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ----------------- STANDALONE ADMIN PANEL MODAL ----------------- */}
      <AnimatePresence>
        {isAdminPanelOpen && (
          <AdminPanel
            adminUserName={effectiveAdminUser?.name}
            onLockAdmin={adminAuthUser ? handleAdminLock : undefined}
            onClose={() => setIsAdminPanelOpen(false)}
            onStartTeacherTheater={(lesson) => {
              setActiveLiveLesson(lesson);
              navigateToPage('live-teacher');
              setIsAdminPanelOpen(false);
            }}
            onOpenLiveDirectDisplay={() => {
              navigateToPage('live-direct-display');
              setIsAdminPanelOpen(false);
            }}
            onOpenQuizArenaDisplay={() => {
              navigateToPage('quiz-arena');
              setIsAdminPanelOpen(false);
            }}
            onOpenSmartDisplay={() => {
              navigateToPage('display');
              setIsAdminPanelOpen(false);
            }}
          />
        )}
      </AnimatePresence>

    </div>
  );
}
