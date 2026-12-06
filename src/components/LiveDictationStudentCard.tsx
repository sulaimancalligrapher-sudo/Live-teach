import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Keyboard,
  Volume2,
  Pause,
  Loader2,
  CheckCircle2,
  XCircle,
  Send,
  RefreshCw,
  Minimize2,
  Maximize2,
  Award,
  X,
  AlertCircle,
  ImageIcon,
} from 'lucide-react';
import {
  LiveExerciseActiveState,
  LiveExerciseSubmissionRecord,
} from '../types';
import { submitSpokeDictationAnswerApi } from '../api';
import { submitLiveExerciseStudentResult } from '../lib/firebaseLiveService';
import {
  getAlternativeSpokeAudioUrls,
  normalizeSpokeMediaUrl,
} from '../lib/matchingExerciseUtils';
import {
  DictationEvaluationResult,
  evaluateArabicDictation,
  parseDictationExerciseData,
} from '../lib/dictationUtils';
import { getLocalizedEvaluationGrade } from '../lib/pronunciationUtils';
import { useLanguage } from '../translations';

interface LiveDictationStudentCardProps {
  activeExercise: LiveExerciseActiveState;
  spokeWebhookUrl: string;
  studentName: string;
  sheetNumber: string;
  existingSubmission?: LiveExerciseSubmissionRecord | null;
}

function isSafariOrWebmUnsupported(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const a = document.createElement('audio');
    const webmSupport = a.canPlayType('audio/webm; codecs=opus') || a.canPlayType('audio/webm');
    if (!webmSupport) return true;
    const ua = navigator.userAgent || '';
    const isIos =
      /iPad|iPhone|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isSafariOnly = /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|OPR/i.test(ua);
    return isIos || isSafariOnly;
  } catch {
    return false;
  }
}

export default function LiveDictationStudentCard({
  activeExercise,
  spokeWebhookUrl,
  studentName,
  sheetNumber,
  existingSubmission,
}: LiveDictationStudentCardProps) {
  const { language, t } = useLanguage();
  const isRtl = language === 'ar';
  const uiDir = isRtl ? 'rtl' : 'ltr';

  const exercise = activeExercise?.dictationExercise || null;
  const strictness = activeExercise?.dictationStrictness === 'strict' ? 'strict' : 'flexible';

  const parsed = useMemo(
    () =>
      parseDictationExerciseData({
        questionText: exercise?.questionText || activeExercise?.questionText || '',
        correctAnswer: exercise?.correctAnswer || '',
        settingsString: exercise?.settingsString || '',
      }),
    [exercise?.questionText, exercise?.correctAnswer, exercise?.settingsString, activeExercise?.questionText]
  );

  const [typedText, setTypedText] = useState<string>('');
  const [isPlayingAudio, setIsPlayingAudio] = useState<boolean>(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState<boolean>(false);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [inputError, setInputError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [retriesUsed, setRetriesUsed] = useState<number>(0);
  const [isRetrying, setIsRetrying] = useState<boolean>(false);
  const [localEval, setLocalEval] = useState<DictationEvaluationResult | null>(null);
  const [spokeSyncedLocal, setSpokeSyncedLocal] = useState<boolean>(false);
  const [isMinimized, setIsMinimized] = useState<boolean>(false);
  const [imgError, setImgError] = useState<boolean>(false);
  const [previewImgUrl, setPreviewImgUrl] = useState<string | null>(null);
  const [dismissedExitedRound, setDismissedExitedRound] = useState<string>(() => {
    try {
      return localStorage.getItem('liveDictationDismissedExitRoundId') || '';
    } catch {
      return '';
    }
  });

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioTokenRef = useRef<number>(0);
  const autoClosedRoundsRef = useRef<Set<string>>(new Set());

  const stopAudio = () => {
    audioTokenRef.current += 1;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch {}
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    setIsPlayingAudio(false);
    setIsLoadingAudio(false);
  };

  // Reset state whenever a new dictation round starts
  useEffect(() => {
    stopAudio();
    setTypedText('');
    setAudioNotice(null);
    setIsSubmitting(false);
    setInputError(null);
    setSyncWarning(null);
    setRetriesUsed(0);
    setIsRetrying(false);
    setLocalEval(null);
    setSpokeSyncedLocal(false);
    setIsMinimized(false);
    setImgError(false);
    setPreviewImgUrl(null);
  }, [activeExercise.roundId]);

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, []);

  // Reconstruct diff tokens cleanly even if student reloaded after submitting
  const effectiveEval: DictationEvaluationResult | null = useMemo(() => {
    if (localEval) return localEval;
    if (!existingSubmission || !exercise) return null;
    const restoredInput =
      existingSubmission.typedAnswer !== undefined
        ? existingSubmission.typedAnswer
        : existingSubmission.detectedWord || '';
    return evaluateArabicDictation({
      studentInput: restoredInput,
      questionText: exercise.questionText,
      correctAnswer: exercise.correctAnswer,
      settingsString: exercise.settingsString,
      strictness,
      lang: language,
    });
  }, [localEval, existingSubmission, exercise, strictness, language]);

  const activeScore =
    localEval?.score ??
    (existingSubmission ? Number(existingSubmission.percentage ?? 0) : null);
  const hasSavedResult = activeScore !== null;
  const hasAttemptedOrSaved = Boolean(localEval || existingSubmission);

  // Auto-submit 0% if teacher closes round before student submits
  useEffect(() => {
    if (!activeExercise || activeExercise.exerciseType !== 'dictation') return;
    if (activeExercise.status !== 'closed' && activeExercise.status !== 'exited') return;

    stopAudio();

    if (
      activeExercise.status === 'closed' &&
      activeExercise.roundId &&
      !hasAttemptedOrSaved &&
      !isSubmitting &&
      !autoClosedRoundsRef.current.has(activeExercise.roundId) &&
      studentName.trim()
    ) {
      autoClosedRoundsRef.current.add(activeExercise.roundId);
      const targetWord = parsed.fullCorrectText || exercise?.correctAnswer || '';
      const totalChars = Math.max(1, Array.from(targetWord).length);
      submitLiveExerciseStudentResult({
        roundId: activeExercise.roundId,
        exerciseType: 'dictation',
        studentName,
        sheetNumber,
        programId: activeExercise.programId,
        programName: activeExercise.programName,
        classroomId: activeExercise.classroomId,
        classroomName: activeExercise.classroomName,
        subjectName: activeExercise.subjectName || exercise?.subjectName || '',
        exerciseNumber: activeExercise.exerciseNumber || exercise?.exerciseNumber || 1,
        exerciseTitle: `إملاء: ${targetWord}`,
        totalPairs: totalChars,
        correctCount: 0,
        wrongCount: totalChars,
        percentage: 0,
        formulaString: `إملاء «${targetWord}» (0%) — لم يُجب قبل الإغلاق`,
        targetWord,
        typedAnswer: '',
        grade: 'لم يُجب',
        feedback: 'لم يُجب قبل الإغلاق',
        engineUsed: 'deterministic',
        spokeSynced: false,
      }).catch(() => {});
    }
  }, [
    activeExercise?.status,
    activeExercise?.roundId,
    activeExercise?.exerciseType,
    hasAttemptedOrSaved,
    isSubmitting,
  ]);

  // Dismiss exited thank-you banner after 10s
  useEffect(() => {
    if (
      !activeExercise ||
      activeExercise.exerciseType !== 'dictation' ||
      activeExercise.status !== 'exited' ||
      !activeExercise.roundId
    ) {
      return;
    }
    const exitedAt = activeExercise.exitedAt || 0;
    const isFresh = exitedAt > 0 && Date.now() - exitedAt <= 60_000;
    if (!isFresh) {
      setDismissedExitedRound(activeExercise.roundId);
      try {
        localStorage.setItem('liveDictationDismissedExitRoundId', activeExercise.roundId);
      } catch {}
      return;
    }
    const timer = setTimeout(() => {
      setDismissedExitedRound(activeExercise.roundId);
      try {
        localStorage.setItem('liveDictationDismissedExitRoundId', activeExercise.roundId);
      } catch {}
    }, 10_000);
    return () => clearTimeout(timer);
  }, [
    activeExercise?.status,
    activeExercise?.roundId,
    activeExercise?.exitedAt,
    activeExercise?.exerciseType,
  ]);

  if (!activeExercise || activeExercise.exerciseType !== 'dictation') {
    return null;
  }

  if (activeExercise.status === 'idle' || activeExercise.status === 'closed') {
    return null;
  }

  if (activeExercise.status === 'exited') {
    const isFreshExit = Boolean(
      activeExercise.exitedAt && Date.now() - activeExercise.exitedAt <= 60_000
    );
    if (!isFreshExit || dismissedExitedRound === activeExercise.roundId) return null;
    return (
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-4 p-4 rounded-3xl bg-slate-900 border border-sky-500/40 shadow-xl flex items-center justify-between gap-3 text-start"
        dir={uiDir}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-sky-500/15 text-sky-400 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-black text-white">
              {t('dict_thank_title', 'شكراً لمشاركتكم في تمرين الإملاء الكتابي!')}
            </div>
            <div className="text-xs text-slate-400">
              {t(
                'matching_thank_desc',
                'تم إغلاق التمرين وحفظ النتائج. يمكنك متابعة البث المباشر الآن.'
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setDismissedExitedRound(activeExercise.roundId);
            try {
              localStorage.setItem('liveDictationDismissedExitRoundId', activeExercise.roundId);
            } catch {}
          }}
          className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </motion.div>
    );
  }

  if (!exercise) return null;

  const tryPlayUrl = (src: string, token: number): Promise<boolean> => {
    return new Promise((resolve) => {
      if (audioTokenRef.current !== token) {
        resolve(false);
        return;
      }
      const audio = new Audio();
      audio.preload = 'auto';
      audio.setAttribute('playsinline', 'true');
      audio.src = src;
      audioRef.current = audio;

      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve(false);
        }
      }, 9000);

      const cleanup = () => {
        clearTimeout(timer);
        audio.onplaying = null;
        audio.onended = null;
        audio.onerror = null;
      };

      audio.onplaying = () => {
        if (audioTokenRef.current !== token) return;
        setIsLoadingAudio(false);
        setIsPlayingAudio(true);
      };
      audio.onended = () => {
        if (!settled) {
          settled = true;
          cleanup();
          if (audioTokenRef.current === token) setIsPlayingAudio(false);
          resolve(true);
        }
      };
      audio.onerror = () => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve(false);
        }
      };

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (!settled) {
            settled = true;
            cleanup();
            resolve(false);
          }
        });
      }
    });
  };

  const handlePlayDictationAudio = async () => {
    if (isPlayingAudio || isLoadingAudio) {
      stopAudio();
      return;
    }
    stopAudio();
    setAudioNotice(null);
    const token = audioTokenRef.current;
    setIsLoadingAudio(true);

    // 1. Try attached Drive/external audio if provided in spoke-2
    const preferWav = isSafariOrWebmUnsupported();
    const candidates = parsed.audioUrls.flatMap((u) =>
      getAlternativeSpokeAudioUrls(u, preferWav)
    );
    for (const url of candidates) {
      if (audioTokenRef.current !== token) return;
      const ok = await tryPlayUrl(url, token);
      if (ok || audioTokenRef.current !== token) return;
    }

    // 2. Fallback to pure Arabic cached server TTS (/api/tts)
    const speakText = parsed.ttsText || parsed.fullCorrectText;
    if (speakText && audioTokenRef.current === token) {
      try {
        const ttsRes = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: speakText, lang: 'ar' }),
        });
        const ttsJson: any = await ttsRes.json().catch(() => null);
        if (ttsJson?.success && ttsJson?.audioDataUrl && audioTokenRef.current === token) {
          const ok = await tryPlayUrl(ttsJson.audioDataUrl, token);
          if (ok || audioTokenRef.current !== token) return;
        }
      } catch {}
    }

    if (audioTokenRef.current !== token) return;
    setIsLoadingAudio(false);

    // 3. Final browser fallback (Arabic voice)
    if (speakText && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(speakText);
        utter.lang = 'ar-SA';
        utter.rate = 0.85;
        utter.onstart = () => setIsPlayingAudio(true);
        utter.onend = () => setIsPlayingAudio(false);
        utter.onerror = () => setIsPlayingAudio(false);
        window.speechSynthesis.speak(utter);
        return;
      } catch {}
    }

    setAudioNotice(t('dict_audio_unavailable', 'تعذر تشغيل الصوت على هذا المتصفح.'));
  };

  const handleSubmitDictation = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isSubmitting) return;
    const cleanInput = typedText.trim();
    if (!cleanInput) {
      setInputError(t('dict_empty_input_err', 'يرجى كتابة الإجابة بالحروف العربية أولاً.'));
      return;
    }

    setIsSubmitting(true);
    setInputError(null);
    setSyncWarning(null);

    const evalRes = evaluateArabicDictation({
      studentInput: cleanInput,
      questionText: exercise.questionText,
      correctAnswer: exercise.correctAnswer,
      settingsString: exercise.settingsString,
      strictness,
      lang: language,
    });

    setLocalEval(evalRes);
    setIsRetrying(false);

    // Optional spoke-2 sync
    let spokeSynced = false;
    if (activeExercise.syncToSpoke2 && spokeWebhookUrl) {
      try {
        const spRes = await submitSpokeDictationAnswerApi(spokeWebhookUrl, {
          studentId: sheetNumber.trim() || undefined,
          studentName,
          subjectName: activeExercise.subjectName || exercise.subjectName || '',
          exerciseNumber: exercise.exerciseNumber || activeExercise.exerciseNumber || 1,
          targetText: evalRes.expectedText,
          studentText: evalRes.studentText,
          score: evalRes.score,
          grade: evalRes.grade,
          formulaString: `إملاء «${evalRes.expectedText}» — المكتوب: «${evalRes.studentText}» (${evalRes.score}%)`,
        });
        spokeSynced = Boolean(spRes.success);
      } catch {}
    }
    setSpokeSyncedLocal(spokeSynced);

    try {
      await submitLiveExerciseStudentResult({
        roundId: activeExercise.roundId,
        exerciseType: 'dictation',
        studentName,
        sheetNumber,
        programId: activeExercise.programId,
        programName: activeExercise.programName,
        classroomId: activeExercise.classroomId,
        classroomName: activeExercise.classroomName,
        subjectName: activeExercise.subjectName || exercise.subjectName || '',
        exerciseNumber: exercise.exerciseNumber || activeExercise.exerciseNumber || 1,
        exerciseTitle: `إملاء: ${evalRes.expectedText}`,
        totalPairs: evalRes.totalUnits,
        correctCount: evalRes.correctCount,
        wrongCount: evalRes.wrongCount,
        percentage: evalRes.score,
        formulaString: `إملاء «${evalRes.expectedText}» — ${evalRes.grade} (${evalRes.score}%)`,
        targetWord: evalRes.expectedText,
        typedAnswer: evalRes.studentText,
        grade: evalRes.grade,
        feedback: evalRes.feedback,
        studentLang: language,
        gradeLocalized: evalRes.gradeLocalized,
        feedbackLocalized: evalRes.feedbackLocalized,
        engineUsed: 'deterministic',
        spokeSynced,
      });
    } catch (err) {
      console.warn('Firestore dictation submission warning:', err);
      setSyncWarning(
        t('pron_sync_warn', 'تم التقييم وظهرت النتيجة، لكن تعذر حفظ النسخة السحابية تلقائياً.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const retriesRemaining = Math.max(0, Number(exercise.maxRetries ?? 3) - retriesUsed);
  const canRetry = Boolean(
    exercise.allowRetry && !parsed.noReview && retriesRemaining > 0 && !isSubmitting
  );

  const handleRetryClick = () => {
    if (!canRetry) return;
    setRetriesUsed((n) => n + 1);
    setLocalEval(null);
    setInputError(null);
    setTypedText('');
    setIsRetrying(true);
  };

  const showForm = isRetrying || !hasSavedResult;
  const activeImageUrl =
    parsed.imageUrls.length > 0 && !parsed.isAudioOnly
      ? normalizeSpokeMediaUrl(parsed.imageUrls[0], 'image')
      : '';

  const activeGradeText =
    language === 'ar'
      ? effectiveEval?.grade || existingSubmission?.grade || ''
      : effectiveEval?.gradeLocalized ||
        getLocalizedEvaluationGrade(existingSubmission?.grade || effectiveEval?.score || 0, language);

  if (isMinimized) {
    return (
      <div
        className="mb-4 px-4 py-2.5 rounded-2xl bg-sky-500/10 border border-sky-500/35 flex items-center justify-between gap-2 text-xs"
        dir={uiDir}
      >
        <div className="flex items-center gap-2 text-sky-300 font-bold truncate">
          <Keyboard className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {t('dict_badge_title', 'تمرين الإملاء الكتابي')}: {activeExercise.subjectName} —{' '}
            {hasSavedResult
              ? `${activeScore}%`
              : t('matching_open_now', 'مفتوح الآن')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="px-3 py-1 rounded-xl bg-sky-500 text-slate-950 font-black flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span>{t('matching_open_card_btn', 'فتح التمرين')}</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-5 rounded-3xl bg-slate-900 border-2 border-sky-500/50 shadow-2xl shadow-sky-950/25 overflow-hidden"
        dir={uiDir}
      >
        {/* Header */}
        <div className="px-4 py-3 bg-gradient-to-r from-sky-950/85 via-slate-900 to-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
              <Keyboard className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-black text-sky-300">
                {t('dict_badge_title', 'تمرين الإملاء الكتابي')}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {activeExercise.subjectName} · {t('dict_exercise_num', 'تمرين')}{' '}
                <span className="tabular-nums">{exercise.exerciseNumber}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer shrink-0"
            title={t('matching_minimize_title', 'تصغير مؤقت لمتابعة البث')}
          >
            <Minimize2 className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* Prompt & Audio / Visual Zone */}
          <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5 flex-1 min-w-0">
                <div className="text-xs font-bold text-slate-400">
                  {t('dict_instruction_label', 'التعليمات:')}
                </div>
                <h4 className="text-sm sm:text-base font-black text-white leading-relaxed">
                  {parsed.promptText}
                </h4>

                {parsed.isFillInBlank && parsed.blankTemplateDisplay && (
                  <div
                    dir="rtl"
                    className="inline-block mt-1 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-amber-300 font-bold text-base sm:text-lg tracking-wide"
                  >
                    {parsed.blankTemplateDisplay}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handlePlayDictationAudio}
                disabled={isLoadingAudio}
                className={`px-4 py-2.5 rounded-xl font-black text-xs sm:text-sm flex items-center gap-2 transition cursor-pointer shrink-0 whitespace-nowrap shadow-lg ${
                  isPlayingAudio
                    ? 'bg-amber-500 text-slate-950'
                    : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                }`}
              >
                {isLoadingAudio ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isPlayingAudio ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
                <span>
                  {isPlayingAudio
                    ? t('dict_stop_audio', 'إيقاف الصوت')
                    : t('dict_listen_btn', 'استمع للإملاء')}
                </span>
              </button>
            </div>

            {activeImageUrl && !imgError && (
              <div className="pt-1 flex justify-center">
                <img
                  src={activeImageUrl}
                  alt={parsed.promptText}
                  referrerPolicy="no-referrer"
                  onClick={() => setPreviewImgUrl(activeImageUrl)}
                  onError={() => setImgError(true)}
                  className="max-h-44 w-auto rounded-xl border border-slate-700 object-contain bg-white p-1 cursor-zoom-in"
                />
              </div>
            )}

            {activeImageUrl && imgError && (
              <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center gap-2 text-xs text-slate-400">
                <ImageIcon className="w-4 h-4" />
                <span>{parsed.promptText}</span>
              </div>
            )}

            {audioNotice && (
              <div className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{audioNotice}</span>
              </div>
            )}
          </div>

          {/* Typing Form (when attempting or retrying) */}
          {showForm && (
            <form onSubmit={handleSubmitDictation} className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label className="font-bold text-slate-300">
                    {t('dict_input_label', 'اكتب الإملاء هنا بالكيبورد (العربية):')}
                  </label>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {strictness === 'strict'
                      ? t('dict_mode_strict', 'دقيق بالحروف')
                      : t('dict_mode_flex', 'مرن')}
                  </span>
                </div>
                <textarea
                  dir="rtl"
                  rows={2}
                  value={typedText}
                  onChange={(e) => {
                    setTypedText(e.target.value);
                    if (inputError) setInputError(null);
                  }}
                  disabled={isSubmitting}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={t('dict_input_placeholder', 'اكتب الكلمة أو الجملة كما سمعتها...')}
                  className="w-full px-4 py-3.5 rounded-2xl bg-slate-950 border-2 border-slate-700 focus:border-sky-400 text-white text-lg sm:text-xl font-bold outline-none resize-none transition placeholder:text-slate-600 placeholder:text-sm"
                />
              </div>

              {inputError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-2">
                  <XCircle className="w-4 h-4 shrink-0" />
                  <span>{inputError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || !typedText.trim()}
                className="w-full py-3.5 px-5 rounded-2xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg shadow-sky-500/20 cursor-pointer transition active:scale-[0.99]"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>{t('dict_submit_btn', 'تصحيح وإرسال الإملاء')}</span>
              </button>
            </form>
          )}

          {/* Result Block (spoke-2 style letter comparison) */}
          {hasSavedResult && !isRetrying && (
            <div className="space-y-3">
              {!activeExercise.showResultsToStudents ? (
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-center space-y-1.5">
                  <div className="flex items-center justify-center gap-2 text-emerald-300 font-black text-sm">
                    <CheckCircle2 className="w-5 h-5" />
                    <span>{t('dict_submitted_hidden', 'تم إرسال إجابتك الإملائية للمعلم بنجاح ✅')}</span>
                  </div>
                  <p className="text-xs text-slate-400">
                    {t(
                      'pron_hidden_note',
                      'ملاحظة: عرض الدرجة والكلمة للطالب مخفي حالياً من خيارات المعلم.'
                    )}
                  </p>
                </div>
              ) : (
                effectiveEval && (
                  <div className="p-4 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-4">
                    {/* Score + Grade Row */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
                      <div className="flex items-center gap-2.5">
                        {effectiveEval.score >= 80 ? (
                          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 flex items-center justify-center shrink-0">
                            <CheckCircle2 className="w-5 h-5" />
                          </div>
                        ) : (
                          <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-400 flex items-center justify-center shrink-0">
                            <XCircle className="w-5 h-5" />
                          </div>
                        )}
                        <div>
                          <div className="text-xs text-slate-400 font-bold">
                            {t('dict_result_heading', 'نتيجة التصحيح الإملائي')}
                          </div>
                          <div className="text-sm sm:text-base font-black text-white">
                            {activeGradeText}
                          </div>
                        </div>
                      </div>

                      <div
                        className={`px-4 py-1.5 rounded-xl font-mono text-lg font-black tabular-nums border ${
                          effectiveEval.score >= 80
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                            : effectiveEval.score >= 50
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                            : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                        }`}
                      >
                        {effectiveEval.score}%
                      </div>
                    </div>

                    {/* Spoke-2 Style Letter-by-Letter Visual Comparison */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 font-bold">
                        <span>{t('dict_letter_diff_title', 'مقارنة الحروف (أسلوب spoke-2):')}</span>
                        <span className="tabular-nums">
                          {t('dict_correct_letters', 'صحيح')}: {effectiveEval.correctCount} ·{' '}
                          {t('dict_wrong_letters', 'اختلاف')}: {effectiveEval.wrongCount}
                        </span>
                      </div>

                      <div
                        dir="rtl"
                        className="flex flex-wrap items-center gap-1.5 p-3 rounded-xl bg-slate-900 border border-slate-800"
                      >
                        {effectiveEval.diffTokens.map((tok, idx) => {
                          if (tok.status === 'correct') {
                            return (
                              <span
                                key={idx}
                                className="inline-flex flex-col items-center justify-center min-w-[2.1rem] px-1.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300"
                              >
                                <span className="text-base sm:text-lg font-black leading-none">
                                  {tok.actualChar === ' ' ? '␣' : tok.actualChar}
                                </span>
                                <span className="text-[10px] font-bold mt-0.5 leading-none">✓</span>
                              </span>
                            );
                          }
                          if (tok.status === 'wrong') {
                            return (
                              <span
                                key={idx}
                                className="inline-flex flex-col items-center justify-center min-w-[2.1rem] px-1.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/45 text-rose-300"
                                title={`المكتوب: ${tok.actualChar} | الصحيح: ${tok.expectedChar}`}
                              >
                                <span className="text-base sm:text-lg font-black leading-none line-through">
                                  {tok.actualChar === ' ' ? '␣' : tok.actualChar}
                                </span>
                                <span className="text-[11px] font-black text-emerald-300 mt-0.5 leading-none">
                                  {tok.expectedChar === ' ' ? '␣' : tok.expectedChar} ✗
                                </span>
                              </span>
                            );
                          }
                          if (tok.status === 'missing') {
                            return (
                              <span
                                key={idx}
                                className="inline-flex flex-col items-center justify-center min-w-[2.1rem] px-1.5 py-1 rounded-lg bg-amber-500/15 border border-dashed border-amber-400/60 text-amber-300"
                                title={`حرف ناقص: ${tok.expectedChar}`}
                              >
                                <span className="text-base sm:text-lg font-black leading-none">
                                  {tok.expectedChar === ' ' ? '␣' : tok.expectedChar}
                                </span>
                                <span className="text-[10px] font-bold mt-0.5 leading-none">
                                  {t('dict_missing_tag', 'ناقص')}
                                </span>
                              </span>
                            );
                          }
                          return (
                            <span
                              key={idx}
                              className="inline-flex flex-col items-center justify-center min-w-[2.1rem] px-1.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/45 text-rose-300"
                              title={`حرف زائد: ${tok.actualChar}`}
                            >
                              <span className="text-base sm:text-lg font-black leading-none line-through">
                                {tok.actualChar === ' ' ? '␣' : tok.actualChar}
                              </span>
                              <span className="text-[10px] font-bold mt-0.5 leading-none">
                                {t('dict_extra_tag', 'زائد')}
                              </span>
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    {/* Side-by-side Target vs Student Written Text */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
                        <div className="text-slate-400 font-bold">
                          {t('dict_your_answer_label', 'ما كتبته:')}
                        </div>
                        <div dir="rtl" className="text-base font-black text-white break-words">
                          {effectiveEval.studentText || '—'}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-slate-900 border border-emerald-500/30 space-y-1">
                        <div className="text-emerald-300 font-bold">
                          {t('dict_correct_answer_label', 'الإجابة الصحيحة:')}
                        </div>
                        <div dir="rtl" className="text-base font-black text-emerald-300 break-words">
                          {effectiveEval.expectedText}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs text-slate-300 leading-relaxed">
                      {language === 'ar'
                        ? effectiveEval.feedback
                        : effectiveEval.feedbackLocalized}
                    </div>

                    {syncWarning && (
                      <div className="text-[11px] text-amber-300 font-bold">{syncWarning}</div>
                    )}

                    {(spokeSyncedLocal || existingSubmission?.spokeSynced) && (
                      <div className="text-[11px] text-sky-300 font-bold">
                        {t('pron_synced_badge', '✓ تمت المزامنة مع spoke-2')}
                      </div>
                    )}
                  </div>
                )
              )}

              {canRetry && (
                <button
                  type="button"
                  onClick={handleRetryClick}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    {t('dict_retry_btn', 'إعادة المحاولة لتحسين الدرجة')} (
                    <span className="tabular-nums">{retriesRemaining}</span>)
                  </span>
                </button>
              )}
            </div>
          )}
        </div>
      </motion.div>

      {/* Optional Image Lightbox */}
      {previewImgUrl && (
        <div
          onClick={() => setPreviewImgUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-xl w-full bg-slate-900 border border-slate-700 rounded-2xl p-3 space-y-2"
          >
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setPreviewImgUrl(null)}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-600 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewImgUrl}
              alt={parsed.promptText}
              referrerPolicy="no-referrer"
              className="w-full max-h-[75vh] object-contain rounded-xl bg-white"
            />
          </div>
        </div>
      )}
    </>
  );
}
