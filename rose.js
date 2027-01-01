(() => {
  'use strict';

  // --- Telegram Mini App SDK Integration ---
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  if (tg) {
    try {
      tg.ready();
      tg.expand();
      if (typeof tg.disableVerticalSwipes === 'function') {
        tg.disableVerticalSwipes();
      }
      if (typeof tg.setHeaderColor === 'function') {
        tg.setHeaderColor('#000000');
      }
      if (typeof tg.setBackgroundColor === 'function') {
        tg.setBackgroundColor('#000000');
      }
      if (typeof tg.setBottomBarColor === 'function') {
        tg.setBottomBarColor('#000000');
      }
    } catch (_) {
      // Ignore unsupported methods on older Telegram clients
    }
  }

  // --- Optional URL / Telegram startapp Parameters (?text=для+тебя) ---
  const params = new URLSearchParams(window.location.search);
  let startParamText = '';
  const tgStartParam =
    (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) ||
    params.get('tgWebAppStartParam') ||
    '';
  if (tgStartParam) {
    try {
      const b64 = tgStartParam.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '==='.slice((b64.length + 3) % 4);
      const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
      startParamText = new TextDecoder('utf-8').decode(bytes).trim();
    } catch (_) {
      startParamText = tgStartParam.replace(/_/g, ' ').trim();
    }
  }
  const rawPhrase = (params.get('text') || startParamText || '').trim();
  const WORD = rawPhrase
    ? rawPhrase.replace(/\s+/g, '*') + ':'
    : 'для*тебя:для*тебя*';
  const WORD_LEN = WORD.length;
  const WORD_CHARS = Array.from(WORD);

  const debugFixedTime = params.has('t') ? parseFloat(params.get('t')) : null;
  const debugPaused = params.get('paused') === '1';

  // --- Math Utilities ---
  const TAU = Math.PI * 2;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const clampInt = (x, a, b) => (x < a ? a : x > b ? b : x);
  const mix = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const easeOutCubic = (x) => {
    const t = clamp(x, 0, 1);
    return 1 - Math.pow(1 - t, 3);
  };
  const easeInOutSine = (x) => {
    const t = clamp(x, 0, 1);
    return -(Math.cos(Math.PI * t) - 1) * 0.5;
  };

  // --- Precomputed 256-Entry Velvet Color Ramps (Zero per-frame GC allocations) ---
  const LUT_SIZE = 256;
  const petalInnerLUT = new Uint8Array(LUT_SIZE * 3);
  const petalOuterLUT = new Uint8Array(LUT_SIZE * 3);
  const foliageLUT = new Uint8Array(LUT_SIZE * 3);

  function sampleStops(stops, t) {
    const x = clamp(t, 0, 1);
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      if (x >= a[0] && x <= b[0]) {
        const f = (x - a[0]) / (b[0] - a[0] || 1);
        return [
          Math.round(mix(a[1], b[1], f)),
          Math.round(mix(a[2], b[2], f)),
          Math.round(mix(a[3], b[3], f)),
        ];
      }
    }
    const last = stops[stops.length - 1];
    return [last[1], last[2], last[3]];
  }

  const innerStops = [
    [0.00,  22,   2,   9],
    [0.18,  60,   5,  22],
    [0.36, 126,  11,  45],
    [0.54, 192,  20,  68],
    [0.70, 238,  42,  96],
    [0.84, 255, 104, 150],
    [0.94, 255, 184, 214],
    [1.00, 255, 242, 248],
  ];

  const outerStops = [
    [0.00,  28,   3,  12],
    [0.18,  70,   7,  28],
    [0.36, 138,  15,  53],
    [0.54, 204,  27,  78],
    [0.70, 245,  58, 112],
    [0.84, 255, 122, 166],
    [0.94, 255, 198, 224],
    [1.00, 255, 246, 250],
  ];

  const greenStops = [
    [0.00,  12,  38,  20],
    [0.22,  24,  78,  42],
    [0.46,  46, 132,  70],
    [0.70,  84, 186, 104],
    [0.88, 132, 224, 150],
    [1.00, 190, 248, 202],
  ];

  for (let i = 0; i < LUT_SIZE; i++) {
    const t = i / (LUT_SIZE - 1);
    const cIn = sampleStops(innerStops, t);
    const cOut = sampleStops(outerStops, t);
    const cGr = sampleStops(greenStops, t);

    petalInnerLUT[i * 3] = cIn[0];
    petalInnerLUT[i * 3 + 1] = cIn[1];
    petalInnerLUT[i * 3 + 2] = cIn[2];

    petalOuterLUT[i * 3] = cOut[0];
    petalOuterLUT[i * 3 + 1] = cOut[1];
    petalOuterLUT[i * 3 + 2] = cOut[2];

    foliageLUT[i * 3] = cGr[0];
    foliageLUT[i * 3 + 1] = cGr[1];
    foliageLUT[i * 3 + 2] = cGr[2];
  }

  // Fast RGB -> cached CSS string table (quantized to 6-bit per channel = 262k entries lazily cached)
  const cssColorCache = new Array(64 * 64 * 64);
  function getRgbCss(r, g, b) {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    let s = cssColorCache[key];
    if (!s) {
      s = `rgb(${r},${g},${b})`;
      cssColorCache[key] = s;
    }
    return s;
  }

  // --- 6-Whorl High-Centered Hybrid Tea Rose Botanical Architecture ---
  // 3 + 4 + 5 + 5 + 6 + 7 = 30 watertight sculpted rose petals + 5 calyx sepals + thorny stem + 2 serrated leaves
  const WHORL_COUNTS = [3, 4, 5, 5, 6, 7];
  const WHORL_PHASE  = [0.0, 0.82, 1.68, 2.31, 0.54, 1.28];
  const OPEN_ANGLES  = [0.25, 0.43, 0.62, 0.81, 1.01, 1.20];
  const BUD_ANGLES   = [0.13, 0.20, 0.27, 0.33, 0.39, 0.45];
  const PETAL_LENS   = [0.55, 0.63, 0.71, 0.79, 0.86, 0.92];

  const NUM_PETALS = 30;
  const P_NU = 22;
  const P_NV = 21;

  const NUM_SEPALS = 5;
  const S_NU = 14;
  const S_NV = 7;

  const STEM_NU = 38;
  const STEM_NV = 12;

  const NUM_LEAVES = 2;
  const L_NU = 16;
  const L_NV = 11;

  const THORN_COUNT = 2;
  const T_NU = 7;
  const T_NV = 7;

  const totalVerts =
    NUM_PETALS * P_NU * P_NV +
    NUM_SEPALS * S_NU * S_NV +
    STEM_NU * STEM_NV +
    NUM_LEAVES * L_NU * L_NV +
    THORN_COUNT * T_NU * T_NV;

  const totalTris =
    NUM_PETALS * (P_NU - 1) * (P_NV - 1) * 2 +
    NUM_SEPALS * (S_NU - 1) * (S_NV - 1) * 2 +
    (STEM_NU - 1) * STEM_NV * 2 +
    NUM_LEAVES * (L_NU - 1) * (L_NV - 1) * 2 +
    THORN_COUNT * (T_NU - 1) * T_NV * 2;

  const vPosX = new Float32Array(totalVerts);
  const vPosY = new Float32Array(totalVerts);
  const vPosZ = new Float32Array(totalVerts);

  const vNorX = new Float32Array(totalVerts);
  const vNorY = new Float32Array(totalVerts);
  const vNorZ = new Float32Array(totalVerts);

  const vSU = new Float32Array(totalVerts);
  const vRimBoost = new Float32Array(totalVerts);
  const vMat = new Uint8Array(totalVerts); // 0 = rose petal, 1 = emerald foliage

  const pScrX = new Float32Array(totalVerts);
  const pScrY = new Float32Array(totalVerts);
  const pDepth = new Float32Array(totalVerts);
  const pShadeIn = new Float32Array(totalVerts);
  const pShadeOut = new Float32Array(totalVerts);

  const triI0 = new Int32Array(totalTris);
  const triI1 = new Int32Array(totalTris);
  const triI2 = new Int32Array(totalTris);

  let vertCursor = 0;
  let triCursor = 0;

  function addGridTopology(nu, nv, wrapV) {
    const base = vertCursor;
    vertCursor += nu * nv;
    const vLimit = wrapV ? nv : nv - 1;
    for (let iu = 0; iu < nu - 1; iu++) {
      for (let iv = 0; iv < vLimit; iv++) {
        const ivNext = wrapV ? (iv + 1) % nv : iv + 1;
        const a = base + iu * nv + iv;
        const b = base + (iu + 1) * nv + iv;
        const c = base + (iu + 1) * nv + ivNext;
        const d = base + iu * nv + ivNext;

        triI0[triCursor] = a;
        triI1[triCursor] = b;
        triI2[triCursor] = c;
        triCursor++;

        triI0[triCursor] = a;
        triI1[triCursor] = c;
        triI2[triCursor] = d;
        triCursor++;
      }
    }
    return base;
  }

  const petalBases = new Int32Array(NUM_PETALS);
  for (let k = 0; k < NUM_PETALS; k++) {
    petalBases[k] = addGridTopology(P_NU, P_NV, false);
  }
  const sepalBases = new Int32Array(NUM_SEPALS);
  for (let k = 0; k < NUM_SEPALS; k++) {
    sepalBases[k] = addGridTopology(S_NU, S_NV, false);
  }
  const stemBase = addGridTopology(STEM_NU, STEM_NV, true);
  const leafBases = new Int32Array(NUM_LEAVES);
  for (let k = 0; k < NUM_LEAVES; k++) {
    leafBases[k] = addGridTopology(L_NU, L_NV, false);
  }
  const thornBases = new Int32Array(THORN_COUNT);
  for (let k = 0; k < THORN_COUNT; k++) {
    thornBases[k] = addGridTopology(T_NU, T_NV, true);
  }

  function computeGridNormals(base, nu, nv, wrapV) {
    for (let iu = 0; iu < nu; iu++) {
      const iuP = iu > 0 ? iu - 1 : iu;
      const iuN = iu < nu - 1 ? iu + 1 : iu;
      for (let iv = 0; iv < nv; iv++) {
        const ivP = wrapV ? (iv - 1 + nv) % nv : iv > 0 ? iv - 1 : iv;
        const ivN = wrapV ? (iv + 1) % nv : iv < nv - 1 ? iv + 1 : iv;

        const idx = base + iu * nv + iv;
        const idxUP = base + iuP * nv + iv;
        const idxUN = base + iuN * nv + iv;
        const idxVP = base + iu * nv + ivP;
        const idxVN = base + iu * nv + ivN;

        const tux = vPosX[idxUN] - vPosX[idxUP];
        const tuy = vPosY[idxUN] - vPosY[idxUP];
        const tuz = vPosZ[idxUN] - vPosZ[idxUP];

        const tvx = vPosX[idxVN] - vPosX[idxVP];
        const tvy = vPosY[idxVN] - vPosY[idxVP];
        const tvz = vPosZ[idxVN] - vPosZ[idxVP];

        const nx = tuy * tvz - tuz * tvy;
        const ny = tuz * tvx - tux * tvz;
        const nz = tux * tvy - tuy * tvx;
        const len = Math.hypot(nx, ny, nz) || 1e-8;

        vNorX[idx] = nx / len;
        vNorY[idx] = ny / len;
        vNorZ[idx] = nz / len;
      }
    }
  }

  function evalStemCenter(t) {
    const y = mix(-0.24, -2.30, t);
    const x = 0.10 * Math.sin(t * Math.PI * 1.08) - 0.025 * t;
    const z = 0.04 * Math.sin(t * Math.PI * 0.85 + 0.25);
    return [x, y, z];
  }

  const DENSE_STEPS = 36;
  const spineR = new Float32Array(DENSE_STEPS);
  const spineY = new Float32Array(DENSE_STEPS);
  const spineTh = new Float32Array(DENSE_STEPS);
  let lastBuiltBloom = -999;

  function buildRoseMesh(bloom) {
    if (Math.abs(bloom - lastBuiltBloom) < 0.0008) return;
    lastBuiltBloom = bloom;

    const dStep = 1 / (DENSE_STEPS - 1);
    let pIdx = 0;

    // --- 1. Sculpt 30 High-Centered Hybrid Tea Rose Petals Across 6 Whorls ---
    for (let w = 0; w < WHORL_COUNTS.length; w++) {
      const count = WHORL_COUNTS[w];
      const ws = w / (WHORL_COUNTS.length - 1);
      const sectorHalf = Math.PI / count;

      for (let i = 0; i < count; i++) {
        const k = pIdx++;
        const base = petalBases[k];
        const subS = i / count;
        const phi0 = WHORL_PHASE[w] + subS * TAU + 0.025 * Math.sin(k * 2.3 + 0.5);
        const jLen = 1.0 + 0.022 * Math.cos(k * 3.1 + 0.7);
        const jCurl = 1.0 + 0.045 * Math.sin(k * 2.7 + 0.4);

        // Staggered unfurling wave: outer guard petals open first, inner spiral heart stays tightly furled
        const delay = 0.46 * (1.0 - ws);
        const localBloom = easeInOutSine(clamp((bloom - delay) / (1.0 - delay * 0.80), 0.0, 1.0));

        const r0 = 0.008 + 0.165 * Math.pow(ws, 1.05) + 0.014 * subS;
        const y0 = 0.03 - 0.16 * Math.pow(ws, 1.06);
        const maxLen = PETAL_LENS[w] * (0.86 + 0.14 * localBloom) * jLen;

        spineR[0] = r0;
        spineY[0] = y0;

        for (let sIdx = 0; sIdx < DENSE_STEPS; sIdx++) {
          const u = sIdx * dStep;
          const thetaBud =
            BUD_ANGLES[w] +
            0.24 * Math.sin(u * Math.PI * 0.82) -
            (0.38 - 0.12 * ws) * Math.pow(u, 1.35);

          const cupS = -0.19 * (1.0 - 0.20 * ws) * Math.sin(u * Math.PI);
          const lipReflex =
            (0.22 + 0.40 * Math.pow(ws, 0.85)) *
            Math.pow(clamp((u - 0.65) / 0.35, 0.0, 1.0), 1.78) *
            jCurl;
          const innerArch = w === 0 ? -0.15 * Math.sin(u * Math.PI * 0.85) : 0.0;

          const thetaOpen = OPEN_ANGLES[w] + 0.02 * subS + cupS + lipReflex + innerArch;
          const th = mix(thetaBud, thetaOpen, localBloom);
          spineTh[sIdx] = th;

          if (sIdx > 0) {
            const avg = 0.5 * (spineTh[sIdx - 1] + th);
            const ds = maxLen * dStep;
            spineR[sIdx] = Math.max(0.004, spineR[sIdx - 1] + ds * Math.sin(avg));
            spineY[sIdx] = spineY[sIdx - 1] + ds * Math.cos(avg);
          }
        }

        // Watertight overlap at base & belly, clean scalloped rose-lobe separation at outer rim
        const baseMult = mix(1.30, 1.14, ws);
        const bellyMult = mix(1.42, 1.28, ws);
        const tipMult = mix(1.06, 0.73, Math.pow(ws, 0.70));

        for (let iu = 0; iu < P_NU; iu++) {
          const sU = iu / (P_NU - 1);
          const toBelly = smoothstep(0.0, 0.45, sU);
          const toTip = smoothstep(0.54, 1.0, sU);
          const halfSpan = sectorHalf * mix(baseMult, mix(bellyMult, tipMult, toTip), toBelly);

          const imbricateWave = 0.35 + 0.65 * Math.sin(Math.PI * Math.pow(sU, 0.75));
          const lipZone = smoothstep(0.60, 1.0, sU);
          const topLipRim = smoothstep(0.77, 0.98, sU);
          const sideRimU = smoothstep(0.28, 0.86, sU) * 0.78;

          for (let iv = 0; iv < P_NV; iv++) {
            const v = (iv / (P_NV - 1)) * 2.0 - 1.0;
            const v2 = v * v;
            const v4 = v2 * v2;
            const idx = base + iu * P_NV + iv;

            // Smooth bilobed rounded rose-petal upper arch (C^infinity, no sharp spikes)
            const archProfile = 1.0 + 0.042 * v2 - 0.24 * v4;
            const u = clamp(sU * archProfile, 0.0, 1.0);

            const fIdx = u * (DENSE_STEPS - 1);
            const iLow = Math.min(DENSE_STEPS - 2, fIdx | 0);
            const fRem = fIdx - iLow;
            const rc = mix(spineR[iLow], spineR[iLow + 1], fRem);
            const yc = mix(spineY[iLow], spineY[iLow + 1], fRem);
            const th = mix(spineTh[iLow], spineTh[iLow + 1], fRem);

            const outR = Math.cos(th);
            const outY = -Math.sin(th);

            const coreSwirl = (1.0 - ws) * 0.42 * sU;
            const phi = phi0 + v * halfSpan + coreSwirl;

            const imbricate = v * (0.025 + 0.015 * (1.0 - ws)) * imbricateWave;
            const shoulderSmooth = 0.50 + 0.70 * v2 * (1.2 - 0.5 * v2);
            const lipRoll =
              localBloom *
              (0.28 + 0.72 * Math.pow(ws, 0.80)) *
              lipZone *
              lipZone *
              0.095 *
              shoulderSmooth *
              jCurl;

            const cupIn = -0.026 * (0.35 + 0.65 * ws) * (1.0 - v2) * Math.sin(Math.PI * u);

            const dispOut = imbricate + lipRoll + cupIn;
            const rFinal = Math.max(0.003, rc + outR * dispOut);
            const yFinal = yc + outY * dispOut - lipRoll * 0.18;

            vPosX[idx] = rFinal * Math.cos(phi);
            vPosY[idx] = yFinal;
            vPosZ[idx] = rFinal * Math.sin(phi);

            const overlapSideRim = smoothstep(0.78, 0.99, v) * sideRimU;
            vSU[idx] = sU;
            vRimBoost[idx] = Math.max(topLipRim, overlapSideRim);
            vMat[idx] = 0;
          }
        }
        computeGridNormals(base, P_NU, P_NV, false);
      }
    }

    // --- 2. Sculpt 5 Pointed Recurved Calyx Sepals ---
    for (let k = 0; k < NUM_SEPALS; k++) {
      const base = sepalBases[k];
      const phi0 = (k * TAU) / NUM_SEPALS + 0.32;
      const sepalOpen = easeOutCubic(clamp(bloom * 1.15, 0.0, 1.0));

      for (let iu = 0; iu < S_NU; iu++) {
        const u = iu / (S_NU - 1);
        const width =
          0.11 *
          Math.pow(1.0 - u, 0.75) *
          Math.pow(Math.sin(Math.PI * clamp(u * 0.88 + 0.10, 0.0, 1.0)), 0.45);
        const rBud = 0.14 + 0.20 * Math.sin(u * Math.PI * 0.74);
        const yBud = -0.16 + 0.44 * u;
        const rOpen = 0.14 + 0.56 * Math.pow(u, 0.86);
        const yOpen = -0.16 - 0.03 * u - 0.24 * Math.pow(u, 1.50);
        const rc = mix(rBud, rOpen, sepalOpen);
        const yc = mix(yBud, yOpen, sepalOpen);

        for (let iv = 0; iv < S_NV; iv++) {
          const v = (iv / (S_NV - 1)) * 2.0 - 1.0;
          const idx = base + iu * S_NV + iv;
          const phi = phi0 + (v * width) / Math.max(rc, 0.08);
          const cup = -0.014 * (1.0 - v * v);

          vPosX[idx] = (rc + cup) * Math.cos(phi);
          vPosY[idx] = yc;
          vPosZ[idx] = (rc + cup) * Math.sin(phi);
          vSU[idx] = mix(0.48, 1.0, u);
          vRimBoost[idx] = 0.40 * smoothstep(0.60, 1.0, Math.abs(v));
          vMat[idx] = 1;
        }
      }
      computeGridNormals(base, S_NU, S_NV, false);
    }

    // --- 3. Sculpt Receptacle Hip + Long Slender Arched Stem ---
    for (let iu = 0; iu < STEM_NU; iu++) {
      const st0 = iu / (STEM_NU - 1);
      let cx, cy, cz, rad;
      if (st0 < 0.14) {
        const h = st0 / 0.14;
        cx = 0;
        cy = mix(-0.14, -0.25, h);
        cz = 0;
        rad = mix(0.15, 0.052, Math.pow(h, 0.72));
      } else {
        const st = (st0 - 0.14) / 0.86;
        const c = evalStemCenter(st);
        cx = c[0];
        cy = c[1];
        cz = c[2];
        rad = mix(0.052, 0.040, st);
      }

      for (let iv = 0; iv < STEM_NV; iv++) {
        const ang = (iv / STEM_NV) * TAU;
        const idx = stemBase + iu * STEM_NV + iv;
        vPosX[idx] = cx + rad * Math.cos(ang);
        vPosY[idx] = cy;
        vPosZ[idx] = cz + rad * Math.sin(ang);
        vSU[idx] = st0 < 0.14 ? 0.55 : 0.92;
        vRimBoost[idx] = 0.28;
        vMat[idx] = 1;
      }
    }
    computeGridNormals(stemBase, STEM_NU, STEM_NV, true);

    // --- 4. Sculpt 2 Hooked Rose Thorns ---
    const thornConfigs = [
      { st: 0.24, ang: 0.20 },
      { st: 0.58, ang: Math.PI + 0.35 },
    ];
    for (let k = 0; k < THORN_COUNT; k++) {
      const base = thornBases[k];
      const cfg = thornConfigs[k];
      const c = evalStemCenter(cfg.st);
      const dirX = Math.cos(cfg.ang);
      const dirZ = Math.sin(cfg.ang);
      const perpX = -dirZ;
      const perpZ = dirX;

      for (let iu = 0; iu < T_NU; iu++) {
        const u = iu / (T_NU - 1);
        const reach = 0.040 + 0.12 * u;
        const hookDrop = -0.038 * u * u;
        const rTube = 0.030 * Math.pow(1.0 - u, 1.15) + 0.005;
        const px = c[0] + dirX * reach;
        const py = c[1] + hookDrop;
        const pz = c[2] + dirZ * reach;

        for (let iv = 0; iv < T_NV; iv++) {
          const a = (iv / T_NV) * TAU;
          const idx = base + iu * T_NV + iv;
          vPosX[idx] = px + perpX * Math.cos(a) * rTube;
          vPosY[idx] = py + Math.sin(a) * rTube;
          vPosZ[idx] = pz + perpZ * Math.cos(a) * rTube;
          vSU[idx] = mix(0.58, 1.0, u);
          vRimBoost[idx] = 0.30 * u;
          vMat[idx] = 1;
        }
      }
      computeGridNormals(base, T_NU, T_NV, true);
    }

    // --- 5. Sculpt 2 Serrated Rose Leaves (130 deg apart, clean bare neck above) ---
    const leafConfigs = [
      { st: 0.49, phi: 2.72, len: 0.66, wid: 0.22, lift: 0.17 },
      { st: 0.74, phi: 0.42, len: 0.62, wid: 0.20, lift: 0.15 },
    ];
    for (let k = 0; k < NUM_LEAVES; k++) {
      const base = leafBases[k];
      const cfg = leafConfigs[k];
      const c = evalStemCenter(cfg.st);
      const cosP = Math.cos(cfg.phi);
      const sinP = Math.sin(cfg.phi);

      for (let iu = 0; iu < L_NU; iu++) {
        const u = iu / (L_NU - 1);
        const bladeU = clamp((u - 0.14) / 0.86, 0.0, 1.0);
        const serrate =
          bladeU > 0.05 && bladeU < 0.95 ? 1.0 + 0.08 * Math.sin(bladeU * Math.PI * 11.0) : 1.0;
        const halfW =
          u < 0.14
            ? 0.022
            : cfg.wid * Math.pow(Math.sin(Math.PI * Math.pow(bladeU, 0.66)), 0.70) * serrate;
        const outDist = 0.042 + cfg.len * u;
        const archY = cfg.lift * Math.sin(u * Math.PI * 0.76) - 0.18 * u * u;

        for (let iv = 0; iv < L_NV; iv++) {
          const v = (iv / (L_NV - 1)) * 2.0 - 1.0;
          const absV = Math.abs(v);
          const idx = base + iu * L_NV + iv;
          const veinFold = 0.028 * absV - 0.018 * v * v + 0.035 * v * bladeU;

          vPosX[idx] = c[0] + cosP * outDist - sinP * (v * halfW);
          vPosY[idx] = c[1] + archY + veinFold;
          vPosZ[idx] = c[2] + sinP * outDist + cosP * (v * halfW);
          vSU[idx] = mix(0.55, 1.0, 0.25 + 0.75 * u) * (0.82 + 0.18 * absV);
          vRimBoost[idx] = 0.42 * smoothstep(0.60, 1.0, absV);
          vMat[idx] = 1;
        }
      }
      computeGridNormals(base, L_NU, L_NV, false);
    }
  }

  // --- Canvas, HiDPI Character Grid & Cross-Platform Separable Bloom Buffer ---
  const canvas = document.getElementById('rose-canvas');
  const ctx = canvas.getContext('2d', { alpha: false });

  const glowCanvas = document.createElement('canvas');
  const glowCtx = glowCanvas.getContext('2d');
  let glowImgData = null;

  let viewW = 0;
  let viewH = 0;
  let dpr = 1;
  let fitPixels = 360;

  let cols = 0;
  let rows = 0;
  let cellW = 3.3;
  let cellH = 5.8;
  let fontSize = 5.2;
  let fontSpec = '';

  let zBuf = new Float32Array(1);
  let cellR = new Uint8Array(1);
  let cellG = new Uint8Array(1);
  let cellB = new Uint8Array(1);
  let cellHit = new Uint8Array(1);

  // Separable blur scratch buffers (works identically on iOS WKWebView, Android, Desktop!)
  let glowR = new Float32Array(1);
  let glowG = new Float32Array(1);
  let glowB = new Float32Array(1);
  let tmpGlowR = new Float32Array(1);
  let tmpGlowG = new Float32Array(1);
  let tmpGlowB = new Float32Array(1);

  // Wind-dissolve particle pool
  const MAX_PARTICLES = 20000;
  const partX = new Float32Array(MAX_PARTICLES);
  const partY = new Float32Array(MAX_PARTICLES);
  const partVX = new Float32Array(MAX_PARTICLES);
  const partVY = new Float32Array(MAX_PARTICLES);
  const partDelay = new Float32Array(MAX_PARTICLES);
  const partPhase = new Float32Array(MAX_PARTICLES);
  const partLife = new Float32Array(MAX_PARTICLES);
  const partR = new Uint8Array(MAX_PARTICLES);
  const partG = new Uint8Array(MAX_PARTICLES);
  const partB = new Uint8Array(MAX_PARTICLES);
  const partCharIdx = new Uint16Array(MAX_PARTICLES);
  let particleCount = 0;
  let dissolveCaptured = false;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3.0);
    viewW = Math.max(240, window.innerWidth);
    viewH = Math.max(320, window.innerHeight);

    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);

    // Tie character size directly to the rose's fitted pixel scale so the blossom ALWAYS
    // renders across ~95-105 razor-sharp character columns on every phone, tablet, or desktop!
    fitPixels = Math.min(viewW * 0.96, viewH * 0.56);
    const targetFont = clamp(fitPixels / 71.5, 4.6, 11.0);
    fontSize = Math.round(targetFont * 4) / 4;
    fontSpec = `700 ${fontSize}px "JetBrains Mono", "SF Mono", "Menlo", "Consolas", "Courier New", monospace`;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = fontSpec;
    const measuredW = ctx.measureText('я').width || fontSize * 0.61;
    cellW = Math.max(2.7, measuredW * 1.02);
    cellH = Math.max(4.8, fontSize * 1.12);

    cols = Math.max(60, Math.floor(viewW / cellW));
    rows = Math.max(70, Math.floor(viewH / cellH));

    const totalCells = cols * rows;
    zBuf = new Float32Array(totalCells);
    cellR = new Uint8Array(totalCells);
    cellG = new Uint8Array(totalCells);
    cellB = new Uint8Array(totalCells);
    cellHit = new Uint8Array(totalCells);

    glowR = new Float32Array(totalCells);
    glowG = new Float32Array(totalCells);
    glowB = new Float32Array(totalCells);
    tmpGlowR = new Float32Array(totalCells);
    tmpGlowG = new Float32Array(totalCells);
    tmpGlowB = new Float32Array(totalCells);

    glowCanvas.width = cols;
    glowCanvas.height = rows;
    glowImgData = glowCtx.createImageData(cols, rows);

    dissolveCaptured = false;
  }

  window.addEventListener('resize', resize);
  if (tg && typeof tg.onEvent === 'function') {
    tg.onEvent('viewportChanged', resize);
  }
  resize();

  // --- Interactive Touch / Pointer Orbit with Smooth Inertia ---
  let userYawOffset = 0;
  let userPitchOffset = 0;
  let userVelYaw = 0;
  let isDragging = false;
  let lastPtrX = 0;
  let lastPtrY = 0;

  canvas.addEventListener('pointerdown', (e) => {
    isDragging = true;
    lastPtrX = e.clientX;
    lastPtrY = e.clientY;
    userVelYaw = 0;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {}
    if (tg && tg.HapticFeedback && typeof tg.HapticFeedback.impactOccurred === 'function') {
      try {
        tg.HapticFeedback.impactOccurred('light');
      } catch (_) {}
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const dx = e.clientX - lastPtrX;
    const dy = e.clientY - lastPtrY;
    lastPtrX = e.clientX;
    lastPtrY = e.clientY;

    const dYaw = dx * 0.0085;
    userYawOffset += dYaw;
    userVelYaw = dYaw;
    userPitchOffset = clamp(userPitchOffset + dy * 0.0045, -0.26, 0.30);
  });

  function endDrag() {
    isDragging = false;
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  // --- 3D Projection, Botanical Velvet Lighting & Triangle Rasterizer ---
  const L1X = -0.40, L1Y = 0.56, L1Z = 0.72;
  const L2X = 0.62, L2Y = 0.46, L2Z = -0.63;

  function renderRoseToGrid(t, fadeAlpha) {
    const bloom = clamp((t - 0.45) / 4.4, 0.0, 1.0);
    buildRoseMesh(bloom);

    zBuf.fill(1e9);
    cellHit.fill(0);

    const yaw = t * 0.46 + userYawOffset;
    const pitch = clamp(0.76 + 0.025 * Math.sin(t * 1.15) + userPitchOffset, 0.42, 1.12);

    const cosYaw = Math.cos(yaw);
    const sinYaw = Math.sin(yaw);
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);

    const cosTilt = Math.cos(0.06);
    const sinTilt = Math.sin(0.06);

    const camDist = 4.65;
    const focusY = -0.45;
    const focalPx = fitPixels * 2.15;
    const centerPxX = cols * cellW * 0.50;
    const centerPxY = rows * cellH * 0.45;
    const invCellW = 1 / cellW;
    const invCellH = 1 / cellH;

    // 1. Transform & shade vertices
    for (let i = 0; i < totalVerts; i++) {
      const wx0 = vPosX[i], wy0 = vPosY[i], wz = vPosZ[i];
      const wx = wx0 * cosTilt - wy0 * sinTilt;
      const wy = wx0 * sinTilt + wy0 * cosTilt;

      const nx0 = vNorX[i], ny0 = vNorY[i], ntz = vNorZ[i];
      const ntx = nx0 * cosTilt - ny0 * sinTilt;
      const nty = nx0 * sinTilt + ny0 * cosTilt;

      const x1 = wx * cosYaw + wz * sinYaw;
      const y1 = wy - focusY;
      const z1 = -wx * sinYaw + wz * cosYaw;

      const nx1 = ntx * cosYaw + ntz * sinYaw;
      const ny1 = nty;
      const nz1 = -ntx * sinYaw + ntz * cosYaw;

      const xCam = x1;
      const yCam = y1 * cosPitch - z1 * sinPitch;
      const zCam = y1 * sinPitch + z1 * cosPitch;

      const cnx = nx1;
      const cny = ny1 * cosPitch - nz1 * sinPitch;
      const cnz = ny1 * sinPitch + nz1 * cosPitch;

      const depth = camDist - zCam;
      const invD = 1.0 / Math.max(0.4, depth);

      pScrX[i] = (centerPxX + xCam * invD * focalPx) * invCellW;
      pScrY[i] = (centerPxY - yCam * invD * focalPx) * invCellH;
      pDepth[i] = depth;

      const vx = -xCam * 0.22;
      const vy = -yCam * 0.22;
      const vz = 1.0;
      const vLen = Math.hypot(vx, vy, vz);
      const vnx = vx / vLen;
      const vny = vy / vLen;
      const vnz = vz / vLen;

      const rimB = vRimBoost[i];

      if (vMat[i] === 1) {
        const ao = vSU[i];
        const d1F = Math.max(0, cnx * L1X + cny * L1Y + cnz * L1Z);
        const d2F = Math.max(0, cnx * L2X + cny * L2Y + cnz * L2Z);
        pShadeIn[i] = clamp(((0.16 + 0.54 * d1F + 0.22 * d2F) * ao + rimB * 0.28) * fadeAlpha, 0, 1);

        const d1B = Math.max(0, -cnx * L1X - cny * L1Y - cnz * L1Z);
        const d2B = Math.max(0, -cnx * L2X - cny * L2Y - cnz * L2Z);
        pShadeOut[i] = clamp(((0.16 + 0.54 * d1B + 0.22 * d2B) * ao + rimB * 0.28) * fadeAlpha, 0, 1);
      } else {
        const sU = vSU[i];
        const cavity = mix(0.08, 1.0, smoothstep(0.18, 0.72, sU));

        const ndotv = cnx * vnx + cny * vny + cnz * vnz;
        const fresnel = Math.pow(1.0 - Math.min(1.0, Math.abs(ndotv)), 2.0);
        const hx = L1X + vnx;
        const hy = L1Y + vny;
        const hz = L1Z + vnz;
        const hLen = Math.hypot(hx, hy, hz);
        const rimPow = Math.pow(rimB, 1.45);

        const dot1 = cnx * L1X + cny * L1Y + cnz * L1Z;
        const dot2 = cnx * L2X + cny * L2Y + cnz * L2Z;

        const d1F = Math.max(0, dot1);
        const d2F = Math.max(0, dot2);
        const wrapF = Math.max(0, (dot1 + 0.36) / 1.36);
        const ndothF = Math.max(0, (cnx * hx + cny * hy + cnz * hz) / hLen);
        const specF = Math.pow(ndothF, 14) * 0.22 * rimB;

        const shF =
          (0.16 + 0.38 * wrapF + 0.16 * d1F + 0.12 * d2F) * cavity +
          fresnel * 0.16 * cavity +
          rimPow * (0.42 + 0.14 * wrapF) +
          specF;
        pShadeIn[i] = clamp(shF * fadeAlpha, 0, 1);

        const d1B = Math.max(0, -dot1);
        const d2B = Math.max(0, -dot2);
        const wrapB = Math.max(0, (-dot1 + 0.36) / 1.36);
        const ndothB = Math.max(0, (-cnx * hx - cny * hy - cnz * hz) / hLen);
        const specB = Math.pow(ndothB, 14) * 0.24 * rimB;

        const shB =
          (0.16 + 0.38 * wrapB + 0.16 * d1B + 0.12 * d2B) * cavity +
          fresnel * 0.16 * cavity +
          rimPow * (0.44 + 0.14 * wrapB) +
          specB;
        pShadeOut[i] = clamp(shB * fadeAlpha, 0, 1);
      }
    }

    // 2. Rasterize Watertight 3D Triangles into Character Grid Z-Buffer
    const maxCol = cols - 1;
    const maxRow = rows - 1;

    for (let tIdx = 0; tIdx < totalTris; tIdx++) {
      const i0 = triI0[tIdx];
      const i1 = triI1[tIdx];
      const i2 = triI2[tIdx];

      const x0 = pScrX[i0], y0 = pScrY[i0];
      const x1 = pScrX[i1], y1 = pScrY[i1];
      const x2 = pScrX[i2], y2 = pScrY[i2];

      const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
      if (Math.abs(area) < 1e-5) continue;

      let minX = Math.floor(Math.min(x0, x1, x2));
      let maxX = Math.ceil(Math.max(x0, x1, x2));
      let minY = Math.floor(Math.min(y0, y1, y2));
      let maxY = Math.ceil(Math.max(y0, y1, y2));

      if (maxX < 0 || minX > maxCol || maxY < 0 || minY > maxRow) continue;
      if (minX < 0) minX = 0;
      if (maxX > maxCol) maxX = maxCol;
      if (minY < 0) minY = 0;
      if (maxY > maxRow) maxY = maxRow;

      const invA = 1.0 / area;
      const useMinus = area > 0;
      const mat = vMat[i0];

      const s0 = useMinus ? pShadeOut[i0] : pShadeIn[i0];
      const s1 = useMinus ? pShadeOut[i1] : pShadeIn[i1];
      const s2 = useMinus ? pShadeOut[i2] : pShadeIn[i2];
      const d0 = pDepth[i0], d1 = pDepth[i1], d2 = pDepth[i2];
      const lut = mat === 1 ? foliageLUT : useMinus ? petalInnerLUT : petalOuterLUT;

      for (let cy = minY; cy <= maxY; cy++) {
        const py = cy + 0.5;
        const rOff = cy * cols;
        for (let cx = minX; cx <= maxX; cx++) {
          const px = cx + 0.5;

          const w0 = ((x1 - px) * (y2 - py) - (y1 - py) * (x2 - px)) * invA;
          if (w0 < -0.001) continue;
          const w1 = ((x2 - px) * (y0 - py) - (y2 - py) * (x0 - px)) * invA;
          if (w1 < -0.001) continue;
          const w2 = 1.0 - w0 - w1;
          if (w2 < -0.001) continue;

          const d = w0 * d0 + w1 * d1 + w2 * d2;
          const cIdx = rOff + cx;

          if (d < zBuf[cIdx]) {
            zBuf[cIdx] = d;
            cellHit[cIdx] = 1;

            const shade = clamp(w0 * s0 + w1 * s1 + w2 * s2, 0, 1);
            const lIdx = ((shade * 255) | 0) * 3;
            cellR[cIdx] = lut[lIdx];
            cellG[cIdx] = lut[lIdx + 1];
            cellB[cIdx] = lut[lIdx + 2];
          }
        }
      }
    }
  }

  // Cross-platform 2-pass separable box blur (100% immune to iOS WKWebView ctx.filter issues!)
  function computeSeparableGlow() {
    const total = cols * rows;
    for (let i = 0; i < total; i++) {
      if (!cellHit[i]) {
        glowR[i] = 0;
        glowG[i] = 0;
        glowB[i] = 0;
        continue;
      }
      const r = cellR[i], g = cellG[i], b = cellB[i];
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const lum = maxC * 0.0039215686; // / 255
      const boost = lum * lum * 0.44;
      glowR[i] = r * boost;
      glowG[i] = g * boost;
      glowB[i] = b * boost;
    }

    for (let pass = 0; pass < 2; pass++) {
      // Horizontal blur (radius 2)
      for (let ry = 0; ry < rows; ry++) {
        const rOff = ry * cols;
        for (let cx = 0; cx < cols; cx++) {
          let sr = 0, sg = 0, sb = 0;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = clampInt(cx + dx, 0, cols - 1);
            const idx = rOff + nx;
            sr += glowR[idx];
            sg += glowG[idx];
            sb += glowB[idx];
          }
          const outIdx = rOff + cx;
          tmpGlowR[outIdx] = sr * 0.2;
          tmpGlowG[outIdx] = sg * 0.2;
          tmpGlowB[outIdx] = sb * 0.2;
        }
      }
      // Vertical blur (radius 2)
      for (let ry = 0; ry < rows; ry++) {
        const rOff = ry * cols;
        for (let cx = 0; cx < cols; cx++) {
          let sr = 0, sg = 0, sb = 0;
          for (let dy = -2; dy <= 2; dy++) {
            const ny = clampInt(ry + dy, 0, rows - 1);
            const idx = ny * cols + cx;
            sr += tmpGlowR[idx];
            sg += tmpGlowG[idx];
            sb += tmpGlowB[idx];
          }
          const outIdx = rOff + cx;
          glowR[outIdx] = sr * 0.2;
          glowG[outIdx] = sg * 0.2;
          glowB[outIdx] = sb * 0.2;
        }
      }
    }

    const data = glowImgData.data;
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      data[p] = clampInt(glowR[i] | 0, 0, 255);
      data[p + 1] = clampInt(glowG[i] | 0, 0, 255);
      data[p + 2] = clampInt(glowB[i] | 0, 0, 255);
      data[p + 3] = 255;
    }
    glowCtx.putImageData(glowImgData, 0, 0);
  }

  function drawGridAndGlow() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, viewW, viewH);

    computeSeparableGlow();

    const offsetX = (viewW - cols * cellW) * 0.5;
    const offsetY = (viewH - rows * cellH) * 0.5;
    const gridPxW = cols * cellW;
    const gridPxH = rows * cellH;

    // Smooth bilinearly upscaled atmospheric halo underneath crisp characters
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(glowCanvas, 0, 0, cols, rows, offsetX, offsetY, gridPxW, gridPxH);

    // Draw razor-sharp monospace "для*тебя:" characters on top
    ctx.font = fontSpec;
    ctx.textBaseline = 'top';

    let lastStyle = '';
    for (let ry = 0; ry < rows; ry++) {
      const rOff = ry * cols;
      const py = offsetY + ry * cellH;
      const rowShift = ry * 3;
      for (let cx = 0; cx < cols; cx++) {
        const idx = rOff + cx;
        if (!cellHit[idx]) continue;

        const r = clampInt((cellR[idx] + glowR[idx] * 0.40) | 0, 0, 255);
        const g = clampInt((cellG[idx] + glowG[idx] * 0.40) | 0, 0, 255);
        const b = clampInt((cellB[idx] + glowB[idx] * 0.40) | 0, 0, 255);

        const style = getRgbCss(r, g, b);
        if (style !== lastStyle) {
          ctx.fillStyle = style;
          lastStyle = style;
        }
        ctx.fillText(WORD_CHARS[(cx + rowShift) % WORD_LEN], offsetX + cx * cellW, py);
      }
    }
  }

  // --- Wind-Blown Letter Particle Dissolve (t = 10.6s .. 14.8s, matching reference video!) ---
  function captureParticlesFromGrid() {
    particleCount = 0;
    const offsetX = (viewW - cols * cellW) * 0.5;
    const offsetY = (viewH - rows * cellH) * 0.5;

    let minCol = cols;
    let maxCol = 0;
    for (let ry = 0; ry < rows; ry++) {
      const rOff = ry * cols;
      for (let cx = 0; cx < cols; cx++) {
        if (cellHit[rOff + cx]) {
          if (cx < minCol) minCol = cx;
          if (cx > maxCol) maxCol = cx;
        }
      }
    }
    const spanCols = Math.max(1, maxCol - minCol);

    for (let ry = 0; ry < rows; ry++) {
      const rOff = ry * cols;
      for (let cx = 0; cx < cols; cx++) {
        const idx = rOff + cx;
        if (!cellHit[idx]) continue;
        if (particleCount >= MAX_PARTICLES) break;

        const p = particleCount++;
        partX[p] = offsetX + cx * cellW;
        partY[p] = offsetY + ry * cellH;

        // Right-to-left wind peeling wave over ~0.65s
        const rightNorm = (cx - minCol) / spanCols;
        partDelay[p] = (1.0 - rightNorm) * 0.62 + Math.random() * 0.18;

        partVX[p] = 20 + Math.random() * 44;
        partVY[p] = (Math.random() - 0.52) * 28;
        partPhase[p] = Math.random() * TAU;
        partLife[p] = 1.0;

        partR[p] = clampInt((cellR[idx] + glowR[idx] * 0.35) | 0, 0, 255);
        partG[p] = clampInt((cellG[idx] + glowG[idx] * 0.35) | 0, 0, 255);
        partB[p] = clampInt((cellB[idx] + glowB[idx] * 0.35) | 0, 0, 255);
        partCharIdx[p] = (cx + ry * 3) % WORD_LEN;
      }
    }
  }

  function updateAndDrawDissolve(dissolveElapsed, dt, absTime) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.font = fontSpec;
    ctx.textBaseline = 'top';

    const windAccel = 135;
    let lastAlphaBucket = -1;

    for (let p = 0; p < particleCount; p++) {
      if (dissolveElapsed < partDelay[p]) {
        if (lastAlphaBucket !== 100) {
          ctx.globalAlpha = 1.0;
          lastAlphaBucket = 100;
        }
        ctx.fillStyle = getRgbCss(partR[p], partG[p], partB[p]);
        ctx.fillText(WORD_CHARS[partCharIdx[p]], partX[p], partY[p]);
        continue;
      }

      partLife[p] -= dt * 0.55;
      if (partLife[p] <= 0.015) continue;

      partVX[p] += windAccel * dt;
      partX[p] += partVX[p] * dt;
      partY[p] += (partVY[p] + Math.sin(absTime * 3.1 + partPhase[p]) * 24) * dt;

      if (partX[p] > viewW + 24 || partY[p] < -24 || partY[p] > viewH + 24) continue;

      const alpha = easeOutCubic(clamp(partLife[p], 0, 1));
      const bucket = (alpha * 25) | 0;
      if (bucket !== lastAlphaBucket) {
        ctx.globalAlpha = bucket / 25;
        lastAlphaBucket = bucket;
      }

      const spark = partLife[p] > 0.72 ? 1.16 : 1.0;
      const r = clampInt((partR[p] * spark) | 0, 0, 255);
      const g = clampInt((partG[p] * spark) | 0, 0, 255);
      const b = clampInt((partB[p] * spark) | 0, 0, 255);

      ctx.fillStyle = getRgbCss(r, g, b);
      ctx.fillText(WORD_CHARS[partCharIdx[p]], partX[p], partY[p]);
    }
    ctx.globalAlpha = 1.0;
  }

  // --- Main 60 FPS Animation Loop (15s seamless cycle) ---
  const CYCLE_DURATION = 15.0;
  const DISSOLVE_START = 10.6;

  let prevNow = performance.now();
  let elapsedTotal = 0;

  function frame(now) {
    const rawDt = (now - prevNow) * 0.001;
    prevNow = now;
    const dt = clamp(rawDt, 0.001, 0.05);

    if (!debugPaused) {
      elapsedTotal += dt;
    }

    if (!isDragging && Math.abs(userVelYaw) > 0.0001) {
      userYawOffset += userVelYaw;
      userVelYaw *= Math.pow(0.92, dt * 60);
    }

    const t = debugFixedTime !== null ? debugFixedTime : elapsedTotal % CYCLE_DURATION;

    if (t < DISSOLVE_START) {
      dissolveCaptured = false;
      const introFade = smoothstep(0.0, 0.55, t);
      renderRoseToGrid(t, introFade);
      drawGridAndGlow();
    } else {
      if (!dissolveCaptured) {
        renderRoseToGrid(DISSOLVE_START, 1.0);
        computeSeparableGlow();
        captureParticlesFromGrid();
        dissolveCaptured = true;
      }
      updateAndDrawDissolve(t - DISSOLVE_START, debugPaused ? 0 : dt, elapsedTotal);
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
