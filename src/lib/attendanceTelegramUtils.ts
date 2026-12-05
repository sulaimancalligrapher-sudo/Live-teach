import {
  LiveAttendanceConfig,
  LiveConnectedStudent,
  SpokeRegistrant,
  SpokeScheduleData,
  SpokeTelegramUser,
  normalizeArabicText,
} from '../types';
import { sendSpokeTelegramNotificationApi } from '../api';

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
      };
    });
}

export function isStudentInConnectedList(
  entry: { studentId?: string; sheetNumber?: string; name?: string; username?: string },
  connectedStudents: LiveConnectedStudent[]
): boolean {
  const entryId = (entry.studentId || entry.sheetNumber || '').trim();
  const entryName = normalizeArabicText(entry.name || entry.username || '');
  return connectedStudents.some((c) => {
    const cId = (c.sheetNumber || '').trim();
    const cName = normalizeArabicText(c.username || '');
    if (entryId && cId && entryId === cId) return true;
    if (entryName && cName && entryName === cName) return true;
    return false;
  });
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
    if (isStudentInConnectedList(r, connectedStudents)) {
      presentRoster.push(r);
    } else {
      absentRoster.push(r);
    }
  }
  return { presentRoster, absentRoster };
}

function escapeTelegramHtmlText(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function sanitizeTelegramHtmlMessage(raw: string): string {
  // Escape stray '&' that are not already HTML entities so URLs like ?page=live-student&pin=1234 remain valid in Telegram HTML mode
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
    .trim();
  return sanitizeTelegramHtmlMessage(formatted);
}

export async function dispatchSpokeTelegramToRecipients(params: {
  webhookUrl: string;
  recipients: AttendanceRosterEntry[];
  template: string;
  vars: {
    program?: string;
    classroom?: string;
    link?: string;
    pin?: string;
    wave?: number;
    maxWaves?: number;
  };
}): Promise<{ attempted: number; succeeded: number; failed: number; lastMessage?: string }> {
  const { webhookUrl, recipients, template, vars } = params;
  const eligible = recipients.filter(
    (r) => r.telegramLinked && r.notificationsEnabled !== false && Boolean(r.chatId || r.studentId)
  );
  if (eligible.length === 0) {
    return {
      attempted: 0,
      succeeded: 0,
      failed: 0,
      lastMessage: 'لا يوجد طلاب مفعّلون ومربوطون في ورقة تيليغرام_الطلاب ضمن القائمة المختارة',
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
      chunk.map((student) =>
        sendSpokeTelegramNotificationApi(webhookUrl, {
          studentId: student.studentId || undefined,
          studentName: student.name,
          chatId: student.chatId,
          message: formatTelegramTemplate(template, {
            ...vars,
            name: student.name,
          }),
        })
      )
    );
    for (const r of results) {
      if (r.success) {
        succeeded += 1;
        if (r.message) lastMessage = r.message;
      } else {
        failed += 1;
        if (r.message) lastErrorMessage = r.message;
      }
    }
  }

  return {
    attempted: eligible.length,
    succeeded,
    failed,
    lastMessage: lastErrorMessage || lastMessage,
  };
}

export const DEFAULT_TELEGRAM_TEMPLATES = {
  start:
    'السلام عليكم {name} 👋\nبدأت الآن الحصة المباشرة لبرنامج: {program} ({classroom})\nرمز الدخول: {pin}\nرابط الدخول المباشر:\n{link}',
  login:
    'مرحباً {name} ✅\nتم تأكيد تسجيل دخولك وحضورك بنجاح في الحصة المباشرة لبرنامج {program}.',
  warning:
    'تنبيه حضور ({wave}/{maxWaves}) ⏰\nالطالب/ة {name}: لم نرصد دخولك بعد في حصة {program}.\nتفضل بالدخول عبر الرابط:\n{link}\nالرمز: {pin}',
  endAbsent:
    'إشعار غياب 📋\nالطالب/ة {name}: انتهت حصة اليوم ({program}) وتم تسجيل عدم دخولك للبث المباشر.',
};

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
