import { 
  doc, 
  getDoc, 
  getDocs,
  setDoc, 
  updateDoc, 
  onSnapshot, 
  serverTimestamp,
  runTransaction,
  collection,
  query,
  limit,
  where,
  writeBatch,
  deleteDoc
} from 'firebase/firestore';
import { db } from './firebase';
import { 
  LiveSessionState, 
  LiveQuestionItem, 
  LiveConnectedStudent, 
  LiveStudentAnswerSubmission,
  LiveStudentMessage,
  normalizeArabicText,
  QuizActiveState,
  QuizQuestionItem,
  QuizStudentProgress,
  QuizStudentAnswerDetail,
  LiveStreamConfig,
  LiveStreamQuality,
  LiveAttendanceConfig,
  LiveAttendanceTelegramSettings,
  ScriptSubtitleLine,
  LiveSubtitleState,
  AdminSheetUser,
  AdminAccessConfig,
  VoteOption,
  VotePresetQuestion,
  VotePresetOptionSet,
  VoteExtraGroup,
  VoteExtraItem,
  VoteChartType,
  ActivePollState,
  VotingConfigState,
  VoteParticipantRecord,
  VoteSubmissionRecord,
  LiveExerciseActiveState,
  LiveExerciseConfigState,
  LiveExerciseSubmissionRecord,
  LiveExerciseType,
  LiveDailyStudentScoreRecord,
  LiveAttendanceRecord,
  SpokeMatchingPair,
  SpokePronunciationItem,
  SpokeWritingLesson,
  SpokeWritingStep,
  SpokeDictationExercise,
  AutoCloseConfig,
  ExerciseResultVisibilityMode
} from '../types';

const LIVE_DOC_REF = doc(db, 'live_sessions', 'main');
const PRESENCE_COL = collection(db, 'live_sessions', 'main', 'presence');
const PDF_LASER_DOC_REF = doc(db, 'live_sessions', 'pdf_laser');
const LIVE_CAPTION_DOC_REF = doc(db, 'live_sessions', 'live_caption');
const SUBTITLES_DOC_REF = doc(db, 'live_sessions', 'subtitles');
const ADMIN_ACCESS_DOC_REF = doc(db, 'live_sessions', 'admin_access');
const VOTING_DOC_REF = doc(db, 'live_sessions', 'voting');
const VOTING_PARTICIPANTS_COL = collection(db, 'live_sessions', 'voting', 'participants');
const VOTING_VOTES_COL = collection(db, 'live_sessions', 'voting', 'votes');
const LIVE_EXERCISE_DOC_REF = doc(db, 'live_sessions', 'live_exercise');
const LIVE_EXERCISE_SUBMISSIONS_COL = collection(db, 'live_sessions', 'live_exercise', 'submissions');
const LIVE_DAILY_SCORES_COL = collection(db, 'live_sessions', 'live_exercise', 'daily_scores');
export const LIVE_ATTENDANCE_COL = collection(db, 'live_sessions', 'live_attendance', 'records');

const PRESENCE_ACTIVE_WINDOW_MS = 150_000;

function getPresenceDocId(username: string, sheetNumber?: string): string {
  const normUser = normalizeArabicText(String(username || '')) || String(username || '').trim().toLowerCase();
  const cleanSheet = String(sheetNumber || '').trim();
  const base = cleanSheet ? `${normUser}__${cleanSheet}` : normUser;
  const encoded = encodeURIComponent(base || 'guest').replace(/%/g, '_');
  return `stu_${encoded}`.slice(0, 120);
}

interface PresenceDocRecord {
  username?: string;
  sheetNumber?: string;
  sessionId?: string;
  joinedAt?: number;
  lastPing?: number;
  pinVerified?: boolean;
  active?: boolean;
  preferredLang?: 'ar' | 'th' | 'en';
}

function normalizePreferredLang(raw: any): 'ar' | 'th' | 'en' {
  return raw === 'th' || raw === 'en' ? raw : 'ar';
}

function mergePresenceIntoConnectedStudents(
  rawLegacyStudents: any[],
  presenceDocs: PresenceDocRecord[],
  sessionId: string,
  presenceResetAt: number
): LiveConnectedStudent[] {
  const now = Date.now();
  const byIdentity = new Map<string, LiveConnectedStudent>();
  const leftKeys = new Set<string>();

  const getKey = (uname: string, sheet?: string) => {
    const u = normalizeArabicText(uname) || uname.trim().toLowerCase();
    const s = String(sheet || '').trim();
    return s ? `${u}::${s}` : u;
  };

  for (const p of presenceDocs) {
    const uname = String(p.username || '').trim();
    if (!uname) continue;
    const lastActive = Number(p.lastPing || p.joinedAt || 0);
    const matchesReset = lastActive >= presenceResetAt;
    const matchesSession = !p.sessionId || !sessionId || p.sessionId === sessionId;
    const key = getKey(uname, p.sheetNumber);
    const normU = normalizeArabicText(uname) || uname.toLowerCase();

    if (p.active === false) {
      leftKeys.add(key);
      leftKeys.add(normU);
      continue;
    }

    if (matchesReset && matchesSession && now - lastActive < PRESENCE_ACTIVE_WINDOW_MS) {
      byIdentity.set(key, {
        username: uname,
        sheetNumber: String(p.sheetNumber || '').trim(),
        joinedAt: Number(p.joinedAt || lastActive || now),
        lastPing: lastActive,
        pinVerified: p.pinVerified !== false,
        preferredLang: normalizePreferredLang(p.preferredLang),
      });
    }
  }

  for (const s of rawLegacyStudents) {
    const uname = String(s?.username || '').trim();
    if (!uname) continue;
    const lastActive = Number(s?.lastPing || s?.joinedAt || 0);
    const key = getKey(uname, s?.sheetNumber);
    const normU = normalizeArabicText(uname) || uname.toLowerCase();
    if (leftKeys.has(key) || leftKeys.has(normU)) continue;
    if (lastActive < presenceResetAt || now - lastActive >= PRESENCE_ACTIVE_WINDOW_MS) continue;
    const existing = byIdentity.get(key);
    if (!existing || lastActive > existing.lastPing) {
      byIdentity.set(key, {
        username: uname,
        sheetNumber: String(s?.sheetNumber || '').trim(),
        joinedAt: Number(s?.joinedAt || lastActive || now),
        lastPing: lastActive,
        pinVerified: s?.pinVerified !== false,
        preferredLang: normalizePreferredLang(s?.preferredLang),
      });
    }
  }

  return Array.from(byIdentity.values());
}

export const defaultLiveStreamConfig: LiveStreamConfig = {
  isActive: false,
  streamId: 'room_live_teacher',
  password: '',
  mode: 'video',
  quality: 'medium',
  useMeshcast: true,
  enableSubtitles: false,
  liveCaption: '',
  liveCaptionTh: '',
  liveCaptionEn: '',
  liveCaptionUpdatedAt: 0,
  startedAt: 0,
};

export const defaultLiveAttendanceConfig: LiveAttendanceConfig = {
  rosterSource: 'spoke_registrants',
  spokeWebhookUrl:
    'https://script.google.com/macros/s/AKfycbwQ15Ic3QPpITK1GlWOMYY8PQBBhmWxuYuFa5nbHIPqS3A9_z9p9r-4Nd0VfWn6yKpO3g/exec',
  programFilterQuery: '',
  programId: 'ALL',
  programName: '',
  classroomId: 'ALL',
  classroomName: '',
  telegram: {
    enabled: true,
    sendOnProgramStart: false,
    sendOnStudentLogin: false,
    absenceWarningEnabled: false,
    absenceIntervalMinutes: 10,
    absenceMaxWarnings: 2,
    sendThankYouOnEnd: false,
    includeResultsOnEnd: true,
    sendAbsentSummaryOnEnd: false,
    sendLanguageMode: 'ar',
    customStartTemplate: '',
    customLoginTemplate: '',
    customWarningTemplate: '',
    customThankYouTemplate: '',
    customEndAbsentTemplate: '',
    localizedTemplates: {},
    customPresets: [],
    botUsername: '',
    adminChatId: '',
  },
  warningTracker: {
    sessionId: '',
    wavesSent: 0,
    lastWaveAt: 0,
    perStudentCounts: {},
  },
  telegramDispatchLock: {
    sessionId: '',
    lastWarningWaveClaimed: 0,
    endDispatchedSessionId: '',
  },
};

function sanitizeStreamQuality(q: any): LiveStreamQuality {
  return q === 'low' || q === 'high' ? q : 'medium';
}

function sanitizeSendLangMode(mode: any): NonNullable<LiveAttendanceConfig['telegram']['sendLanguageMode']> {
  if (
    mode === 'ar' ||
    mode === 'th' ||
    mode === 'en' ||
    mode === 'ar_th' ||
    mode === 'ar_en' ||
    mode === 'all' ||
    mode === 'student_pref'
  ) {
    return mode;
  }
  return 'ar';
}

function sanitizeLocalizedBlock(raw: any): { ar: string; th: string; en: string } {
  return {
    ar: String(raw?.ar || ''),
    th: String(raw?.th || ''),
    en: String(raw?.en || ''),
  };
}

export const defaultAutoCloseConfig: AutoCloseConfig = {
  enabled: true,
  idleMinutes: 60,
  warningMinutes: 5,
  sendStudentTelegramOnAutoEnd: false,
  notifyAdminTelegramOnAutoEnd: true,
};

function sanitizeAutoCloseConfig(raw: any): AutoCloseConfig {
  const cfg = raw || {};
  return {
    enabled: cfg.enabled !== false,
    idleMinutes: Math.max(5, Math.min(360, Number(cfg.idleMinutes || 60))),
    warningMinutes: Math.max(1, Math.min(30, Number(cfg.warningMinutes || 5))),
    sendStudentTelegramOnAutoEnd: Boolean(cfg.sendStudentTelegramOnAutoEnd),
    notifyAdminTelegramOnAutoEnd: cfg.notifyAdminTelegramOnAutoEnd !== false,
  };
}

function sanitizeAttendanceConfig(raw: any): LiveAttendanceConfig {
  const tg = raw?.telegram || {};
  const wt = raw?.warningTracker || {};
  const lock = raw?.telegramDispatchLock || {};
  const loc = tg.localizedTemplates || {};
  const rawPresets = Array.isArray(tg.customPresets) ? tg.customPresets : [];

  return {
    rosterSource: raw?.rosterSource === 'settings' ? 'settings' : 'spoke_registrants',
    spokeWebhookUrl:
      typeof raw?.spokeWebhookUrl === 'string' && raw.spokeWebhookUrl.trim().startsWith('http')
        ? raw.spokeWebhookUrl.trim()
        : defaultLiveAttendanceConfig.spokeWebhookUrl,
    programFilterQuery: String(raw?.programFilterQuery || ''),
    programId: String(raw?.programId || 'ALL') || 'ALL',
    programName: String(raw?.programName || ''),
    classroomId: String(raw?.classroomId || 'ALL') || 'ALL',
    classroomName: String(raw?.classroomName || ''),
    telegram: {
      enabled: tg.enabled !== false,
      sendOnProgramStart: Boolean(tg.sendOnProgramStart),
      sendOnStudentLogin: Boolean(tg.sendOnStudentLogin),
      absenceWarningEnabled: Boolean(tg.absenceWarningEnabled),
      absenceIntervalMinutes: Math.max(1, Number(tg.absenceIntervalMinutes || 10)),
      absenceMaxWarnings: Math.max(1, Number(tg.absenceMaxWarnings || 2)),
      sendThankYouOnEnd: Boolean(tg.sendThankYouOnEnd),
      includeResultsOnEnd: tg.includeResultsOnEnd !== false,
      sendAbsentSummaryOnEnd: Boolean(tg.sendAbsentSummaryOnEnd),
      sendLanguageMode: sanitizeSendLangMode(tg.sendLanguageMode),
      customStartTemplate: String(tg.customStartTemplate || ''),
      customLoginTemplate: String(tg.customLoginTemplate || ''),
      customWarningTemplate: String(tg.customWarningTemplate || ''),
      customThankYouTemplate: String(tg.customThankYouTemplate || ''),
      customEndAbsentTemplate: String(tg.customEndAbsentTemplate || ''),
      localizedTemplates: {
        start: sanitizeLocalizedBlock(loc.start),
        login: sanitizeLocalizedBlock(loc.login),
        warning: sanitizeLocalizedBlock(loc.warning),
        thankYou: sanitizeLocalizedBlock(loc.thankYou),
        endAbsent: sanitizeLocalizedBlock(loc.endAbsent),
      },
      customPresets: rawPresets
        .filter((p: any) => p && (p.title || p.ar || p.th || p.en))
        .map((p: any, idx: number) => ({
          id: String(p.id || `preset_${idx + 1}`),
          title: String(p.title || `قالب ${idx + 1}`),
          ar: String(p.ar || ''),
          th: String(p.th || ''),
          en: String(p.en || ''),
        })),
      botUsername: String(tg.botUsername || ''),
      adminChatId: String(tg.adminChatId || ''),
    },
    warningTracker: {
      sessionId: String(wt.sessionId || ''),
      wavesSent: Number(wt.wavesSent || 0),
      lastWaveAt: Number(wt.lastWaveAt || 0),
      perStudentCounts:
        wt.perStudentCounts && typeof wt.perStudentCounts === 'object'
          ? wt.perStudentCounts
          : {},
    },
    telegramDispatchLock: {
      sessionId: String(lock.sessionId || ''),
      lastWarningWaveClaimed: Number(lock.lastWarningWaveClaimed || 0),
      endDispatchedSessionId: String(lock.endDispatchedSessionId || ''),
    },
  };
}

export const defaultSubtitleState: LiveSubtitleState = {
  showToStudents: false,
  allowStudentAudio: false,
  trackingEnabled: false,
  filterByPdfPage: true,
  activeLineId: '',
  activePage: 1,
  activeLessonTitle: '',
  activeArabic: '',
  activeTh: '',
  activeEn: '',
  updatedAt: 0,
};

export const defaultLiveSessionState: LiveSessionState = {
  sessionId: 'live-main',
  sessionPin: '1234',
  isProgramActive: false,
  programStartedAt: null,
  lastAdminActivityAt: 0,
  adminHeartbeatAt: 0,
  autoCloseConfig: defaultAutoCloseConfig,
  autoCloseReason: '',
  autoClosedAt: 0,
  streamState: defaultLiveStreamConfig,
  subtitleState: defaultSubtitleState,
  accessMode: 'restricted',
  attendanceConfig: defaultLiveAttendanceConfig,
  showLessonsListInRoom: false,
  showPinInRoom: false,
  showQrInRoom: false,
  showFinishLessonInRoom: false,
  showRevealInRoom: false,
  showResumeInRoom: false,
  showSkipInRoom: false,
  showPlayPauseInRoom: false,
  videoPlaying: false,
  showOptionCountsInRoom: false,
  showStudentTextAnswersInRoom: false,
  showChatInRoom: false,
  showConnectedCountInRoom: false,
  showPdfInRoom: false,
  showPdfToStudents: false,
  pdfUrl: '',
  pdfTitle: '',
  pdfPage: 1,
  messages: [],
  lessonTitle: '',
  videoLessonTitle: '',
  directLessonTitle: '',
  quizLessonTitle: '',
  videoUrl: '',
  mode: 'video',
  explanationText: '',
  status: 'idle',
  currentQuestionIndex: null,
  currentQuestion: null,
  questionTriggeredAt: null,
  timeLimit: 30,
  showResult: 'نعم',
  broadcastVolume: 1.0,
  connectedStudents: [],
  answersForCurrentQuestion: {},
  allSessionAnswers: {},
  videoAnswers: {},
  directAnswers: {},
  launchedDirectQuestions: {},
  videoActivatedLessons: [],
  quizState: null,
};

export function generatePinCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

// In-memory cache for ultra-fast local access
let cachedState: LiveSessionState = { ...defaultLiveSessionState };

export const FIRESTORE_QUOTA_UPGRADE_URL =
  'https://console.firebase.google.com/project/gen-lang-client-0425832230/firestore/databases/ai-studio-e422b54c-aa98-44e9-9b3a-034c2a6c0290/data?openUpgradeDialog=true';

export interface FirestoreQuotaStatus {
  writeQuotaExceeded: boolean;
  blockedUntil: number;
  lastErrorMessage: string;
  upgradeUrl: string;
}

const QUOTA_STORAGE_KEY = 'firestore_quota_guard_v1';

function getPacificQuotaDayKey(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function loadPersistedQuotaCooldown(): number {
  if (typeof localStorage === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(QUOTA_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    if (parsed?.dayKey !== getPacificQuotaDayKey()) {
      localStorage.removeItem(QUOTA_STORAGE_KEY);
      return 0;
    }
    const until = Number(parsed?.blockedUntil || 0);
    if (Date.now() >= until) {
      localStorage.removeItem(QUOTA_STORAGE_KEY);
      return 0;
    }
    return until;
  } catch {
    return 0;
  }
}

function savePersistedQuotaCooldown(blockedUntil: number): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!blockedUntil) {
      localStorage.removeItem(QUOTA_STORAGE_KEY);
      return;
    }
    localStorage.setItem(
      QUOTA_STORAGE_KEY,
      JSON.stringify({ dayKey: getPacificQuotaDayKey(), blockedUntil })
    );
  } catch {}
}

const quotaListeners = new Set<(status: FirestoreQuotaStatus) => void>();
let firestoreQuotaBlockedUntil = loadPersistedQuotaCooldown();
let firestoreQuotaLastMsg = '';
let lastQuotaWarnLoggedAt = 0;

export function isFirestoreQuotaExhaustedError(err: any): boolean {
  if (!err) return false;
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    code === 'resource-exhausted' ||
    msg.includes('resource-exhausted') ||
    msg.includes('quota limit exceeded') ||
    msg.includes('free daily write units') ||
    msg.includes('free daily read units')
  );
}

export function getFirestoreQuotaStatus(): FirestoreQuotaStatus {
  const blocked = isFirestoreWriteQuotaBlocked();
  return {
    writeQuotaExceeded: blocked,
    blockedUntil: blocked ? firestoreQuotaBlockedUntil : 0,
    lastErrorMessage: firestoreQuotaLastMsg,
    upgradeUrl: FIRESTORE_QUOTA_UPGRADE_URL,
  };
}

export function isFirestoreWriteQuotaBlocked(): boolean {
  if (!firestoreQuotaBlockedUntil) return false;
  if (Date.now() >= firestoreQuotaBlockedUntil) {
    firestoreQuotaBlockedUntil = 0;
    savePersistedQuotaCooldown(0);
    return false;
  }
  return true;
}

export function resetFirestoreWriteQuotaFlag(): void {
  firestoreQuotaBlockedUntil = 0;
  firestoreQuotaLastMsg = '';
  savePersistedQuotaCooldown(0);
  const snap = getFirestoreQuotaStatus();
  quotaListeners.forEach((cb) => {
    try { cb(snap); } catch {}
  });
}

export function markFirestoreWriteQuotaExceeded(err: any): boolean {
  if (!isFirestoreQuotaExhaustedError(err)) return false;
  const now = Date.now();
  const wasBlocked = now < firestoreQuotaBlockedUntil;
  firestoreQuotaBlockedUntil = now + 15 * 60_000;
  savePersistedQuotaCooldown(firestoreQuotaBlockedUntil);
  firestoreQuotaLastMsg = String(err?.message || 'تم استهلاك الحصة اليومية المجانية للكتابة في Firestore');
  if (!wasBlocked || now - lastQuotaWarnLoggedAt > 120_000) {
    lastQuotaWarnLoggedAt = now;
    console.warn('Firestore write quota paused periodic background writes for 15 minutes until daily reset (Midnight Pacific).');
  }
  if (!wasBlocked) {
    const snap = getFirestoreQuotaStatus();
    quotaListeners.forEach((cb) => {
      try { cb(snap); } catch {}
    });
  }
  return true;
}

export function subscribeToFirestoreQuotaStatus(
  onUpdate: (status: FirestoreQuotaStatus) => void
): () => void {
  quotaListeners.add(onUpdate);
  try {
    onUpdate(getFirestoreQuotaStatus());
  } catch {}
  return () => {
    quotaListeners.delete(onUpdate);
  };
}

export function getCachedLiveState(): LiveSessionState {
  return cachedState;
}

let lastTouchAdminMs = 0;
let lastAdminHeartbeatSentMs = 0;

export async function touchAdminActivity(force = false): Promise<void> {
  if (isFirestoreWriteQuotaBlocked()) return;
  const now = Date.now();
  const minCooldown = force ? 15_000 : 45_000;
  if (now - lastTouchAdminMs < minCooldown) return;
  lastTouchAdminMs = now;
  cachedState = { ...cachedState, lastAdminActivityAt: now };
  try {
    await updateDoc(LIVE_DOC_REF, {
      lastAdminActivityAt: now,
    });
  } catch (err) {
    markFirestoreWriteQuotaExceeded(err);
  }
}

export async function sendAdminHeartbeat(): Promise<void> {
  if (isFirestoreWriteQuotaBlocked()) return;
  const now = Date.now();
  if (now - lastAdminHeartbeatSentMs < 120_000) return;
  lastAdminHeartbeatSentMs = now;
  cachedState = { ...cachedState, adminHeartbeatAt: now };
  try {
    await updateDoc(LIVE_DOC_REF, {
      adminHeartbeatAt: now,
    });
  } catch (err) {
    markFirestoreWriteQuotaExceeded(err);
  }
}

export async function updateLiveAutoCloseConfig(
  partial: Partial<AutoCloseConfig>
): Promise<{ success: boolean; config?: AutoCloseConfig }> {
  try {
    const current = sanitizeAutoCloseConfig(cachedState.autoCloseConfig);
    const merged = sanitizeAutoCloseConfig({ ...current, ...partial });
    const now = Date.now();
    await setDoc(
      LIVE_DOC_REF,
      {
        autoCloseConfig: merged,
        lastAdminActivityAt: now,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    cachedState = { ...cachedState, autoCloseConfig: merged, lastAdminActivityAt: now };
    return { success: true, config: merged };
  } catch (err) {
    console.warn('Failed to update autoCloseConfig:', err);
    return { success: false };
  }
}

function mapFirestoreDocToLiveState(
  data: any,
  presenceDocs: PresenceDocRecord[],
  laserData?: any,
  captionData?: any
): LiveSessionState {
  const sessionId = data.sessionId || 'live-main';
  const presenceResetAt = Number(data.presenceResetAt || 0);
  const rawStudents = Array.isArray(data.connectedStudents) ? data.connectedStudents : [];
  const activeStudents = mergePresenceIntoConnectedStudents(
    rawStudents,
    presenceDocs,
    sessionId,
    presenceResetAt
  );

  const mainCaptionTs = Number(data.streamState?.liveCaptionUpdatedAt || 0);
  const isolatedCaptionTs = Number(captionData?.liveCaptionUpdatedAt || 0);
  const useIsolatedCaption = captionData && isolatedCaptionTs >= mainCaptionTs;

  const resolvedLaser =
    laserData && Object.prototype.hasOwnProperty.call(laserData, 'pdfLaser')
      ? laserData.pdfLaser || null
      : data.pdfLaser || null;

  return {
    sessionId,
    sessionPin: data.sessionPin || '1234',
    isProgramActive: Boolean(data.isProgramActive),
    programStartedAt: typeof data.programStartedAt === 'number' ? data.programStartedAt : null,
    lastAdminActivityAt: Number(data.lastAdminActivityAt || 0),
    adminHeartbeatAt: Number(data.adminHeartbeatAt || 0),
    autoCloseConfig: sanitizeAutoCloseConfig(data.autoCloseConfig),
    autoCloseReason: String(data.autoCloseReason || ''),
    autoClosedAt: Number(data.autoClosedAt || 0),
    accessMode: (data.accessMode as 'restricted' | 'open') || 'restricted',
    attendanceConfig: sanitizeAttendanceConfig(data.attendanceConfig),
    showLessonsListInRoom: Boolean(data.showLessonsListInRoom),
    showPinInRoom: Boolean(data.showPinInRoom),
    showQrInRoom: Boolean(data.showQrInRoom),
    showFinishLessonInRoom: Boolean(data.showFinishLessonInRoom),
    showRevealInRoom: Boolean(data.showRevealInRoom),
    showResumeInRoom: Boolean(data.showResumeInRoom),
    showSkipInRoom: Boolean(data.showSkipInRoom),
    showPlayPauseInRoom: Boolean(data.showPlayPauseInRoom),
    videoPlaying: Boolean(data.videoPlaying),
    broadcastVolume: typeof data.broadcastVolume === 'number' ? data.broadcastVolume : 1.0,
    showOptionCountsInRoom: Boolean(data.showOptionCountsInRoom),
    showStudentTextAnswersInRoom: Boolean(data.showStudentTextAnswersInRoom),
    showChatInRoom: Boolean(data.showChatInRoom),
    showConnectedCountInRoom: Boolean(data.showConnectedCountInRoom),
    showPdfInRoom: Boolean(data.showPdfInRoom),
    showPdfToStudents: Boolean(data.showPdfToStudents),
    pdfUrl: data.pdfUrl || '',
    pdfTitle: data.pdfTitle || '',
    pdfPage: typeof data.pdfPage === 'number' ? data.pdfPage : 1,
    pdfTotalPages: typeof data.pdfTotalPages === 'number' ? data.pdfTotalPages : undefined,
    pdfLaser: resolvedLaser,
    pdfFitMode: data.pdfFitMode === 'width' ? 'width' : 'contain',
    pdfZoom: typeof data.pdfZoom === 'number' ? data.pdfZoom : 1.0,
    pdfAnnotations: data.pdfAnnotations || {},
    messages: Array.isArray(data.messages) ? data.messages : [],
    lessonTitle: data.lessonTitle || '',
    videoLessonTitle: data.videoLessonTitle || (data.mode === 'video' ? data.lessonTitle : ''),
    directLessonTitle: data.directLessonTitle || (data.mode === 'direct' ? data.lessonTitle : ''),
    quizLessonTitle: data.quizLessonTitle || data.quizState?.quizTitle || '',
    videoUrl: data.videoUrl || '',
    mode: (data.mode as any) || (data.videoUrl ? 'video' : 'direct'),
    explanationText: data.explanationText || '',
    status: data.status || 'idle',
    currentQuestionIndex: data.currentQuestionIndex !== undefined ? data.currentQuestionIndex : null,
    currentQuestion: data.currentQuestion || null,
    questionTriggeredAt: data.questionTriggeredAt || null,
    timeLimit: data.timeLimit || 30,
    showResult: data.showResult || 'نعم',
    connectedStudents: activeStudents,
    answersForCurrentQuestion: data.answersForCurrentQuestion || {},
    allSessionAnswers: data.allSessionAnswers || {},
    videoAnswers: data.videoAnswers || {},
    directAnswers: data.directAnswers || {},
    launchedDirectQuestions: data.launchedDirectQuestions || {},
    videoActivatedLessons: Array.isArray(data.videoActivatedLessons) ? data.videoActivatedLessons : [],
    quizState: data.quizState || null,
    streamState: data.streamState ? {
      isActive: Boolean(data.streamState.isActive),
      streamId: data.streamState.streamId || 'room_live_teacher',
      password: data.streamState.password || '',
      mode: data.streamState.mode === 'audio' ? 'audio' : 'video',
      quality: sanitizeStreamQuality(data.streamState.quality),
      useMeshcast: data.streamState.useMeshcast !== false,
      enableSubtitles: Boolean(data.streamState.enableSubtitles),
      liveCaption: useIsolatedCaption ? (captionData.liveCaption || '') : (data.streamState.liveCaption || ''),
      liveCaptionTh: useIsolatedCaption ? (captionData.liveCaptionTh || '') : (data.streamState.liveCaptionTh || ''),
      liveCaptionEn: useIsolatedCaption ? (captionData.liveCaptionEn || '') : (data.streamState.liveCaptionEn || ''),
      liveCaptionUpdatedAt: useIsolatedCaption ? isolatedCaptionTs : (data.streamState.liveCaptionUpdatedAt || 0),
      startedAt: data.streamState.startedAt || 0,
    } : defaultLiveStreamConfig,
    subtitleState: data.subtitleState ? {
      showToStudents: Boolean(data.subtitleState.showToStudents),
      allowStudentAudio: Boolean(data.subtitleState.allowStudentAudio),
      trackingEnabled: Boolean(data.subtitleState.trackingEnabled),
      filterByPdfPage: data.subtitleState.filterByPdfPage !== false,
      activeLineId: data.subtitleState.activeLineId || '',
      activePage: data.subtitleState.activePage || 1,
      activeLessonTitle: data.subtitleState.activeLessonTitle || '',
      activeArabic: data.subtitleState.activeArabic || '',
      activeTh: data.subtitleState.activeTh || '',
      activeEn: data.subtitleState.activeEn || '',
      updatedAt: data.subtitleState.updatedAt || 0,
    } : defaultSubtitleState,
  };
}

// Subscribe to real-time live session updates + per-student presence subcollection + tiny isolated laser/caption docs
export function subscribeToLiveSession(
  onUpdate: (state: LiveSessionState) => void,
  onError?: (err: any) => void
): () => void {
  let latestMainData: any = null;
  let latestPresenceDocs: PresenceDocRecord[] = [];
  let latestLaserData: any = null;
  let latestCaptionData: any = null;

  const emitMergedState = () => {
    if (!latestMainData) return;
    const state = mapFirestoreDocToLiveState(
      latestMainData,
      latestPresenceDocs,
      latestLaserData,
      latestCaptionData
    );
    cachedState = state;
    onUpdate(state);
  };

  const unsubMain = onSnapshot(
    LIVE_DOC_REF,
    (snapshot) => {
      if (snapshot.exists()) {
        latestMainData = snapshot.data();
        emitMergedState();
      } else {
        cachedState = defaultLiveSessionState;
        onUpdate(defaultLiveSessionState);
      }
    },
    (error) => {
      if (!markFirestoreWriteQuotaExceeded(error)) {
        console.warn('Firestore live stream warning:', error);
      }
      if (onError) onError(error);
    }
  );

  const unsubPresence = onSnapshot(
    query(PRESENCE_COL, limit(250)),
    (snapshot) => {
      latestPresenceDocs = snapshot.docs.map((d) => d.data() as PresenceDocRecord);
      emitMergedState();
    },
    (err) => {
      if (!markFirestoreWriteQuotaExceeded(err)) {
        console.warn('Presence listener warning:', err);
      }
    }
  );

  const unsubLaser = onSnapshot(
    PDF_LASER_DOC_REF,
    (snap) => {
      if (snap.exists()) {
        latestLaserData = snap.data();
        emitMergedState();
      }
    },
    () => {}
  );

  const unsubCaption = onSnapshot(
    LIVE_CAPTION_DOC_REF,
    (snap) => {
      if (snap.exists()) {
        latestCaptionData = snap.data();
        emitMergedState();
      }
    },
    () => {}
  );

  return () => {
    unsubMain();
    unsubPresence();
    unsubLaser();
    unsubCaption();
  };
}

// Fetch current session state once
export async function getLiveSessionState(): Promise<LiveSessionState | null> {
  try {
    const [snap, presenceSnap, laserSnap, captionSnap] = await Promise.all([
      getDoc(LIVE_DOC_REF),
      getDocs(query(PRESENCE_COL, limit(250))).catch(() => null),
      getDoc(PDF_LASER_DOC_REF).catch(() => null),
      getDoc(LIVE_CAPTION_DOC_REF).catch(() => null),
    ]);
    if (snap.exists()) {
      const data = snap.data() as any;
      const presenceDocs: PresenceDocRecord[] = presenceSnap
        ? presenceSnap.docs.map((d) => d.data() as PresenceDocRecord)
        : [];
      const laserData = laserSnap?.exists() ? laserSnap.data() : undefined;
      const captionData = captionSnap?.exists() ? captionSnap.data() : undefined;
      const state = mapFirestoreDocToLiveState(data, presenceDocs, laserData, captionData);
      cachedState = state;
      return state;
    } else {
      return defaultLiveSessionState;
    }
  } catch (err) {
    if (!markFirestoreWriteQuotaExceeded(err)) {
      console.warn('Error fetching live session from Firestore:', err);
    }
    return cachedState;
  }
}

// Teacher starts program session (Generates PIN, activates program, resets students & warning tracker)
export async function startLiveProgram(): Promise<{ success: boolean; pin?: string; state?: LiveSessionState }> {
  try {
    const pin = generatePinCode();
    const now = Date.now();
    const newSessionId = 'live-' + now;
    const curAttendance = sanitizeAttendanceConfig(cachedState.attendanceConfig);
    const nextAttendance: LiveAttendanceConfig = {
      ...curAttendance,
      warningTracker: {
        sessionId: newSessionId,
        wavesSent: 0,
        lastWaveAt: 0,
        perStudentCounts: {},
      },
      telegramDispatchLock: {
        sessionId: newSessionId,
        lastWarningWaveClaimed: 0,
        endDispatchedSessionId: '',
      },
    };
    const updatedState: Partial<LiveSessionState> = {
      sessionId: newSessionId,
      sessionPin: pin,
      isProgramActive: true,
      programStartedAt: now,
      lastAdminActivityAt: now,
      adminHeartbeatAt: now,
      autoCloseReason: '',
      autoClosedAt: 0,
      status: 'idle',
      connectedStudents: [],
      answersForCurrentQuestion: {},
      allSessionAnswers: {},
      launchedDirectQuestions: {},
      videoActivatedLessons: [],
      currentQuestion: null,
      currentQuestionIndex: null,
      questionTriggeredAt: null,
      attendanceConfig: nextAttendance,
    };

    await setDoc(LIVE_DOC_REF, {
      ...updatedState,
      presenceResetAt: now,
      updatedAt: serverTimestamp(),
    }, { merge: true });

    cachedState = { ...cachedState, ...updatedState };
    return { success: true, pin, state: cachedState };
  } catch (error: any) {
    if (markFirestoreWriteQuotaExceeded(error)) {
      throw new Error('تم استنفاد حصة الكتابة اليومية المجانية في Firestore (تتجدد منتصف الليل بتوقيت Pacific).');
    }
    console.warn('Failed to start live program in Firebase:', error);
    throw new Error('فشل بدء البرنامج في السحاب: ' + (error?.message || 'خطأ غير معروف'));
  }
}

// Teacher ends program session (Kicks out students, marks program_ended, and resets active live exercise)
export async function endLiveProgram(reason = ''): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const now = Date.now();
    const updatedState: Partial<LiveSessionState> = {
      isProgramActive: false,
      programStartedAt: null,
      lastAdminActivityAt: now,
      autoCloseReason: reason,
      autoClosedAt: reason ? now : 0,
      status: 'program_ended',
      videoPlaying: false,
      connectedStudents: [],
      answersForCurrentQuestion: {},
      currentQuestion: null,
      currentQuestionIndex: null,
      questionTriggeredAt: null,
      streamState: {
        isActive: Boolean(false),
        streamId: cachedState.streamState?.streamId || defaultLiveStreamConfig.streamId,
        password: cachedState.streamState?.password || '',
        mode: cachedState.streamState?.mode === 'audio' ? 'audio' : 'video',
        quality: sanitizeStreamQuality(cachedState.streamState?.quality),
        useMeshcast: cachedState.streamState?.useMeshcast !== false,
        enableSubtitles: Boolean(cachedState.streamState?.enableSubtitles),
        liveCaption: cachedState.streamState?.liveCaption || '',
        liveCaptionTh: cachedState.streamState?.liveCaptionTh || '',
        liveCaptionEn: cachedState.streamState?.liveCaptionEn || '',
        liveCaptionUpdatedAt: Number(cachedState.streamState?.liveCaptionUpdatedAt || 0),
        startedAt: 0,
      },
    };

    await setDoc(LIVE_DOC_REF, {
      ...updatedState,
      presenceResetAt: Date.now(),
      updatedAt: serverTimestamp(),
    }, { merge: true });

    // Also clear any active/closed live exercise with a safety timeout so slow networks never stall ending
    const resetExercisePromise = (async () => {
      try {
        const existingEx = await getLiveExerciseConfig();
        const freshRoundId = `ex_idle_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        await setDoc(LIVE_EXERCISE_DOC_REF, {
          ...existingEx,
          activeExercise: {
            ...existingEx.activeExercise,
            roundId: freshRoundId,
            status: 'idle',
            subjectName: '',
            questionText: '',
            pairs: [],
            startedAt: null,
            closedAt: null,
            exitedAt: null,
          },
          updatedAt: Date.now(),
          serverUpdatedAt: serverTimestamp(),
        });
      } catch (exErr) {
        console.warn('Reset live_exercise on endLiveProgram warning:', exErr);
      }
    })();

    await Promise.race([
      resetExercisePromise,
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]);

    cachedState = { ...cachedState, ...updatedState };
    return { success: true, state: cachedState };
  } catch (error: any) {
    if (markFirestoreWriteQuotaExceeded(error)) {
      throw new Error('تم استنفاد حصة الكتابة اليومية المجانية في Firestore (تتجدد منتصف الليل بتوقيت Pacific).');
    }
    console.warn('Failed to end live program in Firebase:', error);
    throw new Error('فشل إنهاء البرنامج في السحاب: ' + (error?.message || 'خطأ غير معروف'));
  }
}

// Clears session answers memory and active quiz state cleanly after saving
export async function clearSessionAnswersMemory(): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const resetPayload: Partial<LiveSessionState> = {
      answersForCurrentQuestion: {},
      allSessionAnswers: {},
      connectedStudents: [],
      quizState: null,
      currentQuestion: null,
      currentQuestionIndex: null,
      questionTriggeredAt: null,
    };

    await setDoc(LIVE_DOC_REF, {
      ...resetPayload,
      presenceResetAt: Date.now(),
      updatedAt: serverTimestamp(),
    }, { merge: true });

    cachedState = { ...cachedState, ...resetPayload };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to clear session answers memory:', error);
    return { success: false };
  }
}

// Regenerate or update session PIN
export async function updateLivePin(customPin?: string): Promise<{ success: boolean; pin?: string; state?: LiveSessionState }> {
  try {
    const pin = customPin && customPin.trim().length > 0 ? customPin.trim() : generatePinCode();
    await updateDoc(LIVE_DOC_REF, {
      sessionPin: pin,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, sessionPin: pin };
    return { success: true, pin, state: cachedState };
  } catch (error: any) {
    console.error('Failed to update PIN in Firebase:', error);
    throw error;
  }
}

// Student joins session via isolated per-student presence document (eliminates transaction contention)
export async function joinLiveSession(
  username: string, 
  sheetNumber: string, 
  pin?: string,
  preferredLang: 'ar' | 'th' | 'en' = 'ar'
): Promise<{ success: boolean; state?: LiveSessionState; pinVerified?: boolean; error?: string }> {
  try {
    const snap = await getDoc(LIVE_DOC_REF);
    if (!snap.exists()) {
      return { success: false, error: 'تعذر الاتصال بقاعدة بيانات الحصة المباشرة.' };
    }

    const currentData = snap.data() as any;
    const isActive = Boolean(currentData.isProgramActive) || 
      (currentData.status !== 'program_ended' && currentData.status !== 'idle' && Boolean(currentData.lessonTitle));

    if (!isActive) {
      return {
        success: false,
        pinVerified: true,
        error: 'الحصة المباشرة مغلقة حالياً من قِبل المعلم. يرجى الانتظار حتى يبدأ المعلم الحصة.',
      };
    }

    const expectedPin = String(currentData.sessionPin || '').trim();
    const enteredPin = (pin || '').trim();
    if (expectedPin && expectedPin.length > 0 && enteredPin !== expectedPin) {
      return {
        success: false,
        pinVerified: false,
        error: 'رمز الدخول غير صحيح! يرجى إدخال الرمز المعروض على شاشة الفصل.',
      };
    }

    const cleanUser = String(username || '').trim();
    const cleanSheet = String(sheetNumber || '').trim();
    const activeSessionId = currentData.sessionId || 'live-main';
    const docId = getPresenceDocId(cleanUser, cleanSheet);
    const now = Date.now();
    const langNorm = normalizePreferredLang(preferredLang);

    await setDoc(
      doc(PRESENCE_COL, docId),
      {
        username: cleanUser,
        sheetNumber: cleanSheet,
        sessionId: activeSessionId,
        joinedAt: now,
        lastPing: now,
        pinVerified: true,
        active: true,
        preferredLang: langNorm,
      },
      { merge: true }
    );

    const existingState = mapFirestoreDocToLiveState(currentData, [
      {
        username: cleanUser,
        sheetNumber: cleanSheet,
        sessionId: activeSessionId,
        joinedAt: now,
        lastPing: now,
        pinVerified: true,
        active: true,
        preferredLang: langNorm,
      },
    ]);
    cachedState = existingState;
    return { success: true, state: existingState, pinVerified: true };
  } catch (error: any) {
    console.error('Failed to join live session:', error);
    return { success: false, error: error?.message || 'حدث خطأ أثناء الانضمام' };
  }
}

const lastStudentPingSentMap = new Map<string, number>();

// Student heartbeat ping on isolated per-student presence doc (zero contention, zero 400 errors)
export async function pingLiveSession(
  username: string,
  sheetNumber?: string,
  preferredLang: 'ar' | 'th' | 'en' = 'ar'
): Promise<void> {
  if (isFirestoreWriteQuotaBlocked()) return;
  try {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return;
    const cleanSheet = String(sheetNumber || '').trim();
    const docId = getPresenceDocId(cleanUser, cleanSheet);
    const now = Date.now();
    const prevPing = lastStudentPingSentMap.get(docId) || 0;
    if (now - prevPing < 75_000) return;
    lastStudentPingSentMap.set(docId, now);
    await setDoc(
      doc(PRESENCE_COL, docId),
      {
        username: cleanUser,
        sheetNumber: cleanSheet,
        sessionId: cachedState.sessionId || 'live-main',
        lastPing: now,
        pinVerified: true,
        active: true,
        preferredLang: normalizePreferredLang(preferredLang),
      },
      { merge: true }
    );
  } catch (err) {
    markFirestoreWriteQuotaExceeded(err);
  }
}

// Student leaves cleanly on isolated presence doc
export async function leaveLiveSession(username: string, sheetNumber?: string): Promise<void> {
  if (isFirestoreWriteQuotaBlocked()) return;
  try {
    const cleanUser = String(username || '').trim();
    if (!cleanUser) return;
    const docId = getPresenceDocId(cleanUser, sheetNumber);
    await setDoc(
      doc(PRESENCE_COL, docId),
      {
        username: cleanUser,
        sheetNumber: String(sheetNumber || '').trim(),
        active: false,
        lastPing: 0,
      },
      { merge: true }
    );
  } catch (err) {
    markFirestoreWriteQuotaExceeded(err);
  }
}

// Reset / Clear all connected students manually (e.g. by teacher)
export async function clearConnectedStudents(): Promise<{ success: boolean }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      connectedStudents: [],
      presenceResetAt: Date.now(),
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, connectedStudents: [] };
    return { success: true };
  } catch (err: any) {
    console.error('Failed to clear connected students:', err);
    return { success: false };
  }
}

// Teacher initializes a lesson theater
export async function initLiveSession(payload: {
  lessonTitle: string;
  videoUrl?: string;
  mode?: 'video' | 'direct';
  explanationText?: string;
  timeLimit?: number;
  showResult?: 'نعم' | 'لا';
}): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const isDirect = payload.mode === 'direct' || (!payload.videoUrl && payload.mode !== 'video');
    
    // Always fetch existing session state from Firestore to preserve active PIN, connected students, and answers
    let existingData: any = null;
    try {
      const snap = await getDoc(LIVE_DOC_REF);
      if (snap.exists()) {
        existingData = snap.data();
      }
    } catch (readErr) {
      console.warn('Could not read existing doc in initLiveSession, using cached state:', readErr);
    }

    const pin = (existingData?.sessionPin && String(existingData.sessionPin).trim().length > 0)
      ? String(existingData.sessionPin).trim()
      : (cachedState.sessionPin || '1234');

    const sessionId = existingData?.sessionId || cachedState.sessionId || ('live-' + Date.now());
    const isProgramActive = existingData?.isProgramActive ?? cachedState.isProgramActive ?? true;
    const connectedStudents = Array.isArray(existingData?.connectedStudents) 
      ? existingData.connectedStudents 
      : (cachedState.connectedStudents || []);

    const effectiveVideoLessonTitle = isDirect 
      ? (existingData?.videoLessonTitle || cachedState.videoLessonTitle || '')
      : payload.lessonTitle;
    const effectiveDirectLessonTitle = isDirect 
      ? payload.lessonTitle
      : (existingData?.directLessonTitle || cachedState.directLessonTitle || '');

    const videoAnswers = existingData?.videoAnswers || cachedState.videoAnswers || {};
    const directAnswers = existingData?.directAnswers || cachedState.directAnswers || {};

    const targetMode = isDirect ? 'direct' : 'video';

    const update: Partial<LiveSessionState> = {
      sessionId: sessionId,
      sessionPin: pin,
      isProgramActive: isProgramActive,
      lessonTitle: payload.lessonTitle,
      videoLessonTitle: effectiveVideoLessonTitle,
      directLessonTitle: effectiveDirectLessonTitle,
      videoUrl: isDirect ? (existingData?.videoUrl || cachedState.videoUrl || '') : (payload.videoUrl || ''),
      mode: targetMode,
      activeMode: targetMode,
      explanationText: payload.explanationText || (isDirect ? `موضوع الحصة: ${payload.lessonTitle}` : ''),
      timeLimit: payload.timeLimit ?? 30,
      showResult: payload.showResult ?? 'نعم',
      status: isDirect ? 'direct_explanation' : 'waiting',
      currentQuestionIndex: null,
      currentQuestion: null,
      questionTriggeredAt: null,
      connectedStudents: connectedStudents,
      answersForCurrentQuestion: {},
      allSessionAnswers: isDirect ? (directAnswers[payload.lessonTitle] || {}) : (videoAnswers[payload.lessonTitle] || {}),
      videoAnswers: videoAnswers,
      directAnswers: directAnswers,
    };

    await updateDoc(LIVE_DOC_REF, {
      ...update,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, ...update };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to init live lesson:', error);
    throw error;
  }
}

// Teacher returns to explanation mode (clears active question so students return to live listening screen)
export async function returnToLiveExplanation(payload?: {
  explanationText?: string;
}): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const update: Partial<LiveSessionState> = {
      status: 'direct_explanation',
      mode: 'direct',
      activeMode: 'direct',
      videoPlaying: false,
      currentQuestionIndex: null,
      currentQuestion: null,
      questionTriggeredAt: null,
      answersForCurrentQuestion: {},
      explanationText: payload?.explanationText ?? cachedState.explanationText ?? '',
    };
    await updateDoc(LIVE_DOC_REF, {
      ...update,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, ...update };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to return to live explanation:', error);
    throw error;
  }
}

// Teacher triggers a live question
export async function triggerLiveQuestion(payload: {
  questionIndex: number;
  question: LiveQuestionItem;
  timeLimit?: number;
  showResult?: 'نعم' | 'لا';
  channel?: 'video' | 'direct';
}): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const targetChannel = payload.channel || (cachedState.mode === 'direct' ? 'direct' : 'video');
    const nextLaunchedDirect: Record<string, number[]> = {
      ...(cachedState.launchedDirectQuestions || {}),
    };
    const nextVideoActivated: string[] = Array.isArray(cachedState.videoActivatedLessons)
      ? [...cachedState.videoActivatedLessons]
      : [];

    if (targetChannel === 'direct') {
      const dTitle = String(
        cachedState.directLessonTitle || cachedState.lessonTitle || 'default'
      ).trim();
      if (dTitle) {
        const existingArr = Array.isArray(nextLaunchedDirect[dTitle])
          ? [...nextLaunchedDirect[dTitle]]
          : [];
        if (!existingArr.includes(payload.questionIndex)) {
          existingArr.push(payload.questionIndex);
        }
        nextLaunchedDirect[dTitle] = existingArr;
      }
    } else {
      const vTitle = String(
        cachedState.videoLessonTitle || cachedState.lessonTitle || ''
      ).trim();
      if (vTitle && !nextVideoActivated.includes(vTitle)) {
        nextVideoActivated.push(vTitle);
      }
    }

    const update: Partial<LiveSessionState> & { channel?: 'video' | 'direct' } = {
      status: 'question_active',
      videoPlaying: false,
      mode: targetChannel,
      activeMode: targetChannel,
      channel: targetChannel,
      currentQuestionIndex: payload.questionIndex,
      currentQuestion: payload.question,
      questionTriggeredAt: Date.now(),
      timeLimit: payload.timeLimit ?? cachedState.timeLimit ?? 30,
      showResult: payload.showResult ?? cachedState.showResult ?? 'نعم',
      answersForCurrentQuestion: {}, // Clean slate for new question!
      launchedDirectQuestions: nextLaunchedDirect,
      videoActivatedLessons: nextVideoActivated,
    };

    await updateDoc(LIVE_DOC_REF, {
      ...update,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, ...update };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to trigger question in Firebase:', error);
    throw error;
  }
}

// Student submits an answer
export async function submitLiveAnswer(payload: {
  username: string;
  sheetNumber: string;
  answer: string;
  questionIndex: number;
  isCorrect?: boolean | null;
  channel?: 'video' | 'direct';
}): Promise<{ success: boolean; state?: LiveSessionState; error?: string }> {
  try {
    const state = await getLiveSessionState() || cachedState;
    const currentAnswers = { ...(state.answersForCurrentQuestion || {}) };
    const allAnswers = { ...(state.allSessionAnswers || {}) };

    const cleanUser = String(payload.username || '').trim();
    let cleanSheet = String(payload.sheetNumber || '').trim();

    if (!cleanUser) {
      return { success: false, error: 'اسم الطالب مطلوب لتسجيل الإجابة.' };
    }

    const normClean = normalizeArabicText(cleanUser);

    // If student submitted without sheetNumber, recover from connectedStudents
    if (!cleanSheet) {
      const match = (state.connectedStudents || []).find(
        (s) => normalizeArabicText(String(s.username || '')) === normClean
      );
      if (match && match.sheetNumber) {
        cleanSheet = String(match.sheetNumber).trim();
      }
    }

    // Ensure student is registered and active in connectedStudents
    let updatedStudents = [...(state.connectedStudents || [])];
    const matchIdx = updatedStudents.findIndex(
      (s) => normalizeArabicText(String(s.username || '')) === normClean
    );
    if (matchIdx >= 0) {
      updatedStudents[matchIdx] = {
        ...updatedStudents[matchIdx],
        sheetNumber: cleanSheet || updatedStudents[matchIdx].sheetNumber,
        pinVerified: true,
        lastPing: Date.now(),
      };
    } else {
      updatedStudents.push({
        username: cleanUser,
        sheetNumber: cleanSheet,
        joinedAt: Date.now(),
        lastPing: Date.now(),
        pinVerified: true,
      });
    }

    const studentKey = cleanSheet ? `${cleanUser}_${cleanSheet}` : cleanUser;

    const submission: LiveStudentAnswerSubmission = {
      username: cleanUser,
      sheetNumber: cleanSheet,
      answer: String(payload.answer ?? '').trim(),
      isCorrect: payload.isCorrect,
      submittedAt: Date.now(),
    };

    // Deduplicate: Clean up any old or alternate keys for this same student so they never appear twice
    Object.keys(currentAnswers).forEach((k) => {
      const existingSub = currentAnswers[k];
      const existingUser = existingSub?.username ? String(existingSub.username).trim() : (k.includes('_') ? k.split('_')[0] : k);
      if (normalizeArabicText(existingUser) === normClean) {
        delete currentAnswers[k];
      }
    });

    currentAnswers[studentKey] = submission;

    // Deduplicate allSessionAnswers: merge and clean up any alternate keys
    Object.keys(allAnswers).forEach((k) => {
      const existingUser = k.includes('_') ? k.split('_')[0] : k;
      if (normalizeArabicText(existingUser) === normClean && k !== studentKey) {
        allAnswers[studentKey] = { ...(allAnswers[k] || {}), ...(allAnswers[studentKey] || {}) };
        delete allAnswers[k];
      }
    });

    if (!allAnswers[studentKey]) {
      allAnswers[studentKey] = {};
    }
    
    // Format answer cleanly as 'صح' or 'خطأ' if evaluation is available, or preserve text
    const formattedAnswer = payload.isCorrect === true
      ? 'صح'
      : payload.isCorrect === false
        ? 'خطأ'
        : String(payload.answer ?? '').trim();

    allAnswers[studentKey][payload.questionIndex] = formattedAnswer;

    // Scoped answers per lesson to avoid cross-lesson interference
    const targetChannel = payload.channel || (state.activeMode === 'direct' || state.mode === 'direct' ? 'direct' : 'video');
    const currentLesson = targetChannel === 'direct' 
      ? (state.directLessonTitle || state.lessonTitle || 'default') 
      : (state.videoLessonTitle || state.lessonTitle || 'default');

    const videoAnswers: Record<string, Record<string, Record<number, string>>> = { ...(state.videoAnswers || {}) };
    const directAnswers: Record<string, Record<string, Record<number, string>>> = { ...(state.directAnswers || {}) };

    if (targetChannel === 'direct') {
      if (!directAnswers[currentLesson]) directAnswers[currentLesson] = {};
      if (!directAnswers[currentLesson][studentKey]) directAnswers[currentLesson][studentKey] = {};
      directAnswers[currentLesson][studentKey][payload.questionIndex] = formattedAnswer;
    } else {
      if (!videoAnswers[currentLesson]) videoAnswers[currentLesson] = {};
      if (!videoAnswers[currentLesson][studentKey]) videoAnswers[currentLesson][studentKey] = {};
      videoAnswers[currentLesson][studentKey][payload.questionIndex] = formattedAnswer;
    }

    // Scoped active channel answers - NEVER leak video and direct into each other!
    const activeScopedAnswers = targetChannel === 'direct'
      ? (directAnswers[currentLesson] || {})
      : (videoAnswers[currentLesson] || {});

    await updateDoc(LIVE_DOC_REF, {
      answersForCurrentQuestion: currentAnswers,
      allSessionAnswers: activeScopedAnswers,
      videoAnswers: videoAnswers,
      directAnswers: directAnswers,
      connectedStudents: updatedStudents,
      updatedAt: serverTimestamp(),
    });

    cachedState = { 
      ...state, 
      answersForCurrentQuestion: currentAnswers, 
      allSessionAnswers: activeScopedAnswers,
      videoAnswers: videoAnswers,
      directAnswers: directAnswers,
      connectedStudents: updatedStudents,
    };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to submit answer in Firebase:', error);
    return { success: false, error: error?.message || 'فشل إرسال الإجابة لقاعدة البيانات' };
  }
}

// Clears direct lecture lesson answers cleanly for a specific lesson or all direct lessons AND purges server RAM
export async function clearLiveDirectLessonAnswers(lessonTitle?: string): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const state = await getLiveSessionState() || cachedState;
    const directAnswers = { ...(state.directAnswers || {}) };
    const allSessionAnswers = { ...(state.allSessionAnswers || {}) };
    const targetTitle = lessonTitle || state.directLessonTitle || state.lessonTitle;

    if (targetTitle && directAnswers[targetTitle]) {
      delete directAnswers[targetTitle];
    } else if (!lessonTitle) {
      Object.keys(directAnswers).forEach(k => delete directAnswers[k]);
    }

    let answersForCurrentQuestion = state.answersForCurrentQuestion || {};
    // If currently running this direct lesson, clear current question and unmark answered
    if (state.mode === 'direct' && (!lessonTitle || state.lessonTitle === lessonTitle)) {
      answersForCurrentQuestion = {};
      Object.keys(allSessionAnswers).forEach(studentKey => {
        delete allSessionAnswers[studentKey];
      });
    }

    const launchedDirectQuestions = { ...(state.launchedDirectQuestions || {}) };
    if (targetTitle && launchedDirectQuestions[targetTitle]) {
      delete launchedDirectQuestions[targetTitle];
    } else if (!lessonTitle) {
      Object.keys(launchedDirectQuestions).forEach(k => delete launchedDirectQuestions[k]);
    }

    const update: Partial<LiveSessionState> = {
      directAnswers,
      launchedDirectQuestions,
      allSessionAnswers,
      answersForCurrentQuestion,
      currentQuestion: null,
      currentQuestionIndex: null,
      questionTriggeredAt: null,
    };

    await updateDoc(LIVE_DOC_REF, {
      ...update,
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, ...update };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to clear live direct lesson answers:', error);
    return { success: false };
  }
}

// Clears interactive video answers cleanly for a specific lesson or all video lessons AND purges server RAM
export async function clearLiveVideoLessonAnswers(lessonTitle?: string): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const state = await getLiveSessionState() || cachedState;
    const videoAnswers = { ...(state.videoAnswers || {}) };
    const allSessionAnswers = { ...(state.allSessionAnswers || {}) };
    const targetTitle = lessonTitle || state.videoLessonTitle || state.lessonTitle;

    if (targetTitle) {
      delete videoAnswers[targetTitle];
    }
    if (lessonTitle) {
      delete videoAnswers[lessonTitle];
    }
    if (!lessonTitle && !targetTitle) {
      Object.keys(videoAnswers).forEach(k => delete videoAnswers[k]);
    }

    // Always clear answersForCurrentQuestion and wipe active session answers
    const answersForCurrentQuestion = {};
    Object.keys(allSessionAnswers).forEach(studentKey => {
      delete allSessionAnswers[studentKey];
    });

    const existingActivated = Array.isArray(state.videoActivatedLessons) ? state.videoActivatedLessons : [];
    const videoActivatedLessons = !lessonTitle && !targetTitle
      ? []
      : existingActivated.filter(t => t !== targetTitle && t !== lessonTitle);

    const update: Partial<LiveSessionState> = {
      videoAnswers,
      videoActivatedLessons,
      allSessionAnswers,
      answersForCurrentQuestion,
      currentQuestion: null,
      currentQuestionIndex: null,
      questionTriggeredAt: null,
    };

    await updateDoc(LIVE_DOC_REF, {
      ...update,
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, ...update };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to clear live video lesson answers:', error);
    return { success: false };
  }
}

// Teacher reveals correct answer
export async function revealLiveAnswer(): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      status: 'revealed',
      videoPlaying: false,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, status: 'revealed', videoPlaying: false };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to reveal answer in Firebase:', error);
    throw error;
  }
}

// Teacher resumes video playback
export async function resumeLiveVideo(): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const update: Partial<LiveSessionState> = {
      status: 'playing',
      videoPlaying: true,
      currentQuestion: null,
      currentQuestionIndex: null,
      questionTriggeredAt: null,
      answersForCurrentQuestion: {},
    };

    await updateDoc(LIVE_DOC_REF, {
      ...update,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, ...update };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to resume video in Firebase:', error);
    throw error;
  }
}

// Teacher finishes lesson
export async function finishLiveSession(): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const update: Partial<LiveSessionState> = {
      status: 'finished',
      accessMode: 'restricted',
      videoPlaying: false,
      currentQuestion: null,
      currentQuestionIndex: null,
      answersForCurrentQuestion: {},
    };

    await setDoc(LIVE_DOC_REF, {
      ...update,
      updatedAt: serverTimestamp(),
    }, { merge: true });

    cachedState = { ...cachedState, ...update };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to finish live session:', error);
    throw error;
  }
}

// Reset session state
export async function resetLiveSession(): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const freshState: LiveSessionState = {
      ...defaultLiveSessionState,
      sessionId: 'live-' + Date.now(),
      sessionPin: cachedState.sessionPin || generatePinCode(),
      isProgramActive: cachedState.isProgramActive,
    };

    await setDoc(LIVE_DOC_REF, {
      ...freshState,
      updatedAt: serverTimestamp(),
    });

    cachedState = freshState;
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to reset live session in Firebase:', error);
    throw error;
  }
}

// Backup & Recovery
export async function getLiveBackup(): Promise<{ success: boolean; backup?: any }> {
  try {
    const state = await getLiveSessionState();
    return {
      success: true,
      backup: {
        savedAt: new Date().toISOString(),
        session: state || cachedState,
      }
    };
  } catch {
    return { success: false };
  }
}

export async function restoreLiveBackup(backupSession: any): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    if (!backupSession) return { success: false };
    await setDoc(LIVE_DOC_REF, {
      ...backupSession,
      updatedAt: serverTimestamp(),
    });
    cachedState = backupSession;
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to restore backup:', error);
    throw error;
  }
}

// Toggle student access mode between 'restricted' (verifies Settings or ID registrants) and 'open' (free entry)
export async function toggleLiveAccessMode(mode: 'restricted' | 'open'): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await setDoc(LIVE_DOC_REF, {
      accessMode: mode,
      updatedAt: serverTimestamp(),
    }, { merge: true });
    cachedState = { ...cachedState, accessMode: mode };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle accessMode in Firebase:', error);
    return { success: false };
  }
}

// Update unified Attendance & Telegram automation settings in Firebase (and optionally accessMode)
export async function updateLiveAttendanceConfig(
  partial: Partial<LiveAttendanceConfig>,
  accessModeOverride?: 'restricted' | 'open'
): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const snap = await getDoc(LIVE_DOC_REF);
    const currentRaw = snap.exists() ? (snap.data() as any)?.attendanceConfig : cachedState.attendanceConfig;
    const current = sanitizeAttendanceConfig(currentRaw);

    const partialTg: Partial<LiveAttendanceTelegramSettings> = partial.telegram || {};
    const mergedLocalized = partialTg.localizedTemplates
      ? {
          start: sanitizeLocalizedBlock({
            ...(current.telegram.localizedTemplates?.start || {}),
            ...(partialTg.localizedTemplates.start || {}),
          }),
          login: sanitizeLocalizedBlock({
            ...(current.telegram.localizedTemplates?.login || {}),
            ...(partialTg.localizedTemplates.login || {}),
          }),
          warning: sanitizeLocalizedBlock({
            ...(current.telegram.localizedTemplates?.warning || {}),
            ...(partialTg.localizedTemplates.warning || {}),
          }),
          thankYou: sanitizeLocalizedBlock({
            ...(current.telegram.localizedTemplates?.thankYou || {}),
            ...(partialTg.localizedTemplates.thankYou || {}),
          }),
          endAbsent: sanitizeLocalizedBlock({
            ...(current.telegram.localizedTemplates?.endAbsent || {}),
            ...(partialTg.localizedTemplates.endAbsent || {}),
          }),
        }
      : current.telegram.localizedTemplates;

    const merged: LiveAttendanceConfig = sanitizeAttendanceConfig({
      ...current,
      ...partial,
      telegram: {
        ...current.telegram,
        ...partialTg,
        localizedTemplates: mergedLocalized,
      },
      warningTracker: partial.warningTracker
        ? {
            ...(current.warningTracker || { sessionId: '', wavesSent: 0, lastWaveAt: 0, perStudentCounts: {} }),
            ...partial.warningTracker,
            perStudentCounts: {
              ...(current.warningTracker?.perStudentCounts || {}),
              ...(partial.warningTracker.perStudentCounts || {}),
            },
          }
        : current.warningTracker,
      telegramDispatchLock: partial.telegramDispatchLock
        ? {
            ...(current.telegramDispatchLock || { sessionId: '' }),
            ...partial.telegramDispatchLock,
          }
        : current.telegramDispatchLock,
    });

    const payload: Record<string, any> = {
      attendanceConfig: merged,
      updatedAt: serverTimestamp(),
    };
    if (accessModeOverride) {
      payload.accessMode = accessModeOverride;
    }

    await setDoc(LIVE_DOC_REF, payload, { merge: true });

    // Keep live_exercise rosterSource / spokeWebhookUrl in sync too
    try {
      const existingEx = await getLiveExerciseConfig();
      await setDoc(
        LIVE_EXERCISE_DOC_REF,
        {
          ...existingEx,
          rosterSource: merged.rosterSource,
          spokeWebhookUrl: merged.spokeWebhookUrl || existingEx.spokeWebhookUrl,
          updatedAt: Date.now(),
        },
        { merge: true }
      );
    } catch {}

    cachedState = {
      ...cachedState,
      attendanceConfig: merged,
      ...(accessModeOverride ? { accessMode: accessModeOverride } : {}),
    };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to update attendanceConfig in Firebase:', error);
    return { success: false };
  }
}

// Atomic transaction claim so opening ?live=control and ?Admin=controlroom2026 simultaneously never double-sends automated Telegram batches
export async function claimAutomatedTelegramEvent(params: {
  sessionId: string;
  kind: 'warning' | 'end';
  waveNumber?: number;
}): Promise<boolean> {
  const cleanSession = String(params.sessionId || '').trim();
  if (!cleanSession) return true;
  try {
    const claimed = await runTransaction(db, async (tx) => {
      const snap = await tx.get(LIVE_DOC_REF);
      if (!snap.exists()) return false;
      const data = snap.data() as any;
      const currentAtt = sanitizeAttendanceConfig(data?.attendanceConfig);
      const lock = currentAtt.telegramDispatchLock || {
        sessionId: '',
        lastWarningWaveClaimed: 0,
        endDispatchedSessionId: '',
      };

      if (params.kind === 'end') {
        if (lock.endDispatchedSessionId === cleanSession) {
          return false;
        }
        tx.set(
          LIVE_DOC_REF,
          {
            attendanceConfig: {
              ...currentAtt,
              telegramDispatchLock: {
                ...lock,
                endDispatchedSessionId: cleanSession,
              },
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        return true;
      }

      const wave = Number(params.waveNumber || 1);
      const prevClaimedWave = lock.sessionId === cleanSession ? Number(lock.lastWarningWaveClaimed || 0) : 0;
      if (wave <= prevClaimedWave) {
        return false;
      }
      tx.set(
        LIVE_DOC_REF,
        {
          attendanceConfig: {
            ...currentAtt,
            telegramDispatchLock: {
              ...lock,
              sessionId: cleanSession,
              lastWarningWaveClaimed: wave,
            },
          },
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      return true;
    });
    return Boolean(claimed);
  } catch (err) {
    console.warn('claimAutomatedTelegramEvent warning:', err);
    return true;
  }
}

export async function releaseAutomatedTelegramWarningClaim(params: {
  sessionId: string;
  waveNumber: number;
}): Promise<void> {
  const cleanSession = String(params.sessionId || '').trim();
  const wave = Number(params.waveNumber || 1);
  if (!cleanSession) return;
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(LIVE_DOC_REF);
      if (!snap.exists()) return;
      const data = snap.data() as any;
      const currentAtt = sanitizeAttendanceConfig(data?.attendanceConfig);
      const lock = currentAtt.telegramDispatchLock || {
        sessionId: '',
        lastWarningWaveClaimed: 0,
        endDispatchedSessionId: '',
      };
      if (lock.sessionId === cleanSession && Number(lock.lastWarningWaveClaimed || 0) === wave) {
        tx.set(
          LIVE_DOC_REF,
          {
            attendanceConfig: {
              ...currentAtt,
              telegramDispatchLock: {
                ...lock,
                lastWarningWaveClaimed: Math.max(0, wave - 1),
              },
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    });
  } catch (err) {
    console.warn('releaseAutomatedTelegramWarningClaim warning:', err);
  }
}

// Toggle showing lessons list selector in projector display screen
export async function toggleShowLessonsListInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showLessonsListInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showLessonsListInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showLessonsListInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing attendance PIN badge in projector display screen
export async function toggleShowPinInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showPinInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showPinInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showPinInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing join QR code in projector display screen
export async function toggleShowQrInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showQrInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showQrInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showQrInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing finish lesson button in projector display screen
export async function toggleShowFinishLessonInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showFinishLessonInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showFinishLessonInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showFinishLessonInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing "الإجابة" button in projector display screen
export async function toggleShowRevealInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showRevealInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showRevealInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showRevealInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing "تخطي" button in projector display screen
export async function toggleShowSkipInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showSkipInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showSkipInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showSkipInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing counts of students per option on projector display screen
export async function toggleShowOptionCountsInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showOptionCountsInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showOptionCountsInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showOptionCountsInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing student submitted text answers on projector display screen
export async function toggleShowStudentTextAnswersInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showStudentTextAnswersInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showStudentTextAnswersInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showStudentTextAnswersInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing "متابعة تشغيل الفيديو" button in projector display screen
export async function toggleShowResumeInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showResumeInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showResumeInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showResumeInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing Play/Pause video controls in projector display screen
export async function toggleShowPlayPauseInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showPlayPauseInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showPlayPauseInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showPlayPauseInRoom in Firebase:', error);
    return { success: false };
  }
}

// Teacher sets Master Broadcast Volume for room / streaming display (0.0 to 1.0)
export async function setLiveBroadcastVolume(volume: number): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const safeVol = Math.max(0, Math.min(1, volume));
    // Instant cross-tab broadcast
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('live_video_control');
        bc.postMessage({ type: 'VOLUME_CHANGE', volume: safeVol });
        bc.close();
      }
    } catch {}

    await updateDoc(LIVE_DOC_REF, {
      broadcastVolume: safeVol,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, broadcastVolume: safeVol };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to update broadcastVolume:', error);
    return { success: false };
  }
}

// Teacher toggles Play/Pause state synced across room and admin
export async function toggleLiveVideoPlay(playing: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    // Instant cross-tab broadcast
    try {
      if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
        const bc = new BroadcastChannel('live_video_control');
        bc.postMessage({ type: 'PLAY_PAUSE', playing });
        bc.close();
      }
    } catch {}

    const update: any = {
      videoPlaying: playing,
      mode: 'video',
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    };
    if (playing) {
      update.status = 'playing';
      const activeVideoTitle = String(
        cachedState.videoLessonTitle ||
        (cachedState.mode === 'video' ? cachedState.lessonTitle : '') ||
        ''
      ).trim();
      const prevActivated = Array.isArray(cachedState.videoActivatedLessons)
        ? [...cachedState.videoActivatedLessons]
        : [];
      if (activeVideoTitle && !prevActivated.includes(activeVideoTitle)) {
        prevActivated.push(activeVideoTitle);
      }
      update.videoActivatedLessons = prevActivated;
    } else if (cachedState.status === 'playing') {
      update.status = 'waiting';
    }

    await updateDoc(LIVE_DOC_REF, update);
    cachedState = { ...cachedState, ...update };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle videoPlay in Firebase:', error);
    return { success: false };
  }
}

// Student sends a message or reaction (Raise Hand, Agree, Disagree, Question, Clap)
export async function sendStudentMessage(payload: {
  senderName: string;
  sheetNumber?: string;
  type: 'question' | 'hand' | 'agree' | 'disagree' | 'clap';
  text?: string;
}): Promise<{ success: boolean; messageId: string }> {
  try {
    const newMessage: LiveStudentMessage = {
      id: `msg_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      senderName: payload.senderName.trim(),
      sheetNumber: payload.sheetNumber?.trim() || '',
      type: payload.type,
      text: payload.text?.trim() || '',
      createdAt: Date.now(),
    };

    const currentMessages = cachedState.messages || [];
    // Keep last 100 messages to prevent document size bloat
    const updatedMessages = [...currentMessages.slice(-99), newMessage];

    await updateDoc(LIVE_DOC_REF, {
      messages: updatedMessages,
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, messages: updatedMessages };
    return { success: true, messageId: newMessage.id };
  } catch (error: any) {
    console.error('Failed to send student message:', error);
    throw error;
  }
}

// Teacher replies to a student message (private or public)
export async function replyToStudentMessage(
  messageId: string,
  replyText: string,
  replyType: 'private' | 'public'
): Promise<{ success: boolean }> {
  try {
    const currentMessages = cachedState.messages || [];
    const updatedMessages = currentMessages.map((msg) => {
      if (msg.id === messageId) {
        return {
          ...msg,
          reply: {
            text: replyText.trim(),
            type: replyType,
            repliedAt: Date.now(),
            repliedBy: 'الأستاذ',
          },
        };
      }
      return msg;
    });

    await updateDoc(LIVE_DOC_REF, {
      messages: updatedMessages,
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, messages: updatedMessages };
    return { success: true };
  } catch (error: any) {
    console.error('Failed to reply to student message:', error);
    throw error;
  }
}

// Teacher deletes a specific student message
export async function deleteStudentMessage(messageId: string): Promise<{ success: boolean }> {
  try {
    const currentMessages = cachedState.messages || [];
    const updatedMessages = currentMessages.filter((m) => m.id !== messageId);

    await updateDoc(LIVE_DOC_REF, {
      messages: updatedMessages,
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, messages: updatedMessages };
    return { success: true };
  } catch (error: any) {
    console.error('Failed to delete student message:', error);
    throw error;
  }
}

// Teacher clears all student messages
export async function clearAllStudentMessages(): Promise<{ success: boolean }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      messages: [],
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, messages: [] };
    return { success: true };
  } catch (error: any) {
    console.error('Failed to clear student messages:', error);
    throw error;
  }
}

// Teacher sends a broadcast message or direct private message to a specific student
export async function sendTeacherBroadcastMessage(payload: {
  text: string;
  recipientStudent?: string; // If empty, public broadcast to all
  recipientSheet?: string;
}): Promise<{ success: boolean; messageId: string }> {
  try {
    const isPrivate = Boolean(payload.recipientStudent && payload.recipientStudent.trim());
    const cleanText = payload.text.trim();
    const newMessage: LiveStudentMessage = {
      id: `teach_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      senderName: isPrivate ? (payload.recipientStudent?.trim() || 'المشترك') : 'الأستاذ 👨‍🏫',
      sheetNumber: payload.recipientSheet?.trim() || '',
      type: 'question',
      text: isPrivate ? `رسالة خاصة من الأستاذ: ${cleanText}` : cleanText,
      createdAt: Date.now(),
    };

    const currentMessages = cachedState.messages || [];
    const updatedMessages = [...currentMessages.slice(-99), newMessage];

    await updateDoc(LIVE_DOC_REF, {
      messages: updatedMessages,
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, messages: updatedMessages };
    return { success: true, messageId: newMessage.id };
  } catch (error: any) {
    console.error('Failed to send teacher broadcast message:', error);
    throw error;
  }
}

// Toggle showing chat / messages on projector display screen
export async function toggleShowChatInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showChatInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showChatInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showChatInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle showing connected students badge on projector display screen
export async function toggleShowConnectedCountInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      showConnectedCountInRoom: show,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, showConnectedCountInRoom: show };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to toggle showConnectedCountInRoom in Firebase:', error);
    return { success: false };
  }
}

// Toggle or update PDF presentation in projector display room
export async function updateLivePdfState({
  showPdfInRoom,
  pdfUrl,
  pdfTitle,
  pdfPage,
  pdfTotalPages,
  pdfFitMode,
  pdfZoom,
  showPdfToStudents,
}: {
  showPdfInRoom?: boolean;
  showPdfToStudents?: boolean;
  pdfUrl?: string;
  pdfTitle?: string;
  pdfPage?: number;
  pdfTotalPages?: number;
  pdfFitMode?: 'contain' | 'width';
  pdfZoom?: number;
}): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const updatePayload: Record<string, any> = {
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    };
    if (showPdfInRoom !== undefined) updatePayload.showPdfInRoom = showPdfInRoom;
    if (showPdfToStudents !== undefined) updatePayload.showPdfToStudents = showPdfToStudents;
    if (pdfUrl !== undefined) updatePayload.pdfUrl = pdfUrl;
    if (pdfTitle !== undefined) updatePayload.pdfTitle = pdfTitle;
    if (pdfPage !== undefined) updatePayload.pdfPage = pdfPage;
    if (pdfTotalPages !== undefined) updatePayload.pdfTotalPages = pdfTotalPages;
    if (pdfFitMode !== undefined) updatePayload.pdfFitMode = pdfFitMode;
    if (pdfZoom !== undefined) updatePayload.pdfZoom = pdfZoom;

    await updateDoc(LIVE_DOC_REF, updatePayload);
    cachedState = {
      ...cachedState,
      ...(showPdfInRoom !== undefined ? { showPdfInRoom } : {}),
      ...(showPdfToStudents !== undefined ? { showPdfToStudents } : {}),
      ...(pdfUrl !== undefined ? { pdfUrl } : {}),
      ...(pdfTitle !== undefined ? { pdfTitle } : {}),
      ...(pdfPage !== undefined ? { pdfPage } : {}),
      ...(pdfTotalPages !== undefined ? { pdfTotalPages } : {}),
      ...(pdfFitMode !== undefined ? { pdfFitMode } : {}),
      ...(pdfZoom !== undefined ? { pdfZoom } : {}),
    };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to update live PDF state in Firebase:', error);
    return { success: false };
  }
}

export async function toggleShowPdfInRoom(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  return updateLivePdfState({ showPdfInRoom: show });
}

export async function toggleShowPdfToStudents(show: boolean): Promise<{ success: boolean; state?: LiveSessionState }> {
  return updateLivePdfState({ showPdfToStudents: show });
}

// Realtime sync of laser pointer or live pen tip on tiny 1-KiB isolated doc (saves 98%+ Firestore write units)
export async function updateLivePdfLaser(laser: { x: number; y: number; active: boolean; timestamp: number; tool?: 'laser' | 'pen' | 'highlighter'; color?: string } | null): Promise<{ success: boolean }> {
  if (isFirestoreWriteQuotaBlocked()) return { success: false };
  try {
    await setDoc(PDF_LASER_DOC_REF, {
      pdfLaser: laser,
      updatedAt: Date.now(),
    });
    cachedState = { ...cachedState, pdfLaser: laser };
    return { success: true };
  } catch (error: any) {
    markFirestoreWriteQuotaExceeded(error);
    return { success: false };
  }
}

// Realtime sync of drawings/annotations per page
export async function updateLivePdfAnnotations(
  annotations: Record<number, Array<{
    type: 'pen' | 'highlighter';
    color: string;
    width: number;
    points: Array<{ x: number; y: number }>;
  }>>
): Promise<{ success: boolean }> {
  if (isFirestoreWriteQuotaBlocked()) return { success: false };
  try {
    await updateDoc(LIVE_DOC_REF, {
      pdfAnnotations: annotations,
    });
    cachedState = { ...cachedState, pdfAnnotations: annotations };
    return { success: true };
  } catch (error: any) {
    if (!markFirestoreWriteQuotaExceeded(error)) {
      console.warn('Failed to update pdfAnnotations in Firebase:', error);
    }
    return { success: false };
  }
}

// ==========================================
// --- REAL-TIME LIVE QUIZ / CHALLENGE ARENA ---
// ==========================================

export async function openLiveQuizLobby(config: {
  title: string;
  questions: QuizQuestionItem[];
  timerDurationSeconds: number;
  shuffleQuestions: boolean;
  showInstantFeedback: boolean;
  allowRetryWrong: boolean;
  podiumCount: number;
}): Promise<{ success: boolean; quizState?: QuizActiveState }> {
  try {
    const quizState: QuizActiveState = {
      isActive: true,
      quizStatus: 'waiting', // Waiting in Lobby with students chart!
      quizTitle: config.title || 'مسابقة التحدي التفاعلي',
      questions: config.questions || [],
      timerDurationSeconds: config.timerDurationSeconds || 0,
      startTime: null,
      endTime: null,
      shuffleQuestions: Boolean(config.shuffleQuestions),
      showInstantFeedback: Boolean(config.showInstantFeedback),
      allowRetryWrong: Boolean(config.allowRetryWrong),
      podiumCount: config.podiumCount || 3,
      participants: {},
    };

    await updateDoc(LIVE_DOC_REF, {
      quizState,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, quizState };
    return { success: true, quizState };
  } catch (err: any) {
    console.error('Failed to open live quiz lobby:', err);
    return { success: false };
  }
}

export async function launchLiveQuizQuestions(): Promise<{ success: boolean }> {
  try {
    if (!cachedState.quizState) return { success: false };
    const currentQuiz = { ...cachedState.quizState };
    currentQuiz.quizStatus = 'in_progress';
    currentQuiz.startTime = Date.now();
    currentQuiz.endTime = currentQuiz.timerDurationSeconds > 0
      ? Date.now() + (currentQuiz.timerDurationSeconds * 1000)
      : null;

    await updateDoc(LIVE_DOC_REF, {
      quizState: currentQuiz,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, quizState: currentQuiz };
    return { success: true };
  } catch (err: any) {
    console.error('Failed to launch live quiz questions:', err);
    return { success: false };
  }
}

export async function startLiveQuiz(config: {
  title: string;
  questions: QuizQuestionItem[];
  timerDurationSeconds: number;
  shuffleQuestions: boolean;
  showInstantFeedback: boolean;
  allowRetryWrong: boolean;
  podiumCount: number;
  initialStatus?: 'waiting' | 'in_progress';
}): Promise<{ success: boolean; quizState?: QuizActiveState }> {
  try {
    const status = config.initialStatus || 'in_progress';
    const now = Date.now();
    const quizState: QuizActiveState = {
      isActive: true,
      quizStatus: status,
      quizTitle: config.title || 'مسابقة التحدي التفاعلي',
      questions: config.questions || [],
      timerDurationSeconds: config.timerDurationSeconds || 0,
      startTime: status === 'in_progress' ? now : null,
      endTime: (status === 'in_progress' && config.timerDurationSeconds > 0)
        ? now + (config.timerDurationSeconds * 1000)
        : null,
      shuffleQuestions: Boolean(config.shuffleQuestions),
      showInstantFeedback: Boolean(config.showInstantFeedback),
      allowRetryWrong: Boolean(config.allowRetryWrong),
      podiumCount: config.podiumCount || 3,
      participants: {},
    };

    await updateDoc(LIVE_DOC_REF, {
      quizState,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, quizState };
    return { success: true, quizState };
  } catch (err: any) {
    console.error('Failed to start live quiz:', err);
    return { success: false };
  }
}

export async function launchActiveQuiz(): Promise<{ success: boolean }> {
  try {
    const snap = await getDoc(LIVE_DOC_REF);
    if (!snap.exists()) return { success: false };
    const data = snap.data() as any;
    const currentQuiz = data.quizState as QuizActiveState;
    if (!currentQuiz || !currentQuiz.isActive) return { success: false };

    const now = Date.now();
    const duration = currentQuiz.timerDurationSeconds || 0;
    const updatedQuiz: QuizActiveState = {
      ...currentQuiz,
      quizStatus: 'in_progress',
      startTime: now,
      endTime: duration > 0 ? now + (duration * 1000) : null,
    };

    await updateDoc(LIVE_DOC_REF, {
      quizState: updatedQuiz,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, quizState: updatedQuiz };
    return { success: true };
  } catch (err: any) {
    console.error('Failed to launch active quiz:', err);
    return { success: false };
  }
}

export async function updateLiveQuizSettings(
  settings: Partial<QuizActiveState>
): Promise<{ success: boolean }> {
  try {
    if (!cachedState.quizState) return { success: false };
    const updatedQuiz = { ...cachedState.quizState, ...settings };
    await updateDoc(LIVE_DOC_REF, {
      quizState: updatedQuiz,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, quizState: updatedQuiz };
    return { success: true };
  } catch (err: any) {
    console.error('Failed to update quiz settings:', err);
    return { success: false };
  }
}

export async function joinQuizLobby(
  studentKey: string,
  payload: {
    username: string;
    studentName?: string;
    sheetNumber: string;
  }
): Promise<{ success: boolean }> {
  try {
    let updatedQuiz: QuizActiveState | null = null;
    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(LIVE_DOC_REF);
      if (!snap.exists()) return;
      const data = snap.data() as any;
      const currentQuiz = data.quizState as QuizActiveState;
      if (!currentQuiz || !currentQuiz.isActive) return;

      const participants = { ...(currentQuiz.participants || {}) };
      const totalQ = (Array.isArray(currentQuiz.questions) && currentQuiz.questions.length > 0)
        ? currentQuiz.questions.length 
        : 1;

      if (!participants[studentKey]) {
        participants[studentKey] = {
          studentKey,
          username: payload.username.trim(),
          studentName: (payload.studentName || payload.username || studentKey).trim(),
          sheetNumber: (payload.sheetNumber || '').trim(),
          currentQuestionIndex: 0,
          answers: {},
          totalScore: 0,
          correctCount: 0,
          wrongCount: 0,
          totalQuestions: totalQ,
          streak: 0,
          isFinished: false,
          totalTimeTaken: 0,
          wrongQuestionIndices: [],
        };
      } else {
        // Ensure student totalQuestions matches current questions count
        participants[studentKey].totalQuestions = totalQ;
      }

      currentQuiz.participants = participants;
      transaction.update(LIVE_DOC_REF, {
        quizState: currentQuiz,
        updatedAt: serverTimestamp(),
      });
      updatedQuiz = currentQuiz;
    });

    if (updatedQuiz) {
      cachedState = { ...cachedState, quizState: updatedQuiz };
      return { success: true };
    }
    return { success: false };
  } catch (err: any) {
    console.error('Failed to join quiz lobby:', err);
    return { success: false };
  }
}

export async function endLiveQuiz(): Promise<{ success: boolean }> {
  try {
    if (!cachedState.quizState) return { success: false };
    const currentQuiz = { ...cachedState.quizState };
    currentQuiz.quizStatus = 'ended';

    const totalQ = currentQuiz.questions?.length || 1;
    const participantsList = Object.values(currentQuiz.participants || {});

    // For any student who hasn't completed, mark their remaining unanswered questions as wrong
    participantsList.forEach((p) => {
      const answeredCount = Object.keys(p.answers || {}).length;
      if (!p.isFinished) {
        p.isFinished = true;
        const remainingUnanswered = Math.max(0, totalQ - answeredCount);
        p.wrongCount = (p.wrongCount || 0) + remainingUnanswered;
      }
    });

    // Calculate final ranks
    participantsList.sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      return (a.totalTimeTaken || 99999) - (b.totalTimeTaken || 99999);
    });

    participantsList.forEach((p, index) => {
      if (currentQuiz.participants[p.studentKey]) {
        currentQuiz.participants[p.studentKey].rank = index + 1;
      }
    });

    await updateDoc(LIVE_DOC_REF, {
      quizState: currentQuiz,
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, quizState: currentQuiz };
    return { success: true };
  } catch (err: any) {
    console.error('Failed to end live quiz:', err);
    return { success: false };
  }
}

export async function resetLiveQuiz(): Promise<{ success: boolean }> {
  try {
    await updateDoc(LIVE_DOC_REF, {
      quizState: null,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, quizState: null };
    return { success: true };
  } catch (err: any) {
    console.error('Failed to reset live quiz:', err);
    return { success: false };
  }
}

export async function submitStudentQuizAnswer(
  studentKey: string,
  payload: {
    username: string;
    studentName?: string;
    sheetNumber: string;
    questionIndex: number;
    questionText: string;
    answer: string;
    isCorrect: boolean;
    timeTaken: number;
    isRetry?: boolean;
    totalQuizQuestions: number;
  }
): Promise<{ success: boolean; student?: QuizStudentProgress }> {
  try {
    let savedStudent: QuizStudentProgress | null = null;
    let updatedQuizState: QuizActiveState | null = null;

    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(LIVE_DOC_REF);
      if (!snap.exists()) return;
      const data = snap.data() as any;
      const currentQuiz: QuizActiveState = data.quizState;
      if (!currentQuiz || !currentQuiz.isActive) return;

      const participants = { ...(currentQuiz.participants || {}) };
      let student = participants[studentKey];
      
      const actualQuizQuestions = Array.isArray(currentQuiz.questions) ? currentQuiz.questions.length : 0;
      const payloadQuestions = typeof payload.totalQuizQuestions === 'number' && payload.totalQuizQuestions > 0 ? payload.totalQuizQuestions : 0;
      const studentRecordedTotal = typeof student?.totalQuestions === 'number' && student.totalQuestions > 0 ? student.totalQuestions : 0;
      const trueTotalQuestions = Math.max(actualQuizQuestions, payloadQuestions, studentRecordedTotal, 1);

      if (!student) {
        student = {
          studentKey,
          username: payload.username.trim(),
          studentName: (payload.studentName || payload.username || studentKey).trim(),
          sheetNumber: (payload.sheetNumber || '').trim(),
          currentQuestionIndex: 0,
          answers: {},
          totalScore: 0,
          correctCount: 0,
          wrongCount: 0,
          totalQuestions: trueTotalQuestions,
          streak: 0,
          isFinished: false,
          totalTimeTaken: 0,
          wrongQuestionIndices: [],
        };
      } else {
        student.totalQuestions = trueTotalQuestions;
      }

      // Points calculation
      let points = 0;
      let newStreak = student.streak || 0;

      if (payload.isCorrect) {
        newStreak += 1;
        const basePoints = 1000;
        const speedBonus = Math.max(0, Math.round((30 - Math.min(payload.timeTaken, 30)) * 16.6));
        const streakBonus = Math.min((newStreak - 1) * 100, 500);
        points = payload.isRetry ? 500 : (basePoints + speedBonus + streakBonus);
      } else {
        newStreak = 0;
        points = 0;
      }

      const answerDetail: QuizStudentAnswerDetail = {
        questionIndex: payload.questionIndex,
        questionText: payload.questionText || '',
        answer: payload.answer || '',
        isCorrect: Boolean(payload.isCorrect),
        timeTaken: Number(payload.timeTaken) || 0,
        scoreEarned: points,
        isRetry: Boolean(payload.isRetry),
      };

      const updatedAnswers = { ...(student.answers || {}) };
      updatedAnswers[payload.questionIndex] = answerDetail;

      let updatedWrong = [...(student.wrongQuestionIndices || [])];
      if (!payload.isCorrect) {
        if (!updatedWrong.includes(payload.questionIndex)) {
          updatedWrong.push(payload.questionIndex);
        }
      } else if (payload.isRetry) {
        updatedWrong = updatedWrong.filter(idx => idx !== payload.questionIndex);
      }

      const newCorrectCount = Object.values(updatedAnswers).filter((a: any) => a.isCorrect).length;
      const newWrongCount = updatedWrong.length;
      const newTotalScore = Math.max(0, (student.totalScore || 0) + points);
      const newTotalTime = (student.totalTimeTaken || 0) + (Number(payload.timeTaken) || 0);
      const nextQIndex = payload.isRetry ? student.currentQuestionIndex : (student.currentQuestionIndex + 1);
      
      const totalAnswered = Object.keys(updatedAnswers).length;
      const isNowFinished = !payload.isRetry && 
        (totalAnswered >= trueTotalQuestions) && 
        (nextQIndex >= trueTotalQuestions);

      student = {
        ...student,
        currentQuestionIndex: nextQIndex,
        answers: updatedAnswers,
        totalScore: newTotalScore,
        streak: newStreak,
        correctCount: newCorrectCount,
        wrongCount: newWrongCount,
        totalTimeTaken: newTotalTime,
        wrongQuestionIndices: updatedWrong,
        isFinished: isNowFinished,
        finishTime: isNowFinished ? (student.finishTime || Date.now()) : null,
      };

      participants[studentKey] = student;

      // Recalculate leaderboard ranks
      const allParticipants = Object.values(participants);
      allParticipants.sort((a, b) => {
        if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
        return (a.totalTimeTaken || 99999) - (b.totalTimeTaken || 99999);
      });

      allParticipants.forEach((p, idx) => {
        if (participants[p.studentKey]) {
          participants[p.studentKey].rank = idx + 1;
        }
      });

      currentQuiz.participants = participants;

      transaction.update(LIVE_DOC_REF, {
        quizState: currentQuiz,
        updatedAt: serverTimestamp(),
      });

      savedStudent = student;
      updatedQuizState = currentQuiz;
    });

    if (savedStudent && updatedQuizState) {
      cachedState = { ...cachedState, quizState: updatedQuizState };
      return { success: true, student: savedStudent };
    }
    return { success: false };
  } catch (err: any) {
    console.error('Failed to submit student quiz answer:', err);
    return { success: false };
  }
}

export async function markStudentQuizFinished(studentKey: string): Promise<{ success: boolean }> {
  try {
    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(LIVE_DOC_REF);
      if (!snap.exists()) return;
      const data = snap.data() as any;
      const currentQuiz = data.quizState as QuizActiveState;
      if (!currentQuiz || !currentQuiz.participants || !currentQuiz.participants[studentKey]) return;

      currentQuiz.participants[studentKey].isFinished = true;
      currentQuiz.participants[studentKey].finishTime = currentQuiz.participants[studentKey].finishTime || Date.now();

      transaction.update(LIVE_DOC_REF, {
        quizState: currentQuiz,
        updatedAt: serverTimestamp(),
      });
      cachedState = { ...cachedState, quizState: currentQuiz };
    });
    return { success: true };
  } catch (err: any) {
    console.error('Failed to mark quiz finished:', err);
    return { success: false };
  }
}

export async function setStudentQuizRetryMode(studentKey: string, inRetry: boolean): Promise<{ success: boolean }> {
  try {
    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(LIVE_DOC_REF);
      if (!snap.exists()) return;
      const data = snap.data() as any;
      const currentQuiz = data.quizState as QuizActiveState;
      if (!currentQuiz || !currentQuiz.participants || !currentQuiz.participants[studentKey]) return;

      currentQuiz.participants[studentKey].isInRetryRound = Boolean(inRetry);

      transaction.update(LIVE_DOC_REF, {
        quizState: currentQuiz,
        updatedAt: serverTimestamp(),
      });
      cachedState = { ...cachedState, quizState: currentQuiz };
    });
    return { success: true };
  } catch (err: any) {
    console.error('Failed to toggle retry mode:', err);
    return { success: false };
  }
}

export async function stopAllActiveBroadcasts(): Promise<{ success: boolean }> {
  try {
    const defaultStream = cachedState.streamState || defaultLiveStreamConfig;
    const streamOff = { ...defaultStream, isActive: false };
    await updateDoc(LIVE_DOC_REF, {
      isProgramActive: false,
      status: 'idle',
      currentQuestion: null,
      currentQuestionIndex: null,
      videoPlaying: false,
      quizState: null,
      streamState: streamOff,
      updatedAt: serverTimestamp(),
    });
    cachedState = {
      ...cachedState,
      isProgramActive: false,
      status: 'idle',
      currentQuestion: null,
      currentQuestionIndex: null,
      videoPlaying: false,
      quizState: null,
      streamState: streamOff,
    };
    return { success: true };
  } catch (err: any) {
    console.error('Failed to stop all active broadcasts:', err);
    return { success: false };
  }
}

// ==========================================
// --- LIVE STREAM & VDO.NINJA WEBRTC HELPERS ---
// ==========================================

export function generateStreamToken(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let token = '';
  for (let i = 0; i < 8; i++) {
    token += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return token;
}

export async function updateLiveStreamState(
  streamConfig: Partial<LiveStreamConfig>
): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const currentStream = cachedState.streamState || defaultLiveStreamConfig;
    const merged: LiveStreamConfig = {
      ...currentStream,
      ...streamConfig,
      startedAt: streamConfig.isActive !== undefined 
        ? (streamConfig.isActive ? (currentStream.startedAt || Date.now()) : 0)
        : currentStream.startedAt,
    };

    await updateDoc(LIVE_DOC_REF, {
      streamState: merged,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });

    cachedState = { ...cachedState, streamState: merged };
    return { success: true, state: cachedState };
  } catch (error: any) {
    console.error('Failed to update live stream state in Firebase:', error);
    throw error;
  }
}

export async function toggleLiveStream(
  isActive: boolean
): Promise<{ success: boolean; state?: LiveSessionState }> {
  const currentStream = cachedState.streamState || defaultLiveStreamConfig;
  return updateLiveStreamState({
    ...currentStream,
    isActive,
    startedAt: isActive ? Date.now() : 0,
  });
}

export async function updateLiveCaption(
  caption: string,
  translations?: { th?: string; en?: string }
): Promise<void> {
  if (isFirestoreWriteQuotaBlocked()) return;
  try {
    const currentStream = cachedState.streamState || defaultLiveStreamConfig;
    const ts = Date.now();
    const nextTh = translations?.th !== undefined ? translations.th : (currentStream.liveCaptionTh || '');
    const nextEn = translations?.en !== undefined ? translations.en : (currentStream.liveCaptionEn || '');
    const merged = {
      ...currentStream,
      liveCaption: caption,
      liveCaptionTh: nextTh,
      liveCaptionEn: nextEn,
      liveCaptionUpdatedAt: ts,
    };
    await setDoc(LIVE_CAPTION_DOC_REF, {
      liveCaption: caption,
      liveCaptionTh: nextTh,
      liveCaptionEn: nextEn,
      liveCaptionUpdatedAt: ts,
    });
    cachedState = { ...cachedState, streamState: merged };
  } catch (error) {
    if (!markFirestoreWriteQuotaExceeded(error)) {
      console.warn('Failed to update live caption in Firebase:', error);
    }
  }
}

export async function updateLiveSubtitleState(
  partial: Partial<LiveSubtitleState>
): Promise<{ success: boolean; state?: LiveSessionState }> {
  try {
    const currentSub = cachedState.subtitleState || defaultSubtitleState;
    const merged: LiveSubtitleState = {
      ...currentSub,
      ...partial,
      updatedAt: Date.now(),
    };
    await updateDoc(LIVE_DOC_REF, {
      subtitleState: merged,
      lastAdminActivityAt: Date.now(),
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, subtitleState: merged };
    return { success: true, state: cachedState };
  } catch (error) {
    console.warn('Failed to update live subtitle state in Firebase:', error);
    throw error;
  }
}

export async function setActiveScriptLine(
  line: ScriptSubtitleLine | null,
  extra?: Partial<LiveSubtitleState>
): Promise<void> {
  try {
    const currentSub = cachedState.subtitleState || defaultSubtitleState;
    const merged: LiveSubtitleState = {
      ...currentSub,
      ...extra,
      activeLineId: line ? line.id : '',
      activePage: line ? line.page : (extra?.activePage ?? currentSub.activePage ?? 1),
      activeLessonTitle: line ? (line.lessonTitle || '') : (extra?.activeLessonTitle ?? currentSub.activeLessonTitle ?? ''),
      activeArabic: line ? line.arabic : '',
      activeTh: line ? line.th : '',
      activeEn: line ? line.en : '',
      updatedAt: Date.now(),
    };
    await updateDoc(LIVE_DOC_REF, {
      subtitleState: merged,
      updatedAt: serverTimestamp(),
    });
    cachedState = { ...cachedState, subtitleState: merged };
  } catch (error) {
    console.warn('Failed to set active script line in Firebase:', error);
  }
}

export function subscribeToScriptSubtitles(
  onUpdate: (lines: ScriptSubtitleLine[]) => void
): () => void {
  return onSnapshot(
    SUBTITLES_DOC_REF,
    (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        const rawLines = Array.isArray(data?.lines) ? data.lines : [];
        onUpdate(
          rawLines.map((item: any, idx: number) => ({
            id: String(item.id || `line_${idx}`),
            lessonTitle: String(item.lessonTitle || '').trim(),
            page: Math.max(1, Number(item.page) || 1),
            order: typeof item.order === 'number' ? item.order : idx,
            arabic: String(item.arabic || '').trim(),
            th: String(item.th || '').trim(),
            en: String(item.en || '').trim(),
          }))
        );
      } else {
        onUpdate([]);
      }
    },
    (err) => {
      console.warn('Script subtitles snapshot listener warning:', err);
    }
  );
}

export async function getScriptSubtitles(): Promise<ScriptSubtitleLine[]> {
  try {
    const snap = await getDoc(SUBTITLES_DOC_REF);
    if (snap.exists()) {
      const data = snap.data();
      const rawLines = Array.isArray(data?.lines) ? data.lines : [];
      return rawLines.map((item: any, idx: number) => ({
        id: String(item.id || `line_${idx}`),
        lessonTitle: String(item.lessonTitle || '').trim(),
        page: Math.max(1, Number(item.page) || 1),
        order: typeof item.order === 'number' ? item.order : idx,
        arabic: String(item.arabic || '').trim(),
        th: String(item.th || '').trim(),
        en: String(item.en || '').trim(),
      }));
    }
    return [];
  } catch (err) {
    console.warn('Failed to get script subtitles from Firestore:', err);
    return [];
  }
}

export async function saveScriptSubtitles(lines: ScriptSubtitleLine[]): Promise<{ success: boolean }> {
  try {
    const sanitized = lines
      .filter((l) => (l.arabic || l.th || l.en).trim().length > 0)
      .map((l, idx) => ({
        id: l.id || `sub_${Date.now()}_${idx}`,
        lessonTitle: (l.lessonTitle || '').trim(),
        page: Math.max(1, Number(l.page) || 1),
        order: idx,
        arabic: (l.arabic || '').trim(),
        th: (l.th || '').trim(),
        en: (l.en || '').trim(),
      }));
    await setDoc(SUBTITLES_DOC_REF, {
      lines: sanitized,
      updatedAt: Date.now(),
      serverUpdatedAt: serverTimestamp(),
    });
    return { success: true };
  } catch (err) {
    console.warn('Failed to save script subtitles to Firestore:', err);
    throw err;
  }
}

export const defaultAdminAccessConfig: AdminAccessConfig = {
  requireHomeLogin: true,
  requireAdminLogin: true,
  users: [],
  updatedAt: 0,
};

function sanitizeAdminUserList(rawUsers: any[]): AdminSheetUser[] {
  if (!Array.isArray(rawUsers)) return [];
  const normYesNo = (val: any, def: 'نعم' | 'لا'): 'نعم' | 'لا' => {
    const s = String(val ?? '').trim().toLowerCase();
    if (!s) return def;
    if (['لا', 'no', 'false', '0', 'غير مسموح', 'موقوف', 'معطل'].includes(s)) return 'لا';
    if (['نعم', 'yes', 'true', '1', 'مسموح', 'نشط', 'مفعل'].includes(s)) return 'نعم';
    return def;
  };
  return rawUsers
    .map((u: any, idx: number) => ({
      id: String(u.id || `adm_${idx}_${Date.now()}`),
      rowIndex: typeof u.rowIndex === 'number' ? u.rowIndex : idx + 2,
      name: String(u.name || u['الاسم'] || '').trim(),
      number: String(u.number ?? u.code ?? u['الرقم'] ?? '').trim(),
      allowHome: normYesNo(u.allowHome ?? u['الصفحة الرئيسية'], 'نعم'),
      allowAdmin: normYesNo(u.allowAdmin ?? u['لوحة التحكم'], 'لا'),
      status: normYesNo(u.status ?? u['الحالة'], 'نعم'),
      notes: String(u.notes ?? u['ملاحظات'] ?? '').trim(),
    }))
    .filter((u) => u.name.length > 0 && u.number.length > 0);
}

export function subscribeToAdminAccessConfig(
  onUpdate: (cfg: AdminAccessConfig) => void
): () => void {
  return onSnapshot(
    ADMIN_ACCESS_DOC_REF,
    (snap) => {
      if (snap.exists()) {
        const data = snap.data() || {};
        onUpdate({
          requireHomeLogin: data.requireHomeLogin !== false,
          requireAdminLogin: data.requireAdminLogin !== false,
          users: sanitizeAdminUserList(data.users),
          updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
        });
      } else {
        onUpdate({ ...defaultAdminAccessConfig });
      }
    },
    (err) => {
      console.warn('Admin access snapshot listener warning:', err);
    }
  );
}

export async function getAdminAccessConfig(): Promise<AdminAccessConfig> {
  try {
    const snap = await getDoc(ADMIN_ACCESS_DOC_REF);
    if (snap.exists()) {
      const data = snap.data() || {};
      return {
        requireHomeLogin: data.requireHomeLogin !== false,
        requireAdminLogin: data.requireAdminLogin !== false,
        users: sanitizeAdminUserList(data.users),
        updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : 0,
      };
    }
    return { ...defaultAdminAccessConfig };
  } catch (err) {
    console.warn('Failed to get admin access config from Firestore:', err);
    return { ...defaultAdminAccessConfig };
  }
}

export async function saveAdminAccessConfig(
  partial: Partial<AdminAccessConfig>
): Promise<{ success: boolean }> {
  if (isFirestoreWriteQuotaBlocked()) {
    return { success: false };
  }
  try {
    const existing = await getAdminAccessConfig();
    const merged: AdminAccessConfig = {
      requireHomeLogin:
        partial.requireHomeLogin !== undefined
          ? partial.requireHomeLogin
          : existing.requireHomeLogin,
      requireAdminLogin:
        partial.requireAdminLogin !== undefined
          ? partial.requireAdminLogin
          : existing.requireAdminLogin,
      users:
        partial.users !== undefined
          ? sanitizeAdminUserList(partial.users)
          : existing.users,
      updatedAt: Date.now(),
    };

    const isUnchanged =
      existing.requireHomeLogin === merged.requireHomeLogin &&
      existing.requireAdminLogin === merged.requireAdminLogin &&
      JSON.stringify(existing.users) === JSON.stringify(merged.users);

    if (isUnchanged) {
      return { success: true };
    }

    await setDoc(ADMIN_ACCESS_DOC_REF, {
      ...merged,
      serverUpdatedAt: serverTimestamp(),
    });
    return { success: true };
  } catch (err) {
    if (markFirestoreWriteQuotaExceeded(err)) {
      return { success: false };
    }
    console.warn('Failed to save admin access config to Firestore:', err);
    throw err;
  }
}

// ==========================================
// --- LIVE VOTING & AUDIENCE POLLS SERVICE ---
// ==========================================

export const DEFAULT_VOTE_PRESET_OPTION_SETS: VotePresetOptionSet[] = [
  {
    id: 'yes_no',
    name: 'نعم / لا',
    nameI18n: { ar: 'نعم / لا', th: 'ใช่ / ไม่ใช่', en: 'Yes / No' },
    options: [
      { id: 'opt_yes', label: 'نعم', i18n: { ar: 'نعم', th: 'ใช่', en: 'Yes' }, color: 'emerald' },
      { id: 'opt_no', label: 'لا', i18n: { ar: 'لا', th: 'ไม่ใช่', en: 'No' }, color: 'rose' },
    ],
  },
  {
    id: 'gender',
    name: 'ذكر / أنثى',
    nameI18n: { ar: 'ذكر / أنثى', th: 'ชาย / หญิง', en: 'Male / Female' },
    options: [
      { id: 'opt_male', label: 'ذكر', i18n: { ar: 'ذكر', th: 'ชาย', en: 'Male' }, color: 'sky' },
      { id: 'opt_female', label: 'أنثى', i18n: { ar: 'أنثى', th: 'หญิง', en: 'Female' }, color: 'purple' },
    ],
  },
  {
    id: 'agree_disagree',
    name: 'موافق / غير موافق',
    nameI18n: { ar: 'موافق / غير موافق', th: 'เห็นด้วย / ไม่เห็นด้วย', en: 'Agree / Disagree' },
    options: [
      { id: 'opt_agree', label: 'موافق', i18n: { ar: 'موافق', th: 'เห็นด้วย', en: 'Agree' }, color: 'emerald' },
      { id: 'opt_disagree', label: 'غير موافق', i18n: { ar: 'غير موافق', th: 'ไม่เห็นด้วย', en: 'Disagree' }, color: 'rose' },
    ],
  },
  {
    id: 'clear_repeat',
    name: 'واضح / أعد الشرح',
    nameI18n: { ar: 'واضح / أعد الشرح', th: 'เข้าใจแล้ว / อธิบายอีกครั้ง', en: 'Clear / Explain Again' },
    options: [
      { id: 'opt_clear', label: 'واضح', i18n: { ar: 'واضح', th: 'เข้าใจแล้ว', en: 'Clear' }, color: 'emerald' },
      { id: 'opt_repeat', label: 'أعد الشرح', i18n: { ar: 'أعد الشرح', th: 'อธิบายอีกครั้ง', en: 'Explain Again' }, color: 'amber' },
    ],
  },
  {
    id: 'rating_3',
    name: 'ممتاز / جيد / يحتاج تحسين',
    nameI18n: { ar: 'ممتاز / جيد / يحتاج تحسين', th: 'ดีเยี่ยม / ดี / ควรปรับปรุง', en: 'Excellent / Good / Needs Improvement' },
    options: [
      { id: 'opt_exc', label: 'ممتاز', i18n: { ar: 'ممتاز', th: 'ดีเยี่ยม', en: 'Excellent' }, color: 'emerald' },
      { id: 'opt_good', label: 'جيد', i18n: { ar: 'جيد', th: 'ดี', en: 'Good' }, color: 'sky' },
      { id: 'opt_imp', label: 'يحتاج تحسين', i18n: { ar: 'يحتاج تحسين', th: 'ควรปรับปรุง', en: 'Needs Improvement' }, color: 'amber' },
    ],
  },
  {
    id: 'numbers_4',
    name: '1 / 2 / 3 / 4',
    nameI18n: { ar: '1 / 2 / 3 / 4', th: '1 / 2 / 3 / 4', en: '1 / 2 / 3 / 4' },
    options: [
      { id: 'opt_1', label: '1', i18n: { ar: '1', th: '1', en: '1' }, color: 'sky' },
      { id: 'opt_2', label: '2', i18n: { ar: '2', th: '2', en: '2' }, color: 'emerald' },
      { id: 'opt_3', label: '3', i18n: { ar: '3', th: '3', en: '3' }, color: 'amber' },
      { id: 'opt_4', label: '4', i18n: { ar: '4', th: '4', en: '4' }, color: 'purple' },
    ],
  },
];

export const DEFAULT_VOTE_PRESET_QUESTIONS: VotePresetQuestion[] = [
  {
    id: 'pq_clear',
    text: 'هل الشرح واضح ومفهوم؟',
    i18n: { ar: 'هل الشرح واضح ومفهوم؟', th: 'คำอธิบายชัดเจนและเข้าใจง่ายหรือไม่?', en: 'Is the explanation clear and easy to understand?' },
    defaultOptionSetId: 'yes_no',
  },
  {
    id: 'pq_next',
    text: 'هل ننتقل للفقرة التالية؟',
    i18n: { ar: 'هل ننتقل للفقرة التالية؟', th: 'เราควรไปหัวข้อถัดไปเลยหรือไม่?', en: 'Should we move on to the next section?' },
    defaultOptionSetId: 'yes_no',
  },
  {
    id: 'pq_gender',
    text: 'اختر الجنس للتقييم الصحيح',
    i18n: { ar: 'اختر الجنس للتقييم الصحيح', th: 'เลือกเพศเพื่อการประเมินที่ถูกต้อง', en: 'Select gender for accurate evaluation' },
    defaultOptionSetId: 'gender',
  },
  {
    id: 'pq_level',
    text: 'ما تقييمكم للدرس والتمرين؟',
    i18n: { ar: 'ما تقييمكم للدرس والتمرين؟', th: 'คุณประเมินบทเรียนและแบบฝึกหัดนี้อย่างไร?', en: 'How do you rate this lesson and exercise?' },
    defaultOptionSetId: 'rating_3',
  },
  {
    id: 'pq_audio',
    text: 'هل الصوت والصورة واضحان؟',
    i18n: { ar: 'هل الصوت والصورة واضحان؟', th: 'เสียงและภาพชัดเจนหรือไม่?', en: 'Are the audio and video clear?' },
    defaultOptionSetId: 'yes_no',
  },
  {
    id: 'pq_agree',
    text: 'هل توافقون على هذا المقترح؟',
    i18n: { ar: 'هل توافقون على هذا المقترح؟', th: 'คุณเห็นด้วยกับข้อเสนอนี้หรือไม่?', en: 'Do you agree with this proposal?' },
    defaultOptionSetId: 'agree_disagree',
  },
];

export const DEFAULT_VOTE_EXTRA_GROUPS: VoteExtraGroup[] = [
  {
    id: 'extra_gender',
    name: 'ذكر / أنثى',
    nameI18n: { ar: 'ذكر / أنثى', th: 'ชาย / หญิง', en: 'Male / Female' },
    required: true,
    items: [
      { id: 'ex_male', label: 'ذكر', i18n: { ar: 'ذكر', th: 'ชาย', en: 'Male' }, inputType: 'choice', color: 'sky' },
      { id: 'ex_female', label: 'أنثى', i18n: { ar: 'أنثى', th: 'หญิง', en: 'Female' }, inputType: 'choice', color: 'rose' },
    ],
  },
  {
    id: 'extra_age_group',
    name: 'العمر (صغير / كبير)',
    nameI18n: { ar: 'العمر (صغير / كبير)', th: 'อายุ (เด็ก / ผู้ใหญ่)', en: 'Age (Young / Adult)' },
    required: true,
    items: [
      { id: 'ex_young', label: 'صغير', i18n: { ar: 'صغير', th: 'เด็ก', en: 'Young' }, inputType: 'choice', color: 'amber' },
      { id: 'ex_adult', label: 'كبير', i18n: { ar: 'كبير', th: 'ผู้ใหญ่', en: 'Adult' }, inputType: 'choice', color: 'purple' },
    ],
  },
  {
    id: 'extra_age_number',
    name: 'العمر (إضافة عدد)',
    nameI18n: { ar: 'العمر (إضافة عدد)', th: 'อายุ (กรอกตัวเลข)', en: 'Age (Enter Number)' },
    required: true,
    items: [
      { id: 'ex_age_num', label: 'العمر', i18n: { ar: 'العمر', th: 'อายุ', en: 'Age' }, inputType: 'number', color: 'sky', splitAt: 18 },
    ],
  },
  {
    id: 'extra_gender_age',
    name: 'ذكر / أنثى + العمر (عدد)',
    nameI18n: { ar: 'ذكر / أنثى + العمر (عدد)', th: 'ชาย / หญิง + อายุ (ตัวเลข)', en: 'Male / Female + Age (Number)' },
    required: true,
    items: [
      { id: 'ex_ga_male', label: 'ذكر', i18n: { ar: 'ذكر', th: 'ชาย', en: 'Male' }, inputType: 'choice', color: 'sky' },
      { id: 'ex_ga_female', label: 'أنثى', i18n: { ar: 'أنثى', th: 'หญิง', en: 'Female' }, inputType: 'choice', color: 'rose' },
      { id: 'ex_ga_age', label: 'العمر', i18n: { ar: 'العمر', th: 'อายุ', en: 'Age' }, inputType: 'number', color: 'amber', splitAt: 18 },
    ],
  },
];

export const defaultVotingConfigState: VotingConfigState = {
  activePoll: {
    roundId: 'poll_initial',
    question: DEFAULT_VOTE_PRESET_QUESTIONS[0].text,
    questionI18n: DEFAULT_VOTE_PRESET_QUESTIONS[0].i18n,
    options: DEFAULT_VOTE_PRESET_OPTION_SETS[0].options,
    extraGroups: [],
    primaryChartType: 'horizontal_bar',
    extraChartType: 'horizontal_bar',
    status: 'idle',
    showResultsToVoters: false,
    showOnBigScreen: true,
    showQrOnBigScreen: true,
    allowChangeVote: false,
    startedAt: null,
    closedAt: null,
    exitedAt: null,
  },
  presetQuestions: DEFAULT_VOTE_PRESET_QUESTIONS,
  presetOptionSets: DEFAULT_VOTE_PRESET_OPTION_SETS,
  presetExtraGroups: DEFAULT_VOTE_EXTRA_GROUPS,
  updatedAt: 0,
};

export function getGuestVoterId(): string {
  try {
    const existing = localStorage.getItem('liveVoteGuestToken');
    if (existing && existing.trim().length > 4) return existing.trim();
    const generated = `guest_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem('liveVoteGuestToken', generated);
    return generated;
  } catch {
    return `guest_${Date.now().toString(36)}`;
  }
}

export function getStudentVoterId(username: string, sheetNumber?: string): string {
  const safeName = normalizeArabicText(username || 'student').replace(/[^a-z0-9\u0600-\u06FF]+/gi, '_') || 'student';
  const safeSheet = String(sheetNumber || '').trim().replace(/[^a-z0-9]+/gi, '');
  return safeSheet ? `stu_${safeName}_${safeSheet}` : `stu_${safeName}`;
}

function sanitizeChartType(val: any): VoteChartType {
  if (val === 'numbers' || val === 'horizontal_bar' || val === 'vertical_bar' || val === 'donut') {
    return val;
  }
  return 'horizontal_bar';
}

function sanitizeVoteI18n(raw: any): { ar?: string; th?: string; en?: string } | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: { ar?: string; th?: string; en?: string } = {};
  if (typeof raw.ar === 'string' && raw.ar.trim()) out.ar = raw.ar.trim();
  if (typeof raw.th === 'string' && raw.th.trim()) out.th = raw.th.trim();
  if (typeof raw.en === 'string' && raw.en.trim()) out.en = raw.en.trim();
  return Object.keys(out).length > 0 ? out : undefined;
}

function sanitizeExtraGroups(rawGroups: any): VoteExtraGroup[] {
  if (!Array.isArray(rawGroups)) return [];
  return rawGroups
    .map((g: any, gIdx: number) => {
      const nameI18n = sanitizeVoteI18n(g?.nameI18n);
      const grp: VoteExtraGroup = {
        id: String(g?.id || `extra_grp_${gIdx + 1}`),
        name: String(g?.name || '').trim(),
        required: g?.required !== false,
        items: Array.isArray(g?.items)
          ? g.items
              .map((it: any, iIdx: number): VoteExtraItem => {
                const itI18n = sanitizeVoteI18n(it?.i18n);
                return {
                  id: String(it?.id || `ex_it_${iIdx + 1}`),
                  label: String(it?.label || '').trim(),
                  inputType: it?.inputType === 'number' ? 'number' : 'choice',
                  color: it?.color || 'sky',
                  ...(itI18n ? { i18n: itI18n } : {}),
                  ...(typeof it?.splitAt === 'number' && !isNaN(it.splitAt) ? { splitAt: it.splitAt } : {}),
                };
              })
              .filter((it: VoteExtraItem) => it.label.length > 0)
          : [],
      };
      if (nameI18n) grp.nameI18n = nameI18n;
      if (g?.isCustom !== undefined) grp.isCustom = Boolean(g.isCustom);
      return grp;
    })
    .filter((g: VoteExtraGroup) => g.name.length > 0 && g.items.length > 0);
}

function sanitizeVotingState(data: any): VotingConfigState {
  const rawPoll = data?.activePoll || {};
  const rawOptions: VoteOption[] = Array.isArray(rawPoll.options) && rawPoll.options.length > 0
    ? rawPoll.options.map((o: any, idx: number) => {
        const i18n = sanitizeVoteI18n(o?.i18n);
        return {
          id: String(o.id || `opt_${idx + 1}`),
          label: String(o.label || '').trim(),
          color: o.color || 'emerald',
          ...(i18n ? { i18n } : {}),
        };
      }).filter((o: VoteOption) => o.label.length > 0)
    : DEFAULT_VOTE_PRESET_OPTION_SETS[0].options;

  const presetQuestions: VotePresetQuestion[] = Array.isArray(data?.presetQuestions) && data.presetQuestions.length > 0
    ? data.presetQuestions
    : DEFAULT_VOTE_PRESET_QUESTIONS;

  const presetOptionSets: VotePresetOptionSet[] = Array.isArray(data?.presetOptionSets) && data.presetOptionSets.length > 0
    ? data.presetOptionSets
    : DEFAULT_VOTE_PRESET_OPTION_SETS;

  const presetExtraGroups: VoteExtraGroup[] = Array.isArray(data?.presetExtraGroups)
    ? (data.presetExtraGroups.length > 0 ? sanitizeExtraGroups(data.presetExtraGroups) : [])
    : DEFAULT_VOTE_EXTRA_GROUPS;

  const validStatus =
    rawPoll.status === 'active' ||
    rawPoll.status === 'closed' ||
    rawPoll.status === 'exited'
      ? rawPoll.status
      : 'idle';

  const qI18n = sanitizeVoteI18n(rawPoll.questionI18n);

  return {
    activePoll: {
      roundId: String(rawPoll.roundId || 'poll_initial'),
      question: String(rawPoll.question || DEFAULT_VOTE_PRESET_QUESTIONS[0].text),
      ...(qI18n ? { questionI18n: qI18n } : {}),
      options: rawOptions,
      extraGroups: sanitizeExtraGroups(rawPoll.extraGroups),
      primaryChartType: sanitizeChartType(rawPoll.primaryChartType),
      extraChartType: sanitizeChartType(rawPoll.extraChartType),
      status: validStatus,
      showResultsToVoters: Boolean(rawPoll.showResultsToVoters),
      showOnBigScreen: rawPoll.showOnBigScreen !== false,
      showQrOnBigScreen: rawPoll.showQrOnBigScreen !== false,
      allowChangeVote: Boolean(rawPoll.allowChangeVote),
      startedAt: typeof rawPoll.startedAt === 'number' ? rawPoll.startedAt : null,
      closedAt: typeof rawPoll.closedAt === 'number' ? rawPoll.closedAt : null,
      exitedAt: typeof rawPoll.exitedAt === 'number' ? rawPoll.exitedAt : null,
    },
    presetQuestions,
    presetOptionSets,
    presetExtraGroups,
    updatedAt: typeof data?.updatedAt === 'number' ? data.updatedAt : 0,
  };
}

export function subscribeToVotingConfig(
  onUpdate: (state: VotingConfigState) => void
): () => void {
  return onSnapshot(
    VOTING_DOC_REF,
    (snap) => {
      if (snap.exists()) {
        onUpdate(sanitizeVotingState(snap.data()));
      } else {
        onUpdate({ ...defaultVotingConfigState });
      }
    },
    (err) => {
      console.warn('Voting config snapshot warning:', err);
    }
  );
}

export async function getVotingConfig(): Promise<VotingConfigState> {
  try {
    const snap = await getDoc(VOTING_DOC_REF);
    if (snap.exists()) {
      return sanitizeVotingState(snap.data());
    }
    return { ...defaultVotingConfigState };
  } catch {
    return { ...defaultVotingConfigState };
  }
}

export function subscribeToVotingRoundActivity(
  roundId: string,
  onUpdate: (data: {
    participants: VoteParticipantRecord[];
    votes: VoteSubmissionRecord[];
  }) => void
): () => void {
  if (!roundId) {
    onUpdate({ participants: [], votes: [] });
    return () => {};
  }

  let latestParticipants: VoteParticipantRecord[] = [];
  let latestVotes: VoteSubmissionRecord[] = [];

  const emit = () => {
    onUpdate({
      participants: latestParticipants,
      votes: latestVotes,
    });
  };

  const pQuery = query(VOTING_PARTICIPANTS_COL, where('roundId', '==', roundId));
  const vQuery = query(VOTING_VOTES_COL, where('roundId', '==', roundId));

  const unsubP = onSnapshot(
    pQuery,
    (snap) => {
      latestParticipants = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as any),
      }));
      emit();
    },
    (err) => console.warn('Voting participants listener warning:', err)
  );

  const unsubV = onSnapshot(
    vQuery,
    (snap) => {
      latestVotes = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as any),
      }));
      emit();
    },
    (err) => console.warn('Voting votes listener warning:', err)
  );

  return () => {
    unsubP();
    unsubV();
  };
}

export async function startOrUpdatePoll(params: {
  question: string;
  questionI18n?: { ar?: string; th?: string; en?: string };
  options: VoteOption[];
  extraGroups?: VoteExtraGroup[];
  primaryChartType?: VoteChartType;
  extraChartType?: VoteChartType;
  showResultsToVoters?: boolean;
  showOnBigScreen?: boolean;
  showQrOnBigScreen?: boolean;
  allowChangeVote?: boolean;
  newRound?: boolean;
}): Promise<{ success: boolean; roundId: string }> {
  const existing = await getVotingConfig();
  const nextQuestion = String(params.question || '').trim() || DEFAULT_VOTE_PRESET_QUESTIONS[0].text;
  const cleanOptions: VoteOption[] = (params.options || [])
    .map((o, i) => {
      const i18n = sanitizeVoteI18n(o.i18n);
      return {
        id: o.id || `opt_${i + 1}`,
        label: String(o.label || '').trim(),
        color: o.color || 'emerald',
        ...(i18n ? { i18n } : {}),
      };
    })
    .filter((o) => o.label.length > 0);
  const effectiveOptions = cleanOptions.length > 0 ? cleanOptions : DEFAULT_VOTE_PRESET_OPTION_SETS[0].options;
  const effectiveExtraGroups = params.extraGroups !== undefined
    ? sanitizeExtraGroups(params.extraGroups)
    : sanitizeExtraGroups(existing.activePoll.extraGroups);

  // Detect if question or options or extraGroups changed compared to active poll -> always start fresh round!
  const questionChanged = nextQuestion !== String(existing.activePoll.question || '').trim();
  const optionsSignatureNew = effectiveOptions.map((o) => `${o.id}:${o.label}`).join('|');
  const optionsSignatureOld = (existing.activePoll.options || []).map((o) => `${o.id}:${o.label}`).join('|');
  const optionsChanged = optionsSignatureNew !== optionsSignatureOld;
  const extrasSigNew = effectiveExtraGroups.map((g) => `${g.id}:${g.items.map((i) => i.id).join(',')}`).join('|');
  const extrasSigOld = (existing.activePoll.extraGroups || []).map((g) => `${g.id}:${g.items.map((i) => i.id).join(',')}`).join('|');
  const extrasChanged = extrasSigNew !== extrasSigOld;

  const shouldStartFreshRound =
    Boolean(params.newRound) ||
    existing.activePoll.status !== 'active' ||
    questionChanged ||
    optionsChanged ||
    extrasChanged;

  const roundId = shouldStartFreshRound
    ? `poll_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    : existing.activePoll.roundId;

  const qI18n = sanitizeVoteI18n(params.questionI18n) || (questionChanged ? undefined : sanitizeVoteI18n(existing.activePoll.questionI18n));

  const nextPoll: ActivePollState = {
    roundId,
    question: nextQuestion,
    ...(qI18n ? { questionI18n: qI18n } : {}),
    options: effectiveOptions,
    extraGroups: effectiveExtraGroups,
    primaryChartType: params.primaryChartType || existing.activePoll.primaryChartType || 'horizontal_bar',
    extraChartType: params.extraChartType || existing.activePoll.extraChartType || 'horizontal_bar',
    status: 'active',
    showResultsToVoters:
      params.showResultsToVoters !== undefined
        ? params.showResultsToVoters
        : existing.activePoll.showResultsToVoters,
    showOnBigScreen:
      params.showOnBigScreen !== undefined
        ? params.showOnBigScreen
        : existing.activePoll.showOnBigScreen,
    showQrOnBigScreen:
      params.showQrOnBigScreen !== undefined
        ? params.showQrOnBigScreen
        : existing.activePoll.showQrOnBigScreen !== false,
    allowChangeVote:
      params.allowChangeVote !== undefined
        ? params.allowChangeVote
        : existing.activePoll.allowChangeVote,
    startedAt: shouldStartFreshRound ? Date.now() : (existing.activePoll.startedAt || Date.now()),
    closedAt: null,
    exitedAt: null,
  };

  await setDoc(VOTING_DOC_REF, {
    ...existing,
    activePoll: nextPoll,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);

  return { success: true, roundId };
}

export async function closeActivePoll(): Promise<{ success: boolean }> {
  const existing = await getVotingConfig();
  await setDoc(VOTING_DOC_REF, {
    ...existing,
    activePoll: {
      ...existing.activePoll,
      status: 'closed',
      closedAt: Date.now(),
    },
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);
  return { success: true };
}

export async function resetPollRound(keepIdle: boolean = false): Promise<{ success: boolean; roundId: string }> {
  const existing = await getVotingConfig();
  const nextRoundId = `poll_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(VOTING_DOC_REF, {
    ...existing,
    activePoll: {
      ...existing.activePoll,
      roundId: nextRoundId,
      status: keepIdle ? 'idle' : 'active',
      startedAt: keepIdle ? null : Date.now(),
      closedAt: null,
      exitedAt: null,
    },
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  return { success: true, roundId: nextRoundId };
}

export async function exitAndResetVotingSession(): Promise<{ success: boolean; roundId: string }> {
  const existing = await getVotingConfig();
  const nextRoundId = `poll_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  await setDoc(VOTING_DOC_REF, {
    ...existing,
    activePoll: {
      ...existing.activePoll,
      roundId: nextRoundId,
      status: 'exited',
      closedAt: now,
      exitedAt: now,
    },
    updatedAt: now,
    serverUpdatedAt: serverTimestamp(),
  });
  return { success: true, roundId: nextRoundId };
}

export async function updateVotingSettings(
  partial: Partial<
    Pick<
      ActivePollState,
      | 'showResultsToVoters'
      | 'showOnBigScreen'
      | 'showQrOnBigScreen'
      | 'allowChangeVote'
      | 'question'
      | 'options'
      | 'extraGroups'
      | 'primaryChartType'
      | 'extraChartType'
    >
  >
): Promise<{ success: boolean }> {
  const existing = await getVotingConfig();
  await setDoc(VOTING_DOC_REF, {
    ...existing,
    activePoll: {
      ...existing.activePoll,
      ...partial,
    },
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  return { success: true };
}

export async function saveVotingPresets(
  presetQuestions: VotePresetQuestion[],
  presetOptionSets: VotePresetOptionSet[],
  presetExtraGroups?: VoteExtraGroup[]
): Promise<{ success: boolean }> {
  const existing = await getVotingConfig();
  await setDoc(VOTING_DOC_REF, {
    ...existing,
    presetQuestions,
    presetOptionSets,
    presetExtraGroups:
      presetExtraGroups !== undefined
        ? sanitizeExtraGroups(presetExtraGroups)
        : (existing.presetExtraGroups || DEFAULT_VOTE_EXTRA_GROUPS),
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  return { success: true };
}

export async function registerVoteParticipant(
  roundId: string,
  voter: {
    voterId: string;
    voterType: 'student' | 'guest';
    name?: string;
    sheetNumber?: string;
  }
): Promise<void> {
  if (!roundId || !voter.voterId) return;
  const docId = `${roundId}_${voter.voterId}`.replace(/[^a-zA-Z0-9_\u0600-\u06FF-]/g, '_');
  const now = Date.now();
  try {
    const ref = doc(db, 'live_sessions', 'voting', 'participants', docId);
    await setDoc(
      ref,
      {
        roundId,
        voterId: voter.voterId,
        voterType: voter.voterType,
        name: voter.name || '',
        sheetNumber: voter.sheetNumber || '',
        joinedAt: now,
        lastSeen: now,
      },
      { merge: true }
    );
  } catch (err) {
    console.warn('registerVoteParticipant warning:', err);
  }
}

export async function submitVoteChoice(
  roundId: string,
  voter: {
    voterId: string;
    voterType: 'student' | 'guest';
    name?: string;
    sheetNumber?: string;
  },
  option: VoteOption,
  allowChangeVote: boolean = false,
  extraPayload?: {
    extraChoices?: Record<string, { itemId: string; label: string }>;
    extraNumbers?: Record<string, number>;
    extraCompleted?: boolean;
  }
): Promise<{ success: boolean; alreadyVoted?: boolean }> {
  if (!roundId || !voter.voterId || !option?.id) {
    return { success: false };
  }
  const docId = `${roundId}_${voter.voterId}`.replace(/[^a-zA-Z0-9_\u0600-\u06FF-]/g, '_');
  const voteRef = doc(db, 'live_sessions', 'voting', 'votes', docId);
  const partRef = doc(db, 'live_sessions', 'voting', 'participants', docId);
  const now = Date.now();

  if (!allowChangeVote) {
    const existingSnap = await getDoc(voteRef);
    if (existingSnap.exists()) {
      return { success: false, alreadyVoted: true };
    }
  }

  await Promise.all([
    setDoc(
      partRef,
      {
        roundId,
        voterId: voter.voterId,
        voterType: voter.voterType,
        name: voter.name || '',
        sheetNumber: voter.sheetNumber || '',
        joinedAt: now,
        lastSeen: now,
      },
      { merge: true }
    ),
    setDoc(
      voteRef,
      {
        roundId,
        voterId: voter.voterId,
        voterType: voter.voterType,
        name: voter.name || '',
        sheetNumber: voter.sheetNumber || '',
        optionId: option.id,
        optionLabel: option.label,
        extraChoices: extraPayload?.extraChoices || {},
        extraNumbers: extraPayload?.extraNumbers || {},
        extraCompleted: extraPayload?.extraCompleted !== undefined ? extraPayload.extraCompleted : true,
        votedAt: now,
      },
      { merge: true }
    ),
  ]);

  return { success: true };
}

export async function submitVoteExtraDetails(
  roundId: string,
  voter: {
    voterId: string;
    voterType: 'student' | 'guest';
    name?: string;
    sheetNumber?: string;
  },
  extraPayload: {
    extraChoices: Record<string, { itemId: string; label: string }>;
    extraNumbers: Record<string, number>;
    extraCompleted: boolean;
  }
): Promise<{ success: boolean }> {
  if (!roundId || !voter.voterId) return { success: false };
  const docId = `${roundId}_${voter.voterId}`.replace(/[^a-zA-Z0-9_\u0600-\u06FF-]/g, '_');
  const voteRef = doc(db, 'live_sessions', 'voting', 'votes', docId);

  await setDoc(
    voteRef,
    {
      extraChoices: extraPayload.extraChoices || {},
      extraNumbers: extraPayload.extraNumbers || {},
      extraCompleted: extraPayload.extraCompleted,
    },
    { merge: true }
  );

  return { success: true };
}

// ==========================================
// --- LIVE SPOKE-2 EXERCISE ENGINE (isolated doc: live_sessions/live_exercise) ---
// ==========================================

export const SPOKE2_DEFAULT_FIREBASE_WEBHOOK =
  'https://script.google.com/macros/s/AKfycbwQ15Ic3QPpITK1GlWOMYY8PQBBhmWxuYuFa5nbHIPqS3A9_z9p9r-4Nd0VfWn6yKpO3g/exec';

const sanitizeVisibilityMode = (
  raw: any,
  fallbackShow = true
): ExerciseResultVisibilityMode => {
  if (
    raw === 'immediate' ||
    raw === 'hidden_until_reveal' ||
    raw === 'score_only_until_reveal' ||
    raw === 'always_hidden'
  ) {
    return raw;
  }
  return fallbackShow === false ? 'always_hidden' : 'score_only_until_reveal';
};

export const defaultLiveExerciseConfigState: LiveExerciseConfigState = {
  spokeWebhookUrl: SPOKE2_DEFAULT_FIREBASE_WEBHOOK,
  rosterSource: 'spoke_registrants',
  visibilityModeByType: {
    matching: 'score_only_until_reveal',
    pronunciation: 'score_only_until_reveal',
    writing: 'score_only_until_reveal',
    dictation: 'score_only_until_reveal',
  },
  activeExercise: {
    roundId: 'ex_initial',
    exerciseType: 'matching',
    status: 'idle',
    programId: '',
    programName: '',
    classroomId: '',
    classroomName: '',
    subjectName: '',
    exerciseNumber: 1,
    questionText: '',
    pairs: [],
    pronunciationItem: null,
    writingLesson: null,
    dictationExercise: null,
    dictationStrictness: 'flexible',
    lockOnMistake: false,
    showMistakeFeedback: true,
    allowSmartReassign: true,
    showResultsToStudents: false,
    resultVisibilityMode: 'score_only_until_reveal',
    resultsRevealed: false,
    resultsRevealedAt: null,
    captureSnapshot: true,
    syncToSpoke2: false,
    startedAt: null,
    closedAt: null,
    exitedAt: null,
  },
  updatedAt: 0,
};

function sanitizePronunciationItem(raw: any): SpokePronunciationItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const word = String(raw.word || '').trim();
  if (!word) return null;
  return {
    id: String(raw.id || 'pron_1'),
    lessonSubject: String(raw.lessonSubject || ''),
    category: String(raw.category || 'الكلمة'),
    audioUrl: String(raw.audioUrl || ''),
    autoReadText: String(raw.autoReadText || ''),
    word,
    meaning: String(raw.meaning || ''),
    makhrajTip: String(raw.makhrajTip || ''),
    repeatCount: Math.max(1, Number(raw.repeatCount || 1)),
    difficultyLevel: String(raw.difficultyLevel || 'medium'),
    recordingDuration: Math.max(2, Number(raw.recordingDuration || 5)),
    allowRetry: raw.allowRetry !== false,
    maxRetries: Math.max(0, Number(raw.maxRetries ?? 2)),
  };
}

function sanitizeWritingLesson(raw: any): SpokeWritingLesson | null {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim();
  if (!title) return null;
  const cleanSteps: SpokeWritingStep[] = Array.isArray(raw.stepsData)
    ? raw.stepsData
        .map((st: any, idx: number): SpokeWritingStep | null => {
          if (!st || typeof st !== 'object') return null;
          const startX = Number(st.startX);
          const startY = Number(st.startY);
          const endX = Number(st.endX);
          const endY = Number(st.endY);
          if ([startX, startY, endX, endY].some((n) => !Number.isFinite(n))) {
            return null;
          }
          return {
            id: String(st.id || `step_${idx + 1}`),
            stepNumber: Math.max(1, Number(st.stepNumber || idx + 1)),
            title: String(st.title || `الخطوة ${idx + 1}`),
            startX: Math.max(0, Math.min(1, startX)),
            startY: Math.max(0, Math.min(1, startY)),
            endX: Math.max(0, Math.min(1, endX)),
            endY: Math.max(0, Math.min(1, endY)),
            audioHint: st.audioHint ? String(st.audioHint).trim() : '',
          };
        })
        .filter((x: SpokeWritingStep | null): x is SpokeWritingStep => Boolean(x))
    : [];

  return {
    id: String(raw.id || 'write_1'),
    topic: String(raw.topic || ''),
    category: String(raw.category || 'حروف'),
    imageUrl: String(raw.imageUrl || ''),
    title,
    arabicAudioText: String(raw.arabicAudioText || ''),
    repeatCount: Math.max(1, Number(raw.repeatCount || 1)),
    difficulty: String(raw.difficulty || 'سهل|إعادة:3'),
    allowRetry: raw.allowRetry !== false,
    maxRetries: Math.max(0, Number(raw.maxRetries ?? 3)),
    stepsData: cleanSteps,
    slotIndex: Math.max(1, Number(raw.slotIndex || 1)),
    ...(typeof raw.colStart === 'number' ? { colStart: raw.colStart } : {}),
  };
}

function sanitizeDictationExercise(raw: any): SpokeDictationExercise | null {
  if (!raw || typeof raw !== 'object') return null;
  const correctAnswer = String(raw.correctAnswer || '').trim();
  if (!correctAnswer) return null;
  return {
    id: String(raw.id || 'dict_1'),
    exerciseNumber: Number(raw.exerciseNumber || 1),
    subjectName: String(raw.subjectName || ''),
    questionText: String(raw.questionText || ''),
    scrambledPool: String(raw.scrambledPool || ''),
    correctAnswer,
    settingsString: String(raw.settingsString || ''),
    durationSeconds: typeof raw.durationSeconds === 'number' ? raw.durationSeconds : 5,
    allowRetry: raw.allowRetry !== false,
    maxRetries: Math.max(0, Number(raw.maxRetries ?? 3)),
  };
}

function sanitizeLiveExerciseState(data: any): LiveExerciseConfigState {
  const rawEx = data?.activeExercise || {};
  const validStatus =
    rawEx.status === 'active' ||
    rawEx.status === 'closed' ||
    rawEx.status === 'exited'
      ? rawEx.status
      : 'idle';

  const exerciseType: LiveExerciseType =
    rawEx.exerciseType === 'pronunciation'
      ? 'pronunciation'
      : rawEx.exerciseType === 'writing'
      ? 'writing'
      : rawEx.exerciseType === 'dictation'
      ? 'dictation'
      : 'matching';

  const cleanPairs: SpokeMatchingPair[] = Array.isArray(rawEx.pairs)
    ? rawEx.pairs.map((p: any, idx: number) => ({
        id: String(p?.id || `pair_${idx + 1}`),
        rightText: String(p?.rightText || ''),
        leftText: String(p?.leftText || ''),
      })).filter((p: SpokeMatchingPair) => p.rightText.trim() !== '' || p.leftText.trim() !== '')
    : [];

  const rawByType = data?.visibilityModeByType || {};
  const visibilityModeByType: Partial<Record<LiveExerciseType, ExerciseResultVisibilityMode>> = {
    matching: sanitizeVisibilityMode(rawByType.matching, true),
    pronunciation: sanitizeVisibilityMode(rawByType.pronunciation, true),
    writing: sanitizeVisibilityMode(rawByType.writing, true),
    dictation: sanitizeVisibilityMode(rawByType.dictation, true),
  };

  const resolvedMode = sanitizeVisibilityMode(
    rawEx.resultVisibilityMode ?? visibilityModeByType[exerciseType],
    rawEx.showResultsToStudents !== false
  );
  const resultsRevealed =
    resolvedMode === 'immediate'
      ? true
      : resolvedMode === 'always_hidden'
      ? false
      : Boolean(rawEx.resultsRevealed || validStatus === 'closed');

  return {
    spokeWebhookUrl:
      typeof data?.spokeWebhookUrl === 'string' && data.spokeWebhookUrl.trim().startsWith('http')
        ? data.spokeWebhookUrl.trim()
        : SPOKE2_DEFAULT_FIREBASE_WEBHOOK,
    rosterSource: data?.rosterSource === 'settings' ? 'settings' : 'spoke_registrants',
    visibilityModeByType,
    activeExercise: {
      roundId: String(rawEx.roundId || 'ex_initial'),
      exerciseType,
      status: validStatus,
      programId: String(rawEx.programId || ''),
      programName: String(rawEx.programName || ''),
      classroomId: String(rawEx.classroomId || ''),
      classroomName: String(rawEx.classroomName || ''),
      subjectName: String(rawEx.subjectName || ''),
      exerciseNumber: Number(rawEx.exerciseNumber || 1),
      questionText: String(rawEx.questionText || ''),
      pairs: cleanPairs,
      pronunciationItem: sanitizePronunciationItem(rawEx.pronunciationItem),
      writingLesson: sanitizeWritingLesson(rawEx.writingLesson),
      dictationExercise: sanitizeDictationExercise(rawEx.dictationExercise),
      dictationStrictness: rawEx.dictationStrictness === 'strict' ? 'strict' : 'flexible',
      lockOnMistake: Boolean(rawEx.lockOnMistake),
      showMistakeFeedback: rawEx.showMistakeFeedback !== false,
      allowSmartReassign: rawEx.allowSmartReassign !== false,
      showResultsToStudents:
        resolvedMode === 'immediate' ||
        (resultsRevealed && resolvedMode !== 'always_hidden'),
      resultVisibilityMode: resolvedMode,
      resultsRevealed,
      resultsRevealedAt:
        typeof rawEx.resultsRevealedAt === 'number' ? rawEx.resultsRevealedAt : null,
      captureSnapshot: rawEx.captureSnapshot !== false,
      syncToSpoke2: Boolean(rawEx.syncToSpoke2),
      startedAt: typeof rawEx.startedAt === 'number' ? rawEx.startedAt : null,
      closedAt: typeof rawEx.closedAt === 'number' ? rawEx.closedAt : null,
      exitedAt: typeof rawEx.exitedAt === 'number' ? rawEx.exitedAt : null,
    },
    updatedAt: typeof data?.updatedAt === 'number' ? data.updatedAt : 0,
  };
}

export function subscribeToLiveExerciseConfig(
  onUpdate: (state: LiveExerciseConfigState) => void
): () => void {
  return onSnapshot(
    LIVE_EXERCISE_DOC_REF,
    (snap) => {
      if (snap.exists()) {
        onUpdate(sanitizeLiveExerciseState(snap.data()));
      } else {
        onUpdate({ ...defaultLiveExerciseConfigState });
      }
    },
    (err) => {
      console.warn('Live exercise config snapshot warning:', err);
    }
  );
}

export async function getLiveExerciseConfig(): Promise<LiveExerciseConfigState> {
  try {
    const snap = await getDoc(LIVE_EXERCISE_DOC_REF);
    if (snap.exists()) {
      return sanitizeLiveExerciseState(snap.data());
    }
    return { ...defaultLiveExerciseConfigState };
  } catch {
    return { ...defaultLiveExerciseConfigState };
  }
}

export function subscribeToLiveExerciseSubmissions(
  roundId: string,
  onUpdate: (submissions: LiveExerciseSubmissionRecord[]) => void
): () => void {
  if (!roundId) {
    onUpdate([]);
    return () => {};
  }
  const q = query(LIVE_EXERCISE_SUBMISSIONS_COL, where('roundId', '==', roundId));
  return onSnapshot(
    q,
    (snap) => {
      const list: LiveExerciseSubmissionRecord[] = snap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as any),
        }))
        .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
      onUpdate(list);
    },
    (err) => {
      console.warn('Live exercise submissions listener warning:', err);
    }
  );
}

export async function updateLiveExerciseWebhookUrl(
  spokeWebhookUrl: string
): Promise<{ success: boolean }> {
  const existing = await getLiveExerciseConfig();
  const cleanUrl = String(spokeWebhookUrl || '').trim() || SPOKE2_DEFAULT_FIREBASE_WEBHOOK;
  await setDoc(LIVE_EXERCISE_DOC_REF, {
    ...existing,
    spokeWebhookUrl: cleanUrl,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  return { success: true };
}

export async function updateLiveExerciseRosterSource(
  rosterSource: 'spoke_registrants' | 'settings'
): Promise<{ success: boolean }> {
  const existing = await getLiveExerciseConfig();
  await setDoc(LIVE_EXERCISE_DOC_REF, {
    ...existing,
    rosterSource,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  return { success: true };
}

export async function updateLiveExerciseOptions(
  partial: Partial<
    Pick<
      LiveExerciseActiveState,
      | 'showResultsToStudents'
      | 'resultVisibilityMode'
      | 'resultsRevealed'
      | 'resultsRevealedAt'
      | 'captureSnapshot'
      | 'syncToSpoke2'
      | 'lockOnMistake'
      | 'showMistakeFeedback'
      | 'allowSmartReassign'
    >
  >
): Promise<{ success: boolean }> {
  const existing = await getLiveExerciseConfig();
  await setDoc(LIVE_EXERCISE_DOC_REF, {
    ...existing,
    activeExercise: {
      ...existing.activeExercise,
      ...partial,
    },
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  return { success: true };
}

export async function updateLiveExerciseVisibilityByType(
  exerciseType: LiveExerciseType,
  mode: ExerciseResultVisibilityMode
): Promise<{ success: boolean }> {
  const existing = await getLiveExerciseConfig();
  const nextByType = {
    ...(existing.visibilityModeByType || {}),
    [exerciseType]: mode,
  };

  let nextActive = { ...existing.activeExercise };
  if (existing.activeExercise.exerciseType === exerciseType) {
    const revealed =
      mode === 'immediate'
        ? true
        : mode === 'always_hidden'
        ? false
        : existing.activeExercise.status === 'closed';
    nextActive = {
      ...nextActive,
      resultVisibilityMode: mode,
      resultsRevealed: revealed,
      resultsRevealedAt: revealed ? Date.now() : null,
      showResultsToStudents: mode === 'immediate' || (revealed && mode !== 'always_hidden'),
    };
  }

  await setDoc(LIVE_EXERCISE_DOC_REF, {
    ...existing,
    visibilityModeByType: nextByType,
    activeExercise: nextActive,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);
  return { success: true };
}

export async function revealLiveExerciseResults(): Promise<{ success: boolean }> {
  const existing = await getLiveExerciseConfig();
  const mode = sanitizeVisibilityMode(
    existing.activeExercise.resultVisibilityMode,
    existing.activeExercise.showResultsToStudents
  );
  if (mode === 'always_hidden') {
    return { success: false };
  }
  const now = Date.now();
  await setDoc(LIVE_EXERCISE_DOC_REF, {
    ...existing,
    activeExercise: {
      ...existing.activeExercise,
      resultsRevealed: true,
      resultsRevealedAt: now,
      showResultsToStudents: true,
    },
    updatedAt: now,
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);
  return { success: true };
}

export async function startLiveMatchingExercise(params: {
  spokeWebhookUrl?: string;
  programId?: string;
  programName?: string;
  classroomId?: string;
  classroomName?: string;
  subjectName: string;
  exerciseNumber: number;
  questionText: string;
  pairs: SpokeMatchingPair[];
  lockOnMistake?: boolean;
  showMistakeFeedback?: boolean;
  allowSmartReassign?: boolean;
  showResultsToStudents?: boolean;
  resultVisibilityMode?: ExerciseResultVisibilityMode;
  captureSnapshot?: boolean;
  syncToSpoke2?: boolean;
}): Promise<{ success: boolean; roundId: string }> {
  const existing = await getLiveExerciseConfig();
  const roundId = `ex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanPairs: SpokeMatchingPair[] = (params.pairs || []).map((p, idx) => ({
    id: String(p.id || `pair_${idx + 1}`),
    rightText: String(p.rightText || ''),
    leftText: String(p.leftText || ''),
  }));
  const visMode = sanitizeVisibilityMode(
    params.resultVisibilityMode ?? existing.visibilityModeByType?.matching,
    params.showResultsToStudents ?? existing.activeExercise.showResultsToStudents
  );
  const revealed = visMode === 'immediate';

  const nextExercise: LiveExerciseActiveState = {
    roundId,
    exerciseType: 'matching',
    status: 'active',
    programId: String(params.programId || ''),
    programName: String(params.programName || ''),
    classroomId: String(params.classroomId || ''),
    classroomName: String(params.classroomName || ''),
    subjectName: String(params.subjectName || ''),
    exerciseNumber: Number(params.exerciseNumber || 1),
    questionText: String(params.questionText || ''),
    pairs: cleanPairs,
    pronunciationItem: null,
    writingLesson: null,
    dictationExercise: null,
    lockOnMistake: Boolean(params.lockOnMistake),
    showMistakeFeedback: params.showMistakeFeedback !== false,
    allowSmartReassign: params.allowSmartReassign !== false,
    showResultsToStudents: revealed,
    resultVisibilityMode: visMode,
    resultsRevealed: revealed,
    resultsRevealedAt: null,
    captureSnapshot:
      params.captureSnapshot !== undefined
        ? params.captureSnapshot
        : existing.activeExercise.captureSnapshot,
    syncToSpoke2:
      params.syncToSpoke2 !== undefined
        ? params.syncToSpoke2
        : existing.activeExercise.syncToSpoke2,
    startedAt: Date.now(),
    closedAt: null,
    exitedAt: null,
  };

  await setDoc(LIVE_EXERCISE_DOC_REF, {
    spokeWebhookUrl: params.spokeWebhookUrl?.trim() || existing.spokeWebhookUrl,
    rosterSource: existing.rosterSource || 'spoke_registrants',
    visibilityModeByType: existing.visibilityModeByType || defaultLiveExerciseConfigState.visibilityModeByType,
    activeExercise: nextExercise,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);

  return { success: true, roundId };
}

export async function startLivePronunciationExercise(params: {
  spokeWebhookUrl?: string;
  programId?: string;
  programName?: string;
  classroomId?: string;
  classroomName?: string;
  subjectName: string;
  itemNumber: number;
  item: SpokePronunciationItem;
  showResultsToStudents?: boolean;
  resultVisibilityMode?: ExerciseResultVisibilityMode;
  syncToSpoke2?: boolean;
}): Promise<{ success: boolean; roundId: string }> {
  const existing = await getLiveExerciseConfig();
  const roundId = `pron_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanItem = sanitizePronunciationItem(params.item);
  const visMode = sanitizeVisibilityMode(
    params.resultVisibilityMode ?? existing.visibilityModeByType?.pronunciation,
    params.showResultsToStudents ?? existing.activeExercise.showResultsToStudents
  );
  const revealed = visMode === 'immediate';

  const nextExercise: LiveExerciseActiveState = {
    roundId,
    exerciseType: 'pronunciation',
    status: 'active',
    programId: String(params.programId || ''),
    programName: String(params.programName || ''),
    classroomId: String(params.classroomId || ''),
    classroomName: String(params.classroomName || ''),
    subjectName: String(params.subjectName || cleanItem?.lessonSubject || ''),
    exerciseNumber: Number(params.itemNumber || 1),
    questionText: String(cleanItem?.autoReadText || cleanItem?.word || ''),
    pairs: [],
    pronunciationItem: cleanItem,
    writingLesson: null,
    dictationExercise: null,
    lockOnMistake: false,
    showMistakeFeedback: true,
    allowSmartReassign: true,
    showResultsToStudents: revealed,
    resultVisibilityMode: visMode,
    resultsRevealed: revealed,
    resultsRevealedAt: null,
    captureSnapshot: existing.activeExercise.captureSnapshot,
    syncToSpoke2:
      params.syncToSpoke2 !== undefined
        ? params.syncToSpoke2
        : existing.activeExercise.syncToSpoke2,
    startedAt: Date.now(),
    closedAt: null,
    exitedAt: null,
  };

  await setDoc(LIVE_EXERCISE_DOC_REF, {
    spokeWebhookUrl: params.spokeWebhookUrl?.trim() || existing.spokeWebhookUrl,
    rosterSource: existing.rosterSource || 'spoke_registrants',
    visibilityModeByType: existing.visibilityModeByType || defaultLiveExerciseConfigState.visibilityModeByType,
    activeExercise: nextExercise,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);

  return { success: true, roundId };
}

export async function startLiveWritingExercise(params: {
  spokeWebhookUrl?: string;
  programId?: string;
  programName?: string;
  classroomId?: string;
  classroomName?: string;
  subjectName: string;
  lessonNumber: number;
  lesson: SpokeWritingLesson;
  showResultsToStudents?: boolean;
  resultVisibilityMode?: ExerciseResultVisibilityMode;
  syncToSpoke2?: boolean;
}): Promise<{ success: boolean; roundId: string }> {
  const existing = await getLiveExerciseConfig();
  const roundId = `write_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanLesson = sanitizeWritingLesson(params.lesson);
  const visMode = sanitizeVisibilityMode(
    params.resultVisibilityMode ?? existing.visibilityModeByType?.writing,
    params.showResultsToStudents ?? existing.activeExercise.showResultsToStudents
  );
  const revealed = visMode === 'immediate';

  const nextExercise: LiveExerciseActiveState = {
    roundId,
    exerciseType: 'writing',
    status: 'active',
    programId: String(params.programId || ''),
    programName: String(params.programName || ''),
    classroomId: String(params.classroomId || ''),
    classroomName: String(params.classroomName || ''),
    subjectName: String(params.subjectName || cleanLesson?.topic || ''),
    exerciseNumber: Number(cleanLesson?.slotIndex || params.lessonNumber || 1),
    questionText: String(cleanLesson?.arabicAudioText || cleanLesson?.title || ''),
    pairs: [],
    pronunciationItem: null,
    writingLesson: cleanLesson,
    dictationExercise: null,
    lockOnMistake: false,
    showMistakeFeedback: true,
    allowSmartReassign: true,
    showResultsToStudents: revealed,
    resultVisibilityMode: visMode,
    resultsRevealed: revealed,
    resultsRevealedAt: null,
    captureSnapshot: true,
    syncToSpoke2:
      params.syncToSpoke2 !== undefined
        ? params.syncToSpoke2
        : existing.activeExercise.syncToSpoke2,
    startedAt: Date.now(),
    closedAt: null,
    exitedAt: null,
  };

  await setDoc(LIVE_EXERCISE_DOC_REF, {
    spokeWebhookUrl: params.spokeWebhookUrl?.trim() || existing.spokeWebhookUrl,
    rosterSource: existing.rosterSource || 'spoke_registrants',
    visibilityModeByType: existing.visibilityModeByType || defaultLiveExerciseConfigState.visibilityModeByType,
    activeExercise: nextExercise,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);

  return { success: true, roundId };
}

export async function startLiveDictationExercise(params: {
  spokeWebhookUrl?: string;
  programId?: string;
  programName?: string;
  classroomId?: string;
  classroomName?: string;
  subjectName: string;
  exerciseNumber: number;
  exercise: SpokeDictationExercise;
  strictness?: 'flexible' | 'strict';
  showResultsToStudents?: boolean;
  resultVisibilityMode?: ExerciseResultVisibilityMode;
  syncToSpoke2?: boolean;
}): Promise<{ success: boolean; roundId: string }> {
  const existing = await getLiveExerciseConfig();
  const roundId = `dict_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const cleanEx = sanitizeDictationExercise(params.exercise);
  const visMode = sanitizeVisibilityMode(
    params.resultVisibilityMode ?? existing.visibilityModeByType?.dictation,
    params.showResultsToStudents ?? existing.activeExercise.showResultsToStudents
  );
  const revealed = visMode === 'immediate';

  const nextExercise: LiveExerciseActiveState = {
    roundId,
    exerciseType: 'dictation',
    status: 'active',
    programId: String(params.programId || ''),
    programName: String(params.programName || ''),
    classroomId: String(params.classroomId || ''),
    classroomName: String(params.classroomName || ''),
    subjectName: String(params.subjectName || cleanEx?.subjectName || ''),
    exerciseNumber: Number(cleanEx?.exerciseNumber || params.exerciseNumber || 1),
    questionText: String(cleanEx?.questionText || ''),
    pairs: [],
    pronunciationItem: null,
    writingLesson: null,
    dictationExercise: cleanEx,
    dictationStrictness: params.strictness === 'strict' ? 'strict' : 'flexible',
    lockOnMistake: false,
    showMistakeFeedback: true,
    allowSmartReassign: true,
    showResultsToStudents: revealed,
    resultVisibilityMode: visMode,
    resultsRevealed: revealed,
    resultsRevealedAt: null,
    captureSnapshot: false,
    syncToSpoke2:
      params.syncToSpoke2 !== undefined
        ? params.syncToSpoke2
        : existing.activeExercise.syncToSpoke2,
    startedAt: Date.now(),
    closedAt: null,
    exitedAt: null,
  };

  await setDoc(LIVE_EXERCISE_DOC_REF, {
    spokeWebhookUrl: params.spokeWebhookUrl?.trim() || existing.spokeWebhookUrl,
    rosterSource: existing.rosterSource || 'spoke_registrants',
    visibilityModeByType: existing.visibilityModeByType || defaultLiveExerciseConfigState.visibilityModeByType,
    activeExercise: nextExercise,
    updatedAt: Date.now(),
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);

  return { success: true, roundId };
}

export async function closeLiveMatchingExercise(): Promise<{ success: boolean }> {
  const existing = await getLiveExerciseConfig();
  const mode = sanitizeVisibilityMode(
    existing.activeExercise.resultVisibilityMode,
    existing.activeExercise.showResultsToStudents
  );
  const autoRevealOnClose =
    mode === 'immediate' ||
    mode === 'hidden_until_reveal' ||
    mode === 'score_only_until_reveal';
  const now = Date.now();
  await setDoc(LIVE_EXERCISE_DOC_REF, {
    ...existing,
    activeExercise: {
      ...existing.activeExercise,
      status: 'closed',
      closedAt: now,
      resultsRevealed: autoRevealOnClose,
      resultsRevealedAt: autoRevealOnClose
        ? existing.activeExercise.resultsRevealedAt || now
        : null,
      showResultsToStudents: autoRevealOnClose,
    },
    updatedAt: now,
    serverUpdatedAt: serverTimestamp(),
  });
  void touchAdminActivity(true);
  return { success: true };
}

export async function exitAndResetLiveExercise(): Promise<{ success: boolean; roundId: string }> {
  const existing = await getLiveExerciseConfig();
  const nextRoundId = `ex_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  await setDoc(LIVE_EXERCISE_DOC_REF, {
    ...existing,
    activeExercise: {
      ...existing.activeExercise,
      roundId: nextRoundId,
      status: 'exited',
      closedAt: now,
      exitedAt: now,
    },
    updatedAt: now,
    serverUpdatedAt: serverTimestamp(),
  });
  return { success: true, roundId: nextRoundId };
}

export async function submitLiveMatchingStudentResult(payload: {
  roundId: string;
  exerciseType?: LiveExerciseType;
  studentName: string;
  sheetNumber?: string;
  subjectName: string;
  exerciseNumber: number;
  exerciseTitle?: string;
  totalPairs: number;
  correctCount: number;
  wrongCount: number;
  percentage: number;
  formulaString: string;
  targetWord?: string;
  detectedWord?: string;
  typedAnswer?: string;
  grade?: string;
  feedback?: string;
  makhrajAdvice?: string;
  strokeAdvice?: string;
  studentLang?: 'ar' | 'th' | 'en';
  gradeLocalized?: string;
  feedbackLocalized?: string;
  makhrajAdviceLocalized?: string;
  strokeAdviceLocalized?: string;
  repetitionsDetected?: number;
  requiredRepetitions?: number;
  stepScore?: number;
  templateScore?: number;
  aiScore?: number;
  engineUsed?: string;
  snapshotUrl?: string;
  snapshotPreview?: string;
  spokeSynced?: boolean;
  submittedAt?: number;
  sessionId?: string;
  programId?: string;
  programName?: string;
  classroomId?: string;
  classroomName?: string;
}): Promise<{ success: boolean }> {
  if (!payload.roundId || !payload.studentName) return { success: false };
  const cleanName = String(payload.studentName || '').trim();
  const cleanSheet = String(payload.sheetNumber || '').trim();
  const studentKey = cleanSheet
    ? `${normalizeArabicText(cleanName)}_${cleanSheet}`
    : normalizeArabicText(cleanName);
  const docId = `${payload.roundId}_${studentKey}`.replace(/[^a-zA-Z0-9_\u0600-\u06FF-]/g, '_');
  const docRef = doc(db, 'live_sessions', 'live_exercise', 'submissions', docId);
  const exType: LiveExerciseType =
    payload.exerciseType === 'pronunciation'
      ? 'pronunciation'
      : payload.exerciseType === 'writing'
      ? 'writing'
      : payload.exerciseType === 'dictation'
      ? 'dictation'
      : 'matching';
  const now = Date.now();

  const recordToSave: Record<string, any> = {
    roundId: payload.roundId,
    exerciseType: exType,
    studentKey,
    studentName: cleanName,
    sheetNumber: cleanSheet,
    subjectName: String(payload.subjectName || ''),
    exerciseNumber: Number(payload.exerciseNumber || 1),
    totalPairs: Number(payload.totalPairs || 0),
    correctCount: Number(payload.correctCount || 0),
    wrongCount: Number(payload.wrongCount || 0),
    percentage: Number(payload.percentage || 0),
    formulaString: String(payload.formulaString || ''),
    spokeSynced: Boolean(payload.spokeSynced),
    submittedAt: now,
  };

  if (payload.targetWord) recordToSave.targetWord = String(payload.targetWord);
  if (payload.detectedWord !== undefined) recordToSave.detectedWord = String(payload.detectedWord || '');
  if (payload.typedAnswer !== undefined) recordToSave.typedAnswer = String(payload.typedAnswer || '');
  if (payload.grade) recordToSave.grade = String(payload.grade);
  if (payload.feedback) recordToSave.feedback = String(payload.feedback);
  if (payload.makhrajAdvice) recordToSave.makhrajAdvice = String(payload.makhrajAdvice);
  if (payload.strokeAdvice) recordToSave.strokeAdvice = String(payload.strokeAdvice);
  if (payload.studentLang) recordToSave.studentLang = payload.studentLang;
  if (payload.gradeLocalized) recordToSave.gradeLocalized = String(payload.gradeLocalized);
  if (payload.feedbackLocalized) recordToSave.feedbackLocalized = String(payload.feedbackLocalized);
  if (payload.makhrajAdviceLocalized) recordToSave.makhrajAdviceLocalized = String(payload.makhrajAdviceLocalized);
  if (payload.strokeAdviceLocalized) recordToSave.strokeAdviceLocalized = String(payload.strokeAdviceLocalized);
  if (typeof payload.repetitionsDetected === 'number') {
    recordToSave.repetitionsDetected = payload.repetitionsDetected;
  }
  if (typeof payload.requiredRepetitions === 'number') {
    recordToSave.requiredRepetitions = payload.requiredRepetitions;
  }
  if (typeof payload.stepScore === 'number') {
    recordToSave.stepScore = payload.stepScore;
  }
  if (typeof payload.templateScore === 'number') {
    recordToSave.templateScore = payload.templateScore;
  }
  if (typeof payload.aiScore === 'number') {
    recordToSave.aiScore = payload.aiScore;
  }
  if (payload.engineUsed) recordToSave.engineUsed = String(payload.engineUsed);
  if (payload.snapshotUrl) recordToSave.snapshotUrl = payload.snapshotUrl;
  if (payload.snapshotPreview) recordToSave.snapshotPreview = payload.snapshotPreview;

  const activeSessId = String(payload.sessionId || cachedState?.sessionId || 'live-main');
  const dailyDocRef = doc(db, 'live_sessions', 'live_exercise', 'daily_scores', docId);
  const dailyRecord: LiveDailyStudentScoreRecord = {
    id: docId,
    sessionId: activeSessId,
    roundId: payload.roundId,
    studentKey,
    studentId: cleanSheet,
    studentName: cleanName,
    programId: String(payload.programId || cachedState?.attendanceConfig?.programId || ''),
    programName: String(payload.programName || cachedState?.attendanceConfig?.programName || ''),
    classroomId: String(payload.classroomId || cachedState?.attendanceConfig?.classroomId || ''),
    classroomName: String(payload.classroomName || cachedState?.attendanceConfig?.classroomName || ''),
    exerciseType: exType,
    subjectName: String(payload.subjectName || ''),
    exerciseTitle: String(
      payload.exerciseTitle ||
        (exType === 'pronunciation'
          ? `نطق: ${payload.targetWord || ''}`
          : exType === 'writing'
          ? `كتابة: ${payload.targetWord || ''}`
          : exType === 'dictation'
          ? `إملاء: ${payload.targetWord || ''}`
          : `وصل ${payload.exerciseNumber || 1}`)
    ),
    percentage: Number(payload.percentage || 0),
    grade: String(payload.grade || ''),
    formulaString: String(payload.formulaString || ''),
    spokeSynced: Boolean(payload.spokeSynced),
    submittedAt: now,
  };

  await Promise.all([
    setDoc(docRef, recordToSave, { merge: true }),
    setDoc(dailyDocRef, dailyRecord, { merge: true }).catch(() => {}),
  ]);
  return { success: true };
}

export const submitLiveExerciseStudentResult = submitLiveMatchingStudentResult;

export function subscribeToLiveDailyStudentScores(
  sessionId: string,
  onUpdate: (scores: LiveDailyStudentScoreRecord[]) => void
): () => void {
  const q = sessionId
    ? query(LIVE_DAILY_SCORES_COL, where('sessionId', '==', sessionId))
    : query(LIVE_DAILY_SCORES_COL, limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as LiveDailyStudentScoreRecord), id: d.id }))
        .sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
      onUpdate(list);
    },
    (err) => {
      console.warn('Live daily scores listener warning:', err);
    }
  );
}

export function buildAttendanceStudentKey(studentId?: string, studentName?: string): string {
  const cleanId = String(studentId || '').trim();
  const cleanName = normalizeArabicText(String(studentName || '')) || String(studentName || '').trim().toLowerCase();
  if (cleanId && cleanName) return `${cleanId}__${cleanName}`;
  return cleanId || cleanName || 'guest';
}

function getAttendanceDocId(sessionId: string, studentKey: string): string {
  return `${sessionId}__${studentKey}`.replace(/[^a-zA-Z0-9_\u0600-\u06FF-]/g, '_').slice(0, 140);
}

export async function getSessionDailyScoresOnce(
  sessionId: string
): Promise<LiveDailyStudentScoreRecord[]> {
  try {
    const q = sessionId
      ? query(LIVE_DAILY_SCORES_COL, where('sessionId', '==', sessionId))
      : query(LIVE_DAILY_SCORES_COL, limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ ...(d.data() as LiveDailyStudentScoreRecord), id: d.id }));
  } catch (err) {
    console.warn('getSessionDailyScoresOnce warning:', err);
    return [];
  }
}

export async function getSessionAttendanceRecordsOnce(
  sessionId: string
): Promise<LiveAttendanceRecord[]> {
  try {
    const q = sessionId
      ? query(LIVE_ATTENDANCE_COL, where('sessionId', '==', sessionId))
      : query(LIVE_ATTENDANCE_COL, limit(400));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ ...(d.data() as LiveAttendanceRecord), id: d.id }))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (err) {
    console.warn('getSessionAttendanceRecordsOnce warning:', err);
    return [];
  }
}

export function subscribeToSessionAttendanceRecords(
  sessionId: string,
  onUpdate: (records: LiveAttendanceRecord[]) => void
): () => void {
  const q = sessionId
    ? query(LIVE_ATTENDANCE_COL, where('sessionId', '==', sessionId))
    : query(LIVE_ATTENDANCE_COL, limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as LiveAttendanceRecord), id: d.id }))
        .sort((a, b) => {
          if (a.status !== b.status) return a.status === 'حاضر' ? -1 : 1;
          return (a.studentName || '').localeCompare(b.studentName || '', 'ar');
        });
      onUpdate(list);
    },
    (err) => {
      console.warn('Attendance records listener warning:', err);
    }
  );
}

export async function syncSessionAttendanceRosterFirestore(params: {
  sessionId: string;
  dateStr: string;
  rosterSource: 'spoke_registrants' | 'settings' | 'open';
  programId: string;
  programName: string;
  classroomId: string;
  classroomName: string;
  students: Array<{
    studentId: string;
    studentName: string;
    preferredLang?: 'ar' | 'th' | 'en';
    status?: 'حاضر' | 'غائب';
    joinedAt?: number | null;
    joinedTimeStr?: string;
  }>;
}): Promise<{ count: number; records: LiveAttendanceRecord[] }> {
  const existingSnap = await getDocs(
    query(LIVE_ATTENDANCE_COL, where('sessionId', '==', params.sessionId))
  );
  const existingMap = new Map<string, LiveAttendanceRecord>();
  existingSnap.docs.forEach((d) => {
    const data = d.data() as LiveAttendanceRecord;
    existingMap.set(d.id, { ...data, id: d.id });
  });

  const now = Date.now();
  const desiredDocs = new Map<string, LiveAttendanceRecord>();

  for (const stu of params.students) {
    const cleanName = String(stu.studentName || '').trim();
    const cleanId = String(stu.studentId || '').trim();
    if (!cleanName && !cleanId) continue;
    const studentKey = buildAttendanceStudentKey(cleanId, cleanName);
    const docId = getAttendanceDocId(params.sessionId, studentKey);
    const prev = existingMap.get(docId);

    const isAlreadyPresent = prev?.status === 'حاضر' || stu.status === 'حاضر';
    const joinedAt = prev?.joinedAt ?? stu.joinedAt ?? null;
    const joinedTimeStr = prev?.joinedTimeStr || stu.joinedTimeStr || '';

    desiredDocs.set(docId, {
      id: docId,
      sessionId: params.sessionId,
      dateStr: params.dateStr,
      rosterSource: params.rosterSource,
      programId: params.programId,
      programName: params.programName,
      classroomId: params.classroomId,
      classroomName: params.classroomName,
      studentKey,
      studentId: cleanId,
      studentName: cleanName,
      preferredLang: stu.preferredLang || prev?.preferredLang || 'ar',
      status: isAlreadyPresent ? 'حاضر' : 'غائب',
      joinedAt,
      joinedTimeStr,
      exercisesSolvedCount: prev?.exercisesSolvedCount ?? 0,
      averageScore: prev?.averageScore ?? null,
      finalEvaluation: prev?.finalEvaluation || '',
      answersDetails: prev?.answersDetails || '',
      telegramStatus: prev?.telegramStatus || '',
      directQuestionsSummary: prev?.directQuestionsSummary || '',
      videoQuestionsSummary: prev?.videoQuestionsSummary || '',
      quizSummary: prev?.quizSummary || '',
      finalResultSummary: prev?.finalResultSummary || '',
      updatedAt: now,
    });
  }

  // Delete obsolete absent docs when program/classroom changed, while keeping present students
  const deleteIds: string[] = [];
  existingSnap.docs.forEach((d) => {
    if (!desiredDocs.has(d.id)) {
      const data = d.data() as LiveAttendanceRecord;
      if (data.status !== 'حاضر') {
        deleteIds.push(d.id);
      }
    }
  });

  if (isFirestoreWriteQuotaBlocked()) {
    return { count: desiredDocs.size, records: Array.from(desiredDocs.values()) };
  }

  const changedDesiredEntries = Array.from(desiredDocs.entries()).filter(([id, data]) => {
    const prev = existingMap.get(id);
    if (!prev) return true;
    return (
      prev.status !== data.status ||
      prev.studentName !== data.studentName ||
      prev.studentId !== data.studentId ||
      prev.preferredLang !== data.preferredLang ||
      prev.programId !== data.programId ||
      prev.classroomId !== data.classroomId ||
      (prev.joinedAt ?? null) !== (data.joinedAt ?? null) ||
      (prev.joinedTimeStr || '') !== (data.joinedTimeStr || '')
    );
  });

  const ops: Array<{ type: 'set'; id: string; data: LiveAttendanceRecord } | { type: 'del'; id: string }> = [
    ...deleteIds.map((id) => ({ type: 'del' as const, id })),
    ...changedDesiredEntries.map(([id, data]) => ({ type: 'set' as const, id, data })),
  ];

  for (let i = 0; i < ops.length; i += 400) {
    const chunk = ops.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(LIVE_ATTENDANCE_COL, op.id);
      if (op.type === 'del') {
        batch.delete(ref);
      } else {
        batch.set(ref, op.data, { merge: true });
      }
    }
    try {
      await batch.commit();
    } catch (batchErr) {
      if (markFirestoreWriteQuotaExceeded(batchErr)) break;
      throw batchErr;
    }
  }

  const allRecords = Array.from(desiredDocs.values());
  return { count: allRecords.length, records: allRecords };
}

export async function markStudentAttendancePresentFirestore(params: {
  sessionId: string;
  dateStr: string;
  rosterSource: 'spoke_registrants' | 'settings' | 'open';
  programId: string;
  programName: string;
  classroomId: string;
  classroomName: string;
  studentId: string;
  studentName: string;
  preferredLang?: 'ar' | 'th' | 'en';
  joinedAt: number;
  joinedTimeStr: string;
}): Promise<void> {
  if (!params.sessionId || !params.studentName) return;
  const studentKey = buildAttendanceStudentKey(params.studentId, params.studentName);
  const exactDocId = getAttendanceDocId(params.sessionId, studentKey);

  // Also check if an existing record in the same session matches by sheetNumber or normalized name
  const existingSnap = await getDocs(
    query(LIVE_ATTENDANCE_COL, where('sessionId', '==', params.sessionId))
  );
  const normTargetName = normalizeArabicText(params.studentName);
  const cleanTargetId = String(params.studentId || '').trim();
  const matchedDoc = existingSnap.docs.find((d) => {
    if (d.id === exactDocId) return true;
    const data = d.data() as LiveAttendanceRecord;
    if (cleanTargetId && String(data.studentId || '').trim() === cleanTargetId) return true;
    if (normTargetName && normalizeArabicText(data.studentName || '') === normTargetName) return true;
    return false;
  });

  const targetRef = matchedDoc ? matchedDoc.ref : doc(LIVE_ATTENDANCE_COL, exactDocId);
  const prev = matchedDoc ? (matchedDoc.data() as LiveAttendanceRecord) : null;

  await setDoc(
    targetRef,
    {
      id: targetRef.id,
      sessionId: params.sessionId,
      dateStr: params.dateStr,
      rosterSource: prev?.rosterSource || params.rosterSource,
      programId: prev?.programId || params.programId,
      programName: prev?.programName || params.programName,
      classroomId: prev?.classroomId || params.classroomId,
      classroomName: prev?.classroomName || params.classroomName,
      studentKey: prev?.studentKey || studentKey,
      studentId: cleanTargetId || prev?.studentId || '',
      studentName: params.studentName || prev?.studentName || '',
      preferredLang: params.preferredLang || prev?.preferredLang || 'ar',
      status: 'حاضر',
      joinedAt: prev?.joinedAt || params.joinedAt,
      joinedTimeStr: prev?.joinedTimeStr || params.joinedTimeStr,
      exercisesSolvedCount: prev?.exercisesSolvedCount ?? 0,
      averageScore: prev?.averageScore ?? null,
      finalEvaluation: prev?.finalEvaluation || '',
      answersDetails: prev?.answersDetails || '',
      directQuestionsSummary: prev?.directQuestionsSummary || '',
      videoQuestionsSummary: prev?.videoQuestionsSummary || '',
      quizSummary: prev?.quizSummary || '',
      finalResultSummary: prev?.finalResultSummary || '',
      updatedAt: Date.now(),
    },
    { merge: true }
  );
}

export async function finalizeSessionAttendanceFirestore(params: {
  sessionId: string;
  records: LiveAttendanceRecord[];
}): Promise<void> {
  if (!params.sessionId || params.records.length === 0) return;
  for (let i = 0; i < params.records.length; i += 400) {
    const chunk = params.records.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const rec of chunk) {
      const ref = doc(LIVE_ATTENDANCE_COL, rec.id || getAttendanceDocId(params.sessionId, rec.studentKey));
      batch.set(ref, { ...rec, id: ref.id, updatedAt: Date.now() }, { merge: true });
    }
    await batch.commit();
  }
}

async function deleteCollectionInBatches(
  colRef: ReturnType<typeof collection>,
  maxBatches = 10
): Promise<number> {
  let totalDeleted = 0;
  for (let round = 0; round < maxBatches; round++) {
    if (isFirestoreWriteQuotaBlocked()) {
      throw new Error('تم استنفاد حصة الكتابة اليومية المجانية في Firestore.');
    }
    const snap = await getDocs(query(colRef, limit(400)));
    if (snap.empty) break;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    try {
      await batch.commit();
      totalDeleted += snap.docs.length;
    } catch (err) {
      if (markFirestoreWriteQuotaExceeded(err)) {
        throw new Error('تم استنفاد حصة الكتابة اليومية المجانية في Firestore أثناء التنظيف.');
      }
      throw err;
    }
    if (snap.docs.length < 400) break;
  }
  return totalDeleted;
}

export async function cleanupFirestoreForNewCourse(
  onProgress?: (message: string) => void
): Promise<{ success: boolean; deletedDocsCount: number; message: string }> {
  if (isFirestoreWriteQuotaBlocked()) {
    throw new Error('تم استنفاد حصة الكتابة اليومية المجانية في Firestore (تتجدد منتصف الليل بتوقيت Pacific).');
  }

  const now = Date.now();
  let deletedDocsCount = 0;

  onProgress?.('جاري تصفير ذاكرة الأسئلة والرسائل والـ PDF في الجلسة...');
  const resetMainState: Partial<LiveSessionState> = {
    isProgramActive: false,
    programStartedAt: null,
    status: 'idle',
    videoPlaying: false,
    connectedStudents: [],
    answersForCurrentQuestion: {},
    allSessionAnswers: {},
    videoAnswers: {},
    directAnswers: {},
    launchedDirectQuestions: {},
    videoActivatedLessons: [],
    pdfAnnotations: {},
    quizState: null,
    messages: [],
    currentQuestion: null,
    currentQuestionIndex: null,
    questionTriggeredAt: null,
    autoCloseReason: '',
    autoClosedAt: 0,
    lastAdminActivityAt: now,
  };

  try {
    await setDoc(
      LIVE_DOC_REF,
      {
        ...resetMainState,
        presenceResetAt: now,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (err: any) {
    if (markFirestoreWriteQuotaExceeded(err)) {
      throw new Error('تم استنفاد حصة الكتابة اليومية المجانية في Firestore.');
    }
    throw err;
  }

  cachedState = { ...cachedState, ...resetMainState };

  // Reset lightweight auxiliary state docs (laser, live caption, voting activePoll, active live exercise)
  await Promise.all([
    setDoc(PDF_LASER_DOC_REF, { laser: null, updatedAt: now }, { merge: true }).catch(() => {}),
    setDoc(
      LIVE_CAPTION_DOC_REF,
      { liveCaption: '', liveCaptionTh: '', liveCaptionEn: '', liveCaptionUpdatedAt: now },
      { merge: true }
    ).catch(() => {}),
    setDoc(VOTING_DOC_REF, { activePoll: null, updatedAt: now }, { merge: true }).catch(() => {}),
    (async () => {
      try {
        const existingEx = await getLiveExerciseConfig();
        await setDoc(
          LIVE_EXERCISE_DOC_REF,
          {
            ...existingEx,
            activeExercise: {
              ...existingEx.activeExercise,
              roundId: `ex_idle_${now}`,
              status: 'idle',
              subjectName: '',
              questionText: '',
              pairs: [],
              startedAt: null,
              closedAt: null,
              exitedAt: null,
            },
            updatedAt: now,
            serverUpdatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      } catch {}
    })(),
  ]);

  // Purge accumulated subcollection records cleanly
  const subcollections: Array<{ label: string; col: ReturnType<typeof collection> }> = [
    { label: 'سجلات المتواجدين القديمة (presence)', col: PRESENCE_COL },
    { label: 'سجل الحضور المؤقت (live_attendance)', col: LIVE_ATTENDANCE_COL },
    { label: 'إجابات التمارين المؤقتة (submissions)', col: LIVE_EXERCISE_SUBMISSIONS_COL },
    { label: 'درجات التمارين اليومية (daily_scores)', col: LIVE_DAILY_SCORES_COL },
    { label: 'أصوات التصويت القديمة (votes)', col: VOTING_VOTES_COL },
    { label: 'المشاركين في التصويت (participants)', col: VOTING_PARTICIPANTS_COL },
  ];

  for (const item of subcollections) {
    onProgress?.(`جاري حذف ${item.label}...`);
    const deleted = await deleteCollectionInBatches(item.col);
    deletedDocsCount += deleted;
  }

  return {
    success: true,
    deletedDocsCount,
    message: `تم تنظيف ذاكرة البث المباشر وحذف ${deletedDocsCount} سجل مؤقت بنجاح.`,
  };
}
