// 用「答案已知」的模擬骨架檢查引擎。執行：node tests/engine.cjs
const E = require('../engine.js'), assert = require('assert');
let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, gs = s => s * Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.283 * rnd());
const sig = (t, c, w) => 1 / (1 + Math.exp(-(t - c) / w)), rad = d => d * Math.PI / 180;
// 依角度組出骨架；rotCam 是鏡頭角度。身體座標：右、上、前
function body(p, t, rotCam, noise) {
  const J = {}, bend = (180 - p.knee) / 2, th = rad(bend), hipY = 2 * 0.42 * Math.cos(th), K = 0.42 * Math.sin(th), put = (k, r, u, f) => J[k] = [r, u, f];
  const st = p.stance * 0.36 / 2; put(27, -st, 0, 0); put(28, st, 0, 0); put(25, -st, 0.42 * Math.cos(th), K); put(26, st, 0.42 * Math.cos(th), K);
  const yaw = (x, f, a) => [x * Math.cos(a) - f * Math.sin(a), x * Math.sin(a) + f * Math.cos(a)];
  for (const [k, s] of [[23, -1], [24, 1]]) { const q = yaw(s * st, 0, rad(p.hip)); put(k, q[0], hipY, q[1]); }
  const shU = hipY + 0.5; for (const [k, s] of [[11, -1], [12, 1]]) { const q = yaw(s * 0.18, 0, rad(p.sh)); put(k, q[0], shU, q[1]); }
  put(0, 0, shU + 0.25, 0.08);
  for (const [s, e, w, dom] of [[12, 14, 16, 1], [11, 13, 15, 0]]) {
    const el = dom ? p.elev : p.off || 30, eb = dom ? p.elbow : 150, side = p.side && dom ? p.side : 0, base = J[s];
    const dir = a => { const f = Math.sin(rad(a)), u = -Math.cos(rad(a)); const q = yaw(side * f, f * Math.sqrt(1 - side * side), rad(p.sh)); return [q[0], u, q[1]]; };
    const u = dir(el), f = dir(el + 180 - eb); J[e] = base.map((v, i) => v + 0.28 * u[i]); J[w] = J[e].map((v, i) => v + 0.25 * f[i]);
  }
  for (let k = 0; k < 33; k++) if (!J[k]) J[k] = [...J[k < 11 ? 0 : k < 23 ? (k % 2 ? 15 : 16) : k % 2 ? 27 : 28]];
  const lift = p.lift || 0, hp = [(J[23][0] + J[24][0]) / 2, (J[23][1] + J[24][1]) / 2, (J[23][2] + J[24][2]) / 2], a = rad(rotCam);
  const w = [], lm = []; for (let k = 0; k < 33; k++) { const r = J[k][0] - hp[0], u = J[k][1] - hp[1], f = J[k][2] - hp[2], X = -r * Math.cos(a) + f * Math.sin(a), Z = -r * Math.sin(a) - f * Math.cos(a); w.push([X + gs(noise), -u + gs(noise), Z + gs(noise * 2)]); lm.push([640 + 250 * (X + hp[0]) + gs(noise * 250), 650 - 250 * (J[k][1] + lift) + gs(noise * 250)]); }
  return { t, lm, w, v: new Array(33).fill(0.95) };
}
const make = (fn, dur, fps, cam, noise) => Array.from({ length: Math.round(dur * fps) }, (_, i) => body(fn(i / fps), i / fps, cam, noise ?? 0.004));
const shot = (T, o = {}) => t => { const k = o.knee ?? 115, d = o.delay ?? 0.12, down = Math.exp(-(((t - (T - 0.42)) / 0.17) ** 2)), up = sig(t, T - 0.06 + (o.handLate || 0), 0.022), raise = sig(t, T - 0.5, 0.06), fin = sig(t, T + (o.hold ?? 0.7), 0.04);
  return { knee: 176 - (176 - k) * down, hip: 0, sh: 0, stance: 1.1, elbow: 150 + (80 - 150) * raise * (1 - up) + ((o.elbow ?? 172) - 150) * up, elev: 20 + 70 * raise + 60 * up - 120 * fin, lift: 0.22 * Math.exp(-(((t - T) / 0.12) ** 2)) }; };
// 右手正手：肩膀往後轉再轉回來
const fore = (T, o = {}) => t => { const b = sig(t, T - 0.75, 0.06), h = sig(t, T - 0.14 + (o.swap ? 0.12 : 0), 0.035), s = sig(t, T - 0.07 + (o.swap ? -0.1 : 0), 0.035), a = sig(t, T - 0.01, 0.03), tr = o.turn ?? 80;
  return { knee: 172 - (172 - (o.knee ?? 130)) * Math.exp(-(((t - (T - 0.35)) / 0.2) ** 2)), hip: -tr * 0.6 * b * (1 - h), sh: -tr * b * (1 - s), stance: o.stance ?? 1.6, elbow: 140, elev: (o.e0 ?? 45) + ((o.e1 ?? 70) - (o.e0 ?? 45)) * a, side: 0.85 - 1.35 * a * b, off: 30 }; };
let pass = 0; const ok = (n, c, x) => { console.log(c ? '通過' : '失敗', n, x ?? ''); if (c) pass++; else process.exitCode = 1; };
const it = (r, id) => r.results[0].items.find(i => i.id === id);
for (const cam of [0, 60, 100]) for (const fps of [30, 60]) {
  const L = `鏡頭 ${cam}° ${fps}fps`;
  let r = E.analyze(make(shot(1.5), 3, fps, cam), { sport: 'basketball' });
  ok(L + ' 投籃 1 次', r.reps?.length === 1 && r.hand === 'R' && r.reps[0].kind === 'jump' && Math.abs(r.reps[0].tc - 1.5) < 0.12, r.error || r.reps.map(q => q.kind + q.tc.toFixed(2)).join());
  if (r.reps?.length) { ok(L + ' 膝蓋', Math.abs(it(r, 'kneeLoad').value - 115) < 7, it(r, 'kneeLoad').value.toFixed(0)); ok(L + ' 好投籃沒有大缺點', !r.results[0].weak.some(i => i.status === 'bad'), r.results[0].weak.map(i => i.id + E.fmt(i)).join()); }
  r = E.analyze(make(shot(1.5, { knee: 160, elbow: 135, hold: 0.12 }), 3, fps, cam), { sport: 'basketball' });
  ok(L + ' 壞投籃抓到膝、肘、收尾', ['kneeLoad', 'elbowC', 'hold'].every(id => r.results && it(r, id)?.status === 'bad'), r.error || r.results[0].weak.map(i => i.id + E.fmt(i)).join());
  r = E.analyze(make(fore(1.5), 2.6, fps, cam), { sport: 'tennis' });
  ok(L + ' 正手 1 次', r.reps?.length === 1 && r.reps[0].kind === 'fore' && r.hand === 'R', r.error || r.reps.map(q => q.kind + q.tc.toFixed(2)).join() + r.hand);
  if (r.reps?.length) { ok(L + ' 轉肩、順序', it(r, 'turn').status === 'good' && ['good', 'na'].includes(it(r, 'order').status) && (fps < 50 || it(r, 'order').status === 'good'), E.fmt(it(r, 'turn')) + ' ' + E.fmt(it(r, 'order')) + ' ' + r.reps[0].chain.map(c => c.name + (c.t - r.reps[0].tc).toFixed(2)).join()); }
  r = E.analyze(make(fore(1.5, { turn: 18, knee: 168, stance: 0.7 }), 2.6, fps, cam), { sport: 'tennis', kind: 'fore', hand: 'R' });
  ok(L + ' 壞正手抓到轉肩、膝、站距', ['turn', 'kneeLoad', 'stance'].every(id => r.results && it(r, id)?.status !== 'good'), r.error || r.results[0].weak.map(i => i.id + E.fmt(i)).join());
  r = E.analyze(make(fore(1.5, { swap: true }), 2.6, fps, cam), { sport: 'tennis', kind: 'fore', hand: 'R' });
  ok(L + ' 順序顛倒抓得到', r.results && it(r, 'order')?.status !== 'good', r.results && E.fmt(it(r, 'order')) + ' ' + r.reps[0].tc.toFixed(2) + ' ' + r.reps[0].chain.map(c => c.name + c.t.toFixed(2) + (c.ok ? '' : 'x')).join());
}
// 球路：手往下走是切球、往上走是上旋；同一揮用不同球路的標準，結論要不一樣
for (const cam of [0, 60]) for (const fps of [30, 60]) {
  const go = (o, x) => E.analyze(make(fore(1.5, o), 2.6, fps, cam), { sport: 'tennis', hand: 'R', ...x }), up = { e0: 15, e1: 110 }, dn = { e0: 95, e1: 40 }, L = `球路 ${cam}° ${fps}fps`;
  const u = go(up), d = go(dn), ds = go(dn, { style: 'spin' }), us = go(up, { styles: [{ t: 1.5, s: 'slice' }] }), x = q => q.reps ? q.reps.map(p => p.style + ' ' + p.V.path?.toFixed(0)).join() : q.error;
  ok(L + ' 往上＝上旋', u.reps?.[0].style === 'spin', x(u)); ok(L + ' 往下＝切或吊', ['slice', 'drop'].includes(d.reps?.[0].style), x(d));
  ok(L + ' 往下揮用上旋標準不合格', it(ds, 'path').status === 'bad'); ok(L + ' 往上揮用切球標準不合格', us.reps[0].style === 'slice' && it(us, 'path').status === 'bad');
}
for (const k in E.STYLES) for (const kd of ['fore', 'back']) { const r = E.analyze(make(fore(1.5), 2.8, 60, 60), { sport: 'tennis', hand: 'R', kind: kd, style: k }), p = E.plan(r.results[0], { age: 'teen', days: 3, min: 45 }); assert(r.results[0].style === k && !/undefined|NaN|Infinity/.test(E.planText(r.results[0], p))); for (const i of r.results[0].items) assert(!/undefined|NaN|Infinity/.test(E.fmt(i) + E.fmtRange(i)), i.id); for (const i of r.results[0].items) if (['bad', 'ok'].includes(i.status) && i.id !== 'follow') assert(i.fix, k + i.id); }
// 動力鏈說明：順序顛倒要點名，正常的不能被說太早
for (const o of [{}, { swap: true }]) { const r = E.analyze(make(fore(1.5, o), 2.6, 120, 60), { sport: 'tennis', hand: 'R' }), x = E.chainText(r.reps[0], r.S.dt); ok('動力鏈說明 ' + (o.swap ? '顛倒' : '正常'), (x.st === 'bad') === !!o.swap && !/undefined|NaN/.test(JSON.stringify(x)), x.title + ' ' + x.rows.map(q => q.name + q.tag).join()); }
// 截擊：小動作抓得到、正反手分得出來；引拍大、送太長要抓得到
const vol = (Ts, o = {}) => t => { let g = 0, b = 0, st = 0; for (const T of Ts) { b += sig(t, T - 0.4, 0.03) - sig(t, T - 0.04, 0.02); g += sig(t, T, 0.022) - sig(t, T + 0.35, 0.05); st += sig(t, T - 0.1, 0.04) - sig(t, T + 0.6, 0.06); }
  return { knee: 135, hip: 0, sh: -(o.turn ?? 12) * b, stance: 1.4 + 0.5 * st, elbow: 85 + 50 * g, elev: 25 - (o.big ?? 8) * b + 32 * g + (o.far ?? 0) * g, side: (o.back ? -0.75 : 0.6) * Math.min(1, b + g), off: 40 }; };
for (const cam of [0, 60]) for (const fps of [30, 60]) for (const back of [false, true]) {
  const T3 = [1.2, 3.1, 5], z = E.analyze(make(vol(T3, { back }), 6.5, fps, cam), { sport: 'tennis', hand: 'R', kind: 'volley' }), L = `截擊 ${back ? '反' : '正'}手 ${cam}° ${fps}fps`;
  ok(L + ' 3 次', z.reps?.length === 3 && z.reps.every((q, i) => Math.abs(q.tc - T3[i]) < 0.12 && q.kind === (back ? 'vback' : 'vfore')), z.error || z.reps.map(q => q.kind + q.tc.toFixed(2)).join());
  const y = E.analyze(make(vol(T3, { back, big: 75, turn: 55 }), 6.5, fps, cam), { sport: 'tennis', hand: 'R', kind: 'volley' }); if (z.reps && y.reps) ok(L + ' 引拍大抓得到', it(z, 'back').status === 'good' && it(z, 'recover').status === 'good' && it(y, 'back').status !== 'good', E.fmt(it(z, 'back')) + ' / ' + E.fmt(it(y, 'back')) + ' 送 ' + E.fmt(it(z, 'push')) + ' 回位 ' + E.fmt(it(z, 'recover')) + ' 路線 ' + E.fmt(it(z, 'path')));
  if (z.reps) { const p = E.plan(z.results[0], { age: 'teen', days: 3, min: 45 }); assert(!/undefined|NaN|Infinity/.test(E.planText(z.results[0], p) + z.results[0].items.map(i => E.fmt(i) + E.fmtRange(i)).join())); }
}
// 進階分析：好動作分數要高過壞動作；忽好忽壞的要比較不穩；球數不夠不下結論
{ const { MotionProfile: MP } = require('../profile.js'), pf = L => { const Z = L.map(o => E.analyze(make(fore(1.5, o), 2.6, 60, 60), { sport: 'tennis', hand: 'R', kind: 'fore' })); return MP(E, { fps: 60, reps: Z.flatMap(z => z.reps || []) }, 'tennis:fore:flat', 'tennis'); }, sc = (p, id) => p.ax.find(a => a.id === id).score;
  const g = pf([{}, {}, {}, {}, {}]), b = pf(Array(5).fill({ turn: 25, knee: 168, stance: 0.7 })), m = pf([{}, { knee: 165, stance: 0.8 }, { stance: 2.4, knee: 110 }, {}, { knee: 168, stance: 0.7 }]), few = pf([{}, {}]);
  ok('進階：壞動作分數低', !g.few && sc(g, 'turn') > sc(b, 'turn') + 10 && sc(g, 'legs') > sc(b, 'legs') + 10, g.type.n + JSON.stringify(g.ax.map(a => a.score)) + b.type.n + JSON.stringify(b.ax.map(a => a.score))); ok('進階：不一致要抓得到', sc(m, 'same') < sc(g, 'same') - 15, m.type.n + sc(m, 'same')); ok('進階：球數不夠', few.few);
  for (const [f, sp, kd] of [[vol([1.2, 3.1, 5]), 'tennis', 'volley'], [t => shot(1.5 + 3 * Math.min(2, Math.floor(t / 3)))(t), 'basketball', 'jump']]) { const z = E.analyze(make(f, kd === 'volley' ? 6.5 : 9.5, 60, 60), { sport: sp, hand: 'R', kind: kd }), p = MP(E, z, z.results[0].action, sp); ok('進階：' + sp + kd, !p.few && p.ax.length === 6 && !/undefined|NaN/.test(JSON.stringify(p)), p.few ? p.n : p.type.n + JSON.stringify(p.ax.map(a => a.score))); } }
// 程度：量到的數值一樣，標準越高越嚴；基礎級不列發力順序；菜單各組合都要完整
{ const raw = make(fore(1.5, { swap: true, knee: 153 }), 2.6, 60, 60), go = level => E.analyze(raw, { sport: 'tennis', hand: 'R', kind: 'fore', level }).results[0], [b, m, a] = ['base', 'mid', 'adv'].map(go), v = q => q.items.find(i => i.id === 'kneeLoad');
  ok('程度：數值不變、標準變嚴', v(b).value === v(a).value && v(b).range[1] > v(m).range[1] && v(m).range[1] > v(a).range[1], [b, m, a].map(q => E.fmtRange(v(q)) + v(q).status).join(' / '));
  ok('程度：基礎不列發力順序', !b.weak.some(i => ['order', 'sep'].includes(i.id)) && a.weak.some(i => i.id === 'order'), [b, m, a].map(q => q.weak.map(i => i.name).join('、')).join(' / '));
  for (const level of ['base', 'mid', 'adv']) for (const [sp, f] of [['tennis', fore(1.5)], ['badminton', fore(1.5)], ['basketball', shot(1.5)]]) for (const age of ['kid', 'adult']) for (const min of [30, 60]) { const q = E.analyze(make(f, 2.8, 60, 60), { sport: sp, hand: 'R', level }).results[0], p = E.plan(q, { age, days: 3, min, type: level === 'adv' ? { n: '均衡型', f: '測試。' } : null }), t = E.planText(q, p); assert(p.focus.length && p.focus.length <= (level === 'base' ? 2 : 3) && p.total === min && !/undefined|NaN/.test(t), level + sp); }
  ok('程度：菜單組合', true); }
// 所有標準都有對應的訓練、文字完整，菜單排得出來
for (const a in E.RULES) for (const id in E.RULES[a]) if (E.RULES[a][id]) assert(E.lib(a)[id]?.length === 2, a + id);
for (const s of ['tennis', 'badminton', 'basketball']) for (const age of ['kid', 'teen', 'adult']) for (const days of [2, 3, 4]) for (const min of [30, 45, 60]) {
  const r = E.analyze(make(s === 'basketball' ? shot(1.5) : fore(1.5), 2.8, 30, 60), { sport: s }), p = E.plan(r.results[0], { age, days, min });
  assert(p.weeks.length === 4 && p.weeks.every(w => w.days.length === days) && p.total === min && p.focus.length, JSON.stringify([s, p.total])); assert(!/undefined|NaN/.test(E.planText(r.results[0], p)));
}
ok('菜單組合', true); console.log('通過', pass);
