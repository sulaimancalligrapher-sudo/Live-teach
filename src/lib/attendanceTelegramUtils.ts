import {
  LiveAttendanceActivityLine,
  LiveAttendanceConfig,
  LiveAttendanceRecord,
  LiveAttendanceTelegramSettings,
  LiveConnectedStudent,
  LiveDailyStudentScoreRecord,
  LiveDirectLessonRow,
  LiveLessonRow,
  LiveSessionState,
  SpokeRegistrant,
  SpokeScheduleData,
  SpokeTelegramUser,
  TelegramLocalizedText,
  TelegramMessageLang,
  TelegramSendLanguageMode,
  isLiveQuestionGraded,
  normalizeArabicText,
} from '../types';
import {
  SPOKE2_DEFAULT_WEBHOOK_URL,
  fetchLiveQuestionsDirect,
  fetchLiveQuestionsT,
  fetchSettingsStudentsFromSheet,
  fetchSpokeRegistrantsApi,
  fetchSpokeScheduleApi,
  fetchSpokeTelegramUsersApi,
  finalizeSessionAttendanceSheetApi,
  initSessionAttendanceSheetApi,
  markStudentPresentSheetApi,
  sendSpokeTelegramNotificationApi,
} from '../api';
import {
  buildAttendanceStudentKey,
  claimAutomatedTelegramEvent,
  defaultLiveAttendanceConfig,
  finalizeSessionAttendanceFirestore,
  getSessionAttendanceRecordsOnce,
  getSessionDailyScoresOnce,
  markStudentAttendancePresentFirestore,
  syncSessionAttendanceRosterFirestore,
} from './firebaseLiveService';
import {
  getLocalizedEvaluationGrade,
  getPronunciationGradeLabel,
} from './pronunciationUtils';

export type TelegramTemplateKey =
  | 'start'
  | 'login'
  | 'warning'
  | 'thankYou'
  | 'endAbsent';

export interface AttendanceRosterEntry {
  key: string;
  studentId: string;
  name: string;
  programName?: string;
  classroomName?: string;
  chatId?: string;
  telegramUsername?: string;
  telegramLinked: boolean;
  notificationsEnabled: boolean;
  preferredLang?: TelegramMessageLang;
}

export const DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES: Record<
  TelegramTemplateKey,
  Required<TelegramLocalizedText>
> = {
  start: {
    ar: 'السلام عليكم {name} 👋\nبدأت الآن الحصة المباشرة لبرنامج: {program} ({classroom})\nرمز الدخول: {pin}\nرابط الدخول المباشر:\n{link}',
    th: 'อัสสลามุอะลัยกุม {name} 👋\nการเรียนสดเริ่มขึ้นแล้วสำหรับโปรแกรม: {program} ({classroom})\nรหัสเข้าเรียน: {pin}\nลิงก์เข้าเรียนสด:\n{link}',
    en: 'Assalamu Alaikum {name} 👋\nThe live session has started for: {program} ({classroom})\nEntry PIN: {pin}\nDirect Join Link:\n{link}',
  },
  login: {
    ar: 'مرحباً {name} ✅\nتم تأكيد تسجيل دخولك وحضورك بنجاح في الحصة المباشرة لبرنامج {program}.',
    th: 'สวัสดี {name} ✅\nยืนยันการเข้าสู่ระบบและเช็คชื่อเข้าเรียนสดในโปรแกรม {program} เรียบร้อยแล้ว',
    en: 'Hello {name} ✅\nYour login and attendance for the live session ({program}) have been confirmed.',
  },
  warning: {
    ar: 'تنبيه حضور ({wave}/{maxWaves}) ⏰\nالطالب/ة {name}: لم نرصد دخولك بعد في حصة {program}.\nتفضل بالدخول عبر الرابط:\n{link}\nالرمز: {pin}',
    th: 'แจ้งเตือนการเข้าเรียน ({wave}/{maxWaves}) ⏰\nคุณ {name}: เรายังไม่พบการเข้าเรียนของคุณในคาบ {program}\nกรุณาเข้าเรียนผ่านลิงก์:\n{link}\nรหัส: {pin}',
    en: 'Attendance Reminder ({wave}/{maxWaves}) ⏰\n{name}: We have not detected your entry in {program} yet.\nPlease join via:\n{link}\nPIN: {pin}',
  },
  thankYou: {
    ar: 'شكراً لحضورك وتفاعلك يا {name} 🌟\nانتهت حصة اليوم من برنامج {program} ({classroom}) بنجاح، ونسعد برؤيتك في الحصة القادمة!',
    th: 'ขอบคุณสำหรับการเข้าร่วมและการมีส่วนร่วมของคุณ {name} 🌟\nการเรียนสดในโปรแกรม {program} ({classroom}) จบลงด้วยดี แล้วพบกันใหม่ในคาบถัดไป!',
    en: "Thank you for attending and participating, {name} 🌟\nToday's live session for {program} ({classroom}) has ended. See you in the next class!",
  },
  endAbsent: {
    ar: 'إشعار غياب 📋\nالطالب/ة {name}: انتهت حصة اليوم ({program}) وتم تسجيل عدم دخولك للبث المباشر.',
    th: 'แจ้งการขาดเรียน 📋\nคุณ {name}: คาบเรียนวันนี้ ({program}) จบลงแล้ว และระบบบันทึกว่าคุณไม่ได้เข้าร่วมการเรียนสด',
    en: 'Absence Notice 📋\n{name}: Today’s live session ({program}) has ended and your absence was recorded.',
  },
};

export const DEFAULT_TELEGRAM_TEMPLATES = {
  start: DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.start.ar,
  login: DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.login.ar,
  warning: DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.warning.ar,
  thankYou: DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.thankYou.ar,
  endAbsent: DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES.endAbsent.ar,
};

export function getSingleLangTemplateText(
  key: TelegramTemplateKey,
  tg: LiveAttendanceTelegramSettings | undefined,
  lang: TelegramMessageLang
): string {
  const loc = tg?.localizedTemplates?.[key];
  const locVal = loc?.[lang]?.trim();
  if (locVal) return locVal;

  if (lang === 'ar') {
    const legacy =
      key === 'start'
        ? tg?.customStartTemplate
        : key === 'login'
          ? tg?.customLoginTemplate
          : key === 'warning'
            ? tg?.customWarningTemplate
            : key === 'thankYou'
              ? tg?.customThankYouTemplate
              : tg?.customEndAbsentTemplate;
    if (legacy && legacy.trim()) return legacy.trim();
  }

  return DEFAULT_MULTILINGUAL_TELEGRAM_TEMPLATES[key][lang];
}

export function resolveLocalizedTemplateString(
  key: TelegramTemplateKey,
  tg: LiveAttendanceTelegramSettings | undefined,
  studentPreferredLang?: TelegramMessageLang
): string {
  const mode: TelegramSendLanguageMode = tg?.sendLanguageMode || 'ar';
  const arText = getSingleLangTemplateText(key, tg, 'ar');
  const thText = getSingleLangTemplateText(key, tg, 'th');
  const enText = getSingleLangTemplateText(key, tg, 'en');

  if (mode === 'th') return thText || arText;
  if (mode === 'en') return enText || arText;
  if (mode === 'ar_th') return thText && thText !== arText ? `${arText}\n\n${thText}` : arText;
  if (mode === 'ar_en') return enText && enText !== arText ? `${arText}\n\n${enText}` : arText;
  if (mode === 'all') {
    const parts = [arText, thText, enText].filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx);
    return parts.join('\n\n');
  }
  if (mode === 'student_pref') {
    const p = studentPreferredLang || 'ar';
    if (p === 'th') return thText || arText;
    if (p === 'en') return enText || arText;
    return arText;
  }
  return arText;
}

export function combineCustomMultilingualText(
  texts: { ar?: string; th?: string; en?: string },
  mode: TelegramSendLanguageMode = 'ar',
  studentPreferredLang?: TelegramMessageLang
): string {
  const arText = String(texts.ar || '').trim();
  const thText = String(texts.th || '').trim();
  const enText = String(texts.en || '').trim();

  if (mode === 'th') return thText || arText || enText;
  if (mode === 'en') return enText || arText || thText;
  if (mode === 'ar_th') return [arText, thText].filter(Boolean).join('\n\n') || enText;
  if (mode === 'ar_en') return [arText, enText].filter(Boolean).join('\n\n') || thText;
  if (mode === 'all') return [arText, thText, enText].filter(Boolean).join('\n\n');
  if (mode === 'student_pref') {
    const p = studentPreferredLang || 'ar';
    if (p === 'th') return thText || arText || enText;
    if (p === 'en') return enText || arText || thText;
    return arText || thText || enText;
  }
  return arText || thText || enText;
}

export async function translateTelegramTextWithVariables(
  sourceArabicText: string
): Promise<{ success: boolean; th?: string; en?: string; error?: string }> {
  const raw = String(sourceArabicText || '').trim();
  if (!raw) return { success: false, error: 'النص العربي فارغ' };

  const tokens: string[] = [];
  const tokenized = raw.replace(/\{\{?[a-zA-Z0-9_]+\}?\}/g, (match) => {
    const idx = tokens.length;
    tokens.push(match);
    return `__VAR_${idx}__`;
  });

  const restoreTokens = (translated: string) =>
    String(translated || '').replace(/__\s*VAR_(\d+)\s*__/gi, (full, idxStr) => {
      const idx = Number(idxStr);
      return tokens[idx] !== undefined ? tokens[idx] : full;
    });

  try {
    const res = await fetch('/api/translate-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ key: 'msg', ar: tokenized }],
      }),
    });
    const json = await res.json().catch(() => null);
    const pair = json?.translations?.msg;
    if (json?.success && pair && (pair.th || pair.en)) {
      return {
        success: true,
        th: restoreTokens(pair.th || ''),
        en: restoreTokens(pair.en || ''),
      };
    }
    return { success: false, error: json?.error || 'تعذر الترجمة التلقائية الآن' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'خطأ في الاتصال بخدمة الترجمة' };
  }
}

export function isRegistrantActiveStatus(status?: string): boolean {
  const s = normalizeArabicText(status || '');
  if (!s) return true;
  if (
    s.includes('معطل') ||
    s.includes('محظور') ||
    s.includes('ملغي') ||
    s.includes('موقوف') ||
    s === 'inactive' ||
    s === 'disabled' ||
    s === 'blocked'
  ) {
    return false;
  }
  return s.includes('مفعل') || s === 'active' || s === 'enabled' || true;
}

export function matchRegistrantToSelection(
  registrant: SpokeRegistrant,
  selectedProgramId: string,
  selectedProgramName: string,
  selectedClassroomId: string,
  selectedClassroomName: string
): boolean {
  if (!isRegistrantActiveStatus(registrant.status)) return false;

  const regProg = normalizeArabicText(registrant.programId || '');
  const selProgIdNorm = normalizeArabicText(selectedProgramId);
  const selProgNameNorm = normalizeArabicText(selectedProgramName);

  const progOk =
    !selectedProgramId ||
    selectedProgramId === 'ALL' ||
    regProg === selProgIdNorm ||
    (Boolean(selProgNameNorm) && regProg === selProgNameNorm);

  if (!progOk) return false;

  const regClass = normalizeArabicText(registrant.classroomId || '');
  const selClassIdNorm = normalizeArabicText(selectedClassroomId);
  const selClassNameNorm = normalizeArabicText(selectedClassroomName);

  const classOk =
    !selectedClassroomId ||
    selectedClassroomId === 'ALL' ||
    regClass === selClassIdNorm ||
    (Boolean(selClassNameNorm) && regClass === selClassNameNorm);

  return classOk;
}

function normalizeTelegramPrefLang(val: any): TelegramMessageLang {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'th' || s.startsWith('th') || s.includes('thai') || s.includes('تايل')) return 'th';
  if (s === 'en' || s.startsWith('en') || s.includes('eng') || s.includes('إنج') || s.includes('انج')) {
    return 'en';
  }
  return 'ar';
}

export function resolveExpectedAttendanceRoster(params: {
  rosterSource: 'spoke_registrants' | 'settings';
  registrants: SpokeRegistrant[];
  settingsStudents: Array<{ name: string; sheet: string }>;
  telegramUsers: SpokeTelegramUser[];
  schedule: SpokeScheduleData | null;
  selectedProgramId?: string;
  selectedClassroomId?: string;
}): AttendanceRosterEntry[] {
  const {
    rosterSource,
    registrants,
    settingsStudents,
    telegramUsers,
    schedule,
    selectedProgramId = 'ALL',
    selectedClassroomId = 'ALL',
  } = params;

  const tgById = new Map<string, SpokeTelegramUser>();
  const tgByName = new Map<string, SpokeTelegramUser>();
  for (const u of telegramUsers) {
    if (u.studentId) tgById.set(u.studentId.trim(), u);
    const nName = normalizeArabicText(u.studentName || '');
    if (nName) tgByName.set(nName, u);
  }

  const findTg = (id: string, name: string): SpokeTelegramUser | undefined => {
    const cleanId = (id || '').trim();
    if (cleanId && tgById.has(cleanId)) return tgById.get(cleanId);
    const nName = normalizeArabicText(name || '');
    if (nName && tgByName.has(nName)) return tgByName.get(nName);
    return undefined;
  };

  if (rosterSource === 'settings') {
    return settingsStudents
      .filter((s) => Boolean((s.name || '').trim()))
      .map((s, idx) => {
        const tg = findTg(s.sheet, s.name);
        return {
          key: `set_${s.sheet || idx}_${normalizeArabicText(s.name)}`,
          studentId: (s.sheet || '').trim(),
          name: s.name.trim(),
          chatId: tg?.chatId,
          telegramUsername: tg?.telegramUsername,
          telegramLinked: Boolean(tg?.chatId),
          notificationsEnabled: tg ? tg.notificationsEnabled !== false : false,
        };
      });
  }

  const selectedProgramObj = (schedule?.programs || []).find((p) => p.id === selectedProgramId);
  const selectedClassroomObj = (schedule?.classrooms || []).find((c) => c.id === selectedClassroomId);
  const selectedProgName = selectedProgramObj?.name || '';
  const selectedClassName = selectedClassroomObj?.name || '';

  return registrants
    .filter((r) =>
      matchRegistrantToSelection(
        r,
        selectedProgramId,
        selectedProgName,
        selectedClassroomId,
        selectedClassName
      )
    )
    .map((r, idx) => {
      const tg = findTg(r.id, r.name);
      return {
        key: `reg_${r.id || idx}_${normalizeArabicText(r.name)}`,
        studentId: (r.id || '').trim(),
        name: (r.name || '').trim(),
        programName: r.programId || undefined,
        classroomName: r.classroomId || undefined,
        chatId: tg?.chatId,
        telegramUsername: tg?.telegramUsername,
        telegramLinked: Boolean(tg?.chatId),
        notificationsEnabled: tg ? tg.notificationsEnabled !== false : false,
        preferredLang: normalizeTelegramPrefLang(r.preferredLang),
      };
    });
}

function findMatchingConnectedStudent(
  entry: { studentId?: string; sheetNumber?: string; name?: string; username?: string },
  connectedStudents: LiveConnectedStudent[]
): LiveConnectedStudent | undefined {
  const entryId = (entry.studentId || entry.sheetNumber || '').trim();
  const entryName = normalizeArabicText(entry.name || entry.username || '');
  return connectedStudents.find((c) => {
    const cId = (c.sheetNumber || '').trim();
    const cName = normalizeArabicText(c.username || '');
    if (entryId && cId && entryId === cId) return true;
    if (entryName && cName && entryName === cName) return true;
    return false;
  });
}

export function isStudentInConnectedList(
  entry: { studentId?: string; sheetNumber?: string; name?: string; username?: string },
  connectedStudents: LiveConnectedStudent[]
): boolean {
  return Boolean(findMatchingConnectedStudent(entry, connectedStudents));
}

export function computePresentAndAbsentRoster(
  expectedRoster: AttendanceRosterEntry[],
  connectedStudents: LiveConnectedStudent[]
): {
  presentRoster: AttendanceRosterEntry[];
  absentRoster: AttendanceRosterEntry[];
} {
  const presentRoster: AttendanceRosterEntry[] = [];
  const absentRoster: AttendanceRosterEntry[] = [];
  for (const r of expectedRoster) {
    const connected = findMatchingConnectedStudent(r, connectedStudents);
    if (connected) {
      presentRoster.push({
        ...r,
        preferredLang: connected.preferredLang || r.preferredLang || 'ar',
      });
    } else {
      absentRoster.push(r);
    }
  }
  return { presentRoster, absentRoster };
}

// Include all connected students who have Telegram linked (even if joined during open mode or outside filter)
export function buildPresentThankYouRecipients(
  expectedRoster: AttendanceRosterEntry[],
  connectedStudents: LiveConnectedStudent[],
  telegramUsers: SpokeTelegramUser[]
): AttendanceRosterEntry[] {
  const { presentRoster } = computePresentAndAbsentRoster(expectedRoster, connectedStudents);
  const result: AttendanceRosterEntry[] = [...presentRoster];
  const seenChatIds = new Set(presentRoster.map((r) => String(r.chatId || '').trim()).filter(Boolean));
  const seenStudentIds = new Set(presentRoster.map((r) => String(r.studentId || '').trim()).filter(Boolean));
  const seenNames = new Set(presentRoster.map((r) => normalizeArabicText(r.name)).filter(Boolean));

  for (const c of connectedStudents) {
    const cId = String(c.sheetNumber || '').trim();
    const cName = normalizeArabicText(c.username || '');
    if ((cId && seenStudentIds.has(cId)) || (cName && seenNames.has(cName))) continue;

    const tg = telegramUsers.find(
      (u) =>
        (cId && String(u.studentId || '').trim() === cId) ||
        (cName && normalizeArabicText(u.studentName || '') === cName)
    );
    if (!tg || !tg.chatId || tg.notificationsEnabled === false) continue;

    const cleanChat = String(tg.chatId).trim();
    if (seenChatIds.has(cleanChat)) continue;

    seenChatIds.add(cleanChat);
    if (cId) seenStudentIds.add(cId);
    if (cName) seenNames.add(cName);

    result.push({
      key: `conn_tg_${cId || cleanChat}_${cName}`,
      studentId: tg.studentId || cId,
      name: c.username || tg.studentName || 'طالب',
      chatId: cleanChat,
      telegramUsername: tg.telegramUsername,
      telegramLinked: true,
      notificationsEnabled: true,
      preferredLang: c.preferredLang || 'ar',
    });
  }

  return result;
}

function escapeTelegramHtmlText(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeTelegramHtmlMessage(raw: string): string {
  return String(raw || '').replace(/&(?!amp;|lt;|gt;|quot;|#\d+;|#x[0-9a-f]+;)/gi, '&amp;');
}

export function formatTelegramTemplate(
  template: string,
  vars: {
    name?: string;
    program?: string;
    classroom?: string;
    link?: string;
    pin?: string;
    wave?: number;
    maxWaves?: number;
    results?: string;
    score?: string;
    grade?: string;
    attendanceTime?: string;
    details?: string;
  }
): string {
  const formatted = template
    .replace(/\{name\}|\{\{name\}\}/g, escapeTelegramHtmlText(vars.name || 'طالبنا العزيز'))
    .replace(/\{program\}|\{\{program\}\}/g, escapeTelegramHtmlText(vars.program || 'البرنامج المباشر'))
    .replace(/\{classroom\}|\{\{classroom\}\}/g, escapeTelegramHtmlText(vars.classroom || 'الفصل'))
    .replace(/\{link\}|\{\{link\}\}/g, escapeTelegramHtmlText(vars.link || ''))
    .replace(/\{pin\}|\{\{pin\}\}/g, escapeTelegramHtmlText(vars.pin || '---'))
    .replace(/\{wave\}|\{\{wave\}\}/g, String(vars.wave ?? 1))
    .replace(/\{maxWaves\}|\{\{maxWaves\}\}/g, String(vars.maxWaves ?? 2))
    .replace(/\{results\}|\{\{results\}\}/g, escapeTelegramHtmlText(vars.results || ''))
    .replace(/\{score\}|\{\{score\}\}/g, escapeTelegramHtmlText(vars.score || ''))
    .replace(/\{grade\}|\{\{grade\}\}/g, escapeTelegramHtmlText(vars.grade || ''))
    .replace(
      /\{attendance_time\}|\{\{attendance_time\}\}/g,
      escapeTelegramHtmlText(vars.attendanceTime || '')
    )
    .replace(/\{details\}|\{\{details\}\}/g, escapeTelegramHtmlText(vars.details || ''))
    .trim();
  return sanitizeTelegramHtmlMessage(formatted);
}

export async function dispatchSpokeTelegramToRecipients(params: {
  webhookUrl: string;
  recipients: AttendanceRosterEntry[];
  template?: string;
  templateKey?: TelegramTemplateKey;
  tgSettings?: LiveAttendanceTelegramSettings;
  localizedCustom?: TelegramLocalizedText;
  vars: {
    program?: string;
    classroom?: string;
    link?: string;
    pin?: string;
    wave?: number;
    maxWaves?: number;
  };
  perStudentVars?: (
    student: AttendanceRosterEntry,
    resolvedLang: TelegramMessageLang
  ) => {
    results?: string;
    score?: string;
    grade?: string;
    attendanceTime?: string;
    details?: string;
    appendResultsBlock?: string;
  };
}): Promise<{
  attempted: number;
  succeeded: number;
  failed: number;
  lastMessage?: string;
  perStudentStatus: Record<string, boolean>;
}> {
  const {
    webhookUrl,
    recipients,
    template,
    templateKey,
    tgSettings,
    localizedCustom,
    vars,
    perStudentVars,
  } = params;

  const perStudentStatus: Record<string, boolean> = {};
  const eligible = recipients.filter(
    (r) => r.telegramLinked && r.notificationsEnabled !== false && Boolean(r.chatId || r.studentId)
  );
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      failed: 0,
      lastMessage: 'لا يوجد طلاب مفعّلون ومربوطون في ورقة تيليغرام_الطلاب ضمن القائمة المختارة',
      perStudentStatus,
    };
  }

  let succeeded = 0;
  let failed = 0;
  let lastMessage = '';
  let lastErrorMessage = '';

  const chunkSize = 4;
  for (let i = 0; i < eligible.length; i += chunkSize) {
    const chunk = eligible.slice(i, i + chunkSize);
    const results = await Promise.all(
      chunk.map(async (student) => {
        const mode = tgSettings?.sendLanguageMode || 'ar';
        const effectiveLang: TelegramMessageLang =
          mode === 'th'
            ? 'th'
            : mode === 'en'
            ? 'en'
            : mode === 'student_pref'
            ? student.preferredLang || 'ar'
            : 'ar';

        let rawTemplate = template || '';
        if (localizedCustom) {
          rawTemplate = combineCustomMultilingualText(
            localizedCustom,
            mode,
            student.preferredLang
          );
        } else if (templateKey) {
          rawTemplate = resolveLocalizedTemplateString(
            templateKey,
            tgSettings,
            student.preferredLang
          );
        }

        const extraVars = perStudentVars ? perStudentVars(student, effectiveLang) : {};
        const hasResultsPlaceholder =
          /\{results\}|\{\{results\}\}|\{score\}|\{\{score\}\}/i.test(rawTemplate);
        if (!hasResultsPlaceholder && extraVars.appendResultsBlock) {
          rawTemplate = `${rawTemplate.trim()}\n\n${extraVars.appendResultsBlock}`;
        }

        const sendRes = await sendSpokeTelegramNotificationApi(webhookUrl, {
          studentId: student.studentId || undefined,
          studentName: student.name,
          chatId: student.chatId,
          message: formatTelegramTemplate(rawTemplate, {
            ...vars,
            ...extraVars,
            name: student.name,
          }),
        });
        return { student, sendRes };
      })
    );
    for (const { student, sendRes } of results) {
      const sKey = buildAttendanceStudentKey(student.studentId, student.name);
      perStudentStatus[sKey] = Boolean(sendRes.success);
      if (sendRes.success) {
        succeeded += 1;
        if (sendRes.message) lastMessage = sendRes.message;
      } else {
        failed += 1;
        if (sendRes.message) lastErrorMessage = sendRes.message;
      }
    }
  }

  return {
    attempted: eligible.length,
    succeeded,
    failed,
    lastMessage: lastErrorMessage || lastMessage,
    perStudentStatus,
  };
}

export async function triggerAutomatedRosterTelegram(params: {
  eventType: 'start' | 'warning' | 'end_absent' | 'end_thankyou';
  stateSnapshot: LiveSessionState;
  pinOverride?: string;
  waveNumber?: number;
  connectedStudentsSnapshot?: LiveConnectedStudent[];
}): Promise<{ attempted: number; succeeded: number; failed: number; lastMessage?: string } | null> {
  const {
    eventType,
    stateSnapshot,
    pinOverride,
    waveNumber,
    connectedStudentsSnapshot,
  } = params;
  const attCfg = stateSnapshot.attendanceConfig || defaultLiveAttendanceConfig;
  const tg = attCfg.telegram;
  if (!tg?.enabled) return null;

  const webhook = attCfg.spokeWebhookUrl || SPOKE2_DEFAULT_WEBHOOK_URL;
  const [schedRes, regRes, tgRes, setRes] = await Promise.all([
    fetchSpokeScheduleApi(webhook),
    attCfg.rosterSource === 'spoke_registrants'
      ? fetchSpokeRegistrantsApi(webhook)
      : Promise.resolve({ success: true, registrants: [] as SpokeRegistrant[] }),
    fetchSpokeTelegramUsersApi(webhook),
    attCfg.rosterSource === 'settings'
      ? fetchSettingsStudentsFromSheet()
      : Promise.resolve({ success: true, students: [] as Array<{ name: string; sheet: string }> }),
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

  const activeConnected = connectedStudentsSnapshot || stateSnapshot.connectedStudents || [];
  const { absentRoster } = computePresentAndAbsentRoster(expected, activeConnected);

  const { programLabel, classroomLabel } = getProgramAndClassroomLabels(attCfg, schedRes.schedule);
  const activePin = pinOverride || stateSnapshot.sessionPin || '';
  const linkWithPin =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?page=live-student${activePin ? `&pin=${encodeURIComponent(activePin)}` : ''}`
      : '';

  const recipients =
    eventType === 'start'
      ? expected
      : eventType === 'end_thankyou'
        ? buildPresentThankYouRecipients(expected, activeConnected, tgRes.users)
        : absentRoster;

  if (recipients.length === 0) {
    return { attempted: 0, succeeded: 0, failed: 0 };
  }

  const templateKey: TelegramTemplateKey =
    eventType === 'start'
      ? 'start'
      : eventType === 'warning'
        ? 'warning'
        : eventType === 'end_thankyou'
          ? 'thankYou'
          : 'endAbsent';

  return dispatchSpokeTelegramToRecipients({
    webhookUrl: webhook,
    recipients,
    templateKey,
    tgSettings: tg,
    vars: {
      program: programLabel,
      classroom: classroomLabel,
      link: linkWithPin,
      pin: activePin || '---',
      wave: waveNumber || 1,
      maxWaves: tg.absenceMaxWarnings || 2,
    },
  });
}

export async function dispatchProgramEndTelegramNotifications(params: {
  stateSnapshot: LiveSessionState;
  connectedStudentsSnapshot?: LiveConnectedStudent[];
  onNotice?: (text: string, type?: 'success' | 'error') => void;
}): Promise<void> {
  const { stateSnapshot, connectedStudentsSnapshot, onNotice } = params;
  const tg = stateSnapshot.attendanceConfig?.telegram;
  if (!tg?.enabled) return;
  if (!tg.sendAbsentSummaryOnEnd && !tg.sendThankYouOnEnd) return;

  const sessionId = stateSnapshot.sessionId || 'live-main';
  const claimed = await claimAutomatedTelegramEvent({ sessionId, kind: 'end' });
  if (!claimed) return;

  const tasks: Promise<void>[] = [];

  if (tg.sendThankYouOnEnd) {
    tasks.push(
      triggerAutomatedRosterTelegram({
        eventType: 'end_thankyou',
        stateSnapshot,
        connectedStudentsSnapshot,
      })
        .then((res) => {
          if (!res || res.attempted === 0) return;
          if (res.succeeded === 0) {
            onNotice?.(
              `فشل إرسال رسالة الشكر في تيليغرام (0 من ${res.attempted}): ${res.lastMessage || ''}`,
              'error'
            );
          } else if (res.failed > 0) {
            onNotice?.(
              `تم إرسال رسالة الشكر إلى ${res.succeeded} من ${res.attempted} طالب (فشل ${res.failed})`,
              'error'
            );
          } else {
            onNotice?.(`تم إرسال رسالة الشكر التلقائية إلى ${res.succeeded} طالب عبر تيليغرام ✅`, 'success');
          }
        })
        .catch(() => {})
    );
  }

  if (tg.sendAbsentSummaryOnEnd) {
    tasks.push(
      triggerAutomatedRosterTelegram({
        eventType: 'end_absent',
        stateSnapshot,
        connectedStudentsSnapshot,
      })
        .then((res) => {
          if (!res || res.attempted === 0) return;
          if (res.succeeded === 0) {
            onNotice?.(
              `فشل إرسال إشعار الغياب (0 من ${res.attempted}): ${res.lastMessage || ''}`,
              'error'
            );
          } else if (res.failed > 0) {
            onNotice?.(
              `تم إرسال إشعار الغياب إلى ${res.succeeded} من ${res.attempted} (فشل ${res.failed})`,
              'error'
            );
          } else {
            onNotice?.(`تم إرسال إشعار الغياب إلى ${res.succeeded} طالب في تيليغرام.`, 'success');
          }
        })
        .catch(() => {})
    );
  }

  await Promise.all(tasks);
}

export async function dispatchProgramStartTelegramNotifications(params: {
  stateSnapshot: LiveSessionState;
  pinOverride?: string;
  onNotice?: (text: string, type?: 'success' | 'error') => void;
}): Promise<void> {
  const { stateSnapshot, pinOverride, onNotice } = params;
  const tg = stateSnapshot.attendanceConfig?.telegram;
  if (!tg?.enabled || !tg?.sendOnProgramStart) return;

  try {
    const res = await triggerAutomatedRosterTelegram({
      eventType: 'start',
      stateSnapshot,
      pinOverride,
    });
    if (!res) return;
    if (res.attempted === 0 && res.lastMessage) {
      onNotice?.(res.lastMessage, 'error');
    } else if (res.attempted > 0 && res.succeeded === 0) {
      onNotice?.(
        `فشل إرسال دعوة البث عبر تيليغرام (0 من ${res.attempted}): ${res.lastMessage || 'تأكد من تفعيل البوت'}`,
        'error'
      );
    } else if (res.attempted > 0 && res.failed > 0) {
      onNotice?.(
        `تم بدء البرنامج وإرسال الدعوة إلى ${res.succeeded} من ${res.attempted} (فشل ${res.failed}: ${res.lastMessage || ''})`,
        'error'
      );
    } else if (res.attempted > 0) {
      onNotice?.(`تم بدء البرنامج وإرسال دعوة البث لـ ${res.succeeded} طالب عبر تيليغرام ✅`, 'success');
    }
  } catch (err: any) {
    onNotice?.(err?.message || 'تعذر إرسال إشعار بدء البرنامج عبر تيليغرام', 'error');
  }
}

export function getProgramAndClassroomLabels(
  config: LiveAttendanceConfig | undefined,
  schedule: SpokeScheduleData | null
): { programLabel: string; classroomLabel: string } {
  const pId = config?.programId || 'ALL';
  const cId = config?.classroomId || 'ALL';
  const pName =
    pId === 'ALL'
      ? config?.programName || 'الكل'
      : schedule?.programs.find((p) => p.id === pId)?.name || config?.programName || pId;
  const cName =
    cId === 'ALL'
      ? config?.classroomName || 'الكل'
      : schedule?.classrooms.find((c) => c.id === cId)?.name || config?.classroomName || cId;
  return { programLabel: pName, classroomLabel: cName };
}

function getTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatArabicJoinTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString('ar-SA', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return new Date(ts).toISOString().slice(11, 19);
  }
}

export function validateSpokeProgramSelection(
  stateSnapshot: LiveSessionState | null | undefined,
  schedule?: SpokeScheduleData | null
): {
  needsConfirmation: boolean;
  message: string;
} {
  const attCfg = stateSnapshot?.attendanceConfig || defaultLiveAttendanceConfig;
  const accessMode = stateSnapshot?.accessMode || 'restricted';
  if (attCfg.rosterSource !== 'spoke_registrants' || accessMode === 'open') {
    return { needsConfirmation: false, message: '' };
  }

  const progUnset = !attCfg.programId || attCfg.programId === 'ALL';
  const classUnset = !attCfg.classroomId || attCfg.classroomId === 'ALL';
  if (!progUnset && !classUnset) {
    return { needsConfirmation: false, message: '' };
  }

  const { programLabel, classroomLabel } = getProgramAndClassroomLabels(attCfg, schedule || null);
  if (progUnset) {
    return {
      needsConfirmation: true,
      message: `تنبيه قبل البدء: لم تحدد برنامجاً معيناً في نظام spoke-2 (الإعداد الحالي: ${programLabel}). سيتم جلب جميع الطلاب في كل البرامج إلى ورقة الحضور. هل تريد البدء بهذا الإعداد أم تحديد البرنامج والفصل أولاً؟`,
    };
  }
  return {
    needsConfirmation: true,
    message: `تنبيه: تم اختيار البرنامج (${programLabel}) ولكن الفصل محدد على (${classroomLabel}). هل تريد بدء البرنامج وجلب كل طلابه إلى ورقة الحضور؟`,
  };
}

export async function syncAttendanceRosterForSession(params: {
  stateSnapshot: LiveSessionState;
  connectedStudentsOverride?: LiveConnectedStudent[];
}): Promise<{
  success: boolean;
  count: number;
  message?: string;
}> {
  const { stateSnapshot, connectedStudentsOverride } = params;
  const attCfg = stateSnapshot.attendanceConfig || defaultLiveAttendanceConfig;
  const accessMode = stateSnapshot.accessMode || 'restricted';
  const effectiveSource: 'spoke_registrants' | 'settings' | 'open' =
    accessMode === 'open' ? 'open' : attCfg.rosterSource;
  const webhook = attCfg.spokeWebhookUrl || SPOKE2_DEFAULT_WEBHOOK_URL;
  const sessionId = stateSnapshot.sessionId || `live-${Date.now()}`;
  const dateStr = getTodayDateStr();

  try {
    const [schedRes, regRes, tgRes, setRes] = await Promise.all([
      effectiveSource === 'spoke_registrants'
        ? fetchSpokeScheduleApi(webhook).catch(() => ({ success: false, schedule: null }))
        : Promise.resolve({ success: true, schedule: null as SpokeScheduleData | null }),
      effectiveSource === 'spoke_registrants'
        ? fetchSpokeRegistrantsApi(webhook).catch(() => ({ success: false, registrants: [] as SpokeRegistrant[] }))
        : Promise.resolve({ success: true, registrants: [] as SpokeRegistrant[] }),
      fetchSpokeTelegramUsersApi(webhook).catch(() => ({ success: false, users: [] as SpokeTelegramUser[] })),
      effectiveSource === 'settings'
        ? fetchSettingsStudentsFromSheet().catch(() => ({ success: false, students: [] as Array<{ name: string; sheet: string }> }))
        : Promise.resolve({ success: true, students: [] as Array<{ name: string; sheet: string }> }),
    ]);

    const connected = connectedStudentsOverride || stateSnapshot.connectedStudents || [];
    const { programLabel, classroomLabel } = getProgramAndClassroomLabels(attCfg, schedRes.schedule);

    let rosterEntries: AttendanceRosterEntry[] = [];
    if (effectiveSource !== 'open') {
      rosterEntries = resolveExpectedAttendanceRoster({
        rosterSource: effectiveSource,
        registrants: regRes.registrants || [],
        settingsStudents: setRes.students || [],
        telegramUsers: tgRes.users || [],
        schedule: schedRes.schedule,
        selectedProgramId: attCfg.programId,
        selectedClassroomId: attCfg.classroomId,
      });
    }

    const studentsForSync: Array<{
      studentId: string;
      studentName: string;
      preferredLang?: 'ar' | 'th' | 'en';
      status?: 'حاضر' | 'غائب';
      joinedAt?: number | null;
      joinedTimeStr?: string;
    }> = [];

    const seenKeys = new Set<string>();
    for (const entry of rosterEntries) {
      const matchedConn = findMatchingConnectedStudent(entry, connected);
      const key = buildAttendanceStudentKey(entry.studentId, entry.name);
      seenKeys.add(key);
      const joinedAt = matchedConn?.joinedAt || null;
      studentsForSync.push({
        studentId: entry.studentId || '',
        studentName: entry.name || '',
        preferredLang: matchedConn?.preferredLang || entry.preferredLang || 'ar',
        status: matchedConn ? 'حاضر' : 'غائب',
        joinedAt,
        joinedTimeStr: joinedAt ? formatArabicJoinTime(joinedAt) : '',
      });
    }

    // Include any connected students not yet in the filtered roster (e.g. open mode)
    for (const conn of connected) {
      const key = buildAttendanceStudentKey(conn.sheetNumber, conn.username);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      studentsForSync.push({
        studentId: conn.sheetNumber || '',
        studentName: conn.username || '',
        preferredLang: conn.preferredLang || 'ar',
        status: 'حاضر',
        joinedAt: conn.joinedAt || Date.now(),
        joinedTimeStr: formatArabicJoinTime(conn.joinedAt || Date.now()),
      });
    }

    await syncSessionAttendanceRosterFirestore({
      sessionId,
      dateStr,
      rosterSource: effectiveSource,
      programId: attCfg.programId || 'ALL',
      programName: programLabel,
      classroomId: attCfg.classroomId || 'ALL',
      classroomName: classroomLabel,
      students: studentsForSync,
    });

    const sheetRes = await initSessionAttendanceSheetApi({
      sessionId,
      dateStr,
      rosterSource: effectiveSource,
      programName: programLabel,
      classroomName: classroomLabel,
      students: studentsForSync.map((s) => ({
        studentId: s.studentId,
        studentName: s.studentName,
        status: s.status,
        joinedTimeStr: s.joinedTimeStr,
      })),
    });

    return {
      success: true,
      count: studentsForSync.length,
      message: sheetRes.success
        ? `تمت مزامنة ${studentsForSync.length} طالب مع ورقة (الحضور)`
        : sheetRes.message || `تم تحديث سجل الحضور السحابي (${studentsForSync.length} طالب)`,
    };
  } catch (err: any) {
    return {
      success: false,
      count: 0,
      message: err?.message || 'تعذر مزامنة ورقة الحضور',
    };
  }
}

export async function recordStudentAttendanceOnJoin(params: {
  stateSnapshot: LiveSessionState;
  studentName: string;
  sheetNumber: string;
  preferredLang?: 'ar' | 'th' | 'en';
}): Promise<void> {
  const { stateSnapshot, studentName, sheetNumber, preferredLang = 'ar' } = params;
  const attCfg = stateSnapshot.attendanceConfig || defaultLiveAttendanceConfig;
  const accessMode = stateSnapshot.accessMode || 'restricted';
  const effectiveSource: 'spoke_registrants' | 'settings' | 'open' =
    accessMode === 'open' ? 'open' : attCfg.rosterSource;
  const { programLabel, classroomLabel } = getProgramAndClassroomLabels(attCfg, null);
  const now = Date.now();
  const joinedTimeStr = formatArabicJoinTime(now);
  const dateStr = getTodayDateStr();
  const sessionId = stateSnapshot.sessionId || 'live-main';

  await Promise.all([
    markStudentAttendancePresentFirestore({
      sessionId,
      dateStr,
      rosterSource: effectiveSource,
      programId: attCfg.programId || 'ALL',
      programName: programLabel,
      classroomId: attCfg.classroomId || 'ALL',
      classroomName: classroomLabel,
      studentId: sheetNumber || '',
      studentName,
      preferredLang,
      joinedAt: now,
      joinedTimeStr,
    }).catch((err) => console.warn('Firestore mark present warning:', err)),
    markStudentPresentSheetApi({
      sessionId,
      dateStr,
      rosterSource: effectiveSource,
      programName: programLabel,
      classroomName: classroomLabel,
      studentId: sheetNumber || '',
      studentName,
      joinedTimeStr,
    }).catch(() => {}),
  ]);
}

function getLocalizedActivityTypeLabel(
  kind: LiveAttendanceActivityLine['kind'],
  exerciseType: string | undefined,
  lang: TelegramMessageLang
): string {
  if (kind === 'direct') {
    return lang === 'th' ? 'คำถามสด' : lang === 'en' ? 'Live Questions' : 'الأسئلة المباشرة';
  }
  if (kind === 'video') {
    return lang === 'th' ? 'คำถามวิดีโอ' : lang === 'en' ? 'Video Questions' : 'أسئلة الفيديو';
  }
  if (kind === 'quiz') {
    return lang === 'th' ? 'ควิซแข่งขัน' : lang === 'en' ? 'Quiz Challenge' : 'تحدي الكويز';
  }
  switch (exerciseType) {
    case 'matching':
      return lang === 'th' ? 'จับคู่คำ' : lang === 'en' ? 'Matching' : 'الوصل';
    case 'pronunciation':
      return lang === 'th' ? 'ฝึกออกเสียง' : lang === 'en' ? 'Pronunciation' : 'النطق';
    case 'writing':
      return lang === 'th' ? 'วาดตามลำดับ' : lang === 'en' ? 'Step Drawing' : 'الرسم بالخطوات';
    case 'dictation':
      return lang === 'th' ? 'เขียนตามคำบอก' : lang === 'en' ? 'Dictation' : 'الإملاء';
    default:
      return lang === 'th' ? 'แบบฝึกหัด' : lang === 'en' ? 'Exercise' : 'تمرين';
  }
}

function cleanExerciseLineTitle(rawTitle: string): string {
  return String(rawTitle || '')
    .replace(/^(نطق|كتابة|إملاء|وصل)\s*:\s*/i, '')
    .trim();
}

function formatLocalizedActivityLine(
  line: LiveAttendanceActivityLine,
  lang: TelegramMessageLang
): string {
  const typeLabel = getLocalizedActivityTypeLabel(line.kind, line.exerciseType, lang);
  const cleanTitle = cleanExerciseLineTitle(line.title);
  const header = cleanTitle ? `${typeLabel} (${cleanTitle})` : typeLabel;

  if (line.kind === 'exercise') {
    const pctText =
      typeof line.scorePercent === 'number' && Number.isFinite(line.scorePercent)
        ? `${line.scorePercent}%`
        : '---';
    const gradeLoc = line.grade ? getLocalizedEvaluationGrade(line.grade, lang) : '';
    return gradeLoc ? `${header}: ${pctText} — ${gradeLoc}` : `${header}: ${pctText}`;
  }

  if (
    typeof line.totalCount === 'number' &&
    line.totalCount > 0 &&
    typeof line.scorePercent === 'number' &&
    Number.isFinite(line.scorePercent)
  ) {
    return `${header}: ${line.correctCount ?? 0}/${line.totalCount} (${line.scorePercent}%)`;
  }

  const ansCount = Number(line.answeredCount || 0);
  if (lang === 'th') return `${header}: ตอบแล้ว ${ansCount} ข้อ`;
  if (lang === 'en') return `${header}: ${ansCount} response(s)`;
  return `${header}: ${ansCount} إجابة`;
}

function buildLocalizedStudentEndResultsBlock(
  rec: LiveAttendanceRecord,
  lang: TelegramMessageLang
): string {
  const isPresent = rec.status === 'حاضر';
  const hasScore = rec.averageScore !== null && rec.averageScore !== undefined;
  const evalLocalized = rec.finalEvaluation
    ? getLocalizedEvaluationGrade(rec.finalEvaluation, lang)
    : lang === 'th'
    ? 'เข้าร่วมแล้ว'
    : lang === 'en'
    ? 'Attended'
    : 'مشارك';

  const detailLines: string[] =
    Array.isArray(rec.activityLines) && rec.activityLines.length > 0
      ? rec.activityLines.map((ln) => formatLocalizedActivityLine(ln, lang))
      : rec.answersDetails
      ? rec.answersDetails
          .split(' | ')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

  if (lang === 'th') {
    const lines = [
      '📊 สรุปการเข้าเรียนและผลการเรียนวันนี้:',
      `• สถานะ: ${isPresent ? 'เข้าเรียน' : 'ขาดเรียน'}${rec.joinedTimeStr ? ` (เวลา ${rec.joinedTimeStr})` : ''}`,
    ];
    if (detailLines.length > 0) {
      lines.push('');
      lines.push('📝 รายละเอียดแบบฝึกหัดและกิจกรรม:');
      lines.push(...detailLines);
    } else {
      lines.push('• กิจกรรมในคาบ: ไม่มีการบันทึกแบบฝึกหัดเพิ่มเติม');
    }
    if (hasScore) {
      lines.push('');
      lines.push(`⭐ คะแนนเฉลี่ยรวม: ${rec.averageScore}% — ระดับ: ${evalLocalized}`);
    }
    return lines.join('\n');
  }

  if (lang === 'en') {
    const lines = [
      '📊 Attendance & Session Results Summary:',
      `• Status: ${isPresent ? 'Present' : 'Absent'}${rec.joinedTimeStr ? ` (at ${rec.joinedTimeStr})` : ''}`,
    ];
    if (detailLines.length > 0) {
      lines.push('');
      lines.push('📝 Exercises & Activities Breakdown:');
      lines.push(...detailLines);
    } else {
      lines.push('• Exercises: No additional graded exercises recorded');
    }
    if (hasScore) {
      lines.push('');
      lines.push(`⭐ Overall Average: ${rec.averageScore}% — Final Grade: ${evalLocalized}`);
    }
    return lines.join('\n');
  }

  const lines = [
    '📊 ملخص الحضور والنتائج النهائية:',
    `• حالة الحضور: ${rec.status}${rec.joinedTimeStr ? ` (الساعة ${rec.joinedTimeStr})` : ''}`,
  ];
  if (detailLines.length > 0) {
    lines.push('');
    lines.push('📝 تفاصيل التمارين والأنشطة:');
    lines.push(...detailLines);
  } else {
    lines.push('• التمارين: لم تُسجل تمارين إضافية في هذه الحصة');
  }
  if (hasScore) {
    lines.push('');
    lines.push(`⭐ المتوسط العام: ${rec.averageScore}% — التقييم النهائي: ${evalLocalized}`);
  }
  return lines.join('\n');
}

function parseSessionIdentityFromKey(rawKey: string): { name: string; sheetId: string } {
  const s = String(rawKey || '').trim();
  if (s.includes('_')) {
    const idx = s.lastIndexOf('_');
    return {
      name: s.slice(0, idx).trim(),
      sheetId: s.slice(idx + 1).trim(),
    };
  }
  return { name: s, sheetId: '' };
}

export async function finalizeAttendanceAndSendEndTelegram(params: {
  stateSnapshot: LiveSessionState;
  connectedStudentsSnapshot?: LiveConnectedStudent[];
  onNotice?: (text: string, type?: 'success' | 'error') => void;
  skipStudentTelegram?: boolean;
}): Promise<{
  totalRecords: number;
  presentCount: number;
  absentCount: number;
}> {
  const { stateSnapshot, connectedStudentsSnapshot, onNotice, skipStudentTelegram } = params;
  const attCfg = stateSnapshot.attendanceConfig || defaultLiveAttendanceConfig;
  const tg = attCfg.telegram;
  const accessMode = stateSnapshot.accessMode || 'restricted';
  const effectiveSource: 'spoke_registrants' | 'settings' | 'open' =
    accessMode === 'open' ? 'open' : attCfg.rosterSource;
  const webhook = attCfg.spokeWebhookUrl || SPOKE2_DEFAULT_WEBHOOK_URL;
  const sessionId = stateSnapshot.sessionId || 'live-main';
  const dateStr = getTodayDateStr();
  const activeConnected = connectedStudentsSnapshot || stateSnapshot.connectedStudents || [];

  const [schedRes, regRes, tgRes, setRes, dailyScores, existingAttendanceDocs, directLessons, videoLessons] = await Promise.all([
    fetchSpokeScheduleApi(webhook).catch(() => ({ success: false, schedule: null as SpokeScheduleData | null })),
    effectiveSource === 'spoke_registrants'
      ? fetchSpokeRegistrantsApi(webhook).catch(() => ({ success: false, registrants: [] as SpokeRegistrant[] }))
      : Promise.resolve({ success: true, registrants: [] as SpokeRegistrant[] }),
    fetchSpokeTelegramUsersApi(webhook).catch(() => ({ success: false, users: [] as SpokeTelegramUser[] })),
    effectiveSource === 'settings'
      ? fetchSettingsStudentsFromSheet().catch(() => ({ success: false, students: [] as Array<{ name: string; sheet: string }> }))
      : Promise.resolve({ success: true, students: [] as Array<{ name: string; sheet: string }> }),
    getSessionDailyScoresOnce(sessionId),
    getSessionAttendanceRecordsOnce(sessionId),
    fetchLiveQuestionsDirect().catch(() => [] as LiveDirectLessonRow[]),
    fetchLiveQuestionsT().catch(() => [] as LiveLessonRow[]),
  ]);

  const { programLabel, classroomLabel } = getProgramAndClassroomLabels(attCfg, schedRes.schedule);

  const expectedRoster =
    effectiveSource !== 'open'
      ? resolveExpectedAttendanceRoster({
          rosterSource: effectiveSource,
          registrants: regRes.registrants || [],
          settingsStudents: setRes.students || [],
          telegramUsers: tgRes.users || [],
          schedule: schedRes.schedule,
          selectedProgramId: attCfg.programId,
          selectedClassroomId: attCfg.classroomId,
        })
      : [];

  // Merge all known identities into unified LiveAttendanceRecord[] first so we know exact present vs absent status
  const recordByIdentity = new Map<string, LiveAttendanceRecord>();

  const findExistingRecordKey = (sid?: string, sname?: string): string | undefined => {
    const cleanId = String(sid || '').trim();
    const normName = normalizeArabicText(String(sname || ''));
    for (const [k, rec] of recordByIdentity.entries()) {
      if (cleanId && rec.studentId && rec.studentId.trim() === cleanId) return k;
      if (normName && normalizeArabicText(rec.studentName) === normName) return k;
    }
    return undefined;
  };

  const upsertIdentity = (opts: {
    studentId?: string;
    studentName: string;
    preferredLang?: 'ar' | 'th' | 'en';
    status?: 'حاضر' | 'غائب';
    joinedAt?: number | null;
    joinedTimeStr?: string;
  }) => {
    const cleanName = String(opts.studentName || '').trim();
    const cleanId = String(opts.studentId || '').trim();
    if (!cleanName && !cleanId) return;

    const existingKey = findExistingRecordKey(cleanId, cleanName);
    const prev = existingKey ? recordByIdentity.get(existingKey) : undefined;
    const studentKey = prev?.studentKey || buildAttendanceStudentKey(cleanId, cleanName);
    const id = prev?.id || `${sessionId}__${studentKey}`.replace(/[^a-zA-Z0-9_\u0600-\u06FF-]/g, '_').slice(0, 140);

    const isPresent = prev?.status === 'حاضر' || opts.status === 'حاضر';
    const joinedAt = prev?.joinedAt || opts.joinedAt || null;
    const joinedTimeStr =
      prev?.joinedTimeStr || opts.joinedTimeStr || (joinedAt ? formatArabicJoinTime(joinedAt) : '');

    recordByIdentity.set(existingKey || id, {
      id,
      sessionId,
      dateStr,
      rosterSource: effectiveSource,
      programId: attCfg.programId || 'ALL',
      programName: programLabel,
      classroomId: attCfg.classroomId || 'ALL',
      classroomName: classroomLabel,
      studentKey,
      studentId: cleanId || prev?.studentId || '',
      studentName: cleanName || prev?.studentName || '',
      preferredLang: opts.preferredLang || prev?.preferredLang || 'ar',
      status: isPresent ? 'حاضر' : 'غائب',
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
      updatedAt: Date.now(),
    });
  };

  // Seed from existing Firestore attendance records (preserves all join timestamps even if student disconnected earlier)
  for (const ex of existingAttendanceDocs) {
    upsertIdentity({
      studentId: ex.studentId,
      studentName: ex.studentName,
      preferredLang: ex.preferredLang,
      status: ex.status,
      joinedAt: ex.joinedAt,
      joinedTimeStr: ex.joinedTimeStr,
    });
  }

  // Seed expected roster entries
  for (const r of expectedRoster) {
    upsertIdentity({
      studentId: r.studentId,
      studentName: r.name,
      preferredLang: r.preferredLang,
      status: 'غائب',
    });
  }

  // Mark connected students present
  for (const c of activeConnected) {
    upsertIdentity({
      studentId: c.sheetNumber,
      studentName: c.username,
      preferredLang: c.preferredLang,
      status: 'حاضر',
      joinedAt: c.joinedAt || Date.now(),
      joinedTimeStr: formatArabicJoinTime(c.joinedAt || Date.now()),
    });
  }

  // Ensure any student who submitted answers during this session is also registered as present
  for (const ds of dailyScores) {
    if (!findExistingRecordKey(ds.studentId, ds.studentName)) {
      upsertIdentity({ studentId: ds.studentId, studentName: ds.studentName, status: 'حاضر' });
    }
  }
  Object.values(stateSnapshot.directAnswers || {}).forEach((studentsMap) => {
    if (!studentsMap || typeof studentsMap !== 'object') return;
    Object.keys(studentsMap).forEach((rawKey) => {
      const { name, sheetId } = parseSessionIdentityFromKey(rawKey);
      if (!findExistingRecordKey(sheetId, name)) {
        upsertIdentity({ studentId: sheetId, studentName: name, status: 'حاضر' });
      }
    });
  });
  Object.values(stateSnapshot.videoAnswers || {}).forEach((studentsMap) => {
    if (!studentsMap || typeof studentsMap !== 'object') return;
    Object.keys(studentsMap).forEach((rawKey) => {
      const { name, sheetId } = parseSessionIdentityFromKey(rawKey);
      if (!findExistingRecordKey(sheetId, name)) {
        upsertIdentity({ studentId: sheetId, studentName: name, status: 'حاضر' });
      }
    });
  });
  Object.values(stateSnapshot.quizState?.participants || {}).forEach((p: any) => {
    if (!p) return;
    if (!findExistingRecordKey(p.sheetNumber, p.username || p.studentName)) {
      upsertIdentity({
        studentId: p.sheetNumber,
        studentName: p.username || p.studentName || '',
        status: 'حاضر',
      });
    }
  });

  // Helper to match a student record against keyed answer maps ([rawKey] => qMap)
  const findStudentAnswersMap = (
    studentsMap: Record<string, Record<number, string>> | undefined,
    rec: LiveAttendanceRecord
  ): Record<number, string> | undefined => {
    if (!studentsMap || typeof studentsMap !== 'object') return undefined;
    const cleanId = String(rec.studentId || '').trim();
    const normRecName = normalizeArabicText(rec.studentName || '');
    const merged: Record<number, string> = {};
    let matched = false;
    Object.entries(studentsMap).forEach(([rawKey, qMap]) => {
      if (!qMap || typeof qMap !== 'object') return;
      const { name, sheetId } = parseSessionIdentityFromKey(rawKey);
      const normKeyName = normalizeArabicText(name);
      if (
        (cleanId && sheetId && cleanId === sheetId) ||
        (normRecName && normKeyName && normRecName === normKeyName)
      ) {
        matched = true;
        Object.entries(qMap).forEach(([qIdxStr, val]) => {
          const qIdx = Number(qIdxStr);
          if (Number.isFinite(qIdx) && String(val || '').trim() !== '') {
            merged[qIdx] = String(val).trim();
          }
        });
      }
    });
    return matched ? merged : undefined;
  };

  // Precompute active Direct Lessons (Questions-Live) & launched indices
  const directTitleSet = new Set<string>();
  Object.entries(stateSnapshot.launchedDirectQuestions || {}).forEach(([t, arr]) => {
    if (Array.isArray(arr) && arr.length > 0) directTitleSet.add(t);
  });
  Object.entries(stateSnapshot.directAnswers || {}).forEach(([t, sMap]) => {
    if (
      sMap &&
      Object.values(sMap).some(
        (qm) => qm && Object.values(qm).some((v) => String(v || '').trim() !== '')
      )
    ) {
      directTitleSet.add(t);
    }
  });

  const activeDirectConfigs = Array.from(directTitleSet).map((lessonTitle) => {
    const normTitle = normalizeArabicText(lessonTitle);
    const matchedLesson = directLessons.find((l) => normalizeArabicText(l.title) === normTitle);
    const studentsMap = stateSnapshot.directAnswers?.[lessonTitle] || {};

    const launchedSet = new Set<number>();
    const trackedArr = stateSnapshot.launchedDirectQuestions?.[lessonTitle];
    if (Array.isArray(trackedArr)) {
      trackedArr.forEach((n) => {
        if (Number.isFinite(Number(n))) launchedSet.add(Number(n));
      });
    }
    const gradedAnswersSeen = new Set<number>();
    Object.values(studentsMap).forEach((qMap) => {
      if (!qMap) return;
      Object.entries(qMap).forEach(([qStr, val]) => {
        const qNum = Number(qStr);
        if (!Number.isFinite(qNum)) return;
        const cleanV = String(val || '').trim();
        if (cleanV) {
          launchedSet.add(qNum);
          if (cleanV === 'صح' || cleanV === 'خطأ') {
            gradedAnswersSeen.add(qNum);
          }
        }
      });
    });

    const sortedLaunched = Array.from(launchedSet).sort((a, b) => a - b);
    const gradedIndices = sortedLaunched.filter((qIdx) => {
      if (matchedLesson) {
        const qItem =
          matchedLesson.questions.find((q, idx) => (q.index ?? idx) === qIdx) ||
          matchedLesson.questions[qIdx];
        if (qItem) return isLiveQuestionGraded(qItem) || gradedAnswersSeen.has(qIdx);
      }
      return gradedAnswersSeen.has(qIdx);
    });
    const openIndices = sortedLaunched.filter((qIdx) => !gradedIndices.includes(qIdx));

    return { lessonTitle, studentsMap, gradedIndices, openIndices };
  });

  // Precompute active Video Lessons (Questions-T): all graded questions in lesson count when activated
  const videoTitleSet = new Set<string>();
  (stateSnapshot.videoActivatedLessons || []).forEach((t) => {
    if (String(t || '').trim()) videoTitleSet.add(String(t).trim());
  });
  Object.entries(stateSnapshot.videoAnswers || {}).forEach(([t, sMap]) => {
    if (
      sMap &&
      Object.values(sMap).some(
        (qm) => qm && Object.values(qm).some((v) => String(v || '').trim() !== '')
      )
    ) {
      videoTitleSet.add(t);
    }
  });

  const activeVideoConfigs = Array.from(videoTitleSet)
    .map((lessonTitle) => {
      const normTitle = normalizeArabicText(lessonTitle);
      const matchedLesson = videoLessons.find((l) => normalizeArabicText(l.title) === normTitle);
      const studentsMap = stateSnapshot.videoAnswers?.[lessonTitle] || {};

      const gradedAnswersSeen = new Set<number>();
      const allAnswerIndicesSeen = new Set<number>();
      Object.values(studentsMap).forEach((qMap) => {
        if (!qMap) return;
        Object.entries(qMap).forEach(([qStr, val]) => {
          const qNum = Number(qStr);
          if (!Number.isFinite(qNum)) return;
          const cleanV = String(val || '').trim();
          if (cleanV) {
            allAnswerIndicesSeen.add(qNum);
            if (cleanV === 'صح' || cleanV === 'خطأ') {
              gradedAnswersSeen.add(qNum);
            }
          }
        });
      });

      let gradedIndices: number[] = [];
      let openIndices: number[] = [];
      if (matchedLesson && Array.isArray(matchedLesson.questions) && matchedLesson.questions.length > 0) {
        matchedLesson.questions.forEach((q, idx) => {
          const qIdx = q.index ?? idx;
          if (isLiveQuestionGraded(q) || gradedAnswersSeen.has(qIdx)) {
            gradedIndices.push(qIdx);
          } else {
            openIndices.push(qIdx);
          }
        });
      } else {
        gradedIndices = Array.from(gradedAnswersSeen).sort((a, b) => a - b);
        openIndices = Array.from(allAnswerIndicesSeen)
          .filter((idx) => !gradedAnswersSeen.has(idx))
          .sort((a, b) => a - b);
      }

      return { lessonTitle, studentsMap, gradedIndices, openIndices };
    })
    .filter((cfg) => cfg.gradedIndices.length > 0 || Object.keys(cfg.studentsMap).length > 0);

  // Build final attendance + score summaries per student
  const quizParticipantsList = Object.values(stateSnapshot.quizState?.participants || {}).filter(Boolean) as any[];
  const finalizedRecords: LiveAttendanceRecord[] = [];

  for (const rec of recordByIdentity.values()) {
    const cleanId = String(rec.studentId || '').trim();
    const normRecName = normalizeArabicText(rec.studentName || '');
    const isPresent = rec.status === 'حاضر';
    const activityLines: LiveAttendanceActivityLine[] = [];
    const detailItemsForSheet: string[] = [];

    // 1) Interactive live exercises (matching, pronunciation, writing, dictation)
    for (const ds of dailyScores) {
      const dsId = String(ds.studentId || '').trim();
      const dsName = normalizeArabicText(ds.studentName || '');
      const matchesStudent =
        (cleanId && dsId && cleanId === dsId) ||
        (normRecName && dsName && normRecName === dsName);
      if (!matchesStudent) continue;

      const label = ds.exerciseTitle || ds.subjectName || ds.exerciseType;
      const pct = Number.isFinite(Number(ds.percentage)) ? Number(ds.percentage) : null;
      const line: LiveAttendanceActivityLine = {
        kind: 'exercise',
        exerciseType: ds.exerciseType,
        title: label,
        scorePercent: pct,
        grade: ds.grade || '',
      };
      activityLines.push(line);
      detailItemsForSheet.push(formatLocalizedActivityLine(line, 'ar'));
    }

    // 2) Live direct questions (Questions-Live): count launched graded questions; unanswered = wrong
    const directColumnParts: string[] = [];
    for (const dCfg of activeDirectConfigs) {
      const ansMap = findStudentAnswersMap(dCfg.studentsMap, rec);
      if (!isPresent && !ansMap) continue;

      if (dCfg.gradedIndices.length > 0) {
        let correct = 0;
        for (const qIdx of dCfg.gradedIndices) {
          if (ansMap?.[qIdx] === 'صح') correct++;
        }
        const total = dCfg.gradedIndices.length;
        const wrong = total - correct;
        const pct = Math.round((correct / total) * 100);
        const line: LiveAttendanceActivityLine = {
          kind: 'direct',
          title: dCfg.lessonTitle,
          scorePercent: pct,
          correctCount: correct,
          wrongCount: wrong,
          totalCount: total,
        };
        activityLines.push(line);
        detailItemsForSheet.push(formatLocalizedActivityLine(line, 'ar'));
        directColumnParts.push(
          activeDirectConfigs.length > 1
            ? `${dCfg.lessonTitle}: ${correct}/${total} (${pct}%)`
            : `${correct}/${total} (${pct}%)`
        );
      } else if (ansMap) {
        const answeredOpen = dCfg.openIndices.filter((qIdx) => String(ansMap[qIdx] || '').trim() !== '').length;
        if (answeredOpen > 0) {
          const line: LiveAttendanceActivityLine = {
            kind: 'direct',
            title: dCfg.lessonTitle,
            scorePercent: null,
            answeredCount: answeredOpen,
          };
          activityLines.push(line);
          detailItemsForSheet.push(formatLocalizedActivityLine(line, 'ar'));
          directColumnParts.push(`${answeredOpen} إجابة`);
        }
      }
    }

    // 3) Interactive video questions (Questions-T): all graded questions in activated lesson count; unanswered = wrong
    const videoColumnParts: string[] = [];
    for (const vCfg of activeVideoConfigs) {
      const ansMap = findStudentAnswersMap(vCfg.studentsMap, rec);
      if (!isPresent && !ansMap) continue;

      if (vCfg.gradedIndices.length > 0) {
        let correct = 0;
        for (const qIdx of vCfg.gradedIndices) {
          if (ansMap?.[qIdx] === 'صح') correct++;
        }
        const total = vCfg.gradedIndices.length;
        const wrong = total - correct;
        const pct = Math.round((correct / total) * 100);
        const line: LiveAttendanceActivityLine = {
          kind: 'video',
          title: vCfg.lessonTitle,
          scorePercent: pct,
          correctCount: correct,
          wrongCount: wrong,
          totalCount: total,
        };
        activityLines.push(line);
        detailItemsForSheet.push(formatLocalizedActivityLine(line, 'ar'));
        videoColumnParts.push(
          activeVideoConfigs.length > 1
            ? `${vCfg.lessonTitle}: ${correct}/${total} (${pct}%)`
            : `${correct}/${total} (${pct}%)`
        );
      } else if (ansMap) {
        const answeredOpen = vCfg.openIndices.filter((qIdx) => String(ansMap[qIdx] || '').trim() !== '').length;
        if (answeredOpen > 0) {
          const line: LiveAttendanceActivityLine = {
            kind: 'video',
            title: vCfg.lessonTitle,
            scorePercent: null,
            answeredCount: answeredOpen,
          };
          activityLines.push(line);
          detailItemsForSheet.push(formatLocalizedActivityLine(line, 'ar'));
          videoColumnParts.push(`${answeredOpen} إجابة`);
        }
      }
    }

    // 4) Quiz challenge participants (Questions-Qui)
    const quizColumnParts: string[] = [];
    const matchedQuizParticipant = quizParticipantsList.find((p) => {
      const pId = String(p.sheetNumber || '').trim();
      const pName = normalizeArabicText(p.username || p.studentName || '');
      return (
        (cleanId && pId && cleanId === pId) ||
        (normRecName && pName && normRecName === pName)
      );
    });
    if (matchedQuizParticipant) {
      const totalQ = Number(
        matchedQuizParticipant.totalQuestions || stateSnapshot.quizState?.questions?.length || 0
      );
      const correctQ = Number(matchedQuizParticipant.correctCount || 0);
      if (totalQ > 0 || matchedQuizParticipant.finishedAt || matchedQuizParticipant.isFinished) {
        const pct = totalQ > 0 ? Math.round((correctQ / totalQ) * 100) : 0;
        const quizTitle = stateSnapshot.quizState?.quizTitle || stateSnapshot.quizLessonTitle || 'تحدي الكويز';
        const line: LiveAttendanceActivityLine = {
          kind: 'quiz',
          title: quizTitle,
          scorePercent: pct,
          correctCount: correctQ,
          wrongCount: Math.max(0, totalQ - correctQ),
          totalCount: totalQ,
        };
        activityLines.push(line);
        detailItemsForSheet.push(formatLocalizedActivityLine(line, 'ar'));
        quizColumnParts.push(totalQ > 0 ? `${correctQ}/${totalQ} (${pct}%)` : `${pct}%`);
      }
    }

    const gradedPercents = activityLines
      .map((it) => it.scorePercent)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

    const avgScore =
      gradedPercents.length > 0
        ? Math.round(gradedPercents.reduce((s, n) => s + n, 0) / gradedPercents.length)
        : null;
    const finalEval =
      !isPresent
        ? 'غائب'
        : avgScore !== null
        ? getPronunciationGradeLabel(avgScore)
        : activityLines.length > 0
        ? 'مشارك متفاعل'
        : 'حاضر';
    const finalResultSummary =
      !isPresent
        ? 'غائب'
        : avgScore !== null
        ? `${avgScore}% — ${finalEval}`
        : finalEval;
    const answersDetails = detailItemsForSheet.join(' | ');

    finalizedRecords.push({
      ...rec,
      exercisesSolvedCount: activityLines.length,
      averageScore: avgScore,
      finalEvaluation: finalEval,
      answersDetails,
      directQuestionsSummary: directColumnParts.join(' | '),
      videoQuestionsSummary: videoColumnParts.join(' | '),
      quizSummary: quizColumnParts.join(' | '),
      finalResultSummary,
      activityLines,
      updatedAt: Date.now(),
    });
  }

  // Save attendance + final scores first (always executes reliably)
  await Promise.all([
    finalizeSessionAttendanceFirestore({ sessionId, records: finalizedRecords }).catch((err) =>
      console.warn('Firestore finalize attendance warning:', err)
    ),
    finalizeSessionAttendanceSheetApi({
      sessionId,
      dateStr,
      rosterSource: effectiveSource,
      programName: programLabel,
      classroomName: classroomLabel,
      records: finalizedRecords.map((r) => ({
        studentId: r.studentId,
        studentName: r.studentName,
        status: r.status,
        joinedTimeStr: r.joinedTimeStr,
        exercisesSolvedCount: r.exercisesSolvedCount,
        averageScore: r.averageScore,
        finalEvaluation: r.finalEvaluation,
        answersDetails: r.answersDetails,
        telegramStatus: r.telegramStatus || '',
        directQuestionsSummary: r.directQuestionsSummary || '',
        videoQuestionsSummary: r.videoQuestionsSummary || '',
        quizSummary: r.quizSummary || '',
        finalResultSummary: r.finalResultSummary || '',
      })),
    }).catch(() => {}),
  ]);

  const presentRecords = finalizedRecords.filter((r) => r.status === 'حاضر');
  const absentRecords = finalizedRecords.filter((r) => r.status === 'غائب');

  // Automated Telegram End Notifications (guarded by session lock)
  if (!skipStudentTelegram && tg?.enabled && (tg.sendThankYouOnEnd || tg.sendAbsentSummaryOnEnd)) {
    const claimed = await claimAutomatedTelegramEvent({ sessionId, kind: 'end' });
    if (claimed && tgRes.success && tgRes.users.length > 0) {
      const linkWithPin =
        typeof window !== 'undefined'
          ? `${window.location.origin}/?page=live-student${
              stateSnapshot.sessionPin ? `&pin=${encodeURIComponent(stateSnapshot.sessionPin)}` : ''
            }`
          : '';

      const tgById = new Map<string, SpokeTelegramUser>();
      const tgByName = new Map<string, SpokeTelegramUser>();
      for (const u of tgRes.users) {
        if (u.studentId) tgById.set(u.studentId.trim(), u);
        const nn = normalizeArabicText(u.studentName || '');
        if (nn) tgByName.set(nn, u);
      }

      const toRosterEntry = (rec: LiveAttendanceRecord): AttendanceRosterEntry => {
        const cleanId = (rec.studentId || '').trim();
        const nn = normalizeArabicText(rec.studentName);
        const matchedTg: SpokeTelegramUser | undefined =
          (cleanId ? tgById.get(cleanId) : undefined) ||
          (nn ? tgByName.get(nn) : undefined);
        return {
          key: rec.studentKey,
          studentId: rec.studentId,
          name: rec.studentName,
          programName: rec.programName,
          classroomName: rec.classroomName,
          chatId: matchedTg?.chatId,
          telegramUsername: matchedTg?.telegramUsername,
          telegramLinked: Boolean(matchedTg?.chatId),
          notificationsEnabled: matchedTg ? matchedTg.notificationsEnabled !== false : false,
          preferredLang: rec.preferredLang || 'ar',
        };
      };

      const tgTasks: Promise<void>[] = [];
      const deliveryMap = new Map<string, string>();

      if (tg.sendThankYouOnEnd && presentRecords.length > 0) {
        const presentRecipients = presentRecords.map(toRosterEntry);
        const recByStudentKey = new Map(presentRecords.map((r) => [r.studentKey, r]));
        tgTasks.push(
          dispatchSpokeTelegramToRecipients({
            webhookUrl: webhook,
            recipients: presentRecipients,
            templateKey: 'thankYou',
            tgSettings: tg,
            vars: {
              program: programLabel,
              classroom: classroomLabel,
              link: linkWithPin,
              pin: stateSnapshot.sessionPin || '---',
            },
            perStudentVars: (stu, lang) => {
              const rec = recByStudentKey.get(stu.key);
              if (!rec || tg.includeResultsOnEnd === false) return {};
              const block = buildLocalizedStudentEndResultsBlock(rec, lang);
              return {
                results: block,
                score:
                  rec.averageScore !== null && rec.averageScore !== undefined
                    ? `${rec.averageScore}%`
                    : '---',
                grade: getLocalizedEvaluationGrade(rec.finalEvaluation, lang),
                attendanceTime: rec.joinedTimeStr || '',
                details: rec.answersDetails || '',
                appendResultsBlock: block,
              };
            },
          })
            .then((res) => {
              Object.entries(res.perStudentStatus).forEach(([k, ok]) => {
                deliveryMap.set(k, ok ? 'تم إرسال الشكر والنتائج ✅' : 'فشل الإرسال ❌');
              });
              if (res.attempted > 0) {
                if (res.succeeded === 0) {
                  onNotice?.(
                    `فشل إرسال نتائج الشكر في تيليغرام (0 من ${res.attempted}): ${res.lastMessage || ''}`,
                    'error'
                  );
                } else {
                  onNotice?.(
                    `تم إرسال نتائج وتقرير نهاية الحصة إلى ${res.succeeded} من ${res.attempted} طالب ✅`,
                    'success'
                  );
                }
              }
            })
            .catch(() => {})
        );
      }

      if (tg.sendAbsentSummaryOnEnd && absentRecords.length > 0) {
        const absentRecipients = absentRecords.map(toRosterEntry);
        tgTasks.push(
          dispatchSpokeTelegramToRecipients({
            webhookUrl: webhook,
            recipients: absentRecipients,
            templateKey: 'endAbsent',
            tgSettings: tg,
            vars: {
              program: programLabel,
              classroom: classroomLabel,
              link: linkWithPin,
              pin: stateSnapshot.sessionPin || '---',
            },
          })
            .then((res) => {
              Object.entries(res.perStudentStatus).forEach(([k, ok]) => {
                deliveryMap.set(k, ok ? 'تم إرسال إشعار الغياب 📩' : 'فشل إشعار الغياب ❌');
              });
              if (res.attempted > 0 && res.succeeded > 0) {
                onNotice?.(`تم إرسال إشعار الغياب إلى ${res.succeeded} طالب في تيليغرام.`, 'success');
              }
            })
            .catch(() => {})
        );
      }

      await Promise.all(tgTasks);

      if (deliveryMap.size > 0) {
        const withStatus = finalizedRecords.map((r) => ({
          ...r,
          telegramStatus: deliveryMap.get(r.studentKey) || r.telegramStatus || '',
        }));
        await Promise.all([
          finalizeSessionAttendanceFirestore({ sessionId, records: withStatus }).catch(() => {}),
          finalizeSessionAttendanceSheetApi({
            sessionId,
            dateStr,
            rosterSource: effectiveSource,
            programName: programLabel,
            classroomName: classroomLabel,
            records: withStatus.map((r) => ({
              studentId: r.studentId,
              studentName: r.studentName,
              status: r.status,
              joinedTimeStr: r.joinedTimeStr,
              exercisesSolvedCount: r.exercisesSolvedCount,
              averageScore: r.averageScore,
              finalEvaluation: r.finalEvaluation,
              answersDetails: r.answersDetails,
              telegramStatus: r.telegramStatus || '',
              directQuestionsSummary: r.directQuestionsSummary || '',
              videoQuestionsSummary: r.videoQuestionsSummary || '',
              quizSummary: r.quizSummary || '',
              finalResultSummary: r.finalResultSummary || '',
            })),
          }).catch(() => {}),
        ]);
      }
    }
  }

  return {
    totalRecords: finalizedRecords.length,
    presentCount: presentRecords.length,
    absentCount: absentRecords.length,
  };
}

