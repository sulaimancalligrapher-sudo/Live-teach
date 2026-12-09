import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Users,
  Lock,
  Unlock,
  Send,
  Bell,
  Clock,
  CheckCircle2,
  UserX,
  RefreshCw,
  Search,
  MessageSquare,
  AlertTriangle,
  Sparkles,
  Loader2,
  Check,
  ChevronDown,
  ChevronUp,
  UserCheck,
  Globe,
  Heart,
  Pencil,
  Trash2,
  Plus,
  Languages,
  FileSpreadsheet,
  Power,
  ShieldCheck,
  Archive,
} from 'lucide-react';
import ArchiveAndCleanModal from './ArchiveAndCleanModal';
import {
  LiveAttendanceConfig,
  LiveAttendanceRecord,
  LiveConnectedStudent,
  LiveSessionState,
  SpokeRegistrant,
  SpokeScheduleData,
  SpokeTelegramUser,
  TelegramCustomPresetMessage,
  TelegramMessageLang,
  TelegramSendLanguageMode,
  normalizeArabicText,
} from '../types';
import {
  SPOKE2_DEFAULT_WEBHOOK_URL,
  fetchSettingsStudentsFromSheet,
  fetchSpokeRegistrantsApi,
  fetchSpokeScheduleApi,
  fetchSpokeTelegramConfigApi,
  fetchSpokeTelegramUsersApi,
  setupAttendanceSheetApi,
  testTelegramAdminApi,
} from '../api';
import {
  defaultAutoCloseConfig,
  defaultLiveAttendanceConfig,
  subscribeToSessionAttendanceRecords,
  updateLiveAttendanceConfig,
  updateLiveAutoCloseConfig,
} from '../lib/firebaseLiveService';
import {
  AttendanceRosterEntry,
  DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES,
  TelegramTemplateKey,
  buildPresentThankYouRecipients,
  computePresentAndAbsentRoster,
  dispatchSpokeTelegramToRecipients,
  getProgramAndClassroomLabels,
  resolveExpectedAttendanceRoster,
  syncAttendanceRosterForSession,
  translateTelegramTextWithVariables,
} from '../lib/attendanceTelegramUtils';

interface LiveAttendanceTelegramPanelProps {
  sessionState: LiveSessionState | null;
  connectedStudents: LiveConnectedStudent[];
  studentJoinUrl: string;
  isProgramRunning: boolean;
  unansweredList?: Array<{ username: string; sheetNumber?: string }>;
  answerEntries?: Array<{ username: string; answer: string }>;
  onNotice?: (text: string, type?: 'success' | 'error') => void;
}

export default function LiveAttendanceTelegramPanel({
  sessionState,
  connectedStudents,
  studentJoinUrl,
  isProgramRunning,
  unansweredList = [],
  answerEntries = [],
  onNotice,
}: LiveAttendanceTelegramPanelProps) {
  const attendanceConfig: LiveAttendanceConfig =
    sessionState?.attendanceConfig || defaultLiveAttendanceConfig;
  const telegram = attendanceConfig.telegram || defaultLiveAttendanceConfig.telegram;
  const accessMode = sessionState?.accessMode || 'restricted';
  const webhookUrl = attendanceConfig.spokeWebhookUrl || SPOKE2_DEFAULT_WEBHOOK_URL;

  const [schedule, setSchedule] = useState<SpokeScheduleData | null>(null);
  const [registrants, setRegistrants] = useState<SpokeRegistrant[]>([]);
  const [settingsStudents, setSettingsStudents] = useState<Array<{ name: string; sheet: string }>>([]);
  const [telegramUsers, setTelegramUsers] = useState<SpokeTelegramUser[]>([]);
  const [tgBotConfig, setTgBotConfig] = useState<{
    loaded: boolean;
    hasBotToken: boolean;
    botUsername?: string;
    adminChatId?: string;
    tokenSource?: 'env' | 'spoke2' | 'none';
    error?: string;
  }>({ loaded: false, hasBotToken: true });
  const [isLoadingData, setIsLoadingData] = useState(false);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);

  // Local draft inputs to prevent per-keystroke Firestore writes
  const [draftProgramFilter, setDraftProgramFilter] = useState(
    attendanceConfig.programFilterQuery || ''
  );
  const [draftBotUsername, setDraftBotUsername] = useState<string>(telegram.botUsername || '');
  const [draftAdminChatId, setDraftAdminChatId] = useState<string>(telegram.adminChatId || '');
  const [isTestingAdmin, setIsTestingAdmin] = useState(false);
  const [draftIntervalMin, setDraftIntervalMin] = useState<string>(
    String(telegram.absenceIntervalMinutes || 10)
  );
  const [draftMaxWarn, setDraftMaxWarn] = useState<string>(
    String(telegram.absenceMaxWarnings || 2)
  );
  const autoCloseCfg = sessionState?.autoCloseConfig || defaultAutoCloseConfig;
  const [draftIdleMinutes, setDraftIdleMinutes] = useState<string>(
    String(autoCloseCfg.idleMinutes ?? defaultAutoCloseConfig.idleMinutes)
  );
  const [draftWarningMinutes, setDraftWarningMinutes] = useState<string>(
    String(autoCloseCfg.warningMinutes ?? defaultAutoCloseConfig.warningMinutes)
  );
  const buildInitialLocalizedDrafts = (): Record<
    TelegramTemplateKey,
    { ar: string; th: string; en: string }
  > => {
    const loc = telegram.localizedTemplates || {};
    return {
      start: {
        ar: loc.start?.ar || telegram.customStartTemplate || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.start.ar,
        th: loc.start?.th || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.start.th,
        en: loc.start?.en || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.start.en,
      },
      login: {
        ar: loc.login?.ar || telegram.customLoginTemplate || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.login.ar,
        th: loc.login?.th || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.login.th,
        en: loc.login?.en || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.login.en,
      },
      warning: {
        ar: loc.warning?.ar || telegram.customWarningTemplate || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.warning.ar,
        th: loc.warning?.th || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.warning.th,
        en: loc.warning?.en || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.warning.en,
      },
      thankYou: {
        ar: loc.thankYou?.ar || telegram.customThankYouTemplate || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.thankYou.ar,
        th: loc.thankYou?.th || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.thankYou.th,
        en: loc.thankYou?.en || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.thankYou.en,
      },
      endAbsent: {
        ar: loc.endAbsent?.ar || telegram.customEndAbsentTemplate || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.endAbsent.ar,
        th: loc.endAbsent?.th || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.endAbsent.th,
        en: loc.endAbsent?.en || DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.endAbsent.en,
      },
    };
  };

  const [draftTemplates, setDraftTemplates] = useState(buildInitialLocalizedDrafts);
  const [templateEditorLang, setTemplateEditorLang] = useState<TelegramMessageLang>('ar');
  const [isTranslatingTemplates, setIsTranslatingTemplates] = useState(false);
  const saveDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraftProgramFilter(attendanceConfig.programFilterQuery || '');
  }, [attendanceConfig.programFilterQuery]);

  useEffect(() => {
    const nextBot = telegram.botUsername !== undefined ? telegram.botUsername : '';
    const resolved = nextBot || tgBotConfig.botUsername || '';
    if (resolved || telegram.botUsername !== undefined) {
      setDraftBotUsername(resolved);
    }
  }, [telegram.botUsername, tgBotConfig.botUsername]);

  useEffect(() => {
    const nextAdmin = telegram.adminChatId !== undefined ? telegram.adminChatId : '';
    const resolved = nextAdmin || tgBotConfig.adminChatId || '';
    if (resolved || telegram.adminChatId !== undefined) {
      setDraftAdminChatId(resolved);
    }
  }, [telegram.adminChatId, tgBotConfig.adminChatId]);

  useEffect(() => {
    setDraftIntervalMin(String(telegram.absenceIntervalMinutes || 10));
    setDraftMaxWarn(String(telegram.absenceMaxWarnings || 2));
    setDraftTemplates(buildInitialLocalizedDrafts());
  }, [
    telegram.absenceIntervalMinutes,
    telegram.absenceMaxWarnings,
    telegram.customStartTemplate,
    telegram.customLoginTemplate,
    telegram.customWarningTemplate,
    telegram.customThankYouTemplate,
    telegram.customEndAbsentTemplate,
    telegram.localizedTemplates,
  ]);

  useEffect(() => {
    setDraftIdleMinutes(String(autoCloseCfg.idleMinutes ?? defaultAutoCloseConfig.idleMinutes));
    setDraftWarningMinutes(
      String(autoCloseCfg.warningMinutes ?? defaultAutoCloseConfig.warningMinutes)
    );
  }, [autoCloseCfg.idleMinutes, autoCloseCfg.warningMinutes]);

  const saveAutoClosePatch = async (patch: Partial<typeof defaultAutoCloseConfig>) => {
    setIsSavingConfig(true);
    try {
      await updateLiveAutoCloseConfig(patch);
    } finally {
      setIsSavingConfig(false);
    }
  };

  useEffect(() => {
    return () => {
      if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current);
    };
  }, []);

  // Collapsed by default so student lists only appear when teacher clicks!
  const [activeListTab, setActiveListTab] = useState<
    'expected' | 'present' | 'absent' | 'unanswered' | 'answers' | null
  >(null);

  // Collapsible Telegram sub-sections
  const [showTemplatesDrawer, setShowTemplatesDrawer] = useState(false);
  const [showCustomSender, setShowCustomSender] = useState(false);

  // Custom private/group message state (with multilingual + saved presets add/edit)
  const [customGroupFilter, setCustomGroupFilter] = useState<'absent' | 'present' | 'all' | 'custom'>('absent');
  const [customSearchQuery, setCustomSearchQuery] = useState('');
  const [selectedCustomKeys, setSelectedCustomKeys] = useState<string[]>([]);
  const [customEditorLang, setCustomEditorLang] = useState<TelegramMessageLang>('ar');
  const [customMessage, setCustomMessage] = useState(
    'السلام عليكم {name} 👋\nتذكير من الحصة المباشرة لبرنامج {program}.'
  );
  const [customMessageTh, setCustomMessageTh] = useState(
    'อัสสลามุอะลัยกุม {name} 👋\nแจ้งเตือนจากการเรียนสดโปรแกรม {program}'
  );
  const [customMessageEn, setCustomMessageEn] = useState(
    'Assalamu Alaikum {name} 👋\nReminder from the live class for {program}.'
  );
  const [isTranslatingCustom, setIsTranslatingCustom] = useState(false);
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetTitleDraft, setPresetTitleDraft] = useState('');
  const [showPresetForm, setShowPresetForm] = useState(false);
  const [isSendingTelegram, setIsSendingTelegram] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [attendanceRecords, setAttendanceRecords] = useState<LiveAttendanceRecord[]>([]);
  const [showAttendanceSheetBox, setShowAttendanceSheetBox] = useState(false);
  const [isSyncingAttendanceSheet, setIsSyncingAttendanceSheet] = useState(false);

  useEffect(() => {
    if (!sessionState?.sessionId) {
      setAttendanceRecords([]);
      return;
    }
    return subscribeToSessionAttendanceRecords(sessionState.sessionId, setAttendanceRecords);
  }, [sessionState?.sessionId]);

  const notify = (text: string, type: 'success' | 'error' = 'success') => {
    setStatusBanner({ text, type });
    onNotice?.(text, type);
    setTimeout(() => {
      setStatusBanner((curr) => (curr?.text === text ? null : curr));
    }, 6500);
  };

  const loadAllRosterAndTelegram = async () => {
    setIsLoadingData(true);
    try {
      const [schedRes, regRes, tgRes, tgCfgRes, setRes] = await Promise.all([
        fetchSpokeScheduleApi(webhookUrl),
        fetchSpokeRegistrantsApi(webhookUrl),
        fetchSpokeTelegramUsersApi(webhookUrl),
        fetchSpokeTelegramConfigApi(webhookUrl),
        fetchSettingsStudentsFromSheet(),
      ]);
      if (schedRes.success && schedRes.schedule) setSchedule(schedRes.schedule);
      if (regRes.success) setRegistrants(regRes.registrants);
      if (tgRes.success) setTelegramUsers(tgRes.users);
      setTgBotConfig({
        loaded: true,
        hasBotToken: tgCfgRes.success ? tgCfgRes.hasBotToken : false,
        botUsername: tgCfgRes.botUsername,
        adminChatId: tgCfgRes.adminChatId,
        tokenSource: tgCfgRes.tokenSource,
        error: tgCfgRes.success ? undefined : tgCfgRes.error,
      });
      if (setRes.success && Array.isArray(setRes.students)) setSettingsStudents(setRes.students);
    } finally {
      setIsLoadingData(false);
    }
  };

  useEffect(() => {
    loadAllRosterAndTelegram();
  }, [webhookUrl]);

  const availablePrograms = useMemo(() => schedule?.programs || [], [schedule]);

  const filteredPrograms = useMemo(() => {
    const q = normalizeArabicText(draftProgramFilter || '');
    if (!q) return availablePrograms;
    return availablePrograms.filter((p) => {
      return (
        normalizeArabicText(p.name || '').includes(q) ||
        normalizeArabicText(p.nameEn || '').includes(q) ||
        normalizeArabicText(p.nameTh || '').includes(q)
      );
    });
  }, [availablePrograms, draftProgramFilter]);

  const availableClassrooms = useMemo(() => {
    const all = schedule?.classrooms || [];
    if (!attendanceConfig.programId || attendanceConfig.programId === 'ALL') {
      return all;
    }
    return all.filter((c) => c.programId === attendanceConfig.programId);
  }, [schedule, attendanceConfig.programId]);

  const expectedRoster = useMemo<AttendanceRosterEntry[]>(() => {
    return resolveExpectedAttendanceRoster({
      rosterSource: attendanceConfig.rosterSource,
      registrants,
      settingsStudents,
      telegramUsers,
      schedule,
      selectedProgramId: attendanceConfig.programId,
      selectedClassroomId: attendanceConfig.classroomId,
    });
  }, [
    attendanceConfig.rosterSource,
    registrants,
    settingsStudents,
    telegramUsers,
    schedule,
    attendanceConfig.programId,
    attendanceConfig.classroomId,
  ]);

  const { presentRoster, absentRoster } = useMemo(
    () => computePresentAndAbsentRoster(expectedRoster, connectedStudents),
    [expectedRoster, connectedStudents]
  );

  const presentThankYouRecipients = useMemo(
    () => buildPresentThankYouRecipients(expectedRoster, connectedStudents, telegramUsers),
    [expectedRoster, connectedStudents, telegramUsers]
  );

  const telegramLinkedCount = useMemo(
    () => expectedRoster.filter((r) => r.telegramLinked && r.notificationsEnabled !== false).length,
    [expectedRoster]
  );

  // Include ALL linked telegram users from تيليغرام_الطلاب alongside current roster so manual private messaging always sees them
  const allTelegramSelectableRoster = useMemo<AttendanceRosterEntry[]>(() => {
    const list: AttendanceRosterEntry[] = [...expectedRoster];
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const seenChatIds = new Set<string>();

    for (const r of expectedRoster) {
      if (r.studentId) seenIds.add(r.studentId.trim());
      if (r.name) seenNames.add(normalizeArabicText(r.name));
      if (r.chatId) seenChatIds.add(String(r.chatId).trim());
    }

    for (let idx = 0; idx < telegramUsers.length; idx += 1) {
      const u = telegramUsers[idx];
      const sid = String(u.studentId || '').trim();
      const sname = normalizeArabicText(u.studentName || '');
      const cid = String(u.chatId || '').trim();
      const alreadyIncluded =
        (sid && seenIds.has(sid)) ||
        (sname && seenNames.has(sname)) ||
        (cid && seenChatIds.has(cid));

      if (!alreadyIncluded) {
        const displayName = u.studentName || u.telegramUsername || u.chatId || `Telegram #${idx + 1}`;
        const matchedReg = registrants.find(
          (r) =>
            (sid && r.id === sid) ||
            (sname && normalizeArabicText(r.name) === sname)
        );
        if (sid) seenIds.add(sid);
        if (sname) seenNames.add(sname);
        if (cid) seenChatIds.add(cid);
        list.push({
          key: `tg_${sid || cid || idx}_${sname}`,
          studentId: sid,
          name: displayName,
          chatId: cid,
          telegramUsername: u.telegramUsername,
          telegramLinked: Boolean(cid),
          notificationsEnabled: u.notificationsEnabled !== false,
          preferredLang: matchedReg?.preferredLang || 'ar',
        });
      }
    }
    return list;
  }, [expectedRoster, telegramUsers, registrants]);

  const saveConfigPatch = async (
    patch: Partial<LiveAttendanceConfig>,
    accessOverride?: 'open' | 'restricted'
  ) => {
    setIsSavingConfig(true);
    try {
      await updateLiveAttendanceConfig(patch, accessOverride);
    } catch (err: any) {
      notify(err?.message || 'تعذر حفظ إعدادات الدخول والتيليغرام', 'error');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const saveTelegramPatch = async (
    tgPatch: Partial<LiveAttendanceConfig['telegram']>
  ) => {
    await saveConfigPatch({
      telegram: {
        ...telegram,
        ...tgPatch,
      },
    });
  };

  const scheduleDebouncedSave = (fn: () => void, delayMs = 700) => {
    if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current);
    saveDebounceRef.current = setTimeout(() => {
      saveDebounceRef.current = null;
      fn();
    }, delayMs);
  };

  const syncSheetForCurrentConfig = async (
    nextCfg: LiveAttendanceConfig,
    nextAccessMode?: 'open' | 'restricted'
  ) => {
    if (!sessionState) return;
    setIsSyncingAttendanceSheet(true);
    try {
      const mergedState: LiveSessionState = {
        ...sessionState,
        accessMode: nextAccessMode || sessionState.accessMode || 'restricted',
        attendanceConfig: nextCfg,
      };
      const res = await syncAttendanceRosterForSession({
        stateSnapshot: mergedState,
        connectedStudentsOverride: connectedStudents,
      });
      if (res.success) {
        notify(res.message || `تم تحديث ورقة (الحضور) بـ ${res.count} طالب ✅`);
      } else if (res.message) {
        notify(res.message, 'error');
      }
    } finally {
      setIsSyncingAttendanceSheet(false);
    }
  };

  const handleManualSyncAttendanceSheet = async () => {
    setIsSyncingAttendanceSheet(true);
    try {
      await setupAttendanceSheetApi().catch(() => {});
      if (sessionState) {
        const res = await syncAttendanceRosterForSession({
          stateSnapshot: sessionState,
          connectedStudentsOverride: connectedStudents,
        });
        notify(
          res.message || `تمت مزامنة ورقة (الحضور) (${res.count} طالب) ✅`,
          res.success ? 'success' : 'error'
        );
      } else {
        notify('تم تهيئة ورقة (الحضور) في Google Sheets بنجاح ✅');
      }
    } finally {
      setIsSyncingAttendanceSheet(false);
    }
  };

  const handleSelectProgram = async (programId: string) => {
    const progObj = availablePrograms.find((p) => p.id === programId);
    const patch: Partial<LiveAttendanceConfig> = {
      programId,
      programName: programId === 'ALL' ? 'جميع البرامج' : progObj?.name || '',
      classroomId: 'ALL',
      classroomName: 'جميع الفصول',
    };
    await saveConfigPatch(patch);
    if (isProgramRunning && sessionState) {
      void syncSheetForCurrentConfig({ ...attendanceConfig, ...patch });
    }
  };

  const handleSelectClassroom = async (classroomId: string) => {
    const clsObj = (schedule?.classrooms || []).find((c) => c.id === classroomId);
    const patch: Partial<LiveAttendanceConfig> = {
      classroomId,
      classroomName: classroomId === 'ALL' ? 'جميع الفصول' : clsObj?.name || '',
    };
    await saveConfigPatch(patch);
    if (isProgramRunning && sessionState) {
      void syncSheetForCurrentConfig({ ...attendanceConfig, ...patch });
    }
  };

  const { programLabel, classroomLabel } = getProgramAndClassroomLabels(attendanceConfig, schedule);

  const handleTestAdminTelegram = async () => {
    const targetAdmin = (draftAdminChatId || tgBotConfig.adminChatId || '').trim();
    const targetBot = (draftBotUsername || tgBotConfig.botUsername || '').trim();
    setIsTestingAdmin(true);
    try {
      const res = await testTelegramAdminApi({
        webhookUrl,
        adminChatId: targetAdmin,
        botUsername: targetBot,
      });
      if (res.success) {
        notify(res.message || 'تم إرسال رسالة الاختبار إلى المعرف الإداري بنجاح ✅');
      } else {
        notify(res.message || 'فشل إرسال رسالة الاختبار للمعرف الإداري', 'error');
      }
    } finally {
      setIsTestingAdmin(false);
    }
  };

  const buildEffectiveTelegramForSave = (nextTemplates = draftTemplates) => ({
    ...telegram,
    customStartTemplate: nextTemplates.start.ar,
    customLoginTemplate: nextTemplates.login.ar,
    customWarningTemplate: nextTemplates.warning.ar,
    customThankYouTemplate: nextTemplates.thankYou.ar,
    customEndAbsentTemplate: nextTemplates.endAbsent.ar,
    localizedTemplates: {
      start: { ...nextTemplates.start },
      login: { ...nextTemplates.login },
      warning: { ...nextTemplates.warning },
      thankYou: { ...nextTemplates.thankYou },
      endAbsent: { ...nextTemplates.endAbsent },
    },
  });

  const handleTemplateFieldChange = (
    key: TelegramTemplateKey,
    lang: TelegramMessageLang,
    val: string
  ) => {
    setDraftTemplates((prev) => {
      const next = {
        ...prev,
        [key]: {
          ...prev[key],
          [lang]: val,
        },
      };
      scheduleDebouncedSave(
        () => saveTelegramPatch(buildEffectiveTelegramForSave(next)),
        900
      );
      return next;
    });
  };

  const handleAutoTranslateAllTemplates = async () => {
    setIsTranslatingTemplates(true);
    try {
      const keys: TelegramTemplateKey[] = ['start', 'login', 'warning', 'thankYou', 'endAbsent'];
      const results = await Promise.all(
        keys.map(async (k) => {
          const res = await translateTelegramTextWithVariables(draftTemplates[k].ar);
          return { key: k, res };
        })
      );
      const next = { ...draftTemplates };
      let translatedCount = 0;
      for (const item of results) {
        if (item.res.success) {
          next[item.key] = {
            ar: next[item.key].ar,
            th: item.res.th || next[item.key].th,
            en: item.res.en || next[item.key].en,
          };
          translatedCount += 1;
        }
      }
      setDraftTemplates(next);
      if (translatedCount > 0) {
        await saveTelegramPatch(buildEffectiveTelegramForSave(next));
        notify(`تمت ترجمة وحفظ ${translatedCount} قوالب تلقائياً إلى التايلاندية والإنجليزية ✅`);
      } else {
        notify('تعذر الترجمة التلقائية الآن، يمكنك كتابة الترجمة يدوياً وحفظها.', 'error');
      }
    } finally {
      setIsTranslatingTemplates(false);
    }
  };

  const handleManualSendProgramStart = async () => {
    setIsSendingTelegram('start');
    try {
      const tgForSend = buildEffectiveTelegramForSave(draftTemplates);
      const res = await dispatchSpokeTelegramToRecipients({
        webhookUrl,
        recipients: expectedRoster,
        templateKey: 'start',
        tgSettings: tgForSend,
        vars: {
          program: programLabel,
          classroom: classroomLabel,
          link: studentJoinUrl,
          pin: sessionState?.sessionPin || '---',
        },
      });
      if (res.attempted === 0) {
        notify(res.lastMessage || 'لا يوجد طلاب مربوطون بتيليغرام في المجموعة المحددة', 'error');
      } else if (res.succeeded === 0) {
        notify(
          `فشل الإرسال (0 من ${res.attempted}): ${res.lastMessage || 'تأكد من تفعيل البوت وبدء الطالب محادثة /start'}`,
          'error'
        );
      } else if (res.failed > 0) {
        notify(
          `تم الإرسال إلى ${res.succeeded} من ${res.attempted} (فشل ${res.failed}: ${res.lastMessage || ''})`,
          'error'
        );
      } else {
        notify(`تم إرسال إشعار بداية البرنامج إلى ${res.succeeded} من ${res.attempted} طالب ✅`);
      }
    } finally {
      setIsSendingTelegram(null);
    }
  };

  const handleManualSendAbsenceWarning = async () => {
    setIsSendingTelegram('warning');
    try {
      const currentWaves = attendanceConfig.warningTracker?.wavesSent || 0;
      const nextWave = currentWaves + 1;
      const tgForSend = buildEffectiveTelegramForSave(draftTemplates);
      const res = await dispatchSpokeTelegramToRecipients({
        webhookUrl,
        recipients: absentRoster,
        templateKey: 'warning',
        tgSettings: tgForSend,
        vars: {
          program: programLabel,
          classroom: classroomLabel,
          link: studentJoinUrl,
          pin: sessionState?.sessionPin || '---',
          wave: nextWave,
          maxWaves: telegram.absenceMaxWarnings,
        },
      });
      if (res.attempted === 0) {
        notify(
          absentRoster.length === 0
            ? 'جميع الطلاب المسجلين حاضرون الآن 🎉'
            : res.lastMessage || 'الغائبون الحاليون غير مرتبطين بتيليغرام',
          absentRoster.length === 0 ? 'success' : 'error'
        );
      } else if (res.succeeded === 0) {
        notify(
          `فشل إرسال التحذير (0 من ${res.attempted}): ${res.lastMessage || 'تأكد من تفعيل البوت وبدء الطالب محادثة /start'}`,
          'error'
        );
      } else {
        await saveConfigPatch({
          warningTracker: {
            sessionId: sessionState?.sessionId || '',
            wavesSent: nextWave,
            lastWaveAt: Date.now(),
            perStudentCounts: attendanceConfig.warningTracker?.perStudentCounts || {},
          },
        });
        if (res.failed > 0) {
          notify(
            `تم إرسال تحذير الغياب (${nextWave}) إلى ${res.succeeded} من ${res.attempted} (فشل ${res.failed}: ${res.lastMessage || ''})`,
            'error'
          );
        } else {
          notify(`تم إرسال تحذير الغياب (${nextWave}) إلى ${res.succeeded} من ${res.attempted} غائب ✅`);
        }
      }
    } finally {
      setIsSendingTelegram(null);
    }
  };

  const handleManualSendThankYou = async () => {
    setIsSendingTelegram('thankYou');
    try {
      const tgForSend = buildEffectiveTelegramForSave(draftTemplates);
      const res = await dispatchSpokeTelegramToRecipients({
        webhookUrl,
        recipients: presentThankYouRecipients,
        templateKey: 'thankYou',
        tgSettings: tgForSend,
        vars: {
          program: programLabel,
          classroom: classroomLabel,
          link: studentJoinUrl,
          pin: sessionState?.sessionPin || '---',
        },
      });
      if (res.attempted === 0) {
        notify(
          presentThankYouRecipients.length === 0
            ? 'لا يوجد طلاب حاضرون متصلون في القاعة حالياً'
            : res.lastMessage || 'الحاضرون غير مرتبطين بتيليغرام',
          'error'
        );
      } else if (res.succeeded === 0) {
        notify(
          `فشل إرسال رسالة الشكر (0 من ${res.attempted}): ${res.lastMessage || 'تأكد من تفعيل البوت'}`,
          'error'
        );
      } else if (res.failed > 0) {
        notify(
          `تم إرسال الشكر إلى ${res.succeeded} من ${res.attempted} طالب (فشل ${res.failed}: ${res.lastMessage || ''})`,
          'error'
        );
      } else {
        notify(`تم إرسال رسالة الشكر إلى ${res.succeeded} من ${res.attempted} طالب حاضر 🌟`);
      }
    } finally {
      setIsSendingTelegram(null);
    }
  };

  // Filtered students for custom private/group picker
  const filteredCustomPool = useMemo(() => {
    const base =
      customGroupFilter === 'absent'
        ? absentRoster
        : customGroupFilter === 'present'
          ? presentRoster
          : allTelegramSelectableRoster;

    const q = normalizeArabicText(customSearchQuery);
    if (!q) return base;
    return base.filter(
      (s) =>
        normalizeArabicText(s.name).includes(q) ||
        normalizeArabicText(s.studentId).includes(q)
    );
  }, [
    customGroupFilter,
    absentRoster,
    presentRoster,
    allTelegramSelectableRoster,
    customSearchQuery,
  ]);

  const effectiveCustomRecipients = useMemo(() => {
    if (customGroupFilter === 'custom') {
      const keySet = new Set(selectedCustomKeys);
      return allTelegramSelectableRoster.filter((r) => keySet.has(r.key));
    }
    return filteredCustomPool;
  }, [customGroupFilter, selectedCustomKeys, allTelegramSelectableRoster, filteredCustomPool]);

  const handleAutoTranslateCustomMessage = async () => {
    if (!customMessage.trim()) {
      notify('يرجى كتابة النص العربي أولاً ليتم ترجمته', 'error');
      return;
    }
    setIsTranslatingCustom(true);
    try {
      const res = await translateTelegramTextWithVariables(customMessage);
      if (res.success) {
        if (res.th) setCustomMessageTh(res.th);
        if (res.en) setCustomMessageEn(res.en);
        notify('تمت ترجمة الرسالة الخاصة إلى التايلاندية والإنجليزية ✅');
      } else {
        notify(res.error || 'تعذر الترجمة التلقائية', 'error');
      }
    } finally {
      setIsTranslatingCustom(false);
    }
  };

  const handleSaveCustomPreset = async () => {
    const title = presetTitleDraft.trim();
    if (!title) {
      notify('أدخل عنواناً للرسالة المخصصة', 'error');
      return;
    }
    if (!customMessage.trim() && !customMessageTh.trim() && !customMessageEn.trim()) {
      notify('يرجى كتابة نص الرسالة قبل الحفظ', 'error');
      return;
    }
    const existing = telegram.customPresets || [];
    const nextItem: TelegramCustomPresetMessage = {
      id: editingPresetId || `preset_${Date.now()}`,
      title,
      ar: customMessage.trim(),
      th: customMessageTh.trim(),
      en: customMessageEn.trim(),
    };
    const nextList = editingPresetId
      ? existing.map((p) => (p.id === editingPresetId ? nextItem : p))
      : [...existing, nextItem];
    await saveTelegramPatch({ customPresets: nextList });
    setEditingPresetId(null);
    setPresetTitleDraft('');
    setShowPresetForm(false);
    notify(editingPresetId ? 'تم تحديث القالب المخصص ✅' : 'تمت إضافة القالب المخصص ✅');
  };

  const handleDeleteCustomPreset = async (presetId: string) => {
    const nextList = (telegram.customPresets || []).filter((p) => p.id !== presetId);
    await saveTelegramPatch({ customPresets: nextList });
    if (editingPresetId === presetId) {
      setEditingPresetId(null);
      setPresetTitleDraft('');
      setShowPresetForm(false);
    }
    notify('تم حذف القالب المخصص');
  };

  const handleApplyPreset = (preset: TelegramCustomPresetMessage, editAfterLoad = false) => {
    setCustomMessage(preset.ar || '');
    setCustomMessageTh(preset.th || '');
    setCustomMessageEn(preset.en || '');
    if (editAfterLoad) {
      setEditingPresetId(preset.id);
      setPresetTitleDraft(preset.title);
      setShowPresetForm(true);
    }
  };

  const handleSendCustomMessage = async () => {
    if (!customMessage.trim() && !customMessageTh.trim() && !customMessageEn.trim()) {
      notify('يرجى كتابة نص الرسالة الخاصة أولاً', 'error');
      return;
    }
    if (effectiveCustomRecipients.length === 0) {
      notify('يرجى اختيار طالب واحد على الأقل لإرسال الرسالة', 'error');
      return;
    }
    setIsSendingTelegram('custom');
    try {
      const res = await dispatchSpokeTelegramToRecipients({
        webhookUrl,
        recipients: effectiveCustomRecipients,
        localizedCustom: {
          ar: customMessage,
          th: customMessageTh,
          en: customMessageEn,
        },
        tgSettings: telegram,
        vars: {
          program: programLabel,
          classroom: classroomLabel,
          link: studentJoinUrl,
          pin: sessionState?.sessionPin || '---',
        },
      });
      if (res.attempted === 0) {
        notify(res.lastMessage || 'الطلاب المحددون غير مرتبطين بتيليغرام في ورقة تيليغرام_الطلاب', 'error');
      } else if (res.succeeded === 0) {
        notify(
          `فشل إرسال الرسالة الخاصة (0 من ${res.attempted}): ${res.lastMessage || 'تأكد من تفعيل البوت وبدء الطالب محادثة /start'}`,
          'error'
        );
      } else if (res.failed > 0) {
        notify(
          `تم الإرسال إلى ${res.succeeded} من ${res.attempted} (فشل ${res.failed}: ${res.lastMessage || ''})`,
          'error'
        );
      } else {
        notify(`تم إرسال الرسالة الخاصة إلى ${res.succeeded} من ${res.attempted} طالب ✅`);
      }
    } finally {
      setIsSendingTelegram(null);
    }
  };

  const toggleTab = (tab: 'expected' | 'present' | 'absent' | 'unanswered' | 'answers') => {
    setActiveListTab((prev) => (prev === tab ? null : tab));
  };

  return (
    <div className="space-y-4 text-right" dir="rtl">
      {statusBanner && (
        <div
          className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            statusBanner.type === 'error'
              ? 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-300'
              : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* 1. Unified Login Verification Mode Switcher */}
      <div className="rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-blue-500" />
            <span className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
              نظام التحقق من دخول الطلاب والحضور
            </span>
          </div>
          <button
            type="button"
            onClick={loadAllRosterAndTelegram}
            disabled={isLoadingData}
            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${isLoadingData ? 'animate-spin' : ''}`} />
            <span>تحديث القوائم وتيليغرام</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            disabled={isSavingConfig}
            onClick={() => {
              const patch: Partial<LiveAttendanceConfig> = { rosterSource: 'spoke_registrants' };
              void saveConfigPatch(patch, 'restricted').then(() => {
                if (isProgramRunning && sessionState) {
                  void syncSheetForCurrentConfig({ ...attendanceConfig, ...patch }, 'restricted');
                }
              });
            }}
            className={`p-2.5 rounded-xl border text-right transition cursor-pointer ${
              accessMode === 'restricted' && attendanceConfig.rosterSource === 'spoke_registrants'
                ? 'bg-indigo-500/15 border-indigo-500 text-indigo-700 dark:text-indigo-200 shadow-sm'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-black flex items-center justify-between">
              <span>طلاب spoke-2</span>
              {accessMode === 'restricted' && attendanceConfig.rosterSource === 'spoke_registrants' && (
                <CheckCircle2 className="w-3.5 h-3.5 text-indigo-500" />
              )}
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">
              ID registrants حسب البرنامج والفصل
            </div>
          </button>

          <button
            type="button"
            disabled={isSavingConfig}
            onClick={() => {
              const patch: Partial<LiveAttendanceConfig> = { rosterSource: 'settings' };
              void saveConfigPatch(patch, 'restricted').then(() => {
                if (isProgramRunning && sessionState) {
                  void syncSheetForCurrentConfig({ ...attendanceConfig, ...patch }, 'restricted');
                }
              });
            }}
            className={`p-2.5 rounded-xl border text-right transition cursor-pointer ${
              accessMode === 'restricted' && attendanceConfig.rosterSource === 'settings'
                ? 'bg-blue-500/15 border-blue-500 text-blue-700 dark:text-blue-200 shadow-sm'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-black flex items-center justify-between">
              <span>النظام الحالي (Settings)</span>
              {accessMode === 'restricted' && attendanceConfig.rosterSource === 'settings' && (
                <CheckCircle2 className="w-3.5 h-3.5 text-blue-500" />
              )}
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">
              التحقق من ورقة Settings بالشيت
            </div>
          </button>

          <button
            type="button"
            disabled={isSavingConfig}
            onClick={() => saveConfigPatch({}, 'open')}
            className={`p-2.5 rounded-xl border text-right transition cursor-pointer ${
              accessMode === 'open'
                ? 'bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-200 shadow-sm'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
            }`}
          >
            <div className="text-xs font-black flex items-center justify-between">
              <span>دخول مفتوح للجميع</span>
              {accessMode === 'open' && <Unlock className="w-3.5 h-3.5 text-amber-500" />}
            </div>
            <div className="text-[10px] opacity-80 mt-0.5">
              إلغاء التحقق والسماح بالاسم فقط
            </div>
          </button>
        </div>

        {/* Spoke-2 Program & Classroom Filter when spoke_registrants selected */}
        {attendanceConfig.rosterSource === 'spoke_registrants' && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={draftProgramFilter}
                onChange={(e) => {
                  const val = e.target.value;
                  setDraftProgramFilter(val);
                  scheduleDebouncedSave(() => saveConfigPatch({ programFilterQuery: val }));
                }}
                onBlur={() => {
                  if (draftProgramFilter !== (attendanceConfig.programFilterQuery || '')) {
                    saveConfigPatch({ programFilterQuery: draftProgramFilter });
                  }
                }}
                placeholder="تصفية البرامج (مثل: بث)..."
                className="w-full pr-8 pl-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-indigo-400"
              />
            </div>

            <select
              value={attendanceConfig.programId || 'ALL'}
              onChange={(e) => handleSelectProgram(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-400"
            >
              <option value="ALL">جميع البرامج ({filteredPrograms.length})</option>
              {filteredPrograms.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              value={attendanceConfig.classroomId || 'ALL'}
              onChange={(e) => handleSelectClassroom(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-400"
            >
              <option value="ALL">جميع الفصول ({availableClassrooms.length})</option>
              {availableClassrooms.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {attendanceConfig.rosterSource === 'spoke_registrants' &&
          accessMode !== 'open' &&
          (!attendanceConfig.programId ||
            attendanceConfig.programId === 'ALL' ||
            !attendanceConfig.classroomId ||
            attendanceConfig.classroomId === 'ALL') && (
            <div className="px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-700 dark:text-amber-300 text-[11px] font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-500" />
              <span>
                {!attendanceConfig.programId || attendanceConfig.programId === 'ALL'
                  ? 'يرجى تحديد البرنامج والفصل من القوائم أعلاه لجلب الطلاب المطابقين فقط إلى ورقة (الحضور) بدقة.'
                  : 'تم تحديد البرنامج؛ يُنصح باختيار الفصل المحدد أيضاً أو الإبقاء على جميع الفصول لهذا البرنامج.'}
              </span>
            </div>
          )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            مربوطون بتيليغرام في القائمة الحالية:{' '}
            <b className="text-sky-600 dark:text-sky-400 font-mono">
              {telegramLinkedCount} / {expectedRoster.length}
            </b>
          </span>
          {accessMode === 'open' && (
            <span className="text-amber-600 dark:text-amber-400 font-bold">
              الدخول مفتوح حالياً (التحقق معطل)
            </span>
          )}
        </div>
      </div>

      {/* 2. Collapsible Attendance & Question Counters (Collapsed by default!) */}
      <div className="space-y-2">
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
          <button
            type="button"
            onClick={() => toggleTab('expected')}
            className={`p-2 rounded-xl border text-right transition cursor-pointer ${
              activeListTab === 'expected'
                ? 'bg-slate-200/70 dark:bg-slate-800 border-slate-400 dark:border-slate-500'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-slate-300'
            }`}
          >
            <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>المسجلون</span>
              {activeListTab === 'expected' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </div>
            <div className="text-sm font-black text-slate-800 dark:text-white font-mono">
              {expectedRoster.length}
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleTab('present')}
            className={`p-2 rounded-xl border text-right transition cursor-pointer ${
              activeListTab === 'present'
                ? 'bg-indigo-500/15 border-indigo-400'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-indigo-300'
            }`}
          >
            <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>الحاضرون</span>
              {activeListTab === 'present' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </div>
            <div className="text-sm font-black text-indigo-600 dark:text-indigo-400 font-mono">
              {connectedStudents.length}
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleTab('absent')}
            className={`p-2 rounded-xl border text-right transition cursor-pointer ${
              activeListTab === 'absent'
                ? 'bg-rose-500/15 border-rose-400'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-rose-300'
            }`}
          >
            <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>الغائبون</span>
              {activeListTab === 'absent' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </div>
            <div className="text-sm font-black text-rose-600 dark:text-rose-400 font-mono">
              {absentRoster.length}
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleTab('unanswered')}
            className={`p-2 rounded-xl border text-right transition cursor-pointer ${
              activeListTab === 'unanswered'
                ? 'bg-amber-500/15 border-amber-400'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-amber-300'
            }`}
          >
            <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>لم يجيبوا</span>
              {activeListTab === 'unanswered' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </div>
            <div className="text-sm font-black text-amber-600 dark:text-amber-400 font-mono">
              {unansweredList.length}
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleTab('answers')}
            className={`p-2 rounded-xl border text-right transition cursor-pointer ${
              activeListTab === 'answers'
                ? 'bg-emerald-500/15 border-emerald-400'
                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 hover:border-emerald-300'
            }`}
          >
            <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center justify-between">
              <span>إجابات</span>
              {activeListTab === 'answers' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </div>
            <div className="text-sm font-black text-emerald-600 dark:text-emerald-400 font-mono">
              {answerEntries.length}
            </div>
          </button>
        </div>

        {/* Collapsible Details Box — only visible when teacher clicks a pill */}
        {activeListTab && (
          <div className="max-h-52 overflow-y-auto rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5 space-y-1.5 text-xs">
            {activeListTab === 'expected' &&
              (expectedRoster.length === 0 ? (
                <div className="text-center text-slate-400 py-3">القائمة المسجلة فارغة</div>
              ) : (
                expectedRoster.map((s) => (
                  <div
                    key={s.key}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-800 dark:text-slate-100">{s.name}</span>
                      {s.preferredLang && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold">
                          {s.preferredLang === 'th' ? '🇹🇭 TH' : s.preferredLang === 'en' ? '🇬🇧 EN' : '🇸🇦 AR'}
                        </span>
                      )}
                      {s.telegramLinked && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 font-bold">
                          تيليغرام ✈️
                        </span>
                      )}
                    </div>
                    {s.studentId && <span className="font-mono text-[11px] text-slate-500">#{s.studentId}</span>}
                  </div>
                ))
              ))}

            {activeListTab === 'present' &&
              (connectedStudents.length === 0 ? (
                <div className="text-center text-slate-400 py-3">لا يوجد طلاب متصلون حالياً</div>
              ) : (
                connectedStudents.map((s, idx) => (
                  <div
                    key={`${s.username}_${s.sheetNumber}_${idx}`}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-500/20"
                  >
                    <span className="font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-emerald-500" />
                      {s.username}
                    </span>
                    {s.sheetNumber && <span className="font-mono text-[11px] text-slate-500">#{s.sheetNumber}</span>}
                  </div>
                ))
              ))}

            {activeListTab === 'absent' &&
              (absentRoster.length === 0 ? (
                <div className="text-center text-emerald-500 font-bold py-3">جميع المسجلين حاضرون في البث</div>
              ) : (
                absentRoster.map((s) => (
                  <div
                    key={s.key}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-500/20"
                  >
                    <div className="flex items-center gap-2">
                      <UserX className="w-3.5 h-3.5 text-rose-500" />
                      <span className="font-bold text-slate-800 dark:text-slate-100">{s.name}</span>
                      {s.telegramLinked && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-600 dark:text-sky-300 font-bold">
                          تيليغرام ✓
                        </span>
                      )}
                    </div>
                    {s.studentId && <span className="font-mono text-[11px] text-slate-500">#{s.studentId}</span>}
                  </div>
                ))
              ))}

            {activeListTab === 'unanswered' &&
              (unansweredList.length === 0 ? (
                <div className="text-center text-slate-400 py-3">لا يوجد طلاب منتظرون للإجابة</div>
              ) : (
                unansweredList.map((s, idx) => (
                  <div
                    key={`${s.username}_${s.sheetNumber}_${idx}`}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-500/20"
                  >
                    <span className="font-bold text-slate-800 dark:text-slate-100">{s.username}</span>
                    <span className="text-[11px] text-amber-500 font-bold">لم يجب بعد</span>
                  </div>
                ))
              ))}

            {activeListTab === 'answers' &&
              (answerEntries.length === 0 ? (
                <div className="text-center text-slate-400 py-3">لا توجد إجابات مسجلة للسؤال الحالي</div>
              ) : (
                answerEntries.map((sub, idx) => (
                  <div
                    key={`${sub.username}_${idx}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-500/20"
                  >
                    <span className="font-bold text-slate-800 dark:text-slate-100">{sub.username}</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 truncate max-w-[55%]">
                      {sub.answer}
                    </span>
                  </div>
                ))
              ))}
          </div>
        )}

        {/* Dedicated 'الحضور' Sheet Sync & Live Attendance/Results Inspector */}
        <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowAttendanceSheetBox((prev) => !prev)}
            className={`px-3 py-1.5 rounded-xl border text-[11px] font-black flex items-center gap-1.5 cursor-pointer transition ${
              showAttendanceSheetBox
                ? 'bg-emerald-600 text-white border-emerald-500'
                : 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>سجل ورقة الحضور والنتائج ({attendanceRecords.length})</span>
            {showAttendanceSheetBox ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSyncingAttendanceSheet}
              onClick={handleManualSyncAttendanceSheet}
              className="px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSyncingAttendanceSheet ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>تهيئة / مزامنة ورقة (الحضور)</span>
            </button>

            <button
              type="button"
              onClick={() => setShowArchiveModal(true)}
              className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-black flex items-center gap-1.5 cursor-pointer transition"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>ترحيل وأرشفة وتنظيف الدورة</span>
            </button>
          </div>
        </div>

        {showAttendanceSheetBox && (
          <div className="max-h-60 overflow-y-auto rounded-xl bg-slate-50 dark:bg-slate-950 border border-emerald-500/30 p-2.5 space-y-1.5 text-[11px]">
            {attendanceRecords.length === 0 ? (
              <div className="text-center text-slate-400 py-3">
                لا يوجد سجل لورقة (الحضور) في الجلسة الحالية بعد — سيتم تعبئتها تلقائياً عند «بدء البرنامج» أو انقر «تهيئة / مزامنة».
              </div>
            ) : (
              attendanceRecords.map((rec) => (
                <div
                  key={rec.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-black shrink-0 ${
                        rec.status === 'حاضر'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                      }`}
                    >
                      {rec.status}
                    </span>
                    <span className="font-bold text-slate-800 dark:text-slate-100 truncate">
                      {rec.studentName}
                    </span>
                    {rec.studentId && (
                      <span className="text-[10px] font-mono text-slate-400">#{rec.studentId}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                    {rec.joinedTimeStr && <span className="font-mono">⏰ {rec.joinedTimeStr}</span>}
                    {rec.exercisesSolvedCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 font-bold">
                        تمارين: {rec.exercisesSolvedCount}
                      </span>
                    )}
                    {rec.directQuestionsSummary && (
                      <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 font-bold">
                        مباشرة: {rec.directQuestionsSummary}
                      </span>
                    )}
                    {rec.videoQuestionsSummary && (
                      <span className="px-1.5 py-0.5 rounded bg-violet-500/10 text-violet-700 dark:text-violet-300 font-bold">
                        فيديو: {rec.videoQuestionsSummary}
                      </span>
                    )}
                    {rec.quizSummary && (
                      <span className="px-1.5 py-0.5 rounded bg-fuchsia-500/10 text-fuchsia-700 dark:text-fuchsia-300 font-bold">
                        كويز: {rec.quizSummary}
                      </span>
                    )}
                    {rec.finalResultSummary ? (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-black">
                        {rec.finalResultSummary}
                      </span>
                    ) : (
                      rec.averageScore !== null &&
                      rec.averageScore !== undefined && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-black">
                          {rec.averageScore}% ({rec.finalEvaluation})
                        </span>
                      )
                    )}
                    {rec.telegramStatus && (
                      <span className="text-sky-600 dark:text-sky-400 font-bold">
                        {rec.telegramStatus}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* 3. Telegram Notifications Automation (تيليغرام_الطلاب in spoke-2) */}
      <div className="rounded-2xl bg-sky-500/5 border border-sky-500/30 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs sm:text-sm font-black text-slate-900 dark:text-white">
                رسائل وإشعارات تيليغرام (تيليغرام_الطلاب)
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                إرسال مباشر من النظام الحالي باستخدام معرفات الطلاب من تيليغرام_الطلاب
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {tgBotConfig.loaded && (
              <span
                className={`px-2.5 py-1 rounded-xl text-[10px] font-bold border ${
                  tgBotConfig.hasBotToken
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/15 border-rose-500/40 text-rose-600 dark:text-rose-300'
                }`}
                title={tgBotConfig.error || ''}
              >
                {tgBotConfig.hasBotToken
                  ? `البوت متصل${
                      draftBotUsername || tgBotConfig.botUsername
                        ? `: @${(draftBotUsername || tgBotConfig.botUsername || '').replace(/^@/, '')}`
                        : ''
                    } • ${
                      tgBotConfig.tokenSource === 'env'
                        ? 'توكن الخادم'
                        : 'متزامن من spoke-2'
                    } • المربوطون: ${telegramUsers.length}`
                  : tgBotConfig.error
                    ? `⚠️ ${tgBotConfig.error}`
                    : '⚠️ توكن البوت غير مضبوط في الخادم أو تيليغرام_الإعدادات'}
              </span>
            )}
            <button
              type="button"
              onClick={() => saveTelegramPatch({ enabled: !telegram.enabled })}
              className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                telegram.enabled
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
              }`}
            >
              {telegram.enabled ? 'مفعّل ✓' : 'معطّل'}
            </button>
          </div>
        </div>

        {/* Local Bot Username, Admin Chat ID & Quick Test Button */}
        <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-sky-500/20 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
          <div className="sm:col-span-4">
            <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-400 mb-1">
              اسم البوت (Bot Username)
            </label>
            <input
              type="text"
              dir="ltr"
              value={draftBotUsername}
              onChange={(e) => {
                const val = e.target.value;
                setDraftBotUsername(val);
                scheduleDebouncedSave(() => saveTelegramPatch({ botUsername: val.trim() }));
              }}
              onBlur={() => {
                const trimmed = draftBotUsername.trim();
                if (trimmed !== (telegram.botUsername || '')) {
                  saveTelegramPatch({ botUsername: trimmed });
                }
              }}
              placeholder="@my_bot"
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-sky-400"
            />
          </div>

          <div className="sm:col-span-4">
            <label className="block text-[10px] font-bold text-slate-600 dark:text-slate-400 mb-1">
              المعرف الإداري (Admin Chat ID)
            </label>
            <input
              type="text"
              dir="ltr"
              value={draftAdminChatId}
              onChange={(e) => {
                const val = e.target.value;
                setDraftAdminChatId(val);
                scheduleDebouncedSave(() => saveTelegramPatch({ adminChatId: val.trim() }));
              }}
              onBlur={() => {
                const trimmed = draftAdminChatId.trim();
                if (trimmed !== (telegram.adminChatId || '')) {
                  saveTelegramPatch({ adminChatId: trimmed });
                }
              }}
              placeholder="123456789"
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-sky-400"
            />
          </div>

          <div className="sm:col-span-4">
            <button
              type="button"
              disabled={isTestingAdmin || isSendingTelegram !== null}
              onClick={handleTestAdminTelegram}
              className="w-full px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isTestingAdmin ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>اختبار إرسال للمعرف الإداري</span>
            </button>
          </div>
        </div>

        {/* Language Mode Selector for Telegram Messages */}
        <div className="p-2.5 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-sky-500/20 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-sky-500 shrink-0" />
            <div>
              <div className="text-xs font-black text-slate-800 dark:text-slate-100">
                لغة إرسال رسائل تيليغرام
              </div>
              <div className="text-[10px] text-slate-500">
                اختر لغة الرسالة أو إرسالها تلقائياً حسب لغة الطالب في ورقة ID registrants
              </div>
            </div>
          </div>

          <select
            value={telegram.sendLanguageMode || 'ar'}
            onChange={(e) =>
              saveTelegramPatch({
                sendLanguageMode: e.target.value as TelegramSendLanguageMode,
              })
            }
            className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:border-sky-400"
          >
            <option value="ar">العربية فقط</option>
            <option value="th">التايلاندية فقط (ภาษาไทย)</option>
            <option value="en">الإنجليزية فقط (English)</option>
            <option value="ar_th">ثنائي اللغة (عربي + تايلاندي)</option>
            <option value="ar_en">ثنائي اللغة (عربي + إنجليزي)</option>
            <option value="all">جميع اللغات (عربي + تايلاندي + إنجليزي)</option>
            <option value="student_pref">حسب لغة كل طالب تلقائياً</option>
          </select>
        </div>

        {/* Five automated trigger switches */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer">
            <div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">1) عند بداية البرنامج</div>
              <div className="text-[10px] text-slate-500">يرسل رابط الدخول والرمز عند «بدء البث»</div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(telegram.sendOnProgramStart)}
              onChange={(e) => saveTelegramPatch({ sendOnProgramStart: e.target.checked })}
              className="w-4 h-4 accent-sky-600"
            />
          </label>

          <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer">
            <div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100">2) تأكيد تسجيل الدخول</div>
              <div className="text-[10px] text-slate-500">يصل للطالب فور دخوله الحصة المباشرة</div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(telegram.sendOnStudentLogin)}
              onChange={(e) => saveTelegramPatch({ sendOnStudentLogin: e.target.checked })}
              className="w-4 h-4 accent-sky-600"
            />
          </label>

          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2 sm:col-span-2">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-500" />
                  <span>3) تحذير الغياب التلقائي للذين لم يدخلوا</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  يرسل تحذيراً تلقائياً للغائبين كل مدة محددة وحتى عدد أقصى من التحذيرات
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(telegram.absenceWarningEnabled)}
                onChange={(e) => saveTelegramPatch({ absenceWarningEnabled: e.target.checked })}
                className="w-4 h-4 accent-amber-500"
              />
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-100 dark:border-slate-800 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">كل:</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={draftIntervalMin}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraftIntervalMin(val);
                    const parsed = Math.max(1, Number(val) || 10);
                    scheduleDebouncedSave(() => saveTelegramPatch({ absenceIntervalMinutes: parsed }));
                  }}
                  onBlur={() => {
                    const parsed = Math.max(1, Number(draftIntervalMin) || 10);
                    setDraftIntervalMin(String(parsed));
                    if (parsed !== telegram.absenceIntervalMinutes) {
                      saveTelegramPatch({ absenceIntervalMinutes: parsed });
                    }
                  }}
                  className="w-16 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 font-mono text-center text-xs font-bold"
                />
                <span className="text-[11px] text-slate-500">دقيقة</span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-600 dark:text-slate-400">عدد التحذيرات:</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={draftMaxWarn}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraftMaxWarn(val);
                    const parsed = Math.max(1, Number(val) || 2);
                    scheduleDebouncedSave(() => saveTelegramPatch({ absenceMaxWarnings: parsed }));
                  }}
                  onBlur={() => {
                    const parsed = Math.max(1, Number(draftMaxWarn) || 2);
                    setDraftMaxWarn(String(parsed));
                    if (parsed !== telegram.absenceMaxWarnings) {
                      saveTelegramPatch({ absenceMaxWarnings: parsed });
                    }
                  }}
                  className="w-14 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 font-mono text-center text-xs font-bold"
                />
                <span className="text-[11px] text-slate-500">مرات</span>
              </div>

              {isProgramRunning && (
                <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-300 text-[10px] font-bold">
                  أُرسِل: {attendanceConfig.warningTracker?.wavesSent || 0} / {telegram.absenceMaxWarnings}
                </span>
              )}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-emerald-500/30 space-y-2 sm:col-span-2">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Heart className="w-3.5 h-3.5 text-emerald-500" />
                  <span>4) رسالة الشكر والنتائج النهائية للحاضرين عند «إنهاء البرنامج»</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  تُرسل تلقائياً للطلاب الحاضرين شاملةً الدرجات والتقييم النهائي ووقت الحضور عند إنهاء البرنامج
                </div>
              </div>
              <input
                type="checkbox"
                checked={Boolean(telegram.sendThankYouOnEnd)}
                onChange={(e) => saveTelegramPatch({ sendThankYouOnEnd: e.target.checked })}
                className="w-4 h-4 accent-emerald-600"
              />
            </label>

            <label className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
              <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                تضمين ملخص الدرجات والتقييم النهائي وتفاصيل الإجابات تلقائياً داخل الرسالة
              </span>
              <input
                type="checkbox"
                checked={telegram.includeResultsOnEnd !== false}
                onChange={(e) => saveTelegramPatch({ includeResultsOnEnd: e.target.checked })}
                className="w-4 h-4 accent-emerald-600"
              />
            </label>
          </div>

          <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 cursor-pointer sm:col-span-2">
            <div>
              <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-500" />
                <span>5) رسالة احتساب الغياب عند «إنهاء البرنامج»</span>
              </div>
              <div className="text-[10px] text-slate-500">
                تُرسل تلقائياً للطلاب الذين استمر غيابهم حتى لحظة إنهاء البرنامج
              </div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(telegram.sendAbsentSummaryOnEnd)}
              onChange={(e) => saveTelegramPatch({ sendAbsentSummaryOnEnd: e.target.checked })}
              className="w-4 h-4 accent-rose-500"
            />
          </label>

          {/* 6) نظام التقفيل التلقائي عند الخمول أو انقطاع الكهرباء */}
          <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-indigo-500/30 space-y-2.5 sm:col-span-2">
            <label className="flex items-center justify-between gap-2 cursor-pointer">
              <div>
                <div className="text-xs font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                  <Power className="w-3.5 h-3.5 text-indigo-500" />
                  <span>6) التقفيل التلقائي للجلسة (عند الخمول أو انقطاع الكهرباء)</span>
                </div>
                <div className="text-[10px] text-slate-500">
                  يعتمد فقط على نشاط الإدارة والبث والفيديو (دخول الطلاب أو خروجهم لا يُبقي الجلسة مفتوحة). يظهر تنبيه عدّاد قبل الإنهاء، وإذا أُغلقت الشاشة أو انقطعت الكهرباء يُقفل داخلياً من الخادم.
                </div>
              </div>
              <input
                type="checkbox"
                checked={autoCloseCfg.enabled !== false}
                onChange={(e) => saveAutoClosePatch({ enabled: e.target.checked })}
                className="w-4 h-4 accent-indigo-600"
              />
            </label>

            {autoCloseCfg.enabled !== false && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  <span>مهلة الخمول قبل التنبيه:</span>
                  <input
                    type="number"
                    min={5}
                    max={480}
                    value={draftIdleMinutes}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraftIdleMinutes(val);
                      const num = Number(val);
                      if (Number.isFinite(num) && num >= 5) {
                        if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current);
                        saveDebounceRef.current = setTimeout(() => {
                          saveAutoClosePatch({ idleMinutes: Math.round(num) });
                        }, 500);
                      }
                    }}
                    onBlur={() => {
                      const num = Math.max(5, Math.min(480, Math.round(Number(draftIdleMinutes) || 60)));
                      setDraftIdleMinutes(String(num));
                      if (num !== autoCloseCfg.idleMinutes) {
                        saveAutoClosePatch({ idleMinutes: num });
                      }
                    }}
                    className="w-16 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-bold text-center tabular-nums"
                  />
                  <span className="text-slate-500">دقيقة</span>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  <span>مهلة نافذة التحذير:</span>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={draftWarningMinutes}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDraftWarningMinutes(val);
                      const num = Number(val);
                      if (Number.isFinite(num) && num >= 1) {
                        if (saveDebounceRef.current) clearTimeout(saveDebounceRef.current);
                        saveDebounceRef.current = setTimeout(() => {
                          saveAutoClosePatch({ warningMinutes: Math.round(num) });
                        }, 500);
                      }
                    }}
                    onBlur={() => {
                      const num = Math.max(1, Math.min(60, Math.round(Number(draftWarningMinutes) || 5)));
                      setDraftWarningMinutes(String(num));
                      if (num !== autoCloseCfg.warningMinutes) {
                        saveAutoClosePatch({ warningMinutes: num });
                      }
                    }}
                    className="w-16 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-bold text-center tabular-nums"
                  />
                  <span className="text-slate-500">دقيقة</span>
                </div>

                <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    <span>تنبيه المشرف في تيليغرام عند التقفيل التلقائي</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={autoCloseCfg.notifyAdminTelegramOnAutoEnd !== false}
                    onChange={(e) =>
                      saveAutoClosePatch({ notifyAdminTelegramOnAutoEnd: e.target.checked })
                    }
                    className="w-4 h-4 accent-indigo-600"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 cursor-pointer">
                  <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                    إرسال رسائل الشكر والغياب للطلاب تلقائياً عند التقفيل
                  </span>
                  <input
                    type="checkbox"
                    checked={Boolean(autoCloseCfg.sendStudentTelegramOnAutoEnd)}
                    onChange={(e) =>
                      saveAutoClosePatch({ sendStudentTelegramOnAutoEnd: e.target.checked })
                    }
                    className="w-4 h-4 accent-indigo-600"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Manual Quick Actions & Custom Templates Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isSendingTelegram !== null}
            onClick={handleManualSendProgramStart}
            className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSendingTelegram === 'start' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>إرسال دعوة البث الآن</span>
          </button>

          <button
            type="button"
            disabled={isSendingTelegram !== null}
            onClick={handleManualSendAbsenceWarning}
            className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSendingTelegram === 'warning' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Bell className="w-3.5 h-3.5" />}
            <span>تحذير الغائبين ({absentRoster.length})</span>
          </button>

          <button
            type="button"
            disabled={isSendingTelegram !== null}
            onClick={handleManualSendThankYou}
            className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {isSendingTelegram === 'thankYou' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Heart className="w-3.5 h-3.5" />}
            <span>شكر الحاضرين ({presentThankYouRecipients.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCustomSender((p) => !p)}
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              showCustomSender
                ? 'bg-indigo-600 text-white border-indigo-500'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>رسالة خاصة / إضافة قوالب</span>
          </button>

          <button
            type="button"
            onClick={() => setShowTemplatesDrawer((p) => !p)}
            className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${
              showTemplatesDrawer
                ? 'bg-sky-600 text-white border-sky-500'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Languages className="w-3.5 h-3.5" />
            <span>تعديل وترجمة نصوص الرسائل</span>
          </button>
        </div>

        {/* Multilingual Editable Templates Drawer */}
        {showTemplatesDrawer && (
          <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ar', label: 'العربية (AR)' },
                    { id: 'th', label: 'التايلاندية (TH)' },
                    { id: 'en', label: 'الإنجليزية (EN)' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTemplateEditorLang(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-black transition cursor-pointer ${
                      templateEditorLang === tab.id
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isTranslatingTemplates || isSavingConfig}
                  onClick={handleAutoTranslateAllTemplates}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/25 text-[11px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {isTranslatingTemplates ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Languages className="w-3 h-3" />
                  )}
                  <span>ترجمة الكل من العربية (TH + EN)</span>
                </button>

                <button
                  type="button"
                  disabled={isSavingConfig}
                  onClick={() =>
                    saveTelegramPatch(buildEffectiveTelegramForSave(draftTemplates)).then(() =>
                      notify('تم حفظ جميع قوالب رسائل تيليغرام ولغاتها بنجاح ✅')
                    )
                  }
                  className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  حفظ التغييرات
                </button>
              </div>
            </div>

            <div className="text-[11px] text-slate-500">
              المتغيرات المتاحة: <code className="font-mono">{'{name}'}</code>،{' '}
              <code className="font-mono">{'{program}'}</code>،{' '}
              <code className="font-mono">{'{classroom}'}</code>،{' '}
              <code className="font-mono">{'{link}'}</code>،{' '}
              <code className="font-mono">{'{pin}'}</code>،{' '}
              <code className="font-mono">{'{wave}'}</code>،{' '}
              <code className="font-mono">{'{results}'}</code>،{' '}
              <code className="font-mono">{'{score}'}</code>،{' '}
              <code className="font-mono">{'{grade}'}</code>،{' '}
              <code className="font-mono">{'{attendance_time}'}</code>
            </div>

            {(
              [
                { key: 'start', label: '1) رسالة بداية البرنامج' },
                { key: 'login', label: '2) رسالة تأكيد تسجيل الدخول' },
                { key: 'warning', label: '3) رسالة تحذير الغياب' },
                { key: 'thankYou', label: '4) رسالة الشكر التلقائية عند إنهاء البرنامج' },
                { key: 'endAbsent', label: '5) رسالة احتساب الغياب عند إنهاء البرنامج' },
              ] as Array<{ key: TelegramTemplateKey; label: string }>
            ).map((item) => (
              <div key={item.key}>
                <label className="block font-bold text-[11px] mb-1 text-slate-700 dark:text-slate-200">
                  {item.label}{' '}
                  <span className="text-[10px] font-mono text-sky-600 dark:text-sky-400">
                    ({templateEditorLang.toUpperCase()})
                  </span>
                </label>
                <textarea
                  rows={2}
                  dir={templateEditorLang === 'ar' ? 'rtl' : 'ltr'}
                  value={draftTemplates[item.key][templateEditorLang]}
                  onChange={(e) =>
                    handleTemplateFieldChange(item.key, templateEditorLang, e.target.value)
                  }
                  className="w-full p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs"
                />
              </div>
            ))}
          </div>
        )}

        {/* Feature 5 + Presets Manager: Private / Group Message Composer */}
        {showCustomSender && (
          <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-indigo-500/40 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-black text-indigo-600 dark:text-indigo-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                <span>إرسال رسالة خاصة وإدارة القوالب المخصصة</span>
              </span>
              <span className="text-[10px] text-slate-500">
                المستهدفون: <b className="font-mono">{effectiveCustomRecipients.length}</b> طالب
              </span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'absent', label: `الغائبون (${absentRoster.length})` },
                  { id: 'present', label: `الحاضرون (${presentRoster.length})` },
                  { id: 'all', label: `الكل (${allTelegramSelectableRoster.length})` },
                  { id: 'custom', label: `تحديد يدوي (${selectedCustomKeys.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCustomGroupFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    customGroupFilter === tab.id
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {customGroupFilter === 'custom' && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={customSearchQuery}
                    onChange={(e) => setCustomSearchQuery(e.target.value)}
                    placeholder="ابحث عن اسم طالب أو رقم..."
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedCustomKeys(
                        allTelegramSelectableRoster.filter((r) => r.telegramLinked).map((r) => r.key)
                      )
                    }
                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-bold cursor-pointer"
                  >
                    تحديد الكل
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedCustomKeys([])}
                    className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-bold cursor-pointer"
                  >
                    إلغاء الكل
                  </button>
                </div>

                <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-1">
                  {filteredCustomPool.map((stu) => {
                    const selected = selectedCustomKeys.includes(stu.key);
                    return (
                      <button
                        key={stu.key}
                        type="button"
                        onClick={() =>
                          setSelectedCustomKeys((prev) =>
                            prev.includes(stu.key) ? prev.filter((k) => k !== stu.key) : [...prev, stu.key]
                          )
                        }
                        className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-right transition cursor-pointer ${
                          selected
                            ? 'bg-indigo-500/15 border-indigo-500 text-indigo-700 dark:text-indigo-200'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <span className="truncate font-bold text-[11px]">{stu.name}</span>
                        <span className="flex items-center gap-1 shrink-0 text-[10px]">
                          {stu.preferredLang && (
                            <span className="text-[9px] px-1 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold">
                              {stu.preferredLang === 'th' ? 'TH' : stu.preferredLang === 'en' ? 'EN' : 'AR'}
                            </span>
                          )}
                          {stu.telegramLinked ? (
                            <span className="text-sky-500">✈️</span>
                          ) : (
                            <span className="text-slate-400">غير مربوط</span>
                          )}
                          {selected && <Check className="w-3 h-3 text-indigo-500" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Saved Custom Presets (Add / Edit / Delete / Load) */}
            {(telegram.customPresets || []).length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                <div className="text-[10px] font-bold text-slate-500">القوالب المحفوظة (انقر للتعبئة أو التعديل):</div>
                <div className="flex flex-wrap gap-1.5">
                  {(telegram.customPresets || []).map((preset) => (
                    <div
                      key={preset.id}
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2 py-1"
                    >
                      <button
                        type="button"
                        onClick={() => handleApplyPreset(preset, false)}
                        className="text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:text-indigo-500 cursor-pointer"
                      >
                        {preset.title}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApplyPreset(preset, true)}
                        title="تعديل القالب"
                        className="text-slate-400 hover:text-amber-500 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomPreset(preset.id)}
                        title="حذف القالب"
                        className="text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Multilingual Tabs + Translate Button for Custom Message */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: 'ar', label: 'عربي (AR)' },
                    { id: 'th', label: 'تايلاندي (TH)' },
                    { id: 'en', label: 'إنجليزي (EN)' },
                  ] as const
                ).map((tItem) => (
                  <button
                    key={tItem.id}
                    type="button"
                    onClick={() => setCustomEditorLang(tItem.id)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                      customEditorLang === tItem.id
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {tItem.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isTranslatingCustom}
                  onClick={handleAutoTranslateCustomMessage}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-700 dark:text-amber-300 text-[10px] font-black flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {isTranslatingCustom ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Languages className="w-3 h-3" />
                  )}
                  <span>ترجمة للتايلاندية والإنجليزية</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowPresetForm((prev) => !prev);
                    if (showPresetForm) {
                      setEditingPresetId(null);
                      setPresetTitleDraft('');
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>{editingPresetId ? 'تحديث القالب' : 'حفظ كقالب جديد'}</span>
                </button>
              </div>
            </div>

            {showPresetForm && (
              <div className="p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-indigo-500/30 flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={presetTitleDraft}
                  onChange={(e) => setPresetTitleDraft(e.target.value)}
                  placeholder="اسم القالب المخصص (مثال: تذكير الواجب)..."
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs"
                />
                <button
                  type="button"
                  disabled={isSavingConfig}
                  onClick={handleSaveCustomPreset}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  {editingPresetId ? 'حفظ التعديل' : 'إضافة للقوالب'}
                </button>
              </div>
            )}

            <textarea
              rows={3}
              dir={customEditorLang === 'ar' ? 'rtl' : 'ltr'}
              value={
                customEditorLang === 'ar'
                  ? customMessage
                  : customEditorLang === 'th'
                    ? customMessageTh
                    : customMessageEn
              }
              onChange={(e) => {
                const v = e.target.value;
                if (customEditorLang === 'ar') setCustomMessage(v);
                else if (customEditorLang === 'th') setCustomMessageTh(v);
                else setCustomMessageEn(v);
              }}
              placeholder="اكتب رسالتك الخاصة هنا... يمكنك استخدام {name} و {program} و {link}"
              className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:border-indigo-400"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCustomMessage(
                      `تنبيه سريع {name}: الحصة المباشرة لبرنامج {program} بدأت الآن تفضل بالدخول: {link}`
                    );
                    setCustomMessageTh(
                      `แจ้งเตือนด่วน {name}: การเรียนสดโปรแกรม {program} เริ่มแล้ว กรุณาเข้าสู่ระบบ: {link}`
                    );
                    setCustomMessageEn(
                      `Quick reminder {name}: The live class for {program} has started. Join here: {link}`
                    );
                  }}
                  className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-bold cursor-pointer"
                >
                  قالب دعوة سريع
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomMessage(
                      `أحسنت يا {name} 🌟 شكراً لتفاعلك المميز في حصة {program}.`
                    );
                    setCustomMessageTh(
                      `เก่งมากคุณ {name} 🌟 ขอบคุณสำหรับการมีส่วนร่วมที่ยอดเยี่ยมในคาบ {program}`
                    );
                    setCustomMessageEn(
                      `Well done {name} 🌟 Thank you for your active participation in {program}.`
                    );
                  }}
                  className="px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[10px] font-bold cursor-pointer"
                >
                  قالب شكر وتقدير
                </button>
              </div>

              <button
                type="button"
                disabled={isSendingTelegram === 'custom'}
                onClick={handleSendCustomMessage}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isSendingTelegram === 'custom' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>إرسال الرسالة الخاصة</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <ArchiveAndCleanModal
        isOpen={showArchiveModal}
        onClose={() => setShowArchiveModal(false)}
        sessionState={sessionState}
        spokeWebhookUrl={webhookUrl}
        onCompleted={({ courseLabel }) => {
          onNotice?.(`تمت أرشفة وتنظيف دورة "${courseLabel}" بنجاح!`, 'success');
        }}
      />
    </div>
  );
}
