/* 115 翰林國一英文闖關單元 — 關卡 4：造句積木 (Sentence Builder Stage) */
(function (global) {
  'use strict';

  const STAGE_ID = 'sentence';
  const STAGE_LABEL = '造句積木';
  const DIFF_LABELS = { basic: '基礎', advanced: '進階', hard: '困難' };
  const MAX_QUESTIONS = 8;
  const FALLBACK_DISTRACTORS = ['happy', 'school', 'friend', 'today', 'very', 'park', 'book', 'nice', 'apple', 'table'];

  let audioCtx = null;

  function getHost() {
    const h = global.StageHost || {};
    return {
      DIFF_LABELS: h.DIFF_LABELS || DIFF_LABELS,
      cleanTextbookSentence: h.cleanTextbookSentence || function (item) {
        const targetWord = item.answerInSentence || item.word || '';
        const en = String(item.sentence || '').replace('{{ans}}', targetWord).trim();
        return { en, zh: String(item.sentenceZh || ''), targetWord };
      },
      speak: typeof h.speak === 'function' ? h.speak : function () {},
      stopAudio: typeof h.stopAudio === 'function' ? h.stopAudio : function () {},
      playTone: typeof h.playTone === 'function' ? h.playTone : function () {},
      showToast: typeof h.showToast === 'function' ? h.showToast : function () {},
      getVisualHtml: typeof h.getVisualHtml === 'function' ? h.getVisualHtml : function () { return ''; },
      saveStageResult: typeof h.saveStageResult === 'function'
        ? h.saveStageResult
        : function (p) { return { stars: 0, isNewBest: false, pct: p && p.total ? Math.round((p.correct / p.total) * 100) : 0 }; },
      renderStarsText: typeof h.renderStarsText === 'function'
        ? h.renderStarsText
        : function (count, max) {
            const m = max || 3;
            let out = '';
            for (let i = 0; i < m; i++) out += i < count ? '⭐' : '☆';
            return out;
          },
      returnToLobby: typeof h.returnToLobby === 'function' ? h.returnToLobby : function () {},
      shuffle: typeof h.shuffle === 'function'
        ? h.shuffle
        : function (arr) {
            const a = arr.slice();
            for (let i = a.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              [a[i], a[j]] = [a[j], a[i]];
            }
            return a;
          },
      escHtml: typeof h.escHtml === 'function'
        ? h.escHtml
        : function (s) {
            return String(s || '').replace(/[&<>"']/g, function (c) {
              return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
            });
          }
    };
  }

  /* Subtle tactile click sound for block taps (safe on iPad/desktop, zero network lag) */
  function playTapCue(pitch) {
    try {
      const Ctx = global.AudioContext || global.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(function () {});
      }
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(pitch || 520, audioCtx.currentTime);
      gain.gain.setValueAtTime(0.05, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.06);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.065);
    } catch (_) {}
  }

  /* Inject minimal (:where) helper styles for sentence-specific sub-elements not covered by styles.css */
  function ensureFallbackStyles() {
    if (document.getElementById('sentence-stage-fallback-css')) return;
    const style = document.createElement('style');
    style.id = 'sentence-stage-fallback-css';
    style.textContent = `
      :where(.sentence-prompt-content) {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      :where(.sentence-prompt-head) {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      :where(.sentence-keyword-wrap) {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      :where(.sentence-keyword-badge) {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 12px;
        border-radius: 999px;
        background: var(--primary-soft, #dbeafe);
        color: var(--primary, #2563eb);
        font-weight: 700;
        font-size: 0.9em;
        border: 1px solid var(--border-color, #93c5fd);
      }
      :where(.sentence-zh-row) {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 10px;
        font-size: 1.08em;
        font-weight: 700;
        color: var(--text-main, #0f172a);
      }
      :where(.sentence-cue-pill) {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 11px;
        border-radius: 999px;
        background: var(--accent-soft, #ffedd5);
        color: var(--accent, #c2410c);
        border: 1px solid var(--border-color, #fdba74);
        font-size: 0.86em;
        font-weight: 700;
      }
      :where(.sentence-hard-warn) {
        padding: 7px 11px;
        border-radius: 10px;
        background: #fff7e0;
        border: 1px solid #f0c36d;
        color: #7c5200;
        font-size: 0.88em;
        font-weight: 700;
      }
      :where(.sentence-section-label) {
        font-size: 0.86em;
        font-weight: 700;
        color: var(--text-muted, #64748b);
        margin-bottom: -6px;
      }
      :where(.sentence-answer-tray.is-empty) {
        justify-content: center;
      }
      :where(.sentence-tray-placeholder) {
        color: var(--text-muted, #64748b);
        font-size: 0.94em;
        font-weight: 600;
        text-align: center;
        user-select: none;
      }
      :where(.block-chip) {
        min-height: 44px;
        touch-action: manipulation;
        user-select: none;
        -webkit-tap-highlight-color: transparent;
      }
      :where(.block-chip.is-first-cue) {
        border-color: var(--accent, #f97316);
        background: var(--accent-soft, #ffedd5);
        box-shadow: 0 0 0 3px rgba(249, 115, 22, 0.2);
      }
      :where(.sentence-answer-tray.is-correct .block-chip.in-tray) {
        background: var(--ok-border, #16a34a);
        border-color: var(--ok-text, #14532d);
        color: #ffffff;
        box-shadow: none;
        cursor: default;
      }
      :where(.sentence-answer-tray.is-wrong .block-chip.in-tray) {
        background: var(--err-border, #e11d48);
        border-color: var(--err-text, #881337);
        color: #ffffff;
        box-shadow: none;
      }
      :where(.stage-actions-left), :where(.stage-actions-right) {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      :where(.stage-finish .finish-summary) {
        width: 100%;
        max-width: 520px;
      }
      @media (max-width: 640px) {
        :where(.sentence-prompt-box) { flex-direction: column; align-items: stretch; }
        :where(.block-chip) { padding: 8px 13px; font-size: 0.98em; }
        :where(.stage-actions) { flex-direction: column; align-items: stretch; }
        :where(.stage-actions-left), :where(.stage-actions-right) { justify-content: center; }
      }
    `;
    document.head.appendChild(style);
  }

  function normalizeWordKey(tok) {
    return String(tok || '')
      .replace(/^[("'“‘]+/, '')
      .replace(/[.,?!;:"'”’)]+$/, '')
      .toLowerCase();
  }

  function pickDistractorWord(lessonItems, targetItem, tokens, host) {
    const usedWords = new Set(tokens.map(normalizeWordKey));
    usedWords.add(normalizeWordKey(targetItem.word));
    if (targetItem.answerInSentence) {
      usedWords.add(normalizeWordKey(targetItem.answerInSentence));
    }

    const candidates = [];
    (lessonItems || []).forEach(function (other) {
      if (!other || other === targetItem || (other.id && targetItem.id && other.id === targetItem.id && other.word === targetItem.word)) {
        return;
      }
      const raw = String(other.answerInSentence || other.word || '').trim();
      if (!raw || /\s|\.\.\.|[()/]/.test(raw)) return;
      const cleaned = raw.replace(/[.!?]+$/g, '').trim();
      if (cleaned.length < 2 || /\./.test(cleaned)) return;
      if (usedWords.has(cleaned.toLowerCase())) return;
      candidates.push(cleaned);
    });

    if (candidates.length > 0) {
      return host.shuffle(candidates)[0];
    }

    const fallback = FALLBACK_DISTRACTORS.filter(function (w) {
      return !usedWords.has(w.toLowerCase());
    });
    return fallback.length > 0 ? host.shuffle(fallback)[0] : 'apple';
  }

  function shuffleBlocksDistinct(blocks, targetTokens, host) {
    let shuffled = host.shuffle(blocks);
    if (targetTokens.length > 1) {
      const targetStr = targetTokens.join(' ');
      for (let attempt = 0; attempt < 6; attempt++) {
        const nonDistStr = shuffled
          .filter(function (b) { return !b.isDistractor; })
          .map(function (b) { return b.text; })
          .join(' ');
        if (nonDistStr !== targetStr) break;
        shuffled = host.shuffle(blocks);
      }
    }
    return shuffled;
  }

  function buildQuestions(lesson, diff, host) {
    const items = Array.isArray(lesson && lesson.items) ? lesson.items : [];
    const pool = [];

    items.forEach(function (item) {
      if (!item) return;
      const cleaned = host.cleanTextbookSentence(item);
      const en = String((cleaned && cleaned.en) || '').trim();
      if (!en) return;
      const tokens = en.split(/\s+/).filter(Boolean);
      if (tokens.length < 3 || tokens.length > 14) return;

      const zh = String((cleaned && cleaned.zh) || item.sentenceZh || '').trim();
      pool.push({
        item: item,
        en: en,
        zh: zh,
        tokens: tokens
      });
    });

    let selected;
    if (diff === 'basic') {
      const shortPool = host.shuffle(pool.filter(function (q) { return q.tokens.length <= 8; }));
      const longPool = host.shuffle(pool.filter(function (q) { return q.tokens.length > 8; }));
      selected = shortPool.concat(longPool).slice(0, MAX_QUESTIONS);
    } else {
      selected = host.shuffle(pool).slice(0, MAX_QUESTIONS);
    }

    return selected.map(function (q, qIdx) {
      const rawBlocks = q.tokens.map(function (text, idx) {
        return {
          id: 'q' + qIdx + '_b' + idx,
          text: text,
          isDistractor: false
        };
      });

      if (diff === 'hard') {
        const distractorText = pickDistractorWord(items, q.item, q.tokens, host);
        rawBlocks.push({
          id: 'q' + qIdx + '_dist',
          text: distractorText,
          isDistractor: true
        });
      }

      const bankBlocks = shuffleBlocksDistinct(rawBlocks, q.tokens, host);
      const blockById = {};
      bankBlocks.forEach(function (b) { blockById[b.id] = b; });

      return {
        item: q.item,
        en: q.en,
        zh: q.zh,
        tokens: q.tokens,
        bankBlocks: bankBlocks,
        blockById: blockById,
        placedIds: [],
        attempts: 0,
        solved: false,
        firstTry: false,
        trayStatus: 'idle',
        feedbackMsg: '',
        feedbackKind: '',
        zhRevealed: diff !== 'hard'
      };
    });
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.floor(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function start(lesson, diff, containerEl) {
    if (!containerEl) return;
    ensureFallbackStyles();

    const host = getHost();
    host.stopAudio();

    const activeDiff = (diff === 'advanced' || diff === 'hard') ? diff : 'basic';
    const safeLesson = lesson || { id: 'custom', title: '課別練習', shortTitle: '練習', items: [] };
    const questions = buildQuestions(safeLesson, activeDiff, host);

    const state = {
      lesson: safeLesson,
      diff: activeDiff,
      questions: questions,
      qIndex: 0,
      firstTryCorrect: 0,
      startTime: Date.now(),
      finished: false
    };

    function renderTopbarHtml() {
      const esc = host.escHtml;
      const diffLabel = host.DIFF_LABELS[state.diff] || DIFF_LABELS[state.diff];
      const total = state.questions.length;
      const currentNum = total ? Math.min(state.qIndex + 1, total) : 0;

      const diffs = [
        { id: 'basic', label: '基礎' },
        { id: 'advanced', label: '進階' },
        { id: 'hard', label: '困難' }
      ];

      return `
        <header class="stage-topbar">
          <div class="topbar-left">
            <span class="pill pill-primary">${esc(state.lesson.shortTitle || state.lesson.title || '課別')}</span>
            <span class="pill pill-accent">✍️ ${STAGE_LABEL}・${esc(diffLabel)}</span>
            ${total ? `<span class="stat-pill">第 ${currentNum} / ${total} 題</span>` : ''}
            ${total ? `<span class="stat-pill score-pill">首對 ${state.firstTryCorrect} / ${total}</span>` : ''}
          </div>
          <div class="topbar-right">
            ${diffs.map(function (d) {
              return `<button type="button" class="tool-btn${d.id === state.diff ? ' active' : ''}" data-action="switch-diff" data-diff="${d.id}" aria-pressed="${d.id === state.diff ? 'true' : 'false'}">${d.label}</button>`;
            }).join('')}
            <button type="button" class="tool-btn btn-danger-soft" data-action="lobby">回闖關大廳</button>
          </div>
        </header>
      `;
    }

    function renderEmptyState() {
      containerEl.innerHTML = `
        <div class="stage-shell stage-sentence">
          ${renderTopbarHtml()}
          <main class="stage-body">
            <div class="stage-card">
              <p class="muted-note">此課別目前沒有適合造句積木的 3～14 字課本例句，請選擇其他課別或返回大廳。</p>
              <div class="stage-actions">
                <button type="button" class="btn btn-primary" data-action="lobby">🗺️ 回闖關大廳</button>
              </div>
            </div>
          </main>
        </div>
      `;
      bindShellEvents();
    }

    function renderQuestion() {
      if (!state.questions.length) {
        renderEmptyState();
        return;
      }
      if (state.finished || state.qIndex >= state.questions.length) {
        renderFinish();
        return;
      }

      const esc = host.escHtml;
      const q = state.questions[state.qIndex];
      const total = state.questions.length;
      const pct = Math.round(((state.qIndex + (q.solved ? 1 : 0)) / total) * 100);
      const visualHtml = host.getVisualHtml(q.item.word) || '';

      const trayEmpty = q.placedIds.length === 0;
      const trayClass = 'sentence-answer-tray'
        + (trayEmpty ? ' is-empty' : '')
        + (q.trayStatus === 'correct' ? ' is-correct' : q.trayStatus === 'wrong' ? ' is-wrong' : '');

      const placedHtml = trayEmpty
        ? `<span class="sentence-tray-placeholder">點擊下方單字積木，依序排出正確句子</span>`
        : q.placedIds.map(function (bid, pos) {
            const blk = q.blockById[bid];
            if (!blk) return '';
            return `<button type="button" class="block-chip in-tray" data-action="remove-block" data-pos="${pos}" ${q.solved ? 'disabled' : ''} aria-label="退回單字 ${esc(blk.text)}">${esc(blk.text)}</button>`;
          }).join('');

      const firstCueTarget = (state.diff === 'basic' && q.placedIds.length === 0) ? q.tokens[0] : null;
      let firstCueHighlighted = false;

      const bankHtml = q.bankBlocks.map(function (blk) {
        const isUsed = q.placedIds.indexOf(blk.id) !== -1;
        let isCue = false;
        if (firstCueTarget && !isUsed && !firstCueHighlighted && !blk.isDistractor && blk.text === firstCueTarget) {
          isCue = true;
          firstCueHighlighted = true;
        }
        const cls = 'block-chip'
          + (isUsed ? ' used' : '')
          + (isCue ? ' is-first-cue' : '');
        return `<button type="button" class="${cls}" data-action="pick-block" data-id="${esc(blk.id)}" ${(isUsed || q.solved) ? 'disabled aria-disabled="true"' : ''}>${esc(blk.text)}</button>`;
      }).join('');

      const zhText = q.zh || (q.item.zh ? '關鍵字義：' + q.item.zh : '請點擊🔊聽句子示範並重組');

      let zhSectionHtml = '';
      if (state.diff === 'hard') {
        zhSectionHtml = `
          <div class="sentence-hard-warn">⚠️ 本關混入 1 塊多餘的干擾積木，小心別被騙囉！</div>
          <div class="sentence-zh-row">
            <button type="button" class="btn btn-outline btn-sm" data-action="toggle-zh">
              ${q.zhRevealed ? '🙈 隱藏中文提示' : '👁️ 偷看中文提示'}
            </button>
            ${q.zhRevealed ? `<span>${esc(zhText)}</span>` : `<span class="muted-note">挑戰不看翻譯聽音拼句！</span>`}
          </div>
        `;
      } else {
        zhSectionHtml = `
          <div class="sentence-zh-row">
            <span>${esc(zhText)}</span>
            ${state.diff === 'basic' ? `<span class="sentence-cue-pill">💡 首字提示：${esc(q.tokens[0])}</span>` : ''}
          </div>
        `;
      }

      const feedbackHtml = q.feedbackMsg
        ? `<div class="stage-feedback-box ${q.feedbackKind === 'ok' ? 'ok' : q.feedbackKind === 'err' ? 'err' : 'info'}" role="status" aria-live="polite">${esc(q.feedbackMsg)}</div>`
        : '';

      const isLast = state.qIndex === total - 1;

      containerEl.innerHTML = `
        <div class="stage-shell stage-sentence">
          ${renderTopbarHtml()}
          <main class="stage-body">
            <div class="stage-progress stage-progress-bar" aria-label="答題進度 ${pct}%">
              <div class="stage-progress-fill" style="width:${pct}%"></div>
            </div>
            <section class="stage-card">
              <div class="sentence-prompt-box">
                ${visualHtml}
                <div class="sentence-prompt-content">
                  <div class="sentence-prompt-head">
                    <div class="sentence-keyword-wrap">
                      <span class="sentence-keyword-badge">本題核心單字：${esc(q.item.word)}</span>
                      ${q.item.pos ? `<span class="muted-note">${esc(q.item.pos)}</span>` : ''}
                    </div>
                    <button type="button" class="btn btn-soft btn-sm" data-action="speak-sentence">🔊 聽整句示範</button>
                  </div>
                  ${zhSectionHtml}
                </div>
              </div>

              <div class="sentence-section-label">答案組句區（點擊已放入積木可退回）</div>
              <div class="${trayClass}" aria-label="答案組句區">
                ${placedHtml}
              </div>

              <div class="sentence-section-label">單字積木區（共 ${q.bankBlocks.length} 塊積木${state.diff === 'hard' ? '，含 1 塊干擾詞' : ''}）</div>
              <div class="sentence-blocks-bank" aria-label="單字積木區">
                ${bankHtml}
              </div>

              ${feedbackHtml}

              <div class="stage-actions">
                <div class="stage-actions-left">
                  <button type="button" class="btn btn-soft" data-action="hint-next" ${q.solved ? 'disabled' : ''}>💡 提示下一個字</button>
                  <button type="button" class="btn btn-outline" data-action="reset-tray" ${(q.solved || trayEmpty) ? 'disabled' : ''}>🔄 全部重排</button>
                </div>
                <div class="stage-actions-right">
                  ${q.solved
                    ? `<button type="button" class="btn btn-primary" data-action="next-question">${isLast ? '🏆 看結算成績 →' : '下一題 →'}</button>`
                    : `<button type="button" class="btn btn-primary" data-action="check-sentence" ${trayEmpty ? 'disabled' : ''}>✓ 檢查句子</button>`
                  }
                </div>
              </div>
            </section>
          </main>
        </div>
      `;

      bindShellEvents();
    }

    function renderFinish() {
      state.finished = true;
      host.stopAudio();

      const total = state.questions.length;
      const seconds = Math.max(1, Math.round((Date.now() - state.startTime) / 1000));
      const res = host.saveStageResult({
        lessonId: state.lesson.id,
        lessonShort: state.lesson.shortTitle || state.lesson.title,
        lessonTitle: state.lesson.title,
        stageId: STAGE_ID,
        stageLabel: STAGE_LABEL,
        diff: state.diff,
        correct: state.firstTryCorrect,
        total: total,
        seconds: seconds
      });

      const stars = (res && typeof res.stars === 'number') ? res.stars : 0;
      const pct = (res && typeof res.pct === 'number') ? res.pct : (total ? Math.round((state.firstTryCorrect / total) * 100) : 0);
      const starsText = host.renderStarsText(stars, 3);
      const esc = host.escHtml;
      const diffLabel = host.DIFF_LABELS[state.diff] || DIFF_LABELS[state.diff];

      let praise = '繼續練習，會越來越熟練喔！';
      if (stars === 3) praise = '太厲害了！全對滿星通關！';
      else if (stars === 2) praise = '表現很棒！差一點就滿星囉！';
      else if (stars === 1) praise = '順利過關！再挑戰一次衝高分吧！';

      containerEl.innerHTML = `
        <div class="stage-shell stage-sentence">
          ${renderTopbarHtml()}
          <main class="stage-body">
            <div class="stage-progress stage-progress-bar">
              <div class="stage-progress-fill" style="width:100%"></div>
            </div>
            <section class="stage-card">
              <div class="stage-finish">
                <div class="stage-finish-stars" aria-label="獲得 ${stars} 顆星">${starsText}</div>
                <h2>🎉 ${STAGE_LABEL}（${esc(diffLabel)}）完成！</h2>
                <p class="muted-note">${esc(praise)}${res && res.isNewBest ? ' 🏆 刷新最高星數紀錄！' : ''}</p>
                <div class="finish-summary">
                  <div class="finish-stat">
                    <div class="val">${state.firstTryCorrect} / ${total}</div>
                    <div class="lbl">一次答對題數</div>
                  </div>
                  <div class="finish-stat">
                    <div class="val">${pct}%</div>
                    <div class="lbl">首對正確率</div>
                  </div>
                  <div class="finish-stat">
                    <div class="val">${total} 題</div>
                    <div class="lbl">完成課本句子</div>
                  </div>
                  <div class="finish-stat">
                    <div class="val">${formatDuration(seconds)}</div>
                    <div class="lbl">作答總耗時</div>
                  </div>
                </div>
                <div class="stage-actions">
                  <button type="button" class="btn btn-outline" data-action="retry">🔄 再挑戰一次</button>
                  <button type="button" class="btn btn-primary" data-action="lobby">🗺️ 回闖關大廳</button>
                </div>
              </div>
            </section>
          </main>
        </div>
      `;

      bindShellEvents();
    }

    function handlePickBlock(blockId) {
      const q = state.questions[state.qIndex];
      if (!q || q.solved) return;
      if (!q.blockById[blockId] || q.placedIds.indexOf(blockId) !== -1) return;

      q.placedIds.push(blockId);
      q.trayStatus = 'idle';
      q.feedbackMsg = '';
      q.feedbackKind = '';
      playTapCue(560);
      renderQuestion();
    }

    function handleRemoveBlock(pos) {
      const q = state.questions[state.qIndex];
      if (!q || q.solved) return;
      if (pos < 0 || pos >= q.placedIds.length) return;

      q.placedIds.splice(pos, 1);
      q.trayStatus = 'idle';
      q.feedbackMsg = '';
      q.feedbackKind = '';
      playTapCue(390);
      renderQuestion();
    }

    function handleHintNext() {
      const q = state.questions[state.qIndex];
      if (!q || q.solved) return;

      let mismatchIdx = -1;
      for (let i = 0; i < q.placedIds.length; i++) {
        const blk = q.blockById[q.placedIds[i]];
        if (!blk || i >= q.tokens.length || blk.text !== q.tokens[i]) {
          mismatchIdx = i;
          break;
        }
      }

      if (mismatchIdx !== -1) {
        q.placedIds = q.placedIds.slice(0, mismatchIdx);
        const nextWord = q.tokens[mismatchIdx];
        const candidate = findUnusedMatchingBlock(q, nextWord);
        if (candidate) q.placedIds.push(candidate.id);
        q.trayStatus = 'idle';
        q.feedbackMsg = '已自動退回不正確的積木，並幫你排好第 ' + (mismatchIdx + 1) + ' 個字！';
        q.feedbackKind = 'info';
        playTapCue(620);
        renderQuestion();
        return;
      }

      if (q.placedIds.length >= q.tokens.length) {
        host.showToast('全部積木都排對位置囉，快按「✓ 檢查句子」吧！');
        return;
      }

      const nextIdx = q.placedIds.length;
      const targetWord = q.tokens[nextIdx];
      const match = findUnusedMatchingBlock(q, targetWord);
      if (match) {
        q.placedIds.push(match.id);
        q.trayStatus = 'idle';
        q.feedbackMsg = '💡 已提示第 ' + (nextIdx + 1) + ' 個字：「' + targetWord + '」';
        q.feedbackKind = 'info';
        playTapCue(620);
        renderQuestion();
      }
    }

    function findUnusedMatchingBlock(q, wordText) {
      let fallback = null;
      for (let i = 0; i < q.bankBlocks.length; i++) {
        const blk = q.bankBlocks[i];
        if (q.placedIds.indexOf(blk.id) !== -1) continue;
        if (blk.text === wordText) {
          if (!blk.isDistractor) return blk;
          if (!fallback) fallback = blk;
        }
      }
      return fallback;
    }

    function handleResetTray() {
      const q = state.questions[state.qIndex];
      if (!q || q.solved || q.placedIds.length === 0) return;
      q.placedIds = [];
      q.trayStatus = 'idle';
      q.feedbackMsg = '';
      q.feedbackKind = '';
      playTapCue(360);
      renderQuestion();
    }

    function handleCheckSentence() {
      const q = state.questions[state.qIndex];
      if (!q || q.solved || q.placedIds.length === 0) return;

      const placedTexts = q.placedIds.map(function (id) {
        return q.blockById[id] ? q.blockById[id].text : '';
      });

      const isCorrect = placedTexts.length === q.tokens.length &&
        placedTexts.every(function (txt, idx) { return txt === q.tokens[idx]; });

      if (isCorrect) {
        if (q.attempts === 0) {
          q.firstTry = true;
          state.firstTryCorrect++;
        }
        q.attempts++;
        q.solved = true;
        q.trayStatus = 'correct';
        q.feedbackMsg = '🎉 太棒了！句子完全正確：' + q.en;
        q.feedbackKind = 'ok';
        host.playTone(true);
        renderQuestion();
        const speakBtn = containerEl.querySelector('[data-action="speak-sentence"]');
        host.speak(q.en, { btnEl: speakBtn });
      } else {
        q.attempts++;
        q.trayStatus = 'wrong';
        q.feedbackMsg = '語序還差一點點喔！點積木可退回調整，或按「💡 提示下一個字」';
        q.feedbackKind = 'err';
        host.playTone(false);
        renderQuestion();
      }
    }

    function bindShellEvents() {
      const buttons = containerEl.querySelectorAll('[data-action]');
      buttons.forEach(function (btn) {
        btn.addEventListener('click', function () {
          const action = btn.dataset.action;
          if (action === 'lobby') {
            host.stopAudio();
            host.returnToLobby();
          } else if (action === 'switch-diff') {
            const newDiff = btn.dataset.diff;
            if (newDiff && newDiff !== state.diff) {
              host.stopAudio();
              start(state.lesson, newDiff, containerEl);
            }
          } else if (action === 'retry') {
            host.stopAudio();
            start(state.lesson, state.diff, containerEl);
          } else if (action === 'speak-sentence') {
            const q = state.questions[state.qIndex];
            if (q) host.speak(q.en, { btnEl: btn });
          } else if (action === 'toggle-zh') {
            const q = state.questions[state.qIndex];
            if (q) {
              q.zhRevealed = !q.zhRevealed;
              renderQuestion();
            }
          } else if (action === 'pick-block') {
            handlePickBlock(btn.dataset.id);
          } else if (action === 'remove-block') {
            handleRemoveBlock(parseInt(btn.dataset.pos, 10));
          } else if (action === 'hint-next') {
            handleHintNext();
          } else if (action === 'reset-tray') {
            handleResetTray();
          } else if (action === 'check-sentence') {
            handleCheckSentence();
          } else if (action === 'next-question') {
            host.stopAudio();
            state.qIndex++;
            if (state.qIndex >= state.questions.length) {
              renderFinish();
            } else {
              renderQuestion();
            }
          }
        });
      });
    }

    renderQuestion();
  }

  global.SentenceStage = {
    start: start
  };
})(window);
