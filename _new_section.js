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

/* what one stored review says about the player, from his own side when we know it */
function gameFacts(g) {
  var out = {
    side: g.mySide || null, known: !!g.mySide, n: (g.labelKeys || []).length,
    opening: null, bad: 0, blunders: 0, hang: 0, thrown: 0, opLoss: 0, opBad: 0,
    res: null, buckets: [0, 0, 0, 0, 0], drill: 0
  };
  out.opening = openingOf(g.san || []);
  out.res = resultOfGame(g);
  var side = out.side;
  if (!side) return out;
  var fens = null, p, key, moveNo, ev;
  for (p = 1; p <= out.n; p++) {
    var mine = ((p % 2 === 1) === (side === 'w'));
    if (!mine) continue;
    key = g.labelKeys[p - 1];
    moveNo = Math.ceil(p / 2);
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
              if (piece && piece.color !== side) out.hang++;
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
    openingMap: {}, list: []
  };
  for (var i = 0; i < games.length; i++) {
    var g = games[i], f;
    try { f = gameFacts(g); } catch (e) { continue; }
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
