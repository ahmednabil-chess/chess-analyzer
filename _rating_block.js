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
