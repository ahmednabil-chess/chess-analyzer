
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
  orientation: 'w',
  mySide: null,   /* 'w' or 'b' when we know which side the player had */
  clocks: null    /* seconds left after each ply, only when the game data carries them */
};

var cur = new Chess();
S.positions = [cur.fen()];

var selected = null, legalMoves = [], best = null, pending = null, deepList = [], deepMode = false;

var engine = null, engineOk = false, engineDead = false, busy = false, queue = [], active = null, watchdog = null;

var MOVETIME = 900, DEEPTIME = 3500, REVIEWTIME = 650;

function $(id) { return document.getElementById(id); }
var boardEl = $('board'), turnEl = $('turn'), depthEl = $('depth'),
    bestMain = $('bestMain'), bestSub = $('bestSub'), bestLabel = $('bestLabel'),
    bestListEl = $('bestList'), chipEl = $('chip'), barFill = $('barFill'),
    promoEl = $('promo'), statusEl = $('status'), undoBtn = $('undo'),
    badgeEl = $('badge'), badgeDelta = $('badgeDelta'), badgeRow = $('badgeRow'), mvCommentEl = $('mvComment'),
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
  var qm = null;
  if (last && S.labels && S.labels[S.ply - 1] && typeof LABELS !== 'undefined') {
    var Lq = S.labels[S.ply - 1], dq = LABELS[Lq.key];
    if (dq && dq.glyph) qm = { sq: last.to, key: labelKeyOf(dq), color: dq.color };
  }
  var targets = {};
  for (var i = 0; i < legalMoves.length; i++) targets[legalMoves[i].to] = legalMoves[i];
  /* in a drill the board must not paint the engine's best move */
  var inDrill = (typeof endgame !== 'undefined' && endgame && endgame.on)
    || (typeof trainer !== 'undefined' && trainer && trainer.on);

  var html = '', list = squares();
  for (var k = 0; k < list.length; k++) {
    var cell = list[k], sq = cell.sq;
    var isLight = ((FILES.indexOf(cell.file) + cell.rank) % 2 === 0);
    var cls = 'sq ' + (isLight ? 'lt' : 'dk');
    if (last && (last.from === sq || last.to === sq)) cls += ' last';
    if (selected === sq) cls += ' sel';
    if (!inDrill && best && (best.from === sq || best.to === sq)) cls += ' best';
    var piece = cur.get(sq), inner = '';
    if (piece) inner += '<svg class="pc" viewBox="0 0 45 45" aria-hidden="true"><use href="#' + piece.color + piece.type.toUpperCase() + '"></use></svg>';
    if (targets[sq]) inner += piece ? '<span class="capring"></span>' : '<span class="dot"></span>';
    if (qm && qm.sq === sq) inner += '<span class="qmark" style="background:' + qm.color + '">' + labelIcon(qm.key) + '</span>';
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

var engineFull = false, fullWasmBytes = null;

/* positions already analysed are kept in IndexedDB so a reload does not redo them */
var IDB_NAME = 'chess-sf-cache', IDB_STORE = 'pos', idbPromise = null;
function idbOpen() {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise(function (res, rej) {
    if (!window.indexedDB) { rej(new Error('no idb')); return; }
    var r = indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = function () { try { r.result.createObjectStore(IDB_STORE, { keyPath: 'k' }); } catch (e) { } };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error || new Error('idb error')); };
  });
  return idbPromise;
}
function idbPut(fen, res) {
  if (!fen || !res || !res.score) return;
  idbOpen().then(function (db) {
    var tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put({
      k: fen, eng: engineFull ? 'full' : 'lite',
      score: res.score, best: res.best, second: res.second || null,
      depth: res.depth || 0, ms: res.ms || 0, ts: Date.now()
    });
  }).catch(function () { });
}
function forgetFens(fens) {
  var i;
  for (i = 0; i < fens.length; i++) { try { delete S.cache[fens[i]]; } catch (e) { } }
  try {
    idbOpen().then(function (db) {
      var tx = db.transaction(IDB_STORE, 'readwrite'), os = tx.objectStore(IDB_STORE);
      for (var j = 0; j < fens.length; j++) { try { os.delete(fens[j]); } catch (e) { } }
    }).catch(function () { });
  } catch (e) { }
}

function idbPreload() {
  idbOpen().then(function (db) {
    var req = db.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAll();
    req.onsuccess = function () {
      var rows = req.result || [], want = engineFull ? 'full' : 'lite', n = 0;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (!r || !r.k || r.eng !== want) continue;
        if (S.cache[r.k]) continue;
        S.cache[r.k] = { fen: r.k, score: r.score, best: r.best, second: r.second, depth: r.depth, ms: r.ms, lines: [] };
        n++;
      }
      if (n && S.moves.length && !review.running) { recomputeLabels(); }
    };
  }).catch(function () { });
}
var FULL_WASM_URL = 'engine/sf-full.wasm', FULL_GLUE_URL = 'engine/sf-full.js', FULL_CACHE = 'chess-sf-full-v1';

function bootEngine() {
  try {
    var glue = document.getElementById('sf-glue').textContent;
    var b64 = document.getElementById('sf-wasm').textContent.replace(/\s+/g, '');
    var bytes = Uint8Array.from(atob(b64), function (c) { return c.charCodeAt(0); });
    bootEngineWith(glue, bytes, false);
  } catch (err) {
    engineOk = false;
    engineDead = true;
    if (typeof engineMissingNote === 'function') engineMissingNote();
  }
}

function bootEngineWith(glue, bytes, full) {
  try {
    engineFull = !!full;
    if (engine) { try { engine.terminate(); } catch (e) { } }
    engineOk = false;
    engineDead = false;
    var pre = 'var __mod=null,__buf=[],__ready=false,__BYTES=null;'
      + 'self.fetch=function(){return Promise.resolve(new Response(__BYTES||new Uint8Array(0),{headers:{"Content-Type":"application/wasm"}}));};'
      + 'self.addEventListener("message",function(ev){var d=ev.data;'
      + 'if(d&&typeof d==="object"&&d.__mod){__mod=d.__mod;if(d.__bytes)__BYTES=d.__bytes;__ready=true;__start();'
      + 'var q=__buf;__buf=[];q.forEach(function(m){try{self.onmessage&&self.onmessage({data:m});}catch(e){}});}'
      + 'else if(!__ready){__buf.push(d);}});'
      + 'WebAssembly.instantiateStreaming=function(src,imports){return Promise.resolve().then(function(){return {module:__mod,instance:new WebAssembly.Instance(__mod,imports||{})};});};'
      + 'WebAssembly.instantiate=function(src,imports){return Promise.resolve({module:__mod,instance:new WebAssembly.Instance(__mod,imports||{})});};'
      + 'function __start(){' + glue + '}';
    WebAssembly.compile(bytes).then(function (mod) {
      engine = new Worker(URL.createObjectURL(new Blob([pre], { type: 'text/javascript' })));
      engine.onmessage = function (e) { handleLine(String(e.data)); };
      engine.onerror = function () { engineOk = false; engineDead = true; if (typeof engineMissingNote === 'function') engineMissingNote(); };
      engine.postMessage({ __mod: mod, __bytes: bytes });
      engine.postMessage('uci');
    }).catch(function () {
      engineOk = false;
      engineDead = true;
      if (typeof engineMissingNote === 'function') engineMissingNote();
    });
  } catch (err) {
    engineOk = false;
    engineDead = true;
    if (typeof engineMissingNote === 'function') engineMissingNote();
  }
}

function setFullBtn(txt) {
  var b = $('fullBtn');
  if (b) b.textContent = txt;
}

function loadFullEngine(onProgress) {
  var glueTxt = null;
  return fetch(FULL_GLUE_URL).then(function (r) { return r.text(); }).then(function (t) {
    glueTxt = t;
    return (window.caches ? caches.open(FULL_CACHE) : Promise.resolve(null));
  }).then(function (cache) {
    if (fullWasmBytes) return fullWasmBytes;
    return (cache ? cache.match(FULL_WASM_URL) : Promise.resolve(null)).then(function (hit) {
      if (hit) return hit.arrayBuffer().then(function (b) { return new Uint8Array(b); });
      return fetch(FULL_WASM_URL).then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        var total = parseInt(resp.headers.get('content-length') || '0', 10);
        if (!resp.body || !resp.body.getReader) {
          return resp.arrayBuffer().then(function (b) { return new Uint8Array(b); });
        }
        var reader = resp.body.getReader(), chunks = [], got = 0;
        function step() {
          return reader.read().then(function (r) {
            if (r.done) {
              var all = new Uint8Array(got), off = 0;
              for (var i = 0; i < chunks.length; i++) { all.set(chunks[i], off); off += chunks[i].length; }
              if (cache) { try { cache.put(FULL_WASM_URL, new Response(all, { headers: { 'Content-Type': 'application/wasm' } })); } catch (e) { } }
              return all;
            }
            chunks.push(r.value);
            got += r.value.length;
            if (onProgress) onProgress(got, total);
            return step();
          });
        }
        return step();
      });
    });
  }).then(function (bytes) {
    fullWasmBytes = bytes;
    bootEngineWith(glueTxt, bytes, true);
    return true;
  });
}

function wireTabs() {
var tabbarEl = $('tabbar');
if (tabbarEl) {
  tabbarEl.addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('button') : null;
    if (!b) return;
    var t = b.getAttribute('data-tab');
    var btns = tabbarEl.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].className = (btns[i] === b) ? 'on' : '';
    if (t === 'pgn') { importModal.classList.remove('hidden'); }
    else if (t === 'cc') { var c = $('ccBtn'); if (c) c.click(); }
    else if (t === 'settings') { var sm = $('settingsModal'); if (sm) sm.classList.remove('hidden'); }
    else if (t === 'reviews') { var rm = $('revModal'); if (rm) rm.classList.remove('hidden'); renderReviews(); }
    else {
      importModal.classList.add('hidden');
      var cm = $('ccModal'); if (cm) cm.classList.add('hidden');
      var st = $('settingsModal'); if (st) st.classList.add('hidden');
      var rvm = $('revModal'); if (rvm) rvm.classList.add('hidden');
    }
  });
}
var closeSettingsEl = $('closeSettings');
if (closeSettingsEl) closeSettingsEl.addEventListener('click', function () {
  var st = $('settingsModal'); if (st) st.classList.add('hidden');
  var btns = document.querySelectorAll('#tabbar button');
  for (var i = 0; i < btns.length; i++) btns[i].className = btns[i].getAttribute('data-tab') === 'board' ? 'on' : '';
});
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireTabs);
else wireTabs();

/* the settings sheet is marked up after this script, so bind its controls once the DOM is there */
function wireSheet() {
  wireModes();
  wireSidePick();
  var tb = $('trainBtn');
  if (tb && !tb.__wired) { tb.__wired = 1; tb.addEventListener('click', trainerStart); }
  var eb = $('egBtn');
  if (eb && !eb.__wired) { eb.__wired = 1; eb.addEventListener('click', egStart); }
  try { wireBackup(); } catch (e) { }
  var rc = $('closeRev');
  if (rc && !rc.__wired) { rc.__wired = 1; rc.addEventListener('click', function () { var m = $('revModal'); if (m) m.classList.add('hidden'); }); }
  var mo = $('moments');
  if (mo && !mo.__wired) {
    mo.__wired = 1;
    mo.addEventListener('click', function (e) {
      var r = e.target && e.target.closest ? e.target.closest('.momretry') : null;
      if (r) { startRetry(parseInt(r.getAttribute('data-retry'), 10)); return; }
      var b = e.target && e.target.closest ? e.target.closest('.mom') : null;
      if (!b) return;
      goTo(parseInt(b.getAttribute('data-ply'), 10));
    });
  }
  var dsh = $('dash');
  if (dsh && !dsh.__wired) {
    dsh.__wired = 1;
    dsh.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('#dashRedo') : null;
      if (!b) return;
      var id = b.getAttribute('data-id');
      if (!id) return;
      setReviewModeQuiet('accurate');
      var rm = $('revModal'); if (rm) rm.classList.add('hidden');
      openSaved(id, true);
    });
  }
  var opw = $('openings');
  if (opw && !opw.__wired) {
    opw.__wired = 1;
    opw.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.opdrill') : null;
      if (!b) return;
      trainerStart({ opening: b.getAttribute('data-open') });
    });
  }
  var rl = $('revList');
  if (rl && !rl.__wired) {
    rl.__wired = 1;
    rl.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('.revrow') : null;
      if (!b) return;
      openSaved(b.getAttribute('data-id'));
    });
  }
  var fb = $('fullBtn');
  if (fb && !fb.__wired) { fb.__wired = 1; fb.addEventListener('click', enableFullEngine); }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireSheet);
else wireSheet();
setTimeout(wireSheet, 500);

function enableFullEngine() {
  var btn = $('fullBtn');
  if (!btn || btn.getAttribute('data-busy') === '1') return;
  if (btn.getAttribute('data-confirm') !== '1') {
    btn.setAttribute('data-confirm', '1');
    setFullBtn('متأكد؟ التنزيل 94 ميجا من بياناتك — دوس تاني');
    setTimeout(function () {
      if (btn.getAttribute('data-busy') !== '1') {
        btn.removeAttribute('data-confirm');
        setFullBtn('نزّل المحرك الكامل (94 ميجا)');
      }
    }, 9000);
    return;
  }
  btn.removeAttribute('data-confirm');
  btn.setAttribute('data-busy', '1');
  setFullBtn('بنزّل المحرك الكامل… 0%');
  var guard = setTimeout(function () {
    if (btn.getAttribute('data-busy') === '1') {
      btn.removeAttribute('data-busy');
      setFullBtn('التنزيل وقف — جرّب تاني (المحرك السريع شغال عادي)');
      engineFull = false;
    }
  }, 240000);
  loadFullEngine(function (got, total) {
    var pct = total ? Math.round(got * 100 / total) : 0;
    setFullBtn(total ? 'بنزّل المحرك الكامل… ' + pct + '%' : 'بنزّل المحرك الكامل… ' + Math.round(got / 1048576) + ' ميجا');
  }).then(function () {
    clearTimeout(guard);
    btn.removeAttribute('data-busy');
    setFullBtn('المحرك الكامل شغال ✓');
    btn.classList.add('primary');
    review.wait = 0;
    if (S.moves.length) startReview();
  }).catch(function (err) {
    clearTimeout(guard);
    btn.removeAttribute('data-busy');
    setFullBtn('نزّل المحرك الكامل (94 ميجا) — التنزيل فشل، جرّب تاني');
    engineFull = false;
    bootEngine();
  });
}

function tryCachedFullEngine() {
  if (!window.caches) return;
  caches.open(FULL_CACHE).then(function (c) { return c.match(FULL_WASM_URL); }).then(function (hit) {
    if (!hit) return;
    loadFullEngine(null).then(function () {
      setFullBtn('المحرك الكامل شغال ✓');
      if (S.moves.length && !review.running) startReview();
    }).catch(function () { });
  }).catch(function () { });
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
    var pvArr = line.split(' pv ')[1].trim().split(/\s+/).slice(0, 8);
    var uci = pvArr[0];
    var score = sc ? (sc[1] === 'mate' ? { mate: parseInt(sc[2], 10) } : { cp: parseInt(sc[2], 10) }) : null;
    active.buf[idx] = { depth: d ? parseInt(d[1], 10) : 0, score: score, uci: uci, pv: pvArr };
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
    ms: (a.task && a.task.time) || 0,
    live: a.live
  };
  res.lines = [a.buf[1], a.buf[2], a.buf[3]].filter(function (x) { return !!x; });
  if (res.score) { S.cache[a.fen] = res; idbPut(a.fen, res); }
  if (a.task.cb) a.task.cb(res);
  if (typeof onSearchDone === 'function') onSearchDone(res);
  pump();
}

function requestAnalysis(fen, time, multipv, cb, live, priority) {
  var task = { fen: fen, time: time, multipv: multipv, cb: cb, live: live };
  if (priority) queue.unshift(task);
  else queue.push(task);
  pump();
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
  else if (engineDead) {
    bestMain.textContent = '—';
    bestSub.textContent = 'التحليل بالمحرك في ملف الأوفلاين بس. هنا تقدر تتنقل في المباراة نقلة بنقلة.';
    depthEl.textContent = 'المحرك مش شغال هنا';
  }
  else requestAnalysis(fen, MOVETIME, 2, function (res) { if (cur.fen() === res.fen) applyBest(res); }, true, true);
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
  if (typeof retryUserMoved === 'function') retryUserMoved();
  if (typeof trainerUserMoved === 'function') trainerUserMoved();
  if (typeof egAfterUserMove === 'function') egAfterUserMove();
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
  if (typeof renderCoach === 'function') renderCoach();
  if (typeof renderAccuracy === 'function') renderAccuracy();
  if (typeof renderMoments === 'function') renderMoments();
  if (typeof renderClock === 'function') renderClock();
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
var importSide = null;
function wireSidePick() {
  var sp = $('sidePick');
  if (sp && !sp.__wired) {
    sp.__wired = 1;
    sp.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      var v = b.getAttribute('data-side');
      importSide = (v === 'w' || v === 'b') ? v : null;
      var btns = sp.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) btns[i].className = (btns[i] === b) ? 'on' : '';
    });
  }
}

$('loadPgn').addEventListener('click', function () {
  var txt = $('pgnText').value.trim();
  if (!txt) { $('pgnErr').textContent = 'مفيش نص PGN.'; return; }
  var err = loadPgnText(txt, importSide);
  if (err) { $('pgnErr').textContent = err; return; }
  importModal.classList.add('hidden');
});

/* ============ rating progress and record, read-only from chess.com ============ */
var RT_USER = 'ICaneeY0u', RT_KEY = 'ccstats', RT_DAYS = 3;

function rtParseJson(txt) {
  var s = String(txt == null ? '' : txt).replace(/^\uFEFF/, '');
  var i = s.search(/[\{\[]/);
  if (i < 0) throw new Error('bad body');
  return JSON.parse(s.slice(i));
}

/* chess.com answers a browser on another origin with a challenge and no CORS header,
   so the same public URL is retried through the read-only text proxy. Only chess.com URLs go through it. */
function rtFetchJson(url) {
  return fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).catch(function () {
    return fetch('https://r.jina.ai/' + url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(rtParseJson);
  });
}

function rtClassOf(g) {
  var c = String((g && g.time_class) || '');
  return c === 'rapid' || c === 'blitz' ? c : null;
}

function rtBuild(stats, months, user) {
  var series = { rapid: [], blitz: [] }, rec = { rapid: { w: 0, l: 0, d: 0, wW: 0, wL: 0, wD: 0, bW: 0, bL: 0, bD: 0 }, blitz: { w: 0, l: 0, d: 0, wW: 0, wL: 0, wD: 0, bW: 0, bL: 0, bD: 0 } };
  var games = [];
  for (var i = 0; i < months.length; i++) {
    var list = (months[i] && months[i].games) || [];
    for (var j = 0; j < list.length; j++) games.push(list[j]);
  }
  games.sort(function (a, b) { return (a.end_time || 0) - (b.end_time || 0); });
  for (var k = 0; k < games.length; k++) {
    var g = games[k], cls = rtClassOf(g);
    if (!cls) continue;
    var white = String((g.white && g.white.username) || '').toLowerCase() === user;
    var me = white ? g.white : g.black;
    if (!me || !me.rating) continue;
    series[cls].push({ t: g.end_time || 0, r: me.rating });
    var mine = String(me.result || '').toLowerCase();
    var bucket = (mine === 'win') ? 'w' : ((mine === 'draw' || mine === 'stalemate' || mine === 'insufficient' || mine === 'repetition' || mine === 'agreed' || mine === 'timevsinsufficient' || mine === '50move') ? 'd' : 'l');
    rec[cls][bucket]++;
    var sideKey = white ? 'w' : 'b';
    rec[cls][sideKey + bucket.toUpperCase()]++;
  }
  function cur(key) {
    var s = stats && stats[key];
    return s && s.last ? { rating: s.last.rating || null, date: s.last.date || null, record: s.record || null } : null;
  }
  return {
    user: user,
    fetchedAt: Date.now(),
    stats: { rapid: cur('chess_rapid'), blitz: cur('chess_blitz') },
    series: series,
    rec: rec
  };
}

function rtSpark(points) {
  if (!points || points.length < 2) return '';
  var vals = [], i;
  for (i = 0; i < points.length; i++) vals.push(points[i].r);
  var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  if (hi === lo) { hi = lo + 1; }
  var W = 100, H = 26, out = [];
  for (i = 0; i < vals.length; i++) {
    var x = (vals.length === 1) ? 0 : (i / (vals.length - 1)) * W;
    var y = H - ((vals[i] - lo) / (hi - lo)) * H;
    out.push((i ? ' ' : '') + x.toFixed(1) + ',' + y.toFixed(1));
  }
  return '<svg class="rtspark" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true">'
    + '<polyline fill="none" stroke="#7fd1b9" stroke-width="1.6" stroke-linejoin="round" points="' + out.join(' ') + '"/></svg>';
}

function rtRow(label, cls, data) {
  var pts = (data.series && data.series[cls]) || [];
  var r = (data.rec && data.rec[cls]) || { w: 0, l: 0, d: 0, wW: 0, wL: 0, wD: 0, bW: 0, bL: 0, bD: 0 };
  var cur = (data.stats && data.stats[cls]) || null;
  var now = cur && cur.rating ? String(cur.rating) : (pts.length ? String(pts[pts.length - 1].r) : '—');
  var first = pts.length ? pts[0].r : null;
  var last = pts.length ? pts[pts.length - 1].r : null;
  var delta = (first != null && last != null) ? (last - first) : null;
  var deltaTxt = delta == null ? '' : ((delta > 0 ? '+' : '') + delta + ' على ' + pts.length + ' مباراة');
  var h = '<div class="rtrow">'
    + '<div class="rtline"><span class="rtname">' + label + '</span><span class="rtnow">' + now + '</span>'
    + (deltaTxt ? '<span class="rtdelta ' + (delta > 0 ? 'up' : (delta < 0 ? 'down' : '')) + '">' + deltaTxt + '</span>' : '') + '</div>'
    + rtSpark(pts)
    + '<div class="rtmeta">' + r.w + ' فوز · ' + r.d + ' تعادل · ' + r.l + ' خسارة'
    + ' · أبيض ' + r.wW + '/' + r.wD + '/' + r.wL + ' · أسود ' + r.bW + '/' + r.bD + '/' + r.bL + '</div>'
    + '</div>';
  return h;
}

function rtRender(data) {
  var el = $('rating');
  if (!el) return;
  if (!data) {
    el.innerHTML = '<div class="dashhead">تطور التصنيف والسجل</div>'
      + '<div class="dashnote">لسه مفيش بيانات تصنيف محفوظة. دوس «جيب من chess.com» وهيقرا تصنيفك ومبارياتك من حساب ' + ccEsc(RT_USER) + '.</div>'
      + '<button type="button" class="ctl dashbtn" id="rtFetch">جيب من chess.com</button>';
    el.classList.remove('hidden');
    rtWire();
    return;
  }
  var when = '';
  try {
    var d = new Date(data.fetchedAt);
    when = d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'long' }) + ' ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });
  } catch (e) { when = ''; }
  var h = '<div class="dashhead">تطور التصنيف والسجل</div>';
  var any = (data.series.rapid && data.series.rapid.length) || (data.series.blitz && data.series.blitz.length);
  if (!any) {
    h += '<div class="dashnote">مالقيتش مباريات رابيد ولا بليتز في آخر ' + RT_DAYS + ' شهور على الحساب، فمفيش خط تصنيف أرسمه.</div>';
  } else {
    if (data.series.rapid && data.series.rapid.length) h += rtRow('رابيد', 'rapid', data);
    if (data.series.blitz && data.series.blitz.length) h += rtRow('بليتز', 'blitz', data);
  }
  h += '<div class="dashnote">الأرقام دي من chess.com نفسه: تصنيفك في كل مباراة من آخر ' + RT_DAYS + ' شهور. أبيض/أسود بالترتيب فوز/تعادل/خسارة. '
    + (when ? 'آخر تحديث ' + ccEsc(when) + '.' : '') + '</div>'
    + '<button type="button" class="ctl dashbtn" id="rtFetch">حدّث من chess.com</button>';
  el.innerHTML = h;
  el.classList.remove('hidden');
  rtWire();
}

function rtWire() {
  var b = $('rtFetch');
  if (!b || b.__wired) return;
  b.__wired = 1;
  b.addEventListener('click', function () {
    b.disabled = true;
    b.textContent = 'بجيب من chess.com…';
    rtFetch().then(function (data) {
      rtRender(data);
    }).catch(function (e) {
      var el = $('rating');
      if (el) {
        var msg = /HTTP 404/.test(String(e && e.message)) ? 'مفيش حساب بالاسم ده على chess.com.' : 'مش قادر أجيب بيانات chess.com دلوقتي. جرّب تاني بعد شوية.';
        var note = el.querySelector('.dashnote');
        if (note) note.textContent = msg;
      }
      var bb = $('rtFetch');
      if (bb) { bb.disabled = false; bb.textContent = 'جرّب تاني'; }
    });
  });
}

function rtFetch() {
  var user = RT_USER.toLowerCase();
  return rtFetchJson('https://api.chess.com/pub/player/' + user + '/stats').then(function (stats) {
    return rtFetchJson('https://api.chess.com/pub/player/' + user + '/games/archives').then(function (a) {
      var arcs = (a && a.archives) || [];
      if (!arcs.length) throw new Error('no archives');
      var pick = arcs.slice(-RT_DAYS);
      return Promise.all(pick.map(rtFetchJson)).then(function (months) {
        var data = rtBuild(stats, months, user);
        gdb().then(function (db) {
          db.transaction(TSTORE, 'readwrite').objectStore(TSTORE).put({ key: RT_KEY, data: data });
        }).catch(function () { });
        return data;
      });
    });
  });
}

function rtBoot() {
  var el = $('rating');
  if (!el) return;
  gdb().then(function (db) {
    var req = db.transaction(TSTORE, 'readonly').objectStore(TSTORE).get(RT_KEY);
    req.onsuccess = function () {
      var rec = req.result;
      rtRender(rec && rec.data ? rec.data : null);
    };
  }).catch(function () { rtRender(null); });
}

goTo(0);
try { renderLegend(); } catch (e) { }
bootEngine();
setTimeout(function () { if (typeof wireCoach === 'function') wireCoach(); }, 0);
setTimeout(function () { if (typeof tryCachedFullEngine === 'function') tryCachedFullEngine(); }, 1200);
setTimeout(function () { if (typeof idbPreload === 'function') idbPreload(); }, 900);

/* ============ review layer: PGN import, move labels, accuracy ============ */

var LABELS = {
  brilliant:  { ar: 'عبقرية',   color: '#26c2a3', mark: '!!', glyph: '!!' },
  great:      { ar: 'عظيمة',       color: '#749bbf', mark: '!',  glyph: '!' },
  best:       { ar: 'أفضل نقلة',  color: '#81b64c', mark: '',   glyph: '\u2713' },
  excellent:  { ar: 'ممتازة',     color: '#a3c45a', mark: '',   glyph: '\u2713' },
  good:       { ar: 'جيدة',       color: '#95bb4a', mark: '',   glyph: '\u2713' },
  inaccuracy: { ar: 'عدم دقة',    color: '#f7c631', mark: '',   glyph: '?' },
  mistake:    { ar: 'غلطة',       color: '#ffa459', mark: '',   glyph: '?' },
  blunder:    { ar: 'غلطة كبيرة', color: '#fa412d', mark: '',   glyph: '??' },
  book:       { ar: 'نقلة كتاب',  color: '#a88865', mark: '',   glyph: '\u{1F4D6}' }
};

/* one distinct shape per label, inline SVG so it looks the same on every phone */
var LABEL_ICONS = {
  brilliant: '<path d="M7 3.6v8.4"/><circle cx="7" cy="15.6" r="1.5"/><path d="M13 3.6v8.4"/><circle cx="13" cy="15.6" r="1.5"/>',
  great: '<path d="M10 3.6v8.4"/><circle cx="10" cy="15.6" r="1.5"/>',
  best: '<path d="M10 2.4l2.35 4.76 5.25.77-3.8 3.7.9 5.23L10 14.4l-4.7 2.47.9-5.23-3.8-3.7 5.25-.77z" fill="currentColor" stroke="none"/>',
  excellent: '<path d="M2.4 10.6l3.3 3.3 6-7"/><path d="M8.6 13.9l1.5 1.5 7.5-8.6"/>',
  good: '<path d="M3.6 10.4l4.2 4.2 8.6-9.6"/>',
  inaccuracy: '<path d="M6.2 7.2a3.6 3.6 0 116.1 2.4c-.9.9-2.4 1.2-2.4 3.1"/><circle cx="9.9" cy="15.7" r="1.35" fill="currentColor" stroke="none"/><path d="M15.9 6.2v5.2"/><circle cx="15.9" cy="14.4" r="1.2" fill="currentColor" stroke="none"/>',
  mistake: '<path d="M6.6 7.4a3.5 3.5 0 116 2.3c-.9.9-2.4 1.2-2.4 3.1"/><circle cx="10.2" cy="15.7" r="1.4" fill="currentColor" stroke="none"/>',
  blunder: '<path d="M4.6 6.6a2.9 2.9 0 114.9 1.9c-.7.7-1.9 1-1.9 2.5"/><circle cx="7.6" cy="14.6" r="1.2" fill="currentColor" stroke="none"/><path d="M12.4 6.6a2.9 2.9 0 114.9 1.9c-.7.7-1.9 1-1.9 2.5"/><circle cx="15.4" cy="14.6" r="1.2" fill="currentColor" stroke="none"/>',
  book: '<path d="M10 5.6C8.6 4.4 6.2 4.1 4.2 4.1v11.2c2 0 4.4.3 5.8 1.5 1.4-1.2 3.8-1.5 5.8-1.5V4.1c-2 0-4.4.3-5.8 1.5z"/><path d="M10 5.6v11.2"/>'
};

function labelIcon(key) {
  var p = LABEL_ICONS[key];
  if (!p) return '';
  return '<svg class="licon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
}

function labelKeyOf(entry) {
  for (var k in LABELS) { if (LABELS.hasOwnProperty(k) && LABELS[k] === entry) return k; }
  return '';
}

function renderLegend() {
  var el = $('legendLabels');
  if (!el) return;
  var order = ['brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder', 'book'], h = '';
  for (var i = 0; i < order.length; i++) {
    var k = order[i], d = LABELS[k];
    h += '<span class="lkey"><span class="lbadge" style="background:' + d.color + '">' + labelIcon(k) + '</span>' + d.ar + '</span>';
  }
  el.innerHTML = h;
}

var review = { running: false, i: 0 };

/* ---------- PGN ---------- */

function loadPgnText(txt, orient) {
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
  S.pgnText = txt;
  var hd = {};
  try { hd = g.header() || {}; } catch (e) { hd = {}; }
  S.meta = {
    white: hd.White || '', black: hd.Black || '', result: hd.Result || '',
    date: hd.Date || '', event: hd.Event || '', url: ''
  };
  S.labels = [];
  S.clocks = clocksFromPgn(txt);
  S.orientation = orient === 'b' ? 'b' : 'w';
  S.mySide = (orient === 'b' || orient === 'w') ? orient : null;
  goTo(0);
  startReview();
  return null;
}

/* ---------- background review pass ---------- */

function engineMissingNote() {
  depthEl.textContent = 'المحرك مش شغال هنا';
  bestLabel.textContent = 'التحليل مش متاح';
  bestMain.textContent = '—';
  bestSub.textContent = 'التحليل بالمحرك بيشتغل في نسخة الملف الأوفلاين. من اللينك تقدر تفتح مباراتك وتتنقل فيها نقلة بنقلة.';
  var sub = document.querySelector('.hd p');
  if (sub) sub.textContent = 'افتح مبارياتك واتنقل فيها نقلة بنقلة. التحليل بالمحرك في ملف الأوفلاين.';
}

/* two review modes: quick pass for a fast look, deeper pass when accuracy matters */
var MODES = {
  fast: { first: 420, deep: 1600, cap: 16, name: 'سريع' },
  accurate: { first: 1200, deep: 4000, cap: 24, name: 'دقيق' }
};
var reviewMode = 'fast';
var APP_BUILD = 'v49';          /* keep in step with CACHE in sw.js */
var RULES_VER = '1';            /* bump when label thresholds or the brilliant test change */
function rmode() { return MODES[reviewMode] || MODES.fast; }
var REVIEW_BAND = 4;

function wireModes() {
  var modesWrap = $('modes');
  if (modesWrap && !modesWrap.__wired) {
    modesWrap.__wired = 1;
    modesWrap.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      var m = b.getAttribute('data-mode');
      if (m) setReviewMode(m);
    });
  }
}

function setReviewModeQuiet(m) {
  if (!MODES[m]) return;
  reviewMode = m;
  var wrap = $('modes');
  if (wrap) {
    var btns = wrap.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].className = (btns[i].getAttribute('data-mode') === m) ? 'on' : '';
    }
  }
}

function setReviewMode(m) {
  if (!MODES[m]) return;
  reviewMode = m;
  var wrap = $('modes');
  if (wrap) {
    var btns = wrap.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) {
      btns[i].className = (btns[i].getAttribute('data-mode') === m) ? 'on' : '';
    }
  }
  if (S.moves.length) startReview();
}

function startReview() {
  if (review.running) return;            /* one analysis on one engine, never two */
  if (!engineOk) {
    review.wait = (review.wait || 0) + 1;
    if (!engineDead && review.wait < 25) { setTimeout(startReview, 200); return; }
    review.wait = 0;
    progEl.classList.add('hidden');
    engineMissingNote();
    return;
  }
  review.wait = 0;
  review.running = true;
  review.i = 0;
  review.queue = [];
  review.phase = 1;
  review.deepDone = 0;
  review.deepTotal = 0;
  progEl.classList.remove('hidden');
  updateProg();
  setTimeout(stepReview, 0);
}

function stopReview() { review.running = false; progEl.classList.add('hidden'); }

/* while a review runs, keep what is finished so a closed tab does not throw it away */
function savePartialReview() {
  if (!S.moves.length || S.moves.length < 4 || !S.pgnText) return;
  try {
    var rec = reviewRecord();
    rec.partial = true;
    rec.progress = { i: Math.min(review.i, S.positions.length), total: S.positions.length, phase: review.phase || 1 };
    gdb().then(function (db) {
      db.transaction(GSTORE, 'readwrite').objectStore(GSTORE).put(rec);
    }).catch(function () { });
  } catch (e) { }
}

function updateProg() {
  if (!review.running) { progEl.textContent = ''; return; }
  var tag = reviewMode === 'accurate' ? 'تحليل دقيق · ' : '';
  if (review.phase === 2) progEl.textContent = tag + 'بدقّق النقلات المشكوك فيها ' + (review.deepDone || 0) + '/' + (review.deepTotal || 0);
  else progEl.textContent = tag + 'بقيّم النقلات ' + Math.min(review.i, S.positions.length) + '/' + S.positions.length;
}

function stepReview() {
  if (!review.running) return;
  if (review.queue && review.queue.length) {
    var qf = review.queue.shift();
    requestAnalysis(qf, rmode().deep, 2, function () {
      review.deepDone = (review.deepDone || 0) + 1;
      recomputeLabels();
      updateProg();
      setTimeout(stepReview, 0);
    }, false);
    return;
  }
  if (review.i >= S.positions.length) {
    if (review.phase === 1) { savePartialReview(); buildDeepQueue(); }
    if (review.queue && review.queue.length) { review.phase = 2; updateProg(); setTimeout(stepReview, 0); return; }
    review.running = false;
    updateProg();
    progEl.classList.add('hidden');
    recomputeLabels();
    saveReview();
    return;
  }
  var fen = S.positions[review.i];
  var c = S.cache[fen];
  if (c && c.ms >= rmode().first) {
    review.i++; updateProg();
    if (review.i % 6 === 0) savePartialReview();
    setTimeout(stepReview, 0); return;
  }
  updateProg();
  requestAnalysis(fen, rmode().first, 2, function () {
    review.i++;
    updateProg();
    if (review.i % 6 === 0) savePartialReview();
    setTimeout(stepReview, 0);
  }, false);
}

/* second pass: re-check, with a longer search, the moves whose rating sits on a
   boundary or that we are calling a sacrifice (!) or a mistake/blunder, so a
   shallow-search artefact never decides a label. Biggest drops first. */
function buildDeepQueue() {
  var want = {}, order = [];
  for (var i = 1; i <= S.moves.length; i++) {
    var L = computeLabel(i);
    if (!L || !labelNeedsDeep(L)) continue;
    var pair = [S.positions[i - 1], S.positions[i]];
    for (var k = 0; k < 2; k++) {
      var f = pair[k];
      if (!f || want[f]) continue;
      if (S.cache[f] && S.cache[f].ms >= rmode().deep) continue;
      want[f] = true;
      order.push({ fen: f, w: L.drop });
    }
  }
  order.sort(function (a, b) { return b.w - a.w; });
  review.queue = order.slice(0, rmode().cap).map(function (o) { return o.fen; });
  review.deepTotal = review.queue.length;
  review.deepDone = 0;
}

function labelNeedsDeep(L) {
  if (L.key === 'brilliant' || L.key === 'great') return true;
  if (L.key === 'inaccuracy' || L.key === 'mistake' || L.key === 'blunder') return true;
  var th = [5, 10, 20, 30];
  for (var i = 0; i < th.length; i++) if (Math.abs(L.drop - th[i]) < REVIEW_BAND) return true;
  return false;
}

/* a recapture (taking back on the square the opponent just captured on) is never
   a "great" move: it is the expected continuation, not a find. */
function isRecapture(ply) {
  var m = S.moves[ply - 1], prev = S.moves[ply - 2];
  return !!(m && prev && m.captured && prev.to === m.to);
}

/* "great": the played move is the engine's top move and every alternative gives
   up at least 20 win-probability points, in a position that is not already won. */
function isGreatMove(ply) {
  var cB = S.cache[S.positions[ply - 1]];
  if (!cB || !cB.score || !cB.second) return false;
  var m = S.moves[ply - 1];
  if (!m || m.piece === 'k') return false;
  if (isRecapture(ply)) return false;
  return (winPct(cB.score) - winPct(cB.second)) >= 20;
}

/* ---------- opening book ---------- */
var BOOK_LINES = [
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Bb3 d6 c3 O-O h3',
  'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 d3 f6 Nbd2',
  'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 Re1 Nd6 Nxe5 Be7',
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4 exd4 cxd4 Bb4+',
  'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5 Bb5+ c6',
  'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5 c3 d6 O-O',
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nxc6 bxc6 e5 Qe7',
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Bc5 Nb3 Bb6',
  'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5 Bd3 Bd6',
  'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4 O-O O-O d3 d6',
  'e4 e5 Nc3 Nf6 f4 d5 fxe5 Nxe4 Nf3 Be7',
  'e4 e5 f4 exf4 Nf3 g5 h4 g4 Ne5',
  'e4 e5 Bc4 Nf6 d3 c6 Nf3 d5 Bb3',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6 Be3 e5 Nb3 Be6',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6 Be3 Bg7 f3 O-O',
  'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 g6 Nc3 Bg7 Be3 Nf6',
  'e4 c5 Nf3 e6 d4 cxd4 Nxd4 Nc6 Nc3 Qc7 Be3 a6',
  'e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3 Nf6',
  'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 d3 d6 f4',
  'e4 c5 c3 d5 exd5 Qxd5 d4 Nf6 Nf3 e6',
  'e4 c5 Nf3 d6 Bb5+ Nd7 d4 cxd4 Qxd4 a6',
  'e4 e6 d4 d5 Nc3 Nf6 e5 Nfd7 f4 c5 Nf3 Nc6',
  'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3 Qb6 a3 Nh6',
  'e4 e6 d4 d5 Nd2 Nf6 e5 Nfd7 Bd3 c5 c3 Nc6',
  'e4 e6 d4 d5 exd5 exd5 Nf3 Nf6 Bd3 Be7',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6 h4 h6',
  'e4 c6 d4 d5 e5 Bf5 Nf3 e6 Be2 c5',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Nd7 Bc4 Ngf6',
  'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6 Nf3 c6 Bc4 Bf5',
  'e4 Nf6 e5 Nd5 d4 d6 Nf3 g6 Bc4 Nb6',
  'e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7 Be2 O-O',
  'e4 g6 d4 Bg7 Nc3 d6 Nf3 Nf6 Be2 O-O',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O Nf3 h6 Bh4 b6',
  'd4 d5 c4 c6 Nf3 Nf6 Nc3 dxc4 a4 Bf5 e3 e6',
  'd4 d5 c4 dxc4 Nf3 Nf6 e3 e6 Bxc4 c5 O-O a6',
  'd4 d5 c4 c6 Nc3 Nf6 Nf3 e6 Bg5 h6',
  'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O Be2 e5 O-O',
  'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O Bd3 d5 Nf3 c5',
  'd4 Nf6 c4 e6 Nf3 b6 g3 Bb7 Bg2 Be7 O-O O-O',
  'd4 Nf6 c4 e6 Nc3 d5 Bg5 Be7 e3 O-O Nf3 h6',
  'd4 Nf6 Bf4 d5 e3 e6 Nf3 c5 c3 Nc6',
  'd4 Nf6 Nf3 e6 Bf4 b6 e3 Bb7 Bd3 Be7',
  'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3 Bg7',
  'c4 e5 Nc3 Nf6 g3 Bb4 Bg2 O-O Nf3 Re8',
  'c4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7 Nf3 Nf6',
  'c4 Nf6 Nc3 e6 Nf3 d5 d4 Be7',
  'd4 f5 g3 Nf6 Bg2 e6 Nf3 Be7 O-O O-O',
  'd4 e6 c4 f5 g3 Nf6 Bg2 Be7',
  'd4 Nf6 c4 c5 d5 b5 cxb5 a6',
  'e4 e5 Nf3 Nc6 Bb5 Nd4 Nxd4 exd4 O-O Bc5',
  'e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7'
];
var BOOK_SET = null;
function bookSet() {
  if (BOOK_SET) return BOOK_SET;
  BOOK_SET = {};
  for (var i = 0; i < BOOK_LINES.length; i++) {
    var g = new Chess();
    var toks = BOOK_LINES[i].split(/\s+/);
    for (var k = 0; k < toks.length; k++) {
      var mv = null;
      try { mv = g.move(toks[k], { sloppy: true }); } catch (e) { mv = null; }
      if (!mv) break;
      BOOK_SET[g.fen().split(' ').slice(0, 4).join(' ')] = 1;
    }
  }
  return BOOK_SET;
}
function isBookPos(fen) {
  if (!fen) return false;
  return !!bookSet()[fen.split(' ').slice(0, 4).join(' ')];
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

function materialOf(fen, color) {
  var g = new Chess(fen), b = g.board(), sum = 0;
  for (var r = 0; r < 8; r++) {
    for (var f = 0; f < 8; f++) {
      var p = b[r][f];
      if (!p || p.type === 'k') continue;
      sum += (p.color === color ? 1 : -1) * (VAL[p.type] || 0);
    }
  }
  return sum;
}

/* A real sacrifice needs the opponent's own best reply to actually take material
   and leave the mover down at least two pawns. An attacked piece that the engine
   does not want to capture is not a sacrifice. */
function isRealSacrifice(ply) {
  var m = S.moves[ply - 1];
  if (!m || m.piece === 'k' || (VAL[m.piece] || 0) < 3) return false;
  var fenAfter = S.positions[ply];
  var g0 = new Chess(fenAfter);
  if (g0.isCheckmate()) return false;
  var c = S.cache[fenAfter];
  if (!c || !c.best) return false;
  var reply = moveFromUci(fenAfter, c.best);
  if (!reply || !reply.captured) return false;
  var mover = m.color;
  var before = materialOf(S.positions[ply - 1], mover);
  var g = new Chess(fenAfter);
  try { g.move({ from: reply.from, to: reply.to, promotion: reply.promotion }); } catch (e) { return false; }
  var fen2 = g.fen();
  var c2 = S.cache[fen2];
  var back = (c2 && c2.best) ? moveFromUci(fen2, c2.best) : null;
  if (!(back && back.captured)) {
    var gg = new Chess(fen2);
    if ((gg.attackers(reply.to, mover) || []).length) return false;
  } else {
    var g2 = new Chess(fen2);
    try { g2.move({ from: back.from, to: back.to, promotion: back.promotion }); fen2 = g2.fen(); } catch (e) { }
  }
  var after = materialOf(fen2, mover);
  return (before - after) >= 2;
}

function computeLabel(ply) {
  var m = S.moves[ply - 1];
  if (!m) return null;
  var fenBefore = S.positions[ply - 1], fenAfter = S.positions[ply];
  if (isBookPos(fenAfter)) {
    return { key: 'book', drop: 0, cpLoss: 0, best: null, isBest: false, san: m.san, ply: ply };
  }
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
  var depthOK = ((cB.depth || 0) >= 14) && ((S.cache[fenAfter] && S.cache[fenAfter].depth) || 0) >= 14;
  if (isBest) {
    if (mates) key = 'best';
    else if (isRealSacrifice(ply) && wAfter >= 45 && depthOK) key = 'brilliant';
    else if (isGreatMove(ply) && depthOK && wBefore <= 92) key = 'great';
    else key = 'best';
  } else if (drop < 5) key = 'excellent';
  else if (drop < 10) key = 'good';
  else if (drop < 20) key = 'inaccuracy';
  else if (drop < 30) key = 'mistake';
  else key = 'blunder';
  /* when the engine's opinion is not clear, prefer the milder label */
  if (key === 'mistake' && (drop < 32 || !depthOK)) key = 'inaccuracy';
  if (key === 'blunder' && (drop < 32 || !depthOK)) key = 'mistake';
  if ((key === 'mistake' || key === 'blunder') && !depthOK) key = 'inaccuracy';

  var cpB = cpValue(scB), cpA = cpValue(scA);
  var cpLoss = Math.max(0, (cpB === null || cpA === null) ? 0 : cpB + cpA);

  return { key: key, drop: drop, cpLoss: cpLoss, best: cB.best, isBest: isBest, san: m.san, ply: ply };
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
  if (typeof drop !== 'number' || !isFinite(drop)) return 0;
  var a = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, a));
}

function renderAccuracy() {
  var wSum = 0, wN = 0, bSum = 0, bN = 0, scored = 0;
  for (var i = 0; i < S.labels.length; i++) {
    var L = S.labels[i];
    if (!L) continue;
    if (L.key === 'book') continue;
    scored++;
    var acc = moveAccuracy(L.drop);
    if (i % 2 === 0) { wSum += acc; wN++; } else { bSum += acc; bN++; }
  }
  if (scored < 2) { accEl.classList.add('hidden'); return; }
  accEl.classList.remove('hidden');
  accWEl.textContent = wN ? Math.round(wSum / wN) + '%' : '—';
  accBEl.textContent = bN ? Math.round(bSum / bN) + '%' : '—';
  accNoteEl.textContent = 'محسوبة على ' + scored + ' نقلة من ' + S.moves.length + ' (نقلات الكتاب مش محسوبة)';
  renderCounts();
}

function renderCounts() {
  var el = $('counts');
  if (!el) return;
  var order = ['book', 'brilliant', 'great', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'];
  var w = {}, b = {}, any = 0;
  for (var k = 0; k < order.length; k++) { w[order[k]] = 0; b[order[k]] = 0; }
  for (var i = 0; i < S.labels.length; i++) {
    var L = S.labels[i];
    if (!L || !LABELS[L.key]) continue;
    any++;
    if (i % 2 === 0) w[L.key]++; else b[L.key]++;
  }
  if (!any || review.running) { el.classList.add('hidden'); return; }
  function row(map, name) {
    var h = '<div class="crow"><span class="side">' + name + '</span>';
    for (var k = 0; k < order.length; k++) {
      var key = order[k], d = LABELS[key], n = map[key];
      if (!n) continue;
      h += '<span class="cchip"><span class="cdot" style="background:' + d.color + '">' + labelIcon(key) + '</span>' + n + '</span>';
    }
    return h + '</div>';
  }
  el.innerHTML = row(w, 'الأبيض') + row(b, 'الأسود');
  el.classList.remove('hidden');
}

/* ---------- chrome ---------- */






/* ---------- trainer: his own mistakes, replayed as positions ---------- */
var trainer = { on: false, queue: [], i: 0, item: null, done: null, score: { found: 0, playable: 0, missed: 0 } };

function tdbAll() {
  return gdb().then(function (db) {
    return new Promise(function (res) {
      var out = { games: [], trainer: {} };
      var g = db.transaction(GSTORE, 'readonly').objectStore(GSTORE).getAll();
      g.onsuccess = function () {
        out.games = g.result || [];
        var t = db.transaction(TSTORE, 'readonly').objectStore(TSTORE).getAll();
        t.onsuccess = function () {
          var rows = t.result || [];
          for (var i = 0; i < rows.length; i++) out.trainer[rows[i].key] = rows[i];
          res(out);
        };
        t.onerror = function () { res(out); };
      };
      g.onerror = function () { res(out); };
    });
  });
}

function trainerBuild(games, attempts, opening) {
  var now = Date.now(), items = [];
  for (var gi = 0; gi < games.length; gi++) {
    var g = games[gi];
    if (!g || !g.labelKeys || !g.evals) continue;
    if (opening) {
      var op = openingOf(g.san || []);
      if (!op || op.ar !== opening) continue;
    }
    var myS = g.mySide || null;
    for (var p = 1; p <= g.labelKeys.length; p++) {
      var key = g.labelKeys[p - 1];
      if (key !== 'blunder' && key !== 'mistake' && key !== 'inaccuracy') continue;
      if (myS && ((p % 2 === 1) !== (myS === 'w'))) continue;
      var ev = g.evals[p - 1];
      if (!ev || !ev.b || !ev.s) continue;
      var id = g.id + '#' + p;
      var att = attempts[id];
      if (att && att.due && att.due > now) continue;
      items.push({
        key: id, fen: null, ply: p, best: ev.b, played: (g.san && g.san[p - 1]) || '',
        label: key, game: (g.meta && (g.meta.white + ' - ' + g.meta.black)) || '',
        pgn: g.pgn, tries: att ? att.tries || 0 : 0
      });
    }
  }
  items.sort(function (x, y) { return (x.tries || 0) - (y.tries || 0); });
  return items.slice(0, 10);
}

function fenOfPly(pgn, ply) {
  try {
    var g = new Chess();
    g.loadPgn(pgn, { strict: false });
    var mv = g.history({ verbose: true });
    var t = new Chess();
    for (var i = 0; i < ply - 1; i++) t.move({ from: mv[i].from, to: mv[i].to, promotion: mv[i].promotion });
    return t.fen();
  } catch (e) { return null; }
}

function trainerStart(opts) {
  var opening = (opts && typeof opts === 'object' && opts.opening) ? String(opts.opening) : null;
  var msg = $('revMsg');
  if (msg) msg.textContent = opening ? ('بجهز تمرين على ' + opening + '…') : 'بجهز التمرين من مراجعاتك…';
  tdbAll().then(function (data) {
    var items = trainerBuild(data.games, data.trainer, opening);
    if (!items.length) {
      if (msg) msg.textContent = opening
        ? 'مفيش مواضع من الافتتاح ده جاهزة للتمرين دلوقتي (يا إما اتحلّت، يا إما هترجع بعد شوية).'
        : (data.games.length ? 'مفيش مواضع مستحقة للتمرين دلوقتي. ارجع بعد شوية أو حلل مباراة جديدة.' : 'لسه مفيش مراجعات. حلل مباراة الأول.');
      return;
    }
    trainer = { on: true, queue: items, i: 0, item: null, done: null, score: { found: 0, playable: 0, missed: 0 } };
    var rv = $('revModal'); if (rv) rv.classList.add('hidden');
    trainerShow();
  }).catch(function () { if (msg) msg.textContent = 'مش قادر أفتح المراجعات.'; });
}

function trainerShow() {
  var it = trainer.queue[trainer.i];
  if (!it) { trainerFinish(); return; }
  var fen = fenOfPly(it.pgn, it.ply);
  if (!fen) { trainer.i++; trainerShow(); return; }
  it.fen = fen;
  trainer.item = it;
  trainer.done = null;
  S.moves = []; S.positions = [fen]; S.labels = []; S.ply = 0;
  cur = new Chess(fen);
  S.orientation = (it.ply % 2 === 1) ? 'w' : 'b';
  goTo(0);
  var pm = panelEl(); if (pm) pm.classList.add('masked');
  renderTrainerBox();
}

function renderTrainerBox(verdict) {
  var el = $('trainBox');
  if (!el) return;
  if (!trainer.on) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  var it = trainer.item;
  el.classList.remove('hidden');
  var total = trainer.queue.length;
  var h = '<div class="rbhead">' + (trainer.daily ? 'تمرين النهاردة' : 'تمرين على أخطائك') + ' · ' + (trainer.i + 1) + ' من ' + total + '</div>';
  if (it) {
    h += '<div class="rbline">' + (it.ply % 2 === 1 ? 'دور الأبيض' : 'دور الأسود') + ' — العب أفضل نقلة في الموضع ده.</div>';
    h += '<div class="rbline">من مباراة: ' + ccEsc(it.game || '—') + '</div>';
  }
  if (verdict) h += '<div class="rbline strong">' + ccEsc(verdict) + '</div>';
  h += '<div class="rbline">صح ' + trainer.score.found + ' · قريبة ' + trainer.score.playable + ' · فاتتك ' + trainer.score.missed + '</div>';
  if (verdict) h += '<button type="button" class="ctl" id="trainNext">اللي بعده</button>';
  h += '<button type="button" class="ctl" id="trainExit">اقفل التمرين</button>';
  el.innerHTML = h;
  var n = $('trainNext'); if (n) n.onclick = function () { trainer.i++; trainerShow(); };
  var x = $('trainExit'); if (x) x.onclick = trainerStop;
}

function trainerUserMoved() {
  if (!trainer.on || trainer.done) return;
  var it = trainer.item;
  if (!it || !S.moves.length) return;
  var mv = S.moves[0];
  var played = mv.from + mv.to + (mv.promotion || '');
  var fenAfter = S.positions[1];
  var c = S.cache[fenAfter];
  var after = (c && c.score) ? (100 - winPct(c.score)) : null;
  var bestSan = null;
  try { bestSan = sanOf(it.fen, it.best); } catch (e) { bestSan = null; }
  var bestScore = null;
  var cBefore = S.cache[it.fen];
  var before = (cBefore && cBefore.score) ? winPct(cBefore.score) : null;
  var result;
  if (played === it.best) result = 'found';
  else if (after != null && before != null && after >= before - 6) result = 'playable';
  else result = 'missed';
  trainer.done = result;
  trainer.score[result]++;
  if (trainer.daily) { try { dailyRecord(result); } catch (e) { } }
  var verdict = result === 'found'
    ? 'صح — دي أفضل نقلة في الموضع.'
    : result === 'playable'
      ? 'نقلة معقولة، بس المحرك كان بيفضل ' + (bestSan || '—') + '.'
      : 'دي اللي فاتتك. الأفضل كان ' + (bestSan || '—') + (after != null && before != null ? ' (خسرت حوالي ' + Math.round(before - after) + ' نقطة)' : '') + '.';
  // record the attempt: missed positions come back soon, found ones much later
  try {
    gdb().then(function (db) {
      var rec = {
        key: it.key, tries: (it.tries || 0) + 1, last: result,
        due: Date.now() + (result === 'missed' ? 10 * 60 * 1000 : result === 'playable' ? 6 * 60 * 60 * 1000 : 48 * 60 * 60 * 1000)
      };
      db.transaction(TSTORE, 'readwrite').objectStore(TSTORE).put(rec);
    }).catch(function () { });
  } catch (e) { }
  renderTrainerBox(verdict);
}

function trainerFinish() {
  var el = $('trainBox');
  if (!el) return;
  el.classList.remove('hidden');
  el.innerHTML = '<div class="rbhead">خلص التمرين</div>'
    + '<div class="rbline">صح ' + trainer.score.found + ' · قريبة ' + trainer.score.playable + ' · فاتتك ' + trainer.score.missed + '</div>'
    + '<div class="rbline">المواضع اللي فاتتك هترجعلك تاني بعد شوية.</div>'
    + '<button type="button" class="ctl" id="trainExit">اقفل التمرين</button>';
  var x = $('trainExit'); if (x) x.onclick = trainerStop;
}

/* ---------- puzzle of the day: one stored mistake, one attempt, a streak ---------- */
var DAILY_KEY = 'dailyPuzzle', DAILY_STATS = 'puzzleStats';

function dayKey(d) {
  var x = d || new Date();
  return x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2);
}

function dayDiff(a, b) {
  try {
    var pa = a.split('-'), pb = b.split('-');
    var da = new Date(+pa[0], +pa[1] - 1, +pa[2]), db = new Date(+pb[0], +pb[1] - 1, +pb[2]);
    return Math.round((db - da) / 86400000);
  } catch (e) { return 0; }
}

function dailyPick(items, dayStr) {
  if (!items || !items.length) return null;
  var n = 0;
  for (var i = 0; i < dayStr.length; i++) n = (n * 31 + dayStr.charCodeAt(i)) % 999983;
  return items[n % items.length];
}

function dailyPut(key, data) {
  try {
    gdb().then(function (db) {
      db.transaction(TSTORE, 'readwrite').objectStore(TSTORE).put({ key: key, data: data });
    }).catch(function () { });
  } catch (e) { }
}

function dailyStats(rec) {
  var s = (rec && rec[DAILY_STATS] && rec[DAILY_STATS].data) || {};
  return { streak: s.streak || 0, best: s.best || 0, points: s.points || 0, lastDay: s.lastDay || '' };
}

function dailyStart() {
  var msg = $('revMsg');
  if (msg) msg.textContent = 'بجهز تمرين النهاردة من أخطائك…';
  tdbAll().then(function (data) {
    var items = trainerBuild(data.games, {}, null);
    var day = dayKey();
    var today = (data.trainer[DAILY_KEY] && data.trainer[DAILY_KEY].data) || null;
    if (items.length < 3) {
      if (msg) msg.textContent = data.games.length
        ? ('فيه ' + items.length + ' مواضع جاهزة من أخطائك، والتمرين اليومي محتاج 3 على الأقل. حلل مباراة كمان.')
        : 'التمرين اليومي بيتبني من أخطائك في المراجعات، ولسه مفيش مراجعات محفوظة.';
      return;
    }
    var it = null, i;
    if (today && today.day === day && today.key) {
      for (i = 0; i < items.length; i++) if (items[i].key === today.key) { it = items[i]; break; }
    }
    if (!it) {
      it = dailyPick(items, day);
      dailyPut(DAILY_KEY, { day: day, key: it.key, result: null });
    }
    trainer = { on: true, queue: [it], i: 0, item: null, done: null, daily: true, score: { found: 0, playable: 0, missed: 0 } };
    var rv = $('revModal'); if (rv) rv.classList.add('hidden');
    if (msg) msg.textContent = '';
    trainerShow();
  }).catch(function () { if (msg) msg.textContent = 'مش قادر أفتح المراجعات.'; });
}

function dailyRecord(result) {
  var day = dayKey();
  tdbAll().then(function (data) {
    var st = dailyStats(data.trainer);
    var solved = (result === 'found');
    if (solved) {
      st.points += 10;
      st.streak = (st.lastDay && dayDiff(st.lastDay, day) === 1) ? st.streak + 1 : 1;
      if (st.streak > st.best) st.best = st.streak;
      st.lastDay = day;
    } else {
      st.streak = 0;
    }
    dailyPut(DAILY_STATS, st);
    dailyPut(DAILY_KEY, { day: day, key: (trainer.item && trainer.item.key) || '', result: result });
  }).catch(function () { });
}

function renderDaily(data) {
  var el = $('daily');
  if (!el) return;
  var st = dailyStats(data && data.trainer);
  var today = (data && data.trainer && data.trainer[DAILY_KEY] && data.trainer[DAILY_KEY].data) || null;
  var day = dayKey();
  var doneToday = !!(today && today.day === day && today.result);
  var h = '<div class="dashhead">تمرين النهاردة</div>';
  h += '<div class="dashrow"><span>السلسلة</span><span class="dv">' + st.streak + ' يوم</span></div>';
  h += '<div class="dashrow"><span>النقط</span><span class="dv">' + st.points + '</span></div>';
  if (doneToday) {
    h += '<div class="dashnote">' + (today.result === 'found'
      ? 'حليت تمرين النهاردة صح. بكرة فيه واحد جديد.'
      : 'تمرين النهاردة محاولة واحدة خلصت. بكرة فيه غيره.') + '</div>';
  } else {
    h += '<button type="button" class="ctl wide dashbtn" id="dailyBtn">حل تمرين النهاردة</button>';
    h += '<div class="dashnote">موضع من أخطائك انت، محاولة واحدة في اليوم، و10 نقط لو جبته صح.</div>';
  }
  el.innerHTML = h;
  el.classList.remove('hidden');
  var b = $('dailyBtn'); if (b) b.onclick = dailyStart;
}

function trainerStop() {
  trainer.on = false; trainer.item = null; trainer.done = null;
  var el = $('trainBox'); if (el) { el.classList.add('hidden'); el.innerHTML = ''; }
  var p = panelEl(); if (p) p.classList.remove('masked');
  S.moves = []; S.positions = [new Chess().fen()]; S.labels = []; S.ply = 0;
  cur = new Chess();
  goTo(0);
}

/* ---------- endgame trainer: play the technique against the engine ---------- */
var endgame = { on: false, queue: [], i: 0, pos: null, startEval: null, plies: 0, thinking: false,
  score: { held: 0, lost: 0, mated: 0 }, verdict: '' };

var EG_POSITIONS = [
  { id: 'kp1', ar: 'ملك وبيدق ضد ملك', fen: '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', cap: 90 },
  { id: 'kp2', ar: 'ملك وبيدق ضد ملك، والبيدق على الجناح', fen: '8/8/8/4k3/8/8/6P1/6K1 w - - 0 1', cap: 90 },
  { id: 'rk1', ar: 'رخ ضد ملك', fen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1', cap: 70 },
  { id: 'rk2', ar: 'رخ ضد ملك، والملك في نص البورد', fen: '8/8/8/3k4/8/8/8/R3K3 w - - 0 1', cap: 70 },
  { id: 'rpr', ar: 'رخ وبيدق ضد رخ', fen: 'r3k3/8/8/8/8/8/4P3/R3K3 w - - 0 1', cap: 90 }
];

function egCall(o, names) {
  for (var i = 0; i < names.length; i++) {
    if (o && typeof o[names[i]] === 'function') { try { return !!o[names[i]](); } catch (e) { } }
  }
  return false;
}
function egMate(o) { return egCall(o, ['isCheckmate', 'in_checkmate']); }
function egStale(o) { return egCall(o, ['isStalemate', 'in_stalemate']); }
function egDrawn(o) {
  return egCall(o, ['isInsufficientMaterial', 'insufficient_material', 'isThreefoldRepetition', 'in_threefold_repetition', 'isDraw', 'in_draw']);
}
function egOver(o) {
  if (egCall(o, ['isGameOver', 'game_over'])) return true;
  if (egMate(o) || egStale(o) || egDrawn(o)) return true;
  try { return o.moves().length === 0; } catch (e) { return false; }
}

function egScoreSide(sc) {
  if (!sc) return null;
  if (sc.mate != null) return (sc.mate > 0) ? 100000 : -100000;
  return sc.cp;
}

function egLoad() {
  var el = $('egBox');
  var pos = endgame.queue[endgame.i];
  if (!pos) { egFinishAll(); return; }
  endgame.pos = pos;
  endgame.plies = 0;
  endgame.startEval = null;
  endgame.verdict = '';
  endgame.thinking = false;
  S.moves = []; S.positions = [pos.fen]; S.labels = []; S.ply = 0;
  cur = new Chess(pos.fen);
  S.orientation = 'w';
  goTo(0);
  var pm = panelEl(); if (pm) { pm.classList.add('masked'); pm.classList.add('hidden'); }
  var cc0 = $('coachCard'); if (cc0) cc0.classList.add('hidden');
  renderEgBox();
  requestAnalysis(pos.fen, 700, 1, function (res) {
    if (!endgame.on || !endgame.pos || endgame.pos.id !== pos.id) return;
    endgame.startEval = egScoreSide(res && res.score);
    renderEgBox();
  }, false, true);
}

function egStart() {
  endgame = { on: true, queue: EG_POSITIONS.slice(), i: 0, pos: null, startEval: null, plies: 0,
    thinking: false, score: { held: 0, lost: 0, mated: 0 }, verdict: '' };
  var rv = $('revModal'); if (rv) rv.classList.add('hidden');
  egLoad();
}

function egStop() {
  endgame.on = false; endgame.pos = null; endgame.thinking = false;
  var el = $('egBox'); if (el) { el.classList.add('hidden'); el.innerHTML = ''; }
  var p = panelEl(); if (p) { p.classList.remove('masked'); p.classList.remove('hidden'); }
  S.moves = []; S.positions = [new Chess().fen()]; S.labels = []; S.ply = 0;
  cur = new Chess();
  goTo(0);
  try { if (typeof renderCoach === 'function') renderCoach(); } catch (e) { }
}

function egFinishAll() {
  var el = $('egBox');
  if (!el) return;
  el.classList.remove('hidden');
  el.innerHTML = '<div class="rbhead">خلص تمرين النهايات</div>'
    + '<div class="rbline">حافظت على الأفضلية في ' + endgame.score.held + ' · ضيعتها في ' + endgame.score.lost
    + (endgame.score.mated ? (' · كش مات ' + endgame.score.mated) : '') + '</div>'
    + '<button type="button" class="ctl" id="egExit">اقفل التمرين</button>';
  var x = $('egExit'); if (x) x.onclick = egStop;
}

function egFinish() {
  var pos = endgame.pos;
  if (!pos) return;
  var fen = cur.fen();
  var done = function (finalSc) {
    var start = endgame.startEval, fin = finalSc;
    var v;
    if (egMate(cur)) {
      if (cur.turn() === 'b') { endgame.score.mated++; v = 'كش مات — جبتها صح.'; }
      else { endgame.score.lost++; v = 'المحرك عمل كش مات عليك.'; }
    } else if (egStale(cur) || egDrawn(cur)) {
      v = 'الموقف خلص تعادل.';
      if (start != null && start >= 250) { endgame.score.lost++; v += ' وده مش كفاية، كان عندك أفضلية.'; }
      else { endgame.score.held++; }
    } else if (start != null && fin != null) {
      if (fin >= start - 100) { endgame.score.held++; v = 'حافظت على الأفضلية (التقييم ' + egTxt(fin) + ').'; }
      else { endgame.score.lost++; v = 'ضيعت الأفضلية (التقييم ' + egTxt(fin) + ').'; }
    } else {
      v = 'خلصت الحركات المتاحة في الموضع.';
    }
    endgame.verdict = v;
    renderEgBox();
  };
  requestAnalysis(fen, 600, 1, function (res) {
    var sc = egScoreSide(res && res.score);
    if (sc != null && cur.turn() === 'b') sc = -sc;
    done(sc);
  }, false, true);
}

function egTxt(cp) {
  if (cp == null) return '؟';
  if (cp >= 90000) return 'كش مات لصالحك';
  if (cp <= -90000) return 'كش مات عليك';
  if (cp >= 1500) return 'كسب لصالحك';
  if (cp <= -1500) return 'خسارة';
  return (cp > 0 ? '+' : '') + (cp / 100).toFixed(1);
}

function egAfterUserMove() {
  if (!endgame.on || !endgame.pos || endgame.thinking) return;
  if (endgame.verdict) return;
  if (cur.turn() !== 'b') return;
  endgame.plies++;
  if (egOver(cur)) { egFinish(); return; }
  if (endgame.plies > (endgame.pos.cap == null ? 90 : endgame.pos.cap)) { egFinish(); return; }
  endgame.thinking = true;
  renderEgBox();
  var fen = cur.fen();
  requestAnalysis(fen, 450, 1, function (res) {
    if (!endgame.on || !endgame.pos) return;
    var uci = res && res.best;
    var m = uci ? moveFromUci(fen, uci) : null;
    endgame.thinking = false;
    if (!m) { egFinish(); return; }
    setTimeout(function () {
      if (!endgame.on || endgame.verdict) return;
      playMove(m.from, m.to, m.promotion);
      if (egOver(cur)) { egFinish(); return; }
      if (endgame.plies > (endgame.pos.cap == null ? 90 : endgame.pos.cap)) { egFinish(); return; }
      renderEgBox();
    }, 220);
  }, false, true);
}

function renderEgBox() {
  var el = $('egBox');
  if (!el) return;
  if (!endgame.on) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  var pos = endgame.pos;
  el.classList.remove('hidden');
  var h = '<div class="rbhead">تمرين النهايات · ' + (endgame.i + 1) + ' من ' + endgame.queue.length + '</div>';
  if (pos) {
    h += '<div class="rbline strong">' + ccEsc(pos.ar) + '</div>';
    h += '<div class="rbline">انت الأبيض. العب أحسن تقنية، والمحرك بيدافع.</div>';
    h += '<div class="rbline">التقييم الأول: ' + egTxt(endgame.startEval) + (endgame.thinking ? ' · المحرك بيفكر…' : '') + '</div>';
  }
  if (endgame.verdict) h += '<div class="rbline strong">' + ccEsc(endgame.verdict) + '</div>';
  h += '<div class="rbline">حافظت ' + endgame.score.held + ' · ضيعت ' + endgame.score.lost + ' · كش مات ' + endgame.score.mated + '</div>';
  if (endgame.verdict) h += '<button type="button" class="ctl" id="egNext">اللي بعده</button>';
  h += '<button type="button" class="ctl" id="egExit">اقفل التمرين</button>';
  el.innerHTML = h;
  var n = $('egNext'); if (n) n.onclick = function () { endgame.i++; endgame.verdict = ''; egLoad(); };
  var x = $('egExit'); if (x) x.onclick = egStop;
}

/* ---------- retry a critical moment: hide the answer, he plays, engine answers ---------- */
var retry = { on: false, ply: 0, before: null, best: null, san: null, backup: null, played: null };

function panelEl() { return document.querySelector('.panel'); }

function startRetry(ply) {
  if (!S.moves.length || ply < 1 || ply > S.moves.length) return;
  var cB = S.cache[S.positions[ply - 1]];
  if (!cB || !cB.score || !cB.best) { var el0 = $('retryBox'); if (el0) { el0.classList.remove('hidden'); el0.innerHTML = '<div class="rbline">مفيش تحليل كفاية للنقلة دي عشان نجربها.</div>'; } return; }
  retry = {
    on: true, ply: ply, before: winPct(cB.score), best: cB.best, san: S.moves[ply - 1].san,
    backup: { moves: S.moves.slice(), positions: S.positions.slice(), labels: S.labels.slice(), ply: S.ply },
    played: null
  };
  goTo(ply - 1);
  var p = panelEl(); if (p) p.classList.add('masked');
  renderRetryBox();
}

function renderRetryBox() {
  var el = $('retryBox');
  if (!el) return;
  if (!retry.on) {
    el.classList.add('hidden');
    el.innerHTML = '';
    var p = panelEl(); if (p) p.classList.remove('masked');
    return;
  }
  el.classList.remove('hidden');
  el.innerHTML = '<div class="rbhead">جرّبها تاني</div>'
    + '<div class="rbline">الموقف قبل ' + ccEsc(Math.ceil(retry.ply / 2) + '. ' + retry.san) + ' — والرد مخفي.</div>'
    + '<div class="rbline">العب نقلتك على اللوحة من الموضع ده.</div>'
    + '<div class="rbline">اللي لعبته: ' + ccEsc(retry.played || '…') + '</div>'
    + '<button type="button" class="ctl" id="retryBack">رجّع المباراة زي ما كانت</button>';
  var b = $('retryBack');
  if (b) b.onclick = endRetry;
}

function endRetry() {
  if (!retry.on) return;
  var b = retry.backup;
  retry.on = false; retry.played = null;
  var p = panelEl(); if (p) p.classList.remove('masked');
  renderRetryBox();
  if (b) {
    S.moves = b.moves; S.positions = b.positions; S.labels = b.labels;
    goTo(b.ply);
    recomputeLabels();
  }
}

function retryUserMoved() {
  if (!retry.on || retry.played) return;
  if (S.ply < retry.ply) return;
  var fenAfter = S.positions[S.ply];
  var playedMove = S.moves[S.ply - 1];
  retry.played = playedMove ? playedMove.san : '';
  var pp = panelEl(); if (pp) pp.classList.remove('masked');
  renderRetryBox();
  var tries = 0;
  var iv = setInterval(function () {
    var c = S.cache[fenAfter];
    tries++;
    if ((c && c.best) || tries > 30) {
      clearInterval(iv);
      var after = (c && c.score) ? (100 - winPct(c.score)) : null;
      if (c && c.best) {
        var mv = null;
        try {
          var g = new Chess(fenAfter);
          mv = g.move({ from: c.best.slice(0, 2), to: c.best.slice(2, 4), promotion: c.best.length > 4 ? c.best.charAt(4) : undefined });
        } catch (e) { mv = null; }
        if (mv) playMove(mv.from, mv.to, mv.promotion);
      }
      retryVerdict(after);
    }
  }, 400);
}

function retryVerdict(after) {
  var el = $('retryBox');
  if (!el || !retry.on) return;
  var before = retry.before;
  var bestSan = null;
  try { bestSan = sanOf(retry.backup.positions[retry.ply - 1], retry.best); } catch (e) { bestSan = null; }
  var line;
  if (after == null) line = 'مش عارف أقيّم النقلة دي دلوقتي، جرّب تاني بعد شوية.';
  else if (after >= before - 2) line = 'نقلتك دي أحسن من اللي لعبتها في المباراة.';
  else line = 'نقلتك دي خسّرت حوالي ' + Math.round(before - after) + ' نقطة من فرصتك، واللي كان أحسن: ' + (bestSan || '—') + '.';
  el.innerHTML = '<div class="rbhead">جرّبها تاني</div>'
    + '<div class="rbline">فرصتك قبل النقلة: ' + Math.round(before) + '%.</div>'
    + '<div class="rbline">لعبت ' + ccEsc(retry.played || '') + '، وبقت ' + (after == null ? '؟' : Math.round(after) + '%') + '.</div>'
    + '<div class="rbline strong">' + ccEsc(line) + '</div>'
    + '<button type="button" class="ctl" id="retryBack">رجّع المباراة زي ما كانت</button>';
  var b = $('retryBack');
  if (b) b.onclick = endRetry;
}

/* ---------- critical moments: the few plies that decided the game ---------- */
function momentsList() {
  var n = S.moves.length, out = [], seen = {};
  var firstSwing = null, threw = null, flip = null, biggest = null;
  for (var i = 1; i <= n; i++) {
    var cB = S.cache[S.positions[i - 1]], cA = S.cache[S.positions[i]];
    if (!cB || !cA || !cB.score || !cA.score) continue;
    if (!cB.best) continue;
    var before = winPct(cB.score), after = 100 - winPct(cA.score);
    var drop = before - after;
    var row = {
      ply: i, before: Math.round(before), after: Math.round(after), drop: drop,
      san: S.moves[i - 1].san, side: (i % 2 === 1) ? 'الأبيض' : 'الأسود',
      best: sanOf(S.positions[i - 1], cB.best)
    };
    if (!firstSwing && drop >= 25) firstSwing = row;
    if (!threw && before >= 75 && after < 60) threw = row;
    if (!flip && before >= 55 && after <= 45) flip = row;
    if (!biggest || drop > biggest.drop) biggest = row;
  }
  function push(row, title) {
    if (!row || seen[row.ply]) return;
    seen[row.ply] = 1;
    row.title = title;
    out.push(row);
  }
  push(threw, 'فوز كان في إيده');
  push(firstSwing, 'أول هبوط كبير');
  push(flip, 'الموقف اتقلب');
  push(biggest, 'أكبر هبوط');
  return out.slice(0, 4);
}

function renderMoments() {
  var el = $('moments');
  if (!el) return;
  if (!review || review.running || !S.moves || !S.moves.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  var list = [];
  try { list = momentsList(); } catch (e) { list = []; }
  if (!list.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  var h = '<div class="momhead">لحظات المباراة</div>';
  for (var i = 0; i < list.length; i++) {
    var m = list[i];
    h += '<button type="button" class="mom" data-ply="' + m.ply + '">'
      + '<span class="momtitle">' + ccEsc(m.title) + ' · ' + ccEsc(m.side) + '</span>'
      + '<span class="momline">' + ccEsc(Math.ceil(m.ply / 2) + '. ' + m.san)
      + ' · قبل ' + m.before + '% بعد ' + m.after + '%'
      + (m.best && m.best !== m.san ? ' · الأفضل ' + ccEsc(m.best) : '') + '</span>'
      + '<span class="momretry" data-retry="' + m.ply + '">جرّبها تاني</span>'
      + '</button>';
  }
  el.innerHTML = h;
  el.classList.remove('hidden');
}

/* ---------- the clock: only from clock times the game data actually carries ---------- */
function clocksFromPgn(txt) {
  var s = String(txt || ''), out = [], ply = 0, i = 0, n = s.length, got = 0;
  while (i < n) {
    var c = s.charAt(i);
    if (c === '{') {
      var j = s.indexOf('}', i);
      if (j < 0) break;
      var m = /%clk\s+(\d+):(\d+)(?::([\d.]+))?/.exec(s.slice(i, j + 1));
      if (m && ply > 0) {
        out[ply - 1] = parseInt(m[1], 10) * 3600 + parseInt(m[2], 10) * 60 + (m[3] ? parseFloat(m[3]) : 0);
        got++;
      }
      i = j + 1;
      continue;
    }
    if (c === '[') { var k = s.indexOf(']', i); i = k < 0 ? n : k + 1; continue; }
    if (c === ';') { var nl = s.indexOf('\n', i); i = nl < 0 ? n : nl + 1; continue; }
    if (/\s/.test(c)) { i++; continue; }
    var e = i;
    while (e < n && !/[\s{\[;]/.test(s.charAt(e))) e++;
    var tok = s.slice(i, e);
    i = e;
    if (/^\d+\.*$/.test(tok)) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) continue;
    if (/^\$/.test(tok)) continue;
    ply++;
  }
  if (!got || !ply) return null;
  /* a clock on only some of the moves is not a timeline, so it is not used at all */
  for (var q = 0; q < ply; q++) { if (out[q] == null) return null; }
  return out;
}

function fmtClock(sec) {
  if (sec == null || isNaN(sec)) return '—';
  var t = Math.max(0, Math.round(sec));
  var m = Math.floor(t / 60), s = t % 60;
  return m + ':' + (s < 10 ? '0' : '') + s;
}

function clockBase() {
  var tc = String((S.meta && S.meta.timeControl) || '');
  var m = /^(\d+)(?:\+\d+)?$/.exec(tc);
  if (m) return parseInt(m[1], 10);
  var m2 = /^(\d+)\/(\d+)$/.exec(tc);
  if (m2) return parseInt(m2[2], 10) * 86400;
  return null;
}

function renderClock() {
  var el = $('clockBox');
  if (!el) return;
  if (!S.moves || !S.moves.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  if (!S.clocks) {
    el.classList.remove('hidden');
    el.innerHTML = '<div class="rbhead">الساعة</div>'
      + '<div class="rbline">المباراة دي مش فيها أوقات محفوظة، فمفيش حاجة أعرضها عن الساعة.</div>';
    return;
  }
  var h = '<div class="rbhead">الساعة</div>';
  if (S.ply > 0) {
    var side = (S.ply % 2 === 1) ? 'الأبيض' : 'الأسود';
    h += '<div class="rbline">بعد ' + ccEsc(Math.ceil(S.ply / 2) + '. ' + S.moves[S.ply - 1].san) + ': ' + side + ' ' + fmtClock(S.clocks[S.ply - 1]) + '</div>';
  }
  var me = S.mySide;
  if (me) {
    var base = clockBase(), spent = [], i, prev;
    for (i = 1; i <= S.moves.length; i++) {
      if ((i % 2 === 1) !== (me === 'w')) continue;
      /* the same player's previous clock is three plies back; the first move of each side starts from the base */
      prev = (i <= 2) ? base : S.clocks[i - 3];
      if (prev == null) continue;
      var used = prev - S.clocks[i - 1];
      if (used >= 0 && used < 3600) spent.push({ ply: i, used: used, left: S.clocks[i - 1], san: S.moves[i - 1].san });
    }
    if (spent.length) {
      var sum = 0, slow = spent[0];
      for (i = 0; i < spent.length; i++) { sum += spent[i].used; if (spent[i].used > slow.used) slow = spent[i]; }
      h += '<div class="rbline">متوسط وقتك للنقلة: ' + fmtClock(sum / spent.length)
        + ' · أطول تفكير: ' + fmtClock(slow.used) + ' في ' + ccEsc(Math.ceil(slow.ply / 2) + '. ' + slow.san) + '</div>';
      var bad = [], low = 0;
      for (i = 0; i < spent.length; i++) {
        var L = S.labels[spent[i].ply - 1];
        if (L && (L.key === 'blunder' || L.key === 'mistake')) bad.push(fmtClock(spent[i].left) + ' على ' + Math.ceil(spent[i].ply / 2) + '. ' + spent[i].san);
        if (spent[i].left < 10) low++;
      }
      if (bad.length) h += '<div class="rbline">وقتك كان فاضل لما غلطت: ' + ccEsc(bad.slice(0, 3).join(' · ')) + '</div>';
      if (low) h += '<div class="rbline">لعبت ' + low + ' نقلة وانت فاضل عندك أقل من 10 ثواني.</div>';
    }
  }
  el.innerHTML = h;
  el.classList.remove('hidden');
}


/* ---------- backup / restore of saved reviews ---------- */
function bkBytes(n) {
  if (n < 1024) return n + ' بايت';
  if (n < 1048576) return (Math.round(n / 102.4) / 10) + ' كيلو';
  return (Math.round(n / 104857.6) / 10) + ' ميجا';
}
function bkReadAll() {
  return gdb().then(function (db) {
    return new Promise(function (res, rej) {
      var out = { games: [], trainer: [] };
      var t1 = db.transaction(GSTORE, 'readonly').objectStore(GSTORE).getAll();
      t1.onsuccess = function () {
        out.games = t1.result || [];
        var t2 = db.transaction(TSTORE, 'readonly').objectStore(TSTORE).getAll();
        t2.onsuccess = function () { out.trainer = t2.result || []; res(out); };
        t2.onerror = function () { rej(t2.error); };
      };
      t1.onerror = function () { rej(t1.error); };
    });
  });
}
function bkInfo() {
  var el = $('bkMsg');
  if (!el) return;
  bkReadAll().then(function (d) {
    var n = d.games.length;
    var json = bkBuild(d);
    if (window.__bkNote) { el.textContent = window.__bkNote; window.__bkNote = ''; return; }
    el.textContent = 'محفوظ عندك ' + n + ' مراجعة، حجمها ' + bkBytes(json.length) + ' لوحدها على الجهاز ده.';
  }).catch(function () { el.textContent = 'مش قادر أقرا المخزن دلوقتي.'; });
}
function bkBuild(d) {
  return JSON.stringify({ app: 'movelab', kind: 'reviews-backup', v: 1, at: new Date().toISOString(), games: d.games, trainer: d.trainer });
}
function bkExport() {
  var el = $('bkMsg');
  bkReadAll().then(function (d) {
    if (!d.games.length) { if (el) el.textContent = 'مفيش مراجعات تتصدر لسه.'; return; }
    var json = bkBuild(d);
    var dt = new Date(), pad = function (x) { return (x < 10 ? '0' : '') + x; };
    var name = 'movelab-' + dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate()) + '.json';
    var blob = new Blob([json], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 2000);
    if (el) el.textContent = 'صدرت ' + d.games.length + ' مراجعة في ملف ' + name + ' حجمه ' + bkBytes(json.length) + '.';
  }).catch(function () { if (el) el.textContent = 'التصدير فشل. جرّب تاني.'; });
}
function bkRestore(file) {
  var el = $('bkMsg');
  if (!file) return;
  var rd = new FileReader();
  rd.onload = function () {
    var data = null;
    try { data = JSON.parse(String(rd.result)); } catch (e) { if (el) el.textContent = 'الملف ده مش نسخة صالحة.'; return; }
    if (!data || data.kind !== 'reviews-backup' || !data.games || !data.games.length) {
      if (el) el.textContent = 'الملف ده مش نسخة صالحة.'; return;
    }
    gdb().then(function (db) {
      var tx = db.transaction([GSTORE, TSTORE], 'readwrite');
      var og = tx.objectStore(GSTORE), ot = tx.objectStore(TSTORE), i, added = 0, seen = {};
      var check = og.getAllKeys();
      check.onsuccess = function () {
        var have = {};
        var keys = check.result || [];
        for (i = 0; i < keys.length; i++) have[keys[i]] = 1;
        for (i = 0; i < data.games.length; i++) {
          var g = data.games[i];
          if (!g || !g.id || !g.pgn) continue;
          if (!have[g.id]) added++;
          seen[g.id] = 1;
          try { og.put(g); } catch (e) { }
        }
        var tr = data.trainer || [];
        for (i = 0; i < tr.length; i++) { if (tr[i] && tr[i].key) { try { ot.put(tr[i]); } catch (e) { } } }
        tx.oncomplete = function () {
          window.__bkNote = 'تم الاسترجاع: ' + added + ' مراجعة جديدة، و' + (data.games.length - added) + ' كانت موجودة قبل كده.';
          if (el) el.textContent = window.__bkNote;
          try { renderReviews(); } catch (e) { }
        };
        tx.onerror = function () { if (el) el.textContent = 'الاسترجاع فشل. جرّب تاني.'; };
      };
    }).catch(function () { if (el) el.textContent = 'مش قادر أفتح المخزن.'; });
  };
  rd.readAsText(file);
}
function wireBackup() {
  var ex = $('bkBtn');
  if (ex && !ex.__wired) { ex.__wired = 1; ex.addEventListener('click', bkExport); }
  var im = $('rsBtn'), fi = $('rsFile');
  if (im && !im.__wired) { im.__wired = 1; im.addEventListener('click', function () { if (fi) fi.click(); }); }
  if (fi && !fi.__wired) {
    fi.__wired = 1;
    fi.addEventListener('change', function () { bkRestore(fi.files && fi.files[0]); fi.value = ''; });
  }
}

/* ---------- saved reviews: every analysed game stays on the phone ---------- */
var GDB = 'chess-games', GSTORE = 'games', TSTORE = 'trainer', gdbPromise = null;

function gdb() {
  if (gdbPromise) return gdbPromise;
  gdbPromise = new Promise(function (res, rej) {
    if (!window.indexedDB) { rej(new Error('no idb')); return; }
    var r = indexedDB.open(GDB, 2);
    r.onupgradeneeded = function () {
      try { if (!r.result.objectStoreNames.contains(GSTORE)) r.result.createObjectStore(GSTORE, { keyPath: 'id' }); } catch (e) { }
      try { if (!r.result.objectStoreNames.contains(TSTORE)) r.result.createObjectStore(TSTORE, { keyPath: 'key' }); } catch (e) { }
    };
    r.onsuccess = function () { res(r.result); };
    r.onerror = function () { rej(r.error || new Error('idb')); };
  });
  return gdbPromise;
}

function hashStr(s) {
  var h = 5381, i;
  for (i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function reviewRecord() {
  var meta = S.meta || {};
  var evals = [], i;
  for (i = 0; i < S.positions.length; i++) {
    var c = S.cache[S.positions[i]];
    evals.push(c && c.score ? { s: c.score, b: c.best, d: c.depth || 0 } : null);
  }
  var counts = { w: {}, b: {} }, wSum = 0, wN = 0, bSum = 0, bN = 0, scored = 0;
  for (i = 0; i < S.labels.length; i++) {
    var L = S.labels[i];
    if (!L || !LABELS[L.key]) continue;
    var side = (i % 2 === 0) ? 'w' : 'b';
    counts[side][L.key] = (counts[side][L.key] || 0) + 1;
    if (L.key === 'book') continue;
    scored++;
    var acc = moveAccuracy(L.drop);
    if (side === 'w') { wSum += acc; wN++; } else { bSum += acc; bN++; }
  }
  return {
    id: hashStr(String(S.pgnText || '') + '|' + (meta.url || '')),
    mySide: S.mySide || null,
    clocks: S.clocks || null,
    pgn: S.pgnText || '',
    san: S.moves.map(function (m) { return m.san; }),
    meta: meta,
    evals: evals,
    counts: counts,
    labelKeys: S.labels.map(function (L) { return L ? L.key : null; }),
    scored: scored,
    accW: (wN && isFinite(wSum)) ? Math.round(wSum / wN) : null,
    accB: (bN && isFinite(bSum)) ? Math.round(bSum / bN) : null,
    plyCount: S.moves.length,
    engine: engineFull ? 'full' : 'lite',
    mode: reviewMode,
    stamp: {
      build: APP_BUILD,
      engine: engineFull ? 'full' : 'lite',
      mode: reviewMode,
      first: rmode().first,
      deep: rmode().deep,
      cap: rmode().cap,
      rules: RULES_VER,
      depth: revMinDepth(evals)
    },
    savedAt: Date.now()
  };
}

function revMinDepth(evals) {
  var d = null, i;
  for (i = 0; i < (evals || []).length; i++) {
    var e = evals[i];
    if (!e || !e.d) continue;
    if (d == null || e.d < d) d = e.d;
  }
  return d;
}

function revStampText(r) {
  var s = r && r.stamp;
  if (!s) return ' · نسخة أقدم';
  var eng = s.engine === 'full' ? 'محرك كامل' : 'محرك خفيف';
  var mode = s.mode === 'accurate' ? 'دقيق' : 'سريع';
  var dep = s.depth ? ('عمق ' + s.depth) : 'عمق —';
  return ' · ' + eng + ' · ' + mode + ' · ' + dep + ' · قواعد ' + (s.rules || '—') + ' · بناء ' + (s.build || '—');
}

function saveReview() {
  if (!S.moves.length || S.moves.length < 4 || !S.pgnText) return;
  try {
    var rec = reviewRecord();
    gdb().then(function (db) {
      db.transaction(GSTORE, 'readwrite').objectStore(GSTORE).put(rec);
    }).catch(function () { });
  } catch (e) { }
}

/* archive filter state: text query + one quick filter */
var revRows = [], revFilter = { q: '', f: 'all' };

function revSideOf(r) {
  var s = (r && r.mySide) || '';
  if (s === 'w' || s === 'white') return 'w';
  if (s === 'b' || s === 'black') return 'b';
  return '';
}

function revOutcome(r) {
  var res = ((r.meta && r.meta.result) || '').trim(), side = revSideOf(r);
  if (res === '1/2-1/2' || res === '1/2') return 'draw';
  if (!side) return '';
  if (res === '1-0') return side === 'w' ? 'win' : 'loss';
  if (res === '0-1') return side === 'b' ? 'win' : 'loss';
  return '';
}

function revHay(r) {
  var m = r.meta || {}, bits = [m.white || '', m.black || '', m.date || '', m.result || '', m.timeClass || ''];
  try {
    var op = openingOf(r.san || []);
    if (typeof op === 'string') bits.push(op);
    else if (op && op.name) bits.push(op.name);
  } catch (e) { }
  bits.push((r.san || []).slice(0, 8).join(' '));
  return bits.join(' ').toLowerCase();
}

function revMatches(r) {
  var f = revFilter.f;
  if (f === 'white' && revSideOf(r) !== 'w') return false;
  if (f === 'black' && revSideOf(r) !== 'b') return false;
  if (f === 'win' && revOutcome(r) !== 'win') return false;
  if (f === 'draw' && revOutcome(r) !== 'draw') return false;
  if (f === 'loss' && revOutcome(r) !== 'loss') return false;
  var q = (revFilter.q || '').trim().toLowerCase();
  if (!q) return true;
  return revHay(r).indexOf(q) >= 0;
}

function drawRevList() {
  var el = $('revList'), cnt = $('revCount'), tools = $('revTools');
  if (!el) return;
  var rows = revRows, shown = [], i;
  for (i = 0; i < rows.length; i++) { if (revMatches(rows[i])) shown.push(rows[i]); }
  if (tools) tools.classList.toggle('hidden', rows.length < 1);
  if (cnt) cnt.textContent = rows.length ? ('بتشوف ' + shown.length + ' من ' + rows.length) : '';
  var h = '';
  for (i = 0; i < shown.length; i++) {
    var r = shown[i], m = r.meta || {};
    var acc = (r.accW != null && r.accB != null) ? (' · دقة ' + r.accW + '%/' + r.accB + '%') : '';
    var phTxt = '';
    try {
      var f = gameFacts(r);
      if (f.phase) {
        var pv = function (o) { return (o && o.n && isFinite(o.s / o.n)) ? Math.round(o.s / o.n) + '%' : '—'; };
        phTxt = ' · افتتاح ' + pv(f.phase.open) + ' · وسط ' + pv(f.phase.mid) + ' · نهاية ' + pv(f.phase.end);
      }
    } catch (e) { }
    var blunders = ((r.counts && r.counts.w && r.counts.w.blunder) || 0) + ((r.counts && r.counts.b && r.counts.b.blunder) || 0);
    var prg = r.progress || null;
    var doneN = prg ? Math.min(prg.i || 0, prg.total || 0) : 0;
    var totN = prg ? (prg.total || 0) : 0;
    var partTxt = r.partial
      ? (' · متوقف عند نقلة ' + doneN + ' من ' + totN + ' · دوس تكمّل التحليل')
      : '';
    h += '<button type="button" class="revrow' + (r.partial ? ' partial' : '') + '" data-id="' + r.id + '">'
      + '<span class="revmain">' + ccEsc((m.white || '؟') + ' ضد ' + (m.black || '؟')) + '</span>'
      + '<span class="revsub">' + ccEsc(m.date || '') + (m.result ? ' · ' + ccEsc(m.result) : '')
      + ' · ' + r.plyCount + ' نقلة' + acc + (blunders ? ' · ' + blunders + ' غلطة كبيرة' : '')
      + ' · ' + (r.mode === 'accurate' ? 'تحليل دقيق' : 'تحليل سريع') + phTxt + partTxt + ccEsc(revStampText(r)) + '</span>'
      + '</button>';
  }
  el.innerHTML = h || '<div class="dashnote">مفيش مراجعة مطابقة للفلتر ده.</div>';
}

function wireRevTools() {
  var box = $('revTools');
  if (!box || box.__wired) return;
  box.__wired = 1;
  var inp = $('revSearch');
  if (inp) inp.addEventListener('input', function () { revFilter.q = inp.value || ''; drawRevList(); });
  box.addEventListener('click', function (ev) {
    var b = ev.target && ev.target.closest ? ev.target.closest('.rf') : null;
    if (!b) return;
    var fs = box.querySelectorAll('.rf'), i;
    for (i = 0; i < fs.length; i++) fs[i].classList.remove('on');
    b.classList.add('on');
    revFilter.f = b.getAttribute('data-f') || 'all';
    drawRevList();
  });
}

function renderReviews() {
  var el = $('revList'), msg = $('revMsg');
  if (!el) return;
  try { if (typeof rtBoot === 'function') rtBoot(); } catch (e) { }
  el.innerHTML = '';
  if (msg) msg.textContent = 'بجيب مراجعاتك…';
  gdb().then(function (db) {
    var req = db.transaction(GSTORE, 'readonly').objectStore(GSTORE).getAll();
    req.onsuccess = function () {
      var rows = (req.result || []).slice().sort(function (x, y) { return (y.savedAt || 0) - (x.savedAt || 0); });
      try { tdbAll().then(function (d) { renderDaily(d); }).catch(function () { }); } catch (e0) { }
      if (!rows.length) {
        try { renderDash(null); renderOpenings(null); } catch (e) { }
        if (msg) msg.textContent = 'لسه مفيش مراجعات محفوظة. حمّل مباراة وسيب التحليل يخلص، وهتتحفظ هنا لوحدها.';
        return;
      }
      var st = null;
      try { st = reviewStats(rows); } catch (e) { st = null; }
      try { renderDash(st); renderOpenings(st); } catch (e2) { }
      try { tdbAll().then(function (d) { renderDaily(d); }).catch(function () { }); } catch (e3) { }
      if (msg) msg.textContent = 'محفوظ عندك ' + rows.length + ' مراجعة. دوس على أي واحدة تفتحها بنفس التحليل من غير ما يتحسب تاني.';
      revRows = rows;
      try { wireBackup(); bkInfo(); } catch (e) { }
      try { wireRevTools(); } catch (e) { }
      drawRevList();
    };
  }).catch(function () { if (msg) msg.textContent = 'مش قادر أفتح مخزن المراجعات في المتصفح ده.'; });
}

function openSaved(id, fresh) {
  gdb().then(function (db) {
    var req = db.transaction(GSTORE, 'readonly').objectStore(GSTORE).get(id);
    req.onsuccess = function () {
      var r = req.result;
      if (!r) return;
      var err = loadPgnText(r.pgn);
      if (err) { if ($('revMsg')) $('revMsg').textContent = err; return; }
      S.mySide = r.mySide || null;
      S.clocks = r.clocks || null;
      if (S.meta && r.meta) {
        S.meta.url = r.meta.url || '';
        S.meta.timeClass = r.meta.timeClass || '';
        S.meta.timeControl = r.meta.timeControl || '';
      }
      if (fresh) {
        forgetFens(S.positions);
      } else {
        for (var i = 0; i < r.evals.length && i < S.positions.length; i++) {
          var e = r.evals[i];
          if (!e || !e.s) continue;
          S.cache[S.positions[i]] = { fen: S.positions[i], score: e.s, best: e.b, second: null, depth: e.d || 0, ms: 1e9, lines: [] };
        }
      }
      var rv = $('revModal'); if (rv) rv.classList.add('hidden');
      recomputeLabels();
      startReview();
    };
  }).catch(function () { });
}

/* ---------- short Arabic comment for the move on screen ---------- */
function sanOf(fen, uci) {
  if (!uci || uci.length < 4) return null;
  try {
    var g = new Chess(fen);
    var mv = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci.charAt(4) : undefined });
    return mv ? mv.san : null;
  } catch (e) { return null; }
}

function moveKinds(ply) {
  var m = S.moves[ply - 1] || {};
  var san = String(m.san || '');
  var k = {
    capture: san.indexOf('x') >= 0,
    check: san.indexOf('+') >= 0,
    mate: san.indexOf('#') >= 0,
    castle: san.indexOf('O-O') === 0,
    promo: san.indexOf('=') >= 0,
    queen: /^Q/.test(san),
    develop: false
  };
  if (/^[NBRQK]/.test(san) && !k.capture && ply <= 14) {
    var back = (ply % 2 === 1) ? '1' : '8';
    if (String(m.from || '').charAt(1) === back) k.develop = true;
  }
  return k;
}

function kindWords(k) {
  if (k.mate) return '\u0643\u0634 \u0645\u0627\u062a';
  if (k.check) return '\u0643\u0634';
  if (k.castle) return '\u062a\u062d\u0635\u064a\u0646 \u0627\u0644\u0645\u0644\u0643';
  if (k.promo) return '\u062a\u0631\u0642\u064a\u0629 \u0628\u064a\u062f\u0642';
  if (k.capture) return k.queen ? '\u0623\u062e\u062f \u0627\u0644\u0648\u0632\u064a\u0631' : '\u0623\u062e\u062f \u0642\u0637\u0639\u0629';
  if (k.develop) return '\u062a\u0637\u0648\u064a\u0631 \u0642\u0637\u0639\u0629';
  return '';
}

function pick(list, ply) { return list[ply % list.length]; }

/* ---------- المدرب: سطر أو تلاتة من أرقام المحرك وخطه المحسوب ---------- */
function vary(list, seed) { return list[Math.abs(seed) % list.length]; }

function fmtPawns(score, fen) {
  if (!score) return null;
  var turn = sideToMove(fen);
  if (typeof score.mate === 'number') {
    var wm = turn === 'w' ? score.mate : -score.mate;
    if (wm === 0) return 'كش مات';
    return wm > 0 ? 'مات في ' + wm : 'مات عليك في ' + Math.abs(wm);
  }
  var cp = turn === 'w' ? score.cp : -score.cp;
  var v = cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

/* first move of the engine's own line from this position, replayed */
function pvFirstOf(fen) {
  var c = S.cache[fen];
  if (!c || !c.lines || !c.lines.length) return null;
  var first = c.lines[0];
  var pv = first && first.pv && first.pv.length ? first.pv : (first && first.uci ? [first.uci] : []);
  if (!pv.length) return null;
  var uci = pv[0];
  if (!uci || uci.length < 4) return null;
  try {
    var g = new Chess(fen);
    var mv = g.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci.charAt(4) : undefined });
    if (!mv) return null;
    return { san: mv.san, capture: !!mv.captured, captured: mv.captured || null, to: mv.to };
  } catch (e) { return null; }
}

function coachSentences(ply) {
  var m = S.moves[ply - 1];
  if (!m) return [];
  var k = moveKinds(ply);
  var L = S.labels[ply - 1] || null;
  var fenB = S.positions[ply - 1], fenA = S.positions[ply];
  var seed = ply * 7 + String(m.san || '').length;
  var piece = PIECE_AR[m.piece] || 'قطعة';
  var capPiece = m.captured ? (PIECE_AR[m.captured] || 'قطعة') : 'قطعة';
  var out = [];

  if (k.mate) out.push(vary(['كش مات، المباراة خلصت هنا.', 'دي كش مات، مفيش رد بعدها.'], seed));
  else if (k.castle) out.push(vary(['حصّنت الملك وطلّعت الرخ من الضلمة.', 'التحصين خلا الملك أأمن والرخ دخل اللعب.'], seed));
  else if (k.promo) out.push('رقّيت البيدق لـ' + (PIECE_AR[m.promotion] || 'قطعة') + ' على ' + m.to + '.');
  else if (k.capture) out.push(vary([
    'خدت ' + capPiece + ' على ' + m.to + '.',
    'ال' + piece + ' أخد ال' + capPiece + ' على ' + m.to + '.',
    'كسبت ' + capPiece + ' هنا على ' + m.to + '.'
  ], seed));
  else if (k.develop) out.push(vary(['طوّرت ال' + piece + ' لـ ' + m.to + '.', 'ال' + piece + ' طلع من بيته لـ ' + m.to + '.'], seed));
  else out.push(vary(['ال' + piece + ' راح لـ ' + m.to + '.', 'نقلة هادية، ال' + piece + ' على ' + m.to + '.'], seed));
  if (k.check && !k.mate) out[out.length - 1] = out[out.length - 1].replace(/\.$/, '') + vary([' بكش على الملك.', '، وكش كمان.'], seed + 2);

  if (!L) {
    if (review.running) out.push(vary(['المحرك لسه بيحسب النقلة دي، هحكم عليها أول ما يخلص.', 'لسه بحسبها، استنى ثانية وأقولك رأيي فيها.'], seed));
    else if (engineDead) out.push('المحرك مش شغال هنا، فمش هحكم على النقلة من غير أرقام.');
    else out.push('مفيش تقييم محفوظ للنقلة دي، ومش هحكم عليها من غير أرقام.');
    return out.slice(0, 3);
  }

  if (L.key === 'book') {
    out.push(vary(['نقلة معروفة من كتاب الافتتاح، فمش محسوبة في الدقة.', 'الموضع ده لسه في الكتاب، مفيش حكم عليها.'], seed));
    var pbk = pvFirstOf(fenA);
    if (pbk) out.push('المحرك شايف رد الخصم ' + pbk.san + '.');
    return out.slice(0, 3);
  }

  var wB = null, wA = null;
  try {
    var sB = scoreAt(fenB), sA = scoreAt(fenA);
    if (sB && sA) { wB = Math.round(winPct(sB)); wA = 100 - Math.round(winPct(sA)); }
  } catch (e) { }

  var good = (L.key === 'best' || L.key === 'great' || L.key === 'brilliant' || L.key === 'excellent' || L.key === 'good' || L.isBest);
  var bestSan = L.best ? sanOf(fenB, L.best) : null;
  var evalB = fmtPawns(scoreAt(fenB), fenB);
  var scEvalB = scoreAt(fenB);
  if (scEvalB && typeof scEvalB.cp === 'number' && Math.abs(scEvalB.cp) <= 30) evalB = 'متعادل تقريبًا';

  if (good) {
    if (L.isBest || L.key === 'best') {
      out.push(vary(['المحرك شايفها أحسن حاجة في الموضع.', 'دي نفس النقلة اللي المحرك كان هيختارها.', 'مفيش أحسن منها هنا حسب المحرك.'], seed + 1));
    } else if (L.key === 'great' || L.key === 'brilliant') {
      out.push(vary(['اختيار قوي، والمحرك موافق عليه.', 'دي من أنضف النقلات في الموضع.'], seed + 1));
    } else {
      var dropTxt = (typeof L.drop === 'number' && L.drop >= 2) ? ' ونزلت ' + Math.round(L.drop) + ' نقط بس' : '';
      out.push(vary(['نقلة سليمة' + dropTxt + '.', 'مقبولة' + dropTxt + '.'], seed + 1));
    }
    if (wA !== null) out.push('فرصك بعدها حوالي ' + wA + '%.');
  } else {
    var word = L.key === 'inaccuracy' ? 'نقلة مش دقيقة' : (L.key === 'mistake' ? 'غلطة' : 'غلطة كبيرة');
    if (wB !== null && wA !== null) out.push(word + '، فرصك نزلت من ' + wB + '% لـ ' + wA + '%.');
    else out.push(word + '.');
  }

  if (!good && bestSan) {
    out.push('الأفضل كان ' + bestSan + (evalB ? '، وكان التقييم هيفضل ' + evalB : '') + '.');
  } else {
    var pf = pvFirstOf(fenA);
    if (pf && pf.capture) out.push('والمحرك شايف الخصم يرد بـ' + pf.san + ' وياخد ال' + (PIECE_AR[pf.captured] || 'قطعة') + ' على ' + pf.to + '.');
    else if (pf) out.push('المحرك متوقع بعدها ' + pf.san + '.');
  }
  return out.slice(0, 3);
}

function renderCoach() {
  var card = $('coachCard'), el = $('coachText');
  if (!card || !el) return;
  var inDrill = (typeof endgame !== 'undefined' && endgame && endgame.on)
    || (typeof trainer !== 'undefined' && trainer && trainer.on);
  if (inDrill) { el.textContent = ''; card.classList.add('hidden'); return; }
  var txt = '';
  try { txt = (S.ply > 0) ? coachSentences(S.ply).join(' ') : ''; } catch (e) { txt = ''; }
  var more = card.querySelector('.coachmore');
  if (!txt) {
    el.textContent = '';
    card.classList.add('hidden');
    var hd0 = document.querySelector('header.hd');
    if (hd0) hd0.classList.remove('hidden');
    return;
  }
  el.textContent = txt;
  var hd = document.querySelector('header.hd');
  if (hd) hd.classList.toggle('hidden', true);
  card.classList.remove('open');
  card.setAttribute('aria-expanded', 'false');
  card.classList.remove('hidden');
  var clipped = el.scrollHeight > el.clientHeight + 2;
  if (more) more.textContent = clipped ? 'اضغط للتوسيع' : '';
  card.__clipped = clipped;
}

function wireCoach() {
  var card = $('coachCard');
  if (!card || card.__wired) return;
  card.__wired = 1;
  card.addEventListener('click', function () {
    var open = card.classList.toggle('open');
    card.setAttribute('aria-expanded', open ? 'true' : 'false');
    var more = card.querySelector('.coachmore');
    if (more) more.textContent = open ? 'اقفل' : (card.__clipped ? 'اضغط للتوسيع' : '');
  });
}


function moveComment(ply) {
  var L = S.labels[ply - 1];
  if (!L) return '';
  var k = moveKinds(ply);
  var words = kindWords(k);
  var bestSan = L.best ? sanOf(S.positions[ply - 1], L.best) : null;
  var pts = L.cpLoss ? (L.cpLoss / 100) : 0;
  var ptsTxt = pts >= 0.5 ? '\u062e\u0633\u0627\u0631\u0629 \u0646\u062d\u0648 ' + pts.toFixed(1) + ' \u0646\u0642\u0637\u0629' : '';

  if (L.key === 'book') {
    return pick([
      '\u0646\u0642\u0644\u0629 \u0645\u0639\u0631\u0648\u0641\u0629 \u0645\u0646 \u0627\u0644\u0627\u0641\u062a\u062a\u0627\u062d\u060c \u0645\u0634 \u062f\u0627\u062e\u0644\u0629 \u0641\u064a \u062d\u0633\u0627\u0628 \u0627\u0644\u062f\u0642\u0629.',
      '\u0645\u0646 \u0643\u062a\u0627\u0628 \u0627\u0644\u0627\u0641\u062a\u062a\u0627\u062d\u060c \u0627\u0644\u0645\u0648\u0636\u0639 \u062f\u0647 \u0645\u0639\u0631\u0648\u0641 \u0648\u0645\u0634 \u0645\u062d\u0633\u0648\u0628\u0629.',
      '\u0627\u0641\u062a\u062a\u0627\u062d \u0645\u0639\u0631\u0648\u0641\u060c \u0645\u0627\u0641\u064a\u0634 \u062a\u0642\u064a\u064a\u0645 \u0644\u0644\u0646\u0642\u0644\u0629 \u062f\u064a.'
    ], ply);
  }

  if (L.key === 'brilliant') {
    return pick([
      '\u062a\u0636\u062d\u064a\u0629 \u0645\u062f\u0631\u0648\u0633\u0629: \u0627\u0644\u0645\u062d\u0631\u0643 \u0628\u064a\u0634\u0648\u0641\u0647\u0627 \u0623\u0641\u0636\u0644 \u0646\u0642\u0644\u0629 \u0648\u0627\u0644\u0645\u0648\u0642\u0641 \u0644\u0633\u0647 \u0641\u064a \u0635\u0627\u0644\u062d\u0643.',
      '\u0623\u0641\u0636\u0644 \u0646\u0642\u0644\u0629 \u0648\u0641\u064a\u0647\u0627 \u062a\u0636\u062d\u064a\u0629\u060c \u0648\u0627\u0644\u062a\u0642\u064a\u064a\u0645 \u0645\u0627\u0632\u0627\u0644 \u0645\u0639\u0627\u0643.'
    ], ply);
  }

  if (L.key === 'great') {
    return (words ? words + '\u060c \u0648' : '') +
      pick([
        '\u0646\u0642\u0644\u0629 \u0642\u0648\u064a\u0629 \u0623\u062d\u0633\u0646 \u0645\u0646 \u0627\u0644\u0628\u062f\u0627\u0626\u0644 \u0627\u0644\u0648\u0627\u0636\u062d\u0629.',
        '\u0627\u062e\u062a\u064a\u0627\u0631 \u0635\u0639\u0628 \u0648\u0627\u0644\u0645\u062d\u0631\u0643 \u0645\u0648\u0627\u0641\u0642 \u0639\u0644\u064a\u0647.'
      ], ply);
  }

  if (L.key === 'best' || L.isBest) {
    if (k.mate) return '\u0643\u0634 \u0645\u0627\u062a \u2014 \u0646\u0647\u0627\u064a\u0629 \u0627\u0644\u0645\u0628\u0627\u0631\u0627\u0629.';
    return (words ? words + '\u060c \u0648' : '') + pick([
      '\u062f\u064a \u0623\u0641\u0636\u0644 \u0646\u0642\u0644\u0629 \u0641\u064a \u0627\u0644\u0645\u0648\u0636\u0639.',
      '\u0627\u0644\u0645\u062d\u0631\u0643 \u0643\u0627\u0646 \u0647\u064a\u0627\u062e\u062f \u0646\u0641\u0633 \u0627\u0644\u0646\u0642\u0644\u0629.',
      '\u0623\u0641\u0636\u0644 \u0627\u062e\u062a\u064a\u0627\u0631 \u0647\u0646\u0627\u060c \u0645\u0641\u064a\u0634 \u0623\u062d\u0633\u0646 \u0645\u0646\u0647\u0627.'
    ], ply);
  }

  if (L.key === 'excellent' || L.key === 'good') {
    var tail = (bestSan && !L.isBest) ? '\u060c \u0628\u0633 \u0627\u0644\u0645\u062d\u0631\u0643 \u0643\u0627\u0646 \u0628\u064a\u0641\u0636\u0644 ' + bestSan : '';
    return (words ? words + '\u060c ' : '') + pick([
      '\u0646\u0642\u0644\u0629 \u0633\u0644\u064a\u0645\u0629',
      '\u0643\u0648\u064a\u0633\u0629 \u0648\u0645\u0641\u064a\u0634 \u062e\u0633\u0627\u0631\u0629 \u062a\u0642\u0631\u064a\u0628\u064b\u0627',
      '\u0645\u0642\u0628\u0648\u0644\u0629\u060c \u0627\u0644\u0645\u0648\u0642\u0641 \u0645\u0627\u062a\u063a\u064a\u0631\u0634 \u0643\u062a\u064a\u0631'
    ], ply) + tail + '.';
  }

  var badLead = L.key === 'inaccuracy' ? '\u0646\u0642\u0644\u0629 \u0645\u0634 \u062f\u0642\u064a\u0642\u0629'
    : L.key === 'mistake' ? '\u063a\u0644\u0637\u0629'
      : '\u063a\u0644\u0637\u0629 \u0643\u0628\u064a\u0631\u0629';
  var opener = words ? words + '\u060c \u0628\u0633 ' + badLead : badLead;
  var fix = bestSan ? '\u060c \u0648\u0627\u0644\u0623\u0641\u0636\u0644 \u0643\u0627\u0646 ' + bestSan : '';
  var extra = ptsTxt ? ' (' + ptsTxt + ')' : '';
  if (L.key === 'blunder' && !bestSan) fix = '\u060c \u0648\u0627\u0644\u0645\u0648\u0642\u0641 \u0627\u062a\u0644\u062e\u0628\u0637 \u0628\u0639\u062f\u0647\u0627';
  return opener + fix + extra + '.';
}

/* every move he steps through gets a line, even before the engine has judged it:
   a plain description of what the move did, with no verdict attached. */
function moveNeutralComment(ply) {
  var m = S.moves[ply - 1];
  if (!m) return '';
  var k = moveKinds(ply);
  if (k.mate) return 'كش مات — المباراة خلصت هنا.';
  var piece = PIECE_AR[m.piece] || 'قطعة';
  var parts = [];
  if (k.castle) parts.push('تحصين الملك');
  else if (k.promo) parts.push('ترقية البيدق' + (m.promotion ? ' لـ' + (PIECE_AR[m.promotion] || 'قطعة') : ''));
  else if (k.capture) parts.push('ال' + piece + ' خد ' + (m.captured ? 'ال' + (PIECE_AR[m.captured] || 'قطعة') : 'قطعة') + ' على ' + m.to);
  else parts.push('ال' + piece + ' راح لـ ' + m.to);
  if (k.check) parts.push('كش على الملك');
  if (k.develop && !k.capture && !k.castle) parts.push('تطوير قطعة');
  var line = parts.join('، ') + '.';
  if (review.running) line += ' التقييم لسه بيتحسب.';
  else if (engineDead) line += ' المحرك مش شغال هنا، فمفيش تقييم للنقلة.';
  else line += ' لسه مفيش تقييم محفوظ للنقلة دي.';
  return line;
}

function renderBadge() {
  var L = S.ply > 0 ? S.labels[S.ply - 1] : null;
  if (!L) {
    badgeRow.classList.add('hidden');
    if (mvCommentEl) {
      var plain = '';
      try { plain = S.ply > 0 ? moveNeutralComment(S.ply) : ''; } catch (e) { plain = ''; }
      mvCommentEl.textContent = plain;
      if (plain) mvCommentEl.classList.remove('hidden'); else mvCommentEl.classList.add('hidden');
    }
    return;
  }
  var d = LABELS[L.key];
  badgeRow.classList.remove('hidden');
  badgeEl.innerHTML = labelIcon(L.key) + '<span>' + d.ar + '</span>';
  badgeEl.classList.add('hasicon');
  badgeEl.style.background = d.color;
  var loss = (L.cpLoss / 100);
  badgeDelta.textContent = loss > 0.05 ? 'خسر ' + loss.toFixed(1) : 'من غير خسارة';
  badgeDelta.style.color = d.color;
  if (mvCommentEl) {
    var cmt = '';
    try { cmt = moveComment(S.ply); } catch (e) { cmt = ''; }
    mvCommentEl.textContent = cmt;
    if (cmt) mvCommentEl.classList.remove('hidden'); else mvCommentEl.classList.add('hidden');
  }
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


/* ---------- weakness dashboard + opening trouble spots, over the saved reviews ---------- */

/* only lines whose name and move order I am sure of. anything else stays unnamed on purpose. */
var OPENINGS = [
  { ar: 'غامبيت إنجلوند', en: 'Englund Gambit', m: ['d4', 'e5'],
    note: 'الأسود بيدّي بيدق في أول نقلة، ولو خدته بيجيب الحصان والوزيرة على العمود e يحاولوا ياخدوه تاني.' },
  { ar: 'غامبيت الوزيرة', en: "Queen's Gambit", m: ['d4', 'd5', 'c4'] },
  { ar: 'غامبيت الوزيرة المرفوض', en: "Queen's Gambit Declined", m: ['d4', 'd5', 'c4', 'e6'] },
  { ar: 'غامبيت الوزيرة المقبول', en: "Queen's Gambit Accepted", m: ['d4', 'd5', 'c4', 'dxc4'] },
  { ar: 'الدفاع السلافي', en: 'Slav Defense', m: ['d4', 'd5', 'c4', 'c6'] },
  { ar: 'نظام لندن', en: 'London System', m: ['d4', 'd5', 'Nf3', 'Nf6', 'Bf4'] },
  { ar: 'الدفاع الهندي الملكي', en: "King's Indian Defense", m: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7'] },
  { ar: 'الدفاع النيمزوني الهندي', en: 'Nimzo-Indian Defense', m: ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'] },
  { ar: 'الدفاع الهندي الوزيري', en: "Queen's Indian Defense", m: ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'] },
  { ar: 'الكاتالاني', en: 'Catalan Opening', m: ['d4', 'Nf6', 'c4', 'e6', 'g3'] },
  { ar: 'الدفاع الجرونفيلد', en: 'Grunfeld Defense', m: ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'] },
  { ar: 'الدفاع البنوني', en: 'Benoni Defense', m: ['d4', 'Nf6', 'c4', 'c5', 'd5'] },
  { ar: 'الدفاع الهولندي', en: 'Dutch Defense', m: ['d4', 'f5'] },
  { ar: 'افتتاح ترومبوفسكي', en: 'Trompowsky Attack', m: ['d4', 'Nf6', 'Bg5'] },
  { ar: 'غامبيت بودابست', en: 'Budapest Gambit', m: ['d4', 'Nf6', 'c4', 'e5'] },
  { ar: 'نظام كولي', en: 'Colle System', m: ['d4', 'd5', 'Nf3', 'Nf6', 'e3'] },
  { ar: 'الافتتاح الإنجليزي', en: 'English Opening', m: ['c4'] },
  { ar: 'الدفاع الصقلي', en: 'Sicilian Defense', m: ['e4', 'c5'] },
  { ar: 'الدفاع الفرنسي', en: 'French Defense', m: ['e4', 'e6'] },
  { ar: 'الدفاع كارو-كان', en: 'Caro-Kann Defense', m: ['e4', 'c6'] },
  { ar: 'الدفاع الإسكندنافي', en: 'Scandinavian Defense', m: ['e4', 'd5'] },
  { ar: 'الدفاع الأليخين', en: 'Alekhine Defense', m: ['e4', 'Nf6'] },
  { ar: 'الدفاع بيرك', en: 'Pirc Defense', m: ['e4', 'd6', 'd4', 'Nf6', 'Nc3', 'g6'] },
  { ar: 'الدفاع الحديث', en: 'Modern Defense', m: ['e4', 'g6'] },
  { ar: 'الافتتاح الإيطالي', en: 'Italian Game', m: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] },
  { ar: 'الروي لوبيز', en: 'Ruy Lopez', m: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] },
  { ar: 'الاسكتلندي', en: 'Scotch Game', m: ['e4', 'e5', 'Nf3', 'Nc6', 'd4'] },
  { ar: 'الفرسان الأربعة', en: 'Four Knights Game', m: ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6'] },
  { ar: 'الدفاع الروسي (بيتروف)', en: 'Petrov Defense', m: ['e4', 'e5', 'Nf3', 'Nf6'] },
  { ar: 'الدفاع الفيلدور', en: 'Philidor Defense', m: ['e4', 'e5', 'Nf3', 'd6'] },
  { ar: 'غامبيت الملك', en: "King's Gambit", m: ['e4', 'e5', 'f4'] },
  { ar: 'افتتاح فيينا', en: 'Vienna Game', m: ['e4', 'e5', 'Nc3'] },
  { ar: 'افتتاح الفيل', en: "Bishop's Opening", m: ['e4', 'e5', 'Bc4'] },
  { ar: 'الغامبيت الدنماركي', en: 'Danish Gambit', m: ['e4', 'e5', 'd4', 'exd4', 'c3'] },
  { ar: 'لعبة المركز', en: 'Center Game', m: ['e4', 'e5', 'd4', 'exd4'] }
];

var DRAW_RES = { agreed: 1, repetition: 1, stalemate: 1, insufficient: 1, '50move': 1, timevsinsufficient: 1, draw: 1 };

function sanKey(s) {
  return String(s == null ? '' : s).replace(/[+#!?]/g, '').replace(/0-0-0/g, 'O-O-O').replace(/0-0/g, 'O-O').trim();
}

/* the opening is the longest known move sequence that is an exact prefix of the game */
function openingOf(sans) {
  if (!sans || !sans.length) return null;
  var list = [], i, j;
  for (i = 0; i < sans.length; i++) list.push(sanKey(sans[i]));
  var bestO = null, bestLen = 0;
  for (i = 0; i < OPENINGS.length; i++) {
    var o = OPENINGS[i];
    if (o.m.length > list.length || o.m.length <= bestLen) continue;
    var ok = true;
    for (j = 0; j < o.m.length; j++) { if (list[j] !== o.m[j]) { ok = false; break; } }
    if (ok) { bestO = o; bestLen = o.m.length; }
  }
  return bestO ? { ar: bestO.ar, en: bestO.en, len: bestLen, note: bestO.note || '' } : null;
}

function fensOfPgn(pgn) {
  try {
    var g = new Chess();
    g.loadPgn(pgn, { strict: false });
    var mv = g.history({ verbose: true });
    var t = new Chess(), out = [t.fen()];
    for (var i = 0; i < mv.length; i++) {
      t.move({ from: mv[i].from, to: mv[i].to, promotion: mv[i].promotion });
      out.push(t.fen());
    }
    return out;
  } catch (e) { return null; }
}

/* win chance for one side at position p (0..plies); evals[p] is the engine score of that position */
function winAt(ev, p, side) {
  if (!ev || !ev.s) return null;
  var w = winPct(ev.s);
  var stm = (p % 2 === 0) ? 'w' : 'b';
  return (stm === side) ? w : 100 - w;
}

function resultOfGame(g) {
  var side = g.mySide;
  if (!side) return null;
  var r = String((g.meta && g.meta.result) || '');
  var mine = null;
  if (r === '1-0') mine = side === 'w' ? 'win' : 'loss';
  else if (r === '0-1') mine = side === 'b' ? 'win' : 'loss';
  else if (r === '1/2-1/2') mine = 'draw';
  else if (r.indexOf('-') > 0) {
    var parts = r.split('-');
    mine = side === 'w' ? parts[0] : parts[1];
  }
  if (!mine) return null;
  if (mine === 'win') return 'win';
  if (DRAW_RES[mine]) return 'draw';
  return 'loss';
}

function bucketOf(moveNo) {
  if (moveNo <= 10) return 0;
  if (moveNo <= 20) return 1;
  if (moveNo <= 30) return 2;
  if (moveNo <= 40) return 3;
  return 4;
}

/* ---------- phase scoring: opening / middlegame / endgame ---------- */
var PHASE_OPEN_PLIES = 24;      /* first 12 moves of each side */
var PHASE_END_MATERIAL = 30;    /* total non-king material left on the board */

function materialTotal(fen) {
  try {
    var b = new Chess(fen).board(), sum = 0, r, f, p;
    for (r = 0; r < 8; r++) for (f = 0; f < 8; f++) {
      p = b[r][f];
      if (!p || p.type === 'k') continue;
      sum += (VAL[p.type] || 0);
    }
    return sum;
  } catch (e) { return 78; }
}

function phaseBounds(fens, n) {
  var openEnd = Math.min(PHASE_OPEN_PLIES, n), endStart = null, p;
  for (p = 1; p <= n; p++) {
    if (fens && fens[p] && materialTotal(fens[p]) <= PHASE_END_MATERIAL) { endStart = p; break; }
  }
  if (endStart != null && endStart <= openEnd) openEnd = Math.max(1, endStart - 1);
  return { openEnd: openEnd, endStart: endStart };
}

function phaseName(ply, b) {
  if (ply <= b.openEnd) return 'open';
  if (b.endStart == null || ply < b.endStart) return 'mid';
  return 'end';
}

/* what one stored review says about the player, from his own side when we know it */
function gameFacts(g) {
  var out = {
    side: g.mySide || null, known: !!g.mySide, n: (g.labelKeys || []).length,
    opening: null, bad: 0, blunders: 0, hang: 0, thrown: 0, opLoss: 0, opBad: 0,
    res: null, buckets: [0, 0, 0, 0, 0], drill: 0
  };
  out.opening = openingOf(g.san || []);
  out.res = resultOfGame(g);
  out.phase = { open: { s: 0, n: 0, bl: 0 }, mid: { s: 0, n: 0, bl: 0 }, end: { s: 0, n: 0, bl: 0 } };
  var side = out.side;
  if (!side) return out;
  var pb = null;
  try { var pf = fensOfPgn(g.pgn); if (pf) pb = phaseBounds(pf, out.n); } catch (e) { pb = null; }
  var fens = null, p, key, moveNo, ev;
  for (p = 1; p <= out.n; p++) {
    var mine = ((p % 2 === 1) === (side === 'w'));
    if (!mine) continue;
    key = g.labelKeys[p - 1];
    moveNo = Math.ceil(p / 2);
    if (pb && key && key !== 'book') {
      var wbp = winAt(g.evals && g.evals[p - 1], p - 1, side);
      var wap = winAt(g.evals && g.evals[p], p, side);
      if (wbp != null && wap != null) {
        var P = out.phase[phaseName(p, pb)];
        P.s += moveAccuracy(Math.max(0, wbp - wap));
        P.n++;
        if (key === 'blunder' || key === 'mistake') P.bl++;
      }
    }
    var isBad = (key === 'blunder' || key === 'mistake' || key === 'inaccuracy');
    if (isBad) {
      out.bad++;
      out.drill++;
      if (key === 'blunder') out.blunders++;
      if (moveNo <= 10) out.opBad++;
      if (key === 'blunder' || key === 'mistake') {
        out.buckets[bucketOf(moveNo)]++;
        ev = g.evals && g.evals[p];
        if (ev && ev.b && String(ev.b).length >= 4) {
          if (!fens) fens = fensOfPgn(g.pgn);
          if (fens && fens[p]) {
            try {
              var piece = new Chess(fens[p]).get(String(ev.b).slice(2, 4));
              if (piece && piece.color === side) out.hang++;
            } catch (e) { }
          }
        }
      }
    }
    if (moveNo <= 10) {
      var wb = winAt(g.evals && g.evals[p - 1], p - 1, side);
      var wa = winAt(g.evals && g.evals[p], p, side);
      if (wb != null && wa != null && wb > wa) out.opLoss += (wb - wa);
    }
  }
  /* a win that slipped: reached 75% or more at some point, then went under 50% */
  var peak = -1, q, w;
  for (q = 0; q <= out.n; q++) {
    w = winAt(g.evals && g.evals[q], q, side);
    if (w == null) continue;
    if (w > peak) peak = w;
    if (peak >= 75 && w < 50) out.thrown = 1;
  }
  return out;
}

function reviewStats(games) {
  var st = {
    games: games.length, known: 0, unknown: 0, bad: 0, blunders: 0, hang: 0, thrown: 0,
    accSum: 0, accN: 0, buckets: [0, 0, 0, 0, 0], res: { win: 0, loss: 0, draw: 0 },
    shallow: 0, shallowId: null, openingMap: {}, list: [],
    phase: { open: { s: 0, n: 0, bl: 0 }, mid: { s: 0, n: 0, bl: 0 }, end: { s: 0, n: 0, bl: 0 } }
  };
  for (var i = 0; i < games.length; i++) {
    var g = games[i], f;
    try { f = gameFacts(g); } catch (e) { continue; }
    if (g.mode !== 'accurate') { st.shallow++; if (!st.shallowId) st.shallowId = g.id; }
    if (f.known) st.known++; else st.unknown++;
    st.bad += f.bad;
    st.blunders += f.blunders;
    st.hang += f.hang;
    st.thrown += f.thrown;
    if (f.res) st.res[f.res]++;
    if (f.known) {
      var acc = f.side === 'w' ? g.accW : g.accB;
      if (acc != null) { st.accSum += acc; st.accN++; }
    }
    for (var b = 0; b < 5; b++) st.buckets[b] += f.buckets[b];
    if (f.phase) {
      var pk;
      for (pk in st.phase) {
        if (!st.phase.hasOwnProperty(pk) || !f.phase[pk]) continue;
        st.phase[pk].s += f.phase[pk].s;
        st.phase[pk].n += f.phase[pk].n;
        st.phase[pk].bl += f.phase[pk].bl;
      }
    }
    if (f.opening) {
      var key = f.opening.ar;
      if (!st.openingMap[key]) st.openingMap[key] = { name: f.opening.ar, en: f.opening.en, note: f.opening.note, games: 0, known: 0, opLoss: 0, opBad: 0, drill: 0, res: { win: 0, loss: 0, draw: 0 } };
      var o = st.openingMap[key];
      o.games++;
      o.opBad += f.opBad;
      o.drill += f.drill;
      if (f.known) { o.known++; o.opLoss += f.opLoss; }
      if (f.res) o.res[f.res]++;
    }
  }
  for (var k in st.openingMap) { if (st.openingMap.hasOwnProperty(k)) st.list.push(st.openingMap[k]); }
  st.list.sort(function (x, y) {
    var ax = x.known ? x.opLoss / x.known : 0, ay = y.known ? y.opLoss / y.known : 0;
    if (ay !== ax) return ay - ax;
    return y.games - x.games;
  });
  return st;
}

function arGames(n) {
  if (n === 1) return 'مباراة واحدة';
  if (n === 2) return 'مباراتين';
  if (n <= 10) return n + ' مباريات';
  return n + ' مباراة';
}

function dashRow(k, v) {
  return '<div class="dashrow"><span class="dk">' + k + '</span><span class="dv">' + v + '</span></div>';
}

var BUCKET_NAMES = ['النقلات 1-10', 'النقلات 11-20', 'النقلات 21-30', 'النقلات 31-40', 'بعد النقلة 40'];

function renderDash(st) {
  var el = $('dash');
  if (!el) return;
  if (!st || !st.games) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  var h = '<div class="dashhead">لوحة نقاط ضعفك</div>';
  if (!st.known) {
    h += '<div class="dashnote">مفيش مباراة محفوظة معروف فيها لونك. المباريات اللي بتفتحها من قائمة chess.com معروف فيها لونك، واللي بتستوردها كـPGN لأ، واللوحة بتحسب على نقلاتك انت.</div>';
    el.innerHTML = h;
    el.classList.remove('hidden');
    return;
  }
  h += dashRow('مباريات محسوبة عليك', String(st.known));
  if (st.unknown) h += '<div class="dashnote">فيه ' + arGames(st.unknown) + ' مستوردة من غير ما نعرف لونك، مش داخلة في الحساب ده.</div>';
  h += dashRow('غلطات كبيرة في المباراة', (st.blunders / st.known).toFixed(1));
  h += dashRow('غلطات في أول 10 نقلات', String(st.buckets[0]));
  var worst = 0;
  for (var b = 1; b < 5; b++) if (st.buckets[b] > st.buckets[worst]) worst = b;
  h += dashRow('أكتر حتة بتغلط فيها', st.buckets[worst] ? (BUCKET_NAMES[worst] + ' (' + st.buckets[worst] + ')') : '—');
  h += dashRow('مواضع ضاعت منك', st.thrown ? arGames(st.thrown) : 'ولا واحدة');
  h += dashRow('نقلات سابت قطعة للخصم', String(st.hang));
  h += dashRow('متوسط دقتك', st.accN ? Math.round(st.accSum / st.accN) + '%' : '—');
  h += dashRow('نتيجتك', st.res.win + ' فوز · ' + st.res.draw + ' تعادل · ' + st.res.loss + ' خسارة');
  if (st.phase) {
    function phPct(o) { return o && o.n ? Math.round(o.s / o.n) + '%' : '—'; }
    h += dashRow('دقتك في المراحل', 'افتتاح ' + phPct(st.phase.open) + ' · وسط ' + phPct(st.phase.mid) + ' · نهاية ' + phPct(st.phase.end));
  }
  if (st.shallow) {
    h += '<div class="dashwarn">' + (st.shallow === 1 ? 'المراجعة دي اتحللت بتحليل سريع' : st.shallow + ' مراجعة اتحللوا بتحليل سريع')
      + '، والتحليل السريع بيدقّق أقل فبيقلّل عدد الغلطات الكبيرة اللي بتتحسب. الأرقام فوق بتدق لما تتحلل بدقة.</div>';
    if (st.shallowId) h += '<button type="button" class="ctl dashbtn" id="dashRedo" data-id="' + ccEsc(st.shallowId) + '">أعد تحليل آخر مراجعة سريعة بدقة</button>';
  }
  h += '<div class="dashnote">المراحل: الافتتاح أول 12 نقلة، والنهاية بتبدأ لما مجموع المادة على البورد ينزل لـ 30 نقطة أو أقل (بيدق 1، حصان/فيل 3، رخ 5، وزير 9)، والباقي وسط. المرحلة اللي مفيهاش نقلات ليك بتطلع «—».</div>';
  h += '<div class="dashnote">«سابت قطعة» معناها: بعد غلطتك، أحسن رد عند المحرك كان أخذ قطعة. الدقة محسوبة بمعادلة بتاعتنا على فرق احتمال الفوز، مش أرقام chess.com.</div>';
  el.innerHTML = h;
  el.classList.remove('hidden');
}

function renderOpenings(st) {
  var el = $('openings');
  if (!el) return;
  if (!st || !st.list || !st.list.length) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  var h = '<div class="dashhead">مشاكل الافتتاح</div>';
  var shown = 0;
  for (var i = 0; i < st.list.length && shown < 4; i++) {
    var o = st.list[i];
    shown++;
    var lines = [];
    if (o.known) lines.push('خسّرت في أول 10 نقلات ' + Math.round(o.opLoss / o.known) + ' نقطة في المتوسط');
    if (o.opBad) lines.push(o.opBad + ' خطأ في الافتتاح');
    var resTxt = (o.res.win || o.res.loss || o.res.draw) ? (o.res.win + ' فوز · ' + o.res.draw + ' تعادل · ' + o.res.loss + ' خسارة') : '';
    h += '<div class="opcard">'
      + '<div class="opname">' + ccEsc(o.name) + ' <span class="opcount">· ' + arGames(o.games) + '</span></div>'
      + (o.note ? '<div class="opnote">' + ccEsc(o.note) + '</div>' : '')
      + (lines.length ? '<div class="opline">' + ccEsc(lines.join(' · ')) + '</div>' : '')
      + (resTxt ? '<div class="opline">' + ccEsc(resTxt) + '</div>' : '')
      + (o.drill ? '<button type="button" class="ctl opdrill" data-open="' + ccEsc(o.name) + '">درّبني على الافتتاح ده</button>' : '')
      + '</div>';
  }
  h += '<div class="dashnote">الافتتاح بيتحدد لما أول نقلات المباراة تطابق خط معروف بالحرف. لو ماطابقتش، مش بسميه.</div>';
  el.innerHTML = h;
  el.classList.remove('hidden');
}

/* ============ chess.com account ============ */
try {
document.documentElement.setAttribute('data-cc','v2');
/* ============ chess.com account: his recent games, loaded straight into the review ============ */

var CC_API = 'https://api.chess.com/pub';
var ccModal = $('ccModal'), ccListEl = $('ccList'), ccMsgEl = $('ccMsg'), ccUserEl = $('ccUser');
var ccGames = [];

function ccEsc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function ccPad(n) { return (n < 10 ? '0' : '') + n; }

function ccDate(sec) {
  if (!sec) return '';
  var d = new Date(sec * 1000);
  if (isNaN(d.getTime())) return '';
  return ccPad(d.getDate()) + '/' + ccPad(d.getMonth() + 1) + ' ' + ccPad(d.getHours()) + ':' + ccPad(d.getMinutes());
}

function ccTimeLabel(g) {
  var cls = g.time_class || '';
  var names = { bullet: 'بوليت', blitz: 'بليتز', rapid: 'رابيد', daily: 'يومي' };
  var base = names[cls] || cls || 'مباراة';
  var tc = String(g.time_control || '');
  var m = /^(\d+)\+(\d+)$/.exec(tc);
  var det = '';
  if (m) det = Math.round(parseInt(m[1], 10) / 60) + '+' + m[2];
  else if (/^\d+$/.test(tc)) det = Math.round(parseInt(tc, 10) / 60) + '+0';
  else if (/^\d+\/\d+$/.test(tc)) det = tc.split('/')[1] + ' يوم';
  return det ? base + ' ' + det : base;
}

var CC_DRAW = { agreed: 1, repetition: 1, stalemate: 1, insufficient: 1, '50move': 1, timevsinsufficient: 1 };

function ccOutcome(g, me) {
  var mine = g[me] || {};
  var r = String(mine.result || '').toLowerCase();
  if (r === 'win') return { kind: 'win', label: 'فوز' };
  if (CC_DRAW[r]) return { kind: 'draw', label: 'تعادل' };
  if (r) return { kind: 'loss', label: 'خسارة' };
  return { kind: 'draw', label: '—' };
}

function ccErrText(e) {
  var msg = String(e && e.message ? e.message : e);
  if (/HTTP 404/.test(msg)) return 'مفيش حساب بالاسم ده على chess.com.';
  if (/HTTP 403|HTTP 429/.test(msg)) return 'chess.com رافض الطلبات دلوقتي (حماية من البوتات). جرّب تاني بعد شوية.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'مش قادر أوصل لـ chess.com دلوقتي، لا مباشرة ولا عن طريق البروكسي. جرّب تاني بعد شوية، أو استخدم «استيراد PGN»: انسخ الـPGN من صفحة المباراة على chess.com والزقها هنا، وده بيشتغل في أي وقت.';
  return 'حصلت مشكلة: ' + msg;
}

/* chess.com answers a browser on another origin with a Cloudflare challenge and no CORS header,
   so the same public API URL is retried through a read-only text proxy. Only chess.com API URLs go through it. */
var CC_PROXY = 'https://r.jina.ai/';

function ccParseJson(txt) {
  var s = String(txt == null ? '' : txt).replace(/^\uFEFF/, '');
  var i = s.search(/[\{\[]/);
  if (i < 0) throw new Error('bad body');
  return JSON.parse(s.slice(i));
}

function ccFetchJson(url) {
  return fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' }).then(function (r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).catch(function () {
    return fetch(CC_PROXY + url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.text();
    }).then(ccParseJson);
  });
}

function ccRenderGames(user, games) {
  ccGames = games;
  if (!games.length) { ccMsgEl.className = 'ccmsg'; ccMsgEl.textContent = 'مفيش مباريات في آخر شهرين على الحساب ده.'; return; }
  ccMsgEl.className = 'ccmsg';
  ccMsgEl.textContent = 'آخر ' + games.length + ' مباراة. دوس على أي واحدة تتحلل.';
  var html = '';
  for (var i = 0; i < games.length; i++) {
    var g = games[i];
    var me = (g.white && String(g.white.username || '').toLowerCase() === user) ? 'white' : 'black';
    var opp = g[me === 'white' ? 'black' : 'white'] || {};
    var out = ccOutcome(g, me);
    var rating = opp.rating ? String(opp.rating) : '';
    html += '<button class="ccgame" type="button" data-i="' + i + '">'
      + '<span class="ccres ' + out.kind + '">' + out.label + '</span>'
      + '<span class="ccmeta">'
      + '<span class="ccopp">' + ccEsc(opp.username || '?') + (rating ? ' <span class="ccelo">' + ccEsc(rating) + '</span>' : '') + '</span>'
      + '<span class="ccsub">' + ccEsc(ccDate(g.end_time)) + ' · ' + ccEsc(ccTimeLabel(g)) + ' · لعبت ' + (me === 'white' ? 'أبيض' : 'أسود') + '</span>'
      + '</span></button>';
  }
  ccListEl.innerHTML = html;
}

function ccLoadGames() {
  var user = String(ccUserEl.value || '').trim().toLowerCase().replace(/^@/, '');
  if (!user) { ccMsgEl.className = 'ccmsg bad'; ccMsgEl.textContent = 'اكتب اسم الحساب الأول.'; return; }
  ccMsgEl.className = 'ccmsg';
  ccMsgEl.textContent = 'بجيب مبارياتك من chess.com…';
  ccListEl.innerHTML = '';
  ccGames = [];
  var slowTimer = setTimeout(function () {
    if (/^بجيب مبارياتك/.test(ccMsgEl.textContent || '')) {
      ccMsgEl.textContent = 'البروكسي بطيء شوية… استنى، ممكن تاخد لحد 30 ثانية.';
    }
  }, 6000);
  ccFetchJson(CC_API + '/player/' + encodeURIComponent(user) + '/games/archives').then(function (data) {
    var archives = (data && data.archives) || [];
    if (!archives.length) throw new Error('مفيش أرشيف مباريات للحساب ده.');
    return Promise.all(archives.slice(-2).map(ccFetchJson)).then(function (months) {
      var all = [];
      for (var i = 0; i < months.length; i++) {
        var list = (months[i] && months[i].games) || [];
        for (var j = 0; j < list.length; j++) all.push(list[j]);
      }
      all.sort(function (a, b) { return (b.end_time || 0) - (a.end_time || 0); });
      return all.slice(0, 25);
    });
  }).then(function (games) {
    clearTimeout(slowTimer);
    ccRenderGames(user, games);
  }).catch(function (e) {
    clearTimeout(slowTimer);
    ccMsgEl.className = 'ccmsg bad';
    ccMsgEl.textContent = ccErrText(e);
  });
}

$('ccBtn').addEventListener('click', function () {
  ccModal.classList.remove('hidden');
  if (!ccGames.length) { ccMsgEl.className = 'ccmsg'; ccMsgEl.textContent = ''; }
  if (!ccGames.length) ccLoadGames();
});
$('closeCc').addEventListener('click', function () { ccModal.classList.add('hidden'); });
$('ccLoad').addEventListener('click', ccLoadGames);
ccUserEl.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ccLoadGames(); } });

ccListEl.addEventListener('click', function (e) {
  var b = e.target.closest ? e.target.closest('.ccgame') : null;
  if (!b) return;
  var g = ccGames[parseInt(b.getAttribute('data-i'), 10)];
  if (!g) return;
  if (!g.pgn) { ccMsgEl.className = 'ccmsg bad'; ccMsgEl.textContent = 'المباراة دي مفيهاش PGN محفوظ.'; return; }
  var user = String(ccUserEl.value || '').trim().toLowerCase();
  var me = (g.white && String(g.white.username || '').toLowerCase() === user) ? 'w' : 'b';
  var err = loadPgnText(g.pgn, me);
  if (!err && S.meta) {
    S.meta.url = g.url || '';
    S.meta.timeClass = g.time_class || '';
    S.meta.timeControl = g.time_control || '';
    S.meta.white = (g.white && g.white.username) || S.meta.white;
    S.meta.black = (g.black && g.black.username) || S.meta.black;
    S.meta.result = (g.white && g.white.result) + '-' + (g.black && g.black.result);
  }
  if (err) { ccMsgEl.className = 'ccmsg bad'; ccMsgEl.textContent = err; return; }
  ccModal.classList.add('hidden');
  ccUserEl.blur();
});
} catch (e) { document.documentElement.setAttribute('data-cc-err', String(e && e.stack ? e.stack : e)); }

}

bootApp();
