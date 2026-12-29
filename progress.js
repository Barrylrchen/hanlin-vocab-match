/* 115 翰林國一英文闖關單元 — 共用進度、星星系統與 StageHost 介面 */
(function (global) {
  'use strict';

  const STARS_KEY = 'hanlin_vm_stars_v1';
  const STAGES = ['vocab', 'listening', 'speaking', 'sentence'];
  const DIFF_LABELS = { basic: '基礎', advanced: '進階', hard: '困難' };

  function getStudentPrefix() {
    try {
      const raw = localStorage.getItem('hanlin_vm_student_v1');
      if (!raw) return 'guest';
      const s = JSON.parse(raw);
      return `${s.cls || ''}|${s.seat || ''}|${s.name || 'guest'}`;
    } catch (_) {
      return 'guest';
    }
  }

  function loadAllStars() {
    try {
      return JSON.parse(localStorage.getItem(STARS_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function saveAllStars(map) {
    try {
      localStorage.setItem(STARS_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  function getStageProgress(lessonId, stageId) {
    const all = loadAllStars();
    const stu = getStudentPrefix();
    const entry = all[stu]?.[lessonId]?.[stageId];
    if (!entry) {
      return { bestStars: 0, byDiff: { basic: 0, advanced: 0, hard: 0 } };
    }
    return {
      bestStars: entry.bestStars || 0,
      byDiff: Object.assign({ basic: 0, advanced: 0, hard: 0 }, entry.byDiff || {})
    };
  }

  function getLessonTotalStars(lessonId) {
    return STAGES.reduce((sum, st) => sum + getStageProgress(lessonId, st).bestStars, 0);
  }

  function getGrandTotalStars(lessonIds) {
    return (lessonIds || []).reduce((sum, id) => sum + getLessonTotalStars(id), 0);
  }

  function calcStars(correct, total) {
    if (!total || total <= 0) return 0;
    const pct = correct / total;
    if (pct >= 1) return 3;
    if (pct >= 0.8) return 2;
    if (pct >= 0.6) return 1;
    return 0;
  }

  function renderStarsText(count, max) {
    const m = max || 3;
    let out = '';
    for (let i = 0; i < m; i++) out += i < count ? '⭐' : '☆';
    return out;
  }

  /* 清理課本原版例句：填入正確答案並移除對話人名（如 "Brian: ... Anna: ..."），
   * 保留含目標單字的乾淨單句，確保 100% 符合課本進度且適合聽力／口說／造句！
   */
  function cleanTextbookSentence(item) {
    const targetWord = item.answerInSentence || item.word || '';
    const raw = String(item.sentence || '');
    const rawZh = String(item.sentenceZh || '');
    if (!raw) return { en: '', zh: rawZh, targetWord };

    const filled = raw.replace('{{ans}}', targetWord).trim();

    // If dialogue has "Name: ... Name2: ...", pick the utterance containing the targetWord
    const speakerRegex = /(?:^|\s)([A-Z][a-zA-Z.]*(?:\s+[A-Z][a-zA-Z.]*)?):\s+/g;
    if (speakerRegex.test(filled)) {
      const parts = filled.split(/(?=(?:^|\s)[A-Z][a-zA-Z.]*(?:\s+[A-Z][a-zA-Z.]*)?:\s+)/).map(s => s.trim()).filter(Boolean);
      const zhParts = rawZh.split(/(?=(?:^|\s)[\u4e00-\u9fffA-Za-z]+：)/).map(s => s.trim()).filter(Boolean);
      const lowerTarget = targetWord.toLowerCase();
      let pickIdx = parts.findIndex(p => p.toLowerCase().includes(lowerTarget));
      if (pickIdx < 0) pickIdx = 0;
      const chosenEn = parts[pickIdx].replace(/^[A-Z][a-zA-Z.]*(?:\s+[A-Z][a-zA-Z.]*)?:\s+/, '').trim();
      const chosenZh = (zhParts[pickIdx] || rawZh).replace(/^[\u4e00-\u9fffA-Za-z]+：\s*/, '').trim();
      return { en: chosenEn, zh: chosenZh, targetWord };
    }

    return { en: filled, zh: rawZh, targetWord };
  }

  function saveStageResult(payload) {
    const { lessonId, stageId, diff, correct, total } = payload;
    const stars = calcStars(correct, total);
    const pct = total ? Math.round((correct / total) * 100) : 0;

    const all = loadAllStars();
    const stu = getStudentPrefix();
    if (!all[stu]) all[stu] = {};
    if (!all[stu][lessonId]) all[stu][lessonId] = {};
    if (!all[stu][lessonId][stageId]) {
      all[stu][lessonId][stageId] = { bestStars: 0, byDiff: { basic: 0, advanced: 0, hard: 0 } };
    }
    const rec = all[stu][lessonId][stageId];
    const prevBest = rec.bestStars || 0;
    const diffKey = (diff === 'advanced' || diff === 'hard') ? diff : 'basic';
    rec.byDiff[diffKey] = Math.max(rec.byDiff[diffKey] || 0, stars);
    rec.bestStars = Math.max(prevBest, stars);
    saveAllStars(all);

    // Notify app.js to log into history & refresh lobby stars
    if (typeof global.__onStageCompleted === 'function') {
      global.__onStageCompleted(Object.assign({}, payload, { stars, pct }));
    }
    return { stars, isNewBest: stars > prevBest, pct };
  }

  global.StageHost = {
    STAGES,
    DIFF_LABELS,
    getStageProgress,
    getLessonTotalStars,
    getGrandTotalStars,
    calcStars,
    renderStarsText,
    cleanTextbookSentence,
    saveStageResult,
    // Wired by app.js on init:
    speak: (text, opts) => global.__hostSpeak && global.__hostSpeak(text, opts),
    stopAudio: () => global.__hostStopAudio && global.__hostStopAudio(),
    playTone: ok => global.__hostPlayTone && global.__hostPlayTone(ok),
    showToast: msg => global.__hostShowToast && global.__hostShowToast(msg),
    getVisualHtml: word => (global.__hostGetVisualHtml ? global.__hostGetVisualHtml(word) : ''),
    returnToLobby: () => global.__hostReturnToLobby && global.__hostReturnToLobby(),
    shuffle: arr => {
      const a = arr.slice();
      for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
      }
      return a;
    },
    escHtml: s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  };
})(window);
