/* 畫面與流程。影片一格一格讀，所以同一支影片每次分析結果都一樣 */
(() => {
'use strict';
const E = MotionEngine, $ = id => document.getElementById(id), sleep = ms => new Promise(r => setTimeout(r, ms));
const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14', MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task', FINDER = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const S = { sport: 'tennis', video: null, url: null, people: [], who: -1, pickT: 0, raw: [], res: null, cur: 0, rep: 0, del: [], add: [], busy: false, fps: 30, gen: 0, plan: null };
const view = $('view'), vx = view.getContext('2d'), esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const say = (t, err) => { $('status').textContent = t; $('status').classList.toggle('err', !!err); };
// 手機：記憶體少、跑得慢，預設只分析一小段；iPhone／iPad 的 GPU 偵測不穩，改用 CPU
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), PHONE = IOS || /Android|Mobile/.test(navigator.userAgent);
let lock = null; const awake = async on => { try { if (on) lock = await navigator.wakeLock.request('screen'); else if (lock) { await lock.release(); lock = null; } } catch (e) { } };   // 分析時不要讓螢幕關掉
const slow = () => +$('slow').value;

/* ---------- 人體偵測（背景執行緒） ---------- */
function workerMain() {
  let pose, finder;
  onmessage = async e => {
    const d = e.data;
    try {
      if (d.init) {
        const m = await import(d.MP + '/vision_bundle.mjs'), fs = await m.FilesetResolver.forVisionTasks(d.MP + '/wasm');
        const both = async mk => { if (d.CPU) return mk('CPU'); try { return await mk('GPU'); } catch (x) { return mk('CPU'); } };
        pose = await both(g => m.PoseLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: d.MODEL, delegate: g }, runningMode: 'IMAGE', numPoses: 2, minPoseDetectionConfidence: 0.3, minPosePresenceConfidence: 0.4 }));
        finder = await both(g => m.ObjectDetector.createFromOptions(fs, { baseOptions: { modelAssetPath: d.FINDER, delegate: g }, runningMode: 'IMAGE', scoreThreshold: 0.2, categoryAllowlist: ['person', 'tennis racket', 'sports ball'] }));
        postMessage({ id: d.id, r: true }); return;
      }
      let o;
      if (d.kind === 'find') o = finder.detect(d.bmp).detections.map(q => ({ ...q.boundingBox, originX: q.boundingBox.originX, originY: q.boundingBox.originY, width: q.boundingBox.width, height: q.boundingBox.height, name: q.categories[0].categoryName, score: q.categories[0].score }));
      else { const p = pose.detect(d.bmp); o = { landmarks: p.landmarks, worldLandmarks: p.worldLandmarks }; }
      d.bmp.close(); postMessage({ id: d.id, r: o });
    } catch (x) { postMessage({ id: d.id, err: String(x && x.message || x) }); }
  };
}
let W = null, loading = null, pid = 0; const jobs = {};
const ask = (msg, tr) => new Promise((ok, no) => { const id = ++pid; jobs[id] = [ok, no]; W.postMessage({ id, ...msg }, tr || []); });
function loadPose() {
  return loading ||= (async () => {
    try {
      W = new Worker(URL.createObjectURL(new Blob([`(${workerMain.toString()})()`], { type: 'text/javascript' })));
      W.onmessage = e => { const j = jobs[e.data.id]; delete jobs[e.data.id]; if (j) e.data.err ? j[1](new Error(e.data.err)) : j[0](e.data.r); };
      await Promise.race([ask({ init: true, CPU: IOS, MP, MODEL, FINDER }), sleep(90000).then(() => { throw new Error('逾時'); })]);
    } catch (e) { if (W) W.terminate(); W = null; loading = null; throw new Error('人體偵測模型載入失敗。請確認有連上網路，再試一次。'); }
  })();
}
const crop = document.createElement('canvas'), cx = crop.getContext('2d');
async function cut(x, y, w, h, size) {
  const k = size / Math.max(w, h); crop.width = Math.round(w * k); crop.height = Math.round(h * k); cx.fillStyle = '#888'; cx.fillRect(0, 0, crop.width, crop.height);
  cx.drawImage(S.video, -x * k, -y * k, S.video.videoWidth * k, S.video.videoHeight * k); return { k, bmp: await createImageBitmap(crop) };
}
async function findPeople(region) {
  const v = S.video, VW = v.videoWidth, VH = v.videoHeight, R = region ? [region] : [[0, 0, VW, VH]], out = [];
  // 人很小時整張圖找不到，所以橫向再切三塊找一次
  if (!region) { const s = Math.min(VW, VH) * 0.75; for (const x of [0, (VW - s) / 2, VW - s]) for (const y of VW > VH ? [VH - s] : [0, (VH - s) / 2, VH - s]) R.push([x, y, s, s]); }
  for (const [x, y, w, h] of R) { const { k, bmp } = await cut(x, y, w, h, 512); for (const b of await ask({ kind: 'find', bmp }, [bmp])) { if (b.name !== 'person' || b.score < 0.3) continue; const q = { x: x + b.originX / k, y: y + b.originY / k, w: b.width / k, h: b.height / k }; if (q.h < VH * 0.07) continue; const same = out.find(o => { const ix = Math.min(o.x + o.w, q.x + q.w) - Math.max(o.x, q.x), iy = Math.min(o.y + o.h, q.y + q.h) - Math.max(o.y, q.y); return ix > 0 && iy > 0 && ix * iy > 0.5 * Math.min(o.w * o.h, q.w * q.h); }); if (!same) out.push(q); else if (q.h > same.h && !region) Object.assign(same, q); } }
  return out.sort((a, b) => b.h - a.h).slice(0, 12);
}
async function poseAt(t, box) {
  const z = box.h * 2.5, x = box.cx - z / 2, y = box.cy - z / 2, { bmp } = await cut(x, y, z, z, Math.max(384, Math.min(720, z))), r = await ask({ kind: 'pose', bmp }, [bmp]); let best = null, bs = 0.3;
  r.landmarks.forEach((l, i) => {
    const hx = (l[23].x + l[24].x) / 2, hy = (l[23].y + l[24].y) / 2, d = Math.hypot(hx - 0.5, hy - 0.5), ys = [0, 11, 12, 23, 24, 25, 26, 27, 28].map(k => l[k].y), ht = (Math.max(...ys) - Math.min(...ys)) * z * 1.1;
    if (d < bs && ht > box.h * 0.45 && ht < box.h * 1.7) { bs = d; best = { t, ht, hx: x + hx * z, hy: y + hy * z, lm: l.map(q => [x + q.x * z, y + q.y * z]), w: r.worldLandmarks[i].map(q => [q.x, q.y, q.z]), v: l.map(q => q.visibility) }; }
  });
  return best;
}

// 球拍／球在哪隻手：框到器材後，看哪個手腕離它近
async function gearAt(q) {
  const z = q.ht * 1.9, x = q.hx - z / 2, y = q.hy - z * 0.55, { k, bmp } = await cut(x, y, z, z, 448), want = S.sport === 'basketball' ? 'sports ball' : 'tennis racket';
  const g = (await ask({ kind: 'find', bmp }, [bmp])).filter(b => b.name === want).sort((a, b) => b.score - a.score)[0]; if (!g) return;
  const bx = x + g.originX / k, by = y + g.originY / k, bw = g.width / k, bh = g.height / k, d = p => Math.hypot(Math.max(bx - p[0], 0, p[0] - bx - bw), Math.max(by - p[1], 0, p[1] - by - bh)) / q.ht, L = d(q.lm[15]), R = d(q.lm[16]);
  if (Math.min(L, R) < 0.12 && Math.abs(L - R) > 0.07) q.gear = L < R ? 'L' : 'R';
}

/* ---------- 影片 ---------- */
function seek(t) {
  const v = S.video; t = Math.max(0, Math.min(v.duration - 0.001, t));
  return new Promise(ok => { if (Math.abs(v.currentTime - t) < 1e-4 && v.readyState >= 2 && !v.seeking) return ok(); const done = () => { clearTimeout(q); v.removeEventListener('seeked', done); ok(); }, q = setTimeout(done, 3000); v.addEventListener('seeked', done); v.currentTime = t; });
}
// 分析用：等到新的一格真的畫出來再往下，免得抓到上一格
async function seekFrame(t) {
  const v = S.video; if (!v.requestVideoFrameCallback) return seek(t);
  let id, ok; const shown = new Promise(r => { ok = r; }), want = m => Math.abs(m.mediaTime - t) < 1.1 / S.fps ? ok() : (id = v.requestVideoFrameCallback((_, q) => want(q)));
  id = v.requestVideoFrameCallback((_, m) => want(m)); await seek(t); await Promise.race([shown, sleep(200)]); v.cancelVideoFrameCallback(id);
}
async function measureFps(v) {
  if (!v.requestVideoFrameCallback) return 30;
  const ts = []; let on = true; const cb = (_, m) => { ts.push(m.mediaTime); if (on && ts.length < 40) v.requestVideoFrameCallback(cb); };
  v.requestVideoFrameCallback(cb); v.playbackRate = 0.5; try { await v.play(); } catch (e) { return 30; } const t0 = performance.now(); while (ts.length < 40 && performance.now() - t0 < 1600 && !v.ended) await sleep(40);
  on = false; v.pause(); const d = ts.slice(1).map((t, i) => t - ts[i]).filter(x => x > 0.002).sort((a, b) => a - b); if (d.length < 5) return 30;
  // 對齊標準格數，每次取到的畫面才會一樣
  const raw = 1 / d[Math.floor(d.length * 0.3)], std = [24, 25, 30, 48, 50, 60, 90, 100, 120, 240].find(q => Math.abs(raw / q - 1) < 0.04);
  return std || Math.max(15, Math.min(240, raw));
}
async function openVideo(file) {
  stop(); const gen = ++S.gen; if (S.url) URL.revokeObjectURL(S.url);
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto'; v.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'; if (S.el) S.el.remove(); document.body.append(S.el = v); v.src = S.url = URL.createObjectURL(file);
  Object.assign(S, { video: null, raw: [], res: null, people: [], who: -1, del: [], add: [], styles: [] }); $('out').hidden = $('reps').hidden = true; enable(false); say('讀取影片…');
  const good = await new Promise(r => { v.onloadeddata = () => r(v.videoWidth > 0); v.onerror = () => r(false); setTimeout(() => r(v.readyState >= 2), 15000); v.load(); if (PHONE) v.play().then(() => v.pause()).catch(() => { }); }); if (gen !== S.gen) return;
  if (!good) return say('這支影片打不開。iPhone 影片請到「設定 → 相機 → 格式」選「最相容」再拍，或先轉成 MP4。', true);
  S.video = v; S.fps = await measureFps(v); if (gen !== S.gen) return;
  view.width = v.videoWidth; view.height = v.videoHeight; view.hidden = false; $('top').classList.remove('novid'); $('empty').hidden = true; $('time').max = v.duration;
  if (v.duration > (PHONE ? 20 : 60)) $('span').value = 'here'; else $('span').value = 'all';
  await seek(Math.min(0.3, v.duration / 3)); draw(); enable(true); await detect();
}
async function detect() {
  if (!S.video || S.busy) return; S.busy = true; enable(false); say('找畫面裡的人…（第一次要下載模型，請等一下）'); const gen = S.gen;
  try {
    await loadPose(); if (gen !== S.gen) return; S.pickT = S.video.currentTime; S.people = await findPeople(); if (gen !== S.gen) return;
    // 預設選最大、又靠近中間的人
    let b = -1, bs = 0; S.people.forEach((p, i) => { const s = p.h * (1 - 0.6 * Math.abs((p.x + p.w / 2) / view.width - 0.5)); if (s > bs) { bs = s; b = i; } }); S.who = b;
    const small = b >= 0 && S.people[b].h < 240;
    say(small ? '選到的人太小，關節會抓不準。請換一支人佔畫面高度一半以上的影片；硬要試也可以按「開始分析」。' : !S.people.length ? '這個畫面找不到人。把時間軸拉到看得到人的地方，再按「重新找人」。' : S.people.length > 1 ? '點一下你要分析的人（綠框是目前選到的），再按「開始分析」。' : '找到人了，按「開始分析」。', !S.people.length || small);
  } catch (e) { say(e.message, true); } finally { if (gen === S.gen) { S.busy = false; enable(true); draw(); } }
}
function enable(on) { for (const i of ['time', 'bPlay', 'bBack', 'bFwd']) $(i).disabled = !on || !S.video; $('bRun').disabled = !on || !S.video; $('bRun').textContent = S.video && S.who < 0 ? '重新找人' : S.raw.length ? '重新分析' : '開始分析'; $('file').disabled = S.busy && !$('bStop').hidden; }
function stop() { S.cancel = true; if (S.video) S.video.pause(); $('bPlay').textContent = '播放'; }

async function run() {
  if (S.busy || !S.video) return; if (S.who < 0) return detect();
  stop(); S.busy = true; S.cancel = false; const gen = S.gen; $('bStop').hidden = false; $('bAdd').hidden = true; $('prog').hidden = false; $('out').hidden = $('reps').hidden = true; S.res = null; S.del = []; S.add = []; S.styles = []; enable(false);
  awake(true); S.part = $('span').value === 'here' && S.video.duration > 10 * slow() + 1 ? 10 * slow() : 0;
  const v = S.video, here = $('span').value === 'here', a = here ? Math.max(0, Math.min(v.currentTime, v.duration - 1)) : 0, b = here ? Math.min(v.duration, a + 10 * slow()) : v.duration;
  const step = 1 / Math.min(S.fps, slow() > 1 ? S.fps : 60), n0 = Math.max(0, Math.ceil(a / step)), n1 = Math.floor((b - 0.01) / step), seedN = Math.max(n0, Math.min(n1, Math.round(S.pickT / step))), p = S.people[S.who], raw = []; let done = 0, t0 = performance.now();
  try {
    await loadPose();
    for (const dir of [1, -1]) {
      let box = { cx: p.x + p.w / 2, cy: p.y + p.h / 2, h: p.h }, lost = 0, vel = [0, 0];
      for (let n = dir > 0 ? seedN : seedN - 1; dir > 0 ? n <= n1 : n >= n0; n += dir) {
        if (S.cancel || gen !== S.gen) throw 0; const t = (n + 0.5) * step; await seekFrame(t);
        let q = await poseAt(t, { cx: box.cx + vel[0], cy: box.cy + vel[1], h: box.h });
        if (!q && ++lost % 4 === 2) { const z = box.h * (3 + lost / 8), g = (await findPeople([box.cx - z / 2, box.cy - z / 2, z, z])).map(o => ({ cx: o.x + o.w / 2, cy: o.y + o.h / 2, h: o.h })).filter(o => o.h > box.h * 0.6 && o.h < box.h * 1.6).sort((c, d) => Math.hypot(c.cx - box.cx, c.cy - box.cy) - Math.hypot(d.cx - box.cx, d.cy - box.cy))[0]; if (g) q = await poseAt(t, g); }
        if (q) { vel = lost ? [0, 0] : [0.5 * (q.hx - box.cx), 0.5 * (q.hy - box.cy)]; box = { cx: q.hx, cy: q.hy, h: 0.8 * box.h + 0.2 * q.ht }; lost = 0; raw.push(q); if (n % 4 === 0) await gearAt(q); } else vel = [0, 0];
        done++; $('prog').value = done / (n1 - n0 + 1);
        if (done % 6 === 0) { draw(q); const left = (performance.now() - t0) / done * (n1 - n0 + 1 - done) / 1000; say(`分析中…大約還要 ${Math.max(1, Math.round(left))} 秒`); }
      }
    }
    S.raw = raw; S.total = n1 - n0 + 1; $('prog').hidden = true; S.busy = false; compute(true);
  } catch (e) { if (gen === S.gen) say(e ? (e.message || '分析時發生問題，請再試一次。') : '已停止。', !!e); console.warn(e); }
  finally { awake(false); if (gen === S.gen) { S.busy = false; $('bStop').hidden = true; $('prog').hidden = true; enable(true); draw(); } }
}
function compute(jump) {
  if (!S.raw.length) return; const r = E.analyze(S.raw, { sport: S.sport, level: $('level').value, kind: $('kind').value, style: $('style').value, styles: S.styles, hand: $('hand').value, slow: slow(), del: S.del, add: S.add, vw: view.width, vh: view.height }); S.res = r;
  if (r.error) { $('out').hidden = $('reps').hidden = true; S.res = null; $('bAdd').hidden = !r.S; return say(r.error + (r.S ? '也可以把影片停在擊球或出手瞬間，按「這一刻補一次動作」。' : ''), true); }
  S.cur = Math.min(S.cur, r.results.length - 1); if (jump) { S.cur = 0; S.rep = r.results[0].reps[0].no; }
  if (!r.reps.some(q => q.no === S.rep)) S.rep = r.reps[0].no;
  const miss = 1 - S.raw.length / S.total, real = r.fps; let m = `完成，找到 ${r.reps.length} 次動作，判斷是${r.hand === 'R' ? '右' : '左'}手${$('hand').value === 'auto' && !r.handSure ? '（不太確定，不對請改慣用手）' : ''}。`;
  if (E.median(S.raw.map(q => q.ht)) < 240) m += '人在畫面裡太小，這次的數值不要當真。';
  if (miss > 0.25) m += `有 ${Math.round(miss * 100)}% 的畫面沒抓到人，結果會打折。`; if (real < 50) m += `影片每秒約 ${Math.round(real)} 格，發力順序只能參考，用 60 格以上或慢動作拍會更準。`;
  if (S.part) m += `只分析了 ${S.part} 秒，要看整支請把「分析範圍」改成整支影片。`; say(m); render(jump);
}

/* ---------- 結果 ---------- */
const CONF = { high: '高', mid: '中', low: '低' }, ST = { good: '不錯', ok: '稍微偏離', mix: '時好時壞', bad: '要改善', na: '看不出來' };
function render(jump) {
  const R = S.res, A = R.results[S.cur]; $('out').hidden = $('reps').hidden = false;
  $('repList').innerHTML = R.reps.map(r => `<button data-rep="${r.no}" aria-pressed="${r.no === S.rep}">${r.no}．${r.cut ? '出鏡' : esc(E.ACTIONS[S.sport + ':' + r.kind] + (r.style ? '・' + E.STYLES[r.style].n + (r.guess ? '？' : '') : ''))}　${(r.tc * slow()).toFixed(1)} 秒</button>`).join('') + '<button id="bDel">刪掉選到的動作</button>'; $('repList').classList.add('seg'); $('bAdd').hidden = false;
  const cr = rep(); $('repStyleBox').hidden = !(cr && cr.style && !cr.cut); if (cr && cr.style) $('repStyle').value = cr.style; $('rTip').textContent = A.tip + (A.reps.some(q => q.guess) ? '球路是用手的路線推測的，不對請在上面改。高吊球跟上旋的手部路線很像，要自己選。' : ''); $('rTip').hidden = !A.tip; const LV = E.LEVELS[$('level').value]; $('rLv').textContent = `以「${LV.n}」程度來看：${LV.note}`;
  $('acts').hidden = R.results.length < 2; $('acts').classList.add('seg'); $('acts').innerHTML = R.results.map((a, i) => `<button data-act="${i}" aria-pressed="${i === S.cur}">${esc(a.name)}（${a.reps.length} 次）</button>`).join('');
  $('rTitle').textContent = `${A.name}：${A.weak.length ? '最該先改「' + A.weak[0].name + '」' : '看得到的項目都在參考範圍內'}`;
  const views = [...new Set(A.reps.map(r => r.view))].join('、'); $('rNote').textContent = `分數代表落在參考範圍內的程度，不是球技分數。用 ${A.used} 次動作的中間值計算${R.cut && A.used === A.reps.length ? `（全部動作裡有 ${R.cut} 次人跑出畫面，沒有列入）` : ''}。拍攝角度：${views}。${A.used < 3 ? '次數少，多拍幾次會更準。' : ''}`;
  $('bars').innerHTML = Object.entries(A.groups).map(([g, v]) => `<div><span>${E.GROUPS[g]}</span><i><b style="width:${v}%"></b></i><span>${v}</span></div>`).join('');
  const it = (i, w) => `<div class="it"><h3>${i.name}<span class="tag ${i.status}">${ST[i.status]}</span>${i.conf === 'low' ? '<span class="tag na">可信度低</span>' : ''}</h3><p class="sm mut">你：${E.fmt(i)}　參考：${E.fmtRange(i)}${i.out && i.n > 1 ? `　${i.n} 次有 ${i.out} 次跑掉` : ''}</p>${w ? `<p>${esc(i.see || '')}</p><p><b>怎麼改：</b>${esc(i.fix || '')}</p>` : ''}<p class="sm mut">${esc(i.why)}</p></div>`;
  $('strong').innerHTML = A.strong.slice(0, 4).map(i => it(i)).join('') || '<p class="mut">這次沒有明顯落在參考範圍內的項目，先從右邊第一項開始改。</p>';
  $('weak').innerHTML = A.weak.slice(0, 5).map(i => it(i, 1)).join('') || '<p class="mut">沒有明顯缺點，可以拍更快、更接近比賽的動作再看看。</p>';
  $('tb').innerHTML = A.items.map(i => `<tr><td>${i.name}</td><td class="n">${E.fmt(i)}</td><td class="n">${E.fmtRange(i)}</td><td><span class="tag ${i.status}" style="margin:0">${ST[i.status]}</span>${i.reason ? `<br><span class="sm mut">${i.reason}</span>` : ''}</td><td>${i.status === 'na' ? '—' : CONF[i.conf]}</td></tr>`).join('');
  drawPro(); drawChain(); renderPlan(); keyShots(jump);
}
const rep = () => S.res && S.res.reps.find(r => r.no === S.rep);
let keyGen = 0;
async function keyShots(jump) {
  const r = rep(), g = ++keyGen; if (!r) return; const bb = S.sport === 'basketball', L = [[r.tPrep, '準備'], [r.tLoad, bb ? '蹲低蓄力' : '引拍到底'], ...(bb ? [[r.tSet, '舉球']] : []), [r.tc, bb ? '出手' : '擊球（推估）'], [r.tc + (bb ? 0.3 : 0.35), '收尾']];
  $('keys').style.gridTemplateColumns = innerWidth < 620 ? 'repeat(2,minmax(0,1fr))' : `repeat(${L.length},minmax(0,1fr))`;
  $('keys').innerHTML = L.map(([t, n], i) => `<figure><canvas width="300" height="380" data-t="${t * slow()}" tabindex="0" role="button" aria-label="跳到${n}"></canvas><figcaption>${i + 1}．${n}</figcaption></figure>`).join('');
  stop(); const C = [...$('keys').querySelectorAll('canvas')];
  for (let i = 0; i < L.length; i++) {
    await seek(L[i][0] * slow()); if (g !== keyGen) return; const f = frameAt(L[i][0]); if (!f) continue;
    const hx = (f.lm[23][0] + f.lm[24][0]) / 2, ys = f.lm.map(p => p[1]), top = Math.min(...ys), bot = Math.max(...ys), h = (bot - top) * 1.45, w = h * 300 / 380, y = (top + bot) / 2 - h * 0.53, q = C[i].getContext('2d'), k = 300 / w;
    q.fillStyle = '#101614'; q.fillRect(0, 0, 300, 380); q.setTransform(k, 0, 0, k, -(hx - w / 2) * k, -y * k); q.drawImage(S.video, 0, 0); bones(q, f, 2.4 / k); q.setTransform(1, 0, 0, 1, 0, 0);
  }
  await seek(r.tc * slow()); if (g === keyGen) draw();
}
const frameAt = t => { const s = S.res && S.res.S; if (!s) return null; const i = E.idx(s, t); return s.ok[i] && Math.abs(s.t[i] - t) < 0.1 ? s.F[i] : null; };
const BONES = [[11, 12], [23, 24], [11, 23], [12, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32], [27, 29], [28, 30]];
function bones(c, f, lw) {
  c.lineCap = 'round'; for (const [col, w] of [['rgba(0,0,0,.65)', lw * 2.1], ['#ffd84a', lw]]) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); for (const [a, b] of BONES) if (f.v[a] > 0.3 && f.v[b] > 0.3) { c.moveTo(...f.lm[a]); c.lineTo(...f.lm[b]); } c.stroke(); }
}
function draw(live) {
  if (!S.video) return; const v = S.video, c = vx, u = Math.max(view.width, view.height) / 900; c.drawImage(v, 0, 0, view.width, view.height);
  const t = v.currentTime / slow(), f = live || (S.res && frameAt(t)); if (f) bones(c, f, 3 * u);
  if (S.res && f) {
    const s = S.res.S, i = E.idx(s, t), tag = (p, q) => { c.font = `700 ${Math.round(17 * u)}px sans-serif`; c.lineWidth = 4 * u; c.strokeStyle = 'rgba(0,0,0,.8)'; c.fillStyle = '#fff'; c.strokeText(q, p[0] + 9 * u, p[1]); c.fillText(q, p[0] + 9 * u, p[1]); };
    tag(f.lm[25], Math.round(s.knL[i]) + '°'); tag(f.lm[26], Math.round(s.knR[i]) + '°'); tag(f.lm[s.id(13)], Math.round(s.elbow[i]) + '°');
  }
  if (!S.res && !S.busy) S.people.forEach((p, i) => { if (Math.abs(v.currentTime - S.pickT) > 0.05) return; c.lineWidth = (i === S.who ? 5 : 2.5) * u; c.strokeStyle = i === S.who ? '#35d399' : '#fff'; c.strokeRect(p.x, p.y, p.w, p.h); });
  $('time').value = v.currentTime; $('clock').textContent = `${v.currentTime.toFixed(2)} / ${v.duration.toFixed(1)} 秒`;
  const h = $('playhead'), r = rep(); if (h && r) { const x = chX(t); h.setAttribute('x1', x); h.setAttribute('x2', x); h.style.display = t >= ch.a && t <= ch.b ? '' : 'none'; }
}
/* 動力鏈：每個部位一列，同一條時間軸，圓點是最快的瞬間 */
let ch = { a: 0, b: 1, x0: 0, x1: 1 }; const chX = t => ch.x0 + (t - ch.a) / (ch.b - ch.a) * (ch.x1 - ch.x0);
function drawChain() {
  const r = rep(), vol = r.kind[0] === 'v'; $('chain').closest('.card').hidden = vol; if (vol) return;   // 截擊靠擋和跨步，不看甩鞭順序
  const s = S.res.S, bb = S.sport === 'basketball', X = E.chainText(r, s.dt, bb), hit = bb ? '出手' : '擊球', el = $('chain'), Wd = Math.max(300, el.clientWidth || 900), rowH = 50, top = 24, H = top + rowH * r.chain.length + 26; ch = { a: Math.max(s.t[0], Math.min(r.tLoad, r.chain[0].t || r.tLoad) - 0.15), b: Math.min(s.t[s.t.length - 1], r.tc + 0.25), x0: 100, x1: Wd - 16 };
  el.setAttribute('viewBox', `0 0 ${Wd} ${H}`); el.style.height = H + 'px'; let h = '';
  const xc = chX(r.tc); h += `<line x1="${xc}" x2="${xc}" y1="${top}" y2="${H - 24}" stroke="#8b9993" stroke-dasharray="3 4"/><text class="m" x="${xc}" y="15" text-anchor="middle">${hit}</text>`;
  r.chain.forEach((q, k) => {
    const y = top + rowH * (k + 1) - 6, I = []; for (let i = E.idx(s, ch.a); i <= E.idx(s, ch.b); i++) if (s.ok[i] && s.t[i] >= ch.a && s.t[i] <= ch.b) I.push(i); const mx = Math.max(q.peak, 1e-6);
    h += `<line x1="${ch.x0}" x2="${ch.x1}" y1="${y}" y2="${y}" stroke="#d9dfdc"/><text x="0" y="${y - 10}">${k + 1}．${q.name}</text>`;
    h += `<polyline fill="none" stroke="#0b6b4f" stroke-width="2" stroke-linejoin="round" points="${I.map(i => `${chX(s.t[i]).toFixed(1)},${(y - 36 * Math.max(0, Math.min(1, q.v[i] / mx))).toFixed(1)}`).join(' ')}"/>`;
    const col = X.rows[k].st === 'bad' ? '#b3341f' : '#0b6b4f'; if (q.ok) h += `<circle cx="${chX(q.t)}" cy="${(y - 36 * Math.min(1, q.at / mx)).toFixed(1)}" r="6" fill="${col}" stroke="#fff" stroke-width="2"><title>${q.name}最快：${X.rows[k].when}</title></circle>`;
  });
  h += `<line id="playhead" y1="${top}" y2="${H - 24}" stroke="#b3341f" stroke-width="1.5"/><text class="m" x="${ch.x0}" y="${H - 6}">較早</text><text class="m" x="${ch.x1}" y="${H - 6}" text-anchor="end">較晚</text>`; el.innerHTML = h;
  $('chHead').className = X.st; $('chHead').innerHTML = `<b>第 ${r.no} 次動作：${esc(X.title)}</b><p>${esc(X.note)}</p>`;
  $('chNote').innerHTML = `<span>怎麼看這張圖：線越高，那個部位動得越快。圓點從 1 到 ${r.chain.length} 應該一個比一個靠右。</span><span class="lg"><span style="color:var(--ac)">● 綠點：最快的瞬間</span>${X.rows.some(q => q.st === 'bad') ? '<span style="color:var(--bad)">● 紅點：太早出去</span>' : ''}<span>┊ 虛線：${hit}（推估）</span><span>｜紅線：影片現在停的位置，點圖可以跳過去</span></span>`;
  $('chTxt').innerHTML = X.rows.map((q, k) => `<div class="cr"><b>${k + 1}．${q.name}</b><span class="w">${q.when}</span><span><span class="tag ${q.st}">${q.tag}</span> ${esc(q.say)}<span class="mut sm" style="display:block">${esc(q.what)}</span></span></div>`).join('') + (X.coarse ? `<p class="mut sm">${X.coarse}</p>` : '');
}
function drawPro() {
  $('proCard').hidden = $('level').value === 'base'; if ($('proCard').hidden) return;   // 基礎級先不看類型
  const Q = MotionProfile(E, S.res, S.res.results[S.cur].action, S.sport), el = $('proBody');
  if (Q.few) return el.innerHTML = `<p style="margin-top:10px">${esc(Q.name)}只有 ${Q.n} 球可以用，至少要 3 球才看得出類型，5 球以上比較準。請拍多一點，或把「分析範圍」改成整支影片。</p>`;
  const C = 240, cy = 205, Rr = 140, at = (i, v) => { const a = (i * 60 - 90) * Math.PI / 180; return [C + Rr * v / 100 * Math.cos(a), cy + Rr * v / 100 * Math.sin(a)]; }, poly = f => Q.ax.map((_, i) => at(i, f(i)).map(q => q.toFixed(1)).join()).join(' ');
  let h = [25, 50, 75, 100].map(v => `<polygon points="${poly(() => v)}" fill="none" stroke="#d9dfdc"/>`).join('') + Q.ax.map((_, i) => { const [a, b] = at(i, 100); return `<line x1="${C}" y1="${cy}" x2="${a}" y2="${b}" stroke="#d9dfdc"/>`; }).join('');
  h += `<polygon points="${poly(i => Q.ax[i].score ?? 0)}" fill="#0b6b4f" fill-opacity=".18" stroke="#0b6b4f" stroke-width="2.5" stroke-linejoin="round"/><polygon points="${poly(() => 70)}" fill="none" stroke="#b3341f" stroke-width="1.5" stroke-dasharray="6 5"/>`;
  Q.ax.forEach((a, i) => { const [px, py] = at(i, a.score ?? 0), [tx, ty] = at(i, 113), an = i === 0 || i === 3 ? 'middle' : i < 3 ? 'start' : 'end', dx = an === 'middle' ? 0 : an === 'start' ? -18 : 18; if (a.score !== undefined) h += `<circle cx="${px}" cy="${py}" r="5" fill="#0b6b4f" stroke="#fff" stroke-width="2"><title>${a.name} ${a.score} 分</title></circle>`; h += `<text text-anchor="${an}" x="${tx + dx}" y="${ty + (i === 0 ? -14 : i === 3 ? 4 : i === 1 || i === 5 ? -8 : 6)}">${a.name}<tspan text-anchor="${an}" x="${tx + dx}" dy="18">${a.score ?? '—'}</tspan></text>`; });
  el.innerHTML = `<div class="pt"><div class="big"><span class="sm mut">${esc(Q.name)}（${Q.n} 球）的動作類型</span><b>${Q.type.n}</b></div><div><span class="sm mut">強項</span><b>${Q.best.name} ${Q.best.score}</b></div><div><span class="sm mut">待補強</span><b>${Q.worst.name} ${Q.worst.score}</b></div></div>
  <p>${Q.type.d}${Q.type.f}</p><p style="margin-top:6px"><b>下一步：</b>${Q.worst.next}</p>
  <div class="pr"><div><svg id="radar" viewBox="0 0 480 410" role="img" aria-label="六個面向的雷達圖，數字列在旁邊的表格"></svg><p class="sm mut" style="text-align:center"><span style="color:var(--ac)">━ 你的動作，平均 ${Q.avg} 分</span>　<span style="color:var(--bad)">┅ 合格線 70 分</span></p></div>
  <table><tbody>${Q.ax.map(a => `<tr><td><b>${a.name}</b>${a.low ? ' <span class="tag na" style="margin:0">可信度低</span>' : ''}<br><span class="sm mut">${a.what}${a.val}</span></td><td class="n"><b>${a.score ?? '看不出來'}</b></td></tr>`).join('')}</tbody></table></div>
  <p class="sm mut" style="margin-top:8px">這是「動作」的類型，不是比賽成績，看不到進球率和得分率。70 分代表剛好在參考範圍邊緣；揮拍速度和動作穩定用的是自訂刻度，只適合同一個人、同樣格數的影片前後比較。</p>`;
  $('radar').innerHTML = h;
}
try { $('pro').open = localStorage.getItem('pro') === '1'; } catch (e) { }
$('pro').ontoggle = () => { try { localStorage.setItem('pro', $('pro').open ? '1' : '0'); } catch (e) { } };
function renderPlan() {
  const A = S.res.results[S.cur], Q = $('level').value === 'adv' ? MotionProfile(E, S.res, A.action, S.sport) : null, P = S.plan = E.plan(A, { type: Q && !Q.few ? Q.type : null, age: $('age').value, days: $('days').value, min: $('min').value });
  const KIND = { '重點 1': 'key', '重點 2': 'key', 實作: 'play' };
  const block = b => `<li class="${KIND[b.k] || ''}"><div class="bt"><span class="bk">${b.k}</span><span class="mut sm">${b.m} 分鐘</span></div><b class="bn">${esc(b.n)}</b>${b.dose ? `<span class="dose">${b.dose}</span>` : ''}<p>${esc(b.how)}</p>${b.for ? `<p class="mut sm">${b.k === '體能' ? '加強' : '改善'}：${b.for}</p>` : ''}</li>`;
  $('planBody').innerHTML = `<h3 style="margin-top:8px">${esc(A.name)}：這 4 週只改這幾件事（${P.level}）</h3><div class="goals">${P.focus.map((f, i) => `<div><b>${i + 1}．${f.name}</b><span>現在 ${E.fmt(f)}</span><span>目標 ${E.fmtRange(f)}</span></div>`).join('')}</div>`
    + `<div class="pick noprint"><div class="seg" id="wkPick" role="group" aria-label="選第幾週">${P.weeks.map((w, i) => `<button data-w="${i}">第 ${i + 1} 週</button>`).join('')}</div><div class="seg" id="dyPick" role="group" aria-label="選第幾次">${P.weeks[0].days.map((d, i) => `<button data-d="${i}">第 ${d.day} 次</button>`).join('')}</div></div>`
    + P.weeks.map((w, i) => `<div class="week" data-w="${i}"><h3>${w.title}</h3><p class="mut">${w.goal}</p>${w.days.map((d, j) => `<div class="day" data-d="${j}"><h3>第 ${d.day} 次 <span class="mut sm">約 ${P.total} 分鐘</span></h3><ol>${d.blocks.map(block).join('')}</ol></div>`).join('')}</div>`).join('')
    + '<div class="row noprint" style="justify-content:space-between;margin-top:12px"><button id="dPrev">◀ 上一次</button><button id="dNext">下一次 ▶</button></div><p style="margin-top:14px"><b>有痛就停，不要硬撐。</b>痛超過幾天，去看醫生或物理治療師。</p>';
  showDay(S.day || 0);
}
// 畫面上只顯示選到的那一次；列印時會印出全部
function showDay(n) {
  const per = S.plan.weeks[0].days.length, all = per * S.plan.weeks.length; S.day = n = Math.max(0, Math.min(all - 1, n)); const w = Math.floor(n / per), d = n % per;
  for (const e of $('planBody').querySelectorAll('.week')) { e.classList.toggle('off', +e.dataset.w !== w); for (const q of e.querySelectorAll('.day')) q.classList.toggle('off', +q.dataset.d !== d); }
  for (const q of $('wkPick').children) q.setAttribute('aria-pressed', +q.dataset.w === w); for (const q of $('dyPick').children) q.setAttribute('aria-pressed', +q.dataset.d === d);
  $('dPrev').disabled = n === 0; $('dNext').disabled = n === all - 1;
}
$('planBody').onclick = e => {
  const t = e.target.closest('button'); if (!t) return; const per = S.plan.weeks[0].days.length, w = Math.floor(S.day / per), d = S.day % per;
  if (t.dataset.w) showDay(+t.dataset.w * per + d); else if (t.dataset.d) showDay(w * per + +t.dataset.d);
  else { showDay(S.day + (t.id === 'dNext' ? 1 : -1)); $('wkPick').scrollIntoView({ block: 'start', behavior: 'smooth' }); }
};

/* ---------- 操作 ---------- */
// 程度自己選；只有網球有 NTRP
const LEVEL = () => { try { return localStorage.getItem('level') || 'mid'; } catch (e) { return 'mid'; } };
function levels() { $('lvName').textContent = S.sport === 'tennis' ? '程度（NTRP）' : '程度'; const v = $('level').value || LEVEL(); $('level').innerHTML = Object.entries(E.LEVELS).map(([k, l]) => `<option value="${k}">${l.n}${S.sport === 'tennis' ? '（' + l.ntrp + '）' : ''}</option>`).join(''); $('level').value = E.LEVELS[v] ? v : 'mid'; }
function kinds() { levels(); const k = Object.keys(E.ACTIONS).filter(a => a.startsWith(S.sport + ':')); $('kind').innerHTML = `<option value="auto">自動判斷${S.sport === 'tennis' ? '（不含截擊）' : ''}</option>` + (S.sport === 'tennis' ? '<option value="volley">截擊（自動分正反手）</option>' : '') + k.map(a => `<option value="${a.split(':')[1]}">${E.ACTIONS[a]}</option>`).join(''); }
const styleBox = () => $('styleBox').hidden = S.sport !== 'tennis' || /^(serve|v)/.test($('kind').value);
$('sport').onclick = e => { const s = e.target.dataset.s; if (!s || S.busy) return; S.sport = s; for (const b of $('sport').children) b.setAttribute('aria-pressed', b === e.target); kinds(); styleBox(); S.del = []; S.add = []; S.styles = []; if (S.raw.length) compute(true); };
$('file').onchange = e => { const f = e.target.files[0]; if (f) openVideo(f); e.target.value = ''; };
$('bRun').onclick = run; $('bStop').onclick = () => S.cancel = true;
for (const i of ['kind', 'hand', 'slow', 'style']) $(i).onchange = () => { styleBox(); if (i === 'style') { S.styles = []; if (!S.busy) compute(true); return; } S.del = []; S.add = []; S.styles = []; if (!S.busy) compute(true); };
for (const i of ['age', 'days', 'min']) $(i).onchange = () => { if (i === 'days') S.day = 0; if (S.res) renderPlan(); };
view.onclick = e => { if (S.res || S.busy || !S.people.length) return; const b = view.getBoundingClientRect(), x = (e.clientX - b.left) / b.width * view.width, y = (e.clientY - b.top) / b.height * view.height; let k = -1, a = 1e12; S.people.forEach((p, i) => { if (x > p.x && x < p.x + p.w && y > p.y && y < p.y + p.h && p.w * p.h < a) { a = p.w * p.h; k = i; } }); if (k >= 0) { S.who = k; seek(S.pickT).then(() => { draw(); enable(true); }); } };
const go = t => { stop(); return seek(t).then(() => draw()); };
$('time').oninput = e => { if (!S.busy) go(+e.target.value); };
$('time').onchange = () => { if (!S.res && !S.raw.length && Math.abs(S.video.currentTime - S.pickT) > 0.3) detect(); };
$('bBack').onclick = () => go(S.video.currentTime - 1 / S.fps); $('bFwd').onclick = () => go(S.video.currentTime + 1 / S.fps);
$('bPlay').onclick = () => { const v = S.video; if (S.busy) return; if (!v.paused) return stop(); keyGen++; v.playbackRate = +$('rate').value; if (v.currentTime > v.duration - 0.05) v.currentTime = 0; v.play(); $('bPlay').textContent = '暫停'; const loop = () => { draw(); if (!v.paused && !v.ended) requestAnimationFrame(loop); else $('bPlay').textContent = '播放'; }; loop(); };
$('rate').onchange = e => { if (S.video) S.video.playbackRate = +e.target.value; };
$('repList').onclick = e => { if (e.target.id === 'bDel') { const r = rep(); if (S.res.reps.length < 2) return say('只剩一次動作，不能再刪。', true); S.del.push(r.tc); S.add = S.add.filter(t => Math.abs(t - r.tc) > 0.4); return compute(true); } const n = +e.target.dataset.rep; if (!n) return; S.rep = n; const k = S.res.results.findIndex(a => a.reps.some(r => r.no === n)); if (k >= 0) S.cur = k; render(true); };
$('level').onchange = () => { const v = $('level').value; try { localStorage.setItem('level', v); } catch (e) { } if (v === 'adv') $('pro').open = true; if (S.res && !S.busy) compute(false); };
$('repStyle').onchange = e => { const r = rep(); if (!r || S.busy) return; const t = r.tc; S.styles = S.styles.filter(x => Math.abs(x.t - t) > 0.3); S.styles.push({ t, s: e.target.value }); compute(false); const q = S.res.reps.find(x => Math.abs(x.tc - t) < 0.1); if (q) { S.rep = q.no; S.cur = Math.max(0, S.res.results.findIndex(a => a.reps.includes(q))); render(true); } };
$('bAdd').onclick = () => { if (S.busy || !S.raw.length) return; const t = S.video.currentTime / slow(), n = S.res ? S.res.reps.length : 0; S.del = S.del.filter(d => Math.abs(d - t) > 0.4); S.add.push(t); compute(true); const q = S.res && S.res.reps.find(x => Math.abs(x.tc - t) < 0.4); if (q) { S.rep = q.no; S.cur = Math.max(0, S.res.results.findIndex(a => a.reps.includes(q))); render(true); } else { S.add.pop(); if (n) compute(true); say('這一刻前後的畫面不夠，補不上。請停在擊球或出手的瞬間再試。', true); } };
$('acts').onclick = e => { const i = e.target.dataset.act; if (i === undefined) return; S.cur = +i; S.rep = S.res.results[S.cur].reps[0].no; render(true); };
$('keys').onclick = e => { if (e.target.dataset.t) { keyGen++; go(+e.target.dataset.t); view.scrollIntoView({ block: 'center', behavior: 'smooth' }); } };
$('keys').onkeydown = e => { if (e.key === 'Enter' && e.target.dataset.t) e.target.click(); };
let mv = false; $('chain').onpointermove = $('chain').onclick = async e => { if (!S.res || mv) return; mv = true; keyGen++; const b = $('chain').getBoundingClientRect(), x = e.clientX - b.left, t = ch.a + (x - ch.x0) / (ch.x1 - ch.x0) * (ch.b - ch.a); if (t >= ch.a && t <= ch.b) await go(t * slow()); mv = false; };
$('bCopy').onclick = async () => { const t = E.planText(S.res.results[S.cur], S.plan); try { await navigator.clipboard.writeText(t); } catch (e) { const a = document.createElement('textarea'); a.value = t; document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); } $('bCopy').textContent = '已複製'; setTimeout(() => $('bCopy').textContent = '複製文字', 1500); };
// 電腦用列印畫面；手機直接做出 PDF 檔，存到「下載」或用分享傳出去
const LINE = /\bLine\//i.test(navigator.userAgent), pdfMsg = t => { $('pdfMsg').textContent = t; $('pdfMsg').hidden = !t; };
const pdfFile = () => { const A = S.res.results[S.cur], d = new Date(), p = n => String(n).padStart(2, '0'); return new File([MotionPDF(A, S.plan, E)], `姿勢分析_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.pdf`, { type: 'application/pdf' }); };
function savePdf(f) { const a = document.createElement('a'), u = URL.createObjectURL(f); a.href = u; a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); pdfMsg(LINE ? 'LINE 裡面的瀏覽器不能存檔。請按右上角選單，選「用其他瀏覽器開啟」，再重新分析一次。' : `PDF 已送出下載：${f.name}。到手機的「我的檔案」→「下載」就找得到。`); }
const pdfDo = async fn => { pdfMsg('正在做 PDF…'); await sleep(30); try { await fn(pdfFile()); } catch (e) { pdfMsg('PDF 沒有做成功，請先用「複製文字」。（' + e.message + '）'); } };
if (PHONE) $('bPrint').textContent = '存 PDF';
try { $('bShare').hidden = !(PHONE && navigator.canShare && navigator.canShare({ files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] })); } catch (e) { }
$('bPrint').onclick = () => PHONE ? pdfDo(savePdf) : print();
$('bShare').onclick = () => pdfDo(async f => { try { await navigator.share({ files: [f], title: '運動姿勢分析' }); pdfMsg(''); } catch (e) { if (e.name === 'AbortError') pdfMsg(''); else savePdf(f); } });
addEventListener('resize', () => { if (S.res) { drawChain(); draw(); } });
// 安裝成 App、離線可用（要放在網站上才有；雙擊檔案開啟時略過）
if ('serviceWorker' in navigator && /^http/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => { });
let ask2 = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask2 = e; $('bInstall').hidden = false; });
$('bInstall').onclick = async () => { if (!ask2) return; ask2.prompt(); await ask2.userChoice; ask2 = null; $('bInstall').hidden = true; };
addEventListener('visibilitychange', () => { if (!document.hidden && S.busy && !$('bStop').hidden) awake(true); });
kinds(); styleBox(); window.__motion = { S, openVideo, run, compute };
})();
