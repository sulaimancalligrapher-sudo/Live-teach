import { parseMatchingQuestionBlocks } from './matchingExerciseUtils';
import {
  getLocalizedEvaluationGrade,
  getPronunciationGradeLabel,
  stripArabicDiacritics,
} from './pronunciationUtils';

export interface ParsedDictationExercise {
  promptText: string;
  imageUrls: string[];
  audioUrls: string[];
  fullCorrectText: string;
  blankTargetText: string;
  blankTemplateDisplay: string;
  isFillInBlank: boolean;
  isAudioOnly: boolean;
  noReview: boolean;
  ttsText: string;
}

export interface DictationDiffToken {
  expectedChar: string;
  actualChar: string;
  status: 'correct' | 'wrong' | 'missing' | 'extra';
}

export interface DictationEvaluationResult {
  score: number;
  correctCount: number;
  wrongCount: number;
  totalUnits: number;
  isMatch: boolean;
  grade: string;
  gradeLocalized: string;
  feedback: string;
  feedbackLocalized: string;
  expectedText: string;
  studentText: string;
  diffTokens: DictationDiffToken[];
}

export function normalizeDictationText(
  raw: string,
  strictness: 'flexible' | 'strict' = 'flexible'
): string {
  const cleaned = stripArabicDiacritics(String(raw || ''))
    .replace(/ـ/g, '')
    .replace(/[؟?!.,،؛:"'()\[\]{}«»\-_|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (strictness === 'strict') {
    return cleaned;
  }

  return cleaned
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

export function parseDictationExerciseData(params: {
  questionText?: string;
  correctAnswer?: string;
  settingsString?: string;
}): ParsedDictationExercise {
  const blocks = parseMatchingQuestionBlocks(params.questionText || '');
  const textParts = blocks.filter((b) => b.type === 'text').map((b) => b.value);
  const imageUrls = blocks.filter((b) => b.type === 'image').map((b) => b.value);
  const audioUrls = blocks.filter((b) => b.type === 'audio').map((b) => b.value);

  const promptText =
    textParts.join(' — ') ||
    (imageUrls.length > 0 && audioUrls.length > 0
      ? 'اكتب ما تسمعه وتشاهد صورته'
      : audioUrls.length > 0
      ? 'استمع جيداً واكتب الكلمة أو الجملة الصحيحة'
      : 'اكتب الإجابة الصحيحة بالإملاء');

  const rawAnswer = String(params.correctAnswer || '').trim();
  const hasPipe = rawAnswer.includes('|');

  let fullCorrectText = rawAnswer;
  let blankTargetText = rawAnswer;
  let blankTemplateDisplay = '';
  let isFillInBlank = false;

  if (hasPipe) {
    const rawSegs = rawAnswer.split('|').map((s) => s.trim()).filter(Boolean);
    isFillInBlank = rawSegs.length >= 2;
    const isWordJoined =
      rawSegs.some((s) => s.includes('ـ')) ||
      rawSegs.every((s) => !s.includes(' ') && s.length <= 5);

    if (isWordJoined) {
      fullCorrectText = rawSegs.join('').replace(/ـ/g, '').trim();
    } else {
      fullCorrectText = rawSegs.join(' ').replace(/\s+/g, ' ').trim();
    }

    const midIdx = rawSegs.length >= 3 ? Math.floor(rawSegs.length / 2) : rawSegs.length - 1;
    blankTargetText = (rawSegs[midIdx] || fullCorrectText).replace(/ـ/g, '').trim();
    blankTemplateDisplay = rawSegs
      .map((s, idx) => (idx === midIdx ? ' [ ..... ] ' : s))
      .join(isWordJoined ? '' : ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const settingsLower = String(params.settingsString || '').trim();
  const isAudioOnly = settingsLower.includes('صوت فقط');
  const noReview = settingsLower.includes('لا تراجع');

  return {
    promptText,
    imageUrls,
    audioUrls,
    fullCorrectText,
    blankTargetText,
    blankTemplateDisplay,
    isFillInBlank,
    isAudioOnly,
    noReview,
    ttsText: fullCorrectText,
  };
}

function alignCharsForSpokeStyleDiff(
  expectedRaw: string,
  actualRaw: string,
  strictness: 'flexible' | 'strict'
): {
  tokens: DictationDiffToken[];
  correctCount: number;
  wrongCount: number;
  totalUnits: number;
} {
  const expDisplay = Array.from(expectedRaw.replace(/\s+/g, ' ').trim());
  const actDisplay = Array.from(actualRaw.replace(/\s+/g, ' ').trim());

  const charsMatch = (a: string, b: string) =>
    normalizeDictationText(a, strictness) === normalizeDictationText(b, strictness);

  const m = expDisplay.length;
  const n = actDisplay.length;

  if (m === 0 && n === 0) {
    return { tokens: [], correctCount: 0, wrongCount: 0, totalUnits: 1 };
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (charsMatch(expDisplay[i - 1], actDisplay[j - 1])) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] =
          1 +
          Math.min(
            dp[i - 1][j - 1], // substitute
            dp[i - 1][j],     // delete (missing char in student input)
            dp[i][j - 1]      // insert (extra char in student input)
          );
      }
    }
  }

  const tokens: DictationDiffToken[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && charsMatch(expDisplay[i - 1], actDisplay[j - 1])) {
      tokens.push({
        expectedChar: expDisplay[i - 1],
        actualChar: actDisplay[j - 1],
        status: 'correct',
      });
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      tokens.push({
        expectedChar: expDisplay[i - 1],
        actualChar: actDisplay[j - 1],
        status: 'wrong',
      });
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || dp[i][j] === dp[i - 1][j] + 1)) {
      tokens.push({
        expectedChar: expDisplay[i - 1],
        actualChar: '',
        status: 'missing',
      });
      i -= 1;
    } else {
      tokens.push({
        expectedChar: '',
        actualChar: actDisplay[j - 1],
        status: 'extra',
      });
      j -= 1;
    }
  }

  tokens.reverse();

  const correctCount = tokens.filter((t) => t.status === 'correct').length;
  const wrongCount = tokens.filter((t) => t.status !== 'correct').length;
  const totalUnits = Math.max(1, expDisplay.length, tokens.length);

  return { tokens, correctCount, wrongCount, totalUnits };
}

export function evaluateArabicDictation(params: {
  studentInput: string;
  questionText?: string;
  correctAnswer: string;
  settingsString?: string;
  strictness?: 'flexible' | 'strict';
  lang?: 'ar' | 'th' | 'en';
}): DictationEvaluationResult {
  const strictness = params.strictness === 'strict' ? 'strict' : 'flexible';
  const lang: 'ar' | 'th' | 'en' =
    params.lang === 'th' || params.lang === 'en' ? params.lang : 'ar';

  const parsed = parseDictationExerciseData({
    questionText: params.questionText,
    correctAnswer: params.correctAnswer,
    settingsString: params.settingsString,
  });

  const cleanStudent = stripArabicDiacritics(String(params.studentInput || ''))
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanFullTarget = stripArabicDiacritics(parsed.fullCorrectText)
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanBlankTarget = stripArabicDiacritics(parsed.blankTargetText)
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanStudent) {
    const arFb = 'لم يتم إدخال نص إملائي بعد. اكتب الإجابة ثم أعد الإرسال.';
    const locFb =
      lang === 'th'
        ? 'ยังไม่ได้พิมพ์คำตอบ กรุณาพิมพ์คำภาษาอาหรับแล้วกดส่งอีกครั้ง'
        : lang === 'en'
        ? 'No text was entered yet. Please type your answer and submit again.'
        : arFb;
    return {
      score: 0,
      correctCount: 0,
      wrongCount: Math.max(1, Array.from(cleanFullTarget).length),
      totalUnits: Math.max(1, Array.from(cleanFullTarget).length),
      isMatch: false,
      grade: 'يحتاج إلى إعادة',
      gradeLocalized: getLocalizedEvaluationGrade('يحتاج إلى إعادة', lang),
      feedback: arFb,
      feedbackLocalized: locFb,
      expectedText: cleanFullTarget,
      studentText: '',
      diffTokens: Array.from(cleanFullTarget).map((ch) => ({
        expectedChar: ch,
        actualChar: '',
        status: 'missing',
      })),
    };
  }

  // Evaluate against full answer; if fill-in-the-blank, also check blank segment & pick higher match
  const fullAlign = alignCharsForSpokeStyleDiff(cleanFullTarget, cleanStudent, strictness);
  let chosenTarget = cleanFullTarget;
  let chosenAlign = fullAlign;

  if (parsed.isFillInBlank && cleanBlankTarget && cleanBlankTarget !== cleanFullTarget) {
    const blankAlign = alignCharsForSpokeStyleDiff(cleanBlankTarget, cleanStudent, strictness);
    const fullPct = Math.round((fullAlign.correctCount / fullAlign.totalUnits) * 100);
    const blankPct = Math.round((blankAlign.correctCount / blankAlign.totalUnits) * 100);
    if (blankPct > fullPct) {
      chosenTarget = cleanBlankTarget;
      chosenAlign = blankAlign;
    }
  }

  const normStudent = normalizeDictationText(cleanStudent, strictness);
  const normExpected = normalizeDictationText(chosenTarget, strictness);

  let score =
    normStudent === normExpected
      ? 100
      : Math.round((chosenAlign.correctCount / chosenAlign.totalUnits) * 100);
  score = Math.max(0, Math.min(100, score));

  const isMatch = score >= 80;
  const grade = getPronunciationGradeLabel(score);
  const gradeLocalized = getLocalizedEvaluationGrade(grade, lang);

  let feedback = '';
  let feedbackLocalized = '';

  if (score === 100) {
    feedback = `إملاء صحيح 100%! كتبت «${cleanStudent}» بإتقان تام.`;
    feedbackLocalized =
      lang === 'th'
        ? `สะกดถูกต้อง 100%! คุณพิมพ์ "${cleanStudent}" ได้สมบูรณ์แบบ`
        : lang === 'en'
        ? `100% accurate spelling! You wrote "${cleanStudent}" perfectly.`
        : feedback;
  } else if (score >= 80) {
    feedback = `إملاء جيد جداً (${score}%)! راجع الحروف المظللة بالأحمر بدقة.`;
    feedbackLocalized =
      lang === 'th'
        ? `สะกดได้ดีมาก (${score}%)! ตรวจสอบตัวอักษรที่ไฮไลต์สีแดงอีกครั้ง`
        : lang === 'en'
        ? `Very good spelling (${score}%)! Review the highlighted letters carefully.`
        : feedback;
  } else {
    feedback = `يوجد اختلاف في بعض الحروف عن الكلمة الصحيحة «${chosenTarget}».`;
    feedbackLocalized =
      lang === 'th'
        ? `มีตัวอักษรบางส่วนต่างจากคำที่ถูกต้อง "${chosenTarget}" ลองทบทวนดูอีกครั้ง`
        : lang === 'en'
        ? `Some letters differ from the correct spelling "${chosenTarget}". Review and try again.`
        : feedback;
  }

  return {
    score,
    correctCount: chosenAlign.correctCount,
    wrongCount: chosenAlign.wrongCount,
    totalUnits: chosenAlign.totalUnits,
    isMatch,
    grade,
    gradeLocalized,
    feedback,
    feedbackLocalized,
    expectedText: chosenTarget,
    studentText: cleanStudent,
    diffTokens: chosenAlign.tokens,
  };
}
