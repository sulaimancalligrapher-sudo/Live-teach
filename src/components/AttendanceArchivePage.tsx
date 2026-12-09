import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  Film,
  Loader2,
  Radio,
  RefreshCw,
  Search,
  Trophy,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react';
import { AttendanceArchiveRecord } from '../types';
import { fetchAttendanceArchiveRecordsApi } from '../api';

interface AttendanceArchivePageProps {
  onOpenArchiveAndCleanModal?: () => void;
  refreshTrigger?: number;
}

export default function AttendanceArchivePage({
  onOpenArchiveAndCleanModal,
  refreshTrigger = 0,
}: AttendanceArchivePageProps) {
  const [records, setRecords] = useState<AttendanceArchiveRecord[]>([]);
  const [courses, setCourses] = useState<string[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'حاضر' | 'غائب'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [sheetMissing, setSheetMissing] = useState<boolean>(false);

  const loadArchive = async () => {
    setLoading(true);
    setError(null);
    const res = await fetchAttendanceArchiveRecordsApi();
    setLoading(false);
    if (!res.success) {
      setError(res.message || 'تعذر جلب سجل الأرشيف');
      return;
    }
    setSheetMissing(Boolean(res.sheetMissing));
    setRecords(res.data);
    setCourses(res.courses);
    if (res.data.length > 0 && !selectedRecordId) {
      setSelectedRecordId(res.data[0].archiveId);
    }
  };

  useEffect(() => {
    loadArchive();
  }, [refreshTrigger]);

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((rec) => {
      if (selectedCourse !== 'ALL' && rec.courseLabel !== selectedCourse) return false;
      if (statusFilter !== 'ALL' && rec.status !== statusFilter) return false;
      if (!q) return true;
      return (
        rec.studentName.toLowerCase().includes(q) ||
        rec.studentId.toLowerCase().includes(q) ||
        rec.courseLabel.toLowerCase().includes(q) ||
        rec.programName.toLowerCase().includes(q)
      );
    });
  }, [records, selectedCourse, statusFilter, searchQuery]);

  const selectedRecord = useMemo(() => {
    if (filteredRecords.length === 0) return null;
    return (
      filteredRecords.find((r) => r.archiveId === selectedRecordId) || filteredRecords[0]
    );
  }, [filteredRecords, selectedRecordId]);

  const stats = useMemo(() => {
    const total = filteredRecords.length;
    const present = filteredRecords.filter((r) => r.status === 'حاضر').length;
    const scored = filteredRecords
      .map((r) => r.averageScore)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const avg =
      scored.length > 0
        ? Math.round(scored.reduce((sum, n) => sum + n, 0) / scored.length)
        : null;
    return {
      coursesCount: courses.length,
      total,
      present,
      attendanceRate: total > 0 ? Math.round((present / total) * 100) : 0,
      avgScore: avg,
    };
  }, [filteredRecords, courses.length]);

  const splitSummaryParts = (raw?: string): string[] => {
    const clean = String(raw || '').trim();
    if (!clean) return [];
    return clean
      .split(/\s*(?:\|\||\|)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  };

  return (
    <div className="space-y-4 text-right" dir="rtl">
      {/* Header Bar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
            <Archive className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white">
              سجل الأرشيف — الدورات والطلاب المؤرشفة
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              يقرأ البيانات مباشرة من ورقة (أرشيف_الحضور) دون أي استهلاك لـ Firebase
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={loadArchive}
            className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>تحديث السجل</span>
          </button>

          {onOpenArchiveAndCleanModal && (
            <button
              type="button"
              onClick={onOpenArchiveAndCleanModal}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>أرشفة وتنظيف الدورة الحالية</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">الدورات المؤرشفة</div>
          <div className="text-xl font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
            {stats.coursesCount}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">إجمالي السجلات</div>
          <div className="text-xl font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
            {stats.total}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">نسبة الحضور</div>
          <div className="text-xl font-black font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
            {stats.attendanceRate}%
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">متوسط الدرجات</div>
          <div className="text-xl font-black font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
            {stats.avgScore !== null ? `${stats.avgScore}%` : '—'}
          </div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث باسم الطالب أو رقمه أو اسم الدورة..."
            className="w-full pr-9 pl-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-amber-500 outline-none text-xs font-semibold text-slate-900 dark:text-white"
          />
        </div>

        <select
          value={selectedCourse}
          onChange={(e) => setSelectedCourse(e.target.value)}
          className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-800 dark:text-slate-100 outline-none cursor-pointer"
        >
          <option value="ALL">جميع الدورات ({courses.length})</option>
          {courses.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
          {(['ALL', 'حاضر', 'غائب'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1 rounded-md text-xs font-bold transition cursor-pointer whitespace-nowrap ${
                statusFilter === st
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {st === 'ALL' ? 'الكل' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Main Content Area: Loading / Error / Empty / Split View */}
      {loading ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
          {[1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              className="h-11 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-rose-500/30 p-6 text-center space-y-3">
          <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto" />
          <div className="text-sm font-bold text-rose-600 dark:text-rose-300">{error}</div>
          <button
            type="button"
            onClick={loadArchive}
            className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-3">
          <FileSpreadsheet className="w-9 h-9 text-slate-400 mx-auto" />
          <div className="text-sm font-black text-slate-800 dark:text-slate-100">
            {sheetMissing || records.length === 0
              ? 'لا توجد بيانات في ورقة (أرشيف_الحضور) بعد'
              : 'لا توجد نتائج مطابقة للبحث أو الفلتر'}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {sheetMissing || records.length === 0
              ? 'عند إنهاء الدورة والضغط على «أرشفة وتنظيف الدورة الحالية» ستُحفظ سجلات الطلاب هنا بجميع تفاصيل إجاباتهم.'
              : 'جرّب تغيير كلمة البحث أو اختيار جميع الدورات.'}
          </p>
          {onOpenArchiveAndCleanModal && records.length === 0 && (
            <button
              type="button"
              onClick={onOpenArchiveAndCleanModal}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black cursor-pointer"
            >
              أرشفة الدورة الحالية الآن
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Student List (5 cols) */}
          <div className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs font-bold text-slate-500 dark:text-slate-400">
              <span>قائمة الطلاب ({filteredRecords.length})</span>
              <span>انقر لعرض التفاصيل</span>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[600px] overflow-y-auto">
              {filteredRecords.map((rec) => {
                const isSelected = selectedRecord?.archiveId === rec.archiveId;
                const isPresent = rec.status === 'حاضر';
                return (
                  <button
                    key={rec.archiveId}
                    type="button"
                    onClick={() => setSelectedRecordId(rec.archiveId)}
                    className={`w-full text-right px-4 py-3 flex items-center justify-between gap-3 transition cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500/10 dark:bg-amber-500/15'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        {isPresent ? (
                          <UserCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <UserX className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                        )}
                        <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {rec.studentName || 'طالب بدون اسم'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        <span className="font-mono tabular-nums">
                          {rec.studentId ? `#${rec.studentId}` : 'بدون رقم'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{rec.courseLabel}</span>
                      </div>
                    </div>

                    <div className="text-left shrink-0">
                      <div
                        className={`text-xs font-black font-mono tabular-nums ${
                          !isPresent
                            ? 'text-rose-500'
                            : rec.averageScore !== null
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {rec.averageScore !== null ? `${rec.averageScore}%` : rec.status}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {rec.dateStr || '—'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Student Details (7 cols) */}
          {selectedRecord && (
            <div className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              {/* Top Student Summary */}
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <span>{selectedRecord.courseLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{selectedRecord.archivedAt || selectedRecord.dateStr}</span>
                  </div>
                  <h3 className="text-lg font-black text-slate-900 dark:text-white mt-0.5">
                    {selectedRecord.studentName || 'طالب بدون اسم'}
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2 mt-1">
                    <span className="font-mono tabular-nums">
                      الرقم: {selectedRecord.studentId || '—'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>البرنامج: {selectedRecord.programName || '—'}</span>
                    <span aria-hidden="true">·</span>
                    <span>الفصل: {selectedRecord.classroomName || '—'}</span>
                  </div>
                </div>

                <div className="text-left">
                  <div
                    className={`text-base font-black font-mono tabular-nums ${
                      selectedRecord.status === 'حاضر'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-500'
                    }`}
                  >
                    {selectedRecord.finalResultSummary || selectedRecord.status}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center justify-end gap-1">
                    <Clock className="w-3 h-3" />
                    <span className="font-mono tabular-nums">
                      {selectedRecord.joinedTimeStr || 'لم يحضر'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Quick Info Grid */}
              <div className="grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 divide-x divide-x-reverse divide-slate-200 dark:divide-slate-800 text-xs">
                <div className="px-4 py-2.5">
                  <div className="text-slate-500 dark:text-slate-400">حالة الحضور</div>
                  <div className="font-bold text-slate-900 dark:text-white mt-0.5 flex items-center gap-1">
                    {selectedRecord.status === 'حاضر' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <UserX className="w-3.5 h-3.5 text-rose-500" />
                    )}
                    <span>{selectedRecord.status}</span>
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-slate-500 dark:text-slate-400">الأنشطة المحلولة</div>
                  <div className="font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                    {selectedRecord.exercisesSolvedCount}
                  </div>
                </div>
                <div className="px-4 py-2.5">
                  <div className="text-slate-500 dark:text-slate-400">إشعار تيليغرام</div>
                  <div className="font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                    {selectedRecord.telegramStatus || '—'}
                  </div>
                </div>
              </div>

              {/* Organized 4 Sections: Direct, Video, Quiz, Exercises/Details */}
              <div className="p-5 space-y-4 text-xs">
                {/* 1. Answers-Live */}
                <div className="space-y-1.5">
                  <div className="font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5 text-rose-500" />
                    <span>1. الأسئلة المباشرة (Answers-Live)</span>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 space-y-1">
                    {splitSummaryParts(selectedRecord.directQuestionsSummary).length === 0 ? (
                      <span className="text-slate-400">لا توجد إجابات مسجلة في الأسئلة المباشرة</span>
                    ) : (
                      splitSummaryParts(selectedRecord.directQuestionsSummary).map((line, i) => (
                        <div key={i} className="text-slate-700 dark:text-slate-200 leading-relaxed">
                          {line}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* 2. Answers-T */}
                <div className="space-y-1.5">
                  <div className="font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Film className="w-3.5 h-3.5 text-orange-500" />
                    <span>2. أسئلة الفيديو التفاعلي (Answers-T)</span>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 space-y-1">
                    {splitSummaryParts(selectedRecord.videoQuestionsSummary).length === 0 ? (
                      <span className="text-slate-400">لا توجد إجابات مسجلة في أسئلة الفيديو</span>
                    ) : (
                      splitSummaryParts(selectedRecord.videoQuestionsSummary).map((line, i) => (
                        <div key={i} className="text-slate-700 dark:text-slate-200 leading-relaxed">
                          {line}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* 3. Answers-Qui */}
                <div className="space-y-1.5">
                  <div className="font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Trophy className="w-3.5 h-3.5 text-purple-500" />
                    <span>3. تحدي الكويز (Answers-Qui)</span>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 space-y-1">
                    {splitSummaryParts(selectedRecord.quizSummary).length === 0 ? (
                      <span className="text-slate-400">لا توجد مشاركة مسجلة في تحدي الكويز</span>
                    ) : (
                      splitSummaryParts(selectedRecord.quizSummary).map((line, i) => (
                        <div key={i} className="text-slate-700 dark:text-slate-200 leading-relaxed">
                          {line}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* 4. Full Scores & Live-Exercises-Results Breakdown */}
                <div className="space-y-1.5">
                  <div className="font-black text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
                    <Award className="w-3.5 h-3.5 text-teal-500" />
                    <span>4. تفاصيل التمارين الأربعة والدرجات</span>
                  </div>
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 space-y-1">
                    {splitSummaryParts(selectedRecord.answersDetails).length === 0 ? (
                      <span className="text-slate-400">لا توجد تفاصيل إضافية مسجلة</span>
                    ) : (
                      splitSummaryParts(selectedRecord.answersDetails).map((line, i) => (
                        <div key={i} className="text-slate-700 dark:text-slate-200 leading-relaxed">
                          {line}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
