import { 
  WordData, AdminQuestionRow, AdminAnswerRow, Question, AdminQuestionItem, 
  HeaderNavButton, HeaderConfig, StudentCorrection,
  TelegramConfig, TelegramTemplateItem, TelegramUserBinding, TelegramBroadcastMessage,
  LiveQuestionItem, LiveLessonRow, LiveAnswerRecord, LiveSessionState, LiveStudentAnswerSubmission,
  LiveDirectQuestionItem, LiveDirectLessonRow, LiveDirectAnswerRecord, LivePdfItem,
  QuizQuestionItem, QuizLessonRow, QuizAnswerRecord, QuizActiveState, QuizStudentProgress,
  ScriptSubtitleLine, LiveSubtitleState, AdminSheetUser, AdminAccessConfig, HeaderHomeSection, VoteSheetRecord,
  SpokeScheduleData, SpokeMatchingSubject, SpokeMatchingExercise, SpokePronunciationItem, SpokePronunciationSubject, SpokeWritingStep, SpokeWritingLesson, SpokeWritingSubject, SpokeDictationExercise, SpokeDictationSubject, SpokeRegistrant, SpokeTelegramUser, LiveExerciseSheetRecord, LiveAttendanceRecord, AttendanceArchiveRecord, GeminiUsageReportResponse, normalizeArabicText
} from './types';
import {
  getAdminAccessConfig,
  saveAdminAccessConfig,
} from './lib/firebaseLiveService';

// الرابط الافتراضي المعتمد حالياً — عند استخراج رابط جديد، غيّر هذا السطر فقط
export const DEFAULT_WEB_APP_URL =
  'https://script.google.com/macros/s/AKfycbyWtS07G55Qq9y6wsS5giRRQlok6U4aqxf11zxGJO3WLm4Vjhk2yGK9hd93IYdQaJyZ6Q/exec';

// قائمة الروابط القديمة لاستبدالها تلقائياً إذا كانت مخزنة مسبقاً في ذاكرة متصفح المستخدم
const LEGACY_WEB_APP_URL_IDS = [
  'AKfycbxjUvAgzyEi2TGLxdDzXhJA0rWrTa8yQYh-b5CQukZvU8mjWPNStZQDk7IlIWXskf2ULg',
  'AKfycbwNv7aLBgsQ72d9SCVA1tfW-kdglU_e8D_Dicfgii1wEaXQquA0zkq2y01JsuYvxr1arQ',
  'AKfycbwakS_2H_RJGQSy6tUhWQ17S8gpoidY1fFc_Id234ubTFKuzA0k6_qa-DaeCGdbvYpwWg',
  'AKfycbyBL4Qjs9PgKVHuO9lLv-IriRtblaqw_Hrlie4-BProdWidMUyEdKu61GQalCsBfXYL',
  'AKfycbyknTX-0c1ruEMyHwIgEz7Iyoe2Qlg63f2MM1zHf2TSAfC-r-Ch-K1imfNasgj944FAaQ',
];

// Helper to get Web App URL from localStorage or environment variables
export function getWebAppUrl(): string {
  // 1. Check localStorage first (allows individual overrides / testing)
  const localUrl = localStorage.getItem('webAppUrl');
  if (localUrl && localUrl.trim().length > 0) {
    const trimmedLocal = localUrl.trim();
    if (LEGACY_WEB_APP_URL_IDS.some((legacyId) => trimmedLocal.includes(legacyId))) {
      localStorage.setItem('webAppUrl', DEFAULT_WEB_APP_URL);
      return DEFAULT_WEB_APP_URL;
    }
    return trimmedLocal;
  }

  // 2. Check Vite Environment Variable (perfect for production deployment like Vercel)
  const envUrl = (import.meta as any).env?.VITE_WEB_APP_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim();
  }

  // 3. Default fallback hardcoded URL
  return DEFAULT_WEB_APP_URL;
}

// Check if the API URL is configured
export function isApiConfigured(): boolean {
  return getWebAppUrl().trim().length > 0;
}

// Simple fetch wrapper that handles CORS for Google Apps Script
async function fetchGas(params: Record<string, string>, method: 'GET' | 'POST' = 'GET', postBody?: any) {
  const baseUrl = getWebAppUrl().trim();
  if (!baseUrl) {
    throw new Error('لم يتم تكوين رابط API الخاص بـ Google Sheet بعد.');
  }

  // Construct query string for GET parameters or action specification
  const urlParams = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    urlParams.append(key, value);
  });

  const url = `${baseUrl}?${urlParams.toString()}`;

  const options: RequestInit = {
    method: method,
    redirect: 'follow', // Crucial for GAS Web App redirects
  };

  if (method === 'POST' && postBody) {
    // To avoid CORS preflight (OPTIONS) requests which GAS does not support,
    // we send the content as text/plain. The backend will parse it as JSON.
    options.body = JSON.stringify(postBody);
    options.headers = {
      'Content-Type': 'text/plain;charset=utf-8',
    };
  }

  try {
    const response = await fetch(url, options);
    if (!response.ok) {
      throw new Error(`خطأ في خادم Google Apps Script: ${response.statusText}`);
    }
    const data = await response.json();
    return data;
  } catch (error: any) {
    console.warn('GAS API Fetch Warning:', error?.message || error);
    throw new Error(error.message || 'فشل الاتصال بخادم Google Sheets. يرجى التحقق من الرابط والاتصال.');
  }
}

// 1. Authenticate / Login Student
export async function loginStudent(username: string, sheetNumber: string, deviceId: string, coords: { lat: number | null, lng: number | null }) {
  return fetchGas({ action: 'loginUser' }, 'POST', {
    username,
    sheet_number: sheetNumber,
    deviceId,
    lat: coords.lat,
    lng: coords.lng,
  });
}

// 1b. Verify Student in Settings sheet (Column Z: Registration/Sheet, Column AA: Username, Column AB: Status)
// Also records device ID and geolocation in Columns AE..AX
export async function verifyStudentInSettings(
  username: string, 
  sheetNumber?: string,
  deviceId?: string,
  coords?: { lat: number | null; lng: number | null }
): Promise<{ success: boolean; message?: string }> {
  if (!isApiConfigured()) {
    return { success: true };
  }
  const cleanUser = (username || '').trim();
  const cleanSheet = (sheetNumber || '').trim();
  if (!cleanUser) {
    return { success: false, message: 'خطأ في الاسم ورقم التسجيل، يجب التواصل مع الإدارة' };
  }

  const effectiveDeviceId = deviceId || (typeof localStorage !== 'undefined' ? localStorage.getItem('deviceId') : null) || 'dev_' + Date.now();
  const latVal = coords?.lat ?? null;
  const lngVal = coords?.lng ?? null;

  try {
    // 1. Call loginUser action which checks Settings and writes deviceId + location
    const resLogin = await fetchGas({
      action: 'loginUser',
      username: cleanUser,
      sheet_number: cleanSheet,
      deviceId: effectiveDeviceId,
    }, 'POST', {
      username: cleanUser,
      sheet_number: cleanSheet,
      deviceId: effectiveDeviceId,
      lat: latVal,
      lng: lngVal,
    });
    if (resLogin && typeof resLogin.success === 'boolean') {
      return {
        success: resLogin.success,
        message: resLogin.message
      };
    }
  } catch (err1: any) {
    const msg1 = err1?.message || '';
    if (msg1.includes('غير صحيح') || msg1.includes('غير مسجل') || msg1.includes('منع') || msg1.includes('تعطيل') || msg1.includes('خطأ') || msg1.includes('خطاء')) {
      return { success: false, message: msg1 };
    }
  }

  try {
    // 2. Fallback to verifyStudent action
    const resVerify = await fetchGas({
      action: 'verifyStudent',
      username: cleanUser,
      sheet_number: cleanSheet,
      sheetNumber: cleanSheet,
      deviceId: effectiveDeviceId,
      lat: latVal ? String(latVal) : '',
      lng: lngVal ? String(lngVal) : '',
    });
    if (resVerify && typeof resVerify.success === 'boolean') {
      return {
        success: resVerify.success,
        message: resVerify.message
      };
    }
  } catch (err2: any) {
    const msg2 = err2?.message || '';
    if (msg2.includes('تعطيل') || msg2.includes('منع')) {
      return { success: false, message: 'تم تعطيل دخول هذا الحساب، يرجى التواصل مع الإدارة' };
    }
    return { success: false, message: 'خطأ في الاسم ورقم التسجيل، يجب التواصل مع الإدارة' };
  }

  // Strict enforcement: in restricted mode, if student is not found or verified, fail
  return { success: false, message: 'خطأ في الاسم ورقم التسجيل، يجب التواصل مع الإدارة' };
}

// Helper to clean string & remove weird symbols / URL encoding
function cleanString(str: any): string {
  if (str === null || str === undefined) return '';
  let s = String(str).trim();
  if (s === 'undefined' || s === 'null') return '';
  if (s.includes('%')) {
    try {
      s = decodeURIComponent(s);
    } catch (e) {}
  }
  return s.trim();
}

export function sanitizeQuestionOptions(options: any): string[] {
  if (!options) return [];
  let rawList: string[] = [];
  if (Array.isArray(options)) {
    rawList = options.map(cleanString);
  } else {
    rawList = [cleanString(options)];
  }

  const result: string[] = [];
  for (const item of rawList) {
    if (!item || item === 'نص' || item === 'undefined' || item === 'NONE') continue;
    const parts = item
      .split(/[,;|\n\r،]/)
      .map(s => cleanString(s))
      .filter(s => s.length > 0 && s !== 'نص' && s !== 'undefined' && s !== 'NONE');
    result.push(...parts);
  }
  return result;
}

export function sanitizeQuestions<T extends { question?: string; text?: string; time?: number; image?: string; videoUrl?: string; options?: any; correctAnswer?: string; slotIndex?: number }>(qs?: T[]): T[] {
  if (!qs || !Array.isArray(qs)) return [];

  const cleaned: T[] = [];
  const seenSignatures = new Set<string>();

  for (const q of qs) {
    if (!q) continue;

    let qText = cleanString(q.question || q.text);
    const img = cleanString(q.image || q.videoUrl);
    const timeVal = typeof q.time === 'number' ? q.time : (parseFloat(String(q.time)) || 0);
    const opts = sanitizeQuestionOptions(q.options);

    // If qText is a placeholder like "NONE", "EMPTY", "-", "فارغ", treat as empty
    const lowerText = qText.toLowerCase();
    if (['none', 'empty', '-', 'فارغ', 'لا يوجد', 'null', 'undefined'].includes(lowerText)) {
      qText = '';
    }

    // Filter out completely empty question slots
    if (!qText && !img && opts.length === 0 && timeVal === 0) {
      continue;
    }

    // Deduplicate questions based on unique signature
    const signature = `${timeVal}_${qText.toLowerCase()}_${img.toLowerCase()}_${opts.join('|').toLowerCase()}`;
    if (seenSignatures.has(signature)) {
      continue;
    }
    seenSignatures.add(signature);

    const cleanedQ: any = {
      ...q,
      question: qText,
      image: img,
      time: timeVal,
      options: q.options,
      correctAnswer: cleanString(q.correctAnswer)
    };

    cleaned.push(cleanedQ as T);
  }

  return cleaned;
}

export function getQuestionSignature(q: any): string {
  if (!q) return '';
  const qText = cleanString(q.question || q.text).toLowerCase();
  const img = cleanString(q.image || q.videoUrl).toLowerCase();
  const timeVal = typeof q.time === 'number' ? q.time : (parseFloat(String(q.time)) || 0);
  const opts = sanitizeQuestionOptions(q.options).join('|').toLowerCase();
  const ans = cleanString(q.correctAnswer).toLowerCase();
  return `${timeVal}_${qText}_${img}_${opts}_${ans}`;
}

export function sanitizeLessonQuestions(questions?: any[], audioQuestions?: any[]): { cleanQuestions: any[]; cleanAudioQuestions: any[] } {
  const cleanAudio = sanitizeQuestions(audioQuestions || []);
  const audioSignatures = new Set(
    cleanAudio
      .map(getQuestionSignature)
      .filter(sig => sig.replace(/^[0_]*$/, '').length > 0)
  );

  const rawVideo = sanitizeQuestions(questions || []);
  const cleanVideo = rawVideo.filter(vq => {
    const sig = getQuestionSignature(vq);
    if (!sig || sig.replace(/^[0_]*$/, '').length === 0) return false;
    return !audioSignatures.has(sig);
  });

  return { cleanQuestions: cleanVideo, cleanAudioQuestions: cleanAudio };
}

export function prepareQuestionsForSaving(qs?: any[], targetCount: number = 15): AdminQuestionItem[] {
  const sanitized = sanitizeQuestions(qs || []);
  const padded: AdminQuestionItem[] = [];

  for (let i = 0; i < targetCount; i++) {
    if (i < sanitized.length) {
      const q = sanitized[i];
      padded.push({
        slotIndex: i + 1,
        time: typeof q.time === 'number' ? q.time : (parseFloat(String(q.time)) || 0),
        image: q.image || '',
        question: q.question || '',
        options: Array.isArray(q.options) ? q.options.join(', ') : (q.options || ''),
        correctAnswer: q.correctAnswer || ''
      });
    } else {
      // Send explicit clear placeholder 'NONE' so GAS & Google Sheets overwrite old duplicate values in these cells!
      padded.push({
        slotIndex: i + 1,
        time: 0,
        image: '',
        question: '',
        options: '',
        correctAnswer: ''
      });
    }
  }

  return padded;
}

// Helper to map AdminQuestionItem to Question
function mapAdminQuestionsToQuestions(qs?: AdminQuestionItem[]): Question[] {
  if (!qs || !Array.isArray(qs)) return [];
  const sanitized = sanitizeQuestions(qs);
  return sanitized.map(q => ({
    slotIndex: q.slotIndex,
    time: typeof q.time === 'number' ? q.time : (parseFloat(String(q.time)) || 0),
    image: q.image || '',
    question: q.question || '',
    options: Array.isArray(q.options) ? q.options : sanitizeQuestionOptions(q.options),
    correctAnswer: q.correctAnswer || ''
  }));
}

export interface GeneralAutoScheduleConfig {
  selectedDays: number[];
  autoStartDate: string;
  lessonsPerDay: number;
  autoHideMode: 'days' | 'unifiedDate' | 'none';
  autoExpireAfterDays: number | string;
  autoUnifiedEndDate: string;
}

export function getGeneralAutoScheduleConfig(): GeneralAutoScheduleConfig | null {
  try {
    const raw = localStorage.getItem('generalAutoScheduleConfig');
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function saveGeneralAutoScheduleConfig(config: GeneralAutoScheduleConfig) {
  try {
    localStorage.setItem('generalAutoScheduleConfig', JSON.stringify(config));
  } catch (e) {}
}

export interface StudentCustomScheduleItem {
  word: string;
  comment?: string;
  startDate: string;
  endDate: string;
  expireAfterDays?: number | string;
}

export interface StudentCustomScheduleData {
  username: string;
  sheetNumber?: string;
  updatedAt: string;
  config: {
    selectedDays: number[];
    startDate: string;
    lessonsPerDay: number;
    autoHideMode: 'days' | 'unifiedDate' | 'none';
    autoExpireAfterDays: number | string;
    autoUnifiedEndDate: string;
  };
  schedule: StudentCustomScheduleItem[];
}

export function getStudentCustomSchedulesMap(): Record<string, StudentCustomScheduleData> {
  try {
    const raw = localStorage.getItem('studentCustomSchedules');
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

export function saveStudentCustomSchedule(username: string, data: StudentCustomScheduleData) {
  const map = getStudentCustomSchedulesMap();
  const key = username.trim().toLowerCase();
  map[key] = data;
  if (data.sheetNumber && data.sheetNumber.trim()) {
    map[data.sheetNumber.trim().toLowerCase()] = data;
  }
  localStorage.setItem('studentCustomSchedules', JSON.stringify(map));
}

export function deleteStudentCustomSchedule(username: string, sheetNumber?: string) {
  const map = getStudentCustomSchedulesMap();
  const key = username.trim().toLowerCase();
  delete map[key];
  if (sheetNumber && sheetNumber.trim()) {
    delete map[sheetNumber.trim().toLowerCase()];
  }
  localStorage.setItem('studentCustomSchedules', JSON.stringify(map));
}

export function applyStudentCustomScheduleOverrides(lessons: WordData[], username?: string, sheetNumber?: string): WordData[] {
  if (!username && !sheetNumber) return lessons;
  const map = getStudentCustomSchedulesMap();
  let studentData: StudentCustomScheduleData | undefined;
  if (username && username.trim()) {
    studentData = map[username.trim().toLowerCase()];
  }
  if (!studentData && sheetNumber && sheetNumber.trim()) {
    studentData = map[sheetNumber.trim().toLowerCase()];
  }
  if (!studentData || !studentData.schedule || studentData.schedule.length === 0) {
    return lessons;
  }

  return lessons.map((lesson, idx) => {
    const match = studentData.schedule.find(
      s => (s.comment && lesson.comment && s.comment.trim() === lesson.comment.trim()) ||
           (s.word && lesson.word && s.word.trim() === lesson.word.trim())
    ) || studentData.schedule[idx];

    if (match) {
      return {
        ...lesson,
        startDate: match.startDate !== undefined ? match.startDate : lesson.startDate,
        endDate: match.endDate !== undefined ? match.endDate : lesson.endDate,
        expireAfterDays: match.expireAfterDays !== undefined ? match.expireAfterDays : lesson.expireAfterDays,
      };
    }
    return lesson;
  });
}

// 2. Fetch Lessons / Words
export async function fetchLessons(sheetName: string, username?: string): Promise<WordData[]> {
  let lessons: WordData[] = [];
  if (!isApiConfigured()) {
    const local = localStorage.getItem('mockAdminQuestions');
    if (local) {
      try {
        const adminQs: AdminQuestionRow[] = JSON.parse(local);
        lessons = adminQs.map(q => ({
          word: q.word,
          fullSound: '',
          letterSounds: [],
          image: q.image || '',
          comment: q.comment || '',
          explainSound: q.explainSound || '',
          youtubeUrl: q.youtubeUrl || '',
          showResult: (q.showResult as 'نعم' | 'لا') || 'نعم',
          totalQuestionsCount: q.totalQuestionsCount || 15,
          defaultRetryResetCount: q.defaultRetryResetCount || 1,
          retryResetCount: q.defaultRetryResetCount || 1,
          instruction: q.instruction || '',
          allowRecording: (q.allowRecording as 'نعم' | 'لا' | '') || '',
          maxRecordingTime: q.maxRecordingTime || 0,
          retryCount: q.retryCount || 0,
          completed: '' as const,
          showPrevButton: q.showPrevButton || '',
          allowUpload: (q.allowUpload as 'نعم' | 'لا' | '') || '',
          startDate: q.startDate || '',
          endDate: q.endDate || '',
          expireAfterDays: q.expireAfterDays !== undefined ? q.expireAfterDays : '',
          questions: mapAdminQuestionsToQuestions(q.questions),
          audioQuestions: mapAdminQuestionsToQuestions(q.audioQuestions)
        }));
      } catch (e) {}
    } else {
      lessons = [
        {
          word: 'الدرس الأول - الحروف',
          fullSound: 'https://example.com/audio1.mp3',
          letterSounds: [],
          image: 'https://images.unsplash.com/photo-1546410531-bb4caa6b424d?w=800',
          comment: 'L1',
          explainSound: '',
          youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          showResult: 'نعم',
          instruction: '',
          allowRecording: '',
          maxRecordingTime: 0,
          retryCount: 0,
          completed: '',
          showPrevButton: '',
          allowUpload: '',
          retryResetCount: 1,
          questions: [],
          audioQuestions: [],
          startDate: '',
          endDate: ''
        }
      ];
    }
  } else {
    const params: Record<string, string> = { action: 'getWords', sheetName };
    if (username) {
      params.username = username;
    }
    const response = await fetchGas(params);
    if (Array.isArray(response)) {
      lessons = (response as WordData[]).map(lesson => ({
        ...lesson,
        questions: mapAdminQuestionsToQuestions(lesson.questions as any),
        audioQuestions: mapAdminQuestionsToQuestions(lesson.audioQuestions as any)
      }));
    }
  }

  return applyStudentCustomScheduleOverrides(lessons, username, sheetName);
}

// 3. Save Question Answer (from YouTube Video or Explanation Audio)
export async function saveQuestionAnswer(payload: {
  sheet_number: string;
  username: string;
  word: string;
  youtubeUrl: string;
  question: string;
  selectedAnswer: string;
  isCorrect: boolean | null;
  timestamp: string;
  type: 'video' | 'audio';
  questionIndex: number;
  comment: string;
  explainSound: string;
}) {
  return fetchGas({ action: 'saveAnswer' }, 'POST', payload);
}

// 4. Retrieve Full Audio Listening Score
export async function getFullAudioListeningScore(comment: string, sheetNumber: string, username: string, word?: string): Promise<number> {
  const params: Record<string, string> = {
    action: 'getFullAudioScore',
    comment,
    sheet_number: sheetNumber,
    username,
  };
  if (word) params.word = word;
  const res = await fetchGas(params);
  return res && typeof res.score === 'number' ? res.score : 0;
}

// 5. Save Full Audio Listening Score (100% when completed)
export async function saveFullAudioListeningScore(payload: {
  sheet_number: string;
  username: string;
  word: string;
  score: number;
  timestamp: string;
  comment: string;
}) {
  return fetchGas({ action: 'saveFullAudioScore' }, 'POST', payload);
}

// 6. Retrieve Letter Sound Listening Score
export async function getLetterListeningScore(comment: string, sheetNumber: string, username: string, word?: string): Promise<number> {
  const params: Record<string, string> = {
    action: 'getLetterListenScore',
    comment,
    sheet_number: sheetNumber,
    username,
  };
  if (word) params.word = word;
  const res = await fetchGas(params);
  return res && typeof res.score === 'number' ? res.score : 0;
}

// 7. Save Letter Sound Listening Score
export async function saveLetterListeningScore(payload: {
  sheet_number: string;
  username: string;
  word: string;
  score: number;
  timestamp: string;
  comment: string;
}) {
  return fetchGas({ action: 'saveLetterListenScore' }, 'POST', payload);
}

// 8. Retrieve Saved Recording Link
export async function getSavedRecordingLink(comment: string, sheetNumber: string, username: string, word?: string): Promise<string> {
  const params: Record<string, string> = {
    action: 'getRecordingLink',
    comment,
    sheet_number: sheetNumber,
    username,
  };
  if (word) params.word = word;
  const res = await fetchGas(params);
  return res && res.link ? res.link : '';
}

// 9. Retrieve Saved Image Link
export async function getSavedImageLink(comment: string, sheetNumber: string, username: string, word?: string): Promise<string> {
  const params: Record<string, string> = {
    action: 'getImageLink',
    comment,
    sheet_number: sheetNumber,
    username,
  };
  if (word) params.word = word;
  const res = await fetchGas(params);
  return res && res.link ? res.link : '';
}

// 10. Upload Camera Photo / Image File (returns Drive file URL)
export async function uploadImage(payload: {
  base64Data: string;
  mimeType: string;
  word: string;
  username: string;
  sheet_number: string;
  comment?: string;
}) {
  return fetchGas({ action: 'uploadImageFromBase64' }, 'POST', payload);
}

// 11. Upload Recorded Audio / Audio File (returns Drive file URL)
export async function uploadRecording(payload: {
  base64Data: string;
  mimeType: string;
  word: string;
  username: string;
  sheet_number: string;
  comment?: string;
}) {
  return fetchGas({ action: 'uploadRecordingFromBase64' }, 'POST', payload);
}

// 12. Save Uploaded Image Link metadata to Answers sheet
export async function saveImageLinkMetadata(payload: {
  sheet_number: string;
  username: string;
  comment: string;
  link: string;
  timestamp: string;
}) {
  return fetchGas({ action: 'saveImageLink' }, 'POST', payload);
}

// 13. Save Uploaded Recording Link metadata to Answers sheet
export async function saveRecordingLinkMetadata(payload: {
  sheet_number: string;
  username: string;
  comment: string;
  link: string;
  timestamp: string;
}) {
  return fetchGas({ action: 'saveRecordingLink' }, 'POST', payload);
}

// 14. Mark Lesson Completed in Answers sheet
export async function markLessonCompleted(sheetName: string, lessonIndex: number, username: string, comment?: string) {
  return fetchGas({ action: 'markLessonCompleted' }, 'POST', { sheetName, lessonIndex, username, comment });
}

// 15. Re-open Lesson for Student in Answers sheet
export async function unmarkLessonCompleted(sheetName: string, lessonIndex: number, username?: string, comment?: string) {
  return fetchGas({ action: 'unmarkLessonCompleted' }, 'POST', { sheetName, lessonIndex, username, comment });
}

// 16. Reset State when Student navigates back early without completing
export async function resetToCompleted(sheetName: string, lessonIndex: number, username?: string, comment?: string) {
  return fetchGas({ action: 'resetToCompleted' }, 'POST', { sheetName, lessonIndex, username, comment });
}

// 17. Decrement Student's Lesson Retry Counts
export async function decrementRetryCount(sheetName: string, lessonIndex: number, username?: string, comment?: string) {
  return fetchGas({ action: 'decrementRetryCount' }, 'POST', { sheetName, lessonIndex, username, comment });
}

// 18. Admin: Fetch all questions/lessons from Questions sheet
export async function fetchAdminQuestions(): Promise<AdminQuestionRow[]> {
  if (!isApiConfigured()) {
    const local = localStorage.getItem('mockAdminQuestions');
    if (local) {
      try {
        const parsed = JSON.parse(local);
        return (parsed as AdminQuestionRow[]).map(q => {
          const { cleanQuestions, cleanAudioQuestions } = sanitizeLessonQuestions(q.questions, q.audioQuestions);
          return {
            ...q,
            questions: cleanQuestions,
            audioQuestions: cleanAudioQuestions
          };
        });
      } catch (e) {}
    }
    const initial: AdminQuestionRow[] = [
      {
        rowIndex: 2,
        word: 'الدرس الأول - الحروف',
        comment: 'L1',
        youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        showResult: 'نعم',
        totalQuestionsCount: 15,
        defaultRetryResetCount: 1,
        startDate: '',
        endDate: '',
        expireAfterDays: '',
        questions: [],
        audioQuestions: []
      }
    ];
    localStorage.setItem('mockAdminQuestions', JSON.stringify(initial));
    return initial;
  }
  const response = await fetchGas({ action: 'getAdminQuestions' });
  if (Array.isArray(response)) {
    return (response as AdminQuestionRow[]).map(q => {
      const { cleanQuestions, cleanAudioQuestions } = sanitizeLessonQuestions(q.questions, q.audioQuestions);
      return {
        ...q,
        questions: cleanQuestions,
        audioQuestions: cleanAudioQuestions
      };
    });
  }
  return [];
}

// 19. Admin: Save or Add question/lesson in Questions sheet
export async function saveAdminQuestion(payload: AdminQuestionRow) {
  const { cleanQuestions, cleanAudioQuestions } = sanitizeLessonQuestions(payload.questions, payload.audioQuestions);
  const sanitizedPayload: AdminQuestionRow = {
    ...payload,
    questions: cleanQuestions,
    audioQuestions: cleanAudioQuestions
  };

  if (!isApiConfigured()) {
    const questions = await fetchAdminQuestions();
    let updated = [...questions];
    if (sanitizedPayload.rowIndex && sanitizedPayload.rowIndex > 1) {
      const idx = updated.findIndex(q => q.rowIndex === sanitizedPayload.rowIndex);
      if (idx !== -1) {
        updated[idx] = { ...sanitizedPayload };
      } else {
        updated.push({ ...sanitizedPayload });
      }
    } else if (sanitizedPayload.comment) {
      const idx = updated.findIndex(q => q.comment && q.comment.trim() === sanitizedPayload.comment.trim());
      if (idx !== -1) {
        updated[idx] = { ...sanitizedPayload, rowIndex: updated[idx].rowIndex };
      } else {
        const maxRow = updated.reduce((max, q) => Math.max(max, q.rowIndex || 1), 1);
        const newRowIndex = maxRow + 1;
        updated.push({ ...sanitizedPayload, rowIndex: newRowIndex });
      }
    } else {
      const maxRow = updated.reduce((max, q) => Math.max(max, q.rowIndex || 1), 1);
      const newRowIndex = maxRow + 1;
      updated.push({ ...sanitizedPayload, rowIndex: newRowIndex });
    }
    localStorage.setItem('mockAdminQuestions', JSON.stringify(updated));
    return { success: true };
  }

  // When sending to Google Apps Script (GAS), pad questions to 15 slots and audio to 2 slots
  // to force GAS to clear any old duplicated columns in Google Sheets!
  const gasPayload: AdminQuestionRow = {
    ...payload,
    questions: prepareQuestionsForSaving(cleanQuestions, 15),
    audioQuestions: prepareQuestionsForSaving(cleanAudioQuestions, 2)
  };

  return fetchGas({ action: 'saveAdminQuestion' }, 'POST', gasPayload);
}

// 19b. Admin: Save batch of questions/lessons
export async function saveBatchAdminQuestions(payloadList: AdminQuestionRow[]) {
  const sanitizedList = payloadList.map(item => {
    const { cleanQuestions, cleanAudioQuestions } = sanitizeLessonQuestions(item.questions, item.audioQuestions);
    return {
      ...item,
      questions: cleanQuestions,
      audioQuestions: cleanAudioQuestions
    };
  });

  if (!isApiConfigured()) {
    localStorage.setItem('mockAdminQuestions', JSON.stringify(sanitizedList));
    return { success: true };
  }

  // Send each question update with padded 15 slots so GAS overwrites trailing columns in Sheets
  for (const item of payloadList) {
    const { cleanQuestions, cleanAudioQuestions } = sanitizeLessonQuestions(item.questions, item.audioQuestions);
    const gasItem: AdminQuestionRow = {
      ...item,
      questions: prepareQuestionsForSaving(cleanQuestions, 15),
      audioQuestions: prepareQuestionsForSaving(cleanAudioQuestions, 2)
    };
    await fetchGas({ action: 'saveAdminQuestion' }, 'POST', gasItem);
  }
  return { success: true };
}

// 20. Admin: Delete question/lesson row from Questions sheet
export async function deleteAdminQuestion(payload: { rowIndex?: number; comment?: string }) {
  if (!isApiConfigured()) {
    const questions = await fetchAdminQuestions();
    const updated = questions.filter(q => {
      if (payload.rowIndex && q.rowIndex === payload.rowIndex) return false;
      if (payload.comment && q.comment === payload.comment) return false;
      return true;
    });
    localStorage.setItem('mockAdminQuestions', JSON.stringify(updated));
    return { success: true };
  }
  return fetchGas({ action: 'deleteAdminQuestion' }, 'POST', payload);
}

// 21. Admin: Fetch all student answers from Answers sheet
export async function fetchAdminAnswers(): Promise<AdminAnswerRow[]> {
  if (!isApiConfigured()) {
    const local = localStorage.getItem('mockAdminAnswers');
    if (local) {
      try { return JSON.parse(local); } catch (e) {}
    }
    const initial: AdminAnswerRow[] = [
      {
        rowIndex: 2,
        sheetNumber: '1',
        username: 'أحمد علي',
        comment: 'L1',
        videoAnswersResult: '15/15',
        audioAnswersResult: '2/2',
        finalFormula: '15/15 + 2/2',
        finalResult: '100%',
        audioUploadCount: 1,
        imageUploadCount: 1,
        completed: 'تم',
        retryResetCount: 1
      }
    ];
    localStorage.setItem('mockAdminAnswers', JSON.stringify(initial));
    return initial;
  }
  const response = await fetchGas({ action: 'getAdminAnswers' });
  if (Array.isArray(response)) {
    return response as AdminAnswerRow[];
  }
  return [];
}

// 22. Admin: Update student data in Answers sheet
export async function updateAdminAnswer(payload: {
  rowIndex: number;
  sheetNumber?: string;
  username?: string;
  comment?: string;
  videoAnswersResult?: string;
  audioAnswersResult?: string;
  finalResult?: string;
  audioUploadCount?: number | string;
  imageUploadCount?: number | string;
  completed?: string;
  retryResetCount?: number | null;
}) {
  if (!isApiConfigured()) {
    const answers = await fetchAdminAnswers();
    const updated = answers.map(a => {
      if (a.rowIndex === payload.rowIndex) {
        return { ...a, ...payload };
      }
      return a;
    });
    localStorage.setItem('mockAdminAnswers', JSON.stringify(updated));
    return { success: true };
  }
  return fetchGas({ action: 'updateAdminAnswer' }, 'POST', payload);
}

// Helper to format image URLs (including converting Google Drive share links to embeddable links)
export function formatDriveImageUrl(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';

  // Handle Google Drive file link: https://drive.google.com/file/d/FILE_ID/view...
  const matchFileD = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (matchFileD && matchFileD[1]) {
    return `https://lh3.googleusercontent.com/d/${matchFileD[1]}`;
  }

  // Handle Google Drive open/id link: https://drive.google.com/open?id=FILE_ID or ?id=FILE_ID
  const matchId = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (matchId && matchId[1]) {
    return `https://lh3.googleusercontent.com/d/${matchId[1]}`;
  }

  return trimmed;
}

function sanitizeHeaderCellString(v: any): string {
  if (v === null || v === undefined) return '';
  const s = String(v).trim();
  if (!s || s.toLowerCase() === 'undefined' || s.toLowerCase() === 'null') return '';
  return s;
}

// 23. Fetch Dynamic Header Configuration from 'header' sheet tab
export function parseHeaderResponse(res: any): HeaderConfig {
  if (!res) return {};

  // Case A: Response is an Object (e.g. { title, subtitle, logoUrl, loginLogoUrl, buttons, homeSections, socials })
  if (typeof res === 'object' && !Array.isArray(res)) {
    const title = res.title || res.B2 || res.b2 || res.subject || '';
    const subtitle = res.subtitle || res.B3 || res.b3 || res.description || '';
    const logoUrl = formatDriveImageUrl(res.logoUrl || res.logo || res.C2 || res.c2 || '');
    const heroImageUrl = formatDriveImageUrl(res.heroImageUrl || res.C3 || res.c3 || '');
    const loginLogoUrl = formatDriveImageUrl(res.loginLogoUrl || res.D2 || res.d2 || '');

    let buttons: HeaderNavButton[] = [];
    if (Array.isArray(res.buttons)) {
      buttons = res.buttons
        .filter((b: any) => b && (b.url || b.link) && String(b.url || b.link).trim().length > 0)
        .map((b: any) => ({
          label: String(b.label || b.text || b.title || b.name || '').trim() || 'رابط',
          url: String(b.url || b.link).trim()
        }));
    } else {
      const pairKeys = [
        ['B4', 'C4'],
        ['B5', 'C5'],
        ['B6', 'C6'],
        ['B7', 'C7'],
        ['B8', 'C8'],
      ];
      for (const [bKey, cKey] of pairKeys) {
        const url = sanitizeHeaderCellString(res[cKey] || res[cKey.toLowerCase()]);
        if (url) {
          const label = sanitizeHeaderCellString(res[bKey] || res[bKey.toLowerCase()]) || 'رابط';
          buttons.push({ label, url });
        }
      }
    }

    // Flexible Public Home Sections from B5:B12 (texts) & C5:C12 (images)
    const homeSections: HeaderHomeSection[] = [];
    if (Array.isArray(res.homeSections)) {
      for (const item of res.homeSections) {
        if (!item) continue;
        const text = sanitizeHeaderCellString(item.text ?? item.label ?? item.title);
        const imageUrl = formatDriveImageUrl(sanitizeHeaderCellString(item.imageUrl ?? item.image ?? item.url));
        if (text || imageUrl) {
          homeSections.push({
            row: typeof item.row === 'number' ? item.row : undefined,
            text: text || undefined,
            imageUrl: imageUrl || undefined,
          });
        }
      }
    } else {
      let foundExplicitKeys = false;
      for (let rowNum = 5; rowNum <= 12; rowNum++) {
        const bKey = `B${rowNum}`;
        const cKey = `C${rowNum}`;
        const text = sanitizeHeaderCellString(res[bKey] ?? res[bKey.toLowerCase()]);
        const rawImg = sanitizeHeaderCellString(res[cKey] ?? res[cKey.toLowerCase()]);
        if (text || rawImg) {
          foundExplicitKeys = true;
          homeSections.push({
            row: rowNum,
            text: text || undefined,
            imageUrl: rawImg ? formatDriveImageUrl(rawImg) : undefined,
          });
        }
      }
      // Graceful fallback before GAS update: map any existing rows in `buttons` if explicit homeSections isn't returned yet
      if (!foundExplicitKeys && buttons.length > 0) {
        for (const b of buttons) {
          const text = sanitizeHeaderCellString(b.label);
          const cleanText = text === 'رابط' ? '' : text;
          const imageUrl = formatDriveImageUrl(sanitizeHeaderCellString(b.url));
          if (cleanText || imageUrl) {
            homeSections.push({
              text: cleanText || undefined,
              imageUrl: imageUrl || undefined,
            });
          }
        }
      }
    }

    const socials = {
      facebook: String(res.socials?.facebook || res.E2 || res.e2 || '').trim(),
      instagram: String(res.socials?.instagram || res.F2 || res.f2 || '').trim(),
      youtube: String(res.socials?.youtube || res.G2 || res.g2 || '').trim(),
      line: String(res.socials?.line || res.H2 || res.h2 || '').trim()
    };

    return {
      title: title ? String(title).trim() : undefined,
      subtitle: subtitle ? String(subtitle).trim() : undefined,
      logoUrl: logoUrl ? String(logoUrl).trim() : undefined,
      heroImageUrl: heroImageUrl ? String(heroImageUrl).trim() : undefined,
      loginLogoUrl: loginLogoUrl ? String(loginLogoUrl).trim() : undefined,
      buttons,
      homeSections,
      socials
    };
  }

  // Case B: Response is 2D Array of rows from Google Sheets
  if (Array.isArray(res)) {
    const getCellValue = (rIdx: number, cIdx: number): string => {
      if (rIdx < 0 || rIdx >= res.length) return '';
      const row = res[rIdx];
      if (Array.isArray(row) && row.length > cIdx) {
        const val = row[cIdx];
        if (val !== null && val !== undefined) {
          const s = String(val).trim();
          if (s !== 'undefined' && s !== 'null') return s;
        }
      }
      return '';
    };

    let title = getCellValue(1, 1) || getCellValue(0, 1);
    let logoUrl = formatDriveImageUrl(getCellValue(1, 2) || getCellValue(0, 2));
    let loginLogoUrl = formatDriveImageUrl(getCellValue(1, 3) || getCellValue(0, 3));
    let subtitle = getCellValue(2, 1) || getCellValue(1, 1);
    let heroImageUrl = formatDriveImageUrl(getCellValue(2, 2));

    let facebook = getCellValue(1, 4) || getCellValue(0, 4);
    let instagram = getCellValue(1, 5) || getCellValue(0, 5);
    let youtube = getCellValue(1, 6) || getCellValue(0, 6);
    let line = getCellValue(1, 7) || getCellValue(0, 7);

    if (getCellValue(0, 1) === 'الموضوع' || title === 'الموضوع') {
      title = getCellValue(1, 1);
      logoUrl = formatDriveImageUrl(getCellValue(1, 2));
      loginLogoUrl = formatDriveImageUrl(getCellValue(1, 3));
      subtitle = getCellValue(2, 1);
      heroImageUrl = formatDriveImageUrl(getCellValue(2, 2));
      facebook = getCellValue(1, 4);
      instagram = getCellValue(1, 5);
      youtube = getCellValue(1, 6);
      line = getCellValue(1, 7);
    }

    const buttons: HeaderNavButton[] = [];
    for (let sheetRow = 4; sheetRow <= 8; sheetRow++) {
      let rIdx = sheetRow - 1;
      let btnLabel = getCellValue(rIdx, 1);
      let btnUrl = getCellValue(rIdx, 2);

      if (!btnUrl && res.length > sheetRow) {
        btnLabel = getCellValue(sheetRow, 1);
        btnUrl = getCellValue(sheetRow, 2);
      }

      if (btnUrl && btnUrl.length > 0 && btnUrl.toLowerCase() !== 'undefined' && btnUrl.toLowerCase() !== 'null') {
        buttons.push({
          label: btnLabel || 'رابط',
          url: btnUrl
        });
      }
    }

    const homeSections: HeaderHomeSection[] = [];
    for (let sheetRow = 5; sheetRow <= 12; sheetRow++) {
      const rIdx = sheetRow - 1;
      const text = getCellValue(rIdx, 1);
      const imgUrl = formatDriveImageUrl(getCellValue(rIdx, 2));
      if (text || imgUrl) {
        homeSections.push({
          row: sheetRow,
          text: text || undefined,
          imageUrl: imgUrl || undefined,
        });
      }
    }

    return {
      title: title || undefined,
      subtitle: subtitle || undefined,
      logoUrl: logoUrl || undefined,
      heroImageUrl: heroImageUrl || undefined,
      loginLogoUrl: loginLogoUrl || undefined,
      buttons,
      homeSections,
      socials: {
        facebook: facebook || undefined,
        instagram: instagram || undefined,
        youtube: youtube || undefined,
        line: line || undefined
      }
    };
  }

  return {};
}

export async function fetchHeaderConfig(): Promise<HeaderConfig> {
  const cached = localStorage.getItem('headerConfigCache');
  let fallbackConfig: HeaderConfig = {};
  if (cached) {
    try {
      fallbackConfig = JSON.parse(cached);
    } catch (e) {}
  }

  if (!isApiConfigured()) {
    return fallbackConfig;
  }

  try {
    let res = await fetchGas({ action: 'getHeaderConfig' });
    let parsed = parseHeaderResponse(res);

    if (!parsed.title && !parsed.logoUrl && !parsed.heroImageUrl && (!parsed.homeSections || parsed.homeSections.length === 0) && (!parsed.buttons || parsed.buttons.length === 0)) {
      // Retry with action 'getHeader'
      res = await fetchGas({ action: 'getHeader' });
      parsed = parseHeaderResponse(res);
    }

    if (
      parsed.title || 
      parsed.subtitle || 
      parsed.logoUrl || 
      parsed.heroImageUrl || 
      parsed.loginLogoUrl || 
      (parsed.homeSections && parsed.homeSections.length > 0) ||
      (parsed.buttons && parsed.buttons.length > 0) || 
      (parsed.socials && Object.values(parsed.socials).some(Boolean))
    ) {
      localStorage.setItem('headerConfigCache', JSON.stringify(parsed));
      return parsed;
    } else if (res) {
      // If valid empty response from sheet, return it clean without old cache
      return parsed;
    }
  } catch (e) {
    console.warn('Could not fetch dynamic header config from GAS:', e);
  }

  return fallbackConfig;
}

export function parseMultiUrls(rawStr?: any): string[] {
  if (!rawStr) return [];
  if (Array.isArray(rawStr)) {
    return rawStr.flatMap(s => parseMultiUrls(s)).filter(Boolean);
  }
  const str = String(rawStr).trim();
  if (!str) return [];

  // Split by |||, ||, |, newlines, commas, or semicolons
  const lines = str.split(/(?:\|\|\||\|\||\||\r?\n|,|;)+/);
  const result: string[] = [];
  for (const item of lines) {
    const cleaned = item.trim();
    if (cleaned) {
      result.push(formatDriveImageUrl(cleaned));
    }
  }
  return result;
}

export async function fetchStudentCorrections(username: string, sheetNumber: string): Promise<StudentCorrection[]> {
  const correctionSheetId = localStorage.getItem('correctionSheetId') || '14x9TWKZ3LUjyhHiw9tWVua7r3mbt1WGsM-vQ0a06EL4';
  
  try {
    const res = await fetchGas({
      action: 'getCorrections',
      username: username.trim(),
      sheetNumber: sheetNumber.trim(),
      corrSheetId: correctionSheetId,
      correctionSheetId: correctionSheetId
    });

    if (res && res.success && Array.isArray(res.corrections)) {
      return res.corrections.map((item: any) => ({
        sheetNumber: String(item.sheetNumber || sheetNumber).trim(),
        studentName: String(item.studentName || username).trim(),
        lessonTitle: String(item.lessonTitle || '').trim(),
        imageSendCount: String(item.imageSendCount || '').trim(),
        imageAssignment: String(item.imageAssignment || '').trim(),
        audioSendCount: String(item.audioSendCount || '').trim(),
        audioAssignment: String(item.audioAssignment || '').trim(),
        imageCorrection: {
          status: String(item.imageCorrection?.status || '').trim(),
          score: String(item.imageCorrection?.score || '').trim(),
          mainImage: formatDriveImageUrl(item.imageCorrection?.mainImage),
          additionalImages: parseMultiUrls(item.imageCorrection?.additionalImages),
          videos: parseMultiUrls(item.imageCorrection?.videos),
          audioExplanations: parseMultiUrls(item.imageCorrection?.audioExplanations),
          date: String(item.imageCorrection?.date || '').trim(),
          sendCount: String(item.imageCorrection?.sendCount || '').trim(),
          notes: String(item.imageCorrection?.notes || '').trim()
        },
        audioCorrection: {
          status: String(item.audioCorrection?.status || '').trim(),
          score: String(item.audioCorrection?.score || '').trim(),
          mainImage: formatDriveImageUrl(item.audioCorrection?.mainImage),
          audioExplanations: parseMultiUrls(item.audioCorrection?.audioExplanations),
          additionalImages: parseMultiUrls(item.audioCorrection?.additionalImages),
          videos: parseMultiUrls(item.audioCorrection?.videos),
          date: String(item.audioCorrection?.date || '').trim(),
          sendCount: String(item.audioCorrection?.sendCount || '').trim(),
          notes: String(item.audioCorrection?.notes || '').trim()
        }
      }));
    }
  } catch (err) {
    console.warn('Error fetching corrections from Apps Script:', err);
  }

  return [];
}

// ==========================================
// TELEGRAM INTEGRATION & NOTIFICATION SYSTEM
// ==========================================

export function normalizeLanguage(lang: any): 'ar' | 'th' | 'en' {
  if (!lang) return 'ar';
  const str = String(lang).trim().toLowerCase();

  // Thai check
  if (
    str === 'th' ||
    str === 'thai' ||
    str === 'thailand' ||
    str.includes('ไทย') ||
    str.includes('ภาษาไทย') ||
    str.includes('تايلاند') ||
    str.includes('تايلند') ||
    str.includes('🇹🇭')
  ) {
    return 'th';
  }

  // English check
  if (
    str === 'en' ||
    str === 'eng' ||
    str === 'english' ||
    str.includes('انجليز') ||
    str.includes('إنجليز') ||
    str.includes('انكليز') ||
    str.includes('إنكليز') ||
    str.includes('🇬🇧') ||
    str.includes('🇺🇸')
  ) {
    return 'en';
  }

  // Arabic default
  return 'ar';
}

export function formatLanguageBadge(lang: any): string {
  const norm = normalizeLanguage(lang);
  if (norm === 'th') return '🇹🇭 تايلاندي (TH)';
  if (norm === 'en') return '🇬🇧 إنجليزي (EN)';
  return '🇸🇦 عربي (AR)';
}

export const DEFAULT_TELEGRAM_TEMPLATES: TelegramTemplateItem[] = [
  {
    key: 'homework_received',
    title: 'تأكيد استلام الواجب (للطالب)',
    description: 'يُرسل للطالب فور اكتمال حل الواجب وظهور كلمة "تم" في العمود AO',
    ar: '✅ تم استلام واجبك بنجاح يا {student}!\n📚 الدرس: {lesson}\nتم إرسال إجاباتك وملفاتك إلى الأستاذ، وسيصلك إشعار التصحيح فور اعتماده 🌸',
    th: '✅ ได้รับการบ้านเรียบร้อยแล้ว คุณ {student}!\n📚 บทเรียน: {lesson}\nส่งคำตอบและไฟล์ไปยังอาจารย์แล้ว และจะแจ้งผลการตรวจทันทีที่เสร็จสิ้น 🌸',
    en: '✅ Your homework for: 📚 {lesson} has been received, {student}!\nYour answers and files have been sent to the teacher. You will be notified once reviewed 🌸',
    variables: ['{student}', '{lesson}', '{sheet}'],
    buttonTextAr: '🔗 فتح ملف الواجب',
    buttonTextTh: '🔗 เปิดไฟล์การบ้าน',
    buttonTextEn: '🔗 View Homework File',
    buttonUrl: ''
  },
  {
    key: 'new_homework_teacher',
    title: 'إشعار تسليم واجب جديد (للأستاذ والقروب)',
    description: 'يُرسل في خاص الأستاذ أو قروب الأساتذة عند تسليم طالب لواجبه كاملاً لأول مرة',
    ar: '📝 تسليم واجب جديد\n👤 الطالب: {student}\n🔢 رقم الطالب/الشيت: #{sheet}\n📚 الموضوع: {lesson}\n📊 النتيجة الكلية: {score}',
    th: '📝 ส่งการบ้านใหม่\n👤 นักเรียน: {student}\n🔢 ชีท: #{sheet}\n📚 บทเรียน: {lesson}\n📊 คะแนนรวม: {score}',
    en: '📝 New Homework Submission\n👤 Student: {student}\n🔢 Sheet: #{sheet}\n📚 Lesson: {lesson}\n📊 Total Score: {score}',
    variables: ['{student}', '{sheet}', '{lesson}', '{score}'],
    buttonTextAr: '',
    buttonTextTh: '',
    buttonTextEn: '',
    buttonUrl: ''
  },
  {
    key: 'resubmit_homework_teacher',
    title: 'إشعار إعادة تسليم / تعديل واجب (للأستاذ والقروب)',
    description: 'يُرسل للأستاذ عند قيام الطالب بإعادة رفع تسجيل أو صورة بعد التصحيح',
    ar: '🔄 تنبيه: إعادة تسليم واجب\n👤 الطالب: {student}\n🔢 رقم الطالب/الشيت: #{sheet}\n📚 الموضوع: {lesson}\n⚠️ نوع التحديث: {type}\n📊 النتيجة الكلية: {score}',
    th: '🔄 มีการส่งการบ้านซ้ำ/แก้ไข\n👤 นักเรียน: {student}\n🔢 ชีท: #{sheet}\n📚 บทเรียน: {lesson}\n⚠️ ประเภทการอัปเดต: {type}\n📊 คะแนนรวม: {score}',
    en: '🔄 Homework Resubmission / Update\n👤 Student: {student}\n🔢 Sheet: #{sheet}\n📚 Lesson: {lesson}\n⚠️ Update Type: {type}\n📊 Total Score: {score}',
    variables: ['{student}', '{sheet}', '{lesson}', '{type}', '{score}'],
    buttonTextAr: '',
    buttonTextTh: '',
    buttonTextEn: '',
    buttonUrl: ''
  }
];

const TELEGRAM_CONFIG_STORAGE_KEY = 'telegram_system_config';
const TELEGRAM_TEMPLATES_STORAGE_KEY = 'telegram_templates_config';
const TELEGRAM_STUDENTS_STORAGE_KEY = 'telegram_linked_students';

export function getTelegramConfig(): TelegramConfig {
  const saved = localStorage.getItem(TELEGRAM_CONFIG_STORAGE_KEY);
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch {}
  }
  return {
    botToken: '',
    botUsername: '',
    teacherChatId: '',
    groupChatId: '',
    enableTeacherPrivate: true,
    enableStudentPrivate: true,
    enableGroupNotify: false,
    sendMediaFiles: true
  };
}

export function saveTelegramConfig(config: TelegramConfig): void {
  localStorage.setItem(TELEGRAM_CONFIG_STORAGE_KEY, JSON.stringify(config));
}

// Save Telegram Config directly to Google Sheet (Telegram_Config) and localStorage
export async function saveTelegramConfigToSheet(config: TelegramConfig): Promise<{ success: boolean; message?: string }> {
  localStorage.setItem(TELEGRAM_CONFIG_STORAGE_KEY, JSON.stringify(config));
  try {
    const payload = {
      action: 'saveTelegramConfig',
      botToken: config.botToken || '',
      botUsername: config.botUsername || '',
      teacherChatId: config.teacherChatId || '',
      groupChatId: config.groupChatId || '',
      notifyTeacherOnSubmit: config.enableTeacherPrivate !== false,
      notifyGroupOnSubmit: config.enableGroupNotify === true,
      notifyStudentOnScore: config.enableStudentPrivate !== false,
      notifyStudentOnRedo: config.enableStudentPrivate !== false,
    };
    const res = await fetchGas({ action: 'saveTelegramConfig' }, 'POST', payload);
    return res && typeof res === 'object' ? res : { success: true };
  } catch (err: any) {
    return { success: false, message: err.message || 'تعذر الاتصال بـ Google Apps Script' };
  }
}

// Fetch Telegram Config directly from Google Sheet (Telegram_Config)
export async function fetchTelegramConfigFromSheet(): Promise<{ success: boolean; config?: TelegramConfig; error?: string }> {
  try {
    const res = await fetchGas({ action: 'getTelegramConfig' }, 'GET');
    if (res && typeof res === 'object') {
      const cfg: TelegramConfig = {
        botToken: res.botToken || '',
        botUsername: res.botUsername || '',
        teacherChatId: res.teacherChatId || '',
        groupChatId: res.groupChatId || '',
        enableTeacherPrivate: res.notifyTeacherOnSubmit !== false,
        enableStudentPrivate: res.notifyStudentOnScore !== false,
        enableGroupNotify: res.notifyGroupOnSubmit === true,
        sendMediaFiles: true
      };
      if (cfg.botToken || cfg.teacherChatId || cfg.groupChatId) {
        localStorage.setItem(TELEGRAM_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
      }
      return { success: true, config: cfg };
    }
    return { success: false };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export function getTelegramTemplates(): TelegramTemplateItem[] {
  const saved = localStorage.getItem(TELEGRAM_TEMPLATES_STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {}
  }
  return DEFAULT_TELEGRAM_TEMPLATES;
}

export function saveTelegramTemplates(templates: TelegramTemplateItem[]): void {
  localStorage.setItem(TELEGRAM_TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
}

// Save templates directly to Google Sheets (Telegram_Templates)
export async function saveTelegramTemplatesToSheet(templates: TelegramTemplateItem[]): Promise<{ success: boolean; message?: string }> {
  saveTelegramTemplates(templates);
  try {
    const res = await fetchGas({ action: 'saveTelegramTemplates' }, 'POST', {
      action: 'saveTelegramTemplates',
      templates: templates
    });
    return res && typeof res === 'object' ? res : { success: true };
  } catch (err: any) {
    return { success: false, message: err.message || 'تعذر حفظ القوالب في Google Sheets' };
  }
}

// Fetch templates directly from Google Sheet (Telegram_Templates)
export async function fetchTelegramTemplatesFromSheet(): Promise<{ success: boolean; templates?: TelegramTemplateItem[]; error?: string }> {
  try {
    const res = await fetchGas({ action: 'getTelegramTemplates' }, 'GET');
    if (Array.isArray(res) && res.length > 0) {
      const formatted: TelegramTemplateItem[] = res.map((item: any) => ({
        key: item.key,
        title: item.title || item.key,
        description: item.description || '',
        ar: item.text_ar || item.ar || '',
        th: item.text_th || item.th || '',
        en: item.text_en || item.en || '',
        variables: DEFAULT_TELEGRAM_TEMPLATES.find(d => d.key === item.key)?.variables || ['{student}', '{lesson}'],
        buttonTextAr: item.button_text_ar || item.buttonTextAr || '',
        buttonTextTh: item.button_text_th || item.buttonTextTh || '',
        buttonTextEn: item.button_text_en || item.buttonTextEn || '',
        buttonUrl: item.button_url || item.buttonUrl || ''
      }));
      saveTelegramTemplates(formatted);
      return { success: true, templates: formatted };
    }
    return { success: true, templates: DEFAULT_TELEGRAM_TEMPLATES };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

export function getLinkedTelegramStudents(): Record<string, TelegramUserBinding> {
  const saved = localStorage.getItem(TELEGRAM_STUDENTS_STORAGE_KEY);
  if (saved) {
    try {
      return JSON.parse(saved);
    } catch {}
  }
  return {};
}

export function saveLinkedTelegramStudent(binding: TelegramUserBinding): void {
  const all = getLinkedTelegramStudents();
  const key = `${binding.studentName.trim().toLowerCase()}__${binding.sheetNumber.trim()}`;
  all[key] = { ...binding, updatedAt: new Date().toISOString() };
  localStorage.setItem(TELEGRAM_STUDENTS_STORAGE_KEY, JSON.stringify(all));
}

export function removeLinkedTelegramStudent(studentName: string, sheetNumber: string): void {
  const all = getLinkedTelegramStudents();
  const key = `${studentName.trim().toLowerCase()}__${sheetNumber.trim()}`;
  delete all[key];
  localStorage.setItem(TELEGRAM_STUDENTS_STORAGE_KEY, JSON.stringify(all));
}

// Fetch all students registered in Settings sheet (Columns B & C)
export async function fetchSettingsStudentsFromSheet(): Promise<{ success: boolean; students?: Array<{ name: string; sheet: string }>; error?: string }> {
  try {
    let data: any = null;
    if (isApiConfigured()) {
      try {
        data = await fetchGas({ action: 'getAllSettingsStudents' }, 'GET');
      } catch (e) {
        try {
          data = await fetchGas({ action: 'getAllSettingsStudents' }, 'POST', { action: 'getAllSettingsStudents' });
        } catch (e2) {}
      }
    }
    if (Array.isArray(data) && data.length > 0) {
      const valid = data
        .filter((s: any) => s && (s.name || s.sheet))
        .map((s: any) => ({
          name: String(s.name || '').trim(),
          sheet: String(s.sheet || '').trim()
        }));
      if (valid.length > 0) {
        localStorage.setItem('cached_settings_students', JSON.stringify(valid));
        return { success: true, students: valid };
      }
    }

    // Try reading cached students
    const cached = localStorage.getItem('cached_settings_students');
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return { success: true, students: parsed };
        }
      } catch (e) {}
    }

    // Fallback from answers or default list
    const mockAnswers = localStorage.getItem('mockAdminAnswers');
    if (mockAnswers) {
      try {
        const parsed = JSON.parse(mockAnswers);
        if (Array.isArray(parsed)) {
          const map = new Map<string, { name: string; sheet: string }>();
          parsed.forEach((a: any) => {
            if (a.username) {
              const name = String(a.username).trim();
              const sheet = String(a.sheetNumber || '1').trim();
              map.set(name.toLowerCase(), { name, sheet });
            }
          });
          if (map.size > 0) {
            return { success: true, students: Array.from(map.values()) };
          }
        }
      } catch (e) {}
    }

    const defaultStudents = [
      { name: 'حنين', sheet: '222' },
      { name: 'أحمد علي', sheet: '101' },
      { name: 'سارة محمد', sheet: '102' },
      { name: 'عبدالله خالد', sheet: '103' }
    ];
    return { success: true, students: defaultStudents };
  } catch (err: any) {
    const cached = localStorage.getItem('cached_settings_students');
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return { success: true, students: parsed };
        }
      } catch (e) {}
    }
    return { success: false, error: err.message || 'تعذر جلب الطلاب من ورقة Settings.' };
  }
}

// Fetch linked Telegram users directly from Google Sheet
export async function fetchLinkedTelegramUsersFromSheet(): Promise<{ success: boolean; users?: Record<string, TelegramUserBinding>; error?: string }> {
  try {
    const data = await fetchGas({ action: 'getTelegramUsers' }, 'GET');
    if (data && typeof data === 'object') {
      // Also cache to localStorage
      localStorage.setItem(TELEGRAM_STUDENTS_STORAGE_KEY, JSON.stringify(data));
      return { success: true, users: data };
    }
    return { success: true, users: {} };
  } catch (err: any) {
    return { success: false, error: err.message || 'تعذر جلب الطلاب من جدول البيانات.' };
  }
}

// Generate direct Telegram deep-link for a student
export function generateStudentTelegramLink(botUsername: string, studentName: string, sheetNumber: string, lang: string = 'ar'): string {
  const cleanBot = botUsername.replace(/^@/, '').trim();
  if (!cleanBot) return '';
  // Telegram deep linking strictly requires pure ASCII alphanumeric characters [a-zA-Z0-9_-], max 64 bytes
  const cleanSheet = sheetNumber.trim().replace(/[^a-zA-Z0-9]/g, '');
  const payload = `S${cleanSheet || '1'}_${lang}`;
  return `https://t.me/${cleanBot}?start=${payload}`;
}

// Test Bot Token by pinging Telegram getMe API
export async function testTelegramBotToken(botToken: string): Promise<{ success: boolean; data?: any; error?: string }> {
  const token = botToken.trim();
  if (!token) return { success: false, error: 'يرجى إدخال Bot Token صالح.' };
  
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const data = await res.json();
    if (data.ok && data.result) {
      return {
        success: true,
        data: {
          id: data.result.id,
          name: data.result.first_name,
          username: data.result.username,
          canJoinGroups: data.result.can_join_groups,
          canReadAllGroupMessages: data.result.can_read_all_group_messages
        }
      };
    } else {
      return { success: false, error: data.description || 'فشل التحقق من صحة التوكن عبر Telegram API' };
    }
  } catch (err: any) {
    return { success: false, error: 'تعذر الاتصال بـ Telegram API: ' + (err.message || '') };
  }
}

// Fetch recent chats / updates to discover Chat ID
export async function getTelegramRecentUpdates(botToken: string): Promise<{ success: boolean; chats?: Array<{ id: number | string; title: string; type: string; date: string }>; error?: string }> {
  const token = botToken.trim();
  if (!token) return { success: false, error: 'يرجى إدخال Bot Token أولاً.' };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getUpdates?offset=-10`);
    const data = await res.json();
    if (data.ok && Array.isArray(data.result)) {
      const chatsMap = new Map<string, { id: number | string; title: string; type: string; date: string }>();
      
      for (const update of data.result) {
        const msg = update.message || update.channel_post || update.my_chat_member;
        if (msg && msg.chat) {
          const chat = msg.chat;
          const key = String(chat.id);
          const title = chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' ') || chat.username || 'محادثة خاصة';
          const type = chat.type === 'private' ? 'خاص (أستاذ/طالب)' : chat.type.includes('group') ? 'قروب' : chat.type;
          const dateStr = msg.date ? new Date(msg.date * 1000).toLocaleTimeString('ar-EG') : '';
          
          chatsMap.set(key, {
            id: chat.id,
            title,
            type,
            date: dateStr
          });
        }
      }
      
      return { success: true, chats: Array.from(chatsMap.values()) };
    } else {
      return { success: false, error: data.description || 'لم يتم العثور على تحديثات' };
    }
  } catch (err: any) {
    return { success: false, error: 'خطأ أثناء جلب التحديثات: ' + (err.message || '') };
  }
}

// Direct send message or photo via Telegram API
export async function sendTelegramMessageDirect(params: {
  botToken: string;
  chatId: string | number;
  text: string;
  photoUrl?: string;
  buttons?: Array<{ text: string; url: string }>;
  buttonLabel?: string;
  buttonUrl?: string;
  parseMode?: 'HTML' | 'Markdown';
}): Promise<{ success: boolean; error?: string }> {
  const { botToken, chatId, text, photoUrl, buttons, buttonLabel, buttonUrl, parseMode } = params;
  if (!botToken || !chatId || (!text && !photoUrl)) {
    return { success: false, error: 'البيانات غير مكتملة (Bot Token، Chat ID، أو المحتوى مفقود).' };
  }

  let replyMarkup: any = undefined;
  if (buttons && buttons.length > 0) {
    const validBtns = buttons.filter(b => b.text && b.url && b.url.startsWith('http'));
    if (validBtns.length > 0) {
      replyMarkup = {
        inline_keyboard: [validBtns]
      };
    }
  } else if (buttonLabel && buttonUrl && buttonUrl.startsWith('http')) {
    replyMarkup = {
      inline_keyboard: [
        [
          {
            text: buttonLabel,
            url: buttonUrl
          }
        ]
      ]
    };
  }

  // إذا تم تزويد رابط صورة، نجرب إرسال كـ sendPhoto أولاً
  if (photoUrl && photoUrl.startsWith('http')) {
    try {
      const photoPayload: any = {
        chat_id: chatId,
        photo: photoUrl,
        caption: text.substring(0, 1024)
      };
      if (parseMode) photoPayload.parse_mode = parseMode;
      if (replyMarkup) photoPayload.reply_markup = replyMarkup;

      const pRes = await fetch(`https://api.telegram.org/bot${botToken.trim()}/sendPhoto`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(photoPayload)
      });
      const pData = await pRes.json();
      if (pData.ok) {
        return { success: true };
      }
    } catch (errPhoto) {
      // fallback to sendMessage
    }
  }

  const payload: any = {
    chat_id: chatId,
    text: text
  };

  if (parseMode) {
    payload.parse_mode = parseMode;
  }

  if (replyMarkup) {
    payload.reply_markup = replyMarkup;
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken.trim()}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.ok) {
      return { success: true };
    } else {
      return { success: false, error: data.description || 'رفض Telegram إرسال الرسالة.' };
    }
  } catch (err: any) {
    return { success: false, error: err.message || 'خطأ في الاتصال بتلغرام.' };
  }
}

// Set Webhook for Bot to point to Google Apps Script Web App URL
export async function setTelegramWebhook(botToken: string, webAppUrl: string): Promise<{ success: boolean; description?: string; error?: string }> {
  const token = botToken.trim();
  const url = webAppUrl.trim();
  if (!token || !url) return { success: false, error: 'يرجى تزويد Bot Token ورابط Web App URL صالحين.' };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook?url=${encodeURIComponent(url)}&drop_pending_updates=true`);
    const data = await res.json();
    if (data.ok) {
      return { success: true, description: data.description || 'تم تفعيل الربط التلقائي Webhook بنجاح!' };
    } else {
      return { success: false, error: data.description || 'فشل تفعيل Webhook من جانب Telegram.' };
    }
  } catch (err: any) {
    return { success: false, error: 'خطأ في الاتصال: ' + (err.message || '') };
  }
}

// Delete Webhook / Drop pending updates
export async function deleteTelegramWebhook(botToken: string): Promise<{ success: boolean; description?: string; error?: string }> {
  const token = botToken.trim();
  if (!token) return { success: false, error: 'يرجى إدخال Bot Token.' };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/deleteWebhook?drop_pending_updates=true`);
    const data = await res.json();
    if (data.ok) {
      return { success: true, description: data.description || 'تم إيقاف Webhook ومسح الرسائل العالقة بنجاح' };
    } else {
      return { success: false, error: data.description || 'تعذر حذف Webhook' };
    }
  } catch (err: any) {
    return { success: false, error: err.message || 'خطأ في الاتصال' };
  }
}

// Get Webhook Info
export async function getTelegramWebhookInfo(botToken: string): Promise<{ success: boolean; data?: any; error?: string }> {
  const token = botToken.trim();
  if (!token) return { success: false, error: 'يرجى إدخال Bot Token.' };

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getWebhookInfo`);
    const data = await res.json();
    if (data.ok) {
      return { success: true, data: data.result };
    } else {
      return { success: false, error: data.description || 'تعذر جلب معلومات Webhook' };
    }
  } catch (err: any) {
    return { success: false, error: err.message || '' };
  }
}

// Setup and initialize all Telegram sheets in Google Sheets via API
export async function setupTelegramSheetsInGas(): Promise<{ success: boolean; message?: string }> {
  try {
    let res = await fetchGas({ action: 'setupTelegramSheets' }, 'GET');
    if (!res || res.success === false) {
      res = await fetchGas({ action: 'setupTelegramSheets' }, 'POST', { action: 'setupTelegramSheets' });
    }
    if (res && res.message === 'الإجراء المطلوب غير معروف') {
      return {
        success: false,
        message: 'السكربت السحابي ينفذ إصداراً قديماً من كود Google Apps Script. يرجى إنشاء نشر جديد (New Deployment) ونسخ رابط Web App الجديد ولصقه في الإعدادات.'
      };
    }
    return res;
  } catch (err: any) {
    return { success: false, message: err.message || 'تعذر تهيئة الأوراق في Google Sheets' };
  }
}

// Bind Telegram student directly in Google Sheet
export async function bindTelegramUserInGas(payload: {
  studentName: string;
  sheetNumber: string;
  chatId: string;
  language?: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await fetchGas({ action: 'bindTelegramUser' }, 'POST', {
      action: 'bindTelegramUser',
      ...payload
    });
    if (res && res.message === 'الإجراء المطلوب غير معروف') {
      return {
        success: false,
        message: 'السكربت السحابي ينفذ إصداراً قديماً من كود Google Apps Script. يرجى إنشاء نشر جديد (New Deployment).'
      };
    }
    // Save to local cache as well
    saveLinkedTelegramStudent({
      studentName: payload.studentName,
      sheetNumber: payload.sheetNumber,
      chatId: payload.chatId,
      language: (payload.language === 'en' || payload.language === 'th' ? payload.language : 'ar'),
      isRegistered: true
    });
    return res;
  } catch (err: any) {
    return { success: false, message: err.message || 'تعذر ربط الطالب في Google Sheets' };
  }
}

// Simulate Telegram webhook message directly to Google Apps Script Web App
export async function simulateTelegramWebhookInGas(sheetNumber: string, studentName: string): Promise<{ success: boolean; message?: string; rawResponse?: any }> {
  try {
    const fakeUpdate = {
      update_id: Math.floor(Math.random() * 1000000),
      message: {
        message_id: Math.floor(Math.random() * 100000),
        from: {
          id: 999888777,
          first_name: studentName || 'طالب تجريبي',
          username: 'test_student'
        },
        chat: {
          id: 999888777,
          first_name: studentName || 'طالب تجريبي',
          type: 'private'
        },
        date: Math.floor(Date.now() / 1000),
        text: `/start S${sheetNumber}_ar`
      }
    };

    let res = await fetchGas({ action: 'simulateTelegramWebhook', sheetNumber, studentName }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      res = await fetchGas({ action: 'simulateTelegramWebhook' }, 'POST', {
        action: 'simulateTelegramWebhook',
        sheetNumber,
        studentName,
        update_id: fakeUpdate.update_id,
        message: fakeUpdate.message,
        update: fakeUpdate
      });
    }

    if (res && res.message === 'الإجراء المطلوب غير معروف') {
      return {
        success: false,
        message: 'السكربت السحابي ينفذ إصداراً قديماً. يمكنك تنفيذ دالة RUN_SETUP_TELEGRAM_SHEETS مباشرة من محرر Apps Script بالضغط على زر (Run / تشغيل) لإنشاء الأوراق فوراً دون انتظار النشر!'
      };
    }
    return res;
  } catch (err: any) {
    return { success: false, message: err.message || 'فشلت محاكاة التلغرام' };
  }
}

// Trigger Google Apps Script to scan external teacher correction sheet (A1) and send telegram messages
export async function syncTeacherCorrectionsFromA1(forceRescan: boolean = false): Promise<{ success: boolean; processedCount?: number; unlinkedCount?: number; message?: string }> {
  try {
    let res = await fetchGas({ action: 'checkAndSendTeacherCorrections', forceRescan: forceRescan ? 'true' : 'false' }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      res = await fetchGas({ action: 'checkAndSendTeacherCorrections' }, 'POST', {
        action: 'checkAndSendTeacherCorrections',
        forceRescan: forceRescan
      });
    }
    return res || { success: false, message: 'تعذر الاتصال بـ Google Apps Script' };
  } catch (err: any) {
    return { success: false, message: err.message || 'تعذر فحص تصحيحات الأستاذ من شيت A1' };
  }
}

// Install Time-Driven Clock Trigger in Google Apps Script to auto-check A1 sheet every 1 minute
export async function installAutomaticCorrectionTriggerInGas(): Promise<{ success: boolean; message?: string }> {
  try {
    let res = await fetchGas({ action: 'installAutomaticCorrectionTrigger' }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      res = await fetchGas({ action: 'installAutomaticCorrectionTrigger' }, 'POST', {
        action: 'installAutomaticCorrectionTrigger'
      });
    }
    return res || { success: false, message: 'تعذر تثبيت المشغل التلقائي' };
  } catch (err: any) {
    return { success: false, message: err.message || 'تعذر تثبيت المشغل التلقائي' };
  }
}

// Clear correction cache to allow re-scanning all rows
export async function clearCorrectionCacheInGas(): Promise<{ success: boolean; message?: string }> {
  try {
    let res = await fetchGas({ action: 'clearCorrectionCache' }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      res = await fetchGas({ action: 'clearCorrectionCache' }, 'POST', {
        action: 'clearCorrectionCache'
      });
    }
    return res || { success: false, message: 'تعذر مسح كاش التصحيحات' };
  } catch (err: any) {
    return { success: false, message: err.message || 'تعذر مسح كاش التصحيحات' };
  }
}

// ==========================================
// --- LIVE CLASSROOM (Questions-T & Answers-T) API ---
// ==========================================

// Parse time string e.g. "01:30" or 90 to seconds
export function parseTimeToSeconds(timeVal: any): number {
  if (typeof timeVal === 'number') return timeVal;
  if (!timeVal) return 0;
  const s = String(timeVal).trim();
  if (s.includes(':')) {
    const parts = s.split(':');
    if (parts.length === 2) {
      const min = parseInt(parts[0], 10) || 0;
      const sec = parseFloat(parts[1]) || 0;
      return min * 60 + sec;
    } else if (parts.length === 3) {
      const hr = parseInt(parts[0], 10) || 0;
      const min = parseInt(parts[1], 10) || 0;
      const sec = parseFloat(parts[2]) || 0;
      return hr * 3600 + min * 60 + sec;
    }
  }
  return parseFloat(s) || 0;
}

export function formatSecondsToTime(sec: number): string {
  if (isNaN(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

const LOCAL_STORAGE_LIVE_QUESTIONS = 'local_live_questions_cache';

// Fetch Live Lessons from Google Sheets (Questions-T)
export async function fetchLiveQuestionsT(): Promise<LiveLessonRow[]> {
  try {
    const res = await fetchGas({ action: 'getLiveQuestionsT' }, 'GET');
    if (res && res.success && Array.isArray(res.data)) {
      const sanitized = res.data.map((lesson: any) => ({
        ...lesson,
        questions: (lesson.questions || []).map((q: any, qIdx: number) => {
          const sec = parseTimeToSeconds(q.time !== undefined && q.time !== null ? q.time : q.timeFormatted);
          return {
            ...q,
            index: qIdx,
            time: sec,
            timeFormatted: formatSecondsToTime(sec),
          };
        }),
      }));
      localStorage.setItem(LOCAL_STORAGE_LIVE_QUESTIONS, JSON.stringify(sanitized));
      return sanitized;
    }
  } catch (err) {
    console.warn('Could not fetch Questions-T from Google Sheets, checking local cache:', err);
  }

  // Fallback to local cache if offline or script not yet updated
  const cached = localStorage.getItem(LOCAL_STORAGE_LIVE_QUESTIONS);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch {}
  }

  return [];
}

// Save or Update a Live Lesson in Google Sheets (Questions-T)
export async function saveLiveLessonT(lesson: LiveLessonRow): Promise<{ success: boolean; message?: string }> {
  // Update local cache immediately
  const existing = await fetchLiveQuestionsT();
  const index = existing.findIndex(l => l.title === lesson.title || (lesson.rowIndex && l.rowIndex === lesson.rowIndex));
  if (index >= 0) {
    existing[index] = { ...lesson };
  } else {
    existing.push({ ...lesson });
  }
  localStorage.setItem(LOCAL_STORAGE_LIVE_QUESTIONS, JSON.stringify(existing));

  try {
    const res = await fetchGas({ action: 'saveLiveQuestionsT' }, 'POST', {
      action: 'saveLiveQuestionsT',
      lesson: lesson
    });
    return res || { success: true, message: 'تم حفظ الدرس التفاعلي بنجاح' };
  } catch (err: any) {
    console.warn('Google Sheets save notice:', err.message);
    return { success: true, message: 'تم حفظ الدرس محلياً (حدث كود Apps Script للشيت لحفظه سحابياً)' };
  }
}

const LOCAL_STORAGE_LIVE_ANSWERS_T = 'local_live_answers_t_cache';
const LOCAL_STORAGE_SYSTEM_ANSWERS_HISTORY_T = 'system_live_answers_history_t';

// Get permanent system-level answers history for Interactive Video (Questions-T)
export function getSystemLiveAnswersHistoryT(): LiveAnswerRecord[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_SYSTEM_ANSWERS_HISTORY_T);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

// Clear system answers history if requested by teacher
export function clearSystemLiveAnswersHistoryT(): void {
  try {
    localStorage.removeItem(LOCAL_STORAGE_SYSTEM_ANSWERS_HISTORY_T);
    localStorage.removeItem(LOCAL_STORAGE_LIVE_ANSWERS_T);
  } catch {}
}

// Fetch Live Answers from Google Sheets (Answers-T)
export async function fetchLiveAnswersT(): Promise<LiveAnswerRecord[]> {
  let isSheetResponseValid = false;
  let sheetRecords: LiveAnswerRecord[] = [];

  try {
    let res = await fetchGas({ action: 'getLiveAnswersT' }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'getLiveAnswers', sheetName: 'Answers-T' }, 'GET');
      } catch {}
    }
    if (res && res.success && Array.isArray(res.data)) {
      sheetRecords = res.data;
      isSheetResponseValid = true;
    }
  } catch (err) {
    console.warn('Could not fetch Answers-T from Google Sheets:', err);
  }

  // If Google Sheets responded successfully, the sheet is the absolute authoritative source!
  if (isSheetResponseValid) {
    try {
      localStorage.setItem(LOCAL_STORAGE_LIVE_ANSWERS_T, JSON.stringify(sheetRecords));
      // Keep system history in sync with actual sheet state so deleted rows in Google Sheets do not resurrect
      localStorage.setItem(LOCAL_STORAGE_SYSTEM_ANSWERS_HISTORY_T, JSON.stringify(sheetRecords));
    } catch {}
    return sheetRecords;
  }

  // Only fall back to local cache if Google Sheets is unreachable / offline
  const cached = localStorage.getItem(LOCAL_STORAGE_LIVE_ANSWERS_T) || localStorage.getItem(LOCAL_STORAGE_SYSTEM_ANSWERS_HISTORY_T);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch {}
  }
  return [];
}

// Clear Live Answers Sheet in Google Sheets (Answers-T) and purge local cache
export async function clearLiveAnswersSheetT(): Promise<{ success: boolean; message?: string }> {
  clearSystemLiveAnswersHistoryT();
  try {
    let res = await fetchGas({ action: 'clearLiveAnswersT' }, 'POST', { action: 'clearLiveAnswersT', sheetName: 'Answers-T' });
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'clearSheet', sheetName: 'Answers-T' }, 'POST', { action: 'clearSheet', sheetName: 'Answers-T' });
      } catch {}
    }
    return res || { success: true, message: 'تم مسح وتفريغ ورقة Answers-T بنجاح' };
  } catch (err: any) {
    return { success: true, message: 'تم مسح السجل محلياً (حدث كود Apps Script للشيت لمسحه سحابياً)' };
  }
}

// Batch Record Student Answers to Google Sheets (Answers-T)
export async function recordLiveAnswersBatchT(records: LiveAnswerRecord[]): Promise<{ success: boolean; count?: number; message?: string }> {
  // 1. Always update system persistent history immediately so records are 100% immune to tab reloads or empty sheet states
  try {
    const currentHistory = getSystemLiveAnswersHistoryT();
    const historyMap = new Map<string, LiveAnswerRecord>();
    records.forEach(r => {
      const k = `${r.lessonTitle || ''}_${r.username || ''}_${r.sheetNumber || ''}_${r.timestamp || ''}`;
      historyMap.set(k, r);
    });
    currentHistory.forEach(h => {
      const k = `${h.lessonTitle || ''}_${h.username || ''}_${h.sheetNumber || ''}_${h.timestamp || ''}`;
      if (!historyMap.has(k)) {
        historyMap.set(k, h);
      }
    });
    const updatedHistory = Array.from(historyMap.values());
    localStorage.setItem(LOCAL_STORAGE_SYSTEM_ANSWERS_HISTORY_T, JSON.stringify(updatedHistory));
    localStorage.setItem(LOCAL_STORAGE_LIVE_ANSWERS_T, JSON.stringify(updatedHistory));
  } catch (err) {
    console.warn('System local history save note:', err);
  }

  try {
    let res = await fetchGas({ action: 'batchRecordLiveAnswersT' }, 'POST', {
      action: 'batchRecordLiveAnswersT',
      records: records
    });
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'saveLiveAnswersT' }, 'POST', {
          action: 'saveLiveAnswersT',
          records: records
        });
      } catch {}
    }
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'batchRecordLiveAnswers' }, 'POST', {
          action: 'batchRecordLiveAnswers',
          sheetName: 'Answers-T',
          sheet: 'Answers-T',
          records: records
        });
      } catch {}
    }
    return res || { success: true, count: records.length };
  } catch (err: any) {
    console.error('Error recording batch answers to Answers-T:', err);
    return { success: false, message: err.message };
  }
}

// Single Live Answer Record (Immediate sync to Answers-T)
export async function saveLiveAnswerT(payload: {
  sheetNumber: string;
  username: string;
  lessonTitle: string;
  questionIndex: number;
  answer: string;
  isCorrect?: boolean | null;
  timestamp?: string;
}): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await fetchGas({ action: 'saveLiveAnswerT' }, 'POST', payload);
    return res || { success: true };
  } catch (err: any) {
    console.warn('Could not save live answer to Answers-T:', err);
    return { success: false, message: err.message };
  }
}

// ==========================================
// --- LIVE DIRECT LECTURE (Questions-Live & Answers-Live) API ---
// ==========================================
const LOCAL_STORAGE_LIVE_DIRECT_QUESTIONS = 'local_live_direct_questions_cache';
const LOCAL_STORAGE_LIVE_DIRECT_ANSWERS = 'local_live_direct_answers_cache';

// Fetch Live Direct Lessons / Question Sets from Google Sheets (Questions-Live)
export async function fetchLiveQuestionsDirect(): Promise<LiveDirectLessonRow[]> {
  try {
    const res = await fetchGas({ action: 'getLiveQuestionsDirect' }, 'GET');
    if (res && res.success && Array.isArray(res.data)) {
      const sanitized = res.data.map((lesson: any) => ({
        ...lesson,
        questions: (lesson.questions || []).map((q: any, qIdx: number) => ({
          ...q,
          index: qIdx,
          timeLimit: q.timeLimit || 30,
        })),
      }));
      localStorage.setItem(LOCAL_STORAGE_LIVE_DIRECT_QUESTIONS, JSON.stringify(sanitized));
      return sanitized;
    }
  } catch (err) {
    console.warn('Could not fetch Questions-Live from Google Sheets, checking local cache:', err);
  }

  const cached = localStorage.getItem(LOCAL_STORAGE_LIVE_DIRECT_QUESTIONS);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch {}
  }

  return [];
}

// Save or Update a Live Direct Lesson in Google Sheets (Questions-Live)
export async function saveLiveLessonDirect(lesson: LiveDirectLessonRow): Promise<{ success: boolean; message?: string }> {
  const existing = await fetchLiveQuestionsDirect();
  const index = existing.findIndex(l => l.title === lesson.title || (lesson.rowIndex && l.rowIndex === lesson.rowIndex));
  if (index >= 0) {
    existing[index] = lesson;
  } else {
    existing.push(lesson);
  }
  localStorage.setItem(LOCAL_STORAGE_LIVE_DIRECT_QUESTIONS, JSON.stringify(existing));

  try {
    const res = await fetchGas({ action: 'saveLiveLessonDirect' }, 'POST', lesson);
    return res || { success: true, message: 'تم حفظ الأسئلة في ورقة Questions-Live بنجاح' };
  } catch (err: any) {
    console.error('Failed to save to Google Sheets Questions-Live:', err);
    return { success: true, message: 'تم الحفظ محلياً بنجاح (سيتم الرفع للشيت عند توفر الاتصال)' };
  }
}

// Fetch Live Direct Answers from Google Sheets (Answers-Live)
export async function fetchLiveAnswersDirect(): Promise<LiveDirectAnswerRecord[]> {
  try {
    const res = await fetchGas({ action: 'getLiveAnswersDirect' }, 'GET');
    if (res && res.success && Array.isArray(res.data)) {
      localStorage.setItem(LOCAL_STORAGE_LIVE_DIRECT_ANSWERS, JSON.stringify(res.data));
      return res.data;
    }
  } catch (err) {
    console.warn('Could not fetch Answers-Live from Google Sheets:', err);
  }
  const cached = localStorage.getItem(LOCAL_STORAGE_LIVE_DIRECT_ANSWERS);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch {}
  }
  return [];
}

// Clear Live Answers Sheet in Google Sheets (Answers-Live) and purge local cache
export async function clearLiveAnswersSheetDirect(): Promise<{ success: boolean; message?: string }> {
  try {
    localStorage.removeItem(LOCAL_STORAGE_LIVE_DIRECT_ANSWERS);
    let res = await fetchGas({ action: 'clearLiveAnswersDirect' }, 'POST', { action: 'clearLiveAnswersDirect', sheetName: 'Answers-Live' });
    if (!res || res.success === false) {
      try {
        res = await fetchGas({ action: 'clearSheet', sheetName: 'Answers-Live' }, 'POST', { action: 'clearSheet', sheetName: 'Answers-Live' });
      } catch {}
    }
    return res || { success: true, message: 'تم مسح وتفريغ ورقة Answers-Live بنجاح' };
  } catch (err: any) {
    return { success: true, message: 'تم مسح السجل محلياً' };
  }
}

// Batch Record Student Answers to Google Sheets (Answers-Live)
export async function recordLiveAnswersBatchDirect(records: LiveDirectAnswerRecord[]): Promise<{ success: boolean; count?: number; message?: string }> {
  try {
    let res = await fetchGas({ action: 'batchRecordLiveAnswersDirect' }, 'POST', {
      action: 'batchRecordLiveAnswersDirect',
      records: records
    });
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'saveLiveAnswersDirect' }, 'POST', {
          action: 'saveLiveAnswersDirect',
          records: records
        });
      } catch {}
    }
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'batchRecordLiveAnswers' }, 'POST', {
          action: 'batchRecordLiveAnswers',
          sheetName: 'Answers-Live',
          sheet: 'Answers-Live',
          records: records
        });
      } catch {}
    }
    return res || { success: true, count: records.length };
  } catch (err: any) {
    console.error('Error recording batch answers to Answers-Live:', err);
    return { success: false, message: err.message };
  }
}

// Initialize / Auto-create Questions-Live and Answers-Live sheets in Google Spreadsheet
export async function setupLiveDirectSheetsApi(): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await fetchGas({ action: 'setupLiveDirectSheets' }, 'POST', { action: 'setupLiveDirectSheets' });
    return res || { success: true, message: 'تم إنشاء وتهيئة أوراق (Questions-Live) و (Answers-Live) في الشيت بنجاح! ⚡' };
  } catch (err: any) {
    console.error('Error creating live direct sheets in Google Sheets:', err);
    return { success: false, message: err.message || 'تعذر الاتصال بخادم Google Apps Script' };
  }
}

// ==========================================
// --- LIVE CHALLENGE QUIZ (Questions-Qui & Answers-Qui) API ---
// ==========================================
const LOCAL_STORAGE_QUIZ_QUESTIONS = 'local_quiz_challenge_questions_cache';
const LOCAL_STORAGE_QUIZ_ANSWERS = 'local_quiz_challenge_answers_cache';

// Fetch Quiz Lessons / Question Sets from Google Sheets (Questions-Qui) with detailed reporting
export async function fetchQuizQuestionsDirectDetailed(): Promise<{ 
  success: boolean; 
  data: QuizLessonRow[]; 
  error?: string;
  source: 'sheet' | 'cache' | 'none';
}> {
  if (!isApiConfigured()) {
    const cached = localStorage.getItem(LOCAL_STORAGE_QUIZ_QUESTIONS);
    let parsed: QuizLessonRow[] = [];
    if (cached) {
      try { parsed = JSON.parse(cached); } catch {}
    }
    return {
      success: false,
      data: parsed,
      error: 'لم يتم تكوين رابط Google Apps Script Web App بعد. يرجى إدخال الرابط في الإعدادات.',
      source: parsed.length > 0 ? 'cache' : 'none'
    };
  }

  // 1. Try GET with primary action name and multiple fallback aliases
  try {
    let res: any = await fetchGas({ action: 'getQuizQuestionsDirect' }, 'GET');
    
    // Fallback 1: getQuestionsQui
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'getQuestionsQui' }, 'GET');
      } catch (e) {}
    }

    // Fallback 2: getQuizQuestions
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'getQuizQuestions' }, 'GET');
      } catch (e) {}
    }

    // Fallback 3: getLiveQuestionsDirect with sheetName parameter
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'getLiveQuestionsDirect', sheetName: 'Questions-Qui' }, 'GET');
      } catch (e) {}
    }

    // Fallback 4: getLiveQuestionsDirect with sheet parameter
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'getLiveQuestionsDirect', sheet: 'Questions-Qui' }, 'GET');
      } catch (e) {}
    }

    // Fallback 5: POST method
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'getQuizQuestionsDirect' }, 'POST', { action: 'getQuizQuestionsDirect' });
      } catch (e) {}
    }

    if (res && res.success && Array.isArray(res.data)) {
      const sanitized = res.data.map((lesson: any) => ({
        ...lesson,
        questions: (lesson.questions || []).map((q: any, qIdx: number) => ({
          ...q,
          index: qIdx,
          timeLimit: q.timeLimit || 30,
        })),
      }));
      localStorage.setItem(LOCAL_STORAGE_QUIZ_QUESTIONS, JSON.stringify(sanitized));
      return { success: true, data: sanitized, source: 'sheet' };
    }

    if (res && res.message && res.message.includes('غير معروف')) {
      const cached = localStorage.getItem(LOCAL_STORAGE_QUIZ_QUESTIONS);
      let parsed: QuizLessonRow[] = [];
      if (cached) {
        try { parsed = JSON.parse(cached); } catch {}
      }
      return {
        success: false,
        data: parsed,
        error: 'خادم Google Apps Script بالشيت يحتاج إلى تحديث الكود ليتعرف على ورقة Questions-Qui. اضغط زر (كود Apps Script المحدث) أدناه لنسخه وتحديثه بالشيت.',
        source: parsed.length > 0 ? 'cache' : 'none'
      };
    }
  } catch (err: any) {
    console.warn('Could not fetch Questions-Qui from Google Sheets:', err);
  }

  const cached = localStorage.getItem(LOCAL_STORAGE_QUIZ_QUESTIONS);
  if (cached) {
    try {
      const parsed = JSON.parse(cached);
      return { success: false, data: parsed, error: 'تعذر الاتصال بالشيت، تم تحميل النسخة المحفوظة محلياً', source: 'cache' };
    } catch {}
  }

  return { success: false, data: [], error: 'تعذر جلب أسئلة التحدي من الشيت ولا توجد نسخة محفوظة محلياً', source: 'none' };
}

// Fetch Quiz Lessons / Question Sets from Google Sheets (Questions-Qui) - standard backward-compatible signature
export async function fetchQuizQuestionsDirect(): Promise<QuizLessonRow[]> {
  const result = await fetchQuizQuestionsDirectDetailed();
  return result.data;
}

// Save or Update a Quiz Lesson in Google Sheets (Questions-Qui)
export async function saveQuizLessonDirect(lesson: QuizLessonRow): Promise<{ success: boolean; message?: string }> {
  const existing = await fetchQuizQuestionsDirect();
  const index = existing.findIndex(l => l.title === lesson.title || (lesson.rowIndex && l.rowIndex === lesson.rowIndex));
  if (index >= 0) {
    existing[index] = lesson;
  } else {
    existing.push(lesson);
  }
  localStorage.setItem(LOCAL_STORAGE_QUIZ_QUESTIONS, JSON.stringify(existing));

  try {
    let res = await fetchGas({ action: 'saveQuizLessonDirect' }, 'POST', lesson);
    if (!res || res.message === 'الإجراء المطلوب غير معروف') {
      res = await fetchGas({ action: 'saveQuizLesson' }, 'POST', lesson);
    }
    if (!res || res.message === 'الإجراء المطلوب غير معروف') {
      res = await fetchGas({ action: 'saveLiveLessonDirect', sheetName: 'Questions-Qui' }, 'POST', {
        ...lesson,
        sheetName: 'Questions-Qui',
      });
    }
    return res || { success: true, message: 'تم حفظ أسئلة التحدي في ورقة Questions-Qui بنجاح! 🎯' };
  } catch (err: any) {
    console.error('Failed to save to Google Sheets Questions-Qui:', err);
    return { success: true, message: 'تم الحفظ محلياً بنجاح (سيتم الرفع للشيت عند توفر الاتصال)' };
  }
}

// Fetch Quiz Answers & Scores from Google Sheets (Answers-Qui)
export async function fetchQuizAnswersDirect(): Promise<QuizAnswerRecord[]> {
  try {
    let res = await fetchGas({ action: 'getQuizAnswersDirect' }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف') {
      res = await fetchGas({ action: 'getAnswersQui' }, 'GET');
    }
    if (!res || res.message === 'الإجراء المطلوب غير معروف') {
      res = await fetchGas({ action: 'getLiveAnswersDirect', sheetName: 'Answers-Qui' }, 'GET');
    }
    if (res && res.success && Array.isArray(res.data)) {
      localStorage.setItem(LOCAL_STORAGE_QUIZ_ANSWERS, JSON.stringify(res.data));
      return res.data;
    }
  } catch (err) {
    console.warn('Could not fetch Answers-Qui from Google Sheets:', err);
  }
  const cached = localStorage.getItem(LOCAL_STORAGE_QUIZ_ANSWERS);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch {}
  }
  return [];
}

// Batch Record Student Quiz Answers & Scores to Google Sheets (Answers-Qui)
export async function recordQuizAnswersBatchDirect(records: QuizAnswerRecord[]): Promise<{ success: boolean; count?: number; message?: string }> {
  try {
    let res = await fetchGas({ action: 'batchRecordQuizAnswersDirect' }, 'POST', {
      action: 'batchRecordQuizAnswersDirect',
      records: records
    });

    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      // Try alias action
      res = await fetchGas({ action: 'saveQuizAnswers' }, 'POST', {
        action: 'saveQuizAnswers',
        records: records
      });
    }

    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      // Try fallback to batchRecordLiveAnswersDirect with sheet target
      res = await fetchGas({ action: 'batchRecordLiveAnswersDirect' }, 'POST', {
        action: 'batchRecordLiveAnswersDirect',
        sheetName: 'Answers-Qui',
        sheet: 'Answers-Qui',
        records: records
      });
    }

    if (res && res.success) {
      return { success: true, count: records.length, message: res.message || 'تم ترحيل النتائج بنجاح' };
    }

    return res || { success: false, message: 'لم يتم استلام تأكيد من خادم Google Sheets' };
  } catch (err: any) {
    console.error('Error recording batch answers to Answers-Qui:', err);
    return { success: false, message: err.message };
  }
}

// Initialize / Auto-create Questions-Qui and Answers-Qui sheets in Google Spreadsheet
export async function setupQuizDirectSheetsApi(): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await fetchGas({ action: 'setupQuizDirectSheets' }, 'POST', { action: 'setupQuizDirectSheets' });
    return res || { success: true, message: 'تم إنشاء وتهيئة أوراق التحدي (Questions-Qui) و (Answers-Qui) في الشيت بنجاح! 🏆' };
  } catch (err: any) {
    console.error('Error creating quiz sheets in Google Sheets:', err);
    return { success: false, message: err.message || 'تعذر الاتصال بخادم Google Apps Script' };
  }
}


// ----------------------------------------------------
// Real-Time Live Hub (Powered by Firebase Firestore)
// Works seamlessly on Vercel and all static/serverless platforms
// ----------------------------------------------------

export {
  subscribeToLiveSession,
  getLiveSessionState,
  initLiveSession,
  returnToLiveExplanation,
  joinLiveSession,
  updateLivePin,
  pingLiveSession,
  leaveLiveSession,
  triggerLiveQuestion,
  submitLiveAnswer,
  revealLiveAnswer,
  resumeLiveVideo,
  finishLiveSession,
  resetLiveSession,
  startLiveProgram,
  endLiveProgram,
  toggleShowLessonsListInRoom,
  toggleShowPinInRoom,
  toggleShowQrInRoom,
  toggleShowFinishLessonInRoom,
  toggleShowRevealInRoom,
  toggleShowResumeInRoom,
  toggleShowSkipInRoom,
  toggleShowPlayPauseInRoom,
  toggleLiveVideoPlay,
  toggleShowOptionCountsInRoom,
  toggleShowStudentTextAnswersInRoom,
  getLiveBackup,
  restoreLiveBackup,
  sendStudentMessage,
  replyToStudentMessage,
  deleteStudentMessage,
  clearAllStudentMessages,
  toggleShowChatInRoom,
  toggleShowConnectedCountInRoom,
  sendTeacherBroadcastMessage,
  updateLivePdfState,
  toggleShowPdfInRoom,
  toggleShowPdfToStudents,
  updateLivePdfLaser,
  updateLivePdfAnnotations,
  startLiveQuiz,
  openLiveQuizLobby,
  launchLiveQuizQuestions,
  updateLiveQuizSettings,
  joinQuizLobby,
  endLiveQuiz,
  resetLiveQuiz,
  submitStudentQuizAnswer,
  markStudentQuizFinished,
  setStudentQuizRetryMode,
  clearConnectedStudents,
  stopAllActiveBroadcasts,
  clearSessionAnswersMemory,
  toggleLiveAccessMode,
  generateStreamToken,
  updateLiveStreamState,
  toggleLiveStream,
  updateLiveCaption,
  defaultLiveStreamConfig,
  defaultSubtitleState,
  updateLiveSubtitleState,
  setActiveScriptLine,
  subscribeToScriptSubtitles,
  getScriptSubtitles,
  saveScriptSubtitles,
  subscribeToAdminAccessConfig,
  getAdminAccessConfig,
  saveAdminAccessConfig,
  defaultAdminAccessConfig,
} from './lib/firebaseLiveService';

export {
  savePdfToIndexedDB,
  getPdfFromIndexedDB,
  deletePdfFromIndexedDB,
  uploadPdfToServer,
} from './lib/pdfStorage';

// Fetch Google Drive File or PDF as Base64 via Google Apps Script (Bypasses CORS and Download blocks completely)
export async function fetchDriveFileBase64(fileId: string): Promise<{ success: boolean; base64?: string; mimeType?: string; name?: string; message?: string }> {
  try {
    const res = await fetchGas({ action: 'readDriveFile', id: fileId });
    if (res && res.success && res.base64) {
      return res;
    }
    return { success: false, message: res?.message || 'تعذر استرجاع ملف الـ PDF من Google Drive' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'فشل الاتصال بـ Google Apps Script' };
  }
}

// ==========================================
// --- PDF LESSONS & TEACHING TOOLS HELPERS ---
// ==========================================

export function formatPdfEmbedUrl(rawUrl: string, page?: number): string {
  if (!rawUrl || !rawUrl.trim()) return '';
  let trimmed = rawUrl.trim();

  // 0. Local or server stored PDF
  if (trimmed.startsWith('local://')) {
    const safeId = trimmed.replace(/^local:\/\//, '').replace(/[^a-zA-Z0-9_-]/g, '_');
    return `/api/pdf/${safeId}${page && page > 1 ? `#page=${page}` : ''}`;
  }

  // 1. Google Docs (مستندات جوجل) -> تحويل تلقائي إلى preview
  const docsMatch = trimmed.match(/docs\.google\.com\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (docsMatch && docsMatch[1]) {
    return `https://docs.google.com/document/d/${docsMatch[1]}/preview`;
  }

  // 2. Google Slides (عروض جوجل التقديمية) -> تحويل تلقائي إلى preview
  const slidesMatch = trimmed.match(/docs\.google\.com\/presentation\/d\/([a-zA-Z0-9_-]+)/);
  if (slidesMatch && slidesMatch[1]) {
    return `https://docs.google.com/presentation/d/${slidesMatch[1]}/preview`;
  }

  // 3. Google Sheets (جداول بيانات جوجل) -> تحويل تلقائي إلى preview
  const sheetsMatch = trimmed.match(/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (sheetsMatch && sheetsMatch[1]) {
    return `https://docs.google.com/spreadsheets/d/${sheetsMatch[1]}/preview`;
  }

  // 4. Google Drive File (ملف PDF أو وسائط في Drive) -> تحويل تلقائي إلى preview
  const driveFileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (driveFileMatch && driveFileMatch[1]) {
    return `https://drive.google.com/file/d/${driveFileMatch[1]}/preview`;
  }

  const driveIdParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (driveIdParamMatch && driveIdParamMatch[1] && (trimmed.includes('drive.google.com') || trimmed.includes('docs.google.com'))) {
    return `https://drive.google.com/file/d/${driveIdParamMatch[1]}/preview`;
  }

  // 5. إذا كان الرابط من Google ويحتوي على /edit أو /view يتم استبداله بـ /preview
  if (trimmed.includes('google.com') && (trimmed.includes('/edit') || trimmed.includes('/view'))) {
    trimmed = trimmed.replace(/\/edit(\?[^#]*)?/, '/preview').replace(/\/view(\?[^#]*)?/, '/preview');
    return trimmed;
  }

  // 6. Direct PDF file URL with optional page hash
  if (trimmed.toLowerCase().endsWith('.pdf') || trimmed.includes('.pdf?')) {
    if (page && page > 1) {
      return `${trimmed}#page=${page}`;
    }
    return trimmed;
  }

  return trimmed;
}

const PDF_LESSONS_STORAGE_KEY = 'live_direct_pdf_lessons_catalog';

export function getSavedPdfLessons(): LivePdfItem[] {
  try {
    const raw = localStorage.getItem(PDF_LESSONS_STORAGE_KEY);
    if (!raw) {
      // Default sample lesson items for convenience
      const defaultSamples: LivePdfItem[] = [
        {
          id: 'sample-1',
          title: 'ملف الشرح النموذجي (Google Drive مثال)',
          url: 'https://drive.google.com/file/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs/view?usp=sharing',
          description: 'مثال على ملف بي دي اف تفاعلي جاهز للعرض',
          addedAt: Date.now(),
        },
      ];
      localStorage.setItem(PDF_LESSONS_STORAGE_KEY, JSON.stringify(defaultSamples));
      return defaultSamples;
    }
    return JSON.parse(raw);
  } catch (e) {
    return [];
  }
}

export function savePdfLessons(list: LivePdfItem[]): void {
  try {
    localStorage.setItem(PDF_LESSONS_STORAGE_KEY, JSON.stringify(list));
  } catch (e) {
    console.error('Failed to save PDF lessons catalog to localStorage', e);
  }
}

// Fetch PDF Lessons Catalog directly from Google Sheet (PDF-Lessons)
export async function fetchPdfLessonsFromSheet(): Promise<{ success: boolean; data: LivePdfItem[]; message?: string }> {
  try {
    let res = await fetchGas({ action: 'getPdfLessons' }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      try {
        res = await fetchGas({ action: 'getPdfLessons' }, 'POST', { action: 'getPdfLessons' });
      } catch (e2) {}
    }
    if (res && res.success && Array.isArray(res.data)) {
      const sheetItems: LivePdfItem[] = res.data.map((item: any, i: number) => ({
        id: item.id || `sheet-pdf-${i + 1}`,
        rowIndex: item.rowIndex || i + 2,
        title: item.title || `ملف ${i + 1}`,
        url: item.url || '',
        description: item.description || '',
        page: item.page || 1,
        storageType: 'url',
        addedAt: item.addedAt || Date.now(),
      }));

      // Combine with local offline/custom items
      const currentLocal = getSavedPdfLessons();
      const localOnly = currentLocal.filter(l => l.storageType === 'file' || l.id?.startsWith('local_'));
      const combined = [...sheetItems, ...localOnly];
      savePdfLessons(combined);
      return { success: true, data: combined };
    }
    return { success: false, data: getSavedPdfLessons(), message: res?.message || 'تعذر القراءة من الشيت' };
  } catch (err: any) {
    console.warn('Could not fetch PDF lessons from sheet:', err);
    return { success: false, data: getSavedPdfLessons(), message: err?.message };
  }
}

// Save or Update a PDF Lesson directly in Google Sheet (PDF-Lessons)
export async function savePdfLessonToSheet(lesson: {
  title: string;
  url: string;
  description?: string;
  page?: number;
  rowIndex?: number;
}): Promise<{ success: boolean; message?: string }> {
  try {
    const res = await fetchGas({ action: 'savePdfLesson' }, 'POST', {
      action: 'savePdfLesson',
      lesson
    });
    return res || { success: true, message: 'تم حفظ ملف الـ PDF في ورقة PDF-Lessons بنجاح' };
  } catch (err: any) {
    console.error('Error saving PDF lesson to sheet:', err);
    return { success: false, message: err?.message || 'تعذر الاتصال بـ Google Sheets' };
  }
}

// Initialize / Auto-create PDF-Lessons sheet in Google Spreadsheet via API
export async function setupPdfLessonsSheetApi(): Promise<{ success: boolean; message?: string }> {
  try {
    let res = await fetchGas({ action: 'setupPdfLessonsSheet' }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success === false) {
      res = await fetchGas({ action: 'setupPdfLessonsSheet' }, 'POST', { action: 'setupPdfLessonsSheet' });
    }
    return res || { success: true, message: 'تم إنشاء وتهيئة ورقة (PDF-Lessons) في الشيت بنجاح! 📄' };
  } catch (err: any) {
    console.error('Error setting up PDF-Lessons sheet:', err);
    return { success: false, message: err?.message || 'تعذر الاتصال بخادم Google Apps Script' };
  }
}

export { generatePinCode, clearLiveDirectLessonAnswers, clearLiveVideoLessonAnswers, setLiveBroadcastVolume } from './lib/firebaseLiveService';

// Safe POST JSON helper (avoids SyntaxError when static host returns HTML/404 page)
async function safePostJson(url: string, body: any): Promise<any | null> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function translateViaMyMemoryBrowser(text: string, targetLang: 'th' | 'en'): Promise<string> {
  try {
    const clean = text.trim().slice(0, 480);
    if (!clean) return '';
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(clean)}&langpair=ar|${targetLang}`
    );
    if (!res.ok) return '';
    const json = await res.json();
    const out = String(json?.responseData?.translatedText || '').trim();
    if (!out || out === clean || out.toUpperCase().includes('MYMEMORY WARNING')) {
      return '';
    }
    return out;
  } catch {
    return '';
  }
}

// AI Translation Client Helpers (Server /api -> Google Apps Script LanguageApp -> Browser Fallback)
export async function translateTextWithAi(text: string, targetLang: 'th' | 'en'): Promise<string> {
  try {
    // Tier 1: Express or Vercel /api/translate-ai
    const data = await safePostJson('/api/translate-ai', { text, targetLang });
    if (data?.success && data?.translated) {
      return data.translated;
    }

    // Tier 2: Connected Google Apps Script LanguageApp.translate
    if (isApiConfigured()) {
      try {
        const gasRes = await fetchGas(
          { action: 'translateLiveCaption' },
          'POST',
          { action: 'translateLiveCaption', text }
        );
        const picked = targetLang === 'th' ? gasRes?.th : gasRes?.en;
        if (picked && String(picked).trim()) {
          return String(picked).trim();
        }
      } catch {}
    }

    // Tier 3: Direct browser CORS fallback (MyMemory)
    const mm = await translateViaMyMemoryBrowser(text, targetLang);
    return mm || text;
  } catch (err) {
    console.warn('AI translation client error:', err);
    return text;
  }
}

export async function translateBatchWithAi(
  items: Array<{ key: string; ar: string }>
): Promise<Record<string, { th: string; en: string }>> {
  try {
    // Tier 1: Express or Vercel /api/translate-batch
    const data = await safePostJson('/api/translate-batch', { items });
    if (data?.success && data?.translations && Object.keys(data.translations).length > 0) {
      return data.translations;
    }

    // Tier 2: Connected Google Apps Script LanguageApp.translate
    if (isApiConfigured()) {
      try {
        const gasRes = await fetchGas(
          { action: 'translateBatch' },
          'POST',
          { action: 'translateBatch', items }
        );
        if (gasRes?.success && gasRes?.translations && Object.keys(gasRes.translations).length > 0) {
          return gasRes.translations;
        }
      } catch {}
    }

    // Tier 3: Direct browser CORS fallback (MyMemory) in small parallel batches
    const result: Record<string, { th: string; en: string }> = {};
    for (let i = 0; i < items.length; i += 4) {
      const slice = items.slice(i, i + 4);
      await Promise.all(
        slice.map(async (item) => {
          const src = (item.ar || '').trim();
          if (!src) return;
          const [th, en] = await Promise.all([
            translateViaMyMemoryBrowser(src, 'th'),
            translateViaMyMemoryBrowser(src, 'en'),
          ]);
          if (th || en) {
            result[item.key] = { th, en };
          }
        })
      );
    }
    return result;
  } catch (err) {
    console.warn('AI batch translation client error:', err);
    return {};
  }
}

export async function translateLiveCaption(text: string): Promise<{ th: string; en: string }> {
  try {
    // Tier 1: Express or Vercel /api/translate-live-caption
    const data = await safePostJson('/api/translate-live-caption', { text });
    if (data?.success && (data.th || data.en)) {
      return { th: data.th || '', en: data.en || '' };
    }

    // Tier 2: Connected Google Apps Script LanguageApp.translate
    if (isApiConfigured()) {
      try {
        const gasRes = await fetchGas(
          { action: 'translateLiveCaption' },
          'POST',
          { action: 'translateLiveCaption', text }
        );
        if (gasRes?.success && (gasRes.th || gasRes.en)) {
          return { th: gasRes.th || '', en: gasRes.en || '' };
        }
      } catch {}
    }

    // Tier 3: Direct browser CORS fallback (MyMemory)
    const [th, en] = await Promise.all([
      translateViaMyMemoryBrowser(text, 'th'),
      translateViaMyMemoryBrowser(text, 'en'),
    ]);
    return { th, en };
  } catch (err) {
    console.warn('Live caption translation failed:', err);
    return { th: '', en: '' };
  }
}

// ==========================================
// SCRIPT-FOLLOWED LIVE SUBTITLES (Live_Subtitles Sheet & Server TTS)
// ==========================================

export async function fetchLiveSubtitlesFromSheet(): Promise<{
  success: boolean;
  data: ScriptSubtitleLine[];
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, data: [], message: 'لم يتم تكوين رابط Google Sheets' };
  }
  try {
    let res = await fetchGas({ action: 'getLiveSubtitles' }, 'GET');
    if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success !== true) {
      try {
        res = await fetchGas({ action: 'getLiveSubtitles' }, 'POST', { action: 'getLiveSubtitles' });
      } catch {}
    }
    const rawArr = Array.isArray(res)
      ? res
      : res?.success === true && Array.isArray(res?.data)
      ? res.data
      : res?.success === true && Array.isArray(res?.lines)
      ? res.lines
      : null;

    if (rawArr) {
      const mapped: ScriptSubtitleLine[] = rawArr
        .map((row: any, idx: number) => ({
          id: String(row.id || `sub_${idx}_${Date.now()}`),
          lessonTitle: String(row.lessonTitle || row.lesson || row['عنوان الدرس'] || '').trim(),
          page: Math.max(1, Number(row.page || row['الصفحة'] || 1) || 1),
          order: typeof row.order === 'number' ? row.order : idx,
          arabic: String(row.arabic || row.ar || row['النص العربي'] || '').trim(),
          th: String(row.th || row.thai || row['التايلندية'] || '').trim(),
          en: String(row.en || row.english || row['الإنجليزية'] || '').trim(),
        }))
        .filter((r: ScriptSubtitleLine) => r.arabic || r.th || r.en);

      return { success: true, data: mapped };
    }
    const isOutdatedScript =
      res?.message === 'الإجراء المطلوب غير معروف' ||
      (res && typeof res === 'object' && ('profile' in res || 'header' in res));
    return {
      success: false,
      data: [],
      message: isOutdatedScript
        ? 'كود Apps Script المنشور على الشيت قديم ولا يحتوي على دوال Live_Subtitles! حدّث الكود من تبويب الإعدادات ⚙️ ثم انشر إصداراً جديداً.'
        : (res?.message || 'تعذر قراءة ورقة Live_Subtitles من الشيت'),
    };
  } catch (err: any) {
    console.warn('fetchLiveSubtitlesFromSheet error:', err);
    return { success: false, data: [], message: err?.message || 'فشل الاتصال بالشيت' };
  }
}

export async function saveLiveSubtitlesToSheet(
  lines: ScriptSubtitleLine[]
): Promise<{ success: boolean; message?: string }> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets' };
  }
  try {
    const cleanPayload = lines
      .filter((l) => (l.arabic || l.th || l.en).trim().length > 0)
      .map((l, idx) => ({
        id: l.id || `sub_${idx}`,
        lessonTitle: (l.lessonTitle || '').trim(),
        page: Math.max(1, Number(l.page) || 1),
        order: idx,
        arabic: (l.arabic || '').trim(),
        th: (l.th || '').trim(),
        en: (l.en || '').trim(),
      }));

    const res = await fetchGas({ action: 'saveLiveSubtitles' }, 'POST', {
      action: 'saveLiveSubtitles',
      lines: cleanPayload,
    });
    if (res && res.success === true) {
      return { success: true, message: res.message || 'تمت المزامنة مع ورقة Live_Subtitles في Google Sheets بنجاح' };
    }
    const isOutdatedScript =
      !res ||
      res.message === 'الإجراء المطلوب غير معروف' ||
      ('profile' in res && res.success !== true);
    return {
      success: false,
      message: isOutdatedScript
        ? 'لم يتم تحديث كود Apps Script المنشور في الشيت بعد! انسخ الكود من تبويب الإعدادات ⚙️ ثم اعمل نشر إصدار جديد في Apps Script.'
        : (res?.message || 'تعذر الحفظ في ورقة Live_Subtitles بالشيت'),
    };
  } catch (err: any) {
    console.warn('saveLiveSubtitlesToSheet error:', err);
    return { success: false, message: err?.message || 'فشل الحفظ في الشيت' };
  }
}

// Initialize / Auto-create Live_Subtitles sheet in Google Spreadsheet via API
export async function setupLiveSubtitlesSheetApi(): Promise<{ success: boolean; message?: string }> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    let res = await fetchGas({ action: 'setupLiveSubtitlesSheet' }, 'GET');
    if (!res || res.success !== true) {
      res = await fetchGas({ action: 'setupLiveSubtitlesSheet' }, 'POST', { action: 'setupLiveSubtitlesSheet' });
    }
    if (res && res.success === true) {
      return res;
    }
    return {
      success: false,
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور حالياً على الشيت قديم! افتح تبويب الإعدادات ⚙️ ← انسخ الكود المحدث ← الصقه في Apps Script ← انشر إصداراً جديداً (Manage Deployments -> New Version).',
    };
  } catch (err: any) {
    console.error('Error setting up Live_Subtitles sheet:', err);
    return { success: false, message: err?.message || 'تعذر الاتصال بخادم Google Apps Script' };
  }
}

export async function fetchTtsAudio(
  text: string,
  lang: 'ar' | 'th' | 'en',
  options?: { skipGemini?: boolean }
): Promise<{ success: boolean; audioDataUrl?: string; fallback?: 'browser'; source?: string }> {
  try {
    const data = await safePostJson('/api/tts', {
      text,
      lang,
      skipGemini: Boolean(options?.skipGemini),
    });
    if (data?.success && data?.audioDataUrl) {
      return { success: true, audioDataUrl: data.audioDataUrl, source: data.source };
    }
    return { success: false, fallback: 'browser' };
  } catch (err) {
    console.warn('fetchTtsAudio error:', err);
    return { success: false, fallback: 'browser' };
  }
}

// ==========================================
// ADMIN & HOME ACCESS CONTROL (ورقة أدمن + Firestore)
// ==========================================

function normalizeDigitString(val: string): string {
  return String(val || '')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString())
    .trim();
}

function normalizeYesNoCell(val: any, def: 'نعم' | 'لا'): 'نعم' | 'لا' {
  const s = String(val ?? '').trim().toLowerCase();
  if (!s) return def;
  if (['لا', 'no', 'false', '0', 'غير مسموح', 'موقوف', 'معطل'].includes(s)) return 'لا';
  if (['نعم', 'yes', 'true', '1', 'مسموح', 'نشط', 'مفعل'].includes(s)) return 'نعم';
  return def;
}

function mapRawAdminUsers(rawArr: any[]): AdminSheetUser[] {
  if (!Array.isArray(rawArr)) return [];
  return rawArr
    .map((row: any, idx: number) => ({
      id: String(row.id || `adm_${idx + 2}`),
      rowIndex: typeof row.rowIndex === 'number' ? row.rowIndex : idx + 2,
      name: String(row.name || row['الاسم'] || '').trim(),
      number: normalizeDigitString(String(row.number ?? row.code ?? row['الرقم'] ?? '')),
      allowHome: normalizeYesNoCell(row.allowHome ?? row['الصفحة الرئيسية'], 'نعم'),
      allowAdmin: normalizeYesNoCell(row.allowAdmin ?? row['لوحة التحكم'], 'لا'),
      status: normalizeYesNoCell(row.status ?? row['الحالة'], 'نعم'),
      notes: String(row.notes ?? row['ملاحظات'] ?? '').trim(),
    }))
    .filter((u) => u.name.length > 0 && u.number.length > 0);
}

export async function setupAdminSheetApi(): Promise<{
  success: boolean;
  users?: AdminSheetUser[];
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    let res = await fetchGas({ action: 'setupAdminSheet' }, 'GET');
    if (!res || res.success !== true) {
      res = await fetchGas({ action: 'setupAdminSheet' }, 'POST', { action: 'setupAdminSheet' });
    }
    if (res && res.success === true) {
      const fetched = await fetchAdminUsersFromSheet();
      return {
        success: true,
        users: fetched.data,
        message: res.message || 'تم إنشاء وتهيئة ورقة (أدمن) في الشيت بنجاح! 🔐',
      };
    }
    return {
      success: false,
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور حالياً على الشيت قديم! انسخ الكود المحدث من تبويب الإعدادات ⚙️ ثم اعمل نشر إصدار جديد في Apps Script.',
    };
  } catch (err: any) {
    console.error('Error setting up أدمن sheet:', err);
    return { success: false, message: err?.message || 'تعذر الاتصال بخادم Google Apps Script' };
  }
}

export async function fetchAdminUsersFromSheet(): Promise<{
  success: boolean;
  data: AdminSheetUser[];
  source: 'sheet' | 'firestore';
  message?: string;
}> {
  if (isApiConfigured()) {
    try {
      let res = await fetchGas({ action: 'getAdminUsers' }, 'GET');
      if (!res || res.message === 'الإجراء المطلوب غير معروف' || res.success !== true) {
        try {
          res = await fetchGas({ action: 'getAdminUsers' }, 'POST', { action: 'getAdminUsers' });
        } catch {}
      }
      const rawArr = Array.isArray(res)
        ? res
        : res?.success === true && Array.isArray(res?.data)
        ? res.data
        : null;

      if (rawArr) {
        const mapped = mapRawAdminUsers(rawArr);
        try {
          await saveAdminAccessConfig({ users: mapped });
        } catch {}
        return { success: true, data: mapped, source: 'sheet' };
      }

      const isOutdated =
        res?.message === 'الإجراء المطلوب غير معروف' ||
        (res && typeof res === 'object' && ('profile' in res || 'header' in res));
      if (isOutdated) {
        const fsCfg = await getAdminAccessConfig();
        return {
          success: false,
          data: fsCfg.users || [],
          source: 'firestore',
          message:
            'كود Apps Script المنشور على الشيت قديم ولا يحتوي على دوال ورقة (أدمن)! حدّث الكود من تبويب الإعدادات ⚙️ ثم انشر إصداراً جديداً.',
        };
      }
    } catch (err: any) {
      console.warn('fetchAdminUsersFromSheet error:', err);
    }
  }

  const fsCfg = await getAdminAccessConfig();
  return { success: true, data: fsCfg.users || [], source: 'firestore' };
}

export async function saveAdminUsersToSheet(
  users: AdminSheetUser[],
  flags?: Partial<Pick<AdminAccessConfig, 'requireHomeLogin' | 'requireAdminLogin'>>
): Promise<{ success: boolean; sheetSynced: boolean; message: string }> {
  const sanitized = mapRawAdminUsers(users);
  await saveAdminAccessConfig({
    users: sanitized,
    ...(flags || {}),
  });

  if (!isApiConfigured()) {
    return {
      success: true,
      sheetSynced: false,
      message: 'تم الحفظ في النظام، ولم يتم تكوين رابط Google Sheets بعد.',
    };
  }

  try {
    const res = await fetchGas({ action: 'saveAdminUsers' }, 'POST', {
      action: 'saveAdminUsers',
      users: sanitized,
    });
    if (res && res.success === true) {
      return {
        success: true,
        sheetSynced: true,
        message: res.message || `تم حفظ ومزامنة ${sanitized.length} حساب في ورقة (أدمن) والنظام بنجاح ✅`,
      };
    }
    const isOutdated =
      !res ||
      res.message === 'الإجراء المطلوب غير معروف' ||
      ('profile' in res && res.success !== true);
    return {
      success: true,
      sheetSynced: false,
      message: isOutdated
        ? 'تم الحفظ في النظام ⚡، لكن كود Apps Script في الشيت قديم! حدّث الكود من تبويب الإعدادات للمزامنة التلقائية مع ورقة (أدمن).'
        : (res?.message || 'تم الحفظ في النظام وتعذر التحديث في الشيت'),
    };
  } catch (err: any) {
    return {
      success: true,
      sheetSynced: false,
      message: `تم الحفظ في النظام، وتعذر الوصول للشيت: ${err?.message || ''}`,
    };
  }
}

export function matchAdminUserFromList(
  users: AdminSheetUser[],
  name: string,
  number: string,
  target: 'home' | 'admin'
): { success: boolean; user?: AdminSheetUser; message?: string } {
  const cleanName = normalizeArabicText(name);
  const cleanNum = normalizeDigitString(number);

  const numbersMatch = (a: string, b: string) => {
    const na = normalizeDigitString(a);
    const nb = normalizeDigitString(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    // Handle phone/ID numbers where Google Sheets stripped a leading 0
    if (na.length >= 6 && nb.length >= 6 && na.replace(/^0+/, '') === nb.replace(/^0+/, '')) {
      return true;
    }
    return false;
  };

  const matched = users.find(
    (u) =>
      normalizeArabicText(u.name) === cleanName &&
      numbersMatch(u.number, cleanNum)
  );

  if (!matched) {
    return {
      success: false,
      message: 'الاسم أو الرقم غير صحيح! يرجى التحقق من البيانات في ورقة Admin.',
    };
  }

  if (matched.status === 'لا') {
    return {
      success: false,
      message: 'تم إيقاف هذا الحساب من قبل الإدارة (الحالة: لا).',
    };
  }

  if (target === 'home' && matched.allowHome !== 'نعم') {
    return {
      success: false,
      message: 'هذا الحساب غير مصرح له بالدخول إلى صفحة التحكم السريع.',
    };
  }

  if (target === 'admin' && matched.allowAdmin !== 'نعم') {
    return {
      success: false,
      message: 'هذا الحساب لا يملك صلاحية الدخول إلى لوحة التحكم المركزية.',
    };
  }

  return { success: true, user: matched };
}

export async function verifyAdminCredentials(
  name: string,
  number: string,
  target: 'home' | 'admin'
): Promise<{
  success: boolean;
  user?: AdminSheetUser;
  message?: string;
  source?: 'sheet' | 'firestore' | 'bootstrap';
}> {
  const rawName = (name || '').trim();
  const rawNum = normalizeDigitString(number || '');

  if (!rawName || !rawNum) {
    return { success: false, message: 'يرجى إدخال الاسم والرقم معاً.' };
  }

  // 1. Try Google Sheets (Admin) directly via GAS if configured
  if (isApiConfigured()) {
    try {
      const gasRes = await fetchGas(
        {
          action: 'verifyAdminUser',
          name: rawName,
          number: rawNum,
          target,
        },
        'POST',
        {
          action: 'verifyAdminUser',
          name: rawName,
          number: rawNum,
          target,
        }
      );

      if (gasRes && typeof gasRes.success === 'boolean') {
        const isOutdatedOrMissing =
          gasRes.sheetMissing === true ||
          gasRes.sheetEmpty === true ||
          gasRes.message === 'الإجراء المطلوب غير معروف';

        if (!isOutdatedOrMissing) {
          if (gasRes.success && gasRes.user) {
            const mappedUser = mapRawAdminUsers([gasRes.user])[0];
            // Quietly refresh Firestore cache with latest sheet users
            fetchAdminUsersFromSheet().catch(() => {});
            return { success: true, user: mappedUser, source: 'sheet' };
          }
          return {
            success: false,
            message: gasRes.message || 'الاسم أو الرقم غير صحيح!',
            source: 'sheet',
          };
        }
      }
    } catch (err) {
      console.warn('verifyAdminUser GAS check failed, checking Firestore fallback:', err);
    }
  }

  // 2. Check Firestore synced registry
  const fsCfg = await getAdminAccessConfig();
  if (fsCfg.users && fsCfg.users.length > 0) {
    const check = matchAdminUserFromList(fsCfg.users, rawName, rawNum, target);
    return { ...check, source: 'firestore' };
  }

  // 3. Initial bootstrap fallback ONLY when neither Sheet nor Firestore has configured users yet
  const normName = normalizeArabicText(rawName);
  const bootstrapAccounts = [
    { name: 'Admin الخطاط سليمان ادم 2026', number: '0980877274', allowHome: 'نعم' as const, allowAdmin: 'نعم' as const },
    { name: 'الخطاط سليمان ادم', number: '0980877274', allowHome: 'نعم' as const, allowAdmin: 'لا' as const },
  ];

  const foundBootstrap = bootstrapAccounts.find(
    (b) => normalizeArabicText(b.name) === normName && b.number === rawNum
  );

  if (foundBootstrap) {
    if (target === 'admin' && foundBootstrap.allowAdmin !== 'نعم') {
      return {
        success: false,
        message: 'هذا الحساب لا يملك صلاحية الدخول إلى لوحة التحكم المركزية.',
        source: 'bootstrap',
      };
    }
    return {
      success: true,
      user: {
        id: 'bootstrap',
        name: rawName,
        number: rawNum,
        allowHome: foundBootstrap.allowHome,
        allowAdmin: foundBootstrap.allowAdmin,
        status: 'نعم',
        notes: 'حساب افتراضي',
      },
      source: 'bootstrap',
    };
  }

  return {
    success: false,
    message: 'الاسم أو الرقم غير صحيح! يرجى التحقق من البيانات المسجلة.',
    source: 'bootstrap',
  };
}

// ==========================================
// LIVE VOTING & POLLS (Firestore + Votes-Results Sheet)
// ==========================================
export {
  DEFAULT_VOTE_PRESET_OPTION_SETS,
  DEFAULT_VOTE_PRESET_QUESTIONS,
  DEFAULT_VOTE_EXTRA_GROUPS,
  defaultVotingConfigState,
  getGuestVoterId,
  getStudentVoterId,
  subscribeToVotingConfig,
  getVotingConfig,
  subscribeToVotingRoundActivity,
  startOrUpdatePoll,
  closeActivePoll,
  resetPollRound,
  exitAndResetVotingSession,
  updateVotingSettings,
  saveVotingPresets,
  registerVoteParticipant,
  submitVoteChoice,
  submitVoteExtraDetails,
} from './lib/firebaseLiveService';

export async function setupVotesSheetApi(): Promise<{
  success: boolean;
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    let res = await fetchGas({ action: 'setupVotesSheet' }, 'GET');
    if (!res || res.success !== true) {
      res = await fetchGas({ action: 'setupVotesSheet' }, 'POST', { action: 'setupVotesSheet' });
    }
    if (res && res.success === true) {
      return res;
    }
    return {
      success: false,
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور حالياً على الشيت لا يحتوي دالة ورقة التصويت! افتح الإعدادات ⚙️ ← انسخ الكود المحدث ← الصقه في Apps Script ← انشر إصداراً جديداً.',
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'تعذر الاتصال بخادم Google Apps Script' };
  }
}

export async function saveVoteResultToSheetApi(record: VoteSheetRecord): Promise<{
  success: boolean;
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    const res = await fetchGas({ action: 'saveVoteResult' }, 'POST', {
      action: 'saveVoteResult',
      record,
    });
    if (res && res.success === true) {
      return res;
    }
    return {
      success: false,
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور حالياً يحتاج للتحديث لتسجيل نتائج التصويت في ورقة Votes-Results.',
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'تعذر حفظ نتيجة التصويت في الشيت' };
  }
}

export async function fetchVoteResultsFromSheet(): Promise<{
  success: boolean;
  data: VoteSheetRecord[];
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, data: [], message: 'لم يتم تكوين رابط Google Sheets' };
  }
  try {
    const res = await fetchGas({ action: 'getVoteResults' }, 'GET');
    if (res && res.success && Array.isArray(res.data)) {
      return { success: true, data: res.data };
    }
    return { success: false, data: [], message: res?.message };
  } catch (err: any) {
    return { success: false, data: [], message: err?.message };
  }
}

// ==========================================
// --- EXTERNAL SPOKE-2 EXERCISES & LIVE-EXERCISES-RESULTS ---
// ==========================================

export const SPOKE2_DEFAULT_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbwQ15Ic3QPpITK1GlWOMYY8PQBBhmWxuYuFa5nbHIPqS3A9_z9p9r-4Nd0VfWn6yKpO3g/exec';

const SPOKE2_WEBHOOK_STORAGE_KEY = 'spoke2WebhookUrlOverride';

export function getSpokeWebhookUrl(overrideUrl?: string): string {
  if (overrideUrl && overrideUrl.trim().startsWith('http')) {
    return overrideUrl.trim();
  }
  try {
    const saved = localStorage.getItem(SPOKE2_WEBHOOK_STORAGE_KEY);
    if (saved && saved.trim().startsWith('http')) {
      return saved.trim();
    }
  } catch {}
  return SPOKE2_DEFAULT_WEBHOOK_URL;
}

export function setSpokeWebhookUrlLocal(url: string) {
  try {
    const clean = url.trim();
    if (clean) {
      localStorage.setItem(SPOKE2_WEBHOOK_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(SPOKE2_WEBHOOK_STORAGE_KEY);
    }
  } catch {}
}

async function fetchSpokeGetJson(webhookUrl: string, action: string): Promise<any> {
  const baseUrl = getSpokeWebhookUrl(webhookUrl);
  const sep = baseUrl.includes('?') ? '&' : '?';
  const targetUrl = `${baseUrl}${sep}action=${encodeURIComponent(action)}&_t=${Date.now()}`;

  try {
    const proxyRes = await fetch(`/api/spoke-proxy?url=${encodeURIComponent(targetUrl)}`);
    if (proxyRes.ok) {
      const json = await proxyRes.json().catch(() => null);
      if (json) return json;
    }
  } catch {}

  const directRes = await fetch(targetUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  return directRes.json();
}

async function fetchSpokePostJson(webhookUrl: string, payload: any): Promise<any> {
  const baseUrl = getSpokeWebhookUrl(webhookUrl);
  try {
    const proxyRes = await fetch('/api/spoke-proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: baseUrl, payload }),
    });
    if (proxyRes.ok) {
      const json = await proxyRes.json().catch(() => null);
      if (json) return json;
    }
  } catch {}

  const directRes = await fetch(baseUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    redirect: 'follow',
  });
  return directRes.json().catch(() => ({ success: directRes.ok }));
}

export async function fetchSpokeScheduleApi(webhookUrl?: string): Promise<{
  success: boolean;
  schedule: SpokeScheduleData | null;
  error?: string;
}> {
  try {
    const json = await fetchSpokeGetJson(webhookUrl || '', 'get_course_schedule');
    if (json && json.success) {
      return {
        success: true,
        schedule: {
          programs: Array.isArray(json.programs)
            ? json.programs
            : Array.isArray(json.settings?.programs)
            ? json.settings.programs
            : [],
          classrooms: Array.isArray(json.classrooms)
            ? json.classrooms
            : Array.isArray(json.settings?.classrooms)
            ? json.settings.classrooms
            : [],
          groups: Array.isArray(json.groups) ? json.groups : [],
          days: Array.isArray(json.days) ? json.days : [],
        },
      };
    }
    return {
      success: false,
      schedule: null,
      error: json?.error || json?.message || 'تعذر قراءة جدول البرامج والفصول من spoke-2',
    };
  } catch (err: any) {
    return {
      success: false,
      schedule: null,
      error: err?.message || 'خطأ في الاتصال بسكربت spoke-2',
    };
  }
}

export async function fetchSpokeRegistrantsApi(webhookUrl?: string): Promise<{
  success: boolean;
  registrants: SpokeRegistrant[];
  error?: string;
}> {
  try {
    // spoke-2's POST get_registrants handler returns Column P (preferredLang), while GET omits it.
    let json = await fetchSpokePostJson(webhookUrl || '', { action: 'get_registrants' }).catch(() => null);
    if (!json || !json.success || !Array.isArray(json.registrants)) {
      json = await fetchSpokeGetJson(webhookUrl || '', 'get_registrants');
    }
    if (json && json.success && Array.isArray(json.registrants)) {
      const registrants = json.registrants
        .filter((r: any) => r && (r.id || r.name))
        .map((r: any) => ({
          id: String(r.id || '').trim(),
          name: String(r.name || '').trim(),
          status: String(r.status || '').trim(),
          programId: String(r.programId || '').trim(),
          classroomId: String(r.classroomId || '').trim(),
          preferredLang: normalizeLanguage(
            r.preferredLang ?? r.lang ?? r.language ?? r.preferredLanguage
          ),
        }));
      return { success: true, registrants };
    }
    return {
      success: false,
      registrants: [],
      error: json?.error || json?.message || 'تعذر قراءة قائمة المسجلين من ورقة ID registrants',
    };
  } catch (err: any) {
    return {
      success: false,
      registrants: [],
      error: err?.message || 'خطأ في جلب قائمة الطلاب من spoke-2',
    };
  }
}

export async function fetchSpokeTelegramUsersApi(webhookUrl?: string): Promise<{
  success: boolean;
  users: SpokeTelegramUser[];
  error?: string;
}> {
  try {
    const json = await fetchSpokePostJson(webhookUrl || '', {
      action: 'get_telegram_users',
      sheetName: 'تيليغرام_الطلاب',
    });
    const list = json?.data?.users || json?.users;
    if (json && json.success !== false && Array.isArray(list)) {
      const users: SpokeTelegramUser[] = list
        .filter((u: any) => u && (u.chatId || u.studentId || u.studentName))
        .map((u: any) => ({
          studentId: String(u.studentId || '').trim(),
          studentName: String(u.studentName || '').trim(),
          chatId: String(u.chatId || '').trim(),
          telegramUsername: String(u.telegramUsername || '').trim() || undefined,
          notificationsEnabled: u.notificationsEnabled !== false,
        }));
      return { success: true, users };
    }
    return {
      success: false,
      users: [],
      error: json?.error || json?.message || 'تعذر قراءة قائمة تيليغرام_الطلاب من spoke-2',
    };
  } catch (err: any) {
    return {
      success: false,
      users: [],
      error: err?.message || 'خطأ في الاتصال بقائمة تيليغرام_الطلاب في spoke-2',
    };
  }
}

export async function fetchSpokeTelegramConfigApi(webhookUrl?: string): Promise<{
  success: boolean;
  hasBotToken: boolean;
  botUsername?: string;
  adminChatId?: string;
  spokeEnabled?: boolean;
  tokenSource?: 'env' | 'spoke2' | 'none';
  error?: string;
}> {
  try {
    const resolvedUrl = getSpokeWebhookUrl(webhookUrl);
    const directCfgRes = await fetch(
      `/api/telegram-send?webhookUrl=${encodeURIComponent(resolvedUrl)}&_t=${Date.now()}`
    ).catch(() => null);
    if (directCfgRes && directCfgRes.ok) {
      const directJson = await directCfgRes.json().catch(() => null);
      if (directJson) {
        return {
          success: Boolean(directJson.success || directJson.hasBotToken),
          hasBotToken: Boolean(directJson.hasBotToken),
          botUsername: String(directJson.botUsername || '').trim() || undefined,
          adminChatId: String(directJson.adminChatId || '').trim() || undefined,
          tokenSource: directJson.tokenSource,
          error: directJson.error,
        };
      }
    }

    const json = await fetchSpokeGetJson(webhookUrl || '', 'get_telegram_config');
    const cfg = json?.config || json?.data || json;
    if (json && json.success !== false && cfg) {
      const hasToken = Boolean(cfg.hasBotToken || String(cfg.botToken || '').trim());
      return {
        success: true,
        hasBotToken: hasToken,
        botUsername: String(cfg.botUsername || '').trim() || undefined,
        adminChatId: String(cfg.adminChatId || '').trim() || undefined,
        spokeEnabled: Boolean(cfg.enabled),
      };
    }
    return {
      success: false,
      hasBotToken: false,
      error: json?.error || json?.message || 'تعذر قراءة إعدادات تيليغرام من spoke-2',
    };
  } catch (err: any) {
    return {
      success: false,
      hasBotToken: false,
      error: err?.message || 'تعذر الاتصال بإعدادات تيليغرام في spoke-2',
    };
  }
}

export async function testTelegramAdminApi(params: {
  webhookUrl?: string;
  adminChatId?: string;
  botUsername?: string;
  message?: string;
}): Promise<{ success: boolean; sentCount?: number; message?: string }> {
  try {
    const resolvedUrl = getSpokeWebhookUrl(params.webhookUrl);
    const res = await fetch('/api/telegram-send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'test_admin',
        webhookUrl: resolvedUrl,
        adminChatId: params.adminChatId?.trim() || undefined,
        botUsername: params.botUsername?.trim() || undefined,
        message: params.message?.trim() || undefined,
      }),
    });
    const json = await res.json().catch(() => null);
    if (json) {
      return {
        success: Boolean(json.success),
        sentCount: typeof json.sentCount === 'number' ? json.sentCount : json.success ? 1 : 0,
        message: json.message || (json.success ? 'تم إرسال رسالة الاختبار بنجاح' : 'تعذر إرسال رسالة الاختبار'),
      };
    }
    return { success: false, message: 'تعذر الوصول إلى خادم تيليغرام' };
  } catch (err: any) {
    return { success: false, message: err?.message || 'خطأ أثناء اختبار إرسال تيليغرام' };
  }
}

export async function sendSpokeTelegramNotificationApi(
  webhookUrl: string,
  params: {
    studentId?: string;
    studentIds?: string[];
    studentName?: string;
    chatId?: string;
    message: string;
    photoUrl?: string;
    broadcastAll?: boolean;
  }
): Promise<{ success: boolean; sentCount?: number; message?: string }> {
  try {
    const resolvedUrl = getSpokeWebhookUrl(webhookUrl);
    if (params.chatId && params.chatId.trim()) {
      try {
        const directRes = await fetch('/api/telegram-send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            webhookUrl: resolvedUrl,
            chatId: params.chatId.trim(),
            message: params.message,
            photoUrl: params.photoUrl,
            studentName: params.studentName,
            studentId: params.studentId,
          }),
        });
        if (directRes.ok) {
          const directJson = await directRes.json().catch(() => null);
          if (directJson && typeof directJson.success === 'boolean') {
            return {
              success: directJson.success,
              sentCount: typeof directJson.sentCount === 'number' ? directJson.sentCount : directJson.success ? 1 : 0,
              message: directJson.message,
            };
          }
        }
      } catch {
        // Network error reaching /api/telegram-send -> fall back to spoke-2 webhook
      }
    }

    const res = await fetchSpokePostJson(webhookUrl || '', {
      action: 'send_telegram_notification',
      sheetName: 'تيليغرام_الطلاب',
      configSheetName: 'تيليغرام_الإعدادات',
      ...params,
    });
    const sentCount =
      typeof res?.data?.sentCount === 'number'
        ? res.data.sentCount
        : typeof res?.sentCount === 'number'
        ? res.sentCount
        : undefined;
    const rawFailed = res?.success === false || (typeof sentCount === 'number' && sentCount <= 0);
    return {
      success: Boolean(res) && !rawFailed,
      sentCount,
      message:
        res?.message ||
        res?.error ||
        (!rawFailed ? 'تم إرسال إشعار تيليغرام بنجاح' : 'تعذر إرسال إشعار تيليغرام'),
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'خطأ أثناء إرسال إشعار تيليغرام إلى spoke-2',
    };
  }
}

export async function fetchSpokeMatchingApi(webhookUrl?: string): Promise<{
  success: boolean;
  subjects: SpokeMatchingSubject[];
  error?: string;
}> {
  try {
    const res = await fetchSpokeGetJson(webhookUrl || '', 'get_matching');
    if (res && res.success && Array.isArray(res.subjects)) {
      const subjects: SpokeMatchingSubject[] = res.subjects.map((s: any, sIdx: number) => ({
        id: String(s.id || `subj_${sIdx + 1}`),
        subjectName: String(s.subjectName || s.subject || `الموضوع ${sIdx + 1}`).trim(),
        exercises: Array.isArray(s.exercises)
          ? s.exercises.map((ex: any, eIdx: number): SpokeMatchingExercise => ({
              id: String(ex.id || `ex_${eIdx + 1}`),
              exerciseNumber: Number(ex.exerciseNumber || eIdx + 1),
              questionText: String(ex.questionText || `صل الكلمات المناسبة ${eIdx + 1}`),
              pairs: Array.isArray(ex.pairs)
                ? ex.pairs.map((p: any, pIdx: number) => ({
                    id: String(p.id || `pair_${pIdx + 1}`),
                    rightText: String(p.rightText || ''),
                    leftText: String(p.leftText || ''),
                  }))
                : [],
              inputMode: ex.inputMode === 'voice_only' ? 'voice_only' : 'both',
              durationSeconds: typeof ex.durationSeconds === 'number' ? ex.durationSeconds : 4,
              lockOnMistake: Boolean(ex.lockOnMistake),
              showMistakeFeedback: ex.showMistakeFeedback !== false,
              allowSmartReassign: Boolean(ex.allowSmartReassign),
              allowRetry: ex.allowRetry !== false,
              maxRetries: typeof ex.maxRetries === 'number' ? ex.maxRetries : undefined,
            }))
          : [],
      }));
      return { success: true, subjects };
    }
    return {
      success: false,
      subjects: [],
      error: res?.error || res?.message || 'لم يتم العثور على تمارين الوصل في spoke-2',
    };
  } catch (err: any) {
    return {
      success: false,
      subjects: [],
      error: err?.message || 'تعذر جلب تمارين الوصل من spoke-2',
    };
  }
}

export async function submitSpokeMatchingAnswerApi(
  webhookUrl: string,
  payload: {
    studentId: string;
    studentName: string;
    subjectName: string;
    exerciseNumber: number;
    formulaString: string;
    percentage: number;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanId = String(payload.studentId || '').trim();
    if (!cleanId) {
      return { success: false, error: 'رقم الطالب في الشيت مطلوب للمزامنة مع answers 2' };
    }
    const timestamp = new Date().toISOString();
    const completionStatus = `مكتمل عبر البث المباشر - النسبة: ${payload.percentage}%`;
    const postPayload = {
      action: 'submit_matching_answer',
      sheetName: 'answers 2',
      studentId: cleanId,
      studentName: payload.studentName,
      subjectName: payload.subjectName,
      lessonSubject: payload.subjectName,
      exerciseNumber: payload.exerciseNumber,
      exerciseIndex: payload.exerciseNumber,
      resultFormula: payload.formulaString,
      summaryString: payload.formulaString,
      completionStatus,
      percentage: payload.percentage,
      timestamp,
    };
    const res = await fetchSpokePostJson(webhookUrl, postPayload);
    return {
      success: Boolean(res?.success !== false),
      error: res?.error || res?.message,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'تعذر إرسال النتيجة لورقة answers 2 في spoke-2',
    };
  }
}

export async function setupLiveExercisesSheetApi(): Promise<{
  success: boolean;
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    let res = await fetchGas({ action: 'setupLiveExercisesSheet' }, 'GET');
    if (!res || res.success !== true) {
      res = await fetchGas({ action: 'setupLiveExercisesSheet' }, 'POST', { action: 'setupLiveExercisesSheet' });
    }
    if (res && res.success === true) return res;
    return {
      success: false,
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور حالياً لا يحتوي ورقة Live-Exercises-Results. حدّث الكود من الإعدادات ⚙️.',
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'تعذر الاتصال بخادم Google Apps Script' };
  }
}

export async function saveLiveExerciseResultToSheetApi(record: LiveExerciseSheetRecord): Promise<{
  success: boolean;
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    const res = await fetchGas({ action: 'saveLiveExerciseResult' }, 'POST', {
      action: 'saveLiveExerciseResult',
      record,
    });
    if (res && res.success === true) return res;
    return {
      success: false,
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور يحتاج تحديثاً لحفظ نتائج التمارين في ورقة Live-Exercises-Results.',
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'تعذر حفظ نتيجة التمرين في الشيت' };
  }
}

export async function fetchLiveExerciseResultsFromSheet(): Promise<{
  success: boolean;
  data: LiveExerciseSheetRecord[];
  needsScriptUpdate?: boolean;
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, data: [], message: 'لم يتم تكوين رابط Google Sheets' };
  }
  try {
    let res = await fetchGas({ action: 'getLiveExerciseResults' }, 'GET');
    if (!res || res.success !== true) {
      // Try POST fallback in case GET handler lacks getLiveExerciseResults
      try {
        const postRes = await fetchGas({ action: 'getLiveExerciseResults' }, 'POST', {
          action: 'getLiveExerciseResults',
        });
        if (postRes && postRes.success === true) {
          res = postRes;
        }
      } catch {}
    }
    if (res && res.success && Array.isArray(res.data)) {
      return { success: true, data: res.data };
    }
    const looksOutdatedScript =
      res &&
      typeof res === 'object' &&
      ('profile' in res ||
        res.message === 'الإجراء المطلوب غير معروف' ||
        res.success === undefined);
    if (looksOutdatedScript) {
      return {
        success: false,
        data: [],
        needsScriptUpdate: true,
        message:
          'رابط Google Apps Script المنشور حالياً قديم ولا يدعم قراءة/حفظ ورقة Live-Exercises-Results. يرجى نسخ الكود المحدث من الإعدادات ⚙️ ثم إعادة النشر (إصدار جديد).',
      };
    }
    return { success: false, data: [], message: res?.message || 'تعذر قراءة سجل الشيت' };
  } catch (err: any) {
    return { success: false, data: [], message: err?.message || 'تعذر الاتصال بالشيت' };
  }
}

export async function fetchSpokePronunciationApi(webhookUrl?: string): Promise<{
  success: boolean;
  subjects: SpokePronunciationSubject[];
  items: SpokePronunciationItem[];
  error?: string;
}> {
  try {
    const res = await fetchSpokeGetJson(webhookUrl || '', 'get_pronunciation');
    if (res && res.success && Array.isArray(res.curriculum)) {
      const items: SpokePronunciationItem[] = res.curriculum
        .map((c: any, idx: number): SpokePronunciationItem => ({
          id: String(c.id || `pron_${idx + 1}`),
          lessonSubject: String(c.lessonSubject || c.subject || 'عام').trim() || 'عام',
          category: String(c.category || 'الكلمة').trim() || 'الكلمة',
          audioUrl: String(c.audioUrl || '').trim(),
          autoReadText: String(c.autoReadText || '').trim(),
          word: String(c.word || '').trim(),
          meaning: String(c.meaning || '').trim(),
          makhrajTip: String(c.makhrajTip || '').trim(),
          repeatCount: Math.max(1, Number(c.repeatCount || 1)),
          difficultyLevel: String(c.difficultyLevel || 'medium').trim(),
          recordingDuration: Math.max(2, Number(c.recordingDuration || 5)),
          allowRetry: c.allowRetry !== false,
          maxRetries: Math.max(0, Number(c.maxRetries ?? 2)),
        }))
        .filter((item: SpokePronunciationItem) => item.word !== '');

      const bySubject = new Map<string, SpokePronunciationItem[]>();
      items.forEach((item) => {
        const key = item.lessonSubject || 'عام';
        if (!bySubject.has(key)) bySubject.set(key, []);
        bySubject.get(key)!.push(item);
      });

      const subjects: SpokePronunciationSubject[] = Array.from(bySubject.entries()).map(
        ([subjectName, subItems], sIdx) => ({
          id: `pron_subj_${sIdx + 1}`,
          subjectName,
          items: subItems,
        })
      );

      return { success: true, subjects, items };
    }
    return {
      success: false,
      subjects: [],
      items: [],
      error: res?.error || res?.message || 'لم يتم العثور على تمارين النطق في spoke-2',
    };
  } catch (err: any) {
    return {
      success: false,
      subjects: [],
      items: [],
      error: err?.message || 'تعذر جلب تمارين النطق من spoke-2',
    };
  }
}

export async function submitSpokePronunciationAnswerApi(
  webhookUrl: string,
  payload: {
    studentId?: string;
    studentName: string;
    word: string;
    score: number;
    grade: string;
    detectedWord: string;
    engineUsed: string;
    feedback: string;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanName = String(payload.studentName || '').trim();
    if (!cleanName) {
      return { success: false, error: 'اسم الطالب مطلوب للمزامنة مع spoke-2' };
    }
    const postPayload = {
      action: 'record_submission',
      timestamp: new Date().toLocaleString('ar-SA'),
      studentId: String(payload.studentId || '').trim(),
      studentName: cleanName,
      word: payload.word,
      score: Number(payload.score || 0),
      grade: payload.grade || '',
      detectedWord: payload.detectedWord || '',
      engineUsed: payload.engineUsed || 'ai',
      feedback: payload.feedback || '',
    };
    const res = await fetchSpokePostJson(webhookUrl, postPayload);
    return {
      success: Boolean(res?.success !== false),
      error: res?.error || res?.message,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'تعذر ترحيل نتيجة النطق إلى spoke-2',
    };
  }
}

export async function evaluatePronunciationAudioApi(payload: {
  targetWord: string;
  category?: string;
  makhrajTip?: string;
  repeatCount?: number;
  difficultyLevel?: string;
  spokenText?: string;
  audioBase64?: string;
  audioMimeType?: string;
  lang?: 'ar' | 'th' | 'en';
}): Promise<{
  success: boolean;
  transcript?: string;
  evaluation?: {
    score: number;
    grade: string;
    gradeLocalized?: string;
    isMatch: boolean;
    repetitionsDetected: number;
    requiredRepetitions: number;
    feedback: string;
    feedbackLocalized?: string;
    makhrajAdvice: string;
    makhrajAdviceLocalized?: string;
    detectedWord: string;
    engineUsed: 'ai' | 'speech';
  };
  error?: string;
}> {
  try {
    const resp = await fetch('/api/evaluate-pronunciation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json: any = await resp.json().catch(() => null);
    if (!resp.ok || !json?.success) {
      return {
        success: false,
        error: unwrapFriendlyAiApiError(json?.error, payload.lang, `HTTP ${resp.status}`),
      };
    }
    return {
      success: true,
      transcript: json.transcript || '',
      evaluation: json.evaluation,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'تعذر الاتصال بخادم التحليل الصوتي',
    };
  }
}

export function parseSpokeWritingSteps(raw: any): SpokeWritingStep[] {
  let list: any[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) list = parsed;
      } catch {
        list = [];
      }
    }
  }
  return list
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
        audioHint: st.audioHint ? String(st.audioHint).trim() : undefined,
      };
    })
    .filter((x): x is SpokeWritingStep => Boolean(x));
}

export function parseSpokeWritingDifficulty(raw?: string): {
  levelLabel: string;
  hideDots: boolean;
  hideImage: boolean;
  maxRetriesFromDiff?: number;
} {
  const txt = String(raw || '').trim();
  const tokens = txt
    .split('|')
    .map((t) => t.trim())
    .filter(Boolean);
  let levelLabel = 'سهل';
  let hideDots = false;
  let hideImage = false;
  let maxRetriesFromDiff: number | undefined = undefined;

  for (const tok of tokens) {
    if (tok === 'سهل' || tok === 'متوسط' || tok === 'متقدم' || tok === 'صعب') {
      levelLabel = tok === 'صعب' ? 'متقدم' : tok;
    } else if (tok === 'بدون_نقاط') {
      hideDots = true;
    } else if (tok === 'بدون_صورة') {
      hideImage = true;
    } else if (tok.startsWith('إعادة:')) {
      const n = parseInt(tok.replace('إعادة:', '').trim(), 10);
      if (Number.isFinite(n) && n >= 0) maxRetriesFromDiff = n;
    }
  }
  return { levelLabel, hideDots, hideImage, maxRetriesFromDiff };
}

export async function fetchSpokeWritingLessonsApi(webhookUrl?: string): Promise<{
  success: boolean;
  subjects: SpokeWritingSubject[];
  lessons: SpokeWritingLesson[];
  error?: string;
}> {
  try {
    const res = await fetchSpokeGetJson(webhookUrl || '', 'get_writing_lessons');
    const rawList = Array.isArray(res?.lessons)
      ? res.lessons
      : Array.isArray(res?.curriculum)
      ? res.curriculum
      : Array.isArray(res?.data)
      ? res.data
      : [];

    if (res && res.success !== false && rawList.length > 0) {
      const lessons: SpokeWritingLesson[] = rawList
        .map((w: any, idx: number): SpokeWritingLesson => {
          const diffStr = String(w.difficulty || 'سهل|إعادة:3').trim();
          const parsedDiff = parseSpokeWritingDifficulty(diffStr);
          return {
            id: String(w.id || `write_${idx + 1}`),
            topic: String(w.topic || w.subject || 'عام').trim() || 'عام',
            category: String(w.category || 'حروف').trim() || 'حروف',
            imageUrl: String(w.imageUrl || '').trim(),
            title: String(w.title || '').trim(),
            arabicAudioText: String(w.arabicAudioText || '').trim(),
            repeatCount: Math.max(1, Number(w.repeatCount || 1)),
            difficulty: diffStr,
            allowRetry: w.allowRetry !== false,
            maxRetries: Math.max(
              0,
              Number(w.maxRetries ?? parsedDiff.maxRetriesFromDiff ?? 3)
            ),
            stepsData: parseSpokeWritingSteps(w.stepsData),
            slotIndex: Math.max(1, Number(w.slotIndex || idx + 1)),
            colStart: typeof w.colStart === 'number' ? w.colStart : undefined,
          };
        })
        .filter((l: SpokeWritingLesson) => l.title !== '');

      const bySubject = new Map<string, SpokeWritingLesson[]>();
      lessons.forEach((lesson) => {
        const key = lesson.topic || 'عام';
        if (!bySubject.has(key)) bySubject.set(key, []);
        bySubject.get(key)!.push(lesson);
      });

      const subjects: SpokeWritingSubject[] = Array.from(bySubject.entries()).map(
        ([subjectName, subLessons], sIdx) => ({
          id: `write_subj_${sIdx + 1}`,
          subjectName,
          lessons: subLessons,
        })
      );

      return { success: true, subjects, lessons };
    }

    return {
      success: false,
      subjects: [],
      lessons: [],
      error: res?.error || res?.message || 'لم يتم العثور على دروس سبورة الكتابة في spoke-2',
    };
  } catch (err: any) {
    return {
      success: false,
      subjects: [],
      lessons: [],
      error: err?.message || 'تعذر جلب دروس سبورة الكتابة من spoke-2',
    };
  }
}

export async function submitSpokeWritingAnswerApi(
  webhookUrl: string,
  payload: {
    studentId: string;
    studentName: string;
    topic: string;
    slotIndex: number;
    category?: string;
    text: string;
    imageBase64?: string;
    score: number;
    details: string;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanId = String(payload.studentId || '').trim();
    if (!cleanId) {
      return { success: false, error: 'رقم الطالب في الشيت مطلوب للمزامنة مع answers 4' };
    }
    const postPayload = {
      action: 'submit_writing_answer',
      sheetName: 'answers 4',
      studentId: cleanId,
      studentName: payload.studentName,
      topic: payload.topic,
      slotIndex: Math.max(1, Number(payload.slotIndex || 1)),
      category: payload.category || 'كتابة',
      text: payload.text,
      imageBase64: payload.imageBase64 || '',
      score: Number(payload.score || 0),
      details: payload.details || '',
      timestamp: new Date().toISOString(),
    };
    const res = await fetchSpokePostJson(webhookUrl, postPayload);
    return {
      success: Boolean(res?.success !== false),
      error: res?.error || res?.message,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'تعذر ترحيل نتيجة الكتابة إلى ورقة answers 4 في spoke-2',
    };
  }
}

export async function evaluateWritingDrawingApi(payload: {
  targetTitle: string;
  topic?: string;
  category?: string;
  difficulty?: string;
  repeatCount?: number;
  imageBase64: string;
  imageMimeType?: string;
  lang?: 'ar' | 'th' | 'en';
  stepStats?: {
    hasSteps: boolean;
    totalSteps: number;
    completedSteps: number;
    startViolations: number;
    endViolations: number;
    stepScore: number;
  } | null;
  templateStats?: {
    hasTemplate: boolean;
    coveragePct: number;
    precisionPct: number;
    templateScore: number;
  } | null;
}): Promise<{
  success: boolean;
  evaluation?: {
    score: number;
    aiScore?: number;
    stepScore?: number;
    templateScore?: number;
    grade: string;
    gradeLocalized?: string;
    isMatch: boolean;
    feedback: string;
    feedbackLocalized?: string;
    strokeAdvice: string;
    strokeAdviceLocalized?: string;
    engineUsed: 'ai';
  };
  error?: string;
}> {
  try {
    const resp = await fetch('/api/evaluate-writing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json: any = await resp.json().catch(() => null);
    if (!resp.ok || !json?.success) {
      return {
        success: false,
        error: unwrapFriendlyAiApiError(json?.error, payload.lang, `HTTP ${resp.status}`),
      };
    }
    return {
      success: true,
      evaluation: json.evaluation,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'تعذر الاتصال بخادم تقييم الكتابة بالذكاء الاصطناعي',
    };
  }
}

export async function fetchSpokeDictationApi(webhookUrl?: string): Promise<{
  success: boolean;
  subjects: SpokeDictationSubject[];
  error?: string;
}> {
  try {
    const res = await fetchSpokeGetJson(webhookUrl || '', 'get_dictation');
    if (res && res.success && Array.isArray(res.subjects)) {
      const subjects: SpokeDictationSubject[] = res.subjects
        .map((s: any, sIdx: number): SpokeDictationSubject => {
          const subjectName = String(s.subjectName || s.subject || `الموضوع ${sIdx + 1}`).trim();
          const exercises: SpokeDictationExercise[] = Array.isArray(s.exercises)
            ? s.exercises
                .map((ex: any, eIdx: number): SpokeDictationExercise => ({
                  id: String(ex.id || `dict_${sIdx + 1}_${eIdx + 1}`),
                  exerciseNumber: Number(ex.exerciseNumber || eIdx + 1),
                  subjectName,
                  questionText: String(ex.questionText || '').trim(),
                  scrambledPool: String(ex.scrambledPool || '').trim(),
                  correctAnswer: String(ex.correctAnswer || '').trim(),
                  settingsString: String(ex.settingsString || '').trim(),
                  durationSeconds:
                    typeof ex.durationSeconds === 'number' ? ex.durationSeconds : 5,
                  allowRetry: ex.allowRetry !== false,
                  maxRetries: Math.max(0, Number(ex.maxRetries ?? 3)),
                }))
                .filter((ex: SpokeDictationExercise) => ex.correctAnswer !== '')
            : [];
          return {
            id: String(s.id || `dict_subj_${sIdx + 1}`),
            subjectName,
            exercises,
          };
        })
        .filter((s: SpokeDictationSubject) => s.exercises.length > 0);
      return { success: true, subjects };
    }
    return {
      success: false,
      subjects: [],
      error: res?.error || res?.message || 'لم يتم العثور على تمارين الإملاء في spoke-2',
    };
  } catch (err: any) {
    return {
      success: false,
      subjects: [],
      error: err?.message || 'تعذر جلب تمارين الإملاء من spoke-2',
    };
  }
}

export async function submitSpokeDictationAnswerApi(
  webhookUrl: string,
  payload: {
    studentId?: string;
    studentName: string;
    subjectName: string;
    exerciseNumber: number;
    targetText: string;
    studentText: string;
    score: number;
    grade: string;
    formulaString: string;
  }
): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanName = String(payload.studentName || '').trim();
    const cleanId = String(payload.studentId || '').trim();
    if (!cleanId && !cleanName) {
      return { success: false, error: 'بيانات الطالب مطلوبة للمزامنة مع spoke-2' };
    }
    const postPayload = {
      action: 'submit_dictation_answer',
      sheetName: 'answers 3',
      studentId: cleanId,
      studentName: cleanName,
      subjectName: payload.subjectName,
      lessonSubject: payload.subjectName,
      exerciseNumber: payload.exerciseNumber,
      exerciseIndex: payload.exerciseNumber,
      targetText: payload.targetText,
      studentText: payload.studentText,
      score: Number(payload.score || 0),
      percentage: Number(payload.score || 0),
      grade: payload.grade,
      resultFormula: payload.formulaString,
      summaryString: payload.formulaString,
      timestamp: new Date().toISOString(),
    };
    const res = await fetchSpokePostJson(webhookUrl, postPayload);
    return {
      success: Boolean(res?.success !== false),
      error: res?.error || res?.message,
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'تعذر ترحيل نتيجة الإملاء إلى spoke-2',
    };
  }
}

function unwrapFriendlyAiApiError(
  rawErr: any,
  lang?: 'ar' | 'th' | 'en',
  fallback = 'تعذر إتمام التقييم'
): string {
  const txt = String(rawErr || '').trim();
  if (!txt) return fallback;
  const lower = txt.toLowerCase();
  if (
    txt.startsWith('{') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('429') ||
    lower.includes('rate-limit')
  ) {
    if (lang === 'th') {
      return 'ระบบ AI ถูกใช้งานเต็มโควตาชั่วคราว กรุณารอสักครู่แล้วลองใหม่อีกครั้ง';
    }
    if (lang === 'en') {
      return 'AI quota is temporarily busy. Please wait a moment and try again.';
    }
    return 'تم بلوغ الحد اليومي المؤقت لنموذج الذكاء الاصطناعي حالياً. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.';
  }
  return txt;
}

// ==========================================
// ATTENDANCE SHEET ('الحضور') GOOGLE SHEETS API
// ==========================================

export async function setupAttendanceSheetApi(): Promise<{
  success: boolean;
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    let res = await fetchGas({ action: 'setupAttendanceSheet' }, 'GET');
    if (!res || res.success !== true) {
      res = await fetchGas({ action: 'setupAttendanceSheet' }, 'POST', {
        action: 'setupAttendanceSheet',
      });
    }
    if (res && res.success === true) return res;
    return {
      success: false,
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور لا يحتوي ورقة (الحضور) بعد. يرجى تحديث الكود من الإعدادات ⚙️.',
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'تعذر تهيئة ورقة الحضور في الشيت' };
  }
}

export async function initSessionAttendanceSheetApi(payload: {
  sessionId: string;
  dateStr: string;
  rosterSource: string;
  programName: string;
  classroomName: string;
  students: Array<{
    studentId: string;
    studentName: string;
    status?: 'حاضر' | 'غائب';
    joinedTimeStr?: string;
    exercisesSolvedCount?: number;
    averageScore?: number | null;
    finalEvaluation?: string;
    answersDetails?: string;
    telegramStatus?: string;
    directQuestionsSummary?: string;
    videoQuestionsSummary?: string;
    quizSummary?: string;
    finalResultSummary?: string;
  }>;
}): Promise<{ success: boolean; count?: number; message?: string }> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets' };
  }
  try {
    const res = await fetchGas({ action: 'initSessionAttendance' }, 'POST', {
      action: 'initSessionAttendance',
      ...payload,
    });
    if (res && res.success === true) return res;
    return {
      success: false,
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script يحتاج تحديثاً لدعم مزامنة ورقة (الحضور).',
    };
  } catch (err: any) {
    return { success: false, message: err?.message || 'تعذر تحديث ورقة الحضور في الشيت' };
  }
}

export async function markStudentPresentSheetApi(payload: {
  sessionId: string;
  dateStr: string;
  rosterSource: string;
  programName: string;
  classroomName: string;
  studentId: string;
  studentName: string;
  joinedTimeStr: string;
}): Promise<{ success: boolean; message?: string }> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets' };
  }
  try {
    const res = await fetchGas({ action: 'markStudentAttendancePresent' }, 'POST', {
      action: 'markStudentAttendancePresent',
      ...payload,
    });
    return res && typeof res.success === 'boolean' ? res : { success: false };
  } catch (err: any) {
    return { success: false, message: err?.message || 'تعذر تسجيل الحضور في الشيت' };
  }
}

export async function finalizeSessionAttendanceSheetApi(payload: {
  sessionId: string;
  dateStr: string;
  rosterSource: string;
  programName: string;
  classroomName: string;
  records: Array<{
    studentId: string;
    studentName: string;
    status: 'حاضر' | 'غائب';
    joinedTimeStr?: string;
    exercisesSolvedCount: number;
    averageScore: number | null;
    finalEvaluation: string;
    answersDetails: string;
    telegramStatus?: string;
    directQuestionsSummary?: string;
    videoQuestionsSummary?: string;
    quizSummary?: string;
    finalResultSummary?: string;
  }>;
}): Promise<{ success: boolean; updated?: number; message?: string }> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets' };
  }
  try {
    const res = await fetchGas({ action: 'finalizeSessionAttendance' }, 'POST', {
      action: 'finalizeSessionAttendance',
      ...payload,
    });
    return res && typeof res.success === 'boolean' ? res : { success: false };
  } catch (err: any) {
    return { success: false, message: err?.message || 'تعذر حفظ النتائج النهائية في ورقة الحضور' };
  }
}

export async function fetchSessionAttendanceSheetApi(sessionId?: string): Promise<{
  success: boolean;
  data: LiveAttendanceRecord[];
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, data: [], message: 'لم يتم تكوين رابط Google Sheets' };
  }
  try {
    const params: Record<string, string> = { action: 'getSessionAttendanceRecords' };
    if (sessionId) params.sessionId = sessionId;
    const res = await fetchGas(params, 'GET');
    if (res && res.success && Array.isArray(res.data)) {
      return { success: true, data: res.data };
    }
    return { success: false, data: [], message: res?.message || 'تعذر جلب سجل الحضور من الشيت' };
  } catch (err: any) {
    return { success: false, data: [], message: err?.message || 'تعذر قراءة ورقة الحضور' };
  }
}

export async function fetchGeminiUsageReportApi(): Promise<GeminiUsageReportResponse> {
  try {
    const resp = await fetch('/api/gemini-usage', { method: 'GET' });
    const json = await resp.json().catch(() => null);
    if (!resp.ok || !json?.success) {
      return {
        success: false,
        error: json?.error || `HTTP ${resp.status}`,
      };
    }
    return json as GeminiUsageReportResponse;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'تعذر الاتصال بخادم مراقبة استهلاك Gemini',
    };
  }
}

export async function updateGeminiUsageSettingsApi(payload: {
  planTier?: 'free' | 'paid';
  dailyLimits?: Record<string, number>;
  resetToday?: boolean;
}): Promise<GeminiUsageReportResponse> {
  try {
    const resp = await fetch('/api/gemini-usage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await resp.json().catch(() => null);
    if (!resp.ok || !json?.success) {
      return {
        success: false,
        error: json?.error || `HTTP ${resp.status}`,
      };
    }
    return json as GeminiUsageReportResponse;
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'تعذر تحديث إعدادات حد الاستهلاك اليومي',
    };
  }
}

// ==========================================
// COURSE ARCHIVE ('أرشيف_الحضور' / 'سجل_الحضور_المباشر') & CLEAN RESET APIS
// ==========================================

export interface PreparedAttendanceRow {
  dateStr: string;
  sessionId: string;
  rosterSource: string;
  programName: string;
  classroomName: string;
  studentId: string;
  studentName: string;
  status: 'حاضر' | 'غائب';
  joinedTimeStr: string;
  exercisesSolvedCount: number;
  averageScore: number | null;
  finalEvaluation: string;
  answersDetails: string;
  telegramStatus: string;
  directQuestionsSummary: string;
  videoQuestionsSummary: string;
  quizSummary: string;
  finalResultSummary: string;
}

export async function prepareAttendanceForArchiveApi(): Promise<{
  success: boolean;
  count: number;
  records: PreparedAttendanceRow[];
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, count: 0, records: [], message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    let res = await fetchGas({ action: 'prepareAttendanceForArchive' }, 'POST', {
      action: 'prepareAttendanceForArchive',
      writeBackSummaries: true,
    });
    if (!res || typeof res.success !== 'boolean') {
      res = await fetchGas({ action: 'prepareAttendanceForArchive' }, 'GET');
    }
    if (res && res.success === true) {
      return {
        success: true,
        count: Number(res.count || (Array.isArray(res.records) ? res.records.length : 0)),
        records: Array.isArray(res.records) ? res.records : [],
        message: res.message,
      };
    }
    return {
      success: false,
      count: 0,
      records: [],
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور لا يدعم تجهيز الأرشفة بعد. يرجى تحديث الكود من الإعدادات ⚙️.',
    };
  } catch (err: any) {
    return {
      success: false,
      count: 0,
      records: [],
      message: err?.message || 'تعذر تجميع وتجهيز بيانات الحضور للأرشفة',
    };
  }
}

export async function syncAttendanceArchiveToSpoke2Api(
  webhookUrl: string | undefined,
  payload: {
    courseLabel: string;
    archivedAt: string;
    sheetName?: string;
    records: PreparedAttendanceRow[];
  }
): Promise<{ success: boolean; count?: number; message?: string }> {
  try {
    const res = await fetchSpokePostJson(webhookUrl || '', {
      action: 'archive_live_attendance',
      sheetName: payload.sheetName || 'سجل_الحضور_المباشر',
      courseLabel: payload.courseLabel,
      archivedAt: payload.archivedAt,
      records: payload.records,
    });
    if (res && res.success === true) {
      return {
        success: true,
        count: Number(res.count ?? payload.records.length),
        message: res.message || `تم ترحيل ${payload.records.length} سجل إلى سجل_الحضور_المباشر في spoke-2`,
      };
    }
    const rawMsg = String(res?.message || res?.error || '').trim();
    return {
      success: false,
      message: rawMsg || 'لم يستجب سكربت spoke-2 بالنجاح. تأكد من إضافة دالة استقبال (archive_live_attendance) ونشر التحديث في spoke-2.',
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'تعذر الاتصال بسكربت spoke-2 أثناء ترحيل سجل_الحضور_المباشر',
    };
  }
}

export async function archiveAttendanceToSheetApi(payload: {
  courseLabel: string;
  archivedAt?: string;
}): Promise<{ success: boolean; archivedCount?: number; message?: string }> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    const res = await fetchGas({ action: 'archiveAttendanceToSheet' }, 'POST', {
      action: 'archiveAttendanceToSheet',
      courseLabel: payload.courseLabel,
      archivedAt: payload.archivedAt,
    });
    if (res && res.success === true) {
      return {
        success: true,
        archivedCount: Number(res.archivedCount || 0),
        message: res.message,
      };
    }
    return {
      success: false,
      message: res?.message || 'تعذر نسخ البيانات إلى ورقة أرشيف_الحضور',
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'تعذر أرشفة ورقة الحضور في الشيت',
    };
  }
}

export async function clearCourseSheetsAfterArchiveApi(): Promise<{
  success: boolean;
  clearedSheets?: string[];
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    const res = await fetchGas({ action: 'clearCourseSheetsAfterArchive' }, 'POST', {
      action: 'clearCourseSheetsAfterArchive',
      confirmClear: true,
    });
    if (res && res.success === true) {
      clearSystemLiveAnswersHistoryT();
      return {
        success: true,
        clearedSheets: Array.isArray(res.clearedSheets) ? res.clearedSheets : [],
        message: res.message,
      };
    }
    return {
      success: false,
      message: res?.message || 'تعذر مسح أوراق الدورة من Google Sheets',
    };
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || 'تعذر تفريغ الأوراق في Google Sheets',
    };
  }
}

export async function fetchAttendanceArchiveRecordsApi(courseLabel?: string): Promise<{
  success: boolean;
  data: AttendanceArchiveRecord[];
  courses: string[];
  sheetMissing?: boolean;
  message?: string;
}> {
  if (!isApiConfigured()) {
    return { success: false, data: [], courses: [], message: 'لم يتم تكوين رابط Google Sheets في الإعدادات بعد' };
  }
  try {
    let res = await fetchGas(
      {
        action: 'getAttendanceArchiveRecords',
        ...(courseLabel && courseLabel !== 'ALL' ? { courseLabel } : {}),
      },
      'GET'
    );
    if (!res || typeof res.success !== 'boolean') {
      res = await fetchGas({ action: 'getAttendanceArchiveRecords' }, 'POST', {
        action: 'getAttendanceArchiveRecords',
        ...(courseLabel && courseLabel !== 'ALL' ? { courseLabel } : {}),
      });
    }
    if (res && res.success === true) {
      return {
        success: true,
        data: Array.isArray(res.data) ? res.data : [],
        courses: Array.isArray(res.courses) ? res.courses : [],
        sheetMissing: Boolean(res.sheetMissing),
      };
    }
    return {
      success: false,
      data: [],
      courses: [],
      message:
        res?.message && res.message !== 'الإجراء المطلوب غير معروف'
          ? res.message
          : 'كود Apps Script المنشور لا يدعم قراءة أرشيف_الحضور بعد. يرجى تحديث الكود من الإعدادات ⚙️.',
    };
  } catch (err: any) {
    return {
      success: false,
      data: [],
      courses: [],
      message: err?.message || 'تعذر قراءة سجل الأرشيف من Google Sheets',
    };
  }
}







