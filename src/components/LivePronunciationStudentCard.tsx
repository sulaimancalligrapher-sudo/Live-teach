import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Mic,
  Square,
  Volume2,
  Pause,
  Loader2,
  Award,
  Sparkles,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Minimize2,
  Maximize2,
  X,
  Clock,
  Info,
} from 'lucide-react';
import {
  LiveExerciseActiveState,
  LiveExerciseSubmissionRecord,
  resolveExerciseStudentVisibility,
} from '../types';
import { getAlternativeSpokeAudioUrls } from '../lib/matchingExerciseUtils';
import { decodeWebmOrOggToAudioBuffer } from '../lib/webmOpusDecoder';
import {
  evaluateArabicPronunciationDeterministic,
  formatPronunciationDifficultyLabel,
  getLocalizedEvaluationGrade,
  PronunciationEvaluationResult,
} from '../lib/pronunciationUtils';
import {
  evaluatePronunciationAudioApi,
  submitSpokePronunciationAnswerApi,
} from '../api';
import { submitLiveExerciseStudentResult } from '../lib/firebaseLiveService';
import { useLanguage } from '../translations';

interface LivePronunciationStudentCardProps {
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

function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {}
  }
  return '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded audio'));
    reader.readAsDataURL(blob);
  });
}

export default function LivePronunciationStudentCard({
  activeExercise,
  spokeWebhookUrl,
  studentName,
  sheetNumber,
  existingSubmission,
}: LivePronunciationStudentCardProps) {
  const { language, t } = useLanguage();
  const isRtl = language === 'ar';
  const uiDir = isRtl ? 'rtl' : 'ltr';

  const [isPlayingRefAudio, setIsPlayingRefAudio] = useState(false);
  const [isLoadingRefAudio, setIsLoadingRefAudio] = useState(false);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [countdownSec, setCountdownSec] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [retriesUsed, setRetriesUsed] = useState(0);
  const [localEval, setLocalEval] = useState<PronunciationEvaluationResult | null>(null);
  const [localRecordedUrl, setLocalRecordedUrl] = useState<string | null>(null);
  const [spokeSyncedLocal, setSpokeSyncedLocal] = useState(false);

  const [isMinimized, setIsMinimized] = useState(false);
  const [dismissedExitedRound, setDismissedExitedRound] = useState<string>(() => {
    try {
      return localStorage.getItem('livePronunciationDismissedExitRoundId') || '';
    } catch {
      return '';
    }
  });
  const [dismissedClosedRound, setDismissedClosedRound] = useState<string>(() => {
    try {
      return localStorage.getItem('livePronunciationDismissedClosedRoundId') || '';
    } catch {
      return '';
    }
  });

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioPlayTokenRef = useRef(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const speechRecRef = useRef<any>(null);
  const liveTranscriptRef = useRef('');
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recStartMsRef = useRef<number>(0);
  const autoClosedRoundsRef = useRef<Set<string>>(new Set());

  const item = activeExercise.pronunciationItem;
  const maxDuration = Math.max(2, Number(item?.recordingDuration || 5));

  const stopAnyRefAudio = () => {
    audioPlayTokenRef.current += 1;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      } catch {}
      audioRef.current = null;
    }
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.stop();
        activeSourceRef.current.disconnect();
      } catch {}
      activeSourceRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    setIsPlayingRefAudio(false);
    setIsLoadingRefAudio(false);
  };

  const cleanupRecordingTracks = () => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.onresult = null;
        speechRecRef.current.onerror = null;
        speechRecRef.current.stop();
      } catch {}
      speechRecRef.current = null;
    }
    if (mediaStreamRef.current) {
      try {
        mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      } catch {}
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };

  // Reset state whenever a new pronunciation round starts
  useEffect(() => {
    stopAnyRefAudio();
    cleanupRecordingTracks();
    setAudioNotice(null);
    setIsRecording(false);
    setCountdownSec(0);
    setLiveTranscript('');
    liveTranscriptRef.current = '';
    setIsEvaluating(false);
    setEvalError(null);
    setSyncWarning(null);
    setRetriesUsed(0);
    setLocalEval(null);
    if (localRecordedUrl) {
      URL.revokeObjectURL(localRecordedUrl);
      setLocalRecordedUrl(null);
    }
    setSpokeSyncedLocal(false);
    setIsMinimized(false);
  }, [activeExercise.roundId]);

  useEffect(() => {
    return () => {
      stopAnyRefAudio();
      cleanupRecordingTracks();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

  // Auto-submit 0% if teacher closes round before student records anything
  const hasAttemptedOrSaved = Boolean(localEval || existingSubmission);
  useEffect(() => {
    if (!activeExercise || activeExercise.exerciseType !== 'pronunciation') return;
    if (activeExercise.status !== 'closed' && activeExercise.status !== 'exited') return;

    stopAnyRefAudio();
    if (isRecording) {
      try {
        mediaRecorderRef.current?.stop();
      } catch {}
    }

    if (
      activeExercise.status === 'closed' &&
      activeExercise.roundId &&
      !hasAttemptedOrSaved &&
      !isEvaluating &&
      !autoClosedRoundsRef.current.has(activeExercise.roundId) &&
      studentName.trim()
    ) {
      autoClosedRoundsRef.current.add(activeExercise.roundId);
      const targetWord = item?.word || activeExercise.questionText || '';
      const reqReps = Math.max(1, Number(item?.repeatCount || 1));
      submitLiveExerciseStudentResult({
        roundId: activeExercise.roundId,
        exerciseType: 'pronunciation',
        studentName,
        sheetNumber,
        programId: activeExercise.programId,
        programName: activeExercise.programName,
        classroomId: activeExercise.classroomId,
        classroomName: activeExercise.classroomName,
        subjectName: activeExercise.subjectName,
        exerciseNumber: activeExercise.exerciseNumber || 1,
        exerciseTitle: `نطق: ${targetWord}`,
        totalPairs: reqReps,
        correctCount: 0,
        wrongCount: reqReps,
        percentage: 0,
        formulaString: `نطق «${targetWord}» (0%) — لم يُجب قبل الإغلاق`,
        targetWord,
        detectedWord: '',
        grade: 'لم يُجب',
        feedback: 'لم يُجب قبل الإغلاق',
        repetitionsDetected: 0,
        requiredRepetitions: reqReps,
        engineUsed: 'timeout',
        spokeSynced: false,
      }).catch(() => {});
    }
  }, [activeExercise?.status, activeExercise?.roundId, activeExercise?.exerciseType, hasAttemptedOrSaved, isEvaluating]);

  // Dismiss exited notice after 10s
  useEffect(() => {
    if (!activeExercise || activeExercise.exerciseType !== 'pronunciation' || activeExercise.status !== 'exited' || !activeExercise.roundId) return;
    const exitedAt = activeExercise.exitedAt || 0;
    const isFresh = exitedAt > 0 && Date.now() - exitedAt <= 60_000;
    if (!isFresh) {
      setDismissedExitedRound(activeExercise.roundId);
      try {
        localStorage.setItem('livePronunciationDismissedExitRoundId', activeExercise.roundId);
      } catch {}
      return;
    }
    const timer = setTimeout(() => {
      setDismissedExitedRound(activeExercise.roundId);
      try {
        localStorage.setItem('livePronunciationDismissedExitRoundId', activeExercise.roundId);
      } catch {}
    }, 10_000);
    return () => clearTimeout(timer);
  }, [activeExercise?.status, activeExercise?.roundId, activeExercise?.exitedAt, activeExercise?.exerciseType]);

  const isClosed = activeExercise?.status === 'closed';
  const visibility = React.useMemo(
    () => resolveExerciseStudentVisibility(activeExercise),
    [
      activeExercise?.status,
      activeExercise?.resultVisibilityMode,
      activeExercise?.resultsRevealed,
      activeExercise?.showResultsToStudents,
    ]
  );

  useEffect(() => {
    if (activeExercise?.exerciseType !== 'pronunciation') return;
    if ((isClosed && visibility.keepClosedResultOpen) || visibility.isRevealed) {
      if (isMinimized) setIsMinimized(false);
    }
  }, [activeExercise?.exerciseType, isClosed, visibility.keepClosedResultOpen, visibility.isRevealed]);

  if (!activeExercise || activeExercise.exerciseType !== 'pronunciation') {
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
    const isFreshExit = Boolean(activeExercise.exitedAt && Date.now() - activeExercise.exitedAt <= 60_000);
    if (!isFreshExit || dismissedExitedRound === activeExercise.roundId) return null;
    return (
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-4 p-4 rounded-3xl bg-slate-900 border border-violet-500/40 shadow-xl flex items-center justify-between gap-3 text-start"
        dir={uiDir}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-violet-500/15 text-violet-400 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-black text-white">
              {t('pron_thank_title', 'شكراً لمشاركتكم في تمرين النطق!')}
            </div>
            <div className="text-xs text-slate-400">
              {t('matching_thank_desc', 'تم إغلاق التمرين وحفظ النتائج. يمكنك متابعة البث المباشر الآن.')}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setDismissedExitedRound(activeExercise.roundId);
            try {
              localStorage.setItem('livePronunciationDismissedExitRoundId', activeExercise.roundId);
            } catch {}
          }}
          className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </motion.div>
    );
  }

  if (!item) return null;

  const unlockAudioEngine = (): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new Ctx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    } catch {
      return null;
    }
  };

  const tryPlayHtmlAudio = (src: string, token: number): Promise<boolean> => {
    return new Promise((resolve) => {
      if (audioPlayTokenRef.current !== token) {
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
          resolve(false);
        }
      }, 9000);

      audio.onplaying = () => {
        if (audioPlayTokenRef.current !== token) {
          audio.pause();
          return;
        }
        setIsLoadingRefAudio(false);
        setIsPlayingRefAudio(true);
      };
      audio.onended = () => {
        if (audioPlayTokenRef.current === token) {
          setIsPlayingRefAudio(false);
        }
      };
      audio.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(false);
        }
      };
      audio
        .play()
        .then(() => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            setIsLoadingRefAudio(false);
            setIsPlayingRefAudio(true);
            resolve(true);
          }
        })
        .catch(() => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(false);
          }
        });
    });
  };

  const tryPlayViaWebAudio = async (
    src: string,
    ctx: AudioContext | null,
    token: number
  ): Promise<boolean> => {
    if (!ctx || audioPlayTokenRef.current !== token) return false;
    try {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const res = await fetch(src, { mode: 'cors' });
      if (!res.ok || audioPlayTokenRef.current !== token) return false;
      const arrBuf = await res.arrayBuffer();
      if (!arrBuf || arrBuf.byteLength < 64 || audioPlayTokenRef.current !== token) return false;

      let decoded: AudioBuffer | null = null;
      try {
        decoded = await ctx.decodeAudioData(arrBuf.slice(0));
      } catch {
        decoded = await decodeWebmOrOggToAudioBuffer(arrBuf, ctx).catch(() => null);
      }
      if (!decoded || audioPlayTokenRef.current !== token) return false;

      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.connect(ctx.destination);
      source.onended = () => {
        if (audioPlayTokenRef.current === token) {
          setIsPlayingRefAudio(false);
        }
        activeSourceRef.current = null;
      };
      activeSourceRef.current = source;
      source.start(0);
      setIsLoadingRefAudio(false);
      setIsPlayingRefAudio(true);
      return true;
    } catch {
      return false;
    }
  };

  const handlePlayReferenceAudio = async () => {
    if (isPlayingRefAudio || isLoadingRefAudio) {
      stopAnyRefAudio();
      return;
    }
    stopAnyRefAudio();
    setAudioNotice(null);

    const ctx = unlockAudioEngine();
    const token = audioPlayTokenRef.current;
    const preferWav = isSafariOrWebmUnsupported();
    const candidates = item.audioUrl ? getAlternativeSpokeAudioUrls(item.audioUrl, preferWav) : [];

    setIsLoadingRefAudio(true);

    for (const url of candidates) {
      if (audioPlayTokenRef.current !== token) return;
      if (await tryPlayHtmlAudio(url, token)) return;
    }

    for (const url of candidates) {
      if (audioPlayTokenRef.current !== token) return;
      if (await tryPlayViaWebAudio(url, ctx, token)) return;
    }

    // Fallback to server TTS API (/api/tts) then browser SpeechSynthesis
    const spokenPrompt = item.autoReadText || item.word;
    if (spokenPrompt && audioPlayTokenRef.current === token) {
      try {
        const ttsRes = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: spokenPrompt, lang: 'ar' }),
        });
        const ttsJson: any = await ttsRes.json().catch(() => null);
        if (ttsJson?.success && ttsJson?.audioDataUrl && audioPlayTokenRef.current === token) {
          if (await tryPlayHtmlAudio(ttsJson.audioDataUrl, token)) return;
        }
      } catch {}
    }

    if (audioPlayTokenRef.current !== token) return;
    setIsLoadingRefAudio(false);

    if (spokenPrompt && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(spokenPrompt);
        utter.lang = 'ar-SA';
        utter.rate = 0.85;
        utter.onstart = () => setIsPlayingRefAudio(true);
        utter.onend = () => setIsPlayingRefAudio(false);
        utter.onerror = () => setIsPlayingRefAudio(false);
        window.speechSynthesis.speak(utter);
        return;
      } catch {}
    }

    setAudioNotice('تعذر تشغيل الصوت المرجعي على هذا المتصفح.');
  };

  const evaluateAndPersistAudio = async (
    audioBlob: Blob | null,
    capturedSpeechText: string,
    durationMs = 0
  ) => {
    // Guard against silent/aborted ultra-short clicks so we don't waste Gemini API quota
    if (
      !capturedSpeechText.trim() &&
      ((durationMs > 0 && durationMs < 450) || !audioBlob || audioBlob.size < 950)
    ) {
      setEvalError(
        language === 'th'
          ? 'ไม่พบเสียงพูดหรือสั้นเกินไป กรุณากดบันทึกแล้วพูดให้ชัดเจน'
          : language === 'en'
          ? 'No speech detected or recording was too short. Please tap and speak clearly.'
          : 'التسجيل قصير جداً أو لم يُلتقط صوت واضح — اضغط وتحدّث بوضوح ثم أوقف التسجيل.'
      );
      return;
    }

    setIsEvaluating(true);
    setEvalError(null);
    setSyncWarning(null);
    try {
      let audioBase64 = '';
      let audioMimeType = audioBlob?.type || 'audio/webm';
      if (audioBlob && audioBlob.size > 128) {
        audioBase64 = await blobToBase64(audioBlob);
      }

      let finalResult: PronunciationEvaluationResult | null = null;

      // 1. Primary: Server-side Gemini Audio Evaluator (/api/evaluate-pronunciation)
      const aiRes = await evaluatePronunciationAudioApi({
        targetWord: item.word,
        category: item.category,
        makhrajTip: item.makhrajTip,
        repeatCount: item.repeatCount,
        difficultyLevel: item.difficultyLevel,
        spokenText: capturedSpeechText,
        audioBase64,
        audioMimeType,
        lang: language,
      });

      if (aiRes.success && aiRes.evaluation) {
        finalResult = {
          score: aiRes.evaluation.score,
          grade: aiRes.evaluation.grade,
          gradeLocalized:
            aiRes.evaluation.gradeLocalized ||
            getLocalizedEvaluationGrade(aiRes.evaluation.grade, language),
          isMatch: aiRes.evaluation.isMatch,
          repetitionsDetected: aiRes.evaluation.repetitionsDetected,
          requiredRepetitions: aiRes.evaluation.requiredRepetitions,
          feedback: aiRes.evaluation.feedback,
          feedbackLocalized:
            aiRes.evaluation.feedbackLocalized || aiRes.evaluation.feedback,
          makhrajAdvice: aiRes.evaluation.makhrajAdvice,
          makhrajAdviceLocalized:
            aiRes.evaluation.makhrajAdviceLocalized || aiRes.evaluation.makhrajAdvice,
          detectedWord: aiRes.evaluation.detectedWord,
          engineUsed: aiRes.evaluation.engineUsed,
        };
      } else if (capturedSpeechText.trim()) {
        // 2. Fallback: Deterministic Arabic phonetic scorer on Web Speech transcript
        finalResult = evaluateArabicPronunciationDeterministic({
          targetWord: item.word,
          spokenText: capturedSpeechText,
          category: item.category,
          repeatCount: item.repeatCount,
          difficultyLevel: item.difficultyLevel,
          makhrajTip: item.makhrajTip,
          engineUsed: 'speech',
          lang: language,
        });
      } else {
        const rawErr = String(aiRes.error || '').trim();
        const isQuota =
          rawErr.startsWith('{') ||
          rawErr.toLowerCase().includes('resource_exhausted') ||
          rawErr.toLowerCase().includes('quota') ||
          rawErr.includes('429');
        setEvalError(
          isQuota
            ? language === 'th'
              ? 'ระบบ AI ถูกใช้งานเต็มโควตาชั่วคราว กรุณารอสักครู่แล้วลองใหม่อีกครั้ง'
              : language === 'en'
              ? 'AI quota is temporarily busy. Please wait a moment and try again.'
              : 'تم بلوغ الحد اليومي المؤقت لنموذج الذكاء الاصطناعي حالياً. يرجى الانتظار قليلاً ثم إعادة المحاولة.'
            : rawErr ||
                'تعذر تحليل الصوت الآن. تأكد من الحديث بوضوح قرب الميكروفون ثم أعد المحاولة.'
        );
        return;
      }

      // Display spoken word & score immediately to the student before remote saves
      setLocalEval(finalResult);
      setIsEvaluating(false);

      // 3. Optional sync to spoke-2 (action: record_submission)
      let spokeSynced = false;
      if (activeExercise.syncToSpoke2 && spokeWebhookUrl) {
        try {
          const spRes = await submitSpokePronunciationAnswerApi(spokeWebhookUrl, {
            studentId: sheetNumber,
            studentName,
            word: item.word,
            score: finalResult.score,
            grade: finalResult.grade,
            detectedWord: finalResult.detectedWord,
            engineUsed: finalResult.engineUsed,
            feedback: finalResult.feedback,
          });
          spokeSynced = Boolean(spRes.success);
        } catch {}
      }
      setSpokeSyncedLocal(spokeSynced);

      // 4. Persist to Firestore submissions & daily_scores without blocking student feedback
      const formulaSummary = `نطق «${item.word}» — ${finalResult.grade} (${finalResult.score}%) • المسموع: ${
        finalResult.detectedWord || '---'
      } (${finalResult.repetitionsDetected}/${finalResult.requiredRepetitions})`;

      try {
        await submitLiveExerciseStudentResult({
          roundId: activeExercise.roundId,
          exerciseType: 'pronunciation',
          studentName,
          sheetNumber,
          programId: activeExercise.programId,
          programName: activeExercise.programName,
          classroomId: activeExercise.classroomId,
          classroomName: activeExercise.classroomName,
          subjectName: activeExercise.subjectName || item.lessonSubject,
          exerciseNumber: activeExercise.exerciseNumber || 1,
          exerciseTitle: `نطق: ${item.word}`,
          totalPairs: finalResult.requiredRepetitions,
          correctCount: finalResult.isMatch ? finalResult.requiredRepetitions : 0,
          wrongCount: finalResult.isMatch ? 0 : finalResult.requiredRepetitions,
          percentage: finalResult.score,
          formulaString: formulaSummary,
          targetWord: item.word,
          detectedWord: finalResult.detectedWord,
          grade: finalResult.grade,
          feedback: finalResult.feedback,
          makhrajAdvice: finalResult.makhrajAdvice,
          studentLang: language,
          gradeLocalized:
            finalResult.gradeLocalized ||
            getLocalizedEvaluationGrade(finalResult.grade, language),
          feedbackLocalized:
            finalResult.feedbackLocalized || finalResult.feedback,
          makhrajAdviceLocalized:
            finalResult.makhrajAdviceLocalized || finalResult.makhrajAdvice,
          repetitionsDetected: finalResult.repetitionsDetected,
          requiredRepetitions: finalResult.requiredRepetitions,
          engineUsed: finalResult.engineUsed,
          spokeSynced,
        });
      } catch (persistErr: any) {
        console.warn('Firestore pronunciation submission sync warning:', persistErr);
        setSyncWarning(
          t(
            'pron_sync_warn',
            'تم التقييم وظهرت النتيجة، لكن تعذر حفظ النسخة السحابية تلقائياً.'
          )
        );
      }
    } catch (err: any) {
      setEvalError(err?.message || 'حدث خطأ أثناء تقييم النطق');
    } finally {
      setIsEvaluating(false);
    }
  };

  const stopRecordingAndEvaluate = () => {
    if (recTimerRef.current) {
      clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        cleanupRecordingTracks();
        setIsRecording(false);
      }
    } else {
      cleanupRecordingTracks();
      setIsRecording(false);
    }
  };

  const startRecording = async () => {
    if (isRecording || isEvaluating) return;
    stopAnyRefAudio();
    setEvalError(null);
    setLiveTranscript('');
    liveTranscriptRef.current = '';

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setEvalError('المتصفح لا يدعم تسجيل الميكروفون المباشر.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      recordedChunksRef.current = [];

      const mimeType = pickSupportedRecorderMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const usedMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(recordedChunksRef.current, { type: usedMime });
        const transcriptCopy = liveTranscriptRef.current;
        const durationMs = recStartMsRef.current ? Date.now() - recStartMsRef.current : 0;
        recStartMsRef.current = 0;
        cleanupRecordingTracks();
        setIsRecording(false);

        if (blob.size > 128) {
          setLocalRecordedUrl((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return URL.createObjectURL(blob);
          });
        }
        void evaluateAndPersistAudio(blob, transcriptCopy, durationMs);
      };

      mediaRecorderRef.current = recorder;

      // Optional live Web Speech recognition backup (non-blocking)
      try {
        const SpeechRec =
          (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (SpeechRec) {
          const sr = new SpeechRec();
          sr.lang = 'ar-SA';
          sr.continuous = true;
          sr.interimResults = true;
          sr.onresult = (event: any) => {
            let txt = '';
            for (let i = 0; i < event.results.length; i++) {
              txt += `${event.results[i][0]?.transcript || ''} `;
            }
            const cleanTxt = txt.trim();
            liveTranscriptRef.current = cleanTxt;
            setLiveTranscript(cleanTxt);
          };
          sr.onerror = () => {};
          sr.start();
          speechRecRef.current = sr;
        }
      } catch {}

      recStartMsRef.current = Date.now();
      recorder.start(250);
      setIsRecording(true);
      setCountdownSec(maxDuration);

      const startedMs = Date.now();
      recTimerRef.current = setInterval(() => {
        const elapsedSec = Math.floor((Date.now() - startedMs) / 1000);
        const rem = Math.max(0, maxDuration - elapsedSec);
        setCountdownSec(rem);
        if (rem <= 0) {
          stopRecordingAndEvaluate();
        }
      }, 250);
    } catch (err: any) {
      cleanupRecordingTracks();
      setIsRecording(false);
      setEvalError(
        t(
          'rec_error_no_mic',
          'تعذر الوصول للمايكروفون. يرجى السماح بصلاحية الميكروفون في المتصفح.'
        )
      );
    }
  };

  // Derive visible result from either fresh localEval or synced Firestore existingSubmission
  const activeScore =
    localEval?.score ??
    (existingSubmission ? Number(existingSubmission.percentage ?? 0) : null);
  const activeGrade = localEval?.grade ?? existingSubmission?.grade ?? '';
  const activeDetectedWord =
    localEval?.detectedWord ?? existingSubmission?.detectedWord ?? '';
  const activeFeedback = localEval?.feedback ?? existingSubmission?.feedback ?? '';
  const activeMakhrajAdvice =
    localEval?.makhrajAdvice ?? existingSubmission?.makhrajAdvice ?? '';
  const activeRepsDetected =
    localEval?.repetitionsDetected ?? existingSubmission?.repetitionsDetected;
  const activeReqReps =
    localEval?.requiredRepetitions ?? existingSubmission?.requiredRepetitions ?? item.repeatCount;
  const hasSavedResult = activeScore !== null;

  const activeGradeDisplay =
    language === 'ar'
      ? activeGrade
      : localEval?.gradeLocalized ||
        (existingSubmission?.studentLang === language ? existingSubmission.gradeLocalized : '') ||
        (activeGrade ? getLocalizedEvaluationGrade(activeGrade, language) : '');
  const activeFeedbackDisplay =
    language === 'ar'
      ? activeFeedback
      : localEval?.feedbackLocalized ||
        (existingSubmission?.studentLang === language ? existingSubmission.feedbackLocalized : '') ||
        activeFeedback;
  const activeMakhrajDisplay =
    language === 'ar'
      ? activeMakhrajAdvice
      : localEval?.makhrajAdviceLocalized ||
        (existingSubmission?.studentLang === language ? existingSubmission.makhrajAdviceLocalized : '') ||
        activeMakhrajAdvice;

  const retriesRemaining = Math.max(0, Number(item.maxRetries || 0) - retriesUsed);
  const canRetry = Boolean(!isClosed && item.allowRetry && retriesRemaining > 0 && !isRecording && !isEvaluating);

  const handleRetryClick = () => {
    if (!canRetry) return;
    setRetriesUsed((n) => n + 1);
    setLocalEval(null);
    setEvalError(null);
    void startRecording();
  };

  if (isMinimized) {
    return (
      <div
        className="mb-4 px-4 py-2.5 rounded-2xl bg-violet-500/10 border border-violet-500/35 flex items-center justify-between gap-2 text-xs"
        dir={uiDir}
      >
        <div className="flex items-center gap-2 text-violet-300 font-bold truncate">
          <Mic className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {t('pron_badge_title', 'تمرين النطق المباشر')}: {item.word} —{' '}
            {hasSavedResult
              ? `${activeScore}%`
              : t('matching_open_now', 'مفتوح الآن')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="px-3 py-1 rounded-xl bg-violet-500 text-slate-950 font-black flex items-center gap-1 cursor-pointer shrink-0"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span>{t('matching_open_card_btn', 'فتح التمرين')}</span>
        </button>
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: -12 }}
      animate={{ opacity: 1, y: 0 }}
      className="mb-5 rounded-3xl bg-slate-900 border-2 border-violet-500/50 shadow-2xl shadow-violet-950/30 overflow-hidden"
      dir={uiDir}
    >
      {/* Top Header */}
      <div className="px-4 py-3 bg-gradient-to-r from-violet-950/90 via-slate-900 to-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-violet-500/20 border border-violet-400/30 text-violet-300 flex items-center justify-center shrink-0">
            <Mic className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-black text-violet-300">
                {t('pron_badge_title', 'تمرين النطق والمخارج المباشر')}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 text-[10px] font-bold">
                {item.category}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-indigo-500/20 text-indigo-300 text-[10px] font-bold">
                {formatPronunciationDifficultyLabel(item.difficultyLevel, language)}
              </span>
            </div>
            <div className="text-[11px] font-bold text-slate-400 truncate">
              {activeExercise.subjectName || item.lessonSubject}
            </div>
          </div>
        </div>

        {isClosed ? (
          <button
            type="button"
            onClick={() => {
              setDismissedClosedRound(activeExercise.roundId);
              try {
                localStorage.setItem('livePronunciationDismissedClosedRoundId', activeExercise.roundId);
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
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
            title={t('matching_minimize_btn', 'تصغير البطاقة')}
          >
            <Minimize2 className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Main Content */}
      <div className="p-4 sm:p-6 space-y-4">
        {/* Target Arabic Word Card */}
        <div className="p-5 sm:p-6 rounded-2xl bg-slate-950/90 border border-slate-800 text-center space-y-3">
          <div
            className="text-4xl sm:text-5xl font-black text-white tracking-wide leading-relaxed select-all"
            dir="rtl"
          >
            {item.word}
          </div>

          {item.meaning && (
            <div className="text-xs sm:text-sm font-bold text-teal-300">{item.meaning}</div>
          )}

          {/* Meta badges */}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px] font-bold">
            <span className="px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-800 text-amber-300 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {t('pron_repeat_label', 'التكرار المطلوب:')} {item.repeatCount}
              </span>
            </span>
            <span className="px-2.5 py-1 rounded-xl bg-slate-900 border border-slate-800 text-sky-300 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              <span>{maxDuration}s</span>
            </span>
          </div>

          {/* Reference Audio Button */}
          <div className="pt-2 flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={handlePlayReferenceAudio}
              className={`px-4 py-2 rounded-2xl text-xs sm:text-sm font-black flex items-center gap-2 transition cursor-pointer shadow-lg ${
                isPlayingRefAudio
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              {isLoadingRefAudio ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isPlayingRefAudio ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
              <span>
                {isPlayingRefAudio
                  ? t('pron_stop_audio', 'إيقاف الصوت')
                  : t('pron_listen_btn', 'استمع للنطق الصحيح')}
              </span>
            </button>
            {audioNotice && <p className="text-[11px] text-amber-300 font-bold">{audioNotice}</p>}
          </div>
        </div>

        {/* Makhraj Articulation Tip */}
        {item.makhrajTip && (
          <div className="p-3 rounded-2xl bg-indigo-950/40 border border-indigo-500/30 flex items-start gap-2 text-xs text-indigo-200">
            <Info className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
            <div>
              <span className="font-black text-indigo-300">
                {t('pron_makhraj_label', 'إرشاد المخرج الصوتي:')}{' '}
              </span>
              <span className="leading-relaxed">{item.makhrajTip}</span>
            </div>
          </div>
        )}

        {/* Evaluation Error Banner */}
        {evalError && (
          <div className="p-3 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center justify-between gap-2">
            <span>{evalError}</span>
            <button
              type="button"
              onClick={() => setEvalError(null)}
              className="text-rose-300 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {syncWarning && (
          <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[11px] font-bold flex items-center justify-between gap-2">
            <span>{syncWarning}</span>
            <button
              type="button"
              onClick={() => setSyncWarning(null)}
              className="text-amber-300 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Recording Controls OR Evaluating Loader OR Result Box */}
        {isEvaluating ? (
          <div className="p-6 rounded-2xl bg-slate-950 border border-violet-500/40 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-8 h-8 text-violet-400 animate-spin" />
            <div className="text-sm font-black text-violet-200">
              {t('pron_evaluating', 'جاري تحليل النطق وتقييم المخارج...')}
            </div>
          </div>
        ) : !isClosed && (isRecording || !hasSavedResult) ? (
          <div className="p-5 rounded-2xl bg-slate-950/75 border border-slate-800 flex flex-col items-center gap-3 text-center">
            {isRecording ? (
              <>
                <div className="flex items-center gap-2 text-rose-400 font-black text-sm animate-pulse">
                  <span className="w-3 h-3 rounded-full bg-rose-500" />
                  <span>{countdownSec}s</span>
                </div>
                {liveTranscript && (
                  <div className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-slate-200 font-bold">
                    {liveTranscript}
                  </div>
                )}
                <button
                  type="button"
                  onClick={stopRecordingAndEvaluate}
                  className="px-6 py-3.5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-black text-sm flex items-center gap-2 shadow-lg shadow-rose-600/30 cursor-pointer"
                >
                  <Square className="w-4 h-4 fill-current" />
                  <span>{t('pron_stop_eval', 'إيقاف وتقييم فوري')}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={startRecording}
                className="px-6 py-4 rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 text-white font-black text-sm sm:text-base flex items-center gap-2.5 shadow-xl shadow-violet-600/25 transition cursor-pointer"
              >
                <Mic className="w-5 h-5" />
                <span>{t('pron_start_rec', 'اضغط لبدء تسجيل نطقك')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="p-4 sm:p-5 rounded-2xl bg-slate-950 border border-emerald-500/35 space-y-3.5">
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
            {visibility.canShowDetails ? (
              <>
                {/* Score & Grade Header + Progress Bar */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {Number(activeScore) >= 65 ? (
                        <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-6 h-6 text-amber-400 shrink-0" />
                      )}
                      <div>
                        <div className="text-[11px] font-bold text-slate-400">
                          {t('pron_score_label', 'الدرجة والتقييم')}
                        </div>
                        <div className="text-sm sm:text-base font-black text-white">
                          {activeGradeDisplay || getLocalizedEvaluationGrade('تم التقييم', language)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`px-4 py-1.5 rounded-2xl font-mono text-lg font-black ${
                          Number(activeScore) >= 80
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                            : Number(activeScore) >= 60
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                            : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                        }`}
                      >
                        {activeScore}%
                      </span>
                    </div>
                  </div>

                  {/* Score Progress Bar */}
                  <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        Number(activeScore) >= 80
                          ? 'bg-emerald-500'
                          : Number(activeScore) >= 60
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.max(4, Math.min(100, Number(activeScore || 0)))}%` }}
                    />
                  </div>
                </div>

                {/* Spoken Word vs Target Word + Repetitions */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="sm:col-span-2 p-3 rounded-xl bg-slate-900/95 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[10px] font-bold text-slate-400">
                        {t('pron_spoken_word_label', 'كلمة النطق (ما سُمِع منك)')}
                      </div>
                      <div
                        className={`text-lg sm:text-xl font-black mt-0.5 ${
                          activeDetectedWord
                            ? Number(activeScore) >= 65
                              ? 'text-emerald-300'
                              : 'text-amber-300'
                            : 'text-rose-300 text-sm'
                        }`}
                        dir="rtl"
                      >
                        {activeDetectedWord || t('pron_no_speech_detected', 'لم يُلتقط كلام واضح')}
                      </div>
                    </div>
                    <div className="text-end">
                      <div className="text-[10px] font-bold text-slate-400">
                        {t('pron_target_word_label', 'الكلمة المطلوبة')}
                      </div>
                      <div className="text-base font-black text-slate-200 mt-0.5" dir="rtl">
                        {item.word}
                      </div>
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-slate-900/95 border border-slate-800 flex flex-col justify-center">
                    <div className="text-[10px] font-bold text-slate-400">
                      {t('pron_reps_label', 'التكرار المرصود')}
                    </div>
                    <div className="text-base font-black text-sky-300 font-mono mt-0.5">
                      {typeof activeRepsDetected === 'number' ? activeRepsDetected : 0} / {activeReqReps}
                    </div>
                  </div>
                </div>

                {activeFeedbackDisplay && (
                  <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 text-xs text-slate-200 leading-relaxed font-bold">
                    {activeFeedbackDisplay}
                  </div>
                )}

                {activeMakhrajDisplay && activeMakhrajDisplay !== item.makhrajTip && (
                  <div className="text-[11px] text-indigo-300 font-bold">
                    💡 {activeMakhrajDisplay}
                  </div>
                )}
              </>
            ) : visibility.canShowScore ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-emerald-300 text-xs font-black">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>{t('pron_submitted_score_only', 'تم تسجيل نطقك — درجتك المبدئية:')}</span>
                  </div>
                  <span
                    className={`px-4 py-1.5 rounded-2xl font-mono text-lg font-black tabular-nums ${
                      Number(activeScore ?? 0) >= 80
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : Number(activeScore ?? 0) >= 60
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    }`}
                  >
                    {activeScore ?? 0}%
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${
                      Number(activeScore ?? 0) >= 80
                        ? 'bg-emerald-500'
                        : Number(activeScore ?? 0) >= 60
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                    }`}
                    style={{ width: `${Math.max(4, Math.min(100, Number(activeScore ?? 0)))}%` }}
                  />
                </div>
                <div className="text-[11px] text-slate-400 font-bold">
                  {t(
                    'ex_score_only_note',
                    'سيتم كشف التقييم الكامل والتصحيح تلقائياً عند إغلاق التمرين أو من المعلم.'
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-emerald-300 text-xs font-black">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>
                    {t('pron_submitted_hidden', 'تم تسجيل نطقك وإرساله للمعلم بنجاح ✅')}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 font-bold">
                  {visibility.mode === 'hidden_until_reveal'
                    ? t(
                        'ex_hidden_until_reveal_note',
                        'النتيجة مخفية مؤقتاً وستظهر تلقائياً عند إغلاق التمرين أو كشفها من المعلم.'
                      )
                    : t(
                        'pron_hidden_note',
                        'ملاحظة: عرض الدرجة والكلمة للطالب مخفي حالياً من خيارات المعلم.'
                      )}
                </div>
              </div>
            )}

            {localRecordedUrl && visibility.canShowDetails && (
              <div className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 space-y-1.5">
                <div className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-violet-400" />
                  <span>{t('pron_your_recording', 'تسجيلك الصوتي')}</span>
                </div>
                <audio controls src={localRecordedUrl} className="w-full h-9 rounded-lg" />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {spokeSyncedLocal && (
                <span className="text-[10px] text-sky-400 font-bold">
                  {t('pron_synced_badge', '✓ تمت المزامنة مع spoke-2')}
                </span>
              )}

              <div className="ms-auto flex flex-wrap items-center gap-2">
                {canRetry && (
                  <button
                    type="button"
                    onClick={handleRetryClick}
                    className="px-4 py-2.5 rounded-xl bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/40 text-violet-200 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {t('pron_retry_btn', 'إعادة التسجيل لتحسين الدرجة')} ({retriesRemaining})
                    </span>
                  </button>
                )}

                {isClosed && (
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedClosedRound(activeExercise.roundId);
                      try {
                        localStorage.setItem('livePronunciationDismissedClosedRoundId', activeExercise.roundId);
                      } catch {}
                    }}
                    title={t('ex_close_window_btn', 'إغلاق النافذة')}
                    aria-label={t('ex_close_window_btn', 'إغلاق النافذة')}
                    className="p-2 rounded-xl bg-rose-600 hover:bg-rose-500 border border-rose-400/50 text-white shadow-md shadow-rose-600/25 flex items-center justify-center cursor-pointer shrink-0 transition active:scale-95"
                  >
                    <X className="w-4 h-4 stroke-[2.75]" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}
