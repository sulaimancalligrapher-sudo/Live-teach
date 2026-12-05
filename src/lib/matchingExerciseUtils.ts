import { LiveExerciseConnectionAttempt } from '../types';

export type QuestionBlockType = 'text' | 'image' | 'audio';

export interface QuestionBlock {
  type: QuestionBlockType;
  value: string;
  label?: string;
}

export type MatchingCardType = 'text' | 'image' | 'audio';

export interface ParsedMatchingCard {
  type: MatchingCardType;
  text: string;
  mediaUrl: string;
  rawValue: string;
}

const IMAGE_PREFIX_RE = /^(?:صورة|img|image)\s*:\s*/i;
const AUDIO_PREFIX_RE = /^(?:صوت|aud|audio)\s*:\s*/i;
const TEXT_PREFIX_RE = /^(?:نص|text)\s*:\s*/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp)(\?.*)?$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|m4a|aac|webm)(\?.*)?$/i;

export function extractSpokeDriveFileId(url?: string): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  const match1 = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (match1 && match1[1]) return match1[1];
  const match2 = trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (match2 && match2[1]) return match2[1];
  const match3 = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (match3 && match3[1]) return match3[1];
  if (/^[a-zA-Z0-9_-]{25,}$/.test(trimmed)) return trimmed;
  return null;
}

export function normalizeSpokeMediaUrl(
  url?: string,
  type: 'image' | 'audio' = 'image',
  options?: { transcodeWav?: boolean }
): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;

  const driveId = extractSpokeDriveFileId(trimmed);
  if (driveId) {
    if (type === 'image') {
      return `https://drive.google.com/thumbnail?id=${driveId}&sz=w1000`;
    }
    return options?.transcodeWav
      ? `/api/proxy-drive?id=${encodeURIComponent(driveId)}&transcode=wav`
      : `/api/proxy-drive?id=${encodeURIComponent(driveId)}`;
  }

  if (trimmed.includes('dropbox.com')) {
    const clean = trimmed.replace(/\?dl=0$/, '').replace(/\?dl=1$/, '');
    return clean.includes('?') ? `${clean}&raw=1` : `${clean}?raw=1`;
  }

  if (trimmed.includes('github.com') && trimmed.includes('/blob/')) {
    return trimmed.replace('github.com', 'raw.githubusercontent.com').replace('/blob/', '/');
  }

  return trimmed;
}

export function getAlternativeSpokeAudioUrls(url?: string, preferWav = false): string[] {
  if (!url) return [];
  const trimmed = url.trim();
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return [trimmed];

  const driveId = extractSpokeDriveFileId(trimmed);
  if (driveId) {
    const rawProxy = `/api/proxy-drive?id=${encodeURIComponent(driveId)}`;
    const wavProxy = `/api/proxy-drive?id=${encodeURIComponent(driveId)}&transcode=wav`;
    const directDrive = `https://docs.google.com/uc?export=download&id=${encodeURIComponent(driveId)}`;
    return preferWav
      ? [wavProxy, rawProxy, directDrive]
      : [rawProxy, wavProxy, directDrive];
  }

  const normalized = normalizeSpokeMediaUrl(trimmed, 'audio');
  return Array.from(new Set([normalized, trimmed].filter(Boolean)));
}

export function parseMatchingQuestionBlocks(rawQuestion?: string): QuestionBlock[] {
  const raw = String(rawQuestion || '').trim();
  if (!raw) return [];
  const segments = raw.split('|').map((s) => s.trim()).filter(Boolean);
  const blocks: QuestionBlock[] = [];

  for (const seg of segments) {
    const sepIdx = seg.indexOf('::');
    const firstPart = (sepIdx !== -1 ? seg.slice(0, sepIdx) : seg).trim();
    const labelPart = (sepIdx !== -1 ? seg.slice(sepIdx + 2) : '').trim();

    if (IMAGE_PREFIX_RE.test(firstPart)) {
      const val = firstPart.replace(IMAGE_PREFIX_RE, '').trim();
      if (val) blocks.push({ type: 'image', value: val, label: labelPart || undefined });
    } else if (AUDIO_PREFIX_RE.test(firstPart)) {
      const val = firstPart.replace(AUDIO_PREFIX_RE, '').trim();
      if (val) blocks.push({ type: 'audio', value: val, label: labelPart || undefined });
    } else if (TEXT_PREFIX_RE.test(seg)) {
      const val = seg.replace(TEXT_PREFIX_RE, '').trim();
      if (val) blocks.push({ type: 'text', value: val });
    } else if (IMAGE_EXT_RE.test(firstPart) || firstPart.startsWith('data:image/')) {
      blocks.push({ type: 'image', value: firstPart, label: labelPart || undefined });
    } else if (AUDIO_EXT_RE.test(firstPart) || firstPart.startsWith('data:audio/')) {
      blocks.push({ type: 'audio', value: firstPart, label: labelPart || undefined });
    } else {
      blocks.push({ type: 'text', value: seg });
    }
  }
  return blocks;
}

export function getMatchingQuestionPlainText(rawQuestion?: string): string {
  const blocks = parseMatchingQuestionBlocks(rawQuestion);
  const textParts = blocks.filter((b) => b.type === 'text').map((b) => b.value);
  if (textParts.length > 0) return textParts.join(' — ');
  const hasImg = blocks.some((b) => b.type === 'image');
  const hasAud = blocks.some((b) => b.type === 'audio');
  if (hasImg && hasAud) return 'سؤال مصوّر ومسموع (صورة + صوت)';
  if (hasImg) return 'سؤال بالصورة';
  if (hasAud) return 'سؤال صوتي';
  return String(rawQuestion || '').trim();
}

export function parseMatchingCardValue(raw?: string): ParsedMatchingCard {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return { type: 'text', text: '', mediaUrl: '', rawValue: '' };
  }
  const sepIdx = trimmed.indexOf('::');
  const firstPart = (sepIdx !== -1 ? trimmed.slice(0, sepIdx) : trimmed).trim();
  const spokenPart = (sepIdx !== -1 ? trimmed.slice(sepIdx + 2) : '').trim();

  if (IMAGE_PREFIX_RE.test(firstPart)) {
    return {
      type: 'image',
      mediaUrl: firstPart.replace(IMAGE_PREFIX_RE, '').trim(),
      text: spokenPart,
      rawValue: trimmed,
    };
  }
  if (AUDIO_PREFIX_RE.test(firstPart)) {
    return {
      type: 'audio',
      mediaUrl: firstPart.replace(AUDIO_PREFIX_RE, '').trim(),
      text: spokenPart,
      rawValue: trimmed,
    };
  }
  if (IMAGE_EXT_RE.test(firstPart) || firstPart.startsWith('data:image/')) {
    return {
      type: 'image',
      mediaUrl: firstPart,
      text: spokenPart,
      rawValue: trimmed,
    };
  }
  if (AUDIO_EXT_RE.test(firstPart) || firstPart.startsWith('data:audio/')) {
    return {
      type: 'audio',
      mediaUrl: firstPart,
      text: spokenPart,
      rawValue: trimmed,
    };
  }
  return {
    type: 'text',
    text: trimmed,
    mediaUrl: '',
    rawValue: trimmed,
  };
}

export function getMatchingCardPreviewText(raw?: string): string {
  const parsed = parseMatchingCardValue(raw);
  if (parsed.type === 'image') {
    return parsed.text ? `🖼️ ${parsed.text}` : '🖼️ صورة';
  }
  if (parsed.type === 'audio') {
    return parsed.text ? `🔊 ${parsed.text}` : '🔊 ملف صوتي';
  }
  return parsed.text;
}

/**
 * Generates a crisp RTL answer scorecard JPEG image (both base64 raw payload for Drive upload
 * and dataUrl for instant preview) summarizing the student's matching exercise performance.
 */
export function renderMatchingSnapshotCanvasDataUrl(params: {
  studentName: string;
  sheetNumber?: string;
  subjectName: string;
  exerciseNumber: number;
  questionText: string;
  correctCount: number;
  wrongCount: number;
  totalPairs: number;
  percentage: number;
  formulaString: string;
  connections: LiveExerciseConnectionAttempt[];
}): { dataUrl: string; base64Data: string; mimeType: string } | null {
  try {
    const rows = params.connections.slice(0, 10);
    const width = 900;
    const height = Math.max(460, 290 + rows.length * 56);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, width, height);

    // Header gradient banner
    const grad = ctx.createLinearGradient(0, 0, width, 120);
    grad.addColorStop(0, '#065f46');
    grad.addColorStop(1, '#0f766e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, 122);

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';

    // Title
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px Arial, sans-serif';
    ctx.fillText(`بطاقة توثيق حل تمرين الوصل والمطابقة`, width - 36, 48);

    ctx.fillStyle = '#d1fae5';
    ctx.font = 'bold 19px Arial, sans-serif';
    const studentMeta = params.sheetNumber
      ? `الطالب: ${params.studentName}  |  الرقم: ${params.sheetNumber}`
      : `الطالب: ${params.studentName}`;
    ctx.fillText(studentMeta, width - 36, 86);

    // Score badge on left
    ctx.textAlign = 'left';
    const pctColor = params.percentage >= 80 ? '#10b981' : params.percentage >= 50 ? '#f59e0b' : '#f43f5e';
    ctx.fillStyle = '#020617';
    ctx.fillRect(32, 24, 150, 74);
    ctx.strokeStyle = pctColor;
    ctx.lineWidth = 3;
    ctx.strokeRect(32, 24, 150, 74);
    ctx.fillStyle = pctColor;
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${params.percentage}%`, 107, 73);

    // Exercise meta bar
    ctx.textAlign = 'right';
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(28, 138, width - 56, 76);
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillText(
      `الموضوع: ${params.subjectName} — تمرين رقم ${params.exerciseNumber}`,
      width - 44,
      170
    );
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '16px Arial, sans-serif';
    const qSummary = getMatchingQuestionPlainText(params.questionText).slice(0, 75);
    ctx.fillText(`${qSummary}  |  ${params.formulaString}`, width - 44, 200);

    // Pair rows
    let y = 240;
    rows.forEach((conn, idx) => {
      ctx.fillStyle = conn.isCorrect ? 'rgba(16, 185, 129, 0.14)' : 'rgba(244, 63, 94, 0.16)';
      ctx.fillRect(28, y, width - 56, 46);
      ctx.strokeStyle = conn.isCorrect ? 'rgba(16, 185, 129, 0.45)' : 'rgba(244, 63, 94, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(28, y, width - 56, 46);

      const rightLabel = getMatchingCardPreviewText(conn.rightText).slice(0, 28);
      const leftLabel = getMatchingCardPreviewText(conn.leftText).slice(0, 28);

      ctx.fillStyle = conn.isCorrect ? '#34d399' : '#fb7185';
      ctx.font = 'bold 20px Arial, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${idx + 1}. ${conn.isCorrect ? '✓' : '✗'}`, width - 44, y + 30);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 18px Arial, sans-serif';
      ctx.fillText(`${rightLabel}   ⟷   ${leftLabel}`, width - 115, y + 30);

      if (!conn.isCorrect && conn.correctLeftText) {
        const expected = getMatchingCardPreviewText(conn.correctLeftText).slice(0, 22);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#fbbf24';
        ctx.font = '15px Arial, sans-serif';
        ctx.fillText(`الصحيح: ${expected}`, 44, y + 29);
      }
      y += 54;
    });

    // Footer timestamp
    ctx.textAlign = 'center';
    ctx.fillStyle = '#64748b';
    ctx.font = '14px Arial, sans-serif';
    const stamp = new Date().toLocaleString('ar-SA');
    ctx.fillText(`تم الحفظ تلقائياً من الحصة التفاعلية المباشرة — ${stamp}`, width / 2, height - 22);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const base64Data = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
    return { dataUrl, base64Data, mimeType: 'image/jpeg' };
  } catch {
    return null;
  }
}
