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
  Palette,
  SlidersHorizontal,
} from 'lucide-react';
import {
  LiveExerciseActiveState,
  LiveExerciseSubmissionRecord,
  SpokeWritingStep,
  resolveExerciseStudentVisibility,
} from '../types';
import {
  evaluateWritingDrawingApi,
  parseSpokeWritingDifficulty,
  submitSpokeWritingAnswerApi,
} from '../api';
import { submitLiveExerciseStudentResult } from '../lib/firebaseLiveService';
import {
  formatPronunciationDifficultyLabel,
  getLocalizedEvaluationGrade,
  getPronunciationGradeLabel,
} from '../lib/pronunciationUtils';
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
  stepNumber?: number;
}

interface WritingEvaluationResult {
  score: number;
  aiScore?: number;
  stepScore?: number;
  templateScore?: number;
  grade: string;
  gradeLocalized?: string;
  isMatch: boolean;
  feedback: string;
  feedbackLocalized?: string;
  strokeAdvice: string;
  strokeAdviceLocalized?: string;
  engineUsed: 'ai' | 'local';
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

function getCleanWritingAudioPrompt(arabicAudioText?: string, title?: string): string {
  const preferred = String(arabicAudioText || '').trim();
  const extractArabic = (src: string) => {
    const matches = src.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\s،؛؟!.ـ]+/g);
    return matches ? matches.join(' ').replace(/\s+/g, ' ').trim() : '';
  };
  if (preferred) {
    const arOnly = extractArabic(preferred);
    return arOnly || preferred;
  }
  const rawTitle = String(title || '').trim();
  const parenMatch = rawTitle.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1]) {
    const inside = extractArabic(parenMatch[1]);
    if (inside) return inside;
  }
  const arFromTitle = extractArabic(rawTitle);
  return arFromTitle || rawTitle;
}

function unwrapFriendlyAiError(raw: string | undefined, lang: 'ar' | 'th' | 'en'): string {
  const txt = String(raw || '').trim();
  if (!txt) {
    return lang === 'th'
      ? 'ไม่สามารถประเมินการเขียนได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง'
      : lang === 'en'
      ? 'Could not evaluate writing right now. Please try again.'
      : 'تعذر تقييم الكتابة حالياً. يرجى المحاولة مرة أخرى.';
  }
  const lower = txt.toLowerCase();
  if (
    txt.startsWith('{') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('429') ||
    lower.includes('rate-limit')
  ) {
    return lang === 'th'
      ? 'ระบบ AI ถูกใช้งานเต็มโควตาชั่วคราว กรุณารอสักครู่แล้วกดส่งอีกครั้ง'
      : lang === 'en'
      ? 'AI evaluation quota is temporarily busy. Please wait a moment and try submitting again.'
      : 'تم بلوغ الحد اليومي المؤقت لنموذج الذكاء الاصطناعي حالياً. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.';
  }
  return txt;
}

function buildLocalWritingFallbackEvaluation(params: {
  targetTitle: string;
  lang: 'ar' | 'th' | 'en';
  stepStats: {
    hasSteps: boolean;
    totalSteps: number;
    completedSteps: number;
    startViolations: number;
    endViolations: number;
    stepScore: number;
  } | null;
  templateStats: {
    hasTemplate: boolean;
    coveragePct: number;
    precisionPct: number;
    templateScore: number;
  } | null;
}): WritingEvaluationResult | null {
  const { targetTitle, lang, stepStats, templateStats } = params;
  if (!stepStats && !templateStats) return null;

  let score = 0;
  if (stepStats && templateStats) {
    const blended = Math.round(stepStats.stepScore * 0.55 + templateStats.templateScore * 0.45);
    score = stepStats.completedSteps < stepStats.totalSteps ? Math.min(55, blended) : blended;
  } else if (stepStats) {
    score =
      stepStats.completedSteps < stepStats.totalSteps
        ? Math.min(55, stepStats.stepScore)
        : stepStats.stepScore;
  } else if (templateStats) {
    score = templateStats.templateScore;
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const isMatch = score >= 65;
  const grade = getPronunciationGradeLabel(score);
  const gradeLocalized = getLocalizedEvaluationGrade(grade, lang);

  const feedbackAr = isMatch
    ? `تم تقييم رسم «${targetTitle}» بناءً على تتبع الخطوات والقالب المرجعي (${score}%).`
    : `تحتاج كتابة «${targetTitle}» إلى التزام أدق بمسار الخطوات والقالب (${score}%).`;

  const feedbackLocalized =
    lang === 'th'
      ? isMatch
        ? `ประเมินการเขียน «${targetTitle}» ตามลำดับเส้นและแม่แบบสำเร็จ (${score}%)`
        : `กรุณาเขียน «${targetTitle}» ให้ตรงตามลำดับเส้นและแม่แบบมากขึ้น (${score}%)`
      : lang === 'en'
      ? isMatch
        ? `Evaluated "${targetTitle}" using stroke steps and template alignment (${score}%).`
        : `Please follow the stroke steps and template guide more closely for "${targetTitle}" (${score}%).`
      : feedbackAr;

  let adviceAr = 'استمر في اتباع نقطة البداية الخضراء حتى نقطة النهاية الحمراء.';
  if (stepStats && stepStats.completedSteps < stepStats.totalSteps) {
    adviceAr = `أكمل جميع الخطوات (${stepStats.completedSteps} من ${stepStats.totalSteps}) بالترتيب الصحيح.`;
  } else if (stepStats && (stepStats.startViolations > 0 || stepStats.endViolations > 0)) {
    adviceAr = 'انتبه للبدء من الدائرة الخضراء والانتهاء عند الدائرة الحمراء بدقة.';
  } else if (templateStats && templateStats.coveragePct < 55) {
    adviceAr = 'حاول تغطية كامل مسار الشكل المرجعي بشكل أوضح.';
  }

  const strokeAdviceLocalized =
    lang === 'th'
      ? stepStats && stepStats.completedSteps < stepStats.totalSteps
        ? `ทำขั้นตอนให้ครบทุกเส้น (${stepStats.completedSteps}/${stepStats.totalSteps})`
        : 'เริ่มลากเส้นจากจุดสีเขียวไปยังจุดสีแดงตามแนวแม่แบบอย่างต่อเนื่อง'
      : lang === 'en'
      ? stepStats && stepStats.completedSteps < stepStats.totalSteps
        ? `Complete all guided steps (${stepStats.completedSteps}/${stepStats.totalSteps}).`
        : 'Start at the green dot and finish accurately at the red dot along the template.'
      : adviceAr;

  return {
    score,
    ...(stepStats ? { stepScore: stepStats.stepScore } : {}),
    ...(templateStats ? { templateScore: templateStats.templateScore } : {}),
    grade,
    gradeLocalized,
    isMatch,
    feedback: feedbackAr,
    feedbackLocalized,
    strokeAdvice: adviceAr,
    strokeAdviceLocalized,
    engineUsed: 'local',
  };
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

function buildCompositeBoardImages(params: {
  strokes: WritingStroke[];
  boardSize: { width: number; height: number };
  stageLeft: number;
  stageTop: number;
  stageW: number;
  stageH: number;
  stageRatio: number;
}): {
  fullPngBase64: string;
  compactThumbnailDataUrl: string;
  stageStrokes: WritingStroke[];
} {
  const { strokes, boardSize, stageLeft, stageTop, stageW, stageH, stageRatio } = params;
  const exportW = 800;
  const exportH = 440;
  const safeBoardW = Math.max(1, boardSize.width || 640);
  const safeBoardH = Math.max(1, boardSize.height || 320);
  const safeStageW = Math.max(1, stageW || safeBoardW);
  const safeStageH = Math.max(1, stageH || safeBoardH);
  const safeRatio = Math.max(0.25, Math.min(4, stageRatio || 1));

  // Keep centered stage inside 800x440 preserving exact aspect ratio (zero stretching across mobile/desktop)
  const padW = exportW * 0.92;
  const padH = exportH * 0.92;
  const exStageH = Math.min(padH, padW / safeRatio);
  const exStageW = exStageH * safeRatio;
  const exLeft = (exportW - exStageW) / 2;
  const exTop = (exportH - exStageH) / 2;

  const stageStrokes: WritingStroke[] = strokes.map((s) => ({
    ...s,
    points: s.points.map((pt) => {
      const bx = pt.x * safeBoardW;
      const by = pt.y * safeBoardH;
      return {
        x: (bx - stageLeft) / safeStageW,
        y: (by - stageTop) / safeStageH,
      };
    }),
  }));

  const exportStrokes: WritingStroke[] = stageStrokes.map((s) => {
    const screenStrokePx = s.width * (safeBoardW / 800);
    const scaledWidth = Math.max(4, screenStrokePx * (exStageW / safeStageW));
    return {
      ...s,
      width: scaledWidth,
      points: s.points.map((p) => ({
        x: (exLeft + p.x * exStageW) / exportW,
        y: (exTop + p.y * exStageH) / exportH,
      })),
    };
  });

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = exportW;
  fullCanvas.height = exportH;
  const ctx = fullCanvas.getContext('2d');
  if (ctx) {
    // Pure white canvas background without grid or dashed guidelines
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, exportW, exportH);

    drawStrokesOnContext(ctx, exportStrokes, exportW, exportH);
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
    tCtx.fillStyle = '#ffffff';
    tCtx.fillRect(0, 0, thumbW, thumbH);
    tCtx.drawImage(fullCanvas, 0, 0, thumbW, thumbH);
  }
  const compactThumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.65);

  return { fullPngBase64, compactThumbnailDataUrl, stageStrokes };
}

function loadProxiedTemplateImage(imageUrl: string, timeoutMs = 4000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const cleanUrl = String(imageUrl || '').trim();
    if (!cleanUrl) {
      resolve(null);
      return;
    }
    let settled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);
    img.onload = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    };
    img.src = `/api/image-proxy?url=${encodeURIComponent(cleanUrl)}`;
  });
}

function dilateBinaryMask(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const dst = new Uint8Array(w * h);
  const r2 = radius * radius;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      const yMin = Math.max(0, y - radius);
      const yMax = Math.min(h - 1, y + radius);
      const xMin = Math.max(0, x - radius);
      const xMax = Math.min(w - 1, x + radius);
      for (let yy = yMin; yy <= yMax; yy++) {
        const dy = yy - y;
        for (let xx = xMin; xx <= xMax; xx++) {
          const dx = xx - x;
          if (dx * dx + dy * dy <= r2) {
            dst[yy * w + xx] = 1;
          }
        }
      }
    }
  }
  return dst;
}

async function computeWritingTemplateStats(params: {
  stageStrokes: WritingStroke[];
  imageUrl?: string;
  stageRatio: number;
  penWidth: number;
}): Promise<{
  hasTemplate: boolean;
  coveragePct: number;
  precisionPct: number;
  templateScore: number;
} | null> {
  if (!params.imageUrl || params.stageStrokes.length === 0) return null;
  const img = await loadProxiedTemplateImage(params.imageUrl);
  if (!img) return null;

  const safeRatio = Math.max(0.25, Math.min(4, params.stageRatio || 1));
  const baseDim = 140;
  const cW = safeRatio >= 1 ? Math.round(baseDim * Math.min(2.2, safeRatio)) : baseDim;
  const cH = safeRatio >= 1 ? baseDim : Math.round(baseDim / Math.max(0.45, safeRatio));

  const tmplCanvas = document.createElement('canvas');
  tmplCanvas.width = cW;
  tmplCanvas.height = cH;
  const tCtx = tmplCanvas.getContext('2d');
  if (!tCtx) return null;
  tCtx.fillStyle = '#ffffff';
  tCtx.fillRect(0, 0, cW, cH);
  tCtx.drawImage(img, 0, 0, cW, cH);

  let tmplData: Uint8ClampedArray;
  try {
    tmplData = tCtx.getImageData(0, 0, cW, cH).data;
  } catch {
    return null;
  }

  const totalPx = cW * cH;
  const tmplInk = new Uint8Array(totalPx);
  let tmplInkCount = 0;
  for (let i = 0; i < totalPx; i++) {
    const idx = i * 4;
    const lum = 0.299 * tmplData[idx] + 0.587 * tmplData[idx + 1] + 0.114 * tmplData[idx + 2];
    if (lum < 215) {
      tmplInk[i] = 1;
      tmplInkCount += 1;
    }
  }
  if (tmplInkCount < 15) return null;

  const drawCanvas = document.createElement('canvas');
  drawCanvas.width = cW;
  drawCanvas.height = cH;
  const dCtx = drawCanvas.getContext('2d');
  if (!dCtx) return null;
  dCtx.clearRect(0, 0, cW, cH);
  dCtx.lineCap = 'round';
  dCtx.lineJoin = 'round';
  dCtx.strokeStyle = '#000000';
  dCtx.fillStyle = '#000000';
  const strokePx = Math.max(5, Math.round(params.penWidth * (cW / 420)));
  dCtx.lineWidth = strokePx;

  for (const s of params.stageStrokes) {
    if (!s.points.length) continue;
    if (s.points.length === 1) {
      dCtx.beginPath();
      dCtx.arc(s.points[0].x * cW, s.points[0].y * cH, strokePx / 2, 0, Math.PI * 2);
      dCtx.fill();
      continue;
    }
    dCtx.beginPath();
    dCtx.moveTo(s.points[0].x * cW, s.points[0].y * cH);
    for (let i = 1; i < s.points.length - 1; i++) {
      const curr = s.points[i];
      const next = s.points[i + 1];
      dCtx.quadraticCurveTo(curr.x * cW, curr.y * cH, ((curr.x + next.x) / 2) * cW, ((curr.y + next.y) / 2) * cH);
    }
    const last = s.points[s.points.length - 1];
    dCtx.lineTo(last.x * cW, last.y * cH);
    dCtx.stroke();
  }

  let drawData: Uint8ClampedArray;
  try {
    drawData = dCtx.getImageData(0, 0, cW, cH).data;
  } catch {
    return null;
  }

  const drawInk = new Uint8Array(totalPx);
  let drawInkCount = 0;
  for (let i = 0; i < totalPx; i++) {
    if (drawData[i * 4 + 3] > 60) {
      drawInk[i] = 1;
      drawInkCount += 1;
    }
  }
  if (drawInkCount < 8) return null;

  const tolR = Math.max(3, Math.round(Math.min(cW, cH) * 0.036));
  const tmplNear = dilateBinaryMask(tmplInk, cW, cH, tolR);
  const drawNear = dilateBinaryMask(drawInk, cW, cH, tolR);

  let covered = 0;
  let matchedDrawn = 0;
  for (let i = 0; i < totalPx; i++) {
    if (tmplInk[i] && drawNear[i]) covered += 1;
    if (drawInk[i] && tmplNear[i]) matchedDrawn += 1;
  }

  const coveragePct = Math.round((covered / tmplInkCount) * 100);
  const precisionPct = Math.round((matchedDrawn / drawInkCount) * 100);
  const linearBlend = 0.55 * coveragePct + 0.45 * precisionPct;
  const harmonicBlend = (2 * coveragePct * precisionPct) / Math.max(1, coveragePct + precisionPct);
  const templateScore = Math.max(0, Math.min(100, Math.round(0.6 * linearBlend + 0.4 * harmonicBlend)));

  return {
    hasTemplate: true,
    coveragePct,
    precisionPct,
    templateScore,
  };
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

  const stepsList: SpokeWritingStep[] = useMemo(
    () =>
      Array.isArray(lesson?.stepsData)
        ? [...lesson.stepsData].sort((a, b) => a.stepNumber - b.stepNumber)
        : [],
    [lesson?.stepsData]
  );
  const hasActiveSteps = Boolean(stepsList.length > 0 && !parsedDiff.hideDots);

  const [strokes, setStrokes] = useState<WritingStroke[]>([]);
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[0].hex);
  const [penWidth, setPenWidth] = useState<number>(PEN_WIDTHS[2].value);
  const [openColorMenu, setOpenColorMenu] = useState<boolean>(false);
  const [openWidthMenu, setOpenWidthMenu] = useState<boolean>(false);
  const [showSteps, setShowSteps] = useState<boolean>(true);
  const [showTrace, setShowTrace] = useState<boolean>(true);
  const [traceImgFailed, setTraceImgFailed] = useState<boolean>(false);
  const [imageAspect, setImageAspect] = useState<number>(1);
  const [boardSize, setBoardSize] = useState<{ width: number; height: number }>({
    width: 640,
    height: 320,
  });

  const [startViolations, setStartViolations] = useState<number>(0);
  const [endViolations, setEndViolations] = useState<number>(0);
  const [stepGuidanceAlert, setStepGuidanceAlert] = useState<string | null>(null);
  const [pulseErrorKind, setPulseErrorKind] = useState<'start' | 'end' | null>(null);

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
  const [dismissedClosedRound, setDismissedClosedRound] = useState<string>(() => {
    try {
      return localStorage.getItem('liveWritingDismissedClosedRoundId') || '';
    } catch {
      return '';
    }
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boardBoxRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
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
    setImageAspect(1);
    setOpenColorMenu(false);
    setOpenWidthMenu(false);
    setShowSteps(!parsedDiff.hideDots && Boolean(lesson?.stepsData?.length));
    setShowTrace(!parsedDiff.hideImage);
    setStartViolations(0);
    setEndViolations(0);
    setStepGuidanceAlert(null);
    setPulseErrorKind(null);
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

  // Measure natural image aspect ratio even when trace image is hidden or still loading
  useEffect(() => {
    const imgUrl = lesson?.imageUrl;
    if (!imgUrl) {
      setImageAspect(1);
      return;
    }
    let cancelled = false;
    const probe = new Image();
    probe.referrerPolicy = 'no-referrer';
    probe.onload = () => {
      if (!cancelled && probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        setImageAspect(probe.naturalWidth / probe.naturalHeight);
      }
    };
    probe.src = imgUrl;
    return () => {
      cancelled = true;
    };
  }, [lesson?.imageUrl, activeExercise.roundId]);

  // Close color/thickness popovers when clicking outside the toolbar
  useEffect(() => {
    if (!openColorMenu && !openWidthMenu) return;
    const handleOutside = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (toolbarRef.current && target && !toolbarRef.current.contains(target)) {
        setOpenColorMenu(false);
        setOpenWidthMenu(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [openColorMenu, openWidthMenu]);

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

  // Sync DPR sizing & board box dimensions cleanly on container resize
  useEffect(() => {
    const box = boardBoxRef.current;
    if (!box) return;
    const updateDims = () => {
      const rect = box.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setBoardSize((prev) =>
          Math.abs(prev.width - rect.width) > 0.5 || Math.abs(prev.height - rect.height) > 0.5
            ? { width: rect.width, height: rect.height }
            : prev
        );
      }
      redrawCanvas(strokes, activeStrokeRef.current);
    };
    updateDims();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      updateDims();
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [strokes, redrawCanvas, isMinimized, localEval, existingSubmission, isRewriting]);

  // Derive sequential step completion directly from valid step strokes (Undo restores previous step!)
  const completedStepCount = useMemo(() => {
    if (!hasActiveSteps) return 0;
    let count = 0;
    for (const st of stepsList) {
      if (strokes.some((s) => s.stepNumber === st.stepNumber)) {
        count += 1;
      } else {
        break;
      }
    }
    return count;
  }, [hasActiveSteps, stepsList, strokes]);

  const activeStep =
    hasActiveSteps && completedStepCount < stepsList.length
      ? stepsList[completedStepCount]
      : null;

  const computedStepScore = useMemo(() => {
    if (!hasActiveSteps || stepsList.length === 0) return 100;
    const ratio = completedStepCount / stepsList.length;
    const penalty = Math.min(45, startViolations * 7 + endViolations * 9);
    return Math.max(0, Math.min(100, Math.round(ratio * 100 - penalty)));
  }, [hasActiveSteps, stepsList.length, completedStepCount, startViolations, endViolations]);

  // Exact 1:1 matching container box for both reference image and SVG directional guides
  const stageRatio = Math.max(0.25, Math.min(4, imageAspect || 1));
  const availW = Math.max(150, boardSize.width * 0.94);
  const availH = Math.max(150, boardSize.height * 0.94);
  const stageH = Math.min(availH, availW / stageRatio);
  const stageW = stageH * stageRatio;
  const stageLeft = (boardSize.width - stageW) / 2;
  const stageTop = (boardSize.height - stageH) / 2;

  const visibility = useMemo(
    () => resolveExerciseStudentVisibility(activeExercise),
    [
      activeExercise?.status,
      activeExercise?.resultVisibilityMode,
      activeExercise?.resultsRevealed,
      activeExercise?.showResultsToStudents,
    ]
  );

  const isClosed = activeExercise?.status === 'closed';

  // Auto-expand card if teacher reveals results or closes round while result window should stay open
  useEffect(() => {
    if (activeExercise?.exerciseType !== 'writing') return;
    if (
      (activeExercise.status === 'closed' && visibility.keepClosedResultOpen) ||
      visibility.isRevealed
    ) {
      if (isMinimized) setIsMinimized(false);
    }
  }, [activeExercise?.exerciseType, activeExercise?.status, visibility.keepClosedResultOpen, visibility.isRevealed]);

  // Auto-submit 0% if teacher closes round before student writes anything
  const activeScore =
    localEval?.score ??
    (existingSubmission ? Number(existingSubmission.percentage ?? 0) : null);
  const activeAiScore =
    localEval?.aiScore ??
    (typeof existingSubmission?.aiScore === 'number' ? existingSubmission.aiScore : undefined);
  const activeStepScore =
    localEval?.stepScore ??
    (typeof existingSubmission?.stepScore === 'number' ? existingSubmission.stepScore : undefined);
  const activeTemplateScore =
    localEval?.templateScore ??
    (typeof existingSubmission?.templateScore === 'number'
      ? existingSubmission.templateScore
      : undefined);
  const activeGrade = localEval?.grade ?? existingSubmission?.grade ?? '';
  const activeFeedback = localEval?.feedback ?? existingSubmission?.feedback ?? '';
  const activeStrokeAdvice =
    localEval?.strokeAdvice ?? existingSubmission?.strokeAdvice ?? '';
  const activeSnapshot =
    localPreviewUrl ?? existingSubmission?.snapshotPreview ?? existingSubmission?.snapshotUrl ?? '';
  const hasSavedResult = activeScore !== null;
  const hasAttemptedOrSaved = Boolean(localEval || existingSubmission);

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
  const activeStrokeAdviceDisplay =
    language === 'ar'
      ? activeStrokeAdvice
      : localEval?.strokeAdviceLocalized ||
        (existingSubmission?.studentLang === language
          ? existingSubmission.strokeAdviceLocalized
          : '') ||
        activeStrokeAdvice;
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

  const distPxToStageDot = (pt: WritingPoint, dotNormX: number, dotNormY: number): number => {
    const ptPxX = pt.x * boardSize.width;
    const ptPxY = pt.y * boardSize.height;
    const dotPxX = stageLeft + dotNormX * stageW;
    const dotPxY = stageTop + dotNormY * stageH;
    return Math.hypot(ptPxX - dotPxX, ptPxY - dotPxY);
  };

  const triggerStepFeedback = (kind: 'start' | 'end', msg: string) => {
    setStepGuidanceAlert(msg);
    setPulseErrorKind(kind);
    setTimeout(() => {
      setPulseErrorKind((curr) => (curr === kind ? null : curr));
    }, 1000);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isEvaluating || (!isRewriting && hasSavedResult)) return;
    e.preventDefault();
    if (openColorMenu) setOpenColorMenu(false);
    if (openWidthMenu) setOpenWidthMenu(false);

    const pt = getNormalizedPoint(e);

    if (hasActiveSteps && activeStep) {
      if (!showSteps) setShowSteps(true);
      const startDistPx = distPxToStageDot(pt, activeStep.startX, activeStep.startY);
      const startTolerancePx = Math.max(28, Math.min(stageW, stageH) * 0.15);
      if (startDistPx > startTolerancePx) {
        setStartViolations((n) => n + 1);
        const msg = `${t('writing_start_dot_hint', 'ابدأ الرسم من النقطة الخضراء للخطوة رقم')} ${activeStep.stepNumber}${
          activeStep.title ? ` (${activeStep.title})` : ''
        }`;
        triggerStepFeedback('start', msg);
        return;
      }
      setStepGuidanceAlert(null);
    }

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    isDrawingRef.current = true;
    const newStroke: WritingStroke = {
      color: penColor,
      width: penWidth,
      points: [pt],
      stepNumber: activeStep ? activeStep.stepNumber : undefined,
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
    if (!finished || finished.points.length === 0) return;

    if (hasActiveSteps && finished.stepNumber !== undefined) {
      const targetStep = stepsList.find((s) => s.stepNumber === finished.stepNumber);
      if (targetStep) {
        const tailPoints = finished.points.slice(-4);
        let minEndDistPx = Infinity;
        for (const tp of tailPoints) {
          const d = distPxToStageDot(tp, targetStep.endX, targetStep.endY);
          if (d < minEndDistPx) minEndDistPx = d;
        }

        const endTolerancePx = Math.max(30, Math.min(stageW, stageH) * 0.16);
        const dotSeparationPx = Math.hypot(
          (targetStep.endX - targetStep.startX) * stageW,
          (targetStep.endY - targetStep.startY) * stageH
        );
        const firstPt = finished.points[0];
        let maxSpanPx = 0;
        for (const p of finished.points) {
          const span = Math.hypot(
            (p.x - firstPt.x) * boardSize.width,
            (p.y - firstPt.y) * boardSize.height
          );
          if (span > maxSpanPx) maxSpanPx = span;
        }
        const insufficientSpan = dotSeparationPx > 14 && maxSpanPx < Math.min(14, dotSeparationPx * 0.4);

        if (minEndDistPx > endTolerancePx || insufficientSpan) {
          setEndViolations((n) => n + 1);
          const msg = `${t('writing_end_dot_hint', 'أكمل المسار حتى النقطة الحمراء لإنهاء الخطوة رقم')} ${targetStep.stepNumber}`;
          triggerStepFeedback('end', msg);
          redrawCanvas(strokes, null);
          return;
        }
      }
      setStepGuidanceAlert(null);
    }

    setStrokes((prev) => [...prev, finished]);
  };

  const handleUndo = () => {
    if (isEvaluating || (!isRewriting && hasSavedResult)) return;
    setStepGuidanceAlert(null);
    setStrokes((prev) => prev.slice(0, -1));
  };

  const handleClearBoard = () => {
    if (isEvaluating || (!isRewriting && hasSavedResult)) return;
    setStrokes([]);
    setStartViolations(0);
    setEndViolations(0);
    setStepGuidanceAlert(null);
    setPulseErrorKind(null);
  };

  const handleSubmitWriting = async () => {
    if (isEvaluating) return;
    if (strokes.length === 0) {
      setEvalError(t('writing_empty_board_err', 'يرجى الكتابة على السبورة بالقلم أولاً قبل الإرسال.'));
      return;
    }

    setIsEvaluating(true);
    setEvalError(null);
    setSyncWarning(null);

    try {
      const { fullPngBase64, compactThumbnailDataUrl, stageStrokes } = buildCompositeBoardImages({
        strokes,
        boardSize,
        stageLeft,
        stageTop,
        stageW,
        stageH,
        stageRatio,
      });

      const stepStatsPayload = hasActiveSteps
        ? {
            hasSteps: true,
            totalSteps: stepsList.length,
            completedSteps: completedStepCount,
            startViolations,
            endViolations,
            stepScore: computedStepScore,
          }
        : null;

      const templateStatsPayload = !parsedDiff.hideImage && lesson.imageUrl
        ? await computeWritingTemplateStats({
            stageStrokes,
            imageUrl: lesson.imageUrl,
            stageRatio,
            penWidth,
          })
        : null;

      const aiRes = await evaluateWritingDrawingApi({
        targetTitle: lesson.title,
        topic: lesson.topic,
        category: lesson.category,
        difficulty: parsedDiff.levelLabel,
        repeatCount: lesson.repeatCount,
        imageBase64: fullPngBase64,
        imageMimeType: 'image/png',
        lang: language,
        stepStats: stepStatsPayload,
        templateStats: templateStatsPayload,
      });

      let finalResult: WritingEvaluationResult | null = null;
      if (aiRes.success && aiRes.evaluation) {
        finalResult = {
          ...aiRes.evaluation,
          gradeLocalized:
            aiRes.evaluation.gradeLocalized ||
            getLocalizedEvaluationGrade(aiRes.evaluation.grade, language),
          feedbackLocalized:
            aiRes.evaluation.feedbackLocalized || aiRes.evaluation.feedback,
          strokeAdviceLocalized:
            aiRes.evaluation.strokeAdviceLocalized || aiRes.evaluation.strokeAdvice,
        };
      } else {
        const localFallback = buildLocalWritingFallbackEvaluation({
          targetTitle: lesson.title,
          lang: language,
          stepStats: stepStatsPayload,
          templateStats: templateStatsPayload,
        });
        if (!localFallback) {
          setEvalError(unwrapFriendlyAiError(aiRes.error, language));
          return;
        }
        finalResult = localFallback;
      }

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
          studentLang: language,
          gradeLocalized:
            finalResult.gradeLocalized ||
            getLocalizedEvaluationGrade(finalResult.grade, language),
          feedbackLocalized:
            finalResult.feedbackLocalized || finalResult.feedback,
          strokeAdviceLocalized:
            finalResult.strokeAdviceLocalized || finalResult.strokeAdvice,
          engineUsed: finalResult.engineUsed || 'ai',
          stepScore: finalResult.stepScore,
          templateScore: finalResult.templateScore,
          aiScore: finalResult.aiScore,
          snapshotPreview: compactThumbnailDataUrl,
          spokeSynced,
        });
      } catch (persistErr) {
        console.warn('Firestore writing submission sync warning:', persistErr);
        setSyncWarning(
          t(
            'pron_sync_warn',
            'تم التقييم وظهرت النتيجة، لكن تعذر حفظ النسخة السحابية تلقائياً.'
          )
        );
      }
    } catch (err: any) {
      setEvalError(err?.message || t('writing_eval_error', 'حدث خطأ أثناء تقييم الكتابة'));
    } finally {
      setIsEvaluating(false);
    }
  };

  const retriesRemaining = Math.max(0, Number(lesson.maxRetries || 0) - retriesUsed);
  const canRetry = Boolean(!isClosed && lesson.allowRetry && retriesRemaining > 0 && !isEvaluating);

  const handleRetryClick = () => {
    if (!canRetry) return;
    setRetriesUsed((n) => n + 1);
    setLocalEval(null);
    setLocalPreviewUrl(null);
    setEvalError(null);
    setStrokes([]);
    setStartViolations(0);
    setEndViolations(0);
    setStepGuidanceAlert(null);
    setPulseErrorKind(null);
    setIsRewriting(true);
  };

  const glyphFallback = extractArabicGlyphFallback(lesson.title);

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
                {formatPronunciationDifficultyLabel(parsedDiff.levelLabel, language)}
              </span>
            </div>
            <div className="text-[11px] font-bold text-slate-400 truncate">
              {activeExercise.subjectName || lesson.topic}
            </div>
          </div>
        </div>

        {isClosed ? (
          <button
            type="button"
            onClick={() => {
              setDismissedClosedRound(activeExercise.roundId);
              try {
                localStorage.setItem('liveWritingDismissedClosedRoundId', activeExercise.roundId);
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
            onClick={() =>
              playSpokenPrompt(getCleanWritingAudioPrompt(lesson.arabicAudioText, lesson.title))
            }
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
        ) : !isClosed && (isRewriting || !hasSavedResult) ? (
          <div className="space-y-3">
            {/* Drawing Toolbar */}
            <div
              ref={toolbarRef}
              className="relative flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-950 border border-slate-800"
            >
              {/* Compact Color Picker + Pen Thickness Popovers */}
              <div className="flex flex-wrap items-center gap-2">
                {/* Unified Color Picker Button */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenColorMenu((prev) => !prev);
                      setOpenWidthMenu(false);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 cursor-pointer border transition ${
                      openColorMenu
                        ? 'bg-slate-800 border-amber-400 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full border border-white/80 shrink-0 shadow-sm"
                      style={{ backgroundColor: penColor }}
                    />
                    <Palette className="w-3.5 h-3.5 text-slate-300" />
                    <span>{t('writing_color_btn', 'اللون')}</span>
                  </button>

                  {openColorMenu && (
                    <div className="absolute top-full mt-2 start-0 z-30 p-2.5 rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex items-center gap-2">
                      {PEN_COLORS.map((c) => (
                        <button
                          key={c.hex}
                          type="button"
                          onClick={() => {
                            setPenColor(c.hex);
                            setOpenColorMenu(false);
                          }}
                          title={c.label}
                          className={`w-7 h-7 rounded-full cursor-pointer transition border-2 ${
                            penColor === c.hex
                              ? 'border-white scale-110 ring-2 ring-amber-400'
                              : 'border-slate-600 opacity-85 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: c.hex }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Unified Pen Thickness Slider Button */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setOpenWidthMenu((prev) => !prev);
                      setOpenColorMenu(false);
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 cursor-pointer border transition ${
                      openWidthMenu
                        ? 'bg-slate-800 border-amber-400 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                    }`}
                  >
                    <span className="w-4 h-4 flex items-center justify-center shrink-0">
                      <span
                        className="rounded-full bg-amber-400 block"
                        style={{
                          width: `${Math.max(4, Math.min(14, Math.round(penWidth * 0.65)))}px`,
                          height: `${Math.max(4, Math.min(14, Math.round(penWidth * 0.65)))}px`,
                        }}
                      />
                    </span>
                    <SlidersHorizontal className="w-3.5 h-3.5 text-slate-300" />
                    <span>{t('writing_width_btn', 'السُمك')}</span>
                    <span className="text-[10px] font-mono text-amber-300">{penWidth}px</span>
                  </button>

                  {openWidthMenu && (
                    <div className="absolute top-full mt-2 start-0 z-30 p-3 rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl w-52 space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-bold text-slate-200">
                        <span>{t('writing_width_btn', 'السُمك')}</span>
                        <span className="font-mono text-amber-300">{penWidth} px</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-400 shrink-0" />
                        <input
                          type="range"
                          min={2}
                          max={24}
                          step={1}
                          value={penWidth}
                          onChange={(e) => setPenWidth(Number(e.target.value))}
                          className="w-full accent-amber-400 cursor-pointer"
                        />
                        <span className="w-4 h-4 rounded-full bg-slate-200 shrink-0" />
                      </div>
                    </div>
                  )}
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

            {/* Interactive Step Progress Strip & Guided Enforcement Alert */}
            {hasActiveSteps && (
              <div className="space-y-2">
                <div className="px-3 py-2 rounded-xl bg-slate-950/90 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
                  <div className="flex items-center gap-2 text-emerald-300">
                    <Compass className="w-3.5 h-3.5 shrink-0" />
                    {activeStep ? (
                      <span>
                        {t('writing_step_current_label', 'الخطوة المطلوبة:')} {activeStep.stepNumber}{' '}
                        {t('writing_step_of_label', 'من')} {stepsList.length}
                        {activeStep.title ? ` — ${activeStep.title}` : ''}
                      </span>
                    ) : (
                      <span>
                        {t('writing_steps_all_done', 'اكتمل تتبع جميع الخطوات — يمكنك المتابعة أو الإرسال ✅')} ({stepsList.length}/{stepsList.length})
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 font-mono tabular-nums">
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      {completedStepCount}/{stepsList.length}
                    </span>
                    {startViolations + endViolations > 0 && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/30">
                        {t('writing_path_errors_label', 'أخطاء المسار:')} {startViolations + endViolations}
                      </span>
                    )}
                  </div>
                </div>

                {stepGuidanceAlert && (
                  <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/45 text-amber-200 text-xs font-black flex items-center justify-between gap-2">
                    <span>⚠️ {stepGuidanceAlert}</span>
                    <button
                      type="button"
                      onClick={() => setStepGuidanceAlert(null)}
                      className="text-amber-300 hover:text-white cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Pure White 2D Whiteboard with 1:1 Image + Step-Guide Stage Alignment */}
            <div
              ref={boardBoxRef}
              className="relative w-full h-64 sm:h-80 rounded-2xl bg-white border-2 border-slate-700 shadow-inner overflow-hidden select-none"
            >
              {/* Centered Exact-Aspect Stage holding Trace Image & Step-Guide SVG together */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div
                  className="relative shrink-0"
                  style={{ width: `${stageW}px`, height: `${stageH}px` }}
                >
                  {showTrace && !parsedDiff.hideImage && (
                    lesson.imageUrl && !traceImgFailed ? (
                      <img
                        src={lesson.imageUrl}
                        alt={lesson.title}
                        referrerPolicy="no-referrer"
                        onLoad={(e) => {
                          const nw = e.currentTarget.naturalWidth;
                          const nh = e.currentTarget.naturalHeight;
                          if (nw > 0 && nh > 0) {
                            setImageAspect(nw / nh);
                          }
                        }}
                        onError={() => setTraceImgFailed(true)}
                        className="w-full h-full object-fill opacity-25 select-none pointer-events-none"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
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
                      </div>
                    )
                  )}

                  {showSteps && hasActiveSteps && (
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="absolute inset-0 w-full h-full pointer-events-none z-20"
                    >
                      {stepsList.map((st, idx) => {
                        const sx = st.startX * 100;
                        const sy = st.startY * 100;
                        const ex = st.endX * 100;
                        const ey = st.endY * 100;
                        const isDone = idx < completedStepCount;
                        const isActive = idx === completedStepCount;
                        const opacityVal = isDone ? 0.35 : isActive ? 1 : 0.4;

                        return (
                          <g key={st.id || st.stepNumber} opacity={opacityVal}>
                            {/* Target Red End Dot */}
                            {isActive && pulseErrorKind === 'end' && (
                              <circle
                                cx={ex}
                                cy={ey}
                                r="3.8"
                                fill="none"
                                stroke="#e11d48"
                                strokeWidth="0.6"
                              />
                            )}
                            <circle
                              cx={ex}
                              cy={ey}
                              r={isActive ? 2.1 : 1.3}
                              fill={isDone ? '#10b981' : '#e11d48'}
                              stroke="#ffffff"
                              strokeWidth="0.45"
                            />

                            {/* Start Green Dot (with active highlight ring & number) */}
                            {isActive && (
                              <circle
                                cx={sx}
                                cy={sy}
                                r={pulseErrorKind === 'start' ? '4.8' : '3.8'}
                                fill="none"
                                stroke={pulseErrorKind === 'start' ? '#f59e0b' : '#10b981'}
                                strokeWidth="0.65"
                              />
                            )}
                            <circle
                              cx={sx}
                              cy={sy}
                              r={isActive ? 2.9 : 2.1}
                              fill={isDone ? '#059669' : '#059669'}
                              stroke="#ffffff"
                              strokeWidth="0.5"
                            />
                            <text
                              x={sx}
                              y={sy + 0.9}
                              textAnchor="middle"
                              fontSize={isActive ? '2.7' : '2.2'}
                              fontWeight="bold"
                              fill="#ffffff"
                            >
                              {isDone ? '✓' : st.stepNumber}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  )}
                </div>
              </div>

              {/* Layer 2: Interactive transparent HTML5 Canvas covering entire pure white board */}
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishStroke}
                onPointerCancel={finishStroke}
                onPointerLeave={finishStroke}
                className="absolute inset-0 w-full h-full touch-none cursor-crosshair z-10"
              />

              {strokes.length === 0 && (
                <div className="absolute bottom-2.5 inset-x-0 text-center pointer-events-none z-20">
                  <span className="px-3 py-1 rounded-full bg-slate-900/10 text-slate-600 text-[11px] font-bold">
                    {t('writing_draw_hint_clean', 'اكتب هنا بالقلم أو بإصبعك')}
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
          /* Evaluation & Preview Box (4-Mode Result Visibility + Closeable Window on Close) */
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
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {Number(activeScore ?? 0) >= 65 ? (
                        <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-6 h-6 text-amber-400 shrink-0" />
                      )}
                      <div>
                        <div className="text-[11px] font-bold text-slate-400">
                          {t('writing_score_label', 'تقييم الخط والكتابة')}
                        </div>
                        <div className="text-sm sm:text-base font-black text-white">
                          {activeGradeDisplay || getLocalizedEvaluationGrade(hasSavedResult ? 'تم التقييم' : 'لم يُجب', language)}
                        </div>
                      </div>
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
                      style={{
                        width: `${Math.max(4, Math.min(100, Number(activeScore ?? 0)))}%`,
                      }}
                    />
                  </div>

                  {(typeof activeStepScore === 'number' ||
                    typeof activeTemplateScore === 'number' ||
                    typeof activeAiScore === 'number') && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-bold">
                      {typeof activeStepScore === 'number' && (
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono tabular-nums">
                          {t('writing_step_score_label', 'الخطوات:')} {activeStepScore}%
                        </span>
                      )}
                      {typeof activeTemplateScore === 'number' && (
                        <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-mono tabular-nums">
                          {t('writing_template_score_label', 'تطابق القالب:')} {activeTemplateScore}%
                        </span>
                      )}
                      {typeof activeAiScore === 'number' && (
                        <span className="px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-500/30 text-sky-300 font-mono tabular-nums">
                          {t('writing_ai_score_label', 'تقييم الشكل AI:')} {activeAiScore}%
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {activeFeedbackDisplay && (
                  <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 text-xs text-slate-200 leading-relaxed font-bold">
                    {activeFeedbackDisplay}
                  </div>
                )}

                {activeStrokeAdviceDisplay && (
                  <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 font-bold flex items-start gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>{activeStrokeAdviceDisplay}</span>
                  </div>
                )}
              </>
            ) : visibility.canShowScore ? (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-emerald-300 text-xs font-black">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>{t('writing_submitted_score_only', 'تم إرسال كتابتك — درجتك المبدئية:')}</span>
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
                    style={{
                      width: `${Math.max(4, Math.min(100, Number(activeScore ?? 0)))}%`,
                    }}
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
                    {t('writing_submitted_hidden', 'تم إرسال كتابتك للمعلم بنجاح ✅')}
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

            {activeSnapshot && visibility.canShowDetails && (
              <div className="p-2 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1.5">
                <div className="text-[11px] font-bold text-slate-400">
                  {t('writing_your_board', 'لوحة كتابتك المرسلة:')}
                </div>
                <img
                  src={activeSnapshot}
                  alt={lesson.title}
                  className="w-full max-h-48 object-contain rounded-lg bg-white border border-slate-700"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {spokeSyncedLocal && (
                <span className="text-[10px] text-sky-400 font-bold">
                  {t('pron_synced_badge', '✓ تمت المزامنة مع spoke-2')} (answers 4)
                </span>
              )}

              <div className="ms-auto flex flex-wrap items-center gap-2">
                {canRetry && (
                  <button
                    type="button"
                    onClick={handleRetryClick}
                    className="px-4 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 border border-amber-500/40 text-amber-200 text-xs font-black flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {t('writing_retry_btn', 'إعادة الكتابة لتحسين الخط')} ({retriesRemaining})
                    </span>
                  </button>
                )}

                {isClosed && (
                  <button
                    type="button"
                    onClick={() => {
                      setDismissedClosedRound(activeExercise.roundId);
                      try {
                        localStorage.setItem('liveWritingDismissedClosedRoundId', activeExercise.roundId);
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
