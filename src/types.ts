export interface Question {
  slotIndex?: number;
  time: number;
  image?: string;
  question: string;
  options: string[];
  correctAnswer: string;
}

export interface WordData {
  word: string;
  fullSound: string;
  letterSounds: string[];
  image: string;
  comment: string;
  explainSound: string;
  youtubeUrl: string;
  questions: Question[];
  audioQuestions: Question[];
  showResult: 'نعم' | 'لا';
  instruction: string;
  allowRecording: 'نعم' | 'لا' | '';
  maxRecordingTime: number;
  retryCount: number;
  completed: 'تم' | 'اعادة' | '' | 'إعادة';
  showPrevButton: string;
  uploadTitle?: string;
  allowUpload: 'نعم' | 'لا' | '';
  retryResetCount: number;
  resetCondition?: 'نعم' | 'لا';
  dzValue?: string;
  totalQuestionsCount?: number;
  startDate?: string; // العمود DB (106) - تاريخ ظهور الموضوع
  endDate?: string; // العمود DC (107) - تاريخ إخفاء الموضوع
  expireAfterDays?: number | string; // العمود DD (108) - عدد أيام إخفاء الدرس بعد تاريخ الظهور
}

export interface Student {
  username: string;
  sheetNumber: string;
}

export interface AppSettings {
  webAppUrl: string;
}

export interface AdminQuestionItem {
  slotIndex?: number;
  time: number;
  image?: string;
  question: string;
  options: string;
  correctAnswer: string;
}

export interface AdminQuestionRow {
  rowIndex?: number;
  word: string;
  rawLinks?: string;
  fullSound?: string;
  comment: string;
  image?: string;
  explainSound?: string;
  youtubeUrl?: string;
  showResult?: string;
  totalQuestionsCount?: number;
  instruction?: string;
  allowRecording?: string;
  maxRecordingTime?: number;
  retryCount?: number;
  showPrevButton?: string;
  allowUpload?: string;
  defaultRetryResetCount?: number;
  startDate?: string; // العمود DB (106)
  endDate?: string; // العمود DC (107)
  expireAfterDays?: number | string; // العمود DD (108)
  questions?: AdminQuestionItem[];
  audioQuestions?: AdminQuestionItem[];
}

export interface AdminAnswerRow {
  rowIndex: number;
  sheetNumber: string; // العمود A
  username: string; // العمود B
  comment: string; // العمود C
  youtubeUrl?: string;
  videoAnswersResult?: string; // العمود U
  audioAnswersResult?: string; // العمود Z
  fullAudioScore?: string;
  letterListenScore?: string;
  recordingLink?: string;
  imageLink?: string;
  finalFormula?: string; // العمود AM
  finalResult?: string; // العمود AN
  audioUploadCount?: number | string; // العمود AK
  imageUploadCount?: number | string; // العمود AL
  completed?: string; // العمود AO
  retryResetCount?: number | null; // العمود AP
}

export interface HeaderNavButton {
  label: string;
  url: string;
}

export interface SocialLinks {
  facebook?: string; // E2
  instagram?: string; // F2
  youtube?: string; // G2
  line?: string; // H2
}

export interface HeaderHomeSection {
  row?: number;
  text?: string;
  imageUrl?: string;
}

export interface HeaderConfig {
  title?: string;
  subtitle?: string;
  logoUrl?: string; // C2
  heroImageUrl?: string; // C3
  loginLogoUrl?: string; // D2
  siteTitle?: string; // C2
  welcomeMessage?: string; // B2
  buttons?: HeaderNavButton[];
  navButtons?: HeaderNavButton[];
  homeSections?: HeaderHomeSection[]; // B5:B12 (texts) & C5:C12 (images)
  socials?: SocialLinks;
  socialLinks?: SocialLinks;
}

export interface CorrectionSectionData {
  status: string;
  score: string;
  mainImage: string;
  additionalImages: string[];
  videos: string[];
  audioExplanations: string[];
  date: string;
  sendCount: string;
  notes: string;
}

export interface StudentCorrection {
  sheetNumber: string;
  studentName: string;
  lessonTitle: string;
  imageSendCount: string;
  imageAssignment: string;
  audioSendCount: string;
  audioAssignment: string;
  imageCorrection: CorrectionSectionData;
  audioCorrection: CorrectionSectionData;
}

export interface TelegramConfig {
  botToken: string;
  botUsername?: string;
  teacherChatId: string;
  groupChatId: string;
  enableTeacherPrivate: boolean;
  enableStudentPrivate: boolean;
  enableGroupNotify: boolean;
  sendMediaFiles: boolean;
}

export interface TelegramUserBinding {
  studentName: string;
  sheetNumber: string;
  chatId: string;
  username?: string;
  language: 'ar' | 'th' | 'en';
  isRegistered: boolean;
  updatedAt?: string;
}

export interface TelegramTemplateItem {
  key: string;
  title: string;
  description: string;
  ar: string;
  th: string;
  en: string;
  variables: string[];
  buttonTextAr?: string;
  buttonTextTh?: string;
  buttonTextEn?: string;
  buttonUrl?: string;
}

export interface TelegramBroadcastMessage {
  recipientType: 'all' | 'specific_student' | 'teacher' | 'group';
  targetStudentName?: string;
  targetSheetNumber?: string;
  messageType: 'text' | 'photo' | 'voice' | 'video' | 'link';
  text: string;
  mediaUrl?: string;
  buttonLabel?: string;
  buttonUrl?: string;
}

// ==========================================
// --- LIVE CLASSROOM (Questions-T & Answers-T) ---
// ==========================================

export interface LiveQuestionItem {
  index: number;
  time: number; // in seconds (Column C, H, M...)
  timeFormatted?: string; // e.g. "00:15"
  image?: string; // Column D, I, N... (flexible / Drive thumbnail / direct)
  question: string; // Column E, J, O... (نص السؤال)
  options: string[]; // parsed from Column F, K, P... (خيارات مفصولة بفاصلة)
  isTextAnswer?: boolean; // true if Column F is 'نص'
  correctAnswer: string; // Column G, L, Q... (رقم خيار 1, 2.. أو نص مطابقة أو فارغ للحرة)
}

export interface LiveLessonRow {
  rowIndex?: number;
  title: string; // Column A (موضوع الدرس)
  videoUrl: string; // Column B (رابط الفيديو)
  questions: LiveQuestionItem[]; // Dynamic starting from Column C (5 cols per question: C:G, H:L, M:Q...)
  settingTimeLimit?: number;
  settingShowResult?: 'نعم' | 'لا';
}

export interface LiveConnectedStudent {
  username: string;
  studentName?: string;
  sheetNumber: string;
  joinedAt: number;
  lastPing: number;
  pinVerified?: boolean;
  preferredLang?: 'ar' | 'th' | 'en';
}

export interface LiveStudentAnswerSubmission {
  username: string;
  sheetNumber: string;
  answer: string;
  isCorrect?: boolean | null;
  submittedAt: number;
}

export interface LiveStudentMessage {
  id: string;
  senderName: string;
  sheetNumber?: string;
  type: 'question' | 'hand' | 'agree' | 'disagree' | 'clap';
  text?: string;
  createdAt: number;
  reply?: {
    text: string;
    type: 'private' | 'public';
    repliedAt: number;
    repliedBy?: string;
  };
}

export interface LiveSessionChannelState {
  lessonTitle: string;
  status: 'idle' | 'waiting' | 'playing' | 'question_active' | 'revealed' | 'finished' | 'program_ended' | 'direct_explanation';
  currentQuestionIndex: number | null;
  currentQuestion: LiveQuestionItem | null;
  questionTriggeredAt: number | null;
  timeLimit: number;
  showResult: 'نعم' | 'لا';
  answersForCurrentQuestion: Record<string, LiveStudentAnswerSubmission>;
  allSessionAnswers: Record<string, Record<number, string>>;
  answers?: Record<string, Record<number, string>>;
  videoUrl?: string;
  videoPlaying?: boolean;
}

export type LiveStreamQuality = 'low' | 'medium' | 'high';

export interface LiveStreamConfig {
  isActive: boolean;
  streamId: string;
  password?: string;
  mode: 'video' | 'audio';
  quality?: LiveStreamQuality;
  useMeshcast?: boolean;
  enableSubtitles?: boolean;
  liveCaption?: string;
  liveCaptionTh?: string;
  liveCaptionEn?: string;
  liveCaptionUpdatedAt?: number;
  startedAt?: number;
}

export interface ScriptSubtitleLine {
  id: string;
  lessonTitle?: string;
  page: number;
  order?: number;
  arabic: string;
  th: string;
  en: string;
}

export interface LiveSubtitleState {
  showToStudents: boolean;
  allowStudentAudio?: boolean; // Controls whether student audio-listening toggle appears on LiveSubtitleBar (default false/hidden)
  trackingEnabled?: boolean;
  filterByPdfPage?: boolean;
  activeLineId?: string;
  activePage?: number;
  activeLessonTitle?: string;
  activeArabic?: string;
  activeTh?: string;
  activeEn?: string;
  updatedAt?: number;
}

export type TelegramMessageLang = 'ar' | 'th' | 'en';
export type TelegramSendLanguageMode =
  | 'ar'
  | 'th'
  | 'en'
  | 'ar_th'
  | 'ar_en'
  | 'all'
  | 'student_pref';

export interface TelegramLocalizedText {
  ar?: string;
  th?: string;
  en?: string;
}

export interface TelegramCustomPresetMessage {
  id: string;
  title: string;
  ar: string;
  th?: string;
  en?: string;
}

export interface LiveAttendanceTelegramSettings {
  enabled: boolean;
  sendOnProgramStart: boolean;
  sendOnStudentLogin: boolean;
  absenceWarningEnabled: boolean;
  absenceIntervalMinutes: number;
  absenceMaxWarnings: number;
  sendThankYouOnEnd?: boolean;
  includeResultsOnEnd?: boolean;
  sendAbsentSummaryOnEnd: boolean;
  sendLanguageMode?: TelegramSendLanguageMode;
  customStartTemplate?: string;
  customLoginTemplate?: string;
  customWarningTemplate?: string;
  customThankYouTemplate?: string;
  customEndAbsentTemplate?: string;
  localizedTemplates?: {
    start?: TelegramLocalizedText;
    login?: TelegramLocalizedText;
    warning?: TelegramLocalizedText;
    thankYou?: TelegramLocalizedText;
    endAbsent?: TelegramLocalizedText;
  };
  customPresets?: TelegramCustomPresetMessage[];
  botUsername?: string;
  adminChatId?: string;
}

export interface LiveAttendanceConfig {
  rosterSource: 'spoke_registrants' | 'settings';
  spokeWebhookUrl: string;
  programFilterQuery: string;
  programId: string;
  programName: string;
  classroomId: string;
  classroomName: string;
  telegram: LiveAttendanceTelegramSettings;
  warningTracker?: {
    sessionId: string;
    wavesSent: number;
    lastWaveAt: number;
    perStudentCounts: Record<string, number>;
  };
  telegramDispatchLock?: {
    sessionId: string;
    lastWarningWaveClaimed?: number;
    endDispatchedSessionId?: string;
  };
}

export interface SpokeTelegramUser {
  studentId: string;
  studentName: string;
  chatId: string;
  telegramUsername?: string;
  notificationsEnabled: boolean;
}

export interface AutoCloseConfig {
  enabled: boolean;
  idleMinutes: number;
  warningMinutes: number;
  sendStudentTelegramOnAutoEnd: boolean;
  notifyAdminTelegramOnAutoEnd: boolean;
}

export interface LiveSessionState {
  sessionId: string;
  sessionPin?: string;
  isProgramActive?: boolean;
  programStartedAt?: number | null;
  lastAdminActivityAt?: number;
  adminHeartbeatAt?: number;
  autoCloseConfig?: AutoCloseConfig;
  autoCloseReason?: string;
  autoClosedAt?: number;
  streamState?: LiveStreamConfig; // Live Camera & WebRTC Audio/Video Stream (VDO.Ninja integration)
  subtitleState?: LiveSubtitleState; // Independent Script-Followed Multilingual Subtitles (PDF-linked + TTS)
  accessMode?: 'restricted' | 'open'; // 'restricted' (default) = verifies student against chosen roster, 'open' = unrestricted guest entry
  attendanceConfig?: LiveAttendanceConfig; // Unified Attendance & spoke-2 Telegram automation config
  showLessonsListInRoom?: boolean; // Controls whether lessons list dropdown/button appears on projector display screen
  showPinInRoom?: boolean; // Controls whether attendance PIN badge appears on projector display screen
  showQrInRoom?: boolean; // Controls whether join QR code appears on projector display screen
  showFinishLessonInRoom?: boolean; // Controls whether finish lesson button appears on projector display screen
  showRevealInRoom?: boolean; // Controls whether "الإجابة" button appears on projector display screen
  showResumeInRoom?: boolean; // Controls whether "متابعة تشغيل الفيديو" button appears on projector display screen
  showSkipInRoom?: boolean; // Controls whether "تخطي" button appears on projector display screen
  showPlayPauseInRoom?: boolean; // Controls whether Play/Pause button appears on projector display screen
  videoPlaying?: boolean; // Controls Play/Pause state synced across room and admin
  broadcastVolume?: number; // Master broadcast volume for video on big screen / streaming (0.0 to 1.0)
  showOptionCountsInRoom?: boolean; // Controls whether answer counts on options appear on projector display screen
  showStudentTextAnswersInRoom?: boolean; // Controls whether student text answers appear on projector display screen
  showChatInRoom?: boolean; // Controls whether chat window / badge appears on projector display screen
  showConnectedCountInRoom?: boolean; // Controls whether connected students badge appears on projector display screen
  showPdfInRoom?: boolean; // Controls whether PDF / lesson book is displayed on projector screen
  showPdfToStudents?: boolean; // Controls whether PDF / lesson book is displayed on student mobile/tablet devices
  pdfUrl?: string; // Direct or Google Drive PDF URL or local file ID
  pdfTitle?: string; // Title / name of active PDF lesson or book
  pdfPage?: number; // Active page number (1-indexed)
  pdfTotalPages?: number; // Total number of pages in active PDF
  pdfLaser?: { x: number; y: number; active: boolean; timestamp: number; tool?: 'laser' | 'pen' | 'highlighter'; color?: string; isDrawing?: boolean } | null; // Realtime normalized laser/pen pointer coordinates (0..1)
  pdfFitMode?: 'contain' | 'width'; // Presentation scaling: 'contain' (fit screen) or 'width' (fill full width)
  pdfZoom?: number; // Synchronized presentation zoom ratio (e.g. 1.0, 1.25, 1.5)
  pdfAnnotations?: Record<number, Array<{
    type: 'pen' | 'highlighter';
    color: string;
    width: number;
    points: Array<{ x: number; y: number }>;
  }>>; // Realtime drawings keyed by page number
  messages?: LiveStudentMessage[]; // Live list of questions and reactions from students
  lessonTitle: string;
  videoLessonTitle?: string; // Independent title for Interactive Video (Questions-T)
  directLessonTitle?: string; // Independent title for Live Lecture (Questions-Live)
  quizLessonTitle?: string; // Independent title for Quiz Challenge (Questions-Qui)
  videoUrl: string;
  mode?: 'video' | 'direct'; // 'video' for Video Classroom (Questions-T), 'direct' for Live Lecture (Questions-Live)
  activeMode?: 'video' | 'direct' | 'quiz'; // Synchronized active mode broadcasted to screens
  explanationText?: string; // Optional message or topic shown to students during live explanation
  status: 'idle' | 'waiting' | 'playing' | 'question_active' | 'revealed' | 'finished' | 'program_ended' | 'direct_explanation';
  currentQuestionIndex: number | null;
  currentQuestion: LiveQuestionItem | null;
  questionTriggeredAt: number | null;
  timeLimit: number;
  showResult: 'نعم' | 'لا';
  connectedStudents: LiveConnectedStudent[];
  answersForCurrentQuestion: Record<string, LiveStudentAnswerSubmission>;
  allSessionAnswers: Record<string, Record<number, string>>;
  videoAnswers?: Record<string, Record<string, Record<number, string>>>; // [lessonTitle][studentKey][qIdx]
  directAnswers?: Record<string, Record<string, Record<number, string>>>; // [lessonTitle][studentKey][qIdx]
  launchedDirectQuestions?: Record<string, number[]>; // [directLessonTitle] -> array of question indices actually triggered for students
  videoActivatedLessons?: string[]; // Interactive video lesson titles actually played or triggered during the session
  videoChannel?: LiveSessionChannelState; // Dedicated isolated room channel for Interactive Video
  directChannel?: LiveSessionChannelState; // Dedicated isolated room channel for Live Direct Lesson
  roomPin?: string; // Room security entry PIN for live direct classroom
  quizState?: QuizActiveState | null; // Quiz / Challenge Mode (Questions-Qui & Answers-Qui)
}

export interface LivePdfDrawingStroke {
  id?: string;
  type: 'pen' | 'highlighter';
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>; // Normalized 0..1 coordinates
}

export interface LivePdfItem {
  id: string;
  rowIndex?: number;
  title: string;
  url?: string;
  page?: number;
  storageType?: 'file' | 'url'; // 'file' if stored in local IndexedDB, 'url' if web or direct link
  fileData?: string; // Base64 or object URL cache
  fileSize?: number;
  totalPages?: number;
  description?: string;
  driveFileId?: string; // Optional Google Drive file/folder ID
  addedAt: number;
}

// ==========================================
// --- LIVE DIRECT LECTURE (Questions-Live & Answers-Live) ---
// ==========================================
export interface LiveDirectQuestionItem {
  index: number;
  question: string; // نص السؤال
  options: string[]; // الخيارات (مصفوفة من نصوص الخيارات)
  isTextAnswer?: boolean; // true if text input instead of multiple choice
  correctAnswer: string; // رقم الخيار الصحيح (1, 2, 3...) أو نص الإجابة
  timeLimit?: number; // بالثواني (افتراضي 30)
  image?: string; // رابط صورة توضيحية اختياري
}

export interface LiveDirectLessonRow {
  id?: string;
  rowIndex?: number;
  title: string; // موضوع المحاضرة / الحصة المباشرة
  description?: string; // وصف أو نبذة
  questions: LiveDirectQuestionItem[];
  settingTimeLimit?: number;
  settingShowResult?: 'نعم' | 'لا';
  createdAt?: number;
}

export interface LiveDirectAnswerRecord {
  rowIndex?: number;
  timestamp: string;
  sheetNumber: string;
  username: string;
  studentName?: string;
  lessonTitle: string;
  answers: Record<number, string>;
  totalScore?: string;
  percentage?: number;
}

// ==========================================
// --- LIVE CHALLENGE QUIZ (Questions-Qui & Answers-Qui) ---
// ==========================================
export interface QuizQuestionItem {
  index: number;
  question: string;
  options: string[];
  isTextAnswer?: boolean;
  correctAnswer: string;
  timeLimit?: number; // Optional per-question timer
  image?: string;
}

export interface QuizLessonRow {
  id?: string;
  rowIndex?: number;
  title: string;
  description?: string;
  questions: QuizQuestionItem[];
  timerMinutes?: number; // 0 for unlimited, or 1, 2, 3, 5, 10
  shuffleQuestions?: boolean;
  showInstantFeedback?: boolean;
  allowRetryWrong?: boolean;
  podiumCount?: number; // 3 or 10
  createdAt?: number;
}

export interface QuizStudentAnswerDetail {
  questionIndex: number;
  questionText: string;
  answer: string;
  isCorrect: boolean;
  timeTaken: number; // in seconds
  scoreEarned: number;
  isRetry?: boolean;
}

export interface QuizStudentProgress {
  studentKey: string;
  username: string;
  studentName?: string;
  sheetNumber: string;
  currentQuestionIndex: number; // 0-indexed into their question queue
  answers: Record<number, QuizStudentAnswerDetail>;
  totalScore: number;
  correctCount: number;
  wrongCount: number;
  totalQuestions: number;
  streak: number;
  isFinished: boolean;
  finishTime?: number | null;
  rank?: number;
  totalTimeTaken: number; // seconds
  wrongQuestionIndices?: number[];
  isInRetryRound?: boolean;
}

export interface QuizActiveState {
  isActive: boolean;
  quizStatus: 'waiting' | 'in_progress' | 'ended';
  quizTitle: string;
  lessonId?: string;
  questions: QuizQuestionItem[];
  timerDurationSeconds: number; // 0 for unlimited
  startTime: number | null;
  endTime: number | null;
  shuffleQuestions: boolean;
  showInstantFeedback: boolean;
  allowRetryWrong: boolean;
  podiumCount: number; // 3 or 10
  participants: Record<string, QuizStudentProgress>;
}

export interface QuizAnswerRecord {
  rowIndex?: number;
  timestamp: string;      // Column A: تاريخ و وقت
  sheetNumber: string;    // Column B: الرقم (رقم الطالب)
  username: string;       // Column C: اسم المستخدم
  studentName?: string;
  quizTitle: string;      // Column D: الموضوع
  score: number;          // Column E: الدرجة
  rank: number;           // Column F: الترتيب الفائز
  totalTime: number;      // Column G: وقت الإنجاز (ثواني)
  answers: Record<number, string>; // Columns H+: س1، س2، س3...
  percentage?: number;
}

/**
 * Helper to format student's quiz answer for recording into Google Sheets (Answers-Qui)
 * Requirements:
 * 1. Graded Question (Multiple Choice OR Text with model answer):
 *    - 'صح' if student selected the correct option / entered the correct text
 *    - 'خطأ' if student selected wrong option / entered wrong text / unanswered
 * 2. Free Text Question (text answer with no model answer / correctAnswer is empty):
 *    - Student's actual entered text (نص حر)
 *    - 'خطأ' if unanswered / blank
 */
export function formatQuizAnswerForRecord(
  question?: QuizQuestionItem,
  answerDetail?: { answer?: string; isCorrect?: boolean } | string,
  isCorrectParam?: boolean | null
): string {
  let answerStr = '';
  let isCorrect: boolean | null | undefined = undefined;

  if (typeof answerDetail === 'object' && answerDetail !== null) {
    answerStr = (answerDetail.answer || '').trim();
    isCorrect = answerDetail.isCorrect;
  } else if (typeof answerDetail === 'string') {
    answerStr = answerDetail.trim();
    isCorrect = isCorrectParam;
  }

  // Check if question is free text (isTextAnswer is true OR options empty, AND correctAnswer is empty)
  const isFreeText = question ? (
    (!question.correctAnswer || question.correctAnswer.trim() === '') &&
    (Boolean(question.isTextAnswer) || !question.options || question.options.length === 0)
  ) : false;

  if (isFreeText) {
    // If student provided an answer, record their exact text.
    // If student left unanswered or blank, record 'خطأ'
    if (answerStr.length > 0) {
      return answerStr;
    }
    return 'خطأ';
  }

  // Graded question: strictly 'صح' or 'خطأ'
  if (isCorrect === true || answerStr === 'صح') {
    return 'صح';
  }
  return 'خطأ';
}

export interface LiveAnswerRecord {
  rowIndex?: number;
  timestamp: string; // Column A (تاريخ وتوقيت الإجابة)
  sheetNumber: string; // Column B (رقم المشترك)
  username: string; // Column C (اسم المشترك)
  lessonTitle: string; // Column D (موضوع الدرس)
  answers: Record<number, string>; // Columns E+ (إجابات الأسئلة س1، س2، ... "صح" / "خطأ" أو نص الإجابة)
  totalScore?: string;
}

/**
 * Normalizes Arabic strings and converts Arabic-Indic digits (٠-٩) to English (0-9)
 * for completely robust answer matching regardless of font or diacritics.
 */
export function normalizeArabicText(str: string): string {
  if (!str) return '';
  return str
    .replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString()) // convert Arabic numbers to English: ٠->0, ١->1 ...
    .replace(/[\u064B-\u065F\u0670]/g, '') // remove Arabic Tashkeel / diacritics
    .replace(/[إأآٱ]/g, 'ا') // normalize Alef
    .replace(/ة/g, 'ه') // normalize Taa Marbuta
    .replace(/ى/g, 'ي') // normalize Yaa
    .replace(/[^\S\r\n]+/g, ' ') // normalize whitespace
    .trim()
    .toLowerCase();
}

/**
 * Evaluates a student's answer against the 3 cases in Column G:
 * Case 1: Option index (1, 2, 3... or ١, ٢, ٣...) when Column F contains options
 * Case 2: Specific text match when Column F is 'نص' and Column G has text
 * Case 3: Free text answer when Column G is empty (isCorrect: null, not evaluated as right or wrong)
 */
export function evaluateLiveAnswer(
  question: LiveQuestionItem | LiveDirectQuestionItem,
  answer: string
): { isCorrect: boolean | null; correctLabel?: string } {
  const rawAnswer = String(answer || '').trim();
  if (!rawAnswer) return { isCorrect: null };

  const normAnswer = normalizeArabicText(rawAnswer);
  const rawCorrect = String(question.correctAnswer || '').trim();
  const normCorrect = normalizeArabicText(rawCorrect);
  const validOptions = (question.options || []).map(o => String(o || '').trim()).filter(Boolean);
  const isMultipleChoice = validOptions.length > 0 && !question.isTextAnswer;

  if (isMultipleChoice) {
    // Case 1: G contains a number (1, 2, 3... or ١, ٢, ٣...) pointing to 1-based index in options
    const numAnswer = parseInt(normCorrect, 10);
    let correctOptionText = '';
    if (!isNaN(numAnswer) && numAnswer >= 1 && numAnswer <= validOptions.length) {
      correctOptionText = validOptions[numAnswer - 1];
    } else if (rawCorrect) {
      // Direct text match against options
      const matchedOpt = validOptions.find(o => normalizeArabicText(o) === normCorrect);
      correctOptionText = matchedOpt || rawCorrect;
    }

    if (correctOptionText) {
      const normCorrectOpt = normalizeArabicText(correctOptionText);

      // Check if student answer matches correct option
      let isCorrect = (normAnswer === normCorrectOpt);

      // Also handle when options are ["صح", "خطأ"] or binary options
      if (!isCorrect) {
        if ((normAnswer === 'صح' || normAnswer === 'صحيح' || normAnswer === '✓' || normAnswer === 'true') && 
            (normCorrectOpt === 'صح' || normCorrectOpt === 'صحيح' || normCorrect === '1')) {
          isCorrect = true;
        } else if ((normAnswer === 'خطا' || normAnswer === 'خاطي' || normAnswer === '✗' || normAnswer === 'false') && 
                   (normCorrectOpt === 'خطا' || normCorrectOpt === 'خاطي' || normCorrect === '2')) {
          isCorrect = true;
        }
      }

      return { isCorrect, correctLabel: correctOptionText };
    } else {
      // Ungraded multiple choice (Column G left empty)
      return { isCorrect: null };
    }
  } else {
    // Text question (Column F is 'نص' or no options)
    if (rawCorrect) {
      // Case 2: Specific model answer required
      const isCorrect = normAnswer === normCorrect;
      return { isCorrect, correctLabel: rawCorrect };
    } else {
      // Case 3: Free text answer, not graded as right or wrong
      return { isCorrect: null };
    }
  }
}

export function isLiveQuestionGraded(
  question: LiveQuestionItem | LiveDirectQuestionItem | null | undefined
): boolean {
  if (!question) return false;
  return String(question.correctAnswer || '').trim() !== '';
}

export function formatSecondsToTime(sec: number): string {
  if (isNaN(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}
export function getQuizStudentKey(username: string, sheetNumber?: string): string {
  const u = (username || 'طالب').trim().toLowerCase();
  const s = (sheetNumber || '').trim();
  return s ? `${u}_${s}` : u;
}

// ==========================================
// --- ADMIN & HOME ACCESS CONTROL (ورقة أدمن) ---
// ==========================================

export interface AdminSheetUser {
  id: string;
  rowIndex?: number;
  name: string;               // العمود A: الاسم
  number: string;             // العمود B: الرقم
  allowHome: 'نعم' | 'لا';    // العمود C: الصفحة الرئيسية
  allowAdmin: 'نعم' | 'لا';   // العمود D: لوحة التحكم
  status: 'نعم' | 'لا';       // العمود E: الحالة
  notes?: string;             // العمود F: ملاحظات
}

export interface AdminAccessConfig {
  requireHomeLogin: boolean;
  requireAdminLogin: boolean;
  users: AdminSheetUser[];
  updatedAt?: number;
}

// ==========================================
// --- LIVE VOTING & AUDIENCE POLLS (التصويت المباشر) ---
// ==========================================

export type VoteButtonColor = 'emerald' | 'rose' | 'amber' | 'sky' | 'purple' | 'slate';

export type VoteChartType = 'numbers' | 'horizontal_bar' | 'vertical_bar' | 'donut';

export type VoteExtraInputType = 'choice' | 'number';

export type VoteI18nMap = Partial<Record<'ar' | 'th' | 'en', string>>;

export interface VoteOption {
  id: string;
  label: string;
  i18n?: VoteI18nMap;
  color?: VoteButtonColor;
}

export interface VoteExtraItem {
  id: string;
  label: string;
  i18n?: VoteI18nMap;
  inputType: VoteExtraInputType;
  color?: VoteButtonColor;
  splitAt?: number; // Optional numeric classification cutoff (e.g. 18 => <18 vs >=18)
}

export interface VoteExtraGroup {
  id: string;
  name: string;
  nameI18n?: VoteI18nMap;
  items: VoteExtraItem[];
  required?: boolean;
  isCustom?: boolean;
}

export interface VotePresetQuestion {
  id: string;
  text: string;
  i18n?: VoteI18nMap;
  defaultOptionSetId?: string;
  isCustom?: boolean;
}

export interface VotePresetOptionSet {
  id: string;
  name: string;
  nameI18n?: VoteI18nMap;
  options: VoteOption[];
  isCustom?: boolean;
}

export interface ActivePollState {
  roundId: string;
  question: string;
  questionI18n?: VoteI18nMap;
  options: VoteOption[];
  extraGroups?: VoteExtraGroup[];
  primaryChartType?: VoteChartType;
  extraChartType?: VoteChartType;
  status: 'idle' | 'active' | 'closed' | 'exited';
  showResultsToVoters: boolean;
  showOnBigScreen: boolean;
  showQrOnBigScreen?: boolean;
  allowChangeVote: boolean;
  startedAt: number | null;
  closedAt: number | null;
  exitedAt?: number | null;
}

export interface VotingConfigState {
  activePoll: ActivePollState;
  presetQuestions: VotePresetQuestion[];
  presetOptionSets: VotePresetOptionSet[];
  presetExtraGroups?: VoteExtraGroup[];
  updatedAt?: number;
}

export interface VoteParticipantRecord {
  id: string;
  roundId: string;
  voterId: string;
  voterType: 'student' | 'guest';
  name?: string;
  sheetNumber?: string;
  joinedAt: number;
  lastSeen: number;
}

export interface VoteSubmissionRecord {
  id: string;
  roundId: string;
  voterId: string;
  voterType: 'student' | 'guest';
  name?: string;
  sheetNumber?: string;
  optionId: string;
  optionLabel: string;
  extraChoices?: Record<string, { itemId: string; label: string }>;
  extraNumbers?: Record<string, number>;
  extraCompleted?: boolean;
  votedAt: number;
}

export interface VoteSheetRecord {
  rowIndex?: number;
  timestamp: string;
  roundId: string;
  question: string;
  totalEntered: number;
  totalVoted: number;
  notVoted: number;
  summaryText: string;
  votersBreakdown?: string;
  notes?: string;
}

// ==========================================
// --- LIVE SPOKE-2 EXERCISES (تمرين 1: الوصل والمطابقة) ---
// ==========================================

export interface SpokeScheduleLessonRef {
  key: string;
  exerciseType: 'pronunciation' | 'matching' | 'dictation' | 'writing' | 'catch' | 'video';
  topicName: string;
  lessonId?: string;
}

export interface SpokeProgramRef {
  id: string;
  name: string;
  nameTh?: string;
  nameEn?: string;
  isDefault?: boolean;
}

export interface SpokeClassroomRef {
  id: string;
  programId: string;
  name: string;
  nameTh?: string;
  nameEn?: string;
  isDefault?: boolean;
}

export interface SpokeCourseGroupRef {
  id: string;
  name: string;
  programId?: string;
  lessons: SpokeScheduleLessonRef[];
}

export interface SpokeScheduleDayRef {
  id: string;
  date: string;
  groupIds?: string[];
  groupId?: string;
  programId?: string;
  classroomId?: string;
}

export interface SpokeScheduleData {
  programs: SpokeProgramRef[];
  classrooms: SpokeClassroomRef[];
  groups: SpokeCourseGroupRef[];
  days: SpokeScheduleDayRef[];
}

export interface SpokeRegistrant {
  id: string;
  name: string;
  status: string;
  programId: string;
  classroomId: string;
  preferredLang?: 'ar' | 'th' | 'en';
}

export interface SpokeMatchingPair {
  id: string;
  rightText: string;
  leftText: string;
}

export interface SpokeMatchingExercise {
  id: string;
  exerciseNumber: number;
  questionText: string;
  pairs: SpokeMatchingPair[];
  inputMode?: 'voice_only' | 'both';
  durationSeconds?: number;
  lockOnMistake?: boolean;
  showMistakeFeedback?: boolean;
  allowSmartReassign?: boolean;
  allowRetry?: boolean;
  maxRetries?: number;
}

export interface SpokeMatchingSubject {
  id: string;
  subjectName: string;
  exercises: SpokeMatchingExercise[];
}

export interface SpokePronunciationItem {
  id: string;
  lessonSubject: string;
  category: string; // 'الكلمة' | 'الحرف' | 'الجملة' etc.
  audioUrl?: string;
  autoReadText?: string;
  word: string;
  meaning?: string;
  makhrajTip?: string;
  repeatCount: number;
  difficultyLevel?: 'easy' | 'medium' | 'hard' | string;
  recordingDuration: number;
  allowRetry: boolean;
  maxRetries: number;
}

export interface SpokePronunciationSubject {
  id: string;
  subjectName: string;
  items: SpokePronunciationItem[];
}

export interface SpokeWritingStep {
  id: string;
  stepNumber: number;
  title: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  audioHint?: string;
}

export interface SpokeWritingLesson {
  id: string;
  topic: string;
  category: string;
  imageUrl?: string;
  title: string;
  arabicAudioText?: string;
  repeatCount: number;
  difficulty: string;
  allowRetry: boolean;
  maxRetries: number;
  stepsData: SpokeWritingStep[];
  slotIndex: number;
  colStart?: number;
}

export interface SpokeWritingSubject {
  id: string;
  subjectName: string;
  lessons: SpokeWritingLesson[];
}

export interface SpokeDictationExercise {
  id: string;
  exerciseNumber: number;
  subjectName?: string;
  questionText: string;
  scrambledPool?: string;
  correctAnswer: string;
  settingsString?: string;
  durationSeconds?: number;
  allowRetry: boolean;
  maxRetries: number;
}

export interface SpokeDictationSubject {
  id: string;
  subjectName: string;
  exercises: SpokeDictationExercise[];
}

export type LiveExerciseType = 'matching' | 'pronunciation' | 'writing' | 'dictation';

export interface LiveExerciseConnectionAttempt {
  rightId: string;
  leftId: string;
  isCorrect: boolean;
  rightText: string;
  leftText: string;
  correctLeftText: string;
}

export type ExerciseResultVisibilityMode =
  | 'immediate'
  | 'hidden_until_reveal'
  | 'score_only_until_reveal'
  | 'always_hidden';

export interface LiveExerciseActiveState {
  roundId: string;
  exerciseType: LiveExerciseType;
  status: 'idle' | 'active' | 'closed' | 'exited';
  programId?: string;
  programName?: string;
  classroomId?: string;
  classroomName?: string;
  subjectName: string;
  exerciseNumber: number;
  questionText: string;
  pairs: SpokeMatchingPair[];
  pronunciationItem?: SpokePronunciationItem | null;
  writingLesson?: SpokeWritingLesson | null;
  dictationExercise?: SpokeDictationExercise | null;
  dictationStrictness?: 'flexible' | 'strict';
  lockOnMistake: boolean;
  showMistakeFeedback: boolean;
  allowSmartReassign: boolean;
  showResultsToStudents: boolean;
  resultVisibilityMode?: ExerciseResultVisibilityMode;
  resultsRevealed?: boolean;
  resultsRevealedAt?: number | null;
  captureSnapshot: boolean;
  syncToSpoke2: boolean;
  startedAt: number | null;
  closedAt: number | null;
  exitedAt?: number | null;
}

export function resolveExerciseStudentVisibility(ex?: LiveExerciseActiveState | null): {
  mode: ExerciseResultVisibilityMode;
  isRevealed: boolean;
  canShowScore: boolean;
  canShowDetails: boolean;
  keepClosedResultOpen: boolean;
} {
  const rawMode = ex?.resultVisibilityMode;
  const mode: ExerciseResultVisibilityMode =
    rawMode === 'hidden_until_reveal' ||
    rawMode === 'score_only_until_reveal' ||
    rawMode === 'always_hidden' ||
    rawMode === 'immediate'
      ? rawMode
      : ex?.showResultsToStudents === false
      ? 'always_hidden'
      : 'score_only_until_reveal';

  const isClosed = ex?.status === 'closed';
  const isRevealed =
    mode === 'immediate'
      ? true
      : mode === 'always_hidden'
      ? false
      : Boolean(ex?.resultsRevealed || isClosed);

  return {
    mode,
    isRevealed,
    canShowScore:
      mode === 'immediate' ||
      mode === 'score_only_until_reveal' ||
      (mode === 'hidden_until_reveal' && isRevealed),
    canShowDetails:
      mode === 'immediate' ||
      ((mode === 'hidden_until_reveal' || mode === 'score_only_until_reveal') && isRevealed),
    keepClosedResultOpen: mode !== 'always_hidden',
  };
}

export type LiveExerciseRosterSource = 'spoke_registrants' | 'settings';

export interface LiveExerciseConfigState {
  spokeWebhookUrl: string;
  rosterSource?: LiveExerciseRosterSource;
  visibilityModeByType?: Partial<Record<LiveExerciseType, ExerciseResultVisibilityMode>>;
  activeExercise: LiveExerciseActiveState;
  updatedAt?: number;
}

export interface LiveExerciseSubmissionRecord {
  id: string;
  roundId: string;
  exerciseType?: LiveExerciseType;
  studentKey: string;
  studentName: string;
  sheetNumber: string;
  subjectName: string;
  exerciseNumber: number;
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
  submittedAt: number;
}

export interface LiveDailyStudentScoreRecord {
  id: string;
  sessionId: string;
  roundId: string;
  studentKey: string;
  studentId: string;
  studentName: string;
  programId?: string;
  programName?: string;
  classroomId?: string;
  classroomName?: string;
  exerciseType: LiveExerciseType;
  subjectName: string;
  exerciseTitle: string;
  percentage: number;
  grade?: string;
  formulaString: string;
  spokeSynced?: boolean;
  submittedAt: number;
}

export interface LiveExerciseSheetRecord {
  rowIndex?: number;
  timestamp: string;
  roundId: string;
  exerciseType?: LiveExerciseType | string;
  programName?: string;
  classroomName?: string;
  subjectName: string;
  exerciseTitle: string;
  totalConnected: number;
  totalSolved: number;
  notSolvedCount: number;
  summaryText: string;
  studentsBreakdown?: string;
  notSolvedNames?: string;
  snapshotsLinks?: string;
  notes?: string;
  dailyScoresJson?: string;
}

export interface LiveAttendanceActivityLine {
  kind: 'exercise' | 'direct' | 'video' | 'quiz';
  exerciseType?: LiveExerciseType | string;
  title: string;
  scorePercent?: number | null;
  grade?: string;
  correctCount?: number;
  totalCount?: number;
  wrongCount?: number;
  answeredCount?: number;
}

export interface LiveAttendanceRecord {
  id: string;
  sessionId: string;
  dateStr: string;
  rosterSource: 'spoke_registrants' | 'settings' | 'open';
  programId: string;
  programName: string;
  classroomId: string;
  classroomName: string;
  studentKey: string;
  studentId: string;
  studentName: string;
  preferredLang?: 'ar' | 'th' | 'en';
  status: 'حاضر' | 'غائب';
  joinedAt?: number | null;
  joinedTimeStr?: string;
  exercisesSolvedCount: number;
  averageScore: number | null;
  finalEvaluation: string;
  answersDetails: string;
  telegramStatus?: string;
  directQuestionsSummary?: string; // Column 15: الأسئلة المباشرة
  videoQuestionsSummary?: string;  // Column 16: أسئلة الفيديو
  quizSummary?: string;            // Column 17: تحدي الكويز
  finalResultSummary?: string;     // Column 18: الناتج النهائي
  activityLines?: LiveAttendanceActivityLine[];
  updatedAt: number;
}

// ==========================================
// --- GEMINI API USAGE & QUOTA MONITOR ---
// ==========================================

export type GeminiFeatureKey = 'pronunciation' | 'writing' | 'translation' | 'tts' | 'other';

export interface GeminiModelUsageStats {
  model: string;
  requests: number;
  successCount: number;
  error429Count: number;
  errorOtherCount: number;
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  lastUsedAt?: number;
  last429At?: number;
  lastErrorMessage?: string;
}

export interface GeminiFeatureUsageStats {
  feature: GeminiFeatureKey;
  requests: number;
  successCount: number;
  error429Count: number;
  totalTokens: number;
  cacheHits: number;
}

export interface GeminiRecentErrorItem {
  timestamp: number;
  model: string;
  feature: GeminiFeatureKey;
  statusCode: number;
  message: string;
}

export interface GeminiDailyUsageSnapshot {
  dateKey: string;
  updatedAt: number;
  totalRequests: number;
  totalSuccess: number;
  total429Errors: number;
  totalOtherErrors: number;
  totalPromptTokens: number;
  totalCandidatesTokens: number;
  totalTokens: number;
  totalCacheSaved: number;
  models: Record<string, GeminiModelUsageStats>;
  features: Record<string, GeminiFeatureUsageStats>;
  recentErrors: GeminiRecentErrorItem[];
}

export interface GeminiUsageLimitsConfig {
  planTier: 'free' | 'paid';
  dailyLimits: Record<string, number>;
  updatedAt: number;
}

export interface GeminiUsageReportResponse {
  success: boolean;
  daily?: GeminiDailyUsageSnapshot;
  config?: GeminiUsageLimitsConfig;
  msUntilReset?: number;
  hasApiKeyConfigured?: boolean;
  hasGroqKeyConfigured?: boolean;
  error?: string;
}

// ==========================================
// --- COURSE ARCHIVE & CLEAN RESET ---
// ==========================================

export interface AttendanceArchiveRecord {
  archiveId: string;
  rowIndex?: number;
  archivedAt: string;       // Col 1 in أرشيف_الحضور
  courseLabel: string;      // Col 2 in أرشيف_الحضور
  dateStr: string;          // Col 3
  sessionId: string;        // Col 4
  rosterSource: string;     // Col 5
  programName: string;      // Col 6
  classroomName: string;    // Col 7
  studentId: string;        // Col 8
  studentName: string;      // Col 9
  status: 'حاضر' | 'غائب' | string; // Col 10
  joinedTimeStr: string;    // Col 11
  exercisesSolvedCount: number; // Col 12
  averageScore: number | null;  // Col 13
  finalEvaluation: string;  // Col 14
  answersDetails: string;   // Col 15
  telegramStatus: string;   // Col 16
  directQuestionsSummary: string; // Col 17 (الأسئلة المباشرة - Answers-Live)
  videoQuestionsSummary: string;  // Col 18 (أسئلة الفيديو - Answers-T)
  quizSummary: string;            // Col 19 (تحدي الكويز - Answers-Qui)
  finalResultSummary: string;     // Col 20 (الناتج النهائي)
}

export type ArchiveCourseStepKey =
  | 'prepare_summaries'
  | 'sync_spoke2'
  | 'archive_sheet'
  | 'clear_sheets'
  | 'cleanup_firestore';

export type ArchiveCourseStepState = 'pending' | 'running' | 'done' | 'skipped' | 'error';

export interface ArchiveCourseStepProgress {
  key: ArchiveCourseStepKey;
  label: string;
  status: ArchiveCourseStepState;
  detail?: string;
}

export interface ArchiveCourseOptions {
  courseLabel: string;
  enableSpoke2Sync: boolean;
  enableSheetArchive: boolean;
  enableSheetClear: boolean;
  enableFirestoreCleanup: boolean;
  startFromStep?: ArchiveCourseStepKey;
}



