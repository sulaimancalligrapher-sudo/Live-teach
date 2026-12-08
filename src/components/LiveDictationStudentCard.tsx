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
  Delete,
  RotateCcw,
  Space,
  Layers,
} from 'lucide-react';
import {
  LiveExerciseActiveState,
  LiveExerciseSubmissionRecord,
  resolveExerciseStudentVisibility,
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
  getDeterministicShuffledPool,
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

type SelectedTileToken =
  | { kind: 'tile'; poolIdx: number; text: string }
  | { kind: 'space' };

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
        scrambledPool: exercise?.scrambledPool || '',
      }),
    [
      exercise?.questionText,
      exercise?.correctAnswer,
      exercise?.settingsString,
      exercise?.scrambledPool,
      activeExercise?.questionText,
    ]
  );

  const shuffledPool = useMemo(
    () =>
      getDeterministicShuffledPool(
        parsed.poolTokens,
        `${activeExercise.roundId}_${exercise?.id || ''}`,
        parsed.fullCorrectText
      ),
    [parsed.poolTokens, parsed.fullCorrectText, activeExercise.roundId, exercise?.id]
  );

  const [typedText, setTypedText] = useState<string>('');
  const [selectedTiles, setSelectedTiles] = useState<SelectedTileToken[]>([]);
  const [selectedBlankChoice, setSelectedBlankChoice] = useState<string>('');
  const [useKeyboardMode, setUseKeyboardMode] = useState<boolean>(false);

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
  const [dismissedClosedRound, setDismissedClosedRound] = useState<string>(() => {
    try {
      return localStorage.getItem('liveDictationDismissedClosedRoundId') || '';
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
    setSelectedTiles([]);
    setSelectedBlankChoice('');
    setUseKeyboardMode(false);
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

  // Build assembled string from selected tiles (for letter_order or word_order)
  const assembledTileString = useMemo(() => {
    if (selectedTiles.length === 0) return '';
    if (parsed.mode === 'word_order') {
      return selectedTiles
        .map((tk) => (tk.kind === 'space' ? '' : tk.text))
        .filter(Boolean)
        .join(' ')
        .trim();
    }
    // letter_order: concatenate directly; space tokens insert a space
    return selectedTiles
      .map((tk) => (tk.kind === 'space' ? ' ' : tk.text))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
  }, [selectedTiles, parsed.mode]);

  const hasTilePool = shuffledPool.length > 0 && parsed.mode !== 'typing';
  const showInteractiveTiles = hasTilePool && !useKeyboardMode;

  const effectiveAnswerInput = useMemo(() => {
    if (showInteractiveTiles) {
      if (parsed.mode === 'fill_blank') return selectedBlankChoice.trim();
      return assembledTileString.trim();
    }
    return typedText.trim();
  }, [showInteractiveTiles, parsed.mode, selectedBlankChoice, assembledTileString, typedText]);

  const usedPoolIndices = useMemo(() => {
    const s = new Set<number>();
    selectedTiles.forEach((tk) => {
      if (tk.kind === 'tile') s.add(tk.poolIdx);
    });
    return s;
  }, [selectedTiles]);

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
      scrambledPool: exercise.scrambledPool,
      strictness,
      lang: language,
    });
  }, [localEval, existingSubmission, exercise, strictness, language]);

  const activeScore =
    localEval?.score ??
    (existingSubmission ? Number(existingSubmission.percentage ?? 0) : null);
  const hasSavedResult = activeScore !== null;
  const hasAttemptedOrSaved = Boolean(localEval || existingSubmission);

  const isClosed = activeExercise?.status === 'closed';
  const visibility = useMemo(
    () => resolveExerciseStudentVisibility(activeExercise),
    [
      activeExercise?.status,
      activeExercise?.resultVisibilityMode,
      activeExercise?.resultsRevealed,
      activeExercise?.showResultsToStudents,
    ]
  );

  useEffect(() => {
    if (activeExercise?.exerciseType !== 'dictation') return;
    if ((isClosed && visibility.keepClosedResultOpen) || visibility.isRevealed) {
      if (isMinimized) setIsMinimized(false);
    }
  }, [activeExercise?.exerciseType, isClosed, visibility.keepClosedResultOpen, visibility.isRevealed]);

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

  if (activeExercise.status === 'idle') {
    return null;
  }

  if (
    isClosed &&
    (!visibility.keepClosedResultOpen || dismissedClosedRound === activeExercise.roundId)
  ) {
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

  const handleSelectPoolTile = (poolIdx: number, tokenText: string) => {
    if (isSubmitting) return;
    if (inputError) setInputError(null);
    if (parsed.mode === 'fill_blank') {
      setSelectedBlankChoice(tokenText);
      return;
    }
    if (usedPoolIndices.has(poolIdx)) return;
    setSelectedTiles((prev) => [...prev, { kind: 'tile', poolIdx, text: tokenText }]);
  };

  const handleRemovePlacedTile = (placedIdx: number) => {
    if (isSubmitting) return;
    setSelectedTiles((prev) => prev.filter((_, i) => i !== placedIdx));
  };

  const handleInsertSpace = () => {
    if (isSubmitting || parsed.mode !== 'letter_order') return;
    if (selectedTiles.length === 0) return;
    if (selectedTiles[selectedTiles.length - 1]?.kind === 'space') return;
    setSelectedTiles((prev) => [...prev, { kind: 'space' }]);
  };

  const handleBackspaceTile = () => {
    if (isSubmitting || selectedTiles.length === 0) return;
    setSelectedTiles((prev) => prev.slice(0, -1));
  };

  const handleClearTiles = () => {
    if (isSubmitting) return;
    setSelectedTiles([]);
    setSelectedBlankChoice('');
    setInputError(null);
  };

  const handleSubmitDictation = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isSubmitting) return;
    const cleanInput = effectiveAnswerInput;
    if (!cleanInput) {
      setInputError(
        showInteractiveTiles
          ? t('dict_empty_tiles_err', 'يرجى ترتيب البطاقات أو اختيار الإجابة أولاً.')
          : t('dict_empty_input_err', 'يرجى كتابة الإجابة بالحروف العربية أولاً.')
      );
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
      scrambledPool: exercise.scrambledPool,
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
          formulaString: `إملاء «${evalRes.expectedText}» — إجابة الطالب: «${evalRes.studentText}» (${evalRes.score}%)`,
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
        exerciseTitle: `إملاء: ${parsed.fullCorrectText}`,
        totalPairs: evalRes.totalUnits,
        correctCount: evalRes.correctCount,
        wrongCount: evalRes.wrongCount,
        percentage: evalRes.score,
        formulaString: `إملاء «${parsed.fullCorrectText}» — ${evalRes.grade} (${evalRes.score}%)`,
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
  const canRetry = Boolean(!isClosed && exercise.allowRetry && retriesRemaining > 0 && !isSubmitting);

  const handleRetryClick = () => {
    if (!canRetry) return;
    setRetriesUsed((n) => n + 1);
    setLocalEval(null);
    setInputError(null);
    setTypedText('');
    setSelectedTiles([]);
    setSelectedBlankChoice('');
    setIsRetrying(true);
  };

  const showForm = !isClosed && (isRetrying || !hasSavedResult);
  const activeImageUrl =
    parsed.imageUrls.length > 0 && !parsed.isAudioOnly
      ? normalizeSpokeMediaUrl(parsed.imageUrls[0], 'image')
      : '';

  const activeGradeText =
    language === 'ar'
      ? effectiveEval?.grade || existingSubmission?.grade || ''
      : effectiveEval?.gradeLocalized ||
        getLocalizedEvaluationGrade(existingSubmission?.grade || effectiveEval?.score || 0, language);

  const modeBadgeLabel =
    parsed.mode === 'letter_order'
      ? t('dict_mode_letter_order', 'ترتيب الحروف')
      : parsed.mode === 'word_order'
      ? t('dict_mode_word_order', 'ترتيب الكلمات')
      : parsed.mode === 'fill_blank'
      ? t('dict_mode_fill_blank', 'إكمال الناقص')
      : t('dict_mode_typing', 'كتابة حرة');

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
              {hasTilePool ? <Layers className="w-4.5 h-4.5" /> : <Keyboard className="w-4.5 h-4.5" />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-black text-sky-300">
                  {t('dict_badge_title', 'تمرين الإملاء الكتابي')}
                </span>
                <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-400/30 text-sky-200 text-[10px] font-bold">
                  {modeBadgeLabel}
                </span>
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {activeExercise.subjectName} · {t('dict_exercise_num', 'تمرين')}{' '}
                <span className="tabular-nums">{exercise.exerciseNumber}</span>
              </div>
            </div>
          </div>

          {isClosed ? (
            <button
              type="button"
              onClick={() => {
                setDismissedClosedRound(activeExercise.roundId);
                try {
                  localStorage.setItem('liveDictationDismissedClosedRoundId', activeExercise.roundId);
                } catch {}
              }}
              title={t('ex_close_window_btn', 'إغلاق النافذة')}
              aria-label={t('ex_close_window_btn', 'إغلاق النافذة')}
              className="p-2 rounded-xl bg-rose-600 hover:bg-rose-500 border border-rose-400/50 text-white shadow-md shadow-rose-600/25 flex items-center justify-center cursor-pointer shrink-0 transition active:scale-95"
            >
              <X className="w-4 h-4 stroke-[2.75]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsMinimized(true)}
              className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer shrink-0"
              title={t('matching_minimize_title', 'تصغير مؤقت لمتابعة البث')}
            >
              <Minimize2 className="w-4 h-4" />
            </button>
          )}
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

          {/* Interactive Attempt Zone */}
          {showForm && (
            <form onSubmit={handleSubmitDictation} className="space-y-3.5">
              {/* MODE A: Scrambled Tiles / Fill-in-Blank Selector */}
              {showInteractiveTiles ? (
                <div className="space-y-3.5">
                  {/* Fill-in-Blank Visual Slot Frame */}
                  {parsed.mode === 'fill_blank' && parsed.blankParts ? (
                    <div className="p-4 rounded-2xl bg-slate-950 border-2 border-slate-700 flex flex-col items-center gap-2">
                      <div className="text-[11px] font-bold text-slate-400">
                        {t('dict_fill_slot_hint', 'اضغط على البطاقة المناسبة لإكمال الفراغ:')}
                      </div>
                      <div
                        dir="rtl"
                        className={`flex flex-wrap items-center justify-center ${
                          parsed.blankParts.isWordJoined ? 'gap-1' : 'gap-2.5'
                        } text-2xl sm:text-3xl font-black text-white py-2`}
                      >
                        {parsed.blankParts.before && (
                          <span className="text-slate-200">{parsed.blankParts.before}</span>
                        )}

                        <button
                          type="button"
                          onClick={() => setSelectedBlankChoice('')}
                          title={selectedBlankChoice ? t('dict_clear_btn', 'مسح') : undefined}
                          className={`min-w-[4.2rem] px-3 py-1.5 rounded-xl border-2 text-center transition cursor-pointer ${
                            selectedBlankChoice
                              ? 'bg-sky-500/20 border-sky-400 text-sky-300 hover:bg-rose-500/15 hover:border-rose-400'
                              : 'bg-slate-900 border-dashed border-amber-400/70 text-amber-300/70'
                          }`}
                        >
                          {selectedBlankChoice || '.....'}
                        </button>

                        {parsed.blankParts.after && (
                          <span className="text-slate-200">{parsed.blankParts.after}</span>
                        )}
                      </div>
                    </div>
                  ) : (
                    /* Letter Ordering / Word Ordering Answer Construction Box */
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-300">
                          {parsed.mode === 'word_order'
                            ? t('dict_arranged_words_label', 'ترتيب الجملة:')
                            : t('dict_arranged_letters_label', 'الكلمة / الجملة المرتبة:')}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {parsed.mode === 'letter_order' && parsed.fullCorrectText.includes(' ') && (
                            <button
                              type="button"
                              onClick={handleInsertSpace}
                              disabled={isSubmitting || selectedTiles.length === 0}
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Space className="w-3.5 h-3.5" />
                              <span>{t('dict_space_btn', 'مسافة')}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleBackspaceTile}
                            disabled={isSubmitting || selectedTiles.length === 0}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Delete className="w-3.5 h-3.5" />
                            <span>{t('dict_undo_btn', 'تراجع')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleClearTiles}
                            disabled={isSubmitting || selectedTiles.length === 0}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-900/40 disabled:opacity-40 text-rose-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{t('dict_clear_btn', 'مسح')}</span>
                          </button>
                        </div>
                      </div>

                      <div
                        dir="rtl"
                        className="min-h-[4.25rem] p-3 rounded-2xl bg-slate-950 border-2 border-slate-700 flex flex-wrap items-center gap-2"
                      >
                        {selectedTiles.length === 0 ? (
                          <span className="text-xs sm:text-sm text-slate-500 font-bold">
                            {parsed.mode === 'word_order'
                              ? t('dict_tap_words_hint', 'اضغط على الكلمات في الأسفل لترتيب الجملة هنا...')
                              : t('dict_tap_letters_hint', 'اضغط على الحروف في الأسفل لترتيب الإجابة هنا...')}
                          </span>
                        ) : (
                          selectedTiles.map((tk, pIdx) =>
                            tk.kind === 'space' ? (
                              <button
                                key={`sp_${pIdx}`}
                                type="button"
                                onClick={() => handleRemovePlacedTile(pIdx)}
                                className="px-2.5 py-1.5 rounded-xl bg-slate-800 border border-slate-600 text-slate-400 text-xs font-bold cursor-pointer hover:border-rose-400 hover:text-rose-300"
                                title={t('dict_remove_tile_hint', 'اضغط للإزالة')}
                              >
                                ␣
                              </button>
                            ) : (
                              <button
                                key={`pl_${tk.poolIdx}_${pIdx}`}
                                type="button"
                                onClick={() => handleRemovePlacedTile(pIdx)}
                                className={`px-3.5 py-2 rounded-xl bg-sky-500/20 hover:bg-rose-500/20 border-2 border-sky-400/70 hover:border-rose-400 text-white font-black cursor-pointer transition ${
                                  parsed.mode === 'word_order' ? 'text-sm sm:text-base' : 'text-lg sm:text-xl min-w-[2.6rem]'
                                }`}
                                title={t('dict_remove_tile_hint', 'اضغط للإزالة')}
                              >
                                {tk.text}
                              </button>
                            )
                          )
                        )}
                      </div>

                      {assembledTileString && (
                        <div
                          dir="rtl"
                          className="px-3 py-1.5 rounded-xl bg-slate-950/60 border border-slate-800 text-sm sm:text-base font-black text-sky-300 flex items-center gap-2"
                        >
                          <span className="text-[11px] text-slate-400 font-bold">
                            {t('dict_preview_assembled', 'النص المتكوّن:')}
                          </span>
                          <span>{assembledTileString}</span>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Available Scrambled Pool Tray */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-400">
                      {parsed.mode === 'word_order'
                        ? t('dict_pool_words_label', 'الكلمات المتاحة:')
                        : parsed.mode === 'fill_blank'
                        ? t('dict_pool_choices_label', 'الاختيارات المتاحة:')
                        : t('dict_pool_letters_label', 'الحروف المتاحة:')}
                    </div>
                    <div
                      dir="rtl"
                      className="p-3 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-wrap items-center justify-center gap-2"
                    >
                      {shuffledPool.map((tok, idx) => {
                        const isUsed =
                          parsed.mode === 'fill_blank'
                            ? selectedBlankChoice === tok
                            : usedPoolIndices.has(idx);
                        return (
                          <button
                            key={`pool_${idx}`}
                            type="button"
                            disabled={isSubmitting || (parsed.mode !== 'fill_blank' && isUsed)}
                            onClick={() => handleSelectPoolTile(idx, tok)}
                            className={`px-3.5 py-2 rounded-xl font-black border-2 transition cursor-pointer ${
                              parsed.mode === 'word_order'
                                ? 'text-sm sm:text-base'
                                : 'text-lg sm:text-xl min-w-[2.75rem]'
                            } ${
                              isUsed
                                ? parsed.mode === 'fill_blank'
                                  ? 'bg-sky-500 text-slate-950 border-sky-300 shadow-lg'
                                  : 'bg-slate-900 text-slate-600 border-slate-800 opacity-40 cursor-not-allowed'
                                : 'bg-slate-800 hover:bg-sky-500/20 text-white border-slate-600 hover:border-sky-400 active:scale-95 shadow'
                            }`}
                          >
                            {tok}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                /* MODE B: Direct Arabic Keyboard Input */
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label className="font-bold text-slate-300">
                      {parsed.mode === 'fill_blank'
                        ? t('dict_fill_keyboard_label', 'اكتب الجزء الناقص أو الكلمة الكاملة:')
                        : t('dict_input_label', 'اكتب الإملاء هنا بالكيبورد (العربية):')}
                    </label>
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      {strictness === 'strict'
                        ? t('dict_mode_strict', 'دقيق بالحروف')
                        : t('dict_mode_flex', 'مرن')}
                    </span>
                  </div>
                  {parsed.mode === 'fill_blank' && parsed.blankTemplateDisplay && (
                    <div
                      dir="rtl"
                      className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-amber-300 font-bold text-base sm:text-lg text-center"
                    >
                      {parsed.blankTemplateDisplay}
                    </div>
                  )}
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
              )}

              {/* Toggle between Tiles & Keyboard when pool is available */}
              {hasTilePool && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setUseKeyboardMode((v) => !v);
                      setInputError(null);
                    }}
                    className="text-[11px] font-bold text-sky-300 hover:text-sky-200 flex items-center gap-1.5 cursor-pointer"
                  >
                    {useKeyboardMode ? (
                      <>
                        <Layers className="w-3.5 h-3.5" />
                        <span>{t('dict_switch_to_tiles', 'العودة إلى بطاقات الترتيب')}</span>
                      </>
                    ) : (
                      <>
                        <Keyboard className="w-3.5 h-3.5" />
                        <span>{t('dict_switch_to_keyboard', 'أو الكتابة بلوحة المفاتيح')}</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {inputError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center gap-2">
                  <XCircle className="w-4 h-4 shrink-0" />
                  <span>{inputError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || !effectiveAnswerInput}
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

          {/* Result Block (4-Mode Visibility + spoke-2 style comparison + Close Window) */}
          {(isClosed || (hasSavedResult && !isRetrying)) && (
            <div className="space-y-3">
              {isClosed && !hasSavedResult && (
                <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 text-xs font-bold flex items-center justify-between gap-2">
                  <span>{t('matching_closed_by_teacher', 'أغلق المعلم وقت هذا التمرين الآن.')}</span>
                  {visibility.canShowScore && (
                    <span className="px-2.5 py-0.5 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 font-mono font-black tabular-nums">
                      0%
                    </span>
                  )}
                </div>
              )}

              {!visibility.canShowScore ? (
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-center space-y-1.5">
                  <div className="flex items-center justify-center gap-2 text-emerald-300 font-black text-sm">
                    <CheckCircle2 className="w-5 h-5" />
                    <span>{t('dict_submitted_hidden', 'تم إرسال إجابتك الإملائية للمعلم بنجاح ✅')}</span>
                  </div>
                  <p className="text-xs text-slate-400">
                    {visibility.mode === 'hidden_until_reveal'
                      ? t(
                          'ex_hidden_until_reveal_note',
                          'النتيجة مخفية مؤقتاً وستظهر تلقائياً عند إغلاق التمرين أو كشفها من المعلم.'
                        )
                      : t(
                          'pron_hidden_note',
                          'ملاحظة: عرض الدرجة والكلمة للطالب مخفي حالياً من خيارات المعلم.'
                        )}
                  </p>
                </div>
              ) : !visibility.canShowDetails ? (
                <div className="p-4 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-emerald-300 font-black text-sm">
                      <CheckCircle2 className="w-5 h-5 shrink-0" />
                      <span>{t('dict_submitted_score_only', 'تم إرسال إجابتك — درجتك المبدئية:')}</span>
                    </div>
                    <span
                      className={`px-4 py-1.5 rounded-xl font-mono text-lg font-black tabular-nums border ${
                        Number(activeScore ?? 0) >= 80
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                          : Number(activeScore ?? 0) >= 50
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                      }`}
                    >
                      {activeScore ?? 0}%
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 font-bold">
                    {t(
                      'ex_score_only_note',
                      'سيتم كشف التقييم الكامل والتصحيح تلقائياً عند إغلاق التمرين أو من المعلم.'
                    )}
                  </div>
                </div>
              ) : (
                effectiveEval ? (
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

                    {/* Word-by-word comparison when word_order */}
                    {effectiveEval.wordDiffTokens && effectiveEval.wordDiffTokens.length > 0 ? (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 font-bold">
                          <span>{t('dict_word_diff_title', 'مقارنة ترتيب الكلمات:')}</span>
                          <span className="tabular-nums">
                            {t('dict_correct_letters', 'صحيح')}: {effectiveEval.correctCount} ·{' '}
                            {t('dict_wrong_letters', 'اختلاف')}: {effectiveEval.wrongCount}
                          </span>
                        </div>
                        <div
                          dir="rtl"
                          className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-slate-900 border border-slate-800"
                        >
                          {effectiveEval.wordDiffTokens.map((wt, idx) => (
                            <span
                              key={idx}
                              className={`inline-flex flex-col items-center px-3 py-1.5 rounded-xl border text-sm font-black ${
                                wt.status === 'correct'
                                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                                  : wt.status === 'missing'
                                  ? 'bg-amber-500/15 border-dashed border-amber-400/60 text-amber-300'
                                  : 'bg-rose-500/15 border-rose-500/45 text-rose-300'
                              }`}
                            >
                              {wt.status === 'correct' ? (
                                <>
                                  <span>{wt.actualWord}</span>
                                  <span className="text-[10px]">✓</span>
                                </>
                              ) : wt.status === 'wrong' ? (
                                <>
                                  <span className="line-through">{wt.actualWord}</span>
                                  <span className="text-[11px] text-emerald-300">{wt.expectedWord} ✗</span>
                                </>
                              ) : wt.status === 'missing' ? (
                                <>
                                  <span>{wt.expectedWord}</span>
                                  <span className="text-[10px]">{t('dict_missing_tag', 'ناقص')}</span>
                                </>
                              ) : (
                                <>
                                  <span className="line-through">{wt.actualWord}</span>
                                  <span className="text-[10px]">{t('dict_extra_tag', 'زائد')}</span>
                                </>
                              )}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      /* Spoke-2 Style Letter-by-Letter Visual Comparison */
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
                                  title={`${t('dict_typed_char_prefix', 'المكتوب:')} ${tok.actualChar} | ${t('dict_expected_char_prefix', 'الصحيح:')} ${tok.expectedChar}`}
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
                                  title={`${t('dict_missing_char_prefix', 'حرف ناقص:')} ${tok.expectedChar}`}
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
                                title={`${t('dict_extra_char_prefix', 'حرف زائد:')} ${tok.actualChar}`}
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
                    )}

                    {/* Side-by-side Target vs Student Answer */}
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
                ) : (
                  isClosed && (
                    <div className="p-4 rounded-2xl bg-slate-950/90 border border-slate-800 space-y-2 text-xs">
                      <div className="text-emerald-300 font-bold">
                        {t('dict_correct_answer_label', 'الإجابة الصحيحة:')}
                      </div>
                      <div dir="rtl" className="text-base font-black text-emerald-300 break-words">
                        {parsed.fullCorrectText}
                      </div>
                    </div>
                  )
                )
              )}

              <div className="flex flex-wrap items-center gap-2">
                {canRetry && (
                  <button
                    type="button"
                    onClick={handleRetryClick}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {t('dict_retry_btn', 'إعادة المحاولة لتحسين الدرجة')} (
                      <span className="tabular-nums">{retriesRemaining}</span>)
                    </span>
                  </button>
                )}

                {isClosed && (
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedClosedRound(activeExercise.roundId);
                      try {
                        localStorage.setItem('liveDictationDismissedClosedRoundId', activeExercise.roundId);
                      } catch {}
                    }}
                    title={t('ex_close_window_btn', 'إغلاق النافذة')}
                    aria-label={t('ex_close_window_btn', 'إغلاق النافذة')}
                    className="ms-auto p-2 rounded-xl bg-rose-600 hover:bg-rose-500 border border-rose-400/50 text-white shadow-md shadow-rose-600/25 flex items-center justify-center cursor-pointer shrink-0 transition active:scale-95"
                  >
                    <X className="w-4 h-4 stroke-[2.75]" />
                  </button>
                )}
              </div>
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
