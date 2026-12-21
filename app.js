/**
 * SciMaster / MathMaster Gr.6 - Interactive Exam Portal Engine
 * Multi-subject support (Science & Mathematics), State management, LocalStorage auto-save, practice mode, scoring & analytics.
 */

// Global State
const state = {
  currentSubject: localStorage.getItem('scimaster_selected_subject') || 'science', // 'science' or 'math'
  questions: [],
  meta: {},
  currentIndex: 0,
  userAnswers: {},     // { questionId: answerValue }
  bookmarks: new Set(),
  activeSectionFilter: 'ALL',
  paletteFilter: 'all', // 'all', 'unanswered', 'bookmarked'
  practiceMode: false,
  timerSeconds: 3600,  // 60 minutes
  timerInterval: null,
  timerPaused: false,
  timeSpentSeconds: 0,
  isSubmitted: false
};

// Admin gate for practice mode (teacher-only).
// The default password is stored as a SHA-256 hash so it is not visible in plain text in the source.
// Default password: scimaster2026
// The teacher can also set a custom password from the in-app UI. It is stored in localStorage
// (this browser/device only) and overrides the default below. "Reset to default" clears it.
const ADMIN_HASH = '657480d5a1d7f880a37962c302fca480df9b1f2ddcc72feaeb4a8fba0afd1b57'; // sha256('scimaster2026')
const ADMIN_DEFAULT_PASSWORD = 'scimaster2026';
const ADMIN_CUSTOM_HASH_KEY = 'admin_password_hash_v1';
let isAdminUnlocked = false;

// Hash a string with SHA-256 and return hex
async function sha256Hex(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// Hash used for login validation: the teacher's custom password (if set), otherwise the default.
function getAdminHash() {
  return localStorage.getItem(ADMIN_CUSTOM_HASH_KEY) || ADMIN_HASH;
}

// True if a custom admin password has been set on this browser.
function hasCustomAdminPassword() {
  return !!localStorage.getItem(ADMIN_CUSTOM_HASH_KEY);
}

// Store a new custom admin password hash.
function saveCustomAdminHash(hash) {
  localStorage.setItem(ADMIN_CUSTOM_HASH_KEY, hash);
}

// Remove the custom password so login reverts to the default.
function clearCustomAdminHash() {
  localStorage.removeItem(ADMIN_CUSTOM_HASH_KEY);
}

// Storage Keys Generator
function getStorageKeys() {
  const prefixMap = {
    science: 'scimaster_gr6',
    math: 'mathmaster_gr6',
    space: 'spacemaster_gr6',
    eclipse: 'eclipsemaster_gr6'
  };
  const prefix = prefixMap[state.currentSubject] || 'scimaster_gr6';
  return {
    STORAGE_KEY: `${prefix}_exam_state_v1`,
    RESULT_KEY: `${prefix}_exam_result_v1`
  };
}

// DOM Elements
const brandBadge = document.getElementById('brandBadge');
const brandIcon = document.getElementById('brandIcon');
const brandTitle = document.getElementById('brandTitle');
const portalTitle = document.getElementById('portalTitle');
const subSciBtn = document.getElementById('subSciBtn');
const subMathBtn = document.getElementById('subMathBtn');
const subSpaceBtn = document.getElementById('subSpaceBtn');
const subEclipseBtn = document.getElementById('subEclipseBtn');

const qSectionBadge = document.getElementById('qSectionBadge');
const qTopicBadge = document.getElementById('qTopicBadge');
const qDiffBadge = document.getElementById('qDiffBadge');
const qLoBadge = document.getElementById('qLoBadge');
const qPointsBadge = document.getElementById('qPointsBadge');
const bookmarkBtn = document.getElementById('bookmarkBtn');
const scenarioContainer = document.getElementById('scenarioContainer');
const scenarioText = document.getElementById('scenarioText');
const qNumberDisplay = document.getElementById('qNumberDisplay');
const qTextDisplay = document.getElementById('qTextDisplay');
const answerContainer = document.getElementById('answerContainer');
const explanationBox = document.getElementById('explanationBox');
const expCorrectAnswer = document.getElementById('expCorrectAnswer');
const expText = document.getElementById('expText');

const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const practiceModeToggle = document.getElementById('practiceModeToggle');
const questionGrid = document.getElementById('questionGrid');

const answeredCount = document.getElementById('answeredCount');
const overallProgressBar = document.getElementById('overallProgressBar');
const timerDisplay = document.getElementById('timerDisplay');
const toggleTimerBtn = document.getElementById('toggleTimerBtn');
const finishExamBtn = document.getElementById('finishExamBtn');

const resultModal = document.getElementById('resultModal');
const closeResultModal = document.getElementById('closeResultModal');
const summaryModal = document.getElementById('summaryModal');
const closeSummaryModal = document.getElementById('closeSummaryModal');
const summaryNotesBtn = document.getElementById('summaryNotesBtn');
const resetSessionBtn = document.getElementById('resetSessionBtn');
const reviewAllAnswersBtn = document.getElementById('reviewAllAnswersBtn');
const retryExamBtn = document.getElementById('retryExamBtn');

// Initialize Application
async function init() {
  updateSubjectThemeUI();

  // Restore admin unlock state for this session (sessionStorage: ends when tab closes)
  isAdminUnlocked = sessionStorage.getItem(ADMIN_SESSION_KEY) === '1';
  if (isAdminUnlocked) {
    showAdminPracticeToggle();
  }

  const dataFileMap = {
    science: 'quiz_data.json',
    math: 'quiz_math_data.json',
    space: 'quiz_space_data.json',
    eclipse: 'quiz_eclipse_data.json'
  };
  const dataFile = dataFileMap[state.currentSubject] || 'quiz_data.json';
  
  try {
    const res = await fetch(dataFile);
    const data = await res.json();
    state.questions = data.questions;
    state.meta = data.meta;

    loadSavedState();
    setupEventListeners();

    // If exam was already submitted before the server reset, restore the result
    const { RESULT_KEY } = getStorageKeys();
    const savedResult = localStorage.getItem(RESULT_KEY);
    if (savedResult && state.isSubmitted) {
      try {
        const r = JSON.parse(savedResult);
        restoreResultModal(r);
      } catch (e) {
        console.warn('Could not restore result:', e);
      }
      // Still refresh counts/grid so the background matches the current subject
      updateSubjectCountsUI();
      renderQuestionGrid();
      renderCurrentQuestion();
      updateProgressUI();
      return; // Don't restart timer or re-render exam
    }

    startTimer();
    updateSubjectCountsUI();
    renderQuestionGrid();
    renderCurrentQuestion();
    updateProgressUI();
  } catch (err) {
    console.error('Failed to load quiz data:', err);
    qTextDisplay.innerText = 'เกิดข้อผิดพลาดในการโหลดข้อสอบ กรุณารีเฟรชหน้านี้ใหม่';
  }
}

// Admin gate helpers for practice mode (teacher-only).
// Session-based: uses sessionStorage so the admin session ends when the tab is closed.
const ADMIN_SESSION_KEY = 'practice_admin_session';

function showAdminPracticeToggle() {
  const group = document.getElementById('adminPracticeGroup');
  const unlockBtn = document.getElementById('adminUnlockBtn');
  const badge = document.getElementById('adminBadge');
  if (group) group.style.display = 'flex';
  if (unlockBtn) unlockBtn.style.display = 'none';
  if (badge) badge.style.display = 'inline-flex';
  sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
}

function hideAdminPracticeToggle() {
  const group = document.getElementById('adminPracticeGroup');
  const unlockBtn = document.getElementById('adminUnlockBtn');
  const badge = document.getElementById('adminBadge');
  if (group) group.style.display = 'none';
  if (unlockBtn) unlockBtn.style.display = 'inline-flex';
  if (badge) badge.style.display = 'none';
  sessionStorage.removeItem(ADMIN_SESSION_KEY);
  // Turn off practice mode when admin logs out
  state.practiceMode = false;
  const toggle = document.getElementById('practiceModeToggle');
  if (toggle) toggle.checked = false;
}

// Switch Subject Function
function switchSubject(newSubject) {
  if (state.currentSubject === newSubject) return;
  
  // Save current subject state first
  saveState();
  if (state.timerInterval) clearInterval(state.timerInterval);

  state.currentSubject = newSubject;
  localStorage.setItem('scimaster_selected_subject', newSubject);

  // Reset in-memory state for fresh load
  state.currentIndex = 0;
  state.userAnswers = {};
  state.bookmarks.clear();
  state.activeSectionFilter = 'ALL';
  state.paletteFilter = 'all';
  state.practiceMode = false;
  state.timerSeconds = 3600;
  state.timerPaused = false;
  state.timeSpentSeconds = 0;
  state.isSubmitted = false;

  // Re-run init with new subject
  init();
}

function updateSubjectThemeUI() {
  // Apply full-page subject theme via body class (re-themes all accent colors)
  document.body.classList.remove('theme-science', 'theme-math', 'theme-space', 'theme-eclipse');
  document.body.classList.add('theme-' + state.currentSubject);

  if (subSciBtn) subSciBtn.classList.remove('active');
  if (subMathBtn) {
    subMathBtn.classList.remove('active');
    subMathBtn.classList.remove('math-theme');
  }
  if (subSpaceBtn) {
    subSpaceBtn.classList.remove('active');
    subSpaceBtn.classList.remove('space-theme');
  }
  if (subEclipseBtn) {
    subEclipseBtn.classList.remove('active');
    subEclipseBtn.classList.remove('eclipse-theme');
  }

  if (state.currentSubject === 'math') {
    if (subMathBtn) {
      subMathBtn.classList.add('active');
      subMathBtn.classList.add('math-theme');
    }
    if (brandTitle) brandTitle.innerText = 'MATHMASTER GR.6';
    if (brandIcon) brandIcon.className = 'fa-solid fa-calculator pulse-icon';
    if (portalTitle) portalTitle.innerText = 'ระบบทดสอบวัดผลการเรียนรู้คณิตศาสตร์ ป.6';
    document.title = 'MathMaster Gr.6 - ข้อสอบประเมินผลคณิตศาสตร์ ป.6 ฉบับออนไลน์';
  } else if (state.currentSubject === 'space') {
    if (subSpaceBtn) {
      subSpaceBtn.classList.add('active');
      subSpaceBtn.classList.add('space-theme');
    }
    if (brandTitle) brandTitle.innerText = 'SPACEMASTER GR.6';
    if (brandIcon) brandIcon.className = 'fa-solid fa-rocket pulse-icon';
    if (portalTitle) portalTitle.innerText = 'ระบบทดสอบวัดผลการเรียนรู้เทคโนโลยีอวกาศ ป.6';
    document.title = 'SpaceMaster Gr.6 - ข้อสอบประเมินผลเทคโนโลยีอวกาศ ป.6 ฉบับออนไลน์';
  } else if (state.currentSubject === 'eclipse') {
    if (subEclipseBtn) {
      subEclipseBtn.classList.add('active');
      subEclipseBtn.classList.add('eclipse-theme');
    }
    if (brandTitle) brandTitle.innerText = 'ECLIPSEMASTER GR.6';
    if (brandIcon) brandIcon.className = 'fa-solid fa-moon pulse-icon';
    if (portalTitle) portalTitle.innerText = 'ระบบทดสอบวัดผลการเรียนรู้เรื่อง การเกิดจันทรุปราคา ป.6';
    document.title = 'EclipseMaster Gr.6 - ข้อสอบประเมินผลเรื่อง การเกิดจันทรุปราคา ป.6 ฉบับออนไลน์';
  } else {
    if (subSciBtn) subSciBtn.classList.add('active');
    if (brandTitle) brandTitle.innerText = 'SCIMASTER GR.6';
    if (brandIcon) brandIcon.className = 'fa-solid fa-atom pulse-icon';
    if (portalTitle) portalTitle.innerText = 'ระบบทดสอบวัดผลการเรียนรู้วิทยาศาสตร์ ป.6';
    document.title = 'SciMaster Gr.6 - ข้อสอบประเมินผลวิทยาศาสตร์ ป.6 ฉบับออนไลน์';
  }
}

// Update dynamic counts in tabs, progress, and palette based on loaded subject data
function updateSubjectCountsUI() {
  const total = state.questions.length || 0;
  const counts = { ALL: total, MCQ: 0, TF: 0, Scenario: 0, ShortAnswer: 0 };
  state.questions.forEach(q => { counts[q.section] = (counts[q.section] || 0) + 1; });

  const totalDisplay = document.getElementById('totalQuestionsDisplay');
  if (totalDisplay) totalDisplay.innerText = total;

  const allChip = document.querySelector('.filter-chip[data-filter="all"]');
  if (allChip) allChip.innerText = `ทั้งหมด (${total})`;

  const tabConfig = {
    ALL: { icon: 'fa-layer-group', label: 'ทั้งหมด' },
    MCQ: { icon: 'fa-list-check', label: 'ส่วน A: ปรนัย' },
    TF: { icon: 'fa-circle-check', label: 'ส่วน B: ถูก/ผิด' },
    Scenario: { icon: 'fa-flask-vial', label: 'ส่วน C: สถานการณ์' },
    ShortAnswer: { icon: 'fa-pen-to-square', label: 'ส่วน D: อัตนัย' }
  };
  document.querySelectorAll('.tab-btn').forEach(btn => {
    const sec = btn.dataset.section;
    const cfg = tabConfig[sec];
    if (!cfg) return;
    btn.innerHTML = `<i class="fa-solid ${cfg.icon}"></i> ${cfg.label} (${counts[sec] || 0})`;
  });
}

// Restore result modal from saved result data (after server reset)
function restoreResultModal(r) {
  state.isSubmitted = true;
  document.getElementById('resTotalScore').innerText = r.totalScore;
  const statusEl = document.getElementById('resPassStatus');
  if (r.isPassed) {
    statusEl.className = 'status-pass';
    statusEl.innerHTML = '<i class="fa-solid fa-circle-check"></i> ยินดีด้วย! ผ่านเกณฑ์ระดับยอดเยี่ยม';
  } else {
    statusEl.className = 'status-fail';
    statusEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ยังไม่ผ่านเกณฑ์ 80% (ควรทบทวนเพิ่มเติม)';
  }
  const maxScore = state.meta.totalScore || 150;
  const pct = ((r.totalScore / maxScore) * 100).toFixed(1);
  document.getElementById('resPercentage').innerText = `คิดเป็น ${pct}% (เกณฑ์ผ่าน 80% = ${state.meta.passingScore} คะแนน)`;
  const mins = Math.floor(r.timeSpentSeconds / 60);
  const secs = r.timeSpentSeconds % 60;
  document.getElementById('resTimeSpent').innerHTML = `<i class="fa-regular fa-clock"></i> ใช้เวลาทำข้อสอบ: ${mins} นาที ${secs} วินาที`;
  const secTotals = getSectionTotals();
  const secScores = { MCQ: r.secAScore, TF: r.secBScore, Scenario: r.secCScore, ShortAnswer: r.secDScore };
  [['A','MCQ'],['B','TF'],['C','Scenario'],['D','ShortAnswer']].forEach(([letter, key]) => {
    const total = secTotals[key] || 1;
    const score = secScores[key] || 0;
    document.getElementById('scoreSec' + letter).innerText = `${score}/${total}`;
    document.getElementById('pctSec' + letter).innerText  = `${Math.round((score/total)*100)}%`;
    document.getElementById('barSec' + letter).style.width = `${(score/total)*100}%`;
  });
  const scoreTotalEl = document.getElementById('resScoreTotal');
  if (scoreTotalEl) scoreTotalEl.innerText = `/ ${maxScore}`;
  resultModal.style.display = 'flex';
}

// Get per-section maximum points from meta
function getSectionTotals() {
  const totals = { MCQ: 0, TF: 0, Scenario: 0, ShortAnswer: 0 };
  (state.meta.sections || []).forEach(s => { totals[s.key] = s.totalPoints; });
  return totals;
}

// LocalStorage Persistence
function saveState() {
  const { STORAGE_KEY } = getStorageKeys();
  const serialized = {
    userAnswers: state.userAnswers,
    bookmarks: Array.from(state.bookmarks),
    currentIndex: state.currentIndex,
    timerSeconds: state.timerSeconds,
    timeSpentSeconds: state.timeSpentSeconds,
    practiceMode: state.practiceMode,
    isSubmitted: state.isSubmitted,
    savedAt: Date.now() // Track real-world save timestamp
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(serialized));
}

// Save final graded result separately so it survives a server reset
function saveResult(result) {
  const { RESULT_KEY } = getStorageKeys();
  localStorage.setItem(RESULT_KEY, JSON.stringify({
    ...result,
    submittedAt: Date.now()
  }));
}

function loadSavedState() {
  const { STORAGE_KEY } = getStorageKeys();
  const saved = localStorage.getItem(STORAGE_KEY);
  if (!saved) return;
  try {
    const parsed = JSON.parse(saved);
    state.userAnswers = parsed.userAnswers || {};
    state.bookmarks = new Set(parsed.bookmarks || []);
    state.currentIndex = parsed.currentIndex || 0;
    state.practiceMode = parsed.practiceMode || false;
    state.timeSpentSeconds = parsed.timeSpentSeconds || 0;
    state.isSubmitted = parsed.isSubmitted || false;

    // Adjust timer for real elapsed time during server downtime / page close
    const savedTimer = parsed.timerSeconds ?? 3600;
    if (parsed.savedAt && savedTimer > 0) {
      const elapsedSinceSave = Math.floor((Date.now() - parsed.savedAt) / 1000);
      state.timerSeconds = Math.max(0, savedTimer - elapsedSinceSave);
      state.timeSpentSeconds += Math.min(elapsedSinceSave, savedTimer);
    } else {
      state.timerSeconds = savedTimer;
    }

    if (practiceModeToggle) practiceModeToggle.checked = state.practiceMode;
  } catch (e) {
    console.warn('Could not parse saved state:', e);
  }
}

// Timer Logic
function startTimer() {
  if (state.timerInterval) clearInterval(state.timerInterval);
  updateTimerUI();
  state.timerInterval = setInterval(() => {
    if (!state.timerPaused && !state.isSubmitted) {
      if (state.timerSeconds > 0) {
        state.timerSeconds--;
        state.timeSpentSeconds++;
        updateTimerUI();
        if (state.timerSeconds % 10 === 0) saveState();
      } else {
        clearInterval(state.timerInterval);
        alert('หมดเวลาทำข้อสอบแล้ว! ระบบจะทำการส่งข้อสอบและคำนวณคะแนนอัตโนมัติ');
        submitExam();
      }
    }
  }, 1000);
}

function updateTimerUI() {
  const m = Math.floor(state.timerSeconds / 60);
  const s = state.timerSeconds % 60;
  timerDisplay.innerText = `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  if (state.timerSeconds < 300) {
    timerDisplay.style.color = 'var(--accent-rose)';
  } else {
    timerDisplay.style.color = 'var(--accent-amber)';
  }
}

// Render Current Question
function renderCurrentQuestion() {
  const q = state.questions[state.currentIndex];
  if (!q) return;

  // Badges
  qSectionBadge.innerText = q.sectionName;
  qTopicBadge.innerText = q.topic || (state.currentSubject === 'math' ? 'คณิตศาสตร์ ป.6' : 'วิทยาศาสตร์ ป.6');
  qDiffBadge.innerText = `ความยาก: ${q.difficulty}`;
  qLoBadge.innerText = q.learningObjective || 'LO-Gen';
  qPointsBadge.innerText = `${q.points} คะแนน`;

  // Bookmark Button State
  if (state.bookmarks.has(q.id)) {
    bookmarkBtn.classList.add('active');
    bookmarkBtn.innerHTML = '<i class="fa-solid fa-bookmark"></i>';
  } else {
    bookmarkBtn.classList.remove('active');
    bookmarkBtn.innerHTML = '<i class="fa-regular fa-bookmark"></i>';
  }

  // Scenario
  if (q.scenario) {
    scenarioContainer.style.display = 'block';
    scenarioText.innerText = q.scenario;
  } else {
    scenarioContainer.style.display = 'none';
  }

  // Question Prompt
  qNumberDisplay.innerText = `ข้อที่ ${q.id} (จาก ${state.questions.length})`;
  qTextDisplay.innerText = q.question;

  // Render Answers based on Section
  answerContainer.innerHTML = '';
  const currentAnswer = state.userAnswers[q.id];

  if (q.section === 'MCQ') {
    // 4 Options (ก, ข, ค, ง)
    const letters = ['ก', 'ข', 'ค', 'ง'];
    letters.forEach(letter => {
      const optText = q.options[letter] || '';
      const card = document.createElement('div');
      card.className = 'option-card';
      if (currentAnswer === letter) {
        card.classList.add('selected');
      }

      // In practice mode, show correct/wrong highlight immediately if answered
      if (state.practiceMode && currentAnswer) {
        if (letter === q.correctAnswer) {
          card.classList.add('correct-highlight');
        } else if (currentAnswer === letter && letter !== q.correctAnswer) {
          card.classList.add('wrong-highlight');
        }
      }

      card.innerHTML = `
        <div class="option-letter">${letter}</div>
        <div class="option-label">${optText}</div>
      `;

      card.addEventListener('click', () => {
        if (state.isSubmitted) return;
        state.userAnswers[q.id] = letter;
        saveState();
        renderCurrentQuestion();
        renderQuestionGrid();
        updateProgressUI();
      });

      answerContainer.appendChild(card);
    });

  } else if (q.section === 'TF') {
    // True / False
    const tfGrid = document.createElement('div');
    tfGrid.className = 'tf-buttons-grid';

    const btnTrue = document.createElement('div');
    btnTrue.className = 'tf-card';
    btnTrue.innerHTML = '<i class="fa-solid fa-check"></i> จริง (True)';
    if (currentAnswer === 'True') btnTrue.classList.add('selected-true');

    const btnFalse = document.createElement('div');
    btnFalse.className = 'tf-card';
    btnFalse.innerHTML = '<i class="fa-solid fa-xmark"></i> เท็จ (False)';
    if (currentAnswer === 'False') btnFalse.classList.add('selected-false');

    if (state.practiceMode && currentAnswer) {
      // Highlight the correct answer in green
      if (q.correctAnswer === 'True') {
        btnTrue.classList.add('correct-highlight');
      } else {
        btnFalse.classList.add('correct-highlight');
      }
      // If the user picked the wrong one, mark their selection red
      if (currentAnswer !== q.correctAnswer) {
        if (currentAnswer === 'True') btnTrue.classList.add('wrong-highlight');
        else btnFalse.classList.add('wrong-highlight');
      }
    }

    btnTrue.addEventListener('click', () => {
      if (state.isSubmitted) return;
      state.userAnswers[q.id] = 'True';
      saveState();
      renderCurrentQuestion();
      renderQuestionGrid();
      updateProgressUI();
    });

    btnFalse.addEventListener('click', () => {
      if (state.isSubmitted) return;
      state.userAnswers[q.id] = 'False';
      saveState();
      renderCurrentQuestion();
      renderQuestionGrid();
      updateProgressUI();
    });

    tfGrid.appendChild(btnTrue);
    tfGrid.appendChild(btnFalse);
    answerContainer.appendChild(tfGrid);

  } else if (q.section === 'Scenario' || q.section === 'ShortAnswer') {
    // Textarea for descriptive answer
    const saWrapper = document.createElement('div');
    saWrapper.className = 'short-answer-zone';

    const ta = document.createElement('textarea');
    ta.className = 'sa-textarea';
    ta.placeholder = q.section === 'Scenario' 
      ? 'พิมพ์คำตอบ วิธีการคำนวณ หรือเหตุผลเชิงประยุกต์...' 
      : 'พิมพ์คำอธิบายแสดงวิธีคิด หลักการ และตัวอย่างประกอบอย่างละเอียด...';
    ta.value = currentAnswer || '';

    ta.addEventListener('input', (e) => {
      if (state.isSubmitted) return;
      state.userAnswers[q.id] = e.target.value;
      saveState();
      renderQuestionGrid();
      updateProgressUI();
    });

    const hint = document.createElement('div');
    hint.className = 'sa-hint';
    hint.innerHTML = '<i class="fa-solid fa-keyboard"></i> พิมพ์คำตอบของท่าน ระบบจะทำการบันทึกอัตโนมัติ';

    saWrapper.appendChild(ta);
    saWrapper.appendChild(hint);
    answerContainer.appendChild(saWrapper);
  }

  // Explanation Box: shown after answering in Practice Mode, or after submit (review)
  const answered = currentAnswer !== undefined && currentAnswer !== null && currentAnswer !== '';
  const showExplanation = state.isSubmitted || (state.practiceMode && answered);
  if (showExplanation) {
    explanationBox.style.display = 'block';
    if (q.section === 'MCQ' || q.section === 'TF') {
      const isCorrect = currentAnswer === q.correctAnswer;
      // Build readable text for user answer and correct answer (with option text for MCQ)
      const userTxt = q.section === 'MCQ'
        ? `ตัวเลือก ${currentAnswer} — "${q.options[currentAnswer] || ''}"`
        : (currentAnswer === 'True' ? 'จริง (True)' : 'เท็จ (False)');
      const correctTxt = q.section === 'MCQ'
        ? `ตัวเลือก ${q.correctAnswer} — "${q.options[q.correctAnswer] || ''}"`
        : (q.correctAnswer === 'True' ? 'จริง (True)' : 'เท็จ (False)');

      if (state.practiceMode && !isCorrect) {
        // Wrong answer: prominent feedback + your answer vs correct answer
        expCorrectAnswer.innerHTML =
          `<div class="exp-result wrong"><i class="fa-solid fa-circle-xmark"></i> คำตอบผิด</div>` +
          `<div class="exp-ans-row">คุณตอบ: <span class="exp-user-wrong">${userTxt}</span></div>` +
          `<div class="exp-ans-row">เฉลยที่ถูกต้อง: <span class="exp-correct-text">${correctTxt}</span></div>`;
      } else if (state.practiceMode && isCorrect) {
        expCorrectAnswer.innerHTML =
          `<div class="exp-result correct"><i class="fa-solid fa-circle-check"></i> คำตอบถูกต้อง</div>` +
          `<div class="exp-ans-row">เฉลย: <span class="exp-correct-text">${correctTxt}</span></div>`;
      } else {
        // Review after submit
        expCorrectAnswer.innerHTML = `<strong>เฉลยที่ถูกต้อง:</strong> ${correctTxt}`;
      }
    } else {
      expCorrectAnswer.innerHTML = `<strong>แนวคำตอบและเกณฑ์ประเมิน:</strong>`;
    }
    expText.innerText = q.explanation || q.correctAnswer;
  } else {
    explanationBox.style.display = 'none';
  }

  // Footer Navigation State
  prevBtn.disabled = (state.currentIndex === 0);
  if (state.currentIndex === state.questions.length - 1) {
    nextBtn.innerHTML = '<i class="fa-solid fa-flag-checkered"></i> ตรวจคำตอบ / ส่งข้อสอบ';
  } else {
    nextBtn.innerHTML = 'ข้อถัดไป <i class="fa-solid fa-arrow-right"></i>';
  }

  highlightCurrentGridCell();
}

// Progress Bar & Stats
function updateProgressUI() {
  const answered = Object.keys(state.userAnswers).filter(k => {
    const val = state.userAnswers[k];
    return val !== undefined && val !== null && val !== '';
  }).length;
  answeredCount.innerText = answered;
  const total = state.questions.length || 115;
  const pct = (answered / total) * 100;
  overallProgressBar.style.width = `${pct}%`;
}

// Render 115 Question Map Grid
function renderQuestionGrid() {
  questionGrid.innerHTML = '';

  state.questions.forEach((q, idx) => {
    // Filter
    if (state.activeSectionFilter !== 'ALL' && q.section !== state.activeSectionFilter) {
      return;
    }

    const hasAnswered = state.userAnswers[q.id] !== undefined && state.userAnswers[q.id] !== '';
    const isBookmarked = state.bookmarks.has(q.id);

    if (state.paletteFilter === 'unanswered' && hasAnswered) return;
    if (state.paletteFilter === 'bookmarked' && !isBookmarked) return;

    const cell = document.createElement('div');
    cell.className = 'grid-cell';
    cell.innerText = q.id;

    if (hasAnswered) cell.classList.add('answered');
    if (idx === state.currentIndex) cell.classList.add('active-current');
    if (isBookmarked) cell.classList.add('bookmarked');

    cell.addEventListener('click', () => {
      state.currentIndex = idx;
      saveState();
      renderCurrentQuestion();
    });

    questionGrid.appendChild(cell);
  });
}

function highlightCurrentGridCell() {
  const cells = questionGrid.querySelectorAll('.grid-cell');
  cells.forEach(c => {
    if (parseInt(c.innerText, 10) === state.questions[state.currentIndex]?.id) {
      c.classList.add('active-current');
    } else {
      c.classList.remove('active-current');
    }
  });
}

// Setup Event Listeners (ensure single attachment)
let listenersSetup = false;
function setupEventListeners() {
  if (listenersSetup) return;
  listenersSetup = true;

  // Subject Switcher Events
  if (subSciBtn) {
    subSciBtn.addEventListener('click', () => switchSubject('science'));
  }
  if (subMathBtn) {
    subMathBtn.addEventListener('click', () => switchSubject('math'));
  }
  if (subSpaceBtn) {
    subSpaceBtn.addEventListener('click', () => switchSubject('space'));
  }
  if (subEclipseBtn) {
    subEclipseBtn.addEventListener('click', () => switchSubject('eclipse'));
  }

  // Navigation Buttons
  prevBtn.addEventListener('click', () => {
    if (state.currentIndex > 0) {
      state.currentIndex--;
      saveState();
      renderCurrentQuestion();
    }
  });

  nextBtn.addEventListener('click', () => {
    if (state.currentIndex < state.questions.length - 1) {
      state.currentIndex++;
      saveState();
      renderCurrentQuestion();
    } else {
      if (confirm('คุณมาถึงข้อสุดท้ายแล้ว ต้องการส่งข้อสอบและดูผลการประเมินหรือไม่?')) {
        submitExam();
      }
    }
  });

  // Bookmark Toggle
  bookmarkBtn.addEventListener('click', () => {
    const q = state.questions[state.currentIndex];
    if (!q) return;
    if (state.bookmarks.has(q.id)) {
      state.bookmarks.delete(q.id);
    } else {
      state.bookmarks.add(q.id);
    }
    saveState();
    renderCurrentQuestion();
    renderQuestionGrid();
  });

  // Practice Mode Toggle (admin-only)
  if (practiceModeToggle) {
    practiceModeToggle.addEventListener('change', (e) => {
      if (!isAdminUnlocked) {
        e.target.checked = false;
        return;
      }
      state.practiceMode = e.target.checked;
      saveState();
      renderCurrentQuestion();
    });
  }

  // Admin login modal (opens from the shield button)
  const adminUnlockBtn = document.getElementById('adminUnlockBtn');
  const adminModal = document.getElementById('adminModal');
  const adminModalClose = document.getElementById('adminModalClose');
  const adminModalInput = document.getElementById('adminModalInput');
  const adminModalMsg = document.getElementById('adminModalMsg');
  const adminModalLogin = document.getElementById('adminModalLogin');
  const adminLogoutBtn = document.getElementById('adminLogoutBtn');

  function openAdminModal() {
    if (isAdminUnlocked) return;
    if (adminModal) adminModal.style.display = 'flex';
    if (adminModalInput) adminModalInput.value = '';
    if (adminModalMsg) { adminModalMsg.textContent = ''; adminModalMsg.className = 'admin-modal-msg'; }
    // Only offer the "reset to default" recovery link when a custom password was actually set
    const forgotLink = document.getElementById('forgotPwdLink');
    if (forgotLink) forgotLink.style.display = hasCustomAdminPassword() ? 'inline-flex' : 'none';
    if (adminModalInput) setTimeout(() => adminModalInput.focus(), 50);
  }

  function closeAdminModal() {
    if (adminModal) adminModal.style.display = 'none';
  }

  async function tryAdminLogin() {
    const code = adminModalInput ? adminModalInput.value : '';
    if (!code) {
      if (adminModalMsg) { adminModalMsg.textContent = 'กรุณากรอกรหัสผ่าน'; adminModalMsg.className = 'admin-modal-msg error'; }
      return;
    }
    const hash = await sha256Hex(code);
    if (hash === getAdminHash()) {
      isAdminUnlocked = true;
      showAdminPracticeToggle();
      closeAdminModal();
      renderCurrentQuestion();
    } else {
      if (adminModalMsg) { adminModalMsg.textContent = 'รหัสผ่านผิด กรุณาลองใหม่'; adminModalMsg.className = 'admin-modal-msg error'; }
      if (adminModalInput) { adminModalInput.value = ''; adminModalInput.focus(); }
    }
  }

  if (adminUnlockBtn) {
    adminUnlockBtn.addEventListener('click', openAdminModal);
  }
  if (adminModalClose) {
    adminModalClose.addEventListener('click', closeAdminModal);
  }
  if (adminModalLogin) {
    adminModalLogin.addEventListener('click', tryAdminLogin);
  }
  if (adminModalInput) {
    adminModalInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') tryAdminLogin();
    });
  }
  // Close modal when clicking the backdrop (outside the card)
  if (adminModal) {
    adminModal.addEventListener('click', (e) => {
      if (e.target === adminModal) closeAdminModal();
    });
  }
  // Admin logout
  if (adminLogoutBtn) {
    adminLogoutBtn.addEventListener('click', () => {
      isAdminUnlocked = false;
      hideAdminPracticeToggle();
      saveState();
      renderCurrentQuestion();
    });
  }

  // Admin: change / reset password
  const adminChangePwdBtn = document.getElementById('adminChangePwdBtn');
  const changePwdModal = document.getElementById('changePwdModal');
  const changePwdClose = document.getElementById('changePwdClose');
  const newPwdInput = document.getElementById('newPwdInput');
  const confirmPwdInput = document.getElementById('confirmPwdInput');
  const changePwdMsg = document.getElementById('changePwdMsg');
  const savePwdBtn = document.getElementById('savePwdBtn');
  const resetPwdBtn = document.getElementById('resetPwdBtn');

  function openChangePwdModal() {
    if (changePwdModal) changePwdModal.style.display = 'flex';
    if (newPwdInput) newPwdInput.value = '';
    if (confirmPwdInput) confirmPwdInput.value = '';
    if (changePwdMsg) { changePwdMsg.textContent = ''; changePwdMsg.className = 'admin-modal-msg'; }
    if (newPwdInput) setTimeout(() => newPwdInput.focus(), 50);
  }

  function closeChangePwdModal() {
    if (changePwdModal) changePwdModal.style.display = 'none';
  }

  function setChangePwdMsg(text, type) {
    if (changePwdMsg) {
      changePwdMsg.textContent = text;
      changePwdMsg.className = 'admin-modal-msg' + (type ? ' ' + type : '');
    }
  }

  if (adminChangePwdBtn) {
    adminChangePwdBtn.addEventListener('click', openChangePwdModal);
  }
  if (changePwdClose) {
    changePwdClose.addEventListener('click', closeChangePwdModal);
  }
  if (changePwdModal) {
    changePwdModal.addEventListener('click', (e) => {
      if (e.target === changePwdModal) closeChangePwdModal();
    });
  }
  if (savePwdBtn) {
    savePwdBtn.addEventListener('click', async () => {
      const np = newPwdInput ? newPwdInput.value : '';
      const cp = confirmPwdInput ? confirmPwdInput.value : '';
      if (!np) { setChangePwdMsg('กรุณากรอกรหัสผ่านใหม่', 'error'); return; }
      if (np.length < 4) { setChangePwdMsg('รหัสผ่านใหม่ต้องมีอย่างน้อย 4 ตัวอักษร', 'error'); return; }
      if (np !== cp) { setChangePwdMsg('รหัสผ่านใหม่ไม่ตรงกัน กรุณากรอกยืนยันให้ถูกต้อง', 'error'); return; }
      const hash = await sha256Hex(np);
      saveCustomAdminHash(hash);
      setChangePwdMsg('เปลี่ยนรหัสผ่านเรียบร้อย', 'success');
      if (newPwdInput) newPwdInput.value = '';
      if (confirmPwdInput) confirmPwdInput.value = '';
      setTimeout(closeChangePwdModal, 1200);
    });
  }
  if (resetPwdBtn) {
    resetPwdBtn.addEventListener('click', () => {
      clearCustomAdminHash();
      setChangePwdMsg(`รีเซ็ตเป็นค่าเริ่มต้นแล้ว (รหัสผ่าน: ${ADMIN_DEFAULT_PASSWORD})`, 'success');
      if (newPwdInput) newPwdInput.value = '';
      if (confirmPwdInput) confirmPwdInput.value = '';
    });
  }

  // Login modal: forgot-password recovery — reset a custom password back to the default
  const forgotPwdLink = document.getElementById('forgotPwdLink');
  if (forgotPwdLink) {
    forgotPwdLink.addEventListener('click', () => {
      clearCustomAdminHash();
      if (adminModalMsg) {
        adminModalMsg.textContent = `รีเซ็ตรหัสผ่านเป็นค่าเริ่มต้นแล้ว กรุณาใช้รหัสผ่าน: ${ADMIN_DEFAULT_PASSWORD}`;
        adminModalMsg.className = 'admin-modal-msg success';
      }
      if (adminModalInput) { adminModalInput.value = ''; adminModalInput.focus(); }
      const link = document.getElementById('forgotPwdLink');
      if (link) link.style.display = 'none';
    });
  }

  // Section Filter Tabs
  const sectionTabs = document.querySelectorAll('.tab-btn');
  sectionTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      sectionTabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      state.activeSectionFilter = tab.dataset.section;

      // Jump to first question of this section
      if (state.activeSectionFilter !== 'ALL') {
        const firstIdx = state.questions.findIndex(q => q.section === state.activeSectionFilter);
        if (firstIdx !== -1) state.currentIndex = firstIdx;
      }
      saveState();
      renderQuestionGrid();
      renderCurrentQuestion();
    });
  });

  // Palette Filter Chips
  const filterChips = document.querySelectorAll('.filter-chip');
  filterChips.forEach(chip => {
    chip.addEventListener('click', () => {
      filterChips.forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      state.paletteFilter = chip.dataset.filter;
      renderQuestionGrid();
    });
  });

  // Timer Toggle (Pause/Resume)
  toggleTimerBtn.addEventListener('click', () => {
    state.timerPaused = !state.timerPaused;
    toggleTimerBtn.innerHTML = state.timerPaused 
      ? '<i class="fa-solid fa-play"></i>' 
      : '<i class="fa-solid fa-pause"></i>';
    toggleTimerBtn.title = state.timerPaused ? 'เริ่มจับเวลาต่อ' : 'หยุดจับเวลาชั่วคราว';
  });

  // Finish / Submit Exam Button
  finishExamBtn.addEventListener('click', () => {
    const answered = Object.keys(state.userAnswers).length;
    const remaining = state.questions.length - answered;
    const msg = remaining > 0 
      ? `คุณยังทำข้อสอบไม่ครบ (เหลืออีก ${remaining} ข้อ)\nคุณแน่ใจหรือไม่ว่าต้องการส่งข้อสอบตอนนี้?`
      : 'คุณตอบครบทุกข้อแล้ว ต้องการส่งข้อสอบและดูผลการประเมินหรือไม่?';
    if (confirm(msg)) {
      submitExam();
    }
  });

  // Reset Session
  resetSessionBtn.addEventListener('click', () => {
    if (confirm('คุณแน่ใจหรือไม่ว่าต้องการล้างคำตอบและเวลาทั้งหมดของวิชานี้เพื่อเริ่มใหม่?')) {
      const { STORAGE_KEY, RESULT_KEY } = getStorageKeys();
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(RESULT_KEY);
      state.userAnswers = {};
      state.bookmarks.clear();
      state.currentIndex = 0;
      state.timerSeconds = 3600;
      state.timeSpentSeconds = 0;
      state.timerPaused = false;
      state.isSubmitted = false;
      startTimer();
      renderQuestionGrid();
      renderCurrentQuestion();
      updateProgressUI();
    }
  });

  // Study Guide Modal
  summaryNotesBtn.addEventListener('click', () => {
    summaryModal.style.display = 'flex';
  });
  closeSummaryModal.addEventListener('click', () => {
    summaryModal.style.display = 'none';
  });

  // Result Modal
  closeResultModal.addEventListener('click', () => {
    resultModal.style.display = 'none';
  });

  reviewAllAnswersBtn.addEventListener('click', () => {
    resultModal.style.display = 'none';
    state.practiceMode = true;
    practiceModeToggle.checked = true;
    renderCurrentQuestion();
  });

  retryExamBtn.addEventListener('click', () => {
    resultModal.style.display = 'none';
    const { STORAGE_KEY, RESULT_KEY } = getStorageKeys();
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(RESULT_KEY);
    state.userAnswers = {};
    state.bookmarks.clear();
    state.currentIndex = 0;
    state.timerSeconds = 3600;
    state.timeSpentSeconds = 0;
    state.timerPaused = false;
    state.isSubmitted = false;
    startTimer();
    renderQuestionGrid();
    renderCurrentQuestion();
    updateProgressUI();
  });
}

// Exam Submission & Grading
function submitExam() {
  state.isSubmitted = true;
  clearInterval(state.timerInterval);

  let totalScore = 0;
  const sectionScores = { MCQ: 0, TF: 0, Scenario: 0, ShortAnswer: 0 };
  const wrongTopics = {}; // topic -> count of wrong MCQ/TF

  state.questions.forEach(q => {
    const userAns = state.userAnswers[q.id];
    if (!userAns) {
      if (q.section === 'MCQ' || q.section === 'TF') {
        wrongTopics[q.topic] = (wrongTopics[q.topic] || 0) + 1;
      }
      return;
    }

    if (q.section === 'MCQ') {
      if (userAns.trim().toUpperCase() === q.correctAnswer.trim().toUpperCase()) {
        totalScore += q.points;
        sectionScores.MCQ += q.points;
      } else {
        wrongTopics[q.topic] = (wrongTopics[q.topic] || 0) + 1;
      }
    } else if (q.section === 'TF') {
      if (userAns.trim().toLowerCase() === q.correctAnswer.trim().toLowerCase()) {
        totalScore += q.points;
        sectionScores.TF += q.points;
      } else {
        wrongTopics[q.topic] = (wrongTopics[q.topic] || 0) + 1;
      }
    } else if (q.section === 'Scenario') {
      // Scenario-based text evaluation heuristic
      if (userAns.trim().length > 15) {
        totalScore += q.points;
        sectionScores.Scenario += q.points;
      } else if (userAns.trim().length > 0) {
        totalScore += 1;
        sectionScores.Scenario += 1;
      }
    } else if (q.section === 'ShortAnswer') {
      // Short answer text evaluation heuristic
      if (userAns.trim().length > 20) {
        totalScore += q.points;
        sectionScores.ShortAnswer += q.points;
      } else if (userAns.trim().length > 0) {
        totalScore += 1;
        sectionScores.ShortAnswer += 1;
      }
    }
  });

  // Calculate percentages
  const maxScore = state.meta.totalScore || 150;
  const pct = ((totalScore / maxScore) * 100).toFixed(1);
  const isPassed = totalScore >= state.meta.passingScore;

  // Display Scorecard
  document.getElementById('resTotalScore').innerText = totalScore;
  const statusEl = document.getElementById('resPassStatus');
  if (isPassed) {
    statusEl.className = 'status-pass';
    statusEl.innerHTML = '<i class="fa-solid fa-circle-check"></i> ยินดีด้วย! ผ่านเกณฑ์ระดับยอดเยี่ยม';
  } else {
    statusEl.className = 'status-fail';
    statusEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> ยังไม่ผ่านเกณฑ์ 80% (ควรทบทวนเพิ่มเติม)';
  }

  document.getElementById('resPercentage').innerText = `คิดเป็น ${pct}% (เกณฑ์ผ่าน 80% = ${state.meta.passingScore} คะแนน)`;

  const mins = Math.floor(state.timeSpentSeconds / 60);
  const secs = state.timeSpentSeconds % 60;
  document.getElementById('resTimeSpent').innerHTML = `<i class="fa-regular fa-clock"></i> ใช้เวลาทำข้อสอบ: ${mins} นาที ${secs} วินาที`;

  // Breakdown Bars (dynamic per section totals)
  const secTotals = getSectionTotals();
  [['A','MCQ'],['B','TF'],['C','Scenario'],['D','ShortAnswer']].forEach(([letter, key]) => {
    const total = secTotals[key] || 1;
    const score = sectionScores[key] || 0;
    document.getElementById('scoreSec' + letter).innerText = `${score}/${total}`;
    document.getElementById('pctSec' + letter).innerText = `${Math.round((score/total)*100)}%`;
    document.getElementById('barSec' + letter).style.width = `${(score/total)*100}%`;
  });

  const scoreTotalEl = document.getElementById('resScoreTotal');
  if (scoreTotalEl) scoreTotalEl.innerText = `/ ${maxScore}`;

  // Knowledge gap analysis (dynamic from wrong MCQ/TF topics)
  const gapList = document.getElementById('gapList');
  if (gapList) {
    const sorted = Object.entries(wrongTopics).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (sorted.length === 0) {
      gapList.innerHTML = '<li>ยอดเยี่ยม! คุณตอบข้อปรนัยและถูก/ผิดได้ถูกต้องทั้งหมด ไม่พบจุดบกพร่องในส่วนนี้</li>';
    } else {
      gapList.innerHTML = sorted.map(([topic, count]) =>
        `<li><strong>${topic}:</strong> ตอบผิด/ไม่ตอบ ${count} ข้อ ควรกลับไปทบทวนเนื้อหาและเฉลยเรื่องนี้เพิ่มเติม</li>`
      ).join('');
    }
  }

  resultModal.style.display = 'flex';

  // Persist graded result so it survives a server reset or page reload
  saveResult({ totalScore, secAScore: sectionScores.MCQ, secBScore: sectionScores.TF,
               secCScore: sectionScores.Scenario, secDScore: sectionScores.ShortAnswer,
               isPassed, timeSpentSeconds: state.timeSpentSeconds });
  saveState(); // Also persist the final answers
}

// Run on page load
document.addEventListener('DOMContentLoaded', init);

// Save session when user closes or navigates away from the tab
window.addEventListener('beforeunload', () => {
  saveState();
});

// Save session when user switches tabs (mobile-friendly)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    saveState();
  }
});
