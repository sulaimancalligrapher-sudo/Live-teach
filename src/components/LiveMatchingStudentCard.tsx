import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  CheckCircle2,
  XCircle,
  Volume2,
  Pause,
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
  resolveExerciseStudentVisibility,
} from '../types';
import {
  parseMatchingCardValue,
  parseMatchingQuestionBlocks,
  getMatchingQuestionPlainText,
  normalizeSpokeMediaUrl,
  getAlternativeSpokeAudioUrls,
  renderMatchingSnapshotCanvasDataUrl,
} from '../lib/matchingExerciseUtils';
import { decodeWebmOrOggToAudioBuffer } from '../lib/webmOpusDecoder';
import { uploadImage, submitSpokeMatchingAnswerApi } from '../api';
import { submitLiveMatchingStudentResult } from '../lib/firebaseLiveService';
import { useLanguage } from '../translations';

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

export default function LiveMatchingStudentCard({
  activeExercise,
  spokeWebhookUrl,
  studentName,
  sheetNumber,
  existingSubmission,
}: LiveMatchingStudentCardProps) {
  const { language, t } = useLanguage();
  const isRtl = language === 'ar';
  const uiDir = isRtl ? 'rtl' : 'ltr';

  const [rightItems, setRightItems] = useState<ShuffledCardItem[]>([]);
  const [leftItems, setLeftItems] = useState<ShuffledCardItem[]>([]);
  const [selectedRightId, setSelectedRightId] = useState<string | null>(null);
  const [connections, setConnections] = useState<LiveExerciseConnectionAttempt[]>([]);
  const [svgLines, setSvgLines] = useState<SvgLineCoord[]>([]);
  const [wrongCount, setWrongCount] = useState(0);
  const [flashWrongPair, setFlashWrongPair] = useState<{ rightId: string; leftId: string } | null>(null);
  const [feedbackKey, setFeedbackKey] = useState<{ type: 'info' | 'success' | 'error'; key: string } | null>(null);
  const [playingAudioKey, setPlayingAudioKey] = useState<string | null>(null);
  const [loadingAudioKey, setLoadingAudioKey] = useState<string | null>(null);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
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
  const [dismissedClosedRound, setDismissedClosedRound] = useState<string>(() => {
    try {
      return localStorage.getItem('liveMatchingDismissedClosedRoundId') || '';
    } catch {
      return '';
    }
  });
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  const arenaRef = useRef<HTMLDivElement | null>(null);
  const rightRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const leftRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioPlayTokenRef = useRef<number>(0);
  const autoClosedRoundsRef = useRef<Set<string>>(new Set());

  const questionBlocks = useMemo(
    () => parseMatchingQuestionBlocks(activeExercise.questionText),
    [activeExercise.questionText]
  );

  const translatedQuestionHeading = useMemo(() => {
    const textParts = questionBlocks.filter((b) => b.type === 'text').map((b) => b.value);
    if (textParts.length > 0) return textParts.join(' — ');
    const hasImg = questionBlocks.some((b) => b.type === 'image');
    const hasAud = questionBlocks.some((b) => b.type === 'audio');
    if (hasImg && hasAud) return t('matching_q_multimedia', 'سؤال مصوّر ومسموع (صورة + صوت)');
    if (hasImg) return t('matching_q_image', 'سؤال بالصورة');
    if (hasAud) return t('matching_q_audio', 'سؤال صوتي');
    return getMatchingQuestionPlainText(activeExercise.questionText);
  }, [questionBlocks, activeExercise.questionText, language]);

  const stopAnyAudio = () => {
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
    setPlayingAudioKey(null);
    setLoadingAudioKey(null);
  };

  // Initialize shuffled cards on each new roundId
  useEffect(() => {
    stopAnyAudio();
    setAudioNotice(null);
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
    setFeedbackKey(
      pairs.length > 0
        ? { type: 'info', key: 'matching_guide_initial' }
        : null
    );
    setIsCompletedLocal(false);
    setIsSubmitting(false);
    setLocalResult(null);
    setIsMinimized(false);
  }, [activeExercise.roundId]);

  // Compute SVG connector coordinates safely for both RTL and LTR grids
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

      const firstIsLeft = rRect.left < lRect.left;
      const x1 = (firstIsLeft ? rRect.right : rRect.left) - arenaRect.left;
      const y1 = rRect.top + rRect.height / 2 - arenaRect.top;
      const x2 = (firstIsLeft ? lRect.left : lRect.right) - arenaRect.left;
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
  }, [connections, rightItems, leftItems, isMinimized, language]);

  useEffect(() => {
    return () => {
      stopAnyAudio();
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
    };
  }, []);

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
  const effectiveSubmission = existingSubmission || (isCompletedLocal ? localResult : null);
  const alreadySubmitted = Boolean(effectiveSubmission);

  useEffect(() => {
    if (activeExercise?.exerciseType !== 'matching') return;
    if ((isClosed && visibility.keepClosedResultOpen) || visibility.isRevealed) {
      if (isMinimized) setIsMinimized(false);
    }
  }, [activeExercise?.exerciseType, isClosed, visibility.keepClosedResultOpen, visibility.isRevealed]);

  // When teacher closes the exercise, pause audio and auto-submit any incomplete/unanswered attempt as wrong
  useEffect(() => {
    if (!activeExercise || (activeExercise.status !== 'closed' && activeExercise.status !== 'exited')) return;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {}
    }

    if (
      activeExercise.exerciseType === 'matching' &&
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
        exerciseType: 'matching',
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
  }, [activeExercise?.status, activeExercise?.roundId, activeExercise?.exerciseType, alreadySubmitted, isSubmitting]);

  // Auto-dismiss active exited notice after 10s & ignore stale exits from old sessions
  useEffect(() => {
    if (!activeExercise || activeExercise.exerciseType !== 'matching' || activeExercise.status !== 'exited' || !activeExercise.roundId) return;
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
  }, [activeExercise?.status, activeExercise?.roundId, activeExercise?.exitedAt, activeExercise?.exerciseType]);

  if (
    !activeExercise ||
    activeExercise.exerciseType !== 'matching' ||
    activeExercise.status === 'idle' ||
    (isClosed && (!visibility.keepClosedResultOpen || dismissedClosedRound === activeExercise.roundId))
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
        className="mb-4 p-4 rounded-3xl bg-slate-900 border border-teal-500/40 shadow-xl flex items-center justify-between gap-3 text-start"
        dir={uiDir}
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-teal-500/15 text-teal-400 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-black text-white">
              {t('matching_thank_title', 'شكراً لمشاركتكم في تمرين الوصل!')}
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
              localStorage.setItem('liveExerciseDismissedExitRoundId', activeExercise.roundId);
            } catch {}
          }}
          className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
          title={t('matching_hide_btn', 'إخفاء')}
        >
          <X className="w-4 h-4" />
        </button>
      </motion.div>
    );
  }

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

  const speakFallbackText = (text?: string) => {
    const clean = String(text || '').trim();
    if (!clean || typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(clean);
      utter.lang = /[\u0600-\u06FF]/.test(clean)
        ? 'ar-SA'
        : /[\u0E00-\u0E7F]/.test(clean)
        ? 'th-TH'
        : 'en-US';
      utter.rate = 0.92;
      window.speechSynthesis.speak(utter);
      return true;
    } catch {
      return false;
    }
  };

  const tryPlayHtmlAudio = (src: string, token: number, audioKey: string): Promise<boolean> => {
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
          cleanup();
          resolve(false);
        }
      }, 10000);

      const cleanup = () => {
        clearTimeout(timer);
        audio.onplaying = null;
        audio.onended = null;
        audio.onerror = null;
      };

      audio.onplaying = () => {
        if (audioPlayTokenRef.current !== token) {
          audio.pause();
          return;
        }
        setLoadingAudioKey(null);
        setPlayingAudioKey(audioKey);
      };

      audio.onended = () => {
        if (audioPlayTokenRef.current === token) {
          setPlayingAudioKey((curr) => (curr === audioKey ? null : curr));
        }
      };

      audio.onerror = () => {
        if (!settled) {
          settled = true;
          cleanup();
          resolve(false);
        }
      };

      audio
        .play()
        .then(() => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            setLoadingAudioKey(null);
            setPlayingAudioKey(audioKey);
            resolve(true);
          }
        })
        .catch(() => {
          if (!settled) {
            settled = true;
            cleanup();
            resolve(false);
          }
        });
    });
  };

  const tryPlayViaWebAudio = async (
    src: string,
    ctx: AudioContext | null,
    token: number,
    audioKey: string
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
          setPlayingAudioKey((curr) => (curr === audioKey ? null : curr));
        }
        activeSourceRef.current = null;
      };
      activeSourceRef.current = source;
      source.start(0);
      setLoadingAudioKey(null);
      setPlayingAudioKey(audioKey);
      return true;
    } catch {
      return false;
    }
  };

  const playCardAudio = async (
    rawUrl: string,
    audioKey: string,
    e: React.SyntheticEvent,
    fallbackText?: string
  ) => {
    e.stopPropagation();
    e.preventDefault();

    const wasSamePlaying = playingAudioKey === audioKey || loadingAudioKey === audioKey;
    stopAnyAudio();
    setAudioNotice(null);
    if (wasSamePlaying) return;

    const ctx = unlockAudioEngine();
    const token = audioPlayTokenRef.current;
    const preferWav = isSafariOrWebmUnsupported();
    const candidates = getAlternativeSpokeAudioUrls(rawUrl, preferWav);

    if (candidates.length === 0) {
      if (!speakFallbackText(fallbackText)) {
        setAudioNotice(t('matching_audio_error', 'تعذر تشغيل الملف الصوتي في هذا المتصفح، يرجى المحاولة مرة أخرى.'));
      }
      return;
    }

    setLoadingAudioKey(audioKey);

    // 1. Direct HTMLAudioElement attempt with preferred format first (WAV on Safari/iOS, native proxy elsewhere)
    for (const candidateUrl of candidates) {
      if (audioPlayTokenRef.current !== token) return;
      const ok = await tryPlayHtmlAudio(candidateUrl, token, audioKey);
      if (ok) return;
    }

    // 2. WebAudio decoded buffer fallback (works on iOS even after async fetch because AudioContext was unlocked on click)
    for (const candidateUrl of candidates) {
      if (audioPlayTokenRef.current !== token) return;
      const ok = await tryPlayViaWebAudio(candidateUrl, ctx, token, audioKey);
      if (ok) return;
    }

    if (audioPlayTokenRef.current !== token) return;
    setLoadingAudioKey(null);
    setPlayingAudioKey(null);

    if (!speakFallbackText(fallbackText)) {
      setAudioNotice(t('matching_audio_error', 'تعذر تشغيل الملف الصوتي في هذا المتصفح، يرجى المحاولة مرة أخرى.'));
    }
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
      setFeedbackKey({ type: 'success', key: 'matching_submitted_success' });
    } catch (err) {
      console.error('Submit live matching error:', err);
      setFeedbackKey({ type: 'error', key: 'matching_submit_error' });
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
    setFeedbackKey({ type: 'info', key: 'matching_guide_pick_left' });
  };

  const handleLeftTap = (item: ShuffledCardItem) => {
    if (isClosed || alreadySubmitted || isSubmitting) return;
    if (!selectedRightId) {
      setFeedbackKey({ type: 'info', key: 'matching_guide_pick_right' });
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

      setFeedbackKey(
        activeExercise.showMistakeFeedback
          ? { type: 'success', key: 'matching_correct_feedback' }
          : { type: 'info', key: 'matching_connected_continue' }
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
          setFeedbackKey({
            type: 'error',
            key: activeExercise.lockOnMistake ? 'matching_wrong_locked' : 'matching_wrong_reassign',
          });
        } else {
          setFeedbackKey({ type: 'info', key: 'matching_connected_continue' });
        }

        if (
          (activeExercise.lockOnMistake || !activeExercise.showMistakeFeedback) &&
          nextConns.length >= (activeExercise.pairs || []).length
        ) {
          finalizeAndSubmit(nextConns, nextWrong);
        }
      } else {
        setFlashWrongPair({ rightId: rItem.id, leftId: item.id });
        setFeedbackKey({ type: 'error', key: 'matching_wrong_retry' });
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
        dir={uiDir}
      >
        <div className="flex items-center gap-2 text-teal-300 font-bold truncate">
          <Link2 className="w-4 h-4 shrink-0" />
          <span className="truncate">
            {t('matching_pill_prefix', 'تمرين الوصل:')} {activeExercise.subjectName} —{' '}
            {alreadySubmitted
              ? `${t('matching_submitted_pct', 'تم التسليم')} (${effectiveSubmission?.percentage ?? 0}%)`
              : t('matching_open_now', 'مفتوح الآن')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold cursor-pointer shrink-0 flex items-center gap-1"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span>{t('matching_open_btn', 'فتح')}</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-4 p-4 sm:p-5 rounded-3xl bg-slate-900 border-2 border-teal-500/50 shadow-2xl space-y-4 text-start"
        dir={uiDir}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs font-black">
              <span className="inline-flex items-center gap-1.5 text-teal-400">
                <Link2 className="w-4 h-4" />
                <span>
                  {isClosed
                    ? t('matching_header_closed', 'تم إغلاق التمرين')
                    : t('matching_header_live', 'تمرين تفاعلي مباشر — الوصل والمطابقة')}
                </span>
              </span>
              {activeExercise.subjectName && (
                <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-amber-300 border border-slate-700">
                  {activeExercise.subjectName} ({activeExercise.exerciseNumber})
                </span>
              )}
            </div>
            <h4 className="text-sm sm:text-base font-black text-white leading-snug">
              {translatedQuestionHeading}
            </h4>
          </div>

          {isClosed ? (
            <button
              type="button"
              onClick={() => {
                setDismissedClosedRound(activeExercise.roundId);
                try {
                  localStorage.setItem('liveMatchingDismissedClosedRoundId', activeExercise.roundId);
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
                    alt={t('matching_q_image', 'صورة السؤال')}
                    onClick={() => setPreviewImageUrl(imgSrc)}
                    className="h-20 w-auto rounded-xl border border-slate-700 object-cover cursor-zoom-in"
                  />
                );
              }
              if (block.type === 'audio') {
                const qKey = `q_audio_${bIdx}`;
                const isThisLoading = loadingAudioKey === qKey;
                const isThisPlaying = playingAudioKey === qKey;
                return (
                  <button
                    key={bIdx}
                    type="button"
                    onClick={(e) =>
                      playCardAudio(
                        block.value,
                        qKey,
                        e,
                        block.label || getMatchingQuestionPlainText(activeExercise.questionText)
                      )
                    }
                    className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      isThisPlaying
                        ? 'bg-emerald-600/25 border-emerald-400 text-emerald-200'
                        : 'bg-indigo-600/20 hover:bg-indigo-600/35 border-indigo-500/40 text-indigo-300'
                    }`}
                  >
                    {isThisLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : isThisPlaying ? (
                      <Pause className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                    <span>
                      {isThisLoading
                        ? t('matching_loading_audio', 'جاري تحميل الصوت...')
                        : isThisPlaying
                        ? t('matching_playing_audio', 'جاري التشغيل...')
                        : block.label
                        ? `${t('matching_listen_prefix', 'استماع:')} ${block.label}`
                        : t('matching_listen_question', 'استماع للسؤال')}
                    </span>
                  </button>
                );
              }
              return null;
            })}
          </div>
        )}

        {/* Audio Error / Status Feedback if needed */}
        {audioNotice && (
          <div className="px-3.5 py-2 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-300 text-xs font-bold flex items-center justify-between gap-2">
            <span>{audioNotice}</span>
            <button
              type="button"
              onClick={() => setAudioNotice(null)}
              className="p-0.5 rounded hover:bg-rose-500/20 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Result Banner if Completed/Submitted */}
        {alreadySubmitted && effectiveSubmission && (
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 text-emerald-300 font-black text-sm">
                <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                <span>{t('matching_result_sent_title', 'تم إرسال حلك للمعلم بنجاح!')}</span>
              </div>
              {visibility.canShowScore && (
                <span className="px-3 py-1 rounded-xl bg-emerald-600 text-white font-mono text-sm font-black tabular-nums">
                  {effectiveSubmission.percentage}%
                </span>
              )}
            </div>

            {visibility.canShowDetails ? (
              <div className="text-xs text-slate-300 flex flex-wrap items-center gap-2">
                <span className="font-mono bg-slate-950/70 px-2.5 py-1 rounded-lg border border-slate-800">
                  {effectiveSubmission.formulaString}
                </span>
                {effectiveSubmission.spokeSynced && (
                  <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30 font-bold">
                    {t('matching_synced_badge', '✓ متزامن مع answers 2')}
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
                    <span>{t('matching_view_snapshot_btn', 'عرض صورة النتيجة')}</span>
                  </button>
                )}
              </div>
            ) : visibility.canShowScore ? (
              <div className="text-[11px] text-slate-400 font-bold">
                {t(
                  'ex_score_only_note',
                  'سيتم كشف التقييم الكامل والتصحيح تلقائياً عند إغلاق التمرين أو من المعلم.'
                )}
              </div>
            ) : (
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
            )}

            {isClosed && (
              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setDismissedClosedRound(activeExercise.roundId);
                    try {
                      localStorage.setItem('liveMatchingDismissedClosedRoundId', activeExercise.roundId);
                    } catch {}
                  }}
                  title={t('ex_close_window_btn', 'إغلاق النافذة')}
                  aria-label={t('ex_close_window_btn', 'إغلاق النافذة')}
                  className="p-2 rounded-xl bg-rose-600 hover:bg-rose-500 border border-rose-400/50 text-white shadow-md shadow-rose-600/25 flex items-center justify-center cursor-pointer shrink-0 transition active:scale-95"
                >
                  <X className="w-4 h-4 stroke-[2.75]" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Closed without submission notice */}
        {isClosed && !alreadySubmitted && (
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 shrink-0" />
                <span>{t('matching_closed_by_teacher', 'أغلق المعلم وقت هذا التمرين الآن.')}</span>
              </div>
              {visibility.canShowScore && (
                <span className="px-3 py-1 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 font-mono text-sm font-black tabular-nums">
                  {connections.length > 0
                    ? `${Math.round((connections.filter((c) => c.isCorrect).length / Math.max(1, (activeExercise.pairs || []).length)) * 100)}%`
                    : '0%'}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {connections.length > 0 && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => finalizeAndSubmit(connections, wrongCount)}
                  className="px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-black text-xs cursor-pointer"
                >
                  {t('matching_save_partial_btn', 'حفظ ما تم توصيله')}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDismissedClosedRound(activeExercise.roundId);
                  try {
                    localStorage.setItem('liveMatchingDismissedClosedRoundId', activeExercise.roundId);
                  } catch {}
                }}
                title={t('ex_close_window_btn', 'إغلاق النافذة')}
                aria-label={t('ex_close_window_btn', 'إغلاق النافذة')}
                className="p-2 rounded-xl bg-rose-600 hover:bg-rose-500 border border-rose-400/50 text-white shadow-md shadow-rose-600/25 flex items-center justify-center cursor-pointer shrink-0 transition active:scale-95"
              >
                <X className="w-4 h-4 stroke-[2.75]" />
              </button>
            </div>
          </div>
        )}

        {/* Guidance feedback strip */}
        {!isClosed && !alreadySubmitted && feedbackKey && (
          <div
            className={`px-3.5 py-2 rounded-xl text-xs font-bold border flex items-center gap-2 ${
              feedbackKey.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : feedbackKey.type === 'error'
                ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                : 'bg-slate-800/80 border-slate-700 text-slate-300'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{t(feedbackKey.key)}</span>
          </div>
        )}

        {/* Interactive Matching Arena (2 columns + SVG lines) */}
        {!isClosed && !alreadySubmitted && (
          <div ref={arenaRef} className="relative select-none">
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none z-10 overflow-visible"
              aria-hidden="true"
            >
              {svgLines.map((line, idx) => {
                const ctrlOffset = Math.abs(line.x2 - line.x1) * 0.45;
                const dirSign = line.x2 >= line.x1 ? 1 : -1;
                const pathD = `M ${line.x1} ${line.y1} C ${line.x1 + dirSign * ctrlOffset} ${line.y1}, ${line.x2 - dirSign * ctrlOffset} ${line.y2}, ${line.x2} ${line.y2}`;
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
              {/* First Column (Right in RTL, Left in LTR) */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-black text-slate-400 text-center">
                  {t('matching_right_col', 'العمود الأيمن')}
                </div>
                {rightItems.map((item) => {
                  const conn = connections.find((c) => c.rightId === item.id);
                  const isSelected = selectedRightId === item.id;
                  const isFlashingWrong = flashWrongPair?.rightId === item.id;
                  const audioKey = `card_${item.id}`;
                  const isLoadingAudio = loadingAudioKey === audioKey;
                  const isPlayingAudio = playingAudioKey === audioKey;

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
                    <div
                      key={item.id}
                      ref={(el) => {
                        rightRefs.current[item.id] = el;
                      }}
                      role="button"
                      tabIndex={isClosed || isSubmitting ? -1 : 0}
                      aria-disabled={isClosed || isSubmitting}
                      onClick={() => handleRightTap(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleRightTap(item);
                        }
                      }}
                      className={`w-full min-h-[54px] p-2.5 rounded-2xl border-2 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.98] ${
                        isClosed || isSubmitting ? 'opacity-60 pointer-events-none' : ''
                      } ${cardClass}`}
                    >
                      {item.parsed.type === 'image' && (
                        <img
                          src={normalizeSpokeMediaUrl(item.parsed.mediaUrl, 'image')}
                          alt={item.parsed.text || t('matching_q_image', 'صورة')}
                          className="h-12 w-12 rounded-xl object-cover border border-slate-700 shrink-0"
                        />
                      )}
                      {item.parsed.type === 'audio' && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => playCardAudio(item.parsed.mediaUrl, audioKey, e, item.parsed.text)}
                          className={`p-2 rounded-xl shrink-0 cursor-pointer border transition-colors ${
                            isPlayingAudio
                              ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                              : 'bg-indigo-500/25 border-indigo-400/30 text-indigo-300 hover:bg-indigo-500/40'
                          }`}
                          title={t('matching_play_audio_title', 'تشغيل الصوت')}
                        >
                          {isLoadingAudio ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : isPlayingAudio ? (
                            <Pause className="w-4 h-4" />
                          ) : (
                            <Volume2 className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      {(item.parsed.text || item.parsed.type === 'text') && (
                        <span className="break-words text-center">{item.parsed.text}</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Second Column */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-black text-slate-400 text-center">
                  {t('matching_left_col', 'العمود الأيسر')}
                </div>
                {leftItems.map((item) => {
                  const conn = connections.find((c) => c.leftId === item.id);
                  const isFlashingWrong = flashWrongPair?.leftId === item.id;
                  const audioKey = `card_${item.id}`;
                  const isLoadingAudio = loadingAudioKey === audioKey;
                  const isPlayingAudio = playingAudioKey === audioKey;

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
                    <div
                      key={item.id}
                      ref={(el) => {
                        leftRefs.current[item.id] = el;
                      }}
                      role="button"
                      tabIndex={isClosed || isSubmitting ? -1 : 0}
                      aria-disabled={isClosed || isSubmitting}
                      onClick={() => handleLeftTap(item)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleLeftTap(item);
                        }
                      }}
                      className={`w-full min-h-[54px] p-2.5 rounded-2xl border-2 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.98] ${
                        isClosed || isSubmitting ? 'opacity-60 pointer-events-none' : ''
                      } ${cardClass}`}
                    >
                      {item.parsed.type === 'image' && (
                        <img
                          src={normalizeSpokeMediaUrl(item.parsed.mediaUrl, 'image')}
                          alt={item.parsed.text || t('matching_q_image', 'صورة')}
                          className="h-12 w-12 rounded-xl object-cover border border-slate-700 shrink-0"
                        />
                      )}
                      {item.parsed.type === 'audio' && (
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => playCardAudio(item.parsed.mediaUrl, audioKey, e, item.parsed.text)}
                          className={`p-2 rounded-xl shrink-0 cursor-pointer border transition-colors ${
                            isPlayingAudio
                              ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
                              : 'bg-indigo-500/25 border-indigo-400/30 text-indigo-300 hover:bg-indigo-500/40'
                          }`}
                          title={t('matching_play_audio_title', 'تشغيل الصوت')}
                        >
                          {isLoadingAudio ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : isPlayingAudio ? (
                            <Pause className="w-4 h-4" />
                          ) : (
                            <Volume2 className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      {(item.parsed.text || item.parsed.type === 'text') && (
                        <span className="break-words text-center">{item.parsed.text}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer action strip */}
            <div className="mt-4 pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-slate-400 font-bold flex items-center gap-3">
                <span>
                  {t('matching_connected_count', 'المُوصّل:')} {connections.length} / {(activeExercise.pairs || []).length}
                </span>
                {wrongCount > 0 && activeExercise.showMistakeFeedback && (
                  <span className="text-rose-400 flex items-center gap-1">
                    <XCircle className="w-3.5 h-3.5" />
                    {t('matching_mistakes_count', 'أخطاء:')} {wrongCount}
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
                  <span>
                    {isSubmitting
                      ? t('matching_submitting_btn', 'جاري التوثيق والإرسال...')
                      : t('matching_submit_btn', 'إرسال وتوثيق الحل')}
                  </span>
                </button>
              )}

              {connections.length > 0 && !activeExercise.lockOnMistake && !isClosed && (
                <button
                  type="button"
                  onClick={() => {
                    setConnections([]);
                    setSelectedRightId(null);
                    setFeedbackKey({ type: 'info', key: 'matching_reset_info' });
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('matching_reset_btn', 'إعادة التوصيل')}</span>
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
            className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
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
                alt={t('matching_q_image', 'معاينة الصورة')}
                className="w-full max-h-[80vh] object-contain rounded-xl"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
