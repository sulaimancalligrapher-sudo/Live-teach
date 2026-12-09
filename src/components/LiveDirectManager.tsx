import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Mic,
  MessageSquare,
  Users,
  QrCode,
  Copy,
  Check,
  RefreshCw,
  Plus,
  Play,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Trash2,
  Edit,
  Save,
  Clock,
  Sparkles,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  ListVideo,
  Eye,
  EyeOff,
  Flame,
  Award,
  BarChart3,
  Tv,
  X,
  FileSpreadsheet,
  Download,
  Search,
  Filter,
  Send,
  Radio,
  Share2,
  Power,
  ShieldAlert,
  Image as ImageIcon,
  BookOpen,
  FileText,
  Layers,
  Upload,
  Trophy,
  RotateCcw,
  Globe,
  ShieldCheck,
  Lock,
  Unlock,
  Captions,
} from 'lucide-react';
import {
  LiveDirectLessonRow,
  LiveDirectQuestionItem,
  LiveDirectAnswerRecord,
  LiveSessionState,
  LivePdfItem,
  ScriptSubtitleLine,
  evaluateLiveAnswer,
  normalizeArabicText,
} from '../types';
import {
  fetchLiveQuestionsDirect,
  saveLiveLessonDirect,
  fetchLiveAnswersDirect,
  recordLiveAnswersBatchDirect,
  subscribeToLiveSession,
  getLiveSessionState,
  initLiveSession,
  triggerLiveQuestion,
  revealLiveAnswer,
  finishLiveSession,
  resetLiveSession,
  updateLivePin,
  returnToLiveExplanation,
  deleteStudentMessage,
  replyToStudentMessage,
  clearAllStudentMessages,
  sendTeacherBroadcastMessage,
  toggleShowChatInRoom,
  toggleShowPinInRoom,
  toggleShowQrInRoom,
  toggleShowConnectedCountInRoom,
  toggleShowOptionCountsInRoom,
  toggleShowStudentTextAnswersInRoom,
  leaveLiveSession,
  formatSecondsToTime,
  formatDriveImageUrl,
  setupLiveDirectSheetsApi,
  startLiveProgram,
  endLiveProgram,
  getSavedPdfLessons,
  savePdfLessons,
  fetchPdfLessonsFromSheet,
  toggleLiveAccessMode,
  savePdfLessonToSheet,
  setupPdfLessonsSheetApi,
  formatPdfEmbedUrl,
  updateLivePdfState,
  toggleShowPdfInRoom,
  toggleShowPdfToStudents,
  updateLivePdfLaser,
  updateLivePdfAnnotations,
  savePdfToIndexedDB,
  getPdfFromIndexedDB,
  uploadPdfToServer,
  deletePdfFromIndexedDB,
  clearConnectedStudents,
  clearSessionAnswersMemory,
  recordLiveAnswersBatchT,
  clearLiveDirectLessonAnswers,
  clearLiveAnswersSheetDirect,
  subscribeToScriptSubtitles,
  updateLiveSubtitleState,
  setActiveScriptLine,
} from '../api';
import LiveChatModal from './LiveChatModal';
import { NativePdfViewer } from './NativePdfViewer';
import QuizManagerPanel from './QuizManagerPanel';
import { showAppConfirm } from './AppDialog';
import {
  dispatchProgramStartTelegramNotifications,
  finalizeAttendanceAndSendEndTelegram,
  syncAttendanceRosterForSession,
  validateSpokeProgramSelection,
} from '../lib/attendanceTelegramUtils';

interface LiveDirectManagerProps {
  onOpenDisplayScreen?: () => void;
  onBackToAdmin?: () => void;
  embeddedView?: 'full' | 'broadcast' | 'pdf';
}

export default function LiveDirectManager({
  onOpenDisplayScreen,
  onBackToAdmin,
  embeddedView = 'full',
}: LiveDirectManagerProps) {
  // Main tabs: 1- إعدادات التدريس والتحكم المباشر | 2- أدوات التعليم | 3- أسئلة الشيت | 4- سجل الإجابات
  const [activeTab, setActiveTab] = useState<'teaching' | 'tools' | 'questions' | 'answers'>('teaching');
  const [showSheetsAnswersTable, setShowSheetsAnswersTable] = useState(false);

  // Lessons and Answers
  const [lessons, setLessons] = useState<LiveDirectLessonRow[]>([]);
  const [answers, setAnswers] = useState<LiveDirectAnswerRecord[]>([]);
  const [loadingLessons, setLoadingLessons] = useState(false);
  const [loadingAnswers, setLoadingAnswers] = useState(false);
  const [searchLessons, setSearchLessons] = useState('');
  const [searchAnswers, setSearchAnswers] = useState('');

  // Real-time Session State
  const [sessionState, setSessionState] = useState<LiveSessionState | null>(null);
  const [selectedLessonTitle, setSelectedLessonTitle] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('selected_direct_lesson_title') || '';
    }
    return '';
  });
  const [copiedPin, setCopiedPin] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [isRegeneratingPin, setIsRegeneratingPin] = useState(false);
  const [isResettingSession, setIsResettingSession] = useState(false);
  const [isFinishingSession, setIsFinishingSession] = useState(false);
  const [isTogglingProgram, setIsTogglingProgram] = useState(false);
  const [showEndConfirmModal, setShowEndConfirmModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showChatModal, setShowChatModal] = useState(false);
  const [notice, setNotice] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Persistent Smart Floating Chat Notice (single banner that updates count, only dismisses on manual click)
  const [floatingChatNotice, setFloatingChatNotice] = useState<{
    visible: boolean;
    count: number;
    latestSender: string;
    latestText: string;
  }>({ visible: false, count: 0, latestSender: '', latestText: '' });

  const lastKnownMsgCountRef = useRef(0);

  useEffect(() => {
    const msgs = sessionState?.messages || [];
    if (msgs.length > lastKnownMsgCountRef.current) {
      const newCount = msgs.length - lastKnownMsgCountRef.current;
      const latestMsg = msgs[msgs.length - 1];
      if (latestMsg && !latestMsg.senderName.includes('الأستاذ')) {
        setFloatingChatNotice(prev => ({
          visible: true,
          count: prev.visible ? prev.count + newCount : newCount,
          latestSender: latestMsg.senderName || 'طالب',
          latestText: latestMsg.text || 'أرسل رسالة جديدة',
        }));
      }
    }
    lastKnownMsgCountRef.current = msgs.length;
  }, [sessionState?.messages]);

  // Program active state
  const isProgramRunning = Boolean(sessionState?.isProgramActive);

  // Lesson Editor Modal State
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingLesson, setEditingLesson] = useState<LiveDirectLessonRow | null>(null);
  const [isSavingLesson, setIsSavingLesson] = useState(false);

  // Dynamic on-the-fly teacher timer when launching questions (default 30s)
  const [launchTimerDuration, setLaunchTimerDuration] = useState<number>(30);

  // Teaching Active Question preview
  const [previewQuestionIndex, setPreviewQuestionIndex] = useState<number>(0);

  // Room projector visibility update states
  const [isUpdatingPinVisibility, setIsUpdatingPinVisibility] = useState(false);
  const [isUpdatingQrVisibility, setIsUpdatingQrVisibility] = useState(false);
  const [isUpdatingConnectedCountVisibility, setIsUpdatingConnectedCountVisibility] = useState(false);
  const [isUpdatingChatVisibility, setIsUpdatingChatVisibility] = useState(false);
  const [isUpdatingOptionCountsVisibility, setIsUpdatingOptionCountsVisibility] = useState(false);
  const [isUpdatingStudentAnswersVisibility, setIsUpdatingStudentAnswersVisibility] = useState(false);

  // Student list search & Unanswered filter
  const [studentSearch, setStudentSearch] = useState('');
  const [filterUnansweredOnly, setFilterUnansweredOnly] = useState(false);

  // PDF Lessons & Educational Tools State
  const [pdfLessons, setPdfLessons] = useState<LivePdfItem[]>(() => getSavedPdfLessons());
  const [isUpdatingPdfVisibility, setIsUpdatingPdfVisibility] = useState(false);
  const [isUpdatingPdfToStudents, setIsUpdatingPdfToStudents] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [editingPdfItem, setEditingPdfItem] = useState<LivePdfItem | null>(null);
  const [pdfFormTitle, setPdfFormTitle] = useState('');
  const [pdfFormUrl, setPdfFormUrl] = useState('');
  const [pdfFormDescription, setPdfFormDescription] = useState('');
  const [activePdfPreviewPage, setActivePdfPreviewPage] = useState(1);
  const [isSyncingPdfSheet, setIsSyncingPdfSheet] = useState(false);
  const [isSettingUpPdfSheet, setIsSettingUpPdfSheet] = useState(false);

  // File Upload State & Laser throttle ref
  const [isUploadingPdf, setIsUploadingPdf] = useState(false);
  const [pdfUploadTab, setPdfUploadTab] = useState<'upload' | 'drive'>('upload');
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [driveFolderId, setDriveFolderId] = useState('');
  const laserThrottleRef = useRef<number>(0);
  const lastLaserSentRef = useRef<{ x: number; y: number; active: boolean; isDrawing?: boolean } | null>(null);

  // Script Subtitles quick catalog for active PDF page
  const [scriptLines, setScriptLines] = useState<ScriptSubtitleLine[]>([]);
  useEffect(() => {
    const unsub = subscribeToScriptSubtitles((incoming) => {
      setScriptLines(incoming);
    });
    return () => unsub();
  }, []);
  const livePdfBroadcastChannelRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        livePdfBroadcastChannelRef.current = new BroadcastChannel('vidless_live_pdf_channel');
      } catch {}
      return () => {
        livePdfBroadcastChannelRef.current?.close();
      };
    }
  }, []);

  // Handle local PDF file selection & IndexedDB persistence
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      showNotice('يرجى اختيار ملف بصيغة PDF فقط', 'error');
      return;
    }

    setUploadedFile(file);
    if (!pdfFormTitle.trim()) {
      setPdfFormTitle(file.name.replace(/\.[^/.]+$/, ''));
    }
  };

  // Realtime laser move & live pen drawing indicator transmitter (instant local BroadcastChannel + throttled Firebase)
  const handleLaserMove = useCallback(async (laser: { x: number; y: number; active: boolean; timestamp: number; tool?: 'laser' | 'pen' | 'highlighter'; color?: string; isDrawing?: boolean } | null) => {
    // 1. Instant local broadcast (0ms delay for dual monitor / local projector tabs)
    if (livePdfBroadcastChannelRef.current) {
      try {
        livePdfBroadcastChannelRef.current.postMessage({ type: 'laser', laser });
      } catch {}
    }

    // 2. Firebase cloud update (throttled & deduplicated to conserve Firestore write units)
    const now = Date.now();
    if (!laser) {
      lastLaserSentRef.current = null;
      await updateLivePdfLaser(null);
      return;
    }
    const prev = lastLaserSentRef.current;
    const movedEnough =
      !prev ||
      prev.active !== laser.active ||
      prev.isDrawing !== laser.isDrawing ||
      Math.abs(prev.x - laser.x) > 0.015 ||
      Math.abs(prev.y - laser.y) > 0.015;
    if (movedEnough && now - laserThrottleRef.current > 450) {
      laserThrottleRef.current = now;
      lastLaserSentRef.current = {
        x: laser.x,
        y: laser.y,
        active: laser.active,
        isDrawing: laser.isDrawing,
      };
      await updateLivePdfLaser(laser);
    }
  }, []);

  // Realtime annotations update with optimistic local state & server sync
  const handleAnnotationsChange = useCallback(async (annotations: Record<number, Array<{
    type: 'pen' | 'highlighter';
    color: string;
    width: number;
    points: Array<{ x: number; y: number }>;
  }>>) => {
    // Optimistically update manager state so drawings and clear actions never bounce back
    setSessionState((prev) => prev ? { ...prev, pdfAnnotations: annotations } : prev);

    if (livePdfBroadcastChannelRef.current) {
      try {
        livePdfBroadcastChannelRef.current.postMessage({
          type: 'annotations',
          annotations,
          updatedAt: Date.now(),
        });
      } catch {}
    }
    await updateLivePdfAnnotations(annotations);
  }, []);

  // Toggle PDF in projector room
  const handleTogglePdfVisibility = async (show: boolean) => {
    setIsUpdatingPdfVisibility(true);
    try {
      const res = await toggleShowPdfInRoom(show);
      if (res.success && res.state) {
        setSessionState(res.state);
        showNotice(show ? 'تم إظهار ملف الـ PDF في شاشة العرض ' : 'تم إخفاء ملف الـ PDF من شاشة العرض');
      }
    } catch (e) {
      showNotice('حدث خطأ أثناء تعديل ظهور ملف الـ PDF', 'error');
    } finally {
      setIsUpdatingPdfVisibility(false);
    }
  };

  // Toggle PDF on student mobile/tablet screens
  const handleTogglePdfToStudents = async (show: boolean) => {
    setIsUpdatingPdfToStudents(true);
    try {
      if (show && sessionState?.pdfUrl) {
        const fileId = sessionState.pdfUrl.replace(/^local:\/\//, '');
        try {
          const record = await getPdfFromIndexedDB(fileId);
          if (record && record.data) {
            await uploadPdfToServer(fileId, sessionState.pdfTitle || 'pdf', record.data);
          }
        } catch (syncErr) {
          console.warn('PDF server sync check:', syncErr);
        }
      }

      const res = await toggleShowPdfToStudents(show);
      if (res.success && res.state) {
        setSessionState(res.state);
        showNotice(show ? 'تم إظهار ومزامنة ملف الـ PDF في أجهزة الطلاب ' : 'تم إخفاء ملف الـ PDF من أجهزة الطلاب ');
      }
    } catch (e) {
      showNotice('حدث خطأ أثناء تعديل ظهور ملف الـ PDF للطلاب', 'error');
    } finally {
      setIsUpdatingPdfToStudents(false);
    }
  };

  // Select and activate PDF lesson for presentation
  const handleSelectPdfLesson = async (lesson: LivePdfItem) => {
    setIsUpdatingPdfVisibility(true);
    try {
      const finalPdfUrl = lesson.storageType === 'file' ? (lesson.url || `local://${lesson.id}`) : formatPdfEmbedUrl(lesson.url || '');

      // If local file, ensure it's synced to the server so projector / student devices can access it
      if (lesson.storageType === 'file') {
        const fileId = (lesson.url || lesson.id).replace(/^local:\/\//, '');
        try {
          const record = await getPdfFromIndexedDB(fileId);
          if (record && record.data) {
            await uploadPdfToServer(fileId, lesson.title, record.data);
          }
        } catch (syncErr) {
          console.warn('PDF server sync warning:', syncErr);
        }
      }

      const res = await updateLivePdfState({
        showPdfInRoom: true,
        pdfUrl: finalPdfUrl,
        pdfTitle: lesson.title,
        pdfPage: 1,
      });
      if (res.success && res.state) {
        setSessionState(res.state);
        setActivePdfPreviewPage(1);
        showNotice(`تم تفعيل وعرض ملف "${lesson.title}" بشاشة البروجكتر `);
      }
    } catch (e) {
      showNotice('تعذر تحديث ملف الـ PDF في الجلسة المباشرة', 'error');
    } finally {
      setIsUpdatingPdfVisibility(false);
    }
  };

  // Stepper for PDF Page
  const handlePdfPageChange = async (newPage: number) => {
    if (newPage < 1) return;
    setActivePdfPreviewPage(newPage);
    try {
      const res = await updateLivePdfState({ pdfPage: newPage });
      if (res.success && res.state) {
        setSessionState(res.state);
      }
    } catch (e) {
      console.error('Failed to change page', e);
    }
  };

  // Open PDF modal for adding
  const handleOpenAddPdfModal = () => {
    setEditingPdfItem(null);
    setPdfFormTitle('');
    setPdfFormUrl('');
    setPdfFormDescription('');
    setUploadedFile(null);
    setPdfUploadTab('upload');
    setIsPdfModalOpen(true);
  };

  // Open PDF modal for editing
  const handleOpenEditPdfModal = (item: LivePdfItem) => {
    setEditingPdfItem(item);
    setPdfFormTitle(item.title);
    setPdfFormUrl(item.url || '');
    setPdfFormDescription(item.description || '');
    setUploadedFile(null);
    setPdfUploadTab(item.storageType === 'file' ? 'upload' : 'drive');
    setIsPdfModalOpen(true);
  };

  // Save PDF item (Local File or Drive link)
  const handleSavePdfItem = async () => {
    if (!pdfFormTitle.trim()) {
      showNotice('يرجى كتابة عنوان ملف الـ PDF / موضوع الدرس', 'error');
      return;
    }

    setIsUploadingPdf(true);

    try {
      let updatedList: LivePdfItem[];

      if (editingPdfItem) {
        let finalUrl = editingPdfItem.url;
        let storageType = editingPdfItem.storageType || 'url';

        if (uploadedFile) {
          const fileId = `file_${Date.now()}`;
          await savePdfToIndexedDB(fileId, uploadedFile.name, uploadedFile);
          finalUrl = `local://${fileId}`;
          storageType = 'file';
        } else if (pdfUploadTab === 'drive') {
          finalUrl = pdfFormUrl.trim();
          storageType = 'url';
        }

        updatedList = pdfLessons.map(p =>
          p.id === editingPdfItem.id
            ? {
                ...p,
                title: pdfFormTitle.trim(),
                url: finalUrl,
                storageType,
                description: pdfFormDescription.trim(),
                driveFileId: driveFolderId.trim() || p.driveFileId,
              }
            : p
        );
        showNotice('تم تعديل بيانات ملف الـ PDF بنجاح ');
      } else {
        // Adding new item
        let finalUrl = '';
        let storageType: 'file' | 'url' = 'url';
        const fileId = `pdf_${Date.now()}`;

        if (pdfUploadTab === 'upload') {
          if (!uploadedFile) {
            showNotice('يرجى اختيار ملف PDF من جهازك أولاً', 'error');
            setIsUploadingPdf(false);
            return;
          }
          await savePdfToIndexedDB(fileId, uploadedFile.name, uploadedFile);
          finalUrl = `local://${fileId}`;
          storageType = 'file';
        } else {
          if (!pdfFormUrl.trim()) {
            showNotice('يرجى وضع رابط ملف PDF أو معرف Google Drive', 'error');
            setIsUploadingPdf(false);
            return;
          }
          finalUrl = pdfFormUrl.trim();
          storageType = 'url';
        }

        const newItem: LivePdfItem = {
          id: fileId,
          title: pdfFormTitle.trim(),
          url: finalUrl,
          storageType,
          description: pdfFormDescription.trim(),
          driveFileId: driveFolderId.trim() || undefined,
          addedAt: Date.now(),
        };
        updatedList = [newItem, ...pdfLessons];
        showNotice('تمت إضافة ملف الـ PDF وتجهيزه للعرض الفوري بنجاح ');
      }

      setPdfLessons(updatedList);
      savePdfLessons(updatedList);
      setIsPdfModalOpen(false);

      // Persist to Google Sheet (PDF-Lessons) if it has a URL
      const itemToSync = editingPdfItem 
        ? updatedList.find(p => p.id === editingPdfItem.id)
        : updatedList[0];
      if (itemToSync && itemToSync.url && !itemToSync.url.startsWith('local://')) {
        savePdfLessonToSheet({
          title: itemToSync.title,
          url: itemToSync.url,
          description: itemToSync.description || '',
          page: 1,
          rowIndex: itemToSync.rowIndex,
        }).catch(e => console.warn('Sync to PDF-Lessons sheet note:', e));
      }
    } catch (err: any) {
      console.error('Error saving PDF:', err);
      showNotice('حدث خطأ أثناء حفظ ملف الـ PDF', 'error');
    } finally {
      setIsUploadingPdf(false);
    }
  };

  // Delete PDF item
  const handleDeletePdfItem = async (id: string) => {
    const ok = await showAppConfirm('هل أنت متأكد من حذف هذا الملف من قائمة أدوات التعليم؟', 'حذف ملف التعليم', 'danger', 'نعم، حذف');
    if (!ok) return;
    const target = pdfLessons.find(p => p.id === id);
    if (target?.storageType === 'file') {
      await deletePdfFromIndexedDB(id);
    }
    const updated = pdfLessons.filter(p => p.id !== id);
    setPdfLessons(updated);
    savePdfLessons(updated);
    showNotice('تم حذف الملف من القائمة');
  };

  // Notice timer
  const showNotice = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setNotice({ text, type });
    setTimeout(() => setNotice(null), 4000);
  };

  // Load Lessons from Questions-Live
  const loadLessons = async () => {
    setLoadingLessons(true);
    try {
      const data = await fetchLiveQuestionsDirect();
      setLessons(data);
    } catch (err) {
      console.error('Error loading Questions-Live:', err);
      showNotice('تعذر جلب أسئلة ورقة Questions-Live', 'error');
    } finally {
      setLoadingLessons(false);
    }
  };

  // Load Answers from Answers-Live
  const loadAnswers = async () => {
    setLoadingAnswers(true);
    try {
      const data = await fetchLiveAnswersDirect();
      setAnswers(data);
    } catch (err) {
      console.error('Error loading Answers-Live:', err);
      showNotice('تعذر جلب إجابات ورقة Answers-Live', 'error');
    } finally {
      setLoadingAnswers(false);
    }
  };

  // Load PDF Lessons from PDF-Lessons sheet
  const loadPdfLessons = async (showToast: boolean = false) => {
    setIsSyncingPdfSheet(true);
    try {
      const res = await fetchPdfLessonsFromSheet();
      if (res.success && res.data) {
        setPdfLessons(res.data);
        if (showToast) showNotice('تمت مزامنة عروض الـ PDF من ورقة PDF-Lessons بنجاح! ');
      } else if (showToast) {
        showNotice(res.message || 'تعذر القراءة من الشيت، تم استخدام الملفات المحفوظة محلياً', 'info');
      }
    } catch (err) {
      if (showToast) showNotice('تعذر الاتصال بالشيت لمزامنة ملفات الـ PDF', 'error');
    } finally {
      setIsSyncingPdfSheet(false);
    }
  };

  // Setup PDF-Lessons sheet
  const handleSetupPdfSheet = async () => {
    setIsSettingUpPdfSheet(true);
    try {
      const res = await setupPdfLessonsSheetApi();
      if (res.success) {
        showNotice(res.message || 'تمت تهيئة ورقة PDF-Lessons بنجاح! ');
        await loadPdfLessons();
      } else {
        showNotice(res.message || 'فشلت التهيئة، تأكد من ربط الشيت', 'error');
      }
    } catch (err: any) {
      showNotice(err.message || 'حدث خطأ أثناء التهيئة', 'error');
    } finally {
      setIsSettingUpPdfSheet(false);
    }
  };

  // Initial load
  useEffect(() => {
    loadLessons();
    loadAnswers();
    loadPdfLessons();
  }, []);

  // Listen to Firebase Live Session updates
  useEffect(() => {
    const unsubscribe = subscribeToLiveSession((s) => {
      if (s) {
        setSessionState(s);
      }
    });
    return () => unsubscribe();
  }, []);

  // Filter lessons
  const filteredLessons = useMemo(() => {
    if (!searchLessons.trim()) return lessons;
    const q = searchLessons.trim().toLowerCase();
    return lessons.filter(l => l.title.toLowerCase().includes(q));
  }, [lessons, searchLessons]);

  // Filter answers
  const filteredAnswers = useMemo(() => {
    if (!searchAnswers.trim()) return answers;
    const q = searchAnswers.trim().toLowerCase();
    return answers.filter(a =>
      (a.studentName || a.username || '').toLowerCase().includes(q) ||
      (a.sheetNumber || '').toLowerCase().includes(q) ||
      (a.lessonTitle || '').toLowerCase().includes(q)
    );
  }, [answers, searchAnswers]);

  // Keep selectedLessonTitle in sync if loaded empty
  useEffect(() => {
    if (!selectedLessonTitle) {
      if (sessionState?.directLessonTitle) {
        setSelectedLessonTitle(sessionState.directLessonTitle);
      } else if (sessionState?.mode === 'direct' && sessionState?.lessonTitle) {
        setSelectedLessonTitle(sessionState.lessonTitle);
      }
    }
  }, [sessionState?.directLessonTitle, sessionState?.mode, sessionState?.lessonTitle, selectedLessonTitle]);

  // Currently active lesson in teaching tab
  const activeLesson = useMemo(() => {
    const title = selectedLessonTitle || sessionState?.directLessonTitle || (sessionState?.mode === 'direct' ? sessionState?.lessonTitle : '') || (lessons.length > 0 ? lessons[0].title : '');
    if (!title) return null;
    return lessons.find(l => l.title === title) || lessons[0] || null;
  }, [lessons, selectedLessonTitle, sessionState?.directLessonTitle, sessionState?.lessonTitle, sessionState?.mode]);

  // Student Join Link and QR
  const effectivePin = sessionState?.sessionPin ? sessionState.sessionPin.trim() : '';
  const studentJoinUrl = typeof window !== 'undefined'
    ? `${window.location.origin}/?page=live-student${effectivePin ? `&pin=${encodeURIComponent(effectivePin)}` : ''}`
    : '';
  const qrCodeUrl = `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(studentJoinUrl)}`;

  // Copy PIN
  const handleCopyPin = () => {
    if (!effectivePin) return;
    navigator.clipboard.writeText(effectivePin);
    setCopiedPin(true);
    setTimeout(() => setCopiedPin(false), 2000);
  };

  // Copy Student Link
  const handleCopyLink = () => {
    if (!studentJoinUrl) return;
    navigator.clipboard.writeText(studentJoinUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // Regenerate PIN
  const handleRegeneratePin = async () => {
    setIsRegeneratingPin(true);
    try {
      const res = await updateLivePin();
      if (res.success && res.pin) {
        showNotice(`تم توليد رمز حضور جديد: ${res.pin}`, 'success');
      }
    } catch {
      showNotice('فشل توليد رمز جديد', 'error');
    } finally {
      setIsRegeneratingPin(false);
    }
  };

  // Toggle PIN display on projector display room screen
  const handleTogglePinVisibility = async (show: boolean) => {
    setIsUpdatingPinVisibility(true);
    try {
      const res = await toggleShowPinInRoom(show);
      if (res.success && res.state) setSessionState(res.state);
    } catch (e) {
      console.error('Failed to toggle PIN visibility in room:', e);
    } finally {
      setIsUpdatingPinVisibility(false);
    }
  };

  // Toggle QR code display on projector display room screen
  const handleToggleQrVisibility = async (show: boolean) => {
    setIsUpdatingQrVisibility(true);
    try {
      const res = await toggleShowQrInRoom(show);
      if (res.success && res.state) setSessionState(res.state);
    } catch (e) {
      console.error('Failed to toggle QR visibility in room:', e);
    } finally {
      setIsUpdatingQrVisibility(false);
    }
  };

  // Toggle connected students count on projector display room screen
  const handleToggleConnectedCountVisibility = async (show: boolean) => {
    setIsUpdatingConnectedCountVisibility(true);
    try {
      const res = await toggleShowConnectedCountInRoom(show);
      if (res.success && res.state) setSessionState(res.state);
    } catch (e) {
      console.error('Failed to toggle connected count visibility in room:', e);
    } finally {
      setIsUpdatingConnectedCountVisibility(false);
    }
  };

  // Reset / Clear connected students list
  const handleClearConnectedStudents = async () => {
    const ok = await showAppConfirm('هل تريد تصفير وتنظيف قائمة الطلاب المتصلين بالقاعة؟', 'تصفير الحضور', 'warning', 'نعم، تصفير');
    if (!ok) return;
    try {
      await clearConnectedStudents();
      showNotice('تم تصفير وتنظيف قائمة الطلاب المتصلين بنجاح ');
    } catch (e: any) {
      showNotice('فشل تصفير القائمة: ' + (e?.message || ''), 'error');
    }
  };

  // Toggle chat modal on projector display room screen
  const handleToggleChatVisibility = async (show: boolean) => {
    setIsUpdatingChatVisibility(true);
    try {
      const res = await toggleShowChatInRoom(show);
      if (res.success && res.state) setSessionState(res.state);
    } catch (e) {
      console.error('Failed to toggle chat visibility in room:', e);
    } finally {
      setIsUpdatingChatVisibility(false);
    }
  };

  // Toggle option vote counts on projector display room screen
  const handleToggleOptionCountsVisibility = async (show: boolean) => {
    setIsUpdatingOptionCountsVisibility(true);
    try {
      const res = await toggleShowOptionCountsInRoom(show);
      if (res.success && res.state) setSessionState(res.state);
    } catch (e) {
      console.error('Failed to toggle option counts visibility:', e);
    } finally {
      setIsUpdatingOptionCountsVisibility(false);
    }
  };

  // Toggle student text answers on projector display room screen
  const handleToggleStudentAnswersVisibility = async (show: boolean) => {
    setIsUpdatingStudentAnswersVisibility(true);
    try {
      const res = await toggleShowStudentTextAnswersInRoom(show);
      if (res.success && res.state) setSessionState(res.state);
    } catch (e) {
      console.error('Failed to toggle student answers visibility:', e);
    } finally {
      setIsUpdatingStudentAnswersVisibility(false);
    }
  };

  // Remove a student from live session
  const handleRemoveStudent = async (username: string, sheetNumber?: string) => {
    const ok = await showAppConfirm(`هل أنت متأكد من حذف الطالب "${username}" من الحصة المباشرة؟`, 'حذف طالب من الحصة', 'danger', 'نعم، حذف');
    if (!ok) return;
    try {
      await leaveLiveSession(username, sheetNumber);
      showNotice(`تم إخراج الطالب ${username} من الحصة بنجاح`, 'info');
    } catch (err: any) {
      console.error('Failed to remove student:', err);
      showNotice('تعذر حذف الطالب', 'error');
    }
  };

  // Reset Session (cleans memory for current direct lecture lesson so questions return fresh)
  const handleResetSession = async () => {
    const ok = await showAppConfirm(
      `هل تريد تصفير ومسح ذاكرة إجابات موضوع "${selectedLessonTitle || 'الحصة المباشرة'}" بالكامل من الخادم؟`,
      'تصفير ذاكرة الشرح المباشر',
      'warning',
      'نعم، تصفير الذاكرة'
    );
    if (!ok) return;

    setIsResettingSession(true);
    try {
      const res = await clearLiveDirectLessonAnswers(selectedLessonTitle);
      if (res && res.state) {
        setSessionState(res.state);
      }
      // Also clear all PDF annotations/drawings across all pages on RAM reset
      try {
        await updateLivePdfAnnotations({});
        if (livePdfBroadcastChannelRef.current) {
          livePdfBroadcastChannelRef.current.postMessage({
            type: 'annotations',
            annotations: {},
            updatedAt: Date.now(),
          });
        }
        setSessionState((prev) => prev ? { ...prev, pdfAnnotations: {} } : prev);
      } catch {}

      showNotice(`تم تصفير ومسح ذاكرة إجابات موضوع "${selectedLessonTitle || 'الحصة'}" ورسومات الـ PDF بالكامل بنجاح`, 'info');
      await loadAnswers().catch(() => {});
    } catch {
      showNotice('فشل تصفير الجلسة', 'error');
    } finally {
      setIsResettingSession(false);
    }
  };

  const [isClearingAnswersSheetDirect, setIsClearingAnswersSheetDirect] = useState(false);
  const handleClearAnswersSheetDirect = async () => {
    const ok = await showAppConfirm(
      'هل أنت متأكد من مسح وتصفير جميع إجابات ورقة Answers-Live بالكامل؟ سيتم تفريغ الورقة وتصفير الجدول.',
      'مسح سجل إجابات Answers-Live',
      'danger',
      'نعم، مسح السجل'
    );
    if (!ok) return;

    setIsClearingAnswersSheetDirect(true);
    try {
      setAnswers([]);
      const res = await clearLiveAnswersSheetDirect();
      if (res && res.success) {
        showNotice(res.message || 'تم تفريغ ومسح ورقة Answers-Live بنجاح ', 'success');
      } else {
        showNotice('تم مسح السجل محلياً بنجاح', 'info');
      }
      await loadAnswers().catch(() => {});
    } catch {
      showNotice('فشل مسح السجل', 'error');
    } finally {
      setIsClearingAnswersSheetDirect(false);
    }
  };

  // Setup / verify sheets in Google Spreadsheet
  const [isSettingUpSheets, setIsSettingUpSheets] = useState(false);
  const handleSetupSheets = async () => {
    setIsSettingUpSheets(true);
    try {
      const res = await setupLiveDirectSheetsApi();
      if (res.success) {
        showNotice(res.message || 'تم تهيئة وتأكيد أوراق Questions-Live و Answers-Live بنجاح في الشيت! ', 'success');
        loadLessons();
        loadAnswers();
      } else {
        showNotice(res.message || 'تعذر تهيئة الأوراق في الشيت', 'error');
      }
    } catch (err: any) {
      showNotice(err.message || 'حدث خطأ أثناء تهيئة الأوراق', 'error');
    } finally {
      setIsSettingUpSheets(false);
    }
  };

  // Program Lifecycle: Start (generates PIN, opens room) / End (expels students, ends session)
  const handleToggleProgram = async () => {
    if (isProgramRunning) {
      setShowEndConfirmModal(true);
      return;
    }

    const check = validateSpokeProgramSelection(sessionState);
    if (check.needsConfirmation) {
      const proceed = await showAppConfirm(
        check.message,
        'تأكيد البرنامج والفصل',
        'warning',
        'بدء البرنامج الآن',
        'تراجع للتعديل'
      );
      if (!proceed) return;
    }

    setIsTogglingProgram(true);
    try {
      const res = await startLiveProgram();
      if (res.success && res.pin) {
        if (selectedLessonTitle) {
          await initLiveSession({
            lessonTitle: selectedLessonTitle,
            mode: 'direct',
            explanationText: `موضوع الحصة: ${selectedLessonTitle}`,
            timeLimit: 30,
            showResult: 'نعم',
          });
        }
        showNotice(`تم بدء الحصة المباشرة بنجاح! رمز الحضور للطلاب هو (${res.pin}) `, 'success');
        if (res.state) {
          void syncAttendanceRosterForSession({
            stateSnapshot: res.state,
          }).catch(() => {});
          void dispatchProgramStartTelegramNotifications({
            stateSnapshot: res.state,
            pinOverride: res.pin,
            onNotice: (txt, tp) => showNotice(txt, tp || 'info'),
          }).catch(() => {});
        }
      }
    } catch (e: any) {
      console.error('Failed to start live session:', e);
      showNotice('تعذر بدء الحصة: ' + (e?.message || 'خطأ في الاتصال'), 'error');
    } finally {
      setIsTogglingProgram(false);
    }
  };

  // Helper to determine the count of students who submitted an answer for question idx
  const getQuestionAnswerCount = useCallback((qIdx: number): number => {
    const answeredStudents = new Set<string>();
    const currentTitle = selectedLessonTitle || sessionState?.directLessonTitle || (sessionState?.mode === 'direct' ? sessionState?.lessonTitle : '');

    // 1. Check scoped directAnswers for this specific lesson
    if (currentTitle && sessionState?.directAnswers) {
      const match = Object.entries(sessionState.directAnswers).find(
        ([t]) => normalizeArabicText(t) === normalizeArabicText(currentTitle)
      );
      if (match && match[1]) {
        Object.entries(match[1]).forEach(([studentKey, studentAnswers]) => {
          if (studentAnswers && studentAnswers[qIdx] !== undefined && studentAnswers[qIdx] !== null && String(studentAnswers[qIdx]).trim() !== '') {
            const u = studentKey.includes('_') ? studentKey.split('_')[0] : studentKey;
            answeredStudents.add(normalizeArabicText(u));
          }
        });
      }
    }

    // 2. Current active question answers ONLY if currently in direct mode and matching qIdx
    const isDirectActive = sessionState?.activeMode === 'direct' || sessionState?.mode === 'direct' || (sessionState as any)?.channel === 'direct';
    if (isDirectActive && sessionState?.currentQuestionIndex === qIdx && sessionState?.answersForCurrentQuestion) {
      Object.entries(sessionState.answersForCurrentQuestion).forEach(([studentKey, sub]) => {
        const ans = typeof sub === 'object' && sub !== null && 'answer' in sub ? sub.answer : sub;
        if (ans !== undefined && ans !== null && String(ans).trim() !== '') {
          const u = (typeof sub === 'object' && sub?.username) ? sub.username : (studentKey.includes('_') ? studentKey.split('_')[0] : studentKey);
          answeredStudents.add(normalizeArabicText(u));
        }
      });
    }

    return answeredStudents.size;
  }, [selectedLessonTitle, sessionState?.directAnswers, sessionState?.directLessonTitle, sessionState?.lessonTitle, sessionState?.mode, sessionState?.activeMode, sessionState?.answersForCurrentQuestion, sessionState?.currentQuestionIndex]);

  const isQuestionAnswered = useCallback((qIdx: number): boolean => {
    return getQuestionAnswerCount(qIdx) > 0;
  }, [getQuestionAnswerCount]);

  // Helper to format answers as 'صح' / 'خطأ' / 'نص' to match Answers-T & Answers-Live structure
  // CRITICAL: During the live session (finalize = false), unanswered questions remain completely EMPTY ('')!
  // Setting 'خطأ' on unattempted questions occurs EXCLUSIVELY when finalize = true (on save to sheets / end session).
  const formatAnswersForAnswersLive = (
    answersMap: Record<number, string>,
    targetQuestions?: LiveDirectQuestionItem[],
    _askedQuestionIndices?: Set<number>,
    finalize: boolean = false
  ): Record<number, string> => {
    const formatted: Record<number, string> = {};
    if (targetQuestions && targetQuestions.length > 0) {
      targetQuestions.forEach((q, idx) => {
        const rawAns = answersMap[idx];
        if (rawAns !== undefined && rawAns !== null && String(rawAns).trim() !== '') {
          const strAns = String(rawAns).trim();
          if (q.isTextAnswer) {
            formatted[idx] = strAns;
          } else {
            const norm = normalizeArabicText(strAns);
            if (norm === 'صح' || norm === 'صحيح' || norm === '✓' || norm === 'true') {
              formatted[idx] = 'صح';
            } else if (norm === 'خطا' || norm === 'خاطي' || norm === '✗' || norm === 'false') {
              formatted[idx] = 'خطأ';
            } else {
              const evalRes = evaluateLiveAnswer(q, strAns);
              if (evalRes.isCorrect === true) {
                formatted[idx] = 'صح';
              } else if (evalRes.isCorrect === false) {
                formatted[idx] = 'خطأ';
              } else {
                formatted[idx] = strAns;
              }
            }
          }
        } else if (finalize) {
          // Unanswered question is marked as wrong answer ('خطأ') ONLY upon final save/end session
          formatted[idx] = 'خطأ';
        } else {
          // Keep empty during live class so questions 2, 3, etc. stay clean!
          formatted[idx] = '';
        }
      });
    } else {
      Object.entries(answersMap).forEach(([idx, val]) => {
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          formatted[Number(idx)] = String(val).trim();
        } else if (finalize) {
          formatted[Number(idx)] = 'خطأ';
        } else {
          formatted[Number(idx)] = '';
        }
      });
    }
    return formatted;
  };

  // Helper to construct complete, deduplicated student answer records from the live session
  const buildDirectAnswerRecords = (finalize: boolean = false): LiveDirectAnswerRecord[] => {
    if (!sessionState) return [];
    const timestamp = new Date().toLocaleString('ar-SA');
    const title = sessionState.directLessonTitle || (sessionState.mode === 'direct' ? sessionState.lessonTitle : '') || selectedLessonTitle || 'حصة تدريبية مباشرة';
    const currentLesson = lessons.find(l => l.title === title) || activeLesson;
    const allAnswers: Record<string, Record<number, string>> = {};

    // 0. Include scoped directAnswers for this specific lesson
    if (sessionState.directAnswers) {
      const match = Object.entries(sessionState.directAnswers).find(
        ([t]) => normalizeArabicText(t) === normalizeArabicText(title)
      );
      if (match && match[1]) {
        Object.entries(match[1]).forEach(([studentKey, ansMap]) => {
          allAnswers[studentKey] = { ...(ansMap || {}) };
        });
      }
    }

    const currentAnswers = sessionState.answersForCurrentQuestion || {};
    const currentQIdx = sessionState.currentQuestionIndex;
    const isDirectActive = sessionState.activeMode === 'direct' || sessionState.mode === 'direct' || (sessionState as any)?.channel === 'direct';

    // 1. Merge any answers from current active question into allAnswers ONLY if in direct mode
    if (isDirectActive && currentQIdx !== null && currentQIdx !== undefined && currentAnswers) {
      Object.entries(currentAnswers).forEach(([studentKey, ansSub]) => {
        if (!allAnswers[studentKey]) {
          allAnswers[studentKey] = {};
        }
        const val = typeof ansSub === 'object' && ansSub !== null && 'answer' in ansSub ? ansSub.answer : ansSub;
        if (allAnswers[studentKey][currentQIdx] === undefined && val !== undefined && val !== null && String(val).trim() !== '') {
          allAnswers[studentKey][currentQIdx] = String(val).trim();
        }
      });
    }

    // Determine all question indices that were posed or active in this session
    const askedQuestionIndices = new Set<number>();
    if (currentQIdx !== null && currentQIdx !== undefined) {
      askedQuestionIndices.add(Number(currentQIdx));
    }
    Object.values(allAnswers).forEach(map => {
      if (map) {
        Object.keys(map).forEach(k => askedQuestionIndices.add(Number(k)));
      }
    });

    // If questions exist in lesson and none specifically tracked, include all questions from the lesson
    if (askedQuestionIndices.size === 0 && currentLesson?.questions && currentLesson.questions.length > 0) {
      currentLesson.questions.forEach((_, i) => askedQuestionIndices.add(i));
    }

    // 2. Build canonical student map from connectedStudents, allAnswers keys, and currentAnswers keys
    const studentMap = new Map<string, { username: string; sheetNumber: string }>();

    // From connectedStudents
    (sessionState.connectedStudents || []).forEach(s => {
      const u = String(s.username || '').trim();
      const num = String(s.sheetNumber || '').trim();
      if (u) {
        studentMap.set(normalizeArabicText(u), { username: u, sheetNumber: num });
      }
    });

    // Helper to extract student identity from keys like "username_sheetNumber" or "username"
    const parseKey = (rawKey: string) => {
      const trimmed = String(rawKey || '').trim();
      if (!trimmed) return null;
      let u = trimmed;
      let num = '';
      if (trimmed.includes('_')) {
        const parts = trimmed.split('_');
        u = parts[0] || '';
        num = parts.slice(1).join('_') || '';
      }
      return { u, num };
    };

    // From allAnswers keys
    Object.keys(allAnswers).forEach(rawKey => {
      const parsed = parseKey(rawKey);
      if (parsed && parsed.u) {
        const key = normalizeArabicText(parsed.u);
        const existing = studentMap.get(key);
        if (!existing) {
          studentMap.set(key, { username: parsed.u, sheetNumber: parsed.num });
        } else if (!existing.sheetNumber && parsed.num) {
          existing.sheetNumber = parsed.num;
        }
      }
    });

    // From currentAnswers keys
    Object.keys(currentAnswers).forEach(rawKey => {
      const parsed = parseKey(rawKey);
      if (parsed && parsed.u) {
        const key = normalizeArabicText(parsed.u);
        const existing = studentMap.get(key);
        if (!existing) {
          studentMap.set(key, { username: parsed.u, sheetNumber: parsed.num });
        } else if (!existing.sheetNumber && parsed.num) {
          existing.sheetNumber = parsed.num;
        }
      }
    });

    // 3. For each unique student, aggregate answers across all variations of keys
    const recordsToSave: LiveDirectAnswerRecord[] = [];

    studentMap.forEach(({ username: u, sheetNumber: sNum }) => {
      const keyNorm = normalizeArabicText(u);
      const studentAnswers: Record<number, string> = {};

      Object.entries(allAnswers).forEach(([rawKey, ansMap]) => {
        const parsed = parseKey(rawKey);
        if (parsed && normalizeArabicText(parsed.u) === keyNorm && ansMap) {
          Object.entries(ansMap).forEach(([qIdx, ansVal]) => {
            if (ansVal !== undefined && ansVal !== null && String(ansVal).trim() !== '') {
              studentAnswers[Number(qIdx)] = String(ansVal).trim();
            }
          });
        }
      });

      // Also ensure current question answer is captured
      if (currentQIdx !== null && currentQIdx !== undefined) {
        Object.entries(currentAnswers).forEach(([rawKey, ansSub]) => {
          const parsed = parseKey(rawKey);
          if (parsed && normalizeArabicText(parsed.u) === keyNorm) {
            const val = typeof ansSub === 'object' && ansSub !== null && 'answer' in ansSub ? ansSub.answer : ansSub;
            if (val !== undefined && val !== null && String(val).trim() !== '' && studentAnswers[currentQIdx] === undefined) {
              studentAnswers[currentQIdx] = String(val).trim();
            }
          }
        });
      }

      // Format answers: during live class keep unanswered empty (''), only mark 'خطأ' on finalize (save/end)
      const formatted = formatAnswersForAnswersLive(studentAnswers, currentLesson?.questions, askedQuestionIndices, finalize);

      recordsToSave.push({
        timestamp,
        sheetNumber: sNum,
        username: u,
        studentName: u,
        lessonTitle: title,
        answers: formatted,
      });
    });

    return recordsToSave;
  };

  // Real-time live session answers in active memory (NEVER pre-fills 'خطأ')
  const liveDirectSessionAnswers = useMemo(() => {
    return buildDirectAnswerRecords(false);
  }, [sessionState, lessons, activeLesson, selectedLessonTitle]);

  // Unified search filter for active RAM answers table
  const filteredLiveDirectSessionAnswers = useMemo(() => {
    if (!searchAnswers.trim()) return liveDirectSessionAnswers;
    const q = searchAnswers.trim().toLowerCase();
    return liveDirectSessionAnswers.filter(a =>
      (a.studentName || a.username || '').toLowerCase().includes(q) ||
      (a.sheetNumber || '').toLowerCase().includes(q) ||
      (a.lessonTitle || '').toLowerCase().includes(q)
    );
  }, [liveDirectSessionAnswers, searchAnswers]);

  // Delete lesson from list
  const handleDeleteLesson = async (title: string) => {
    const ok = await showAppConfirm(`هل أنت متأكد من حذف الموضوع "${title}" وكافة أسئلته؟`, 'حذف موضوع', 'danger', 'نعم، حذف');
    if (!ok) return;
    try {
      const updated = lessons.filter(l => l.title !== title);
      setLessons(updated);
      if (typeof window !== 'undefined') {
        localStorage.setItem('local_live_direct_questions_cache', JSON.stringify(updated));
      }
      showNotice(`تم حذف موضوع "${title}" بنجاح `);
    } catch (e: any) {
      showNotice('فشل حذف الموضوع', 'error');
    }
  };

  const handleConfirmEndProgram = async () => {
    setShowEndConfirmModal(false);
    setIsTogglingProgram(true);
    try {
      // Snapshot answers and present roster BEFORE clearing live session
      const recordsToSave = buildDirectAnswerRecords(true);
      const snapshotBeforeEnd = sessionState ? { ...sessionState } : null;
      const connectedBeforeEnd = [...(snapshotBeforeEnd?.connectedStudents || [])];
      const videoAnswersSnapshot = snapshotBeforeEnd?.videoAnswers || null;

      // 1. End program and close session IMMEDIATELY so UI never freezes waiting on Sheets/Telegram
      await endLiveProgram();
      await finishLiveSession().catch(() => {});
      showNotice('تم إنهاء الحصة المباشرة وإغلاق القاعة وتحديث الشاشة بنجاح ', 'success');

      // 2. Finalize attendance sheet + collect scores + dispatch localized Telegram results in background
      if (snapshotBeforeEnd) {
        void finalizeAttendanceAndSendEndTelegram({
          stateSnapshot: snapshotBeforeEnd,
          connectedStudentsSnapshot: connectedBeforeEnd,
          onNotice: (txt, tp) => showNotice(txt, tp || 'info'),
        }).catch(() => {});
      }

      // 3. Auto-save answers to Google Sheets in background
      void (async () => {
        if (recordsToSave.length > 0) {
          try {
            const res = await recordLiveAnswersBatchDirect(recordsToSave);
            if (res && res.success) {
              const savedCount = res.count ?? recordsToSave.length;
              showNotice(`تم توثيق إجابات ${savedCount} طالب في ورقة Answers-Live بنجاح `, 'success');
            } else {
              showNotice(`تنبيه: تعذر الحفظ في Google Sheets: ${res?.message || 'تحقق من الرابط في الإعدادات'}`, 'error');
            }
          } catch (saveErr: any) {
            console.error('Auto-save answers on end session error:', saveErr);
            showNotice(`فشل إرسال الإجابات إلى الشيت: ${saveErr?.message || ''}`, 'error');
          }
        }

        if (videoAnswersSnapshot && Object.keys(videoAnswersSnapshot).length > 0) {
          try {
            const videoRecordsToSave: any[] = [];
            const nowTimestamp = new Date().toLocaleString('ar-SA');
            Object.entries(videoAnswersSnapshot).forEach(([vLessonTitle, studentsMap]) => {
              if (!studentsMap || Object.keys(studentsMap).length === 0) return;
              Object.entries(studentsMap).forEach(([studentKey, ansMap]) => {
                const u = studentKey.includes('_') ? studentKey.split('_')[0] : studentKey;
                const num = studentKey.includes('_') ? studentKey.split('_').slice(1).join('_') : '';
                videoRecordsToSave.push({
                  timestamp: nowTimestamp,
                  sheetNumber: num,
                  username: u,
                  lessonTitle: vLessonTitle,
                  answers: ansMap || {},
                });
              });
            });
            if (videoRecordsToSave.length > 0) {
              await recordLiveAnswersBatchT(videoRecordsToSave);
              console.log(`Dual-save: Auto-saved ${videoRecordsToSave.length} video answers to Answers-T`);
            }
          } catch (vErr) {
            console.warn('Dual-save video answers error:', vErr);
          }
        }

        await loadAnswers().catch(() => {});
      })();
    } catch (e: any) {
      console.error('Failed to end live program:', e);
      showNotice('حدث خطأ أثناء إنهاء الحصة: ' + (e?.message || 'خطأ في الاتصال'), 'error');
    } finally {
      setIsTogglingProgram(false);
    }
  };

  // Dedicated button to save answers to Answers-Live at any time without ending the room
  const handleQuickSaveAnswers = async () => {
    setIsFinishingSession(true);
    try {
      // Finalize student answers before saving
      const recordsToSave = buildDirectAnswerRecords(true);
      if (recordsToSave.length === 0) {
        showNotice('لا توجد إجابات مسجلة من الطلاب لحفظها حالياً', 'info');
        return;
      }
      const res = await recordLiveAnswersBatchDirect(recordsToSave);
      if (res && res.success) {
        const count = res.count ?? recordsToSave.length;
        showNotice(`تم توثيق إجابات ${count} طالب في ورقة Answers-Live بنجاح دون إغلاق الحصة `, 'success');
        await loadAnswers();
      } else {
        showNotice(`تعذر الحفظ في الشيت: ${res?.message || 'خطأ غير معروف'}`, 'error');
      }
    } catch (e: any) {
      console.error('Failed to quick save answers:', e);
      showNotice('فشل حفظ الإجابات: ' + (e?.message || 'خطأ في الاتصال'), 'error');
    } finally {
      setIsFinishingSession(false);
    }
  };

  // Select lesson in teaching control
  const handleSelectLesson = async (title: string) => {
    setSelectedLessonTitle(title);
    if (typeof window !== 'undefined') {
      localStorage.setItem('selected_direct_lesson_title', title);
    }
    setPreviewQuestionIndex(0);
    if (!title) return;

    try {
      await initLiveSession({
        lessonTitle: title,
        mode: 'direct',
        explanationText: `موضوع الحصة: ${title}`,
        timeLimit: 30,
        showResult: 'نعم',
      });
      showNotice(`تم تفعيل موضوع الحصة: ${title} في وضع Live المباشر  والقاعة مفتوحة للطلاب!`, 'success');
    } catch (e) {
      console.error('Failed to init direct live session:', e);
    }
  };

  // Launch Question Live with flexible teacher timer
  const handleLaunchQuestion = async (q: LiveDirectQuestionItem, idx: number, customLimit?: number) => {
    if (!activeLesson) return;
    try {
      const timeToUse = customLimit !== undefined ? customLimit : launchTimerDuration;
      await triggerLiveQuestion({
        questionIndex: idx,
        question: {
          index: idx,
          time: 0,
          question: q.question,
          options: q.options || [],
          correctAnswer: q.correctAnswer,
          image: q.image,
          isTextAnswer: q.isTextAnswer,
        },
        timeLimit: timeToUse,
        showResult: 'نعم',
        channel: 'direct',
      });
      showNotice(`تم طرح السؤال (${idx + 1}) لجميع الطلاب والشاشة فورياً `, 'success');
    } catch (e) {
      console.error('Failed to trigger live question:', e);
      showNotice('فشل طرح السؤال للطلاب', 'error');
    }
  };

  // Reveal Answer
  const handleRevealAnswer = async () => {
    try {
      await revealLiveAnswer();
      showNotice('تم كشف الإجابة الصحيحة للطلاب وعلى الشاشة ', 'success');

      // Automatically advance question preview to the next question
      if (activeLesson?.questions && activeLesson.questions.length > 0) {
        const curIdx = sessionState?.currentQuestionIndex ?? previewQuestionIndex;
        if (curIdx + 1 < activeLesson.questions.length) {
          setPreviewQuestionIndex(curIdx + 1);
        }
      }
    } catch (e) {
      console.error('Failed to reveal answer:', e);
    }
  };

  // Return to explanation mode
  const handleReturnToExplanation = async () => {
    try {
      await returnToLiveExplanation({
        explanationText: activeLesson ? `موضوع الحصة: ${activeLesson.title}` : 'استمع وركز مع شرح الأستاذ ',
      });
      showNotice('تمت العودة لوضع الشرح المباشر (الشاشة وهواتف الطلاب في وضع الاستماع) ', 'info');

      // Ensure question preview is set to the next question if previous question was completed
      if (activeLesson?.questions && activeLesson.questions.length > 0) {
        const curIdx = sessionState?.currentQuestionIndex ?? previewQuestionIndex;
        if (curIdx + 1 < activeLesson.questions.length && isQuestionAnswered(curIdx)) {
          setPreviewQuestionIndex(curIdx + 1);
        }
      }
    } catch (e) {
      console.error('Failed to return to explanation:', e);
    }
  };

  // Finish session and save to Answers-Live
  const handleFinishAndSave = () => {
    setShowEndConfirmModal(true);
  };

  // Editor: Open New Lesson
  const handleAddNewLesson = () => {
    setEditingLesson({
      title: '',
      description: '',
      questions: [
        {
          index: 0,
          question: '',
          options: ['خيار 1', 'خيار 2', 'خيار 3', 'خيار 4'],
          correctAnswer: '1',
          timeLimit: 30,
        },
      ],
    });
    setIsEditorOpen(true);
  };

  // Editor: Save Lesson
  const handleSaveLessonForm = async () => {
    if (!editingLesson || !editingLesson.title.trim()) {
      showNotice('يرجى كتابة عنوان أو موضوع الحصة', 'error');
      return;
    }

    setIsSavingLesson(true);
    try {
      const sanitized: LiveDirectLessonRow = {
        ...editingLesson,
        title: editingLesson.title.trim(),
        questions: editingLesson.questions.map((q, idx) => ({
          ...q,
          index: idx,
          question: q.question.trim(),
          timeLimit: q.timeLimit || 30,
        })),
      };

      const res = await saveLiveLessonDirect(sanitized);
      showNotice(res.message || 'تم حفظ الأسئلة في ورقة Questions-Live بنجاح ', 'success');
      setIsEditorOpen(false);
      await loadLessons();
    } catch (err: any) {
      showNotice(`فشل الحفظ: ${err?.message || ''}`, 'error');
    } finally {
      setIsSavingLesson(false);
    }
  };

  return (
    <div className={embeddedView === 'full' ? 'space-y-6 text-slate-100' : 'space-y-4 text-slate-100'} dir="rtl">
      {/* Top Banner / Header */}
      {embeddedView === 'full' && (
        <div className="bg-gradient-to-r from-amber-600/20 via-slate-900 to-indigo-900/30 border border-amber-500/30 rounded-3xl p-4 sm:p-5 shadow-2xl flex flex-col gap-3.5">
          {/* Row 1: Title Only */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-400 flex items-center justify-center shadow-inner shrink-0">
              <Mic className="w-5 h-5 animate-pulse" />
            </div>
            <h2 className="text-base sm:text-lg font-black text-slate-100">قسم الحصص المباشرة والأسئلة الحية (Live) </h2>
          </div>

          {/* Row 2: Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Start / End Live Program Button */}
            <button
              type="button"
              onClick={handleToggleProgram}
              disabled={isTogglingProgram}
              className={`px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-2 shadow-lg transition-all cursor-pointer active:scale-95 disabled:opacity-50 ${
                isProgramRunning
                  ? 'bg-gradient-to-r from-rose-600 to-red-700 hover:from-rose-500 hover:to-red-600 text-white shadow-rose-900/30 ring-2 ring-rose-500/50'
                  : 'bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white shadow-emerald-900/30 ring-2 ring-emerald-500/50 animate-pulse'
              }`}
              title={isProgramRunning ? 'إنهاء الحصة المباشرة وإخراج المشتركين' : 'بدء الحصة المباشرة وتفعيل دخول الطلاب'}
            >
              <Power className={`w-4 h-4 ${isTogglingProgram ? 'animate-spin' : ''}`} />
              <span>
                {isTogglingProgram
                  ? 'جارٍ التنفيذ...'
                  : isProgramRunning
                  ? 'إنهاء'
                  : 'بدء'}
              </span>
            </button>

            {/* ACCESS MODE TOGGLE: RESTRICTED (SETTINGS) VS OPEN (FREE) */}
            <button
              type="button"
              onClick={async () => {
                const nextMode = sessionState?.accessMode === 'open' ? 'restricted' : 'open';
                setSessionState(prev => prev ? ({ ...prev, accessMode: nextMode }) : prev);
                await toggleLiveAccessMode(nextMode);
              }}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-black flex items-center gap-2 shadow-lg transition-all cursor-pointer active:scale-95 border ${
                sessionState?.accessMode === 'open'
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white border-emerald-400/40 shadow-emerald-900/30'
                  : 'bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 text-white border-amber-400/40 shadow-amber-900/30'
              }`}
              title={
                sessionState?.accessMode === 'open'
                  ? 'الدخول حالياً مفتوح للجميع بدون قيود. اضغط على "تحقيق" لتفعيل التحقق من ورقة Settings'
                  : 'التحقق مفعل حالياً من ورقة Settings. اضغط على "إلغاء التحقق" لجعل الدخول مفتوحاً بدون قيود'
              }
            >
              {sessionState?.accessMode === 'open' ? (
                <>
                  <Lock className="w-4 h-4 text-emerald-200" />
                  <span>تحقيق 🔒</span>
                </>
              ) : (
                <>
                  <Unlock className="w-4 h-4 text-amber-200" />
                  <span>إلغاء التحقق 🔓</span>
                </>
              )}
            </button>

            {/* Display screen launch */}
            <button
              type="button"
              onClick={() => {
                if (onOpenDisplayScreen) {
                  onOpenDisplayScreen();
                } else {
                  window.open('/?page=live-direct-display', '_blank');
                }
              }}
              className="px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-xl text-xs flex items-center gap-2 shadow-lg shadow-amber-500/20 transition-all cursor-pointer"
              title="فتح شاشة العرض المخصصة للبروجكتر والمسرح"
            >
              <Tv className="w-4 h-4" />
              <span>شاشة العرض</span>
            </button>

            {/* Student Join Link */}
            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer border border-slate-700"
              title="نسخ رابط دخول الطلاب المباشر"
            >
              {copiedLink ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4 text-indigo-400" />}
              <span>{copiedLink ? 'تم النسخ' : 'رابط'}</span>
            </button>

            {/* QR Code Modal Toggle */}
            <button
              type="button"
              onClick={() => setShowQrModal(true)}
              className="p-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl transition-all cursor-pointer border border-slate-700"
              title="عرض رمز QR للدخول"
            >
              <QrCode className="w-4 h-4 text-amber-400" />
            </button>

            {/* Reset Session Memory */}
            <button
              type="button"
              onClick={handleResetSession}
              disabled={isResettingSession}
              className="p-2.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-xl transition-all cursor-pointer border border-rose-500/20"
              title="تصفير ذاكرة الحصة "
            >
              <RefreshCw className={`w-4 h-4 ${isResettingSession ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      )}

      {/* Notice alert banner */}
      {notice && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -10 }}
          className={`p-3.5 rounded-2xl text-xs font-bold flex items-center justify-between border shadow-lg ${
            notice.type === 'success'
              ? 'bg-emerald-950/80 border-emerald-500/40 text-emerald-200'
              : notice.type === 'error'
              ? 'bg-rose-950/80 border-rose-500/40 text-rose-200'
              : 'bg-indigo-950/80 border-indigo-500/40 text-indigo-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice.text}</span>
          </div>
          <button onClick={() => setNotice(null)} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </motion.div>
      )}

      {/* 5 Main Tabs */}
      {embeddedView === 'full' && (
        <div className="flex items-center gap-2 border-b border-slate-800 pb-2 overflow-x-auto">
          <button
            onClick={() => setActiveTab('teaching')}
            className={`px-4 sm:px-5 py-2.5 rounded-2xl text-xs font-black flex items-center gap-2 transition-all cursor-pointer border shrink-0 ${
              activeTab === 'teaching'
                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md shadow-amber-500/20'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <Radio className="w-4 h-4" />
            <span>التحكم المباشر</span>
          </button>

          <button
            onClick={() => setActiveTab('tools')}
            className={`px-4 sm:px-5 py-2.5 rounded-2xl text-xs font-black flex items-center gap-2 transition-all cursor-pointer border shrink-0 ${
              activeTab === 'tools'
                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md shadow-amber-500/20'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <BookOpen className="w-4 h-4 text-emerald-400" />
            <span>PDF</span>
            <span className="px-2 py-0.5 rounded-full bg-slate-950/40 text-[10px] font-mono text-emerald-300">
              {pdfLessons.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('questions')}
            className={`px-4 sm:px-5 py-2.5 rounded-2xl text-xs font-black flex items-center gap-2 transition-all cursor-pointer border shrink-0 ${
              activeTab === 'questions'
                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md shadow-amber-500/20'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <HelpCircle className="w-4 h-4" />
            <span>Questions-Live</span>
            <span className="px-2 py-0.5 rounded-full bg-slate-950/40 text-[10px] font-mono">
              {lessons.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('answers')}
            className={`px-4 sm:px-5 py-2.5 rounded-2xl text-xs font-black flex items-center gap-2 transition-all cursor-pointer border shrink-0 ${
              activeTab === 'answers'
                ? 'bg-amber-500 text-slate-950 border-amber-400 shadow-md shadow-amber-500/20'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-800'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>Answers-Live</span>
            <span className="px-2 py-0.5 rounded-full bg-slate-950/40 text-[10px] font-mono">
              {answers.length}
            </span>
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 1: TEACHING CONTROL (غرفة قيادة المعلم المباشرة) */}
      {/* ========================================================================= */}
      {((embeddedView === 'full' && activeTab === 'teaching') || embeddedView === 'broadcast') && (
        <div className="space-y-4">

          {/* Session Overview Card */}
          <div className={`bg-slate-900/90 border border-slate-800 ${embeddedView === 'broadcast' ? 'rounded-2xl p-4 space-y-3' : 'rounded-3xl p-5 space-y-4 shadow-xl'}`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Lesson Picker */}
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="text-xs font-bold text-slate-300">موضوع الحصة المباشرة:</span>
                <select
                  value={selectedLessonTitle}
                  onChange={(e) => handleSelectLesson(e.target.value)}
                  className="bg-slate-950 border border-slate-700 hover:border-amber-400 text-slate-100 text-xs font-bold rounded-xl px-3 py-2 outline-none cursor-pointer focus:border-amber-400 transition-colors min-w-[240px]"
                >
                  <option value="">-- اختر درس أو موضوع الحصة للبدء --</option>
                  {lessons.map((l, i) => (
                    <option key={i} value={l.title}>
                      {l.title} ({l.questions?.length || 0} أسئلة)
                    </option>
                  ))}
                </select>
                {embeddedView === 'broadcast' && (
                  <button
                    type="button"
                    onClick={loadLessons}
                    disabled={loadingLessons}
                    title="تحديث قائمة الدروس من الشيت"
                    className="p-2 rounded-xl bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-700 transition cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingLessons ? 'animate-spin text-amber-400' : ''}`} />
                  </button>
                )}
              </div>

              {/* Status Chips with Eye toggles */}
              {embeddedView === 'full' && (
              <div className="flex items-center gap-2 flex-wrap">
                {/* PIN Badge with Eye toggle (افتراضياً مخفي عن شاشة العرض) */}
                {sessionState?.sessionPin && (
                  <div className="flex items-center gap-1.5 bg-slate-950 border border-amber-500/30 px-2.5 py-1.5 rounded-xl font-mono text-xs">
                    <span className="text-slate-400">PIN:</span>
                    <span className="font-bold text-amber-300">{sessionState.sessionPin}</span>
                    <button onClick={handleCopyPin} title="نسخ الرمز" className="p-1 hover:text-amber-400">
                      {copiedPin ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                    <button onClick={handleRegeneratePin} title="توليد رمز جديد" className="p-1 hover:text-amber-400">
                      <RefreshCw className={`w-3.5 h-3.5 ${isRegeneratingPin ? 'animate-spin' : ''}`} />
                    </button>
                    {/* أيقونة العين لإظهار/إخفاء الرمز في شاشة العرض */}
                    <button
                      type="button"
                      onClick={() => handleTogglePinVisibility(!sessionState?.showPinInRoom)}
                      disabled={isUpdatingPinVisibility}
                      title={sessionState?.showPinInRoom ? 'إخفاء الرمز من شاشة العرض' : 'إظهار الرمز في شاشة العرض'}
                      className={`p-1 rounded-lg transition-all cursor-pointer border ${
                        sessionState?.showPinInRoom
                          ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800'
                      }`}
                    >
                      {sessionState?.showPinInRoom ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                )}

                {/* QR Code Button with Eye toggle (افتراضياً مخفي عن شاشة العرض) */}
                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 p-1 rounded-xl shadow-sm">
                  <button
                    type="button"
                    onClick={() => setShowQrModal(true)}
                    className="px-2.5 py-1 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/30 font-bold rounded-lg text-xs flex items-center gap-1.5 transition-all cursor-pointer"
                    title="معاينة رمز QR"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>رمز QR</span>
                  </button>
                  {/* أيقونة العين لإظهار/إخفاء رمز QR في شاشة العرض */}
                  <button
                    type="button"
                    onClick={() => handleToggleQrVisibility(!sessionState?.showQrInRoom)}
                    disabled={isUpdatingQrVisibility}
                    title={sessionState?.showQrInRoom ? 'إخفاء رمز QR من شاشة العرض' : 'إظهار رمز QR في شاشة العرض'}
                    className={`p-1 rounded-lg transition-all cursor-pointer border ${
                      sessionState?.showQrInRoom
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800'
                    }`}
                  >
                    {sessionState?.showQrInRoom ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {/* Connected Students Counter with Eye toggle (افتراضياً مخفي عن شاشة العرض) */}
                <div className="flex items-center gap-1.5 bg-slate-950 border border-indigo-500/30 p-1 rounded-xl shadow-sm">
                  <div className="px-2 py-0.5 text-xs font-bold text-indigo-300 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-400" />
                    <span>المتصلون: {(sessionState?.connectedStudents || []).length}</span>
                  </div>
                  {/* أيقونة العين لإظهار/إخفاء عدد المتصلين في شاشة العرض */}
                  <button
                    type="button"
                    onClick={() => handleToggleConnectedCountVisibility(!sessionState?.showConnectedCountInRoom)}
                    disabled={isUpdatingConnectedCountVisibility}
                    title={sessionState?.showConnectedCountInRoom ? 'إخفاء عدد المتصلين من شاشة العرض' : 'إظهار عدد المتصلين في شاشة العرض'}
                    className={`p-1 rounded-lg transition-all cursor-pointer border ${
                      sessionState?.showConnectedCountInRoom
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800'
                    }`}
                  >
                    {sessionState?.showConnectedCountInRoom ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>

                  {/* زر تصفير وتنظيف قائمة المتصلين */}
                  <button
                    type="button"
                    onClick={handleClearConnectedStudents}
                    title="تصفير وتنظيف قائمة المتصلين بالقاعة"
                    className="p-1 rounded-lg bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-300 border border-slate-800 hover:border-rose-700/50 transition-all cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>

                  {/* Chat Modal Button with Eye toggle (افتراضياً مخفي عن شاشة العرض) */}
                <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 p-1 rounded-xl shadow-sm">
                  <button
                    type="button"
                    onClick={() => setShowChatModal(true)}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-600/30 hover:bg-indigo-600 text-indigo-200 border border-indigo-500/40 flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>المحادثة</span>
                    <span className="px-1.5 py-0.2 rounded-full bg-slate-800 text-[10px] font-mono">
                      {(sessionState?.messages || []).length}
                    </span>
                  </button>
                  {/* زر فتح المحادثة في صفحة أو نافذة مستقلة */}
                  <a
                    href="?mode=chat"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="فتح شاشة المحادثة في نافذة أو صفحة مستقلة برابط خاص"
                    className="p-1 rounded-lg transition-all cursor-pointer border bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-indigo-300 border-slate-800 flex items-center justify-center"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  {/* أيقونة العين لإظهار/إخفاء المحادثة في شاشة العرض */}
                  <button
                    type="button"
                    onClick={() => handleToggleChatVisibility(!sessionState?.showChatInRoom)}
                    disabled={isUpdatingChatVisibility}
                    title={sessionState?.showChatInRoom ? 'إخفاء المحادثة من شاشة العرض' : 'إظهار المحادثة في شاشة العرض'}
                    className={`p-1 rounded-lg transition-all cursor-pointer border ${
                      sessionState?.showChatInRoom
                        ? 'bg-emerald-600 text-white border-emerald-500 shadow-sm'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border-slate-800'
                    }`}
                  >
                    {sessionState?.showChatInRoom ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
              )}
            </div>

            {/* Quick Educational Tools & PDF Bar (شريط التحكم السريع في ملفات PDF للشرح) */}
            {embeddedView === 'full' && (
            <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3 shadow-inner">
              {/* Row 1: Clear Title and Status */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-500/30">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-slate-200">أدوات التعليم و PDF</span>
                      {Boolean(sessionState?.showPdfInRoom) && sessionState?.pdfUrl ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                          معروض حالياً بشاشة البروجكتر ●
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-[10px] font-medium">
                          غير معروض بالشاشة ○
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {sessionState?.pdfTitle ? `الملف النشط: ${sessionState.pdfTitle}` : 'اختر ملف PDF للشرح أو أضف روابط جديدة من تبويب أدوات التعليم'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Row 2: Action Buttons Underneath */}
              <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-slate-850">
                {/* Select from PDF catalog dropdown */}
                <select
                  value={sessionState?.pdfUrl || ''}
                  onChange={(e) => {
                    const selected = pdfLessons.find(p => (p.url && formatPdfEmbedUrl(p.url) === e.target.value) || p.url === e.target.value);
                    if (selected) {
                      handleSelectPdfLesson(selected);
                    } else if (!e.target.value) {
                      handleTogglePdfVisibility(false);
                    }
                  }}
                  className="bg-slate-900 border border-slate-700 hover:border-emerald-400 text-slate-100 text-xs font-bold rounded-xl px-3 py-1.5 outline-none cursor-pointer focus:border-emerald-400 min-w-[200px]"
                >
                  <option value="">-- اختر ملف PDF للشرح --</option>
                  {pdfLessons.map((pdf) => {
                    const val = pdf.storageType === 'file' ? (pdf.url || `local://${pdf.id}`) : formatPdfEmbedUrl(pdf.url || '');
                    return (
                      <option key={pdf.id} value={val}>
                        {pdf.title} {pdf.storageType === 'file' ? ' (ملف محلي سريع)' : ' (رابط)'}
                      </option>
                    );
                  })}
                </select>

                {/* Toggle Show/Hide on Display Room */}
                {sessionState?.pdfUrl && (
                  <button
                    type="button"
                    onClick={() => handleTogglePdfVisibility(!sessionState?.showPdfInRoom)}
                    disabled={isUpdatingPdfVisibility}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shadow-sm ${
                      sessionState?.showPdfInRoom
                        ? 'bg-emerald-600 text-white border-emerald-500'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                    title={sessionState?.showPdfInRoom ? 'إخفاء ملف الـ PDF من شاشة العرض' : 'إظهار ملف الـ PDF في شاشة العرض'}
                  >
                    {sessionState?.showPdfInRoom ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>{sessionState?.showPdfInRoom ? 'ظاهر بالشاشة' : 'مخفي عن الشاشة'}</span>
                  </button>
                )}

                {/* Toggle Show/Hide on Student Screens (التحكم بظهور الـ PDF لدى الطلاب) */}
                {sessionState?.pdfUrl && (
                  <button
                    type="button"
                    onClick={() => handleTogglePdfToStudents(!sessionState?.showPdfToStudents)}
                    disabled={isUpdatingPdfToStudents}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shadow-sm ${
                      sessionState?.showPdfToStudents
                        ? 'bg-sky-600 text-white border-sky-500 shadow-sky-600/20 ring-1 ring-sky-400'
                        : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                    title={sessionState?.showPdfToStudents ? 'إخفاء ملف الـ PDF من أجهزة هواتف الطلاب' : 'إظهار ومزامنة ملف الـ PDF في أجهزة هواتف الطلاب'}
                  >
                    {sessionState?.showPdfToStudents ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>{sessionState?.showPdfToStudents ? 'معروض للطلاب ' : 'مخفي عن الطلاب '}</span>
                  </button>
                )}

                {/* Page Navigator Stepper */}
                {Boolean(sessionState?.showPdfInRoom) && sessionState?.pdfUrl && (
                  <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 p-1 rounded-xl">
                    <button
                      type="button"
                      onClick={() => handlePdfPageChange(Math.max(1, (sessionState?.pdfPage || 1) - 1))}
                      disabled={(sessionState?.pdfPage || 1) <= 1}
                      className="px-2 py-1 text-slate-300 hover:text-white disabled:opacity-30 rounded hover:bg-slate-800 text-xs font-mono cursor-pointer"
                      title="الصفحة السابقة"
                    >
                      ◀
                    </button>
                    <span className="text-[11px] font-mono font-bold text-amber-300 px-1">
                      ص {sessionState?.pdfPage || 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => handlePdfPageChange((sessionState?.pdfPage || 1) + 1)}
                      className="px-2 py-1 text-slate-300 hover:text-white rounded hover:bg-slate-800 text-xs font-mono cursor-pointer"
                      title="الصفحة التالية"
                    >
                      ▶
                    </button>
                  </div>
                )}

                {/* Jump to Tools Tab */}
                <button
                  type="button"
                  onClick={() => setActiveTab('tools')}
                  className="px-3 py-1.5 bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إدارة المكتبة</span>
                </button>
              </div>
            </div>
            )}

            {/* Compact Script & Live Subtitles Quick Control Strip */}
            {embeddedView === 'full' && (() => {
              const currentPageNum = sessionState?.pdfPage || 1;
              const pageScriptLines = scriptLines.filter((l) => Number(l.page) === Number(currentPageNum));
              const activeSub = sessionState?.subtitleState;
              const activeId = activeSub?.activeLineId || '';
              const activeIdx = pageScriptLines.findIndex((l) => l.id === activeId);
              const showToStudents = Boolean(activeSub?.showToStudents);

              return (
                <div className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      showToStudents
                        ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}>
                      <Captions className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-black text-slate-200">الترجمة النصية للطلاب (ص {currentPageNum})</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          showToStudents
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : 'bg-slate-800 text-slate-400'
                        }`}>
                          {showToStudents ? 'ظاهرة للطلاب ●' : 'مخفية ○'}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          ({pageScriptLines.length} سطر بالصفحة)
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">
                        {activeSub?.activeArabic
                          ? `النشط: «${activeSub.activeArabic}»`
                          : 'اضغط التالي لإرسال أول سطر من سكربت الصفحة أو افتح قارئ السكربت للتتبع الصوتي'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                    <button
                      type="button"
                      onClick={() => updateLiveSubtitleState({ showToStudents: !showToStudents })}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition cursor-pointer ${
                        showToStudents
                          ? 'bg-emerald-600 text-white border-emerald-500'
                          : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                      }`}
                    >
                      {showToStudents ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      <span>{showToStudents ? 'ظاهر' : 'إظهار'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={pageScriptLines.length === 0}
                      onClick={() => {
                        if (pageScriptLines.length === 0) return;
                        const prevIdx = activeIdx <= 0 ? 0 : activeIdx - 1;
                        setActiveScriptLine(pageScriptLines[prevIdx], { activePage: currentPageNum });
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-200 border border-slate-700 text-xs font-bold transition cursor-pointer"
                      title="السطر السابق"
                    >
                      السابق
                    </button>

                    <button
                      type="button"
                      disabled={pageScriptLines.length === 0}
                      onClick={() => {
                        if (pageScriptLines.length === 0) return;
                        const nextIdx = activeIdx === -1 ? 0 : Math.min(pageScriptLines.length - 1, activeIdx + 1);
                        setActiveScriptLine(pageScriptLines[nextIdx], { activePage: currentPageNum });
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-xs font-black transition cursor-pointer"
                      title="السطر التالي"
                    >
                      التالي
                    </button>

                    <a
                      href="?page=script-prompter"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-300 border border-indigo-500/30 text-xs font-bold flex items-center gap-1 transition cursor-pointer"
                      title="فتح قارئ السكربت والتتبع الصوتي في نافذة مستقلة"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>قارئ السكربت</span>
                    </a>
                  </div>
                </div>
              );
            })()}

            {/* Current State Live Monitor Bar */}
            <div className={`p-4 rounded-2xl border transition-all ${
              sessionState?.status === 'question_active'
                ? 'bg-amber-950/30 border-amber-500/50 shadow-lg shadow-amber-500/10 animate-pulse'
                : sessionState?.status === 'revealed'
                ? 'bg-emerald-950/30 border-emerald-500/50'
                : 'bg-slate-950/60 border-slate-800'
            }`}>
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm ${
                    sessionState?.status === 'question_active'
                      ? 'bg-amber-500 text-slate-950 shadow-md'
                      : sessionState?.status === 'revealed'
                      ? 'bg-emerald-500 text-slate-950 shadow-md'
                      : 'bg-slate-800 text-slate-300'
                  }`}>
                    {sessionState?.status === 'question_active' ? 'سؤال' : sessionState?.status === 'revealed' ? 'كشف' : 'شرح'}
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-slate-100">
                      {sessionState?.status === 'question_active'
                        ? `السؤال الحالي معروض للطلاب: س${(sessionState.currentQuestionIndex ?? 0) + 1}`
                        : sessionState?.status === 'revealed'
                        ? 'تم كشف الإجابة الصحيحة للطلاب وعلى شاشة العرض '
                        : 'وضع الشرح المباشر نشط  (شاشة العرض وهواتف الطلاب في وضع الاستماع ومتابعة الشرح)'}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {sessionState?.status === 'question_active'
                        ? `${Object.keys(sessionState?.answersForCurrentQuestion || {}).length} طالب أجابوا حتى الآن`
                        : 'يمكنك إطلاق أي سؤال من القائمة أدناه بنقرة واحدة في أي وقت'}
                    </p>
                  </div>
                </div>

                {/* Instant Actions while question is active */}
                <div className="flex items-center gap-2 flex-wrap">
                  {sessionState?.status === 'question_active' && (
                    <button
                      type="button"
                      onClick={handleRevealAnswer}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md transition-all cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>كشف الإجابة الصحيحة </span>
                    </button>
                  )}

                  {(sessionState?.status === 'question_active' || sessionState?.status === 'revealed') && (
                    <button
                      type="button"
                      onClick={handleReturnToExplanation}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md transition-all cursor-pointer"
                    >
                      <Mic className="w-4 h-4" />
                      <span>العودة لوضع الشرح </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleQuickSaveAnswers}
                    disabled={isFinishingSession}
                    className="px-3.5 py-2 bg-emerald-600/30 hover:bg-emerald-600 text-emerald-200 hover:text-white font-bold rounded-xl text-xs flex items-center gap-1.5 border border-emerald-500/40 transition-all cursor-pointer shadow-sm"
                    title="حفظ وتوثيق إجابات الطلاب المسجلة في ورقة Answers-Live فوراً دون إنهاء الحصة"
                  >
                    <Save className="w-4 h-4 text-emerald-400" />
                    <span>حفظ</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleFinishAndSave}
                    disabled={isFinishingSession}
                    className="px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 border border-rose-500/60 transition-all cursor-pointer shadow-md shadow-rose-600/25"
                    title="إنهاء الحصة وتوثيق كافة النتائج في ورقة Answers-Live وإغلاق الجلسة"
                  >
                    <Power className="w-4 h-4 text-rose-100" />
                    <span>إنهاء وحفظ</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleResetSession}
                    disabled={isResettingSession}
                    className="px-3 py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 font-bold rounded-xl text-xs flex items-center gap-1.5 border border-rose-500/30 transition-all cursor-pointer"
                    title="تصفير ومسح ذاكرة إجابات موضوع الشرح المباشر الحالي من الخادم تماماً"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isResettingSession ? 'animate-spin' : ''}`} />
                    <span>تصفير الذاكرة </span>
                  </button>
                </div>
              </div>
            </div>

            {/* Interactive Questions Launchpad (صندوق بنك أسئلة الحصة المباشرة) */}
            {activeLesson ? (
              <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 shadow-xl">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-black text-slate-100 flex items-center gap-2">
                      <HelpCircle className="w-4 h-4 text-amber-400" />
                      <span>بنك أسئلة الحصة المباشرة ({activeLesson.questions?.length || 0} أسئلة)</span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      انقر على أي سؤال لمعاينته ثم اضغط زر "طرح السؤال الآن" لعرضه فورياً للطلاب وعلى الشاشة.
                    </p>
                  </div>
                </div>

                {/* Question Chips */}
                <div className="flex flex-wrap items-center gap-2 overflow-x-auto py-1">
                  {activeLesson.questions.map((q, idx) => {
                    const isActive = sessionState?.currentQuestionIndex === idx && sessionState?.status === 'question_active';
                    const isRevealed = sessionState?.currentQuestionIndex === idx && sessionState?.status === 'revealed';
                    const isSelectedForPreview = previewQuestionIndex === idx;
                    const ansCount = getQuestionAnswerCount(idx);
                    const hasAnswers = ansCount > 0;

                    return (
                      <button
                        key={idx}
                        onClick={() => setPreviewQuestionIndex(idx)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold font-mono transition-all flex items-center gap-2 cursor-pointer border ${
                          isActive
                            ? 'bg-amber-500 border-amber-400 text-slate-950 font-black shadow-lg shadow-amber-500/20 ring-2 ring-amber-300 animate-pulse'
                            : isRevealed
                            ? 'bg-emerald-950 border-emerald-500 text-emerald-300 shadow-md ring-1 ring-emerald-400/50'
                            : hasAnswers
                            ? isSelectedForPreview
                              ? 'bg-emerald-800 text-white border-emerald-400 shadow-md ring-2 ring-emerald-300'
                              : 'bg-emerald-950/70 border-emerald-500/60 text-emerald-300 hover:bg-emerald-900/60'
                            : isSelectedForPreview
                            ? 'bg-indigo-600 text-white border-indigo-400 shadow-md ring-2 ring-indigo-300'
                            : 'bg-slate-900 hover:bg-slate-850 border-slate-800 text-slate-300'
                        }`}
                        title={hasAnswers ? `تمت الإجابة (${ansCount} طلاب)` : `السؤال ${idx + 1}`}
                      >
                        <span>س{idx + 1}</span>
                        {hasAnswers && (
                          <span className="text-[10px] bg-emerald-500/20 text-emerald-300 px-1.5 py-0.5 rounded-full flex items-center gap-0.5 font-sans font-bold">
                            ✓ {ansCount}
                          </span>
                        )}
                        {q.image && (
                          <span className="text-[10px] bg-amber-400/20 text-amber-300 px-1 rounded"></span>
                        )}
                        {q.isTextAnswer && (
                          <span className="text-[10px] bg-indigo-400/20 text-indigo-300 px-1 rounded"></span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Selected Question Preview & Launch Box */}
                {activeLesson.questions[previewQuestionIndex] && (
                  <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-4">
                    {/* Top Header of Preview */}
                    <div className="space-y-3">
                      {/* Row 1: The 3 Badges */}
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2.5 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-300 font-bold text-xs">
                          معاينة السؤال {previewQuestionIndex + 1}
                        </span>
                        {isQuestionAnswered(previewQuestionIndex) && (
                          <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 font-bold text-xs flex items-center gap-1 border border-emerald-500/40">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                            <span>تمت الإجابة ({getQuestionAnswerCount(previewQuestionIndex)} طالب)</span>
                          </span>
                        )}
                        {activeLesson.questions[previewQuestionIndex].isTextAnswer ? (
                          <span className="px-2 py-0.5 rounded-lg bg-purple-500/20 text-purple-300 text-xs font-bold flex items-center gap-1">
                             إجابة كتابية / نصية
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-300 text-xs font-bold">
                             خيارات متعددة ({(activeLesson.questions[previewQuestionIndex].options || []).length})
                          </span>
                        )}
                      </div>

                      {/* Question Text */}
                      {activeLesson.questions[previewQuestionIndex].question && (
                        <h4 className="text-base font-bold text-slate-100 leading-relaxed pt-1">
                          {activeLesson.questions[previewQuestionIndex].question}
                        </h4>
                      )}

                      {/* Row 2: Launch Controls & Action Buttons */}
                      <div className="flex items-center justify-between gap-3 flex-wrap pt-2 border-t border-slate-800">
                        {/* Teacher Live Timer Selector */}
                        <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-xl">
                          <Clock className="w-3.5 h-3.5 text-amber-400" />
                          <span className="text-[11px] text-slate-400 font-bold">المهلة:</span>
                          <select
                            value={launchTimerDuration}
                            onChange={(e) => setLaunchTimerDuration(parseInt(e.target.value, 10) || 30)}
                            className="bg-slate-900 border border-slate-700 text-amber-300 text-xs font-bold font-mono px-2 py-1 rounded-lg outline-none cursor-pointer"
                          >
                            <option value={15}>15 ثانية</option>
                            <option value={30}>30 ثانية</option>
                            <option value={45}>45 ثانية</option>
                            <option value={60}>60 ثانية</option>
                            <option value={90}>90 ثانية</option>
                            <option value={120}>دقيقتان</option>
                            <option value={9999}>مفتوح بدون وقت</option>
                          </select>
                        </div>

                        {/* Launch Buttons: Smart switch between First Launch, Re-launch, or Next Question */}
                        {isQuestionAnswered(previewQuestionIndex) ? (
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => handleLaunchQuestion(activeLesson.questions[previewQuestionIndex], previewQuestionIndex, launchTimerDuration)}
                              className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-750 text-amber-300 font-bold rounded-xl text-xs flex items-center gap-1.5 border border-amber-500/40 transition-all cursor-pointer shadow-sm active:scale-95"
                              title="إعادة طرح السؤال للطلاب مرة أخرى"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                              <span>إعادة طرح السؤال </span>
                            </button>
                            {previewQuestionIndex + 1 < activeLesson.questions.length && (
                              <button
                                type="button"
                                onClick={() => {
                                  const nextIdx = previewQuestionIndex + 1;
                                  setPreviewQuestionIndex(nextIdx);
                                  handleLaunchQuestion(activeLesson.questions[nextIdx], nextIdx, launchTimerDuration);
                                }}
                                className="px-5 py-3 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-black rounded-xl text-xs flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition-all cursor-pointer active:scale-95"
                              >
                                <Play className="w-4 h-4 fill-slate-950" />
                                <span>طرح السؤال التالي (س{previewQuestionIndex + 2}) </span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleLaunchQuestion(activeLesson.questions[previewQuestionIndex], previewQuestionIndex, launchTimerDuration)}
                            className="px-5 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black rounded-xl text-xs flex items-center gap-2 shadow-lg shadow-amber-500/20 transition-all cursor-pointer active:scale-95"
                          >
                            <Play className="w-4 h-4 fill-slate-950" />
                            <span>طرح السؤال للطلاب الآن </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Question Image Preview if present */}
                    {activeLesson.questions[previewQuestionIndex].image && (
                      <div className="max-w-md max-h-56 rounded-2xl overflow-hidden border border-slate-800 bg-slate-950 p-1.5">
                        <img
                          src={formatDriveImageUrl(activeLesson.questions[previewQuestionIndex].image)}
                          alt="توضيح السؤال"
                          className="w-full max-h-52 object-contain rounded-xl mx-auto"
                        />
                      </div>
                    )}

                    {/* Multiple Choice Options List or Text Answer Info */}
                    {activeLesson.questions[previewQuestionIndex].isTextAnswer ? (
                      <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3.5 space-y-1 text-xs">
                        <div className="text-slate-400 font-bold">طريقة الإجابة: نصية كتابية</div>
                        {activeLesson.questions[previewQuestionIndex].correctAnswer ? (
                          <div className="text-emerald-400 font-mono">
                            الإجابة النموذجية المحددة: <span className="font-bold underline">{activeLesson.questions[previewQuestionIndex].correctAnswer}</span>
                          </div>
                        ) : (
                          <div className="text-amber-400/90">
                            إجابة حرة مفتوحة (تقييم حر من الأستاذ)
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                        {(activeLesson.questions[previewQuestionIndex].options || []).map((opt, optIdx) => {
                          const isCorrect = String(optIdx + 1) === String(activeLesson.questions[previewQuestionIndex].correctAnswer).trim() ||
                                            opt.trim().toLowerCase() === String(activeLesson.questions[previewQuestionIndex].correctAnswer).trim().toLowerCase();
                          return (
                            <div
                              key={optIdx}
                              className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-between ${
                                isCorrect
                                  ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-200'
                                  : 'bg-slate-950 border-slate-800 text-slate-300'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <span className="w-5 h-5 rounded-lg bg-slate-800 text-slate-400 flex items-center justify-center text-[10px] font-mono">
                                  {optIdx + 1}
                                </span>
                                <span>{opt}</span>
                              </span>
                              {isCorrect && (
                                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-400 text-[10px]">
                                  الإجابة الصحيحة ✓
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="p-8 text-center bg-slate-950/50 rounded-2xl border border-dashed border-slate-800 space-y-2">
                <Mic className="w-10 h-10 text-slate-600 mx-auto" />
                <h3 className="text-sm font-bold text-slate-300">يرجى اختيار موضوع الحصة من القائمة أعلاه للبدء</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  أو يمكنك إضافة موضوع جديد مع أسئلته التفاعلية عبر تبويب "قسم إعدادات الأسئلة (Questions-Live)".
                </p>
              </div>
            )}

            {/* Real-time Interactive Controls Bar (أعداد الخيارات، إجابات الطلاب، الذين لم يجاوبوا، البحث) */}
            {embeddedView === 'full' && (
            <>
            <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
              {/* Search Bar + Unanswered Filter Button */}
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px] max-w-xl">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="بحث باسم الطالب أو رقم المشترك..."
                    className="w-full pr-10 pl-4 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-amber-500"
                  />
                </div>

                {/* زر إظهار الذين لم يجيبوا */}
                {(() => {
                  const answersMap = sessionState?.answersForCurrentQuestion || {};
                  const answeredUsers = new Set(
                    Object.values(answersMap)
                      .map(sub => String(sub.username || '').trim().toLowerCase())
                      .filter(Boolean)
                  );
                  const totalCount = sessionState?.connectedStudents?.length || 0;
                  const unansweredCount = Math.max(0, totalCount - answeredUsers.size);

                  return (
                    <button
                      type="button"
                      onClick={() => setFilterUnansweredOnly(prev => !prev)}
                      className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shrink-0 ${
                        filterUnansweredOnly
                          ? 'bg-amber-500 text-slate-950 border-amber-400 font-black shadow-lg shadow-amber-500/20 ring-2 ring-amber-300'
                          : 'bg-slate-950 hover:bg-slate-850 text-slate-300 hover:text-white border-slate-800'
                      }`}
                      title={filterUnansweredOnly ? 'إلغاء الفلتر وعرض جميع الطلاب' : 'إظهار المشتركين الذين لم يجيبوا فقط'}
                    >
                      <Clock className={`w-3.5 h-3.5 ${filterUnansweredOnly ? 'text-slate-950' : 'text-amber-400'}`} />
                      <span>{filterUnansweredOnly ? 'عرض الجميع' : 'الذين لم يجيبوا'}</span>
                      <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono font-black ${
                        filterUnansweredOnly ? 'bg-slate-950 text-amber-400' : 'bg-slate-800 text-slate-300'
                      }`}>
                        {unansweredCount}
                      </span>
                    </button>
                  );
                })()}
              </div>

              {/* أزرار التحكم في إظهار وإخفاء عناصر الإجابات في شاشة العرض (أعداد الخيارات + إجابات الطلاب) */}
              <div className="flex flex-wrap items-center gap-2">
                {/* 1. زر إظهار/إخفاء عدد المصوتين بالخيارات (افتراضياً مخفي) */}
                <button
                  type="button"
                  onClick={() => handleToggleOptionCountsVisibility(!sessionState?.showOptionCountsInRoom)}
                  disabled={isUpdatingOptionCountsVisibility}
                  title={sessionState?.showOptionCountsInRoom ? 'عدد المصوتين بالخيارات ظاهر بشاشة العرض - انقر للإخفاء' : 'عدد المصوتين بالخيارات مخفي بشاشة العرض - انقر للإظهار'}
                  className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shadow-sm ${
                    sessionState?.showOptionCountsInRoom
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sessionState?.showOptionCountsInRoom ? (
                    <>
                      <Eye className="w-3.5 h-3.5 text-emerald-400" />
                      <span>أعداد الخيارات: إظهار</span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                      <span>أعداد الخيارات: إخفاء</span>
                    </>
                  )}
                </button>

                {/* 2. زر إظهار/إخفاء نصوص إجابات الطلاب بشاشة العرض (افتراضياً مخفي) */}
                <button
                  type="button"
                  onClick={() => handleToggleStudentAnswersVisibility(!sessionState?.showStudentTextAnswersInRoom)}
                  disabled={isUpdatingStudentAnswersVisibility}
                  title={sessionState?.showStudentTextAnswersInRoom ? 'نصوص وإجابات الطلاب معروضة بشاشة العرض - انقر للإخفاء' : 'نصوص وإجابات الطلاب مخفية بشاشة العرض - انقر للإظهار'}
                  className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shadow-sm ${
                    sessionState?.showStudentTextAnswersInRoom
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sessionState?.showStudentTextAnswersInRoom ? (
                    <>
                      <Eye className="w-3.5 h-3.5 text-emerald-400" />
                      <span>إجابات الطلاب: إظهار</span>
                    </>
                  ) : (
                    <>
                      <EyeOff className="w-3.5 h-3.5 text-slate-500" />
                      <span>إجابات الطلاب: إخفاء</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Response Meter Badge Card */}
            {(() => {
              const currentQ = sessionState?.currentQuestion;
              const answersMap = sessionState?.answersForCurrentQuestion || {};
              const uniqueAnsweredUsers = new Set(
                Object.values(answersMap)
                  .map(sub => String(sub.username || '').trim().toLowerCase())
                  .filter(Boolean)
              );
              const totalStudentsCount = sessionState?.connectedStudents?.length || 0;
              const answeredCount = uniqueAnsweredUsers.size;
              const answerPercentage = totalStudentsCount > 0 
                ? Math.min(100, Math.round((answeredCount / totalStudentsCount) * 100)) 
                : 0;

              return (
                <div className="bg-slate-950/70 border border-slate-800/80 rounded-2xl p-4 shadow-inner">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-400 border border-amber-500/30 flex items-center justify-center font-black text-xs font-mono">
                          {(sessionState?.currentQuestionIndex ?? 0) + 1}
                        </span>
                        <span className="text-xs font-bold text-amber-400">
                          {sessionState?.status === 'question_active' 
                            ? ' سؤال تفاعلي نشط معروض على الشاشة وأجهزة الطلاب' 
                            : sessionState?.status === 'revealed'
                            ? ' تم كشف الإجابة النموذجية'
                            : 'متابعة إجابات وتفاعل الطلاب على الأسئلة الحية'}
                        </span>
                      </div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-200 line-clamp-1">
                        {currentQ ? currentQ.question : (selectedLessonTitle ? `الدرس: ${selectedLessonTitle}` : 'في انتظار طرح سؤال من بنك الأسئلة...')}
                      </h4>
                    </div>

                    {/* Progress Percentage Badge */}
                    <div className="flex items-center gap-3 bg-slate-900 border border-slate-800 rounded-xl px-4 py-2 self-start sm:self-auto">
                      <div className="text-right">
                        <div className="text-[10px] font-bold text-slate-400">إجابات الطلاب</div>
                        <div className="text-sm font-black text-emerald-400 font-mono">
                          {answeredCount} / {totalStudentsCount} طالب
                        </div>
                      </div>
                      <div className="w-10 h-10 relative flex items-center justify-center">
                        <svg className="w-10 h-10 -rotate-90" viewBox="0 0 36 36">
                          <path
                            className="text-slate-800"
                            strokeWidth="3.5"
                            stroke="currentColor"
                            fill="none"
                            d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                          />
                          <path
                            className="text-emerald-500 transition-all duration-500 ease-out"
                            strokeDasharray={`${answerPercentage}, 100`}
                            strokeWidth="3.5"
                            strokeLinecap="round"
                            stroke="currentColor"
                            fill="none"
                            d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                          />
                        </svg>
                        <span className="absolute text-[10px] font-black font-mono text-slate-200">
                          {answerPercentage}%
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Live Students Responses List */}
            {(() => {
              const answersMap = sessionState?.answersForCurrentQuestion || {};
              const currentQ = sessionState?.currentQuestion;
              const list = (sessionState?.connectedStudents || []).filter(s => {
                const studentKey = s.sheetNumber ? `${s.username}_${s.sheetNumber}` : s.username;
                const ansObj = answersMap[studentKey] || 
                               answersMap[s.username] || 
                               answersMap[`${s.username}_${s.sheetNumber || ''}`] ||
                               Object.values(answersMap).find(sub => String(sub.username || '').trim().toLowerCase() === s.username.trim().toLowerCase());
                const hasAnswered = Boolean(ansObj);

                if (filterUnansweredOnly && hasAnswered) {
                  return false;
                }

                if (!studentSearch.trim()) return true;
                const q = studentSearch.toLowerCase();
                return s.username.toLowerCase().includes(q) || (s.sheetNumber && s.sheetNumber.includes(q));
              });

              if (list.length === 0) {
                return (
                  <div className="bg-slate-950/60 border border-slate-800/80 rounded-2xl p-6 text-center space-y-2">
                    <div className="w-10 h-10 rounded-xl bg-slate-800/60 text-slate-500 mx-auto flex items-center justify-center">
                      {filterUnansweredOnly ? <CheckCircle2 className="w-5 h-5 text-emerald-400" /> : <Users className="w-5 h-5" />}
                    </div>
                    <div>
                      <h4 className="text-xs sm:text-sm font-bold text-slate-300">
                        {filterUnansweredOnly
                          ? ' جميع الطلاب المتصلين قاموا بالإجابة على السؤال الحالي!'
                          : studentSearch
                          ? 'لم يتم العثور على طالب يطابق البحث'
                          : 'لا يوجد طلاب متصلون حالياً بالحصة'}
                      </h4>
                      {filterUnansweredOnly && (
                        <button
                          onClick={() => setFilterUnansweredOnly(false)}
                          className="mt-2 px-3 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-lg transition-all inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          عرض جميع الطلاب ({(sessionState?.connectedStudents || []).length})
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div className="bg-slate-950 border border-slate-800/80 rounded-2xl overflow-hidden shadow-lg divide-y divide-slate-800/70 max-h-72 overflow-y-auto">
                  {list.map((student, idx) => {
                    const studentKey = student.sheetNumber ? `${student.username}_${student.sheetNumber}` : student.username;
                    const ansObj = answersMap[studentKey] || 
                                   answersMap[student.username] || 
                                   answersMap[`${student.username}_${student.sheetNumber || ''}`] ||
                                   Object.values(answersMap).find(s => String(s.username || '').trim().toLowerCase() === student.username.trim().toLowerCase());
                    const hasAnswered = Boolean(ansObj);
                    const evalSub = (hasAnswered && currentQ && sessionState?.status === 'revealed')
                      ? evaluateLiveAnswer(currentQ, ansObj.answer)
                      : null;

                    return (
                      <div
                        key={idx}
                        className="px-3.5 py-2.5 sm:py-3 flex items-center justify-between gap-3 hover:bg-slate-900/60 transition-colors"
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <span className="w-6 h-6 rounded-lg bg-slate-800 text-slate-300 flex items-center justify-center font-bold text-[11px] font-mono shrink-0">
                            {idx + 1}
                          </span>
                          <span className="font-bold text-xs sm:text-sm text-slate-100 truncate">
                            {student.username}
                          </span>
                          <span className="font-mono font-bold text-[11px] text-slate-400 bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800 shrink-0">
                            {student.sheetNumber || '-'}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center justify-center p-0.5" title="متصل الآن">
                            <span className="relative flex h-2 w-2">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                            </span>
                          </div>

                          {hasAnswered ? (
                            <div className="flex items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-bold flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>الإجابة: <b className="font-mono text-white mr-0.5">{ansObj.answer}</b></span>
                              </span>
                              {evalSub && evalSub.isCorrect !== null && (
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  evalSub.isCorrect ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                                }`}>
                                  {evalSub.isCorrect ? '✓ صحيح' : '✗ خطأ'}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 text-xs font-bold flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>في انتظار الإجابة</span>
                            </span>
                          )}

                          <button
                            onClick={() => handleRemoveStudent(student.username, student.sheetNumber)}
                            title="حذف المشترك من الحصة"
                            className="p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 rounded transition-all cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
            </>
            )}
          </div>

          {/* Extensible Future Widgets Slot (و أشياء أخرى لاحقاً نضيف) */}
          {embeddedView === 'full' && (
            <div className="bg-slate-900/50 border border-slate-800/80 rounded-2xl p-3.5 flex items-center justify-between text-xs text-slate-400">
              <span className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>مساحة التوسعات القادمة: استطلاعات الرأي السريعة، الأسئلة المفتوحة، والمؤقتات المباشرة.</span>
              </span>
              <span className="text-[10px] text-slate-500 font-mono">Ready for extensions</span>
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB: EDUCATIONAL TOOLS & PDF LIBRARY (قسم أدوات التعليم وعرض ملفات PDF) */}
      {/* ========================================================================= */}
      {((embeddedView === 'full' && activeTab === 'tools') || embeddedView === 'pdf') && (
        <div className="space-y-6">
          {/* Header Action Bar */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-4 sm:p-5 shadow-xl flex flex-col gap-3.5">
            {/* Row 1: Title Only */}
            <div className="flex items-center gap-2.5">
              <span className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-sm border border-emerald-500/30 shrink-0">
                <BookOpen className="w-4 h-4" />
              </span>
              <h3 className="text-base font-black text-slate-100">
                مكتبة أدوات التعليم وعرض ملفات PDF 
              </h3>
            </div>

            {/* Row 2: Action Buttons */}
            <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-slate-850">
              <button
                type="button"
                onClick={handleOpenAddPdfModal}
                className="px-4 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black rounded-xl text-xs flex items-center gap-2 shadow-lg shadow-emerald-600/20 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة درس / ملف PDF جديد +</span>
              </button>

              {sessionState?.pdfUrl && (
                <button
                  type="button"
                  onClick={() => handleTogglePdfVisibility(!sessionState?.showPdfInRoom)}
                  disabled={isUpdatingPdfVisibility}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shadow-sm ${
                    sessionState?.showPdfInRoom
                      ? 'bg-rose-600/30 hover:bg-rose-600 text-rose-200 hover:text-white border-rose-500/40'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500'
                  }`}
                >
                  {sessionState?.showPdfInRoom ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  <span>{sessionState?.showPdfInRoom ? 'إخفاء عن البروجكتر' : 'إظهار على البروجكتر'}</span>
                </button>
              )}

              {sessionState?.pdfUrl && (
                <button
                  type="button"
                  onClick={() => handleTogglePdfToStudents(!sessionState?.showPdfToStudents)}
                  disabled={isUpdatingPdfToStudents}
                  className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shadow-sm ${
                    sessionState?.showPdfToStudents
                      ? 'bg-sky-600 hover:bg-sky-500 text-white border-sky-400 shadow-lg shadow-sky-600/20 ring-1 ring-sky-300'
                      : 'bg-slate-800 hover:bg-slate-750 text-slate-300 border-slate-700'
                  }`}
                  title={sessionState?.showPdfToStudents ? 'إخفاء ملف الـ PDF عن أجهزة الطلاب' : 'إظهار ومزامنة ملف الـ PDF على أجهزة هواتف الطلاب'}
                >
                  {sessionState?.showPdfToStudents ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                  <span>{sessionState?.showPdfToStudents ? 'مفعل لدى الطلاب ' : 'إظهار لدى الطلاب '}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => loadPdfLessons(true)}
                disabled={isSyncingPdfSheet}
                className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer border border-slate-700 shadow-sm"
                title="مزامنة ملفات PDF من ورقة PDF-Lessons في Google Sheets"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncingPdfSheet ? 'animate-spin' : ''}`} />
                <span>{isSyncingPdfSheet ? 'جارٍ المزامنة...' : 'مزامنة مع الشيت '}</span>
              </button>

              <button
                type="button"
                onClick={handleSetupPdfSheet}
                disabled={isSettingUpPdfSheet}
                className="px-3.5 py-2.5 bg-emerald-950/70 hover:bg-emerald-900/80 text-emerald-300 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer border border-emerald-500/40 shadow-sm"
                title="إنشاء وتهيئة ورقة PDF-Lessons في Google Sheets تلقائياً"
              >
                <FileSpreadsheet className={`w-3.5 h-3.5 ${isSettingUpPdfSheet ? 'animate-spin' : ''}`} />
                <span>{isSettingUpPdfSheet ? 'جارٍ الإنشاء...' : 'تهيئة ورقة PDF بالشيت '}</span>
              </button>
            </div>
          </div>

          {/* Quick Guide on Google Drive Link Integration */}
          <div className="p-4 bg-gradient-to-r from-emerald-950/40 via-slate-900 to-slate-900 border border-emerald-500/20 rounded-2xl flex items-start gap-3 text-xs text-emerald-200">
            <Sparkles className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h4 className="font-bold text-emerald-300"> كيف تضيف ملف من Google Drive بسهولة؟</h4>
              <p className="text-slate-300 leading-relaxed text-[11px]">
                افتح Google Drive واضغط بالزر الأيمن على ملف الـ PDF واختر <b>مشاركة (Share)</b> ثم اجعل الوصول <b>"أي شخص لديه الرابط يمكنه العرض"</b> وانسخ الرابط والصقه هنا. يقوم نظامنا تلقائياً بمعالجة الرابط وتحويله إلى عارض تفاعلي مدمج وسلس على شاشة البروجكتر.
              </p>
            </div>
          </div>

          {/* Active PDF Live Controller & Preview Widget */}
          {sessionState?.pdfUrl && (
            <div className="bg-slate-900/90 border border-slate-800 rounded-3xl p-5 space-y-4 shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center border border-amber-500/30">
                    <Tv className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-black text-slate-100">
                        الملف المعروض حالياً على الشاشة:
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        sessionState.showPdfInRoom
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-slate-800 text-slate-400'
                      }`}>
                        {sessionState.showPdfInRoom ? 'معروض للطلاب بالمسرح ●' : 'مخفي حالياً ○'}
                      </span>
                    </div>
                    <h4 className="text-sm font-black text-amber-300 mt-0.5">
                      {sessionState.pdfTitle || 'ملف الشرح المباشر'}
                    </h4>
                  </div>
                </div>

                {/* Page Controls for Active PDF */}
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-400">تحريك الصفحة:</span>
                  <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-2xl">
                    <button
                      type="button"
                      onClick={() => handlePdfPageChange(Math.max(1, (sessionState.pdfPage || 1) - 1))}
                      disabled={(sessionState.pdfPage || 1) <= 1}
                      className="px-2.5 py-1 text-slate-300 hover:text-white disabled:opacity-30 rounded-lg hover:bg-slate-800 text-xs font-bold transition-all cursor-pointer"
                      title="الصفحة السابقة"
                    >
                      الصفحة السابقة ◀
                    </button>
                    <div className="px-3 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono font-bold text-amber-300">
                      ص {sessionState.pdfPage || 1}
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePdfPageChange((sessionState.pdfPage || 1) + 1)}
                      className="px-2.5 py-1 text-slate-300 hover:text-white rounded-lg hover:bg-slate-800 text-xs font-bold transition-all cursor-pointer"
                      title="الصفحة التالية"
                    >
                      ▶ الصفحة التالية
                    </button>
                  </div>

                  <a
                    href={formatPdfEmbedUrl(sessionState.pdfUrl, sessionState.pdfPage)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 bg-slate-950 hover:bg-slate-800 text-slate-300 border border-slate-800 rounded-xl transition-all cursor-pointer"
                    title="فتح الرابط في نافذة جديدة (وضع العرض)"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                </div>
              </div>

              {/* Embedded Live Native PDF Viewer with Teacher Annotation & Laser Tools */}
              <div className="rounded-2xl border border-slate-800 overflow-hidden bg-slate-950 shadow-inner h-[500px] sm:h-[650px] relative">
                <NativePdfViewer
                  pdfUrl={sessionState.pdfUrl}
                  page={sessionState.pdfPage || 1}
                  onPageChange={(p) => handlePdfPageChange(p)}
                  isTeacherControl={true}
                  readOnly={false}
                  realtimeLaser={sessionState.pdfLaser}
                  realtimeAnnotations={sessionState.pdfAnnotations}
                  onLaserMove={handleLaserMove}
                  onAnnotationsChange={handleAnnotationsChange}
                  fitMode={sessionState.pdfFitMode || 'contain'}
                  onFitModeChange={(mode) => updateLivePdfState({ pdfFitMode: mode })}
                  zoom={sessionState.pdfZoom || 1.0}
                  onZoomChange={(z) => updateLivePdfState({ pdfZoom: z })}
                />
              </div>
            </div>
          )}

          {/* List of Saved PDF Lessons */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-black text-slate-200 flex items-center gap-2">
                <FileText className="w-4 h-4 text-emerald-400" />
                <span>قائمة الدروس وملفات PDF المتوفرة ({pdfLessons.length}):</span>
              </h4>
              <span className="text-xs text-slate-400">انقر على أي درس لتفعيله وعرضه للطلاب فورياً</span>
            </div>

            {pdfLessons.length === 0 ? (
              <div className="p-10 text-center bg-slate-900/40 border border-dashed border-slate-800 rounded-3xl space-y-3">
                <BookOpen className="w-10 h-10 text-slate-600 mx-auto" />
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-slate-300">لم تقم بإضافة ملفات PDF بعد</h4>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    اضغط زر "إضافة درس / ملف PDF جديد" وضع رابط أي ملف من Google Drive أو رابط مباشر للبدء في الشرح التفاعلي.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenAddPdfModal}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-md"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة ملف الآن</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {pdfLessons.map((item) => {
                  const itemUrl = item.url || (item.storageType === 'file' ? `local://${item.id}` : '');
                  const isCurrentActive = sessionState?.pdfUrl === (item.url ? formatPdfEmbedUrl(item.url) : itemUrl) || sessionState?.pdfUrl === itemUrl;
                  const isShowing = isCurrentActive && Boolean(sessionState?.showPdfInRoom);

                  return (
                    <div
                      key={item.id}
                      className={`p-5 rounded-3xl border transition-all space-y-4 shadow-xl flex flex-col justify-between ${
                        isShowing
                          ? 'bg-emerald-950/40 border-emerald-500/60 ring-2 ring-emerald-500/20'
                          : isCurrentActive
                          ? 'bg-slate-900 border-amber-500/50'
                          : 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                              isShowing
                                ? 'bg-emerald-500 text-slate-950 shadow-md'
                                : 'bg-slate-800 text-emerald-400'
                            }`}>
                              <BookOpen className="w-4 h-4" />
                            </span>
                            <div className="min-w-0">
                              <h4 className="text-sm font-black text-slate-100 truncate">
                                {item.title}
                              </h4>
                              {item.description && (
                                <p className="text-xs text-slate-400 line-clamp-2 mt-0.5">
                                  {item.description}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Status Badge */}
                          {isShowing && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-black shrink-0">
                              معروض الآن ●
                            </span>
                          )}
                        </div>

                        {/* Storage & link preview pill */}
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-mono truncate bg-slate-950/60 px-2.5 py-1 rounded-lg border border-slate-800/80">
                          {item.storageType === 'file' ? (
                            <span className="flex items-center gap-1 text-emerald-400 font-bold">
                              <span> ملف محلي مخزن (فائق السرعة)</span>
                            </span>
                          ) : (
                            <>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate" dir="ltr">{item.url || ''}</span>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Action buttons */}
                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-800/80">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSelectPdfLesson(item)}
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                          >
                            <Play className="w-3 h-3 fill-white" />
                            <span>عرض وتفعيل الآن </span>
                          </button>

                          {item.url && (
                            <a
                              href={formatPdfEmbedUrl(item.url)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-all"
                              title="فتح الرابط في نافذة جديدة (وضع العرض)"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenEditPdfModal(item)}
                            className="p-1.5 text-slate-400 hover:text-amber-400 hover:bg-slate-800 rounded-lg transition-all"
                            title="تعديل"
                          >
                            <Edit className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePdfItem(item.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-slate-800 rounded-lg transition-all"
                            title="حذف"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: QUESTIONS SETTINGS (Questions-Live) */}
      {/* ========================================================================= */}
      {embeddedView === 'full' && activeTab === 'questions' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchLessons}
                onChange={(e) => setSearchLessons(e.target.value)}
                placeholder="بحث في دروس ورقة Questions-Live..."
                className="w-full pr-10 pl-4 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-slate-200 outline-none focus:border-amber-400"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSetupSheets}
                disabled={isSettingUpSheets}
                className="px-3 py-2.5 bg-slate-900 hover:bg-slate-800 text-amber-400 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer border border-amber-500/30"
                title="إنشاء وتأكيد أوراق Live في ملف الشيت تلقائياً"
              >
                <Sparkles className={`w-3.5 h-3.5 ${isSettingUpSheets ? 'animate-spin text-amber-400' : ''}`} />
                <span className="hidden sm:inline">تهيئة الأوراق بالشيت </span>
              </button>

              <button
                type="button"
                onClick={loadLessons}
                disabled={loadingLessons}
                className="p-2.5 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-xl transition-all cursor-pointer border border-slate-800"
                title="تحديث من الشيت"
              >
                <RefreshCw className={`w-4 h-4 ${loadingLessons ? 'animate-spin text-amber-400' : ''}`} />
              </button>

              <button
                type="button"
                onClick={handleAddNewLesson}
                className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs flex items-center gap-2 shadow-md transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة موضوع وأسئلة جديدة</span>
              </button>
            </div>
          </div>

          {/* Auto-Creation Notice Banner */}
          <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-amber-300">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                 <b>نظام تلقائي بالكامل:</b> ورقتي <b>Questions-Live</b> و <b>Answers-Live</b> تُنشأ وتُهيأ تلقائياً في ملف الشيت فور حفظ أول درس أو إجابة بدون الحاجة لإنشائها يدوياً.
              </span>
            </div>
            <button
              onClick={handleSetupSheets}
              disabled={isSettingUpSheets}
              className="px-3 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg text-[11px] shrink-0 transition-all cursor-pointer shadow-sm"
            >
              {isSettingUpSheets ? 'جاري التهيئة...' : 'تأكيد الإنشاء بالشيت الآن '}
            </button>
          </div>

          {loadingLessons ? (
            <div className="p-12 text-center text-slate-500 bg-slate-900/50 rounded-3xl border border-slate-800">
              <RefreshCw className="w-8 h-8 animate-spin mx-auto text-amber-500 mb-2" />
              <p className="text-xs font-bold">جاري جلب الأسئلة من ورقة Questions-Live...</p>
            </div>
          ) : filteredLessons.length === 0 ? (
            <div className="p-12 text-center bg-slate-900/50 rounded-3xl border border-dashed border-slate-800 space-y-4">
              <HelpCircle className="w-12 h-12 text-slate-600 mx-auto" />
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-300">لا توجد أسئلة مضافة بعد في ورقة Questions-Live</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  يمكنك إضافة موضوعك الأول مع خياراته وإجابته الصحيحة ليكون جاهزاً للإلقاء المباشر.
                </p>
              </div>
              <button
                onClick={handleAddNewLesson}
                className="px-5 py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs inline-flex items-center gap-2 cursor-pointer shadow-lg shadow-amber-500/10"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة أول موضوع وأسئلة </span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredLessons.map((lesson, idx) => (
                <div
                  key={idx}
                  className="bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-2xl p-3.5 sm:p-4 shadow-lg transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 group"
                >
                  {/* Topic Title */}
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center font-bold text-xs shrink-0 font-mono">
                      {idx + 1}
                    </span>
                    <h3 className="text-sm font-black text-slate-100 group-hover:text-amber-400 transition-colors truncate">
                      {lesson.title}
                    </h3>
                  </div>

                  {/* Actions & Count */}
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <span className="px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-[11px] text-indigo-400 font-bold font-mono">
                      {lesson.questions?.length || 0} أسئلة
                    </span>

                    <button
                      type="button"
                      onClick={() => {
                        handleSelectLesson(lesson.title);
                        setActiveTab('teaching');
                      }}
                      className="px-3.5 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 text-xs font-bold rounded-xl flex items-center gap-1.5 transition-all cursor-pointer border border-amber-500/20"
                    >
                      <Radio className="w-3.5 h-3.5" />
                      <span>بدء التدريس المباشر </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingLesson(lesson);
                        setIsEditorOpen(true);
                      }}
                      className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl transition-all cursor-pointer border border-slate-700"
                      title="تعديل الموضوع والأسئلة"
                    >
                      <Edit className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteLesson(lesson.title)}
                      className="p-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-xl transition-all cursor-pointer border border-rose-500/20"
                      title="حذف الموضوع"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 4: ANSWERS LOG (Answers-Live) */}
      {/* ========================================================================= */}
      {embeddedView === 'full' && activeTab === 'answers' && (
        <div className="space-y-4">
          {/* Top Controls Box: Row 1 = 4 Buttons, Row 2 = Unified Search */}
          <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-lg">
            {/* Row 1: 4 Action Buttons */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleSetupSheets}
                disabled={isSettingUpSheets}
                className="px-3.5 py-2.5 bg-slate-950 hover:bg-slate-800 text-amber-400 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer border border-amber-500/30"
                title="إنشاء وتأكيد ورقة Answers-Live في الشيت تلقائياً"
              >
                <Sparkles className={`w-3.5 h-3.5 ${isSettingUpSheets ? 'animate-spin text-amber-400' : ''}`} />
                <span>تهيئة الأوراق بالشيت </span>
              </button>

              <button
                type="button"
                onClick={handleClearAnswersSheetDirect}
                disabled={isClearingAnswersSheetDirect}
                className="px-3.5 py-2.5 bg-rose-950/60 hover:bg-rose-900 border border-rose-500/50 text-rose-300 hover:text-white font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-sm active:scale-95 disabled:opacity-50"
                title="مسح وتصفير جميع الإجابات المسجلة في ورقة Answers-Live بالكامل"
              >
                <Trash2 className={`w-3.5 h-3.5 text-rose-400 ${isClearingAnswersSheetDirect ? 'animate-spin' : ''}`} />
                <span>{isClearingAnswersSheetDirect ? 'جارٍ المسح...' : 'مسح سجل Answers-Live '}</span>
              </button>

              <button
                type="button"
                onClick={handleResetSession}
                disabled={isResettingSession}
                className="px-3.5 py-2.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all cursor-pointer"
                title="تصفير ومسح ذاكرة إجابات موضوع الشرح المباشر الحالي من الخادم"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-rose-400 ${isResettingSession ? 'animate-spin' : ''}`} />
                <span>تصفير ذاكرة الحصة </span>
              </button>

              <button
                type="button"
                onClick={loadAnswers}
                disabled={loadingAnswers}
                className="px-3.5 py-2.5 bg-slate-950 hover:bg-slate-800 text-slate-300 rounded-xl transition-all cursor-pointer border border-slate-800 flex items-center gap-1.5 text-xs font-bold"
                title="تحديث السجل من الشيت"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAnswers ? 'animate-spin text-amber-400' : ''}`} />
                <span>تحديث السجل </span>
              </button>
            </div>

            {/* Row 2: Unified Search Filter for Both Tables */}
            <div className="relative w-full">
              <Search className="w-4 h-4 text-slate-500 absolute right-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchAnswers}
                onChange={(e) => setSearchAnswers(e.target.value)}
                placeholder="بحث موحد (بالاسم، رقم المشترك، أو موضوع الحصة) في الذاكرة الحية وأوراق الشيت..."
                className="w-full pr-10 pl-4 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-xs text-slate-200 placeholder-slate-500 outline-none focus:border-amber-400 transition-colors"
              />
            </div>
          </div>

          {/* Active Live Session In-Memory Answers Card */}
          {liveDirectSessionAnswers.length > 0 && liveDirectSessionAnswers.some(r => Object.keys(r.answers || {}).length > 0) && (
            <div className="p-4 sm:p-5 bg-gradient-to-r from-amber-500/10 via-slate-900 to-indigo-950/40 border-2 border-amber-500/40 rounded-3xl shadow-xl space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center font-bold shrink-0">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-black text-amber-300">
                        إجابات الحصة المباشرة الجارية (الذاكرة الحية)
                      </h4>
                      <span className="px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/30 text-amber-300 text-[10px] font-bold">
                        {filteredLiveDirectSessionAnswers.length} طالب
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      موضوع الحصة: <b className="text-white">{sessionState?.directLessonTitle || selectedLessonTitle || 'حصة تدريبية'}</b>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleQuickSaveAnswers}
                    disabled={isFinishingSession}
                    className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-600/20 cursor-pointer active:scale-95 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className={`w-4 h-4 ${isFinishingSession ? 'animate-spin' : ''}`} />
                    <span>{isFinishingSession ? 'جارٍ الحفظ في الشيت...' : 'حفظ فوري في ورقة Answers-Live '}</span>
                  </button>
                </div>
              </div>

              {/* Live answers table */}
              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-950/80">
                <table className="w-full text-right text-xs">
                  <thead className="bg-slate-900/90 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="p-3">الطالب</th>
                      <th className="p-3">رقم المشترك</th>
                      <th className="p-3">الإجابات المسجلة بالذاكرة الحية</th>
                      <th className="p-3">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {filteredLiveDirectSessionAnswers.map((st, idx) => {
                      const ansEntries = Object.entries(st.answers || {});
                      const hasAnswers = ansEntries.length > 0;
                      return (
                        <tr key={idx} className="hover:bg-slate-900/40">
                          <td className="p-3 font-bold text-slate-200">{st.username}</td>
                          <td className="p-3 font-mono text-indigo-400">#{st.sheetNumber || '-'}</td>
                          <td className="p-3">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {ansEntries.map(([qIdx, ansVal]) => (
                                <span
                                  key={qIdx}
                                  className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
                                    ansVal === 'صح'
                                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                      : ansVal === 'خطأ'
                                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                      : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                                  }`}
                                >
                                  س{Number(qIdx) + 1}: {ansVal}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="p-3">
                            {hasAnswers ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 text-[10px] font-bold border border-emerald-500/20">
                                مسجلة في الذاكرة الحية ✓
                              </span>
                            ) : (
                              <span className="text-slate-500 text-[10px]">بانتظار الإجابة</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Table 2: Google Sheets Answers-Live Accordion */}
          <div className="bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-xl">
            {/* Accordion Toggle Header */}
            <button
              type="button"
              onClick={() => setShowSheetsAnswersTable(prev => !prev)}
              className="w-full p-4 sm:p-5 flex items-center justify-between gap-3 text-right hover:bg-slate-850/60 transition-all cursor-pointer border-b border-slate-800/80"
            >
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-black text-slate-100">
                      سجل النتائج في ورقة Google Sheets (Answers-Live)
                    </h4>
                    <span className="px-2 py-0.5 rounded-full bg-slate-950 text-indigo-400 border border-slate-800 text-[10px] font-mono font-bold">
                      {filteredAnswers.length} سجل
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {showSheetsAnswersTable ? 'انقر لطي وإخفاء جدول الشيت' : 'انقر لعرض وفتح جدول النتائج المسجلة في الشيت'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs font-bold text-amber-400 hidden sm:inline">
                  {showSheetsAnswersTable ? 'طي الجدول' : 'عرض الجدول'}
                </span>
                <span className="p-2 rounded-xl bg-slate-950 text-slate-400 border border-slate-800">
                  {showSheetsAnswersTable ? <ChevronLeft className="w-4 h-4 rotate-90 transition-transform" /> : <ChevronRight className="w-4 h-4 rotate-90 transition-transform" />}
                </span>
              </div>
            </button>

            {/* Accordion Collapsible Body */}
            {showSheetsAnswersTable && (
              <div>
                {loadingAnswers ? (
                  <div className="p-12 text-center text-slate-500 bg-slate-900/50">
                    <RefreshCw className="w-8 h-8 animate-spin mx-auto text-amber-500 mb-2" />
                    <p className="text-xs font-bold">جاري جلب إجابات ورقة Answers-Live...</p>
                  </div>
                ) : filteredAnswers.length === 0 ? (
                  <div className="p-10 text-center bg-slate-900/50 space-y-2">
                    <FileSpreadsheet className="w-10 h-10 text-slate-600 mx-auto" />
                    <h3 className="text-sm font-bold text-slate-300">لا توجد إجابات مسجلة بعد في ورقة Answers-Live</h3>
                    <p className="text-xs text-slate-500">
                      عند إنهاء أي حصة وحفظ النتائج، ستظهر هنا فورياً.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-right text-xs">
                      <thead className="bg-slate-950/80 border-b border-slate-800 text-slate-400 font-bold">
                        <tr>
                          <th className="p-3.5">تاريخ الحصة</th>
                          <th className="p-3.5">رقم المشترك</th>
                          <th className="p-3.5">اسم المشترك</th>
                          <th className="p-3.5">موضوع الحصة</th>
                          <th className="p-3.5">عدد الإجابات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {filteredAnswers.map((row, i) => (
                          <tr key={i} className="hover:bg-slate-850/50 transition-colors">
                            <td className="p-3.5 text-slate-400 font-mono text-[11px]">{row.timestamp || '-'}</td>
                            <td className="p-3.5 font-mono text-indigo-400 font-bold">#{row.sheetNumber || '-'}</td>
                            <td className="p-3.5 font-bold text-slate-100">{row.username}</td>
                            <td className="p-3.5 text-slate-300">{row.lessonTitle}</td>
                            <td className="p-3.5 font-mono text-amber-400 font-bold">
                              {Object.keys(row.answers || {}).length} إجابات
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}



      {/* ========================================================================= */}
      {/* MODAL: ADD / EDIT LESSON FOR Questions-Live */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {isEditorOpen && editingLesson && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md animate-in fade-in">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-slate-800 rounded-3xl p-5 max-w-2xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
              dir="rtl"
            >
              {/* Header */}
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <HelpCircle className="w-5 h-5 text-amber-400" />
                  <h3 className="text-base font-black text-slate-100">
                    {editingLesson.title ? `تعديل موضوع: ${editingLesson.title}` : 'إضافة موضوع وأسئلة حية جديدة (Questions-Live)'}
                  </h3>
                </div>
                <button
                  onClick={() => setIsEditorOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-xl bg-slate-800 hover:bg-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Body */}
              <div className="flex-1 overflow-y-auto py-4 space-y-4 custom-scrollbar">
                {/* Topic Title */}
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">
                    موضوع الحصة / المحاضرة المباشرة (العمود A في ورقة Questions-Live):
                  </label>
                  <input
                    type="text"
                    value={editingLesson.title}
                    onChange={(e) => setEditingLesson({ ...editingLesson, title: e.target.value })}
                    placeholder="مثال: مقدمة في الخط العربي - أسرار حرف الألف"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 focus:border-amber-400 rounded-xl text-slate-100 text-xs font-bold outline-none"
                  />
                </div>

                {/* Questions Section */}
                <div className="space-y-3 pt-2 border-t border-slate-800">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-300">
                      الأسئلة التفاعلية المخصصة لهذا الدرس ({editingLesson.questions.length}):
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const newQ: LiveDirectQuestionItem = {
                          index: editingLesson.questions.length,
                          question: '',
                          options: ['خيار 1', 'خيار 2', 'خيار 3', 'خيار 4'],
                          correctAnswer: '1',
                          image: '',
                          isTextAnswer: false,
                        };
                        setEditingLesson({
                          ...editingLesson,
                          questions: [...editingLesson.questions, newQ],
                        });
                      }}
                      className="px-3 py-1 bg-indigo-600/30 hover:bg-indigo-600 text-indigo-300 hover:text-white rounded-lg text-xs font-bold flex items-center gap-1 transition-all"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>إضافة سؤال إضافي</span>
                    </button>
                  </div>

                  {editingLesson.questions.map((q, qIdx) => (
                    <div key={qIdx} className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-3.5">
                      <div className="flex items-center justify-between border-b border-slate-850 pb-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-md">
                            سؤال {qIdx + 1}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            (4 أعمدة في الشيت: صورة، نص، خيارات، إجابة)
                          </span>
                        </div>
                        {editingLesson.questions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const updated = editingLesson.questions.filter((_, idx) => idx !== qIdx);
                              setEditingLesson({ ...editingLesson, questions: updated });
                            }}
                            className="p-1 text-slate-500 hover:text-rose-400 transition-colors"
                            title="حذف هذا السؤال"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      {/* 1. Image URL (Column B, F, J...) */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] text-slate-300 font-bold flex items-center gap-1">
                            <ImageIcon className="w-3.5 h-3.5 text-amber-400" />
                            <span>1. رابط صورة السؤال (مرن: اختياري - يمكن تركه فارغاً):</span>
                          </label>
                          {q.image && (
                            <span className="text-[10px] text-emerald-400 font-bold">تم إرفاق صورة ✓</span>
                          )}
                        </div>
                        <input
                          type="text"
                          value={q.image || ''}
                          onChange={(e) => {
                            const updated = [...editingLesson.questions];
                            updated[qIdx].image = e.target.value;
                            setEditingLesson({ ...editingLesson, questions: updated });
                          }}
                          placeholder="رابط Google Drive أو رابط مباشر للصورة..."
                          className="w-full px-3 py-2 bg-slate-900 border border-slate-800 focus:border-amber-400 rounded-xl text-slate-200 text-xs font-mono outline-none"
                        />
                        {q.image && (
                          <div className="max-h-28 max-w-sm rounded-xl overflow-hidden border border-slate-800 bg-slate-900 p-1 mt-1">
                            <img
                              src={formatDriveImageUrl(q.image)}
                              alt="معاينة الصورة"
                              className="max-h-24 object-contain rounded-lg mx-auto"
                            />
                          </div>
                        )}
                      </div>

                      {/* 2. Question Text (Column C, G, K...) */}
                      <div className="space-y-1">
                        <label className="text-[11px] text-slate-300 font-bold block">
                          2. نص السؤال التفاعلي:
                        </label>
                        <input
                          type="text"
                          value={q.question}
                          onChange={(e) => {
                            const updated = [...editingLesson.questions];
                            updated[qIdx].question = e.target.value;
                            setEditingLesson({ ...editingLesson, questions: updated });
                          }}
                          placeholder="اكتب نص السؤال هنا..."
                          className="w-full px-3 py-2 bg-slate-900 border border-slate-800 focus:border-indigo-400 rounded-xl text-slate-100 text-xs font-semibold outline-none"
                        />
                      </div>

                      {/* 3. Question Options / Text Mode (Column D, H, L...) */}
                      <div className="space-y-2 pt-1">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] text-slate-300 font-bold">
                            3. نوع السؤال وخيارات الإجابة:
                          </label>
                          <div className="flex items-center gap-1.5 bg-slate-900 p-0.5 rounded-lg border border-slate-800">
                            <button
                              type="button"
                              onClick={() => {
                                const updated = [...editingLesson.questions];
                                updated[qIdx].isTextAnswer = false;
                                if (!updated[qIdx].options || updated[qIdx].options.length === 0) {
                                  updated[qIdx].options = ['خيار 1', 'خيار 2', 'خيار 3', 'خيار 4'];
                                }
                                setEditingLesson({ ...editingLesson, questions: updated });
                              }}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                                !q.isTextAnswer
                                  ? 'bg-amber-500 text-slate-950 font-black'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              خيارات
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const updated = [...editingLesson.questions];
                                updated[qIdx].isTextAnswer = true;
                                setEditingLesson({ ...editingLesson, questions: updated });
                              }}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-all ${
                                q.isTextAnswer
                                  ? 'bg-indigo-600 text-white font-black'
                                  : 'text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              نص كتابي
                            </button>
                          </div>
                        </div>

                        {/* Options inputs if multiple choice */}
                        {!q.isTextAnswer ? (
                          <div className="grid grid-cols-2 gap-2">
                            {(q.options || []).map((opt, optIdx) => (
                              <div key={optIdx} className="flex items-center gap-1.5">
                                <span className="text-[10px] text-slate-500 font-mono w-4 text-center">{optIdx + 1}:</span>
                                <input
                                  type="text"
                                  value={opt}
                                  onChange={(e) => {
                                    const updated = [...editingLesson.questions];
                                    const opts = [...(updated[qIdx].options || [])];
                                    opts[optIdx] = e.target.value;
                                    updated[qIdx].options = opts;
                                    setEditingLesson({ ...editingLesson, questions: updated });
                                  }}
                                  className="flex-1 px-2.5 py-1.5 bg-slate-900 border border-slate-800 rounded-lg text-slate-200 text-xs outline-none focus:border-indigo-400"
                                />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="p-2.5 bg-indigo-950/30 border border-indigo-500/30 rounded-xl text-[11px] text-indigo-300">
                             سيكتب في الشيت كلمة <b>نص</b>، وسيقوم الطلاب بكتابة إجاباتهم يدوياً على أجهزتهم.
                          </div>
                        )}
                      </div>

                      {/* 4. Correct Answer (Column E, I, M...) */}
                      <div className="pt-1">
                        <label className="block text-[11px] text-slate-300 font-bold mb-1">
                          4. الإجابة الصحيحة أو النموذجية (رقم الخيار 1-4، أو نص الإجابة، أو اتركه فارغاً للحرة):
                        </label>
                        <input
                          type="text"
                          value={q.correctAnswer || ''}
                          onChange={(e) => {
                            const updated = [...editingLesson.questions];
                            updated[qIdx].correctAnswer = e.target.value;
                            setEditingLesson({ ...editingLesson, questions: updated });
                          }}
                          placeholder={q.isTextAnswer ? "اكتب الإجابة النموذجية أو اترك فارغاً للحر" : "مثال: 1 أو 2"}
                          className="w-full px-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-slate-100 text-xs font-bold outline-none focus:border-amber-400"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Footer */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsEditorOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={handleSaveLessonForm}
                  disabled={isSavingLesson}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black rounded-xl text-xs flex items-center gap-1.5 shadow-md"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSavingLesson ? 'جارٍ الحفظ في الشيت...' : 'حفظ في Questions-Live '}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* QR Code Modal */}
      <AnimatePresence>
        {showQrModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-sm w-full text-center space-y-4 shadow-2xl relative"
              dir="rtl"
            >
              <button
                onClick={() => setShowQrModal(false)}
                className="absolute top-4 left-4 p-1.5 text-slate-400 hover:text-white rounded-xl bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
              <h3 className="text-base font-black text-slate-100">رمز الدخول السريع (QR Code)</h3>
              <p className="text-xs text-slate-400">امسح الكود بكاميرا الجوال للانضمام المباشر للحصة</p>
              <div className="p-4 bg-white rounded-2xl inline-block shadow-inner">
                <img src={qrCodeUrl} alt="QR Code" className="w-48 h-48 object-contain" />
              </div>
              <div className="font-mono text-lg font-black text-amber-400 tracking-widest bg-slate-950 p-2 rounded-xl border border-slate-800">
                PIN: {effectivePin || '---'}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* End Program Confirmation Modal */}
      <AnimatePresence>
        {showEndConfirmModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-rose-500/40 rounded-3xl p-6 max-w-md w-full text-right space-y-4 shadow-2xl relative"
              dir="rtl"
            >
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0 border border-rose-500/30">
                  <ShieldAlert className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-100">هل أنت متأكد من إنهاء الحصة المباشرة؟</h3>
                  <p className="text-xs text-slate-400 mt-0.5">سيتم إغلاق الجلسة وحفظ الإجابات في ورقة Answers-Live وإخراج الطلاب.</p>
                </div>
              </div>

              <div className="p-3.5 bg-slate-950 rounded-2xl border border-slate-800 text-xs text-slate-300 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-400">موضوع الحصة:</span>
                  <span className="font-bold text-amber-300">{sessionState?.lessonTitle || selectedLessonTitle || 'حصة تدريبية مباشرة'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">الطلاب المتصلون:</span>
                  <span className="font-bold text-indigo-300">{(sessionState?.connectedStudents || []).length} طلاب</span>
                </div>
                <div className="flex justify-between items-center pt-1 border-t border-slate-800/60">
                  <span className="text-slate-400">النتائج المسجلة للحفظ:</span>
                  <span className={`font-bold ${buildDirectAnswerRecords().length > 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {buildDirectAnswerRecords().length > 0 ? `${buildDirectAnswerRecords().length} طالب جاهز للتوثيق ` : 'لا توجد إجابات مسجلة'}
                  </span>
                </div>
                {buildDirectAnswerRecords().length > 0 ? (
                  <p className="text-[11px] text-emerald-400/90 font-medium bg-emerald-500/10 p-2 rounded-xl border border-emerald-500/20">
                     سيتم توثيق إجابات {buildDirectAnswerRecords().length} طالب في ورقة <b>Answers-Live</b> تلقائياً عند التأكيد.
                  </p>
                ) : (
                  <p className="text-[11px] text-amber-400/90 font-medium bg-amber-500/10 p-2 rounded-xl border border-amber-500/20">
                     لم يتم تسجيل أي إجابات طلاب حتى الآن (تأكد من إرسال الطلاب لإجاباتهم أثناء طرح السؤال).
                  </p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowEndConfirmModal(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs cursor-pointer"
                >
                  إلغاء التراجع
                </button>
                <button
                  type="button"
                  onClick={handleConfirmEndProgram}
                  disabled={isTogglingProgram}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-500 text-white font-black rounded-xl text-xs flex items-center gap-1.5 shadow-lg shadow-rose-900/30 cursor-pointer"
                >
                  <Power className="w-4 h-4" />
                  <span>تأكيد إنهاء الحصة </span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* PDF Lesson Add / Edit Modal */}
      <AnimatePresence>
        {isPdfModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-slate-900 border border-slate-800 rounded-3xl p-6 max-w-lg w-full text-right space-y-4 shadow-2xl relative"
              dir="rtl"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <span className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-sm border border-emerald-500/30">
                    <BookOpen className="w-4 h-4" />
                  </span>
                  <h3 className="text-base font-black text-slate-100">
                    {editingPdfItem ? 'تعديل بيانات ملف الـ PDF ' : 'إضافة ملف / درس PDF جديد +'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsPdfModalOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-xl bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Tab Selector between Direct Upload and Drive Link */}
              <div className="flex items-center gap-2 p-1 bg-slate-950 rounded-2xl border border-slate-800">
                <button
                  type="button"
                  onClick={() => setPdfUploadTab('upload')}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                    pdfUploadTab === 'upload'
                      ? 'bg-emerald-600 text-white shadow-md'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Upload className="w-4 h-4" />
                  <span>رفع ملف PDF من جهازك (موصى به - فائق السرعة )</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPdfUploadTab('drive')}
                  className={`flex-1 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 ${
                    pdfUploadTab === 'drive'
                      ? 'bg-indigo-600 text-white shadow-md'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>رابط Google Drive أو ويب</span>
                </button>
              </div>

              <div className="space-y-3.5 text-xs">
                <div>
                  <label className="block text-slate-300 font-bold mb-1">
                    1. عنوان الدرس أو اسم الكتاب / الملف: <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={pdfFormTitle}
                    onChange={(e) => setPdfFormTitle(e.target.value)}
                    placeholder="مثال: الوحدة الأولى - مراجعة القواعد والتراكيب"
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 text-xs font-bold outline-none focus:border-emerald-400"
                  />
                </div>

                {pdfUploadTab === 'upload' ? (
                  <div>
                    <label className="block text-slate-300 font-bold mb-1">
                      2. اختيار ملف PDF من جهازك: <span className="text-rose-400">*</span>
                    </label>
                    <div className="p-4 border-2 border-dashed border-slate-800 hover:border-emerald-500/60 rounded-2xl bg-slate-950/60 text-center transition-colors">
                      <input
                        type="file"
                        accept="application/pdf,.pdf"
                        onChange={handleFileChange}
                        className="hidden"
                        id="pdf-file-upload-input"
                      />
                      <label htmlFor="pdf-file-upload-input" className="cursor-pointer block space-y-2">
                        <Upload className="w-8 h-8 text-emerald-400 mx-auto animate-bounce" />
                        <div className="font-bold text-slate-200">
                          {uploadedFile ? ` تم اختيار الملف: ${uploadedFile.name}` : 'اضغط هنا لاختيار ملف PDF من الكمبيوتر / الجوال'}
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {uploadedFile ? `الحجم: ${(uploadedFile.size / (1024 * 1024)).toFixed(2)} ميجابايت` : 'يتم تخزين الملف فورياً داخل المتصفح (IndexedDB) ليعمل بـ 0 ثانية تأخير'}
                        </p>
                      </label>
                    </div>

                    <div className="mt-2.5">
                      <label className="block text-slate-400 font-bold mb-1 text-[11px]">
                        معرف مجلد Google Drive للأرشفة (اختياري):
                      </label>
                      <input
                        type="text"
                        value={driveFolderId}
                        onChange={(e) => setDriveFolderId(e.target.value)}
                        placeholder="معرف مجلد درايف (مثال: 1BxiMVs0XRA5nFM...)"
                        className="w-full px-3 py-1.5 bg-slate-950 border border-slate-800 rounded-xl text-slate-300 text-xs font-mono outline-none focus:border-indigo-400"
                        dir="ltr"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-slate-300 font-bold mb-1">
                      2. رابط ملف PDF (Google Drive مشاركة أو رابط مباشر): <span className="text-rose-400">*</span>
                    </label>
                    <input
                      type="url"
                      value={pdfFormUrl}
                      onChange={(e) => setPdfFormUrl(e.target.value)}
                      placeholder="https://drive.google.com/file/d/.../view?usp=sharing أو رابط مباشر"
                      className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 text-xs font-mono outline-none focus:border-emerald-400"
                      dir="ltr"
                    />
                    <p className="text-[11px] text-slate-400 mt-1">
                       يمكنك لصق رابط المشاركة المباشر من Google Drive كما هو، وسيقوم النظام بتشغيله تلقائياً.
                    </p>
                  </div>
                )}

                <div>
                  <label className="block text-slate-300 font-bold mb-1">
                    3. وصف مختصر أو ملاحظات للدرس (اختياري):
                  </label>
                  <textarea
                    rows={2}
                    value={pdfFormDescription}
                    onChange={(e) => setPdfFormDescription(e.target.value)}
                    placeholder="ملاحظات تفيدك أثناء الشرح والتقديم..."
                    className="w-full px-3.5 py-2 bg-slate-950 border border-slate-800 rounded-xl text-slate-100 text-xs outline-none focus:border-emerald-400 resize-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsPdfModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl text-xs cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={handleSavePdfItem}
                  className="px-5 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-black rounded-xl text-xs flex items-center gap-1.5 shadow-md cursor-pointer"
                >
                  <Save className="w-4 h-4" />
                  <span>{editingPdfItem ? 'حفظ التعديلات' : 'إضافة للقائمة '}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Unified Chat & Messages Modal */}
      <LiveChatModal
        isOpen={showChatModal}
        onClose={() => setShowChatModal(false)}
        messages={sessionState?.messages || []}
        connectedStudents={sessionState?.connectedStudents || []}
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
        showChatInRoom={Boolean(sessionState?.showChatInRoom)}
        onToggleShowInRoom={async (show) => {
          await toggleShowChatInRoom(show);
        }}
        isTeacher={true}
      />

      {/* Smart Single Persistent Floating Chat Notification (Manual close, updates counter) */}
      <AnimatePresence>
        {embeddedView === 'full' && floatingChatNotice.visible && (
          <motion.div
            initial={{ opacity: 0, y: 30, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.95 }}
            className="fixed bottom-6 left-6 z-50 max-w-sm w-full bg-slate-900/95 border-2 border-indigo-500/50 shadow-2xl rounded-2xl p-4 backdrop-blur-md text-right space-y-2.5 font-sans"
            dir="rtl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
                <span className="text-xs font-black text-indigo-300 flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-indigo-400" />
                  <span>
                    {floatingChatNotice.count > 1
                      ? `رسائل جديدة (${floatingChatNotice.count})`
                      : 'رسالة جديدة من طالب'}
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFloatingChatNotice(prev => ({ ...prev, visible: false, count: 0 }))}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-all cursor-pointer"
                title="إغلاق الإشعار"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs text-slate-200">
              <span className="font-bold text-amber-400 ml-1.5">{floatingChatNotice.latestSender}:</span>
              <span className="text-slate-300 line-clamp-2">{floatingChatNotice.latestText}</span>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowChatModal(true);
                  setFloatingChatNotice(prev => ({ ...prev, visible: false, count: 0 }));
                }}
                className="flex-1 py-1.5 px-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all cursor-pointer text-center"
              >
                عرض المحادثة
              </button>
              <button
                type="button"
                onClick={() => {
                  const chatUrl = `${window.location.origin}${window.location.pathname}?mode=chat`;
                  window.open(chatUrl, '_blank', 'width=540,height=720,scrollbars=yes');
                  setFloatingChatNotice(prev => ({ ...prev, visible: false, count: 0 }));
                }}
                className="py-1.5 px-3 bg-slate-800 hover:bg-slate-750 text-slate-300 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                title="فتح في نافذة مستقلة"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>نافذة مستقلة</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
