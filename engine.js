// 運動姿勢分析引擎：關節座標 → 找出每一次動作 → 算角度、腳步、動力鏈 → 優缺點 → 訓練菜單
// 座標：w 是以髖部為中心的 3D 公尺座標（x 往畫面右、y 往下、z 遠離鏡頭）；lm 是畫面像素
(function (root) {
  'use strict';
  const E = {};
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = a => Math.hypot(a[0], a[1], a[2]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const DEG = 180 / Math.PI, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const angle = (a, b, c) => { const u = sub(a, b), v = sub(c, b); return Math.acos(clamp(dot(u, v) / (len(u) * len(v) || 1), -1, 1)) * DEG; };
  const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
  const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;
  E.angle = angle; E.median = median;

  /* ---------- 整理：補小洞、修左右顛倒、平滑 ---------- */
  const PAIRS = [[11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
  E.prepare = function (raw, slow) {
    slow = slow || 1;
    const F = raw.map(f => ({ t: f.t / slow, lm: f.lm.map(p => [...p]), w: f.w.map(p => [...p]), v: [...f.v] })).sort((a, b) => a.t - b.t);
    // 模型偶爾會把左右手腳認反：跟前一格比，對調後明顯比較順就調回來
    for (let i = 1; i < F.length; i++) {
      const a = F[i - 1], b = F[i]; if (b.t - a.t > 0.15) continue;
      let same = 0, swap = 0; for (const [l, r] of PAIRS.filter(p => [11, 13, 15, 23, 25, 27].includes(p[0]))) { const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]); same += d(a.lm[l], b.lm[l]) + d(a.lm[r], b.lm[r]); swap += d(a.lm[l], b.lm[r]) + d(a.lm[r], b.lm[l]); }
      if (swap < same * 0.45) for (const [l, r] of PAIRS) for (const k of ['lm', 'w', 'v']) { const q = b[k][l]; b[k][l] = b[k][r]; b[k][r] = q; }
    }
    if (F.length < 8) return { F: [], fps: 0 };
    const dts = F.slice(1).map((f, i) => f.t - F[i].t).filter(d => d > 1e-4), dt = median(dts), fps = 1 / dt, sg = Math.max(0.018, 0.75 * dt), out = [];
    for (let t = F[0].t, lo = 0; t <= F[F.length - 1].t + 1e-6; t += dt) {
      while (lo < F.length && F[lo].t < t - 3.2 * sg) lo++;
      let W = 0, near = 9; const lm = Array.from({ length: 33 }, () => [0, 0]), w = Array.from({ length: 33 }, () => [0, 0, 0]), v = new Array(33).fill(0), ws = new Array(33).fill(0);
      for (let j = lo; j < F.length && F[j].t <= t + 3.2 * sg; j++) {
        const d = F[j].t - t, g = Math.exp(-d * d / (2 * sg * sg)); near = Math.min(near, Math.abs(d)); W += g;
        for (let k = 0; k < 33; k++) { const q = g * (0.05 + F[j].v[k]); ws[k] += q; v[k] += g * F[j].v[k]; for (let c = 0; c < 2; c++) lm[k][c] += q * F[j].lm[k][c]; for (let c = 0; c < 3; c++) w[k][c] += q * F[j].w[k][c]; }
      }
      if (near > Math.max(0.07, 1.6 * dt)) { out.push({ t, gap: true }); continue; }
      for (let k = 0; k < 33; k++) { v[k] /= W; for (let c = 0; c < 2; c++) lm[k][c] /= ws[k]; for (let c = 0; c < 3; c++) w[k][c] /= ws[k]; }
      out.push({ t, lm, w, v });
    }
    return { F: out, fps, dt };
  };

  /* ---------- 每一格的基本量 ---------- */
  E.series = function (P, hand) {
    const D = hand === 'L' ? 0 : 1, S = { t: [], ok: [] }, keys = ['knL', 'knR', 'knee', 'hipA', 'elbow', 'shA', 'tilt', 'yawH', 'yawS', 'wr', 'el'];
    keys.forEach(k => S[k] = []);
    const id = j => j + D, od = j => j + 1 - D; S.id = id; S.od = od; S.F = P.F; S.dt = P.dt; S.fps = P.fps; S.sgn = D ? 1 : -1; S.hand = hand;
    let pH = null, pS = null;
    for (const f of P.F) {
      S.t.push(f.t); S.ok.push(!f.gap); if (f.gap) { keys.forEach(k => S[k].push(k === 'wr' || k === 'el' ? null : NaN)); continue; }
      const w = f.w, sh = mid(w[11], w[12]), hp = mid(w[23], w[24]), up = sub(sh, hp);
      const a = angle(w[23], w[25], w[27]), b = angle(w[24], w[26], w[28]); S.knL.push(a); S.knR.push(b); S.knee.push((a + b) / 2);
      S.hipA.push((angle(w[11], w[23], w[25]) + angle(w[12], w[24], w[26])) / 2);
      S.elbow.push(angle(w[id(11)], w[id(13)], w[id(15)])); S.shA.push(angle(w[id(13)], w[id(11)], w[id(23)]));
      S.tilt.push(Math.acos(clamp(-up[1] / len(up), -1, 1)) * DEG);
      const yaw = (l, r, p) => { const y = Math.atan2(w[r][2] - w[l][2], w[r][0] - w[l][0]) * DEG; return p === null ? y : p + wrap(y - p); };
      pH = yaw(23, 24, pH); pS = yaw(11, 12, pS === null ? pH : pS); S.yawH.push(pH); S.yawS.push(pS);
      S.wr.push(sub(w[id(15)], hp)); S.el.push(sub(w[id(13)], hp));
    }
    const n = S.t.length, der = (a, fn) => a.map((_, i) => { const l = Math.max(0, i - 1), r = Math.min(n - 1, i + 1); if (!S.ok[l] || !S.ok[r] || l === r) return 0; return fn(a[l], a[r]) / (S.t[r] - S.t[l]); });
    const d1 = (p, q) => q - p, dl = (p, q) => len(sub(q, p));
    S.vKnee = der(S.knee, d1); S.vHipA = der(S.hipA, d1); S.vElbow = der(S.elbow, d1); S.vShA = der(S.shA, d1);
    S.vYawH = der(S.yawH, d1).map(Math.abs); S.vYawS = der(S.yawS, d1).map(Math.abs); S.vWr = der(S.wr, dl); S.vEl = der(S.el, dl);
    return S;
  };
  const idx = (S, t) => clamp(Math.round((t - S.t[0]) / S.dt), 0, S.t.length - 1);
  const range = (S, a, b) => { const o = []; for (let i = idx(S, a); i <= idx(S, b); i++) if (S.ok[i] && S.t[i] >= a - S.dt && S.t[i] <= b + S.dt) o.push(i); return o; };
  const argBy = (I, f) => { let b = -1, v = -Infinity; for (const i of I) { const q = f(i); if (q > v) { v = q; b = i; } } return b; };
  E.idx = idx;

  E.guessHand = function (P) {
    const s = ['R', 'L'].map(h => { const S = E.series(P, h), v = S.vWr.filter(Number.isFinite).sort((a, b) => b - a); return median(v.slice(0, Math.max(3, Math.round(v.length * 0.03)))); });
    return { hand: s[1] > s[0] * 1.08 ? 'L' : 'R', sure: Math.max(...s) / Math.min(...s) > 1.25 };
  };
  // 投籃兩手都會動：出手後手臂伸直、舉得比較高的是投籃手
  E.guessShootHand = function (P) {
    const s = ['R', 'L'].map(h => { const S = E.series(P, h); let q = 0; S.F.forEach((f, i) => { if (!S.ok[i]) return; const up = f.w[0][1] - f.w[S.id(15)][1]; if (up > 0.05) q += up * Math.max(0, S.elbow[i] - 120); }); return q; });
    return { hand: s[1] > s[0] * 1.05 ? 'L' : 'R', sure: Math.max(...s) > 1.3 * Math.min(...s) };
  };

  /* ---------- 找出每一次揮拍／投籃 ---------- */
  // 過頭擊球：手腕高過鼻子、上臂抬起、手肘大致伸直（正手收拍雖然也高，但手肘是彎的）
  const isOver = (S, i) => S.F[i].w[0][1] - S.F[i].w[S.id(15)][1] > 0.06 && S.shA[i] > 85 && S.elbow[i] > 125;
  // 揮拍前後肩膀淨轉了幾度（有正負）：右手正手為正、反手為負
  const swingTurn = (S, i) => { const I = range(S, S.t[i] - 0.17, S.t[i] + 0.35); return I.length > 3 ? (S.yawS[I[I.length - 1]] - S.yawS[I[0]]) * S.sgn : 0; };
  const sideOf = (S, i) => median(range(S, S.t[i] - 0.42, S.t[i] - 0.08).map(j => { const a = axes(S.F[j]); return dot(sub(S.F[j].w[S.id(15)], a.sh), a.r) * S.sgn / a.sw; }));   // 引拍時手在身體哪一側
  // 截擊動作小，不能靠「揮很快」或「轉很多」來找：改找手往身體前方送出去的瞬間
  const findVolleys = S => {
    const n = S.t.length, w = S.id(15), bad = i => { for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 4); j++) if (!S.ok[j] || S.vYawS[j] > 800 || S.vw && [0, 11, 12, 23, 24, w].some(k => S.F[j].lm[k][0] < 0 || S.F[j].lm[k][0] > S.vw)) return true; return false; };
    const q = S.t.map((_, i) => i < 1 || i > n - 2 || !S.ok[i - 1] || !S.ok[i] || !S.ok[i + 1] ? 0 : dot(sub(S.wr[i + 1], S.wr[i - 1]), axes(S.F[i]).fwd) / (S.t[i + 1] - S.t[i - 1]) * (0.35 + 0.65 * Math.min(1, S.F[i].v[w] / 0.5)));
    const P = []; for (let i = 1; i < n - 1; i++) if (q[i] >= q[i - 1] && q[i] > q[i + 1] && q[i] > 0.9 && !bad(i) && S.t[i] > S.t[0] + 0.3 && S.t[i] < S.t[n - 1] - 0.2) P.push(i);
    P.sort((a, b) => q[b] - q[a]); const keep = []; for (const i of P) if (keep.every(j => Math.abs(S.t[i] - S.t[j]) > 0.9)) keep.push(i);
    const top = keep.length ? Math.min(q[keep[0]], 1.25 * q[keep[1] ?? keep[0]]) : 0; return keep.filter(i => q[i] >= 0.5 * top).sort((a, b) => a - b);
  };
  E.findReps = function (S, sport, volley) {
    if (volley) return findVolleys(S);
    const n = S.t.length, C = [], all = [];
    if (sport === 'basketball') {
      for (let i = 1; i < n - 1; i++) {
        if (!S.ok[i] || S.vElbow[i] < 130 || S.vElbow[i] < S.vElbow[i - 1] || S.vElbow[i] < S.vElbow[i + 1]) continue;
        const R = range(S, S.t[i], S.t[i] + 0.3); if (!R.length) continue;
        const mx = Math.max(...R.map(j => S.elbow[j])), c = R.find(j => S.elbow[j] >= mx - 4), f = S.F[c];
        if (mx < 125 || f.w[S.id(15)][1] > f.w[0][1] - 0.03) continue;   // 手腕要高過鼻子
        C.push({ i: c, v: S.vElbow[i] });
      }
    } else {
      // 手腕被身體擋住時座標會亂跳，所以看不清楚的速度要打折
      const w = S.id(15), q = S.vWr.map((v, i) => { if (!S.ok[i] || !Number.isFinite(v)) return 0; const m = Math.max(...range(S, S.t[i] - 0.1, S.t[i] + 0.1).map(j => S.F[j].v[w])); return v * (0.35 + 0.65 * Math.min(1, m / 0.5)); });
      // 肩膀方向瞬間翻面＝模型把正面背面認反；人出鏡或漏抓時座標也會亂跳，這些都不能拿來定門檻
      const flip = i => range(S, S.t[i] - 0.2, S.t[i] + 0.2).some(j => S.vYawS[j] > 800), lost = i => { for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++) if (!S.ok[j] || S.vw && [0, 11, 12, 23, 24, w].some(k => S.F[j].lm[k][0] < 0 || S.F[j].lm[k][0] > S.vw)) return true; return false; };
      const tops = []; for (const i of q.map((_, i) => i).filter(i => q[i] > 2 && !flip(i) && !lost(i)).sort((a, b) => q[b] - q[a])) { if (tops.every(j => Math.abs(S.t[j] - S.t[i]) > 1.5)) tops.push(i); if (tops.length > 2) break; }
      const top = tops.length ? Math.min(q[tops[0]], 1.25 * q[tops[1] ?? tops[0]]) : Math.max(0, ...q), T = Math.max(2.5, 0.48 * top), L = [];
      for (let i = 1; i < n - 1; i++) if (q[i] >= q[i - 1] && q[i] > q[i + 1]) { all.push({ i, v: q[i] }); if (q[i] >= T) L.push({ i, v: q[i] }); }
      for (const c of L) if (!L.some(o => S.t[o.i] > S.t[c.i] && S.t[o.i] - S.t[c.i] < 1.5 && c.v < 0.65 * o.v) && !flip(c.i)) C.push(c);   // 大揮拍前 1.5 秒內的小動作是引拍或拋球
    }
    C.sort((a, b) => b.v - a.v); const R = [];
    for (const c of C) if (R.every(r => Math.abs(S.t[r.i] - S.t[c.i]) > 0.95)) R.push(c);
    // 正反手的手腕常在收拍時才最快：往前找這一揮的第一個加速高峰，那才接近擊球
    const turning = i => Math.abs(swingTurn(S, i)) > 12 && (S.yawS[Math.min(n - 1, i + 2)] - S.yawS[Math.max(0, i - 2)]) * S.sgn * Math.sign(swingTurn(S, i)) > 0;   // 這一刻肩膀正往前轉（不是還在引拍）
    if (sport !== 'basketball') for (const c of R) {
      if (range(S, S.t[c.i] - 0.12, S.t[c.i] + 0.08).some(j => isOver(S, j))) continue;
      const ld = argBy(range(S, S.t[c.i] - 1, S.t[c.i]), j => Math.abs(S.yawS[j] - S.yawS[c.i]));   // 引拍到底，之後才開始往前揮
      const main = swingTurn(S, c.i), P = all.filter(p => (Math.abs(main) < 25 || main * swingTurn(S, p.i) > 0) && p.i <= c.i && (p.i > ld || p === c) && S.t[c.i] - S.t[p.i] < 0.8 && p.v >= 0.5 * c.v && turning(p.i)); if (!P.length) continue; let k = P[0];
      for (const p of P) if (p.i > k.i && S.t[p.i] - S.t[k.i] < 0.145 && p.v > k.v) k = p;
      c.i = k.i;
    }
    if (sport === 'basketball') return R.sort((a, b) => a.i - b.i).map(c => c.i);
    // 走路、引拍不會有連續往前的轉身；同一揮被拆成兩次時，留轉得多的那次
    const keep = []; for (const c of R) { c.over = range(S, S.t[c.i] - 0.12, S.t[c.i] + 0.08).some(j => isOver(S, j)); c.dir = swingTurn(S, c.i); c.turn = c.over ? 90 : Math.abs(c.dir); if (!c.over && c.dir < 0 && c.dir > -25 && sideOf(S, c.i) > 0.3) c.turn = 0; }
    for (const c of R.filter(c => c.turn > 12 && S.t[c.i] < S.t[n - 1] - 0.2).sort((a, b) => b.turn - a.turn)) if (keep.every(k => Math.abs(S.t[k.i] - S.t[c.i]) > 0.9)) keep.push(c);
    // 緊接著就往反方向揮出去的，是引拍
    keep.sort((a, b) => a.i - b.i); return keep.filter((c, k) => { const q = keep[k + 1]; return !(q && !c.over && S.t[q.i] - S.t[c.i] < 1.4 && (q.over || c.dir * q.dir < 0)); }).map(c => c.i);
  };
  const axes = f => { const w = f.w, sh = mid(w[11], w[12]), hp = mid(w[23], w[24]), R = sub(w[12], w[11]), up = unit(sub(sh, hp)), r = unit(R); return { sh, hp, r, up, fwd: unit(cross(up, r)), sw: Math.max(0.15, len(R)) }; };

  E.ACTIONS = {
    'tennis:serve': '發球／高壓', 'tennis:fore': '正手', 'tennis:back': '反手', 'tennis:vfore': '正手截擊', 'tennis:vback': '反手截擊',
    'badminton:serve': '高遠球／殺球', 'badminton:fore': '正手抽球／挑球', 'badminton:back': '反手抽球／挑球',
    'basketball:jump': '跳投', 'basketball:free': '罰球／定點投籃'
  };

  // 網球落地球的五種球路。只看手和身體的軌跡，看不到拍面
  E.STYLES = {
    flat: { n: '平擊', tip: '拍子幾乎水平穿過球，往前送得長。重點是擊球點在前面、身體重量往前。', real: ['自己丟球，往同一個目標打直線', '搭檔餵腰部高度的球，往前送長一點', '移動到位後平擊深區', '對打中只挑腰部高度的球平擊'] },
    spin: { n: '上旋（Spin）', tip: '拍頭先掉到球下面，再由下往上刷，收拍要高。重點是膝蓋蹲低、手往上帶。', real: ['自己丟球，由下往上刷，看球有沒有往前滾', '搭檔餵球，過網要高、落點要深', '左右移動後打上旋，過網高度一樣', '對打，十球至少七球過網高過一個拍子'] },
    slice: { n: '切球', tip: '引拍舉高，由上往下、往前送，手腕固定。重點是側身停久一點，手往目標送。', real: ['自己丟球，由高往前下切，手腕不動', '搭檔餵球，切過網後彈得低', '往前移動中切球，切完站穩', '對打中上旋和切球輪流打'] },
    lob: { n: '吊球（高吊球）', tip: '把球打高、打深，越過對手頭頂。重點是蹲低、手從球下面往上往前送，收拍要高。', real: ['自己丟球，越過想像中的對手，落在底線前', '搭檔站網前舉高拍子，球要越過拍子', '往後或往旁邊跑動後，站穩再吊高', '搭檔上網，吊高球和穿越球輪流打，記錄落在底線前的次數'] },
    drop: { n: '放小球', tip: '引拍跟切球一樣，最後一刻放輕，收拍很短。重點是動作要像切球，讓對手猜不到。', real: ['站發球線，輕輕把球放過網', '搭檔餵球，讓球在發球區內彈兩下以上', '先做切球準備，再改放小球', '對打中站進場內才放小球，記錄成功率'] }
  };

  /* ---------- 單次動作的所有數值 ---------- */
  E.measure = function (S, i, sport, forced) {
    let c = i; const f0 = S.F[i], sg = S.sgn, r = {}, V = {};
    if (sport === 'basketball') {
      r.kind = forced || 'jump';
      const tc = S.t[c], I = range(S, tc - 1.1, tc - 0.08), dip = argBy(I, j => -S.knee[j]), set = argBy(range(S, tc - 0.55, tc), j => -S.elbow[j]);
      if (dip < 0 || set < 0) return null;
      const A = axes(S.F[set]), fs = S.F[set], fc = S.F[c], B = axes(fc);
      r.tPrep = S.t[argBy(range(S, S.t[dip] - 0.5, S.t[dip]), j => S.knee[j])] ?? S.t[dip]; r.tLoad = S.t[dip]; r.tSet = S.t[set]; r.tc = tc;
      if (!forced) { // 出手前後腳踝有沒有離地：看畫面上兩腳一起上升的幅度
        const ay = j => Math.max(S.F[j].lm[27][1], S.F[j].lm[28][1]), h = bodyPx(S.F[dip]), lift = Math.max(...range(S, tc - 0.15, tc + 0.15).map(j => ay(dip) - ay(j))); r.kind = lift / h > 0.045 ? 'jump' : 'free';
      }
      V.kneeLoad = S.knee[dip]; V.elbowSet = S.elbow[set];
      V.flare = Math.max(0, dot(sub(fs.w[S.id(13)], fs.w[S.id(11)]), A.r) * sg) / A.sw;
      V.elbowC = S.elbow[c]; V.kneeC = Math.max(...range(S, tc - 0.08, tc + 0.08).map(j => S.knee[j]));
      V.releaseH = (fc.w[0][1] - fc.w[S.id(15)][1]) / B.sw; V.tiltC = S.tilt[c];
      let h = 0; for (const j of range(S, tc, tc + 1.2)) { if (S.F[j].w[S.id(15)][1] < S.F[j].w[0][1] && S.elbow[j] > 135) h = S.t[j] - tc; else if (S.t[j] > tc + 0.05) break; } V.hold = h;
      if (S.t[S.t.length - 1] < tc + 0.35 && V.hold < 0.3) delete V.hold;
      V.stance = len(sub(S.F[dip].w[27], S.F[dip].w[28])) / axes(S.F[dip]).sw;
      const a1 = footX(S.F[dip]), land = range(S, tc + 0.3, tc + 0.6); if (land.length) V.drift = Math.abs(median(land.map(j => footX(S.F[j]))) - a1) / bodyPx(S.F[dip]);
      chain(S, r, V, [['腿蹬直', S.vKnee], ['髖打開', S.vHipA], ['抬手臂', S.vShA], ['手肘伸直', S.vElbow]], S.t[dip] - 0.02, tc + 0.08);
      const p = r.chain; if (p[0].ok && p[3].ok) V.rhythm = p[3].t - p[0].t;
    } else {
      // 過頭動作：擊球點取手腕最高的瞬間
      const near = range(S, S.t[i] - 0.14, S.t[i] + 0.1), hi = argBy(near, j => S.F[j].w[0][1] - S.F[j].w[S.id(15)][1]);
      const vol = !!forced && forced[0] === 'v', over = !vol && isOver(S, hi);
      const back0 = range(S, S.t[i] - 0.42, S.t[i] - 0.08);
      if (forced === 'volley') { const a = axes(f0); r.kind = dot(sub(f0.w[S.id(15)], a.sh), a.r) * sg / a.sw > 0.15 ? 'vfore' : 'vback'; } else if (forced) r.kind = forced; else if (over) r.kind = 'serve'; else { const m = median(back0.map(j => { const a = axes(S.F[j]); return dot(sub(S.F[j].w[S.id(15)], a.sh), a.r) * sg / a.sw; })); const sw = swingTurn(S, i); r.kind = Math.abs(sw) > 25 ? (sw < 0 ? 'back' : 'fore') : m < 0.12 ? 'back' : 'fore'; }
      const K = vol ? r.kind.slice(1) : r.kind; if (K === 'serve' && over) c = hi;
      const tc = S.t[c], fc = S.F[c], A = axes(fc), L = range(S, tc - 0.7, tc - 0.1); if (L.length < 3) return null;
      const reach = j => dot(sub(S.F[j].w[S.id(15)], axes(S.F[j]).sh), A.fwd) / A.sw, ld = vol ? argBy(range(S, tc - 0.5, tc - 0.06), j => -reach(j)) : argBy(L, j => Math.abs(S.yawS[j] - S.yawS[c])), fl = S.F[ld], AL = axes(fl);
      r.tc = tc; r.tLoad = S.t[ld]; r.tPrep = Math.max(S.t[0], S.t[ld] - 0.45);
      const kw = range(S, r.tLoad - 0.35, tc - 0.05); V.kneeLoad = Math.min(...kw.map(j => S.knee[j]));
      V.turn = Math.max(...range(S, tc - 0.03, tc + 0.1).map(j => Math.abs(S.yawS[ld] - S.yawS[j]))); V.sep = Math.max(...range(S, r.tLoad - 0.15, tc - 0.04).map(j => Math.abs(wrap(S.yawS[j] - S.yawH[j]))));
      V.elbowC = Math.max(...[c - 1, c, c + 1].filter(j => S.ok[j]).map(j => S.elbow[j])); V.tiltC = S.tilt[c];
      V.stance = len(sub(fl.w[27], fl.w[28])) / AL.sw;
      const bk = K === 'back' ? S.od : S.id, fr = K === 'back' ? S.id : S.od, ax = sub(fc.w[fr(27)], fc.w[bk(27)]); ax[1] = 0;
      if (len(ax) > 0.18) V.transfer = dot(sub(A.hp, fc.w[bk(27)]), ax) / dot(ax, ax);
      const after = range(S, tc + 0.05, tc + 0.55);
      if (after.length * S.dt > 0.25) { const s2 = after.map(j => dot(sub(S.F[j].w[S.id(15)], axes(S.F[j]).sh), A.r) * sg / A.sw); V.follow = K === 'back' ? Math.max(...s2) : Math.min(...s2); }
      const bal = range(S, tc + 0.3, tc + 0.5); if (bal.length) V.balance = median(bal.map(j => S.tilt[j]));
      if (K === 'serve') {
        const pre = range(S, tc - 1.1, tc - 0.15); V.offhand = Math.max(...pre.map(j => (S.F[j].w[S.od(11)][1] - S.F[j].w[S.od(15)][1]) / axes(S.F[j]).sw));
        V.abd = S.shA[c]; V.elbowUp = Math.max(...range(S, tc - 0.35, tc - 0.06).map(j => (S.F[j].w[S.id(11)][1] - S.F[j].w[S.id(13)][1]) / axes(S.F[j]).sw));
      } else {
        V.front = dot(sub(fc.w[S.id(15)], A.sh), A.fwd) / A.sw; V.height = (A.hp[1] - fc.w[S.id(15)][1]) / Math.max(0.2, A.hp[1] - A.sh[1]);
        const hd = range(S, tc - 0.1, tc + 0.1).map(j => sub(mid(S.F[j].w[7], S.F[j].w[8]), axes(S.F[j]).hp)); V.head = Math.max(...hd.map(p => len(sub(p, hd[0])))) / A.sw;
      }
      if (sport === 'tennis' && K !== 'serve') {
        // 手的高度：0 是髖部、1 是肩膀
        const H = j => { const a = axes(S.F[j]); return (a.hp[1] - S.F[j].w[S.id(15)][1]) / Math.max(0.2, a.hp[1] - a.sh[1]); }, W = j => sub(S.F[j].w[S.id(15)], axes(S.F[j]).hp);
        const near = range(S, tc - 0.075, tc + 0.055), pre = range(S, tc - 0.32, tc), prep = range(S, r.tLoad - 0.3, r.tLoad + 0.1), post = range(S, tc + 0.05, tc + 0.5);
        if (near.length > 2) { const p = sub(W(near[near.length - 1]), W(near[0])); if (len(p) > 0.04) V.path = Math.atan2(-p[1], Math.hypot(p[0], p[2])) * 180 / Math.PI; }
        if (pre.length > 2) V.rise = H(c) - Math.min(...pre.map(H));
        if (prep.length) V.prepH = Math.max(...prep.map(H));
        if (post.length * S.dt > 0.3) V.finH = Math.max(...post.map(H));
        const go = range(S, tc, tc + 0.35); if (go.length * S.dt > 0.28) V.finLen = go.slice(1).reduce((q, j, k) => q + len(sub(W(j), W(go[k]))), 0) / A.sw;
        const wa = range(S, tc - 0.1, tc + 0.1).map(j => { const w = S.F[j].w, h = mid(w[S.id(17)], w[S.id(19)]); return len(sub(h, w[S.id(15)])) > 0.02 ? angle(w[S.id(13)], w[S.id(15)], h) : NaN; }).filter(Number.isFinite);
        if (wa.length > 3) V.wrist = Math.max(...wa) - Math.min(...wa);
        r.style = !Number.isFinite(V.path) ? 'flat' : V.path < -8 ? (V.finLen < 2 ? 'drop' : 'slice') : V.path > 18 ? 'spin' : 'flat'; r.guess = true;
        if (vol) {
          delete r.style; delete r.guess; V.back = reach(ld); const far = Math.max(...range(S, tc, tc + 0.35).map(reach)), ps = range(S, tc, tc + 0.35); if (ps.length * S.dt > 0.28) V.push = Math.max(...ps.map(reach)) - reach(c);
          const gap = j => Math.abs(dot(sub(S.F[j].w[27], S.F[j].w[28]), A.fwd)) / A.sw, f1 = range(S, tc - 0.6, tc - 0.35), f2 = range(S, tc - 0.1, tc + 0.25); if (f1.length && f2.length > 2) V.stepF = Math.max(...f2.map(gap)) - median(f1.map(gap));
          if (S.t[S.t.length - 1] > tc + 1) { const ready = range(S, tc + 0.15, tc + 1.2).find(j => { const a = axes(S.F[j]); return Math.abs(dot(sub(S.F[j].w[S.id(15)], a.sh), a.r)) / a.sw < 0.75 && H(j) > 0.3 && H(j) < 1.15 && reach(j) < far - 0.08 && S.vWr[j] < 1.2 && len(sub(W(j), W(c))) / A.sw > 0.35; }); V.recover = ready === undefined ? 1.2 : S.t[ready] - tc; }
        }
      }
      const st = range(S, tc - 1.2, tc).map(j => S.F[j].w[27][1] - S.F[j].w[28][1]); if (st.length * S.dt > 0.9) V.steps = turns(st, 0.05);
      chain(S, r, V, [['腿蹬直', S.vKnee], ['髖部轉動', S.vYawH], ['肩膀轉動', S.vYawS], ['手肘前進', S.vEl], ['手腕甩出', S.vWr]], r.tLoad - 0.1, tc + 0.09);
    }
    if (S.vw) { const J = [0, S.id(15), S.id(13), 11, 12, 23, 24, 27, 28], I2 = []; for (let j = idx(S, r.tc - 0.3); j <= idx(S, r.tc + 0.2); j++) I2.push(j); r.cut = I2.filter(j => !S.ok[j] || J.some(k => S.F[j].lm[k][0] < 0 || S.F[j].lm[k][0] > S.vw || S.F[j].lm[k][1] < 0 || S.F[j].lm[k][1] > S.vh)).length > 0.2 * I2.length; }
    r.V = V; r.i = c;
    const K = [11, 12, S.id(13), S.id(15), 23, 24, 25, 26, 27, 28], I = range(S, r.tLoad - 0.1, r.tc + 0.2);
    const vis = k => I.reduce((s, j) => s + S.F[j].v[k], 0) / (I.length || 1); r.vis = { arm: Math.min(vis(S.id(13)), vis(S.id(15))), legs: Math.min(...[25, 26, 27, 28].map(vis)), all: K.reduce((s, k) => s + vis(k), 0) / K.length };
    const fw = axes(S.F[c]).fwd; r.view = Math.abs(fw[2]) > 0.75 ? (fw[2] < 0 ? '正面' : '背面') : Math.abs(fw[2]) < 0.45 ? '側面' : '斜面';
    return r;
  };
  function bodyPx(f) { const top = f.lm[0][1], bot = Math.max(f.lm[27][1], f.lm[28][1]); return Math.max(20, Math.hypot(0, bot - top)); }
  function footX(f) { return (f.lm[27][0] + f.lm[28][0]) / 2; }
  function turns(a, amp) { let n = 0, ext = a[0], dir = 0; for (const v of a) { if (dir >= 0 && v > ext) ext = v; else if (dir <= 0 && v < ext) ext = v; else if (Math.abs(v - ext) > amp) { if (dir) n++; dir = v > ext ? 1 : -1; ext = v; } if (!dir && Math.abs(v - a[0]) > amp) dir = v > a[0] ? 1 : -1; } return n; }
  // 動力鏈：各部位「最快的瞬間」應該由下往上、由大到小依序出現
  function chain(S, r, V, rows, a, b) {
    const I = range(S, a, b), floor = [60, 60, 60, 60];
    r.chain = rows.map(([name, v], k) => { let j = argBy(I, q => v[q]); const pk = j < 0 ? 0 : v[j];
      // 髖、肩、手肘在收拍時常會再快一次：前面已經有差不多快的高峰，就用前面那次
      if (/轉動|手肘前進/.test(name)) { const e = I.find(q => q > 0 && S.t[q] > r.tc - 0.3 && q < v.length - 1 && v[q] >= 0.8 * pk && v[q] >= v[q - 1] && v[q] >= v[q + 1]); if (e !== undefined) j = e; }
      const lin = name === '手肘前進' || name === '手腕甩出', ok = pk > (lin ? 1 : floor[k]); let t = j < 0 ? 0 : S.t[j]; if (j > 0 && j < S.t.length - 1) { const l = v[j - 1], m = v[j], h = v[j + 1], d = l - 2 * m + h; if (d < 0) t += clamp((l - h) / (2 * d), -0.5, 0.5) * S.dt; } return { name, t, ok, peak: pk, at: j < 0 ? 0 : v[j], v }; });
    const Q = r.chain.filter(q => q.ok), tol = Math.max(0.02, 0.6 * S.dt); let good = 0; r.late = null;
    for (let k = 1; k < Q.length; k++) { if (Q[k].t - Q[k - 1].t >= -(S.dt > 0.02 ? 1.3 * S.dt : tol)) good++; else if (!r.late) r.late = [Q[k].name, Q[k - 1].name]; }
    // 差距不到一格的先後分不出來；分得出來的不到兩組，就不下結論
    const clear = Q.slice(1).filter((q, k) => Math.abs(q.t - Q[k].t) > 0.6 * S.dt).length; r.blur = Q.length >= 3 && S.dt > 0.02 && clear < 2 && !r.late;
    if (Q.length >= 3 && !r.blur) V.order = good / (Q.length - 1) * 100;
  }

  // 動力鏈的白話說明：一句結論＋每個部位各一句
  const PART = {
    腿蹬直: ['腳踩地、膝蓋由彎變直，是力量的起點。', ''],
    髖部轉動: ['接住腿的力量，帶動上半身。', '腿還沒蹬完，髖就先轉了。先踩穩蹬地，再轉髖。'],
    肩膀轉動: ['接住髖的力量，把身體轉回正面。', '肩膀搶在髖前面，變成用上半身硬轉。引拍後先讓肚臍轉向球網，肩膀再跟上。'],
    手肘前進: ['接住肩膀的力量，把手臂往前帶。', '手肘搶在肩膀前面，變成只用手臂打。手先留在後面，等肩膀帶它出來。'],
    手腕甩出: ['最後一節，把全部力量送到拍子上。', '手腕太早甩，拍子還沒到球，力量就先用掉了。手腕放鬆，等手肘過來再甩。'],
    髖打開: ['身體往上挺直，接住腿的力量。', '身體先挺直，腿才蹬，腿的力量接不上。先蹬腿，身體再跟著起來。'],
    抬手臂: ['把球往上送。', '手臂太早抬，只剩手在投。先蹬腿，感覺力量上來再抬手。'],
    手肘伸直: ['最後一節，把球送出去。', '手肘太早伸直，力量還沒到手上。手臂抬到位再伸直。']
  };
  E.chainText = function (r, dt, bb) {
    const hit = bb ? '出手' : '擊球', tol = Math.max(0.02, 0.6 * dt), early = dt > 0.02 ? 1.3 * dt : tol, Q = r.chain.filter(q => q.ok);
    const rows = r.chain.map(q => {
      const p = PART[q.name], k = Q.indexOf(q), d = r.tc - q.t, b = k > 0 ? Q[k - 1] : null, o = { name: q.name, what: p[0] };
      if (k < 0) return { ...o, st: 'na', tag: '看不出來', when: '動作太小', say: '這個部位動得太少或沒拍清楚，這次不判斷。' };
      o.when = Math.abs(d) < tol ? `跟${hit}差不多同時` : `${hit}${d > 0 ? '前' : '後'} ${Math.abs(d).toFixed(2)} 秒`;
      if (!b) return { ...o, st: 'good', tag: '起點', say: '後面的部位要一個接一個跟上來。' };
      const g = q.t - b.t; if (g < -early) return { ...o, st: 'bad', tag: '太早', fix: p[1].replace(/^[^。]*。/, ''), say: `比「${b.name}」早 ${(-g).toFixed(2)} 秒。${p[1]}` };
      return g > tol ? { ...o, st: 'good', tag: '順序對', say: `在「${b.name}」之後 ${g.toFixed(2)} 秒。` } : { ...o, st: 'na', tag: '幾乎同時', say: `跟「${b.name}」差太近，分不出誰先。` };
    });
    if (r.cut) for (const q of rows) { q.st = 'na'; q.tag = '不判斷'; q.say = '人跑出畫面，這次不算。'; }
    const bad = rows.filter(q => q.st === 'bad'), same = rows.filter(q => q.tag === '幾乎同時').length, names = bad.map(q => `「${q.name}」`).join('和');
    const head = r.cut ? ['na', '這次人跑出畫面，不判斷順序', '下面的時間不準，請點其他次動作來看。'] : Q.length < 3 ? ['na', '這次看不出發力順序', '拍到的部位太少，換一次動作或重拍清楚一點。'] : bad.length ? ['bad', `${names}${dt > 0.02 ? '看起來' : ''}太早出去，力量在這裡斷掉`, '前一節的力量還沒傳到就先動，要靠手出力補，球速會掉，手也容易痠。']
      : r.blur || same >= Q.length - 2 ? ['na', '沒看到明顯搶快，但幾個部位幾乎同時，分不出先後', '不代表動作有問題，是影片不夠細。用慢動作拍就看得出來。'] : same ? ['ok', '大致由下往上，有些部位太接近', '沒有部位明顯搶快。標「幾乎同時」的地方，要用慢動作拍才分得出來。'] : ['good', '順序正確，力量有一節一節往上傳', '繼續保持，接下來可以練得更快、更有力。'];
    return { st: head[0], title: head[1], note: head[2], rows, coarse: dt > 0.02 ? `這支影片一格是 ${dt.toFixed(2)} 秒，差不到一格的先後看不出來，時間只當參考。` : '' };
  };

  /* ---------- 標準、原因、改法 ----------
     r：參考範圍 [下限, 上限]；m：超出多少算明顯偏離；w：重要度；g：面向
     這些是一般教學常用的範圍，不是醫學或比賽標準；想調整就改這裡 */
  const G = E.GROUPS = { style: '球路要點', chain: '動力鏈', foot: '腳步與下盤', arm: '手臂與擊球點', bal: '平衡與收尾' };
  const inf = Infinity, B = {
    order: { n: '發力順序', u: '%', g: 'chain', w: 1.5, why: '力量要從地面往上傳：腿、髖、肩、手。順序對，手不用出蠻力球也有力；順序亂，力量會斷掉，肩膀和手肘也容易受傷。', lo: ['有部位搶先動了，力量沒有一節一節往上傳。', '先用慢動作把順序做出來：腳先蹬，髖轉，肩膀跟上，手最後才出去。'] },
    sep: { n: '肩髖扭轉差', u: '°', g: 'chain', w: 1.1, why: '引拍時肩膀轉得比髖部多，身體像扭緊的橡皮筋，放開就有力。', lo: ['肩膀和髖部幾乎一起轉，身體沒有扭緊。', '引拍時肩膀多轉一點，下半身先穩住；啟動時髖部先轉回來。'], hi: ['上下半身扭得很多，腰的負擔比較大。', '髖部也跟著多轉一些，不要只靠腰硬扭。'] },
    turn: { n: '轉肩幅度', u: '°', g: 'chain', w: 1.2, why: '轉肩讓大肌群出力，只用手臂揮，速度上不去也容易痠。', lo: ['肩膀轉得不夠，比較像只用手在揮。', '引拍時讓非持拍側的肩膀指向來球，再把身體轉回來打。'], hi: ['身體轉過頭，容易來不及、也不好控制方向。', '引拍小一點，擊球時胸口大致朝向目標就好。'] },
    kneeLoad: { n: '膝蓋最彎角度', u: '°', g: 'foot', w: 1.2, why: '膝蓋彎下去才有東西可以蹬，這是整條動力鏈的起點。180° 是完全站直。', lo: ['蹲得太深，起身會慢，膝蓋負擔也大。', '蹲淺一點，以能馬上彈起來為準。'], hi: ['膝蓋太直，幾乎沒有用到腿的力量。', '準備時屁股往後坐一點、膝蓋彎下去，再蹬地出力。'] },
    stance: { n: '兩腳距離', u: ' 倍肩寬', g: 'foot', w: 0.9, why: '站得夠寬才穩，重心才有空間移動；太寬又會卡住轉不動。', lo: ['兩腳站太近，重心不穩。', '擊球前多跨半步，讓兩腳比肩膀寬一點。'], hi: ['兩腳張得太開，髖部不好轉，回位也慢。', '提早用小碎步靠近球，最後一步不要跨太大。'] },
    transfer: { n: '重心往前腳移', u: '%', g: 'foot', w: 1, why: '重心從後腳移到前腳，身體的重量才會加到球上。0% 是全在後腳，100% 是全在前腳。', lo: ['擊球時重心還留在後腳。', '後腳蹬地，讓肚臍跟著往前腳移，打完後腳跟自然離地。'], hi: ['身體衝過頭，重心已經超過前腳。', '前腳踩穩再擊球，鼻子不要超過前腳腳尖。'] },
    steps: { n: '擊球前調整步', u: ' 步', g: 'foot', w: 0.7, why: '到位前的小碎步，決定你能不能在舒服的位置擊球。', lo: ['擊球前腳幾乎沒有調整，等球來找你。', '對手擊球時輕輕墊一步，再用小碎步對準球。'] },
    path: { n: '揮拍路線', u: '°', g: 'style', w: 1.6, why: '擊球前後手是往上、往前還是往下，決定球的旋轉。這是手的路線，不是拍面角度。' },
    rise: { n: '由低往高的幅度', u: '% 上半身', g: 'style', w: 1.1, why: '手先掉到球下面，才有空間往上刷出旋轉。' },
    prepH: { n: '引拍高度', u: '%', g: 'style', w: 1.1, why: '引拍的高低決定接下來能往上刷還是往下切。0% 是髖部高度，100% 是肩膀高度。' },
    finH: { n: '收拍高度', u: '%', g: 'style', w: 1.1, why: '收拍高度反映揮拍方向有沒有走完。0% 是髖部高度，100% 是肩膀高度。' },
    finLen: { n: '收拍長度', u: ' 倍肩寬', g: 'style', w: 1.1, why: '擊球後手走了多遠，代表力量是繼續送出去還是收住。' },
    wrist: { n: '擊球時手腕變化', u: '°', g: 'style', w: 0.7, why: '手腕在擊球前後動了多少。骨架只看得到手掌大概的位置，所以只當參考。' },
    back: { n: '引拍大小', u: ' 倍肩寬', g: 'style', w: 1.6, why: '截擊沒有時間大引拍。看的是引拍時手有沒有拉到肩膀後面。' },
    push: { n: '擊球後往前送', u: ' 倍肩寬', g: 'style', w: 1.3, why: '截擊是「擋加一點點送」，碰到球後手只往前走一小段。' },
    stepF: { n: '往前跨步', u: ' 倍肩寬', g: 'foot', w: 1.1, why: '截擊的力量主要來自往前跨的那一步，不是手臂。' },
    recover: { n: '回到準備動作', u: ' 秒', g: 'bal', w: 0.9, why: '網前球很快，打完要馬上把手收回胸前，等下一球。' },
    drift: { n: '落地偏移', u: '% 身高', g: 'foot', w: 0.9, why: '起跳和落地差不多在同一點，代表力量是往上走，準度才穩。', hi: ['落地時離起跳點比較遠，身體在飄。', '想像站在一個小圈圈裡，跳起來、落回圈圈裡。'] },
    elbowC: { n: '擊球時手肘角度', u: '°', g: 'arm', w: 1, why: '手肘的位置決定擊球距離夠不夠、力量傳不傳得出去。180° 是完全伸直。', lo: ['手肘太彎，球離身體太近，手臂被卡住。', '早點移動，讓球和身體保持一個手臂的距離。'], hi: ['手肘打得太直，吸震少，手肘容易痠痛。', '手肘留一點彎度，不要鎖死。'] },
    front: { n: '擊球點在身體前方', u: ' 倍肩寬', g: 'arm', w: 1.1, why: '在身體前面擊球，才看得清楚，也用得到身體轉動的力量。', lo: ['擊球點太靠近身體，或已經跑到後面。', '早點引拍，在球到前腳前方時就打。'], hi: ['擊球點太前面，變成伸手去搆球。', '再靠近球半步，等球進來一點再打。'] },
    height: { n: '擊球高度', u: '%', g: 'arm', w: 0.7, why: '腰到胸口之間最好出力。0% 是髖部高度，100% 是肩膀高度。', lo: ['擊球點偏低。', '低球要用膝蓋蹲下去配合，不要彎腰去撈。'], hi: ['擊球點偏高，不好壓球。', '往前一步提早打，或退一步等球掉下來。'] },
    abd: { n: '上臂抬起角度', u: '°', g: 'arm', w: 0.9, why: '上臂抬到大約與肩同高或再高一點，擊球點夠高，肩膀也比較不會卡。', lo: ['上臂抬得不夠，擊球點偏低。', '把球控制在持拍肩的前上方，往最高點伸出去打。'], hi: ['上臂抬得太貼近耳朵，肩膀容易夾到。', '身體稍微往非持拍側傾，讓手臂不用硬舉。'] },
    elbowUp: { n: '架拍時手肘高度', u: ' 倍肩寬', g: 'arm', w: 0.9, why: '擊球前手肘先到肩膀的高度，前臂才有空間甩出去。', lo: ['手肘掉下來了，變成用推的。', '引拍後讓手肘大約和肩膀同高，像要丟球一樣。'] },
    offhand: { n: '非持拍手抬高', u: ' 倍肩寬', g: 'arm', w: 0.7, why: '另一隻手舉高，肩膀才會打開，也幫忙對準球。', lo: ['另一隻手沒有抬起來，肩膀沒打開。', '準備時另一隻手指向球，等到要揮拍才收下來。'] },
    tiltC: { n: '擊球時身體傾斜', u: '°', g: 'bal', w: 0.8, why: '身體適度傾斜可以幫忙出力，倒太多就會不穩、不準。', lo: ['身體很直，少了往前上方迎球的動作。', '蹬地時讓身體往前上方迎出去。'], hi: ['身體歪得比較多，是在搆球。', '腳步多跨一步到位，讓頭留在兩腳之間。'] },
    balance: { n: '收尾時身體傾斜', u: '°', g: 'bal', w: 0.8, why: '打完還站得穩，才能馬上回位接下一球。', hi: ['打完身體還在倒，回位會慢。', '打完先停一秒檢查：頭在兩腳中間，再回位。'] },
    follow: { n: '收拍完整度', u: ' 倍肩寬', g: 'bal', w: 0.8, why: '揮完整才不會急煞，球速穩定，手肘和肩膀也比較不會受傷。', lo: ['', ''], hi: ['', ''] },
    head: { n: '擊球時頭部晃動', u: ' 倍肩寬', g: 'bal', w: 0.7, why: '頭穩定，眼睛才看得準擊球點。', hi: ['擊球瞬間頭動得比較多。', '擊球後眼睛多停在擊球點半秒，再抬頭看球。'] },
    elbowSet: { n: '舉球時手肘角度', u: '°', g: 'arm', w: 1, why: '手肘大約彎成直角，手掌在球下面，力量才會往上送。', lo: ['手肘夾得太緊，球太靠近臉或肩膀。', '球往上、往前放一點，手肘大約彎成直角。'], hi: ['手肘彎得不夠，變成用手臂推球。', '舉球時讓手腕往後折、手肘彎到大約直角。'] },
    flare: { n: '手肘外開', u: ' 倍肩寬', g: 'arm', w: 1.1, why: '手肘在球的正下方，球才會走直線；往外開就容易左右偏。', hi: ['手肘往外開，球容易左右偏。', '舉球時手肘對準籃框，前臂垂直地面。'] },
    releaseH: { n: '出手高度', u: ' 倍肩寬', g: 'arm', w: 0.9, why: '出手點高，弧線比較好，也比較不會被蓋。數字是手腕高過鼻子多少。', lo: ['出手點偏低，球容易變平。', '手肘抬到眼睛高度再把手伸直，往上送出去。'] },
    kneeC: { n: '出手時腿伸直', u: '°', g: 'chain', w: 0.9, why: '腿蹬直才把力量完整送上去。', lo: ['出手時膝蓋還彎著，腿的力量沒有用完。', '把腿蹬到底再出手，腳尖最後離地。'] },
    rhythm: { n: '腿到手的時間差', u: ' 秒', g: 'chain', w: 1.2, why: '腿先蹬、手接著出，中間不能斷。遠一點投不到，常常是這裡斷掉。', lo: ['手比腿早出去，等於只用手投。', '先蹬腿，感覺力量到肩膀時手再伸直。'], hi: ['蹬完腿停了一下才出手，力量流失了。', '從蹲下到出手一口氣完成，球不要停在頭上。'] },
    hold: { n: '出手後手停留', u: ' 秒', g: 'bal', w: 0.8, why: '出手後手留在上面，代表力量有送完，方向也比較穩。', lo: ['出手後手很快就放下來。', '手腕往下壓、手指朝籃框，停到球碰到籃框再放下。'] }
  };
  const FORE_FOLLOW = { lo: ['', ''], hi: ['揮拍停在半路，沒有收到另一側。', '打完繼續揮，讓拍子自然收到另一側肩膀附近。'] }, BACK_FOLLOW = { lo: ['反手揮完沒有往外打開。', '打完讓手往目標方向延伸，胸口慢慢打開。'], hi: ['', ''] };
  const stroke = (o, back) => ({ order: { r: [90, inf], m: 45 }, sep: { r: [12, 45], m: 12 }, turn: { r: [40, 115], m: 25 }, kneeLoad: { r: [115, 152], m: 14 }, stance: { r: [1.2, 2.4], m: 0.5 }, transfer: { r: [0.45, 0.95], m: 0.2, k: 100 }, steps: { r: [2, inf], m: 1.5 }, elbowC: { r: back ? [125, 175] : [115, 168], m: 18 }, front: { r: [0.35, 1.8], m: 0.35 }, height: { r: [0.1, 0.95], m: 0.3, k: 100 }, tiltC: { r: [0, 24], m: 10 }, head: { r: [0, 0.55], m: 0.3 }, follow: back ? { r: [0.6, inf], m: 0.5, ...BACK_FOLLOW } : { r: [-inf, 0.2], m: 0.5, ...FORE_FOLLOW }, balance: { r: [0, 24], m: 10 }, ...o });
  // 各球路的標準：平擊往前送、上旋由低往高、切球由高往前下、高吊球往前上方送、放小球動作小
  const FIRM = { r: [0, 35], m: 20, hi: ['擊球時手腕動得比較多，拍面容易跑掉。', '握緊一點點、手腕固定，用肩膀帶整隻手往前送。'] };
  const ST = {
    flat: { path: { r: [-4, 20], m: 14, lo: ['手往下壓，球容易掛網。', '讓手水平往目標送，像把球推過去。'], hi: ['手往上刷比較多，打出來會偏上旋，不是平擊。', '引拍放在跟球差不多的高度，擊球時往前送、不要往上拉。'] },
      prepH: { r: [0.15, 1.15], m: 0.35, k: 100, lo: ['引拍掉太低，只能往上撈。', '引拍到底時，手大約在腰到胸口之間。'], hi: ['引拍太高，容易往下拍。', '引拍到底時，手大約在腰到胸口之間。'] },
      finH: { r: [0.6, inf], m: 0.35, k: 100, lo: ['收拍偏低，球沒有往前送完。', '擊球後手往目標伸出去，再自然收到肩膀附近。'] },
      finLen: { r: [2.2, inf], m: 1, lo: ['擊球後手很快停住，沒有往前送。', '想像連續打穿三顆球再收拍。'] }, front: { r: [0.45, 1.8], m: 0.35 }, transfer: { r: [0.5, 0.95], m: 0.2, k: 100 } },
    spin: { path: { r: [18, 60], m: 14, lo: ['手往上刷得不夠，旋轉會少，球容易出界。', '先讓手掉到球下面，再由下往上帶，像刷過球的背面。'], hi: ['幾乎只往上拉，球會短、沒有力量。', '往上刷的同時也要往前送，大約一半往前、一半往上。'] },
      rise: { r: [0.25, inf], m: 0.2, k: 100, lo: ['擊球前手沒有先掉到球下面。', '引拍後讓拍頭自然落下，擊球前手要低於球，再往上刷。'] },
      finH: { r: [0.9, inf], m: 0.3, k: 100, lo: ['收拍偏低，往上刷的動作沒走完。', '打完讓手肘抬到肩膀高度，拍子繞過另一側肩膀。'] },
      kneeLoad: { r: [110, 148], m: 14 }, turn: { r: [45, 120], m: 25 } },
    slice: { path: { r: [-50, -8], m: 14, lo: ['往下砍太多，球會飄或直接下網。', '往前送多一點、往下少一點，像把球往前削出去。'], hi: ['手沒有由高往低走，切不出下旋。', '引拍先舉到肩膀附近，再往前下方切過去。'] },
      prepH: { r: [0.7, inf], m: 0.3, k: 100, lo: ['引拍太低，沒有往下切的空間。', '引拍時手舉到接近肩膀高度，拍頭高過手腕。'] },
      finH: { r: [-inf, 1], m: 0.3, k: 100, hi: ['收拍收到肩膀上面，變成上旋的收法。', '切完手往目標方向送，停在腰到胸口之間。'] },
      finLen: { r: [1.4, inf], m: 0.8, lo: ['切完就停住，球會飄、沒有深度。', '擊球後手繼續往目標送一段再停。'] }, wrist: FIRM,
      turn: { r: [30, 110], m: 22 }, sep: { r: [5, 45], m: 10 }, elbowC: { r: [125, 176], m: 18 }, follow: undefined },
    lob: { path: { r: [25, 70], m: 14, lo: ['手往上送得不夠，球的弧度會太低，容易被對手攔下來。', '手先降到球下面，再往前上方送，想像球要越過對手舉高的拍子。'], hi: ['幾乎只往上抬，球會太短，對手可以直接殺球。', '往上的同時也要往前送，目標放在對方底線前。'] },
      rise: { r: [0.25, inf], m: 0.2, k: 100, lo: ['擊球前手沒有降到球下面，球打不高。', '引拍後膝蓋蹲低，讓手低於球再往上送。'] },
      finH: { r: [0.95, inf], m: 0.3, k: 100, lo: ['收拍偏低，往上送的動作沒走完。', '打完手繼續往前上方伸，收到肩膀以上。'] },
      finLen: { r: [2, inf], m: 0.8, lo: ['擊球後手很快停住，球會短。', '擊球後手繼續往高處送，送完再收拍。'] },
      kneeLoad: { r: [108, 148], m: 14 }, turn: { r: [35, 120], m: 25 }, transfer: { r: [0.3, 0.95], m: 0.2, k: 100 }, tiltC: { r: [0, 28], m: 10 } },
    drop: { path: { r: [-60, 5], m: 14, lo: ['往下砍太多，球容易下網。', '拍子輕輕從球下面滑過去，往前帶一點點。'], hi: ['手往上拉，球會浮起來讓對手有時間跑到。', '引拍跟切球一樣舉高，輕輕往前下方帶。'] },
      prepH: { r: [0.6, inf], m: 0.3, k: 100, lo: ['引拍太低，跟切球不像，對手看得出來。', '準備動作做得跟切球一模一樣，手舉到胸口以上。'] },
      finLen: { r: [0, 2], m: 0.8, hi: ['擊球後手送太長，球會太深。', '碰到球就放鬆收住，像用拍子把球接下來。'] }, wrist: FIRM,
      turn: { r: [20, 110], m: 22 }, kneeLoad: { r: [110, 155], m: 14 }, elbowC: { r: [110, 172], m: 18 }, order: undefined, sep: undefined, follow: undefined }
  };
  const over = o => ({ order: { r: [90, inf], m: 45 }, sep: { r: [12, 50], m: 12 }, turn: { r: [45, 130], m: 25 }, kneeLoad: { r: [105, 148], m: 15 }, stance: { r: [0.9, 2.2], m: 0.5 }, elbowC: { r: [150, 180], m: 20 }, abd: { r: [95, 155], m: 18 }, elbowUp: { r: [-0.15, inf], m: 0.35 }, offhand: { r: [0.5, inf], m: 0.6 }, tiltC: { r: [5, 42], m: 12 }, follow: { r: [-inf, 0.25], m: 0.5, ...FORE_FOLLOW }, balance: { r: [0, 45], m: 14 }, ...o });
  const shoot = o => ({ rhythm: { r: [-0.02, 0.28], m: 0.12 }, order: { r: [90, inf], m: 45 }, kneeC: { r: [160, inf], m: 14 }, kneeLoad: { r: [95, 138], m: 16 }, stance: { r: [0.7, 1.6], m: 0.4 }, elbowSet: { r: [60, 105], m: 18 }, flare: { r: [0, 0.4], m: 0.25 }, elbowC: { r: [155, inf], m: 18, lo: ['出手時手肘沒有伸直。', '把手往籃框的方向伸到底，像要把手伸進籃框裡。'], n: '出手時手肘角度' }, releaseH: { r: [0.55, inf], m: 0.4 }, tiltC: { r: [0, 14], m: 8, n: '出手時身體傾斜', hi: ['出手時身體往後仰或歪掉。', '核心收緊，肩膀留在髖部正上方。'] }, hold: { r: [0.3, inf], m: 0.2 }, drift: { r: [0, 0.2], m: 0.15, k: 100 }, ...o });
  const RULES = E.RULES = {
    'tennis:serve': over({}), 'tennis:fore': stroke({}), 'tennis:back': stroke({}, true),
    'badminton:serve': over({ turn: { r: [40, 130], m: 25 }, kneeLoad: { r: [115, 160], m: 14 }, steps: { r: [2, inf], m: 1.5 } }),
    'badminton:fore': stroke({ turn: { r: [20, 100], m: 18 }, sep: { r: [6, 45], m: 8 }, stance: { r: [1.2, 3.4], m: 0.6 }, transfer: undefined, height: { r: [-0.1, 1.2], m: 0.4, k: 100 }, tiltC: { r: [0, 32], m: 12 }, follow: undefined }),
    'badminton:back': stroke({ turn: { r: [20, 100], m: 18 }, sep: { r: [6, 45], m: 8 }, stance: { r: [1.2, 3.4], m: 0.6 }, transfer: undefined, height: { r: [-0.1, 1.2], m: 0.4, k: 100 }, tiltC: { r: [0, 32], m: 12 }, follow: undefined }, true),
    'basketball:jump': shoot({}), 'basketball:free': shoot({ kneeLoad: { r: [110, 152], m: 16 } })
  };
  for (const k in ST) { RULES['tennis:fore:' + k] = stroke(ST[k]); RULES['tennis:back:' + k] = stroke(ST[k], true); }
  const volley = back => ({
    back: { r: [-0.15, inf], m: 0.4, lo: ['引拍太大，手拉到身體後面了，容易來不及。', '只轉肩膀帶拍子，手一直留在眼睛看得到的地方。'] },
    push: { r: [0, 1], m: 0.6, hi: ['擊球後手送太長，變成在揮拍。', '碰到球就停，像用拍子去抓球。'] },
    path: { r: [-45, 10], m: 14, lo: ['往下砍太多，球容易下網。', '拍子往前頂，只帶一點點往下。'], hi: ['手往上撈，球會浮起來。', '拍頭不要掉下去，低球用膝蓋蹲下去打。'] },
    wrist: { r: [0, 30], m: 18, hi: FIRM.hi },
    front: { r: [0.45, 2.1], m: 0.35, lo: ['擊球點太靠近身體。', '往前跨一步去迎球，不要等球過來。'] },
    elbowC: { r: back ? [110, 172] : [100, 165], m: 18, lo: ['手肘太彎，被球擠到了。', '往旁邊讓半步，手往前伸出去碰球。'] },
    height: { r: [0.2, 1.3], m: 0.3, k: 100, why: '在腰以上擊球，比較好往前頂。0% 是髖部高度，100% 是肩膀高度。', hi: ['擊球點偏高。', '更早往前，或準備改打高壓球。'] },
    kneeLoad: { r: [105, 155], m: 14 }, stance: { r: [1.1, 2.8], m: 0.5 }, stepF: { r: [0.25, inf], m: 0.4, lo: ['站在原地用手碰球，沒有往前跨。', `看到球來，${back ? '持拍手那側的腳' : '非持拍手那側的腳'}往前跨出去，同時碰球。`] },
    steps: { r: [1, inf], m: 1, n: '墊步與調整步' }, recover: { r: [0, 0.8], m: 0.35, hi: ['打完手停在外面，回位太慢。', '碰完球馬上把拍子收回胸前，兩腳墊一步準備下一球。'] },
    turn: { r: [0, 60], m: 25, hi: ['身體轉得太多，像在打底線球。', '肩膀轉一點點就好，胸口大致面向球網。'], why: '截擊只要轉一點肩，轉太多會來不及。' },
    tiltC: { r: [0, 26], m: 10 }, head: { r: [0, 0.55], m: 0.3 }, balance: { r: [0, 24], m: 10 }
  });
  RULES['tennis:vfore'] = volley(); RULES['tennis:vback'] = volley(true);
  const LEGS = ['kneeLoad', 'stance', 'transfer', 'steps', 'stepF', 'drift', 'kneeC'], DEPTH = ['sep', 'front', 'turn', 'flare', 'transfer', 'stepF'], ARM = ['elbowC', 'elbowSet', 'elbowUp', 'abd', 'front', 'height', 'follow', 'hold', 'releaseH', 'flare', 'path', 'rise', 'prepH', 'finH', 'finLen', 'wrist', 'back', 'push', 'recover'];

  // 程度：量到的數值不變，變的是合格範圍寬窄（edge：每邊放寬幾個 m，負的是收緊）、先改哪一項（pr，0＝先不列入缺點）、菜單
  E.LEVELS = {
    base: { n: '基礎', ntrp: '2.5 以下', edge: 0.35, mix: 0.4, dose: 0.85, focus: 2, real: [0, 1, 1, 2], note: '先求擊球點、站距、平衡和收拍，一次只改兩件事，發力順序先不管。', pr: { order: 0, sep: 0, wrist: 0, rhythm: 0.7, path: 0.7, rise: 0.6, elbowC: 1.4, front: 1.5, height: 1.2, stance: 1.5, balance: 1.5, follow: 1.4, head: 1.2, steps: 1.3 },
      weeks: [['第 1 週：慢慢做對', '不求力量。用五成力，姿勢對才算一次。', 0.8], ['第 2 週：定點加球', '站在原地打，球要好打，用五到六成力。', 1], ['第 3 週：定點打穩', '一樣站定點，十球有七球動作對，再往下一週。', 1.1], ['第 4 週：加一點移動', '只移動一兩步，最後一天用同樣角度重拍影片比較。', 1]] },
    mid: { n: '中級', ntrp: '3.0～4.0', edge: 0, mix: 0.3, dose: 1, focus: 3, real: [0, 1, 2, 3], note: '重點放在轉體、下盤和每一球的穩定度。', pr: {} },
    adv: { n: '進階', ntrp: '4.5 以上', edge: -0.15, mix: 0.2, dose: 1.15, focus: 3, real: [1, 2, 3, 3], note: '標準比較嚴，也看重發力順序和每一球像不像。', pr: { order: 1.6, sep: 1.3, path: 1.3, mix: 1.3 },
      weeks: [['第 1 週：校正動作', '用七成力，把要改的地方做到每一球都一樣。', 1], ['第 2 週：移動中做對', '跑動後動作不能變形，用七到八成力。', 1.1], ['第 3 週：加速度和多拍', '一組連續六到八拍，最後一拍動作還要對。', 1.2], ['第 4 週：實戰壓力', '計分練習，最後一天用同樣角度重拍影片比較。', 1]] }
  };
  E.judge = function (all, action, fps, level) {
    const LV = E.LEVELS[level] || E.LEVELS.mid, pw = id => LV.pr[id] ?? 1;
    const whole = all.filter(q => !q.cut), reps = whole.length ? whole : all;
    const R = RULES[action], items = [];
    for (const id in R) {
      const d = R[id]; if (!d) continue; const b = { ...B[id], ...d }, k = d.k || 1; if (LV.edge && !['steps', 'order', 'push'].includes(id)) b.r = [b.r[0] === 0 ? 0 : b.r[0] - LV.edge * b.m, b.r[1] + LV.edge * b.m];
      const ok = reps.filter(q => Number.isFinite(q.V[id]) && (LEGS.includes(id) ? q.vis.legs : ARM.includes(id) ? q.vis.arm : q.vis.all) > 0.5), vals = ok.map(q => q.V[id]);
      const it = { id, name: b.n, unit: b.u, group: b.g, weight: b.w, why: b.why, range: b.r, k, n: vals.length, vals };
      if (!vals.length) { it.status = 'na'; it.reason = id === 'order' && reps.some(q => q.blur) ? '影片格數太少，分不出先後，請用 60 格以上或慢動作拍' : reps.some(q => Number.isFinite(q.V[id])) ? '身體這個部位被擋住或拍不清楚' : '影片太短或動作沒拍完整'; items.push(it); continue; }
      const v = it.value = median(vals), under = b.r[0] - v, above = v - b.r[1], off = Math.max(under, above, 0) / b.m;
      const out = vals.map(x => x < b.r[0] - 0.1 * b.m ? 'lo' : x > b.r[1] + 0.1 * b.m ? 'hi' : null); it.out = out.filter(Boolean).length;
      it.score = Math.round(100 * clamp(1 - 0.5 * off, 0.1, 1)); it.status = off <= 0 ? 'good' : off < 0.35 ? 'ok' : 'bad'; it.dir = under > 0 ? 'lo' : above > 0 ? 'hi' : null;
      // 中間值雖然合格，但三次有一次以上跑掉：列為「不穩定」
      if (it.status === 'good' && vals.length >= 3 && it.out / vals.length >= LV.mix) { it.status = 'mix'; it.dir = out.filter(x => x === 'lo').length * 2 >= it.out ? 'lo' : 'hi'; it.score = Math.round(100 - 30 * it.out / vals.length); }
      const msg = it.dir && b[it.dir]; if (msg) { it.see = msg[0]; it.fix = msg[1]; }
      // 可信度：靠深度推算的、時間很短的，都要打折
      if (id === 'order' && reps.filter(q => q.blur).length >= vals.length) { it.status = 'na'; it.reason = '影片格數太少，大多數球分不出先後，請用 60 格以上或慢動作拍'; items.push(it); continue; }
      it.conf = 'mid'; if (DEPTH.includes(id)) it.conf = 'low'; else if (['kneeLoad', 'elbowC', 'tiltC', 'stance', 'kneeC', 'hold', 'releaseH', 'elbowSet'].includes(id)) it.conf = 'high';
      if (id === 'wrist' || ((id === 'order' || id === 'rhythm') && fps < 50)) it.conf = 'low';
      if (id === 'order') { const l = ok.map(q => q.late).filter(Boolean)[0]; if (l && it.status !== 'good' && it.status !== 'na') it.see = `「${l[0]}」比「${l[1]}」還早到最快，力量沒有一節一節往上傳。`; }
      items.push(it);
    }
    const groups = {}; for (const g in G) { const q = items.filter(i => i.group === g && i.status !== 'na'); if (q.length) { const cw = i => i.weight * (pw(i.id) ? 1 : 0.001) * (i.conf === 'low' ? 0.5 : 1), W = q.reduce((s, i) => s + cw(i), 0); groups[g] = Math.round(q.reduce((s, i) => s + i.score * cw(i), 0) / W); } }
    const pri = i => (100 - i.score) * i.weight * pw(i.id) * (i.status === 'mix' ? pw('mix') : 1) * (i.conf === 'low' ? 0.2 : i.conf === 'mid' ? 0.85 : 1);
    const [sp, kd, sty] = action.split(':'), sl = sty && E.STYLES[sty];
    return { action, style: sty, tip: sl ? sl.tip : kd[0] === 'v' ? '截擊是擋加一點點送，不是揮拍。重點是引拍小、擊球點在前面、手腕固定、往前跨一步。' : '', name: E.ACTIONS[sp + ':' + kd] + (sl ? '・' + sl.n : ''), reps: all, used: reps.length, items, groups, level: LV === E.LEVELS.mid ? 'mid' : level, weak: items.filter(i => pw(i.id) > 0 && ['bad', 'ok', 'mix'].includes(i.status) && i.fix).sort((a, b) => pri(b) - pri(a)), strong: items.filter(i => i.status === 'good' && pw(i.id) > 0).sort((a, b) => b.weight * (b.conf === 'low' ? 0.5 : 1) - a.weight * (a.conf === 'low' ? 0.5 : 1)) };
  };
  const num = (it, v) => { const q = v * it.k; return Math.abs(q) === inf ? '' : (it.unit === '°' || it.unit.startsWith('%') || it.unit.includes('身高') || it.unit === ' 步') ? String(Math.round(q)) : q.toFixed(it.unit === ' 秒' ? 2 : 1); };
  const way = v => { const d = Math.round(v); return Math.abs(d) < 3 ? '水平' : `往${d > 0 ? '上' : '下'} ${Math.abs(d)}°`; };
  E.fmt = it => it.status === 'na' ? '看不出來' : it.id === 'path' ? way(it.value) : it.id === 'back' ? (it.value > -0.1 ? '手留在身體前面' : `手拉到身後 ${Math.abs(it.value).toFixed(1)} 倍肩寬`) : it.id === 'follow' ? (it.dir && it.status !== 'mix' ? '沒有收完' : '有收完') : num(it, it.value) + it.unit;
  E.fmtRange = it => it.id === 'back' ? '手不要拉到身體後面' : it.id === 'path' ? `${way(it.range[0])}～${way(it.range[1])}` : it.id === 'follow' ? '揮到底、收到另一側' : it.range[0] === -inf ? `${num(it, it.range[1])}${it.unit} 以下` : it.range[1] === inf ? `${num(it, it.range[0])}${it.unit} 以上` : it.range[0] === 0 ? `${num(it, it.range[1])}${it.unit} 以內` : `${num(it, it.range[0])}～${num(it, it.range[1])}${it.unit}`;

  E.analyze = function (raw, opt) {
    const P = E.prepare(raw, opt.slow); if (P.F.length < 10) return { error: '抓到的人體畫面太少，請換清楚一點、人大一點的影片。' };
    const bb = opt.sport === 'basketball', g = opt.hand && opt.hand !== 'auto' ? { hand: opt.hand, sure: true } : bb ? E.guessShootHand(P) : E.guessHand(P);
    const gear = raw.filter(q => q.gear), nR = gear.filter(q => q.gear === 'R').length;
    if (!(opt.hand && opt.hand !== 'auto') && !bb && gear.length >= 4 && Math.abs(nR / gear.length - 0.5) > 0.15) { g.hand = nR > gear.length / 2 ? 'R' : 'L'; g.sure = Math.abs(nR / gear.length - 0.5) > 0.25; }
    const S = E.series(P, g.hand), del = opt.del || [];
    S.vw = opt.vw; S.vh = opt.vh;
    let found = E.findReps(S, opt.sport, /^v/.test(opt.kind || '')).filter(i => !del.some(t => Math.abs(t - S.t[i]) < 0.4));
    for (const t of opt.add || []) { const i = argBy(range(S, t - 0.12, t + 0.12), j => bb ? S.elbow[j] : S.vWr[j]); if (i >= 0) found = found.filter(j => Math.abs(S.t[j] - S.t[i]) > 0.4).concat(i); }
    const reps = found.sort((a, b) => a - b).map(i => E.measure(S, i, opt.sport, opt.kind && opt.kind !== 'auto' ? opt.kind : null)).filter(Boolean);
    if (!reps.length) return { error: bb ? '沒有找到投籃動作。請確認點到的是投籃的人，而且從蹲下到出手都有拍到。' : '沒有找到揮拍動作。請確認點到的是揮拍的人，而且引拍到收拍都有拍到。', S };
    for (const q of reps) if (q.style) { const u = (opt.styles || []).find(x => Math.abs(x.t - q.tc) < 0.3), s = u ? u.s : opt.style && opt.style !== 'auto' ? opt.style : null; if (s && E.STYLES[s]) { q.style = s; q.guess = false; } }
    const by = {}; reps.forEach((r, n) => { r.no = n + 1; if (r.cut && reps.some(q => !q.cut)) return; (by[opt.sport + ':' + r.kind + (r.style ? ':' + r.style : '')] ||= []).push(r); });
    const results = Object.keys(by).map(a => E.judge(by[a], a, P.fps, opt.level)).sort((a, b) => b.reps.length - a.reps.length);
    return { S, cut: reps.filter(q => q.cut).length, fps: P.fps, hand: g.hand, handSure: g.sure, reps, results };
  };

  /* ---------- 訓練菜單 ---------- */
  const T = (n, how, dose, per) => ({ n, how, dose, per });
  const DR = E.DRILLS = {
    racket: {
      path: [T('影子揮拍畫路線', '不用球，慢慢揮，照這個球路該走的方向畫線：上旋由低往高、平擊往前、高吊球往前上方、切球和放小球由高往前下。', [12, 3], '次'), T('定點餵球看路線', '搭檔在旁邊看手的方向對不對，對了才算一球。', [12, 3], '球')],
      rise: [T('掉拍再刷', '引拍後停一下，讓拍頭落到膝蓋高度，再往上刷。', [12, 3], '次'), T('坐低刷球', '膝蓋蹲低，自己丟低球，由下往上刷過網。', [10, 3], '球')],
      prepH: [T('引拍高度停格', '引拍到底停兩秒，檢查手的高度對不對，再揮出去。', [10, 3], '次'), T('喊停檢查', '搭檔隨時喊停，看引拍的手是不是每次一樣高。', [10, 2], '次')],
      finH: [T('收拍定格', '打完停三秒，檢查收拍高度：上旋和高吊球在肩膀上、切球在腰到胸口。', [10, 3], '次'), T('對鏡收拍', '照鏡子慢動作揮，收拍位置每次都一樣。', [10, 2], '次')],
      finLen: [T('送球長短練習', '同一個位置，先送長、再收短，感覺手走的距離差在哪。', [10, 3], '球'), T('標記收拍點', '請搭檔伸手標出手該停的位置，每次揮到那裡就停。', [10, 3], '次')],
      wrist: [T('固定手腕切球', '站發球線，手腕不動，只用肩膀輕輕切過網。', [12, 3], '球'), T('毛巾捲握力', '握住毛巾捲五秒再放鬆，練手腕穩定。', [10, 2], '次')],
      order: [T('慢動作分解揮拍', '分四拍喊出來：蹬、髖、肩、手。每一拍停一下，確認前一節先動。', [10, 3], '次'), T('丟藥球轉身', '側站，從腳蹬地開始，轉髖把球往前拋。孩子用一般籃球或空手做。', [8, 3], '次／邊')],
      sep: [T('椅子轉肩', '坐在椅子前緣固定髖部，雙手抱胸，只轉肩膀，慢慢轉到底再回來。', [10, 2], '次／邊'), T('髖先動練習', '引拍停住，先只把髖部轉回來，再讓手跟上。', [10, 3], '次')],
      turn: [T('抱胸轉身', '雙手抱胸做引拍轉肩，另一側肩膀轉到下巴前，再轉回來。', [12, 2], '次'), T('定點引拍停格', '引拍到底停兩秒，檢查肩膀有沒有側對來球，再揮出去。', [10, 3], '次')],
      kneeLoad: [T('蹲一下再揮', '每次揮拍前先坐低、膝蓋彎下去，停一秒再蹬起來揮。', [10, 3], '次'), T('分腿蹲跳', '前後腳站，輕輕蹲下往上彈，落地要安靜。', [8, 3], '次／邊')],
      stance: [T('地上貼線站位', '地上貼兩條線，比肩膀寬約半個腳掌，每次擊球前兩腳踩到線外側。', [10, 3], '次'), T('左右滑步定位', '滑步兩下後停住成準備姿勢，檢查兩腳寬度。', [8, 3], '趟')],
      transfer: [T('後腳推前腳', '揮拍結束時只靠前腳站兩秒，後腳只用腳尖輕點地。', [10, 3], '次'), T('上步揮拍', '後腳站好，前腳往前踏下去的同時揮拍。', [10, 3], '次')],
      steps: [T('墊步加碎步', '搭檔指方向，先墊一步，再用小碎步移動三公尺停住。', [8, 4], '趟'), T('繩梯或畫格子', '兩腳快速進出格子，腳步要輕，眼睛看前面。', [30, 4], '秒')],
      elbowC: [T('手臂距離測試', '把拍子放在理想擊球點停住，看手肘是不是舒服地微彎，記住那個距離。', [10, 2], '次'), T('餵球找距離', '搭檔輕輕丟球，自己用腳步調整，讓每一球都離身體一樣遠。', [12, 3], '球')],
      front: [T('定點標靶揮拍', '在前腳前方放一個標記，每次都在標記上方擊球。', [12, 3], '次'), T('提早引拍', '對手球一過網就喊「引」，喊完拍子已經在後面。', [10, 3], '球')],
      height: [T('高低球蹲位', '搭檔丟高低不同的球，用膝蓋上下調整，讓擊球點都在腰附近。', [12, 3], '球'), T('弓步接低球', '跨弓步，背打直，用腿降低身體去接低球。', [8, 3], '次／邊')],
      abd: [T('高點觸摸', '在最高擊球點掛一個目標，用拍面去碰，手臂往前上方伸。', [10, 3], '次'), T('靠牆手臂滑行', '背貼牆，手臂沿牆往上滑再下來，肩膀不要聳。', [10, 2], '次')],
      elbowUp: [T('丟球練習', '像投手一樣丟網球或毛巾，注意丟之前手肘在肩膀高度。', [12, 3], '次'), T('架拍停格', '停在架拍姿勢三秒，照鏡子檢查手肘高度。', [8, 3], '次')],
      offhand: [T('指球練習', '另一隻手指著球，等球掉下來時用那隻手接住。', [10, 3], '球'), T('雙手張開揮拍', '準備時兩手張開像拉弓，再揮出去。', [10, 2], '次')],
      tiltC: [T('頭頂不動揮拍', '想像頭頂有繩子拉著，跨步到位再揮，身體不要彎腰去搆。', [10, 3], '次'), T('側棒式', '身體成一直線，撐住不塌腰。', [20, 3], '秒／邊')],
      balance: [T('揮完定格', '揮完停三秒，站不穩就重來。', [10, 3], '次'), T('單腳站平衡', '單腳站，另一腳輕輕前後擺。', [30, 2], '秒／邊')],
      follow: [T('毛巾揮拍', '握毛巾一端揮，讓毛巾最後自然打到另一側的背。', [12, 3], '次'), T('放鬆完整揮拍', '用六成力揮到底，收拍位置每次都一樣。', [12, 3], '次')],
      head: [T('盯點揮拍', '擊球後眼睛看著擊球點，心裡數「一」再抬頭。', [12, 3], '次'), T('對牆連續擊球', '離牆三公尺，輕輕打，專心看球碰到拍面。', [20, 3], '下')]
    },
    ball: {
      rhythm: [T('蹲下起身一口氣', '不用球，從蹲下到手伸直一次完成，中間不能停。', [12, 3], '次'), T('近框一拍投籃', '離籃框兩公尺，喊「一」就投，球不在頭上停留。', [10, 4], '球')],
      order: [T('坐椅起身投', '坐在椅子前緣，站起來的力量直接接到出手。', [8, 3], '球'), T('三拍分解', '喊出「蹬、送、壓」：先蹬腿，再送手臂，最後壓手腕。', [10, 3], '次')],
      kneeC: [T('踮腳出手', '出手時踮到腳尖停兩秒，確認腿是直的。', [10, 3], '球'), T('徒手深蹲起', '蹲下後快速站直到踮腳尖。', [10, 3], '次')],
      kneeLoad: [T('椅子高度蹲', '蹲到快碰到椅子就起來出手，固定每次蹲的深度。', [10, 3], '次'), T('蹲跳輕落地', '蹲下往上跳，落地時膝蓋對準腳尖、聲音要小。', [6, 3], '次')],
      stance: [T('腳印站位', '用膠帶貼出兩腳位置，約與肩同寬，每次投籃前踩上去。', [10, 3], '球'), T('接球踩位', '接球時兩腳快速踩好位置再投。', [8, 3], '球')],
      elbowSet: [T('單手近框投籃', '只用投籃手，離籃框一公尺，手肘彎成直角再往上送。', [10, 4], '球'), T('托球停格', '托球在準備位置停三秒，檢查手肘角度和手掌位置。', [8, 3], '次')],
      flare: [T('貼牆投籃手勢', '投籃手那側靠牆站，做出手動作，手肘不能撞到牆。', [12, 3], '次'), T('線上單手投', '站在地上的線後面，讓球順著線往上走直線。', [10, 4], '球')],
      elbowC: [T('躺著投球', '躺在地上把球直直往上投，手完全伸直，球要落回手上。', [15, 3], '次'), T('伸進籃框', '近距離投籃，最後姿勢像把手伸進籃框裡。', [10, 3], '球')],
      releaseH: [T('越過障礙投', '搭檔舉手站在前面，球要從手上方越過。', [10, 3], '球'), T('高弧線投籃', '近距離投，弧線要明顯高過籃板上緣。', [10, 3], '球')],
      tiltC: [T('原地直上直下跳', '跳起來在最高點身體維持一直線，落回原地。', [8, 3], '次'), T('棒式', '身體成一直線，屁股不要翹也不要塌。', [25, 3], '秒')],
      hold: [T('收尾停格', '出手後手停在上面，直到球碰到籃框才放下。', [10, 4], '球'), T('壓腕練習', '手肘伸直，只用手腕把球往上撥再接住。', [15, 3], '次')],
      drift: [T('圈內投籃', '地上畫圈，從圈內起跳、落回圈內。', [8, 4], '球'), T('單腳落地穩定', '輕跳後單腳落地停兩秒。', [6, 3], '次／邊')]
    }
  };
  // 截擊的練習跟底線球不同：底線球教你往後引拍，截擊剛好相反
  DR.volley = { ...DR.racket,
    back: [T('背靠牆截擊', '背離牆一個手掌寬，做截擊動作，拍子和手都不能碰到牆。', [12, 3], '次'), T('用手接球', '不拿拍，搭檔丟球，在身體前面用手掌接住，感覺不用引拍。', [12, 2], '球')],
    push: [T('碰球就停', '搭檔輕輕餵球，碰到球馬上停住兩秒，看拍子停在哪。', [12, 3], '球'), T('接球截擊', '把力量放到最輕，讓球碰拍後落在自己腳前不遠。', [10, 3], '球')],
    stepF: [T('跨步碰球', '準備姿勢，喊「跨」就往前跨一步同時出拍，左右輪流。', [10, 3], '次／邊'), T('跨過線截擊', '地上貼線，每一球都要跨過線才碰球。', [10, 3], '球')],
    recover: [T('連續兩球', '搭檔連丟兩球，第一球打完馬上收回胸前再打第二球。', [8, 3], '組球'), T('近距離對截', '兩人站發球線附近，輕輕互相截擊不落地。', [20, 3], '下')],
    front: [T('伸手可見', '每次擊球停住，確認眼睛不轉頭就看得到拍子。', [12, 3], '次'), T('往前迎球', '搭檔餵慢球，往前走去碰，不等球過來。', [12, 3], '球')],
    turn: [T('胸口朝網', '雙手拿拍在胸前，只轉肩一點點就回來，肚臍一直朝前。', [12, 2], '次'), T('小轉肩截擊', '搭檔餵球，只轉肩、不拉手，碰球就停。', [10, 3], '球')],
    path: [T('往前頂球', '影子動作，拍面往目標推一小段，拍頭不要掉。', [12, 3], '次'), T('過網低平球', '搭檔餵球，截擊後球要低平過網，不能浮起來。', [12, 3], '球')],
    wrist: [T('握住再碰', '碰球的瞬間握緊一下，手腕不動，碰完放鬆。', [12, 3], '球'), T('毛巾捲握力', '握住毛巾捲五秒再放鬆，練手腕穩定。', [10, 2], '次')],
    elbowC: [T('手臂距離測試', '把拍子放在理想擊球點停住，手肘微彎，記住那個距離。', [10, 2], '次'), T('追身球讓位', '搭檔往身體丟球，往旁邊讓半步再截擊。', [10, 3], '球')],
    height: [T('低球蹲截擊', '搭檔丟低球，用膝蓋蹲下去打，拍頭不掉。', [10, 3], '球'), T('早一步上前', '搭檔丟會下墜的球，往前在還高的時候打。', [10, 3], '球')],
    kneeLoad: [T('坐低準備', '準備姿勢屁股往後坐，維持住再左右輕輕移動。', [20, 3], '秒'), T('分腿蹲跳', '前後腳站，輕輕蹲下往上彈，落地要安靜。', [8, 3], '次／邊')],
    head: [T('盯點截擊', '碰球後眼睛看著擊球點，心裡數「一」再抬頭。', [12, 3], '次'), T('對牆截擊', '離牆兩公尺，輕輕截擊不落地，專心看球碰拍。', [15, 3], '下')]
  };
  E.lib = a => DR[a.startsWith('basketball') ? 'ball' : /^tennis:v/.test(a) ? 'volley' : 'racket'];

  E.STRENGTH = {
    style: [T('手腕前臂穩定', '手肘靠身體，拿輕的東西慢慢上下彎手腕，不要痛。', [12, 2], '次／邊'), T('側弓步轉身', '往旁邊跨一步蹲低，轉肩到側身，再推回來。', [8, 3], '次／邊')],
    chain: [T('彈力帶轉體', '側對固定點，髖部帶動把彈力帶拉過身體。', [10, 3], '次／邊'), T('死蟲式', '躺著，對側手腳慢慢伸出去，腰貼住地板。', [8, 3], '次／邊')],
    foot: [T('弓步蹲', '前膝對準腳尖，身體打直。', [8, 3], '次／邊'), T('跳繩', '腳步輕，用腳掌前段落地。', [40, 4], '秒')],
    arm: [T('彈力帶外旋', '手肘夾身體側邊，前臂慢慢往外轉，保護肩膀。', [12, 3], '次／邊'), T('伏地挺身', '身體一直線；太難就手撐高一點。', [8, 3], '次')],
    bal: [T('鳥狗式', '四足跪姿，對側手腳伸直停兩秒。', [8, 3], '次／邊'), T('單腳硬舉（徒手）', '單腳站，身體往前傾再回來，背打直。', [8, 3], '次／邊')]
  };
  const WEEKS = [['第 1 週：慢慢做對', '不求力量。用五成力，姿勢對才算一次。', 0.8], ['第 2 週：加進球', '固定位置的球，用六到七成力。', 1], ['第 3 週：加進移動', '先移動再出手，腳步到位才打。', 1.15], ['第 4 週：接近實戰', '照比賽節奏，最後一天用同樣角度重拍影片比較。', 1]];
  E.plan = function (res, opt) {
    const sport = res.action.split(':')[0], bb = sport === 'basketball', lib = E.lib(res.action), kid = opt.age === 'kid', days = +opt.days || 3, min = +opt.min || 45, LV = E.LEVELS[res.level] || E.LEVELS.mid, base = LV === E.LEVELS.base;
    const focus = [...res.weak, ...res.strong.slice().reverse().sort((a, b) => base ? (LV.pr[b.id] ?? 1) - (LV.pr[a.id] ?? 1) : 0)].filter(i => lib[i.id]).slice(0, LV.focus), gs = [...new Set(focus.map(i => i.group))];
    const part = min <= 30 ? [5, 7, 7, 6, 3, 2] : min <= 45 ? [7, 10, 9, 10, 6, 3] : [10, 13, 12, 13, 8, 4];
    const dose = (d, k, short) => { let [r, s] = d.dose; r = Math.max(5, Math.round(r * k * (kid ? 0.8 : 1) * LV.dose)); if (/秒/.test(d.per)) r = Math.round(r / 5) * 5; if (short) s = Math.max(2, s - 1); return `${r} ${d.per} × ${s} 組`; };
    const warm = bb ? '慢跑、開合跳、手腕手指活動、弓步走' : '慢跑、開合跳、繞肩膀、弓步轉身', name = res.name;
    const real = bb ? ['近框投籃，只看姿勢不看進球', '固定點投籃，五個位置輪流', '接球後移動再投', '模擬比賽：移動、接球、出手，記錄命中率'] : sport === 'tennis' ? ['自己丟球打，只看姿勢', '搭檔餵球，同一個位置', '左右移動後擊球', '來回對打或實戰發球，記錄成功率'] : ['空揮與自己拋球打', '搭檔固定餵球', '前後左右移動後擊球', '半場對打，記錄成功率'];
    if (/^tennis:v/.test(res.action)) real.splice(0, 4, '搭檔用手輕丟，碰球就停，只看姿勢', '搭檔站對面發球線餵球，截擊到固定位置', '正反手輪流餵，每球之間墊步回位', '上網截擊兩球以上，記錄過網又在界內的次數');
    if (res.style) real.splice(0, 4, ...E.STYLES[res.style].real);
    const weeks = (LV.weeks || WEEKS).map(([title, goal, k], w) => ({
      title, goal, days: Array.from({ length: days }, (_, d) => {
        const A = focus[d % focus.length], Bq = focus.length > 1 ? focus[(d + 1) % focus.length] : A, dA = lib[A.id][w % 2], dB = lib[Bq.id][Bq === A ? (w + 1) % 2 : (w + d + 1) % 2], g = gs[d % gs.length], st = E.STRENGTH[g][(w + d) % 2], short = min <= 30;
        const redo = w === 3 && d === days - 1;
        return { day: d + 1, blocks: [
          { k: '暖身', m: part[0], n: warm, how: '做到身體微微發熱', dose: '' },
          { k: '重點 1', m: part[1], n: dA.n, how: dA.how, dose: dose(dA, k, short), for: A.name },
          { k: '重點 2', m: part[2], n: dB.n, how: dB.how, dose: dose(dB, k, short), for: Bq.name },
          { k: '實作', m: part[3], n: `${name}：${real[LV.real[w]]}`, how: redo ? '用跟第一次一樣的角度錄下來，再分析一次' : opt.type && w >= 2 ? `照你的類型「${opt.type.n}」練：${opt.type.f}` : '一次只想一個重點', dose: '' },
          { k: '體能', m: part[4], n: st.n, how: kid || base ? st.how + '用自己的體重就好，不加重量。' : st.how, dose: dose(st, 1, short), for: G[g] },
          { k: '收操', m: part[5], n: '伸展小腿、大腿後側、髖部、肩膀', how: '每個動作停 20～30 秒，不要彈', dose: '' }
        ] };
      })
    }));
    return { focus, weeks, level: LV.n, note: LV.note, total: part.reduce((a, b) => a + b, 0), target: focus.map(i => `${i.name}：現在 ${E.fmt(i)}，目標 ${E.fmtRange(i)}`) };
  };
  E.planText = function (res, plan) {
    const L = [`【${res.name} 4 週訓練菜單・${plan.level}】`, plan.note, '', '要改的重點：', ...plan.target.map(t => '・' + t)];
    for (const w of plan.weeks) { L.push('', `■ ${w.title}`, w.goal); for (const d of w.days) { L.push('', `第 ${d.day} 次（約 ${plan.total} 分鐘）`); for (const b of d.blocks) L.push(`${b.k} ${b.m} 分：${b.n}${b.dose ? '，' + b.dose : ''}`, `　${b.how}`); } }
    L.push('', '有痛就停，不要硬撐；痛超過幾天就去看醫生或物理治療師。'); return L.join('\n');
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = E; else root.MotionEngine = E;
})(typeof window !== 'undefined' ? window : globalThis);
