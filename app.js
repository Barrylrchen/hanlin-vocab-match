(() => {
  'use strict';

  /* ==================== STORAGE KEYS ==================== */
  const KEYS = {
    STUDENT: 'hanlin_vm_student_v1',
    RECORDS: 'hanlin_vm_records_v1',
    PREFS: 'hanlin_vm_prefs_v2',
    CUSTOM_LESSONS: 'hanlin_vm_custom_lessons_v1',
    BASE_URL: 'hanlin_vm_base_url_v1',
    LAST_ORDER: 'hanlin_vm_last_order_v1'
  };

  /* ==================== APP STATE ==================== */
  const state = {
    student: null, // { cls, seat, name }
    records: [],
    customLessons: [],
    prefs: {
      lessonId: 'u1',
      mode: 'match',         // 'match' | 'fill'
      ttsEngine: 'online',   // 'online' | 'local'
      rate: 1,               // 1 | 0.75
      accent: 'en-US',       // 'en-US' | 'en-GB'
      sentAudio: 'full',     // 'full' | 'blank'
      autoSpeak: true,
      showVisual: true,
      theme: 'vivid',        // 'vivid' | 'warm' | 'spread' | 'card'
      layout: 'auto',        // 'auto' | 'lr' | 'tb'
      fontSize: 17
    },
    qr: {
      type: 'assigned',      // 'assigned' | 'custom' | 'home'
      selectedIds: new Set(),
      currentUrl: '',
      summaryText: ''
    },
    assignedTask: null,      // { lessonId, from, to, count, mode, ids }
    quiz: null,              // active quiz session object
    lastFinishedRecord: null
  };

  /* ==================== DOM HELPERS ==================== */
  const $ = id => document.getElementById(id);
  const escHtml = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function getModeLabel(mode) {
    if (mode === 'fill') return '例句單字填空（進階）';
    if (mode === 'type') return '打字練習（困難）';
    return '單字配對（基礎）';
  }

  function normalizeTypedAnswer(str) {
    return String(str || '')
      .trim()
      .toLowerCase()
      .replace(/[’‘]/g, "'")
      .replace(/\s+/g, ' ');
  }

  function isTypedAnswerCorrect(typedRaw, targetWord) {
    const typed = normalizeTypedAnswer(typedRaw);
    if (!typed) return false;
    const rawTarget = normalizeTypedAnswer(targetWord);
    if (typed === rawTarget) return true;
    // Strip trailing ellipsis / punctuation variants for student-friendly grading
    const stripPunct = s => s.replace(/[.!?…]+$/g, '').trim();
    if (stripPunct(typed) === stripPunct(rawTarget)) return true;
    // Handle optional (s) like "year(s) old" -> accept "year old" or "years old"
    if (rawTarget.includes('(s)')) {
      const singular = stripPunct(rawTarget.replace('(s)', ''));
      const plural = stripPunct(rawTarget.replace('(s)', 's'));
      const tClean = stripPunct(typed);
      if (tClean === singular || tClean === plural) return true;
    }
    return false;
  }

  /* ==================== LESSON REGISTRY ==================== */
  function getAllLessons() {
    const builtins = window.BUILTIN_LESSONS || [];
    const combined = (window.COMBINED_LESSONS || []).map(c => {
      const merged = [];
      let seq = 1;
      for (const sid of c.sourceIds) {
        const src = builtins.find(b => b.id === sid);
        if (!src) continue;
        for (const item of src.items) {
          merged.push(Object.assign({}, item, { id: seq++, originUnit: src.shortTitle }));
        }
      }
      return { id: c.id, title: c.title, shortTitle: c.shortTitle, items: merged, isCombined: true };
    });
    return [...builtins, ...combined, ...state.customLessons];
  }

  function getLessonById(id) {
    const all = getAllLessons();
    return all.find(l => l.id === id) || all[0];
  }

  function getFullSentence(item) {
    const ans = item.answerInSentence || item.word;
    return (item.sentence || '').replace('{{ans}}', ans);
  }

  function getSpeakableSentence(item, blankMode) {
    const raw = item.sentence || '';
    if (!blankMode) return getFullSentence(item);
    // Replace blank with brief pause cue
    return raw.replace('{{ans}}', ' ... ');
  }

  /* ==================== WEB SPEECH TTS & AUDIO FEEDBACK ==================== */
  let cachedVoices = [];
  function loadVoices() {
    if (!('speechSynthesis' in window)) return;
    cachedVoices = window.speechSynthesis.getVoices() || [];
  }
  if ('speechSynthesis' in window) {
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  let karaokeTimers = [];
  let karaokeSessionId = 0;
  let currentAudio = null;

  function clearKaraokeState() {
    karaokeTimers.forEach(id => clearTimeout(id));
    karaokeTimers = [];
    document.querySelectorAll('.karaoke-active, .karaoke-spoken').forEach(el => {
      el.classList.remove('karaoke-active', 'karaoke-spoken');
    });
  }

  function stopAllAudio() {
    karaokeSessionId++;
    clearKaraokeState();
    if (currentAudio) {
      try {
        currentAudio.pause();
        currentAudio.onended = null;
        currentAudio.onerror = null;
        currentAudio.ontimeupdate = null;
        currentAudio.src = '';
      } catch (_) {}
      currentAudio = null;
    }
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    document.querySelectorAll('.speaking').forEach(el => el.classList.remove('speaking'));
  }

  function pickVoice(lang) {
    if (!cachedVoices.length) loadVoices();
    const targetLang = (lang || 'en-US').toLowerCase();
    return (
      cachedVoices.find(v => v.lang.toLowerCase() === targetLang && /natural|google|samantha|daniel|zira|david/i.test(v.name)) ||
      cachedVoices.find(v => v.lang.toLowerCase() === targetLang) ||
      cachedVoices.find(v => v.lang.toLowerCase().startsWith('en'))
    );
  }

  function buildOnlineTtsUrls(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    const q = encodeURIComponent(clean);
    const isUK = state.prefs.accent === 'en-GB';
    const youdaoType = isUK ? 1 : 2;
    const gLang = isUK ? 'en-GB' : 'en-US';
    return [
      `https://dict.youdao.com/dictvoice?audio=${q}&type=${youdaoType}`,
      `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${gLang}&q=${q}`
    ];
  }

  function playOnlineAudio(text, mySession, opts) {
    const urls = buildOnlineTtsUrls(text);
    const tryIdx = idx => {
      if (mySession !== karaokeSessionId) return;
      if (idx >= urls.length) {
        if (opts && opts.onFallback) opts.onFallback();
        return;
      }
      const audio = new Audio();
      audio.preload = 'auto';
      audio.src = urls[idx];
      audio.playbackRate = Number(state.prefs.rate) || 1;
      currentAudio = audio;

      let settled = false;
      const failAndNext = () => {
        if (settled || mySession !== karaokeSessionId) return;
        settled = true;
        tryIdx(idx + 1);
      };

      audio.onplay = () => {
        if (mySession !== karaokeSessionId) return;
        if (opts && opts.onStart) opts.onStart(audio);
      };
      audio.ontimeupdate = () => {
        if (mySession !== karaokeSessionId) return;
        if (opts && opts.onTimeUpdate) opts.onTimeUpdate(audio);
      };
      audio.onended = () => {
        if (settled || mySession !== karaokeSessionId) return;
        settled = true;
        if (opts && opts.onEnd) opts.onEnd();
      };
      audio.onerror = failAndNext;

      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(failAndNext);
      }
    };
    tryIdx(0);
  }

  function speakWebSpeech(text, mySession, btnEl, onEndCb) {
    if (!('speechSynthesis' in window)) {
      if (onEndCb) onEndCb();
      return;
    }
    setTimeout(() => {
      if (mySession !== karaokeSessionId) return;
      try {
        window.speechSynthesis.resume();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = state.prefs.accent || 'en-US';
        utter.rate = Number(state.prefs.rate) || 1;
        const voice = pickVoice(utter.lang);
        if (voice) utter.voice = voice;
        if (btnEl) btnEl.classList.add('speaking');
        const done = () => {
          if (mySession !== karaokeSessionId) return;
          if (btnEl) btnEl.classList.remove('speaking');
          if (onEndCb) onEndCb();
        };
        utter.onend = done;
        utter.onerror = done;
        window.speechSynthesis.speak(utter);
      } catch (_) {
        if (onEndCb) onEndCb();
      }
    }, 40);
  }

  function speakText(text, btnEl, rateOverride) {
    if (!text) return;
    stopAllAudio();
    const mySession = karaokeSessionId;
    if (btnEl) btnEl.classList.add('speaking');
    const savedRate = state.prefs.rate;
    if (typeof rateOverride === 'number' && rateOverride > 0) {
      state.prefs.rate = rateOverride;
    }

    const finish = () => {
      state.prefs.rate = savedRate;
      if (mySession !== karaokeSessionId) return;
      if (btnEl) btnEl.classList.remove('speaking');
    };

    if (state.prefs.ttsEngine === 'online') {
      playOnlineAudio(text, mySession, {
        onEnd: finish,
        onFallback: () => speakWebSpeech(text, mySession, btnEl, finish)
      });
    } else {
      speakWebSpeech(text, mySession, btnEl, finish);
    }
  }

  // Karaoke-style sentence reading: underlines each word in sync with real audio or Web Speech
  function speakSentenceKaraoke(enDiv, item, useBlankPause, btnEl) {
    stopAllAudio();
    const mySession = karaokeSessionId;

    const ansWord = item.answerInSentence || item.word;
    const slotSpeakText = useBlankPause ? ' ... ' : ansWord;
    const tokens = []; // { el, start, end, wordText, weight }
    let spoken = '';

    enDiv.childNodes.forEach(node => {
      if (node.nodeType === Node.ELEMENT_NODE && node.classList.contains('karaoke-word')) {
        const w = node.textContent;
        const start = spoken.length;
        spoken += w;
        tokens.push({ el: node, start, end: spoken.length, wordText: w, weight: Math.max(2, w.length) + 1.5 });
      } else if (node.nodeType === Node.ELEMENT_NODE && node.classList.contains('drop-slot')) {
        const start = spoken.length;
        spoken += slotSpeakText;
        tokens.push({ el: node, start, end: spoken.length, wordText: slotSpeakText, weight: Math.max(3, slotSpeakText.trim().length) + 2 });
      } else {
        spoken += node.textContent || '';
      }
    });

    const cleanSpoken = spoken.replace(/\s+/g, ' ').trim();
    if (!cleanSpoken) return;

    // Precompute cumulative progress ratios for real-audio timeupdate sync
    const totalWeight = tokens.reduce((s, t) => s + t.weight, 0) || 1;
    let acc = 0;
    tokens.forEach(t => {
      t.ratioStart = acc / totalWeight;
      acc += t.weight;
      t.ratioEnd = acc / totalWeight;
    });

    const highlightTokenIdx = idx => {
      if (mySession !== karaokeSessionId) return;
      tokens.forEach((t, i) => {
        t.el.classList.toggle('karaoke-active', i === idx);
        t.el.classList.toggle('karaoke-spoken', i < idx);
      });
    };

    const cleanup = () => {
      if (mySession !== karaokeSessionId) return;
      if (btnEl) btnEl.classList.remove('speaking');
      clearKaraokeState();
    };

    const runWebSpeechKaraoke = () => {
      if (!('speechSynthesis' in window)) {
        cleanup();
        return;
      }
      setTimeout(() => {
        if (mySession !== karaokeSessionId) return;
        try {
          window.speechSynthesis.resume();
          const utter = new SpeechSynthesisUtterance(spoken);
          utter.lang = state.prefs.accent || 'en-US';
          utter.rate = Number(state.prefs.rate) || 1;
          const voice = pickVoice(utter.lang);
          if (voice) utter.voice = voice;

          let gotNativeBoundary = false;
          const scheduleFallback = () => {
            const rate = utter.rate || 1;
            let elapsed = 0;
            tokens.forEach((t, idx) => {
              const tid = setTimeout(() => {
                if (gotNativeBoundary || mySession !== karaokeSessionId) return;
                highlightTokenIdx(idx);
              }, elapsed);
              karaokeTimers.push(tid);
              elapsed += Math.round((190 + Math.max(2, t.wordText.trim().length) * 36) / rate);
            });
          };

          utter.onstart = () => {
            if (mySession !== karaokeSessionId) return;
            if (btnEl) btnEl.classList.add('speaking');
            if (tokens.length) highlightTokenIdx(0);
            if (!gotNativeBoundary) scheduleFallback();
          };
          utter.onboundary = e => {
            if (mySession !== karaokeSessionId || typeof e.charIndex !== 'number') return;
            gotNativeBoundary = true;
            karaokeTimers.forEach(id => clearTimeout(id));
            karaokeTimers = [];
            const ci = e.charIndex;
            let matchIdx = -1;
            for (let i = 0; i < tokens.length; i++) {
              if (ci >= tokens[i].start && ci < tokens[i].end) { matchIdx = i; break; }
              if (tokens[i].start <= ci) matchIdx = i;
            }
            if (matchIdx >= 0) highlightTokenIdx(matchIdx);
          };
          utter.onend = cleanup;
          utter.onerror = cleanup;
          window.speechSynthesis.speak(utter);
        } catch (_) {
          cleanup();
        }
      }, 40);
    };

    if (btnEl) btnEl.classList.add('speaking');

    if (state.prefs.ttsEngine === 'online') {
      playOnlineAudio(cleanSpoken, mySession, {
        onStart: () => {
          if (tokens.length) highlightTokenIdx(0);
        },
        onTimeUpdate: audio => {
          if (!audio.duration || isNaN(audio.duration) || audio.duration <= 0) return;
          // Slight lead compensation so underline hits right as each word begins
          const progress = Math.min(0.999, (audio.currentTime + 0.08) / audio.duration);
          const idx = tokens.findIndex(t => progress >= t.ratioStart && progress < t.ratioEnd);
          if (idx >= 0) highlightTokenIdx(idx);
        },
        onEnd: cleanup,
        onFallback: runWebSpeechKaraoke
      });
    } else {
      runWebSpeechKaraoke();
    }
  }

  // Subtle Web Audio chime for check feedback
  function playTone(ok) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      const now = ctx.currentTime;
      if (ok) {
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.09);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.28);
      } else {
        osc.frequency.setValueAtTime(280, now);
        gain.gain.setValueAtTime(0.06, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
        osc.start(now);
        osc.stop(now + 0.18);
      }
    } catch (_) {}
  }

  /* ==================== PERSISTENCE ==================== */
  function loadStorage() {
    try {
      const s = localStorage.getItem(KEYS.STUDENT);
      if (s) state.student = JSON.parse(s);
    } catch (_) {}
    try {
      const r = localStorage.getItem(KEYS.RECORDS);
      if (r) state.records = JSON.parse(r) || [];
    } catch (_) {}
    try {
      const p = localStorage.getItem(KEYS.PREFS);
      if (p) Object.assign(state.prefs, JSON.parse(p));
    } catch (_) {}
    try {
      const c = localStorage.getItem(KEYS.CUSTOM_LESSONS);
      if (c) state.customLessons = JSON.parse(c) || [];
    } catch (_) {}
  }

  function savePrefs() {
    localStorage.setItem(KEYS.PREFS, JSON.stringify(state.prefs));
  }
  function saveStudent() {
    if (state.student) localStorage.setItem(KEYS.STUDENT, JSON.stringify(state.student));
    else localStorage.removeItem(KEYS.STUDENT);
  }
  function saveRecords() {
    localStorage.setItem(KEYS.RECORDS, JSON.stringify(state.records));
  }
  function saveCustomLessons() {
    localStorage.setItem(KEYS.CUSTOM_LESSONS, JSON.stringify(state.customLessons));
  }

  /* ==================== THEME & FONT ==================== */
  const THEME_LABELS = { vivid: '🎨 活潑', warm: '暖紙', spread: '書頁', card: '紙卡' };
  const THEME_ORDER = ['vivid', 'warm', 'spread', 'card'];

  function applyThemeAndFont() {
    document.documentElement.setAttribute('data-theme', state.prefs.theme);
    document.documentElement.style.setProperty('--font-size-base', `${state.prefs.fontSize}px`);
    $('font-size-label').textContent = `${state.prefs.fontSize}px`;
    $('btn-quiz-theme').textContent = THEME_LABELS[state.prefs.theme] || '暖紙';

    // Sync segmented buttons
    setActiveSeg('theme-group', 'theme', state.prefs.theme);
    setActiveSeg('mode-group', 'mode', state.prefs.mode);
    setActiveSeg('layout-group', 'layout', state.prefs.layout);
    setActiveSeg('tts-engine-group', 'engine', state.prefs.ttsEngine);
    setActiveSeg('rate-group', 'rate', String(state.prefs.rate));
    setActiveSeg('accent-group', 'accent', state.prefs.accent);
    setActiveSeg('sent-audio-group', 'sentaudio', state.prefs.sentAudio);
    $('chk-auto-speak').checked = !!state.prefs.autoSpeak;
    $('chk-show-visual').checked = state.prefs.showVisual !== false;
    $('btn-quiz-rate').textContent = `🔊 ${Number(state.prefs.rate).toFixed(state.prefs.rate === 1 ? 1 : 2)}x`;
  }

  function setActiveSeg(groupId, dataAttr, val) {
    const group = $(groupId);
    if (!group) return;
    group.querySelectorAll('.seg-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset[dataAttr] === String(val));
    });
  }

  /* ==================== SETUP VIEW RENDERING ==================== */
  function renderStudentBar() {
    if (state.student && state.student.name) {
      $('student-logged-out').classList.add('hidden');
      $('student-logged-in').classList.remove('hidden');
      const clsStr = state.student.cls ? `${state.student.cls}班 ` : '';
      const seatStr = state.student.seat ? `${state.student.seat}號 ` : '';
      $('student-display').textContent = `${clsStr}${seatStr}${state.student.name}`;
    } else {
      $('student-logged-out').classList.remove('hidden');
      $('student-logged-in').classList.add('hidden');
    }
    renderHistory();
    renderAdventureLobby();
  }

  /* ==================== ADVENTURE LOBBY (WORLD MAP + 4 STAGES) ==================== */
  const STAGE_DEFS = [
    {
      id: 'vocab',
      icon: '📖',
      title: '第 1 關・單字測驗（讀寫）',
      desc: '基礎配對／進階例句填空＋卡拉OK朗誦／困難鍵盤打字',
      subLabels: { basic: '配對', advanced: '填空', hard: '打字' }
    },
    {
      id: 'listening',
      icon: '🎧',
      title: '第 2 關・聽力挑戰（聽）',
      desc: '基礎聽單字／進階聽課本短句選中文／困難純英辨識',
      subLabels: { basic: '單字', advanced: '短句', hard: '純英' }
    },
    {
      id: 'speaking',
      icon: '🎙️',
      title: '第 3 關・口說闖關（說）',
      desc: '基礎跟讀／進階見字讀音／困難短句朗讀（附自我檢核）',
      subLabels: { basic: '跟讀', advanced: '讀音', hard: '短句' }
    },
    {
      id: 'sentence',
      icon: '✍️',
      title: '第 4 關・造句積木（寫）',
      desc: '基礎簡短句／進階課本例句／困難無翻譯＋干擾詞',
      subLabels: { basic: '短句', advanced: '標準', hard: '干擾' }
    }
  ];

  function ensureStudentGuest() {
    if (!state.student) {
      const name = $('input-name').value.trim();
      state.student = name
        ? { cls: $('input-class').value.trim(), seat: $('input-seat').value.trim(), name }
        : { cls: '', seat: '', name: '訪客同學' };
      saveStudent();
      renderStudentBar();
    }
  }

  function launchStage(stageId, diff) {
    ensureStudentGuest();
    const lesson = getLessonById(state.prefs.lessonId);
    if (stageId === 'vocab') {
      state.prefs.mode = diff === 'hard' ? 'type' : diff === 'advanced' ? 'fill' : 'match';
      savePrefs();
      applyThemeAndFont();
      startQuiz();
      return;
    }

    stopAllAudio();
    $('setup-view').classList.add('hidden');
    $('quiz-view').classList.add('hidden');
    $('stage-listening-view').classList.add('hidden');
    $('stage-speaking-view').classList.add('hidden');
    $('stage-sentence-view').classList.add('hidden');

    if (stageId === 'listening' && window.ListeningStage) {
      const el = $('stage-listening-view');
      el.classList.remove('hidden');
      window.ListeningStage.start(lesson, diff || 'basic', el);
    } else if (stageId === 'speaking' && window.SpeakingStage) {
      const el = $('stage-speaking-view');
      el.classList.remove('hidden');
      window.SpeakingStage.start(lesson, diff || 'basic', el);
    } else if (stageId === 'sentence' && window.SentenceStage) {
      const el = $('stage-sentence-view');
      el.classList.remove('hidden');
      window.SentenceStage.start(lesson, diff || 'basic', el);
    } else {
      showToast('關卡模組載入中，請稍候重試！');
      $('setup-view').classList.remove('hidden');
    }
  }

  let selectedChestStageId = null;
  let lobbyScreen = 'world'; // 'world' (大海藏寶圖) | 'island' (沙灘4寶箱)
  let isSailingAnim = false;

  function buildSkullFlagSvg(size) {
    const s = size || 40;
    return `<svg viewBox="0 0 48 48" width="${s}" height="${s}" aria-hidden="true">
      <!-- Wooden pole -->
      <rect x="7" y="5" width="3.5" height="39" rx="1.5" fill="#78350f" stroke="#451a03" stroke-width="1"/>
      <circle cx="8.75" cy="5" r="3" fill="#facc15" stroke="#78350f" stroke-width="1"/>
      <!-- Waving black pirate flag -->
      <path d="M10.5 8 Q24 5 39 10 Q36 18 39 26 Q24 22 10.5 26 Z" fill="#111827" stroke="#facc15" stroke-width="1.5"/>
      <!-- Crossbones -->
      <line x1="18" y1="21" x2="31" y2="13" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
      <line x1="18" y1="13" x2="31" y2="21" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
      <!-- Skull -->
      <circle cx="24.5" cy="15.5" r="4.5" fill="#ffffff"/>
      <rect x="22" y="18.5" width="5" height="2.8" rx="1" fill="#ffffff"/>
      <circle cx="23" cy="15.2" r="1.1" fill="#111827"/>
      <circle cx="26" cy="15.2" r="1.1" fill="#111827"/>
    </svg>`;
  }

  function buildChestSvg(isOpenVisual) {
    return `<svg viewBox="0 0 80 76" width="78" height="72" aria-hidden="true">
      <!-- Golden glow + coins + gem (revealed when lid opens!) -->
      <g class="chest-treasure-glow">
        <circle cx="40" cy="30" r="24" fill="#fde047" opacity="0.5"/>
        <circle cx="28" cy="35" r="6" fill="#facc15" stroke="#ca8a04" stroke-width="1.5"/>
        <circle cx="40" cy="32" r="7" fill="#fde047" stroke="#ca8a04" stroke-width="1.5"/>
        <circle cx="52" cy="35" r="6" fill="#facc15" stroke="#ca8a04" stroke-width="1.5"/>
        <polygon points="40,18 45,25 40,30 35,25" fill="#38bdf8" stroke="#0284c7" stroke-width="1.5"/>
        <text x="11" y="18" font-size="11">✨</text>
        <text x="58" y="18" font-size="11">✨</text>
      </g>
      <!-- Animated Chest Lid -->
      <g class="chest-lid-group">
        <path d="M12 36 C12 18, 68 18, 68 36 Z" fill="#92400e" stroke="#451a03" stroke-width="2.5"/>
        <rect x="24" y="21" width="7" height="15" fill="#d97706"/>
        <rect x="49" y="21" width="7" height="15" fill="#d97706"/>
        <rect x="12" y="33" width="56" height="5" fill="#f59e0b" stroke="#451a03" stroke-width="1.8"/>
      </g>
      <!-- Chest Base -->
      <rect x="12" y="36" width="56" height="30" rx="5" fill="#b45309" stroke="#451a03" stroke-width="2.5"/>
      <rect x="12" y="36" width="56" height="7" fill="#f59e0b" stroke="#451a03" stroke-width="2"/>
      <!-- Golden Lock -->
      <rect x="33" y="34" width="14" height="16" rx="3" fill="#fde047" stroke="#78350f" stroke-width="2"/>
      ${isOpenVisual ? '' : '<circle cx="40" cy="41" r="2.3" fill="#78350f"/><rect x="39" y="42" width="2" height="4.5" fill="#78350f"/>'}
    </svg>`;
  }

  function positionPirateShipAtLesson(lessonId, animate) {
    const ship = $('pirate-ship');
    const stage = $('ocean-stage');
    if (!ship || !stage) return;
    const node = stage.querySelector(`.world-island-node[data-lesson="${lessonId}"]`) || stage.querySelector('.world-island-node');
    if (!node) return;
    const targetLeft = Math.max(4, node.offsetLeft + node.offsetWidth / 2 - 29);
    const targetTop = Math.max(0, node.offsetTop - 16);
    const curLeft = parseFloat(ship.style.left) || 0;
    ship.classList.toggle('face-left', targetLeft < curLeft);
    if (!animate) {
      const prevTrans = ship.style.transition;
      ship.style.transition = 'none';
      ship.style.left = `${targetLeft}px`;
      ship.style.top = `${targetTop}px`;
      void ship.offsetWidth;
      ship.style.transition = prevTrans;
    } else {
      ship.classList.add('sailing');
      ship.style.left = `${targetLeft}px`;
      ship.style.top = `${targetTop}px`;
    }
  }

  function enterIslandWithPortal(lesson) {
    if (isSailingAnim) return;
    isSailingAnim = true;
    playTone(true);

    // Phase 1: Pirate ship sails across the ocean to the clicked island (~820ms)
    positionPirateShipAtLesson(lesson.id, true);

    setTimeout(() => {
      const ship = $('pirate-ship');
      if (ship) ship.classList.remove('sailing');

      // Phase 2: Camera zooms/flies from afar onto the island's sandy beach (~720ms)
      const portal = $('map-portal-overlay');
      const lbl = $('portal-label');
      if (lbl) lbl.textContent = `⛵ 抵達 ${lesson.shortTitle}，飛向寶藏沙灘...`;
      if (portal) portal.classList.remove('hidden');

      setTimeout(() => {
        lobbyScreen = 'island';
        selectedChestStageId = null;
        $('select-lesson').value = lesson.id;
        onLessonChanged(true);
        if (portal) portal.classList.add('hidden');
        isSailingAnim = false;
        const islandEl = $('map-island-screen');
        if (islandEl) {
          islandEl.classList.remove('entering');
          void islandEl.offsetWidth;
          islandEl.classList.add('entering');
        }
      }, 720);
    }, 840);
  }

  function renderChestLaunchBar(curLesson) {
    const bar = $('chest-launch-bar');
    if (!bar) return;
    if (!selectedChestStageId) {
      bar.classList.add('hidden');
      return;
    }
    const st = STAGE_DEFS.find(s => s.id === selectedChestStageId) || STAGE_DEFS[0];
    const prog = window.StageHost.getStageProgress(curLesson.id, st.id);
    const isOpened = prog.bestStars > 0;
    bar.classList.remove('hidden');
    bar.innerHTML = `
      <div class="chest-launch-info">
        <strong>${st.icon} ${escHtml(st.title)} ${isOpened ? '（已開啟 ' + window.StageHost.renderStarsText(prog.bestStars, 3) + '）' : '（寶箱已打開，選擇難度出發！）'}</strong>
        <p>${escHtml(st.desc)}</p>
      </div>
      <div class="chest-launch-btns">
        <button type="button" class="stage-go-btn basic" data-stage="${st.id}" data-diff="basic">🟢 基礎・${st.subLabels.basic}</button>
        <button type="button" class="stage-go-btn advanced" data-stage="${st.id}" data-diff="advanced">🟠 進階・${st.subLabels.advanced}</button>
        <button type="button" class="stage-go-btn hard" data-stage="${st.id}" data-diff="hard">🔴 困難・${st.subLabels.hard}</button>
      </div>
    `;
    bar.querySelectorAll('.stage-go-btn').forEach(b => {
      b.addEventListener('click', () => launchStage(b.dataset.stage, b.dataset.diff));
    });
  }

  function renderAdventureLobby() {
    if (!window.StageHost) return;
    const all = getAllLessons();
    const coreIds = (window.BUILTIN_LESSONS || []).map(l => l.id);
    const grandStars = window.StageHost.getGrandTotalStars(coreIds);
    const grandMax = coreIds.length * 12;
    const badge = $('grand-stars-badge');
    if (badge) badge.textContent = `⭐ ${grandStars} / ${grandMax} 顆星`;

    const worldEl = $('map-world-screen');
    const islandEl = $('map-island-screen');
    if (worldEl && islandEl) {
      worldEl.classList.toggle('hidden', lobbyScreen !== 'world');
      islandEl.classList.toggle('hidden', lobbyScreen !== 'island');
    }

    // 1. Level 1: Ocean Treasure Map Islands + Skull Pirate Flag on captured islands
    const mapGrid = $('lesson-map-grid');
    if (mapGrid) {
      mapGrid.innerHTML = '';
      all.forEach(lesson => {
        const stars = window.StageHost.getLessonTotalStars(lesson.id);
        let opened = 0;
        STAGE_DEFS.forEach(st => {
          if (window.StageHost.getStageProgress(lesson.id, st.id).bestStars > 0) opened++;
        });
        const allCleared = opened === 4;
        const subTitle = lesson.title.includes('｜') ? lesson.title.split('｜')[1] : `${lesson.items.length}題`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.lesson = lesson.id;
        btn.className = 'world-island-node' + (allCleared ? ' all-cleared' : '');
        btn.innerHTML = `
          ${allCleared ? `<div class="skull-flag-badge" title="已插上海盜旗佔領！">${buildSkullFlagSvg(44)}</div>` : ''}
          <div class="island-icon">🏝️</div>
          <div class="island-title">${escHtml(lesson.shortTitle)}</div>
          <div class="island-sub">${escHtml(subTitle)}</div>
          <div class="island-meta-row">
            <span class="island-tab-stars">⭐ ${stars}/12</span>
            <span class="island-chests-tag">${allCleared ? '🏴‍☠️ 已佔領' : `🧰 ${opened}/4`}</span>
          </div>
        `;
        btn.addEventListener('click', () => enterIslandWithPortal(lesson));
        mapGrid.appendChild(btn);
      });
      if (lobbyScreen === 'world') {
        requestAnimationFrame(() => positionPirateShipAtLesson(state.prefs.lessonId, false));
      }
    }

    // 2. Level 2: Sandy Beach with 4 Animated Treasure Chests + Captured Skull Flag
    const curLesson = getLessonById(state.prefs.lessonId);
    const curTotal = window.StageHost.getLessonTotalStars(curLesson.id);
    let openedCount = 0;
    STAGE_DEFS.forEach(st => {
      if (window.StageHost.getStageProgress(curLesson.id, st.id).bestStars > 0) openedCount++;
    });

    const titleEl = $('current-lesson-stage-title');
    if (titleEl) titleEl.textContent = `🏝️ ${curLesson.title}`;
    const pillEl = $('current-lesson-stars-pill');
    if (pillEl) pillEl.textContent = `⭐ ${curTotal} / 12 顆星`;
    const chestPill = $('current-lesson-chests-pill');
    if (chestPill) {
      chestPill.textContent = openedCount === 4 ? '🏴‍☠️ 本島已佔領！' : `🧰 已開啟 ${openedCount} / 4 箱`;
    }
    const beachFlag = $('beach-captured-flag');
    if (beachFlag) {
      if (openedCount === 4) {
        beachFlag.classList.remove('hidden');
        beachFlag.innerHTML = `${buildSkullFlagSvg(34)} <span>已插上海盜旗・佔領 ${escHtml(curLesson.shortTitle)}！</span>`;
      } else {
        beachFlag.classList.add('hidden');
      }
    }

    const grid = $('stage-cards-grid');
    if (grid) {
      grid.innerHTML = '';
      STAGE_DEFS.forEach((st, idx) => {
        const prog = window.StageHost.getStageProgress(curLesson.id, st.id);
        const isOpened = prog.bestStars > 0;
        const isSelected = st.id === selectedChestStageId;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chest-station' + (isOpened ? ' opened' : '') + (isSelected ? ' selected just-opened' : '');
        const shortName = st.id === 'vocab' ? '單字寶箱' : st.id === 'listening' ? '聽力寶箱' : st.id === 'speaking' ? '口說寶箱' : '造句寶箱';
        btn.innerHTML = `
          <span class="chest-step-num">寶箱 ${idx + 1}</span>
          <div class="chest-svg-wrap">${buildChestSvg(isOpened || isSelected)}</div>
          <div class="chest-title">${st.icon} ${shortName}</div>
          <div class="chest-stars">${window.StageHost.renderStarsText(prog.bestStars, 3)}</div>
          <div class="chest-status-tag">${isOpened ? '✨ 寶箱已開啟' : isSelected ? '🔓 寶箱打開中！' : '🔒 點擊開啟寶箱'}</div>
        `;
        btn.addEventListener('click', () => {
          selectedChestStageId = st.id;
          playTone(true);
          renderAdventureLobby();
        });
        grid.appendChild(btn);
      });
    }

    renderChestLaunchBar(curLesson);
  }

  function populateLessonSelect() {
    const sel = $('select-lesson');
    sel.innerHTML = '';
    const all = getAllLessons();
    for (const l of all) {
      const opt = document.createElement('option');
      opt.value = l.id;
      opt.textContent = `${l.title} (${l.items.length}題)`;
      sel.appendChild(opt);
    }
    if (all.some(l => l.id === state.prefs.lessonId)) {
      sel.value = state.prefs.lessonId;
    } else {
      state.prefs.lessonId = all[0].id;
      sel.value = state.prefs.lessonId;
    }
    onLessonChanged(true);
  }

  function onLessonChanged(resetRange) {
    const lesson = getLessonById($('select-lesson').value);
    state.prefs.lessonId = lesson.id;
    savePrefs();

    const total = lesson.items.length;
    $('input-from').max = total;
    $('input-to').max = total;
    if (resetRange) {
      $('input-from').value = 1;
      $('input-to').value = total;
    }
    updateRangeSummary();
    rebuildQrWordChecklist();
    updateQrPreview();
    renderAdventureLobby();
  }

  function updateRangeSummary() {
    const lesson = getLessonById(state.prefs.lessonId);
    const total = lesson.items.length;
    let from = Math.max(1, Math.min(total, parseInt($('input-from').value, 10) || 1));
    let to = Math.max(from, Math.min(total, parseInt($('input-to').value, 10) || total));
    const slice = lesson.items.slice(from - 1, to);
    const withSent = slice.filter(i => i.sentence && i.sentence.trim()).length;
    $('range-summary').textContent = `共 ${slice.length} 題（含例句 ${withSent} 題）`;
  }

  function renderHistory() {
    const container = $('history-list');
    const studentKey = state.student ? `${state.student.cls}|${state.student.seat}|${state.student.name}` : null;
    const list = studentKey
      ? state.records.filter(r => `${r.student.cls}|${r.student.seat}|${r.student.name}` === studentKey)
      : state.records;

    if (!list.length) {
      container.innerHTML = '<div class="empty-state">尚無作答紀錄，開始第一次練習吧！</div>';
      return;
    }
    container.innerHTML = '';
    list.slice().reverse().slice(0, 30).forEach(rec => {
      const row = document.createElement('div');
      row.className = 'history-item';
      const pct = rec.total ? Math.round((rec.firstCorrect / rec.total) * 100) : 0;
      const modeLabel = rec.stageLabel ? `${rec.stageLabel}` : getModeLabel(rec.mode);
      row.innerHTML = `
        <div class="history-meta">
          <span class="pill pill-primary">${escHtml(rec.lessonShort)}</span>
          <span class="pill pill-accent">${modeLabel}</span>
          <strong>首對 ${rec.firstCorrect}/${rec.total}（${pct}%）</strong>
          <span class="muted-note">⏱ ${formatTime(rec.seconds)}</span>
          <span class="muted-note">${escHtml(rec.dateStr)}</span>
          ${!studentKey ? `<span class="muted-note">👤 ${escHtml(rec.student.name)}</span>` : ''}
        </div>
        <button type="button" class="btn btn-soft btn-sm">🏅 證書</button>
      `;
      row.querySelector('button').addEventListener('click', () => openSingleCert(rec));
      container.appendChild(row);
    });
  }

  /* ==================== TEACHER LIVE QR CODE GENERATOR ==================== */
  function initBaseUrlInput() {
    const saved = localStorage.getItem(KEYS.BASE_URL);
    const isFile = window.location.protocol === 'file:';
    const currentClean = window.location.origin + window.location.pathname;
    if (isFile) {
      $('file-protocol-warn').classList.remove('hidden');
      $('input-base-url').value = saved || '';
    } else {
      $('file-protocol-warn').classList.add('hidden');
      $('input-base-url').value = saved || currentClean;
    }
  }

  function rebuildQrWordChecklist() {
    const lesson = getLessonById(state.prefs.lessonId);
    const box = $('qr-word-checklist');
    box.innerHTML = '';
    state.qr.selectedIds = new Set();
    // Default select first 10 words when switching lesson
    lesson.items.slice(0, Math.min(10, lesson.items.length)).forEach(it => state.qr.selectedIds.add(it.id));

    lesson.items.forEach(item => {
      const lbl = document.createElement('label');
      lbl.className = 'qr-word-pill' + (state.qr.selectedIds.has(item.id) ? ' checked' : '');
      lbl.innerHTML = `<input type="checkbox" value="${item.id}" ${state.qr.selectedIds.has(item.id) ? 'checked' : ''} /> <span>${item.id}. ${escHtml(item.word)}</span>`;
      const chk = lbl.querySelector('input');
      chk.addEventListener('change', () => {
        if (chk.checked) state.qr.selectedIds.add(item.id);
        else state.qr.selectedIds.delete(item.id);
        lbl.classList.toggle('checked', chk.checked);
        $('qr-custom-count').textContent = state.qr.selectedIds.size;
        updateQrPreview();
      });
      box.appendChild(lbl);
    });
    $('qr-custom-count').textContent = state.qr.selectedIds.size;
  }

  function buildQrPayload() {
    const baseInput = $('input-base-url').value.trim();
    const fallbackBase = window.location.protocol === 'file:'
      ? window.location.href.split('?')[0]
      : (window.location.origin + window.location.pathname);
    const base = (baseInput || fallbackBase).split('?')[0];

    const lesson = getLessonById(state.prefs.lessonId);
    const qrStage = ($('select-qr-stage') && $('select-qr-stage').value) || 'vocab';
    const qrDiff = ($('select-qr-diff') && $('select-qr-diff').value) || 'basic';
    const diffName = (window.StageHost && window.StageHost.DIFF_LABELS[qrDiff]) || '基礎';
    const stageNames = { vocab: '第1關 單字測驗', listening: '第2關 聽力挑戰', speaking: '第3關 口說闖關', sentence: '第4關 造句積木' };

    if (state.qr.type === 'home') {
      return {
        url: base,
        summary: '🌐 闖關大廳首頁（學生掃碼後可自由選擇課別與 4 大關卡）'
      };
    }

    const params = new URLSearchParams();
    params.set('lesson', lesson.id);

    if (state.qr.type === 'custom') {
      params.set('stage', 'vocab');
      params.set('mode', state.prefs.mode);
      const ids = Array.from(state.qr.selectedIds).sort((a, b) => a - b);
      if (ids.length) params.set('ids', ids.join(','));
      return {
        url: `${base}?${params.toString()}`,
        summary: `📌 指定自選單字：${lesson.shortTitle}（共 ${ids.length} 題）・${getModeLabel(state.prefs.mode)}`
      };
    }

    // assigned
    params.set('stage', qrStage);
    params.set('diff', qrDiff);
    if (qrStage === 'vocab') {
      const from = Math.max(1, parseInt($('input-from').value, 10) || 1);
      const to = Math.max(from, parseInt($('input-to').value, 10) || lesson.items.length);
      const count = parseInt($('input-random').value, 10) || 0;
      const modeForDiff = qrDiff === 'hard' ? 'type' : qrDiff === 'advanced' ? 'fill' : 'match';
      params.set('mode', modeForDiff);
      params.set('from', from);
      params.set('to', to);
      if (count > 0) params.set('count', count);
      const countText = count > 0 ? `・隨機 ${count} 題` : '';
      return {
        url: `${base}?${params.toString()}`,
        summary: `📌 指定課程：${lesson.shortTitle}（第 ${from}～${to} 題${countText}）・${getModeLabel(modeForDiff)}`
      };
    }

    return {
      url: `${base}?${params.toString()}`,
      summary: `📌 指定闖關：${lesson.shortTitle}・${stageNames[qrStage] || qrStage}（${diffName}）`
    };
  }

  function updateQrPreview() {
    const { url, summary } = buildQrPayload();
    state.qr.currentUrl = url;
    state.qr.summaryText = summary;
    $('output-qr-url').value = url;
    $('qr-summary-badge').textContent = summary;
    try {
      window.MiniQR.renderToCanvas($('qr-canvas-preview'), url, { size: 210, margin: 4 });
    } catch (e) {
      console.warn('QR render error:', e);
      $('qr-summary-badge').textContent = '⚠️ 網址過長，請減少勾選題數或改用題號範圍模式。';
    }
  }

  function openQrProjectionModal() {
    updateQrPreview();
    $('proj-subtitle').textContent = state.qr.summaryText;
    $('proj-url-text').textContent = state.qr.currentUrl;
    try {
      window.MiniQR.renderToCanvas($('qr-canvas-proj'), state.qr.currentUrl, { size: 380, margin: 4 });
    } catch (_) {}
    openModal('modal-qr-proj');
  }

  function downloadQrPng() {
    const tmp = document.createElement('canvas');
    window.MiniQR.renderToCanvas(tmp, state.qr.currentUrl, { size: 512, margin: 4 });
    const a = document.createElement('a');
    a.href = tmp.toDataURL('image/png');
    a.download = `QR_${state.prefs.lessonId}_${state.prefs.mode}.png`;
    a.click();
    showToast('已下載 QR Code 圖檔！');
  }

  /* ==================== URL PARAMETER DEEP-LINK ==================== */
  function applyUrlParams() {
    const params = new URLSearchParams(window.location.search);
    if (!params.has('lesson')) return;

    const lessonId = params.get('lesson');
    const all = getAllLessons();
    if (!all.some(l => l.id === lessonId)) return;

    const lesson = getLessonById(lessonId);
    const rawStage = params.get('stage') || 'vocab';
    const rawDiff = params.get('diff') || 'basic';
    const rawMode = params.get('mode');
    const mode = (rawMode === 'fill' || rawMode === 'type')
      ? rawMode
      : (rawDiff === 'hard' ? 'type' : rawDiff === 'advanced' ? 'fill' : 'match');
    const idsParam = params.get('ids');
    const from = Math.max(1, Math.min(lesson.items.length, parseInt(params.get('from'), 10) || 1));
    const to = Math.max(from, Math.min(lesson.items.length, parseInt(params.get('to'), 10) || lesson.items.length));
    const count = parseInt(params.get('count'), 10) || 0;

    let ids = null;
    if (idsParam) {
      ids = idsParam.split(',').map(x => parseInt(x, 10)).filter(n => !isNaN(n));
    }

    state.assignedTask = { lessonId, stage: rawStage, diff: rawDiff, from, to, count, mode, ids };
    state.prefs.lessonId = lessonId;
    state.prefs.mode = mode;

    $('select-lesson').value = lessonId;
    lobbyScreen = 'island';
    selectedChestStageId = rawStage || 'vocab';
    onLessonChanged(false);
    $('input-from').value = from;
    $('input-to').value = to;
    $('input-random').value = count > 0 ? count : '';
    if ($('select-qr-stage')) $('select-qr-stage').value = rawStage;
    if ($('select-qr-diff')) $('select-qr-diff').value = rawDiff;
    applyThemeAndFont();
    updateRangeSummary();

    const stageLabels = { vocab: '第 1 關・單字測驗', listening: '第 2 關・聽力挑戰', speaking: '第 3 關・口說闖關', sentence: '第 4 關・造句積木' };
    const diffLabel = (window.StageHost && window.StageHost.DIFF_LABELS[rawDiff]) || '基礎';
    const desc = rawStage !== 'vocab'
      ? `${lesson.title}｜${stageLabels[rawStage] || rawStage}（${diffLabel}）— 點下方該關卡按鈕即可開始！`
      : (ids && ids.length
        ? `${lesson.title}｜老師自選 ${ids.length} 題｜模式：${getModeLabel(mode)}`
        : `${lesson.title}｜第 ${from}～${to} 題${count > 0 ? `（隨機 ${count} 題）` : ''}｜模式：${getModeLabel(mode)}`);
    $('assigned-desc').textContent = desc;
    $('assigned-banner').classList.remove('hidden');
  }

  /* ==================== QUIZ ENGINE ==================== */
  function shuffleDifferent(arr, key) {
    const out = arr.slice();
    if (out.length <= 1) return out;
    const prevOrder = localStorage.getItem(`${KEYS.LAST_ORDER}_${key}`) || '';
    for (let attempt = 0; attempt < 6; attempt++) {
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      const curOrder = out.map(x => x.id).join(',');
      if (curOrder !== prevOrder) {
        localStorage.setItem(`${KEYS.LAST_ORDER}_${key}`, curOrder);
        break;
      }
    }
    return out;
  }

  function resolveLayoutMode() {
    if (state.prefs.layout === 'lr' || state.prefs.layout === 'tb') return state.prefs.layout;
    return window.innerWidth < 820 ? 'tb' : 'lr';
  }

  function startQuiz() {
    // Auto-login if student typed fields without clicking login
    if (!state.student) {
      const name = $('input-name').value.trim();
      if (name) {
        state.student = {
          cls: $('input-class').value.trim(),
          seat: $('input-seat').value.trim(),
          name
        };
        saveStudent();
        renderStudentBar();
      } else {
        // Allow guest practice smoothly while encouraging login
        state.student = { cls: '', seat: '', name: '訪客同學' };
        saveStudent();
        renderStudentBar();
      }
    }

    const lesson = getLessonById(state.prefs.lessonId);
    let pool = [];
    if (state.assignedTask && state.assignedTask.ids && state.assignedTask.ids.length) {
      const idSet = new Set(state.assignedTask.ids);
      pool = lesson.items.filter(it => idSet.has(it.id));
    } else {
      const from = Math.max(1, parseInt($('input-from').value, 10) || 1);
      const to = Math.max(from, Math.min(lesson.items.length, parseInt($('input-to').value, 10) || lesson.items.length));
      pool = lesson.items.slice(from - 1, to);
    }

    if (state.prefs.mode === 'fill') {
      pool = pool.filter(it => it.sentence && it.sentence.includes('{{ans}}'));
    }
    if (!pool.length) {
      showToast('所選範圍沒有可用題目，請調整設定！');
      return;
    }

    const shuffled = shuffleDifferent(pool, `${lesson.id}_${state.prefs.mode}`);
    const randCount = parseInt($('input-random').value, 10) || 0;
    const questions = randCount > 0 ? shuffled.slice(0, Math.min(randCount, shuffled.length)) : shuffled;

    const layoutMode = resolveLayoutMode();
    const pageSize = state.prefs.mode === 'fill'
      ? (layoutMode === 'tb' ? 6 : 8)
      : state.prefs.mode === 'type'
        ? (layoutMode === 'tb' ? 8 : 12)
        : (layoutMode === 'tb' ? 10 : 16);

    const pages = [];
    for (let i = 0; i < questions.length; i += pageSize) {
      const qSlice = questions.slice(i, i + pageSize);
      const bankOrder = shuffleDifferent(qSlice, `bank_${i}`);
      pages.push({
        questions: qSlice,
        bank: bankOrder,
        placements: {}, // qId -> placedItemId (match / fill)
        typed: {},      // qId -> string (type mode)
        locked: {},     // qId -> true (answered correctly)
        wrong: {},      // qId -> true (currently marked wrong)
        checkedOnce: false
      });
    }

    state.quiz = {
      lesson,
      mode: state.prefs.mode,
      pages,
      pageIdx: 0,
      total: questions.length,
      firstTried: new Set(),
      firstCorrect: new Set(),
      selectedBankId: null,
      hideZh: false,
      activeLayout: layoutMode,
      seconds: 0,
      timerId: null
    };

    $('setup-view').classList.add('hidden');
    $('quiz-view').classList.remove('hidden');
    $('quiz-lesson-tag').textContent = lesson.shortTitle;
    $('quiz-mode-tag').textContent = getModeLabel(state.prefs.mode);
    $('btn-toggle-zh').classList.toggle('hidden', state.prefs.mode !== 'fill');
    $('btn-quiz-layout').classList.toggle('hidden', state.prefs.mode === 'type');
    $('btn-toggle-zh').classList.remove('active');
    $('btn-toggle-zh').textContent = '隱翻譯';

    applyQuizLayout();
    startTimer();
    renderQuizPage();
  }

  function startTimer() {
    stopTimer();
    $('quiz-timer').textContent = formatTime(state.quiz.seconds);
    state.quiz.timerId = setInterval(() => {
      if (!state.quiz) return;
      state.quiz.seconds++;
      $('quiz-timer').textContent = formatTime(state.quiz.seconds);
    }, 1000);
  }

  function stopTimer() {
    if (state.quiz && state.quiz.timerId) {
      clearInterval(state.quiz.timerId);
      state.quiz.timerId = null;
    }
  }

  function applyQuizLayout() {
    if (!state.quiz) return;
    const ws = $('quiz-workspace');
    ws.classList.remove('layout-lr', 'layout-tb', 'layout-full');
    if (state.quiz.mode === 'type') {
      ws.classList.add('layout-full');
    } else {
      ws.classList.add(state.quiz.activeLayout === 'tb' ? 'layout-tb' : 'layout-lr');
      $('btn-quiz-layout').textContent = state.quiz.activeLayout === 'tb' ? '切左右' : '切上下';
    }
  }

  function renderQuizPage() {
    const qz = state.quiz;
    const page = qz.pages[qz.pageIdx];

    $('quiz-page-tag').textContent = `第 ${qz.pageIdx + 1}/${qz.pages.length} 頁`;
    $('quiz-first-score').textContent = `首對 ${qz.firstCorrect.size}/${qz.total}`;
    $('page-feedback').textContent = '';
    $('page-feedback').className = 'page-feedback';

    renderQuestionsPane(page);
    renderWordBank(page);
    updateFooterStatus(page);
  }

  function renderQuestionsPane(page) {
    const qz = state.quiz;
    const pane = $('questions-pane');
    pane.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.className = qz.mode === 'fill'
      ? 'questions-grid-fill'
      : qz.mode === 'type'
        ? 'questions-grid-type'
        : 'questions-grid-match';

    const itemById = new Map(page.questions.map(x => [x.id, x]));

    const buildVisualHtml = item => {
      const vis = state.prefs.showVisual !== false && window.WORD_VISUALS
        ? (window.WORD_VISUALS[item.word] || window.WORD_VISUALS[item.word.toLowerCase()])
        : null;
      if (!vis) return '';
      if (vis.swatch) {
        return `<div class="q-visual-badge" style="background:${vis.bg}" aria-hidden="true"><span class="q-swatch ${vis.smallDot ? 'small-dot' : ''}" style="background:${vis.swatch}"></span></div>`;
      }
      if (vis.emoji) {
        return `<div class="q-visual-badge" style="background:${vis.bg}" aria-hidden="true">${vis.emoji}</div>`;
      }
      return '';
    };

    page.questions.forEach((item, idx) => {
      const globalNum = qz.pageIdx * qz.pages[0].questions.length + idx + 1;
      const placedId = page.placements[item.id];
      const placedItem = placedId ? itemById.get(placedId) : null;
      const isLocked = !!page.locked[item.id];
      const isWrong = !!page.wrong[item.id];

      const card = document.createElement('div');
      card.className = 'q-card' + (isLocked ? ' is-correct' : isWrong ? ' is-wrong' : '');
      card.dataset.qid = item.id;

      if (qz.mode === 'match') {
        const posHtml = item.pos ? `<span class="q-pos">${escHtml(item.pos)}</span>` : '';
        const visualHtml = buildVisualHtml(item);
        card.innerHTML = `
          <div class="q-head">
            <span class="q-num">${globalNum}</span>
            ${visualHtml}
            <div class="q-meaning-wrap">
              ${posHtml}<span class="q-zh">${escHtml(item.zh)}</span>
              <div class="q-hint-text hidden"></div>
            </div>
            <button type="button" class="icon-btn btn-hint" title="提示首字母並發音">💡</button>
          </div>
        `;
        const hintBtn = card.querySelector('.btn-hint');
        const hintBox = card.querySelector('.q-hint-text');
        hintBtn.addEventListener('click', () => {
          const w = item.word;
          hintBox.textContent = `提示：${w[0]}${'_'.repeat(Math.max(1, w.length - 1))}（${w.length}字元）`;
          hintBox.classList.remove('hidden');
          speakText(item.word, hintBtn);
        });

        const slot = createDropSlot(item, placedItem, isLocked, false);
        card.appendChild(slot);
      } else if (qz.mode === 'type') {
        const posHtml = item.pos ? `<span class="q-pos">${escHtml(item.pos)}</span>` : '';
        const visualHtml = buildVisualHtml(item);
        const curVal = page.typed[item.id] || '';
        card.innerHTML = `
          <div class="q-head">
            <span class="q-num">${globalNum}</span>
            ${visualHtml}
            <div class="q-meaning-wrap">
              ${posHtml}<span class="q-zh">${escHtml(item.zh)}</span>
              <div class="q-hint-text hidden"></div>
            </div>
            <button type="button" class="icon-btn btn-type-speak" title="聽單字發音">🔊</button>
            <button type="button" class="icon-btn btn-hint" title="提示首尾字母並發音">💡</button>
          </div>
          <div class="type-input-row">
            <input type="text" class="type-input" autocomplete="off" autocapitalize="off" spellcheck="false"
              placeholder="輸入英文單字..." value="${escHtml(curVal)}" ${isLocked ? 'disabled' : ''} />
          </div>
          ${isWrong ? `<div class="type-answer-reveal">❌ 拼寫不正確，可修改或點 💡 聽發音提示</div>` : ''}
        `;
        const spkBtn = card.querySelector('.btn-type-speak');
        spkBtn.addEventListener('click', () => speakText(item.word, spkBtn));

        const hintBtn = card.querySelector('.btn-hint');
        const hintBox = card.querySelector('.q-hint-text');
        hintBtn.addEventListener('click', () => {
          const w = item.word;
          const masked = w.length <= 2
            ? `${w[0]}_`
            : `${w[0]}${'_'.repeat(w.length - 2)}${w[w.length - 1]}`;
          hintBox.textContent = `提示：${masked}（共 ${w.length} 字元）`;
          hintBox.classList.remove('hidden');
          speakText(item.word, hintBtn);
        });

        const inp = card.querySelector('.type-input');
        inp.addEventListener('input', () => {
          page.typed[item.id] = inp.value;
          if (page.wrong[item.id]) {
            delete page.wrong[item.id];
            card.classList.remove('is-wrong');
            const rev = card.querySelector('.type-answer-reveal');
            if (rev) rev.remove();
          }
          updateFooterStatus(page);
        });
        inp.addEventListener('keydown', e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const allInputs = Array.from(wrapper.querySelectorAll('.type-input:not(:disabled)'));
            const curIdx = allInputs.indexOf(inp);
            if (curIdx >= 0 && curIdx < allInputs.length - 1) {
              allInputs[curIdx + 1].focus();
            } else {
              submitCurrentPage();
            }
          }
        });
      } else {
        // Sentence fill mode
        const parts = (item.sentence || '{{ans}}').split('{{ans}}');
        card.innerHTML = `
          <div class="sentence-row">
            <span class="q-num">${globalNum}</span>
            <button type="button" class="icon-btn btn-sent-speak" title="朗讀例句">🔊</button>
            <div class="sentence-body">
              <div class="sentence-en"></div>
              <div class="sentence-zh ${qz.hideZh ? 'zh-hidden' : ''}">${escHtml(item.sentenceZh || '')}</div>
            </div>
          </div>
        `;
        const sentSpeakBtn = card.querySelector('.btn-sent-speak');
        const enDiv = card.querySelector('.sentence-en');

        // Helper to split text into clickable karaoke-word spans while preserving punctuation & spaces
        const appendKaraokeSegment = text => {
          const segs = String(text || '').split(/([A-Za-z0-9'’-]+)/);
          segs.forEach(part => {
            if (!part) return;
            if (/^[A-Za-z0-9'’-]+$/.test(part)) {
              const span = document.createElement('span');
              span.className = 'karaoke-word';
              span.textContent = part;
              span.title = '點擊聽單字發音';
              span.addEventListener('click', () => speakText(part, span));
              enDiv.appendChild(span);
            } else {
              enDiv.appendChild(document.createTextNode(part));
            }
          });
        };

        appendKaraokeSegment(parts[0] || '');
        const slot = createDropSlot(item, placedItem, isLocked, true);
        enDiv.appendChild(slot);
        appendKaraokeSegment(parts[1] || '');

        sentSpeakBtn.addEventListener('click', () => {
          const useBlankPause = state.prefs.sentAudio === 'blank' && !isLocked;
          speakSentenceKaraoke(enDiv, item, useBlankPause, sentSpeakBtn);
        });
      }

      wrapper.appendChild(card);
    });

    pane.appendChild(wrapper);
  }

  function createDropSlot(qItem, placedItem, isLocked, isInline) {
    const slot = document.createElement('div');
    slot.className = 'drop-slot' + (isInline ? ' inline-slot' : '') + (placedItem ? ' filled' : '');
    slot.dataset.qid = qItem.id;

    if (placedItem) {
      const displayWord = isInline && isLocked && qItem.answerInSentence
        ? qItem.answerInSentence
        : placedItem.word;

      const labelSpan = document.createElement('span');
      labelSpan.textContent = displayWord;
      slot.appendChild(labelSpan);

      const act = document.createElement('span');
      act.className = 'slot-actions';

      const spk = document.createElement('button');
      spk.type = 'button';
      spk.className = 'slot-mini-btn';
      spk.title = '點擊發音';
      spk.textContent = '🔊';
      spk.addEventListener('click', e => {
        e.stopPropagation();
        speakText(placedItem.word, spk);
      });
      act.appendChild(spk);

      if (!isLocked) {
        const rm = document.createElement('button');
        rm.type = 'button';
        rm.className = 'slot-mini-btn';
        rm.title = '移回單字卡區';
        rm.textContent = '✕';
        rm.addEventListener('click', e => {
          e.stopPropagation();
          removePlacement(qItem.id);
        });
        act.appendChild(rm);
      }
      slot.appendChild(act);
    } else {
      slot.textContent = '拖入單字';
    }

    if (!isLocked) {
      slot.addEventListener('click', () => {
        if (state.quiz.selectedBankId != null) {
          placeCard(qItem.id, state.quiz.selectedBankId);
        } else if (placedItem) {
          speakText(placedItem.word);
        }
      });

      slot.addEventListener('dragover', e => {
        e.preventDefault();
        slot.classList.add('drag-over');
      });
      slot.addEventListener('dragleave', () => slot.classList.remove('drag-over'));
      slot.addEventListener('drop', e => {
        e.preventDefault();
        slot.classList.remove('drag-over');
        const draggedId = parseInt(e.dataTransfer.getData('text/plain'), 10);
        if (!isNaN(draggedId)) placeCard(qItem.id, draggedId);
      });
    }

    return slot;
  }

  function renderWordBank(page) {
    const qz = state.quiz;
    const bankEl = $('word-bank');
    bankEl.innerHTML = '';

    const usedIds = new Set(Object.values(page.placements));
    let remaining = 0;

    page.bank.forEach(item => {
      const isUsed = usedIds.has(item.id);
      if (!isUsed) remaining++;

      const chip = document.createElement('div');
      chip.className = 'word-chip' + (isUsed ? ' used' : '') + (qz.selectedBankId === item.id ? ' selected' : '');
      chip.draggable = !isUsed;
      chip.dataset.wid = item.id;

      const txt = document.createElement('span');
      txt.textContent = item.word;
      chip.appendChild(txt);

      const spk = document.createElement('button');
      spk.type = 'button';
      spk.className = 'chip-speak-btn';
      spk.title = '發音';
      spk.textContent = '🔊';
      spk.addEventListener('click', e => {
        e.stopPropagation();
        speakText(item.word, spk);
      });
      chip.appendChild(spk);

      chip.addEventListener('click', () => {
        if (qz.selectedBankId === item.id) {
          qz.selectedBankId = null;
        } else {
          qz.selectedBankId = item.id;
          if (state.prefs.autoSpeak) speakText(item.word, spk);
        }
        renderWordBank(page);
        highlightAvailableSlots();
      });

      chip.addEventListener('dragstart', e => {
        e.dataTransfer.setData('text/plain', String(item.id));
        qz.selectedBankId = item.id;
        if (state.prefs.autoSpeak) speakText(item.word);
      });

      bankEl.appendChild(chip);
    });

    $('bank-remaining').textContent = `剩餘 ${remaining} 張`;
  }

  function highlightAvailableSlots() {
    const hasSel = state.quiz && state.quiz.selectedBankId != null;
    document.querySelectorAll('.drop-slot:not(.filled)').forEach(s => {
      s.classList.toggle('ready-target', hasSel);
    });
  }

  function placeCard(qId, bankItemId) {
    const page = state.quiz.pages[state.quiz.pageIdx];
    if (page.locked[qId]) return;
    // Remove bankItemId if previously placed elsewhere
    for (const [k, v] of Object.entries(page.placements)) {
      if (v === bankItemId && !page.locked[k]) {
        delete page.placements[k];
        delete page.wrong[k];
      }
    }
    page.placements[qId] = bankItemId;
    delete page.wrong[qId];
    state.quiz.selectedBankId = null;
    renderQuizPage();
  }

  function removePlacement(qId) {
    const page = state.quiz.pages[state.quiz.pageIdx];
    if (page.locked[qId]) return;
    delete page.placements[qId];
    delete page.wrong[qId];
    renderQuizPage();
  }

  function updateFooterStatus(page) {
    const qz = state.quiz;
    const totalOnPage = page.questions.length;
    const answeredCount = qz.mode === 'type'
      ? page.questions.filter(q => (page.typed[q.id] || '').trim().length > 0).length
      : Object.keys(page.placements).length;
    const wrongCount = Object.keys(page.wrong).length;
    const allLocked = page.questions.every(q => page.locked[q.id]);

    $('placed-status').textContent = qz.mode === 'type'
      ? `已作答 ${answeredCount} / ${totalOnPage} 題`
      : `已放置 ${answeredCount} / ${totalOnPage} 題`;
    $('btn-return-wrong').textContent = qz.mode === 'type' ? '↩ 清除錯題' : '↩ 退回錯卡';
    $('btn-return-wrong').disabled = wrongCount === 0;

    const isLast = qz.pageIdx === qz.pages.length - 1;
    if (isLast) {
      $('btn-next-page').textContent = allLocked ? '🎉 完成並檢視成績' : '提前結束並計分 →';
    } else {
      $('btn-next-page').textContent = allLocked ? '下一頁 →' : '略過並下一頁 →';
    }
  }

  function submitCurrentPage() {
    const qz = state.quiz;
    const page = qz.pages[qz.pageIdx];

    if (qz.mode === 'type') {
      const filledQs = page.questions.filter(q => !page.locked[q.id] && (page.typed[q.id] || '').trim().length > 0);
      if (!filledQs.length) {
        showToast('請先輸入英文單字再送出檢查！');
        return;
      }
      let correctNow = 0;
      let wrongNow = 0;
      filledQs.forEach(q => {
        const isFirst = !qz.firstTried.has(q.id);
        if (isFirst) qz.firstTried.add(q.id);
        if (isTypedAnswerCorrect(page.typed[q.id], q.word)) {
          page.locked[q.id] = true;
          page.typed[q.id] = q.word;
          delete page.wrong[q.id];
          if (isFirst) qz.firstCorrect.add(q.id);
          correctNow++;
        } else {
          page.wrong[q.id] = true;
          wrongNow++;
        }
      });
      page.checkedOnce = true;
      renderQuizPage();

      const fb = $('page-feedback');
      if (wrongNow === 0 && page.questions.every(q => page.locked[q.id])) {
        playTone(true);
        fb.textContent = '✨ 本頁全部拼寫正確！太厲害了！';
        fb.className = 'page-feedback ok';
      } else if (wrongNow > 0) {
        playTone(false);
        fb.textContent = `本次答對 ${correctNow} 題，有 ${wrongNow} 題拼錯（可直接修改或點「清除錯題」）`;
        fb.className = 'page-feedback err';
      } else {
        playTone(true);
        fb.textContent = `已確認 ${correctNow} 題拼對，請繼續完成本頁剩餘題目！`;
        fb.className = 'page-feedback ok';
      }
      return;
    }

    const placedEntries = Object.entries(page.placements);
    if (!placedEntries.length) {
      showToast('請先將單字拖入或點選放入空格！');
      return;
    }

    let correctNow = 0;
    let wrongNow = 0;

    page.questions.forEach(q => {
      if (page.locked[q.id]) return;
      const placedId = page.placements[q.id];
      if (placedId == null) return;

      const isFirst = !qz.firstTried.has(q.id);
      if (isFirst) qz.firstTried.add(q.id);

      // Compare by word string so duplicate words in combined units also count as correct!
      const placedObj = page.questions.find(x => x.id === placedId);
      const isRight = placedObj && placedObj.word.toLowerCase() === q.word.toLowerCase();

      if (isRight) {
        page.locked[q.id] = true;
        delete page.wrong[q.id];
        if (isFirst) qz.firstCorrect.add(q.id);
        correctNow++;
      } else {
        page.wrong[q.id] = true;
        wrongNow++;
      }
    });

    page.checkedOnce = true;
    renderQuizPage();

    const fb = $('page-feedback');
    if (wrongNow === 0 && page.questions.every(q => page.locked[q.id])) {
      playTone(true);
      fb.textContent = '✨ 本頁全部答對！太棒了！';
      fb.className = 'page-feedback ok';
    } else if (wrongNow > 0) {
      playTone(false);
      fb.textContent = `本次答對 ${correctNow} 題，有 ${wrongNow} 題錯誤（可點「退回錯卡」重試）`;
      fb.className = 'page-feedback err';
    } else {
      playTone(true);
      fb.textContent = `已確認 ${correctNow} 題正確，請繼續完成本頁剩餘題目！`;
      fb.className = 'page-feedback ok';
    }
  }

  function returnWrongCards() {
    const qz = state.quiz;
    const page = qz.pages[qz.pageIdx];
    if (qz.mode === 'type') {
      Object.keys(page.wrong).forEach(qId => {
        page.typed[qId] = '';
        delete page.wrong[qId];
      });
      renderQuizPage();
      const firstEmpty = document.querySelector('.type-input:not(:disabled)');
      if (firstEmpty) firstEmpty.focus();
      showToast('已清除錯誤拼寫，再挑戰一次！');
      return;
    }
    Object.keys(page.wrong).forEach(qId => {
      delete page.placements[qId];
      delete page.wrong[qId];
    });
    renderQuizPage();
    showToast('已將錯誤的單字卡退回右側，再試一次！');
  }

  function goNextPage() {
    const qz = state.quiz;
    if (qz.pageIdx < qz.pages.length - 1) {
      qz.pageIdx++;
      qz.selectedBankId = null;
      renderQuizPage();
    } else {
      finishQuiz();
    }
  }

  function finishQuiz() {
    stopTimer();
    const qz = state.quiz;
    const now = new Date();
    const dateStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const rec = {
      id: Date.now().toString(36),
      student: Object.assign({}, state.student),
      lessonId: qz.lesson.id,
      lessonTitle: qz.lesson.title,
      lessonShort: qz.lesson.shortTitle,
      mode: qz.mode,
      total: qz.total,
      firstCorrect: qz.firstCorrect.size,
      seconds: qz.seconds,
      dateStr
    };

    state.records.push(rec);
    saveRecords();
    state.lastFinishedRecord = rec;

    // Also record Stage 1 stars in StageHost
    if (window.StageHost) {
      const diffKey = qz.mode === 'type' ? 'hard' : qz.mode === 'fill' ? 'advanced' : 'basic';
      window.StageHost.saveStageResult({
        lessonId: qz.lesson.id,
        lessonShort: qz.lesson.shortTitle,
        lessonTitle: qz.lesson.title,
        stageId: 'vocab',
        stageLabel: getModeLabel(qz.mode),
        diff: diffKey,
        correct: qz.firstCorrect.size,
        total: qz.total,
        seconds: qz.seconds,
        skipHistoryPush: true
      });
    }
    renderHistory();
    renderAdventureLobby();

    const pct = rec.total ? Math.round((rec.firstCorrect / rec.total) * 100) : 0;
    $('finish-summary').innerHTML = `
      <div class="finish-stat"><div class="val">${escHtml(rec.lessonShort)}</div><div class="lbl">${escHtml(getModeLabel(rec.mode))}</div></div>
      <div class="finish-stat"><div class="val">${rec.firstCorrect} / ${rec.total}</div><div class="lbl">首次答對題數</div></div>
      <div class="finish-stat"><div class="val">${pct}%</div><div class="lbl">首次正確率</div></div>
      <div class="finish-stat"><div class="val">${formatTime(rec.seconds)}</div><div class="lbl">總作答時間</div></div>
    `;
    openModal('modal-finish');
  }

  function exitQuizToSetup() {
    stopTimer();
    stopAllAudio();
    state.quiz = null;
    $('quiz-view').classList.add('hidden');
    $('stage-listening-view').classList.add('hidden');
    $('stage-speaking-view').classList.add('hidden');
    $('stage-sentence-view').classList.add('hidden');
    $('setup-view').classList.remove('hidden');
    renderHistory();
    renderAdventureLobby();
  }

  /* ==================== WIRE SHARED StageHost HOOKS ==================== */
  window.__hostSpeak = (text, opts) => {
    const o = opts || {};
    speakText(text, o.btnEl || null, o.rate);
  };
  window.__hostStopAudio = stopAllAudio;
  window.__hostPlayTone = playTone;
  window.__hostShowToast = showToast;
  window.__hostReturnToLobby = exitQuizToSetup;
  window.__hostGetVisualHtml = word => {
    const vis = state.prefs.showVisual !== false && window.WORD_VISUALS
      ? (window.WORD_VISUALS[word] || window.WORD_VISUALS[String(word || '').toLowerCase()])
      : null;
    if (!vis) return '';
    if (vis.swatch) {
      return `<div class="q-visual-badge" style="background:${vis.bg}" aria-hidden="true"><span class="q-swatch ${vis.smallDot ? 'small-dot' : ''}" style="background:${vis.swatch}"></span></div>`;
    }
    if (vis.emoji) {
      return `<div class="q-visual-badge" style="background:${vis.bg}" aria-hidden="true">${vis.emoji}</div>`;
    }
    return '';
  };
  window.__onStageCompleted = payload => {
    if (!payload.skipHistoryPush) {
      ensureStudentGuest();
      const now = new Date();
      const dateStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const diffLbl = (window.StageHost && window.StageHost.DIFF_LABELS[payload.diff]) || '基礎';
      state.records.push({
        id: Date.now().toString(36),
        student: Object.assign({}, state.student),
        lessonId: payload.lessonId,
        lessonTitle: payload.lessonTitle,
        lessonShort: payload.lessonShort,
        mode: payload.stageId,
        stageLabel: `${payload.stageLabel}（${diffLbl}）`,
        total: payload.total,
        firstCorrect: payload.correct,
        seconds: payload.seconds || 0,
        dateStr
      });
      saveRecords();
    }
    renderHistory();
    renderAdventureLobby();
  };

  /* ==================== CERTIFICATES (CANVAS) ==================== */
  function drawCertificateBase(ctx, W, H, titleText, subtitleText) {
    // Warm parchment background
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#fffdf7');
    grad.addColorStop(1, '#f7eed9');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Ornate double border
    ctx.strokeStyle = '#b86b24';
    ctx.lineWidth = 8;
    ctx.strokeRect(22, 22, W - 44, H - 44);
    ctx.strokeStyle = '#d9a45b';
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, W - 72, H - 72);

    // Header
    ctx.fillStyle = '#8c4c14';
    ctx.font = 'bold 38px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(titleText, W / 2, 112);

    ctx.fillStyle = '#6e5f4b';
    ctx.font = '600 20px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(subtitleText, W / 2, 150);

    // Divider
    ctx.strokeStyle = '#d9a45b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(180, 175);
    ctx.lineTo(W - 180, 175);
    ctx.stroke();
  }

  function openSingleCert(rec) {
    $('cert-modal-title').textContent = '🏅 單次測驗學習證明';
    const canvas = $('cert-canvas');
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    drawCertificateBase(ctx, W, H, '英語單字例句配對・學習證明', '115上 翰林國中英語七年級上冊');

    const stuStr = `${rec.student.cls ? rec.student.cls + '班 ' : ''}${rec.student.seat ? rec.student.seat + '號 ' : ''}${rec.student.name}`;
    ctx.fillStyle = '#2d2418';
    ctx.font = 'bold 34px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(stuStr, W / 2, 238);

    const pct = rec.total ? Math.round((rec.firstCorrect / rec.total) * 100) : 0;
    const modeLabel = rec.stageLabel || getModeLabel(rec.mode);

    ctx.font = '24px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillStyle = '#3d3224';
    ctx.fillText(`測驗範圍：${rec.lessonTitle}`, W / 2, 298);
    ctx.fillText(`測驗模式：${modeLabel}　｜　完成時間：${formatTime(rec.seconds)}`, W / 2, 344);

    // Score highlight box
    ctx.fillStyle = '#f7e6ce';
    ctx.fillRect(220, 378, W - 440, 96);
    ctx.strokeStyle = '#b86b24';
    ctx.lineWidth = 2;
    ctx.strokeRect(220, 378, W - 440, 96);

    ctx.fillStyle = '#b86b24';
    ctx.font = 'bold 38px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(`首次答對 ${rec.firstCorrect} / ${rec.total} 題（${pct}%）`, W / 2, 440);

    // Footer
    ctx.fillStyle = '#6e5f4b';
    ctx.font = '18px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(`作答日期：${rec.dateStr}　｜　檢核碼：${(rec.id || '').toUpperCase()}`, W / 2, 548);
    ctx.fillText('Keep up the great work! 繼續保持每日英語單字練習！', W / 2, 582);

    canvas.dataset.filename = `單字證明_${rec.student.name}_${rec.lessonShort}.png`;
    openModal('modal-cert');
  }

  function openTotalCert() {
    if (!state.student) return;
    $('cert-modal-title').textContent = '🏆 個人學習總證書';
    const studentKey = `${state.student.cls}|${state.student.seat}|${state.student.name}`;
    const myRecs = state.records.filter(r => `${r.student.cls}|${r.student.seat}|${r.student.name}` === studentKey);

    const canvas = $('cert-canvas');
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    drawCertificateBase(ctx, W, H, '英語單字練習・學習總證書', '115上 翰林國中英語七年級上冊 累計學習成果');

    const stuStr = `${state.student.cls ? state.student.cls + '班 ' : ''}${state.student.seat ? state.student.seat + '號 ' : ''}${state.student.name}`;
    ctx.fillStyle = '#2d2418';
    ctx.font = 'bold 34px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(stuStr, W / 2, 238);

    const totalSessions = myRecs.length;
    const totalQuestions = myRecs.reduce((s, r) => s + r.total, 0);
    const totalFirstCorrect = myRecs.reduce((s, r) => s + r.firstCorrect, 0);
    const avgPct = totalQuestions ? Math.round((totalFirstCorrect / totalQuestions) * 100) : 0;
    const uniqueUnits = Array.from(new Set(myRecs.map(r => r.lessonShort)));

    ctx.font = '24px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillStyle = '#3d3224';
    ctx.fillText(`累計完成測驗：${totalSessions} 次　｜　累計練習題數：${totalQuestions} 題`, W / 2, 298);
    ctx.fillText(`已挑戰課別：${uniqueUnits.length ? uniqueUnits.join('、') : '尚無紀錄'}`, W / 2, 344);

    ctx.fillStyle = '#e7f6ea';
    ctx.fillRect(220, 378, W - 440, 96);
    ctx.strokeStyle = '#388e3c';
    ctx.lineWidth = 2;
    ctx.strokeRect(220, 378, W - 440, 96);

    ctx.fillStyle = '#1b5e20';
    ctx.font = 'bold 38px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(`累計首次答對率：${avgPct}%（${totalFirstCorrect}/${totalQuestions}）`, W / 2, 440);

    const now = new Date();
    const todayStr = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${String(now.getDate()).padStart(2, '0')}`;
    ctx.fillStyle = '#6e5f4b';
    ctx.font = '18px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillText(`發證日期：${todayStr}　｜　翰林國一英語互動單字配對系統`, W / 2, 560);

    canvas.dataset.filename = `學習總證書_${state.student.name}.png`;
    openModal('modal-cert');
  }

  /* ==================== TRANSFER CODE ==================== */
  function openTransferModal() {
    const payload = { student: state.student, records: state.records };
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    $('transfer-export').value = encoded;
    $('transfer-import').value = '';
    openModal('modal-transfer');
  }

  function importTransferCode() {
    const raw = $('transfer-import').value.trim();
    if (!raw) {
      showToast('請先貼上換機碼！');
      return;
    }
    try {
      const decoded = JSON.parse(decodeURIComponent(escape(atob(raw))));
      if (decoded.student) {
        state.student = decoded.student;
        saveStudent();
      }
      if (Array.isArray(decoded.records)) {
        const existingIds = new Set(state.records.map(r => r.id));
        let added = 0;
        decoded.records.forEach(r => {
          if (!existingIds.has(r.id)) {
            state.records.push(r);
            added++;
          }
        });
        saveRecords();
        showToast(`成功匯入 ${added} 筆作答紀錄！`);
      }
      renderStudentBar();
      closeModal('modal-transfer');
    } catch (_) {
      showToast('換機碼格式錯誤，請確認是否完整複製！');
    }
  }

  /* ==================== CUSTOM LESSON IMPORT ==================== */
  function saveCustomLesson() {
    const title = $('import-lesson-title').value.trim();
    const raw = $('import-lesson-text').value.trim();
    if (!title || !raw) {
      showToast('請輸入課別名稱與單字內容！');
      return;
    }
    const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const items = [];
    lines.forEach((line, i) => {
      const cols = line.includes('\t') ? line.split('\t') : line.split(',');
      const word = (cols[0] || '').trim();
      const pos = (cols[1] || '').trim();
      const zh = (cols[2] || '').trim();
      let sentence = (cols[3] || '').trim();
      const sentenceZh = (cols[4] || '').trim();
      if (!word || !zh) return;
      if (sentence && !sentence.includes('{{ans}}')) {
        const re = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
        sentence = sentence.replace(re, '{{ans}}');
      }
      items.push({ id: i + 1, word, pos, zh, sentence, sentenceZh, section: 'Custom' });
    });

    if (!items.length) {
      showToast('無法解析單字，請確認每行至少有「英文單字,詞性,中文解釋」');
      return;
    }

    const id = 'custom_' + Date.now().toString(36);
    state.customLessons.push({
      id,
      title: `✨ ${title}`,
      shortTitle: title.slice(0, 14),
      items
    });
    saveCustomLessons();
    state.prefs.lessonId = id;
    savePrefs();
    populateLessonSelect();
    closeModal('modal-import-lesson');
    $('import-lesson-title').value = '';
    $('import-lesson-text').value = '';
    showToast(`已新增自訂課別「${title}」（共 ${items.length} 題）！`);
  }

  /* ==================== MODALS ==================== */
  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) { $(id).classList.add('hidden'); }

  /* ==================== EVENT WIRING ==================== */
  function bindEvents() {
    // Student Login
    $('btn-login').addEventListener('click', () => {
      const name = $('input-name').value.trim();
      if (!name) {
        showToast('請先輸入姓名！');
        $('input-name').focus();
        return;
      }
      state.student = {
        cls: $('input-class').value.trim(),
        seat: $('input-seat').value.trim(),
        name
      };
      saveStudent();
      renderStudentBar();
      showToast(`歡迎回來，${name}！`);
    });

    $('btn-logout').addEventListener('click', () => {
      state.student = null;
      saveStudent();
      $('input-class').value = '';
      $('input-seat').value = '';
      $('input-name').value = '';
      renderStudentBar();
    });

    $('btn-total-cert').addEventListener('click', openTotalCert);
    $('btn-transfer-code').addEventListener('click', openTransferModal);
    $('btn-copy-transfer').addEventListener('click', () => {
      navigator.clipboard?.writeText($('transfer-export').value);
      showToast('已複製換機碼！');
    });
    $('btn-do-import-transfer').addEventListener('click', importTransferCode);

    // Lesson & Range
    $('select-lesson').addEventListener('change', () => onLessonChanged(true));
    $('input-from').addEventListener('input', () => { updateRangeSummary(); updateQrPreview(); });
    $('input-to').addEventListener('input', () => { updateRangeSummary(); updateQrPreview(); });
    $('input-random').addEventListener('input', updateQrPreview);

    // Unlock assigned task
    $('btn-unlock-assigned').addEventListener('click', () => {
      state.assignedTask = null;
      $('assigned-banner').classList.add('hidden');
      history.replaceState(null, '', window.location.pathname);
      showToast('已解除指定鎖定，可自由選課！');
    });

    // Segmented controls
    $('mode-group').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.prefs.mode = btn.dataset.mode;
      savePrefs();
      applyThemeAndFont();
      updateQrPreview();
    });

    $('tts-engine-group').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.prefs.ttsEngine = btn.dataset.engine;
      savePrefs();
      applyThemeAndFont();
    });

    $('btn-test-audio').addEventListener('click', () => {
      speakText('Hello! Welcome to English class.', $('btn-test-audio'));
    });

    $('rate-group').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.prefs.rate = parseFloat(btn.dataset.rate);
      savePrefs();
      applyThemeAndFont();
    });

    $('accent-group').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.prefs.accent = btn.dataset.accent;
      savePrefs();
      applyThemeAndFont();
    });

    $('sent-audio-group').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.prefs.sentAudio = btn.dataset.sentaudio;
      savePrefs();
      applyThemeAndFont();
    });

    $('chk-auto-speak').addEventListener('change', e => {
      state.prefs.autoSpeak = e.target.checked;
      savePrefs();
    });

    $('chk-show-visual').addEventListener('change', e => {
      state.prefs.showVisual = e.target.checked;
      savePrefs();
    });

    $('theme-group').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.prefs.theme = btn.dataset.theme;
      savePrefs();
      applyThemeAndFont();
    });

    $('layout-group').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.prefs.layout = btn.dataset.layout;
      savePrefs();
      applyThemeAndFont();
    });

    const changeFont = delta => {
      state.prefs.fontSize = Math.max(13, Math.min(24, state.prefs.fontSize + delta));
      savePrefs();
      applyThemeAndFont();
    };
    $('btn-font-dec').addEventListener('click', () => changeFont(-1));
    $('btn-font-inc').addEventListener('click', () => changeFont(1));
    $('btn-quiz-font-dec').addEventListener('click', () => changeFont(-1));
    $('btn-quiz-font-inc').addEventListener('click', () => changeFont(1));

    // Start Quiz & Collapsible Lobby Tool Panels
    $('btn-start-quiz').addEventListener('click', startQuiz);
    if ($('btn-back-world-map')) {
      $('btn-back-world-map').addEventListener('click', () => {
        lobbyScreen = 'world';
        selectedChestStageId = null;
        renderAdventureLobby();
      });
    }
    const togglePanel = secId => {
      const el = $(secId);
      if (!el) return;
      const wasHidden = el.classList.contains('hidden');
      el.classList.toggle('hidden');
      if (wasHidden) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };
    if ($('btn-toggle-settings')) {
      $('btn-toggle-settings').addEventListener('click', () => togglePanel('settings-card-section'));
    }
    if ($('btn-close-settings')) {
      $('btn-close-settings').addEventListener('click', () => $('settings-card-section').classList.add('hidden'));
    }
    if ($('btn-toggle-qr-card')) {
      $('btn-toggle-qr-card').addEventListener('click', () => {
        togglePanel('qr-card-section');
        updateQrPreview();
      });
    }
    if ($('btn-toggle-history')) {
      $('btn-toggle-history').addEventListener('click', () => togglePanel('history-card-section'));
    }
    if ($('select-qr-stage')) {
      $('select-qr-stage').addEventListener('change', updateQrPreview);
    }
    if ($('select-qr-diff')) {
      $('select-qr-diff').addEventListener('change', updateQrPreview);
    }

    // QR Code Panel
    $('btn-toggle-qr').addEventListener('click', () => {
      $('qr-panel').classList.toggle('hidden');
    });

    $('qr-type-group').addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.qr.type = btn.dataset.qrtype;
      setActiveSeg('qr-type-group', 'qrtype', state.qr.type);
      $('qr-custom-words-box').classList.toggle('hidden', state.qr.type !== 'custom');
      if ($('qr-stage-row')) $('qr-stage-row').classList.toggle('hidden', state.qr.type !== 'assigned');
      updateQrPreview();
    });

    $('btn-qr-select-all').addEventListener('click', () => {
      const lesson = getLessonById(state.prefs.lessonId);
      state.qr.selectedIds = new Set(lesson.items.map(i => i.id));
      $('qr-word-checklist').querySelectorAll('label').forEach(lbl => {
        lbl.classList.add('checked');
        lbl.querySelector('input').checked = true;
      });
      $('qr-custom-count').textContent = state.qr.selectedIds.size;
      updateQrPreview();
    });

    $('btn-qr-clear-all').addEventListener('click', () => {
      state.qr.selectedIds.clear();
      $('qr-word-checklist').querySelectorAll('label').forEach(lbl => {
        lbl.classList.remove('checked');
        lbl.querySelector('input').checked = false;
      });
      $('qr-custom-count').textContent = 0;
      updateQrPreview();
    });

    $('input-base-url').addEventListener('input', e => {
      localStorage.setItem(KEYS.BASE_URL, e.target.value.trim());
      updateQrPreview();
    });

    const copyQrUrl = () => {
      navigator.clipboard?.writeText(state.qr.currentUrl);
      showToast('已複製練習連結！');
    };
    $('btn-copy-qr-url').addEventListener('click', copyQrUrl);
    $('btn-proj-copy').addEventListener('click', copyQrUrl);
    $('btn-qr-fullscreen').addEventListener('click', openQrProjectionModal);
    $('btn-qr-download').addEventListener('click', downloadQrPng);
    $('btn-proj-download').addEventListener('click', downloadQrPng);

    // Quiz Topbar & Footer
    $('btn-quiz-rate').addEventListener('click', () => {
      state.prefs.rate = state.prefs.rate === 1 ? 0.75 : 1;
      savePrefs();
      applyThemeAndFont();
      showToast(state.prefs.rate === 0.75 ? '語速切換為慢速 0.75x' : '語速切換為正常 1.0x');
    });

    $('btn-toggle-zh').addEventListener('click', () => {
      if (!state.quiz) return;
      state.quiz.hideZh = !state.quiz.hideZh;
      $('btn-toggle-zh').classList.toggle('active', state.quiz.hideZh);
      $('btn-toggle-zh').textContent = state.quiz.hideZh ? '顯翻譯' : '隱翻譯';
      document.querySelectorAll('.sentence-zh').forEach(el => el.classList.toggle('zh-hidden', state.quiz.hideZh));
    });

    $('btn-quiz-theme').addEventListener('click', () => {
      const idx = THEME_ORDER.indexOf(state.prefs.theme);
      state.prefs.theme = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
      savePrefs();
      applyThemeAndFont();
    });

    $('btn-quiz-layout').addEventListener('click', () => {
      if (!state.quiz) return;
      state.quiz.activeLayout = state.quiz.activeLayout === 'lr' ? 'tb' : 'lr';
      applyQuizLayout();
    });

    $('btn-fullscreen').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    $('btn-back-setup').addEventListener('click', exitQuizToSetup);
    $('btn-submit-page').addEventListener('click', submitCurrentPage);
    $('btn-return-wrong').addEventListener('click', returnWrongCards);
    $('btn-next-page').addEventListener('click', goNextPage);

    // Finish Modal
    $('btn-finish-cert').addEventListener('click', () => {
      closeModal('modal-finish');
      if (state.lastFinishedRecord) openSingleCert(state.lastFinishedRecord);
    });
    $('btn-finish-retry').addEventListener('click', () => {
      closeModal('modal-finish');
      startQuiz();
    });
    $('btn-finish-home').addEventListener('click', () => {
      closeModal('modal-finish');
      exitQuizToSetup();
    });

    // Cert Download
    $('btn-download-cert').addEventListener('click', () => {
      const canvas = $('cert-canvas');
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = canvas.dataset.filename || '英語學習證明.png';
      a.click();
      showToast('證書已下載！');
    });

    // Custom Lesson Import
    $('btn-open-import').addEventListener('click', () => openModal('modal-import-lesson'));
    $('btn-save-custom-lesson').addEventListener('click', saveCustomLesson);

    // Generic modal close
    document.querySelectorAll('[data-close]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });
    document.querySelectorAll('.modal-backdrop').forEach(bd => {
      bd.addEventListener('click', e => {
        if (e.target === bd) bd.classList.add('hidden');
      });
    });
  }

  /* ==================== INIT ==================== */
  function init() {
    loadStorage();
    initBaseUrlInput();
    populateLessonSelect();
    applyThemeAndFont();
    renderStudentBar();
    bindEvents();
    applyUrlParams();
    updateQrPreview();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
