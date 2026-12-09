import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  ArchiveCourseOptions,
  ArchiveCourseStepKey,
  ArchiveCourseStepProgress,
  LiveSessionState,
} from '../types';
import { PreparedAttendanceRow } from '../api';
import {
  SPOKE2_ATTENDANCE_RECEIVER_SNIPPET,
  buildInitialArchiveSteps,
  runArchiveAndCleanCourseWorkflow,
} from '../lib/archiveResetUtils';

interface ArchiveAndCleanModalProps {
  isOpen: boolean;
  onClose: () => void;
  sessionState: LiveSessionState | null;
  spokeWebhookUrl?: string;
  onCompleted?: (summary: { courseLabel: string; clearedSheets: boolean }) => void;
}

export default function ArchiveAndCleanModal({
  isOpen,
  onClose,
  sessionState,
  spokeWebhookUrl,
  onCompleted,
}: ArchiveAndCleanModalProps) {
  const defaultLabel = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const prog = sessionState?.attendanceConfig?.programName?.trim();
    return prog && prog !== 'الكل' ? `${prog} (${today})` : `دورة ${today}`;
  }, [sessionState?.attendanceConfig?.programName]);

  const [courseLabel, setCourseLabel] = useState(defaultLabel);
  const [enableSpoke2Sync, setEnableSpoke2Sync] = useState(true);
  const [enableSheetArchive, setEnableSheetArchive] = useState(true);
  const [enableSheetClear, setEnableSheetClear] = useState(true);
  const [enableFirestoreCleanup, setEnableFirestoreCleanup] = useState(true);
  const [confirmWord, setConfirmWord] = useState('');

  const [isRunning, setIsRunning] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [finishedOk, setFinishedOk] = useState(false);
  const [failedStep, setFailedStep] = useState<ArchiveCourseStepKey | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedSpokeSnippet, setCopiedSpokeSnippet] = useState(false);
  const [cachedPrepared, setCachedPrepared] = useState<PreparedAttendanceRow[]>([]);

  const currentOptions: ArchiveCourseOptions = {
    courseLabel: courseLabel.trim() || defaultLabel,
    enableSpoke2Sync,
    enableSheetArchive,
    enableSheetClear,
    enableFirestoreCleanup,
  };

  const [steps, setSteps] = useState<ArchiveCourseStepProgress[]>(() =>
    buildInitialArchiveSteps(currentOptions)
  );

  if (!isOpen) return null;

  const needsConfirmText = enableSheetClear || enableFirestoreCleanup;
  const trimmedConfirm = confirmWord.trim();
  const isConfirmed =
    !needsConfirmText ||
    trimmedConfirm === 'تأكيد' ||
    trimmedConfirm === 'أرشفة' ||
    trimmedConfirm === 'ارشفة';

  const handleToggleOption = (
    setter: React.Dispatch<React.SetStateAction<boolean>>,
    nextVal: boolean
  ) => {
    if (isRunning) return;
    setter(nextVal);
  };

  const executeWorkflow = async (startFromStep?: ArchiveCourseStepKey) => {
    if (isRunning) return;
    const opts: ArchiveCourseOptions = {
      courseLabel: courseLabel.trim() || defaultLabel,
      enableSpoke2Sync,
      enableSheetArchive,
      enableSheetClear,
      enableFirestoreCleanup,
      startFromStep,
    };

    if (!startFromStep) {
      setSteps(buildInitialArchiveSteps(opts));
      setCachedPrepared([]);
    }

    setIsRunning(true);
    setHasStarted(true);
    setFinishedOk(false);
    setFailedStep(null);
    setErrorMessage(null);

    let localPrepared = cachedPrepared;

    const result = await runArchiveAndCleanCourseWorkflow({
      options: opts,
      sessionState,
      spokeWebhookUrl,
      cachedPreparedRecords: startFromStep ? cachedPrepared : undefined,
      onStepUpdate: (stepKey, patch, extra) => {
        if (extra?.preparedRecords) {
          localPrepared = extra.preparedRecords;
          setCachedPrepared(extra.preparedRecords);
        }
        setSteps((prev) =>
          prev.map((s) => (s.key === stepKey ? { ...s, ...patch } : s))
        );
      },
    });

    setCachedPrepared(result.preparedRecords || localPrepared);
    setIsRunning(false);

    if (result.success) {
      setFinishedOk(true);
      onCompleted?.({
        courseLabel: opts.courseLabel,
        clearedSheets: opts.enableSheetClear,
      });
    } else {
      setFailedStep(result.failedStep || null);
      setErrorMessage(result.errorMessage || 'توقفت العملية بسبب خطأ.');
    }
  };

  const handleCopySpokeSnippet = () => {
    navigator.clipboard.writeText(SPOKE2_ATTENDANCE_RECEIVER_SNIPPET);
    setCopiedSpokeSnippet(true);
    setTimeout(() => setCopiedSpokeSnippet(false), 2000);
  };

  const displaySteps = hasStarted ? steps : buildInitialArchiveSteps(currentOptions);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto"
      dir="rtl"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden my-6">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
              <Archive className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
                ترحيل وأرشفة وتنظيف الدورة
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                لا يتم مسح أي ورقة قبل نجاح الترحيل إلى spoke-2 والأرشفة أولاً
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-rose-500/15 text-slate-500 hover:text-rose-500 transition cursor-pointer disabled:opacity-40"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto">
          {/* Course Label Input */}
          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
              اسم الدورة أو الدفعة المؤرشفة:
            </label>
            <input
              type="text"
              disabled={isRunning || finishedOk}
              value={courseLabel}
              onChange={(e) => setCourseLabel(e.target.value)}
              placeholder="مثال: دورة التجويد - الأسبوع الرابع"
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-amber-500 outline-none text-sm font-semibold text-slate-900 dark:text-white disabled:opacity-60"
            />
          </div>

          {/* Options Checkboxes */}
          {!hasStarted && (
            <div className="space-y-2.5">
              <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                مراحل التنفيذ:
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden bg-slate-50/70 dark:bg-slate-950/60">
                <label className="flex items-start gap-3 px-3.5 py-3 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-900/70 transition">
                  <input
                    type="checkbox"
                    checked={enableSpoke2Sync}
                    onChange={(e) => handleToggleOption(setEnableSpoke2Sync, e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-sky-500 rounded cursor-pointer"
                  />
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      1. ترحيل الحضور والدرجات إلى spoke-2
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      حفظ صفوف ورقة الحضور مع خلاصة الأوراق الثلاث في ورقة (سجل_الحضور_المباشر) بـ spoke-2
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 px-3.5 py-3 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-900/70 transition">
                  <input
                    type="checkbox"
                    checked={enableSheetArchive}
                    onChange={(e) => handleToggleOption(setEnableSheetArchive, e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-amber-500 rounded cursor-pointer"
                  />
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      2. نسخ ورقة الحضور إلى (أرشيف_الحضور)
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      حفظ نسخة كاملة للعرض في صفحة سجل الأرشيف داخل النظام
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 px-3.5 py-3 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-900/70 transition">
                  <input
                    type="checkbox"
                    checked={enableSheetClear}
                    onChange={(e) => handleToggleOption(setEnableSheetClear, e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-rose-500 rounded cursor-pointer"
                  />
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      3. مسح أوراق الدورة من الصف الثاني فما فوق
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      تنظيف: الحضور · Live-Exercises-Results · Votes-Results · Answers-T · Answers-Live · Answers-Qui (مع إبقاء الأسئلة والإعدادات وصف العناوين سليمة)
                    </div>
                  </div>
                </label>

                <label className="flex items-start gap-3 px-3.5 py-3 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-900/70 transition">
                  <input
                    type="checkbox"
                    checked={enableFirestoreCleanup}
                    onChange={(e) => handleToggleOption(setEnableFirestoreCleanup, e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                  />
                  <div className="text-xs space-y-0.5">
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      4. تنظيف ذاكرة البث المباشر (Firestore)
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      حذف الإجابات المتراكمة، رسومات الـ PDF، الرسائل، وسجلات المتواجدين القديمة لبدء دروس جديدة بسرعة
                    </div>
                  </div>
                </label>
              </div>
            </div>
          )}

          {/* Live Steps Execution Progress */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
              مسار التنفيذ المتسلسل:
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-950/60">
              {displaySteps.map((step, idx) => (
                <div
                  key={step.key}
                  className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="mt-0.5 shrink-0">
                      {step.status === 'running' ? (
                        <Loader2 className="w-4 h-4 text-amber-500 animate-spin" />
                      ) : step.status === 'done' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      ) : step.status === 'error' ? (
                        <AlertTriangle className="w-4 h-4 text-rose-500" />
                      ) : (
                        <span className="inline-flex w-4 h-4 items-center justify-center font-mono text-[11px] font-bold text-slate-400 tabular-nums">
                          {idx + 1}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div
                        className={`font-bold ${
                          step.status === 'skipped'
                            ? 'text-slate-400 line-through'
                            : step.status === 'error'
                            ? 'text-rose-600 dark:text-rose-400'
                            : step.status === 'done'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-slate-800 dark:text-slate-100'
                        }`}
                      >
                        {step.label}
                      </div>
                      {step.detail && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                          {step.detail}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-400 whitespace-nowrap shrink-0">
                    {step.status === 'running'
                      ? 'جاري التنفيذ'
                      : step.status === 'done'
                      ? 'مكتمل'
                      : step.status === 'skipped'
                      ? 'متخطّى'
                      : step.status === 'error'
                      ? 'متوقف'
                      : 'في الانتظار'}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Error Helper (with Spoke-2 Snippet Copy if sync_spoke2 failed) */}
          {errorMessage && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 space-y-2.5 text-xs">
              <div className="flex items-start gap-2 text-rose-700 dark:text-rose-300 font-bold">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMessage}</span>
              </div>
              {failedStep === 'sync_spoke2' && (
                <div className="pt-1 flex flex-wrap items-center justify-between gap-2 border-t border-rose-500/20">
                  <span className="text-[11px] text-slate-600 dark:text-slate-300">
                    لم تُمسح أي بيانات في الشيت. تأكد من إضافة دالة استقبال (سجل_الحضور_المباشر) في مشروع spoke-2 ثم أعد المحاولة:
                  </span>
                  <button
                    type="button"
                    onClick={handleCopySpokeSnippet}
                    className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-[11px] flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedSpokeSnippet ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSpokeSnippet ? 'تم نسخ كود spoke-2' : 'نسخ كود spoke-2'}</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Success Banner */}
          {finishedOk && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 flex items-center gap-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="w-4.5 h-4.5 shrink-0" />
              <span>تمت الأرشفة وتهيئة النظام بنجاح! أصبحت الأوراق جاهزة لاستقبال دروس جديدة.</span>
            </div>
          )}

          {/* Confirmation Safety Input */}
          {!hasStarted && needsConfirmText && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3.5 space-y-2">
              <div className="text-xs font-bold text-amber-700 dark:text-amber-300">
                لتفعيل زر التنفيذ، اكتب كلمة <span className="font-mono underline">تأكيد</span> في المربع أدناه:
              </div>
              <input
                type="text"
                value={confirmWord}
                onChange={(e) => setConfirmWord(e.target.value)}
                placeholder="اكتب: تأكيد"
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-amber-500/40 focus:border-amber-500 outline-none text-sm font-bold text-slate-900 dark:text-white"
              />
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-40"
          >
            {finishedOk ? 'إغلاق' : 'إلغاء'}
          </button>

          <div className="flex items-center gap-2">
            {failedStep && !isRunning && (
              <button
                type="button"
                onClick={() => executeWorkflow(failedStep)}
                className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer transition"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>إعادة المحاولة من الخطوة المتوقفة</span>
              </button>
            )}

            {!finishedOk && !failedStep && (
              <button
                type="button"
                disabled={isRunning || !isConfirmed}
                onClick={() => executeWorkflow()}
                className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-2 cursor-pointer transition disabled:opacity-40"
              >
                {isRunning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري التنفيذ...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>بدء الترحيل والأرشفة والتنظيف</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
