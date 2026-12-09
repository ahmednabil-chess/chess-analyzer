/* ============ core: board, engine, navigation ============ */
'use strict';

var PIECE_AR = { p: 'بيدق', n: 'حصان', b: 'فيل', r: 'رخ', q: 'وزير', k: 'ملك' };
var FILES = 'abcdefgh';
var VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

var S = {
  moves: [],      /* verbose moves of the game */
  ply: 0,         /* current ply, 0 = start position */
  positions: [],  /* FEN after each ply, positions[0] = start */
  labels: [],     /* per ply: label object */
  cache: {},      /* fen -> { score, best, second, depth } */
  orientation: 'w'
};

var cur = new Chess();
S.positions = [cur.fen()];

var selected = null, legalMoves = [], best = null, pending = null, deepList = [], deepMode = false;

var engine = null, engineOk = false, busy = false, queue = [], active = null, watchdog = null;

var MOVETIME = 900, DEEPTIME = 3500, REVIEWTIME = 650;

function $(id) { return document.getElementById(id); }
var boardEl = $('board'), turnEl = $('turn'), depthEl = $('depth'),
    bestMain = $('bestMain'), bestSub = $('bestSub'), bestLabel = $('bestLabel'),
    bestListEl = $('bestList'), chipEl = $('chip'), barFill = $('barFill'),
    promoEl = $('promo'), statusEl = $('status'), undoBtn = $('undo'),
    badgeEl = $('badge'), badgeDelta = $('badgeDelta'), badgeRow = $('badgeRow'),
    stripEl = $('strip'), plyInfoEl = $('plyinfo'), accEl = $('acc'),
    accWEl = $('accW'), accBEl = $('accB'), accNoteEl = $('accNote'), progEl = $('prog');

/* ---------------- board ---------------- */

function squares() {
  var ranks = [8, 7, 6, 5, 4, 3, 2, 1], files = FILES.split('');
  if (S.orientation === 'b') { ranks.reverse(); files.reverse(); }
  var out = [];
  for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++)
    out.push({ sq: files[f] + ranks[r], file: files[f], rank: ranks[r], row: r, col: f });
  return out;
}

function render() {
  var last = S.ply > 0 ? S.moves[S.ply - 1] : null;
  var targets = {};
  for (var i = 0; i < legalMoves.length; i++) targets[legalMoves[i].to] = legalMoves[i];

  var html = '', list = squares();
  for (var k = 0; k < list.length; k++) {
    var cell = list[k], sq = cell.sq;
    var isLight = ((FILES.indexOf(cell.file) + cell.rank) % 2 === 0);
    var cls = 'sq ' + (isLight ? 'lt' : 'dk');
    if (last && (last.from === sq || last.to === sq)) cls += ' last';
    if (selected === sq) cls += ' sel';
    if (best && (best.from === sq || best.to === sq)) cls += ' best';
    var piece = cur.get(sq), inner = '';
    if (piece) inner += '<svg class="pc" viewBox="0 0 45 45" aria-hidden="true"><use href="#' + piece.color + piece.type.toUpperCase() + '"></use></svg>';
    if (targets[sq]) inner += piece ? '<span class="capring"></span>' : '<span class="dot"></span>';
    if (cell.row === 7) inner += '<span class="co f">' + cell.file + '</span>';
    if (cell.col === 0) inner += '<span class="co r">' + cell.rank + '</span>';
    html += '<div class="' + cls + '" data-sq="' + sq + '">' + inner + '</div>';
  }
  boardEl.innerHTML = html;
  undoBtn.disabled = S.ply === 0;
}

function updateStatus() {
  var t = cur.turn() === 'w' ? 'الأبيض' : 'الأسود';
  turnEl.innerHTML = 'الدور: <b>' + t + '</b>';
  if (cur.isCheckmate()) statusEl.textContent = 'كش مات — ' + (cur.turn() === 'w' ? 'الأسود كسب' : 'الأبيض كسب');
  else if (cur.isStalemate()) statusEl.textContent = 'تعادل — مفيش نقلات سليمة';
  else if (cur.isDraw()) statusEl.textContent = 'تعادل';
  else if (cur.isCheck()) statusEl.textContent = 'كش!';
  else statusEl.textContent = '';
}

/* ---------------- eval display ---------------- */

function sideToMove(fen) { return fen.split(' ')[1]; }

function negScore(sc) {
  if (!sc) return null;
  return typeof sc.mate === 'number' ? { mate: -sc.mate } : { cp: -sc.cp };
}

function winPct(sc) {
  if (!sc) return 50;
  if (typeof sc.mate === 'number') return sc.mate > 0 ? 100 : 0;
  var cp = Math.max(-1500, Math.min(1500, sc.cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

function showEval(score, fen) {
  if (!score || !fen) { chipEl.textContent = '—'; chipEl.className = 'chip'; barFill.style.width = '50%'; return; }
  var turn = sideToMove(fen), whiteMate = null, cpWhite = null;
  if (typeof score.mate === 'number') whiteMate = turn === 'w' ? score.mate : -score.mate;
  else cpWhite = turn === 'w' ? score.cp : -score.cp;
  var label, pct;
  if (whiteMate !== null) { label = (whiteMate > 0 ? '+M' : '-M') + Math.abs(whiteMate); pct = whiteMate > 0 ? 100 : 0; }
  else { var p = cpWhite / 100; label = (p > 0 ? '+' : '') + p.toFixed(2); pct = winPct({ cp: cpWhite }); }
  chipEl.textContent = label;
  chipEl.className = 'chip' + (whiteMate !== null ? (whiteMate > 0 ? ' up' : ' down') : (cpWhite > 20 ? ' up' : cpWhite < -20 ? ' down' : ''));
  barFill.style.width = Math.max(3, Math.min(97, pct)).toFixed(1) + '%';
}

function describeMove(m) {
  if (!m) return '';
  if (m.san === 'O-O') return 'تبييت قصير';
  if (m.san === 'O-O-O') return 'تبييت طويل';
  var s = 'ال' + (PIECE_AR[m.piece] || '');
  s += m.captured ? ' ياخد على ' + m.to : ' يروح لـ ' + m.to;
  if (m.promotion) s += ' ويترقّى إلى ال' + PIECE_AR[m.promotion];
  return s;
}

function moveFromUci(fen, uci) {
  if (!uci || uci === '(none)') return null;
  try {
    var t = new Chess(fen);
    return t.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
  } catch (e) { return null; }
}

/* ---------------- engine ---------------- */

function bootEngine() {
  try {
    var glue = document.getElementById('sf-glue').textContent;
    var b64 = document.getElementById('sf-wasm').textContent.replace(/\s+/g, '');
    var src = 'self.__B64="' + b64 + '";'
      + 'self.__BYTES=Uint8Array.from(atob(self.__B64),function(c){return c.charCodeAt(0)});self.__B64=null;'
      + 'self.fetch=function(){return Promise.resolve(new Response(self.__BYTES,{headers:{"Content-Type":"application/wasm"}}));};'
      + glue;
    engine = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    engine.onmessage = function (e) { handleLine(String(e.data)); };
    engine.onerror = function () { engineOk = false; depthEl.textContent = 'المحرك مش شغال'; };
    engine.postMessage('uci');
  } catch (err) {
    engineOk = false;
    depthEl.textContent = 'المحرك مش شغال';
    bestSub.textContent = 'المتصفح ده مش قادر يشغّل المحرك.';
  }
}

function handleLine(line) {
  if (line === 'uciok') {
    engine.postMessage('setoption name Threads value 1');
    engine.postMessage('setoption name Hash value 32');
    engineOk = true;
    pump();
    return;
  }
  if (!active) return;
  if (line.indexOf('info') === 0) {
    if (line.indexOf(' pv ') === -1) return;
    var d = /depth (\d+)/.exec(line);
    var mp = /multipv (\d+)/.exec(line);
    var sc = /score (cp|mate) (-?\d+)/.exec(line);
    var idx = mp ? parseInt(mp[1], 10) : 1;
    var uci = line.split(' pv ')[1].trim().split(/\s+/)[0];
    var score = sc ? (sc[1] === 'mate' ? { mate: parseInt(sc[2], 10) } : { cp: parseInt(sc[2], 10) }) : null;
    active.buf[idx] = { depth: d ? parseInt(d[1], 10) : 0, score: score, uci: uci };
    if (idx === 1 && active.live && active.fen === cur.fen()) {
      depthEl.textContent = 'عمق ' + (d ? d[1] : '');
      if (score) showEval(score, active.fen);
    }
    return;
  }
  if (line.indexOf('bestmove') === 0) finishSearch(line.split(/\s+/)[1]);
}

function enqueue(task) {
  queue.push(task);
  pump();
}

function pump() {
  if (busy || !engineOk) return;
  var t = queue.shift();
  if (!t) return;
  busy = true;
  active = { task: t, buf: {}, fen: t.fen, live: !!t.live };
  engine.postMessage('setoption name MultiPV value ' + (t.multipv || 2));
  engine.postMessage('position fen ' + t.fen);
  engine.postMessage('go movetime ' + t.time);
  clearTimeout(watchdog);
  watchdog = setTimeout(function () { finishSearch(null); }, t.time + 1800);
}

function finishSearch(bm) {
  if (!active) return;
  clearTimeout(watchdog);
  var a = active;
  active = null;
  busy = false;
  var info = a.buf[1] || null;
  var res = {
    fen: a.fen,
    score: info ? info.score : null,
    best: (info && info.uci) || bm,
    second: a.buf[2] ? a.buf[2].score : null,
    depth: info ? info.depth : 0,
    live: a.live
  };
  res.lines = [a.buf[1], a.buf[2], a.buf[3]].filter(function (x) { return !!x; });
  if (res.score) S.cache[a.fen] = res;
  if (a.task.cb) a.task.cb(res);
  if (typeof onSearchDone === 'function') onSearchDone(res);
  pump();
}

function requestAnalysis(fen, time, multipv, cb, live) {
  enqueue({ fen: fen, time: time, multipv: multipv, cb: cb, live: live });
}

/* ---------------- navigation ---------------- */

function goTo(ply) {
  if (ply < 0) ply = 0;
  if (ply > S.moves.length) ply = S.moves.length;
  S.ply = ply;
  cur = new Chess(S.positions[ply]);
  selected = null; legalMoves = []; best = null; deepList = [];
  bestListEl.className = 'deeplist';
  bestListEl.innerHTML = '';
  render(); updateStatus(); refreshChrome(); showCurrent();
}

function showCurrent() {
  var fen = cur.fen();
  var c = S.cache[fen];
  bestMain.textContent = '…';
  bestSub.textContent = '';
  if (cur.isGameOver()) {
    best = null;
    bestLabel.textContent = 'المباراة خلصت';
    bestMain.textContent = '—';
    bestSub.textContent = cur.isCheckmate() ? 'كش مات' : 'تعادل';
    depthEl.textContent = 'خلصت';
    if (cur.isCheckmate()) {
      var whiteWins = cur.turn() === 'b';
      chipEl.textContent = whiteWins ? '+M' : '-M';
      chipEl.className = 'chip ' + (whiteWins ? 'up' : 'down');
      barFill.style.width = whiteWins ? '97%' : '3%';
    } else {
      chipEl.textContent = '½';
      chipEl.className = 'chip';
      barFill.style.width = '50%';
    }
    render();
    return;
  }
  if (c && c.best) applyBest(c);
  else requestAnalysis(fen, MOVETIME, 2, function (res) { if (cur.fen() === res.fen) applyBest(res); }, true);
}

function applyBest(res) {
  if (!res || !res.best) { bestMain.textContent = '—'; bestSub.textContent = 'مفيش نقلة'; render(); return; }
  var m = moveFromUci(res.fen, res.best);
  if (!m) { bestMain.textContent = '—'; render(); return; }
  best = { from: m.from, to: m.to };
  bestLabel.textContent = sideToMove(res.fen) === 'w' ? 'أحسن نقلة للأبيض:' : 'أحسن نقلة للأسود:';
  bestMain.textContent = m.san;
  bestSub.textContent = describeMove(m);
  depthEl.textContent = 'عمق ' + Math.min(res.depth || 0, 99);
  if (res.score) showEval(res.score, res.fen);
  render();
}

function playMove(from, to, promotion) {
  var trial = new Chess(cur.fen()), m;
  try { trial.move({ from: from, to: to, promotion: promotion }); } catch (e) { return; }
  if (S.ply < S.moves.length) {           /* new move after stepping back: cut the tail */
    S.moves = S.moves.slice(0, S.ply);
    S.positions = S.positions.slice(0, S.ply + 1);
    S.labels = S.labels.slice(0, S.ply);
  }
  try { m = cur.move({ from: from, to: to, promotion: promotion }); } catch (e) { return; }
  S.moves.push(m);
  S.positions.push(cur.fen());
  S.ply = S.moves.length;
  selected = null; legalMoves = []; best = null;
  bestListEl.className = 'deeplist';
  bestListEl.innerHTML = '';
  bestMain.textContent = '…';
  render(); updateStatus(); refreshChrome(); showCurrent();
}

function onSquare(sq) {
  if (pending) return;
  if (selected) {
    var found = null;
    for (var i = 0; i < legalMoves.length; i++) if (legalMoves[i].to === sq) { found = legalMoves[i]; break; }
    if (found) {
      if (found.promotion) { askPromotion(found.from, found.to); return; }
      playMove(found.from, found.to);
      return;
    }
  }
  var piece = cur.get(sq);
  if (piece && piece.color === cur.turn()) { selected = sq; legalMoves = cur.moves({ square: sq, verbose: true }); }
  else { selected = null; legalMoves = []; }
  render();
}

function askPromotion(from, to) {
  pending = { from: from, to: to };
  var color = cur.turn(), types = ['q', 'r', 'b', 'n'], html = '';
  for (var i = 0; i < types.length; i++)
    html += '<button data-p="' + types[i] + '"><svg viewBox="0 0 45 45"><use href="#' + color + types[i].toUpperCase() + '"></use></svg></button>';
  html += '<button class="pcanc">إلغاء</button>';
  promoEl.innerHTML = html;
  promoEl.classList.remove('hidden');
}

promoEl.addEventListener('click', function (e) {
  var btn = e.target.closest('button');
  if (!btn || !pending) return;
  var p = btn.getAttribute('data-p'), from = pending.from, to = pending.to;
  promoEl.classList.add('hidden');
  pending = null;
  if (p) playMove(from, to, p);
  else { selected = null; legalMoves = []; render(); }
});

boardEl.addEventListener('click', function (e) {
  var el = e.target.closest('.sq');
  if (el) onSquare(el.getAttribute('data-sq'));
});

undoBtn.addEventListener('click', function () { if (S.ply > 0) goTo(S.ply - 1); });
$('first').addEventListener('click', function () { goTo(0); });
$('prev').addEventListener('click', function () { goTo(S.ply - 1); });
$('next').addEventListener('click', function () { goTo(S.ply + 1); });
$('last').addEventListener('click', function () { goTo(S.moves.length); });

$('reset').addEventListener('click', function () {
  S.moves = []; S.positions = [new Chess().fen()]; S.labels = []; S.ply = 0;
  cur = new Chess(); S.orientation = 'w';
  goTo(0);
  if (typeof onGameReset === 'function') onGameReset();
});

$('flip').addEventListener('click', function () {
  S.orientation = S.orientation === 'w' ? 'b' : 'w';
  render();
});

$('deep').addEventListener('click', function () {
  if (!engineOk) return;
  var fen = cur.fen();
  bestListEl.className = 'deeplist';
  bestListEl.innerHTML = '';
  requestAnalysis(fen, DEEPTIME, 3, function (res) {
    if (cur.fen() !== res.fen) return;
    if (res.score) applyBest(res);
    showDeep(res);
  }, false);
});

function showDeep(res) {
  var html = '', n = 0;
  var lines = res.lines || [];
  for (var i = 0; i < lines.length; i++) {
    var L = lines[i], mm = moveFromUci(res.fen, L.uci);
    if (!mm) continue;
    n++;
    html += '<li><span class="n">' + n + '</span><span class="mv">' + mm.san + '</span>'
      + '<span class="ds">' + describeMove(mm) + '</span>'
      + '<span class="n" style="margin-right:auto;color:#9aa4b2;direction:ltr">' + scoreText(L.score, res.fen) + '</span></li>';
  }
  if (html) { bestListEl.innerHTML = html; bestListEl.className = 'deeplist on'; }
}

function scoreText(score, fen) {
  if (!score) return '';
  var turn = sideToMove(fen);
  if (typeof score.mate === 'number') {
    var wm = turn === 'w' ? score.mate : -score.mate;
    return wm > 0 ? 'مات في ' + wm : 'مات عليك في ' + Math.abs(wm);
  }
  var cp = turn === 'w' ? score.cp : -score.cp;
  return (cp > 0 ? '+' : '') + (cp / 100).toFixed(2);
}

/* chrome = strip, badge, accuracy (filled in by the review layer) */
function refreshChrome() {
  if (typeof renderStrip === 'function') renderStrip();
  if (typeof renderBadge === 'function') renderBadge();
  if (typeof renderAccuracy === 'function') renderAccuracy();
  plyInfoEl.textContent = S.ply === 0 ? 'البداية' : 'نقلة ' + Math.ceil(S.ply / 2) + ' من ' + Math.ceil(S.moves.length / 2);
}

/* ---------------- import dialog ---------------- */

var importModal = $('importModal');
$('importBtn').addEventListener('click', function () { importModal.classList.remove('hidden'); $('pgnErr').textContent = ''; });
$('closeImport').addEventListener('click', function () { importModal.classList.add('hidden'); });
$('pgnFile').addEventListener('change', function (e) {
  var f = e.target.files && e.target.files[0];
  if (!f) return;
  var r = new FileReader();
  r.onload = function () { $('pgnText').value = String(r.result || ''); };
  r.readAsText(f);
});
$('loadPgn').addEventListener('click', function () {
  var txt = $('pgnText').value.trim();
  if (!txt) { $('pgnErr').textContent = 'مفيش نص PGN.'; return; }
  var err = loadPgnText(txt);
  if (err) { $('pgnErr').textContent = err; return; }
  importModal.classList.add('hidden');
});

goTo(0);
bootEngine();
/* ============ review layer: PGN import, move labels, accuracy ============ */

var LABELS = {
  brilliant:  { ar: 'بريليانت',   color: '#26c2a3', mark: '!!' },
  great:      { ar: 'جريت',       color: '#749bbf', mark: '!' },
  best:       { ar: 'أفضل نقلة',  color: '#81b64c', mark: '' },
  excellent:  { ar: 'ممتازة',     color: '#a3c45a', mark: '' },
  good:       { ar: 'جيدة',       color: '#95bb4a', mark: '' },
  inaccuracy: { ar: 'عدم دقة',    color: '#f7c631', mark: '' },
  mistake:    { ar: 'غلطة',       color: '#ffa459', mark: '' },
  blunder:    { ar: 'غلطة كبيرة', color: '#fa412d', mark: '' }
};

var review = { running: false, i: 0 };

/* ---------- PGN ---------- */

function loadPgnText(txt) {
  var g = new Chess(), moves;
  try {
    g.loadPgn(txt, { strict: false });
    moves = g.history({ verbose: true });
  } catch (e) {
    return 'مش قادر أقرا الـ PGN: ' + (e && e.message ? e.message : 'صيغة غير مفهومة');
  }
  if (!moves || !moves.length) return 'الـ PGN مفيهوش نقلات.';

  var t = new Chess(), positions = [t.fen()];
  for (var i = 0; i < moves.length; i++) {
    t.move({ from: moves[i].from, to: moves[i].to, promotion: moves[i].promotion });
    positions.push(t.fen());
  }
  S.moves = moves;
  S.positions = positions;
  S.labels = [];
  S.cache = {};
  S.orientation = 'w';
  goTo(0);
  startReview();
  return null;
}

/* ---------- background review pass ---------- */

function startReview() {
  review.running = true;
  review.i = 0;
  progEl.classList.remove('hidden');
  updateProg();
  setTimeout(stepReview, 0);
}

function stopReview() { review.running = false; progEl.classList.add('hidden'); }

function updateProg() {
  progEl.textContent = review.running ? 'بقيّم النقلات ' + Math.min(review.i, S.positions.length) + '/' + S.positions.length : '';
}

function stepReview() {
  if (!review.running) return;
  if (review.i >= S.positions.length) {
    review.running = false;
    updateProg();
    progEl.classList.add('hidden');
    recomputeLabels();
    return;
  }
  var fen = S.positions[review.i];
  if (S.cache[fen]) { review.i++; updateProg(); setTimeout(stepReview, 0); return; }
  updateProg();
  requestAnalysis(fen, REVIEWTIME, 2, function () {
    review.i++;
    updateProg();
    setTimeout(stepReview, 0);
  }, false);
}

/* ---------- classification ---------- */

function scoreAt(fen) {
  var g = new Chess(fen);
  if (g.isCheckmate()) return { mate: 0 };
  if (g.isStalemate() || g.isDraw()) return { cp: 0 };
  var c = S.cache[fen];
  return c && c.score ? c.score : null;
}

function cpValue(sc) {
  if (!sc) return null;
  if (typeof sc.mate === 'number') return sc.mate > 0 ? 1200 : -1200;
  return sc.cp;
}

function sacrificeAt(ply) {
  var m = S.moves[ply - 1];
  if (!m || m.piece === 'k') return false;
  var g = new Chess(S.positions[ply]);
  var sq = m.to, piece = g.get(sq);
  if (!piece || VAL[piece.type] < 3) return false;
  var opp = piece.color === 'w' ? 'b' : 'w';
  var att = g.attackers(sq, opp) || [];
  var def = g.attackers(sq, piece.color) || [];
  if (!att.length) return false;
  var cheapest = 99;
  for (var i = 0; i < att.length; i++) {
    var p = g.get(att[i]);
    if (p) cheapest = Math.min(cheapest, VAL[p.type] || 99);
  }
  if (def.length && cheapest >= VAL[piece.type]) return false;
  return true;
}

function computeLabel(ply) {
  var m = S.moves[ply - 1];
  if (!m) return null;
  var fenBefore = S.positions[ply - 1], fenAfter = S.positions[ply];
  var scB = scoreAt(fenBefore), scA = scoreAt(fenAfter);
  var cB = S.cache[fenBefore];
  if (!scB || !scA || !cB || !cB.best) return null;

  var wBefore = winPct(scB);
  var wAfter = 100 - winPct(scA);
  var drop = Math.max(0, wBefore - wAfter);
  var played = m.from + m.to + (m.promotion || '');
  var isBest = played === cB.best;

  var key;
  var mates = new Chess(fenAfter).isCheckmate();
  if (isBest) {
    if (mates) key = 'best';
    else if (sacrificeAt(ply) && wAfter >= 45) key = 'brilliant';
    else if (cB.second && (wBefore - winPct(cB.second)) >= 15) key = 'great';
    else key = 'best';
  } else if (drop < 5) key = 'excellent';
  else if (drop < 10) key = 'good';
  else if (drop < 20) key = 'inaccuracy';
  else if (drop < 30) key = 'mistake';
  else key = 'blunder';

  var cpB = cpValue(scB), cpA = cpValue(scA);
  var cpLoss = Math.max(0, (cpB === null || cpA === null) ? 0 : cpB + cpA);

  return { key: key, drop: drop, cpLoss: cpLoss, best: cB.best, san: m.san, ply: ply };
}

function recomputeLabels() {
  var out = [], changed = false;
  for (var i = 1; i <= S.moves.length; i++) {
    var L = computeLabel(i);
    out.push(L);
    if (!!L !== !!S.labels[i - 1]) changed = true;
  }
  S.labels = out;
  refreshChrome();
}

function onSearchDone() { recomputeLabels(); }

/* ---------- accuracy ---------- */

function moveAccuracy(drop) {
  var a = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, a));
}

function renderAccuracy() {
  var wSum = 0, wN = 0, bSum = 0, bN = 0, scored = 0;
  for (var i = 0; i < S.labels.length; i++) {
    var L = S.labels[i];
    if (!L) continue;
    scored++;
    var acc = moveAccuracy(L.drop);
    if (i % 2 === 0) { wSum += acc; wN++; } else { bSum += acc; bN++; }
  }
  if (scored < 2) { accEl.classList.add('hidden'); return; }
  accEl.classList.remove('hidden');
  accWEl.textContent = wN ? Math.round(wSum / wN) + '%' : '—';
  accBEl.textContent = bN ? Math.round(bSum / bN) + '%' : '—';
  accNoteEl.textContent = 'محسوبة على ' + scored + ' نقلة من ' + S.moves.length;
}

/* ---------- chrome ---------- */

function renderBadge() {
  var L = S.ply > 0 ? S.labels[S.ply - 1] : null;
  if (!L) { badgeRow.classList.add('hidden'); return; }
  var d = LABELS[L.key];
  badgeRow.classList.remove('hidden');
  badgeEl.textContent = d.ar + (d.mark ? ' ' + d.mark : '');
  badgeEl.style.background = d.color;
  var loss = (L.cpLoss / 100);
  badgeDelta.textContent = loss > 0.05 ? 'خسر ' + loss.toFixed(1) : 'من غير خسارة';
  badgeDelta.style.color = d.color;
}

function renderStrip() {
  if (!S.moves.length) { stripEl.classList.add('hidden'); return; }
  stripEl.classList.remove('hidden');
  var html = '';
  for (var i = 0; i < S.moves.length; i++) {
    var m = S.moves[i], L = S.labels[i], d = L ? LABELS[L.key] : null;
    var num = (i % 2 === 0) ? (i / 2 + 1) + '.' : '';
    html += '<button type="button" class="mvchip' + (S.ply === i + 1 ? ' cur' : '') + '" data-ply="' + (i + 1) + '"'
      + (d ? ' style="--c:' + d.color + '"' : '') + '>' + num + m.san
      + (d ? '<i class="dotl"></i>' : '') + '</button>';
  }
  stripEl.innerHTML = html;
  var curChip = stripEl.querySelector('.mvchip.cur');
  if (curChip && curChip.scrollIntoView) {
    try { curChip.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (e) { }
  }
}

window.addEventListener('resize', function () { if (typeof renderStrip === 'function') renderStrip(); });

stripEl.addEventListener('click', function (e) {
  var b = e.target.closest('.mvchip');
  if (b) goTo(parseInt(b.getAttribute('data-ply'), 10));
});

function onGameReset() {
  stopReview();
  S.labels = [];
  refreshChrome();
}

refreshChrome();
