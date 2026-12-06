import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  PenTool,
  Undo2,
  Trash2,
  Volume2,
  Pause,
  Loader2,
  Sparkles,
  CheckCircle2,
  XCircle,
  Send,
  RefreshCw,
  Eye,
  EyeOff,
  Compass,
  Minimize2,
  Maximize2,
  Award,
  X,
} from 'lucide-react';
import {
  LiveExerciseActiveState,
  LiveExerciseSubmissionRecord,
  SpokeWritingStep,
} from '../types';
import {
  evaluateWritingDrawingApi,
  parseSpokeWritingDifficulty,
  submitSpokeWritingAnswerApi,
} from '../api';
import { submitLiveExerciseStudentResult } from '../lib/firebaseLiveService';
import { useLanguage } from '../translations';

interface LiveWritingStudentCardProps {
  activeExercise: LiveExerciseActiveState;
  spokeWebhookUrl: string;
  studentName: string;
  sheetNumber: string;
  existingSubmission?: LiveExerciseSubmissionRecord | null;
}

interface WritingPoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

interface WritingStroke {
  color: string;
  width: number; // relative to reference 800px board width
  points: WritingPoint[];
}

interface WritingEvaluationResult {
  score: number;
  grade: string;
  isMatch: boolean;
  feedback: string;
  strokeAdvice: string;
  engineUsed: 'ai';
}

const PEN_COLORS = [
  { hex: '#0f172a', label: 'أسود الحبر' },
  { hex: '#1d4ed8', label: 'أزرق ملكي' },
  { hex: '#047857', label: 'أخضر زمردي' },
  { hex: '#b45309', label: 'بني خطاط' },
];

const PEN_WIDTHS = [
  { value: 5, label: 'رفيع' },
  { value: 9, label: 'متوسط' },
  { value: 14, label: 'عريض' },
];

function extractArabicGlyphFallback(title: string): string {
  const raw = String(title || '').trim();
  const parenMatch = raw.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1]?.trim()) {
    return parenMatch[1].trim();
  }
  return raw;
}

function drawStrokesOnContext(
  ctx: CanvasRenderingContext2D,
  strokes: WritingStroke[],
  width: number,
  height: number
) {
  const scaleFactor = width / 800;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    if (!stroke.points.length) continue;
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    const lw = Math.max(2, stroke.width * scaleFactor);
    ctx.lineWidth = lw;

    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      ctx.beginPath();
      ctx.arc(p.x * width, p.y * height, lw / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }

    ctx.beginPath();
    const first = stroke.points[0];
    ctx.moveTo(first.x * width, first.y * height);

    for (let i = 1; i < stroke.points.length - 1; i++) {
      const curr = stroke.points[i];
      const next = stroke.points[i + 1];
      const midX = ((curr.x + next.x) / 2) * width;
      const midY = ((curr.y + next.y) / 2) * height;
      ctx.quadraticCurveTo(curr.x * width, curr.y * height, midX, midY);
    }

    const last = stroke.points[stroke.points.length - 1];
    ctx.lineTo(last.x * width, last.y * height);
    ctx.stroke();
  }
}

function buildCompositeBoardImages(strokes: WritingStroke[]): {
  fullPngBase64: string;
  compactThumbnailDataUrl: string;
} {
  const exportW = 800;
  const exportH = 440;
  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = exportW;
  fullCanvas.height = exportH;
  const ctx = fullCanvas.getContext('2d');
  if (ctx) {
    // Crisp calligraphy paper background + subtle baseline for Gemini Vision spatial reference
    ctx.fillStyle = '#fcfbf7';
    ctx.fillRect(0, 0, exportW, exportH);

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(28, exportH * 0.64);
    ctx.lineTo(exportW - 28, exportH * 0.64);
    ctx.stroke();
    ctx.setLineDash([]);

    drawStrokesOnContext(ctx, strokes, exportW, exportH);
  }

  const fullDataUrl = fullCanvas.toDataURL('image/png');
  const commaIdx = fullDataUrl.indexOf(',');
  const fullPngBase64 = commaIdx >= 0 ? fullDataUrl.slice(commaIdx + 1) : fullDataUrl;

  // Compact JPEG thumbnail (<= 30 KB) for Firestore snapshotPreview & teacher modal
  const thumbW = 400;
  const thumbH = 220;
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = thumbW;
  thumbCanvas.height = thumbH;
  const tCtx = thumbCanvas.getContext('2d');
  if (tCtx) {
    tCtx.fillStyle = '#fcfbf7';
    tCtx.fillRect(0, 0, thumbW, thumbH);
    tCtx.drawImage(fullCanvas, 0, 0, thumbW, thumbH);
  }
  const compactThumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.65);

  return { fullPngBase64, compactThumbnailDataUrl };
}

export default function LiveWritingStudentCard({
  activeExercise,
  spokeWebhookUrl,
  studentName,
  sheetNumber,
  existingSubmission,
}: LiveWritingStudentCardProps) {
  const { language, t } = useLanguage();
  const isRtl = language === 'ar';
  const uiDir = isRtl ? 'rtl' : 'ltr';

  const lesson = activeExercise.writingLesson;
  const parsedDiff = useMemo(
    () => parseSpokeWritingDifficulty(lesson?.difficulty),
    [lesson?.difficulty]
  );

  const [strokes, setStrokes] = useState<WritingStroke[]>([]);
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[0].hex);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[1].value);
  const [showSteps, setShowSteps] = useState<boolean>(true);
  const [showTrace, setShowTrace] = useState<boolean>(true);
  const [traceImgFailed, setTraceImgFailed] = useState<boolean>(false);

  const [isPlayingAudio, setIsPlayingAudio] = useState<boolean>(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState<boolean>(false);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [retriesUsed, setRetriesUsed] = useState<number>(0);
  const [isRewriting, setIsRewriting] = useState<boolean>(false);
  const [localEval, setLocalEval] = useState<WritingEvaluationResult | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [spokeSyncedLocal, setSpokeSyncedLocal] = useState<boolean>(false);
  const [isMinimized, setIsMinimized] = useState<boolean>(false);
  const [dismissedExitedRound, setDismissedExitedRound] = useState<string>(() => {
    try {
      return localStorage.getItem('liveWritingDismissedExitRoundId') || '';
    } catch {
      return '';
    }
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boardBoxRef = useRef<HTMLDivElement | null>(null);
  const isDrawingRef = useRef<boolean>(false);
  const activeStrokeRef = useRef<WritingStroke | null>(null);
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

  // Reset board & result whenever a new writing round begins
  useEffect(() => {
    stopAudio();
    isDrawingRef.current = false;
    activeStrokeRef.current = null;
    setStrokes([]);
    setTraceImgFailed(false);
    setShowSteps(!parsedDiff.hideDots && Boolean(lesson?.stepsData?.length));
    setShowTrace(!parsedDiff.hideImage);
    setIsEvaluating(false);
    setEvalError(null);
    setSyncWarning(null);
    setRetriesUsed(0);
    setIsRewriting(false);
    setLocalEval(null);
    setLocalPreviewUrl(null);
    setSpokeSyncedLocal(false);
    setIsMinimized(false);
  }, [activeExercise.roundId]);

  useEffect(() => {
    return () => {
      stopAudio();
    };
  }, []);

  const redrawCanvas = useCallback(
    (strokeList: WritingStroke[], inProgressStroke?: WritingStroke | null) => {
      const canvas = canvasRef.current;
      const box = boardBoxRef.current;
      if (!canvas || !box) return;
      const rect = box.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, targetW, targetH);

      const allToDraw = inProgressStroke ? [...strokeList, inProgressStroke] : strokeList;
      drawStrokesOnContext(ctx, allToDraw, targetW, targetH);
    },
    []
  );

  // Sync DPR sizing & redraw cleanly on container resize
  useEffect(() => {
    const box = boardBoxRef.current;
    if (!box) return;
    redrawCanvas(strokes, activeStrokeRef.current);

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      redrawCanvas(strokes, activeStrokeRef.current);
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [strokes, redrawCanvas, isMinimized, localEval, existingSubmission]);

  // Auto-submit 0% if teacher closes round before student writes anything
  const activeScore =
    localEval?.score ??
    (existingSubmission ? Number(existingSubmission.percentage ?? 0) : null);
  const activeGrade = localEval?.grade ?? existingSubmission?.grade ?? '';
  const activeFeedback = localEval?.feedback ?? existingSubmission?.feedback ?? '';
  const activeStrokeAdvice =
    localEval?.strokeAdvice ?? existingSubmission?.strokeAdvice ?? '';
  const activeSnapshot =
    localPreviewUrl ?? existingSubmission?.snapshotPreview ?? existingSubmission?.snapshotUrl ?? '';
  const hasSavedResult = activeScore !== null;
  const hasAttemptedOrSaved = Boolean(localEval || existingSubmission);
  useEffect(() => {
    if (!activeExercise || activeExercise.exerciseType !== 'writing') return;
    if (activeExercise.status !== 'closed' && activeExercise.status !== 'exited') return;

    stopAudio();

    if (
      activeExercise.status === 'closed' &&
      activeExercise.roundId &&
      !hasAttemptedOrSaved &&
      !isEvaluating &&
      !autoClosedRoundsRef.current.has(activeExercise.roundId) &&
      studentName.trim()
    ) {
      autoClosedRoundsRef.current.add(activeExercise.roundId);
      const targetTitle = lesson?.title || activeExercise.questionText || '';
      const reqReps = Math.max(1, Number(lesson?.repeatCount || 1));
      submitLiveExerciseStudentResult({
        roundId: activeExercise.roundId,
        exerciseType: 'writing',
        studentName,
        sheetNumber,
        programId: activeExercise.programId,
        programName: activeExercise.programName,
        classroomId: activeExercise.classroomId,
        classroomName: activeExercise.classroomName,
        subjectName: activeExercise.subjectName || lesson?.topic || '',
        exerciseNumber: activeExercise.exerciseNumber || lesson?.slotIndex || 1,
        exerciseTitle: `كتابة: ${targetTitle}`,
        totalPairs: reqReps,
        correctCount: 0,
        wrongCount: reqReps,
        percentage: 0,
        formulaString: `كتابة «${targetTitle}» (0%) — لم يُجب قبل الإغلاق`,
        targetWord: targetTitle,
        grade: 'لم يُجب',
        feedback: 'لم يُجب قبل الإغلاق',
        requiredRepetitions: reqReps,
        engineUsed: 'timeout',
        spokeSynced: false,
      }).catch(() => {});
    }
  }, [
    activeExercise?.status,
    activeExercise?.roundId,
    activeExercise?.exerciseType,
    hasAttemptedOrSaved,
    isEvaluating,
  ]);

  // Dismiss exited banner after 10s
  useEffect(() => {
    if (
      !activeExercise ||
      activeExercise.exerciseType !== 'writing' ||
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
        localStorage.setItem('liveWritingDismissedExitRoundId', activeExercise.roundId);
      } catch {}
      return;
    }
    const timer = setTimeout(() => {
      setDismissedExitedRound(activeExercise.roundId);
      try {
        localStorage.setItem('liveWritingDismissedExitRoundId', activeExercise.roundId);
      } catch {}
    }, 10_000);
    return () => clearTimeout(timer);
  }, [
    activeExercise?.status,
    activeExercise?.roundId,
    activeExercise?.exitedAt,
    activeExercise?.exerciseType,
  ]);

  if (!activeExercise || activeExercise.exerciseType !== 'writing') {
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
        className="mb-4 p-4 rounded-3xl bg-slate-900 border border-amber-500/40 shadow-xl flex items-center justify-between gap-3 text-start"
        dir={uiDir}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-black text-white">
              {t('writing_thank_title', 'شكراً لمشاركتكم في تمرين سبورة الكتابة!')}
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
              localStorage.setItem('liveWritingDismissedExitRoundId', activeExercise.roundId);
            } catch {}
          }}
          className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </motion.div>
    );
  }

  if (!lesson) return null;

  const playSpokenPrompt = async (textToSpeak: string) => {
    const cleanText = String(textToSpeak || '').trim();
    if (!cleanText) return;
    if (isPlayingAudio || isLoadingAudio) {
      stopAudio();
      return;
    }
    stopAudio();
    const token = audioTokenRef.current;
    setIsLoadingAudio(true);

    try {
      const ttsRes = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText, lang: 'ar' }),
      });
      const ttsJson: any = await ttsRes.json().catch(() => null);
      if (ttsJson?.success && ttsJson?.audioDataUrl && audioTokenRef.current === token) {
        const audio = new Audio(ttsJson.audioDataUrl);
        audioRef.current = audio;
        audio.onplaying = () => {
          if (audioTokenRef.current === token) {
            setIsLoadingAudio(false);
            setIsPlayingAudio(true);
          }
        };
        audio.onended = () => {
          if (audioTokenRef.current === token) setIsPlayingAudio(false);
        };
        audio.onerror = () => {
          if (audioTokenRef.current === token) {
            setIsLoadingAudio(false);
            setIsPlayingAudio(false);
          }
        };
        await audio.play();
        setIsLoadingAudio(false);
        setIsPlayingAudio(true);
        return;
      }
    } catch {}

    if (audioTokenRef.current !== token) return;
    setIsLoadingAudio(false);

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(cleanText);
        utter.lang = 'ar-SA';
        utter.rate = 0.85;
        utter.onstart = () => setIsPlayingAudio(true);
        utter.onend = () => setIsPlayingAudio(false);
        utter.onerror = () => setIsPlayingAudio(false);
        window.speechSynthesis.speak(utter);
      } catch {}
    }
  };

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): WritingPoint => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    const x = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
    const y = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
    return {
      x: Math.max(0.01, Math.min(0.99, x)),
      y: Math.max(0.01, Math.min(0.99, y)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isEvaluating || (!isRewriting && hasSavedResult)) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    isDrawingRef.current = true;
    const pt = getNormalizedPoint(e);
    const newStroke: WritingStroke = {
      color: penColor,
      width: penWidth,
      points: [pt],
    };
    activeStrokeRef.current = newStroke;
    redrawCanvas(strokes, newStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    e.preventDefault();
    const pt = getNormalizedPoint(e);
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.003) {
      return;
    }
    pts.push(pt);
    redrawCanvas(strokes, activeStrokeRef.current);
  };

  const finishStroke = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const finished = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (finished && finished.points.length > 0) {
      setStrokes((prev) => [...prev, finished]);
    }
  };

  const handleUndo = () => {
    if (isEvaluating || (!isRewriting && hasSavedResult)) return;
    setStrokes((prev) => prev.slice(0, -1));
  };

  const handleClearBoard = () => {
    if (isEvaluating || (!isRewriting && hasSavedResult)) return;
    setStrokes([]);
  };

  const handleSubmitWriting = async () => {
    if (isEvaluating) return;
    if (strokes.length === 0) {
      setEvalError('يرجى الكتابة على السبورة بالقلم أولاً قبل الإرسال.');
      return;
    }

    setIsEvaluating(true);
    setEvalError(null);
    setSyncWarning(null);

    try {
      const { fullPngBase64, compactThumbnailDataUrl } = buildCompositeBoardImages(strokes);

      const aiRes = await evaluateWritingDrawingApi({
        targetTitle: lesson.title,
        topic: lesson.topic,
        category: lesson.category,
        difficulty: parsedDiff.levelLabel,
        repeatCount: lesson.repeatCount,
        imageBase64: fullPngBase64,
        imageMimeType: 'image/png',
      });

      if (!aiRes.success || !aiRes.evaluation) {
        setEvalError(
          aiRes.error || 'تعذر تقييم الكتابة حالياً. يرجى المحاولة مرة أخرى.'
        );
        return;
      }

      const finalResult: WritingEvaluationResult = aiRes.evaluation;

      // Display score, grade, feedback & thumbnail immediately to the student
      setLocalEval(finalResult);
      setLocalPreviewUrl(compactThumbnailDataUrl);
      setIsRewriting(false);
      setIsEvaluating(false);

      // Optional sync to spoke-2 answers 4 sheet
      let spokeSynced = false;
      if (activeExercise.syncToSpoke2 && spokeWebhookUrl && sheetNumber.trim()) {
        try {
          const spRes = await submitSpokeWritingAnswerApi(spokeWebhookUrl, {
            studentId: sheetNumber,
            studentName,
            topic: lesson.topic,
            slotIndex: lesson.slotIndex,
            category: lesson.category,
            text: lesson.title,
            imageBase64: compactThumbnailDataUrl,
            score: finalResult.score,
            details: `${finalResult.grade}: ${finalResult.feedback}`,
          });
          spokeSynced = Boolean(spRes.success);
        } catch {}
      }
      setSpokeSyncedLocal(spokeSynced);

      // Non-blocking Firestore persistence
      const formulaSummary = `كتابة «${lesson.title}» — ${finalResult.grade} (${finalResult.score}%)`;
      try {
        await submitLiveExerciseStudentResult({
          roundId: activeExercise.roundId,
          exerciseType: 'writing',
          studentName,
          sheetNumber,
          programId: activeExercise.programId,
          programName: activeExercise.programName,
          classroomId: activeExercise.classroomId,
          classroomName: activeExercise.classroomName,
          subjectName: activeExercise.subjectName || lesson.topic,
          exerciseNumber: lesson.slotIndex || activeExercise.exerciseNumber || 1,
          exerciseTitle: `كتابة: ${lesson.title}`,
          totalPairs: lesson.repeatCount || 1,
          correctCount: finalResult.isMatch ? lesson.repeatCount || 1 : 0,
          wrongCount: finalResult.isMatch ? 0 : lesson.repeatCount || 1,
          percentage: finalResult.score,
          formulaString: formulaSummary,
          targetWord: lesson.title,
          grade: finalResult.grade,
          feedback: finalResult.feedback,
          strokeAdvice: finalResult.strokeAdvice,
          engineUsed: 'ai',
          snapshotPreview: compactThumbnailDataUrl,
          spokeSynced,
        });
      } catch (persistErr) {
        console.warn('Firestore writing submission sync warning:', persistErr);
        setSyncWarning('تم تقييم كتابتك وظهرت النتيجة، لكن تعذر حفظ النسخة السحابية تلقائياً.');
      }
    } catch (err: any) {
      setEvalError(err?.message || 'حدث خطأ أثناء تقييم الكتابة');
    } finally {
      setIsEvaluating(false);
    }
  };

  const retriesRemaining = Math.max(0, Number(lesson.maxRetries || 0) - retriesUsed);
  const canRetry = Boolean(lesson.allowRetry && retriesRemaining > 0 && !isEvaluating);

  const handleRetryClick = () => {
    if (!canRetry) return;
    setRetriesUsed((n) => n + 1);
    setLocalEval(null);
    setLocalPreviewUrl(null);
    setEvalError(null);
    setStrokes([]);
    setIsRewriting(true);
  };

  const glyphFallback = extractArabicGlyphFallback(lesson.title);
  const stepsList: SpokeWritingStep[] = Array.isArray(lesson.stepsData) ? lesson.stepsData : [];

  if (isMinimized) {
    return (
      <div
        className="mb-4 px-4 py-2.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex items-center justify-between gap-2 text-xs"
        dir={uiDir}
      >
        <div className="flex items-center gap-2 text-amber-300 font-bold truncate">
          <PenTool className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {t('writing_badge_title', 'سبورة الكتابة المباشرة')}: {lesson.title} —{' '}
            {hasSavedResult
              ? `${activeScore}%`
              : t('matching_open_now', 'مفتوح الآن')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="px-3 py-1 rounded-xl bg-amber-500 text-slate-950 font-black flex items-center gap-1 cursor-pointer shrink-0"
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
      className="mb-5 rounded-3xl bg-slate-900 border-2 border-amber-500/50 shadow-2xl shadow-amber-950/25 overflow-hidden"
      dir={uiDir}
    >
      {/* Card Header */}
      <div className="px-4 py-3 bg-gradient-to-r from-amber-950/85 via-slate-900 to-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0">
            <PenTool className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-black text-amber-300">
                {t('writing_badge_title', 'سبورة الكتابة المباشرة')}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300 text-[10px] font-bold">
                {lesson.category}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-200 text-[10px] font-bold">
                {parsedDiff.levelLabel}
              </span>
            </div>
            <div className="text-[11px] font-bold text-slate-400 truncate">
              {activeExercise.subjectName || lesson.topic}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsMinimized(true)}
          className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
          title={t('matching_minimize_btn', 'تصغير البطاقة')}
        >
          <Minimize2 className="w-4 h-4" />
        </button>
      </div>

      {/* Main Content */}
      <div className="p-4 sm:p-5 space-y-4">
        {/* Prompt Header + Listen Button */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-950/90 border border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-[11px] font-bold text-slate-400">
              {t('writing_prompt_label', 'المطلوب كتابته:')}
            </div>
            <div className="text-xl sm:text-2xl font-black text-white" dir="rtl">
              {lesson.title}
            </div>
            {lesson.repeatCount > 1 && (
              <div className="text-[11px] font-bold text-amber-300">
                {t('writing_repeat_hint', 'التكرار المطلوب على السبورة:')} {lesson.repeatCount}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => playSpokenPrompt(lesson.arabicAudioText || lesson.title)}
            className={`px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
              isPlayingAudio
                ? 'bg-amber-500 text-slate-950'
                : 'bg-indigo-600 hover:bg-indigo-500 text-white'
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
                ? t('pron_stop_audio', 'إيقاف الصوت')
                : t('writing_listen_btn', 'استمع للتوجيه')}
            </span>
          </button>
        </div>

        {/* Error & Warning Banners */}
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

        {/* Interactive Whiteboard OR Evaluation Result */}
        {isEvaluating ? (
          <div className="p-8 rounded-2xl bg-slate-950 border border-amber-500/40 flex flex-col items-center justify-center gap-3 text-center">
            <Loader2 className="w-8 h-8 text-amber-400 animate-spin" />
            <div className="text-sm font-black text-amber-200">
              {t('writing_evaluating', 'جاري فحص خطك وتقييم جودة الكتابة...')}
            </div>
          </div>
        ) : isRewriting || !hasSavedResult ? (
          <div className="space-y-3">
            {/* Drawing Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-950 border border-slate-800">
              {/* Colors + Widths */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 pl-2 border-l border-slate-800">
                  {PEN_COLORS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setPenColor(c.hex)}
                      title={c.label}
                      className={`w-6 h-6 rounded-full cursor-pointer transition border-2 ${
                        penColor === c.hex
                          ? 'border-white scale-110 ring-2 ring-amber-400/60'
                          : 'border-slate-700 opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>

                <div className="flex items-center gap-1">
                  {PEN_WIDTHS.map((w) => (
                    <button
                      key={w.value}
                      type="button"
                      onClick={() => setPenWidth(w.value)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-black cursor-pointer transition ${
                        penWidth === w.value
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800'
                      }`}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Trace / Steps / Undo / Clear */}
              <div className="flex flex-wrap items-center gap-1.5">
                {!parsedDiff.hideImage && (
                  <button
                    type="button"
                    onClick={() => setShowTrace((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer border ${
                      showTrace
                        ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    {showTrace ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>{t('writing_toggle_trace', 'نموذج التتبع')}</span>
                  </button>
                )}

                {stepsList.length > 0 && !parsedDiff.hideDots && (
                  <button
                    type="button"
                    onClick={() => setShowSteps((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 cursor-pointer border ${
                      showSteps
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-slate-900 border-slate-800 text-slate-400'
                    }`}
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>{t('writing_toggle_steps', 'نقاط الاتجاه')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={strokes.length === 0}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>{t('writing_undo_btn', 'تراجع')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleClearBoard}
                  disabled={strokes.length === 0}
                  className="px-2.5 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 disabled:opacity-40 border border-rose-500/35 text-rose-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('writing_clear_btn', 'مسح')}</span>
                </button>
              </div>
            </div>

            {/* 2D Calligraphy Canvas Board (CORS-safe layered DOM architecture) */}
            <div
              ref={boardBoxRef}
              className="relative w-full h-64 sm:h-80 rounded-2xl bg-[#fcfbf7] border-2 border-slate-700 shadow-inner overflow-hidden select-none"
            >
              {/* Layer 1: Calligraphy baseline & trace guide */}
              <div
                aria-hidden="true"
                className="absolute inset-x-6 border-t-2 border-dashed border-slate-300/80 pointer-events-none"
                style={{ top: '64%' }}
              />
              <div
                aria-hidden="true"
                className="absolute inset-y-6 left-1/2 border-r border-dashed border-slate-200/80 pointer-events-none"
              />

              {showTrace && !parsedDiff.hideImage && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none overflow-hidden">
                  {lesson.imageUrl && !traceImgFailed ? (
                    <img
                      src={lesson.imageUrl}
                      alt={lesson.title}
                      referrerPolicy="no-referrer"
                      onError={() => setTraceImgFailed(true)}
                      className="max-h-[82%] max-w-[85%] object-contain opacity-25 select-none"
                    />
                  ) : (
                    <span
                      dir="rtl"
                      className="text-slate-900/15 font-black select-none leading-none text-center px-4"
                      style={{
                        fontSize:
                          glyphFallback.length <= 2
                            ? '9.5rem'
                            : glyphFallback.length <= 6
                            ? '6rem'
                            : '3.5rem',
                      }}
                    >
                      {glyphFallback}
                    </span>
                  )}
                </div>
              )}

              {/* Layer 2: Interactive transparent HTML5 Canvas */}
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
                onPointerLeave={finishStroke}
                className="absolute inset-0 w-full h-full touch-none cursor-crosshair z-10"
              />

              {/* Layer 3: Numbered stroke step guides (pointer-events-none SVG) */}
              {showSteps && stepsList.length > 0 && !parsedDiff.hideDots && (
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none z-20"
                >
                  <defs>
                    <marker
                      id={`arrow_${activeExercise.roundId}`}
                      viewBox="0 0 10 10"
                      refX="6"
                      refY="5"
                      markerWidth="4"
                      markerHeight="4"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#0284c7" />
                    </marker>
                  </defs>
                  {stepsList.map((st) => {
                    const sx = st.startX * 100;
                    const sy = st.startY * 100;
                    const ex = st.endX * 100;
                    const ey = st.endY * 100;
                    return (
                      <g key={st.id || st.stepNumber}>
                        <line
                          x1={sx}
                          y1={sy}
                          x2={ex}
                          y2={ey}
                          stroke="#0284c7"
                          strokeWidth="0.7"
                          strokeDasharray="1.8 1.2"
                          markerEnd={`url(#arrow_${activeExercise.roundId})`}
                          opacity="0.85"
                        />
                        <circle
                          cx={ex}
                          cy={ey}
                          r="1.4"
                          fill="#e11d48"
                          stroke="#ffffff"
                          strokeWidth="0.4"
                        />
                        <circle
                          cx={sx}
                          cy={sy}
                          r="2.4"
                          fill="#059669"
                          stroke="#ffffff"
                          strokeWidth="0.5"
                        />
                        <text
                          x={sx}
                          y={sy + 0.9}
                          textAnchor="middle"
                          fontSize="2.5"
                          fontWeight="bold"
                          fill="#ffffff"
                        >
                          {st.stepNumber}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              )}

              {strokes.length === 0 && (
                <div className="absolute bottom-2.5 inset-x-0 text-center pointer-events-none z-20">
                  <span className="px-3 py-1 rounded-full bg-slate-900/10 text-slate-600 text-[11px] font-bold">
                    {t('writing_draw_hint', 'اكتب هنا بالقلم أو بإصبعك فوق الخط المتقطع')}
                  </span>
                </div>
              )}
            </div>

            {/* Step Audio Hints Pills (clickable voice guidance) */}
            {showSteps && stepsList.some((s) => s.audioHint) && (
              <div className="flex flex-wrap items-center gap-1.5">
                {stepsList.map((st) => (
                  <button
                    key={st.id || st.stepNumber}
                    type="button"
                    onClick={() => playSpokenPrompt(st.audioHint || st.title)}
                    className="px-2.5 py-1 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-[11px] font-bold text-sky-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Volume2 className="w-3 h-3 shrink-0" />
                    <span>
                      {st.stepNumber}. {st.title}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {/* Submit Button */}
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={handleSubmitWriting}
                disabled={strokes.length === 0 || isEvaluating}
                className="w-full sm:w-auto px-7 py-3.5 rounded-2xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 disabled:opacity-45 text-slate-950 font-black text-sm sm:text-base flex items-center justify-center gap-2 shadow-xl shadow-amber-500/20 transition cursor-pointer"
              >
                <Send className="w-4 h-4" />
                <span>{t('writing_submit_btn', 'إرسال وتقييم الخط الآن')}</span>
              </button>
            </div>
          </div>
        ) : (
          /* Evaluation & Preview Box */
          <div className="p-4 sm:p-5 rounded-2xl bg-slate-950 border border-emerald-500/35 space-y-3.5">
            {activeExercise.showResultsToStudents ? (
              <>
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
                          {t('writing_score_label', 'تقييم الخط والكتابة')}
                        </div>
                        <div className="text-sm sm:text-base font-black text-white">
                          {activeGrade || 'تم التقييم'}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`px-4 py-1.5 rounded-2xl font-mono text-lg font-black tabular-nums ${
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

                  <div className="w-full h-2 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        Number(activeScore) >= 80
                          ? 'bg-emerald-500'
                          : Number(activeScore) >= 60
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                      }`}
                      style={{
                        width: `${Math.max(4, Math.min(100, Number(activeScore || 0)))}%`,
                      }}
                    />
                  </div>
                </div>

                {activeFeedback && (
                  <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 text-xs text-slate-200 leading-relaxed font-bold">
                    {activeFeedback}
                  </div>
                )}

                {activeStrokeAdvice && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 font-bold flex items-start gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>{activeStrokeAdvice}</span>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-emerald-300 text-xs font-black">
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span>
                    {t('writing_submitted_hidden', 'تم إرسال كتابتك للمعلم بنجاح ✅')}
                  </span>
                </div>
                {canRetry && (
                  <div className="text-[11px] text-slate-400 font-bold">
                    ملاحظة: عرض الدرجة والتقييم للطالب مخفي حالياً من خيارات المعلم.
                  </div>
                )}
              </div>
            )}

            {activeSnapshot && (
              <div className="p-2 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5">
                <div className="text-[11px] font-bold text-slate-400">
                  {t('writing_your_board', 'لوحة كتابتك المرسلة:')}
                </div>
                <img
                  src={activeSnapshot}
                  alt={lesson.title}
                  className="w-full max-h-48 object-contain rounded-lg bg-[#fcfbf7] border border-slate-700"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {spokeSyncedLocal && (
                <span className="text-[10px] text-sky-400 font-bold">
                  ✓ تمت المزامنة مع spoke-2 (answers 4)
                </span>
              )}

              {canRetry && (
                <button
                  type="button"
                  onClick={handleRetryClick}
                  className="mr-auto px-4 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-500/40 text-amber-200 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    {t('writing_retry_btn', 'إعادة الكتابة لتحسين الخط')} ({retriesRemaining})
                  </span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </motion.div>
  );
}
