import {
  ArchiveCourseOptions,
  ArchiveCourseStepKey,
  ArchiveCourseStepProgress,
  LiveSessionState,
} from '../types';
import {
  PreparedAttendanceRow,
  SPOKE2_DEFAULT_WEBHOOK_URL,
  archiveAttendanceToSheetApi,
  clearCourseSheetsAfterArchiveApi,
  prepareAttendanceForArchiveApi,
  syncAttendanceArchiveToSpoke2Api,
} from '../api';
import { cleanupFirestoreForNewCourse } from './firebaseLiveService';
import { finalizeAttendanceAndSendEndTelegram } from './attendanceTelegramUtils';

export const SPOKE2_ATTENDANCE_RECEIVER_SNIPPET = `// أضف هذا الشرط داخل doPost(e) في مشروع spoke-2:
// if (action === 'archive_live_attendance') {
//   return ContentService.createTextOutput(JSON.stringify(receiveLiveAttendanceArchive(payload)))
//     .setMimeType(ContentService.MimeType.JSON);
// }

function receiveLiveAttendanceArchive(payload) {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var targetName = String((payload && payload.sheetName) || 'سجل_الحضور_المباشر').trim();
    var sheet = ss.getSheetByName(targetName);
    var headers = [
      'تاريخ الترحيل', 'اسم الدورة', 'التاريخ', 'معرف الجلسة', 'المصدر',
      'البرنامج', 'الفصل', 'رقم الطالب', 'اسم الطالب', 'حالة الحضور',
      'وقت الحضور', 'عدد التمارين المحلولة', 'متوسط الدرجة (%)', 'التقييم النهائي',
      'تفاصيل الدرجات والإجابات', 'حالة إرسال تيليغرام',
      'الأسئلة المباشرة', 'أسئلة الفيديو', 'تحدي الكويز', 'الناتج النهائي'
    ];
    if (!sheet) {
      sheet = ss.insertSheet(targetName);
      sheet.setRightToLeft(true);
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e0f2fe');
      sheet.setFrozenRows(1);
    }
    var records = (payload && Array.isArray(payload.records)) ? payload.records : [];
    var archivedAt = String((payload && payload.archivedAt) || Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Riyadh', 'yyyy-MM-dd HH:mm:ss'));
    var courseLabel = String((payload && payload.courseLabel) || '');
    if (records.length === 0) {
      return { success: true, count: 0, sheetName: targetName, message: 'لا توجد صفوف للترحيل' };
    }
    var rows = records.map(function(r) {
      return [
        archivedAt,
        courseLabel,
        String(r.dateStr || ''),
        String(r.sessionId || ''),
        String(r.rosterSource || ''),
        String(r.programName || ''),
        String(r.classroomName || ''),
        String(r.studentId || ''),
        String(r.studentName || ''),
        String(r.status || 'غائب'),
        String(r.joinedTimeStr || ''),
        Number(r.exercisesSolvedCount || 0),
        (r.averageScore !== null && r.averageScore !== undefined && r.averageScore !== '') ? Number(r.averageScore) : '',
        String(r.finalEvaluation || ''),
        String(r.answersDetails || ''),
        String(r.telegramStatus || ''),
        String(r.directQuestionsSummary || ''),
        String(r.videoQuestionsSummary || ''),
        String(r.quizSummary || ''),
        String(r.finalResultSummary || '')
      ];
    });
    var startRow = Math.max(2, sheet.getLastRow() + 1);
    sheet.getRange(startRow, 1, rows.length, headers.length).setValues(rows);
    return { success: true, count: rows.length, sheetName: targetName, message: 'تم ترحيل ' + rows.length + ' سجل إلى ' + targetName };
  } catch (err) {
    return { success: false, message: err.message };
  }
}`;

export function formatArchiveTimestamp(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

export function buildInitialArchiveSteps(options: ArchiveCourseOptions): ArchiveCourseStepProgress[] {
  return [
    {
      key: 'prepare_summaries',
      label: 'تجميع خلاصة الإجابات الثلاث (Answers-T / Live / Qui) داخل الحضور',
      status: 'pending',
    },
    {
      key: 'sync_spoke2',
      label: 'ترحيل بيانات الحضور إلى spoke-2 (ورقة: سجل_الحضور_المباشر)',
      status: options.enableSpoke2Sync ? 'pending' : 'skipped',
    },
    {
      key: 'archive_sheet',
      label: 'نسخ ورقة الحضور إلى ورقة (أرشيف_الحضور)',
      status: options.enableSheetArchive ? 'pending' : 'skipped',
    },
    {
      key: 'clear_sheets',
      label: 'تفريغ الأوراق الست (الحضور + التمارين + التصويت + الإجابات الثلاث)',
      status: options.enableSheetClear ? 'pending' : 'skipped',
    },
    {
      key: 'cleanup_firestore',
      label: 'تصفير ذاكرة البث المباشر وسجلات المتواجدين القديمة (Firestore)',
      status: options.enableFirestoreCleanup ? 'pending' : 'skipped',
    },
  ];
}

const STEP_ORDER: ArchiveCourseStepKey[] = [
  'prepare_summaries',
  'sync_spoke2',
  'archive_sheet',
  'clear_sheets',
  'cleanup_firestore',
];

export async function runArchiveAndCleanCourseWorkflow(params: {
  options: ArchiveCourseOptions;
  sessionState: LiveSessionState | null;
  spokeWebhookUrl?: string;
  cachedPreparedRecords?: PreparedAttendanceRow[];
  onStepUpdate: (
    stepKey: ArchiveCourseStepKey,
    patch: Partial<ArchiveCourseStepProgress>,
    extra?: { preparedRecords?: PreparedAttendanceRow[]; archivedAt?: string }
  ) => void;
}): Promise<{
  success: boolean;
  failedStep?: ArchiveCourseStepKey;
  errorMessage?: string;
  preparedRecords: PreparedAttendanceRow[];
  archivedAt: string;
}> {
  const { options, sessionState, spokeWebhookUrl, onStepUpdate } = params;
  const archivedAt = formatArchiveTimestamp();
  const startIdx = options.startFromStep ? Math.max(0, STEP_ORDER.indexOf(options.startFromStep)) : 0;
  let preparedRecords: PreparedAttendanceRow[] = params.cachedPreparedRecords || [];

  const updateStep = (key: ArchiveCourseStepKey, patch: Partial<ArchiveCourseStepProgress>) => {
    onStepUpdate(key, patch, { preparedRecords, archivedAt });
  };

  // Step 1: Aggregate summaries & prepare rows from 'الحضور'
  if (startIdx <= 0) {
    updateStep('prepare_summaries', {
      status: 'running',
      detail: 'جاري تثبيت خلاصة الحصة وتجميع إجابات الأوراق الثلاث...',
    });
    try {
      // Quietly ensure any in-memory session activity is finalized into 'الحضور' first (without sending Telegram)
      if (sessionState && sessionState.sessionId) {
        await finalizeAttendanceAndSendEndTelegram({
          stateSnapshot: sessionState,
          connectedStudentsSnapshot: sessionState.connectedStudents || [],
          skipStudentTelegram: true,
        }).catch(() => {});
      }

      const prepRes = await prepareAttendanceForArchiveApi();
      if (!prepRes.success) {
        updateStep('prepare_summaries', { status: 'error', detail: prepRes.message });
        return {
          success: false,
          failedStep: 'prepare_summaries',
          errorMessage: prepRes.message || 'تعذر تجهيز بيانات الحضور.',
          preparedRecords,
          archivedAt,
        };
      }
      preparedRecords = prepRes.records;
      updateStep('prepare_summaries', {
        status: 'done',
        detail:
          preparedRecords.length > 0
            ? `تم تجهيز ${preparedRecords.length} سجل بنجاح`
            : 'ورقة الحضور فارغة (0 سجلات)',
      });
    } catch (err: any) {
      const msg = err?.message || 'خطأ أثناء تجهيز بيانات الحضور';
      updateStep('prepare_summaries', { status: 'error', detail: msg });
      return { success: false, failedStep: 'prepare_summaries', errorMessage: msg, preparedRecords, archivedAt };
    }
  }

  // Step 2: Export to spoke-2 ('سجل_الحضور_المباشر') — FAIL-STOP BEFORE ANY DELETE!
  if (startIdx <= 1) {
    if (!options.enableSpoke2Sync) {
      updateStep('sync_spoke2', { status: 'skipped', detail: 'تم التخطي حسب اختيارك' });
    } else if (preparedRecords.length === 0) {
      updateStep('sync_spoke2', { status: 'done', detail: 'لا توجد صفوف في الحضور للترحيل إلى spoke-2' });
    } else {
      updateStep('sync_spoke2', {
        status: 'running',
        detail: `جاري ترحيل ${preparedRecords.length} سجل إلى سجل_الحضور_المباشر في spoke-2...`,
      });
      const targetWebhook = spokeWebhookUrl || sessionState?.attendanceConfig?.spokeWebhookUrl || SPOKE2_DEFAULT_WEBHOOK_URL;
      const spokeRes = await syncAttendanceArchiveToSpoke2Api(targetWebhook, {
        courseLabel: options.courseLabel,
        archivedAt,
        sheetName: 'سجل_الحضور_المباشر',
        records: preparedRecords,
      });
      if (!spokeRes.success) {
        updateStep('sync_spoke2', { status: 'error', detail: spokeRes.message });
        return {
          success: false,
          failedStep: 'sync_spoke2',
          errorMessage: spokeRes.message || 'فشل الترحيل إلى spoke-2 — تم إيقاف العملية لحماية البيانات.',
          preparedRecords,
          archivedAt,
        };
      }
      updateStep('sync_spoke2', {
        status: 'done',
        detail: spokeRes.message || `تم الترحيل إلى سجل_الحضور_المباشر (${preparedRecords.length} سجل)`,
      });
    }
  }

  // Step 3: Archive 'الحضور' into local 'أرشيف_الحضور' — FAIL-STOP BEFORE ANY DELETE!
  if (startIdx <= 2) {
    if (!options.enableSheetArchive) {
      updateStep('archive_sheet', { status: 'skipped', detail: 'تم التخطي حسب اختيارك' });
    } else {
      updateStep('archive_sheet', {
        status: 'running',
        detail: 'جاري نسخ الصفوف إلى ورقة (أرشيف_الحضور)...',
      });
      const archRes = await archiveAttendanceToSheetApi({
        courseLabel: options.courseLabel,
        archivedAt,
      });
      if (!archRes.success) {
        updateStep('archive_sheet', { status: 'error', detail: archRes.message });
        return {
          success: false,
          failedStep: 'archive_sheet',
          errorMessage: archRes.message || 'فشلت الأرشفة في Google Sheets — لم يتم مسح أي بيانات.',
          preparedRecords,
          archivedAt,
        };
      }
      updateStep('archive_sheet', {
        status: 'done',
        detail: archRes.message || `تم حفظ ${archRes.archivedCount || 0} سجل في أرشيف_الحضور`,
      });
    }
  }

  // Step 4: Clear rows 2+ of the 6 sheets
  if (startIdx <= 3) {
    if (!options.enableSheetClear) {
      updateStep('clear_sheets', { status: 'skipped', detail: 'تم التخطي حسب اختيارك' });
    } else {
      updateStep('clear_sheets', {
        status: 'running',
        detail: 'جاري مسح الصفوف (من الصف الثاني) في الأوراق الست...',
      });
      const clrRes = await clearCourseSheetsAfterArchiveApi();
      if (!clrRes.success) {
        updateStep('clear_sheets', { status: 'error', detail: clrRes.message });
        return {
          success: false,
          failedStep: 'clear_sheets',
          errorMessage: clrRes.message || 'تعذر مسح أوراق الدورة.',
          preparedRecords,
          archivedAt,
        };
      }
      const clearedText =
        clrRes.clearedSheets && clrRes.clearedSheets.length > 0
          ? clrRes.clearedSheets.join(' · ')
          : clrRes.message || 'تم التنظيف';
      updateStep('clear_sheets', {
        status: 'done',
        detail: clearedText,
      });
    }
  }

  // Step 5: Clean Firestore accumulated session data & subcollections
  if (startIdx <= 4) {
    if (!options.enableFirestoreCleanup) {
      updateStep('cleanup_firestore', { status: 'skipped', detail: 'تم التخطي حسب اختيارك' });
    } else {
      updateStep('cleanup_firestore', {
        status: 'running',
        detail: 'جاري تنظيف ذاكرة البث المباشر وسجلات المتواجدين القديمة...',
      });
      try {
        const fsRes = await cleanupFirestoreForNewCourse((progressMsg) => {
          updateStep('cleanup_firestore', { status: 'running', detail: progressMsg });
        });
        updateStep('cleanup_firestore', {
          status: 'done',
          detail: fsRes.message,
        });
      } catch (err: any) {
        const msg = err?.message || 'تعذر تنظيف ذاكرة Firestore';
        updateStep('cleanup_firestore', { status: 'error', detail: msg });
        return {
          success: false,
          failedStep: 'cleanup_firestore',
          errorMessage: msg,
          preparedRecords,
          archivedAt,
        };
      }
    }
  }

  return {
    success: true,
    preparedRecords,
    archivedAt,
  };
}
