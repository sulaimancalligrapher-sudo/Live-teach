import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  DatabaseZap,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  GeminiFeatureKey,
  GeminiModelUsageStats,
  GeminiUsageReportResponse,
} from '../types';
import {
  fetchGeminiUsageReportApi,
  updateGeminiUsageSettingsApi,
} from '../api';
import { showAppConfirm } from './AppDialog';

const DEFAULT_FREE_LIMITS: Record<string, number> = {
  'gemini-3.1-flash-lite': 1500,
  'gemini-4-hydrogen': 20,
  'gemini-3.8-flash-lite-tts': 100,
  'groq/whisper-large-v3-turbo': 2000,
  'groq/llama-3.3-70b-versatile': 1000,
  'groq/llama-4-scout-vision': 1000,
};

const DEFAULT_PAID_LIMITS: Record<string, number> = {
  'gemini-3.1-flash-lite': 10000,
  'gemini-4-hydrogen': 10000,
  'gemini-3.8-flash-lite-tts': 5000,
  'groq/whisper-large-v3-turbo': 10000,
  'groq/llama-3.3-70b-versatile': 10000,
  'groq/llama-4-scout-vision': 10000,
};

const MODEL_DESCRIPTIONS: Record<string, { title: string; role: string }> = {
  'gemini-3.1-flash-lite': {
    title: 'Gemini 3.1 Flash Lite',
    role: 'المحرك الأساسي الوحيد: النطق التفاعلي، تقييم الرسم والكتابة، والترجمة الفورية',
  },
  'gemini-4-hydrogen': {
    title: 'Gemini 4 Hydrogen',
    role: 'الاحتياطي المتقدم لتقييم الكتابة والنطق عند الطلب (بعد تعذّر الأساسي والاحتياطي)',
  },
  'gemini-3.8-flash-lite-tts': {
    title: 'Gemini 3.8 Flash Lite TTS',
    role: 'توليد الصوت الآلي العربي للتمارين فقط (صوت الترجمة المباشرة مجاني 100%)',
  },
  'groq/whisper-large-v3-turbo': {
    title: 'Groq Whisper Large v3 Turbo',
    role: 'الاحتياطي الثاني الصامت لتفريغ الصوت (يحمي طلاب الآيفون في النطق عند نفاد Gemini)',
  },
  'groq/llama-3.3-70b-versatile': {
    title: 'Groq Llama 3.3 70B',
    role: 'الاحتياطي الثاني الصامت للترجمة الفورية وتقييم النطق عند نفاد Gemini',
  },
  'groq/llama-4-scout-vision': {
    title: 'Groq Llama 4 Scout Vision',
    role: 'الاحتياطي الثاني الصامت لتقييم السبورة والكتابة بالصور عند نفاد Gemini',
  },
};

const FEATURE_LABELS: Record<GeminiFeatureKey, string> = {
  pronunciation: 'تقييم النطق الصوتي',
  writing: 'تقييم السبورة والكتابة',
  translation: 'الترجمة الفورية والسكربت',
  tts: 'النطق الآلي (TTS)',
  other: 'استخدامات أخرى',
};

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  return `${h} ساعة و ${m} دقيقة`;
}

function formatTimeShort(ts?: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleTimeString('ar-SA', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export default function GeminiUsageMonitorPanel() {
  const [report, setReport] = useState<GeminiUsageReportResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const [planTierDraft, setPlanTierDraft] = useState<'free' | 'paid'>('free');
  const [limitsDraft, setLimitsDraft] = useState<Record<string, string>>({
    'gemini-3.1-flash-lite': '1500',
    'gemini-4-hydrogen': '20',
    'gemini-3.8-flash-lite-tts': '100',
    'groq/whisper-large-v3-turbo': '2000',
    'groq/llama-3.3-70b-versatile': '1000',
    'groq/llama-4-scout-vision': '1000',
  });

  const loadReport = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await fetchGeminiUsageReportApi();
      setReport(res);
      if (res.success && res.config) {
        setPlanTierDraft(res.config.planTier === 'paid' ? 'paid' : 'free');
        const nextDraft: Record<string, string> = {};
        const allKeys = new Set([
          ...Object.keys(DEFAULT_FREE_LIMITS),
          ...Object.keys(res.config.dailyLimits || {}),
          ...Object.keys(res.daily?.models || {}),
        ]);
        allKeys.forEach((k) => {
          const val = res.config?.dailyLimits?.[k] ?? DEFAULT_FREE_LIMITS[k] ?? 1000;
          nextDraft[k] = String(val);
        });
        setLimitsDraft(nextDraft);
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadReport(false);
    const id = setInterval(() => void loadReport(true), 25_000);
    return () => clearInterval(id);
  }, []);

  const showTempNotice = (text: string, type: 'success' | 'error' = 'success') => {
    setNotice({ text, type });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  };

  const handleApplyTierPreset = (tier: 'free' | 'paid') => {
    setPlanTierDraft(tier);
    const preset = tier === 'paid' ? DEFAULT_PAID_LIMITS : DEFAULT_FREE_LIMITS;
    const next: Record<string, string> = { ...limitsDraft };
    Object.entries(preset).forEach(([k, v]) => {
      next[k] = String(v);
    });
    setLimitsDraft(next);
  };

  const handleSaveLimits = async () => {
    setIsSaving(true);
    try {
      const numericLimits: Record<string, number> = {};
      Object.entries(limitsDraft).forEach(([k, v]) => {
        const parsed = parseInt(v, 10);
        if (Number.isFinite(parsed) && parsed >= 0) {
          numericLimits[k] = parsed;
        }
      });
      const res = await updateGeminiUsageSettingsApi({
        planTier: planTierDraft,
        dailyLimits: numericLimits,
      });
      if (res.success) {
        await loadReport(true);
        showTempNotice('تم حفظ حدود الاستهلاك اليومية وتحديث التقديرات بنجاح.', 'success');
      } else {
        showTempNotice(res.error || 'تعذر حفظ الإعدادات', 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetToday = async () => {
    const ok = await showAppConfirm(
      'هل تريد تصفير عدّاد استهلاك اليوم الحالي (Requests & Tokens) في المراقب؟ لن يؤثر ذلك على حصة Google الفعلية، بل يعيد تصفير القياس المحلي فقط.',
      'تصفير عداد اليوم',
      'warning',
      'نعم، تصفير العدّاد'
    );
    if (!ok) return;
    setIsSaving(true);
    try {
      const res = await updateGeminiUsageSettingsApi({ resetToday: true });
      if (res.success) {
        await loadReport(true);
        showTempNotice('تم تصفير عدّاد اليوم في المراقب بنجاح.', 'success');
      } else {
        showTempNotice(res.error || 'تعذر التصفير', 'error');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const daily = report?.daily;
  const modelsList = useMemo<GeminiModelUsageStats[]>(() => {
    if (!daily?.models) return [];
    const order = [
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
      'gemini-3.8-flash-lite-tts',
      'groq/whisper-large-v3-turbo',
      'groq/llama-3.3-70b-versatile',
      'groq/llama-4-scout-vision',
    ];
    return Object.values(daily.models).sort((a, b) => {
      const ia = order.indexOf(a.model);
      const ib = order.indexOf(b.model);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return b.requests - a.requests;
    });
  }, [daily?.models]);

  const featureList = useMemo(() => {
    const raw = daily?.features || {};
    const keys: GeminiFeatureKey[] = ['pronunciation', 'writing', 'translation', 'tts'];
    return keys.map((k) => ({
      key: k,
      label: FEATURE_LABELS[k],
      stats: raw[k] || {
        feature: k,
        requests: 0,
        successCount: 0,
        error429Count: 0,
        totalTokens: 0,
        cacheHits: 0,
      },
    }));
  }, [daily?.features]);

  const has429Alert = Boolean(daily && daily.total429Errors > 0);

  return (
    <div className="space-y-5 max-w-6xl mx-auto py-2 text-slate-100" dir="rtl">
      {/* Header Toolbar */}
      <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-black text-white">
                مراقب استهلاك وحصص الذكاء الاصطناعي (Gemini + Groq الاحتياطي)
              </h2>
              <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[11px] font-mono text-slate-300 tabular-nums">
                {daily?.dateKey || 'Pacific Quota Day'}
              </span>
              {report?.hasApiKeyConfigured ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>مفتاح Gemini متاح</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[11px] font-bold">
                  <ShieldAlert className="w-3 h-3" />
                  <span>مفتاح Gemini غير مضبوط</span>
                </span>
              )}
              {report?.hasGroqKeyConfigured ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>مفتاح Groq الاحتياطي متاح</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-300 text-[11px] font-bold">
                  <AlertTriangle className="w-3 h-3 text-amber-400" />
                  <span>Groq الاحتياطي: غير مضبوط (اختياري)</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-1">
              قياس فعلي لطلبات Gemini الأساسي واحتياطي Groq الصامت ووفورات الكاش وأخطاء الحصة (429) بتوقيت التصفير اليومي (Pacific Midnight).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadReport(false)}
            disabled={isLoading}
            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>تحديث القراءات</span>
          </button>

          <button
            type="button"
            onClick={handleResetToday}
            disabled={isSaving}
            className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>تصفير عدّاد اليوم</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`p-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
            notice.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/35 text-rose-200'
          }`}
        >
          <span>{notice.text}</span>
        </div>
      )}

      {report?.error && (
        <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{report.error}</span>
        </div>
      )}

      {/* Active 429 Quota Alert Banner */}
      {has429Alert && (
        <div className="p-3.5 rounded-xl bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
            <div>
              <div className="font-black text-rose-100">
                تنبيه تجاوز الحصة (429 RESOURCE_EXHAUSTED) — {daily?.total429Errors} مرة اليوم
              </div>
              <div className="text-[11px] text-rose-300/90 mt-0.5">
                وصل أحد النماذج إلى حده المجاني اليومي. يُنصح بالاعتماد على نموذج Gemini 3.1 Flash Lite أو الترقية لباقة مدفوعة إذا استمر الضغط.
              </div>
            </div>
          </div>
          {typeof report?.msUntilReset === 'number' && (
            <div className="px-3 py-1.5 rounded-lg bg-rose-900/60 border border-rose-500/35 text-[11px] font-bold flex items-center gap-1.5 font-mono tabular-nums">
              <Clock className="w-3.5 h-3.5 text-rose-300" />
              <span>التصفير بعد: {formatCountdown(report.msUntilReset)}</span>
            </div>
          )}
        </div>
      )}

      {isLoading && !daily ? (
        <div className="p-10 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col items-center justify-center gap-2 text-slate-400">
          <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
          <span className="text-xs font-bold">جاري تحميل إحصاءات الاستهلاك اليومية...</span>
        </div>
      ) : (
        <>
          {/* 1. Top KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1">
              <div className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-amber-400" />
                <span>طلبات اليوم الإجمالية</span>
              </div>
              <div className="text-2xl font-black font-mono tabular-nums text-white">
                {(daily?.totalRequests ?? 0).toLocaleString('en-US')}
              </div>
              <div className="text-[11px] text-emerald-400 font-bold tabular-nums">
                ناجح: {(daily?.totalSuccess ?? 0).toLocaleString('en-US')}
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1">
              <div className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-sky-400" />
                <span>إجمالي التوكنز المستهلكة</span>
              </div>
              <div className="text-2xl font-black font-mono tabular-nums text-white">
                {(daily?.totalTokens ?? 0).toLocaleString('en-US')}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                إدخال: {(daily?.totalPromptTokens ?? 0).toLocaleString('en-US')} • إخراج:{' '}
                {(daily?.totalCandidatesTokens ?? 0).toLocaleString('en-US')}
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1">
              <div className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                <DatabaseZap className="w-3.5 h-3.5 text-emerald-400" />
                <span>طلبات موفّرة بالكاش (TTS)</span>
              </div>
              <div className="text-2xl font-black font-mono tabular-nums text-emerald-300">
                {(daily?.totalCacheSaved ?? 0).toLocaleString('en-US')}
              </div>
              <div className="text-[11px] text-slate-400">
                لم تُرسل لـ Gemini وتُعاد مجاناً
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1">
              <div className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
                <span>أخطاء الحصة (429)</span>
              </div>
              <div
                className={`text-2xl font-black font-mono tabular-nums ${
                  (daily?.total429Errors ?? 0) > 0 ? 'text-rose-400' : 'text-slate-200'
                }`}
              >
                {(daily?.total429Errors ?? 0).toLocaleString('en-US')}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                أخطاء أخرى: {(daily?.totalOtherErrors ?? 0).toLocaleString('en-US')}
              </div>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-1 col-span-2 lg:col-span-1">
              <div className="text-[11px] font-bold text-slate-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-indigo-400" />
                <span>التصفير اليومي التلقائي</span>
              </div>
              <div className="text-base font-black font-mono tabular-nums text-indigo-200 pt-1">
                {typeof report?.msUntilReset === 'number'
                  ? formatCountdown(report.msUntilReset)
                  : '—'}
              </div>
              <div className="text-[11px] text-slate-400">
                منتصف الليل بتوقيت Pacific
              </div>
            </div>
          </div>

          {/* 2. Per-Model Quota & Editable Daily Limits */}
          <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div>
                <h3 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>حالة النماذج والحدود اليومية التقديرية</span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  تُحسب النسبة المتبقية من الفرق بين الطلبات اليومية والحد المضبوط حسب باقتك في Google AI Studio.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl bg-slate-900 p-1 border border-slate-800">
                  <button
                    type="button"
                    onClick={() => handleApplyTierPreset('free')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      planTierDraft === 'free'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    الباقة المجانية (Free)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyTierPreset('paid')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      planTierDraft === 'paid'
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    الباقة المدفوعة (Paid)
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleSaveLimits}
                  disabled={isSaving}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>حفظ الحدود</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right border-collapse min-w-[680px]">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 text-[11px]">
                    <th className="py-2.5 px-3 font-bold">النموذج والوظيفة</th>
                    <th className="py-2.5 px-3 font-bold text-center">المستهلك اليوم</th>
                    <th className="py-2.5 px-3 font-bold text-center">الحد اليومي (RPD)</th>
                    <th className="py-2.5 px-3 font-bold text-center">المتبقي التقديري</th>
                    <th className="py-2.5 px-3 font-bold text-center">التوكنز</th>
                    <th className="py-2.5 px-3 font-bold text-center">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {modelsList.map((m) => {
                    const meta = MODEL_DESCRIPTIONS[m.model];
                    const limitNum = Math.max(
                      0,
                      parseInt(limitsDraft[m.model] ?? '0', 10) || 0
                    );
                    const remaining = limitNum > 0 ? Math.max(0, limitNum - m.requests) : 0;
                    const pctUsed =
                      limitNum > 0 ? Math.min(100, Math.round((m.requests / limitNum) * 100)) : 0;

                    const isExceeded = m.error429Count > 0 || (limitNum > 0 && m.requests >= limitNum);
                    const isWarning = !isExceeded && pctUsed >= 75;

                    return (
                      <tr key={m.model} className="hover:bg-slate-900/60">
                        <td className="py-3 px-3">
                          <div className="font-mono font-bold text-slate-100" dir="ltr">
                            {m.model}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {meta ? meta.role : 'نموذج إضافي'}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-center">
                          <div className="font-mono font-black text-sm text-white tabular-nums">
                            {m.requests.toLocaleString('en-US')}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                            ✓ {m.successCount} {m.error429Count > 0 ? `• 429: ${m.error429Count}` : ''}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-center">
                          <input
                            type="number"
                            min={0}
                            step={10}
                            value={limitsDraft[m.model] ?? String(limitNum)}
                            onChange={(e) =>
                              setLimitsDraft((prev) => ({
                                ...prev,
                                [m.model]: e.target.value,
                              }))
                            }
                            className="w-24 px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-center font-mono text-xs text-amber-300 focus:outline-none focus:border-amber-400 tabular-nums"
                          />
                        </td>

                        <td className="py-3 px-3">
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums mb-1">
                            <span
                              className={
                                isExceeded
                                  ? 'text-rose-400 font-black'
                                  : isWarning
                                  ? 'text-amber-300 font-bold'
                                  : 'text-emerald-300 font-bold'
                              }
                            >
                              {limitNum > 0 ? `${remaining.toLocaleString('en-US')} متبقي` : 'غير محدد'}
                            </span>
                            <span className="text-slate-400">{pctUsed}%</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                            <div
                              className={`h-full rounded-full ${
                                isExceeded
                                  ? 'bg-rose-500'
                                  : isWarning
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-500'
                              }`}
                              style={{ width: `${Math.max(3, pctUsed)}%` }}
                            />
                          </div>
                        </td>

                        <td className="py-3 px-3 text-center font-mono tabular-nums text-slate-300">
                          {m.totalTokens.toLocaleString('en-US')}
                        </td>

                        <td className="py-3 px-3 text-center">
                          {isExceeded ? (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/15 border border-rose-500/35 text-rose-300 text-[11px] font-bold">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              <span>ممتلئ / 429</span>
                            </span>
                          ) : isWarning ? (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[11px] font-bold">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>قريب من الحد</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-bold">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>مستقر</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 3. Feature Breakdown & Recent Errors */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 space-y-3">
              <h3 className="text-sm font-black text-white">توزيع الاستهلاك حسب الميزة</h3>
              <div className="space-y-2">
                {featureList.map(({ key, label, stats }) => (
                  <div
                    key={key}
                    className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-200">{label}</div>
                      {key === 'tts' && stats.cacheHits > 0 && (
                        <div className="text-[11px] text-emerald-400 mt-0.5 tabular-nums">
                          وفّر الكاش: {stats.cacheHits.toLocaleString('en-US')} طلب
                        </div>
                      )}
                    </div>
                    <div className="text-left font-mono tabular-nums">
                      <div className="font-black text-amber-300">
                        {stats.requests.toLocaleString('en-US')} طلب
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {stats.totalTokens.toLocaleString('en-US')} توكن
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-950/80 border border-slate-800 p-4 space-y-3">
              <h3 className="text-sm font-black text-white">سجل تنبيهات وأخطاء اليوم (آخر 10)</h3>
              {daily?.recentErrors && daily.recentErrors.length > 0 ? (
                <div className="space-y-2 max-h-64 overflow-y-auto custom-scrollbar">
                  {daily.recentErrors.map((err, idx) => (
                    <div
                      key={`${err.timestamp}_${idx}`}
                      className="p-2.5 rounded-xl bg-slate-900 border border-rose-500/30 text-[11px] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-rose-300" dir="ltr">
                          HTTP {err.statusCode} • {err.model}
                        </span>
                        <span className="font-mono text-slate-400 tabular-nums">
                          {formatTimeShort(err.timestamp)}
                        </span>
                      </div>
                      <div className="text-slate-300 break-words line-clamp-2" dir="ltr">
                        {err.message}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
                  لا توجد أخطاء 429 أو أعطال مسجلة اليوم حتى الآن.
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
