/* 直接做出 PDF 檔：先把菜單畫成一頁一頁的圖，再包成 PDF。手機瀏覽器常常不能列印，所以不靠列印功能 */
(() => {
'use strict';
const W = 1240, H = 1754, M = 80, FONT = '"Noto Sans TC","Microsoft JhengHei","PingFang TC","Noto Sans CJK TC",sans-serif';
function pages(A, P, E) {
  const out = []; let c, x, y;
  const page = () => { c = document.createElement('canvas'); c.width = W; c.height = H; x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.textBaseline = 'top'; out.push(c); y = M; };
  const font = (z, b) => { x.font = `${b ? 700 : 400} ${z}px ${FONT}`; };
  // 中文逐字斷行，標點不放在行首
  const wrap = (t, z, b, w) => { font(z, b); const L = []; let l = ''; for (const ch of String(t)) { if (l && x.measureText(l + ch).width > w && !'，。、；：！？）」'.includes(ch)) { L.push(l); l = ch; } else l += ch; } if (l) L.push(l); return L; };
  const text = (t, z, b, col, left = M, w = W - 2 * M) => { for (const l of wrap(t, z, b, w)) { if (y + z * 1.5 > H - M) page(); font(z, b); x.fillStyle = col; x.fillText(l, left, y); y += z * 1.5; } };
  const box = (rows, bg, line) => { // rows：[文字, 大小, 粗體, 顏色]
    const w = W - 2 * M - 48, R = rows.map(q => ({ q, L: wrap(q[0], q[1], q[2], w) })), h = R.reduce((a, q) => a + q.L.length * q.q[1] * 1.45, 0) + 28; if (y + h > H - M) page();
    x.fillStyle = bg; x.strokeStyle = line; x.lineWidth = 2; x.beginPath(); if (x.roundRect) x.roundRect(M, y, W - 2 * M, h, 14); else x.rect(M, y, W - 2 * M, h); x.fill(); x.stroke();
    let v = y + 16; for (const { q, L } of R) for (const l of L) { font(q[1], q[2]); x.fillStyle = q[3]; x.fillText(l, M + 24, v); v += q[1] * 1.45; } y += h + 14;
  };
  const TX = '#17211d', MU = '#56645e', COL = { '重點 1': ['#fff3d1', '#e8c25a', '#8a5a00'], '重點 2': ['#fff3d1', '#e8c25a', '#8a5a00'], 實作: ['#e3effa', '#a9c9e8', '#1d5c96'] };
  page(); text('運動姿勢分析報告', 44, 1, TX); text(`${A.name}　${P.level}程度　${new Date().toLocaleDateString('zh-TW')}`, 28, 0, MU); y += 16;
  text('這 4 週要改的重點', 32, 1, TX); y += 6; P.focus.forEach((f, i) => box([[`${i + 1}．${f.name}`, 28, 1, '#b3341f'], [`現在 ${E.fmt(f)}　目標 ${E.fmtRange(f)}`, 25, 0, TX], ...(f.fix ? [['怎麼改：' + f.fix, 25, 0, TX]] : [])], '#fbe6e1', '#eeb9ae'));
  y += 10; text('做得好的地方', 32, 1, TX); y += 6; if (A.strong.length) box(A.strong.slice(0, 4).map(i => [`${i.name}：${E.fmt(i)}`, 25, 0, TX]), '#e2f3ea', '#a9d6bd'); else text('這次沒有明顯落在參考範圍內的項目。', 25, 0, MU);
  y += 10; text('參考範圍是一般教學常用的標準，不是醫學建議，也不能取代教練。有痛就停，痛超過幾天去看醫生或物理治療師。', 23, 0, MU);
  for (const w of P.weeks) { page(); text(w.title, 38, 1, '#0b6b4f'); text(w.goal, 26, 0, MU); y += 10;
    for (const d of w.days) { if (y > H - 420) page(); text(`第 ${d.day} 次（約 ${P.total} 分鐘）`, 30, 1, TX); y += 4; for (const b of d.blocks) { const k = COL[b.k] || ['#fff', '#d9dfdc', MU]; box([[`${b.k}・${b.m} 分鐘${b.for ? '・' + b.for : ''}`, 21, 1, k[2]], [b.n + (b.dose ? '　' + b.dose : ''), 27, 1, TX], [b.how, 23, 0, TX]], k[0], k[1]); } y += 14; } }
  out.forEach((q, i) => { const g = q.getContext('2d'); g.font = `400 20px ${FONT}`; g.fillStyle = MU; g.textAlign = 'center'; g.fillText(`${i + 1} / ${out.length}`, W / 2, H - 50); }); return out;
}
function build(C) {
  const enc = new TextEncoder(), parts = [], off = []; let n = 0; const put = q => { const b = typeof q === 'string' ? enc.encode(q) : q; parts.push(b); n += b.length; }, obj = (i, f) => { off[i] = n; put(`${i} 0 obj\n`); f(); put('\nendobj\n'); };
  put('%PDF-1.4\n'); obj(1, () => put('<</Type/Catalog/Pages 2 0 R>>')); obj(2, () => put(`<</Type/Pages/Count ${C.length}/Kids[${C.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`));
  C.forEach((c, i) => {
    const a = 3 + i * 3, jpg = Uint8Array.from(atob(c.toDataURL('image/jpeg', 0.85).split(',')[1]), q => q.charCodeAt(0)), draw = 'q 595 0 0 842 0 0 cm /I Do Q';
    obj(a, () => put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${a + 2} 0 R>>>>/Contents ${a + 1} 0 R>>`)); obj(a + 1, () => put(`<</Length ${draw.length}>>stream\n${draw}\nendstream`));
    obj(a + 2, () => { put(`<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>stream\n`); put(jpg); put('\nendstream'); }); c.width = c.height = 0;
  });
  const at = n, N = off.length; put(`xref\n0 ${N}\n0000000000 65535 f \n${off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${N}/Root 1 0 R>>\nstartxref\n${at}\n%%EOF`); return new Blob(parts, { type: 'application/pdf' });
}
window.MotionPDF = (A, P, E) => build(pages(A, P, E));
})();
