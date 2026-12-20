/* 進階分析：把同一種動作的所有球合起來，算六個面向和動作類型。
   70 分＝剛好在參考範圍邊緣；揮拍速度和動作穩定沒有公認標準，用這裡自訂的刻度 */
(root => {
  'use strict';
  const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), LOW = ['sep', 'turn', 'front', 'flare', 'transfer', 'stepF', 'wrist'];
  const AX = {
    speed: ['揮拍速度', '手最快時有多快。'], turn: ['轉體蓄力', '轉肩和肩髖扭轉，力量的來源。'], legs: ['下盤發力', '膝蓋、站距、重心轉移。'], contact: ['擊球點', '手肘距離、前後位置、高度。'], bal: ['平衡收尾', '頭、身體傾斜、打完站不站得穩。'], same: ['動作穩定', '每一球的動作像不像。'],
    high: ['擊球高點', '上臂抬起和手肘伸直，夠不夠高。'], set: ['架拍準備', '手肘高度和另一隻手。'], small: ['引拍精簡', '引拍小、身體不多轉。'], firm: ['手腕與擋球', '手腕固定、碰球就停。'], step: ['跨步下盤', '往前跨、膝蓋蹲低。'], back: ['回位', '打完多快準備好。'],
    flow: ['力量傳遞', '腿到手的時間差和腿有沒有蹬直。'], base: ['下盤', '蹲的深度和站距。'], form: ['舉球手型', '手肘角度和有沒有外開。'], rel: ['出手', '手伸直、出手夠高。'], fin: ['收尾平衡', '手停留、身體不歪、落回原地。']
  };
  const SET = {
    stroke: { speed: 6, turn: ['turn', 'sep'], legs: ['kneeLoad', 'stance', 'transfer'], contact: ['elbowC', 'front', 'height'], bal: ['head', 'tiltC', 'balance'], same: ['elbowC', 'height', 'kneeLoad', 'stance', 'tiltC'] },
    serve: { speed: 8, turn: ['turn', 'sep'], legs: ['kneeLoad', 'stance'], high: ['abd', 'elbowC'], set: ['elbowUp', 'offhand'], same: ['elbowC', 'abd', 'kneeLoad', 'stance', 'tiltC'] },
    volley: { small: ['back', 'turn'], contact: ['front', 'elbowC', 'height'], firm: ['wrist', 'push'], step: ['stepF', 'kneeLoad', 'stance'], back: ['recover', 'balance'], same: ['elbowC', 'height', 'kneeLoad', 'stance', 'tiltC'] },
    shoot: { flow: ['rhythm', 'kneeC'], base: ['kneeLoad', 'stance'], form: ['elbowSet', 'flare'], rel: ['elbowC', 'releaseH'], fin: ['hold', 'tiltC', 'drift'], same: ['elbowSet', 'elbowC', 'kneeLoad', 'releaseH', 'tiltC'] }
  };
  const NEXT = { speed: '先把轉體和蹬腿做滿，再慢慢加快，不要只靠手用力。', turn: '引拍時肩膀多轉一點，啟動時讓髖先走。', legs: '擊球前先坐低、站寬，再蹬地打。', contact: '提早用小碎步到位，每一球都在同樣的距離碰球。', bal: '打完停兩秒，站不穩就重來。', same: '同一種球連打十顆，速度放慢，先求每一球都一樣。', high: '把球拋在持拍肩前上方，手往最高點伸。', set: '停在架拍姿勢三秒，檢查手肘高度和另一隻手。', small: '背靠牆練，拍子和手都不能碰到牆。', firm: '碰到球就停住兩秒，手腕不要甩。', step: '每一球都往前跨過地上的線再碰球。', back: '連續兩球一組，第一球打完馬上收回胸前。', flow: '蹲下到出手一口氣做完，中間不停。', base: '固定蹲的深度，兩腳踩在貼好的腳印上。', form: '單手近框投籃，手肘對準籃框。', rel: '出手後手伸到底，像伸進籃框。', fin: '出手後手停在上面，落回起跳的位置。' };
  const part = (v, R) => { // 參考範圍邊緣 70 分，往裡面加分、往外面扣分
    const lo = R.r[0] === 0 ? -Infinity : R.r[0], hi = R.r[1], inn = Math.min(v - lo, hi - v) / R.m; return inn >= 0 ? 70 + 30 * Math.min(1, inn) : Math.max(5, 70 + 45 * inn);
  };
  function type(kind, g, sc, reps) {
    const v = k => sc[k] ?? 60, known = Object.values(sc).filter(Number.isFinite), spread = Math.max(...known) - Math.min(...known), path = median(reps.map(q => q.V.path).filter(Number.isFinite));
    const body = (v('turn') + v('legs')) / 2, T = (n, d, f) => ({ n, d, f });
    if (v('same') < 45) return T('起伏型', '每一球的動作差比較多，好球和失誤容易交錯出現。', '先求動作一致，再談加速。');
    if (g === 'stroke') {
      if (v('speed') >= 65 && body < 58) return T('手臂主導型', '手很快，但身體和腿用得少，球速主要靠手臂。', '把轉體和蹬腿補起來，球會更重，手也比較不會累。');
      if (v('speed') >= 78 && body >= 65) return T('強力進攻型', '身體有轉、手也快，動作條件適合主動搶攻。', '適合早點上前，在球的高點進攻。');
      if (path >= 18) return T('上旋相持型', '手由低往高刷，球容易帶上旋，適合拉高弧度、多拍來回。', '適合打深、打高，等對手回短球再攻。');
      if (Number.isFinite(path) && path < 12 && v('speed') >= 68) return T('平擊快攻型', '手的路線比較平，球會走得快而直。', '適合壓底線和抓機會球，低球要多蹲。');
      if (path <= -8) return T('切球變化型', '手由高往低走，以下旋球為主。', '適合改變節奏、放小球和上網前使用。');
      if (v('same') >= 72) return T('穩定控制型', '每一球的動作很像，速度不是最快，但可重複。', '適合控制落點、多拍周旋。');
    } else if (g === 'serve') {
      if (v('speed') >= 65 && body < 58) return T('手臂主導型', '揮臂快，但蹬腿和轉體出力少。', '先練蹬地和轉肩，保護肩膀，也更有力。');
      if (v('speed') >= 76 && v('high') >= 65) return T('強力發球型', '揮臂快、擊球點夠高，動作條件適合搶一發。', '一發大膽加速，二發維持同樣動作多加旋轉。');
      if (v('same') >= 72) return T('穩定發球型', '每一球的動作很像，適合求進球率。', '適合先控制落點，再慢慢加快。');
    } else if (g === 'volley') {
      if (v('small') >= 75 && v('back') >= 70) return T('網前快手型', '引拍小、回位快，適合連續截擊。', '適合雙打網前和快速對攻。');
      if (v('step') >= 75) return T('跨步壓迫型', '會往前跨去迎球，截擊比較有份量。', '適合上網後主動壓前。');
      if (v('firm') >= 75) return T('穩定擋球型', '手腕穩、動作短，適合借力擋回去。', '適合接快球，再練往前跨加上壓力。');
    } else if (v('same') >= 72) return T('穩定投手型', '每一球的動作很像，準度容易練起來。', '可以慢慢拉遠距離。');
    if (spread < 18) return T('均衡型', '六個面向差不多，沒有特別突出或特別弱的。', '可以選一個最想要的打法加強。');
    return T('發展型', '還沒有明顯的類型，強弱差距比較大。', '先補最弱的一項，類型會越來越清楚。');
  }
  root.MotionProfile = function (E, res, cur, sport) {
    const kind = cur.split(':')[1], g = sport === 'basketball' ? 'shoot' : kind === 'serve' ? 'serve' : kind[0] === 'v' ? 'volley' : 'stroke';
    const reps = res.reps.filter(q => q.kind === kind && !q.cut), name = E.ACTIONS[sport + ':' + kind], R = E.RULES[sport + ':' + kind]; if (reps.length < 3) return { name, n: reps.length, few: true };
    const sc = {}, ax = Object.entries(SET[g]).map(([id, M]) => {
      let score, low = false, val = '';
      if (id === 'speed') { const q = reps.map(p => p.chain[p.chain.length - 1].at).filter(x => x > 0), v = median(q); if (q.length) { score = clamp(20 + 50 * v / M, 5, 100); val = `約 ${v.toFixed(1)} 公尺／秒`; } low = res.fps < 50; }
      else if (id === 'same') { const D = M.map(m => { const q = reps.map(p => p.V[m]).filter(Number.isFinite); if (q.length < 3 || !R[m]) return NaN; const c = median(q); return 1.48 * median(q.map(x => Math.abs(x - c))) / R[m].m; }).filter(Number.isFinite); if (D.length >= 2) score = clamp(100 - 55 * D.reduce((a, b) => a + b, 0) / D.length, 5, 100); low = reps.length < 5; }
      else { let W = 0, T = 0, L = 0; for (const m of M) { const q = reps.map(p => p.V[m]).filter(Number.isFinite); if (!R[m] || q.length < 2) continue; const w = LOW.includes(m) ? 0.5 : 1; W += w; T += w * part(median(q), R[m]); if (w < 1) L++; } if (W) score = T / W; low = L * 2 > M.length; }
      if (score !== undefined) sc[id] = score = Math.round(score); return { id, name: AX[id][0], what: AX[id][1], score, low, val, next: NEXT[id] };
    });
    const ok = ax.filter(a => a.score !== undefined).sort((a, b) => b.score - a.score); if (ok.length < 4) return { name, n: reps.length, few: true };
    return { name, n: reps.length, ax, type: type(kind, g, sc, reps), avg: Math.round(ok.reduce((q, a) => q + a.score, 0) / ok.length), best: ok[0], worst: ok[ok.length - 1], fps: res.fps };
  };
})(typeof window !== 'undefined' ? window : module.exports);
