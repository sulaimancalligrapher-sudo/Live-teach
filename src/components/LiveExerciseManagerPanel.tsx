import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Link2,
  Mic,
  PenTool,
  Keyboard,
  Volume2,
  Pause,
  Play,
  Square,
  LogOut,
  Settings,
  RefreshCw,
  Users,
  CheckCircle2,
  Clock,
  Camera,
  FileSpreadsheet,
  Sliders,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Save,
  Loader2,
  X,
  Eye,
  EyeOff,
  BookOpen,
  Search,
} from 'lucide-react';
import {
  ExerciseResultVisibilityMode,
  LiveConnectedStudent,
  LiveExerciseActiveState,
  LiveExerciseConfigState,
  LiveExerciseSheetRecord,
  LiveExerciseSubmissionRecord,
  LiveExerciseType,
  SpokeDictationExercise,
  SpokeDictationSubject,
  SpokeMatchingExercise,
  SpokeMatchingSubject,
  SpokePronunciationItem,
  SpokePronunciationSubject,
  SpokeScheduleData,
  SpokeWritingLesson,
  SpokeWritingSubject,
  normalizeArabicText,
} from '../types';
import {
  SPOKE2_DEFAULT_WEBHOOK_URL,
  fetchLiveExerciseResultsFromSheet,
  fetchSpokeDictationApi,
  fetchSpokeMatchingApi,
  fetchSpokePronunciationApi,
  fetchSpokeScheduleApi,
  fetchSpokeWritingLessonsApi,
  parseSpokeWritingDifficulty,
  saveLiveExerciseResultToSheetApi,
  setSpokeWebhookUrlLocal,
  setupLiveExercisesSheetApi,
} from '../api';
import {
  closeLiveMatchingExercise,
  defaultLiveExerciseConfigState,
  exitAndResetLiveExercise,
  revealLiveExerciseResults,
  startLiveDictationExercise,
  startLiveMatchingExercise,
  startLivePronunciationExercise,
  startLiveWritingExercise,
  submitLiveMatchingStudentResult,
  subscribeToLiveExerciseConfig,
  subscribeToLiveExerciseSubmissions,
  updateLiveExerciseOptions,
  updateLiveExerciseVisibilityByType,
  updateLiveExerciseWebhookUrl,
} from '../lib/firebaseLiveService';
import {
  getAlternativeSpokeAudioUrls,
  getMatchingCardPreviewText,
  getMatchingQuestionPlainText,
  normalizeSpokeMediaUrl,
} from '../lib/matchingExerciseUtils';
import { parseDictationExerciseData } from '../lib/dictationUtils';
import { formatPronunciationDifficultyLabel } from '../lib/pronunciationUtils';

interface LiveExerciseManagerPanelProps {
  mode?: 'admin' | 'quick';
  connectedStudents?: LiveConnectedStudent[];
  onNotice?: (text: string, type: 'success' | 'error') => void;
}

export default function LiveExerciseManagerPanel({
  mode = 'admin',
  connectedStudents = [],
  onNotice,
}: LiveExerciseManagerPanelProps) {
  const [config, setConfig] = useState<LiveExerciseConfigState>(defaultLiveExerciseConfigState);
  const [submissions, setSubmissions] = useState<LiveExerciseSubmissionRecord[]>([]);
  const [schedule, setSchedule] = useState<SpokeScheduleData | null>(null);
  const [subjects, setSubjects] = useState<SpokeMatchingSubject[]>([]);
  const [pronSubjects, setPronSubjects] = useState<SpokePronunciationSubject[]>([]);
  const [writingSubjects, setWritingSubjects] = useState<SpokeWritingSubject[]>([]);
  const [dictationSubjects, setDictationSubjects] = useState<SpokeDictationSubject[]>([]);

  const [webhookDraft, setWebhookDraft] = useState<string>(SPOKE2_DEFAULT_WEBHOOK_URL);
  const [isLoadingSpoke, setIsLoadingSpoke] = useState(false);
  const [spokeError, setSpokeError] = useState<string | null>(null);

  // Exercise mode selector: Matching vs Pronunciation vs Writing vs Dictation
  const [exerciseMode, setExerciseMode] = useState<LiveExerciseType>('matching');

  // Hierarchy selection: Program filter -> Program -> Classroom -> Topic -> Item/Exercise
  const [programFilterQuery, setProgramFilterQuery] = useState<string>(() => {
    try {
      return localStorage.getItem('live_ex_program_filter') || '';
    } catch {
      return '';
    }
  });
  const [selectedProgramId, setSelectedProgramId] = useState<string>('ALL');
  const [selectedClassroomId, setSelectedClassroomId] = useState<string>('ALL');
  const [selectedSubjectName, setSelectedSubjectName] = useState<string>('');
  const [selectedExerciseNumber, setSelectedExerciseNumber] = useState<number>(1);
  const [selectedPronSubjectName, setSelectedPronSubjectName] = useState<string>('');
  const [selectedPronItemId, setSelectedPronItemId] = useState<string>('');
  const [selectedWritingSubjectName, setSelectedWritingSubjectName] = useState<string>('');
  const [selectedWritingLessonId, setSelectedWritingLessonId] = useState<string>('');
  const [selectedDictSubjectName, setSelectedDictSubjectName] = useState<string>('');
  const [selectedDictExerciseNumber, setSelectedDictExerciseNumber] = useState<number>(1);
  const [dictationStrictness, setDictationStrictness] = useState<'flexible' | 'strict'>('flexible');

  const [isPlayingPreviewAudio, setIsPlayingPreviewAudio] = useState(false);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Collapsible sections (clean unified UX)
  const [openSelectorSection, setOpenSelectorSection] = useState<boolean>(true);
  const [openSettingsDrawer, setOpenSettingsDrawer] = useState<boolean>(false);
  const [openResultsSection, setOpenResultsSection] = useState<boolean>(true);
  const [resultsTab, setResultsTab] = useState<'solved' | 'pending' | 'sheet' | null>(null);
  const [sheetFilterType, setSheetFilterType] = useState<'all' | 'matching' | 'pronunciation' | 'writing' | 'dictation'>('all');

  // Sheet history, duplicate-save guard & snapshot lightbox
  const autoSavedRoundsRef = useRef<Set<string>>(new Set());
  const [sheetHistory, setSheetHistory] = useState<LiveExerciseSheetRecord[]>([]);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sheetNeedsUpdate, setSheetNeedsUpdate] = useState<boolean>(false);
  const [isLoadingSheet, setIsLoadingSheet] = useState(false);
  const [isSavingSheet, setIsSavingSheet] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isClosingExercise, setIsClosingExercise] = useState(false);
  const [snapshotModalUrl, setSnapshotModalUrl] = useState<string | null>(null);
  const [localBanner, setLocalBanner] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const notify = (text: string, type: 'success' | 'error' = 'success') => {
    setLocalBanner({ text, type });
    if (onNotice) onNotice(text, type);
    setTimeout(() => {
      setLocalBanner((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  // Subscribe to Firestore live_sessions/live_exercise
  useEffect(() => {
    const unsub = subscribeToLiveExerciseConfig((st) => {
      setConfig(st);
      if (st.spokeWebhookUrl) {
        setWebhookDraft(st.spokeWebhookUrl);
        setSpokeWebhookUrlLocal(st.spokeWebhookUrl);
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to submissions for active roundId (and clear immediately when round is idle/exited)
  useEffect(() => {
    const roundId = config.activeExercise?.roundId;
    const status = config.activeExercise?.status;
    setSubmissions([]);
    if (!roundId || status === 'idle' || status === 'exited') return;
    const unsub = subscribeToLiveExerciseSubmissions(roundId, (list) => {
      setSubmissions(list);
    });
    return () => unsub();
  }, [config.activeExercise?.roundId, config.activeExercise?.status]);

  const loadSpokeData = async (urlOverride?: string) => {
    const targetUrl = (urlOverride || webhookDraft || SPOKE2_DEFAULT_WEBHOOK_URL).trim();
    setIsLoadingSpoke(true);
    setSpokeError(null);
    try {
      const [schedRes, matchRes, pronRes, writeRes, dictRes] = await Promise.all([
        fetchSpokeScheduleApi(targetUrl),
        fetchSpokeMatchingApi(targetUrl),
        fetchSpokePronunciationApi(targetUrl),
        fetchSpokeWritingLessonsApi(targetUrl),
        fetchSpokeDictationApi(targetUrl),
      ]);

      if (schedRes.success && schedRes.schedule) {
        setSchedule(schedRes.schedule);
      }
      if (matchRes.success && matchRes.subjects.length > 0) {
        setSubjects(matchRes.subjects);
        if (!selectedSubjectName) {
          setSelectedSubjectName(matchRes.subjects[0].subjectName);
          if (matchRes.subjects[0].exercises[0]) {
            setSelectedExerciseNumber(matchRes.subjects[0].exercises[0].exerciseNumber);
          }
        }
      }
      if (pronRes.success && pronRes.subjects.length > 0) {
        setPronSubjects(pronRes.subjects);
        if (!selectedPronSubjectName) {
          setSelectedPronSubjectName(pronRes.subjects[0].subjectName);
          if (pronRes.subjects[0].items[0]) {
            setSelectedPronItemId(pronRes.subjects[0].items[0].id);
          }
        }
      }
      if (writeRes.success && writeRes.subjects.length > 0) {
        setWritingSubjects(writeRes.subjects);
        if (!selectedWritingSubjectName) {
          setSelectedWritingSubjectName(writeRes.subjects[0].subjectName);
          if (writeRes.subjects[0].lessons[0]) {
            setSelectedWritingLessonId(writeRes.subjects[0].lessons[0].id);
          }
        }
      }
      if (dictRes.success && dictRes.subjects.length > 0) {
        setDictationSubjects(dictRes.subjects);
        if (!selectedDictSubjectName) {
          setSelectedDictSubjectName(dictRes.subjects[0].subjectName);
          if (dictRes.subjects[0].exercises[0]) {
            setSelectedDictExerciseNumber(dictRes.subjects[0].exercises[0].exerciseNumber);
          }
        }
      }
      if (!matchRes.success && !pronRes.success && !writeRes.success && !dictRes.success) {
        setSpokeError(
          matchRes.error || pronRes.error || writeRes.error || dictRes.error || schedRes.error || 'تعذر جلب التمارين من spoke-2'
        );
      }
    } catch (err: any) {
      setSpokeError(err?.message || 'حدث خطأ أثناء الاتصال بـ spoke-2');
    } finally {
      setIsLoadingSpoke(false);
    }
  };

  // Initial load of spoke-2 data once config webhook resolves
  useEffect(() => {
    loadSpokeData(config.spokeWebhookUrl);
  }, [config.spokeWebhookUrl]);

  useEffect(() => {
    return () => {
      if (previewAudioRef.current) {
        try {
          previewAudioRef.current.pause();
        } catch {}
        previewAudioRef.current = null;
      }
    };
  }, []);

  // Persist program filter keyword locally
  useEffect(() => {
    try {
      localStorage.setItem('live_ex_program_filter', programFilterQuery);
    } catch {
      // ignore storage errors
    }
  }, [programFilterQuery]);

  // Derived filtered programs, classrooms & matching subjects by Program -> Classroom
  const availablePrograms = useMemo(() => schedule?.programs || [], [schedule]);

  const filteredPrograms = useMemo(() => {
    const q = normalizeArabicText(programFilterQuery.trim());
    if (!q) return availablePrograms;
    return availablePrograms.filter((p) => {
      const nAr = normalizeArabicText(p.name || '');
      const nEn = normalizeArabicText(p.nameEn || '');
      const nTh = normalizeArabicText(p.nameTh || '');
      return nAr.includes(q) || nEn.includes(q) || nTh.includes(q);
    });
  }, [availablePrograms, programFilterQuery]);

  // Reset program selection if current selection is filtered out by search query
  useEffect(() => {
    if (selectedProgramId === 'ALL') return;
    if (!filteredPrograms.some((p) => p.id === selectedProgramId)) {
      setSelectedProgramId('ALL');
      setSelectedClassroomId('ALL');
    }
  }, [filteredPrograms, selectedProgramId]);

  const availableClassrooms = useMemo(() => {
    const all = schedule?.classrooms || [];
    if (selectedProgramId === 'ALL') return all;
    return all.filter((c) => c.programId === selectedProgramId);
  }, [schedule, selectedProgramId]);

  const filteredMatchingTopics = useMemo<SpokeMatchingSubject[]>(() => {
    if (!schedule || (selectedProgramId === 'ALL' && selectedClassroomId === 'ALL')) {
      return subjects;
    }

    const matchingGroupIds = new Set<string>();
    (schedule.days || []).forEach((d) => {
      const pMatch = selectedProgramId === 'ALL' || d.programId === selectedProgramId;
      const cMatch = selectedClassroomId === 'ALL' || d.classroomId === selectedClassroomId;
      if (pMatch && cMatch) {
        (d.groupIds || []).forEach((gid) => matchingGroupIds.add(gid));
        if (d.groupId) matchingGroupIds.add(d.groupId);
      }
    });

    const allowedTopics = new Set<string>();
    (schedule.groups || []).forEach((g) => {
      const groupProgramMatch = selectedProgramId === 'ALL' || g.programId === selectedProgramId;
      const groupInClassroom =
        selectedClassroomId === 'ALL' ? groupProgramMatch : matchingGroupIds.has(g.id);

      if (groupInClassroom || (selectedClassroomId === 'ALL' && matchingGroupIds.has(g.id))) {
        (g.lessons || []).forEach((lesson) => {
          if (lesson.exerciseType === 'matching' && lesson.topicName) {
            allowedTopics.add(lesson.topicName.trim());
          }
        });
      }
    });

    // If selected classroom/program has assigned matching topics, filter; else fall back cleanly to all
    if (allowedTopics.size === 0) {
      return subjects;
    }
    const filtered = subjects.filter((s) => allowedTopics.has(s.subjectName.trim()));
    return filtered.length > 0 ? filtered : subjects;
  }, [schedule, subjects, selectedProgramId, selectedClassroomId]);

  // Ensure selectedSubjectName stays valid when filter changes
  useEffect(() => {
    if (filteredMatchingTopics.length === 0) return;
    const stillValid = filteredMatchingTopics.some((s) => s.subjectName === selectedSubjectName);
    if (!stillValid) {
      const firstSubj = filteredMatchingTopics[0];
      setSelectedSubjectName(firstSubj.subjectName);
      if (firstSubj.exercises[0]) {
        setSelectedExerciseNumber(firstSubj.exercises[0].exerciseNumber);
      }
    }
  }, [filteredMatchingTopics, selectedSubjectName]);

  const selectedSubject = useMemo(
    () =>
      filteredMatchingTopics.find((s) => s.subjectName === selectedSubjectName) ||
      filteredMatchingTopics[0] ||
      null,
    [filteredMatchingTopics, selectedSubjectName]
  );

  const selectedExercise = useMemo<SpokeMatchingExercise | null>(() => {
    if (!selectedSubject || !selectedSubject.exercises.length) return null;
    return (
      selectedSubject.exercises.find((e) => e.exerciseNumber === selectedExerciseNumber) ||
      selectedSubject.exercises[0]
    );
  }, [selectedSubject, selectedExerciseNumber]);

  const filteredPronTopics = useMemo<SpokePronunciationSubject[]>(() => {
    if (!schedule || (selectedProgramId === 'ALL' && selectedClassroomId === 'ALL')) {
      return pronSubjects;
    }

    const matchingGroupIds = new Set<string>();
    (schedule.days || []).forEach((d) => {
      const pMatch = selectedProgramId === 'ALL' || d.programId === selectedProgramId;
      const cMatch = selectedClassroomId === 'ALL' || d.classroomId === selectedClassroomId;
      if (pMatch && cMatch) {
        (d.groupIds || []).forEach((gid) => matchingGroupIds.add(gid));
        if (d.groupId) matchingGroupIds.add(d.groupId);
      }
    });

    const allowedTopics = new Set<string>();
    (schedule.groups || []).forEach((g) => {
      const groupProgramMatch = selectedProgramId === 'ALL' || g.programId === selectedProgramId;
      const groupInClassroom =
        selectedClassroomId === 'ALL' ? groupProgramMatch : matchingGroupIds.has(g.id);

      if (groupInClassroom || (selectedClassroomId === 'ALL' && matchingGroupIds.has(g.id))) {
        (g.lessons || []).forEach((lesson) => {
          if (lesson.exerciseType === 'pronunciation' && lesson.topicName) {
            allowedTopics.add(lesson.topicName.trim());
          }
        });
      }
    });

    if (allowedTopics.size === 0) {
      return pronSubjects;
    }
    const filtered = pronSubjects.filter((s) => allowedTopics.has(s.subjectName.trim()));
    return filtered.length > 0 ? filtered : pronSubjects;
  }, [schedule, pronSubjects, selectedProgramId, selectedClassroomId]);

  useEffect(() => {
    if (filteredPronTopics.length === 0) return;
    const stillValid = filteredPronTopics.some((s) => s.subjectName === selectedPronSubjectName);
    if (!stillValid) {
      const firstSubj = filteredPronTopics[0];
      setSelectedPronSubjectName(firstSubj.subjectName);
      if (firstSubj.items[0]) {
        setSelectedPronItemId(firstSubj.items[0].id);
      }
    }
  }, [filteredPronTopics, selectedPronSubjectName]);

  const selectedPronSubject = useMemo(
    () =>
      filteredPronTopics.find((s) => s.subjectName === selectedPronSubjectName) ||
      filteredPronTopics[0] ||
      null,
    [filteredPronTopics, selectedPronSubjectName]
  );

  const selectedPronItem = useMemo<SpokePronunciationItem | null>(() => {
    if (!selectedPronSubject || !selectedPronSubject.items.length) return null;
    return (
      selectedPronSubject.items.find((it) => it.id === selectedPronItemId) ||
      selectedPronSubject.items[0]
    );
  }, [selectedPronSubject, selectedPronItemId]);

  const selectedPronIndex = useMemo(() => {
    if (!selectedPronSubject || !selectedPronItem) return 1;
    const idx = selectedPronSubject.items.findIndex((it) => it.id === selectedPronItem.id);
    return idx >= 0 ? idx + 1 : 1;
  }, [selectedPronSubject, selectedPronItem]);

  const filteredWritingTopics = useMemo<SpokeWritingSubject[]>(() => {
    if (!schedule || (selectedProgramId === 'ALL' && selectedClassroomId === 'ALL')) {
      return writingSubjects;
    }

    const matchingGroupIds = new Set<string>();
    (schedule.days || []).forEach((d) => {
      const pMatch = selectedProgramId === 'ALL' || d.programId === selectedProgramId;
      const cMatch = selectedClassroomId === 'ALL' || d.classroomId === selectedClassroomId;
      if (pMatch && cMatch) {
        (d.groupIds || []).forEach((gid) => matchingGroupIds.add(gid));
        if (d.groupId) matchingGroupIds.add(d.groupId);
      }
    });

    const allowedTopics = new Set<string>();
    (schedule.groups || []).forEach((g) => {
      const groupProgramMatch = selectedProgramId === 'ALL' || g.programId === selectedProgramId;
      const groupInClassroom =
        selectedClassroomId === 'ALL' ? groupProgramMatch : matchingGroupIds.has(g.id);

      if (groupInClassroom || (selectedClassroomId === 'ALL' && matchingGroupIds.has(g.id))) {
        (g.lessons || []).forEach((lesson) => {
          if (lesson.exerciseType === 'writing' && lesson.topicName) {
            allowedTopics.add(lesson.topicName.trim());
          }
        });
      }
    });

    if (allowedTopics.size === 0) {
      return writingSubjects;
    }
    const filtered = writingSubjects.filter((s) => allowedTopics.has(s.subjectName.trim()));
    return filtered.length > 0 ? filtered : writingSubjects;
  }, [schedule, writingSubjects, selectedProgramId, selectedClassroomId]);

  useEffect(() => {
    if (filteredWritingTopics.length === 0) return;
    const stillValid = filteredWritingTopics.some((s) => s.subjectName === selectedWritingSubjectName);
    if (!stillValid) {
      const firstSubj = filteredWritingTopics[0];
      setSelectedWritingSubjectName(firstSubj.subjectName);
      if (firstSubj.lessons[0]) {
        setSelectedWritingLessonId(firstSubj.lessons[0].id);
      }
    }
  }, [filteredWritingTopics, selectedWritingSubjectName]);

  const selectedWritingSubject = useMemo(
    () =>
      filteredWritingTopics.find((s) => s.subjectName === selectedWritingSubjectName) ||
      filteredWritingTopics[0] ||
      null,
    [filteredWritingTopics, selectedWritingSubjectName]
  );

  const selectedWritingLesson = useMemo<SpokeWritingLesson | null>(() => {
    if (!selectedWritingSubject || !selectedWritingSubject.lessons.length) return null;
    return (
      selectedWritingSubject.lessons.find((l) => l.id === selectedWritingLessonId) ||
      selectedWritingSubject.lessons[0]
    );
  }, [selectedWritingSubject, selectedWritingLessonId]);

  const selectedWritingIndex = useMemo(() => {
    if (!selectedWritingSubject || !selectedWritingLesson) return 1;
    const idx = selectedWritingSubject.lessons.findIndex((l) => l.id === selectedWritingLesson.id);
    return idx >= 0 ? idx + 1 : 1;
  }, [selectedWritingSubject, selectedWritingLesson]);

  const filteredDictationTopics = useMemo<SpokeDictationSubject[]>(() => {
    if (!schedule || (selectedProgramId === 'ALL' && selectedClassroomId === 'ALL')) {
      return dictationSubjects;
    }

    const matchingGroupIds = new Set<string>();
    (schedule.days || []).forEach((d) => {
      const pMatch = selectedProgramId === 'ALL' || d.programId === selectedProgramId;
      const cMatch = selectedClassroomId === 'ALL' || d.classroomId === selectedClassroomId;
      if (pMatch && cMatch) {
        (d.groupIds || []).forEach((gid) => matchingGroupIds.add(gid));
        if (d.groupId) matchingGroupIds.add(d.groupId);
      }
    });

    const allowedTopics = new Set<string>();
    (schedule.groups || []).forEach((g) => {
      const groupProgramMatch = selectedProgramId === 'ALL' || g.programId === selectedProgramId;
      const groupInClassroom =
        selectedClassroomId === 'ALL' ? groupProgramMatch : matchingGroupIds.has(g.id);

      if (groupInClassroom || (selectedClassroomId === 'ALL' && matchingGroupIds.has(g.id))) {
        (g.lessons || []).forEach((lesson) => {
          if (lesson.exerciseType === 'dictation' && lesson.topicName) {
            allowedTopics.add(lesson.topicName.trim());
          }
        });
      }
    });

    if (allowedTopics.size === 0) {
      return dictationSubjects;
    }
    const filtered = dictationSubjects.filter((s) => allowedTopics.has(s.subjectName.trim()));
    return filtered.length > 0 ? filtered : dictationSubjects;
  }, [schedule, dictationSubjects, selectedProgramId, selectedClassroomId]);

  useEffect(() => {
    if (filteredDictationTopics.length === 0) return;
    const stillValid = filteredDictationTopics.some((s) => s.subjectName === selectedDictSubjectName);
    if (!stillValid) {
      const firstSubj = filteredDictationTopics[0];
      setSelectedDictSubjectName(firstSubj.subjectName);
      if (firstSubj.exercises[0]) {
        setSelectedDictExerciseNumber(firstSubj.exercises[0].exerciseNumber);
      }
    }
  }, [filteredDictationTopics, selectedDictSubjectName]);

  const selectedDictSubject = useMemo(
    () =>
      filteredDictationTopics.find((s) => s.subjectName === selectedDictSubjectName) ||
      filteredDictationTopics[0] ||
      null,
    [filteredDictationTopics, selectedDictSubjectName]
  );

  const selectedDictExercise = useMemo<SpokeDictationExercise | null>(() => {
    if (!selectedDictSubject || !selectedDictSubject.exercises.length) return null;
    return (
      selectedDictSubject.exercises.find((ex) => ex.exerciseNumber === selectedDictExerciseNumber) ||
      selectedDictSubject.exercises[0]
    );
  }, [selectedDictSubject, selectedDictExerciseNumber]);

  const activeEx = config.activeExercise;
  const isRoundActive = activeEx?.status === 'active';
  const selectedModeVisibility: ExerciseResultVisibilityMode =
    config.visibilityModeByType?.[exerciseMode] || 'score_only_until_reveal';
  const activeRoundVisMode: ExerciseResultVisibilityMode =
    activeEx?.resultVisibilityMode ||
    (activeEx?.showResultsToStudents === false ? 'always_hidden' : 'score_only_until_reveal');
  const canRevealActiveRound =
    (activeEx?.status === 'active' || activeEx?.status === 'closed') &&
    (activeRoundVisMode === 'hidden_until_reveal' ||
      activeRoundVisMode === 'score_only_until_reveal') &&
    !activeEx?.resultsRevealed;

  // Real-time tracking: who solved vs who is still connected & hasn't solved
  const solvedKeysAndNames = useMemo(() => {
    const names = new Set<string>();
    const sheets = new Set<string>();
    submissions.forEach((s) => {
      if (s.studentName) names.add(normalizeArabicText(s.studentName.trim()));
      if (s.sheetNumber) sheets.add(s.sheetNumber.trim());
    });
    return { names, sheets };
  }, [submissions]);

  const notSolvedStudents = useMemo(() => {
    return (connectedStudents || []).filter((stu) => {
      const nm = normalizeArabicText(String(stu.studentName || stu.username || '').trim());
      const sh = String(stu.sheetNumber || '').trim();
      if (sh && solvedKeysAndNames.sheets.has(sh)) return false;
      if (nm && solvedKeysAndNames.names.has(nm)) return false;
      return true;
    });
  }, [connectedStudents, solvedKeysAndNames]);

  const canSendCurrentSelection =
    exerciseMode === 'pronunciation'
      ? Boolean(selectedPronSubject && selectedPronItem)
      : exerciseMode === 'writing'
      ? Boolean(selectedWritingSubject && selectedWritingLesson)
      : exerciseMode === 'dictation'
      ? Boolean(selectedDictSubject && selectedDictExercise)
      : Boolean(selectedSubject && selectedExercise);

  const togglePreviewPronAudio = async (item: SpokePronunciationItem) => {
    if (isPlayingPreviewAudio && previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
      setIsPlayingPreviewAudio(false);
      return;
    }
    const candidates = item.audioUrl ? getAlternativeSpokeAudioUrls(item.audioUrl, false) : [];
    for (const url of candidates) {
      try {
        const audio = new Audio(url);
        previewAudioRef.current = audio;
        audio.onended = () => setIsPlayingPreviewAudio(false);
        audio.onerror = () => setIsPlayingPreviewAudio(false);
        await audio.play();
        setIsPlayingPreviewAudio(true);
        return;
      } catch {}
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(item.autoReadText || item.word);
        u.lang = 'ar-SA';
        u.onstart = () => setIsPlayingPreviewAudio(true);
        u.onend = () => setIsPlayingPreviewAudio(false);
        window.speechSynthesis.speak(u);
      } catch {}
    }
  };

  const togglePreviewWritingAudio = async (lesson: SpokeWritingLesson) => {
    if (isPlayingPreviewAudio && previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
      setIsPlayingPreviewAudio(false);
      return;
    }
    const promptText = lesson.arabicAudioText || lesson.title;
    if (!promptText) return;
    try {
      const ttsRes = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: promptText, lang: 'ar' }),
      });
      const ttsJson: any = await ttsRes.json().catch(() => null);
      if (ttsJson?.success && ttsJson?.audioDataUrl) {
        const audio = new Audio(ttsJson.audioDataUrl);
        previewAudioRef.current = audio;
        audio.onended = () => setIsPlayingPreviewAudio(false);
        audio.onerror = () => setIsPlayingPreviewAudio(false);
        await audio.play();
        setIsPlayingPreviewAudio(true);
        return;
      }
    } catch {}
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(promptText);
        u.lang = 'ar-SA';
        u.onstart = () => setIsPlayingPreviewAudio(true);
        u.onend = () => setIsPlayingPreviewAudio(false);
        window.speechSynthesis.speak(u);
      } catch {}
    }
  };

  const togglePreviewDictationAudio = async (ex: SpokeDictationExercise) => {
    if (isPlayingPreviewAudio && previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
      setIsPlayingPreviewAudio(false);
      return;
    }
    const parsed = parseDictationExerciseData({
      questionText: ex.questionText,
      correctAnswer: ex.correctAnswer,
      settingsString: ex.settingsString,
    });
    const candidates = parsed.audioUrls.flatMap((u) => getAlternativeSpokeAudioUrls(u, false));
    for (const url of candidates) {
      try {
        const audio = new Audio(url);
        previewAudioRef.current = audio;
        audio.onended = () => setIsPlayingPreviewAudio(false);
        audio.onerror = () => setIsPlayingPreviewAudio(false);
        await audio.play();
        setIsPlayingPreviewAudio(true);
        return;
      } catch {}
    }
    const speakText = parsed.ttsText || parsed.fullCorrectText;
    if (!speakText) return;
    try {
      const ttsRes = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: speakText, lang: 'ar' }),
      });
      const ttsJson: any = await ttsRes.json().catch(() => null);
      if (ttsJson?.success && ttsJson?.audioDataUrl) {
        const audio = new Audio(ttsJson.audioDataUrl);
        previewAudioRef.current = audio;
        audio.onended = () => setIsPlayingPreviewAudio(false);
        audio.onerror = () => setIsPlayingPreviewAudio(false);
        await audio.play();
        setIsPlayingPreviewAudio(true);
        return;
      }
    } catch {}
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(speakText);
        u.lang = 'ar-SA';
        u.onstart = () => setIsPlayingPreviewAudio(true);
        u.onend = () => setIsPlayingPreviewAudio(false);
        window.speechSynthesis.speak(u);
      } catch {}
    }
  };

  const handleSendExercise = async () => {
    if (exerciseMode === 'pronunciation') {
      if (!selectedPronSubject || !selectedPronItem) {
        notify('يرجى اختيار موضوع وكلمة نطق أولاً', 'error');
        return;
      }
      setIsSending(true);
      setSubmissions([]);
      try {
        const progName =
          selectedProgramId === 'ALL'
            ? 'جميع البرامج'
            : availablePrograms.find((p) => p.id === selectedProgramId)?.name || '';
        const clsName =
          selectedClassroomId === 'ALL'
            ? 'جميع الفصول'
            : availableClassrooms.find((c) => c.id === selectedClassroomId)?.name || '';

        await startLivePronunciationExercise({
          spokeWebhookUrl: webhookDraft,
          programId: selectedProgramId === 'ALL' ? '' : selectedProgramId,
          programName: progName,
          classroomId: selectedClassroomId === 'ALL' ? '' : selectedClassroomId,
          classroomName: clsName,
          subjectName: selectedPronSubject.subjectName,
          itemNumber: selectedPronIndex,
          item: selectedPronItem,
          resultVisibilityMode: selectedModeVisibility,
          showResultsToStudents: selectedModeVisibility === 'immediate',
          syncToSpoke2: activeEx.syncToSpoke2,
        });
        notify(
          `تم إرسال تمرين النطق «${selectedPronItem.word}» (${selectedPronSubject.subjectName}) لجميع الطلاب!`,
          'success'
        );
        setOpenResultsSection(true);
      } catch (err: any) {
        notify(err?.message || 'تعذر إرسال تمرين النطق للطلاب', 'error');
      } finally {
        setIsSending(false);
      }
      return;
    }

    if (exerciseMode === 'writing') {
      if (!selectedWritingSubject || !selectedWritingLesson) {
        notify('يرجى اختيار موضوع ودرس سبورة الكتابة أولاً', 'error');
        return;
      }
      setIsSending(true);
      setSubmissions([]);
      try {
        const progName =
          selectedProgramId === 'ALL'
            ? 'جميع البرامج'
            : availablePrograms.find((p) => p.id === selectedProgramId)?.name || '';
        const clsName =
          selectedClassroomId === 'ALL'
            ? 'جميع الفصول'
            : availableClassrooms.find((c) => c.id === selectedClassroomId)?.name || '';

        await startLiveWritingExercise({
          spokeWebhookUrl: webhookDraft,
          programId: selectedProgramId === 'ALL' ? '' : selectedProgramId,
          programName: progName,
          classroomId: selectedClassroomId === 'ALL' ? '' : selectedClassroomId,
          classroomName: clsName,
          subjectName: selectedWritingSubject.subjectName,
          lessonNumber: selectedWritingIndex,
          lesson: selectedWritingLesson,
          resultVisibilityMode: selectedModeVisibility,
          showResultsToStudents: selectedModeVisibility === 'immediate',
          syncToSpoke2: activeEx.syncToSpoke2,
        });
        notify(
          `تم إرسال سبورة الكتابة «${selectedWritingLesson.title}» (${selectedWritingSubject.subjectName}) لجميع الطلاب!`,
          'success'
        );
        setOpenResultsSection(true);
      } catch (err: any) {
        notify(err?.message || 'تعذر إرسال تمرين سبورة الكتابة للطلاب', 'error');
      } finally {
        setIsSending(false);
      }
      return;
    }

    if (exerciseMode === 'dictation') {
      if (!selectedDictSubject || !selectedDictExercise) {
        notify('يرجى اختيار موضوع وتمرين إملاء أولاً', 'error');
        return;
      }
      setIsSending(true);
      setSubmissions([]);
      try {
        const progName =
          selectedProgramId === 'ALL'
            ? 'جميع البرامج'
            : availablePrograms.find((p) => p.id === selectedProgramId)?.name || '';
        const clsName =
          selectedClassroomId === 'ALL'
            ? 'جميع الفصول'
            : availableClassrooms.find((c) => c.id === selectedClassroomId)?.name || '';

        const parsedDict = parseDictationExerciseData({
          questionText: selectedDictExercise.questionText,
          correctAnswer: selectedDictExercise.correctAnswer,
          settingsString: selectedDictExercise.settingsString,
        });

        await startLiveDictationExercise({
          spokeWebhookUrl: webhookDraft,
          programId: selectedProgramId === 'ALL' ? '' : selectedProgramId,
          programName: progName,
          classroomId: selectedClassroomId === 'ALL' ? '' : selectedClassroomId,
          classroomName: clsName,
          subjectName: selectedDictSubject.subjectName,
          exerciseNumber: selectedDictExercise.exerciseNumber,
          exercise: selectedDictExercise,
          strictness: dictationStrictness,
          resultVisibilityMode: selectedModeVisibility,
          showResultsToStudents: selectedModeVisibility === 'immediate',
          syncToSpoke2: activeEx.syncToSpoke2,
        });
        notify(
          `تم إرسال تمرين الإملاء «${parsedDict.fullCorrectText}» (${selectedDictSubject.subjectName}) لجميع الطلاب!`,
          'success'
        );
        setOpenResultsSection(true);
      } catch (err: any) {
        notify(err?.message || 'تعذر إرسال تمرين الإملاء الكتابي للطلاب', 'error');
      } finally {
        setIsSending(false);
      }
      return;
    }

    if (!selectedSubject || !selectedExercise) {
      notify('يرجى اختيار موضوع وتمرين أولاً', 'error');
      return;
    }
    setIsSending(true);
    setSubmissions([]);
    try {
      const progName =
        selectedProgramId === 'ALL'
          ? 'جميع البرامج'
          : availablePrograms.find((p) => p.id === selectedProgramId)?.name || '';
      const clsName =
        selectedClassroomId === 'ALL'
          ? 'جميع الفصول'
          : availableClassrooms.find((c) => c.id === selectedClassroomId)?.name || '';

      await startLiveMatchingExercise({
        spokeWebhookUrl: webhookDraft,
        programId: selectedProgramId === 'ALL' ? '' : selectedProgramId,
        programName: progName,
        classroomId: selectedClassroomId === 'ALL' ? '' : selectedClassroomId,
        classroomName: clsName,
        subjectName: selectedSubject.subjectName,
        exerciseNumber: selectedExercise.exerciseNumber,
        questionText: selectedExercise.questionText,
        pairs: selectedExercise.pairs,
        lockOnMistake: Boolean(selectedExercise.lockOnMistake),
        showMistakeFeedback: selectedExercise.showMistakeFeedback !== false,
        allowSmartReassign: selectedExercise.allowSmartReassign !== false,
        resultVisibilityMode: selectedModeVisibility,
        showResultsToStudents: selectedModeVisibility === 'immediate',
        captureSnapshot: activeEx.captureSnapshot,
        syncToSpoke2: activeEx.syncToSpoke2,
      });
      notify(
        `تم إرسال «${selectedSubject.subjectName} — تمرين ${selectedExercise.exerciseNumber}» لجميع الطلاب المتصلين!`,
        'success'
      );
      setOpenResultsSection(true);
    } catch (err: any) {
      notify(err?.message || 'تعذر إرسال التمرين للطلاب', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const buildSheetRecordFromRound = (opts?: {
    roundSnapshot?: LiveExerciseActiveState;
    submissionsList?: LiveExerciseSubmissionRecord[];
    notSolvedList?: LiveConnectedStudent[];
    autoClosed?: boolean;
  }): LiveExerciseSheetRecord => {
    const exState = opts?.roundSnapshot || activeEx;
    const exType: LiveExerciseType =
      exState.exerciseType === 'pronunciation'
        ? 'pronunciation'
        : exState.exerciseType === 'writing'
        ? 'writing'
        : exState.exerciseType === 'dictation'
        ? 'dictation'
        : 'matching';
    const subs = opts?.submissionsList || submissions;
    const pendingList = opts?.notSolvedList ?? notSolvedStudents;

    const avgPct =
      subs.length > 0
        ? Math.round(subs.reduce((acc, s) => acc + (s.percentage || 0), 0) / subs.length)
        : 0;

    const voluntarySolvedCount = subs.filter(
      (s) => !String(s.formulaString || '').includes('لم يُجب قبل الإغلاق')
    ).length;
    const timedOutEntries = subs.filter((s) =>
      String(s.formulaString || '').includes('لم يُجب قبل الإغلاق')
    );

    const studentsBreakdown = subs
      .map((s) => `${s.studentName}${s.sheetNumber ? ` (${s.sheetNumber})` : ''}: ${s.percentage}%`)
      .join(' | ');

    const notSolvedSegments: string[] = [];
    if (pendingList.length > 0) {
      notSolvedSegments.push(
        `لم يُجب: ${pendingList
          .map((s) => `${s.studentName || s.username}${s.sheetNumber ? ` (${s.sheetNumber})` : ''}`)
          .join(' ، ')}`
      );
    } else if (timedOutEntries.length > 0) {
      notSolvedSegments.push(
        `لم يُجب في الوقت: ${timedOutEntries
          .map((s) => `${s.studentName}${s.sheetNumber ? ` (${s.sheetNumber})` : ''}`)
          .join(' ، ')}`
      );
    }
    const notSolvedNames = notSolvedSegments.join(' || ');

    const snapshotsLinks = subs
      .filter((s) => s.snapshotUrl)
      .map((s) => `${s.studentName}: ${s.snapshotUrl}`)
      .join(' | ');

    const notSolvedCount =
      pendingList.length > 0 ? pendingList.length : timedOutEntries.length;

    const summaryParts = [
      exType === 'pronunciation'
        ? 'تمرين نطق'
        : exType === 'writing'
        ? 'سبورة كتابة'
        : exType === 'dictation'
        ? 'تمرين إملاء'
        : 'تمرين وصل',
      `أجاب ${voluntarySolvedCount} من ${connectedStudents.length} متصل`,
      `متوسط ${avgPct}%`,
    ];

    const noteParts = [
      exState.syncToSpoke2
        ? exType === 'pronunciation'
          ? 'متزامن مع spoke-2 (النطق)'
          : exType === 'writing'
          ? 'متزامن مع answers 4 (الكتابة)'
          : exType === 'dictation'
          ? 'متزامن مع answers 3 (الإملاء)'
          : 'متزامن مع answers 2'
        : 'النظام الحالي فقط',
    ];
    if (opts?.autoClosed) {
      noteParts.push('حفظ تلقائي عند الإغلاق');
    }

    const dictTargetWord = exState.dictationExercise
      ? parseDictationExerciseData({
          questionText: exState.dictationExercise.questionText,
          correctAnswer: exState.dictationExercise.correctAnswer,
          settingsString: exState.dictationExercise.settingsString,
        }).fullCorrectText
      : exState.questionText;

    const exerciseTitle =
      exType === 'pronunciation'
        ? `نطق: ${exState.pronunciationItem?.word || exState.questionText}`
        : exType === 'writing'
        ? `كتابة: ${exState.writingLesson?.title || exState.questionText}`
        : exType === 'dictation'
        ? `إملاء: ${dictTargetWord}`
        : `ت${exState.exerciseNumber}: ${getMatchingQuestionPlainText(exState.questionText)}`;

    const structuredScores = subs.map((s) => ({
      id: s.sheetNumber || '',
      name: s.studentName,
      pct: Number(s.percentage || 0),
      grade: s.grade || '',
      type: exType,
    }));
    const rawJson = JSON.stringify(structuredScores);
    const dailyScoresJson = rawJson.length <= 45000 ? rawJson : JSON.stringify(structuredScores.slice(0, 200));

    return {
      timestamp: new Date().toLocaleString('ar-SA'),
      roundId: exState.roundId,
      exerciseType: exType,
      programName: exState.programName || '',
      classroomName: exState.classroomName || '',
      subjectName:
        exState.subjectName ||
        (exType === 'pronunciation'
          ? selectedPronSubject?.subjectName
          : exType === 'writing'
          ? selectedWritingSubject?.subjectName
          : exType === 'dictation'
          ? selectedDictSubject?.subjectName
          : selectedSubject?.subjectName) ||
        '',
      exerciseTitle,
      totalConnected: connectedStudents.length,
      totalSolved: subs.length,
      notSolvedCount,
      summaryText: summaryParts.join(' — '),
      studentsBreakdown,
      notSolvedNames,
      snapshotsLinks,
      notes: noteParts.join(' | '),
      dailyScoresJson,
    };
  };

  const handleCloseExercise = async () => {
    if (isClosingExercise) return;
    setIsClosingExercise(true);
    try {
      const roundSnapshot = activeEx;
      const exType: LiveExerciseType =
        roundSnapshot?.exerciseType === 'pronunciation'
          ? 'pronunciation'
          : roundSnapshot?.exerciseType === 'writing'
          ? 'writing'
          : roundSnapshot?.exerciseType === 'dictation'
          ? 'dictation'
          : 'matching';
      const currentRoundId = roundSnapshot?.roundId;
      const dictParsedTarget = roundSnapshot?.dictationExercise
        ? parseDictationExerciseData({
            questionText: roundSnapshot.dictationExercise.questionText,
            correctAnswer: roundSnapshot.dictationExercise.correctAnswer,
            settingsString: roundSnapshot.dictationExercise.settingsString,
          }).fullCorrectText
        : '';
      const totalPairs =
        exType === 'pronunciation'
          ? Math.max(1, Number(roundSnapshot?.pronunciationItem?.repeatCount || 1))
          : exType === 'writing'
          ? Math.max(1, Number(roundSnapshot?.writingLesson?.repeatCount || 1))
          : exType === 'dictation'
          ? Math.max(1, Array.from(dictParsedTarget || roundSnapshot?.questionText || '').length)
          : Math.max(1, (roundSnapshot?.pairs || []).length);
      const pendingToGrade = [...notSolvedStudents];

      await closeLiveMatchingExercise();

      const missedRecords: LiveExerciseSubmissionRecord[] = [];
      if (currentRoundId && pendingToGrade.length > 0) {
        const targetWord =
          exType === 'writing'
            ? roundSnapshot?.writingLesson?.title || roundSnapshot?.questionText || ''
            : exType === 'dictation'
            ? dictParsedTarget || roundSnapshot?.dictationExercise?.correctAnswer || ''
            : roundSnapshot?.pronunciationItem?.word || roundSnapshot?.questionText || '';
        const formulaString =
          exType === 'pronunciation'
            ? `نطق «${targetWord}» (0%) — لم يُجب قبل الإغلاق`
            : exType === 'writing'
            ? `كتابة «${targetWord}» (0%) — لم يُجب قبل الإغلاق`
            : exType === 'dictation'
            ? `إملاء «${targetWord}» (0%) — لم يُجب قبل الإغلاق`
            : `(${totalPairs} - 0 صحيح - ${totalPairs} خطأ = 0%) — لم يُجب قبل الإغلاق`;
        pendingToGrade.forEach((stu) => {
          const sName = String(stu.studentName || stu.username || '').trim();
          const sSheet = String(stu.sheetNumber || '').trim();
          if (!sName) return;
          missedRecords.push({
            id: `${currentRoundId}_${sSheet || normalizeArabicText(sName)}`,
            roundId: currentRoundId,
            exerciseType: exType,
            studentKey: sSheet || normalizeArabicText(sName),
            studentName: sName,
            sheetNumber: sSheet,
            subjectName: roundSnapshot.subjectName || '',
            exerciseNumber: roundSnapshot.exerciseNumber || 1,
            totalPairs,
            correctCount: 0,
            wrongCount: totalPairs,
            percentage: 0,
            formulaString,
            targetWord: exType !== 'matching' ? targetWord : undefined,
            typedAnswer: exType === 'dictation' ? '' : undefined,
            grade: exType !== 'matching' ? 'لم يُجب' : undefined,
            spokeSynced: false,
            submittedAt: Date.now(),
          });
        });

        await Promise.allSettled(
          missedRecords.map((rec) =>
            submitLiveMatchingStudentResult({
              roundId: rec.roundId,
              exerciseType: exType,
              studentName: rec.studentName,
              sheetNumber: rec.sheetNumber,
              programId: roundSnapshot.programId,
              programName: roundSnapshot.programName,
              classroomId: roundSnapshot.classroomId,
              classroomName: roundSnapshot.classroomName,
              subjectName: rec.subjectName,
              exerciseNumber: rec.exerciseNumber,
              exerciseTitle:
                exType === 'pronunciation'
                  ? `نطق: ${targetWord}`
                  : exType === 'writing'
                  ? `كتابة: ${targetWord}`
                  : exType === 'dictation'
                  ? `إملاء: ${targetWord}`
                  : `وصل ${rec.exerciseNumber}`,
              totalPairs: rec.totalPairs,
              correctCount: 0,
              wrongCount: rec.wrongCount,
              percentage: 0,
              formulaString: rec.formulaString,
              targetWord: rec.targetWord,
              typedAnswer: rec.typedAnswer,
              grade: rec.grade,
              spokeSynced: false,
            })
          )
        );
      }

      // Merge current submissions + newly graded 0% entries without duplicates
      const seenKeys = new Set<string>();
      const mergedSubs: LiveExerciseSubmissionRecord[] = [];
      [...submissions, ...missedRecords].forEach((s) => {
        const key = s.sheetNumber?.trim()
          ? `sh_${s.sheetNumber.trim()}`
          : `nm_${normalizeArabicText(s.studentName)}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        mergedSubs.push(s);
      });

      // Auto-save row directly to Live-Exercises-Results immediately on Close
      let autoSavedOk = false;
      let autoSaveErr = '';
      if (currentRoundId) {
        const sheetRecord = buildSheetRecordFromRound({
          roundSnapshot,
          submissionsList: mergedSubs,
          notSolvedList: [],
          autoClosed: true,
        });
        const saveRes = await saveLiveExerciseResultToSheetApi(sheetRecord);
        if (saveRes.success) {
          autoSavedOk = true;
          autoSavedRoundsRef.current.add(currentRoundId);
          loadSheetHistory();
        } else {
          autoSaveErr = saveRes.message || '';
        }
      }

      if (autoSavedOk) {
        notify(
          pendingToGrade.length > 0
            ? `تم إغلاق التمرين واحتساب (0%) لـ ${pendingToGrade.length} طالب، وحُفظت النتيجة تلقائياً في Live-Exercises-Results!`
            : 'تم إغلاق التمرين وحفظ النتيجة تلقائياً في ورقة Live-Exercises-Results!',
          'success'
        );
      } else {
        notify(
          pendingToGrade.length > 0
            ? `تم إغلاق التمرين واحتساب خطأ (0%) لـ ${pendingToGrade.length} طالب${autoSaveErr ? ` (تنبيه الحفظ التلقائي: ${autoSaveErr})` : ''}`
            : `تم إغلاق التمرين بنجاح${autoSaveErr ? ` (تنبيه الحفظ التلقائي: ${autoSaveErr})` : ''}`,
          autoSaveErr ? 'error' : 'success'
        );
      }
    } catch (err: any) {
      notify(err?.message || 'تعذر إغلاق التمرين', 'error');
    } finally {
      setIsClosingExercise(false);
    }
  };

  const handleSaveToSheet = async () => {
    setIsSavingSheet(true);
    try {
      const rec = buildSheetRecordFromRound();
      const res = await saveLiveExerciseResultToSheetApi(rec);
      if (res.success) {
        if (activeEx.roundId) autoSavedRoundsRef.current.add(activeEx.roundId);
        notify('تم حفظ تقرير التمرين ودرجات الطلاب في ورقة Live-Exercises-Results بنجاح!', 'success');
        loadSheetHistory();
      } else {
        notify(res.message || 'تعذر الحفظ في الشيت (تأكد من تحديث Apps Script)', 'error');
      }
    } finally {
      setIsSavingSheet(false);
    }
  };

  const handleExitAndSave = async () => {
    setIsSavingSheet(true);
    try {
      const alreadySaved = Boolean(activeEx.roundId && autoSavedRoundsRef.current.has(activeEx.roundId));
      if (
        !alreadySaved &&
        (submissions.length > 0 || activeEx.status === 'active' || activeEx.status === 'closed')
      ) {
        const rec = buildSheetRecordFromRound();
        const res = await saveLiveExerciseResultToSheetApi(rec).catch(() => ({ success: false }));
        if (res?.success && activeEx.roundId) {
          autoSavedRoundsRef.current.add(activeEx.roundId);
        }
      }
      await exitAndResetLiveExercise();
      notify(
        alreadySaved
          ? 'تم إنهاء وتصفير الجولة بنجاح (النتيجة محفوظة مسبقاً في الشيت عند الإغلاق)'
          : 'تم حفظ النتيجة وتصفير جولة التمرين مع إشعار شكر للطلاب',
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'حدث خطأ أثناء الإنهاء والتصفير', 'error');
    } finally {
      setIsSavingSheet(false);
    }
  };

  const loadSheetHistory = async () => {
    setIsLoadingSheet(true);
    setSheetError(null);
    setSheetNeedsUpdate(false);
    try {
      const res = await fetchLiveExerciseResultsFromSheet();
      if (res.success) {
        setSheetHistory(res.data || []);
      } else {
        setSheetHistory([]);
        setSheetError(res.message || 'تعذر قراءة سجل الشيت');
        setSheetNeedsUpdate(Boolean(res.needsScriptUpdate));
      }
    } finally {
      setIsLoadingSheet(false);
    }
  };

  const handleSaveWebhookUrl = async () => {
    const clean = webhookDraft.trim() || SPOKE2_DEFAULT_WEBHOOK_URL;
    setSpokeWebhookUrlLocal(clean);
    await updateLiveExerciseWebhookUrl(clean);
    notify('تم حفظ رابط سكربت spoke-2 وجاري تحديث قائمة البرامج والتمارين...', 'success');
    await loadSpokeData(clean);
  };

  return (
    <div className="space-y-4 text-right" dir="rtl">
      {localBanner && (
        <div
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold border flex items-center justify-between gap-2 ${
            localBanner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          <span>{localBanner.text}</span>
          <button
            type="button"
            onClick={() => setLocalBanner(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ==================== SECTION 1: PRIMARY CONTROLS & SETTINGS DRAWER ==================== */}
      <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSending || !canSendCurrentSelection}
              onClick={handleSendExercise}
              className={`px-4 py-2.5 rounded-xl disabled:opacity-50 font-black text-xs sm:text-sm flex items-center gap-2 shadow-lg transition cursor-pointer ${
                exerciseMode === 'pronunciation'
                  ? 'bg-violet-500 hover:bg-violet-400 text-slate-950 shadow-violet-500/20'
                  : exerciseMode === 'writing'
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 shadow-amber-500/20'
                  : exerciseMode === 'dictation'
                  ? 'bg-sky-500 hover:bg-sky-400 text-slate-950 shadow-sky-500/20'
                  : 'bg-teal-500 hover:bg-teal-400 text-slate-950 shadow-teal-500/20'
              }`}
            >
              {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              <span>
                {exerciseMode === 'pronunciation'
                  ? isRoundActive
                    ? 'إرسال كلمة نطق جديدة للطلاب'
                    : 'تشغيل وإرسال تمرين النطق للطلاب'
                  : exerciseMode === 'writing'
                  ? isRoundActive
                    ? 'إرسال سبورة كتابة جديدة للطلاب'
                    : 'تشغيل وإرسال سبورة الكتابة للطلاب'
                  : exerciseMode === 'dictation'
                  ? isRoundActive
                    ? 'إرسال تمرين إملاء جديد للطلاب'
                    : 'تشغيل وإرسال تمرين الإملاء للطلاب'
                  : isRoundActive
                  ? 'إرسال تمرين جديد للطلاب'
                  : 'تشغيل وإرسال التمرين للطلاب'}
              </span>
            </button>

            {isRoundActive && (
              <button
                type="button"
                disabled={isClosingExercise}
                onClick={handleCloseExercise}
                className="px-3.5 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-50 border border-amber-500/40 text-amber-300 font-black text-xs flex items-center gap-1.5 transition cursor-pointer"
              >
                {isClosingExercise ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                <span>إغلاق التمرين</span>
              </button>
            )}

            <button
              type="button"
              disabled={isSavingSheet}
              onClick={handleExitAndSave}
              className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 font-black text-xs flex items-center gap-1.5 transition cursor-pointer"
            >
              {isSavingSheet ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
              <span>خروج وحفظ في الشيت</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canRevealActiveRound && (
              <button
                type="button"
                onClick={async () => {
                  const res = await revealLiveExerciseResults();
                  if (res.success) {
                    notify('تم كشف النتائج والتفاصيل لجميع الطلاب الآن ✓', 'success');
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-500/20 cursor-pointer transition whitespace-nowrap"
              >
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span>كشف النتائج للجميع</span>
              </button>
            )}

            {(activeEx?.status === 'active' || activeEx?.status === 'closed') &&
              (activeRoundVisMode === 'hidden_until_reveal' ||
                activeRoundVisMode === 'score_only_until_reveal') &&
              activeEx?.resultsRevealed && (
                <span className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-black flex items-center gap-1.5 whitespace-nowrap">
                  <Eye className="w-3.5 h-3.5 shrink-0" />
                  <span>تم كشف النتائج ✓</span>
                </span>
              )}

            <button
              type="button"
              onClick={() => setOpenSettingsDrawer((v) => !v)}
              className={`px-3.5 py-2 rounded-xl border text-xs font-black flex items-center gap-1.5 transition cursor-pointer ${
                openSettingsDrawer
                  ? 'bg-indigo-600 text-white border-indigo-400'
                  : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>إعدادات</span>
              {openSettingsDrawer ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Per-Exercise-Type 4-Mode Result Visibility Control */}
        <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
            {selectedModeVisibility === 'always_hidden' ? (
              <EyeOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : (
              <Eye className="w-3.5 h-3.5 text-teal-400 shrink-0" />
            )}
            <span>
              ظهور النتائج ({exerciseMode === 'matching' ? 'الوصل' : exerciseMode === 'pronunciation' ? 'النطق' : exerciseMode === 'writing' ? 'الكتابة' : 'الإملاء'}):
            </span>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto">
            {(
              [
                {
                  mode: 'immediate' as ExerciseResultVisibilityMode,
                  label: 'إظهار فوري',
                  activeCls: 'bg-emerald-500 text-slate-950 border-emerald-400',
                },
                {
                  mode: 'hidden_until_reveal' as ExerciseResultVisibilityMode,
                  label: 'إخفاء مؤقت',
                  activeCls: 'bg-amber-500 text-slate-950 border-amber-400',
                },
                {
                  mode: 'score_only_until_reveal' as ExerciseResultVisibilityMode,
                  label: 'الدرجة فقط ثم كشف',
                  activeCls: 'bg-sky-500 text-slate-950 border-sky-400',
                },
                {
                  mode: 'always_hidden' as ExerciseResultVisibilityMode,
                  label: 'إخفاء كامل',
                  activeCls: 'bg-rose-500 text-white border-rose-400',
                },
              ]
            ).map((opt) => {
              const isSelected = selectedModeVisibility === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  onClick={() => updateLiveExerciseVisibilityByType(exerciseMode, opt.mode)}
                  className={`px-3 py-1.5 rounded-xl border text-[11px] sm:text-xs font-black transition cursor-pointer whitespace-nowrap ${
                    isSelected
                      ? `${opt.activeCls} shadow`
                      : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Collapsible Settings Drawer */}
        {openSettingsDrawer && (
          <div className="pt-3 border-t border-slate-800 space-y-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-slate-400 block">
                رابط سكربت نظام spoke-2 (Apps Script URL):
              </label>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={webhookDraft}
                  onChange={(e) => setWebhookDraft(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none focus:border-teal-500"
                />
                <button
                  type="button"
                  onClick={handleSaveWebhookUrl}
                  disabled={isLoadingSpoke}
                  className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {isLoadingSpoke ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>حفظ وتحديث</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {exerciseMode === 'matching' && (
                <button
                  type="button"
                  onClick={() =>
                    updateLiveExerciseOptions({
                      captureSnapshot: !activeEx.captureSnapshot,
                    })
                  }
                  className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                    activeEx.captureSnapshot
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                      : 'bg-slate-900 border-slate-700 text-slate-400'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>التقاط صورة للحل وحفظها: {activeEx.captureSnapshot ? 'نعم' : 'لا'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  updateLiveExerciseOptions({
                    syncToSpoke2: !activeEx.syncToSpoke2,
                  })
                }
                className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                  activeEx.syncToSpoke2
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>ترحيل نسخة لـ spoke-2 أثناء التمرين: {activeEx.syncToSpoke2 ? 'نعم' : 'لا'}</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const res = await setupLiveExercisesSheetApi();
                  notify(res.message || (res.success ? 'تم التهيئة' : 'فشل التهيئة'), res.success ? 'success' : 'error');
                }}
                className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                <span>تهيئة ورقة Live-Exercises-Results</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ==================== SECTION 2: PROGRAM -> CLASSROOM -> EXERCISE PICKER ==================== */}
      <div className="rounded-2xl bg-slate-950/70 border border-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setOpenSelectorSection((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-slate-900/60 hover:bg-slate-900 transition cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-white">
            <BookOpen className="w-4 h-4 text-teal-400" />
            <span>اختيار التمرين من نظام spoke-2 (حسب البرنامج والفصل)</span>
            {exerciseMode === 'matching' && subjects.length > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-teal-500/15 text-teal-300 text-[11px]">
                {filteredMatchingTopics.length} موضوع وصل
              </span>
            )}
            {exerciseMode === 'pronunciation' && pronSubjects.length > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-violet-500/15 text-violet-300 text-[11px]">
                {filteredPronTopics.length} موضوع نطق
              </span>
            )}
            {exerciseMode === 'writing' && writingSubjects.length > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 text-[11px]">
                {filteredWritingTopics.length} موضوع كتابة
              </span>
            )}
            {exerciseMode === 'dictation' && dictationSubjects.length > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-300 text-[11px]">
                {filteredDictationTopics.length} موضوع إملاء
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {openSelectorSection ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </div>
        </button>

        {openSelectorSection && (
          <div className="p-4 space-y-3">
            {/* Exercise Type Switcher (4 Spoke-2 Live Modes) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1 rounded-2xl bg-slate-900/90 border border-slate-800">
              <button
                type="button"
                onClick={() => setExerciseMode('matching')}
                className={`px-3 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  exerciseMode === 'matching'
                    ? 'bg-teal-500 text-slate-950 shadow'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Link2 className="w-3.5 h-3.5 shrink-0" />
                <span>تمرين الوصل والمطابقة</span>
              </button>
              <button
                type="button"
                onClick={() => setExerciseMode('pronunciation')}
                className={`px-3 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  exerciseMode === 'pronunciation'
                    ? 'bg-violet-500 text-slate-950 shadow'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Mic className="w-3.5 h-3.5 shrink-0" />
                <span>تمرين النطق والمخارج</span>
              </button>
              <button
                type="button"
                onClick={() => setExerciseMode('writing')}
                className={`px-3 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  exerciseMode === 'writing'
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <PenTool className="w-3.5 h-3.5 shrink-0" />
                <span>سبورة الكتابة المباشرة</span>
              </button>
              <button
                type="button"
                onClick={() => setExerciseMode('dictation')}
                className={`px-3 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  exerciseMode === 'dictation'
                    ? 'bg-sky-500 text-slate-950 shadow'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Keyboard className="w-3.5 h-3.5 shrink-0" />
                <span>تمرين الإملاء الكتابي</span>
              </button>
            </div>
            {spokeError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center justify-between gap-2">
                <span>{spokeError}</span>
                <button
                  type="button"
                  onClick={() => loadSpokeData()}
                  className="px-2.5 py-1 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 text-white cursor-pointer"
                >
                  إعادة المحاولة
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* 1. Program search filter + Program select */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-bold text-slate-400 block">1. البرنامج:</label>
                  {programFilterQuery.trim() && (
                    <span className="text-[10px] font-bold text-teal-300">
                      مطابق {filteredPrograms.length} من {availablePrograms.length}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={programFilterQuery}
                    onChange={(e) => setProgramFilterQuery(e.target.value)}
                    placeholder="بحث/تصفية البرامج (مثل: بث)..."
                    className="w-full bg-slate-900/90 border border-slate-700 rounded-xl pr-8 pl-7 py-1.5 text-[11px] font-bold text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-500"
                  />
                  {programFilterQuery && (
                    <button
                      type="button"
                      onClick={() => setProgramFilterQuery('')}
                      title="مسح التصفية"
                      className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <select
                  value={selectedProgramId}
                  onChange={(e) => {
                    setSelectedProgramId(e.target.value);
                    setSelectedClassroomId('ALL');
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-teal-500"
                >
                  <option value="ALL">
                    {programFilterQuery.trim()
                      ? `البرامج المطابقة (${filteredPrograms.length})`
                      : `جميع البرامج (${availablePrograms.length})`}
                  </option>
                  {filteredPrograms.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Classroom filter */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 block">2. الفصل / الشعبة:</label>
                <select
                  value={selectedClassroomId}
                  onChange={(e) => setSelectedClassroomId(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-teal-500"
                >
                  <option value="ALL">جميع الفصول ({availableClassrooms.length})</option>
                  {availableClassrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {exerciseMode === 'matching' ? (
                <>
                  {/* 3. Matching Subject */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400 block">3. موضوع الدرس (ورقة وصل):</label>
                    <select
                      value={selectedSubject?.subjectName || ''}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setSelectedSubjectName(nextName);
                        const found = filteredMatchingTopics.find((s) => s.subjectName === nextName);
                        if (found?.exercises[0]) {
                          setSelectedExerciseNumber(found.exercises[0].exerciseNumber);
                        }
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-teal-500"
                    >
                      {filteredMatchingTopics.length === 0 ? (
                        <option value="">لا توجد مواضيع محملة</option>
                      ) : (
                        filteredMatchingTopics.map((s) => (
                          <option key={s.id} value={s.subjectName}>
                            {s.subjectName} ({s.exercises.length} تمارين)
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {/* 4. Exercise Number */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400 block">4. رقم التمرين:</label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectedExercise?.exerciseNumber || 1}
                        onChange={(e) => setSelectedExerciseNumber(Number(e.target.value))}
                        className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-teal-500"
                      >
                        {(selectedSubject?.exercises || []).map((ex) => (
                          <option key={ex.id} value={ex.exerciseNumber}>
                            تمرين {ex.exerciseNumber} — {getMatchingQuestionPlainText(ex.questionText).slice(0, 32)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={isLoadingSpoke}
                        onClick={() => loadSpokeData()}
                        title="تحديث قائمة التمارين من spoke-2"
                        className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-teal-400 cursor-pointer shrink-0"
                      >
                        <RefreshCw className={`w-4 h-4 ${isLoadingSpoke ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>
                </>
              ) : exerciseMode === 'pronunciation' ? (
                <>
                  {/* 3. Pronunciation Subject */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400 block">3. موضوع الدرس (النطق):</label>
                    <select
                      value={selectedPronSubject?.subjectName || ''}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setSelectedPronSubjectName(nextName);
                        const found = filteredPronTopics.find((s) => s.subjectName === nextName);
                        if (found?.items[0]) {
                          setSelectedPronItemId(found.items[0].id);
                        }
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-violet-500"
                    >
                      {filteredPronTopics.length === 0 ? (
                        <option value="">لا توجد دروس نطق محملة</option>
                      ) : (
                        filteredPronTopics.map((s) => (
                          <option key={s.id} value={s.subjectName}>
                            {s.subjectName} ({s.items.length} مفردات)
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {/* 4. Pronunciation Word / Letter Item */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400 block">4. الكلمة أو الحرف:</label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectedPronItem?.id || ''}
                        onChange={(e) => setSelectedPronItemId(e.target.value)}
                        className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-violet-500"
                      >
                        {(selectedPronSubject?.items || []).map((it, idx) => (
                          <option key={it.id} value={it.id}>
                            {idx + 1}. {it.word} ({it.category})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={isLoadingSpoke}
                        onClick={() => loadSpokeData()}
                        title="تحديث قائمة الدروس من spoke-2"
                        className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-violet-400 cursor-pointer shrink-0"
                      >
                        <RefreshCw className={`w-4 h-4 ${isLoadingSpoke ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>
                </>
              ) : exerciseMode === 'writing' ? (
                <>
                  {/* 3. Writing Subject */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400 block">3. موضوع الدرس (سبورة الكتابة):</label>
                    <select
                      value={selectedWritingSubject?.subjectName || ''}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setSelectedWritingSubjectName(nextName);
                        const found = filteredWritingTopics.find((s) => s.subjectName === nextName);
                        if (found?.lessons[0]) {
                          setSelectedWritingLessonId(found.lessons[0].id);
                        }
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-amber-500"
                    >
                      {filteredWritingTopics.length === 0 ? (
                        <option value="">لا توجد دروس كتابة محملة</option>
                      ) : (
                        filteredWritingTopics.map((s) => (
                          <option key={s.id} value={s.subjectName}>
                            {s.subjectName} ({s.lessons.length} دروس)
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {/* 4. Writing Lesson */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400 block">4. الحرف أو التمرين:</label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectedWritingLesson?.id || ''}
                        onChange={(e) => setSelectedWritingLessonId(e.target.value)}
                        className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-amber-500"
                      >
                        {(selectedWritingSubject?.lessons || []).map((les, idx) => (
                          <option key={les.id} value={les.id}>
                            {idx + 1}. {les.title} ({les.category})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={isLoadingSpoke}
                        onClick={() => loadSpokeData()}
                        title="تحديث دروس الكتابة من spoke-2"
                        className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-400 cursor-pointer shrink-0"
                      >
                        <RefreshCw className={`w-4 h-4 ${isLoadingSpoke ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* 3. Dictation Subject */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400 block">3. موضوع الدرس (الإملاء الكتابي):</label>
                    <select
                      value={selectedDictSubject?.subjectName || ''}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setSelectedDictSubjectName(nextName);
                        const found = filteredDictationTopics.find((s) => s.subjectName === nextName);
                        if (found?.exercises[0]) {
                          setSelectedDictExerciseNumber(found.exercises[0].exerciseNumber);
                        }
                      }}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-sky-500"
                    >
                      {filteredDictationTopics.length === 0 ? (
                        <option value="">لا توجد تمارين إملاء محملة</option>
                      ) : (
                        filteredDictationTopics.map((s) => (
                          <option key={s.id} value={s.subjectName}>
                            {s.subjectName} ({s.exercises.length} تمارين)
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  {/* 4. Dictation Exercise */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-400 block">4. تمرين الإملاء:</label>
                    <div className="flex items-center gap-1.5">
                      <select
                        value={selectedDictExercise?.exerciseNumber || 1}
                        onChange={(e) => setSelectedDictExerciseNumber(Number(e.target.value))}
                        className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-sky-500"
                      >
                        {(selectedDictSubject?.exercises || []).map((ex) => {
                          const p = parseDictationExerciseData({
                            questionText: ex.questionText,
                            correctAnswer: ex.correctAnswer,
                            settingsString: ex.settingsString,
                            scrambledPool: ex.scrambledPool,
                          });
                          const modeTag =
                            p.mode === 'letter_order'
                              ? 'ترتيب حروف'
                              : p.mode === 'word_order'
                              ? 'ترتيب كلمات'
                              : p.mode === 'fill_blank'
                              ? 'إكمال'
                              : 'كتابة';
                          return (
                            <option key={ex.id} value={ex.exerciseNumber}>
                              ت{ex.exerciseNumber} ({modeTag}) — {p.fullCorrectText.slice(0, 26)}
                            </option>
                          );
                        })}
                      </select>
                      <button
                        type="button"
                        disabled={isLoadingSpoke}
                        onClick={() => loadSpokeData()}
                        title="تحديث تمارين الإملاء من spoke-2"
                        className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sky-400 cursor-pointer shrink-0"
                      >
                        <RefreshCw className={`w-4 h-4 ${isLoadingSpoke ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Selected Matching Exercise Quick Preview */}
            {exerciseMode === 'matching' && selectedExercise && (
              <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-black text-amber-300">
                    السؤال: {getMatchingQuestionPlainText(selectedExercise.questionText)}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300">
                      {selectedExercise.pairs.length} أزواج
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-teal-300">
                      {selectedExercise.lockOnMistake ? 'محاولة واحدة' : 'إتاحة المحاولة'}
                    </span>
                    {selectedExercise.allowSmartReassign && (
                      <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-sky-300">تصحيح ذكي</span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedExercise.pairs.slice(0, 6).map((p, i) => (
                    <span
                      key={p.id || i}
                      className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                    >
                      {getMatchingCardPreviewText(p.rightText)} ⟷ {getMatchingCardPreviewText(p.leftText)}
                    </span>
                  ))}
                  {selectedExercise.pairs.length > 6 && (
                    <span className="px-2 py-1 text-[11px] text-slate-400">
                      +{selectedExercise.pairs.length - 6} أخرى
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Selected Pronunciation Item Quick Preview */}
            {exerciseMode === 'pronunciation' && selectedPronItem && (
              <div className="p-3.5 rounded-xl bg-slate-900/90 border border-violet-500/30 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-lg font-black text-white">{selectedPronItem.word}</span>
                    {selectedPronItem.meaning && (
                      <span className="text-xs font-bold text-teal-300">({selectedPronItem.meaning})</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-violet-300 font-bold">
                      {selectedPronItem.category}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-indigo-300 font-bold">
                      {formatPronunciationDifficultyLabel(selectedPronItem.difficultyLevel)}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-amber-300 font-bold">
                      التكرار: {selectedPronItem.repeatCount}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-sky-300 font-bold">
                      {selectedPronItem.recordingDuration}ث
                    </span>
                    <button
                      type="button"
                      onClick={() => togglePreviewPronAudio(selectedPronItem)}
                      className="px-2.5 py-0.5 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/50 border border-indigo-500/40 text-indigo-200 font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {isPlayingPreviewAudio ? <Pause className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                      <span>{isPlayingPreviewAudio ? 'إيقاف' : 'استماع'}</span>
                    </button>
                  </div>
                </div>
                {selectedPronItem.makhrajTip && (
                  <div className="text-[11px] text-slate-300 bg-slate-950/70 px-3 py-1.5 rounded-lg border border-slate-800">
                    <strong className="text-violet-300">إرشاد المخرج: </strong>
                    {selectedPronItem.makhrajTip}
                  </div>
                )}
              </div>
            )}

            {/* Selected Writing Lesson Quick Preview */}
            {exerciseMode === 'writing' && selectedWritingLesson && (() => {
              const wDiff = parseSpokeWritingDifficulty(selectedWritingLesson.difficulty);
              return (
                <div className="p-3.5 rounded-xl bg-slate-900/90 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base sm:text-lg font-black text-white">
                        {selectedWritingLesson.title}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-amber-300 text-[11px] font-bold">
                        {selectedWritingLesson.category}
                      </span>
                      <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-sky-300 text-[11px] font-bold">
                        {wDiff.levelLabel}
                      </span>
                      {selectedWritingLesson.stepsData.length > 0 && (
                        <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 text-[11px] font-bold">
                          {selectedWritingLesson.stepsData.length} خطوات إرشادية
                        </span>
                      )}
                      {wDiff.hideImage && (
                        <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-400 text-[10px] font-bold">
                          بدون صورة تتبع
                        </span>
                      )}
                    </div>
                    {selectedWritingLesson.arabicAudioText && (
                      <div className="text-[11px] text-slate-400">
                        النص التوجيهي: {selectedWritingLesson.arabicAudioText}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {selectedWritingLesson.imageUrl && (
                      <img
                        src={selectedWritingLesson.imageUrl}
                        alt={selectedWritingLesson.title}
                        referrerPolicy="no-referrer"
                        className="w-16 h-12 object-contain rounded-lg bg-[#fcfbf7] border border-slate-700 p-0.5"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => togglePreviewWritingAudio(selectedWritingLesson)}
                      className="px-2.5 py-1.5 rounded-lg bg-indigo-600/30 hover:bg-indigo-600/50 border border-indigo-500/40 text-indigo-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      {isPlayingPreviewAudio ? <Pause className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                      <span>{isPlayingPreviewAudio ? 'إيقاف' : 'استماع'}</span>
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Selected Dictation Exercise Quick Preview */}
            {exerciseMode === 'dictation' && selectedDictExercise && (() => {
              const parsedDict = parseDictationExerciseData({
                questionText: selectedDictExercise.questionText,
                correctAnswer: selectedDictExercise.correctAnswer,
                settingsString: selectedDictExercise.settingsString,
                scrambledPool: selectedDictExercise.scrambledPool,
              });
              const dictThumbUrl =
                parsedDict.imageUrls.length > 0 && !parsedDict.isAudioOnly
                  ? normalizeSpokeMediaUrl(parsedDict.imageUrls[0], 'image')
                  : '';
              const dictModeLabel =
                parsedDict.mode === 'letter_order'
                  ? 'ترتيب الحروف الملخبطة'
                  : parsedDict.mode === 'word_order'
                  ? 'ترتيب الكلمات الملخبطة'
                  : parsedDict.mode === 'fill_blank'
                  ? 'إكمال الحرف / الكلمة الناقصة'
                  : 'كتابة حرة بالكيبورد';
              return (
                <div className="p-3.5 rounded-xl bg-slate-900/90 border border-sky-500/30 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-base sm:text-lg font-black text-white">
                          {parsedDict.fullCorrectText}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-sky-500/20 border border-sky-500/35 text-sky-200 text-[11px] font-bold">
                          {dictModeLabel}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-sky-300 text-[11px] font-bold tabular-nums">
                          تمرين {selectedDictExercise.exerciseNumber}
                        </span>
                        <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-amber-300 text-[11px] font-bold">
                          {selectedDictExercise.allowRetry
                            ? `إعادة حتى ${selectedDictExercise.maxRetries}`
                            : 'بدون إعادة'}
                        </span>
                        {parsedDict.isAudioOnly && (
                          <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-violet-300 text-[11px] font-bold">
                            إملاء صوتي صرف
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-300">{parsedDict.promptText}</div>
                      {parsedDict.isFillInBlank && parsedDict.blankTemplateDisplay && (
                        <div className="text-[11px] text-amber-300 font-bold">
                          قالب الإكمال: {parsedDict.blankTemplateDisplay}
                        </div>
                      )}
                      {parsedDict.poolTokens.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 pt-1">
                          <span className="text-[11px] text-slate-400 font-bold ml-1">البطاقات:</span>
                          {parsedDict.poolTokens.map((tk, i) => (
                            <span
                              key={i}
                              className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200 text-[11px] font-bold"
                            >
                              {tk}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {dictThumbUrl && (
                        <img
                          src={dictThumbUrl}
                          alt={parsedDict.fullCorrectText}
                          referrerPolicy="no-referrer"
                          className="w-16 h-12 object-contain rounded-lg bg-white border border-slate-700 p-0.5"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => togglePreviewDictationAudio(selectedDictExercise)}
                        className="px-2.5 py-1.5 rounded-lg bg-sky-600/30 hover:bg-sky-600/50 border border-sky-500/40 text-sky-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        {isPlayingPreviewAudio ? <Pause className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                        <span>{isPlayingPreviewAudio ? 'إيقاف' : 'استماع'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Dictation Grading Strictness Mode */}
                  <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-400 font-bold">دقة تصحيح الحروف العربية:</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setDictationStrictness('flexible')}
                        className={`px-3 py-1 rounded-lg font-bold cursor-pointer transition ${
                          dictationStrictness === 'flexible'
                            ? 'bg-sky-500 text-slate-950'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        مرن (أ=ا، ة=ه)
                      </button>
                      <button
                        type="button"
                        onClick={() => setDictationStrictness('strict')}
                        className={`px-3 py-1 rounded-lg font-bold cursor-pointer transition ${
                          dictationStrictness === 'strict'
                            ? 'bg-sky-500 text-slate-950'
                            : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        دقيق بالهمزات والتاء
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* ==================== SECTION 3: UNIFIED LIVE RESULTS & STUDENT TRACKING ==================== */}
      <div className="rounded-2xl bg-slate-950/70 border border-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setOpenResultsSection((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-slate-900/60 hover:bg-slate-900 transition cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-white">
            <Sliders className="w-4 h-4 text-emerald-400" />
            <span>متابعة حل الطلاب والنتائج المباشرة</span>
            <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 text-[11px]">
              حلّ {submissions.length}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 text-[11px]">
              متبقي {notSolvedStudents.length}
            </span>
          </div>
          {openResultsSection ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </button>

        {openResultsSection && (
          <div className="p-4 space-y-3">
            {/* Sub-tabs + Save Now */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setResultsTab((prev) => (prev === 'solved' ? null : 'solved'))}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                    resultsTab === 'solved'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-900 text-slate-300 border border-slate-700'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>تم الحل ({submissions.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setResultsTab((prev) => (prev === 'pending' ? null : 'pending'))}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                    resultsTab === 'pending'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-900 text-slate-300 border border-slate-700'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>لم يحلوا بعد ({notSolvedStudents.length})</span>
                </button>
                {mode === 'admin' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (resultsTab === 'sheet') {
                        setResultsTab(null);
                      } else {
                        setResultsTab('sheet');
                        loadSheetHistory();
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                      resultsTab === 'sheet'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-900 text-slate-300 border border-slate-700'
                    }`}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>سجل الشيت</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={isSavingSheet}
                onClick={handleSaveToSheet}
                className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingSheet ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>حفظ النتيجة بالشيت</span>
              </button>
            </div>

            {/* Tab 1: Solved Students (Matching + Pronunciation + Writing + Dictation) */}
            {resultsTab === 'solved' && (
              <div className="space-y-2 max-h-80 overflow-y-auto custom-scrollbar">
                {submissions.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400 bg-slate-900/50 rounded-xl border border-slate-800">
                    لم يسلم أي طالب حله في هذه الجولة بعد.
                  </div>
                ) : (
                  submissions.map((sub) => {
                    const imgSrc = sub.snapshotPreview || sub.snapshotUrl;
                    const isPron = sub.exerciseType === 'pronunciation';
                    const isWriting = sub.exerciseType === 'writing';
                    const isDictation = sub.exerciseType === 'dictation';
                    return (
                      <div
                        key={sub.id}
                        className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs sm:text-sm font-black text-white">
                              {sub.studentName}
                            </span>
                            {sub.sheetNumber && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono text-[10px]">
                                #{sub.sheetNumber}
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-black ${
                                isPron
                                  ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                                  : isWriting
                                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                  : isDictation
                                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                                  : 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                              }`}
                            >
                              {isPron ? 'نطق' : isWriting ? 'كتابة' : isDictation ? 'إملاء' : 'وصل'}
                            </span>
                            {sub.grade && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 text-[10px] font-bold">
                                {sub.grade}
                              </span>
                            )}
                            {sub.spokeSynced && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] font-bold">
                                spoke-2 ✓
                              </span>
                            )}
                            {sub.formulaString.includes('لم يُجب قبل الإغلاق') && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                                لم يُجب (خطأ)
                              </span>
                            )}
                          </div>
                          {isPron ? (
                            <div className="text-[11px] text-slate-300 space-y-0.5">
                              <div>
                                <span className="text-slate-400">المطلوب: </span>
                                <strong className="text-white">{sub.targetWord || sub.subjectName}</strong>
                                {sub.detectedWord && (
                                  <>
                                    <span className="text-slate-500 mx-1.5">|</span>
                                    <span className="text-slate-400">المسموع: </span>
                                    <span className="text-violet-300 font-bold">{sub.detectedWord}</span>
                                  </>
                                )}
                              </div>
                              {sub.feedback && (
                                <div className="text-[10px] text-slate-400">{sub.feedback}</div>
                              )}
                            </div>
                          ) : isWriting ? (
                            <div className="text-[11px] text-slate-300 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span>
                                  <span className="text-slate-400">الدرس: </span>
                                  <strong className="text-white">{sub.targetWord || sub.subjectName}</strong>
                                </span>
                                {(typeof sub.stepScore === 'number' ||
                                  typeof sub.templateScore === 'number' ||
                                  typeof sub.aiScore === 'number') && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono tabular-nums text-emerald-300">
                                    {[
                                      typeof sub.stepScore === 'number' ? `خطوات ${sub.stepScore}%` : null,
                                      typeof sub.templateScore === 'number' ? `قالب ${sub.templateScore}%` : null,
                                      typeof sub.aiScore === 'number' ? `شكل ${sub.aiScore}%` : null,
                                    ]
                                      .filter(Boolean)
                                      .join(' • ')}
                                  </span>
                                )}
                              </div>
                              {sub.feedback && (
                                <div className="text-[10px] text-slate-400">{sub.feedback}</div>
                              )}
                              {sub.strokeAdvice && (
                                <div className="text-[10px] text-amber-300">💡 {sub.strokeAdvice}</div>
                              )}
                            </div>
                          ) : isDictation ? (
                            <div className="text-[11px] text-slate-300 space-y-0.5">
                              <div>
                                <span className="text-slate-400">المطلوب: </span>
                                <strong className="text-white">{sub.targetWord || sub.subjectName}</strong>
                                <span className="text-slate-500 mx-1.5">|</span>
                                <span className="text-slate-400">المكتوب: </span>
                                <span className="text-sky-300 font-bold">{sub.typedAnswer || '—'}</span>
                              </div>
                              {sub.feedback && (
                                <div className="text-[10px] text-slate-400">{sub.feedback}</div>
                              )}
                            </div>
                          ) : (
                            <div className="text-[11px] text-slate-400 font-mono">
                              {sub.formulaString}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {imgSrc && (
                            <button
                              type="button"
                              onClick={() => setSnapshotModalUrl(imgSrc)}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>{isWriting ? 'صورة السبورة' : 'صورة الحل'}</span>
                            </button>
                          )}
                          <span
                            className={`px-3 py-1 rounded-xl font-mono text-xs font-black ${
                              sub.percentage >= 80
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : sub.percentage >= 50
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                            }`}
                          >
                            {sub.percentage}%
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Tab 2: Connected Students Who Haven't Solved Yet */}
            {resultsTab === 'pending' && (
              <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar">
                {notSolvedStudents.length === 0 ? (
                  <div className="p-6 text-center text-xs text-emerald-300 bg-emerald-500/10 rounded-xl border border-emerald-500/30 font-bold">
                    {connectedStudents.length > 0
                      ? 'جميع الطلاب المتصلين في الحصة أنهوا التمرين!'
                      : 'لا يوجد طلاب متصلون حالياً بالحصة المباشرة.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {notSolvedStudents.map((stu, i) => (
                      <div
                        key={`${stu.username}_${stu.sheetNumber}_${i}`}
                        className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 font-bold text-slate-200 truncate">
                          <Users className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="truncate">{stu.studentName || stu.username}</span>
                        </div>
                        {stu.sheetNumber && (
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 font-mono text-[10px]">
                            #{stu.sheetNumber}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Saved Google Sheet History (Unified across exercise types) */}
            {resultsTab === 'sheet' && (
              <div className="space-y-2">
                {sheetHistory.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {[
                      { id: 'all', label: 'الكل' },
                      { id: 'matching', label: 'الوصل' },
                      { id: 'pronunciation', label: 'النطق' },
                      { id: 'writing', label: 'الكتابة' },
                      { id: 'dictation', label: 'الإملاء' },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setSheetFilterType(f.id as any)}
                        className={`px-2.5 py-1 rounded-lg font-bold cursor-pointer ${
                          sheetFilterType === f.id
                            ? 'bg-indigo-600 text-white'
                            : 'bg-slate-900 text-slate-400 border border-slate-800'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar">
                  {isLoadingSheet ? (
                    <div className="p-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري تحميل سجل ورقة Live-Exercises-Results...</span>
                    </div>
                  ) : sheetError ? (
                    <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs space-y-2">
                      <div className="font-black text-amber-300">
                        {sheetNeedsUpdate
                          ? '⚠️ رابط Google Apps Script الحالي يحتاج إلى إعادة نشر بإصدار جديد'
                          : '⚠️ تعذر تحميل سجل الشيت'}
                      </div>
                      <p className="leading-relaxed opacity-90">{sheetError}</p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={loadSheetHistory}
                          className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[11px] cursor-pointer"
                        >
                          إعادة المحاولة الآن
                        </button>
                      </div>
                    </div>
                  ) : sheetHistory.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400 bg-slate-900/50 rounded-xl border border-slate-800">
                      لا توجد سجلات محفوظة في ورقة Live-Exercises-Results بعد.
                    </div>
                  ) : (
                    sheetHistory
                      .filter((row) => {
                        if (sheetFilterType === 'all') return true;
                        const rowType =
                          row.exerciseType === 'pronunciation' || String(row.exerciseTitle || '').startsWith('نطق:')
                            ? 'pronunciation'
                            : row.exerciseType === 'writing' || String(row.exerciseTitle || '').startsWith('كتابة:')
                            ? 'writing'
                            : row.exerciseType === 'dictation' || String(row.exerciseTitle || '').startsWith('إملاء:')
                            ? 'dictation'
                            : 'matching';
                        return rowType === sheetFilterType;
                      })
                      .map((row, idx) => {
                        const isPronRow =
                          row.exerciseType === 'pronunciation' || String(row.exerciseTitle || '').startsWith('نطق:');
                        const isWritingRow =
                          row.exerciseType === 'writing' || String(row.exerciseTitle || '').startsWith('كتابة:');
                        const isDictRow =
                          row.exerciseType === 'dictation' || String(row.exerciseTitle || '').startsWith('إملاء:');
                        return (
                          <div
                            key={row.roundId || idx}
                            className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-1 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 font-black text-white">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] ${
                                    isPronRow
                                      ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                                      : isWritingRow
                                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                      : isDictRow
                                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                                      : 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                                  }`}
                                >
                                  {isPronRow ? 'نطق' : isWritingRow ? 'كتابة' : isDictRow ? 'إملاء' : 'وصل'}
                                </span>
                                <span>
                                  {row.subjectName} — {row.exerciseTitle}
                                </span>
                              </div>
                              <span className="text-[11px] text-slate-400 font-mono">{row.timestamp}</span>
                            </div>
                            <div className="text-emerald-300 font-bold">{row.summaryText}</div>
                            {row.notSolvedNames && (
                              <div className="text-[11px] text-amber-300">
                                لم يحلوا: {row.notSolvedNames}
                              </div>
                            )}
                          </div>
                        );
                      })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Snapshot Lightbox Modal */}
      {snapshotModalUrl && (
        <div
          onClick={() => setSnapshotModalUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-slate-900 border border-slate-700 rounded-2xl p-3 space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                <Camera className="w-4 h-4" />
                <span>لقطة توثيق إجابة الطالب</span>
              </span>
              <button
                type="button"
                onClick={() => setSnapshotModalUrl(null)}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-600 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={snapshotModalUrl}
              alt="لقطة إجابة الطالب"
              className="w-full max-h-[80vh] object-contain rounded-xl bg-slate-950"
            />
          </div>
        </div>
      )}
    </div>
  );
}
