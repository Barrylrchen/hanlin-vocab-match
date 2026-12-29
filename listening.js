/* 115 翰林國一英文闖關單元 — Stage 2：聽力挑戰 (listening.js) */
(function (global) {
  'use strict';

  const MAX_QUESTIONS = 10;

  let activeSessionId = 0;
  let autoPlayTimer = null;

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

  function normalizeDiff(diff) {
    return (diff === 'advanced' || diff === 'hard') ? diff : 'basic';
  }

  function getDiffLabel(diff) {
    const labels = host().DIFF_LABELS || { basic: '基礎', advanced: '進階', hard: '困難' };
    return labels[diff] || labels.basic;
  }

  function clearAutoPlay() {
    if (autoPlayTimer) {
      clearTimeout(autoPlayTimer);
      autoPlayTimer = null;
    }
  }

  function stopAudioSafe() {
    clearAutoPlay();
    if (typeof host().stopAudio === 'function') {
      host().stopAudio();
    }
  }

  function speakSafe(text, opts) {
    if (!text) return;
    if (typeof host().speak === 'function') {
      host().speak(text, opts || { rate: 1 });
    }
  }

  function playToneSafe(ok) {
    if (typeof host().playTone === 'function') {
      host().playTone(ok);
    }
  }

  function getVisualHtmlSafe(word) {
    if (typeof host().getVisualHtml === 'function') {
      return host().getVisualHtml(word) || '';
    }
    return '';
  }

  function cleanSentenceSafe(item) {
    if (typeof host().cleanTextbookSentence === 'function') {
      return host().cleanTextbookSentence(item);
    }
    const targetWord = item.answerInSentence || item.word || '';
    const en = String(item.sentence || '').replace('{{ans}}', targetWord).trim();
    return { en, zh: String(item.sentenceZh || ''), targetWord };
  }

  function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function sentenceContainsWord(sentence, word) {
    const s = String(sentence || '');
    const w = String(word || '').trim();
    if (!s || !w) return false;
    try {
      const re = new RegExp('(?:^|[^a-zA-Z])' + escapeRegex(w) + '(?:$|[^a-zA-Z])', 'i');
      return re.test(s);
    } catch (_) {
      return s.toLowerCase().includes(w.toLowerCase());
    }
  }

  function highlightTargetInSentence(sentence, targetWord) {
    const s = String(sentence || '');
    const w = String(targetWord || '').trim();
    if (!s) return '';
    if (!w) return esc(s);
    try {
      const re = new RegExp('(' + escapeRegex(w) + ')', 'i');
      const m = re.exec(s);
      if (!m) return esc(s);
      const before = s.slice(0, m.index);
      const match = m[0];
      const after = s.slice(m.index + match.length);
      return esc(before) +
        '<mark style="background:var(--primary-soft);color:var(--primary);padding:0 4px;border-radius:5px;font-weight:800;">' +
        esc(match) +
        '</mark>' +
        esc(after);
    } catch (_) {
      return esc(s);
    }
  }

  function formatDuration(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    if (s < 60) return `${s} 秒`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m} 分 ${r} 秒`;
  }

  function buildOptions(targetItem, targetClean, allItems, diff) {
    const others = shuffle(allItems.filter(it => it !== targetItem && it.id !== targetItem.id));

    if (diff === 'basic') {
      const targetWordKey = String(targetItem.word || '').trim().toLowerCase();
      const targetOpt = {
        main: targetItem.word || '',
        sub: [targetItem.pos, targetItem.zh].filter(Boolean).join(' '),
        isTarget: true
      };
      const usedWords = new Set([targetWordKey]);
      const distractors = [];
      for (const cand of others) {
        const key = String(cand.word || '').trim().toLowerCase();
        if (!key || usedWords.has(key)) continue;
        usedWords.add(key);
        distractors.push({
          main: cand.word || '',
          sub: [cand.pos, cand.zh].filter(Boolean).join(' '),
          isTarget: false
        });
        if (distractors.length >= 3) break;
      }
      return shuffle([targetOpt, ...distractors]);
    }

    if (diff === 'advanced') {
      const targetZh = (targetClean.zh || targetItem.sentenceZh || targetItem.zh || '').trim();
      const targetOpt = {
        main: targetZh,
        sub: '',
        isTarget: true
      };
      const usedZhs = new Set([targetZh.toLowerCase()]);
      const distractors = [];
      for (const cand of others) {
        const candClean = cleanSentenceSafe(cand);
        const candZh = (candClean.zh || cand.sentenceZh || cand.zh || '').trim();
        const key = candZh.toLowerCase();
        if (!key || usedZhs.has(key)) continue;
        usedZhs.add(key);
        distractors.push({
          main: candZh,
          sub: '',
          isTarget: false
        });
        if (distractors.length >= 3) break;
      }
      return shuffle([targetOpt, ...distractors]);
    }

    // diff === 'hard': pure English words, avoid distractors that also appear in the spoken sentence
    const targetWordKey = String(targetItem.word || '').trim().toLowerCase();
    const targetOpt = {
      main: targetItem.word || '',
      sub: '',
      isTarget: true
    };
    const usedWords = new Set([targetWordKey]);
    const nonColliding = [];
    const fallback = [];

    for (const cand of others) {
      const w = String(cand.word || '').trim();
      const key = w.toLowerCase();
      if (!key || usedWords.has(key)) continue;
      usedWords.add(key);
      const ansVariant = String(cand.answerInSentence || '').trim();
      const collides =
        sentenceContainsWord(targetClean.en, w) ||
        (ansVariant && sentenceContainsWord(targetClean.en, ansVariant));
      const optObj = { main: w, sub: '', isTarget: false };
      if (collides) {
        fallback.push(optObj);
      } else {
        nonColliding.push(optObj);
      }
    }

    const distractors = nonColliding.concat(fallback).slice(0, 3);
    return shuffle([targetOpt, ...distractors]);
  }

  function buildQuestions(lesson, diff) {
    const rawItems = Array.isArray(lesson && lesson.items) ? lesson.items.slice() : [];
    const pool = (diff === 'advanced' || diff === 'hard')
      ? rawItems.filter(it => it && (it.sentence || it.word))
      : rawItems.filter(it => it && it.word);

    const picked = shuffle(pool).slice(0, Math.min(MAX_QUESTIONS, pool.length));
    return picked.map(item => {
      const clean = cleanSentenceSafe(item);
      const audioText = (diff === 'basic')
        ? (item.word || '')
        : (clean.en || item.word || '');
      return {
        item,
        clean,
        audioText,
        options: buildOptions(item, clean, rawItems, diff),
        answered: false,
        selectedIdx: null,
        isRight: false
      };
    });
  }

  function renderTopbarHtml(session) {
    const { lesson, diff, questions, index, correct, finished } = session;
    const total = questions.length;
    const diffLabel = getDiffLabel(diff);
    const lessonLabel = lesson.shortTitle || lesson.title || '單字闖關';
    const progressText = finished
      ? `完成 ${total} / ${total} 題`
      : `第 ${index + 1} / ${total} 題`;

    const diffs = [
      { id: 'basic', label: '基礎' },
      { id: 'advanced', label: '進階' },
      { id: 'hard', label: '困難' }
    ];

    return `
      <header class="stage-topbar">
        <div class="topbar-left">
          <span class="pill pill-primary">${esc(lessonLabel)}</span>
          <span class="pill pill-accent">🎧 聽力挑戰・${esc(diffLabel)}</span>
          <span class="stat-pill" id="ls-progress-pill">${esc(progressText)}</span>
          <span class="stat-pill score-pill" id="ls-score-pill">答對 ${correct} 題</span>
        </div>
        <div class="topbar-right">
          ${diffs.map(d => `
            <button type="button"
              class="tool-btn${d.id === diff ? ' active' : ''}"
              data-action="switch-diff"
              data-diff="${d.id}"
              aria-pressed="${d.id === diff ? 'true' : 'false'}">${esc(d.label)}</button>
          `).join('')}
          <button type="button" class="tool-btn btn-danger-soft" data-action="lobby">回闖關大廳</button>
        </div>
      </header>
    `;
  }

  function getPromptText(diff) {
    if (diff === 'basic') return '🎧 請仔細聆聽發音，選出正確的英文單字：';
    if (diff === 'advanced') return '🎧 請仔細聆聽課本短句，選出正確的中文句意：';
    return '🎧 剛剛的句子裡出現了哪一個核心單字？';
  }

  function renderFeedbackHtml(q) {
    const { item, clean, isRight } = q;
    const visual = getVisualHtmlSafe(item.word);
    const sentenceEn = clean.en || '';
    const sentenceZh = clean.zh || item.sentenceZh || '';
    const posStr = item.pos ? `<span class="q-pos">${esc(item.pos)}</span>` : '';
    const headline = isRight
      ? '✅ 答對了！太棒了！'
      : `❌ 再加油！正確答案是「${esc(item.word)}」`;

    return `
      <div class="stage-feedback-box ${isRight ? 'ok' : 'err'}" role="status" aria-live="polite">
        ${visual ? `<div class="ls-visual-wrap">${visual}</div>` : ''}
        <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;">
          <div style="font-size:1.04em;font-weight:800;">${headline}</div>
          <div style="font-size:0.98em;font-weight:700;">
            ${posStr}<span>${esc(item.word)}</span>
            <span style="margin-left:8px;font-weight:600;color:var(--text-main);">${esc(item.zh)}</span>
          </div>
          ${sentenceEn ? `
            <div style="font-size:0.92em;font-weight:600;margin-top:2px;line-height:1.5;">
              ${highlightTargetInSentence(sentenceEn, clean.targetWord || item.word)}
            </div>
          ` : ''}
          ${sentenceZh ? `
            <div style="font-size:0.86em;font-weight:500;color:var(--text-muted);">
              ${esc(sentenceZh)}
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  function renderQuestionView(session) {
    const { container, diff, questions, index, sessionId } = session;
    const q = questions[index];
    const total = questions.length;
    const answeredCount = index + (q.answered ? 1 : 0);
    const pct = total ? Math.round((answeredCount / total) * 100) : 0;
    const isLast = index === total - 1;

    const optionsHtml = q.options.map((opt, idx) => {
      let extraClass = '';
      if (q.answered) {
        if (opt.isTarget) extraClass = ' is-correct';
        else if (idx === q.selectedIdx) extraClass = ' is-wrong';
      }
      return `
        <button type="button"
          class="stage-opt-btn${extraClass}"
          data-opt-idx="${idx}"
          style="touch-action:manipulation;"
          ${q.answered ? 'disabled' : ''}>
          <span>${esc(opt.main)}</span>
          ${opt.sub ? `<span class="stage-opt-sub">${esc(opt.sub)}</span>` : ''}
        </button>
      `;
    }).join('');

    container.innerHTML = `
      <div class="stage-shell stage-listening">
        ${renderTopbarHtml(session)}
        <main class="stage-body">
          <div class="stage-progress stage-progress-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${answeredCount}">
            <div class="stage-progress-fill" id="ls-progress-fill" style="width:${pct}%"></div>
          </div>

          <section class="stage-card">
            <div style="font-size:1.08em;font-weight:800;color:var(--text-main);text-align:center;">
              ${esc(getPromptText(diff))}
            </div>

            <div class="stage-audio-hero">
              <button type="button"
                class="btn btn-primary btn-lg"
                id="ls-btn-replay"
                data-action="replay"
                style="touch-action:manipulation;min-width:170px;">
                🔊 重播發音
              </button>
              <button type="button"
                class="btn btn-soft btn-lg"
                id="ls-btn-slow"
                data-action="slow"
                style="touch-action:manipulation;min-width:170px;">
                🐢 慢速播放
              </button>
            </div>

            <div class="stage-options" id="ls-options">
              ${optionsHtml}
            </div>

            <div id="ls-feedback-slot">
              ${q.answered ? renderFeedbackHtml(q) : ''}
            </div>

            <div class="stage-actions" id="ls-actions" style="justify-content:flex-end;">
              ${q.answered ? `
                <button type="button" class="btn btn-primary btn-lg" data-action="next" style="touch-action:manipulation;">
                  ${isLast ? '查看結算 🏆' : '下一題 →'}
                </button>
              ` : ''}
            </div>
          </section>
        </main>
      </div>
    `;

    bindCommonEvents(session);
    bindQuestionEvents(session);

    // Auto-play audio when a fresh unanswered question appears
    clearAutoPlay();
    if (!q.answered) {
      autoPlayTimer = setTimeout(() => {
        if (sessionId !== activeSessionId || session.finished || q.answered) return;
        const replayBtn = container.querySelector('#ls-btn-replay');
        speakSafe(q.audioText, { rate: 1, btnEl: replayBtn });
      }, 120);
    }
  }

  function bindQuestionEvents(session) {
    const { container, questions, index } = session;
    const q = questions[index];

    const replayBtn = container.querySelector('[data-action="replay"]');
    const slowBtn = container.querySelector('[data-action="slow"]');

    if (replayBtn) {
      replayBtn.addEventListener('click', () => {
        speakSafe(q.audioText, { rate: 1, btnEl: replayBtn });
      });
    }

    if (slowBtn) {
      slowBtn.addEventListener('click', () => {
        speakSafe(q.audioText, { rate: 0.65, btnEl: slowBtn });
      });
    }

    const optButtons = container.querySelectorAll('.stage-opt-btn');
    optButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        if (q.answered) return;
        const optIdx = Number(btn.getAttribute('data-opt-idx'));
        const chosen = q.options[optIdx];
        if (!chosen) return;

        q.answered = true;
        q.selectedIdx = optIdx;
        q.isRight = Boolean(chosen.isTarget);
        if (q.isRight) session.correct += 1;

        playToneSafe(q.isRight);

        // Lock all choices and apply visual result classes without re-triggering auto-play
        optButtons.forEach(b => {
          b.disabled = true;
          const idx = Number(b.getAttribute('data-opt-idx'));
          const opt = q.options[idx];
          if (opt && opt.isTarget) {
            b.classList.add('is-correct');
          } else if (idx === optIdx) {
            b.classList.add('is-wrong');
          }
        });

        // Update live score & progress bar
        const scorePill = container.querySelector('#ls-score-pill');
        if (scorePill) scorePill.textContent = `答對 ${session.correct} 題`;

        const total = questions.length;
        const pct = total ? Math.round(((index + 1) / total) * 100) : 100;
        const bar = container.querySelector('.stage-progress');
        const fill = container.querySelector('#ls-progress-fill');
        if (bar) bar.setAttribute('aria-valuenow', String(index + 1));
        if (fill) fill.style.width = `${pct}%`;

        // Render instant feedback
        const fbSlot = container.querySelector('#ls-feedback-slot');
        if (fbSlot) fbSlot.innerHTML = renderFeedbackHtml(q);

        // Show Next / Finish action button
        const actionsSlot = container.querySelector('#ls-actions');
        if (actionsSlot) {
          const isLast = index === total - 1;
          actionsSlot.innerHTML = `
            <button type="button" class="btn btn-primary btn-lg" data-action="next" style="touch-action:manipulation;">
              ${isLast ? '查看結算 🏆' : '下一題 →'}
            </button>
          `;
          const nextBtn = actionsSlot.querySelector('[data-action="next"]');
          if (nextBtn) {
            nextBtn.addEventListener('click', () => advanceQuestion(session));
          }
        }
      });
    });

    const existingNext = container.querySelector('[data-action="next"]');
    if (existingNext) {
      existingNext.addEventListener('click', () => advanceQuestion(session));
    }
  }

  function advanceQuestion(session) {
    stopAudioSafe();
    if (session.index + 1 < session.questions.length) {
      session.index += 1;
      renderQuestionView(session);
    } else {
      renderFinishView(session);
    }
  }

  function renderFinishView(session) {
    session.finished = true;
    stopAudioSafe();

    const { lesson, diff, questions, correct, startedAt, container } = session;
    const total = questions.length;
    const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const diffLabel = getDiffLabel(diff);

    let result = {
      stars: typeof host().calcStars === 'function' ? host().calcStars(correct, total) : 0,
      isNewBest: false,
      pct: total ? Math.round((correct / total) * 100) : 0
    };

    if (typeof host().saveStageResult === 'function') {
      result = host().saveStageResult({
        lessonId: lesson.id,
        lessonShort: lesson.shortTitle || lesson.title || '',
        lessonTitle: lesson.title || lesson.shortTitle || '',
        stageId: 'listening',
        stageLabel: '聽力挑戰',
        diff,
        correct,
        total,
        seconds
      }) || result;
    }

    const starsText = typeof host().renderStarsText === 'function'
      ? host().renderStarsText(result.stars, 3)
      : '⭐'.repeat(result.stars) + '☆'.repeat(Math.max(0, 3 - result.stars));

    let praise = '🌱 再接再厲！試著用慢速播放多聽幾遍吧！';
    if (result.stars >= 3) praise = '🏆 太厲害了！聽力滿分過關！';
    else if (result.stars === 2) praise = '👏 表現很棒！繼續往三顆星邁進！';
    else if (result.stars === 1) praise = '💪 順利過關！再挑戰一次會更熟練喔！';

    container.innerHTML = `
      <div class="stage-shell stage-listening">
        ${renderTopbarHtml(session)}
        <main class="stage-body">
          <div class="stage-progress stage-progress-bar">
            <div class="stage-progress-fill" style="width:100%"></div>
          </div>

          <section class="stage-card stage-finish">
            <div class="stage-finish-stars" aria-label="獲得 ${result.stars} 顆星">${esc(starsText)}</div>
            <h2 style="margin:0;color:var(--primary);font-size:1.45em;">🎧 聽力挑戰結算</h2>
            <p style="margin:0;font-weight:700;color:var(--text-main);">${esc(praise)}</p>
            ${result.isNewBest && result.stars > 0 ? '<span class="pill pill-accent">🎉 突破最佳星星紀錄！</span>' : ''}

            <div class="finish-summary" style="width:100%;max-width:480px;">
              <div class="finish-stat">
                <div class="val">${correct} / ${total}</div>
                <div class="lbl">答對題數</div>
              </div>
              <div class="finish-stat">
                <div class="val">${result.pct}%</div>
                <div class="lbl">正確率</div>
              </div>
              <div class="finish-stat">
                <div class="val">${esc(diffLabel)}</div>
                <div class="lbl">挑戰難度</div>
              </div>
              <div class="finish-stat">
                <div class="val">${esc(formatDuration(seconds))}</div>
                <div class="lbl">花費時間</div>
              </div>
            </div>

            <div class="stage-actions" style="justify-content:center;margin-top:6px;">
              <button type="button" class="btn btn-primary btn-lg" data-action="retry" style="touch-action:manipulation;">
                🔄 再挑戰一次
              </button>
              <button type="button" class="btn btn-outline btn-lg" data-action="lobby" style="touch-action:manipulation;">
                🗺️ 回闖關大廳
              </button>
            </div>
          </section>
        </main>
      </div>
    `;

    bindCommonEvents(session);

    const retryBtn = container.querySelector('[data-action="retry"]');
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        start(lesson, diff, container);
      });
    }
  }

  function renderEmptyView(lesson, diff, containerEl) {
    const diffLabel = getDiffLabel(diff);
    containerEl.innerHTML = `
      <div class="stage-shell stage-listening">
        <header class="stage-topbar">
          <div class="topbar-left">
            <span class="pill pill-primary">${esc((lesson && (lesson.shortTitle || lesson.title)) || '單字闖關')}</span>
            <span class="pill pill-accent">🎧 聽力挑戰・${esc(diffLabel)}</span>
          </div>
          <div class="topbar-right">
            <button type="button" class="tool-btn btn-danger-soft" data-action="lobby">回闖關大廳</button>
          </div>
        </header>
        <main class="stage-body">
          <section class="stage-card stage-finish">
            <h2 style="margin:0;color:var(--primary);">目前課程沒有可用的聽力題目</h2>
            <p class="muted-note" style="margin:0;">請返回闖關大廳選擇其他課程單元。</p>
            <div class="stage-actions" style="justify-content:center;">
              <button type="button" class="btn btn-primary btn-lg" data-action="lobby">🗺️ 回闖關大廳</button>
            </div>
          </section>
        </main>
      </div>
    `;
    containerEl.querySelectorAll('[data-action="lobby"]').forEach(btn => {
      btn.addEventListener('click', () => {
        stopAudioSafe();
        if (typeof host().returnToLobby === 'function') host().returnToLobby();
      });
    });
  }

  function bindCommonEvents(session) {
    const { container, lesson, diff } = session;

    container.querySelectorAll('[data-action="lobby"]').forEach(btn => {
      btn.addEventListener('click', () => {
        activeSessionId += 1;
        stopAudioSafe();
        if (typeof host().returnToLobby === 'function') {
          host().returnToLobby();
        }
      });
    });

    container.querySelectorAll('[data-action="switch-diff"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextDiff = normalizeDiff(btn.getAttribute('data-diff'));
        if (nextDiff === diff && !session.finished) return;
        start(lesson, nextDiff, container);
      });
    });
  }

  function start(lesson, diff, containerEl) {
    if (!containerEl) return;
    activeSessionId += 1;
    const sessionId = activeSessionId;
    stopAudioSafe();

    const safeDiff = normalizeDiff(diff);
    const safeLesson = lesson || { id: '', title: '', shortTitle: '', items: [] };
    const questions = buildQuestions(safeLesson, safeDiff);

    if (!questions.length) {
      renderEmptyView(safeLesson, safeDiff, containerEl);
      return;
    }

    const session = {
      sessionId,
      lesson: safeLesson,
      diff: safeDiff,
      container: containerEl,
      questions,
      index: 0,
      correct: 0,
      startedAt: Date.now(),
      finished: false
    };

    renderQuestionView(session);
  }

  global.ListeningStage = { start };
})(window);
