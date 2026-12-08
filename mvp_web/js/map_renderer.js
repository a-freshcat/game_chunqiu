/**
 * map_renderer.js — 动态全境尺度（V8.0 4000x4000 / V6 3200x2400 兼容）类 P 社分层 Canvas 2D 渲染器
 */
window.HedongRenderer = (() => {
  const DEFAULT_WORLD_W = 3200;
  const DEFAULT_WORLD_H = 2400;
  const DEFAULT_EDGE_MARGIN = 56; // 地图四边感应宽度（24–96px 可调）
  const EDGE_DWELL_MS = 80;       // 防快划误触驻留阈值

  // V6.1/V6.2/V7.4b/V8.0 统一外交与外浓内透 P 社领土配色
  const RELATION_TERRITORY_RGBA = {
    player:           [46, 158, 76, 48],
    kin_branch:       [42, 174, 92, 46],
    vassal:           [48, 166, 144, 44],
    friendly:         [48, 134, 210, 46],
    friendly_nominal: [88, 136, 184, 34],
    quwo:             [144, 78, 188, 46],
    quwo_nominal:     [146, 114, 174, 34],
    jin_yi:           [214, 128, 62, 46],
    jin_yi_nominal:   [198, 144, 96, 34],
    state_huo:        [62, 168, 152, 46],
    state_geng:       [92, 152, 196, 44],
    state_wei:        [116, 162, 98, 44],
    state_yu:         [78, 160, 116, 46],
    state_guo:        [128, 112, 186, 46],
    state_qin:        [154, 125, 94, 46],
    state_zhou:       [196, 168, 90, 46],
    state_liang:      [201, 155, 91, 46],
    state_rui:        [107, 155, 184, 46],
    state_xun:        [153, 174, 97, 46],
    state_jia:        [182, 122, 131, 46],
    stronghold:       [204, 118, 36, 48],
    neutral:          [206, 162, 52, 42],
    hostile:          [214, 48, 40, 50],
  };

  const RELATION_BORDER_RGB = {
    player:           [34, 148, 66],
    kin_branch:       [32, 168, 86],
    vassal:           [42, 158, 136],
    friendly:         [42, 128, 206],
    friendly_nominal: [78, 128, 178],
    quwo:             [138, 72, 184],
    quwo_nominal:     [134, 102, 168],
    jin_yi:           [208, 118, 52],
    jin_yi_nominal:   [184, 130, 84],
    state_huo:        [56, 158, 144],
    state_geng:       [86, 142, 188],
    state_wei:        [108, 152, 90],
    state_yu:         [70, 150, 108],
    state_guo:        [120, 104, 178],
    state_qin:        [148, 114, 82],
    state_zhou:       [188, 156, 78],
    state_liang:      [201, 155, 91],
    state_rui:        [107, 155, 184],
    state_xun:        [153, 174, 97],
    state_jia:        [182, 122, 131],
    stronghold:       [198, 108, 30],
    neutral:          [194, 144, 40],
    hostile:          [216, 44, 36],
    tribe:            [204, 46, 38],
  };

  const RELATION_HEX = {
    player:     '#58b368',
    kin_branch: '#4fd286',
    vassal:     '#68c4a6',
    friendly:   '#5aa2e6',
    quwo:       '#b88ad6',
    jin_yi:     '#e08b4f',
    state_huo:  '#58b4a6',
    state_geng: '#6ea8c9',
    state_wei:  '#7ea670',
    state_yu:   '#5fa87f',
    state_guo:  '#8f7ec4',
    state_qin:  '#b08e6a',
    state_zhou: '#d2b262',
    state_liang: '#c99b5b',
    state_rui:   '#6b9bb8',
    state_xun:   '#99ae61',
    state_jia:   '#b67a83',
    stronghold: '#d69852',
    neutral:    '#dfb856',
    hostile:    '#ff4e3e',
  };

  const RELATION_SPRITE_VARIANT = {
    player:     'player',
    kin_branch: 'player',
    vassal:     'player',
    friendly:   'di_tribes',
    quwo:       'haochi_npc',
    jin_yi:     'di_tribes',
    state_huo:  'di_tribes',
    state_geng: 'neutral',
    state_wei:  'neutral',
    state_yu:   'haochi_npc',
    state_guo:  'haochi_npc',
    state_qin:  'haochi_npc',
    state_zhou: 'neutral',
    state_liang: 'haochi_npc',
    state_rui:   'jieyi',
    stronghold: 'haochi_npc',
    neutral:    'neutral',
    hostile:    'jieyi',
  };

  const TERRAIN_TINT = {
    0: [120, 168, 96, 95],
    1: [194, 164, 106, 85],
    2: [162, 138, 98, 90],
    3: [58, 104, 62, 110],
    4: [128, 136, 102, 95],
    5: [134, 78, 62, 135],
    6: [196, 198, 178, 120],
    7: [42, 38, 36, 130],
  };

  // V7.3 高对比行军/进攻路线语义样式表
  const ORDER_PATH_STYLES = {
    attack: {
      category: 'attack',
      stroke: '#ff3b30',
      glow: 'rgba(255, 59, 48, 0.58)',
      outline: 'rgba(10, 8, 6, 0.94)',
      dashed: null,
      showCrosshair: true,
      endLabel: '⚔ 锁定目标',
    },
    intercept: {
      category: 'intercept',
      stroke: '#ff3b30',
      glow: 'rgba(255, 59, 48, 0.58)',
      outline: 'rgba(10, 8, 6, 0.94)',
      dashed: null,
      showCrosshair: true,
      endLabel: '⚔ 锁定目标',
    },
    reinforce: {
      category: 'reinforce',
      stroke: '#ffcc33',
      glow: 'rgba(255, 204, 51, 0.46)',
      outline: 'rgba(10, 8, 6, 0.94)',
      dashed: null,
      showCrosshair: false,
      endLabel: '⚔ 驰援战场',
    },
    march: {
      category: 'march',
      stroke: '#38f2b8',
      glow: 'rgba(56, 242, 184, 0.36)',
      outline: 'rgba(10, 8, 6, 0.92)',
      dashed: null,
      showCrosshair: false,
      endLabel: '',
    },
    patrol_return: {
      category: 'patrol_return',
      stroke: '#66c2ff',
      glow: 'rgba(102, 194, 255, 0.30)',
      outline: 'rgba(10, 8, 6, 0.90)',
      dashed: [9, 6],
      showCrosshair: false,
      endLabel: '',
    },
  };

  function resolveOrderRenderSpec(actor, actorsMgr) {
    if (!actor) return ORDER_PATH_STYLES.march;
    const meta = typeof actorsMgr?.getActorOrderMeta === 'function' ? actorsMgr.getActorOrderMeta(actor) : null;
    if (meta && ORDER_PATH_STYLES[meta.orderKind]) {
      return { ...ORDER_PATH_STYLES[meta.orderKind], meta };
    }
    if (actor.targetAttackSettlementId) return { ...ORDER_PATH_STYLES.attack, meta };
    if (actor.targetActorId || actor.interceptTargetId) return { ...ORDER_PATH_STYLES.intercept, meta };
    const destId = Array.isArray(actor.path) && actor.path.length > 0 ? actor.path[actor.path.length - 1] : null;
    if (destId && typeof actorsMgr?.getCombatAtProv === 'function' && actorsMgr.getCombatAtProv(destId)) {
      return { ...ORDER_PATH_STYLES.reinforce, meta };
    }
    if ((actor.isPatrolGuard && (actor.patrolMode || 'patrol') !== 'campaign') || actor.retreatingToAnchor) {
      return { ...ORDER_PATH_STYLES.patrol_return, meta };
    }
    return { ...ORDER_PATH_STYLES.march, meta };
  }

  // Single pixel implementation for both synchronous rendering and the spectator worker.
  function rasterTerritory(job, grid, edges, data, mf, distBuf) {
    const { gridW, gridH, miniW, miniH, filterMode, fillR, fillG, fillB, fillA,
      borderR, borderG, borderB, visFlag, regionGroup, isWaste, freshMask } = job;
    const total = gridW * gridH;
    const isPolitical = filterMode === 'political';
    if (isPolitical || freshMask) distBuf.fill(255);
    let frontier = [];
    let lakeFront = [];

    for (let i = 0; i < total; i++) {
      const pid = grid[i];
      const o = i * 4;
      const vf = visFlag[pid];

      if (vf === 0) {
        // 未探迷雾：仅在极微弱地貌边缘略透轮廓，全面隐藏势力/建筑/政区色
        if (edges[i] && !isWaste[pid] && pid !== 2) {
          data[o] = 24;
          data[o + 1] = 22;
          data[o + 2] = 19;
          data[o + 3] = 216;
        } else {
          data[o] = 14;
          data[o + 1] = 13;
          data[o + 2] = 11;
          data[o + 3] = 210;
        }
        continue;
      }

      let r = fillR[pid];
      let g = fillG[pid];
      let b = fillB[pid];
      let a = fillA[pid];

      const lake = freshMask?.[pid];
      if (lake) {
        const x = i % gridW, y = (i / gridW) | 0;
        if (x === 0 || x === gridW - 1 || y === 0 || y === gridH - 1
          || !freshMask[grid[i - 1]] || !freshMask[grid[i + 1]]
          || !freshMask[grid[i - gridW]] || !freshMask[grid[i + gridW]]) {
          distBuf[i] = 0;
          lakeFront.push(i);
        }
        const fine = ((x * 17 + y * 11 + Math.imul(x, y)) & 7) - 3;
        r = 38 + fine; g = 112 + fine; b = 139 + fine; a = 232;
      }
      if (isPolitical && !lake) {
        const grp = regionGroup[pid];
        if (grp > 0 && pid !== 2) {
          const x = i % gridW;
          const y = (i / gridW) | 0;
          const lGrp = x > 0 ? regionGroup[grid[i - 1]] : 0;
          const rGrp = x + 1 < gridW ? regionGroup[grid[i + 1]] : 0;
          const uGrp = y > 0 ? regionGroup[grid[i - gridW]] : 0;
          const dGrp = y + 1 < gridH ? regionGroup[grid[i + gridW]] : 0;
          if (lGrp !== grp || rGrp !== grp || uGrp !== grp || dGrp !== grp) {
            distBuf[i] = 0;
            frontier.push(i);
          }
        }
      }

      if (vf === 1) {
        // 已探暗影：保留地形/领地记忆，略覆暮色薄雾
        r = Math.round(r * 0.60 + 14 * 0.40);
        g = Math.round(g * 0.60 + 13 * 0.40);
        b = Math.round(b * 0.60 + 11 * 0.40);
        a = Math.max(a, 108);
      }

      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = a;
    }

    // P 社式外浓内透 5 层疆界光带扩散（基于 gridW x gridH，耗时极低）
    if (isPolitical && frontier.length > 0) {
      const ringAlphas = [238, 192, 138, 94, 64];
      for (let step = 0; step < ringAlphas.length; step++) {
        const next = [];
        const ra = ringAlphas[step];
        for (let fIdx = 0; fIdx < frontier.length; fIdx++) {
          const i = frontier[fIdx];
          const pid = grid[i];
          const vf = visFlag[pid];
          if (vf === 0) continue;
          const grp = regionGroup[pid];
          const br0 = borderR[pid];
          const bg0 = borderG[pid];
          const bb0 = borderB[pid];
          let r = step === 0 ? Math.round(br0 * 0.42 + 24 * 0.58) : br0;
          let g = step === 0 ? Math.round(bg0 * 0.42 + 18 * 0.58) : bg0;
          let b = step === 0 ? Math.round(bb0 * 0.42 + 14 * 0.58) : bb0;
          let a = Math.max(fillA[pid], ra);
          if (vf === 1) {
            r = Math.round(r * 0.60 + 14 * 0.40);
            g = Math.round(g * 0.60 + 13 * 0.40);
            b = Math.round(b * 0.60 + 11 * 0.40);
            a = Math.max(114, Math.round(a * 0.82));
          }
          const o = i * 4;
          data[o] = r;
          data[o + 1] = g;
          data[o + 2] = b;
          data[o + 3] = a;

          if (step + 1 < ringAlphas.length) {
            const x = i % gridW;
            const y = (i / gridW) | 0;
            if (x > 0) {
              const ni = i - 1;
              if (distBuf[ni] === 255 && regionGroup[grid[ni]] === grp && visFlag[grid[ni]] > 0) {
                distBuf[ni] = step + 1;
                next.push(ni);
              }
            }
            if (x + 1 < gridW) {
              const ni = i + 1;
              if (distBuf[ni] === 255 && regionGroup[grid[ni]] === grp && visFlag[grid[ni]] > 0) {
                distBuf[ni] = step + 1;
                next.push(ni);
              }
            }
            if (y > 0) {
              const ni = i - gridW;
              if (distBuf[ni] === 255 && regionGroup[grid[ni]] === grp && visFlag[grid[ni]] > 0) {
                distBuf[ni] = step + 1;
                next.push(ni);
              }
            }
            if (y + 1 < gridH) {
              const ni = i + gridW;
              if (distBuf[ni] === 255 && regionGroup[grid[ni]] === grp && visFlag[grid[ni]] > 0) {
                distBuf[ni] = step + 1;
                next.push(ni);
              }
            }
          }
        }
        frontier = next;
        if (frontier.length === 0) break;
      }
    }


    // Shore depth is computed on the visible lake mask, not inside individual province polygons.
    // Limit the work to twelve raster pixels of shoreline and reuse the territory worker.
    if (freshMask) {
      const shoreSteps = 12;
      for (let step = 0; step < shoreSteps && lakeFront.length; step++) {
        const next = [];
        const t = step / shoreSteps;
        for (const i of lakeFront) {
          const x = i % gridW, y = (i / gridW) | 0, o = i * 4;
          const texture = ((x * 17 + y * 11 + Math.imul(x, y)) & 7) - 3;
          const fog = visFlag[grid[i]] === 1;
          const r = 110 - 72*t + texture, g = 168 - 56*t + texture, b = 162 - 23*t + texture;
          data[o] = fog ? r*0.6 + 5 : r;
          data[o + 1] = fog ? g*0.6 + 5 : g;
          data[o + 2] = fog ? b*0.6 + 4 : b;
          data[o + 3] = fog ? Math.max(108, 108 + 124 * Math.min(1, (step+1)/7)) : 85 + 147 * Math.min(1, (step+1)/7);
          if (step + 1 >= shoreSteps) continue;
          if (x > 0 && distBuf[i-1] === 255 && freshMask[grid[i-1]]) { distBuf[i-1] = step+1; next.push(i-1); }
          if (x+1 < gridW && distBuf[i+1] === 255 && freshMask[grid[i+1]]) { distBuf[i+1] = step+1; next.push(i+1); }
          if (y > 0 && distBuf[i-gridW] === 255 && freshMask[grid[i-gridW]]) { distBuf[i-gridW] = step+1; next.push(i-gridW); }
          if (y+1 < gridH && distBuf[i+gridW] === 255 && freshMask[grid[i+gridW]]) { distBuf[i+gridW] = step+1; next.push(i+gridW); }
        }
        lakeFront = next;
      }
    }

    // 同步小地图战争迷雾遮罩
    const sxStep = gridW / miniW;
    const syStep = gridH / miniH;
    for (let my = 0; my < miniH; my++) {
      const wy = Math.min(gridH - 1, Math.floor(my * syStep));
      const wRow = wy * gridW;
      for (let mx = 0; mx < miniW; mx++) {
        const wx = Math.min(gridW - 1, Math.floor(mx * sxStep));
        const pid = grid[wRow + wx];
        const mo = (my * miniW + mx) * 4;
        const vf = visFlag[pid];
        mf[mo] = 14;
        mf[mo + 1] = 13;
        mf[mo + 2] = 11;
        mf[mo + 3] = vf === 0 ? 210 : (vf === 1 ? 82 : 0);
      }
    }
  }

  function territoryRasterWorkerMain() {
    let grid, edges, distBuf;
    self.onmessage = ({ data: msg }) => {
      if (msg.init) { grid = msg.grid; edges = msg.edges; return; }
      const { job, recycled } = msg;
      const start = performance.now();
      const n = job.gridW * job.gridH, miniSize = job.miniW * job.miniH * 4;
      if (!distBuf || distBuf.length !== n) distBuf = new Uint8Array(n);
      const overlay = recycled?.overlay?.byteLength === n * 4 ? new Uint8ClampedArray(recycled.overlay) : new Uint8ClampedArray(n * 4);
      const mini = recycled?.mini?.byteLength === miniSize ? new Uint8ClampedArray(recycled.mini) : new Uint8ClampedArray(miniSize);
      rasterTerritory(job, grid, edges, overlay, mini, distBuf);
      self.postMessage({ token: job.token, overlay, mini, elapsed: performance.now() - start }, [overlay.buffer, mini.buffer]);
    };
  }
  class MapRenderer {
    static polityNames = { jieyi: '解邑', quwo: '曲沃', jin_yi: '晋 · 翼', state_yu: '虞', state_guo: '虢',
      state_zhou: '东周', state_qin: '秦', state_liang: '梁', state_rui: '芮', state_xun: '荀', state_jia: '贾',
      state_geng: '耿', state_wei: '魏', state_huo: '霍' };

    constructor(canvas, minimapCanvas, sim, actorsMgr, atlas, callbacks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.miniCanvas = minimapCanvas;
      this.miniCtx = minimapCanvas.getContext('2d');
      this.sim = sim;
      this.actorsMgr = actorsMgr;
      this.atlas = atlas;
      this.cb = callbacks;

      this.filterMode = 'political';
      this.hoveredProvId = null;
      this.selectedProvId = null;
      this.foundPreviewProvId = null;
      this.edgeScrollEnabled = true;
      this.edgeMargin = DEFAULT_EDGE_MARGIN;
      this.edgeSpeedMult = 1.0;
      this.commandRipples = [];
      this.actorMotion = new Map();
      this.drawnActorHits = [];

      this.pointer = {
        inside: false,
        insideWin: false,
        sx: 0,
        sy: 0,
        wx: 0,
        wy: 0,
        overHud: false,
        dragging: false,
        edgeEnterAt: 0,
      };
      this.keysHeld = new Set();

      this.worldW = Number(sim?.meta?.width) || DEFAULT_WORLD_W;
      this.worldH = Number(sim?.meta?.height) || DEFAULT_WORLD_H;
      this.gridW = Number(sim?.meta?.grid_size?.[0]) || this.worldW;
      this.gridH = Number(sim?.meta?.grid_size?.[1]) || this.worldH;
      this.miniW = 200;
      this.miniH = Math.max(120, Math.round(this.miniW * this.worldH / this.worldW));
      if (this.miniCanvas) {
        this.miniCanvas.width = this.miniW;
        this.miniCanvas.height = this.miniH;
      }
      const [legOx, legOy] = sim?.meta?.legacy_origin_px || [0, 0];
      const isV9Geo = ['v9_true_geo', 'v92_zhou_hexi_r2'].includes(sim?.meta?.geoVersion);
      this.cam = { x: 1480 + legOx, y: 1280 + legOy, zoom: isV9Geo ? 0.94 : 0.64 };
      this.minZoom = isV9Geo ? 0.12 : 0.18;
      this.maxZoom = 2.8;

      this.assetsReady = false;
      this.imgs = {};
      this.provIdGrid = null;
      this.provEdgeMask = null;
      this.provGridCanvas = null;
      this.provBounds = null;
      this.territoryDistBuf = null;
      this._floodMarkerTiles = null;
      this.hoverTileCanvas = document.createElement('canvas');
      this.hoverCacheKey = '';
      this._initGridBuffers();

      this.miniBaseCanvas = document.createElement('canvas');
      this.miniBaseCanvas.width = this.miniW;
      this.miniBaseCanvas.height = this.miniH;
      this.miniFogCanvas = document.createElement('canvas');
      this.miniFogCanvas.width = this.miniW;
      this.miniFogCanvas.height = this.miniH;
      this.miniFogCtx = this.miniFogCanvas.getContext('2d');
      this.miniFogImgData = this.miniFogCtx.createImageData(this.miniW, this.miniH);

      this._bindInput();
    }

    _initGridBuffers() {
      const gw = this.gridW;
      const gh = this.gridH;
      this.overlayCanvas = document.createElement('canvas');
      this.overlayCanvas.width = gw;
      this.overlayCanvas.height = gh;
      this.overlayCtx = this.overlayCanvas.getContext('2d');
      this.overlayImgData = this.overlayCtx.createImageData(gw, gh);

      this.floodOverlayCanvas = document.createElement('canvas');
      this.floodOverlayCanvas.width = gw;
      this.floodOverlayCanvas.height = gh;
      this.floodOverlayCtx = this.floodOverlayCanvas.getContext('2d');
      this.floodOverlayImgData = this.floodOverlayCtx ? this.floodOverlayCtx.createImageData(gw, gh) : null;
      this.floodOverlayHasPixels = false;
      this._floodMarkerTiles = null;
      this._lastFloodSig = '';
    }

    _getMaxProvId() {
      let maxPid = 4;
      if (this.sim?.provById) {
        for (const k of this.sim.provById.keys()) {
          if (k > maxPid) maxPid = k;
        }
      }
      return maxPid + 16;
    }

    getDefaultZoom() {
      return ['v9_true_geo', 'v92_zhou_hexi_r2'].includes(this.sim?.meta?.geoVersion) ? 0.94 : 0.64;
    }

    static getGridLodAlpha(zoom) {
      const z = Number.isFinite(zoom) ? zoom : 0.94;
      if (z < 0.58) {
        return Math.max(0.015, Math.min(0.045, 0.015 + (z - 0.22) * 0.08));
      }
      if (z < 0.72) {
        return Math.min(0.08, 0.045 + (z - 0.58) * 0.25);
      }
      return Math.min(0.24, 0.14 + (z - 0.72) * 0.14);
    }

    async loadAssets() {
      const loadImg = (src) => new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = src;
      });

      const [relief, flood, settleAtlas, settleAtlasV62, capitalAtlasV9, unitAtlas, provImg] = await Promise.all([
        loadImg('assets/hedong_v5_base_relief.webp'),
        loadImg('assets/hedong_v5_flood_overlay.png'),
        loadImg('assets/atlas_settlements_v5.png'),
        loadImg('assets/atlas_settlements_v6_2.png'),
        loadImg('assets/atlas_capitals_v9.png').catch(() => null),
        loadImg('assets/atlas_units_v5.png'),
        loadImg(window.PROVINCES_V5_PNG_DATAURI || 'assets/provinces_v5.png'),
      ]);

      this.imgs = { relief, flood, settleAtlas, settleAtlasV62, capitalAtlasV9, unitAtlas };

      const imgW = Number(provImg?.naturalWidth || provImg?.width) || this.gridW;
      const imgH = Number(provImg?.naturalHeight || provImg?.height) || this.gridH;
      if (imgW !== this.gridW || imgH !== this.gridH) {
        this.gridW = imgW;
        this.gridH = imgH;
        this._initGridBuffers();
      }
      const gridW = this.gridW;
      const gridH = this.gridH;
      const tmp = document.createElement('canvas');
      tmp.width = gridW;
      tmp.height = gridH;
      const tctx = tmp.getContext('2d');
      tctx.drawImage(provImg, 0, 0, gridW, gridH);
      const px = tctx.getImageData(0, 0, gridW, gridH).data;

      const total = gridW * gridH;
      this.provIdGrid = new Uint16Array(total);
      for (let i = 0; i < total; i++) {
        const idx = i * 4;
        const packed = (px[idx] << 16) | (px[idx + 1] << 8) | px[idx + 2];
        const p = this.sim.provByRgb.get(packed);
        this.provIdGrid[i] = p ? p.id : 0;
      }

      this.provEdgeMask = new Uint8Array(total);
      const maxPidBound = this._getMaxProvId();
      this.provBounds = new Uint16Array(maxPidBound * 4);
      for (let id = 0; id < maxPidBound; id++) {
        this.provBounds[id * 4] = gridW;
        this.provBounds[id * 4 + 1] = gridH;
        this.provBounds[id * 4 + 2] = 0;
        this.provBounds[id * 4 + 3] = 0;
      }

      for (let y = 0; y < gridH; y++) {
        const row = y * gridW;
        for (let x = 0; x < gridW; x++) {
          const idx = row + x;
          const cur = this.provIdGrid[idx];
          const bOff = cur * 4;
          if (x < this.provBounds[bOff]) this.provBounds[bOff] = x;
          if (y < this.provBounds[bOff + 1]) this.provBounds[bOff + 1] = y;
          if (x > this.provBounds[bOff + 2]) this.provBounds[bOff + 2] = x;
          if (y > this.provBounds[bOff + 3]) this.provBounds[bOff + 3] = y;
          if (x < gridW - 1 && y < gridH - 1) {
            if (cur !== this.provIdGrid[idx + 1] || cur !== this.provIdGrid[idx + gridW]) {
              this.provEdgeMask[idx] = 1;
            }
          }
        }
      }

      // 构建原生底图深褐墨水地块细网层（在 gridW x gridH 下构建，render 时按世界比例叠加）
      this.provGridCanvas = document.createElement('canvas');
      this.provGridCanvas.width = gridW;
      this.provGridCanvas.height = gridH;
      const gridCtx = this.provGridCanvas.getContext('2d');
      const gridImg = gridCtx.createImageData(gridW, gridH);
      const gd = gridImg.data;
      for (let i = 0; i < total; i++) {
        if (!this.provEdgeMask[i]) continue;
        const pid = this.provIdGrid[i];
        const p = this.sim.provById.get(pid);
        if (!p || p.kind === 'wasteland' || pid === 2) continue;
        const o = i * 4;
        gd[o] = 76;
        gd[o + 1] = 56;
        gd[o + 2] = 36;
        gd[o + 3] = 255;
      }
      gridCtx.putImageData(gridImg, 0, 0);

      this.miniBaseCanvas.getContext('2d').drawImage(relief, 0, 0, this.miniW, this.miniH);
      this.assetsReady = true;
      this.sim.dirtyTerritory = true;
      this.sim.dirtyFlood = true;
      this.rebuildFloodOverlay();
      this.resize();
      const [legOx, legOy] = this.sim?.meta?.legacy_origin_px || [0, 0];
      const jieyiPos = this.sim?.settlementById?.get('cap_jieyi')?.pos_px;
      const defaultZoom = this.getDefaultZoom();
      if (['v9_true_geo', 'v92_zhou_hexi_r2'].includes(this.sim?.meta?.geoVersion) && Array.isArray(jieyiPos)) {
        this.centerOn(
          jieyiPos[0] + Math.round(this.worldW * 0.043),
          jieyiPos[1] - Math.round(this.worldH * 0.060),
          defaultZoom
        );
      } else {
        this.centerOn(1480 + legOx, 1280 + legOy, defaultZoom);
      }
    }

    rebuildFloodOverlay() {
      if (!this.provIdGrid || !this.floodOverlayCanvas || !this.floodOverlayCtx || !this.floodOverlayImgData) return;
      const gridW = this.gridW;
      const gridH = this.gridH;
      const maxId = this._getMaxProvId();
      const stageLut = new Uint8Array(maxId);
      const exploredLut = new Uint8Array(maxId);
      let anyFlood = false;
      const markerTiles = [];
      const activeLv = (this.sim.floodActive || this.sim.floodPeakActive)
        ? Math.max(0, Math.min(3, Math.round(this.sim.currentFloodLevel || this.sim.plannedFloodLevel || 0)))
        : 0;
      const isFounding = this.sim.phase === 'founding';
      for (const p of this.sim.provById.values()) {
        if (!p) continue;
        const exp = (!isFounding && this.sim.isExplored?.(p.id)) ? 1 : 0;
        exploredLut[p.id] = exp;
        if (p.isFloodedNow && activeLv >= 1) {
          stageLut[p.id] = Math.max(1, Math.min(3, p.currentFloodStage || activeLv));
          anyFlood = true;
          if (exp && p.centroid_px) markerTiles.push(p);
        }
      }
      if (!anyFlood) {
        this._floodMarkerTiles = [];
        this.floodOverlayCtx.clearRect?.(0, 0, gridW, gridH);
        this.floodOverlayHasPixels = false;
        return;
      }
      this._floodMarkerTiles = markerTiles;
      const grid = this.provIdGrid;
      const data = this.floodOverlayImgData.data;
      const total = gridW * gridH;
      for (let i = 0; i < total; i++) {
        const pid = grid[i];
        const st = stageLut[pid];
        const o = i * 4;
        if (!st || !exploredLut[pid]) {
          data[o + 3] = 0;
          continue;
        }
        const x = i % gridW;
        const y = (i / gridW) | 0;
        const isRim = (x > 0 && stageLut[grid[i - 1]] === 0)
          || (x + 1 < gridW && stageLut[grid[i + 1]] === 0)
          || (y > 0 && stageLut[grid[i - gridW]] === 0)
          || (y + 1 < gridH && stageLut[grid[i + gridW]] === 0);
        const wave = ((x * 3 + y * 5) & 15) === 0 ? 10 : 0;
        if (isRim) {
          data[o] = 158;
          data[o + 1] = 206;
          data[o + 2] = 224;
          data[o + 3] = 212;
        } else if (st >= 3) {
          data[o] = 62 + wave;
          data[o + 1] = 88 + wave;
          data[o + 2] = 104;
          data[o + 3] = 198;
        } else if (st === 2) {
          data[o] = 74 + wave;
          data[o + 1] = 112 + wave;
          data[o + 2] = 128;
          data[o + 3] = 168;
        } else {
          data[o] = 86 + wave;
          data[o + 1] = 136 + wave;
          data[o + 2] = 156;
          data[o + 3] = 136;
        }
      }
      this.floodOverlayCtx.putImageData?.(this.floodOverlayImgData, 0, 0);
      this.floodOverlayHasPixels = true;
    }

    resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      this.canvas.width = Math.max(320, Math.floor(rect.width));
      this.canvas.height = Math.max(240, Math.floor(rect.height));
      const minClamp = ['v9_true_geo', 'v92_zhou_hexi_r2'].includes(this.sim?.meta?.geoVersion) ? 0.12 : 0.18;
      this.minZoom = Math.max(minClamp, Math.min(this.canvas.width / this.worldW, this.canvas.height / this.worldH) * 0.90);
    }

    centerOn(wx, wy, zoom = null) {
      if (zoom !== null) this.cam.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, zoom));
      this.cam.x = wx;
      this.cam.y = wy;
      this._clampCamera();
    }

    _clampCamera() {
      const cw = Number(this.canvas.width) || 1280;
      const ch = Number(this.canvas.height) || 800;
      const halfW = cw / (2 * this.cam.zoom);
      const halfH = ch / (2 * this.cam.zoom);
      this.cam.x = Math.max(halfW * 0.4, Math.min(this.worldW - halfW * 0.4, this.cam.x));
      this.cam.y = Math.max(halfH * 0.4, Math.min(this.worldH - halfH * 0.4, this.cam.y));
    }

    /**
     * 地图视口边缘滚屏 + 键盘 WASD/方向键平移
     */
    _edgeRamp(dist, margin) {
      if (dist >= margin) return 0;
      const t = Math.max(0, Math.min(1, (margin - dist) / Math.max(1, margin)));
      return 0.35 + 0.65 * t;
    }

    _hasOpenBlockingModal() {
      if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return false;
      if (this.actorsMgr.pendingThreat || this.actorsMgr.pendingProtectorEvent || this.actorsMgr.pendingConquest || this.actorsMgr.pendingMajorVictory) return true;
      if (this.sim?.pendingFloodWarning) return true;
      return Boolean(document.querySelector('.event-modal:not([hidden])'));
    }

    updateEdgeScroll(dtSec) {
      if (this.pointer.dragging || this._hasOpenBlockingModal()) {
        this.pointer.edgeEnterAt = 0;
        return;
      }

      let vx = 0;
      let vy = 0;

      // 1. 键盘 WASD / 方向键直接平移（不受边缘滚屏开关限制）
      if (this.keysHeld && this.keysHeld.size > 0) {
        if (this.keysHeld.has('ArrowLeft') || this.keysHeld.has('KeyA')) vx -= 1;
        if (this.keysHeld.has('ArrowRight') || this.keysHeld.has('KeyD')) vx += 1;
        if (this.keysHeld.has('ArrowUp') || this.keysHeld.has('KeyW')) vy -= 1;
        if (this.keysHeld.has('ArrowDown') || this.keysHeld.has('KeyS')) vy += 1;
      }

      // 2. 以地图画布边界为准，指针命中界面控件时暂停鼠标滚屏。
      let mouseEdgeActive = false;
      if (this.edgeScrollEnabled && this.pointer.insideWin && vx === 0 && vy === 0) {
        const { wx, wy } = this.pointer;
        const rect = this.canvas.getBoundingClientRect();
        if (wx >= rect.left && wx < rect.right && wy >= rect.top && wy < rect.bottom) {
          const margin = Math.max(24, Math.min(96, Number(this.edgeMargin) || DEFAULT_EDGE_MARGIN));
          const evx = this._edgeRamp(rect.right - wx, margin) - this._edgeRamp(wx - rect.left, margin);
          const evy = this._edgeRamp(rect.bottom - wy, margin) - this._edgeRamp(wy - rect.top, margin);
          if (evx !== 0 || evy !== 0) {
            // 浮窗可能在鼠标静止时打开或收起，按当前指针命中判断。
            const hit = typeof document !== 'undefined' ? document.elementFromPoint?.(wx, wy) : null;
            const overHud = hit ? hit !== this.canvas : this.pointer.overHud;
            if (!overHud) {
              const nowMs = (typeof performance !== 'undefined' && typeof performance.now === 'function')
                ? performance.now()
                : Date.now();
              if (!this.pointer.edgeEnterAt) this.pointer.edgeEnterAt = nowMs;
              if ((nowMs - this.pointer.edgeEnterAt) < EDGE_DWELL_MS) return;
              vx = evx;
              vy = evy;
              mouseEdgeActive = true;
            }
          }
        }
      }
      if (!mouseEdgeActive && vx === 0 && vy === 0) {
        this.pointer.edgeEnterAt = 0;
      }

      if (vx !== 0 || vy !== 0) {
        const speedMult = Math.max(0.5, Math.min(2.0, Number(this.edgeSpeedMult) || 1.0));
        const speedWorld = (820 * speedMult * Math.min(0.05, dtSec)) / this.cam.zoom;
        this.cam.x += vx * speedWorld;
        this.cam.y += vy * speedWorld;
        this._clampCamera();
      }
    }

    screenToWorld(sx, sy) {
      return {
        x: (sx - this.canvas.width * 0.5) / this.cam.zoom + this.cam.x,
        y: (sy - this.canvas.height * 0.5) / this.cam.zoom + this.cam.y,
      };
    }

    pickProvinceAtWorld(wx, wy) {
      if (!this.provIdGrid || !Number.isFinite(wx) || !Number.isFinite(wy)) return null;
      const gx = Math.floor((wx * this.gridW) / this.worldW);
      const gy = Math.floor((wy * this.gridH) / this.worldH);
      if (gx < 0 || gy < 0 || gx >= this.gridW || gy >= this.gridH) return null;
      const pid = this.provIdGrid[gy * this.gridW + gx];
      return this.sim.provById.get(pid) || null;
    }

    pickProvAtScreen(sx, sy) {
      const w = this.screenToWorld(sx, sy);
      return this.pickProvinceAtWorld(w.x, w.y);
    }

    _territorySurface() {
      return [this.filterMode, this.filterMode === 'political' && this.cam.zoom < 0.58,
        this.gridW, this.gridH, this.miniW, this.miniH, this.sim.phase].join('|');
    }

    disposeTerritoryWorker() {
      const state = this._territoryRasterState;
      this._territoryRasterState = null;
      this._territoryDrawnSurface = null;
      if (!state) return;
      clearTimeout(state.timer);
      state.worker.terminate();
    }

    _disableTerritoryWorker(state) {
      if (this._territoryRasterState !== state) return;
      this.disposeTerritoryWorker();
      this._territoryWorkerFailed = true;
      this.sim.dirtyTerritory = true;
    }

    _startTerritoryRasterJob(state, entry) {
      state.active = entry;
      const recycled = state.recycled;
      state.recycled = null;
      const transfer = recycled ? [recycled.overlay, recycled.mini] : [];
      state.worker.postMessage({ job: entry.job, recycled }, transfer);
      state.timer = setTimeout(() => this._disableTerritoryWorker(state), 2500);
    }

    _queueTerritoryRaster(job, surface) {
      if (!this.sim.spectatorMode || this._territoryWorkerFailed || typeof Worker !== 'function' ||
          typeof ImageData !== 'function' || this._disableTerritoryRasterForTest) return false;
      try {
        let state = this._territoryRasterState;
        if (state && (state.grid !== this.provIdGrid || state.edges !== this.provEdgeMask)) {
          this.disposeTerritoryWorker();
          return false;
        }
        if (!state) {
          const source = rasterTerritory.toString() + '\n(' + territoryRasterWorkerMain.toString() + ')();';
          const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
          let worker;
          try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
          state = { worker, grid: this.provIdGrid, edges: this.provEdgeMask, active: null, next: null, recycled: null, timer: null };
          this._territoryRasterState = state;
          worker.onerror = (event) => { event.preventDefault?.(); this._disableTerritoryWorker(state); };
          worker.onmessage = ({ data: result }) => {
            if (this._territoryRasterState !== state) return;
            const entry = state.active;
            if (!entry || entry.job.token !== result?.token) return;
            clearTimeout(state.timer);
            state.active = null;
            try {
              if (this.sim.spectatorMode && this._territorySurface() === entry.surface && this.provIdGrid === state.grid) {
                const oldOverlay = this.overlayImgData.data.buffer, oldMini = this.miniFogImgData.data.buffer;
                this.overlayImgData = new ImageData(result.overlay, entry.job.gridW, entry.job.gridH);
                this.miniFogImgData = new ImageData(result.mini, entry.job.miniW, entry.job.miniH);
                this.overlayCtx.putImageData(this.overlayImgData, 0, 0);
                this._baseOverlayEpoch = (this._baseOverlayEpoch || 0) + 1;
                this.miniFogCtx.putImageData(this.miniFogImgData, 0, 0);
                state.recycled = { overlay: oldOverlay, mini: oldMini };
                this._territoryRasterCompleted = (this._territoryRasterCompleted || 0) + 1;
              } else state.recycled = { overlay: result.overlay.buffer, mini: result.mini.buffer };
              const next = state.next; state.next = null;
              if (next && this.sim.spectatorMode && next.surface === this._territorySurface()) this._startTerritoryRasterJob(state, next);
            } catch { this._disableTerritoryWorker(state); }
          };
          worker.postMessage({ init: true, grid: state.grid, edges: state.edges });
        }
        this._territoryRasterToken = (this._territoryRasterToken || 0) + 1;
        const entry = { surface, job: { ...job, token: this._territoryRasterToken } };
        if (state.active) state.next = entry; // One active job and only the latest pending board.
        else this._startTerritoryRasterJob(state, entry);
        return true;
      } catch {
        this.disposeTerritoryWorker();
        this._territoryWorkerFailed = true;
        return false;
      }
    }

    rebuildTerritoryCache() {
      if (!this.assetsReady) return;
      const gridW = this.gridW;
      const gridH = this.gridH;
      const miniW = this.miniW;
      const miniH = this.miniH;
      const maxId = this._getMaxProvId();
      const fillR = new Uint8Array(maxId);
      const fillG = new Uint8Array(maxId);
      const fillB = new Uint8Array(maxId);
      const fillA = new Uint8Array(maxId);
      const borderR = new Uint8Array(maxId);
      const borderG = new Uint8Array(maxId);
      const borderB = new Uint8Array(maxId);
      const visFlag = new Uint8Array(maxId); // 0=未探迷雾 1=已探暗影 2=视野明朗
      const regionGroup = new Uint16Array(maxId);
      const isWaste = new Uint8Array(maxId);
      const freshMask = new Uint8Array(maxId);

      const isFounding = this.sim.phase === 'founding';
      const sIdMap = new Map();
      const macro = this.filterMode === 'political' && this.cam.zoom < 0.58;
      this._macroBorders = macro;
      const groups = new Map();
      const seats = new Map();
      let sCounter = 1;
      for (const s of this.sim.settlements) {
        if (s.is_reserved_slot) continue;
        const key = macro && this.sim.getPolityKeyForSettlement(s);
        const group = key || s.id;
        if (!groups.has(group)) groups.set(group, sCounter++);
        sIdMap.set(s.id, groups.get(group));
        if (!key || !this.sim.isExplored(s.anchor_id) || (seats.get(key)?.tier || 0) >= (s.tier || 1)) continue;
        seats.set(key, s);
      }
      this._macroSeats = seats;

      for (const p of this.sim.provById.values()) {
        if (p.kind === 'wasteland') isWaste[p.id] = 1;
        const explored = !isFounding && this.sim.isExplored(p.id);
        if (explored && p.settlement_id && sIdMap.has(p.settlement_id)) regionGroup[p.id] = sIdMap.get(p.settlement_id);
        const visible = !isFounding && this.sim.isVisible(p.id);
        visFlag[p.id] = visible ? 2 : (explored ? 1 : 0);

        if (!explored) continue;
        if (p.kind === 'fresh_lake' || p.is_fresh_lake) freshMask[p.id] = 1;

        let col = null;
        let bCol = null;
        if (this.filterMode === 'political') {
          const settle = p.settlement_id ? this.sim.settlementById.get(p.settlement_id) : null;
          if (settle && !settle.is_reserved_slot) {
            const rel = this.sim.getSettlementRelation(settle);
            if (rel === 'friendly' && settle.subType === 'nominal') {
              col = RELATION_TERRITORY_RGBA.friendly_nominal;
              bCol = RELATION_BORDER_RGB.friendly_nominal;
            } else if (rel === 'quwo' && settle.subType === 'nominal') {
              col = RELATION_TERRITORY_RGBA.quwo_nominal;
              bCol = RELATION_BORDER_RGB.quwo_nominal;
            } else if (rel === 'jin_yi' && settle.subType === 'nominal') {
              col = RELATION_TERRITORY_RGBA.jin_yi_nominal;
              bCol = RELATION_BORDER_RGB.jin_yi_nominal;
            } else {
              col = RELATION_TERRITORY_RGBA[rel] || RELATION_TERRITORY_RGBA.neutral;
              bCol = RELATION_BORDER_RGB[rel] || RELATION_BORDER_RGB.neutral;
            }
          } else if (p.kind === 'tribe' && (this.sim.nomadCamps || []).some((nc) => !nc.cleared && nc.anchor_id === p.id)) {
            regionGroup[p.id] = 9000;
            col = [188, 52, 42, 42];
            bCol = RELATION_BORDER_RGB.tribe;
          } else if (p.kind === 'fresh_lake' || p.is_fresh_lake) {
            col = [48, 134, 176, 215];
            bCol = [175, 228, 244];
          } else if (p.kind === 'wasteland') {
            col = [32, 28, 25, 36];
          }
        } else if (this.filterMode === 'terrain') {
          col = (p.kind === 'fresh_lake' || p.is_fresh_lake) ? [48, 134, 176, 215] : (TERRAIN_TINT[p.terrain_id] || null);
        } else if (this.filterMode === 'water') {
          const wd = this.sim.getProvWaterDist ? this.sim.getProvWaterDist(p) : (p.has_water ? 1 : 5);
          const fMax = p.floodMaxLevel || (p.flood_prone ? 2 : 0);
          if (p.kind === 'fresh_lake' || p.is_fresh_lake) {
            col = [42, 140, 188, 225];
            bCol = [180, 232, 248];
          } else if (p.has_spring) col = [64, 212, 236, 155];
          else if (fMax >= 3) col = [212, 86, 52, 145];
          else if (fMax === 2) col = [218, 134, 58, 128];
          else if (fMax === 1) col = [216, 178, 72, 112];
          else if (wd <= 2) col = [86, 162, 198, 110];
          else if (wd <= 4) col = [142, 178, 122, 85];
          else if (p.passable) col = [138, 102, 74, 72];
        }
        if (col) {
          fillR[p.id] = col[0];
          fillG[p.id] = col[1];
          fillB[p.id] = col[2];
          fillA[p.id] = col[3];
        }
        if (bCol) {
          borderR[p.id] = bCol[0];
          borderG[p.id] = bCol[1];
          borderB[p.id] = bCol[2];
        }
      }

      const job = { gridW, gridH, miniW, miniH, filterMode: this.filterMode, fillR, fillG, fillB, fillA,
        borderR, borderG, borderB, visFlag, regionGroup, isWaste, freshMask };
      const surface = this._territorySurface();
      // First draw, filter/zoom-band change, load, and non-spectator mode retain the immediate path.
      if (this._territoryDrawnSurface === surface && this._queueTerritoryRaster(job, surface)) {
        this.sim.dirtyTerritory = false;
        this.sim.dirtyFog = false;
        return;
      }
      if (this._territoryRasterState) this.disposeTerritoryWorker();
      if (!this.territoryDistBuf || this.territoryDistBuf.length !== gridW * gridH) {
        this.territoryDistBuf = new Uint8Array(gridW * gridH);
      }
      rasterTerritory(job, this.provIdGrid, this.provEdgeMask, this.overlayImgData.data, this.miniFogImgData.data, this.territoryDistBuf);
      this.overlayCtx.putImageData(this.overlayImgData, 0, 0);
      this._baseOverlayEpoch = (this._baseOverlayEpoch || 0) + 1;
      this.miniFogCtx.putImageData(this.miniFogImgData, 0, 0);
      this._territoryDrawnSurface = surface;

      this.sim.dirtyTerritory = false;
      this.sim.dirtyFog = false;
    }

    _drawSprite(sheet, rectInfo, wx, wy, scale = 1.0, flipX = false) {
      if (!sheet || !rectInfo) return;
      const [rx, ry, rw, rh] = rectInfo.rect;
      const [ax, ay] = rectInfo.anchor;
      if (!flipX) {
        this.ctx.drawImage(sheet, rx, ry, rw, rh, wx - ax * scale, wy - ay * scale, rw * scale, rh * scale);
        return;
      }
      this.ctx.save();
      this.ctx.translate(wx, wy);
      this.ctx.scale(-1, 1);
      this.ctx.drawImage(sheet, rx, ry, rw, rh, -ax * scale, -ay * scale, rw * scale, rh * scale);
      this.ctx.restore();
    }

    _drawOfficialRoads() {
      if (this.sim.phase === 'founding') return;
      const segments = this.sim.officialRoadSegments;
      const rp = this.sim.roadProject;
      if ((!segments || segments.length === 0) && (!rp || !rp.active)) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const fords = new Map();
      const traceRoad = (routeIds, exploredOnly) => {
        ctx.beginPath();
        let previous = null;
        let drawing = false;
        for (const id of routeIds) {
          const current = this.sim.provById.get(id);
          if (!current || (exploredOnly && !this.sim.isExplored(id))) {
            previous = null;
            drawing = false;
            continue;
          }
          if (previous) {
            const edge = previous.neighbors.find((neighbor) => neighbor.id === id);
            if (edge?.crossing === 'land') {
              if (!drawing) ctx.moveTo(...previous.centroid_px);
              ctx.lineTo(...current.centroid_px);
              drawing = true;
            } else {
              drawing = false;
              if (edge?.crossing === 'ford' && !this.sim.hasBridgeBetween(previous.id, id)) {
                fords.set(this.sim.bridgeEdgeKey(previous.id, id), [previous.centroid_px, current.centroid_px]);
              }
            }
          }
          previous = current;
        }
      };

      for (const seg of segments || []) {
        if (seg.length < 2) continue;
        traceRoad(seg, true);
        ctx.strokeStyle = 'rgba(72, 54, 34, 0.28)';
        ctx.lineWidth = 4.6;
        ctx.setLineDash([]);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(224, 196, 134, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([8, 6]);
        ctx.stroke();
      }

      if (rp && rp.active && rp.routeIds && rp.routeIds.length >= 2) {
        traceRoad(rp.routeIds, false);
        ctx.strokeStyle = 'rgba(128, 214, 152, 0.72)';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([6, 6]);
        ctx.stroke();

        if (rp.pendingIds && rp.pendingIds.length > 0) {
          const curTile = this.sim.provById.get(rp.pendingIds[0]);
          if (curTile) {
            const [tx, ty] = curTile.centroid_px;
            ctx.setLineDash([]);
            ctx.strokeStyle = 'rgba(128, 214, 152, 0.92)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(tx, ty, 15, 0, Math.PI * 2);
            ctx.stroke();
            this._drawLabel(tx, ty - 24, `筑路 ${Math.floor(rp.tileProgress)}%`, '#bfeec7', 'rgba(20, 32, 22, 0.88)', '#7fc087');
          }
        }
      }
      for (const [[x1, y1], [x2, y2]] of fords.values()) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = '#284b4c';
        ctx.lineWidth = 5;
        ctx.setLineDash([3, 6]);
        ctx.stroke();
        ctx.strokeStyle = '#9bdcca';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        if (this.cam.zoom >= 0.45) {
          this._drawLabel((x1 + x2) / 2, (y1 + y2) / 2 - 9, '渡口', '#e1f8e9', 'rgba(20, 48, 47, 0.94)', '#78b7a8');
        }
      }
      ctx.restore();
    }

    _getSettlementCapitalV9SpriteKey(s) {
      const tier = Number(s?.tier) || 1;
      if (tier < 5 || s.is_reserved_slot) return null;
      const originalSeat = !s.entityUid || s.entityUid === s.id + '_0';
      if (tier === 5) {
        if (originalSeat && s.id === 'cap_jieyi') return 't5_city_jieyi';
        const playerBuilt = s.id === this.sim.playerSettlementId || s.sprite_type === 't4_city_ply';
        return playerBuilt ? 't5_city_player' : 't5_city_jieyi';
      }
      if (originalSeat && tier >= 7 && s.id === 'cap_luoyi') return 't7_royal_zhou';
      const seatKey = 't6_seat_' + s.id;
      if (originalSeat && Object.hasOwn(this.atlas?.capitals_v9 ?? {}, seatKey)) return seatKey;
      if (s.sprite_type === 't6_capital_ply' || s.id === this.sim.playerSettlementId) return 't6_capital_ply';
      return null;
    }

    _getCapitalBannerColor(s) {
      if (s.owner === 'player_bandit') return RELATION_HEX.player;
      if (s.owner === 'jieyi') return RELATION_HEX.friendly;
      return RELATION_HEX[s.owner] || RELATION_HEX.neutral;
    }

    _drawCapitalBanner(s, frame, cx, cy, scale) {
      if (!frame.banner) return;
      const [ax, ay] = frame.anchor;
      const [fx, fy] = frame.banner;
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(cx + (fx - ax) * scale, cy + (fy - ay) * scale);
      const bannerScale = scale * (frame.pixelRatio || 1);
      ctx.scale(bannerScale, bannerScale);
      ctx.strokeStyle = '#3c3024';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -24);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -23);
      ctx.lineTo(20, -21);
      ctx.lineTo(15, -16);
      ctx.lineTo(19, -12);
      ctx.lineTo(0, -13);
      ctx.closePath();
      ctx.fillStyle = this._getCapitalBannerColor(s);
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.strokeStyle = '#e6c481';
      ctx.beginPath();
      ctx.moveTo(2, -21);
      ctx.lineTo(16, -19.5);
      ctx.stroke();
      ctx.restore();
    }

    _getSettlementV62SpriteKey(s) {
      const isPly = s.owner === 'player' || s.owner === 'player_bandit';
      if (s.kind === 'bandit') return 'bandit_camp';
      if (s.hierarchy === 'capital' || s.hierarchy === 'city' || s.tier >= 5) {
        return isPly ? 't4_city_ply' : 't4_city_jieyi';
      }
      if (s.hierarchy === 'town' || s.tier === 4) {
        return isPly ? 't3_town_ply' : 't3_town_quwo';
      }
      if (s.hierarchy === 'stronghold' || s.tier === 3 || s.id === 'v_yuqiu') {
        return isPly ? 't2_magnate_ply' : 't2_magnate';
      }
      if (s.tier === 2) {
        return isPly ? 't2_palisade_ply' : 't2_palisade_neu';
      }
      return 't1_village';
    }

    _drawGeoWatermarkLabels() {
      if (!['v9_true_geo', 'v92_zhou_hexi_r2'].includes(this.sim?.meta?.geoVersion)) return;
      const ctx = this.ctx;
      if (!ctx || typeof ctx.fillText !== 'function') return;
      const isFounding = this.sim.phase === 'founding';
      const labels = [
        { text: '大  河', x: 760, y: 1760, kind: 'river' },
        { text: '汾  水', x: 1620, y: 2440, kind: 'river' },
        { text: '涑  水', x: 1180, y: 3110, kind: 'river' },
        { text: '沁  水', x: 2630, y: 2480, kind: 'river' },
        { text: '太 行 山 脊', x: 3390, y: 1850, kind: 'mtn' },
        { text: '王 屋 山', x: 2220, y: 3150, kind: 'mtn' },
        { text: '中 条 山 脉', x: 1260, y: 3340, kind: 'mtn' },
        { text: '吕 梁 山 岭', x: 1280, y: 1220, kind: 'mtn' },
        { text: '晋 中 盆 地', x: 2140, y: 840, kind: 'reg' },
        { text: '河 内 平 原', x: 3180, y: 3060, kind: 'reg' },
        { text: '河  西', x: 560, y: 2940, kind: 'reg' },
      ];
      if (this.sim.meta.geoVersion === 'v92_zhou_hexi_r2') {
        labels.push(
          { text: '东周王畿 / 洛邑', x: 2336, y: 3500, kind: 'reg', requiresDiscovery: true },
          { text: '伊  洛', x: 2600, y: 3620, kind: 'river', requiresDiscovery: true },
          { text: '西 崤 山', x: 1328, y: 3860, kind: 'mtn', requiresDiscovery: true },
          { text: '东 崤 山', x: 3080, y: 3820, kind: 'mtn', requiresDiscovery: true },
          { text: '北 洛 水', x: 210, y: 2525, kind: 'river', requiresDiscovery: true },
          { text: '渭  水', x: 461, y: 3655, kind: 'river', requiresDiscovery: true },
          { text: '梁 · 少梁', x: 612, y: 2660, kind: 'reg', requiresDiscovery: true },
          { text: '芮 · 大荔', x: 430, y: 3400, kind: 'reg', requiresDiscovery: true },
          { text: '犬  戎', x: 128, y: 2272, kind: 'reg', requiresDiscovery: true },
        );
      }
      const sx = this.worldW / 4160;
      const sy = this.worldH / 4000;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const lb of labels) {
        const lx = lb.x * sx;
        const ly = lb.y * sy;
        if (lb.requiresDiscovery || (!isFounding && typeof this.sim.isExplored === 'function' && this.provIdGrid)) {
          if (!this.provIdGrid) continue;
          const p = this.pickProvinceAtWorld(lx, ly);
          if (!p || !this.sim.isExplored(p.id)) continue;
        }
        ctx.font = lb.kind === 'mtn'
          ? '600 26px "Noto Serif SC", "KaiTi", serif'
          : (lb.kind === 'river' ? 'italic 600 24px "Noto Serif SC", "KaiTi", serif' : 'bold 25px "Noto Serif SC", serif');
        ctx.fillStyle = lb.kind === 'river'
          ? 'rgba(32, 78, 96, 0.56)'
          : (lb.kind === 'mtn' ? 'rgba(66, 52, 34, 0.48)' : 'rgba(84, 62, 36, 0.42)');
        ctx.fillText(lb.text, lx, ly);
      }
      ctx.restore();
    }

    _drawFoothillSprings() {
      if (this.sim.phase === 'founding') return;
      const springs = this.sim.springs || [];
      const ctx = this.ctx;
      for (const sp of springs) {
        if (!this.sim.isExplored(sp.province_id)) continue;
        const [sx, sy] = sp.pos_px;
        ctx.save();
        ctx.fillStyle = 'rgba(72, 206, 232, 0.92)';
        ctx.strokeStyle = '#12303c';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = 'rgba(138, 232, 248, 0.65)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sx, sy, 11.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        this._drawLabel(sx, sy + 15, `泉·${sp.name}`, '#bff4ff', 'rgba(14, 34, 42, 0.90)', '#4fc4dc');
      }
    }

    _drawFloodedTilesAndBridges(nowSec = 0) {
      const ctx = this.ctx;
      const pulse = 0.42 + 0.18 * Math.sin(nowSec * 3.2);
      // 1. 夏汛淹没不可通行格实时水波标记（与道路封闭/聚落受灾严格同源）
      if (this.sim.floodPeakActive || this.sim.floodActive) {
        const cullByViewport = Boolean(this.assetsReady);
        let minX = -Infinity;
        let maxX = Infinity;
        let minY = -Infinity;
        let maxY = Infinity;
        if (cullByViewport) {
          const zoom = Math.max(0.05, Number(this.cam.zoom) || 0.94);
          const halfW = (Number(this.canvas.width) || 1280) / (2 * zoom) + 48;
          const halfH = (Number(this.canvas.height) || 800) / (2 * zoom) + 48;
          minX = this.cam.x - halfW;
          maxX = this.cam.x + halfW;
          minY = this.cam.y - halfH;
          maxY = this.cam.y + halfH;
        }
        const provIter = Array.isArray(this._floodMarkerTiles)
          ? this._floodMarkerTiles
          : (this.sim.provById ? this.sim.provById.values() : (this.sim.provinces || []));
        for (const p of provIter) {
          if (!p || !p.isFloodedNow || !p.centroid_px || !this.sim.isExplored(p.id)) continue;
          const [fx, fy] = p.centroid_px;
          if (cullByViewport && (fx < minX || fx > maxX || fy < minY || fy > maxY)) continue;
          const stage = p.currentFloodStage || this.sim.currentFloodLevel || 1;
          ctx.save();
          ctx.fillStyle = stage >= 3
            ? `rgba(196, 86, 48, ${pulse * 0.55})`
            : `rgba(38, 134, 198, ${pulse * 0.65})`;
          ctx.strokeStyle = stage >= 3
            ? `rgba(255, 164, 104, ${pulse + 0.18})`
            : `rgba(116, 212, 255, ${pulse + 0.15})`;
          ctx.lineWidth = stage >= 3 ? 2.1 : 1.6;
          ctx.beginPath();
          ctx.arc(fx, fy, 17, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          if (this.cam.zoom >= 0.45) {
            ctx.fillStyle = p.is_official_road ? '#ffe4a8' : '#d4f4ff';
            ctx.font = 'bold 11px "Noto Serif SC", serif';
            ctx.textAlign = 'center';
            ctx.fillText('汛没', fx, fy + 4);
            if (p.is_official_road) {
              ctx.fillStyle = '#ff9d6e';
              ctx.font = 'bold 9px "Noto Serif SC", serif';
              ctx.fillText('封路', fx, fy + 14);
            }
          }
          ctx.restore();
        }
      }

      // 2. 已完工桥梁
      const bridgeKeys = Array.isArray(this.sim.builtBridges)
        ? this.sim.builtBridges
        : Object.keys(this.sim.builtBridges || {}).filter((k) => this.sim.builtBridges[k]);
      for (const edgeKey of bridgeKeys) {
        const parts = String(edgeKey).split('_');
        const pA = this.sim.provById.get(Number(parts[0]));
        const pB = this.sim.provById.get(Number(parts[1]));
        if (!pA || !pB) continue;
        const resistance = this.sim.getBridgeResistance(pA.id, pB.id);
        if (resistance === null || (!this.sim.isExplored(pA.id) && !this.sim.isExplored(pB.id))) continue;
        const [x1, y1] = pA.centroid_px;
        const [x2, y2] = pB.centroid_px;
        const mx = (x1 + x2) * 0.5;
        const my = (y1 + y2) * 0.5;
        ctx.save();
        const halfSpan = Math.hypot(x2 - x1, y2 - y1) / 2;
        const deckHalf = Math.min(halfSpan, Math.max(9, halfSpan * 0.75), 32);
        const deckWidth = 14 + 3 * resistance;
        const side = deckWidth / 2;
        ctx.translate(mx, my);
        ctx.rotate(Math.atan2(y2 - y1, x2 - x1));
        ctx.setLineDash([]);
        ctx.strokeStyle = '#604631';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(-halfSpan, 0);
        ctx.lineTo(halfSpan, 0);
        ctx.stroke();

        ctx.fillStyle = 'rgba(22, 30, 27, 0.52)';
        ctx.fillRect(-deckHalf - 1, -side + 1, deckHalf * 2 + 4, deckWidth + 3);
        if (resistance === 0) {
          for (const x of [-deckHalf * 0.55, deckHalf * 0.55]) {
            ctx.beginPath();
            ctx.moveTo(x, -side - 6);
            ctx.lineTo(x + 3.5, -side - 2);
            ctx.lineTo(x + 3.5, side + 2);
            ctx.lineTo(x, side + 6);
            ctx.lineTo(x - 3.5, side + 2);
            ctx.lineTo(x - 3.5, -side - 2);
            ctx.closePath();
            ctx.fillStyle = '#6e472d';
            ctx.fill();
            ctx.strokeStyle = '#ca9861';
            ctx.lineWidth = 0.9;
            ctx.stroke();
          }
        } else if (resistance === 1) {
          for (const x of [-deckHalf * 0.62, deckHalf * 0.62]) {
            ctx.fillStyle = '#503320';
            ctx.fillRect(x - 2.5, -side - 4.5, 5, deckWidth + 9);
            ctx.fillStyle = '#ae7543';
            ctx.fillRect(x - 1.75, -side - 3.5, 3.5, deckWidth + 7);
          }
        }
        ctx.fillStyle = '#563621';
        ctx.fillRect(-deckHalf, -side, deckHalf * 2, deckWidth);
        const plankCount = Math.max(2, Math.round(deckHalf * 2 / 4));
        const plankWidth = deckHalf * 2 / plankCount;
        for (let i = 0; i < plankCount; i++) {
          ctx.fillStyle = resistance === 2 ? (i % 2 === 0 ? '#c29867' : '#ac7d4d')
            : (i % 2 === 0 ? '#c79152' : '#b47b43');
          ctx.fillRect(-deckHalf + i * plankWidth + 0.4, -side + 2, Math.max(0, plankWidth - 0.8), deckWidth - 4);
        }
        ctx.fillStyle = '#e4b876';
        ctx.fillRect(-deckHalf, -side, deckHalf * 2, 1.5);
        ctx.fillRect(-deckHalf, side - 1.5, deckHalf * 2, 1.5);
        for (const x of [-deckHalf, 0, deckHalf]) {
          ctx.fillStyle = '#4f311e';
          ctx.fillRect(x - 1.8, -side - 2, 3.6, 4.5);
          ctx.fillRect(x - 1.8, side - 2, 3.6, 4.5);
          ctx.fillStyle = '#edc589';
          ctx.fillRect(x - 1.25, -side - 1.5, 2.5, 1.5);
          ctx.fillRect(x - 1.25, side - 1.5, 2.5, 1.5);
        }
        if (resistance === 2) {
          const pierLength = Math.min(11, deckHalf * 0.6);
          const pierHeight = deckWidth + 10;
          for (const end of [-deckHalf, deckHalf]) {
            const left = end - pierLength / 2;
            ctx.fillStyle = '#4a4b45';
            ctx.fillRect(left, -pierHeight / 2 + 1, pierLength + 2, pierHeight + 1);
            ctx.fillStyle = '#777b73';
            ctx.fillRect(left, -pierHeight / 2, pierLength, pierHeight);
            const courseHeight = pierHeight / 5;
            for (let row = 0; row < 5; row++) {
              const top = -pierHeight / 2 + row * courseHeight;
              const joint = left + pierLength * (row % 2 === 0 ? 0.43 : 0.67);
              ctx.fillStyle = row % 2 === 0 ? '#bcc0b1' : '#a5aa9d';
              ctx.fillRect(left + 0.5, top + 0.5, joint - left - 0.9, courseHeight - 0.9);
              ctx.fillStyle = '#8e9589';
              ctx.fillRect(joint + 0.4, top + 0.5, left + pierLength - joint - 0.9, courseHeight - 0.9);
            }
          }
        }
        ctx.restore();
        if (this.cam.zoom >= 0.45) {
          const name = this.sim.getBridgeSpec(resistance).name;
          this._drawLabel(mx, my - 22, name + ' · 抗' + resistance, '#fff0c2', 'rgba(46, 30, 14, 0.92)', '#d8a94c');
        }
      }

      // 3. 在建桥梁进度虚线
      for (const proj of this.sim.bridgeProjects || []) {
        const pA = this.sim.provById.get(proj.provA);
        const pB = this.sim.provById.get(proj.provB);
        if (!pA || !pB) continue;
        const [x1, y1] = pA.centroid_px;
        const [x2, y2] = pB.centroid_px;
        const mx = (x1 + x2) * 0.5;
        const my = (y1 + y2) * 0.5;
        ctx.save();
        ctx.strokeStyle = 'rgba(240, 198, 92, 0.85)';
        ctx.setLineDash([6, 5]);
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.restore();
        this._drawLabel(mx, my - 6, `架桥 ${proj.progress}/${proj.totalDays}日`, '#fde39a', 'rgba(42, 30, 12, 0.94)', '#dfab47');
      }
    }

    _getActorRelation(actor) {
      if (actor.faction === 'player' || actor.faction === 'player_bandit') return 'player';
      if (actor.faction === 'companion') return 'quwo';
      if (actor.role === 'caravan' || actor.role === 'refugee') return 'neutral';
      if (
        actor.role === 'hostile'
        || actor.role === 'bandit_raider'
        || actor.role === 'roaming_bandit'
        || actor.role === 'nomad_raider'
        || actor.role === 'village_defender'
        || actor.hostileToPlayer
        || this.sim.isFactionHostile(actor.faction)
      ) {
        return 'hostile';
      }
      if (actor.homeSettlementId) {
        const hs = this.sim.settlementById.get(actor.homeSettlementId);
        if (hs) return this.sim.getSettlementRelation(hs);
      }
      if (actor.faction === 'jieyi') {
        return this.sim.diplomacy.jieyi === 'hostile' ? 'hostile' : 'friendly';
      }
      if (['quwo', 'jin_yi', 'state_huo', 'state_geng', 'state_wei', 'state_yu', 'state_guo', 'state_qin', 'state_zhou', 'state_liang', 'state_rui', 'state_xun', 'state_jia'].includes(actor.faction)) {
        return this.sim.diplomacy[actor.faction] === 'hostile' ? 'hostile' : actor.faction;
      }
      return 'neutral';
    }

    _drawNextStepArrow(ax, ay, nx, ny, actor) {
      const dx = nx - ax;
      const dy = ny - ay;
      const dist = Math.hypot(dx, dy);
      if (dist < 16) return;

      const ctx = this.ctx;
      const rel = this._getActorRelation(actor);
      let col = 'rgba(223, 184, 86, 0.34)';
      let ringCol = 'rgba(223, 184, 86, 0.24)';
      if (rel === 'hostile') {
        col = 'rgba(255, 82, 68, 0.44)';
        ringCol = 'rgba(255, 82, 68, 0.30)';
      } else if (rel === 'player') {
        col = 'rgba(116, 214, 134, 0.44)';
        ringCol = 'rgba(116, 214, 134, 0.28)';
      } else if (rel === 'friendly') {
        col = 'rgba(98, 172, 238, 0.38)';
        ringCol = 'rgba(98, 172, 238, 0.26)';
      }

      const ux = dx / dist;
      const uy = dy / dist;
      const startX = ax + ux * 12;
      const startY = ay + uy * 12;
      const endX = nx - ux * 12;
      const endY = ny - uy * 12;
      const angle = Math.atan2(endY - startY, endX - startX);
      const headLen = 8.5;

      ctx.save();
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = 2.0;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.lineTo(endX, endY);
      ctx.stroke();

      // 淡色三角箭头
      ctx.beginPath();
      ctx.moveTo(endX + ux * 4, endY + uy * 4);
      ctx.lineTo(endX - headLen * Math.cos(angle - 0.52), endY - headLen * Math.sin(angle - 0.52));
      ctx.lineTo(endX - headLen * Math.cos(angle + 0.52), endY - headLen * Math.sin(angle + 0.52));
      ctx.closePath();
      ctx.fill();

      // 下一步落点微弱光圈
      ctx.strokeStyle = ringCol;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(nx, ny, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    getPathRenderSpec(actor) {
      return resolveOrderRenderSpec(actor, this.actorsMgr);
    }

    static getOrderRenderSpec(actor, actorsMgr) {
      return resolveOrderRenderSpec(actor, actorsMgr);
    }

    spawnCommandRipple(provId, orderKind = 'march') {
      if (!provId || !this.sim?.provById?.has(provId)) return;
      const nowSec = (typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now()) / 1000;
      this.commandRipples.push({
        provId,
        kind: orderKind || 'march',
        startSec: nowSec,
        duration: 0.7,
      });
      if (this.commandRipples.length > 18) this.commandRipples.shift();
    }

    _drawCommandRipples(nowSec) {
      if (!this.commandRipples || this.commandRipples.length === 0) return;
      const ctx = this.ctx;
      const keep = [];
      for (const rp of this.commandRipples) {
        if (nowSec - rp.startSec < -0.5) rp.startSec = nowSec;
        const t = (nowSec - rp.startSec) / (rp.duration || 0.7);
        if (t < 0 || t > 1) {
          if (t <= 1) keep.push(rp);
          continue;
        }
        keep.push(rp);
        const p = this.sim.provById.get(rp.provId);
        if (!p) continue;
        const [rx, ry] = p.centroid_px;
        const style = ORDER_PATH_STYLES[rp.kind] || ORDER_PATH_STYLES.march;
        const alpha = (1 - t) * 0.92;
        const r1 = 12 + t * 38;
        const r2 = 6 + t * 24;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = 3.2 * (1 - t * 0.5);
        ctx.beginPath();
        ctx.arc(rx, ry, r1, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6 * (1 - t * 0.5);
        ctx.beginPath();
        ctx.arc(rx, ry, r2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      this.commandRipples = keep;
    }

    _drawHighContrastPaths(nowSec, actorPos, selCorpsId, posByActorId) {
      const ctx = this.ctx;
      const pulse = 0.7 + 0.3 * Math.sin(nowSec * 6.5);
      const lockedTargets = [];

      for (const item of actorPos) {
        const { a, ax, ay, rel } = item;
        if (rel !== 'player' || a.role !== 'player_army') continue;
        const spec = this.getPathRenderSpec(a);
        const cat = spec.category;
        const isGroupSel = Boolean(
          selCorpsId
          && (a.corpsId || this.actorsMgr._getDefaultCorpsIdForActor?.(a)) === selCorpsId
        );
        const isActorSel = a.id === this.actorsMgr.selectedActorId;
        const isOrderActive = cat === 'attack' || cat === 'intercept' || cat === 'reinforce' || cat === 'patrol_return';
        if (!isGroupSel && !isActorSel && !isOrderActive) continue;

        const pts = [[ax, ay]];
        if (item.waypoint) pts.push(item.waypoint);
        if (Array.isArray(a.path) && a.path.length > 0) {
          for (const tid of a.path) {
            const tp = this.sim.provById.get(tid);
            if (tp) pts.push([tp.centroid_px[0], tp.centroid_px[1]]);
          }
        }
        if (cat === 'intercept') {
          const eid = a.targetActorId || a.interceptTargetId;
          const enemyItem = eid ? posByActorId.get(eid) : null;
          if (enemyItem) {
            if (pts.length > 1) pts[pts.length - 1] = [enemyItem.ax, enemyItem.ay];
            else pts.push([enemyItem.ax, enemyItem.ay]);
          }
        }
        if (pts.length < 2) continue;

        const strokePath = () => {
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i][0], pts[i][1]);
          }
          ctx.stroke();
        };

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (spec.dashed) ctx.setLineDash(spec.dashed);
        if (cat === 'attack' || cat === 'intercept' || cat === 'reinforce') {
          ctx.shadowColor = spec.glow;
          ctx.shadowBlur = isGroupSel || isActorSel ? 12 : 8;
        }
        // 1) 6px 深黑高对比外描边
        ctx.strokeStyle = spec.outline;
        ctx.lineWidth = 6.0;
        strokePath();
        // 2) 3.5px 亮色主线
        ctx.shadowBlur = 0;
        ctx.strokeStyle = spec.stroke;
        ctx.lineWidth = 3.5;
        strokePath();
        ctx.setLineDash([]);

        // 3) 沿全路段动态流动方向箭头 (>>>)
        let totalLen = 0;
        const segLens = [];
        for (let i = 0; i < pts.length - 1; i++) {
          const d = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
          segLens.push(d);
          totalLen += d;
        }
        const spacing = 30;
        const flowOff = (nowSec * 44) % spacing;
        for (let distAcc = 0, sIdx = 0; sIdx < segLens.length; sIdx++) {
          const sl = segLens[sIdx];
          if (sl < 12) {
            distAcc += sl;
            continue;
          }
          const [x0, y0] = pts[sIdx];
          const [x1, y1] = pts[sIdx + 1];
          const ang = Math.atan2(y1 - y0, x1 - x0);
          let pos = flowOff - (distAcc % spacing);
          while (pos < 10) pos += spacing;
          for (; pos < sl - 14; pos += spacing) {
            const t = pos / sl;
            const px = x0 + (x1 - x0) * t;
            const py = y0 + (y1 - y0) * t;
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(ang);
            ctx.strokeStyle = 'rgba(10, 8, 6, 0.92)';
            ctx.lineWidth = 3.6;
            ctx.beginPath();
            ctx.moveTo(-5, -4.5);
            ctx.lineTo(2, 0);
            ctx.lineTo(-5, 4.5);
            ctx.stroke();

            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(-5, -4.5);
            ctx.lineTo(2, 0);
            ctx.lineTo(-5, 4.5);
            ctx.stroke();
            ctx.restore();
          }
          distAcc += sl;
        }

        // 4) 终点醒目箭头 / 圆环
        const [pxPrev, pyPrev] = pts[pts.length - 2];
        const [ex, ey] = pts[pts.length - 1];
        const endAngle = Math.atan2(ey - pyPrev, ex - pxPrev);
        if (cat === 'attack' || cat === 'intercept' || cat === 'reinforce') {
          const headLen = 14;
          ctx.fillStyle = spec.stroke;
          ctx.strokeStyle = spec.outline;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(ex - headLen * Math.cos(endAngle - 0.52), ey - headLen * Math.sin(endAngle - 0.52));
          ctx.lineTo(ex - headLen * Math.cos(endAngle + 0.52), ey - headLen * Math.sin(endAngle + 0.52));
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else if (cat === 'march') {
          ctx.strokeStyle = spec.outline;
          ctx.lineWidth = 4.2;
          ctx.beginPath();
          ctx.arc(ex, ey, 8.5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.strokeStyle = spec.stroke;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(ex, ey, 8.5, 0, Math.PI * 2);
          ctx.stroke();
        } else if (cat === 'patrol_return') {
          ctx.strokeStyle = spec.stroke;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(ex, ey, 7.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();

        if (spec.showCrosshair) {
          lockedTargets.push({ x: ex, y: ey, label: spec.endLabel || '⚔ 锁定目标' });
        }
      }

      // 去重绘制目标红准星 + ⚔ 锁定目标标记
      const drawnKeys = new Set();
      for (const lt of lockedTargets) {
        const key = `${Math.round(lt.x)}_${Math.round(lt.y)}`;
        if (drawnKeys.has(key)) continue;
        drawnKeys.add(key);
        const r = 16 + 4 * pulse;
        ctx.save();
        ctx.strokeStyle = `rgba(255, 59, 48, ${0.72 + 0.28 * pulse})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(lt.x, lt.y, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(lt.x - r - 5, lt.y);
        ctx.lineTo(lt.x - r + 5, lt.y);
        ctx.moveTo(lt.x + r - 5, lt.y);
        ctx.lineTo(lt.x + r + 5, lt.y);
        ctx.moveTo(lt.x, lt.y - r - 5);
        ctx.lineTo(lt.x, lt.y - r + 5);
        ctx.moveTo(lt.x, lt.y + r - 5);
        ctx.lineTo(lt.x, lt.y + r + 5);
        ctx.stroke();

        this._drawLabel(lt.x, lt.y - r - 11, lt.label, '#ffffff', 'rgba(178, 22, 18, 0.94)', '#ff6b60');
        ctx.restore();
      }
    }

    *_actorMapPoses() {
      const slots = new Map();
      const chased = new Set();
      for (const a of this.actorsMgr.actors) {
        if (a.faction !== 'player') continue;
        if (a.interceptTargetId) chased.add(a.interceptTargetId);
        if (a.targetActorId) chased.add(a.targetActorId);
      }
      for (const a of this.actorsMgr.actors) {
        if (a.deployedInCombatId || (a.faction !== 'player' && !chased.has(a.id) && !this.sim.isVisible(a.provId))) continue;
        const prov = this.sim.provById.get(a.provId);
        if (!prov) continue;
        const next = this.sim.provById.get(a.path?.[0]);
        const progress = next ? Math.min(1, Math.max(0, Number(a.stepProgress) || 0)) : 0;
        const [cx, cy] = prov.centroid_px;
        const x = next ? cx + (next.centroid_px[0] - cx) * progress : cx;
        const y = next ? cy + (next.centroid_px[1] - cy) * progress : cy;
        const slot = slots.get(prov.id) || 0;
        slots.set(prov.id, slot + 1);
        const seat = prov.settlement_id ? this.sim.settlementById.get(prov.settlement_id) : null;
        const atSeat = seat && !seat.is_reserved_slot && seat.anchor_id === prov.id;
        const offset = atSeat || prov.kind === 'tribe' || slot > 0;
        const caravan = a.role === 'caravan' || a.role === 'player_caravan';
        const ox = offset ? (slot % 2 === 0 ? 1 : -1) * (atSeat ? 22 : 18) : 0;
        const oy = offset ? (caravan ? -20 : atSeat ? -18 : -10) - Math.floor(slot / 2) * 14 : 0;
        yield { a, prov, next, progress, x, y, ox, oy };
      }
    }

    captureActorPoses() {
      const poses = new Map();
      for (const pose of this._actorMapPoses()) poses.set(pose.a.id, pose);
      return poses;
    }

    resetActorMotion() {
      this.actorMotion.clear();
      this.drawnActorHits.length = 0;
    }

    _sampleActorMotion(track) {
      const { from, to, pivot, pivotAt, t } = track;
      let start = from;
      let end = to;
      let fraction = t;
      if (pivot) {
        if (t < pivotAt) {
          end = pivot;
          fraction = t / pivotAt;
        } else {
          start = pivot;
          fraction = (t - pivotAt) / (1 - pivotAt);
        }
      }
      return {
        x: start.x + (end.x - start.x) * fraction,
        y: start.y + (end.y - start.y) * fraction,
        ox: from.ox + (to.ox - from.ox) * t,
        oy: from.oy + (to.oy - from.oy) * t,
      };
    }

    beginActorMotion(before) {
      const tracks = new Map();
      for (const to of this._actorMapPoses()) {
        const previousPose = before.get(to.a.id);
        if (previousPose?.a !== to.a) continue;
        const oldTrack = this.actorMotion.get(to.a.id);
        const crossed = previousPose.prov.id !== to.prov.id;
        // A relocation may span unrelated tiles. Only a confirmed walking edge can be animated.
        if (crossed && previousPose.next?.id !== to.prov.id && to.a.prevProvId !== previousPose.prov.id) continue;
        const continuingTrack = oldTrack?.to.a === to.a && oldTrack.to.prov.id === previousPose.prov.id;
        const from = continuingTrack ? this._sampleActorMotion(oldTrack) : previousPose;
        const changedEdge = (continuingTrack ? oldTrack.to : previousPose).next?.id !== to.next?.id;
        let pivot = null;
        let pivotAt = 0;
        let distance = Math.hypot(to.x - from.x, to.y - from.y);
        if (crossed || changedEdge) {
          const [x, y] = to.prov.centroid_px;
          const approach = Math.hypot(x - from.x, y - from.y);
          const departure = Math.hypot(to.x - x, to.y - y);
          distance = approach + departure;
          if (approach > 0 && departure > 0) {
            pivot = { x, y };
            pivotAt = approach / distance;
          }
        }
        if (!distance && from.ox === to.ox && from.oy === to.oy) continue;
        tracks.set(to.a.id, { from, to, pivot, pivotAt, distance, t: 0, gait: oldTrack?.gait || 0 });
      }
      this.actorMotion = tracks;
    }

    advanceActorMotion(elapsedMs, msPerDay) {
      if (elapsedMs <= 0) return;
      for (const track of this.actorMotion.values()) {
        const { a, prov, next, progress } = track.to;
        // Orders can change between days. Hold the last drawn position until the new route advances.
        if (a.deployedInCombatId || a.provId !== prov.id || a.path?.[0] !== next?.id
            || (next && (a.stepProgress || 0) !== progress)) continue;
        const previous = track.t;
        track.t = Math.min(1, track.t + elapsedMs / msPerDay);
        // One pose change per 20 world pixels, capped at eight changes per second.
        track.gait = (track.gait + Math.min(track.distance * (track.t - previous) / 20, elapsedMs * 0.008)) % 2;
      }
    }

    _actorDisplayPose(pose) {
      const track = this.actorMotion.get(pose.a.id);
      if (track?.to.a !== pose.a || track.to.prov.id !== pose.prov.id) return pose;
      if (track.t === 1 && track.to.next?.id === pose.next?.id && track.to.progress === pose.progress) {
        return { ...pose, gait: track.gait };
      }
      const waypoint = track.pivot && track.t < track.pivotAt ? pose.prov.centroid_px : null;
      return { ...this._sampleActorMotion(track), gait: track.gait, waypoint };
    }

    pickDrawnActor(x, y) {
      let hit = null;
      let best = 42;
      for (let i = this.drawnActorHits.length - 1; i >= 0; i--) {
        const { a, ax, ay, bobY } = this.drawnActorHits[i];
        if (!this.actorsMgr.actors.includes(a) || a.deployedInCombatId || (a.faction !== 'player' && !this.sim.isVisible(a.provId)
            && !this.actorsMgr.actors.some((p) => p.faction === 'player' && (p.interceptTargetId === a.id || p.targetActorId === a.id)))) continue;
        const distance = Math.min(Math.hypot(ax - x, ay + bobY - y), Math.hypot(ax - x, ay + 10 - y));
        if (distance >= best) continue;
        best = distance;
        hit = a;
      }
      return hit;
    }

    _drawPatrolRoutes(nowSec) {
      if (this.sim.phase === 'founding' || !this.actorsMgr) return;
      const ctx = this.ctx;
      const routesToDraw = [];
      const selActor = this.actorsMgr.selectedActorId
        ? this.actorsMgr.actors.find((a) => a.id === this.actorsMgr.selectedActorId && (a.hp ?? 0) > 0)
        : null;
      if (selActor && (selActor.isPatrolGuard || selActor.role === 'patrol')) {
        const pts = this.actorsMgr.getPatrolRouteDisplayPoints?.(selActor) || [];
        if (pts.length >= 2) {
          routesToDraw.push({ pts, isPlayer: Boolean(selActor.isPatrolGuard), label: `${selActor.name}巡逻线` });
        }
      }
      if (this.patrolRouteEditMode && this.sim.playerSettlementId) {
        const pts = this.actorsMgr.getPatrolRouteDisplayPoints?.(this.sim.playerSettlementId) || [];
        if (pts.length >= 2 && !routesToDraw.some((r) => r.isPlayer)) {
          routesToDraw.push({ pts, isPlayer: true, label: '我方自定义巡逻线' });
        }
      } else if (this.selectedProvId && routesToDraw.length === 0) {
        const selSettle = (this.sim.settlements || []).find((s) => !s.is_reserved_slot && (s.anchor_id === this.selectedProvId || (s.tiles || []).includes(this.selectedProvId)));
        if (selSettle) {
          const pts = this.actorsMgr.getPatrolRouteDisplayPoints?.(selSettle.id) || [];
          if (pts.length >= 2) {
            routesToDraw.push({ pts, isPlayer: selSettle.id === this.sim.playerSettlementId, label: `${selSettle.name}巡逻线` });
          }
        }
      }
      if (routesToDraw.length === 0) return;

      for (const route of routesToDraw) {
        const coords = route.pts
          .map((pid) => this.sim.provById.get(pid)?.centroid_px)
          .filter((pt) => Array.isArray(pt) && pt.length >= 2);
        if (coords.length < 2) continue;
        ctx.save();
        ctx.strokeStyle = route.isPlayer ? 'rgba(96, 224, 240, 0.85)' : 'rgba(224, 186, 112, 0.78)';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -(nowSec * 18) % 14;
        ctx.beginPath();
        ctx.moveTo(coords[0][0], coords[0][1]);
        for (let i = 1; i < coords.length; i++) ctx.lineTo(coords[i][0], coords[i][1]);
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        for (let i = 0; i < coords.length; i++) {
          const [x, y] = coords[i];
          ctx.fillStyle = route.isPlayer ? '#60e0f0' : '#e0ba70';
          ctx.beginPath();
          ctx.arc(x, y, i === 0 ? 5.5 : 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#181a16';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _outpostMapPosition(op) {
      const p = this.sim.provById.get(op.anchor_id);
      const center = op.pos_px || p?.centroid_px;
      if (!center) return null;
      const village = this.sim.settlementById.get(p?.settlement_id);
      if (!village || village.is_reserved_slot || village.anchor_id !== op.anchor_id) return center;
      const [x, y] = village.pos_px;
      return [x + (village.tier >= 3 ? 55 : 42), y - 24];
    }

    _outpostMarker(op) {
      const pos = this._outpostMapPosition(op);
      if (!pos) return null;
      const lv = Math.max(1, Math.min(3, Math.round(op.level || 1)));
      const tag = 'Lv.' + lv + ' ' + op.name + '（' + (op.garrisonMen || 0) + '/' + (op.maxGarrison || 40) + '）';
      const ctx = this.ctx;
      ctx.save();
      ctx.font = '600 11px "Noto Serif SC", serif';
      const width = ctx.measureText(tag).width + 12;
      ctx.restore();
      return { x: pos[0], y: pos[1], width, tag };
    }

    pickFrontierOutpost(x, y) {
      if (this.sim.phase === 'founding') return null;
      return (this.sim.frontierOutposts || []).find((op) => {
        if (!this.sim.isExplored(op.anchor_id)) return false;
        const marker = this._outpostMarker(op);
        if (!marker) return false;
        const dy = y - marker.y;
        const dx = Math.abs(x - marker.x);
        return (dx <= 21 && dy >= -29 && dy <= 10)
          || (dx <= marker.width / 2 && dy >= -49 && dy <= -33);
      }) || null;
    }

    _drawFrontierOutposts(nowSec) {
      if (this.sim.phase === 'founding') return;
      const ctx = this.ctx;
      const pulse = 0.65 + 0.16 * Math.sin(nowSec * 3);
      for (const op of this.sim.frontierOutposts || []) {
        if (!this.sim.isExplored(op.anchor_id)) continue;
        const center = op.pos_px || this.sim.provById.get(op.anchor_id)?.centroid_px;
        const marker = this._outpostMarker(op);
        if (!marker || !center) continue;
        const { x, y, tag, width } = marker;
        const lv = Math.max(1, Math.min(3, Math.round(op.level || 1)));
        const alertPx = Math.max(42, (op.alertRadius || 3) * 17.5);
        const color = op.owner === 'player' ? '#82bb8b' : '#c99a55';
        ctx.save();
        ctx.globalAlpha = pulse;
        ctx.strokeStyle = color;
        ctx.lineWidth = lv >= 3 ? 1.6 : (lv >= 2 ? 1.4 : 1.2);
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(center[0], center[1], alertPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.translate(x, y);
        ctx.fillStyle = 'rgba(31, 26, 18, 0.43)';
        ctx.beginPath();
        ctx.ellipse(2, 6, lv >= 3 ? 27 : (lv >= 2 ? 25 : 22), lv >= 2 ? 8.5 : 7, 0, 0, Math.PI * 2);
        ctx.fill();
        const face = (points, fill) => {
          ctx.beginPath();
          ctx.moveTo(...points[0]);
          for (const point of points.slice(1)) ctx.lineTo(...point);
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
          ctx.stroke();
        };
        ctx.strokeStyle = '#36291c';
        ctx.lineWidth = 1.15;
        ctx.lineJoin = 'round';
        if (lv >= 2) {
          // Lv.2+ 夯土石基外郭
          face([[-24, 1], [-11, -8], [24, -5], [12, 8]], '#8f846b');
          face([[-24, -5], [-11, -12], [24, -9], [12, 1], [-24, -2]], '#b8a98a');
          face([[-24, -5], [12, 1], [12, 9], [-24, 3]], '#85775d');
          face([[12, 1], [24, -9], [24, -1], [12, 9]], '#655844');
        } else {
          face([[-20, 0], [-9, -7], [20, -4], [10, 6]], '#a59166');
          face([[-20, -5], [-9, -11], [20, -8], [10, 0], [-20, -2]], '#c5ae7d');
          face([[-20, -5], [10, 0], [10, 8], [-20, 3]], '#998158');
          face([[10, 0], [20, -8], [20, 0], [10, 8]], '#776143');
        }
        face([[-7, -17], [6, -16], [6, -3], [-7, -5]], lv >= 3 ? '#6d5c46' : '#755237');
        face([[6, -16], [13, -21], [13, -8], [6, -3]], lv >= 3 ? '#4c3f2f' : '#53402b');
        face([[-10, -16], [-4, -24], [8, -23], [9, -14]], lv >= 3 ? '#5e6b73' : '#79513a');
        face([[-4, -24], [4, -28], [16, -21], [9, -14], [8, -23]], lv >= 3 ? '#83939c' : '#a77552');
        if (lv >= 3) {
          // Lv.3 边关重镇二层高阙
          face([[-6, -28], [5, -27], [5, -21], [-6, -22]], '#75634b');
          face([[5, -27], [10, -30], [10, -24], [5, -21]], '#544533');
          face([[-9, -28], [-2, -35], [7, -34], [12, -29], [5, -27]], '#90a0a8');
        }
        ctx.strokeStyle = '#ccae7d';
        ctx.beginPath();
        ctx.moveTo(-6, -14);
        ctx.lineTo(-6, -6);
        ctx.moveTo(4, -13);
        ctx.lineTo(4, -4);
        ctx.stroke();
        ctx.fillStyle = '#382a1e';
        ctx.fillRect(-3, -14, 5, 3);
        face([[-10, 5], [-10, 0], [-7, -2], [-4, 1], [-4, 6]], '#503727');
        ctx.strokeStyle = '#e3d0a3';
        ctx.beginPath();
        ctx.moveTo(12, -15);
        ctx.lineTo(12, lv >= 3 ? -34 : -31);
        if (lv >= 3) {
          ctx.moveTo(-13, -12);
          ctx.lineTo(-13, -27);
        }
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillRect(12, lv >= 3 ? -34 : -31, 9, 4);
        if (lv >= 3) {
          ctx.fillRect(-21, -27, 8, 4);
        }

        ctx.fillStyle = 'rgba(38, 31, 21, 0.91)';
        ctx.fillRect(-width / 2, -49, width, 16);
        ctx.strokeStyle = color;
        ctx.strokeRect(-width / 2, -49, width, 16);
        ctx.fillStyle = '#f0dfbd';
        ctx.font = '600 11px "Noto Serif SC", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, 0, -41);
        ctx.restore();
      }
    }

    // Cache only the base, grid and political/terrain overlay in native canvas pixels.
    // Troops, flood fade, roads and interaction feedback are still drawn live.
    _paintBaseMapLayers(ctx) {
      ctx.drawImage(this.imgs.relief, 0, 0, this.worldW, this.worldH);
      if (this.provGridCanvas) {
        const gridAlpha = MapRenderer.getGridLodAlpha(this.cam.zoom);
        if (gridAlpha > 0.005) {
          ctx.save();
          ctx.globalAlpha = gridAlpha;
          ctx.drawImage(this.provGridCanvas, 0, 0, this.worldW, this.worldH);
          ctx.restore();
        }
      }
      ctx.drawImage(this.overlayCanvas, 0, 0, this.worldW, this.worldH);
    }

    _getStationaryBaseView(w, h) {
      if (this.filterMode !== 'political' || this._disableStationaryBaseForTest || this._stationaryBaseUnavailable || w * h > 9_000_000) return null;
      const { x, y, zoom } = this.cam;
      const viewKey = [w, h, x, y, zoom].join('|');
      const key = [viewKey, this.filterMode, this._baseOverlayEpoch || 0,
        this.ctx.imageSmoothingEnabled, this.ctx.imageSmoothingQuality].join('|');
      const relief = this.imgs.relief;
      const c = this._stationaryBase;
      const sameView = this._stationaryLastView === viewKey;
      this._stationaryLastView = viewKey;
      if (c && c.key === key && c.relief === relief && c.grid === this.provGridCanvas && c.overlay === this.overlayCanvas) return c.canvas;
      // Moving views that would use the cache once stay on the original path.
      if (!sameView) return null;
      const canvas = c?.canvas || document.createElement('canvas');
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const g = canvas.getContext('2d');
      if (!g) {
        this._stationaryBaseUnavailable = true;
        return null;
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.imageSmoothingEnabled = this.ctx.imageSmoothingEnabled;
      g.imageSmoothingQuality = this.ctx.imageSmoothingQuality;
      g.fillStyle = '#181a16';
      g.fillRect(0, 0, w, h);
      g.save();
      g.translate(w * 0.5, h * 0.5);
      g.scale(zoom, zoom);
      g.translate(-x, -y);
      this._paintBaseMapLayers(g);
      g.restore();
      this._stationaryBase = { key, canvas, relief, grid: this.provGridCanvas, overlay: this.overlayCanvas };
      return canvas;
    }


    render(nowSec, dtSec = 0.016) {
      if (!this.assetsReady) return;
      this.updateEdgeScroll(dtSec);
      const territoryRebuilt = Boolean(this.sim.dirtyTerritory || this.sim.dirtyFog
        || this._macroBorders !== (this.filterMode === 'political' && this.cam.zoom < 0.58));
      if (territoryRebuilt) this.rebuildTerritoryCache();

      const floodSig = `${this.sim.floodActive ? 1 : 0}_${this.sim.floodPeakActive ? 1 : 0}_${this.sim.currentFloodLevel || 0}_${this.sim.phase}_${this.sim.exploredProvIds?.size || 0}_${this.sim.getPassabilityVersion?.() ?? 0}`;
      if (this.sim.dirtyFlood || floodSig !== this._lastFloodSig) {
        this._lastFloodSig = floodSig;
        this.sim.dirtyFlood = false;
        this.rebuildFloodOverlay();
      }

      const targetFlood = this.sim.floodActive ? 1.0 : 0.0;
      this.sim.floodLevel += (targetFlood - this.sim.floodLevel) * 0.08;

      const ctx = this.ctx;
      const cw = this.canvas.width;
      const ch = this.canvas.height;
      const cachedBase = this._getStationaryBaseView(cw, ch);
      if (cachedBase) ctx.drawImage(cachedBase, 0, 0);
      else {
        ctx.fillStyle = '#181a16';
        ctx.fillRect(0, 0, cw, ch);
      }

      ctx.save();
      ctx.translate(cw * 0.5, ch * 0.5);
      ctx.scale(this.cam.zoom, this.cam.zoom);
      ctx.translate(-this.cam.x, -this.cam.y);
      if (!cachedBase) this._paintBaseMapLayers(ctx);


      if (this.sim.floodLevel > 0.01 && this.floodOverlayHasPixels && this.floodOverlayCanvas) {
        ctx.save();
        ctx.globalAlpha = this.sim.floodLevel;
        ctx.drawImage(this.floodOverlayCanvas, 0, 0, this.worldW, this.worldH);
        ctx.restore();
      }

      // 渲染官道干线、山麓历史古泉、水文地望暗标与实时汛期/浮桥
      this._drawGeoWatermarkLabels();
      this._drawOfficialRoads();
      this._drawFoothillSprings();
      this._drawFloodedTilesAndBridges(nowSec);
      this._drawPatrolRoutes(nowSec);
      this._drawFrontierOutposts(nowSec);

      const hostilePulse = 0.48 + 0.28 * Math.sin(nowSec * 4.2);
      const isFounding = this.sim.phase === 'founding';
      const isMacroZoom = this.cam.zoom < 0.58;
      // Cull only drawing, with a conservative margin for large artwork and labels.
      // Never remove settlements from the world or from the minimap.
      const viewHalfW = cw / (2 * this.cam.zoom);
      const viewHalfH = ch / (2 * this.cam.zoom);
      const outsideView = (x, y, margin) => !this._disableSettlementViewportCullForTest &&
        (Math.abs(x - this.cam.x) > viewHalfW + margin || Math.abs(y - this.cam.y) > viewHalfH + margin);

      if (!isFounding) {
        for (const nc of this.sim.nomadCamps) {
          if (!this.sim.isExplored(nc.anchor_id) || nc.cleared) continue;
          const [cx, cy] = nc.pos_px;
          if (outsideView(cx, cy, Math.max(540, (nc.roam_radius_px || 120) + 16, String(nc.name || '').length * 16 + 256))) continue;
          const isGreat = nc.nomadType === 'nomad_great' || nc.tier >= 3;
          const isBand = nc.nomadType === 'nomad_band' || nc.tier === 1;
          ctx.save();
          ctx.setLineDash([8, 6]);
          ctx.strokeStyle = isGreat
            ? `rgba(255, 168, 72, ${hostilePulse * 0.92})`
            : (isBand ? 'rgba(196, 178, 138, 0.45)' : `rgba(248, 86, 72, ${hostilePulse * 0.85})`);
          ctx.lineWidth = isGreat ? 2.4 : 1.8;
          ctx.beginPath();
          ctx.arc(cx, cy, nc.roam_radius_px || 120, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();

          const sprKey = nc.sprite_type || (isGreat ? 'nomad_t3_great' : (isBand ? 'nomad_t1_band' : 'nomad_t2_tribe'));
          const v62Rect = this.atlas.settlements_v62?.[sprKey];
          const nSprScale = isMacroZoom && isBand ? 0.40 : 0.54;
          const nLegacyScale = isMacroZoom && isBand ? 0.56 : 0.78;
          if (v62Rect && this.imgs.settleAtlasV62) {
            this._drawSprite(this.imgs.settleAtlasV62, v62Rect, cx, cy, nSprScale);
          } else {
            this._drawSprite(this.imgs.settleAtlas, this.atlas.settlements.nomad_camp__jieyi, cx, cy, nLegacyScale);
          }
          if (!(isMacroZoom && isBand)) {
            const nInfo = this.sim.getNomadTierInfo ? this.sim.getNomadTierInfo(nc) : { prefix: '敌 · ', troops: nc.troops || 50 };
            const crown = this.sim.nomadCourt?.holderId === nc.id;
            const detail = this.sim.isVisible(nc.anchor_id) ? this.actorsMgr?.getNomadCampRiderBreakdown?.(nc) : null;
            const nTitle = `${nInfo.prefix}${nc.name}${detail ? `（留营 ${detail.home} 骑）` : ''}`;
            if (isGreat) {
              this._drawLabel(cx, cy + 20, crown ? `👑 ${nTitle}` : nTitle, '#ffe6aa', 'rgba(78, 22, 14, 0.95)', '#ebb252');
            } else if (isBand) {
              this._drawLabel(cx, cy + 16, nTitle, '#dfd2b8', 'rgba(34, 30, 24, 0.90)', '#9e8e6e');
            } else {
              this._drawLabel(cx, cy + 18, `⚔ ${nTitle}`, '#ffd6d0', 'rgba(72, 16, 14, 0.94)', '#ff5240');
            }
          }
        }

        for (const s of this.sim.settlements) {
          if (s.is_reserved_slot) continue;
          const [cx, cy] = s.pos_px;
          if (outsideView(cx, cy, Math.max(540, String(s.name || '').length * 16 + 256))) continue;
          if (!s.tiles.some((tid) => this.sim.isExplored(tid))) continue;

          const rel = this.sim.getSettlementRelation(s);
          const capV9Key = this._getSettlementCapitalV9SpriteKey(s);
          const capV9Rect = capV9Key ? this.atlas.capitals_v9?.[capV9Key] : null;
          const v62Key = this._getSettlementV62SpriteKey(s);
          const v62Rect = this.atlas.settlements_v62?.[v62Key];
          const isRoyalZhou = capV9Key === 't7_royal_zhou';
          const isHegemon = this.sim.isHegemonCapital ? this.sim.isHegemonCapital(s) : false;
          const isT6 = Number(s.tier) >= 6;
          const isMajorSettle = (
            (s.tier || 1) >= 2
            || s.kind === 'ai_town'
            || s.hierarchy === 'city'
            || s.hierarchy === 'town'
            || s.hierarchy === 'capital'
            || s.hierarchy === 'stronghold'
            || s.owner === 'player'
          );
          const hideT1Detail = isMacroZoom && !isMajorSettle;
          const capScaleV9 = (isRoyalZhou ? 0.62 : 0.60) / (capV9Rect?.pixelRatio || 1);
          const sScaleV62 = hideT1Detail ? 0.38 : (isT6 ? 0.56 * 1.22 : 0.56);
          const sScaleLeg = hideT1Detail ? 0.38 : (isT6 ? 0.78 * 1.18 : 0.78);
          const capitalSheet = this.imgs.capitalAtlasV9;
          const hasCapitalArt = Boolean(capV9Rect && capitalSheet);
          if (!hasCapitalArt && v62Rect && this.imgs.settleAtlasV62) {
            this._drawSprite(this.imgs.settleAtlasV62, v62Rect, cx, cy, sScaleV62);
          } else if (!hasCapitalArt) {
            const sprVar = RELATION_SPRITE_VARIANT[rel] || 'neutral';
            const skey = `${s.sprite_type}__${sprVar}`;
            this._drawSprite(this.imgs.settleAtlas, this.atlas.settlements[skey] || this.atlas.settlements.t1_hamlet__neutral, cx, cy, sScaleLeg);
          }
          if (isRoyalZhou) {
            ctx.save();
            ctx.strokeStyle = 'rgba(246, 214, 110, 0.92)';
            ctx.lineWidth = 3.0;
            ctx.beginPath();
            ctx.arc(cx, cy, 62, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(218, 165, 64, 0.45)';
            ctx.lineWidth = 6.0;
            ctx.beginPath();
            ctx.arc(cx, cy, 67, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else if (isHegemon) {
            ctx.save();
            ctx.strokeStyle = 'rgba(255, 224, 112, 0.96)';
            ctx.lineWidth = 3.0;
            ctx.beginPath();
            ctx.arc(cx, cy, 56, 0, Math.PI * 2);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(220, 74, 58, 0.75)';
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.arc(cx, cy, 61, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else if (isT6) {
            ctx.save();
            ctx.strokeStyle = 'rgba(245, 206, 98, 0.85)';
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.arc(cx, cy, 52, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          if (hasCapitalArt) {
            this._drawSprite(capitalSheet, capV9Rect, cx, cy, capScaleV9);
            this._drawCapitalBanner(s, capV9Rect, cx, cy, capScaleV9);
          }

          if (!hideT1Detail) {
            const offsets = [[-36, 10], [36, 10], [-34, -18], [34, -18]];
            (s.addons || []).forEach((ak, idx) => {
              const off = offsets[idx % offsets.length];
              this._drawSprite(this.imgs.settleAtlas, this.atlas.addons[ak], cx + off[0], cy + off[1], 0.68);
            });
          }

          if (rel === 'hostile') {
            ctx.save();
            ctx.strokeStyle = `rgba(255, 78, 62, ${hostilePulse})`;
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.arc(cx, cy, s.tier >= 3 ? 42 : 30, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          } else if (s.flooded) {
            ctx.save();
            ctx.strokeStyle = 'rgba(242, 146, 62, 0.9)';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.arc(cx, cy, 36, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          if (!hideT1Detail) {
            const stance = this.sim.getSettlementStance(s);
            const floodTag = s.flooded ? ' [涝]' : '';
            const label = this.sim.getPlayerSettlementLabel(s, true);
            const title = `${label === s.name ? stance.prefix || '' : ''}${label}${floodTag}`;
            let fg = '#f6e7be';
            let bg = 'rgba(38, 32, 18, 0.90)';
            let border = stance.color || '#c7a44a';
            if (rel === 'hostile') {
              fg = '#ffd8d2';
              bg = 'rgba(78, 16, 14, 0.95)';
            } else if (rel === 'friendly') {
              fg = '#d4ecff';
              bg = s.subType === 'nominal' ? 'rgba(28, 42, 58, 0.88)' : 'rgba(18, 38, 62, 0.92)';
            } else if (rel === 'quwo') {
              fg = '#eedcff';
              bg = s.subType === 'nominal' ? 'rgba(42, 32, 52, 0.88)' : 'rgba(36, 20, 52, 0.92)';
            } else if (rel === 'jin_yi') {
              fg = '#ffdfbf';
              bg = s.subType === 'nominal' ? 'rgba(54, 34, 20, 0.88)' : 'rgba(58, 28, 14, 0.92)';
            } else if (['state_huo', 'state_geng', 'state_wei', 'state_yu', 'state_guo', 'state_qin', 'state_zhou', 'state_liang', 'state_rui', 'state_xun', 'state_jia'].includes(rel)) {
              fg = '#e4f2e8';
              bg = 'rgba(24, 40, 38, 0.90)';
            } else if (rel === 'stronghold') {
              fg = '#ffe2bc';
              bg = 'rgba(54, 34, 16, 0.92)';
            } else if (rel === 'player' || rel === 'kin_branch' || rel === 'vassal') {
              fg = '#dcfae0';
              bg = 'rgba(20, 46, 28, 0.92)';
            }
            if (!this._macroBorders || s.tiles.includes(this.selectedProvId) || s.tiles.includes(this.hoveredProvId)) {
              this._drawLabel(cx, cy + (s.tier >= 4 ? 25 : (s.tier >= 3 ? 21 : 16)), title, fg, bg, border);
              if ((s.tier || 1) >= 4 && typeof this.actorsMgr?.getSettlementGarrisonDisplayInfo === 'function') {
                const gInfo = this.actorsMgr.getSettlementGarrisonDisplayInfo(s);
                if (gInfo) {
                  this._drawLabel(cx, cy + 41, gInfo.badgeText, gInfo.known ? '#f2e8cf' : '#c8c2b4', 'rgba(22, 26, 22, 0.88)', gInfo.known ? '#8ea874' : '#7a7568');
                }
              }
            }
          }

          const spyJob = (this.sim.spyMissions || []).find((m) => m.settlementId === s.id);
          const cbJob = (this.sim.cbFabrications || []).find((m) => m.settlementId === s.id);
          const hasCb = Boolean(this.sim.getCasusBelli?.(s.id));
          if (spyJob) {
            const rem = Math.max(1, spyJob.finishDay - (this.sim.totalDays || 1));
            this._drawLabel(cx, cy - 28, `暗·余${rem}日`, '#fde39a', 'rgba(42, 30, 12, 0.92)', '#dfab47');
          } else if (cbJob) {
            const rem = Math.max(1, cbJob.finishDay - (this.sim.totalDays || 1));
            this._drawLabel(cx, cy - 28, `衅·余${rem}日`, '#ffd0c4', 'rgba(64, 22, 16, 0.92)', '#d86652');
          } else if (hasCb && s.owner !== 'player') {
            this._drawLabel(cx, cy - 28, '⚖ 有名可伐', '#ccf5d2', 'rgba(18, 42, 24, 0.92)', '#59a66b');
          }
        }
      }

      const animFrame = Math.floor(nowSec * 2) % 2;
      const actorPos = [];
      const posByActorId = new Map();
      this.drawnActorHits.length = 0;
      const selCorpsId = this.actorsMgr.selectedCorpsId
        || (this.actorsMgr.selectedCommanderId ? this.actorsMgr._resolveCorpsIdFromCmdOrId?.(this.actorsMgr.selectedCommanderId) : null);
      if (!isFounding) {
        for (const pose of this._actorMapPoses()) {
          const { a, next: nextP } = pose;
          const displayed = this._actorDisplayPose(pose);
          const { gait = 0, waypoint } = displayed;
          const ax = displayed.x + displayed.ox;
          const ay = displayed.y + displayed.oy;
          const aRel = this._getActorRelation(a);
          const isPlayerArmy = aRel === 'player' && a.role === 'player_army';
          const isMovingNow = Boolean(a.path && a.path.length > 0);
          if (isMovingNow) {
            if (!isPlayerArmy) {
              const showFullPath = (
                a.id === this.actorsMgr.selectedActorId
                || aRel === 'hostile'
                || ((a.role === 'hunter_scout' || a.role === 'town_scout') && a.scoutState !== 'patrolling')
              );
              if (showFullPath && a.path.length > 1) {
                ctx.save();
                ctx.globalAlpha = aRel === 'hostile' ? 0.30 : 0.22;
                ctx.setLineDash([7, 7]);
                ctx.strokeStyle = RELATION_HEX[aRel] || '#dfb856';
                ctx.lineWidth = aRel === 'hostile' ? 2.0 : 1.6;
                ctx.beginPath();
                ctx.moveTo(ax, ay);
                if (waypoint) ctx.lineTo(...waypoint);
                for (const tid of a.path) {
                  const tp = this.sim.provById.get(tid);
                  if (tp && (a.faction === 'player' || this.sim.isExplored(tid))) {
                    ctx.lineTo(tp.centroid_px[0], tp.centroid_px[1]);
                  }
                }
                ctx.stroke();
                ctx.restore();
              }
              if (nextP) {
                const [nextX, nextY] = waypoint || nextP.centroid_px;
                this._drawNextStepArrow(ax, ay, nextX, nextY, a);
              }
            }
          }
          const isMarching = isMovingNow || (displayed !== pose && this.actorMotion.get(a.id).t < 1);
          const entry = { a, ax, ay, rel: aRel, waypoint, gait, isMarching };
          actorPos.push(entry);
          posByActorId.set(a.id, entry);
        }

        // 高渲染层：先画地面指令扩散波纹，再画高对比 6px黑边+3.5px主色行军/进攻路线（道路/边界之上，部队之下）
        this._drawCommandRipples(nowSec);
        this._drawHighContrastPaths(nowSec, actorPos, selCorpsId, posByActorId);
      }

      // 同格同视觉阵营同兵种聚合（静止战斗部队合并为单一兵牌 + ×N 角标，彻底消除叠叠乐）
      const visualGroups = [];
      const stackGroupMap = new Map();
      for (const item of actorPos) {
        const { a, rel, isMarching } = item;
        const canStack = !isMarching && !['caravan', 'player_caravan', 'refugee', 'hunter_scout', 'town_scout'].includes(a.role);
        if (!canStack) {
          visualGroups.push({ primary: item, members: [item], totalHp: a.hp || 0 });
          continue;
        }
        const vTier = this._getVisualArmyTier(a, rel);
        const unitTypeKey = a.historicalSiegeHost === true
          ? 'historical_siege_host:' + (a.historicalSiegeMode === 'siege' ? 'siege' : 'march')
          : (a.unitKey || a.spriteType || a.role || 'inf');
        const gKey = `${a.provId}::${vTier}::${a.faction || rel}::${unitTypeKey}`;
        let grp = stackGroupMap.get(gKey);
        if (!grp) {
          grp = { primary: item, members: [item], totalHp: Math.max(0, a.hp || 0) };
          stackGroupMap.set(gKey, grp);
          visualGroups.push(grp);
        } else {
          grp.members.push(item);
          grp.totalHp += Math.max(0, a.hp || 0);
          if (a.id === this.actorsMgr.selectedActorId) grp.primary = item;
        }
      }

      for (const grp of visualGroups) {
        const { a, ax, ay, rel, isMarching, gait } = grp.primary;
        const bobY = isMarching ? -(Math.sin(gait * Math.PI) ** 2) * 1.6 : 0;
        const stateName = isMarching ? 'march_' + Math.floor(gait) : 'idle_' + animFrame;
        this.drawnActorHits.push({ a, ax, ay, bobY });
        const facKey = RELATION_SPRITE_VARIANT[rel] || 'neutral';
        const frame = this._getUnitSpriteFrame(a, facKey, stateName);

        if (rel === 'hostile') {
          ctx.save();
          ctx.strokeStyle = `rgba(255, 72, 58, ${hostilePulse})`;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.arc(ax, ay - 2, 23, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        if (a.historicalSiegeHost === true) this._drawHistoricalSiegeHost(a, ax, ay + bobY, a.facing === -1, frame);
        else this._drawSprite(this.imgs.unitAtlas, frame, ax, ay + bobY, 0.76, a.facing === -1);

        const isCmdHighlighted = grp.members.some(({ a: ma }) => Boolean(
          selCorpsId
          && ma.faction === 'player'
          && ma.role === 'player_army'
          && (ma.corpsId || this.actorsMgr._getDefaultCorpsIdForActor?.(ma)) === selCorpsId
        ));
        const isSelected = grp.members.some(({ a: ma }) => ma.id === this.actorsMgr.selectedActorId);
        if (isSelected || isCmdHighlighted) {
          ctx.save();
          ctx.strokeStyle = isCmdHighlighted ? '#f0c25e' : '#7ae89a';
          ctx.lineWidth = isCmdHighlighted ? 2.2 : 1.8;
          ctx.beginPath();
          ctx.arc(ax, ay - 4, 22, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        this._drawUnitPlate(ax, ay + 10, a, grp.members.length > 1 ? { count: grp.members.length, totalHp: grp.totalHp } : null);
      }

      if (!isFounding) {
        this._drawCombatBadges(nowSec);
        for (const war of this.sim.warLedger?.wars || []) {
          if (!war.campaignKey || war.status !== 'active') continue;
          for (const target of war.targets) {
            if (target.state !== 'occupied') continue;
            const seat = this.sim.settlementById.get(target.id);
            const p = seat && this.sim.provById.get(seat.anchor_id);
            if (p?.centroid_px && this.sim.isVisible(p.id)) {
              const [x, y] = p.centroid_px;
              this._drawLabel(x, y - 33, this.sim.warLedger.name(war.attacker) + '占领', '#fff0ca', '#4a221c', '#db9c63');
            }
          }
        }
        this._drawMacroPolities();
      }

      const siege=this.siegeApproachOverlay;
      const siegeSeat=siege && this.sim.provById.get(siege.anchorId);
      if(!isFounding&&siegeSeat?.centroid_px&&this.sim.isExplored(siegeSeat.id)){
        const [sx,sy]=siegeSeat.centroid_px;
        if(siege.path?.length){
          ctx.save();
          ctx.strokeStyle='#ffd174';ctx.lineWidth=3;ctx.setLineDash([7,5]);ctx.beginPath();
          let first=true;
          for(const id of siege.path){
            const p=this.sim.provById.get(id);
            if(!p?.centroid_px || !this.sim.isExplored(id)){first=true;continue;}
            if(first){ctx.moveTo(...p.centroid_px);first=false;}else ctx.lineTo(...p.centroid_px);
          }
          ctx.stroke();ctx.restore();
        }
        for(const f of siege.fronts){
          const p=this.sim.provById.get(f.tileId);
          if(!p?.centroid_px || !this.sim.isExplored(p.id))continue;
          const [x,y]=p.centroid_px;
          const chosen=siege.chosen.indexOf(f.id), focus=chosen>=0||siege.hover===f.id;
          const tint=f.pass?(focus?'#ffd174':'#b0d790'):'#b6a997';
          ctx.save();ctx.strokeStyle=tint;ctx.lineWidth=focus?3:1.5;
          ctx.setLineDash(f.pass?[]:[4,4]);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(sx+(x-sx)*.35,sy+(y-sy)*.35);ctx.stroke();ctx.restore();
          this._drawLabel(x,y-8,(chosen===0?'主攻 ':chosen===1?'侧攻 ':'')+(f.pass?'可攻':'封锁'), '#ffedc7','#292216',tint);
        }
      }
      const hiId = this.hoveredProvId || this.selectedProvId || this.foundPreviewProvId;
      if (hiId) {
        const hp = this.sim.provById.get(hiId);
        if (hp && hp.passable) {
          let edgeRgb = [248, 240, 214];
          let fillRgb = [248, 240, 214];
          let ringCol = 'rgba(248, 240, 214, 0.85)';
          if (this.sim.phase === 'founding') {
            const occ = this.sim.inspectFoundingOccupancy(hiId);
            edgeRgb = occ.ok ? [126, 224, 138] : [232, 108, 92];
            fillRgb = edgeRgb;
            ringCol = occ.ok ? 'rgba(126, 224, 138, 0.95)' : 'rgba(232, 108, 92, 0.95)';
          }
          this._drawTileContourHighlight(hiId, edgeRgb, fillRgb);
          if (this.sim.phase === 'founding') {
            const [hx, hy] = hp.centroid_px;
            ctx.save();
            ctx.strokeStyle = ringCol;
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            ctx.arc(hx, hy, 16, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      ctx.restore();
      this._renderMinimap();
    }

    _drawTileContourHighlight(pid, edgeRgb, fillRgb) {
      if (!this.provIdGrid || !this.provBounds || pid <= 0) return;
      const bOff = pid * 4;
      if (bOff + 3 >= this.provBounds.length) return;
      const gridW = this.gridW;
      const gridH = this.gridH;
      const minX = Math.max(0, this.provBounds[bOff] - 2);
      const minY = Math.max(0, this.provBounds[bOff + 1] - 2);
      const maxX = Math.min(gridW - 1, this.provBounds[bOff + 2] + 2);
      const maxY = Math.min(gridH - 1, this.provBounds[bOff + 3] + 2);
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw <= 0 || bh <= 0 || bw > 480 || bh > 480) return;

      const cacheKey = `${pid}_${edgeRgb.join(',')}`;
      if (this.hoverCacheKey !== cacheKey) {
        this.hoverTileCanvas.width = bw;
        this.hoverTileCanvas.height = bh;
        const hctx = this.hoverTileCanvas.getContext('2d');
        const hImg = hctx.createImageData(bw, bh);
        const hd = hImg.data;
        const grid = this.provIdGrid;
        for (let ly = 0; ly < bh; ly++) {
          const wy = minY + ly;
          const row = wy * gridW;
          for (let lx = 0; lx < bw; lx++) {
            const wx = minX + lx;
            const idx = row + wx;
            if (grid[idx] !== pid) continue;
            const o = (ly * bw + lx) * 4;
            const isEdge =
              wx <= 0 || wx + 1 >= gridW || wy <= 0 || wy + 1 >= gridH
              || grid[idx - 1] !== pid
              || grid[idx + 1] !== pid
              || grid[idx - gridW] !== pid
              || grid[idx + gridW] !== pid;
            const isNearEdge = !isEdge && (
              (wx > 1 && grid[idx - 2] !== pid)
              || (wx + 2 < gridW && grid[idx + 2] !== pid)
              || (wy > 1 && grid[idx - gridW * 2] !== pid)
              || (wy + 2 < gridH && grid[idx + gridW * 2] !== pid)
            );
            if (isEdge) {
              hd[o] = edgeRgb[0];
              hd[o + 1] = edgeRgb[1];
              hd[o + 2] = edgeRgb[2];
              hd[o + 3] = 228;
            } else if (isNearEdge) {
              hd[o] = edgeRgb[0];
              hd[o + 1] = edgeRgb[1];
              hd[o + 2] = edgeRgb[2];
              hd[o + 3] = 112;
            } else {
              hd[o] = fillRgb[0];
              hd[o + 1] = fillRgb[1];
              hd[o + 2] = fillRgb[2];
              hd[o + 3] = 42;
            }
          }
        }
        hctx.putImageData(hImg, 0, 0);
        this.hoverCacheKey = cacheKey;
      }
      const scaleX = this.worldW / gridW;
      const scaleY = this.worldH / gridH;
      this.ctx.drawImage(this.hoverTileCanvas, minX * scaleX, minY * scaleY, bw * scaleX, bh * scaleY);
    }

    _drawHistoricalSiegeHost(actor, cx, cy, flip = false, frame = null) {
      // Same atlas, anchor, facing and animation as a regular nomad rider.
      if (!frame) return;
      this._drawSprite(this.imgs.unitAtlas, frame, cx, cy, 0.76, flip);
      const ctx = this.ctx;
      const siege = actor.historicalSiegeMode === 'siege';
      ctx.save();
      ctx.translate(Math.round(cx + (flip ? 10 : -10)), Math.round(cy - 12));
      ctx.scale(flip ? -1 : 1, 1);
      // Compact pixel banner, no custom silhouette or enlarged shadow.
      ctx.fillStyle = '#382719';
      ctx.fillRect(0, -10, 2, 15);
      ctx.fillRect(2, -10, 11, 6);
      ctx.fillRect(2, -4, 9, 2);
      ctx.fillStyle = siege ? '#b65f43' : '#8d4839';
      ctx.fillRect(2, -9, 10, 2);
      ctx.fillRect(2, -7, 7, 3);
      ctx.fillRect(2, -4, 8, 1);
      ctx.fillStyle = '#dabe85';
      ctx.fillRect(2, -9, siege ? 7 : 4, 1);
      ctx.restore();
    }

    _getIndependentUnitSpriteType(actor) {
      if (actor.historicalSiegeHost === true) return 'historical_siege_host';
      const { unitKey, role, spriteType } = actor;
      if (role === 'refugee') return 'actor_refugee';
      if (unitKey === 'unit_archer') return 'unit_archer';
      if (role === 'roaming_bandit') return 'unit_roaming_bandit';
      if (unitKey === 'unit_nomad' || spriteType === 'unit_nomad') return 'unit_nomad';
      if (unitKey === 'unit_chariot_town' || unitKey === 'unit_chariot_major' || spriteType === 'unit_chariot') {
        return 'unit_chariot';
      }
      if (role === 'player_scout' || role === 'hunter_scout' || role === 'town_scout' || role === 'bandit_raider') {
        return null;
      }
      const kind = unitKey || spriteType;
      return kind === 'unit_militia_wood' || kind === 'unit_inf_bronze' ? kind : null;
    }

    _getUnitSpriteFrame(actor, faction, state) {
      if (actor.role === 'refugee') {
        return this.atlas.units[`actor_refugee__${faction}__${state}`]
          || this.atlas.units[`actor_refugee__neutral__${state}`];
      }
      const fallback = actor.spriteType === 'unit_militia_wood' ? 'actor_levy_legacy' : actor.spriteType;
      const kind = actor.historicalSiegeHost === true ? 'unit_nomad' : (this._getIndependentUnitSpriteType(actor) || fallback);
      return this.atlas.units[`${kind}__${faction}__${state}`]
        || this.atlas.units[`${actor.spriteType}__${faction}__${state}`];
    }

    _drawIndependentCombatUnits(combat, cx, cy, nowSec) {
      if (combat.player?.faction !== 'player' && !this.sim.isVisible(combat.prov.id)) return;
      const state = 'combat_' + Math.floor(nowSec * 2) % 2;
      const sides = [
        [combat.player, combat.playerUnits, -1],
        [combat.enemy, combat.enemyUnits, 1],
      ];
      for (const [primary, units, direction] of sides) {
        let slot = 0;
        const drawn = new Set();
        const roster = units?.length ? units : [{ id: primary?.id }];
        for (const entry of roster) {
          const live = this.actorsMgr.actors.find((a) => a.id === entry.id);
          const actor = entry.id === primary?.id
            ? (live?.historicalSiegeHost === true ? live : primary) : live;
          if (!actor || (entry.liveHp ?? actor.hp) <= 0) continue;
          const kind = this._getIndependentUnitSpriteType(actor);
          if (!kind || drawn.has(kind)) continue;
          const faction = RELATION_SPRITE_VARIANT[this._getActorRelation(actor)] || 'neutral';
          const frame = this._getUnitSpriteFrame(actor, faction, state);
          const column = slot % 3;
          const rank = Math.floor(slot / 3);
          const x = cx + direction * (61 + column * 58), y = cy + 16 + rank * 38;
          if (actor.historicalSiegeHost === true) this._drawHistoricalSiegeHost(actor, x, y, direction === 1, frame);
          else this._drawSprite(this.imgs.unitAtlas, frame, x, y, 0.76, direction === 1);
          drawn.add(kind);
          slot++;
        }
      }
    }

    _drawCombatBadges(nowSec) {
      const ctx = this.ctx;
      const combats = this.actorsMgr.combats || [];
      for (const cb of combats) {
        if (!cb || !cb.prov) continue;
        const [cx, cy] = cb.prov.centroid_px;
        const pulse = 0.55 + 0.35 * Math.sin(nowSec * 6.0);
        const focused = this.actorsMgr.focusedCombatId === cb.id;

        this._drawIndependentCombatUnits(cb, cx, cy, nowSec);
        ctx.save();
        // ⚔ 动态交锋圆徽标
        ctx.fillStyle = focused ? 'rgba(92, 22, 16, 0.96)' : 'rgba(66, 18, 14, 0.92)';
        ctx.strokeStyle = `rgba(245, 198, 96, ${pulse})`;
        ctx.lineWidth = focused ? 2.6 : 1.9;
        ctx.beginPath();
        ctx.arc(cx, cy - 26, 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffe5a3';
        ctx.font = 'bold 13px "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('⚔', cx, cy - 26);

        // 紧凑双色兵力/士气条
        const bw = 64;
        const bx = cx - bw / 2;
        const by = cy - 10;
        ctx.fillStyle = 'rgba(14, 14, 12, 0.94)';
        ctx.strokeStyle = '#b5945d';
        ctx.lineWidth = 1;
        ctx.fillRect(bx - 2, by - 2, bw + 4, 18);
        ctx.strokeRect(bx - 2, by - 2, bw + 4, 18);

        const pHp = Math.max(0, cb.player?.hp || 0);
        const eHp = Math.max(0, cb.enemy?.hp || 0);
        const totHp = Math.max(1, pHp + eHp);
        const pShare = pHp / totHp;

        ctx.fillStyle = '#6ec97a';
        ctx.fillRect(bx, by, bw * pShare, 5);
        ctx.fillStyle = '#d45a4a';
        ctx.fillRect(bx + bw * pShare, by, bw * (1 - pShare), 5);

        const pMor = Math.max(0, Math.min(1, (cb.player?.morale || 0) / Math.max(1, cb.player?.maxMorale || 100)));
        const eMor = Math.max(0, Math.min(1, (cb.enemy?.morale || 0) / Math.max(1, cb.enemy?.maxMorale || 100)));
        ctx.fillStyle = '#333';
        ctx.fillRect(bx, by + 6, bw, 3);
        ctx.fillStyle = '#efd27a';
        ctx.fillRect(bx, by + 6, (bw * 0.48) * pMor, 3);
        ctx.fillStyle = '#ff9885';
        ctx.fillRect(bx + bw * 0.52, by + 6, (bw * 0.48) * eMor, 3);

        ctx.fillStyle = '#f8ebc8';
        ctx.font = 'bold 9.5px Consolas, "Microsoft YaHei", sans-serif';
        ctx.fillText(`我${pHp}⚔敌${eHp} D${cb.day}`, cx, by + 13);
        ctx.restore();
      }

      for (const ft of this.actorsMgr.combatFloatTexts || []) {
        const p = this.sim.provById.get(ft.provId);
        if (!p) continue;
        const [fx, fy] = p.centroid_px;
        const lift = Math.max(0, (45 - (ft.ttl || 1))) * 0.45;
        ctx.save();
        ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(12, 16, 12, 0.85)';
        ctx.fillText(ft.text, fx + 1, fy - 42 - lift + 1);
        ctx.fillStyle = ft.color || '#8ef0a8';
        ctx.fillText(ft.text, fx, fy - 42 - lift);
        ctx.restore();
      }
    }

    _drawMacroPolities() {
      if (!this._macroBorders || !this._macroSeats?.size) return;
      const ctx = this.ctx;
      const drawn = [];
      ctx.save();
      ctx.font = 'bold 15px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#291d14';
      ctx.fillStyle = '#f5dfaa';
      for (const [polity, s] of [...this._macroSeats.entries()].sort((a, b) => b[1].tier - a[1].tier)) {
        const p = this.sim.provById.get(s.anchor_id);
        if (!p?.centroid_px) continue;
        const text = polity === 'player' ? this.sim.getPlayerStateName() || '我方宗社' : (polity === 'quwo' ? this.sim.getQuwoPolityName?.() || '曲沃' : MapRenderer.polityNames[polity] || s.name);
        const [x, y] = p.centroid_px;
        const z = this.cam.zoom;
        const sx = (x - this.cam.x) * z + this.canvas.width / 2;
        const sy = (y - this.cam.y) * z + this.canvas.height / 2 - 13;
        const half = ctx.measureText(text).width / 2;
        if (sx + half < 0 || sx - half > this.canvas.width || sy < 8 || sy > this.canvas.height) continue;
        if (drawn.some((label) => Math.abs(sy - label.y) < 20 && Math.abs(sx - label.x) < half + label.half + 8)) continue;
        drawn.push({ x: sx, y: sy, half });
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1 / z, 1 / z);
        ctx.strokeText(text, 0, -13);
        ctx.fillText(text, 0, -13);
        ctx.restore();
      }
      ctx.restore();
    }

    _drawLabel(cx, cy, text, fg = '#f4e8cb', bg = 'rgba(20,20,18,0.85)', border = '#7c7058') {
      const ctx = this.ctx;
      ctx.save();
      ctx.font = 'bold 11.5px "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(text).width;
      const bw = tw + 11;
      const bh = 18;
      ctx.fillStyle = bg;
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, bh);
      ctx.strokeRect(cx - bw / 2, cy - bh / 2, bw, bh);
      ctx.fillStyle = fg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx, cy + 0.5);
      ctx.restore();
    }

    _getVisualArmyTier(actor, rel = null) {
      const r = rel || this._getActorRelation(actor);
      if (actor.alliedDeployment || r === 'friendly') return 'ally';
      if (actor.faction === 'player' && actor.role === 'player_army') {
        if (actor.isPatrolGuard) return 'player_direct';
        const bd = actor.originBreakdown && typeof actor.originBreakdown === 'object' ? actor.originBreakdown : null;
        if (bd && (Number(bd.player_main) || 0) > 0) return 'player_direct';
        const rawOrigin = String(actor.originSettlementId || actor.sourceSettlementId || 'player_main').replace(/(_split)+$/, '');
        const isMain = rawOrigin === 'player' || rawOrigin === 'player_main' || rawOrigin === 'player_split'
          || (this.sim.playerSettlementId && rawOrigin === this.sim.playerSettlementId);
        return isMain ? 'player_direct' : 'player_vassal';
      }
      return r === 'hostile' ? 'hostile' : 'other';
    }

    _drawUnitPlate(cx, cy, actor, stackInfo = null) {
      const ctx = this.ctx;
      const rel = this._getActorRelation(actor);
      const vTier = this._getVisualArmyTier(actor, rel);
      const baseType = actor.historicalSiegeHost === true ? (actor.historicalSiegeMode === 'siege' ? '攻寨' : '联军')
        : actor.unitKey === 'unit_archer' ? '弓'
        : this._getIndependentUnitSpriteType(actor) === 'unit_nomad' ? '骑' : actor.role === 'player_scout'
        ? (actor.reconTier === 'hunter' ? '猎户' : '斥')
        : ((actor.role === 'hunter_scout' || actor.role === 'town_scout')
            ? '斥'
            : ((actor.role === 'caravan' || actor.role === 'player_caravan') ? '商' : (this._getIndependentUnitSpriteType(actor) === 'unit_chariot' ? '车' : (actor.role === 'refugee' ? '民' : (actor.role === 'roaming_bandit' ? '匪' : '步')))));
      const displayHp = stackInfo ? stackInfo.totalHp : actor.hp;
      let prefix = '';
      if (vTier === 'player_direct') {
        const kingdom = this.sim.getPlayerStateName();
        prefix = kingdom ? `【${kingdom}】` : '';
      } else if (vTier === 'player_vassal') {
        prefix = '附·';
      } else if (vTier === 'ally') {
        prefix = '盟·';
      } else {
        prefix = rel === 'hostile' ? '敌·' : (rel === 'quwo' ? '曲·' : (rel === 'jin_yi' ? '翼·' : ''));
      }
      const text = `${prefix}${baseType} ${displayHp}`;
      ctx.save();
      ctx.font = 'bold 10.5px Consolas, "Microsoft YaHei", sans-serif';
      const tw = ctx.measureText(text).width;

      const originCount = (actor.originBreakdown && typeof actor.originBreakdown === 'object')
        ? Object.values(actor.originBreakdown).filter((v) => (Number(v) || 0) > 0).length
        : 0;
      let badgeText = null;
      let badgeBg = '#b99646';
      if (actor.ambush && (actor.ambushDaysLeft || 0) > 0) {
        badgeText = `伏${actor.ambushDaysLeft}`;
        badgeBg = '#80b878';
      } else if (actor.reportBadge) {
        badgeText = actor.reportBadge;
        badgeBg = actor.reportBadge === '报' ? '#df7058' : '#5aa2e6';
      } else if (stackInfo && stackInfo.count > 1) {
        badgeText = `×${stackInfo.count}`;
        badgeBg = vTier === 'ally' ? '#7fd48b' : (vTier === 'player_vassal' ? '#9bd6d2' : '#e6c267');
      } else if (originCount > 1) {
        badgeText = `合${originCount}`;
        badgeBg = '#e6c267';
      }

      const badgeW = badgeText ? Math.max(16, Math.ceil(ctx.measureText(badgeText).width) + 6) : 0;
      const bw = tw + 16 + (badgeText ? badgeW + 4 : 0);
      const bh = 17;
      const x0 = cx - bw / 2;
      const y0 = cy;

      const fillBg = vTier === 'hostile'
        ? 'rgba(68, 14, 12, 0.96)'
        : (vTier === 'player_direct'
          ? 'rgba(16, 30, 52, 0.95)'
          : (vTier === 'player_vassal'
            ? 'rgba(16, 44, 46, 0.94)'
            : (vTier === 'ally' ? 'rgba(18, 46, 28, 0.94)' : 'rgba(22, 20, 18, 0.92)')));
      const strokeCol = vTier === 'hostile'
        ? '#ff5240'
        : (vTier === 'player_direct'
          ? '#e6c267'
          : (vTier === 'player_vassal'
            ? '#9bd6d2'
            : (vTier === 'ally' ? '#7fd48b' : '#a48755')));
      const barCol = vTier === 'player_direct'
        ? '#4f9cf9'
        : (vTier === 'player_vassal'
          ? '#58c9b9'
          : (vTier === 'ally' ? '#63c774' : (RELATION_HEX[rel] || '#dfb856')));

      ctx.fillStyle = fillBg;
      ctx.strokeStyle = strokeCol;
      ctx.lineWidth = (vTier === 'hostile' || vTier === 'player_direct') ? 1.5 : 1.1;
      ctx.fillRect(x0, y0, bw, bh);
      ctx.strokeRect(x0, y0, bw, bh);

      ctx.fillStyle = barCol;
      ctx.fillRect(x0 + 1, y0 + 1, 5, bh - 2);

      const morRatio = Math.max(0, Math.min(1, actor.morale / Math.max(1, actor.maxMorale)));
      ctx.fillStyle = '#363228';
      ctx.fillRect(x0 + 6, y0 + bh - 3, bw - 7, 2);
      ctx.fillStyle = vTier === 'hostile' ? '#ff8b78' : '#dfc076';
      ctx.fillRect(x0 + 6, y0 + bh - 3, (bw - 7) * morRatio, 2);

      ctx.fillStyle = vTier === 'hostile'
        ? '#ffdcd6'
        : (vTier === 'player_vassal'
          ? '#d6f7f4'
          : (vTier === 'ally' ? '#d9f8df' : '#f2e6c8'));
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x0 + 10, y0 + 9);

      if (badgeText) {
        const bx = x0 + bw - badgeW - 3;
        ctx.fillStyle = badgeBg;
        ctx.fillRect(bx, y0 + 2, badgeW, 14);
        ctx.fillStyle = '#14110c';
        ctx.font = 'bold 11px Consolas, "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(badgeText, bx + badgeW / 2, y0 + 9);
      }

      if (rel === 'player' && actor.role === 'player_army') {
        const oMeta = this.actorsMgr?.getActorOrderMeta?.(actor);
        if (oMeta && oMeta.badgeGlyph) {
          const isAtk = oMeta.orderKind === 'attack' || oMeta.orderKind === 'intercept' || oMeta.orderKind === 'combat';
          const isReinf = oMeta.orderKind === 'reinforce';
          const isPat = oMeta.orderKind === 'patrol_return';
          const tagW = 14;
          const tagH = 12;
          const tx = x0 + bw - tagW + 3;
          const ty = y0 - 8;
          ctx.fillStyle = isAtk ? '#e62e24' : (isReinf ? '#ffcc33' : (isPat ? '#66c2ff' : '#38f2b8'));
          ctx.strokeStyle = '#0e0c09';
          ctx.lineWidth = 1.2;
          ctx.fillRect(tx, ty, tagW, tagH);
          ctx.strokeRect(tx, ty, tagW, tagH);
          ctx.fillStyle = isAtk ? '#ffffff' : '#101412';
          ctx.font = 'bold 9.5px "Microsoft YaHei", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(oMeta.badgeGlyph, tx + tagW / 2, ty + tagH / 2 + 0.5);
        }
      }
      ctx.restore();
    }

    _renderMinimap() {
      const mctx = this.miniCtx;
      const sxScale = this.miniW / this.worldW;
      const syScale = this.miniH / this.worldH;
      mctx.drawImage(this.miniBaseCanvas, 0, 0);
      mctx.drawImage(this.miniFogCanvas, 0, 0);
      if (this.sim.phase === 'playing') {
        for (const s of this.sim.settlements) {
          if (s.is_reserved_slot) continue;
          if (!s.tiles.some((tid) => this.sim.isExplored(tid))) continue;
          const [mx, my] = [s.pos_px[0] * sxScale, s.pos_px[1] * syScale];
          const rel = this.sim.getSettlementRelation(s);
          mctx.fillStyle = RELATION_HEX[rel] || '#dfb856';
          mctx.fillRect(mx - 2, my - 2, s.tier >= 3 ? 5 : 4, s.tier >= 3 ? 5 : 4);
        }
        for (const nc of this.sim.nomadCamps) {
          if (!this.sim.isExplored(nc.anchor_id) || nc.cleared) continue;
          const [mx, my] = [nc.pos_px[0] * sxScale, nc.pos_px[1] * syScale];
          mctx.fillStyle = RELATION_HEX.hostile;
          mctx.fillRect(mx - 2, my - 2, 4, 4);
        }
      }
      const vw = (this.canvas.width / this.cam.zoom) * sxScale;
      const vh = (this.canvas.height / this.cam.zoom) * syScale;
      const vx = (this.cam.x * sxScale) - vw / 2;
      const vy = (this.cam.y * syScale) - vh / 2;
      mctx.strokeStyle = '#f2d492';
      mctx.lineWidth = 1.5;
      mctx.strokeRect(vx, vy, vw, vh);
    }

    _bindInput() {
      let moved = false;
      let startX = 0;
      let startY = 0;
      let camStartX = 0;
      let camStartY = 0;

      const viewport = this.canvas.parentElement;
      viewport.addEventListener('mouseleave', () => {
        this.pointer.inside = false;
      });
      if (typeof document !== 'undefined' && document.documentElement?.addEventListener) {
        document.documentElement.addEventListener('mouseleave', () => {
          this.pointer.insideWin = false;
          this.pointer.inside = false;
          this.pointer.edgeEnterAt = 0;
        });
      }
      if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('blur', () => {
          this.pointer.insideWin = false;
          this.pointer.inside = false;
          this.pointer.edgeEnterAt = 0;
          this.keysHeld.clear();
        });
      }

      this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

      this.canvas.addEventListener('mousedown', (e) => {
        if (e.button === 0 || e.button === 1) {
          this.pointer.dragging = true;
          moved = false;
          startX = e.clientX;
          startY = e.clientY;
          camStartX = this.cam.x;
          camStartY = this.cam.y;
          this.canvas.classList.add('dragging');
        }
      });

      window.addEventListener('mousemove', (e) => {
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const vw = window.innerWidth || rect.width;
        const vh = window.innerHeight || rect.height;
        this.pointer.wx = e.clientX;
        this.pointer.wy = e.clientY;
        this.pointer.sx = sx;
        this.pointer.sy = sy;
        this.pointer.insideWin = e.clientX >= 0 && e.clientY >= 0 && e.clientX <= vw && e.clientY <= vh;
        this.pointer.inside = sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height;
        // 记录 HUD 遮挡，避免在面板上触发地图悬浮提示
        this.pointer.overHud = Boolean(
          e.target instanceof Element && e.target !== this.canvas
        );

        if (this.pointer.dragging) {
          const dx = e.clientX - startX;
          const dy = e.clientY - startY;
          if (Math.hypot(dx, dy) > 4) moved = true;
          this.cam.x = camStartX - dx / this.cam.zoom;
          this.cam.y = camStartY - dy / this.cam.zoom;
          this._clampCamera();
          return;
        }
        if (this.pointer.inside && !this.pointer.overHud) {
          const p = this.pickProvAtScreen(sx, sy);
          this.hoveredProvId = p ? p.id : null;
          this.cb.onHover(p, sx, sy);
        } else {
          this.hoveredProvId = null;
          this.cb.onHover(null, 0, 0);
        }
      });

      window.addEventListener('mouseup', (e) => {
        if (!this.pointer.dragging) return;
        this.pointer.dragging = false;
        this.canvas.classList.remove('dragging');
        if (!moved && e.button === 0) {
          const rect = this.canvas.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          if (sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height) {
            const w = this.screenToWorld(sx, sy);
            const hitCombat = (this.actorsMgr.combats || []).find((cb) => {
              if (!cb?.prov || (cb.isNpcNomadField && !this.sim.isVisible(cb.prov.id))) return false;
              const [cx, cy] = cb.prov.centroid_px;
              return Math.hypot(cx - w.x, (cy - 20) - w.y) < 36;
            });
            if (hitCombat) {
              this.actorsMgr.focusedCombatId = hitCombat.id;
              this.actorsMgr.combatDrawerOpen = true;
              this.selectedProvId = hitCombat.prov.id;
              this.cb.onCombatClick?.(hitCombat);
              return;
            }
            const hitActor = this.pickDrawnActor(w.x, w.y);
            const hitOutpost = this.pickFrontierOutpost(w.x, w.y);
            if (hitOutpost) {
              this.selectedProvId = hitOutpost.anchor_id;
              this.cb.onLeftClick(this.sim.provById.get(hitOutpost.anchor_id), null, hitOutpost);
              return;
            }
            const prov = this.pickProvAtScreen(sx, sy);
            if (prov) this.selectedProvId = prov.id;
            this.cb.onLeftClick(prov, hitActor || null);
          }
        }
      });

      this.canvas.addEventListener('mouseup', (e) => {
        if (e.button === 2) {
          const rect = this.canvas.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          const w = this.screenToWorld(sx, sy);
          const hitActor = this.pickDrawnActor(w.x, w.y);
          const prov = this.pickProvAtScreen(sx, sy);
          const hitOutpost = this.pickFrontierOutpost(w.x, w.y);
          if (hitOutpost || prov) {
            this.cb.onRightClick(hitOutpost ? this.sim.provById.get(hitOutpost.anchor_id) : prov, hitActor || null, hitOutpost);
          }
        }
      });

      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const before = this.screenToWorld(sx, sy);
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.cam.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.cam.zoom * factor));
        const after = this.screenToWorld(sx, sy);
        this.cam.x += before.x - after.x;
        this.cam.y += before.y - after.y;
        this._clampCamera();
      }, { passive: false });

      this.miniCanvas.addEventListener('click', (e) => {
        const rect = this.miniCanvas.getBoundingClientRect();
        const wx = ((e.clientX - rect.left) / rect.width) * this.worldW;
        const wy = ((e.clientY - rect.top) / rect.height) * this.worldH;
        this.centerOn(wx, wy);
      });

      const PAN_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
      window.addEventListener('keydown', (e) => {
        if (!PAN_KEYS.has(e.code)) return;
        const tag = typeof document !== 'undefined' ? document.activeElement?.tagName : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (this._hasOpenBlockingModal()) return;
        this.keysHeld.add(e.code);
        if (e.code.startsWith('Arrow')) e.preventDefault();
      });
      window.addEventListener('keyup', (e) => {
        this.keysHeld.delete(e.code);
      });
    }
  }

  return { MapRenderer, ORDER_PATH_STYLES, resolveOrderRenderSpec, RELATION_TERRITORY_RGBA, RELATION_BORDER_RGB };
})();
