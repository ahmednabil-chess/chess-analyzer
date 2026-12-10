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
  if (k.check && !k.mate) out.push(vary(['وفيها كش، الخصم لازم يرد عليه.', 'الكش هنا بياخد من الخصم دور كامل.'], seed + 2));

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

  if (good) {
    if (L.isBest || L.key === 'best') {
      out.push(vary(['المحرك شايفها أحسن حاجة في الموضع.', 'دي نفس النقلة اللي المحرك كان هيختارها.', 'مفيش أحسن منها هنا حسب المحرك.'], seed + 1));
    } else if (L.key === 'great' || L.key === 'brilliant') {
      out.push(vary(['اختيار قوي، والمحرك موافق عليه.', 'دي من أنضف النقلات في الموضع.'], seed + 1));
    } else {
      var dropTxt = (typeof L.drop === 'number' && L.drop >= 2) ? ' ونزلت ' + Math.round(L.drop) + ' نقطة بس' : '';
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
  var txt = '';
  try { txt = (S.ply > 0) ? coachSentences(S.ply).join(' ') : ''; } catch (e) { txt = ''; }
  var more = card.querySelector('.coachmore');
  if (!txt) {
    el.textContent = '';
    card.classList.add('hidden');
    return;
  }
  el.textContent = txt;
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
