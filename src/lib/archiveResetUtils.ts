import {
  ArchiveCourseOptions,
  ArchiveCourseStepKey,
  ArchiveCourseStepProgress,
  LiveSessionState,
} from '../types';
import {
  PreparedAttendanceRow,
  archiveAttendanceToSheetApi,
  clearCourseSheetsAfterArchiveApi,
  prepareAttendanceForArchiveApi,
} from '../api';
import { cleanupFirestoreForNewCourse } from './firebaseLiveService';
import { finalizeAttendanceAndSendEndTelegram } from './attendanceTelegramUtils';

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
  'archive_sheet',
  'clear_sheets',
  'cleanup_firestore',
];

export async function runArchiveAndCleanCourseWorkflow(params: {
  options: ArchiveCourseOptions;
  sessionState: LiveSessionState | null;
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
  const { options, sessionState, onStepUpdate } = params;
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

  // Step 2: Archive 'الحضور' into local 'أرشيف_الحضور' — FAIL-STOP BEFORE ANY DELETE!
  if (startIdx <= 1) {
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

  // Step 3: Clear rows 2+ of the 6 sheets
  if (startIdx <= 2) {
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

  // Step 4: Clean Firestore accumulated session data & subcollections
  if (startIdx <= 3) {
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
