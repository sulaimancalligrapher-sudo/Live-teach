import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  X, Tv, Mic, Trophy, Monitor, Settings, RefreshCw, 
  ExternalLink, Copy, CheckCircle2, ShieldCheck, 
  Sparkles, KeyRound, Globe, Users, ArrowUpRight, 
  FileSpreadsheet, Play, QrCode, Sliders, Palette, Square,
  Video, Radio, MessageSquare, Bell, Camera, Captions, Lock, Vote, Link2, Activity, Archive
} from 'lucide-react';
import { LiveLessonRow, HeaderConfig, LiveConnectedStudent, LiveSessionState } from '../types';
import LiveClassManager from './LiveClassManager';
import LiveDirectManager from './LiveDirectManager';
import LiveCameraManager from './LiveCameraManager';
import QuizManagerPanel from './QuizManagerPanel';
import SettingsPanel from './SettingsPanel';
import ScriptPrompterPanel from './ScriptPrompterPanel';
import AdminAccessManagerPanel from './AdminAccessManagerPanel';
import VotingManagerPanel from './VotingManagerPanel';
import LiveExerciseManagerPanel from './LiveExerciseManagerPanel';
import GeminiUsageMonitorPanel from './GeminiUsageMonitorPanel';
import AttendanceArchivePage from './AttendanceArchivePage';
import ArchiveAndCleanModal from './ArchiveAndCleanModal';
import { 
  getLiveSessionState, 
  updateLivePin, 
  generatePinCode,
  getWebAppUrl,
  fetchHeaderConfig,
  fetchLiveQuestionsT,
  setupLiveDirectSheetsApi,
  setupQuizDirectSheetsApi,
  setupPdfLessonsSheetApi,
  setupLiveSubtitlesSheetApi,
  setupAdminSheetApi,
  setupVotesSheetApi,
  stopAllActiveBroadcasts,
  subscribeToLiveSession
} from '../api';
import { showAppConfirm } from './AppDialog';
import TranslationEditor from './TranslationEditor';

interface AdminPanelProps {
  onClose: () => void;
  onLockAdmin?: () => void;
  adminUserName?: string;
  onStartTeacherTheater?: (lesson: LiveLessonRow) => void;
  onOpenLiveDirectDisplay?: () => void;
  onOpenQuizArenaDisplay?: () => void;
  onOpenSmartDisplay?: () => void;
  initialTab?: 'live' | 'live-direct' | 'quiz-challenge' | 'camera' | 'script-prompter' | 'voting' | 'exercises' | 'archive' | 'ai-usage' | 'broadcast' | 'translations' | 'sheets-design';
}

export default function AdminPanel({ 
  onClose, 
  onLockAdmin,
  adminUserName,
  onStartTeacherTheater, 
  onOpenLiveDirectDisplay,
  onOpenQuizArenaDisplay,
  onOpenSmartDisplay,
  initialTab = 'live'
}: AdminPanelProps) {
  const [activeTab, setActiveTab] = useState<'live' | 'live-direct' | 'quiz-challenge' | 'camera' | 'script-prompter' | 'voting' | 'exercises' | 'archive' | 'ai-usage' | 'broadcast' | 'translations' | 'sheets-design'>(initialTab);
  const [liveSessionState, setLiveSessionState] = useState<LiveSessionState | null>(null);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [archiveRefreshTick, setArchiveRefreshTick] = useState(0);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  const [currentPin, setCurrentPin] = useState<string>('1234');
  const [isUpdatingPin, setIsUpdatingPin] = useState(false);
  const [notice, setNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [headerConfig, setHeaderConfig] = useState<HeaderConfig | null>(null);
  const [settingUpLiveSheets, setSettingUpLiveSheets] = useState(false);
  const [settingUpQuizSheets, setSettingUpQuizSheets] = useState(false);
  const [settingUpPdfSheets, setSettingUpPdfSheets] = useState(false);
  const [settingUpSubtitlesSheet, setSettingUpSubtitlesSheet] = useState(false);
  const [settingUpAdminSheet, setSettingUpAdminSheet] = useState(false);
  const [settingUpVotesSheet, setSettingUpVotesSheet] = useState(false);
  const [isStreamActive, setIsStreamActive] = useState(false);
  const [connectedStudents, setConnectedStudents] = useState<LiveConnectedStudent[]>([]);

  const [allLiveLessons, setAllLiveLessons] = useState<LiveLessonRow[]>([]);

  // Global Floating Smart Chat Notice
  const [floatingChatNotice, setFloatingChatNotice] = useState<{
    visible: boolean;
    senderName: string;
    text: string;
  }>({ visible: false, senderName: '', text: '' });
  const lastKnownMessagesCountRef = useRef<number>(0);

  useEffect(() => {
    getLiveSessionState().then(st => {
      if (st) setLiveSessionState(st);
      if (st && st.sessionPin) setCurrentPin(st.sessionPin);
      if (st && Array.isArray(st.connectedStudents)) setConnectedStudents(st.connectedStudents);
    }).catch(() => {});

    fetchHeaderConfig().then(cfg => {
      if (cfg) setHeaderConfig(cfg);
    }).catch(() => {});

    fetchLiveQuestionsT().then(data => {
      if (data && data.length > 0) setAllLiveLessons(data);
    }).catch(() => {});

    const unsub = subscribeToLiveSession((state) => {
      setLiveSessionState(state);
      setIsStreamActive(Boolean(state.streamState?.isActive));
      setConnectedStudents(Array.isArray(state.connectedStudents) ? state.connectedStudents : []);
      const msgs = state.messages || [];
      if (lastKnownMessagesCountRef.current === 0) {
        lastKnownMessagesCountRef.current = msgs.length;
        return;
      }
      if (msgs.length > lastKnownMessagesCountRef.current) {
        const newMsgs = msgs.slice(lastKnownMessagesCountRef.current);
        const lastMsg = [...newMsgs].reverse()[0];
        if (lastMsg) {
          setFloatingChatNotice({
            visible: true,
            senderName: lastMsg.senderName || 'طالب',
            text: lastMsg.text || (lastMsg.type === 'hand' ? 'رفع اليد ✋' : lastMsg.type === 'agree' ? 'موافق 👍' : lastMsg.type === 'disagree' ? 'غير موافق 👎' : lastMsg.type === 'clap' ? 'تصفيق 👏' : 'سؤال ❓'),
          });
          // Play notification chime
          try {
            const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
            if (AudioCtx) {
              const ctx = new AudioCtx();
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              osc.type = 'sine';
              osc.frequency.setValueAtTime(587.33, ctx.currentTime);
              osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
              gain.gain.setValueAtTime(0.12, ctx.currentTime);
              gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.25);
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start();
              osc.stop(ctx.currentTime + 0.25);
            }
          } catch {}
        }
        lastKnownMessagesCountRef.current = msgs.length;
      }
    });

    return () => unsub();
  }, []);

  const handleCopy = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedLink(id);
    setTimeout(() => setCopiedLink(null), 2500);
  };

  const handleGenerateNewPin = async () => {
    setIsUpdatingPin(true);
    try {
      const newPin = generatePinCode();
      const res = await updateLivePin(newPin);
      if (res && res.success) {
        setCurrentPin(newPin);
        setNotice({ text: `تم توليد رمز PIN جديد بنجاح: ${newPin}`, type: 'success' });
      }
    } catch (e: any) {
      setNotice({ text: 'تعذر تحديث رمز الـ PIN', type: 'error' });
    } finally {
      setIsUpdatingPin(false);
    }
  };

  const handleSetupLiveDirectSheets = async () => {
    setSettingUpLiveSheets(true);
    try {
      const res = await setupLiveDirectSheetsApi();
      if (res.success) {
        setNotice({ text: res.message || 'تمت تهيئة أوراق الشرح المباشر بنجاح!', type: 'success' });
      } else {
        setNotice({ text: res.message || 'فشلت التهيئة، تأكد من ربط الشيت', type: 'error' });
      }
    } catch (e: any) {
      setNotice({ text: e.message || 'حدث خطأ أثناء التهيئة', type: 'error' });
    } finally {
      setSettingUpLiveSheets(false);
    }
  };

  const handleSetupQuizSheets = async () => {
    setSettingUpQuizSheets(true);
    try {
      const res = await setupQuizDirectSheetsApi();
      if (res.success) {
        setNotice({ text: res.message || 'تمت تهيئة أوراق تحدي كويز بنجاح!', type: 'success' });
      } else {
        setNotice({ text: res.message || 'فشلت التهيئة، تأكد من ربط الشيت', type: 'error' });
      }
    } catch (e: any) {
      setNotice({ text: e.message || 'حدث خطأ أثناء التهيئة', type: 'error' });
    } finally {
      setSettingUpQuizSheets(false);
    }
  };

  const handleSetupPdfSheets = async () => {
    setSettingUpPdfSheets(true);
    try {
      const res = await setupPdfLessonsSheetApi();
      if (res.success) {
        setNotice({ text: res.message || 'تمت تهيئة ورقة PDF-Lessons بنجاح! 📄', type: 'success' });
      } else {
        setNotice({ text: res.message || 'فشلت التهيئة، تأكد من ربط الشيت', type: 'error' });
      }
    } catch (e: any) {
      setNotice({ text: e.message || 'حدث خطأ أثناء التهيئة', type: 'error' });
    } finally {
      setSettingUpPdfSheets(false);
    }
  };

  const handleSetupLiveSubtitlesSheet = async () => {
    setSettingUpSubtitlesSheet(true);
    try {
      const res = await setupLiveSubtitlesSheetApi();
      if (res.success) {
        setNotice({ text: res.message || 'تمت تهيئة ورقة Live_Subtitles في الشيت بنجاح! 🌐', type: 'success' });
      } else {
        setNotice({ text: res.message || 'فشلت التهيئة، تأكد من تحديث كود Apps Script الموحد أدناه وربط الشيت', type: 'error' });
      }
    } catch (e: any) {
      setNotice({ text: e.message || 'حدث خطأ أثناء التهيئة', type: 'error' });
    } finally {
      setSettingUpSubtitlesSheet(false);
    }
  };

  const handleSetupAdminSheet = async () => {
    setSettingUpAdminSheet(true);
    try {
      const res = await setupAdminSheetApi();
      if (res.success) {
        setNotice({ text: res.message || 'تمت تهيئة ورقة (أدمن) في الشيت بنجاح! 🔐', type: 'success' });
      } else {
        setNotice({ text: res.message || 'فشلت التهيئة، تأكد من تحديث كود Apps Script وربط الشيت', type: 'error' });
      }
    } catch (e: any) {
      setNotice({ text: e.message || 'حدث خطأ أثناء التهيئة', type: 'error' });
    } finally {
      setSettingUpAdminSheet(false);
    }
  };

  const handleSetupVotesSheet = async () => {
    setSettingUpVotesSheet(true);
    try {
      const res = await setupVotesSheetApi();
      if (res.success) {
        setNotice({ text: res.message || 'تمت تهيئة ورقة (Votes-Results) للتصويت بنجاح! 🗳️', type: 'success' });
      } else {
        setNotice({ text: res.message || 'فشلت التهيئة، تأكد من تحديث كود Apps Script وربط الشيت', type: 'error' });
      }
    } catch (e: any) {
      setNotice({ text: e.message || 'حدث خطأ أثناء التهيئة', type: 'error' });
    } finally {
      setSettingUpVotesSheet(false);
    }
  };

  const handleStopAllBroadcasts = async () => {
    const ok = await showAppConfirm(
      'هل تريد إيقاف وتصفير كافة البثوث المباشرة وإعادتها لحالة الخمول؟',
      'إيقاف وتصفير البث',
      'warning',
      'نعم، إيقاف الآن'
    );
    if (!ok) return;
    try {
      await stopAllActiveBroadcasts();
      setNotice({ text: 'تم إيقاف وتصفير البث المباشر بنجاح! ⏹️ النظام الآن في حالة الخمول ولا يوجد بث تلقائي.', type: 'success' });
    } catch (e: any) {
      setNotice({ text: 'تعذر إيقاف البث: ' + e.message, type: 'error' });
    }
  };

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const studentUrl = `${baseUrl}/?page=live-student`;
  const smartHubDisplayUrl = `${baseUrl}/?page=display`;
  const liveTeacherUrl = `${baseUrl}/?page=live-teacher`;
  const directDisplayUrl = `${baseUrl}/?page=live-direct-display`;
  const quizArenaUrl = `${baseUrl}/?page=quiz-arena`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-md" dir="rtl">
      <div className="w-full max-w-7xl h-[94vh] bg-slate-900 border border-slate-700/80 rounded-3xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        
        {/* Top Header */}
        <div className="p-4 sm:p-6 border-b border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-600 flex items-center justify-center text-slate-950 shadow-lg shadow-amber-500/20">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg sm:text-xl font-black text-amber-400">
                  لوحة التحكم المركزية للأنظمة التفاعلية
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-400/10 text-amber-300 border border-amber-500/30">
                  3 أقسام مستقلة
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-400">
                الحصص التفاعلية (Questions-T) • الشرح المباشر (Questions-Live) • تحدي كويز (Questions-Qui)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            {adminUserName && (
              <span className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 text-amber-300 border border-slate-700 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                <span>{adminUserName}</span>
              </span>
            )}
            {onLockAdmin && (
              <button
                type="button"
                onClick={onLockAdmin}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 border border-slate-700 hover:border-rose-500/40 flex items-center gap-1.5 transition cursor-pointer"
                title="قفل وتسجيل الخروج من لوحة التحكم"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>قفل اللوحة</span>
              </button>
            )}
            {isStreamActive && (
              <button
                type="button"
                onClick={() => setActiveTab('camera')}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-500/40 flex items-center gap-1.5 animate-pulse cursor-pointer hover:bg-rose-500/30 transition"
                title="الانتقال إلى تبويب كاميرا مباشر"
              >
                <span className="w-2 h-2 rounded-full bg-rose-400"></span>
                <span>البث المباشر يعمل الآن 🔴</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 sm:p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition cursor-pointer"
              title="إغلاق لوحة التحكم"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Global Notice Banner */}
        <AnimatePresence>
          {notice && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className={`px-6 py-2.5 text-xs sm:text-sm font-bold flex items-center justify-between ${
                notice.type === 'success' 
                  ? 'bg-emerald-500/20 text-emerald-300 border-b border-emerald-500/30' 
                  : 'bg-rose-500/20 text-rose-300 border-b border-rose-500/30'
              }`}
            >
              <span>{notice.text}</span>
              <button onClick={() => setNotice(null)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Tabs Bar */}
        <div className="flex items-center gap-2 sm:gap-2.5 px-4 sm:px-6 py-3 border-b border-slate-800 bg-slate-950/80 overflow-x-auto custom-scrollbar min-h-[64px]">
          {/* Tab 1: Live Video */}
          <button
            onClick={() => setActiveTab('live')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'live'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Video className={`w-4 h-4 ${activeTab === 'live' ? 'text-slate-950' : 'text-amber-400'}`} />
            <span>فيديو التفاعلي المباشر</span>
          </button>

          {/* Tab 2: Live Direct */}
          <button
            onClick={() => setActiveTab('live-direct')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'live-direct'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Radio className={`w-4 h-4 ${activeTab === 'live-direct' ? 'text-slate-950' : 'text-amber-400 animate-pulse'}`} />
            <span>شرح مباشر</span>
          </button>

          {/* Tab 3: Live Camera & Audio Stream */}
          <button
            onClick={() => setActiveTab('camera')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'camera'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Camera className={`w-4 h-4 ${activeTab === 'camera' ? 'text-slate-950' : 'text-emerald-400'}`} />
            <span>كاميرا مباشر</span>
            {isStreamActive && (
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse shadow-sm shadow-rose-500/50"></span>
            )}
          </button>

          {/* Tab 3b: Script Prompter & Live Subtitles */}
          <button
            onClick={() => setActiveTab('script-prompter')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'script-prompter'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Captions className={`w-4 h-4 ${activeTab === 'script-prompter' ? 'text-slate-950' : 'text-emerald-400'}`} />
            <span>السكربت والترجمة</span>
          </button>

          {/* Tab 4: Quiz Challenge */}
          <button
            onClick={() => setActiveTab('quiz-challenge')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'quiz-challenge'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Trophy className={`w-4 h-4 ${activeTab === 'quiz-challenge' ? 'text-slate-950' : 'text-amber-400'}`} />
            <span>تحدي كويز</span>
          </button>

          {/* Tab 4b: Live Voting */}
          <button
            onClick={() => setActiveTab('voting')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'voting'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Vote className={`w-4 h-4 ${activeTab === 'voting' ? 'text-slate-950' : 'text-emerald-400'}`} />
            <span>تصويت</span>
          </button>

          {/* Tab 4c: Live Spoke-2 Exercises */}
          <button
            onClick={() => setActiveTab('exercises')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'exercises'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Link2 className={`w-4 h-4 ${activeTab === 'exercises' ? 'text-slate-950' : 'text-teal-400'}`} />
            <span>تمارين</span>
          </button>

          {/* Tab 5: Broadcast & Displays */}
          <button
            onClick={() => setActiveTab('broadcast')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'broadcast'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Monitor className={`w-4 h-4 ${activeTab === 'broadcast' ? 'text-slate-950' : 'text-amber-400'}`} />
            <span>العرض</span>
          </button>

          {/* Tab 6: Translations & Localization */}
          <button
            onClick={() => setActiveTab('translations')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'translations'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Globe className={`w-4 h-4 ${activeTab === 'translations' ? 'text-slate-950' : 'text-amber-400'}`} />
            <span>الترجمة</span>
          </button>

          {/* Tab 6a: Attendance Archive */}
          <button
            onClick={() => setActiveTab('archive')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'archive'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Archive className={`w-4 h-4 ${activeTab === 'archive' ? 'text-slate-950' : 'text-amber-400'}`} />
            <span>سجل الأرشيف</span>
          </button>

          {/* Tab 6b: Gemini API Quota & Usage Monitor */}
          <button
            onClick={() => setActiveTab('ai-usage')}
            className={`px-4 sm:px-5 py-2.5 sm:py-3 rounded-2xl font-black text-xs sm:text-sm flex items-center gap-2.5 shrink-0 transition-all cursor-pointer whitespace-nowrap shadow-sm ${
              activeTab === 'ai-usage'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Activity className={`w-4 h-4 ${activeTab === 'ai-usage' ? 'text-slate-950' : 'text-sky-400'}`} />
            <span>استهلاك AI</span>
          </button>

          {/* Tab 7: Sheets & Design Settings (Icon only) */}
          <button
            onClick={() => setActiveTab('sheets-design')}
            title="الربط بالشيت وتصميم الصفحة والإعدادات"
            className={`p-2.5 sm:p-3 px-3.5 sm:px-4 rounded-2xl font-black text-xs sm:text-sm flex items-center justify-center shrink-0 transition-all cursor-pointer shadow-sm ${
              activeTab === 'sheets-design'
                ? 'bg-amber-500 text-slate-950 shadow-amber-500/20 scale-[1.02]'
                : 'bg-slate-850 text-slate-300 hover:text-white hover:bg-slate-800 border border-slate-700/60'
            }`}
          >
            <Settings className={`w-4 h-4 ${activeTab === 'sheets-design' ? 'text-slate-950' : 'text-amber-400'}`} />
          </button>
        </div>

        {/* Tab Content Body */}
        <div className="flex-grow overflow-y-auto p-4 sm:p-6 custom-scrollbar bg-slate-900">
          
          {/* TAB 1: LIVE CLASSROOM */}
          {activeTab === 'live' && (
            <div className="py-2">
              <LiveClassManager 
                onStartTeacherTheater={(lesson) => {
                  if (onStartTeacherTheater) {
                    onStartTeacherTheater(lesson);
                  }
                }}
              />
            </div>
          )}

          {/* TAB 2: LIVE DIRECT LECTURE */}
          {activeTab === 'live-direct' && (
            <div className="py-2">
              <LiveDirectManager 
                onOpenDisplayScreen={onOpenLiveDirectDisplay}
              />
            </div>
          )}

          {/* TAB 3: LIVE CAMERA & AUDIO STREAM (Kept mounted so camera and WebRTC stream never disconnect when switching tabs) */}
          <div className={`py-2 ${activeTab === 'camera' ? 'block' : 'hidden'}`}>
            <LiveCameraManager />
          </div>

          {/* TAB 3b: SCRIPT PROMPTER & LIVE SUBTITLES (Kept mounted so voice tracking continues uninterrupted across tabs) */}
          <div className={`py-2 ${activeTab === 'script-prompter' ? 'block' : 'hidden'}`}>
            <ScriptPrompterPanel />
          </div>

          {/* TAB 3: LIVE QUIZ CHALLENGE */}
          {activeTab === 'quiz-challenge' && (
            <div className="py-2">
              <QuizManagerPanel 
                onOpenArenaDisplay={onOpenQuizArenaDisplay || onOpenLiveDirectDisplay}
              />
            </div>
          )}

          {/* TAB: LIVE VOTING */}
          {activeTab === 'voting' && (
            <div className="py-2 max-w-5xl mx-auto">
              <VotingManagerPanel
                mode="admin"
                onNotice={(text, type) => setNotice({ text, type })}
                onOpenBigScreen={onOpenSmartDisplay}
              />
            </div>
          )}

          {/* TAB: LIVE SPOKE-2 EXERCISES */}
          {activeTab === 'exercises' && (
            <div className="py-2 max-w-5xl mx-auto">
              <LiveExerciseManagerPanel
                mode="admin"
                connectedStudents={connectedStudents}
                onNotice={(text, type) => setNotice({ text, type })}
              />
            </div>
          )}

          {/* TAB 4: BROADCAST & SCREENS HUB */}
          {activeTab === 'broadcast' && (
            <div className="space-y-6 max-w-5xl mx-auto py-4">
              
              <div className="bg-slate-800/60 border border-slate-700 rounded-3xl p-6">
                <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-white flex items-center gap-2">
                      <Monitor className="w-5 h-5 text-amber-400" />
                      شاشات العرض الكبرى وقنوات البث المباشر
                    </h2>
                    <p className="text-xs text-slate-400">
                      يمكنك فتح هذه الشاشات على البروجكتور أو الشاشات الكبيرة في القاعة لعرض المحتوى المباشر وتفاعل الطلاب.
                    </p>
                  </div>
                </div>

                {/* Card 0: Featured Smart Hub Display (Recommended for Projectors) */}
                <div className="mb-6 p-6 rounded-3xl bg-gradient-to-r from-amber-500/15 via-blue-500/15 to-purple-500/15 border-2 border-amber-500/50 shadow-xl relative overflow-hidden">
                  <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 font-black text-[11px] uppercase tracking-wider flex items-center gap-1 shadow-sm">
                          <Sparkles className="w-3.5 h-3.5" />
                          الشاشة الرابعة الجامعة (موصى بها للبروجكتر)
                        </span>
                        <h3 className="font-black text-white text-lg sm:text-xl">
                          الشاشة الجامعة الذكية (Smart Hub Display) ⚡
                        </h3>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-300 max-w-2xl leading-relaxed">
                        شاشة بروجكتر واحدة برابط موحد تجمع كافة الأقسام. تدعم <b>التحويل الذكي التلقائي (Auto-Switch)</b> لمتابعة نشاط المدرس المباشر تلقائياً، مع <b>شريط تبديل سريع</b> للتنقل اليدوي الفوري بنقرة واحدة.
                      </p>
                    </div>

                    <div className="flex flex-col sm:flex-row items-center gap-2 w-full lg:w-auto shrink-0">
                      <button
                        onClick={onOpenSmartDisplay || (() => window.open(smartHubDisplayUrl, '_blank'))}
                        className="w-full sm:w-auto px-5 py-3 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-sm flex items-center justify-center gap-2 transition shadow-lg shadow-amber-500/20 cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                        فتح الشاشة الجامعة 🖥️✨
                      </button>
                      <button
                        onClick={() => handleCopy(smartHubDisplayUrl, 'smart-hub-screen')}
                        className="w-full sm:w-auto px-4 py-3 rounded-2xl bg-slate-800/90 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-2 transition border border-slate-700 cursor-pointer"
                      >
                        {copiedLink === 'smart-hub-screen' ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                        {copiedLink === 'smart-hub-screen' ? 'تم نسخ الرابط!' : 'نسخ رابط الشاشة'}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Card 1: Live Class Theater */}
                  <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-700/80 flex flex-col justify-between">
                    <div>
                      <div className="w-10 h-10 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center mb-3">
                        <Tv className="w-5 h-5" />
                      </div>
                      <h3 className="font-bold text-white text-base mb-1">مسرح الحصص التفاعلية</h3>
                      <p className="text-xs text-slate-400 mb-4">
                        عرض فيديو الدرس التفاعلي مع نافذة الأسئلة المنبثقة التلقائية عند التوقيت المحدد ورصد إجابات الطلاب.
                      </p>
                    </div>
                    <div className="space-y-2 pt-2 border-t border-slate-800">
                      <button
                        onClick={async () => {
                          if (onStartTeacherTheater) {
                            const st = await getLiveSessionState().catch(() => null);
                            const currentTitle = st?.lessonTitle;
                            const activeOrFirst = allLiveLessons.find(l => l.title === currentTitle)
                              || allLiveLessons.find(l => l.videoUrl)
                              || allLiveLessons[0]
                              || { title: 'درس تفاعلي مباشر', videoUrl: '', questions: [] };
                            onStartTeacherTheater(activeOrFirst);
                          }
                        }}
                        className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        <Play className="w-4 h-4" />
                        بدء المسرح التفاعلي
                      </button>
                      <button
                        onClick={() => handleCopy(liveTeacherUrl, 'teacher-screen')}
                        className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        {copiedLink === 'teacher-screen' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedLink === 'teacher-screen' ? 'تم نسخ الرابط!' : 'نسخ رابط المسرح'}
                      </button>
                    </div>
                  </div>

                  {/* Card 2: Live Direct Display */}
                  <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-700/80 flex flex-col justify-between">
                    <div>
                      <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center mb-3">
                        <Mic className="w-5 h-5" />
                      </div>
                      <h3 className="font-bold text-white text-base mb-1">شاشة الشرح المباشر والـ PDF</h3>
                      <p className="text-xs text-slate-400 mb-4">
                        شاشة العرض المخصصة للمحاضرات المباشرة لعرض ملف الـ PDF المتزامن، السؤال والعداد، وتوزيع الإجابات.
                      </p>
                    </div>
                    <div className="space-y-2 pt-2 border-t border-slate-800">
                      <button
                        onClick={onOpenLiveDirectDisplay}
                        className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                        فتح شاشة الشرح المباشر
                      </button>
                      <button
                        onClick={() => handleCopy(directDisplayUrl, 'direct-screen')}
                        className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        {copiedLink === 'direct-screen' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedLink === 'direct-screen' ? 'تم نسخ الرابط!' : 'نسخ رابط الشاشة'}
                      </button>
                    </div>
                  </div>

                  {/* Card 3: Quiz Arena Display */}
                  <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-700/80 flex flex-col justify-between">
                    <div>
                      <div className="w-10 h-10 rounded-xl bg-purple-500/20 text-purple-400 flex items-center justify-center mb-3">
                        <Trophy className="w-5 h-5" />
                      </div>
                      <h3 className="font-bold text-white text-base mb-1">ساحة تحدي كويز ومنصة التتويج</h3>
                      <p className="text-xs text-slate-400 mb-4">
                        شاشة الحلبة والتنافس الكبرى مع منصة التتويج ثلاثية الأبعاد، العدادات الحماسية وترتيب المتصدرين.
                      </p>
                    </div>
                    <div className="space-y-2 pt-2 border-t border-slate-800">
                      <button
                        onClick={onOpenQuizArenaDisplay || onOpenLiveDirectDisplay}
                        className="w-full py-2.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        <ExternalLink className="w-4 h-4" />
                        فتح ساحة التحدي Arena
                      </button>
                      <button
                        onClick={() => handleCopy(quizArenaUrl, 'quiz-screen')}
                        className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        {copiedLink === 'quiz-screen' ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        {copiedLink === 'quiz-screen' ? 'تم نسخ الرابط!' : 'نسخ رابط الحلبة'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Student Connection Info */}
              <div className="bg-slate-800/60 border border-slate-700 rounded-3xl p-6">
                <h3 className="font-bold text-white text-base mb-2 flex items-center gap-2">
                  <Users className="w-5 h-5 text-amber-400" />
                  رابط ومشاركة دخول الطلاب
                </h3>
                <p className="text-xs text-slate-400 mb-4">
                  يمكن للطلاب الدخول عبر هواتفهم الذكية أو أجهزتهم اللوحية عبر الرابط أدناه مع إدخال رمز الـ PIN الموحد.
                </p>

                <div className="flex flex-col sm:flex-row items-center gap-3 bg-slate-900 p-3 rounded-2xl border border-slate-700">
                  <span className="font-mono text-xs sm:text-sm text-slate-300 truncate flex-grow px-2" dir="ltr">
                    {studentUrl}
                  </span>
                  <button
                    onClick={() => handleCopy(studentUrl, 'student-link')}
                    className="w-full sm:w-auto px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shrink-0"
                  >
                    {copiedLink === 'student-link' ? <CheckCircle2 className="w-4 h-4 text-emerald-900" /> : <Copy className="w-4 h-4" />}
                    {copiedLink === 'student-link' ? 'تم النسخ!' : 'نسخ رابط الطالب'}
                  </button>
                </div>
              </div>

            </div>
          )}

          {/* TAB 5: SHEETS & DESIGN SETTINGS */}
          {activeTab === 'sheets-design' && (
            <div className="space-y-6 max-w-5xl mx-auto py-4">
              
              {/* Sheets Status and Auto-Setup */}
              <div className="bg-slate-800/60 border border-slate-700 rounded-3xl p-6">
                <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-white flex items-center gap-2">
                      <FileSpreadsheet className="w-5 h-5 text-amber-400" />
                      أوراق Google Sheets المتصلة بالمنظومة
                    </h2>
                    <p className="text-xs text-slate-400">
                      حالة الربط والتهيئة التلقائية لأوراق العمل الخاصة بالأقسام الثلاثة المستخرجة
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {/* Live Classroom Sheet Info */}
                  <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-700">
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-bold text-amber-400 text-sm">الحصص التفاعلية</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 font-mono">Questions-T</span>
                    </div>
                    <p className="text-xs text-slate-400 mb-3">
                      متصل بالورقتين: <br />
                      • <b>Questions-T</b>: لبيانات الدرس وأسئلته التفاعلية <br />
                      • <b>Answers-T</b>: لتسجيل حضور وإجابات الطلاب
                    </p>
                    <div className="text-[11px] text-emerald-400 flex items-center gap-1 font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      مدعوم تلقائياً وجاهز
                    </div>
                  </div>

                  {/* Live Direct Sheet Info */}
                  <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-700">
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-bold text-amber-400 text-sm">شرح مباشر</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-mono">Questions-Live</span>
                    </div>
                    <p className="text-xs text-slate-400 mb-3">
                      متصل بالورقتين: <br />
                      • <b>Questions-Live</b>: لبنك أسئلة المحاضرات <br />
                      • <b>Answers-Live</b>: لنتائج وتصويتات الطلاب
                    </p>
                    <button
                      onClick={handleSetupLiveDirectSheets}
                      disabled={settingUpLiveSheets}
                      className="w-full py-2 rounded-xl bg-amber-600/30 hover:bg-amber-600 text-amber-300 hover:text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${settingUpLiveSheets ? 'animate-spin' : ''}`} />
                      {settingUpLiveSheets ? 'جارٍ التهيئة...' : 'إنشاء وتهيئة الأوراق بالشيت'}
                    </button>
                  </div>

                  {/* Quiz Challenge Sheet Info */}
                  <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-700">
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-bold text-amber-400 text-sm">تحدي كويز</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-500/20 text-purple-300 font-mono">Questions-Qui</span>
                    </div>
                    <p className="text-xs text-slate-400 mb-3">
                      متصل بالورقتين: <br />
                      • <b>Questions-Qui</b>: لأسئلة التحدي والبطولات <br />
                      • <b>Answers-Qui</b>: لنقاط الطلاب ومراكز المتصدرين
                    </p>
                    <button
                      onClick={handleSetupQuizSheets}
                      disabled={settingUpQuizSheets}
                      className="w-full py-2 rounded-xl bg-purple-600/30 hover:bg-purple-600 text-purple-300 hover:text-white font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${settingUpQuizSheets ? 'animate-spin' : ''}`} />
                      {settingUpQuizSheets ? 'جارٍ التهيئة...' : 'إنشاء وتهيئة أوراق التحدي'}
                    </button>
                  </div>

                  {/* PDF Lessons Sheet Info */}
                  <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-700">
                    <div className="flex items-center justify-between mb-2">
                      <span className="font-bold text-amber-400 text-sm">مكتبة عروض PDF</span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono">PDF-Lessons</span>
                    </div>
                    <p className="text-xs text-slate-400 mb-3">
                      متصل بورقة: <br />
                      • <b>PDF-Lessons</b>: لروابط ملفات PDF و Google Drive ورقم صفحة البدء
                    </p>
                    <button
                      onClick={handleSetupPdfSheets}
                      disabled={settingUpPdfSheets}
                      className="w-full py-2 rounded-xl bg-emerald-600/30 hover:bg-emerald-600 text-emerald-300 hover:text-white font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${settingUpPdfSheets ? 'animate-spin' : ''}`} />
                      {settingUpPdfSheets ? 'جارٍ التهيئة...' : 'إنشاء وتهيئة ورقة PDF بالشيت'}
                    </button>
                  </div>

                  {/* Live Subtitles Sheet Info */}
                  <div className="p-4 rounded-2xl bg-slate-900/90 border border-amber-500/40 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold text-amber-400 text-sm">السكربت والترجمة</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 font-mono">Live_Subtitles</span>
                      </div>
                      <p className="text-xs text-slate-400 mb-3">
                        متصل بورقة: <br />
                        • <b>Live_Subtitles</b>: لنصوص المحاضر العربية وترجماتها التايلندية والإنجليزية مرتبطة بصفحات PDF
                      </p>
                    </div>
                    <button
                      onClick={handleSetupLiveSubtitlesSheet}
                      disabled={settingUpSubtitlesSheet}
                      className="w-full py-2 rounded-xl bg-amber-500/25 hover:bg-amber-500 text-amber-300 hover:text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${settingUpSubtitlesSheet ? 'animate-spin' : ''}`} />
                      {settingUpSubtitlesSheet ? 'جارٍ التهيئة...' : 'إنشاء وتهيئة ورقة الترجمة بالشيت'}
                    </button>
                  </div>

                  {/* Admin Access Sheet Info */}
                  <div className="p-4 rounded-2xl bg-slate-900/90 border border-rose-500/40 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold text-amber-400 text-sm">صلاحيات الدخول والأدمن</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 font-mono">Admin</span>
                      </div>
                      <p className="text-xs text-slate-400 mb-3">
                        متصل بورقة: <br />
                        • <b>Admin</b>: الاسم والرقم وصلاحية الدخول للتحكم السريع (<span className="font-mono text-amber-300" dir="ltr">?live=control</span>) ولوحة التحكم (<span className="font-mono text-amber-300" dir="ltr">?Admin=controlroom2026</span>)
                      </p>
                    </div>
                    <button
                      onClick={handleSetupAdminSheet}
                      disabled={settingUpAdminSheet}
                      className="w-full py-2 rounded-xl bg-rose-500/25 hover:bg-rose-500 text-rose-200 hover:text-white font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${settingUpAdminSheet ? 'animate-spin' : ''}`} />
                      {settingUpAdminSheet ? 'جارٍ التهيئة...' : 'إنشاء وتهيئة ورقة Admin بالشيت'}
                    </button>
                  </div>

                  {/* Votes Results Sheet Info */}
                  <div className="p-4 rounded-2xl bg-slate-900/90 border border-emerald-500/40 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold text-amber-400 text-sm">نتائج التصويت المباشر</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-mono">Votes-Results</span>
                      </div>
                      <p className="text-xs text-slate-400 mb-3">
                        متصل بورقة مستقلة: <br />
                        • <b>Votes-Results</b>: لتسجيل جولات التصويت، إجمالي الدخول، المصوّتين، ومن لم يصوّتوا والنتائج
                      </p>
                    </div>
                    <button
                      onClick={handleSetupVotesSheet}
                      disabled={settingUpVotesSheet}
                      className="w-full py-2 rounded-xl bg-emerald-500/25 hover:bg-emerald-500 text-emerald-200 hover:text-white font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${settingUpVotesSheet ? 'animate-spin' : ''}`} />
                      {settingUpVotesSheet ? 'جارٍ التهيئة...' : 'إنشاء وتهيئة ورقة التصويت بالشيت'}
                    </button>
                  </div>
                </div>
              </div>

              {/* Admin & Home Access Permissions Table & Sync */}
              <AdminAccessManagerPanel
                onNotice={(text, type) => setNotice({ text, type })}
              />

              {/* Advanced Settings & Header Customization */}
              <div className="bg-slate-800/60 border border-slate-700 rounded-3xl p-6">
                <SettingsPanel 
                  onClose={() => setActiveTab('live')}
                  onSave={(newUrl) => {
                    setNotice({ text: 'تم حفظ إعدادات الرابط بنجاح! ⚡', type: 'success' });
                  }}
                />
              </div>

            </div>
          )}

          {/* TAB: TRANSLATION & LOCALIZATION (مركز إدارة الترجمة واللغات) */}
          {activeTab === 'translations' && (
            <div className="py-2">
              <TranslationEditor onClose={() => setActiveTab('live')} />
            </div>
          )}

          {/* TAB: ATTENDANCE ARCHIVE VIEWER */}
          {activeTab === 'archive' && (
            <div className="py-2">
              <AttendanceArchivePage
                refreshTrigger={archiveRefreshTick}
                onOpenArchiveAndCleanModal={() => setShowArchiveModal(true)}
              />
            </div>
          )}

          {/* TAB: GEMINI API QUOTA & USAGE MONITOR */}
          {activeTab === 'ai-usage' && (
            <div className="py-2">
              <GeminiUsageMonitorPanel />
            </div>
          )}

        </div>

        <ArchiveAndCleanModal
          isOpen={showArchiveModal}
          onClose={() => setShowArchiveModal(false)}
          sessionState={liveSessionState}
          onCompleted={({ courseLabel }) => {
            setArchiveRefreshTick((n) => n + 1);
            setNotice({ text: `تمت أرشفة وتنظيف دورة "${courseLabel}" بنجاح!`, type: 'success' });
          }}
        />

      </div>

      {/* Global Floating Smart Chat Notice across all tabs */}
      <AnimatePresence>
        {floatingChatNotice.visible && (
          <motion.div
            initial={{ opacity: 0, y: 50, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 50, scale: 0.9 }}
            className="fixed bottom-6 left-6 z-[9999] max-w-sm w-full bg-slate-900/95 border-2 border-indigo-500/80 rounded-2xl p-4 shadow-2xl backdrop-blur-xl text-right text-white"
            dir="rtl"
          >
            <div className="flex items-start justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <span className="relative flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-indigo-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-indigo-500"></span>
                </span>
                <span className="text-xs font-black text-indigo-300">
                  رسالة جديدة من الطالب ({floatingChatNotice.senderName})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFloatingChatNotice(prev => ({ ...prev, visible: false }))}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-xs text-slate-200 bg-slate-950/60 p-2.5 rounded-xl border border-slate-800 line-clamp-2 mb-3">
              "{floatingChatNotice.text}"
            </p>

            <div className="flex items-center gap-2">
              <a
                href="?mode=chat"
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setFloatingChatNotice(prev => ({ ...prev, visible: false }))}
                className="flex-1 py-1.5 px-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 shadow-md shadow-indigo-600/30 cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>فتح في صفحة مستقلة</span>
              </a>
              <button
                type="button"
                onClick={() => setFloatingChatNotice(prev => ({ ...prev, visible: false }))}
                className="py-1.5 px-3 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                إغلاق
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
