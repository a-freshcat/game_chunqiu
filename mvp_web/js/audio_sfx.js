/**
 * audio_sfx.js — 桌面端磁盘存储桥接 (HedongStorage)、纯古琴编钟 BGM 播放与春秋器乐音效合成器
 */
window.HedongStorage = (() => {
  let _diskMode = null;
  let _emptySlotQuery = "";

  function _probeDiskApi() {
    if (_diskMode !== null) return _diskMode;
    try {
      const proto = typeof window !== 'undefined' && window.location ? window.location.protocol : '';
      if ((proto === 'http:' || proto === 'https:') && typeof window.XMLHttpRequest === 'function') {
        const xhr = new window.XMLHttpRequest();
        xhr.open('GET', '/api/storage/ping', false);
        xhr.send(null);
        if (xhr.status === 200 && xhr.responseText && xhr.responseText.includes('desktop_disk')) {
          _diskMode = true;
          if (JSON.parse(xhr.responseText).emptySaveStatus === 204) _emptySlotQuery = '?empty=204';
          return true;
        }
      }
    } catch (_err) {
      // Fallback to localStorage when offline or on static web server
    }
    _diskMode = false;
    return false;
  }

  function _lsGet(key) {
    try {
      return window.localStorage ? window.localStorage.getItem(key) : null;
    } catch (_err) {
      return null;
    }
  }

  function _lsSet(key, value) {
    try {
      if (window.localStorage) window.localStorage.setItem(key, String(value));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function _lsRemove(key) {
    try {
      if (window.localStorage) window.localStorage.removeItem(key);
    } catch (_err) {}
  }

  const BACKUP_PREFIX = 'hedong_unsynced_backup_';

  function getRecoveryBackup(key) {
    return _lsGet(`${BACKUP_PREFIX}${key}`);
  }

  function clearRecoveryBackup(key) {
    _lsRemove(`${BACKUP_PREFIX}${key}`);
  }

  function getItem(key) {
    if (_probeDiskApi()) {
      try {
        const xhr = new window.XMLHttpRequest();
        xhr.open('GET', `/api/storage/${encodeURIComponent(key)}${_emptySlotQuery}`, false);
        xhr.send(null);
        if (xhr.status === 200) {
          if (_lsGet(`${BACKUP_PREFIX}${key}`) === null) {
            _lsSet(key, xhr.responseText);
          }
          return xhr.responseText;
        }
        if (xhr.status === 204 || xhr.status === 404) {
          const legacy = _lsGet(key);
          if (legacy !== null) {
            try {
              const up = new window.XMLHttpRequest();
              up.open('POST', `/api/storage/${encodeURIComponent(key)}`, false);
              up.setRequestHeader('Content-Type', 'application/json; charset=utf-8');
              up.send(legacy);
            } catch (_migrateErr) {}
            return legacy;
          }
          return null;
        }
      } catch (_diskErr) {}
    }
    return _lsGet(key);
  }

  function setItem(key, value) {
    const str = String(value);
    if (_probeDiskApi()) {
      let diskOk = false;
      try {
        const xhr = new window.XMLHttpRequest();
        xhr.open('POST', `/api/storage/${encodeURIComponent(key)}`, false);
        xhr.setRequestHeader('Content-Type', 'application/json; charset=utf-8');
        xhr.send(str);
        diskOk = xhr.status >= 200 && xhr.status < 300;
      } catch (_diskErr) {}
      if (diskOk) {
        _lsSet(key, str);
        _lsRemove(`${BACKUP_PREFIX}${key}`);
        return true;
      }
      _lsSet(`${BACKUP_PREFIX}${key}`, str);
      return false;
    }
    return _lsSet(key, str);
  }

  function removeItem(key) {
    _lsRemove(key);
    _lsRemove(`${BACKUP_PREFIX}${key}`);
    if (_probeDiskApi()) {
      try {
        const xhr = new window.XMLHttpRequest();
        xhr.open('DELETE', `/api/storage/${encodeURIComponent(key)}`, false);
        xhr.send(null);
      } catch (_diskErr) {}
    }
  }

  return {
    getItem,
    setItem,
    removeItem,
    getRecoveryBackup,
    clearRecoveryBackup,
    isDesktopDiskMode: () => _probeDiskApi(),
    resetProbe: () => { _diskMode = null; _emptySlotQuery = ""; },
  };
})();

window.HedongAudio = (() => {
  const SETTINGS_KEY = 'hedong_v5_settings';
  const DEFAULT_UI_PREFS = {
    sideCollapsed: false,
    sideHidden: false,
    sideWidth: 356,
    minimapCollapsed: false,
    forecastCollapsed: true,
    bannerCompact: false,
    chronicleExpanded: false,
    hudHidden: false,
    tutorialDismissed: false,
    tutorialCollapsed: false,
    tutorialCompleted: false,
    tutorialStep: 0,
    sections: {
      secHh: true,
      secLabor: true,
      secTax: true,
      secActions: true,
      secDefense: true,
    },
  };
  const DEFAULTS = {
    bgmVolume: 0.42,
    sfxVolume: 0.85,
    bgmEnabled: true,
    sfxEnabled: true,
    edgeScrollEnabled: true,
    edgeMargin: 56,
    edgeSpeedMult: 1.0,
    uiPrefs: DEFAULT_UI_PREFS,
  };

  class AudioEngine {
    constructor() {
      this.ctx = null;
      const saved = this._loadSettings();
      this.bgmVolume = saved.bgmVolume;
      this.sfxVolume = saved.sfxVolume;
      this.bgmEnabled = saved.bgmEnabled;
      this.sfxEnabled = saved.sfxEnabled;
      this.edgeScrollEnabled = saved.edgeScrollEnabled;
      this.edgeMargin = saved.edgeMargin;
      this.edgeSpeedMult = saved.edgeSpeedMult;
      this.uiPrefs = saved.uiPrefs;

      this.bgm = new Audio('assets/bgm_guqin_open.mp3');
      this.bgm.loop = true;
      this.bgm.volume = this.bgmEnabled ? this.bgmVolume : 0;
      this.unlocked = false;

      const onFirstGesture = () => this.unlock();
      window.addEventListener('pointerdown', onFirstGesture, { passive: true });
      window.addEventListener('keydown', onFirstGesture, { passive: true });
    }

    _sanitizeUiPrefs(rawUi) {
      const base = { ...DEFAULT_UI_PREFS, sections: { ...DEFAULT_UI_PREFS.sections } };
      if (!rawUi || typeof rawUi !== 'object') return base;
      for (const k of [
        'sideCollapsed',
        'sideHidden',
        'minimapCollapsed',
        'forecastCollapsed',
        'bannerCompact',
        'chronicleExpanded',
        'hudHidden',
        'tutorialDismissed',
        'tutorialCollapsed',
        'tutorialCompleted',
      ]) {
        if (typeof rawUi[k] === 'boolean') base[k] = rawUi[k];
      }
      if (typeof rawUi.tutorialStep === 'number' && Number.isFinite(rawUi.tutorialStep)) {
        base.tutorialStep = Math.max(0, Math.min(5, Math.floor(rawUi.tutorialStep)));
      }
      if (typeof rawUi.sideWidth === 'number' && Number.isFinite(rawUi.sideWidth)) {
        base.sideWidth = Math.max(300, Math.min(480, Math.round(rawUi.sideWidth)));
      }
      if (rawUi.sections && typeof rawUi.sections === 'object') {
        for (const sk of Object.keys(base.sections)) {
          if (typeof rawUi.sections[sk] === 'boolean') base.sections[sk] = rawUi.sections[sk];
        }
      }
      return base;
    }

    _loadSettings() {
      try {
        const store = window.HedongStorage || window.localStorage;
        const raw = store.getItem(SETTINGS_KEY);
        if (!raw) return { ...DEFAULTS, uiPrefs: this._sanitizeUiPrefs(null) };
        const parsed = JSON.parse(raw);
        return {
          bgmVolume: typeof parsed.bgmVolume === 'number' ? Math.max(0, Math.min(1, parsed.bgmVolume)) : DEFAULTS.bgmVolume,
          sfxVolume: typeof parsed.sfxVolume === 'number' ? Math.max(0, Math.min(1, parsed.sfxVolume)) : DEFAULTS.sfxVolume,
          bgmEnabled: typeof parsed.bgmEnabled === 'boolean' ? parsed.bgmEnabled : DEFAULTS.bgmEnabled,
          sfxEnabled: typeof parsed.sfxEnabled === 'boolean' ? parsed.sfxEnabled : DEFAULTS.sfxEnabled,
          edgeScrollEnabled: typeof parsed.edgeScrollEnabled === 'boolean' ? parsed.edgeScrollEnabled : DEFAULTS.edgeScrollEnabled,
          edgeMargin: typeof parsed.edgeMargin === 'number' ? Math.max(24, Math.min(96, Math.round(parsed.edgeMargin))) : DEFAULTS.edgeMargin,
          edgeSpeedMult: typeof parsed.edgeSpeedMult === 'number' ? Math.max(0.5, Math.min(2.0, Number(parsed.edgeSpeedMult.toFixed(2)))) : DEFAULTS.edgeSpeedMult,
          uiPrefs: this._sanitizeUiPrefs(parsed.uiPrefs),
        };
      } catch (_err) {
        return { ...DEFAULTS, uiPrefs: this._sanitizeUiPrefs(null) };
      }
    }

    _saveSettings() {
      try {
        const store = window.HedongStorage || window.localStorage;
        store.setItem(SETTINGS_KEY, JSON.stringify({
          bgmVolume: this.bgmVolume,
          sfxVolume: this.sfxVolume,
          bgmEnabled: this.bgmEnabled,
          sfxEnabled: this.sfxEnabled,
          edgeScrollEnabled: this.edgeScrollEnabled,
          edgeMargin: this.edgeMargin,
          edgeSpeedMult: this.edgeSpeedMult,
          uiPrefs: this.uiPrefs,
        }));
      } catch (_err) {
        // Ignore storage restriction errors in sandboxed webviews
      }
    }

    getSettings() {
      return {
        bgmVolume: this.bgmVolume,
        sfxVolume: this.sfxVolume,
        bgmEnabled: this.bgmEnabled,
        sfxEnabled: this.sfxEnabled,
        edgeScrollEnabled: this.edgeScrollEnabled,
        edgeMargin: this.edgeMargin,
        edgeSpeedMult: this.edgeSpeedMult,
        uiPrefs: { ...this.uiPrefs, sections: { ...this.uiPrefs.sections } },
      };
    }

    setBgmVolume(vol) {
      this.bgmVolume = Math.max(0, Math.min(1, Number(vol) || 0));
      if (this.bgmVolume > 0 && !this.bgmEnabled) {
        this.bgmEnabled = true;
      }
      this.bgm.volume = this.bgmEnabled ? this.bgmVolume : 0;
      if (this.bgmEnabled && this.bgmVolume > 0 && this.unlocked && this.bgm.paused) {
        this.bgm.play().catch(() => {});
      }
      this._saveSettings();
      return this.bgmVolume;
    }

    setSfxVolume(vol) {
      this.sfxVolume = Math.max(0, Math.min(1, Number(vol) || 0));
      if (this.sfxVolume > 0 && !this.sfxEnabled) {
        this.sfxEnabled = true;
      }
      this._saveSettings();
      return this.sfxVolume;
    }

    setBgmEnabled(flag) {
      this.bgmEnabled = Boolean(flag);
      this.bgm.volume = this.bgmEnabled ? this.bgmVolume : 0;
      if (this.bgmEnabled) {
        this.bgm.play().catch(() => {});
      } else {
        this.bgm.pause();
      }
      this._saveSettings();
      return this.bgmEnabled;
    }

    setSfxEnabled(flag) {
      this.sfxEnabled = Boolean(flag);
      this._saveSettings();
      if (this.sfxEnabled) this.play('click');
      return this.sfxEnabled;
    }

    setEdgeScrollEnabled(flag) {
      this.edgeScrollEnabled = Boolean(flag);
      this._saveSettings();
      return this.edgeScrollEnabled;
    }

    setEdgeMargin(px) {
      this.edgeMargin = Math.max(24, Math.min(96, Math.round(Number(px) || DEFAULTS.edgeMargin)));
      this._saveSettings();
      return this.edgeMargin;
    }

    setEdgeSpeedMult(mult) {
      const v = Math.max(0.5, Math.min(2.0, Number(mult) || DEFAULTS.edgeSpeedMult));
      this.edgeSpeedMult = Number(v.toFixed(2));
      this._saveSettings();
      return this.edgeSpeedMult;
    }

    getUiPrefs() {
      return this.uiPrefs;
    }

    setUiPref(key, value) {
      if (!this.uiPrefs) this.uiPrefs = this._sanitizeUiPrefs(null);
      if (key === 'sideWidth') {
        this.uiPrefs.sideWidth = Math.max(300, Math.min(480, Math.round(Number(value) || 356)));
      } else if (key === 'tutorialStep') {
        this.uiPrefs.tutorialStep = Math.max(0, Math.min(5, Math.floor(Number(value) || 0)));
      } else {
        this.uiPrefs[key] = Boolean(value);
      }
      this._saveSettings();
      return this.uiPrefs;
    }

    setSectionOpen(secId, isOpen) {
      if (!this.uiPrefs) this.uiPrefs = this._sanitizeUiPrefs(null);
      this.uiPrefs.sections[secId] = Boolean(isOpen);
      this._saveSettings();
      return this.uiPrefs.sections;
    }

    resetDefaults() {
      this.bgmVolume = DEFAULTS.bgmVolume;
      this.sfxVolume = DEFAULTS.sfxVolume;
      this.bgmEnabled = DEFAULTS.bgmEnabled;
      this.sfxEnabled = DEFAULTS.sfxEnabled;
      this.edgeScrollEnabled = DEFAULTS.edgeScrollEnabled;
      this.edgeMargin = DEFAULTS.edgeMargin;
      this.edgeSpeedMult = DEFAULTS.edgeSpeedMult;
      this.uiPrefs = this._sanitizeUiPrefs(null);
      this.bgm.volume = this.bgmEnabled ? this.bgmVolume : 0;
      if (this.bgmEnabled && this.unlocked && this.bgm.paused) {
        this.bgm.play().catch(() => {});
      }
      this._saveSettings();
      return this.getSettings();
    }

    unlock() {
      if (!this.unlocked) {
        this.unlocked = true;
      }
      this._ensureCtx();
      this.bgm.volume = this.bgmEnabled ? this.bgmVolume : 0;
      if (this.bgmEnabled && this.bgmVolume > 0 && this.bgm.paused) {
        this.bgm.play().catch(() => {});
      }
    }

    _ensureCtx() {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    toggleBgm() {
      return this.setBgmEnabled(!this.bgmEnabled);
    }

    toggleSfx() {
      return this.setSfxEnabled(!this.sfxEnabled);
    }

    startBgmIfEnabled() {
      this._ensureCtx();
      this.bgm.volume = this.bgmEnabled ? this.bgmVolume : 0;
      if (this.bgmEnabled && this.bgmVolume > 0 && this.bgm.paused) {
        this.bgm.play().catch(() => {});
      }
    }

    _tone(freq, dur, type = 'sine', gainVal = 0.12, delay = 0, freqEnd = null) {
      if (!this.sfxEnabled || this.sfxVolume <= 0) return;
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const effGain = Math.max(0.0002, gainVal * this.sfxVolume);
      const t0 = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (freqEnd !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + dur);
      }
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(effGain, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    _noise(dur, filterFreq = 800, gainVal = 0.1, delay = 0) {
      if (!this.sfxEnabled || this.sfxVolume <= 0) return;
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const effGain = Math.max(0.0002, gainVal * this.sfxVolume);
      const len = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const flt = ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = filterFreq;
      flt.Q.value = 1.4;
      const gain = ctx.createGain();
      const t0 = ctx.currentTime + delay;
      gain.gain.setValueAtTime(effGain, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(flt);
      flt.connect(gain);
      gain.connect(ctx.destination);
      src.start(t0);
    }

    play(kind) {
      if (!this.sfxEnabled || this.sfxVolume <= 0) return;
      switch (kind) {
        case 'click': // 竹简轻叩
          this._tone(620, 0.055, 'triangle', 0.09, 0, 310);
          break;
        case 'tab': // 翻简
          this._tone(480, 0.07, 'sine', 0.08, 0, 560);
          break;
        case 'pause': // 木柝击节
          this._tone(420, 0.08, 'triangle', 0.10, 0, 260);
          break;
        case 'found': // 立桩夯土 + 编钟清响
          this._tone(110, 0.22, 'triangle', 0.20, 0, 58);
          this._tone(293.66, 0.65, 'sine', 0.12, 0.06);
          this._tone(440.0, 0.55, 'sine', 0.08, 0.14);
          break;
        case 'policy': // 编钟礼乐
          this._tone(392.0, 0.70, 'sine', 0.11, 0);
          this._tone(587.33, 0.75, 'sine', 0.09, 0.09);
          break;
        case 'season': // 季末铜磬
          this._tone(261.63, 0.90, 'sine', 0.12, 0);
          this._tone(523.25, 0.65, 'sine', 0.05, 0.02);
          break;
        case 'march': // 木铎行军鼓
          this._tone(135, 0.14, 'sine', 0.16, 0, 68);
          this._tone(128, 0.14, 'sine', 0.13, 0.11, 64);
          break;
        case 'alarm': // 烽火雷鼓告警
          this._tone(98, 0.28, 'sawtooth', 0.11, 0, 65);
          this._tone(220, 0.40, 'triangle', 0.12, 0.08, 196);
          this._tone(293.66, 0.45, 'triangle', 0.11, 0.22);
          break;
        case 'flood': // 夏汛漫堤水浪雷声
          this._noise(0.65, 380, 0.14, 0);
          this._tone(90, 0.45, 'triangle', 0.14, 0.05, 52);
          break;
        case 'combat': // 兵戈交击
          this._noise(0.16, 2200, 0.12, 0);
          this._tone(780, 0.24, 'square', 0.05, 0, 340);
          break;
        default:
          break;
      }
    }
  }

  return { AudioEngine };
})();
