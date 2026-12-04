import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  CheckCircle2,
  XCircle,
  Volume2,
  Award,
  Sparkles,
  X,
  Maximize2,
  Minimize2,
  Send,
  Link2,
  Camera,
  Loader2,
  Clock,
  RefreshCw,
} from 'lucide-react';
import {
  LiveExerciseActiveState,
  LiveExerciseConnectionAttempt,
  LiveExerciseSubmissionRecord,
  SpokeMatchingPair,
} from '../types';
import {
  parseMatchingCardValue,
  parseMatchingQuestionBlocks,
  getMatchingQuestionPlainText,
  normalizeSpokeMediaUrl,
  renderMatchingSnapshotCanvasDataUrl,
} from '../lib/matchingExerciseUtils';
import { uploadImage, submitSpokeMatchingAnswerApi } from '../api';
import { submitLiveMatchingStudentResult } from '../lib/firebaseLiveService';

interface ShuffledCardItem {
  id: string;
  pairId: string;
  rawText: string;
  parsed: ReturnType<typeof parseMatchingCardValue>;
}

interface SvgLineCoord {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isCorrect: boolean;
}

interface LiveMatchingStudentCardProps {
  activeExercise: LiveExerciseActiveState;
  spokeWebhookUrl: string;
  studentName: string;
  sheetNumber: string;
  existingSubmission?: LiveExerciseSubmissionRecord | null;
}

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export default function LiveMatchingStudentCard({
  activeExercise,
  spokeWebhookUrl,
  studentName,
  sheetNumber,
  existingSubmission,
}: LiveMatchingStudentCardProps) {
  const [rightItems, setRightItems] = useState<ShuffledCardItem[]>([]);
  const [leftItems, setLeftItems] = useState<ShuffledCardItem[]>([]);
  const [selectedRightId, setSelectedRightId] = useState<string | null>(null);
  const [connections, setConnections] = useState<LiveExerciseConnectionAttempt[]>([]);
  const [svgLines, setSvgLines] = useState<SvgLineCoord[]>([]);
  const [wrongCount, setWrongCount] = useState(0);
  const [flashWrongPair, setFlashWrongPair] = useState<{ rightId: string; leftId: string } | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'info' | 'success' | 'error'; text: string } | null>(null);
  const [isCompletedLocal, setIsCompletedLocal] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [localResult, setLocalResult] = useState<{
    correctCount: number;
    wrongCount: number;
    percentage: number;
    formulaString: string;
    snapshotPreview?: string;
    snapshotUrl?: string;
    spokeSynced?: boolean;
  } | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);
  const [dismissedExitedRound, setDismissedExitedRound] = useState<string>(() => {
    try {
      return localStorage.getItem('liveExerciseDismissedExitRoundId') || '';
    } catch {
      return '';
    }
  });
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  const arenaRef = useRef<HTMLDivElement | null>(null);
  const rightRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const leftRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const autoClosedRoundsRef = useRef<Set<string>>(new Set());

  const questionBlocks = useMemo(
    () => parseMatchingQuestionBlocks(activeExercise.questionText),
    [activeExercise.questionText]
  );

  // Initialize shuffled cards on each new roundId
  useEffect(() => {
    const pairs: SpokeMatchingPair[] = activeExercise.pairs || [];
    const rList: ShuffledCardItem[] = pairs.map((p, idx) => ({
      id: `R_${p.id || idx}`,
      pairId: String(p.id || `pair_${idx}`),
      rawText: p.rightText,
      parsed: parseMatchingCardValue(p.rightText),
    }));
    const lList: ShuffledCardItem[] = pairs.map((p, idx) => ({
      id: `L_${p.id || idx}`,
      pairId: String(p.id || `pair_${idx}`),
      rawText: p.leftText,
      parsed: parseMatchingCardValue(p.leftText),
    }));

    setRightItems(shuffleArray(rList));
    setLeftItems(shuffleArray(lList));
    setSelectedRightId(null);
    setConnections([]);
    setSvgLines([]);
    setWrongCount(0);
    setFlashWrongPair(null);
    setFeedbackMsg(
      pairs.length > 0
        ? { type: 'info', text: 'اختر بطاقة من العمود الأيمن ثم صلها بما يطابقها في العمود الأيسر' }
        : null
    );
    setIsCompletedLocal(false);
    setIsSubmitting(false);
    setLocalResult(null);
    setIsMinimized(false);
  }, [activeExercise.roundId]);

  // Compute SVG connector coordinates safely
  const recomputeSvgLines = () => {
    const arenaEl = arenaRef.current;
    if (!arenaEl) return;
    const arenaRect = arenaEl.getBoundingClientRect();
    const lines: SvgLineCoord[] = [];

    connections.forEach((conn) => {
      const rEl = rightRefs.current[conn.rightId];
      const lEl = leftRefs.current[conn.leftId];
      if (!rEl || !lEl) return;
      const rRect = rEl.getBoundingClientRect();
      const lRect = lEl.getBoundingClientRect();

      // In RTL: right column is on the right side (its inner edge is rRect.left),
      // left column is on the left side (its inner edge is lRect.right).
      const x1 = rRect.left - arenaRect.left;
      const y1 = rRect.top + rRect.height / 2 - arenaRect.top;
      const x2 = lRect.right - arenaRect.left;
      const y2 = lRect.top + lRect.height / 2 - arenaRect.top;
      lines.push({ x1, y1, x2, y2, isCorrect: conn.isCorrect });
    });

    setSvgLines(lines);
  };

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      recomputeSvgLines();
    });
    window.addEventListener('resize', recomputeSvgLines);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', recomputeSvgLines);
    };
  }, [connections, rightItems, leftItems, isMinimized]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        try {
          audioRef.current.pause();
        } catch {}
      }
    };
  }, []);

  const isClosed = activeExercise?.status === 'closed';
  const effectiveSubmission = existingSubmission || (isCompletedLocal ? localResult : null);
  const alreadySubmitted = Boolean(effectiveSubmission);

  // When teacher closes the exercise, pause audio and auto-submit any incomplete/unanswered attempt as wrong
  useEffect(() => {
    if (!activeExercise || (activeExercise.status !== 'closed' && activeExercise.status !== 'exited')) return;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {}
    }

    if (
      activeExercise.status === 'closed' &&
      activeExercise.roundId &&
      !alreadySubmitted &&
      !isSubmitting &&
      !autoClosedRoundsRef.current.has(activeExercise.roundId) &&
      studentName.trim()
    ) {
      autoClosedRoundsRef.current.add(activeExercise.roundId);
      const totalPairs = Math.max(1, (activeExercise.pairs || []).length);
      const correctCount = connections.filter((c) => c.isCorrect).length;
      const unconnectedCount = Math.max(0, totalPairs - connections.length);
      const finalWrong = wrongCount + unconnectedCount;
      const percentage =
        connections.length > 0 ? Math.round((correctCount / totalPairs) * 100) : 0;
      const formulaString =
        connections.length > 0
          ? `(${totalPairs} - ${correctCount} صحيح - ${finalWrong} خطأ = ${percentage}%) — لم يُكمل قبل الإغلاق`
          : `(${totalPairs} - 0 صحيح - ${totalPairs} خطأ = 0%) — لم يُجب قبل الإغلاق`;

      submitLiveMatchingStudentResult({
        roundId: activeExercise.roundId,
        studentName,
        sheetNumber,
        subjectName: activeExercise.subjectName,
        exerciseNumber: activeExercise.exerciseNumber,
        totalPairs,
        correctCount,
        wrongCount: finalWrong,
        percentage,
        formulaString,
        spokeSynced: false,
      }).catch(() => {});
    }
  }, [activeExercise?.status, activeExercise?.roundId, alreadySubmitted, isSubmitting]);

  // Auto-dismiss active exited notice after 10s & ignore stale exits from old sessions
  useEffect(() => {
    if (!activeExercise || activeExercise.status !== 'exited' || !activeExercise.roundId) return;
    const exitedAt = activeExercise.exitedAt || 0;
    const isFresh = exitedAt > 0 && Date.now() - exitedAt <= 60_000;
    if (!isFresh) {
      setDismissedExitedRound(activeExercise.roundId);
      try {
        localStorage.setItem('liveExerciseDismissedExitRoundId', activeExercise.roundId);
      } catch {}
      return;
    }
    const timer = setTimeout(() => {
      setDismissedExitedRound(activeExercise.roundId);
      try {
        localStorage.setItem('liveExerciseDismissedExitRoundId', activeExercise.roundId);
      } catch {}
    }, 10_000);
    return () => clearTimeout(timer);
  }, [activeExercise?.status, activeExercise?.roundId, activeExercise?.exitedAt]);

  if (!activeExercise || activeExercise.status === 'idle' || activeExercise.status === 'closed') {
    return null;
  }

  if (activeExercise.status === 'exited') {
    const isFreshExit = Boolean(activeExercise.exitedAt && Date.now() - activeExercise.exitedAt <= 60_000);
    if (!isFreshExit || dismissedExitedRound === activeExercise.roundId) return null;
    return (
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-4 p-4 rounded-3xl bg-slate-900 border border-teal-500/40 shadow-xl flex items-center justify-between gap-3"
        dir="rtl"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-400 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-black text-white">شكراً لمشاركتكم في تمرين الوصل!</div>
            <div className="text-xs text-slate-400">
              تم إغلاق التمرين وحفظ النتائج. يمكنك متابعة البث المباشر الآن.
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setDismissedExitedRound(activeExercise.roundId);
            try {
              localStorage.setItem('liveExerciseDismissedExitRoundId', activeExercise.roundId);
            } catch {}
          }}
          className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
          title="إخفاء"
        >
          <X className="w-4 h-4" />
        </button>
      </motion.div>
    );
  }

  const speakFallbackText = (text?: string) => {
    const clean = String(text || '').trim();
    if (!clean || typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = /[\u0600-\u06FF]/.test(clean) ? 'ar-SA' : 'en-US';
      utter.rate = 0.92;
      window.speechSynthesis.speak(utter);
      return true;
    } catch {
      return false;
    }
  };

  const playCardAudio = (rawUrl: string, e: React.SyntheticEvent, fallbackText?: string) => {
    e.stopPropagation();
    e.preventDefault();
    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {}
    }
    const resolved = normalizeSpokeMediaUrl(rawUrl, 'audio');
    if (!resolved) {
      speakFallbackText(fallbackText);
      return;
    }
    const audio = new Audio(resolved);
    audio.preload = 'auto';
    audioRef.current = audio;
    audio.onerror = () => {
      speakFallbackText(fallbackText);
    };
    audio.play().catch(() => {
      speakFallbackText(fallbackText);
    });
  };

  const finalizeAndSubmit = async (
    finalConnections: LiveExerciseConnectionAttempt[],
    finalWrongCount: number
  ) => {
    if (isSubmitting || alreadySubmitted) return;
    setIsCompletedLocal(true);
    setIsSubmitting(true);

    const totalPairs = Math.max(1, (activeExercise.pairs || []).length);
    const finalCorrect = finalConnections.filter((c) => c.isCorrect).length;

    let percentage = 0;
    let formulaString = '';
    if (activeExercise.lockOnMistake) {
      percentage = Math.round((finalCorrect / totalPairs) * 100);
      formulaString = `(${totalPairs} - ${finalCorrect} صحيح - ${finalWrongCount} خطأ = ${percentage}%)`;
    } else {
      const totalAttempts = Math.max(totalPairs, finalCorrect + finalWrongCount);
      percentage = Math.round((finalCorrect / Math.max(1, totalAttempts)) * 100);
      formulaString = `(${totalPairs} - الصحيح ${finalCorrect} - أخطاء المحاولات ${finalWrongCount} = ${percentage}%)`;
    }

    let snapshotPreview = '';
    let snapshotUrl = '';
    let spokeSynced = false;

    try {
      // 1. Render JPEG scorecard snapshot & upload to Drive if enabled
      if (activeExercise.captureSnapshot) {
        const snap = renderMatchingSnapshotCanvasDataUrl({
          studentName,
          sheetNumber,
          subjectName: activeExercise.subjectName,
          exerciseNumber: activeExercise.exerciseNumber,
          questionText: activeExercise.questionText,
          correctCount: finalCorrect,
          wrongCount: finalWrongCount,
          totalPairs,
          percentage,
          formulaString,
          connections: finalConnections,
        });
        if (snap) {
          snapshotPreview = snap.dataUrl;
          try {
            const uploadRes = await uploadImage({
              base64Data: snap.base64Data,
              mimeType: snap.mimeType,
              word: `تمرين_${activeExercise.subjectName}_${activeExercise.exerciseNumber}`,
              username: studentName,
              sheet_number: sheetNumber || 'guest',
              comment: `Live-Matching-${activeExercise.roundId}`,
            });
            if (uploadRes && (uploadRes.url || uploadRes.fileUrl || uploadRes.link)) {
              snapshotUrl = String(uploadRes.url || uploadRes.fileUrl || uploadRes.link);
            }
          } catch (uploadErr) {
            console.warn('Snapshot Drive upload optional fallback:', uploadErr);
          }
        }
      }

      // 2. Sync to spoke-2 answers 2 if enabled & student has sheetNumber
      if (activeExercise.syncToSpoke2 && sheetNumber.trim()) {
        try {
          const spokeRes = await submitSpokeMatchingAnswerApi(spokeWebhookUrl, {
            studentId: sheetNumber.trim(),
            studentName,
            subjectName: activeExercise.subjectName,
            exerciseNumber: activeExercise.exerciseNumber,
            formulaString,
            percentage,
          });
          spokeSynced = Boolean(spokeRes.success);
        } catch {}
      }

      // 3. Always save live result in Firestore so Teacher Monitor & Sheet summary see it immediately
      await submitLiveMatchingStudentResult({
        roundId: activeExercise.roundId,
        studentName,
        sheetNumber,
        subjectName: activeExercise.subjectName,
        exerciseNumber: activeExercise.exerciseNumber,
        totalPairs,
        correctCount: finalCorrect,
        wrongCount: finalWrongCount,
        percentage,
        formulaString,
        snapshotUrl: snapshotUrl || undefined,
        // Avoid bloating Firestore docs; keep tiny preview or Drive link
        snapshotPreview: !snapshotUrl && snapshotPreview.length < 180000 ? snapshotPreview : undefined,
        spokeSynced,
      });

      setLocalResult({
        correctCount: finalCorrect,
        wrongCount: finalWrongCount,
        percentage,
        formulaString,
        snapshotPreview,
        snapshotUrl,
        spokeSynced,
      });
      setFeedbackMsg({
        type: 'success',
        text: 'تم تسليم إجابتك وتوثيقها للمعلم بنجاح!',
      });
    } catch (err) {
      console.error('Submit live matching error:', err);
      setFeedbackMsg({
        type: 'error',
        text: 'حدث خطأ أثناء إرسال النتيجة، يرجى المحاولة مرة أخرى.',
      });
      setIsCompletedLocal(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isRightConnected = (rId: string) => connections.some((c) => c.rightId === rId);
  const isLeftConnected = (lId: string) => connections.some((c) => c.leftId === lId);

  const handleRightTap = (item: ShuffledCardItem) => {
    if (isClosed || alreadySubmitted || isSubmitting) return;
    if (isRightConnected(item.id) && !activeExercise.allowSmartReassign) return;
    setSelectedRightId((prev) => (prev === item.id ? null : item.id));
    setFeedbackMsg({ type: 'info', text: 'الآن انقر على البطاقة المطابقة في العمود الأيسر 👈' });
  };

  const handleLeftTap = (item: ShuffledCardItem) => {
    if (isClosed || alreadySubmitted || isSubmitting) return;
    if (!selectedRightId) {
      setFeedbackMsg({ type: 'info', text: 'اختر أولاً بطاقة من العمود الأيمن 👉' });
      return;
    }
    if (isLeftConnected(item.id) && !activeExercise.allowSmartReassign) return;

    const rItem = rightItems.find((r) => r.id === selectedRightId);
    if (!rItem) return;

    const correctPair = activeExercise.pairs.find(
      (p, idx) => String(p.id || `pair_${idx}`) === rItem.pairId
    );
    const isCorrect = rItem.pairId === item.pairId;

    const cleanedConnections = activeExercise.allowSmartReassign
      ? connections.filter((c) => c.rightId !== rItem.id && c.leftId !== item.id)
      : connections;

    if (isCorrect) {
      const nextConns: LiveExerciseConnectionAttempt[] = [
        ...cleanedConnections,
        {
          rightId: rItem.id,
          leftId: item.id,
          isCorrect: true,
          rightText: rItem.rawText,
          leftText: item.rawText,
          correctLeftText: correctPair?.leftText || item.rawText,
        },
      ];
      setConnections(nextConns);
      setSelectedRightId(null);

      setFeedbackMsg(
        activeExercise.showMistakeFeedback
          ? { type: 'success', text: '✓ أحسنت! مطابقة صحيحة.' }
          : { type: 'info', text: 'تم التوصيل بنجاح، واصل بقية البطاقات.' }
      );

      const allConnected = nextConns.length >= (activeExercise.pairs || []).length;
      const allCorrect = nextConns.filter((c) => c.isCorrect).length >= (activeExercise.pairs || []).length;
      if ((activeExercise.lockOnMistake || !activeExercise.showMistakeFeedback) ? allConnected : allCorrect) {
        finalizeAndSubmit(nextConns, wrongCount);
      }
    } else {
      const nextWrong = wrongCount + 1;
      setWrongCount(nextWrong);

      const keepWrongLine =
        activeExercise.lockOnMistake ||
        !activeExercise.showMistakeFeedback ||
        activeExercise.allowSmartReassign;

      if (keepWrongLine) {
        const nextConns: LiveExerciseConnectionAttempt[] = [
          ...cleanedConnections,
          {
            rightId: rItem.id,
            leftId: item.id,
            isCorrect: false,
            rightText: rItem.rawText,
            leftText: item.rawText,
            correctLeftText: correctPair?.leftText || '',
          },
        ];
        setConnections(nextConns);
        setSelectedRightId(null);

        if (activeExercise.showMistakeFeedback) {
          setFeedbackMsg({
            type: 'error',
            text: activeExercise.lockOnMistake
              ? '❌ إجابة غير صحيحة! تم تثبيت هذا التوصيل.'
              : '❌ غير مطابق! يمكنك إعادة اختيار البطاقة وتصحيح التوصيل.',
          });
        } else {
          setFeedbackMsg({ type: 'info', text: 'تم التوصيل، واصل بقية البطاقات.' });
        }

        if (
          (activeExercise.lockOnMistake || !activeExercise.showMistakeFeedback) &&
          nextConns.length >= (activeExercise.pairs || []).length
        ) {
          finalizeAndSubmit(nextConns, nextWrong);
        }
      } else {
        setFlashWrongPair({ rightId: rItem.id, leftId: item.id });
        setFeedbackMsg({ type: 'error', text: '❌ إجابة غير مطابقة، حاول مرة أخرى!' });
        setTimeout(() => {
          setFlashWrongPair(null);
          setSelectedRightId(null);
        }, 650);
      }
    }
  };

  // Minimized pill so student can watch video / PDF freely once done
  if (isMinimized) {
    return (
      <div
        className="mb-4 px-4 py-2.5 rounded-2xl bg-teal-500/10 border border-teal-500/35 flex items-center justify-between gap-2 text-xs"
        dir="rtl"
      >
        <div className="flex items-center gap-2 text-teal-300 font-bold truncate">
          <Link2 className="w-4 h-4 shrink-0" />
          <span className="truncate">
            تمرين الوصل: {activeExercise.subjectName} —{' '}
            {alreadySubmitted
              ? `تم التسليم (${effectiveSubmission?.percentage ?? 0}%)`
              : 'مفتوح الآن'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer shrink-0 flex items-center gap-1"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span>فتح</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-4 p-4 sm:p-5 rounded-3xl bg-slate-900 border-2 border-teal-500/50 shadow-2xl space-y-4 text-right"
        dir="rtl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-black">
              <span className="inline-flex items-center gap-1.5 text-teal-400">
                <Link2 className="w-4 h-4" />
                <span>{isClosed ? 'تم إغلاق التمرين' : 'تمرين تفاعلي مباشر — الوصل والمطابقة'}</span>
              </span>
              {activeExercise.subjectName && (
                <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-amber-300 border border-slate-700">
                  {activeExercise.subjectName} (ت{activeExercise.exerciseNumber})
                </span>
              )}
            </div>
            <h4 className="text-sm sm:text-base font-black text-white leading-snug">
              {getMatchingQuestionPlainText(activeExercise.questionText)}
            </h4>
          </div>

          <button
            type="button"
            onClick={() => setIsMinimized(true)}
            className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white cursor-pointer shrink-0"
            title="تصغير مؤقت لمتابعة البث"
          >
            <Minimize2 className="w-4 h-4" />
          </button>
        </div>

        {/* Optional Question Media Blocks (image / audio attached inside Col 1) */}
        {questionBlocks.some((b) => b.type !== 'text') && (
          <div className="flex flex-wrap items-center gap-3 p-3 rounded-2xl bg-slate-950/70 border border-slate-800">
            {questionBlocks.map((block, bIdx) => {
              if (block.type === 'image') {
                const imgSrc = normalizeSpokeMediaUrl(block.value, 'image');
                return (
                  <img
                    key={bIdx}
                    src={imgSrc}
                    alt="صورة السؤال"
                    onClick={() => setPreviewImageUrl(imgSrc)}
                    className="h-20 w-auto rounded-xl border border-slate-700 object-cover cursor-zoom-in"
                  />
                );
              }
              if (block.type === 'audio') {
                return (
                  <button
                    key={bIdx}
                    type="button"
                    onClick={(e) => playCardAudio(block.value, e, block.label || getMatchingQuestionPlainText(activeExercise.questionText))}
                    className="px-3 py-2 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Volume2 className="w-4 h-4" />
                    <span>{block.label ? `استماع: ${block.label}` : 'استماع للسؤال'}</span>
                  </button>
                );
              }
              return null;
            })}
          </div>
        )}

        {/* Result Banner if Completed/Submitted */}
        {alreadySubmitted && effectiveSubmission && (
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-emerald-300 font-black text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                <span>تم إرسال حلك للمعلم بنجاح!</span>
              </div>
              {activeExercise.showResultsToStudents && (
                <span className="px-3 py-1 rounded-xl bg-emerald-600 text-white font-mono text-sm font-black">
                  {effectiveSubmission.percentage}%
                </span>
              )}
            </div>

            {activeExercise.showResultsToStudents && (
              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-2">
                <span className="font-mono bg-slate-950/70 px-2.5 py-1 rounded-lg border border-slate-800">
                  {effectiveSubmission.formulaString}
                </span>
                {effectiveSubmission.spokeSynced && (
                  <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30 font-bold">
                    ✓ متزامن مع answers 2
                  </span>
                )}
                {(effectiveSubmission.snapshotUrl || effectiveSubmission.snapshotPreview) && (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewImageUrl(
                        effectiveSubmission.snapshotPreview || effectiveSubmission.snapshotUrl || null
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold flex items-center gap-1 cursor-pointer hover:bg-amber-500/25"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>عرض صورة النتيجة</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Closed without submission notice */}
        {isClosed && !alreadySubmitted && (
          <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 shrink-0" />
              <span>أغلق المعلم وقت هذا التمرين الآن.</span>
            </div>
            {connections.length > 0 && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => finalizeAndSubmit(connections, wrongCount)}
                className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-black text-xs cursor-pointer"
              >
                حفظ ما تم توصيله
              </button>
            )}
          </div>
        )}

        {/* Guidance feedback strip */}
        {!alreadySubmitted && feedbackMsg && (
          <div
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-2 ${
              feedbackMsg.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : feedbackMsg.type === 'error'
                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                : 'bg-slate-800/80 border-slate-700 text-slate-300'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{feedbackMsg.text}</span>
          </div>
        )}

        {/* Interactive Matching Arena (2 columns + SVG lines) */}
        {!alreadySubmitted && (
          <div ref={arenaRef} className="relative select-none">
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible"
              aria-hidden="true"
            >
              {svgLines.map((line, idx) => {
                const dx = Math.abs(line.x2 - line.x1) * 0.45;
                const pathD = `M ${line.x1} ${line.y1} C ${line.x1 - dx} ${line.y1}, ${line.x2 + dx} ${line.y2}, ${line.x2} ${line.y2}`;
                const strokeColor = !activeExercise.showMistakeFeedback
                  ? '#38bdf8'
                  : line.isCorrect
                  ? '#10b981'
                  : '#f43f5e';
                return (
                  <path
                    key={idx}
                    d={pathD}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={3}
                    strokeLinecap="round"
                  />
                );
              })}
            </svg>

            <div className="grid grid-cols-2 gap-6 sm:gap-12 relative z-20">
              {/* Right Column (in RTL, first grid column sits on the right) */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-black text-slate-400 text-center">العمود الأيمن</div>
                {rightItems.map((item) => {
                  const conn = connections.find((c) => c.rightId === item.id);
                  const isSelected = selectedRightId === item.id;
                  const isFlashingWrong = flashWrongPair?.rightId === item.id;

                  let cardClass =
                    'bg-slate-950/80 border-slate-700 hover:border-teal-400 text-slate-100';
                  if (isFlashingWrong) {
                    cardClass = 'bg-rose-600/25 border-rose-500 text-rose-200 animate-pulse';
                  } else if (conn) {
                    cardClass = !activeExercise.showMistakeFeedback
                      ? 'bg-sky-500/15 border-sky-400 text-sky-200'
                      : conn.isCorrect
                      ? 'bg-emerald-500/15 border-emerald-500 text-emerald-200'
                      : 'bg-rose-500/15 border-rose-500 text-rose-200';
                  } else if (isSelected) {
                    cardClass = 'bg-teal-500/20 border-teal-400 ring-2 ring-teal-400/50 text-white';
                  }

                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        rightRefs.current[item.id] = el;
                      }}
                      type="button"
                      disabled={isClosed || isSubmitting}
                      onClick={() => handleRightTap(item)}
                      className={`w-full min-h-[54px] p-2.5 rounded-2xl border-2 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.98] ${cardClass}`}
                    >
                      {item.parsed.type === 'image' && (
                        <img
                          src={normalizeSpokeMediaUrl(item.parsed.mediaUrl, 'image')}
                          alt={item.parsed.text || 'صورة'}
                          className="h-12 w-12 rounded-xl object-cover border border-slate-700 shrink-0"
                        />
                      )}
                      {item.parsed.type === 'audio' && (
                        <span
                          role="button"
                          tabIndex={0}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => playCardAudio(item.parsed.mediaUrl, e, item.parsed.text)}
                          className="p-1.5 rounded-lg bg-indigo-500/25 text-indigo-300 hover:bg-indigo-500/40 shrink-0 cursor-pointer"
                          title="تشغيل الصوت"
                        >
                          <Volume2 className="w-4 h-4" />
                        </span>
                      )}
                      {(item.parsed.text || item.parsed.type === 'text') && (
                        <span className="break-words text-center">{item.parsed.text}</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Left Column */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-black text-slate-400 text-center">العمود الأيسر</div>
                {leftItems.map((item) => {
                  const conn = connections.find((c) => c.leftId === item.id);
                  const isFlashingWrong = flashWrongPair?.leftId === item.id;

                  let cardClass =
                    'bg-slate-950/80 border-slate-700 hover:border-amber-400 text-slate-100';
                  if (isFlashingWrong) {
                    cardClass = 'bg-rose-600/25 border-rose-500 text-rose-200 animate-pulse';
                  } else if (conn) {
                    cardClass = !activeExercise.showMistakeFeedback
                      ? 'bg-sky-500/15 border-sky-400 text-sky-200'
                      : conn.isCorrect
                      ? 'bg-emerald-500/15 border-emerald-500 text-emerald-200'
                      : 'bg-rose-500/15 border-rose-500 text-rose-200';
                  }

                  return (
                    <button
                      key={item.id}
                      ref={(el) => {
                        leftRefs.current[item.id] = el;
                      }}
                      type="button"
                      disabled={isClosed || isSubmitting}
                      onClick={() => handleLeftTap(item)}
                      className={`w-full min-h-[54px] p-2.5 rounded-2xl border-2 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.98] ${cardClass}`}
                    >
                      {item.parsed.type === 'image' && (
                        <img
                          src={normalizeSpokeMediaUrl(item.parsed.mediaUrl, 'image')}
                          alt={item.parsed.text || 'صورة'}
                          className="h-12 w-12 rounded-xl object-cover border border-slate-700 shrink-0"
                        />
                      )}
                      {item.parsed.type === 'audio' && (
                        <span
                          role="button"
                          tabIndex={0}
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => playCardAudio(item.parsed.mediaUrl, e, item.parsed.text)}
                          className="p-1.5 rounded-lg bg-indigo-500/25 text-indigo-300 hover:bg-indigo-500/40 shrink-0 cursor-pointer"
                          title="تشغيل الصوت"
                        >
                          <Volume2 className="w-4 h-4" />
                        </span>
                      )}
                      {(item.parsed.text || item.parsed.type === 'text') && (
                        <span className="break-words text-center">{item.parsed.text}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Footer action strip */}
            <div className="mt-4 pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-slate-400 font-bold flex items-center gap-3">
                <span>
                  المُوصّل: {connections.length} / {(activeExercise.pairs || []).length}
                </span>
                {wrongCount > 0 && activeExercise.showMistakeFeedback && (
                  <span className="text-rose-400 flex items-center gap-1">
                    <XCircle className="w-3.5 h-3.5" />
                    أخطاء: {wrongCount}
                  </span>
                )}
              </div>

              {connections.length >= (activeExercise.pairs || []).length && !isClosed && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => finalizeAndSubmit(connections, wrongCount)}
                  className="px-4 py-2 rounded-xl bg-teal-500 hover:bg-teal-400 text-slate-950 font-black flex items-center gap-1.5 cursor-pointer shadow-lg shadow-teal-500/20"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>{isSubmitting ? 'جاري التوثيق والإرسال...' : 'إرسال وتوثيق الحل'}</span>
                </button>
              )}

              {connections.length > 0 && !activeExercise.lockOnMistake && !isClosed && (
                <button
                  type="button"
                  onClick={() => {
                    setConnections([]);
                    setSelectedRightId(null);
                    setFeedbackMsg({ type: 'info', text: 'تم مسح التوصيلات لإعادة الترتيب.' });
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>إعادة التوصيل</span>
                </button>
              )}
            </div>
          </div>
        )}
      </motion.div>

      {/* Image Preview Modal */}
      <AnimatePresence>
        {previewImageUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setPreviewImageUrl(null)}
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="relative max-w-2xl w-full bg-slate-900 border border-slate-700 rounded-2xl p-3"
            >
              <button
                type="button"
                onClick={() => setPreviewImageUrl(null)}
                className="absolute top-3 left-3 p-1.5 rounded-xl bg-slate-800 hover:bg-rose-600 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={previewImageUrl}
                alt="معاينة الصورة"
                className="w-full max-h-[80vh] object-contain rounded-xl"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
