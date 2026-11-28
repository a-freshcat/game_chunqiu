/**
 * prologue.js — 复用《河东残鼎》30 秒全视频序幕 + 竹简字幕 + 路线/《离乡仓促度》选择
 */
(() => {
  const acts = [
    { start: 0, duration: 6, title: '宗祀将绝', lines: ['周室陵夷，姬姓疏支失邑，宗族不容。', '所余残鼎一尊、断简半卷，率众出奔河东。'] },
    { start: 6, duration: 7, title: '朔风负族', lines: ['朔风卷雪，十三户宗亲蹈冰而行，沿途拢二户旧部。', '共十五户勉力西渡，饥寒之际不敢相弃。'] },
    { start: 13, duration: 8, title: '山泽有主', lines: ['汾水曲折，盐池映日，中条诸峰横绝。', '沃土未必无主，山险亦非无人所争。'] },
    { start: 21, duration: 9, title: '一桩定命', lines: ['鼎虽残，谱未绝，旧族微命尚可续。', '垦荒以复宗，抑或凭险聚众，今夜当决。'] },
  ];
  const total = 30;
  const decisionStart = 28.5;

  const el = (id) => document.getElementById(id);
  const prologueShell = el('prologue-shell');
  const gameShell = el('game-shell');
  const video = el('prologue-video');
  const cover = el('cover');
  const reel = el('reel');
  const setupPanel = el('setup-panel');
  const transport = el('transport');
  const chapter = el('chapter');
  const captions = el('captions');
  const playBtn = el('playback');
  const playIcon = el('play-icon');
  const clock = el('clock');
  const chapters = [...document.querySelectorAll('.timeline button')];
  const tracks = chapters.map((b) => b.querySelector('.track > span'));

  let selectedRoute = 'farm';
  let selectedDiff = 'easy';
  let frame = 0;
  let displayedAct = -1;
  let launched = false;

  const clamp = (v) => Math.max(0, Math.min(1, v));
  const ease = (v) => { const t = clamp(v); return t * t * (3 - 2 * t); };

  function renderVideoOverlay() {
    const t = Math.min(total, video.currentTime || 0);
    const act = acts.findLastIndex((a) => t >= a.start);
    const local = t - acts[Math.max(0, act)].start;
    if (act >= 0 && act !== displayedAct) {
      displayedAct = act;
      el('chapter-index').textContent = `第${'一二三四'[act]}幕`;
      el('chapter-name').textContent = acts[act].title;
      el('caption-first').textContent = acts[act].lines[0];
      el('caption-second').textContent = acts[act].lines[1];
      chapters.forEach((b, i) => b.setAttribute('aria-current', i === act ? 'step' : 'false'));
    }
    clock.firstChild.nodeValue = `00:${String(Math.floor(t)).padStart(2, '0')} `;
    tracks.forEach((tr, i) => {
      tr.style.transform = `scaleX(${clamp((t - acts[i].start) / acts[i].duration)})`;
    });
    const closing = t >= decisionStart;
    chapter.hidden = closing;
    const fadeIn = ease((local - (act === 0 ? 0.6 : 0.18)) / 0.37);
    captions.hidden = closing || fadeIn <= 0;
    captions.style.opacity = fadeIn;
  }

  function tick() {
    if (video.paused) return;
    renderVideoOverlay();
    frame = requestAnimationFrame(tick);
  }

  function showSetup() {
    cancelAnimationFrame(frame);
    video.pause();
    cover.hidden = true;
    reel.hidden = true;
    transport.hidden = true;
    setupPanel.hidden = false;
  }

  function enterSandbox(route = selectedRoute, difficulty = selectedDiff) {
    if (launched) return;
    launched = true;
    cancelAnimationFrame(frame);
    video.pause();
    prologueShell.hidden = true;
    gameShell.hidden = false;
    const ctrl = window.HedongHUD.createGameController(route, difficulty);
    ctrl.start();
    ctrl.audio?.unlock?.();
    window.__HEDONG_GAME__ = ctrl;
  }

  el('start-prologue').addEventListener('click', () => {
    cover.hidden = true;
    video.currentTime = 0;
    video.play().catch(() => {});
    playIcon.textContent = 'Ⅱ';
    frame = requestAnimationFrame(tick);
  });

  el('skip-to-sandbox').addEventListener('click', () => enterSandbox('farm', 'easy'));
  el('skip-prologue').addEventListener('click', showSetup);
  playBtn.addEventListener('click', () => {
    if (video.paused) {
      cover.hidden = true;
      video.play().catch(() => {});
      playIcon.textContent = 'Ⅱ';
      frame = requestAnimationFrame(tick);
    } else {
      video.pause();
      playIcon.textContent = '▶';
    }
  });

  el('audio-toggle').addEventListener('click', (e) => {
    video.muted = !video.muted;
    e.currentTarget.setAttribute('aria-pressed', String(!video.muted));
  });

  chapters.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      cover.hidden = true;
      video.currentTime = acts[idx].start;
      video.play().catch(() => {});
      playIcon.textContent = 'Ⅱ';
      frame = requestAnimationFrame(tick);
    });
  });

  video.addEventListener('ended', showSetup);

  for (const btn of document.querySelectorAll('.route-card')) {
    btn.addEventListener('click', () => {
      selectedRoute = btn.dataset.route;
      document.querySelectorAll('.route-card').forEach((b) => b.classList.toggle('active', b === btn));
    });
  }

  for (const btn of document.querySelectorAll('.diff-card')) {
    btn.addEventListener('click', () => {
      selectedDiff = btn.dataset.diff;
      document.querySelectorAll('.diff-card').forEach((b) => b.classList.toggle('active', b === btn));
    });
  }

  el('enter-world').addEventListener('click', () => enterSandbox(selectedRoute, selectedDiff));

  document.addEventListener('keydown', (e) => {
    if (!setupPanel.hidden && (e.key === '1' || e.key === '2')) {
      selectedRoute = e.key === '1' ? 'farm' : 'bandit';
      document.querySelectorAll('.route-card').forEach((b) => b.classList.toggle('active', b.dataset.route === selectedRoute));
    }
  });
})();
