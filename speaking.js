/* 115 翰林國一英文闖關單元 — Stage 3：口說闖關 (speaking.js) */
(function (global) {
  'use strict';

  const MAX_QUESTIONS = 8;
  const DIFF_LABELS = { basic: '基礎', advanced: '進階', hard: '困難' };
  const ENCOURAGEMENTS = [
    '🎉 發音超標準！',
    '🌟 太棒了，講得超流利！',
    '👏 唸得真好聽！'
  ];
  const IS_ANDROID = /Android/i.test(navigator.userAgent || '');
  const HAS_MEDIA_REC = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  const FALLBACK_BANNER_TEXT =
    '💡 已自動切換為「無障礙跟讀模式」：直接先聽示範大聲唸出，點下方按鈕即可順利過關（免設定麥克風）！';

  const STOP_WORDS = new Set([
    'a', 'an', 'the', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being',
    'in', 'on', 'at', 'to', 'of', 'for', 'from', 'by', 'with', 'and', 'or', 'but',
    'it', 'this', 'that', 'these', 'those', 'my', 'your', 'his', 'her', 'its', 'our', 'their',
    'i', 'you', 'he', 'she', 'we', 'they', 'me', 'him', 'us', 'them',
    'do', 'does', 'did', 'what', 'who', 'where', 'when', 'why', 'how',
    'there', 'here', 'very', 'too', 'so', 'yes', 'no'
  ]);

  const CONTRACTION_MAP = {
    "i'm": 'i am',
    "you're": 'you are',
    "he's": 'he is',
    "she's": 'she is',
    "it's": 'it is',
    "we're": 'we are',
    "they're": 'they are',
    "that's": 'that is',
    "what's": 'what is',
    "who's": 'who is',
    "where's": 'where is',
    "how's": 'how is',
    "there's": 'there is',
    "here's": 'here is',
    "let's": 'let us',
    "isn't": 'is not',
    "aren't": 'are not',
    "wasn't": 'was not',
    "weren't": 'were not',
    "don't": 'do not',
    "doesn't": 'does not',
    "didn't": 'did not',
    "can't": 'cannot',
    "couldn't": 'could not',
    "won't": 'will not',
    "wouldn't": 'would not',
    "i've": 'i have',
    "you've": 'you have',
    "we've": 'we have',
    "they've": 'they have',
    "i'll": 'i will',
    "you'll": 'you will',
    "he'll": 'he will',
    "she'll": 'she will',
    "we'll": 'we will',
    "they'll": 'they will'
  };

  let activeSessionToken = 0;
  let activeCleanup = null;

  function host() {
    return global.StageHost || {};
  }

  function esc(s) {
    if (typeof host().escHtml === 'function') return host().escHtml(s);
    return String(s || '').replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function shuffle(arr) {
    if (typeof host().shuffle === 'function') return host().shuffle(arr);
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function injectStyles() {
    if (document.getElementById('speaking-stage-styles')) return;
    const style = document.createElement('style');
    style.id = 'speaking-stage-styles';
    style.textContent = `
      .spk-mode-tag {
        font-size: 0.84em;
        font-weight: 700;
        color: var(--text-muted);
        letter-spacing: 0.03em;
      }
      .spk-visual-wrap {
        display: flex;
        justify-content: center;
        align-items: center;
      }
      .spk-visual-wrap .q-visual-badge {
        width: 68px;
        height: 68px;
        font-size: 2.2em;
        border-radius: 16px;
      }
      .spk-meaning-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: center;
        gap: 8px;
        font-size: 1.08em;
        font-weight: 700;
        color: var(--text-main);
      }
      .spk-hint-box {
        background: var(--bg-card);
        border: 1.5px dashed var(--border-strong);
        border-radius: 10px;
        padding: 8px 14px;
      }
      .spk-sentence-zh {
        font-size: 1em;
        color: var(--text-muted);
        font-weight: 600;
        max-width: 640px;
      }
      .spk-audio-row {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 8px;
        margin-top: 4px;
      }
      .spk-fallback-banner {
        background: #fff7e0;
        border: 1.5px solid #f0c36d;
        color: #7c5200;
        border-radius: 12px;
        padding: 11px 14px;
        font-size: 0.92em;
        font-weight: 600;
        line-height: 1.5;
      }
      .spk-mic-section {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
      }
      .stage-speaking .mic-btn {
        min-width: 240px;
        min-height: 54px;
        font-family: inherit;
        touch-action: manipulation;
      }
      .stage-speaking .mic-btn:disabled {
        opacity: 0.52;
        cursor: not-allowed;
        box-shadow: none;
        transform: none;
      }
      .stage-speaking .speak-transcript {
        width: 100%;
        max-width: 620px;
        text-align: center;
      }
      .spk-transcript-text {
        color: var(--text-main);
        font-weight: 700;
        font-size: 1.06em;
      }
      .spk-transcript-interim {
        color: var(--text-muted);
        font-style: italic;
      }
      .stage-speaking .stage-feedback-box {
        width: 100%;
        max-width: 620px;
        justify-content: center;
        flex-wrap: wrap;
        text-align: center;
      }
      .stage-speaking .speak-fallback-bar .btn {
        min-height: 44px;
        touch-action: manipulation;
      }
      .spk-vol-meter-wrap {
        width: 100%;
        max-width: 320px;
        height: 14px;
        background: var(--bg-panel);
        border: 1.5px solid var(--border-color);
        border-radius: 999px;
        overflow: hidden;
      }
      .spk-vol-meter-fill {
        height: 100%;
        width: 0%;
        background: linear-gradient(90deg, #22c55e, #facc15, #ef4444);
        transition: width 0.08s linear;
      }
      .spk-replay-row {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: 8px;
      }
      .stage-speaking .finish-summary {
        width: 100%;
        max-width: 520px;
      }
      @media (max-width: 540px) {
        .stage-speaking .mic-btn { width: 100%; }
        .stage-speaking .speak-fallback-bar .btn { flex: 1 1 100%; }
      }
    `;
    document.head.appendChild(style);
  }

  function normalizeBase(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[’']/g, "'")
      .replace(/[^a-z0-9'\s-]/g, ' ')
      .replace(/-/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function expandContractions(str) {
    const base = normalizeBase(str);
    if (!base) return '';
    return base
      .split(' ')
      .map(tok => CONTRACTION_MAP[tok] || tok.replace(/'/g, ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripToAlnumSpaces(str) {
    return normalizeBase(str).replace(/'/g, '').replace(/\s+/g, ' ').trim();
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const prev = new Array(n + 1);
    const curr = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= n; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        curr[j] = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + cost
        );
      }
      for (let j = 0; j <= n; j++) prev[j] = curr[j];
    }
    return prev[n];
  }

  function isWordMatch(spoken, target) {
    const sPlain = stripToAlnumSpaces(spoken);
    const tPlain = stripToAlnumSpaces(target);
    const sExp = expandContractions(spoken);
    const tExp = expandContractions(target);
    if (!sPlain || !tPlain) return false;

    const pairs = [
      [sPlain, tPlain],
      [sExp, tExp]
    ];

    for (let p = 0; p < pairs.length; p++) {
      const s = pairs[p][0];
      const t = pairs[p][1];
      if (!s || !t) continue;
      if (s === t) return true;
      if (s.includes(t)) return true;

      const maxDist = t.length >= 6 ? 2 : 1;
      if (levenshtein(s, t) <= maxDist) return true;

      const sWords = s.split(' ').filter(Boolean);
      const tWords = t.split(' ').filter(Boolean);
      if (tWords.length === 1) {
        for (let i = 0; i < sWords.length; i++) {
          if (levenshtein(sWords[i], t) <= maxDist) return true;
        }
      } else if (sWords.length >= tWords.length) {
        for (let i = 0; i <= sWords.length - tWords.length; i++) {
          const slice = sWords.slice(i, i + tWords.length).join(' ');
          if (levenshtein(slice, t) <= maxDist) return true;
        }
      }
    }
    return false;
  }

  function isSentenceMatch(spoken, target) {
    const sExp = expandContractions(spoken);
    const tExp = expandContractions(target);
    if (!sExp || !tExp) return false;
    if (sExp === tExp || sExp.includes(tExp)) return true;

    const targetWords = tExp.split(' ').filter(Boolean);
    const spokenWords = sExp.split(' ').filter(Boolean);
    if (!targetWords.length || !spokenWords.length) return false;

    const contentWords = targetWords.filter(w => !STOP_WORDS.has(w));
    const checkWords = contentWords.length >= 2 ? contentWords : targetWords;

    let matched = 0;
    for (let i = 0; i < checkWords.length; i++) {
      const cw = checkWords[i];
      const maxDist = cw.length >= 6 ? 2 : 1;
      let hit = false;
      for (let j = 0; j < spokenWords.length; j++) {
        const sw = spokenWords[j];
        if (sw === cw || levenshtein(sw, cw) <= maxDist) {
          hit = true;
          break;
        }
      }
      if (!hit && sExp.includes(cw) && cw.length >= 3) {
        hit = true;
      }
      if (hit) matched++;
    }

    return matched / checkWords.length >= 0.6;
  }

  function matchTranscript(alternatives, target, diff) {
    for (let i = 0; i < alternatives.length; i++) {
      const text = alternatives[i];
      if (!text) continue;
      if (diff === 'hard') {
        if (isSentenceMatch(text, target)) return true;
      } else {
        if (isWordMatch(text, target)) return true;
      }
    }
    return false;
  }

  function start(lesson, diff, containerEl) {
    if (!containerEl || !lesson) return;
    if (typeof activeCleanup === 'function') {
      try { activeCleanup(); } catch (_) {}
      activeCleanup = null;
    }
    injectStyles();

    const H = host();
    const activeDiff = (diff === 'advanced' || diff === 'hard') ? diff : 'basic';
    const diffLabels = H.DIFF_LABELS || DIFF_LABELS;
    const SR = global.SpeechRecognition || global.webkitSpeechRecognition || null;

    const rawItems = Array.isArray(lesson.items) ? lesson.items.slice() : [];
    const prepared = shuffle(rawItems).map(item => {
      const cleaned = typeof H.cleanTextbookSentence === 'function'
        ? H.cleanTextbookSentence(item)
        : {
            en: String(item.sentence || '').replace('{{ans}}', item.answerInSentence || item.word || '').trim(),
            zh: String(item.sentenceZh || '')
          };
      const sentenceEn = (cleaned && cleaned.en) ? cleaned.en : item.word;
      const sentenceZh = (cleaned && cleaned.zh) ? cleaned.zh : (item.sentenceZh || item.zh || '');
      return {
        item,
        target: activeDiff === 'hard' ? sentenceEn : item.word,
        sentenceEn,
        sentenceZh
      };
    });

    let pool = prepared;
    if (activeDiff === 'hard') {
      const withSentences = prepared.filter(q => q.item.sentence && q.sentenceEn);
      if (withSentences.length > 0) pool = withSentences;
    }

    const questions = pool.slice(0, Math.min(MAX_QUESTIONS, pool.length));
    const total = questions.length;
    const sessionRootToken = ++activeSessionToken;

    const state = {
      index: 0,
      passedCount: 0,
      startTime: Date.now(),
      isListening: false,
      micBlocked: !SR && !HAS_MEDIA_REC,
      recorderMode: !SR && HAS_MEDIA_REC,
      micPermUnlocked: false,
      recStream: null,
      mediaRecorder: null,
      recChunks: [],
      recAudioUrl: '',
      recVolumePeak: 0,
      recTimer: null,
      volRaf: null,
      audioCtx: null,
      activeRec: null,
      stopTimer: null,
      opToken: 0,
      advancing: false,
      finished: false,
      hintVisible: false,
      passed: false,
      transcript: '',
      isInterim: false,
      feedbackType: '', // '' | 'ok' | 'retry'
      feedbackMsg: ''
    };

    function isStale() {
      return sessionRootToken !== activeSessionToken;
    }

    function clearStopTimer() {
      if (state.stopTimer) {
        clearTimeout(state.stopTimer);
        state.stopTimer = null;
      }
    }

    function abortRecognition() {
      clearStopTimer();
      const rec = state.activeRec;
      state.activeRec = null;
      state.isListening = false;
      if (rec) {
        try {
          rec.onstart = null;
          rec.onresult = null;
          rec.onerror = null;
          rec.onend = null;
          rec.abort();
        } catch (_) {}
      }
    }

    function stopRecorder(silent) {
      if (state.recTimer) {
        clearTimeout(state.recTimer);
        state.recTimer = null;
      }
      if (state.volRaf) {
        cancelAnimationFrame(state.volRaf);
        state.volRaf = null;
      }
      if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
        try {
          if (silent) state.mediaRecorder.onstop = null;
          state.mediaRecorder.stop();
        } catch (_) {}
      }
      state.mediaRecorder = null;
      if (state.recStream) {
        try { state.recStream.getTracks().forEach(t => t.stop()); } catch (_) {}
        state.recStream = null;
      }
      if (state.audioCtx) {
        try { state.audioCtx.close(); } catch (_) {}
        state.audioCtx = null;
      }
    }

    function stopAllMedia() {
      state.opToken++;
      abortRecognition();
      stopRecorder(true);
      if (typeof H.stopAudio === 'function') {
        try { H.stopAudio(); } catch (_) {}
      }
    }
    activeCleanup = stopAllMedia;

    function playToneSafe(ok) {
      if (typeof H.playTone === 'function') {
        try { H.playTone(ok); } catch (_) {}
      }
    }

    function showToastSafe(msg) {
      if (typeof H.showToast === 'function') {
        try { H.showToast(msg); } catch (_) {}
      }
    }

    function playTargetAudio(btnEl) {
      const q = questions[state.index];
      if (!q) return;
      if (state.isListening) {
        abortRecognition();
        render();
      }
      if (typeof H.stopAudio === 'function') {
        try { H.stopAudio(); } catch (_) {}
      }
      if (typeof H.speak === 'function') {
        H.speak(q.target, { rate: activeDiff === 'hard' ? 0.92 : 0.95, btnEl: btnEl || undefined });
      }
    }

    function resetQuestionState() {
      state.hintVisible = false;
      state.passed = false;
      state.transcript = '';
      state.isInterim = false;
      state.feedbackType = '';
      state.feedbackMsg = '';
      state.advancing = false;
      if (state.recAudioUrl) {
        try { URL.revokeObjectURL(state.recAudioUrl); } catch (_) {}
        state.recAudioUrl = '';
      }
      state.recVolumePeak = 0;
    }

    function goNextQuestion() {
      stopAllMedia();
      if (state.index + 1 >= total) {
        renderFinish();
        return;
      }
      state.index++;
      resetQuestionState();
      render();
    }

    function markPassedByVoice() {
      if (state.passed) return;
      state.passed = true;
      state.passedCount++;
      state.feedbackType = 'ok';
      state.feedbackMsg = ENCOURAGEMENTS[Math.floor(Math.random() * ENCOURAGEMENTS.length)];
      playToneSafe(true);
      render();
    }

    function handleSelfCheckPass() {
      if (state.advancing || state.passed) return;
      state.advancing = true;
      stopAllMedia();
      state.passedCount++;
      playToneSafe(true);
      showToastSafe('🌟 自我檢核通過！');
      if (state.index + 1 >= total) {
        renderFinish();
      } else {
        state.index++;
        resetQuestionState();
        render();
      }
    }

    function handleSkip() {
      if (state.advancing) return;
      state.advancing = true;
      goNextQuestion();
    }

    async function toggleRecorderFallback() {
      if (state.passed) return;
      if (state.isListening) {
        state.isListening = false;
        stopRecorder(false);
        return;
      }
      if (typeof H.stopAudio === 'function') {
        try { H.stopAudio(); } catch (_) {}
      }
      const myToken = ++state.opToken;
      state.recChunks = [];
      state.recVolumePeak = 0;
      if (state.recAudioUrl) {
        try { URL.revokeObjectURL(state.recAudioUrl); } catch (_) {}
        state.recAudioUrl = '';
      }

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (_) {
        if (isStale() || state.opToken !== myToken) return;
        state.micBlocked = true;
        state.isListening = false;
        render();
        return;
      }
      if (isStale() || state.opToken !== myToken) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }

      state.recStream = stream;
      state.isListening = true;
      state.feedbackType = '';
      state.feedbackMsg = '';
      render();

      // Live volume meter so Android/iPad students immediately see mic activity
      try {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (AC) {
          const ctx = new AC();
          state.audioCtx = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const dataArr = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!state.isListening || isStale() || state.opToken !== myToken) return;
            analyser.getByteTimeDomainData(dataArr);
            let maxDev = 0;
            for (let i = 0; i < dataArr.length; i++) {
              const d = Math.abs(dataArr[i] - 128);
              if (d > maxDev) maxDev = d;
            }
            const pct = Math.min(100, Math.round((maxDev / 60) * 100));
            if (pct > state.recVolumePeak) state.recVolumePeak = pct;
            const bar = containerEl.querySelector('.spk-vol-meter-fill');
            if (bar) bar.style.width = `${pct}%`;
            state.volRaf = requestAnimationFrame(tick);
          };
          tick();
        }
      } catch (_) {}

      try {
        if (typeof global.MediaRecorder !== 'undefined') {
          const mr = new global.MediaRecorder(stream);
          state.mediaRecorder = mr;
          mr.ondataavailable = e => {
            if (e.data && e.data.size > 0) state.recChunks.push(e.data);
          };
          mr.onstop = () => {
            if (isStale() || state.opToken !== myToken) return;
            state.isListening = false;
            if (state.recChunks.length) {
              const blob = new Blob(state.recChunks, { type: mr.mimeType || 'audio/webm' });
              state.recAudioUrl = URL.createObjectURL(blob);
            }
            if (state.recVolumePeak >= 8 || state.recChunks.length > 0) {
              markPassedByVoice();
            } else {
              state.feedbackType = 'retry';
              state.feedbackMsg = '聲音有點小喔～請靠近麥克風再大聲唸一次，或點下方「自我檢核通過」！';
              render();
            }
          };
          mr.start();
        }
      } catch (_) {}

      // Auto-stop after 3.2 seconds so students never have to fumble stopping on tablets
      state.recTimer = setTimeout(() => {
        if (state.isListening && !isStale() && state.opToken === myToken) {
          state.isListening = false;
          if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
            stopRecorder(false);
          } else {
            stopRecorder(true);
            markPassedByVoice();
          }
        }
      }, 3200);
    }

    async function toggleRecognition() {
      if (state.passed) return;
      if (state.recorderMode) {
        toggleRecorderFallback();
        return;
      }
      if (!SR || state.micBlocked) return;

      if (state.isListening && state.activeRec) {
        const rec = state.activeRec;
        state.isListening = false;
        clearStopTimer();
        try {
          rec.stop();
        } catch (_) {
          abortRecognition();
        }
        const myToken = state.opToken;
        state.stopTimer = setTimeout(() => {
          if (!isStale() && state.opToken === myToken && state.activeRec === rec) {
            abortRecognition();
            render();
          }
        }, 800);
        render();
        return;
      }

      if (typeof H.stopAudio === 'function') {
        try { H.stopAudio(); } catch (_) {}
      }
      abortRecognition();

      const myToken = ++state.opToken;
      const q = questions[state.index];
      if (!q) return;

      // On Android tablets, pre-requesting getUserMedia once ensures OS mic permission is granted
      if (IS_ANDROID && HAS_MEDIA_REC && !state.micPermUnlocked) {
        try {
          const tmp = await navigator.mediaDevices.getUserMedia({ audio: true });
          tmp.getTracks().forEach(t => t.stop());
          state.micPermUnlocked = true;
        } catch (_) {
          if (isStale() || state.opToken !== myToken) return;
          state.micBlocked = true;
          render();
          return;
        }
        if (isStale() || state.opToken !== myToken) return;
      }

      let rec;
      try {
        rec = new SR();
      } catch (_) {
        if (HAS_MEDIA_REC) {
          state.recorderMode = true;
          toggleRecorderFallback();
        } else {
          state.micBlocked = true;
          render();
        }
        return;
      }

      rec.lang = 'en-US';
      rec.interimResults = !IS_ANDROID;
      rec.maxAlternatives = 5;
      rec.continuous = false;

      state.activeRec = rec;
      state.isListening = true;
      state.transcript = '';
      state.isInterim = true;
      state.feedbackType = '';
      state.feedbackMsg = '';

      let gotFinalResult = false;

      rec.onresult = event => {
        if (isStale() || state.opToken !== myToken) return;
        let interimText = '';
        let finalText = '';
        const finalAlternatives = [];

        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const primary = res[0] ? res[0].transcript : '';
          if (res.isFinal) {
            finalText += (finalText ? ' ' : '') + primary;
            for (let a = 0; a < res.length; a++) {
              if (res[a] && res[a].transcript) {
                finalAlternatives.push(res[a].transcript);
              }
            }
          } else {
            interimText += (interimText ? ' ' : '') + primary;
          }
        }

        if (finalText.trim()) {
          gotFinalResult = true;
          const cleanFinal = finalText.trim();
          state.transcript = cleanFinal;
          state.isInterim = false;

          const candidates = finalAlternatives.length ? finalAlternatives : [cleanFinal];
          if (candidates.indexOf(cleanFinal) < 0) candidates.unshift(cleanFinal);

          if (matchTranscript(candidates, q.target, activeDiff)) {
            abortRecognition();
            markPassedByVoice();
            return;
          }
          state.feedbackType = 'retry';
          state.feedbackMsg = `加油！再聽一次示範，勇敢大聲唸一次～（剛才聽到：「${cleanFinal}」）`;
          playToneSafe(false);
          render();
        } else if (interimText.trim()) {
          state.transcript = interimText.trim();
          state.isInterim = true;
          updateTranscriptOnly();
        }
      };

      rec.onerror = event => {
        if (isStale() || state.opToken !== myToken) return;
        clearStopTimer();
        state.isListening = false;
        state.activeRec = null;

        const err = event && event.error ? String(event.error) : '';
        if (err === 'service-not-allowed' || err === 'audio-capture' || err === 'network') {
          // Seamlessly switch Android tablets to MediaRecorder volume+playback mode instead of failing!
          if (HAS_MEDIA_REC) {
            state.recorderMode = true;
            state.isInterim = false;
            showToastSafe('已自動切換為平板錄音跟讀模式！');
            toggleRecorderFallback();
            return;
          }
          state.micBlocked = true;
          state.isInterim = false;
          render();
          return;
        }
        if (err === 'not-allowed') {
          state.micBlocked = true;
          state.isInterim = false;
          render();
          return;
        }
        if (err === 'aborted') {
          render();
          return;
        }
        state.isInterim = false;
        state.feedbackType = 'retry';
        if (err === 'no-speech') {
          state.feedbackMsg = '沒有聽到聲音喔～請靠近麥克風再大聲唸一次，或點下方「自我檢核通過」！';
        } else if (err === 'network') {
          state.feedbackMsg = '語音辨識連線暫時不穩，請再試一次或點下方「自我檢核通過」！';
        } else {
          state.feedbackMsg = '麥克風沒有收到完整語音，請再試一次，或點下方「自我檢核通過」！';
        }
        render();
      };

      rec.onend = () => {
        if (isStale() || state.opToken !== myToken) return;
        clearStopTimer();
        const hadText = Boolean(state.transcript && state.transcript.trim());
        const wasInterimOnly = state.isInterim && hadText && !gotFinalResult;

        state.isListening = false;
        state.activeRec = null;
        state.isInterim = false;

        if (wasInterimOnly && !state.passed) {
          if (matchTranscript([state.transcript], q.target, activeDiff)) {
            markPassedByVoice();
            return;
          }
          state.feedbackType = 'retry';
          state.feedbackMsg = `加油！再聽一次示範，勇敢大聲唸一次～（剛才聽到：「${state.transcript}」）`;
        }
        render();
      };

      render();
      try {
        rec.start();
      } catch (_) {
        abortRecognition();
        state.feedbackType = 'retry';
        state.feedbackMsg = '目前無法啟動麥克風，請再試一次或點下方「自我檢核通過」！';
        render();
      }
    }

    function updateTranscriptOnly() {
      const box = containerEl.querySelector('.speak-transcript');
      if (!box) return;
      if (state.transcript) {
        box.innerHTML = `你唸的是：<span class="spk-transcript-text ${state.isInterim ? 'spk-transcript-interim' : ''}">${esc(state.transcript)}</span>`;
      }
    }

    function renderTopbar(currentIdxDisplay) {
      const diffLabel = diffLabels[activeDiff] || DIFF_LABELS[activeDiff];
      const lessonLabel = lesson.shortTitle || lesson.title || '口說闖關';
      const progressText = state.finished
        ? `完成 ${total} / ${total} 題`
        : `第 ${currentIdxDisplay} / ${total} 題`;

      const diffButtons = ['basic', 'advanced', 'hard'].map(d => `
        <button type="button"
          class="tool-btn${d === activeDiff ? ' active' : ''}"
          data-diff="${d}"
          aria-pressed="${d === activeDiff ? 'true' : 'false'}">
          ${esc(diffLabels[d] || DIFF_LABELS[d])}
        </button>
      `).join('');

      return `
        <header class="stage-topbar">
          <div class="topbar-left">
            <span class="pill pill-primary">${esc(lessonLabel)}</span>
            <span class="pill pill-accent">🎙️ 口說闖關・${esc(diffLabel)}</span>
            <span class="stat-pill">${esc(progressText)}</span>
            <span class="stat-pill score-pill">✅ 已通過 ${state.passedCount} 題</span>
          </div>
          <div class="topbar-right">
            ${diffButtons}
            <button type="button" class="tool-btn btn-danger-soft" data-action="lobby">回闖關大廳</button>
          </div>
        </header>
      `;
    }

    function bindTopbarEvents() {
      containerEl.querySelectorAll('[data-diff]').forEach(btn => {
        btn.addEventListener('click', () => {
          const nextDiff = btn.getAttribute('data-diff');
          if (!nextDiff || nextDiff === activeDiff) return;
          stopAllMedia();
          start(lesson, nextDiff, containerEl);
        });
      });

      containerEl.querySelectorAll('[data-action="lobby"]').forEach(btn => {
        btn.addEventListener('click', () => {
          stopAllMedia();
          if (typeof H.returnToLobby === 'function') {
            H.returnToLobby();
          }
        });
      });
    }

    function render() {
      if (total === 0) {
        containerEl.innerHTML = `
          <div class="stage-shell stage-speaking">
            ${renderTopbar(0)}
            <main class="stage-body">
              <section class="stage-card">
                <div class="speak-prompt-box">
                  <div class="speak-target-text is-sentence">本課目前沒有可用的口說題目。</div>
                </div>
                <div class="stage-actions" style="justify-content:center;">
                  <button type="button" class="btn btn-primary btn-lg" data-action="lobby">🗺️ 回闖關大廳</button>
                </div>
              </section>
            </main>
          </div>
        `;
        bindTopbarEvents();
        return;
      }

      const q = questions[state.index];
      const item = q.item;
      const answeredCount = state.index + (state.passed ? 1 : 0);
      const pct = Math.round((answeredCount / total) * 100);

      let visualHtml = '';
      if (activeDiff === 'basic' && typeof H.getVisualHtml === 'function') {
        try {
          visualHtml = H.getVisualHtml(item.word) || '';
        } catch (_) {
          visualHtml = '';
        }
      }

      let promptHtml = '';
      if (activeDiff === 'basic') {
        promptHtml = `
          <div class="spk-mode-tag">基礎・單字跟讀</div>
          ${visualHtml ? `<div class="spk-visual-wrap">${visualHtml}</div>` : ''}
          <div class="speak-target-text">${esc(item.word)}</div>
          <div class="spk-meaning-row">
            ${item.pos ? `<span class="q-pos">${esc(item.pos)}</span>` : ''}
            <span>${esc(item.zh)}</span>
          </div>
          <div class="spk-audio-row">
            <button type="button" class="btn btn-soft" data-action="speak" style="touch-action:manipulation;">🔊 先聽示範發音</button>
          </div>
        `;
      } else if (activeDiff === 'advanced') {
        promptHtml = `
          <div class="spk-mode-tag">進階・見字讀音（Phonics 直覺唸讀）</div>
          <div class="speak-target-text">${esc(item.word)}</div>
          ${state.hintVisible ? `
            <div class="spk-hint-box spk-meaning-row">
              ${item.pos ? `<span class="q-pos">${esc(item.pos)}</span>` : ''}
              <span>${esc(item.zh)}</span>
            </div>
          ` : ''}
          <div class="spk-audio-row">
            <button type="button" class="btn btn-outline btn-sm" data-action="toggle-hint" style="touch-action:manipulation;">
              ${state.hintVisible ? '🙈 隱藏中文提示' : '💡 看中文提示'}
            </button>
            <button type="button" class="btn btn-soft btn-sm" data-action="speak" style="touch-action:manipulation;">🔊 聽示範發音</button>
          </div>
        `;
      } else {
        promptHtml = `
          <div class="spk-mode-tag">困難・課本短句朗讀</div>
          <div class="speak-target-text is-sentence">${esc(q.sentenceEn)}</div>
          ${q.sentenceZh ? `<div class="spk-sentence-zh">${esc(q.sentenceZh)}</div>` : ''}
          <div class="spk-audio-row">
            <button type="button" class="btn btn-soft" data-action="speak" style="touch-action:manipulation;">🔊 聽整句示範</button>
          </div>
        `;
      }

      const fallbackBannerHtml = state.micBlocked
        ? `<div class="spk-fallback-banner">${esc(FALLBACK_BANNER_TEXT)}</div>`
        : (state.recorderMode
            ? `<div class="spk-fallback-banner">🎙️ 平板錄音跟讀模式：點擊紅色麥克風大聲唸出英文，系統偵測到聲音即自動過關，還能重聽自己的發音！</div>`
            : '');

      const micLabel = state.micBlocked
        ? '🎙️ 請使用下方「自我檢核通過」'
        : state.isListening
          ? (state.recorderMode ? '⏹️ 正在錄音中...（點擊停止）' : '🎙️ 正在聆聽中...（點擊停止）')
          : (state.recorderMode ? '🎙️ 點擊開始錄音跟讀' : '🎙️ 點擊開始唸');

      const volMeterHtml = (state.recorderMode && state.isListening)
        ? `<div class="spk-vol-meter-wrap"><div class="spk-vol-meter-fill"></div></div>`
        : '';

      const replayOwnHtml = state.recAudioUrl
        ? `<div class="spk-replay-row"><button type="button" class="btn btn-outline btn-sm" data-action="replay-own">▶️ 聽聽看自己剛剛唸的</button></div>`
        : '';

      const transcriptHtml = state.transcript
        ? `你唸的是：<span class="spk-transcript-text ${state.isInterim ? 'spk-transcript-interim' : ''}">${esc(state.transcript)}</span>`
        : (state.micBlocked
            ? '請先聽上方示範發音，大聲唸出來後點擊「自我檢核通過」'
            : state.recorderMode
              ? '按下麥克風大聲唸出英文（3 秒自動停止收音並過關）'
              : '按下麥克風後，對著裝置大聲唸出英文～');

      let feedbackHtml = '';
      if (state.feedbackType === 'ok') {
        feedbackHtml = `
          <div class="stage-feedback-box ok" role="status" aria-live="polite">
            <span style="font-size:1.08em;">${esc(state.feedbackMsg)}</span>
            <button type="button" class="btn btn-primary btn-lg" data-action="next" style="touch-action:manipulation;">下一題 →</button>
          </div>
        `;
      } else if (state.feedbackType === 'retry') {
        feedbackHtml = `
          <div class="stage-feedback-box info" role="status" aria-live="polite">
            <span>${esc(state.feedbackMsg)}</span>
          </div>
        `;
      }

      const fallbackButtonsHtml = !state.passed ? `
        <div class="speak-fallback-bar">
          <button type="button" class="btn btn-soft" data-action="self-pass">✅ 我已大聲唸出（自我檢核通過）</button>
          <button type="button" class="btn btn-outline" data-action="skip">⏭️ 跳過此題</button>
        </div>
      ` : '';

      containerEl.innerHTML = `
        <div class="stage-shell stage-speaking">
          ${renderTopbar(state.index + 1)}
          <main class="stage-body">
            <div class="stage-progress stage-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${answeredCount}">
              <div class="stage-progress-fill" style="width:${pct}%"></div>
            </div>
            <section class="stage-card">
              <div class="speak-prompt-box">
                ${promptHtml}
              </div>
              ${fallbackBannerHtml}
              <div class="spk-mic-section">
                ${!state.passed ? `
                  <button
                    type="button"
                    class="mic-btn${state.isListening ? ' recording' : ''}"
                    data-action="mic"
                    ${state.micBlocked ? 'disabled' : ''}
                  >${esc(micLabel)}</button>
                ` : ''}
                ${volMeterHtml}
                ${replayOwnHtml}
                <div class="speak-transcript">${transcriptHtml}</div>
                ${feedbackHtml}
              </div>
              ${fallbackButtonsHtml}
            </section>
          </main>
        </div>
      `;

      bindTopbarEvents();

      const speakBtn = containerEl.querySelector('[data-action="speak"]');
      if (speakBtn) {
        speakBtn.addEventListener('click', () => playTargetAudio(speakBtn));
      }

      const hintBtn = containerEl.querySelector('[data-action="toggle-hint"]');
      if (hintBtn) {
        hintBtn.addEventListener('click', () => {
          state.hintVisible = !state.hintVisible;
          render();
        });
      }

      const micBtn = containerEl.querySelector('[data-action="mic"]');
      if (micBtn) {
        micBtn.addEventListener('click', toggleRecognition);
      }

      const replayOwnBtn = containerEl.querySelector('[data-action="replay-own"]');
      if (replayOwnBtn && state.recAudioUrl) {
        replayOwnBtn.addEventListener('click', () => {
          try {
            const a = new Audio(state.recAudioUrl);
            a.play();
          } catch (_) {}
        });
      }

      const nextBtn = containerEl.querySelector('[data-action="next"]');
      if (nextBtn) {
        nextBtn.addEventListener('click', goNextQuestion);
      }

      const selfPassBtn = containerEl.querySelector('[data-action="self-pass"]');
      if (selfPassBtn) {
        selfPassBtn.addEventListener('click', handleSelfCheckPass);
      }

      const skipBtn = containerEl.querySelector('[data-action="skip"]');
      if (skipBtn) {
        skipBtn.addEventListener('click', handleSkip);
      }
    }

    function renderFinish() {
      state.finished = true;
      stopAllMedia();
      const seconds = Math.max(1, Math.round((Date.now() - state.startTime) / 1000));
      const diffLabel = diffLabels[activeDiff] || DIFF_LABELS[activeDiff];

      let res = {
        stars: typeof H.calcStars === 'function' ? H.calcStars(state.passedCount, total) : 0,
        isNewBest: false,
        pct: total ? Math.round((state.passedCount / total) * 100) : 0
      };

      if (typeof H.saveStageResult === 'function') {
        res = H.saveStageResult({
          lessonId: lesson.id,
          lessonShort: lesson.shortTitle || lesson.title || '',
          lessonTitle: lesson.title || lesson.shortTitle || '',
          stageId: 'speaking',
          stageLabel: '口說闖關',
          diff: activeDiff,
          correct: state.passedCount,
          total,
          seconds
        }) || res;
      }

      const starsText = typeof H.renderStarsText === 'function'
        ? H.renderStarsText(res.stars, 3)
        : '⭐'.repeat(res.stars) + '☆'.repeat(3 - res.stars);

      const cheerMsg = res.stars === 3
        ? '太厲害了！每一題都勇敢大聲開口說英文！'
        : res.stars >= 1
          ? '表現很棒！多聽多唸會越來越流利喔！'
          : '完成口說練習了！再聽一次示範挑戰更高星數吧！';

      containerEl.innerHTML = `
        <div class="stage-shell stage-speaking">
          ${renderTopbar(total)}
          <main class="stage-body">
            <section class="stage-card">
              <div class="stage-finish">
                <div class="stage-finish-stars" aria-label="獲得 ${res.stars} 顆星">${esc(starsText)}</div>
                ${res.isNewBest ? `<span class="pill pill-accent">🏆 突破最高紀錄！</span>` : ''}
                <h2 style="margin:0;color:var(--primary);">🎙️ 口說闖關完成！</h2>
                <p class="muted-note" style="margin:0;font-size:1.02em;">${esc(cheerMsg)}</p>
                <div class="finish-summary">
                  <div class="finish-stat">
                    <div class="val">${state.passedCount} / ${total}</div>
                    <div class="lbl">通過題數</div>
                  </div>
                  <div class="finish-stat">
                    <div class="val">${res.pct}%</div>
                    <div class="lbl">達成率</div>
                  </div>
                  <div class="finish-stat">
                    <div class="val">${esc(diffLabel)}</div>
                    <div class="lbl">挑戰難度</div>
                  </div>
                  <div class="finish-stat">
                    <div class="val">${seconds} 秒</div>
                    <div class="lbl">花費時間</div>
                  </div>
                </div>
                <div class="stage-actions" style="justify-content:center;width:100%;">
                  <button type="button" class="btn btn-primary btn-lg" data-action="retry" style="touch-action:manipulation;">🔄 再挑戰一次</button>
                  <button type="button" class="btn btn-outline btn-lg" data-action="lobby" style="touch-action:manipulation;">🗺️ 回闖關大廳</button>
                </div>
              </div>
            </section>
          </main>
        </div>
      `;

      bindTopbarEvents();

      const retryBtn = containerEl.querySelector('[data-action="retry"]');
      if (retryBtn) {
        retryBtn.addEventListener('click', () => {
          stopAllMedia();
          start(lesson, activeDiff, containerEl);
        });
      }
    }

    render();
  }

  global.SpeakingStage = { start };
})(window);
