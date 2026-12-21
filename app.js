/* Cockpit: to do's van de dag, klantfiches en circle-fiches.
   Opslag: in een Claude-artifact via de db-capability (alleen de eigenaar leest en schrijft),
   daarbuiten in localStorage van de browser. Er zit bewust geen echte data in deze code. */
(function () {
  'use strict';

  var COLS = ['clients', 'people', 'todos', 'days', 'deals', 'areas'];
  var S = { clients: {}, people: {}, todos: {}, days: {}, deals: {}, areas: {} };
  var STAGES = ['Lead', 'Gesprek', 'Voorstel', 'Wacht op reactie', 'Koelkast', 'Gewonnen', 'Verloren'];
  var CLOSED = { Gewonnen: 1, Verloren: 1 };
  var db = null, mode = 'laden', loaded = {}, loadNote = '';
  var LS = 'cockpit-v1';
  var main = document.getElementById('main');
  var filter = 'alle', sfilter = 'open', showDone = false, pendingRender = false, focusAfter = null;

  var STATUS = {
    groen: { w: 'Op koers', c: 'good' },
    oranje: { w: 'Aandacht', c: 'warn' },
    rood: { w: 'Kritiek', c: 'bad' }
  };
  var DAGEN = ['zondag', 'maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag'];
  var MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

  /* ---------- hulpjes ---------- */
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return iso(new Date()); }
  function parse(s) { var p = String(s).split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function longDate(s) { var d = parse(s); return DAGEN[d.getDay()] + ' ' + d.getDate() + ' ' + MAANDEN[d.getMonth()] + ' ' + d.getFullYear(); }
  function shortDate(s) { if (!s) return ''; var d = parse(s); return DAGEN[d.getDay()].slice(0, 2) + ' ' + d.getDate() + '/' + (d.getMonth() + 1); }
  function daysBetween(a, b) { return Math.round((parse(b) - parse(a)) / 864e5); }
  function uid(p) { return (p || 'x') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function slug(s) { return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || uid('i'); }
  function list(col) { return Object.keys(S[col]).map(function (k) { return S[col][k]; }); }
  function byName(a, b) { return String(a.name).localeCompare(String(b.name), 'nl'); }
  function toast(t) { var e = document.getElementById('toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(function () { e.classList.remove('show'); }, 2600); }
  function safeUrl(u) { return /^https:\/\//.test(String(u || '')) ? u : ''; }

  /* ---------- opslag ---------- */
  var dirty = {}, busy = {};
  function persist(col, id) {
    if (mode === 'vault') { vdirty[col + '/' + id] = 1; vaultSoon(); return; }
    if (mode === 'db') {
      var p = col + '/' + id;
      dirty[p] = 1;
      if (busy[p]) return;
      busy[p] = 1;
      (function run() {
        if (!dirty[p]) { busy[p] = 0; return; }
        delete dirty[p];
        var o = S[col][id], job;
        try { job = o ? db.doc(p).set(clone(o)) : db.doc(p).delete(); } catch (e) { job = Promise.reject(e); }
        job.then(run, function (e) { busy[p] = 0; toast('Opslaan lukte niet (' + ((e && e.code) || 'fout') + ')'); });
      })();
    } else {
      try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { toast('Opslaan in deze browser lukte niet'); }
    }
  }
  var timers = {};
  function persistSoon(col, id) { var k = col + '/' + id; clearTimeout(timers[k]); timers[k] = setTimeout(function () { persist(col, id); }, 900); }
  function persistNow(col, id) { clearTimeout(timers[col + '/' + id]); persist(col, id); }
  function touch(col, o) { if (col !== 'todos' && col !== 'days') o.updated = today(); }

  function startDb() {
    mode = 'db';
    var timer = setTimeout(function () { loadNote = 'De gegevens zijn nog niet bereikbaar. Wat je ziet kan onvolledig of verouderd zijn.'; render(); }, 10000);
    COLS.forEach(function (col) {
      db.collection(col).onSnapshot(function (snap) {
        var m = {};
        snap.docs.forEach(function (d) { var v = clone(d.data() || {}); v.id = d.id; m[d.id] = v; });
        Object.keys(dirty).forEach(function (p) { var a = p.split('/'); if (a[0] === col && S[col][a[1]]) m[a[1]] = S[col][a[1]]; });
        S[col] = m;
        if (!snap.metadata || !snap.metadata.fromCache) loaded[col] = 1;
        if (COLS.every(function (c) { return loaded[c]; })) { clearTimeout(timer); loadNote = ''; }
        softRender();
      }, function (e) {
        clearTimeout(timer);
        loadNote = 'De opslag is niet bereikbaar (' + ((e && e.code) || 'fout') + '). Wijzigingen worden nu niet bewaard.';
        render();
      });
    });
  }
  function startLocal() {
    mode = 'lokaal';
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { }
    if (raw) { load(raw); render(); return; }
    render();
    // Buiten Claude: probeer een eigen data.json, anders de voorbeelddata uit de repo.
    var tryFile = function (f, next) {
      fetch(f).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { load(j); if (f !== 'data.json') loadNote = 'Dit is voorbeelddata. Laad je eigen gegevens via Gegevens.'; render(); }).catch(function () { if (next) next(); });
    };
    tryFile('data.json', function () { tryFile('seed.example.json'); });
  }
  function load(j) { COLS.forEach(function (c) { S[c] = (j && j[c]) || {}; Object.keys(S[c]).forEach(function (k) { S[c][k].id = k; }); }); }

  /* ---------- weergave ---------- */
  function isEditing() { var a = document.activeElement; return !!(a && main.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox'); }
  function softRender() { if (isEditing()) { pendingRender = true; return; } render(); }
  document.addEventListener('focusout', function () { setTimeout(function () { if (pendingRender && !isEditing()) { pendingRender = false; render(); } }, 60); });

  function route() {
    var h = (location.hash || '#vandaag').slice(1);
    if (h.indexOf('klant-') === 0) return { v: 'klant', id: h.slice(6), tab: 'klanten' };
    if (h.indexOf('persoon-') === 0) return { v: 'persoon', id: h.slice(8), tab: 'circle' };
    if (h.indexOf('deal-') === 0) return { v: 'deal', id: h.slice(5), tab: 'sales' };
    if (h.indexOf('domein-') === 0) return { v: 'domein', id: h.slice(7), tab: 'beheer' };
    if (['vandaag', 'klanten', 'circle', 'sales', 'beheer', 'data'].indexOf(h) < 0) h = 'vandaag';
    return { v: h, tab: h };
  }
  function render() {
    var r = route(), y = window.scrollY, html, title;
    if (r.v === 'vandaag') { title = 'Vandaag'; html = vVandaag(); }
    else if (r.v === 'klanten') { title = 'Klanten'; html = vKlanten(); }
    else if (r.v === 'klant') { title = (S.clients[r.id] || {}).name || 'Klant'; html = vKlant(r.id); }
    else if (r.v === 'circle') { title = 'Circle'; html = vCircle(); }
    else if (r.v === 'persoon') { title = (S.people[r.id] || {}).name || 'Teamlid'; html = vPersoon(r.id); }
    else if (r.v === 'sales') { title = 'Sales'; html = vSales(); }
    else if (r.v === 'deal') { title = (S.deals[r.id] || {}).name || 'Traject'; html = vDeal(r.id); }
    else if (r.v === 'beheer') { title = 'Beheer'; html = vBeheer(); }
    else if (r.v === 'domein') { title = (S.areas[r.id] || {}).name || 'Domein'; html = vArea(r.id); }
    else { title = 'Gegevens'; html = vData(); }
    if (mode === 'lock' || mode === 'setup') { title = 'Cockpit'; html = mode === 'lock' ? vLock() : vSetup(); }
    document.getElementById('pagetitle').textContent = title;
    document.body.classList.toggle('locked', mode === 'lock' || mode === 'setup');
    document.getElementById('eyebrow').textContent = 'Cockpit · ' + longDate(today()) + (mode === 'vault' && vstatus ? ' · ' + vstatus : '');
    Array.prototype.forEach.call(document.querySelectorAll('.app-nav a'), function (a) { if (a.dataset.tab === r.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    var note = loadNote ? '<div class="bd-callout">' + esc(loadNote) + '</div>' : '';
    var any = COLS.some(function (c) { return Object.keys(S[c]).length; });
    if (mode === 'laden' || mode === 'wacht' || (mode === 'db' && !any && !COLS.every(function (c) { return loaded[c]; }))) html = '<p class="bd-note">Laden…</p>';
    main.innerHTML = note + html;
    Array.prototype.forEach.call(main.querySelectorAll('textarea.f'), grow);
    if (render.last === location.hash) window.scrollTo(0, y); else window.scrollTo(0, 0);
    render.last = location.hash;
    if (focusAfter) { var e = main.querySelector(focusAfter); if (e) e.focus(); focusAfter = null; }
  }
  function grow(t) { t.style.height = 'auto'; t.style.height = (t.scrollHeight + 2) + 'px'; }

  function pill(st) { var s = STATUS[st] || STATUS.groen; return '<span class="pill ' + s.c + '">' + s.w + '</span>'; }
  function field(col, id, path, val, ph, cls) { return '<textarea class="f ' + (cls || '') + '" rows="1" data-bind="' + esc(col + '|' + id + '|' + path) + '" placeholder="' + esc(ph || '') + '" aria-label="' + esc(ph || path) + '">' + esc(val) + '</textarea>'; }
  function openTodos(fn) { return list('todos').filter(function (t) { return !t.done && fn(t); }); }

  /* ---- to do's ---- */
  function todoRow(t, i, rank) {
    var c = S.clients[t.client], p = S.people[t.person], td = today();
    var late = !t.done && t.date && t.date < td;
    var chips = '';
    if (c) chips += '<a class="chip" href="#klant-' + esc(c.id) + '">' + esc(c.name) + '</a>';
    if (p) chips += '<a class="chip" href="#persoon-' + esc(p.id) + '">' + esc(p.name) + '</a>';
    var dl = S.deals[t.deal], ar = S.areas[t.area];
    if (dl) chips += '<a class="chip" href="#deal-' + esc(dl.id) + '">' + esc(dl.name) + '</a>';
    if (ar) chips += '<a class="chip" href="#domein-' + esc(ar.id) + '">' + esc(ar.name) + '</a>';
    if (late) chips += '<span class="chip late">' + daysBetween(t.date, td) + ' d over tijd</span>';
    return '<div class="todo' + (t.done ? ' done' : '') + '">' +
      (rank ? '<span class="rank">' + rank + '</span>' : '<span></span>') +
      '<div style="display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px;align-items:start"><input type="checkbox" data-check="todos|' + esc(t.id) + '|done"' + (t.done ? ' checked' : '') + ' aria-label="Afgewerkt">' +
      '<div><div class="t-title">' + field('todos', t.id, 'title', t.title, 'Wat moet er gebeuren?') + '</div>' +
      '<div class="meta">' + chips + '<input type="date" class="f" data-bind="todos|' + esc(t.id) + '|date" value="' + esc(t.date || '') + '" aria-label="Datum"></div></div></div>' +
      '<div class="tools"><button class="ib' + (t.top ? ' on' : '') + '" data-act="top" data-id="' + esc(t.id) + '" title="Top 3" aria-pressed="' + (t.top ? 'true' : 'false') + '">' + (t.top ? '★' : '☆') + '</button>' +
      '<button class="ib" data-act="deltodo" data-id="' + esc(t.id) + '" title="Verwijderen" aria-label="Verwijderen">×</button></div></div>';
  }
  function sortTodos(a, b) { return (a.date || '9') < (b.date || '9') ? -1 : (a.date || '9') > (b.date || '9') ? 1 : (a.order || 0) - (b.order || 0) || String(a.id).localeCompare(String(b.id)); }
  function opts(col, sel, empty) { return '<option value="">' + empty + '</option>' + list(col).sort(byName).map(function (o) { return '<option value="' + esc(o.id) + '"' + (o.id === sel ? ' selected' : '') + '>' + esc(o.name) + '</option>'; }).join(''); }
  function quickAdd(client, person, extra) {
    return '<form class="quick" data-form="todo"><input type="text" name="title" placeholder="Nieuwe to do, enter om toe te voegen" aria-label="Nieuwe to do" autocomplete="off"><button class="bd-btn secondary" type="submit">Toevoegen</button>' +
      '<div class="opts">' +
      (extra ? '<input type="hidden" name="client" value=""><input type="hidden" name="person" value="">' : '') + (extra ? '' : client ? '<input type="hidden" name="client" value="' + esc(client) + '">' : '<select class="f" name="client" aria-label="Klant">' + opts('clients', '', 'Geen klant') + '</select>') +
      (extra ? '' : person ? '<input type="hidden" name="person" value="' + esc(person) + '">' : '<select class="f" name="person" aria-label="Teamlid">' + opts('people', '', 'Geen teamlid') + '</select>') +
      (extra ? '<input type="hidden" name="' + extra[0] + '" value="' + esc(extra[1]) + '">' : '') +
      '<input class="f" type="date" name="date" value="' + today() + '" aria-label="Datum">' +
      '<label><input type="checkbox" name="top"> Top 3</label></div></form>';
  }

  function vVandaag() {
    var td = today(), all = list('todos').sort(sortTodos);
    var due = all.filter(function (t) { return !t.done && (!t.date || t.date <= td); });
    var top = due.filter(function (t) { return t.top; }), rest = due.filter(function (t) { return !t.top; });
    var later = all.filter(function (t) { return !t.done && t.date && t.date > td; });
    var done = all.filter(function (t) { return t.done && t.doneAt === td; });
    var h = '<div class="cols"><div class="stack">';
    var d0 = S.days[td] || {}, brief = (d0.brief || []).filter(function (b) { return b.t; }), mails = d0.mails || [];
    if (brief.length) h += '<section class="panel soft"><div class="block-head"><h2>Vandaag in het kort</h2>' + (d0.mailAt ? '<span class="small muted">mail gelezen tot ' + esc(d0.mailAt) + '</span>' : '') + '</div><ul class="brief">' + brief.map(function (b) { return '<li>' + esc(b.t) + '</li>'; }).join('') + '</ul></section>';
    h += '<section class="block top3"><div class="block-head"><h2>Top 3 van vandaag</h2>' +
      (top.length > 3 ? '<span class="small danger">' + top.length + ' gekozen, kies er 3</span>' : '<span class="small muted">De drie dingen die vandaag af moeten</span>') + '</div>' +
      (top.length ? '<div>' + top.map(function (t, i) { return todoRow(t, i, i + 1); }).join('') + '</div>' : '<p class="empty">Nog geen top 3. Zet een ster bij de taken die vandaag het verschil maken.</p>') + '</section>';
    if (mails.length) {
      var mo = mails.filter(function (m) { return !m.done; }).length;
      h += '<section class="block"><div class="block-head"><h2>Mails om te behandelen</h2><span class="small muted">' + mo + ' open' + (d0.mailAt ? ', stand ' + esc(d0.mailAt) : '') + '</span></div><div>' + mails.map(function (m, i) {
        return '<div class="todo mail' + (m.done ? ' done' : '') + '"><input type="checkbox" data-check="' + esc('days|' + td + '|mails.' + i + '.done') + '"' + (m.done ? ' checked' : '') + ' aria-label="Behandeld">' +
          '<div><div class="t-title"><b>' + esc(m.who || '') + '</b>' + (m.t ? ' · ' + esc(m.t) : '') + '</div><div class="small muted">' + esc(m.act || '') + '</div>' +
          '<div class="meta" style="margin-top:6px">' + (safeUrl(m.url) ? '<a class="chip" href="' + esc(m.url) + '" target="_blank" rel="noopener">Open mail</a>' : '') + (m.done ? '' : '<button class="chip" data-act="mail2todo" data-i="' + i + '">Maak to do</button>') + '</div></div></div>';
      }).join('') + '</div>' + (d0.mailScope ? '<p class="small muted">' + esc(d0.mailScope) + '</p>' : '') + '</section>';
    }
    h += '<section class="block"><div class="block-head"><h2>Ook vandaag</h2><span class="small muted">' + rest.length + ' open</span></div>' +
      (rest.length ? '<div>' + rest.map(function (t, i) { return todoRow(t, i); }).join('') + '</div>' : '<p class="empty">Niets anders voor vandaag.</p>') + quickAdd() + '</section>';
    if (done.length) h += '<section class="block"><h3>Afgewerkt vandaag</h3><div>' + done.map(function (t, i) { return todoRow(t, i); }).join('') + '</div></section>';
    if (later.length) {
      h += '<section class="block"><h2>Later</h2>'; var cur = '';
      later.forEach(function (t, i) { if (t.date !== cur) { cur = t.date; h += '<h3 class="muted" style="margin-top:8px">' + esc(longDate(cur)) + '</h3>'; } h += todoRow(t, i); });
      h += '</section>';
    }
    h += '</div><aside class="stack">';
    // agenda
    var day = S.days[td], ev = (day && day.events) || [], now = new Date(), hm = pad(now.getHours()) + ':' + pad(now.getMinutes()), nextIdx = -1;
    ev.forEach(function (e, i) { if (nextIdx < 0 && e.time && e.time >= hm) nextIdx = i; });
    h += '<section class="panel"><div class="block-head"><h3>Agenda</h3>' + (day && day.updated ? '<span class="small muted">momentopname ' + esc(shortDate(day.updated)) + '</span>' : '') + '</div>' +
      (ev.length ? '<div class="agenda">' + ev.map(function (e, i) { return '<div' + (i === nextIdx ? ' class="now"' : '') + '><time>' + esc(e.time || '') + '</time><span>' + esc(e.title) + '</span></div>'; }).join('') + '</div>' : '<p class="empty">Geen agenda voor vandaag bewaard. Vraag Claude om je agenda in de cockpit te zetten.</p>') + '</section>';
    // gesprekken vandaag
    var talks = list('people').filter(function (p) { return ev.some(function (e) { return matchPerson(p, e.title); }); });
    if (talks.length) h += '<section class="panel soft"><h3>Gesprekken vandaag</h3>' + talks.map(function (p) { var n = (p.agenda || []).filter(function (a) { return !a.done && a.t; }).length; return '<a class="chip" style="align-self:flex-start" href="#persoon-' + esc(p.id) + '">' + esc(p.name) + ' · ' + n + ' agendapunt' + (n === 1 ? '' : 'en') + '</a>'; }).join('') + '</section>';
    // radar
    var hot = list('clients').filter(function (c) { return c.status === 'rood' || c.status === 'oranje'; }).sort(function (a, b) { return (a.status === 'rood' ? 0 : 1) - (b.status === 'rood' ? 0 : 1) || byName(a, b); });
    h += '<section class="panel"><h3>Radar klanten</h3>' + (hot.length ? hot.map(function (c) { return '<a href="#klant-' + esc(c.id) + '" style="text-decoration:none;color:inherit;display:flex;flex-direction:column;gap:2px;padding:6px 0;border-bottom:1px solid var(--line)"><span style="display:flex;justify-content:space-between;gap:8px;font-weight:500">' + esc(c.name) + pill(c.status) + '</span><span class="small muted">' + esc(c.statusNote || '') + '</span></a>'; }).join('') : '<p class="empty">Alle klanten op koers.</p>') + '</section>';
    var soon = list('deals').filter(function (d) { return !CLOSED[d.stage] && d.stage !== 'Koelkast' && d.nextDate && daysBetween(td, d.nextDate) <= 7; }).sort(function (a, b) { return a.nextDate < b.nextDate ? -1 : 1; });
    if (soon.length) h += '<section class="panel"><h3>Sales deze week</h3>' + soon.map(function (d) { return lineLink('#deal-' + d.id, d.name, d.nextDate, d.next); }).join('') + '</section>';
    var dls = []; list('areas').forEach(function (a) { (a.deadlines || []).forEach(function (x) { if (!x.done && x.date && x.t && daysBetween(td, x.date) <= 14) dls.push({ a: a, x: x }); }); });
    dls.sort(function (p, q) { return p.x.date < q.x.date ? -1 : 1; });
    if (dls.length) h += '<section class="panel"><h3>Beheer: deadlines</h3>' + dls.map(function (p) { return lineLink('#domein-' + p.a.id, p.a.name, p.x.date, p.x.t); }).join('') + '</section>';
    var stale = list('clients').filter(function (c) { return c.updated && daysBetween(c.updated, td) > 14; }).sort(byName);
    if (stale.length) h += '<section class="panel"><h3>Lang niet bijgewerkt</h3><p class="small muted">Fiches ouder dan 14 dagen. Klopt de status nog?</p><div style="display:flex;gap:6px;flex-wrap:wrap">' + stale.map(function (c) { return '<a class="chip" href="#klant-' + esc(c.id) + '">' + esc(c.name) + '</a>'; }).join('') + '</div></section>';
    return h + '</aside></div>';
  }
  function lineLink(href, name, date, text) { var late = date < today(); return '<a href="' + esc(href) + '" style="text-decoration:none;color:inherit;display:flex;flex-direction:column;gap:2px;padding:6px 0;border-bottom:1px solid var(--line)"><span style="display:flex;justify-content:space-between;gap:8px;font-weight:500">' + esc(name) + '<span class="chip' + (late ? ' late' : '') + '">' + esc(shortDate(date)) + '</span></span><span class="small muted">' + esc(text || '') + '</span></a>'; }
  function matchPerson(p, title) {
    var keys = [String(p.name || '').split(' ')[0]].concat(String(p.match || '').split(',')).map(function (k) { return k.trim(); }).filter(Boolean);
    var t = ' ' + String(title).toLowerCase().replace(/[^a-z0-9àâäéèêëïîôöùûüç&]+/g, ' ') + ' ';
    return keys.some(function (k) { return t.indexOf(' ' + k.toLowerCase() + ' ') >= 0; });
  }

  /* ---- klanten ---- */
  function teamNames(c) { var n = (c.team || []).map(function (id) { return S.people[id] && S.people[id].name.split(' ')[0]; }).filter(Boolean); if (c.teamExtra) n.push(c.teamExtra); return n.join(', '); }
  function vKlanten() {
    var cs = list('clients').sort(function (a, b) { var o = { rood: 0, oranje: 1, groen: 2 }; return (o[a.status] == null ? 2 : o[a.status]) - (o[b.status] == null ? 2 : o[b.status]) || byName(a, b); });
    var f = ['alle', 'rood', 'oranje', 'groen'];
    var h = '<div class="block-head"><div class="filters">' + f.map(function (k) { var n = k === 'alle' ? cs.length : cs.filter(function (c) { return (c.status || 'groen') === k; }).length; return '<button data-act="filter" data-k="' + k + '" aria-pressed="' + (filter === k) + '">' + (k === 'alle' ? 'Alle' : STATUS[k].w) + ' ' + n + '</button>'; }).join('') + '</div><button class="add" data-act="newclient">+ Nieuwe klant</button></div>';
    var shown = cs.filter(function (c) { return filter === 'alle' || (c.status || 'groen') === filter; });
    if (!cs.length) return h + '<p class="empty">Nog geen klanten. Voeg er een toe of laad je gegevens via Gegevens.</p>';
    h += '<div class="cards">' + shown.map(function (c) {
      var bl = (c.blockers || []).filter(function (b) { return b.t; }).length;
      var next = (c.roadmap || []).filter(function (r) { return !r.done && r.t; })[0];
      var nt = openTodos(function (t) { return t.client === c.id; }).length;
      return '<a class="card" href="#klant-' + esc(c.id) + '"><h3><span>' + esc(c.name) + '</span>' + pill(c.status) + '</h3>' +
        '<p class="small">' + esc(c.statusNote || '') + '</p>' +
        wervenList(c, 4) +
        (next ? '<p class="small muted"><b>Volgende:</b> ' + esc((next.when ? next.when + ': ' : '') + next.t) + '</p>' : '') +
        '<div class="facts">' + (teamNames(c) ? '<span class="chip">' + esc(teamNames(c)) + '</span>' : '') + (bl ? '<span class="chip">' + bl + ' blocker' + (bl === 1 ? '' : 's') + '</span>' : '') + (nt ? '<span class="chip">' + nt + ' to do' + (nt === 1 ? '' : "'s") + '</span>' : '') + '</div></a>';
    }).join('') + '</div>';
    return h;
  }
  function rows(col, id, key, items, cfg) {
    items = items || [];
    var gt = (cfg.check ? 'auto ' : '') + 'minmax(0,' + (cfg.extra ? '1.7fr' : '1fr') + ')' + (cfg.pre ? '' : '') + (cfg.extra ? ' minmax(0,1fr)' : '') + ' auto';
    if (cfg.pre) gt = (cfg.check ? 'auto ' : '') + 'minmax(70px,.45fr) minmax(0,1.7fr)' + (cfg.extra ? ' minmax(0,1fr)' : '') + ' auto';
    var h = '<div class="rows">' + items.map(function (it, i) {
      var b = key + '.' + i + '.';
      return '<div class="row' + (cfg.check ? ' haschk' : '') + (cfg.check && it.done ? ' isdone' : '') + '" style="grid-template-columns:' + gt + '">' +
        (cfg.check ? '<input type="checkbox" data-check="' + esc(col + '|' + id + '|' + b + 'done') + '"' + (it.done ? ' checked' : '') + ' aria-label="Klaar">' : '') +
        (cfg.pre ? '<div class="c-pre">' + (cfg.pre.date ? '<input type="date" class="f" data-bind="' + esc(col + '|' + id + '|' + b + cfg.pre.k) + '" value="' + esc(it[cfg.pre.k] || '') + '" aria-label="' + esc(cfg.pre.ph) + '">' : field(col, id, b + cfg.pre.k, it[cfg.pre.k], cfg.pre.ph, 'small')) + '</div>' : '') +
        '<div class="c-main">' + field(col, id, b + 't', it.t, cfg.ph) + '</div>' +
        (cfg.extra ? '<div class="c-extra">' + field(col, id, b + cfg.extra.k, it[cfg.extra.k], cfg.extra.ph) + '</div>' : '') +
        '<button class="ib" data-act="delrow" data-col="' + col + '" data-id="' + esc(id) + '" data-key="' + key + '" data-i="' + i + '" aria-label="Verwijderen" title="Verwijderen">×</button></div>';
    }).join('') + '</div>';
    return h + '<button class="add" data-act="addrow" data-col="' + col + '" data-id="' + esc(id) + '" data-key="' + key + '">+ ' + esc(cfg.add || 'Toevoegen') + '</button>';
  }
  // Wat er recent gebeurde (meetings, mails, Slack, Trello), dagelijks aangevuld door Claude. Nieuwste bovenaan.
  function recentBlock(col, id, o) {
    return block('Recent', 'Sinds de vorige keer, nieuwste bovenaan', rows(col, id, 'recent', o.recent, { pre: { k: 'date', ph: 'Datum', date: 1 }, ph: 'Wat gebeurde er', extra: { k: 'n', ph: 'Bron' }, add: 'Gebeurtenis' }));
  }
  function block(title, sub, body) { return '<section class="block" id="s-' + slug(title) + '"><div class="block-head"><h2>' + title + '</h2>' + (sub ? '<span class="small muted">' + sub + '</span>' : '') + '</div>' + body + '</section>'; }
  function todoBlock(items, client, person, extra) { return block("Open to do's", items.length + ' open', (items.length ? '<div>' + items.sort(sortTodos).map(function (t, i) { return todoRow(t, i); }).join('') + '</div>' : '<p class="empty">Geen open to do\'s.</p>') + quickAdd(client, person, extra)); }

  var KINDS = { blocker: { w: 'Blocker', c: 'bad' }, versneller: { w: 'Versneller', c: 'good' }, werf: { w: 'Werf', c: 'plain' } };
  function kindOf(w) { return KINDS[w.kind] ? w.kind : 'werf'; }
  function jump(items) { return '<nav class="jump" aria-label="Ga naar">' + items.map(function (t) { return '<button data-act="jump" data-k="s-' + slug(t[1] || t[0]) + '">' + esc(t[0]) + '</button>'; }).join('') + '</nav>'; }
  function wervenCount(c) { var n = { blocker: 0, versneller: 0, werf: 0 }; (c.werven || []).forEach(function (w) { if (w.t && !w.done) n[kindOf(w)]++; }); return n; }
  function wervenSub(c) { var n = wervenCount(c), p = []; if (n.blocker) p.push(n.blocker + ' blocker' + (n.blocker === 1 ? '' : 's')); if (n.versneller) p.push(n.versneller + ' versneller' + (n.versneller === 1 ? '' : 's')); if (n.werf) p.push(n.werf + ' lopend'); return p.join(' · '); }
  function wervenBlock(id, c) {
    var ws = c.werven || [];
    var h = ws.map(function (w, i) {
      var b = 'werven.' + i + '.', k = kindOf(w);
      return '<div class="werf k-' + k + (w.done ? ' isdone' : '') + '"><div class="werf-head">' +
        '<input type="checkbox" data-check="' + esc('clients|' + id + '|' + b + 'done') + '"' + (w.done ? ' checked' : '') + ' aria-label="Afgerond">' +
        '<div class="c-main">' + field('clients', id, b + 't', w.t, 'Werf, in een paar woorden', 'werf-t') + '</div>' +
        '<button class="ib" data-act="delrow" data-col="clients" data-id="' + esc(id) + '" data-key="werven" data-i="' + i + '" aria-label="Verwijderen" title="Verwijderen">×</button></div>' +
        field('clients', id, b + 'n', w.n, 'Deelpunten, één per lijn', 'multi') +
        '<div class="werf-foot"><select class="f" aria-label="Soort" data-bind="' + esc('clients|' + id + '|' + b + 'kind') + '">' + Object.keys(KINDS).map(function (x) { return '<option value="' + x + '"' + (x === k ? ' selected' : '') + '>' + KINDS[x].w + '</option>'; }).join('') + '</select>' +
        field('clients', id, b + 'owner', w.owner, 'Wie trekt dit', 'small') + '</div></div>';
    }).join('');
    return block('Grote werven', wervenSub(c) || 'Versnellers en blockers', (ws.length ? '<div class="werven">' + h + '</div>' : '<p class="empty">Nog geen werven. Zet hier de drie tot zes grote thema\'s die het tempo bepalen.</p>') + '<button class="add" data-act="addrow" data-col="clients" data-id="' + esc(id) + '" data-key="werven">+ Werf</button>');
  }
  function wervenList(c, max) {
    var ws = (c.werven || []).filter(function (w) { return w.t && !w.done; });
    if (!ws.length) return '';
    return '<ul class="wlist">' + ws.slice(0, max || 99).map(function (w) { return '<li class="k-' + kindOf(w) + '"><span>' + esc(w.t) + '</span></li>'; }).join('') + (max && ws.length > max ? '<li class="more">+ ' + (ws.length - max) + ' meer</li>' : '') + '</ul>';
  }
  function wervenFull(c) {
    var ws = (c.werven || []).filter(function (w) { return w.t && !w.done; });
    if (!ws.length) return '<p class="empty">Nog geen werven ingevuld.</p>';
    return '<div class="werven ro">' + ws.map(function (w) { var k = kindOf(w), pts = String(w.n || '').split('\n').map(function (x) { return x.replace(/^\s*[-•]\s*/, '').trim(); }).filter(Boolean);
      return '<div class="werf k-' + k + '"><div class="werf-ro"><b>' + esc(w.t) + '</b><span class="tag">' + KINDS[k].w + (w.owner ? ' · ' + esc(w.owner) : '') + '</span></div>' + (pts.length ? '<ul>' + pts.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</div>'; }).join('') + '</div>';
  }

  function vKlant(id) {
    var c = S.clients[id];
    if (!c) return '<a class="back" href="#klanten">← Alle klanten</a><p class="empty">Deze klant bestaat niet (meer).</p>';
    var h = '<a class="back" href="#klanten">← Alle klanten</a>';
    h += '<section class="panel soft"><div class="fiche-top">' +
      '<label class="kv"><span>Status</span><select class="f" data-bind="clients|' + esc(id) + '|status">' + Object.keys(STATUS).map(function (k) { return '<option value="' + k + '"' + ((c.status || 'groen') === k ? ' selected' : '') + '>' + STATUS[k].w + '</option>'; }).join('') + '</select></label>' +
      '<label class="kv"><span>Mijn rol</span>' + field('clients', id, 'role', c.role, 'Pacer, consultant, sparring') + '</label>' +
      '<label class="kv"><span>Ritme</span>' + field('clients', id, 'rhythm', c.rhythm, 'Welke meetings, hoe vaak') + '</label>' +
      '<label class="kv"><span>Type</span>' + field('clients', id, 'type', c.type, 'E-commerce, lead gen') + '</label></div>' +
      '<label class="kv"><span>Waar staan we, in één zin</span>' + field('clients', id, 'statusNote', c.statusNote, 'Waarom deze status?') + '</label>' +
      '<div class="kv"><span>Team</span><div class="team">' + list('people').sort(byName).map(function (p) { return '<label><input type="checkbox" data-team="' + esc(id) + '|' + esc(p.id) + '"' + ((c.team || []).indexOf(p.id) >= 0 ? ' checked' : '') + '> ' + esc(p.name.split(' ')[0]) + '</label>'; }).join('') + '</div>' + field('clients', id, 'teamExtra', c.teamExtra, 'Ook betrokken buiten je circle') + '</div>' +
      '<p class="small muted">Laatst bijgewerkt: ' + esc(c.updated ? longDate(c.updated) : 'nog niet') + '</p></section>';
    h = h.replace('<section class="panel soft">', jump([['Recent'], ['Werven', 'Grote werven'], ['Doelen', 'Doelstellingen'], ['Roadmap'], ['Blockers'], ['Wacht op klant', 'Wacht op de klant'], ['Stakeholders'], ['Kansen', 'Kansen en risico\u2019s'], ['Commercieel'], ["To do's", "Open to do's"], ['Notities']]) + '<section class="panel soft">');
    h += recentBlock('clients', id, c);
    h += wervenBlock(id, c);
    h += '<div class="grid2">';
    h += block('Doelstellingen', 'Waar sturen we op', rows('clients', id, 'goals', c.goals, { ph: 'Doel of target', extra: { k: 'n', ph: 'Stand of bron' }, add: 'Doel' }));
    h += block('Roadmap', 'Wat komt wanneer', rows('clients', id, 'roadmap', c.roadmap, { check: 1, pre: { k: 'when', ph: 'Wanneer' }, ph: 'Mijlpaal', add: 'Mijlpaal' }));
    h += block('Blockers', 'Concreet, met eigenaar', rows('clients', id, 'blockers', c.blockers, { ph: 'Blocker', extra: { k: 'owner', ph: 'Wie lost het op' }, add: 'Blocker' }));
    h += block('Wacht op de klant', 'Beslissingen en input', rows('clients', id, 'decisions', c.decisions, { check: 1, ph: 'Wat moet de klant beslissen of aanleveren', add: 'Punt' }));
    h += block('Stakeholders', 'Wie is wie', rows('clients', id, 'stakeholders', c.stakeholders, { pre: { k: 'name', ph: 'Naam' }, ph: 'Rol', extra: { k: 'n', ph: 'Hoe mee omgaan' }, add: 'Stakeholder' }));
    h += block('Kansen en risico\u2019s', 'Upsell, churn, relatie', rows('clients', id, 'opps', c.opps, { ph: 'Kans of risico', add: 'Kans of risico' }));
    h += block('Commercieel', 'Fee, scope, contract', rows('clients', id, 'commercial', c.commercial, { ph: 'Afspraak', add: 'Afspraak' }));
    var links = (c.links || []).filter(function (l) { return safeUrl(l.url); });
    h += block('Links', '', (links.length ? '<div style="display:flex;gap:6px;flex-wrap:wrap">' + links.map(function (l) { return '<a class="chip" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.t || l.url) + '</a>'; }).join('') + '</div>' : '') + rows('clients', id, 'links', c.links, { ph: 'Naam', extra: { k: 'url', ph: 'https://…' }, add: 'Link' }));
    h += '</div>';
    h += todoBlock(openTodos(function (t) { return t.client === id; }), id, null);
    h += block('Notities', '', field('clients', id, 'notes', c.notes, 'Vrije notities'));
    h += '<button class="add danger" data-act="delitem" data-col="clients" data-id="' + esc(id) + '">Klant verwijderen</button>';
    return h;
  }

  /* ---- circle ---- */
  function clientsOf(pid) { return list('clients').filter(function (c) { return (c.team || []).indexOf(pid) >= 0; }).sort(byName); }
  function vCircle() {
    var ps = list('people').sort(byName);
    var h = '<div class="block-head"><p class="muted">Per teamlid: de klanten, de open punten en de persoonlijke ontwikkeling.</p><button class="add" data-act="newperson">+ Nieuw teamlid</button></div>';
    if (!ps.length) return h + '<p class="empty">Nog geen teamleden.</p>';
    return h + '<div class="cards">' + ps.map(function (p) {
      var cs = clientsOf(p.id), nt = openTodos(function (t) { return t.person === p.id; }).length, na = (p.agenda || []).filter(function (a) { return !a.done && a.t; }).length;
      var f = (p.focus || []).filter(function (x) { return x.t; })[0];
      return '<a class="card" href="#persoon-' + esc(p.id) + '"><h3><span>' + esc(p.name) + '</span></h3><p class="small muted">' + esc(p.role || '') + '</p>' +
        (p.note ? '<p class="small">' + esc(p.note) + '</p>' : '') +
        (f ? '<p class="small"><b>Focus:</b> ' + esc(f.t) + '</p>' : '') +
        '<div class="facts">' + cs.map(function (c) { return '<span class="chip">' + esc(c.name) + '</span>'; }).join('') + '</div>' +
        '<div class="facts">' + (na ? '<span class="chip">' + na + ' agendapunt' + (na === 1 ? '' : 'en') + '</span>' : '') + (nt ? '<span class="chip">' + nt + ' to do' + (nt === 1 ? '' : "'s") + '</span>' : '') + '</div></a>';
    }).join('') + '</div>';
  }
  function li(items, k) { items = (items || []).filter(function (x) { return x.t; }); return items.length ? '<ul>' + items.slice(0, k || 4).map(function (x) { return '<li>' + esc((x.when ? x.when + ': ' : '') + x.t) + '</li>'; }).join('') + '</ul>' : '<p class="empty">Nog niets ingevuld.</p>'; }
  function vPersoon(id) {
    var p = S.people[id];
    if (!p) return '<a class="back" href="#circle">← Circle</a><p class="empty">Dit teamlid bestaat niet (meer).</p>';
    var h = '<a class="back" href="#circle">← Circle</a>';
    h += '<section class="panel soft"><div class="fiche-top">' +
      '<label class="kv"><span>Rol</span>' + field('people', id, 'role', p.role, 'Functie') + '</label>' +
      '<label class="kv"><span>Ritme</span>' + field('people', id, 'rhythm', p.rhythm, 'Weekly, quarterly one-on-one') + '</label>' +
      '<label class="kv"><span>Herken in agenda</span>' + field('people', id, 'match', p.match, 'Extra trefwoorden, met komma') + '</label></div>' +
      '<label class="kv"><span>Nu belangrijk</span>' + field('people', id, 'note', p.note, 'Afwezigheid, context, wat speelt er') + '</label></section>';
    h = h.replace('<section class="panel soft">', jump([['Recent'], ['Klanten'], ['Sterktes'], ['Valkuilen'], ['Focus', 'Focuspunten ontwikkeling'], ['Agenda', 'Agenda volgende gesprek'], ['Feedback'], ["To do's", "Open to do's"], ['Notities']]) + '<section class="panel soft">');
    h += recentBlock('people', id, p);
    var cs = clientsOf(id);
    h += block('Klanten', cs.length + ' klant' + (cs.length === 1 ? '' : 'en'), cs.length ? cs.map(function (c) {
      return '<details class="klant"><summary><span class="nm">' + esc(c.name) + '</span>' + pill(c.status) + '</summary><div class="in">' +
        '<p>' + esc(c.statusNote || '') + '</p>' +
        '<div><div class="bd-label">Grote werven</div>' + wervenFull(c) + '</div>' +
        '<div class="grid2" style="gap:14px 28px"><div><div class="bd-label">Doelstellingen</div>' + li(c.goals) + '</div><div><div class="bd-label">Roadmap</div>' + li((c.roadmap || []).filter(function (r) { return !r.done; })) + '</div>' +
        '<div><div class="bd-label">Blockers</div>' + li(c.blockers) + '</div><div><div class="bd-label">Stakeholders</div>' + ((c.stakeholders || []).filter(function (s) { return s.name; }).length ? '<ul>' + c.stakeholders.filter(function (s) { return s.name; }).slice(0, 5).map(function (s) { return '<li>' + esc(s.name + (s.t ? ', ' + s.t : '')) + '</li>'; }).join('') + '</ul>' : '<p class="empty">Nog niets ingevuld.</p>') + '</div></div>' +
        '<a class="back" href="#klant-' + esc(c.id) + '">Open de volledige klantfiche →</a></div></details>';
    }).join('') : '<p class="empty">Nog aan geen klant gekoppeld. Vink dit teamlid aan in een klantfiche.</p>');
    h += '<div class="grid2">';
    h += block('Sterktes', 'Waar inzetten en bekrachtigen', rows('people', id, 'strengths', p.strengths, { ph: 'Sterkte', extra: { k: 'n', ph: 'Voorbeeld of bron' }, add: 'Sterkte' }));
    h += block('Valkuilen', 'Waar op letten', rows('people', id, 'pitfalls', p.pitfalls, { ph: 'Valkuil', extra: { k: 'n', ph: 'Voorbeeld of bron' }, add: 'Valkuil' }));
    h += block('Focuspunten ontwikkeling', 'Zelf gekozen', rows('people', id, 'focus', p.focus, { check: 1, ph: 'Focuspunt', extra: { k: 'n', ph: 'Afspraak of volgende stap' }, add: 'Focuspunt' }));
    h += block('Agenda volgende gesprek', 'Te bespreken', rows('people', id, 'agenda', p.agenda, { check: 1, ph: 'Agendapunt', add: 'Agendapunt' }));
    h += '</div>';
    h += block('Feedback', 'Logboek, nieuwste bovenaan', rows('people', id, 'feedback', p.feedback, { pre: { k: 'date', ph: 'Datum', date: 1 }, ph: 'Wat is er gezegd of gezien', extra: { k: 'n', ph: 'Van wie, context' }, add: 'Feedback' }));
    h += todoBlock(openTodos(function (t) { return t.person === id; }), null, id);
    h += block('Notities', '', field('people', id, 'notes', p.notes, 'Vrije notities'));
    h += '<button class="add danger" data-act="delitem" data-col="people" data-id="' + esc(id) + '">Teamlid verwijderen</button>';
    return h;
  }


  /* ---- sales ---- */
  function money(n) { n = +n || 0; return '€ ' + Math.round(n).toLocaleString('nl-BE'); }
  function vSales() {
    var ds = list('deals'), td = today();
    var open = ds.filter(function (d) { return !CLOSED[d.stage] && d.stage !== 'Koelkast'; });
    var tot = 0, w = 0; open.forEach(function (d) { tot += +d.amount || 0; w += (+d.amount || 0) * (+d.chance || 0) / 100; });
    var groups = { open: 'Lopend ' + open.length, Koelkast: 'Koelkast ' + ds.filter(function (d) { return d.stage === 'Koelkast'; }).length, gesloten: 'Afgesloten ' + ds.filter(function (d) { return CLOSED[d.stage]; }).length };
    var h = '<div class="block-head"><div class="filters">' + Object.keys(groups).map(function (k) { return '<button data-act="sfilter" data-k="' + k + '" aria-pressed="' + (sfilter === k) + '">' + groups[k] + '</button>'; }).join('') + '</div><button class="add" data-act="newdeal">+ Nieuw traject</button></div>';
    if (!ds.length) return h + '<p class="empty">Nog geen salestrajecten.</p>';
    if (sfilter === 'open') h += '<p class="muted">Lopende trajecten samen ' + money(tot) + ' geraamd; gewogen naar kans ' + money(w) + ' (alleen trajecten met een ingevulde kans). Vul per traject bedrag en kans aan.</p>';
    var shown = ds.filter(function (d) { return sfilter === 'open' ? (!CLOSED[d.stage] && d.stage !== 'Koelkast') : sfilter === 'Koelkast' ? d.stage === 'Koelkast' : CLOSED[d.stage]; });
    var by = {}; shown.forEach(function (d) { (by[d.stage || 'Lead'] = by[d.stage || 'Lead'] || []).push(d); });
    STAGES.forEach(function (st) {
      if (!by[st]) return;
      h += '<section class="block"><h2>' + st + '</h2><div class="cards">' + by[st].sort(function (a, b) { return (a.nextDate || '9') < (b.nextDate || '9') ? -1 : 1; }).map(function (d) {
        var late = d.nextDate && d.nextDate < td && !CLOSED[d.stage];
        return '<a class="card" href="#deal-' + esc(d.id) + '"><h3><span>' + esc(d.name) + '</span>' + (d.nextDate ? '<span class="chip' + (late ? ' late' : '') + '">' + esc(shortDate(d.nextDate)) + '</span>' : '') + '</h3>' +
          '<p class="small">' + esc(d.statusNote || '') + '</p>' + (d.next ? '<p class="small muted"><b>Volgende stap:</b> ' + esc(d.next) + '</p>' : '') +
          '<div class="facts">' + (d.kind ? '<span class="chip">' + esc(d.kind) + '</span>' : '') + (+d.amount ? '<span class="chip">' + money(d.amount) + (d.chance ? ' · ' + (+d.chance) + '%' : '') + '</span>' : '') + (d.team ? '<span class="chip">' + esc(d.team) + '</span>' : '') + '</div></a>';
      }).join('') + '</div></section>';
    });
    return h;
  }
  function numField(col, id, path, val, ph) { return '<input class="f" style="width:100%;margin:0" type="number" inputmode="decimal" data-bind="' + esc(col + '|' + id + '|' + path) + '" value="' + esc(val == null ? '' : val) + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '">'; }
  function linksBlock(col, id, o) { var links = (o.links || []).filter(function (l) { return safeUrl(l.url); }); return block('Links', '', (links.length ? '<div style="display:flex;gap:6px;flex-wrap:wrap">' + links.map(function (l) { return '<a class="chip" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.t || l.url) + '</a>'; }).join('') + '</div>' : '') + rows(col, id, 'links', o.links, { ph: 'Naam', extra: { k: 'url', ph: 'https://…' }, add: 'Link' })); }
  function vDeal(id) {
    var d = S.deals[id];
    if (!d) return '<a class="back" href="#sales">← Alle trajecten</a><p class="empty">Dit traject bestaat niet (meer).</p>';
    var cl = S.clients[d.client];
    var h = '<a class="back" href="#sales">← Alle trajecten</a>';
    h += '<section class="panel soft"><div class="fiche-top">' +
      '<label class="kv"><span>Fase</span><select class="f" data-bind="deals|' + esc(id) + '|stage">' + STAGES.map(function (s) { return '<option' + ((d.stage || 'Lead') === s ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select></label>' +
      '<label class="kv"><span>Soort</span>' + field('deals', id, 'kind', d.kind, 'Nieuwe klant, upsell, aanbesteding') + '</label>' +
      '<label class="kv"><span>Raming per jaar (€)</span>' + numField('deals', id, 'amount', d.amount, 'Bedrag') + '</label>' +
      '<label class="kv"><span>Kans (%)</span>' + numField('deals', id, 'chance', d.chance, '0 tot 100') + '</label>' +
      '<label class="kv"><span>Team</span>' + field('deals', id, 'team', d.team, 'Wie werkt mee') + '</label>' +
      '<label class="kv"><span>Bestaande klant</span><select class="f" data-bind="deals|' + esc(id) + '|client">' + opts('clients', d.client, 'Geen') + '</select></label></div>' +
      '<label class="kv"><span>Waar staan we, in één zin</span>' + field('deals', id, 'statusNote', d.statusNote, 'Stand van zaken') + '</label>' +
      '<div class="fiche-top"><label class="kv"><span>Volgende stap</span>' + field('deals', id, 'next', d.next, 'Wat moet er nu gebeuren') + '</label>' +
      '<label class="kv"><span>Tegen wanneer</span><input type="date" class="f" data-bind="deals|' + esc(id) + '|nextDate" value="' + esc(d.nextDate || '') + '"></label></div>' +
      (cl ? '<a class="back" href="#klant-' + esc(cl.id) + '">Naar de klantfiche van ' + esc(cl.name) + ' →</a>' : '') +
      '<p class="small muted">Laatst bijgewerkt: ' + esc(d.updated ? longDate(d.updated) : 'nog niet') + '</p></section>';
    h += '<div class="grid2">';
    h += block('Vraag en voorstel', 'Wat zoeken ze, wat bieden wij', rows('deals', id, 'pitch', d.pitch, { ph: 'Kern van de vraag of het voorstel', add: 'Punt' }));
    h += block('Stakeholders', 'Wie beslist, wie beïnvloedt', rows('deals', id, 'stakeholders', d.stakeholders, { pre: { k: 'name', ph: 'Naam' }, ph: 'Rol', extra: { k: 'n', ph: 'Contact of houding' }, add: 'Stakeholder' }));
    h += block('Open vragen en bezwaren', 'Wat staat een ja in de weg', rows('deals', id, 'open', d.open, { check: 1, ph: 'Vraag of bezwaar', extra: { k: 'owner', ph: 'Wie pakt het op' }, add: 'Punt' }));
    h += block('Tijdlijn', 'Wat is er al gebeurd', rows('deals', id, 'timeline', d.timeline, { pre: { k: 'date', ph: 'Datum', date: 1 }, ph: 'Gebeurtenis', add: 'Moment' }));
    h += block('Prijs en scope', 'Wat ligt op tafel', rows('deals', id, 'commercial', d.commercial, { ph: 'Afspraak of voorstel', add: 'Regel' }));
    h += linksBlock('deals', id, d);
    h += '</div>';
    h += todoBlock(openTodos(function (t) { return t.deal === id; }), null, null, ['deal', id]);
    h += block('Notities en learnings', '', field('deals', id, 'notes', d.notes, 'Waarom gewonnen of verloren, wat neem je mee'));
    h += '<button class="add danger" data-act="delitem" data-col="deals" data-id="' + esc(id) + '">Traject verwijderen</button>';
    return h;
  }

  /* ---- beheer ---- */
  function vBeheer() {
    var as = list('areas').sort(function (a, b) { return (a.order || 99) - (b.order || 99) || byName(a, b); }), td = today();
    var h = '<div class="block-head"><p class="muted">Admin en financieel beheer: per domein de routines, deadlines en open punten.</p><button class="add" data-act="newarea">+ Nieuw domein</button></div>';
    if (!as.length) return h + '<p class="empty">Nog geen domeinen.</p>';
    var dls = []; as.forEach(function (a) { (a.deadlines || []).forEach(function (x) { if (!x.done && x.date && x.t) dls.push({ a: a, x: x }); }); });
    dls.sort(function (p, q) { return p.x.date < q.x.date ? -1 : 1; });
    var rts = []; as.forEach(function (a) { (a.routines || []).forEach(function (x) { if (x.t) rts.push({ a: a, x: x }); }); });
    h += '<div class="cols"><section class="block"><h2>Deadlines</h2>' + (dls.length ? '<div class="bd-table"><table><thead><tr><th>Wanneer</th><th>Wat</th><th>Domein</th></tr></thead><tbody>' + dls.slice(0, 12).map(function (p) { var late = p.x.date < td; return '<tr><td style="white-space:nowrap' + (late ? ';color:var(--bad);font-weight:600' : '') + '">' + esc(shortDate(p.x.date)) + (late ? ' · te laat' : '') + '</td><td>' + esc(p.x.t) + '</td><td><a href="#domein-' + esc(p.a.id) + '">' + esc(p.a.name) + '</a></td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="empty">Geen open deadlines.</p>') + '</section>' +
      '<section class="panel soft"><h3>Vaste routines</h3>' + (rts.length ? '<div class="agenda">' + rts.map(function (p) { return '<div style="grid-template-columns:110px minmax(0,1fr)"><time>' + esc(p.x.when || '') + '</time><span>' + esc(p.x.t) + '</span></div>'; }).join('') + '</div>' : '<p class="empty">Nog geen routines.</p>') + '</section></div>';
    h += '<div class="cards">' + as.map(function (a) {
      var op = (a.points || []).filter(function (x) { return !x.done && x.t; }).length, nt = openTodos(function (t) { return t.area === a.id; }).length;
      var nx = (a.deadlines || []).filter(function (x) { return !x.done && x.date && x.t; }).sort(function (p, q) { return p.date < q.date ? -1 : 1; })[0];
      return '<a class="card" href="#domein-' + esc(a.id) + '"><h3><span>' + esc(a.name) + '</span>' + pill(a.status) + '</h3><p class="small">' + esc(a.statusNote || '') + '</p>' +
        (nx ? '<p class="small muted"><b>Eerstvolgende:</b> ' + esc(shortDate(nx.date) + ': ' + nx.t) + '</p>' : '') +
        '<div class="facts">' + (op ? '<span class="chip">' + op + ' open punt' + (op === 1 ? '' : 'en') + '</span>' : '') + (nt ? '<span class="chip">' + nt + ' to do' + (nt === 1 ? '' : "'s") + '</span>' : '') + '</div></a>';
    }).join('') + '</div>';
    return h;
  }
  function vArea(id) {
    var a = S.areas[id];
    if (!a) return '<a class="back" href="#beheer">← Beheer</a><p class="empty">Dit domein bestaat niet (meer).</p>';
    var h = '<a class="back" href="#beheer">← Beheer</a>';
    h += '<section class="panel soft"><div class="fiche-top">' +
      '<label class="kv"><span>Status</span><select class="f" data-bind="areas|' + esc(id) + '|status">' + Object.keys(STATUS).map(function (k) { return '<option value="' + k + '"' + ((a.status || 'groen') === k ? ' selected' : '') + '>' + STATUS[k].w + '</option>'; }).join('') + '</select></label>' +
      '<label class="kv"><span>Met wie</span>' + field('areas', id, 'team', a.team, 'Wie voert uit, wie beslist') + '</label></div>' +
      '<label class="kv"><span>Waar staan we, in één zin</span>' + field('areas', id, 'statusNote', a.statusNote, 'Stand van zaken') + '</label>' +
      '<p class="small muted">Laatst bijgewerkt: ' + esc(a.updated ? longDate(a.updated) : 'nog niet') + '</p></section>';
    h += '<div class="grid2">';
    h += block('Vaste routines', 'Wat komt altijd terug', rows('areas', id, 'routines', a.routines, { pre: { k: 'when', ph: 'Wanneer' }, ph: 'Wat', add: 'Routine' }));
    h += block('Deadlines', 'Met datum', rows('areas', id, 'deadlines', a.deadlines, { check: 1, pre: { k: 'date', ph: 'Datum', date: 1 }, ph: 'Wat moet af', add: 'Deadline' }));
    h += block('Open punten', 'Wat loopt er', rows('areas', id, 'points', a.points, { check: 1, ph: 'Open punt', extra: { k: 'owner', ph: 'Wie' }, add: 'Punt' }));
    h += block('Kerncijfers', 'Om te onthouden', rows('areas', id, 'figures', a.figures, { ph: 'Cijfer of feit', extra: { k: 'n', ph: 'Bron of datum' }, add: 'Cijfer' }));
    h += block('Beslissingen en afspraken', '', rows('areas', id, 'decisions', a.decisions, { ph: 'Afspraak', extra: { k: 'n', ph: 'Wanneer, met wie' }, add: 'Afspraak' }));
    h += block('Contacten', 'Wie voor wat', rows('areas', id, 'stakeholders', a.stakeholders, { pre: { k: 'name', ph: 'Naam' }, ph: 'Rol', extra: { k: 'n', ph: 'Waarvoor' }, add: 'Contact' }));
    h += '</div>';
    h += linksBlock('areas', id, a);
    h += todoBlock(openTodos(function (t) { return t.area === id; }), null, null, ['area', id]);
    h += block('Notities', '', field('areas', id, 'notes', a.notes, 'Vrije notities'));
    h += '<button class="add danger" data-act="delitem" data-col="areas" data-id="' + esc(id) + '">Domein verwijderen</button>';
    return h;
  }

  /* ---- gegevens ---- */
  function vData() {
    var n = function (c) { return Object.keys(S[c]).length; };
    var where = mode === 'vault' ? 'In je private GitHub-repo ' + esc(dcfg(V.cfg).owner + '/' + dcfg(V.cfg).repo) + ', één bestand per item. Dat is de hoofdbron. Elke wijziging wordt na een paar seconden bewaard en is daarna op al je toestellen zichtbaar.' : mode === 'db' ? 'In Claude, bij dit artifact. Alleen jij als eigenaar kan de gegevens lezen en wijzigen, ook als je de pagina deelt.' : 'In deze browser (localStorage). Wis je je browsergegevens, dan zijn ze weg: maak geregeld een kopie.';
    return (mode === 'vault' ? vaultPanel() : '') + '<section class="block"><h2>Waar staan je gegevens?</h2><p>' + where + '</p><p class="muted">' + n('clients') + ' klanten, ' + n('people') + ' teamleden, ' + n('deals') + ' salestrajecten, ' + n('areas') + ' beheerdomeinen, ' + n('todos') + ' to do\'s, ' + n('days') + ' agendadagen.</p></section>' +
      '<section class="block"><h2>Kopie maken</h2><p class="muted">Alle gegevens als tekst. Bewaar ze op een veilige plek: er staan persoonlijke notities over collega\'s in.</p><div><button class="bd-btn secondary" data-act="export">Toon en kopieer</button></div><textarea class="big" id="exp" readonly hidden aria-label="Kopie van de gegevens"></textarea></section>' +
      '<section class="block"><h2>Gegevens laden</h2><p class="muted">Plak een eerder gemaakte kopie. Bestaande fiches met dezelfde naam worden overschreven, de rest blijft staan.</p><textarea class="big" id="imp" placeholder="Plak hier de kopie" aria-label="Kopie om te laden"></textarea><div><button class="bd-btn secondary" data-act="import">Laden</button></div></section>' +
      '<section class="block"><h2>Opruimen</h2><p class="muted">Verwijdert afgewerkte to do\'s ouder dan 30 dagen.</p><div><button class="bd-btn secondary" data-act="clean">Opruimen</button></div></section>';
  }

  /* ---------- gebeurtenissen ---------- */
  function setPath(o, path, val) { var a = path.split('.'), x = o; for (var i = 0; i < a.length - 1; i++) { if (x[a[i]] == null) x[a[i]] = /^\d+$/.test(a[i + 1]) ? [] : {}; x = x[a[i]]; } x[a[a.length - 1]] = val; }
  function own(col, id) { var o = S[col][id]; if (!o) return null; if (Object.isFrozen(o)) { o = clone(o); S[col][id] = o; } return o; }

  main.addEventListener('input', function (e) {
    var t = e.target; if (t.tagName === 'TEXTAREA' && t.classList.contains('f')) grow(t);
    if (!t.dataset.bind) return;
    var b = t.dataset.bind.split('|'), o = own(b[0], b[1]); if (!o) return;
    setPath(o, b[2], t.type === 'number' ? (t.value === '' ? '' : +t.value) : t.value); touch(b[0], o); persistSoon(b[0], b[1]);
  });
  main.addEventListener('change', function (e) {
    var t = e.target, b, o;
    if (t.dataset.bind) { b = t.dataset.bind.split('|'); o = own(b[0], b[1]); if (!o) return; setPath(o, b[2], t.type === 'number' ? (t.value === '' ? '' : +t.value) : t.value); touch(b[0], o); persistNow(b[0], b[1]); if (t.tagName === 'SELECT' || t.type === 'date') { pendingRender = false; setTimeout(render, 0); } return; }
    if (t.dataset.check) { b = t.dataset.check.split('|'); o = own(b[0], b[1]); if (!o) return; setPath(o, b[2], t.checked); if (b[0] === 'todos') o.doneAt = t.checked ? today() : ''; touch(b[0], o); persistNow(b[0], b[1]); render(); return; }
    if (t.dataset.team) { b = t.dataset.team.split('|'); o = own('clients', b[0]); if (!o) return; o.team = (o.team || []).filter(function (x) { return x !== b[1]; }); if (t.checked) o.team.push(b[1]); touch('clients', o); persistNow('clients', b[0]); }
  });
  main.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && e.target.tagName === 'TEXTAREA' && e.target.classList.contains('f') && !e.target.classList.contains('multi') && !/notes$/.test(e.target.dataset.bind || '')) { e.preventDefault(); e.target.blur(); } });
  main.addEventListener('submit', function (e) {
    e.preventDefault(); var f = e.target; if (f.dataset.form === 'unlock' || f.dataset.form === 'setup' || f.dataset.form === 'rekey') { onLockSubmit(f); return; } if (f.dataset.form !== 'todo') return;
    var el = f.elements; var title = el.title.value.trim(); if (!title) return;
    var id = uid('t'); S.todos[id] = { id: id, title: title, date: el.date.value || today(), top: !!el.top.checked, done: false, client: el.client.value || '', person: el.person.value || '', deal: el.deal ? el.deal.value : '', area: el.area ? el.area.value : '', order: Date.now() };
    persistNow('todos', id); focusAfter = 'form[data-form=todo] input[name=title]'; render();
  });
  main.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]'); if (!t) return; var a = t.dataset.act, o, id;
    if (a === 'filter') { filter = t.dataset.k; render(); }
    else if (a === 'jump') { var sec = document.getElementById(t.dataset.k); if (sec) sec.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }
    else if (a === 'mail2todo') { o = own('days', today()); var mm = o && o.mails && o.mails[+t.dataset.i]; if (mm) { id = uid('t'); S.todos[id] = { id: id, title: 'Mail ' + (mm.who || '') + ': ' + (mm.act || mm.t || ''), date: today(), top: false, done: false, client: '', person: '', deal: '', area: '', order: Date.now() }; mm.done = true; persistNow('todos', id); persistNow('days', o.id); toast('To do aangemaakt'); render(); } }
    else if (a === 'lock') { try { localStorage.removeItem(KLS); } catch (er) {} location.reload(); }
    else if (a === 'demo') { startLocal(); }
    else if (a === 'top') { o = own('todos', t.dataset.id); if (o) { o.top = !o.top; persistNow('todos', o.id); render(); } }
    else if (a === 'deltodo') { delete S.todos[t.dataset.id]; persistNow('todos', t.dataset.id); render(); }
    else if (a === 'addrow') { o = own(t.dataset.col, t.dataset.id); if (!o) return; if (!Array.isArray(o[t.dataset.key])) o[t.dataset.key] = []; var row = {}; if (t.dataset.key === 'werven') row.kind = 'werf'; if (t.dataset.key === 'feedback') { row.date = today(); o[t.dataset.key].unshift(row); focusAfter = '[data-bind="' + t.dataset.col + '|' + t.dataset.id + '|feedback.0.t"]'; } else { o[t.dataset.key].push(row); focusAfter = '[data-bind^="' + t.dataset.col + '|' + t.dataset.id + '|' + t.dataset.key + '.' + (o[t.dataset.key].length - 1) + '."]'; } touch(t.dataset.col, o); persistNow(t.dataset.col, t.dataset.id); render(); }
    else if (a === 'delrow') { o = own(t.dataset.col, t.dataset.id); if (!o) return; o[t.dataset.key].splice(+t.dataset.i, 1); touch(t.dataset.col, o); persistNow(t.dataset.col, t.dataset.id); render(); }
    else if (a === 'newclient' || a === 'newperson') { var col = a === 'newclient' ? 'clients' : 'people'; id = uid(a === 'newclient' ? 'k' : 'p'); S[col][id] = { id: id, name: a === 'newclient' ? 'Nieuwe klant' : 'Nieuw teamlid', status: 'groen', updated: today() }; persistNow(col, id); location.hash = (a === 'newclient' ? '#klant-' : '#persoon-') + id; setTimeout(rename, 50, col, id); }
    else if (a === 'newdeal' || a === 'newarea') { var c2 = a === 'newdeal' ? 'deals' : 'areas'; id = uid(a === 'newdeal' ? 'd' : 'a'); S[c2][id] = a === 'newdeal' ? { id: id, name: 'Nieuw traject', stage: 'Lead', updated: today() } : { id: id, name: 'Nieuw domein', status: 'groen', updated: today() }; persistNow(c2, id); location.hash = (a === 'newdeal' ? '#deal-' : '#domein-') + id; setTimeout(rename, 50, c2, id); }
    else if (a === 'sfilter') { sfilter = t.dataset.k; render(); }
    else if (a === 'delitem') { if (t.dataset.sure) { delete S[t.dataset.col][t.dataset.id]; persistNow(t.dataset.col, t.dataset.id); location.hash = { clients: '#klanten', people: '#circle', deals: '#sales', areas: '#beheer' }[t.dataset.col]; } else { t.dataset.sure = 1; t.textContent = 'Zeker? Klik nog een keer om te verwijderen'; } }
    else if (a === 'export') { var x = document.getElementById('exp'); x.hidden = false; x.value = JSON.stringify(S, null, 1); x.select(); try { navigator.clipboard.writeText(x.value).then(function () { toast('Gekopieerd'); }, function () { toast('Selecteer en kopieer de tekst zelf'); }); } catch (er) { toast('Selecteer en kopieer de tekst zelf'); } }
    else if (a === 'import') { try { var j = JSON.parse(document.getElementById('imp').value); var k = 0; COLS.forEach(function (c) { Object.keys(j[c] || {}).forEach(function (i) { var v = j[c][i]; v.id = i; S[c][i] = v; persistNow(c, i); k++; }); }); toast(k + ' items geladen'); render(); } catch (er) { toast('Dit is geen geldige kopie'); } }
    else if (a === 'clean') { var n = 0, td = today(); list('todos').forEach(function (x) { if (x.done && x.doneAt && daysBetween(x.doneAt, td) > 30) { delete S.todos[x.id]; persistNow('todos', x.id); n++; } }); toast(n + ' to do\'s opgeruimd'); render(); }
  });
  // Naam van een fiche wijzigen: klik op de titel in de kop.
  function rename(col, id) {
    var h1 = document.getElementById('pagetitle'), o = S[col][id]; if (!o) return;
    var inp = document.createElement('input'); inp.value = o.name; inp.setAttribute('aria-label', 'Naam');
    inp.style.cssText = 'font:inherit;color:inherit;background:transparent;border:0;border-bottom:1px solid #A2D2E1;width:100%;outline:0;letter-spacing:inherit';
    h1.textContent = ''; h1.appendChild(inp); inp.focus(); inp.select();
    var done = function () { var v = inp.value.trim(); var x = own(col, id); if (x && v) { x.name = v; persistNow(col, id); } render(); };
    inp.addEventListener('blur', done); inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') inp.blur(); });
  }
  document.getElementById('pagetitle').addEventListener('click', function (e) { if (e.target.tagName === 'INPUT') return; var r = route(); if (r.v === 'klant') rename('clients', r.id); else if (r.v === 'persoon') rename('people', r.id); else if (r.v === 'deal') rename('deals', r.id); else if (r.v === 'domein') rename('areas', r.id); });
  window.addEventListener('hashchange', render);


  /* ---------- kluis: versleuteld in GitHub, ontgrendeld met een wachtwoord ---------- */
  // De gegevens staan leesbaar en gestructureerd in een aparte PRIVATE repo (standaard cockpit-data):
  // één JSON-bestand per item, bv. clients/abflex.json. Dat is de hoofdbron.
  // vault.enc (in de publieke repo van de site) bevat het zout en het versleutelde GitHub-token.
  // De sleutel komt uit het wachtwoord via PBKDF2. Het wachtwoord zelf wordt nergens bewaard.
  var V = null, vdirty = {}, vsaving = false, vagain = false, vtimer = 0, vstatus = '', vhead = null;
  var ITER = 600000, VLS = 'cockpit-vault', KLS = 'cockpit-key';
  var te = new TextEncoder(), tdec = new TextDecoder();
  function b64(buf) { var b = new Uint8Array(buf), s = ''; for (var i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(s) { var bin = atob(s), a = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }
  function deriveKey(pw, salt, iter) {
    return crypto.subtle.importKey('raw', te.encode(pw), 'PBKDF2', false, ['deriveKey']).then(function (k) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: iter, hash: 'SHA-256' }, k, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    });
  }
  function seal(key, bytes) { var iv = crypto.getRandomValues(new Uint8Array(12)); return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, bytes).then(function (ct) { return { iv: b64(iv), ct: b64(ct) }; }); }
  function unseal(key, o) { return crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(o.iv) }, key, unb64(o.ct)); }
  function gzip(bytes) { if (!window.CompressionStream) return Promise.resolve({ z: 0, b: bytes }); return new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer().then(function (b) { return { z: 1, b: new Uint8Array(b) }; }); }
  function gunzip(buf) { return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); }
  function packData(key, obj) { return gzip(te.encode(JSON.stringify(obj))).then(function (g) { return seal(key, g.b).then(function (s) { s.v = 1; s.z = g.z; return JSON.stringify(s); }); }); }
  function unpackData(key, text) { var o = JSON.parse(text); return unseal(key, o).then(function (buf) { return o.z ? gunzip(buf) : buf; }).then(function (buf) { return JSON.parse(tdec.decode(buf)); }); }
  function gh(cfg, path, opt) {
    opt = opt || {};
    return fetch('https://api.github.com/repos/' + cfg.owner + '/' + cfg.repo + path, { method: opt.method || 'GET', cache: 'no-store', headers: { Authorization: 'Bearer ' + cfg.token, Accept: opt.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, body: opt.body ? JSON.stringify(opt.body) : undefined })
      .then(function (r) { if (!r.ok) { var e = new Error('GitHub ' + r.status); e.status = r.status; throw e; } return opt.raw ? r.text() : (r.status === 204 ? null : r.json()); });
  }
  function ghHead(cfg) { return gh(cfg, '/git/ref/heads/' + cfg.branch).then(function (r) { return r.object.sha; }, function (e) { if (e.status === 404) return null; throw e; }); }
  function ghRead(cfg, key, sha) { return gh(cfg, '/contents/data.enc?ref=' + sha, { raw: 1 }).then(function (t) { return unpackData(key, t); }); }
  /* ---------- gegevensrepo: één bestand per item ---------- */
  var vcache = {}, vtree = null;
  function dcfg(cfg) { return { token: cfg.token, owner: cfg.dataOwner || cfg.owner, repo: cfg.dataRepo || 'cockpit-data', branch: cfg.dataBranch || 'main' }; }
  function utf8b64(t) { return b64(te.encode(t)); }
  function fileText(o) { return JSON.stringify(o, null, 2) + '\n'; }
  function pathOf(k) { var a = k.split('/'); return a[0] + '/' + a[1] + '.json'; }
  // Kop van de gegevensrepo; null als de repo nog leeg is.
  function dHead(c) { return gh(c, '/git/ref/heads/' + c.branch).then(function (r) { return r.object.sha; }, function (e) { if (e.status === 404 || e.status === 409) return null; throw e; }); }
  function pool(items, n, fn) { var i = 0, out = []; function next() { if (i >= items.length) return Promise.resolve(); var k = i++; return fn(items[k]).then(function (r) { out[k] = r; return next(); }); } var w = []; for (var t = 0; t < Math.min(n, items.length); t++) w.push(next()); return Promise.all(w).then(function () { return out; }); }
  // Leest alle items; haalt alleen bestanden op die veranderd zijn sinds de vorige keer.
  function dRead(c, sha) {
    return gh(c, '/git/commits/' + sha).then(function (cm) {
      return gh(c, '/git/trees/' + cm.tree.sha + '?recursive=1').then(function (t) {
        var want = (t.tree || []).filter(function (e) { var m = /^([a-z]+)\/([A-Za-z0-9._-]+)\.json$/.exec(e.path); return e.type === 'blob' && m && COLS.indexOf(m[1]) >= 0; });
        var nc = {};
        return pool(want, 8, function (e) {
          if (vcache[e.path] && vcache[e.path].sha === e.sha) { nc[e.path] = vcache[e.path]; return Promise.resolve(); }
          return gh(c, '/git/blobs/' + e.sha).then(function (b) { var o; try { o = JSON.parse(tdec.decode(unb64(b.content.replace(/\s/g, '')))); } catch (x) { return; } nc[e.path] = { sha: e.sha, o: o }; });
        }).then(function () {
          var R = {}; COLS.forEach(function (col) { R[col] = {}; });
          Object.keys(nc).forEach(function (path) { var m = /^([a-z]+)\/(.+)\.json$/.exec(path), o = clone(nc[path].o); o.id = m[2]; R[m[1]][m[2]] = o; });
          vcache = nc; vtree = cm.tree.sha; return R;
        });
      });
    });
  }
  // Maakt de eerste commit in een lege repo (de Git-API werkt pas als er iets in staat).
  function dInit(c) {
    var readme = '# Cockpit-gegevens\n\nHoofdbron van de cockpit. Eén JSON-bestand per item:\n\n- `clients/` klanten\n- `people/` teamleden\n- `todos/` to do\'s\n- `days/` agenda en dagoverzicht per dag\n- `deals/` salestrajecten\n- `areas/` beheerdomeinen\n\nDe bestandsnaam is het id. Hou deze repo privé.\n';
    return gh(c, '/contents/README.md', { method: 'PUT', body: { message: 'Cockpit: gegevensrepo aangemaakt', content: utf8b64(readme), branch: c.branch } })
      .then(function () { return dHead(c); }).then(function (sha) { return gh(c, '/git/commits/' + sha).then(function (cm) { vtree = cm.tree.sha; return sha; }); });
  }
  // Schrijft de gegeven items (col/id) als één commit bovenop head. Fout 422 = iemand anders was sneller.
  function dWrite(c, head, keys, data) {
    var tree = [];
    keys.forEach(function (k) {
      var a = k.split('/'), o = data[a[0]] && data[a[0]][a[1]], path = pathOf(k);
      if (o) { var x = clone(o); delete x.id; tree.push({ path: path, mode: '100644', type: 'blob', content: fileText(x) }); }
      else if (vcache[path]) tree.push({ path: path, mode: '100644', type: 'blob', sha: null });
    });
    if (!tree.length) return Promise.resolve(head);
    var msg = keys.length === 1 ? 'Cockpit: ' + keys[0] : 'Cockpit: ' + keys.length + ' items';
    return gh(c, '/git/trees', { method: 'POST', body: { base_tree: vtree, tree: tree } })
      .then(function (t) { return gh(c, '/git/commits', { method: 'POST', body: { message: msg, tree: t.sha, parents: [head] } }).then(function (cm) { return [cm, t]; }); })
      .then(function (x) { return gh(c, '/git/refs/heads/' + c.branch, { method: 'PATCH', body: { sha: x[0].sha, force: false } }).then(function () {
        vtree = x[1].sha;
        keys.forEach(function (k) { var a = k.split('/'), o = data[a[0]] && data[a[0]][a[1]], path = pathOf(k); if (o) { var y = clone(o); delete y.id; vcache[path] = { sha: '', o: y }; } else delete vcache[path]; });
        return x[0].sha;
      }); });
  }
  function allKeys(data) { var ks = []; COLS.forEach(function (col) { Object.keys(data[col] || {}).forEach(function (id) { ks.push(col + '/' + id); }); }); return ks; }
  function plain() { var o = {}; COLS.forEach(function (c) { o[c] = S[c]; }); return o; }
  function setStatus(s) { vstatus = s; var e = document.getElementById('eyebrow'); if (e) e.textContent = 'Cockpit · ' + longDate(today()) + (s ? ' · ' + s : ''); }
  function vaultSoon() { setStatus('bewaren…'); clearTimeout(vtimer); vtimer = setTimeout(vaultSave, 4000); }
  function vaultSave() {
    if (!V) return; if (vsaving) { vagain = true; return; }
    clearTimeout(vtimer); vsaving = true; var sent = vdirty; vdirty = {}; var c = dcfg(V.cfg);
    dHead(c).then(function (remote) {
      if (remote && remote !== vhead) {
        // Een ander toestel (of Claude) heeft intussen bewaard: neem die versie en leg er alleen je eigen wijzigingen op.
        var mine = {}; Object.keys(sent).concat(Object.keys(vdirty)).forEach(function (p) { var a = p.split('/'); mine[p] = S[a[0]][a[1]] ? clone(S[a[0]][a[1]]) : null; });
        return dRead(c, remote).then(function (R) {
          Object.keys(mine).forEach(function (p) { var a = p.split('/'); if (mine[p]) R[a[0]][a[1]] = mine[p]; else delete R[a[0]][a[1]]; });
          load(R); softRender(); return remote;
        });
      }
      return remote || dInit(c);
    }).then(function (head) { return dWrite(c, head, Object.keys(sent), S); })
      .then(function (sha) { vhead = sha; vsaving = false; if (vagain || Object.keys(vdirty).length) { vagain = false; vaultSoon(); } else setStatus('bewaard'); })
      .catch(function (e) {
        vsaving = false; Object.keys(sent).forEach(function (k) { vdirty[k] = 1; }); clearTimeout(vtimer);
        if (e.status === 422) { vhead = null; vtimer = setTimeout(vaultSave, 500); return; }
        setStatus('niet bewaard'); toast(e.status === 401 ? 'GitHub-token is verlopen of ongeldig: vervang het via Gegevens' : 'Bewaren lukte niet (' + (e.status || 'geen verbinding') + '). Ik probeer opnieuw.');
        if (e.status !== 401) vtimer = setTimeout(vaultSave, 20000);
      });
  }
  function vaultCheck() {
    if (!V || vsaving || Object.keys(vdirty).length || isEditing()) return;
    var c = dcfg(V.cfg);
    dHead(c).then(function (remote) { if (remote && remote !== vhead && !Object.keys(vdirty).length) return dRead(c, remote).then(function (R) { if (Object.keys(vdirty).length) return; load(R); vhead = remote; softRender(); }); }).catch(function () {});
  }
  function vaultHeader() {
    return fetch('vault.enc?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (h) { try { localStorage.setItem(VLS, JSON.stringify(h)); } catch (e) {} return h; }, function () { try { return JSON.parse(localStorage.getItem(VLS)); } catch (e) { return null; } });
  }
  // Opent de gegevensrepo. Is die nog leeg, dan worden oude versleutelde gegevens (branch 'data') overgezet.
  function loadData(cfg, key) {
    var c = dcfg(cfg);
    return dHead(c).then(function (sha) {
      if (sha) return dRead(c, sha).then(function (R) { return [sha, R]; });
      var old = cfg.branch ? ghHead(cfg).catch(function () { return null; }) : Promise.resolve(null);
      return old.then(function (osha) { return osha ? ghRead(cfg, key, osha).catch(function () { return {}; }) : {}; }).then(function (R) {
        COLS.forEach(function (col) { R[col] = R[col] || {}; });
        if (!allKeys(R).length) return [null, R];
        return dInit(c).then(function (h) { vcache = {}; return dWrite(c, h, allKeys(R), R); }).then(function (h2) { return [h2, R]; });
      });
    });
  }
  function openVault(key, hdr, remember) {
    return unseal(key, hdr).then(function (buf) {
      var cfg = JSON.parse(tdec.decode(buf));
      return loadData(cfg, key).then(function (x) {
        V = { key: key, cfg: cfg, hdr: hdr }; vhead = x[0]; load(x[1]); mode = 'vault'; loadNote = '';
        if (remember) crypto.subtle.exportKey('raw', key).then(function (raw) { try { localStorage.setItem(KLS, b64(raw)); } catch (e) {} });
        setStatus('bewaard'); render();
      });
    });
  }
  function startVault() {
    vaultHeader().then(function (hdr) {
      if (!hdr || !hdr.ct) { if (/\.github\.io$/.test(location.hostname) || /[?&]kluis/.test(location.search)) { mode = 'setup'; render(); } else startLocal(); return; }
      V = null; mode = 'lock'; lockHdr = hdr;
      var k = null; try { k = localStorage.getItem(KLS); } catch (e) {}
      if (!k) { render(); return; }
      crypto.subtle.importKey('raw', unb64(k), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']).then(function (key) { return openVault(key, hdr, false); }).catch(function (e) { if (!e || !e.status) { try { localStorage.removeItem(KLS); } catch (x) {} } lockMsg = e && e.status ? 'GitHub is niet bereikbaar (' + e.status + ').' : ''; render(); });
    });
  }
  var lockHdr = null, lockMsg = '';
  function guessRepo() { var m = /^([^.]+)\.github\.io$/.exec(location.hostname), seg = location.pathname.split('/').filter(Boolean)[0] || ''; return { owner: m ? m[1] : '', repo: m ? (seg || m[1] + '.github.io') : '' }; }
  // Tokenveld als gewoon tekstveld: wachtwoordbeheerders kapen anders het plakken.
  var TOKX = 'autocomplete="off" spellcheck="false" autocapitalize="off" autocorrect="off" data-lpignore="true" data-1p-ignore data-bwignore data-form-type="other"';
  var pasteBtn = '<div><button class="add" type="button" data-act="pastetoken">Plak token van klembord</button></div>';
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-act="pastetoken"]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    var f = b.closest('form'), t = f && f.querySelector('input[name="token"]'); if (!t) return;
    if (!navigator.clipboard || !navigator.clipboard.readText) { toast('Je browser laat dat niet toe: plak met rechtermuisklik'); t.focus(); return; }
    navigator.clipboard.readText().then(function (x) { x = (x || '').trim(); if (!x) { toast('Je klembord is leeg'); return; } t.value = x; toast('Token geplakt'); }, function () { toast('Geen toegang tot het klembord: plak met rechtermuisklik'); t.focus(); });
  }, true);
  function inp(name, label, type, val, ph, extra) { return '<label class="kv"><span>' + label + '</span><input class="lockin" name="' + name + '" type="' + (type || 'text') + '" value="' + esc(val || '') + '" placeholder="' + esc(ph || '') + '" ' + (extra || '') + '></label>'; }
  function vLock() {
    return '<form class="lock" data-form="unlock"><h2>Cockpit ontgrendelen</h2><p class="muted">Je gegevens staan in je private GitHub-repo. Je wachtwoord ontgrendelt de toegang.</p>' +
      inp('pw', 'Wachtwoord', 'password', '', '', 'autocomplete="current-password" required autofocus') +
      '<label class="chk"><input type="checkbox" name="remember"> Onthoud op dit toestel</label>' +
      '<p class="danger lockmsg"' + (lockMsg ? '' : ' hidden') + '>' + esc(lockMsg) + '</p>' +
      '<div><button class="bd-btn" type="submit" data-label="Ontgrendel">Ontgrendel</button></div></form>';
  }
  function vSetup() {
    var g = guessRepo();
    return '<form class="lock" data-form="setup"><h2>Kluis instellen</h2><p class="muted">Eenmalig. Daarna volstaat je wachtwoord, op elk toestel.</p>' +
      inp('pw', 'Kies een wachtwoord', 'password', '', 'Minstens 14 tekens, liefst een zin', 'autocomplete="new-password" required minlength="14"') +
      inp('pw2', 'Herhaal het wachtwoord', 'password', '', '', 'autocomplete="new-password" required') +
      inp('token', 'GitHub-token', 'text', '', 'github_pat_…', TOKX + ' required') + pasteBtn +
      '<p class="small muted">Maak op GitHub een fine-grained token dat alleen de repo van de site en je private gegevensrepo mag gebruiken, met Contents op "Read and write". Het token wordt versleuteld bewaard.</p>' +
      '<div class="fiche-top">' + inp('owner', 'Account', 'text', g.owner, '', 'required') + inp('repo', 'Repo van de site', 'text', g.repo, '', 'required') + '</div>' +
      inp('dataRepo', 'Private repo voor je gegevens', 'text', 'cockpit-data', '', 'required') +
      '<label class="kv"><span>Bestaande gegevens (optioneel)</span><textarea class="big" name="data" placeholder="Plak hier de kopie uit Gegevens van je huidige cockpit"></textarea></label>' +
      '<p class="danger lockmsg"' + (lockMsg ? '' : ' hidden') + '>' + esc(lockMsg) + '</p>' +
      '<div><button class="bd-btn" type="submit" data-label="Kluis aanmaken">Kluis aanmaken</button></div>' +
      '<p class="small muted">Vergeet je het wachtwoord, dan zijn de gegevens niet meer te lezen. Er is geen herstel.</p>' +
      '<div><button class="add" type="button" data-act="demo">Eerst rondkijken met voorbeelddata</button></div></form>';
  }
  function writeHeader(cfg, key, salt, mainBranch) {
    return seal(key, te.encode(JSON.stringify(cfg))).then(function (s) {
      var hdr = { v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: s.iv, ct: s.ct };
      return gh(cfg, '/contents/vault.enc?ref=' + mainBranch).then(function (f) { return f.sha; }, function (e) { if (e.status === 404) return null; throw e; })
        .then(function (sha) { var body = { message: 'Cockpit: kluis (versleuteld)', content: btoa(JSON.stringify(hdr)), branch: mainBranch }; if (sha) body.sha = sha; return gh(cfg, '/contents/vault.enc', { method: 'PUT', body: body }); })
        .then(function () { try { localStorage.setItem(VLS, JSON.stringify(hdr)); } catch (e) {} return hdr; });
    });
  }
  // Maakt de kluis aan, of zet ze opnieuw op slot met een nieuw wachtwoord of token.
  function buildVault(pw, cfg, data) {
    var salt = crypto.getRandomValues(new Uint8Array(16)), c = dcfg(cfg);
    return gh(cfg, '').then(function (repo) {
      return gh(c, '').then(function () {
        return deriveKey(pw, salt, ITER).then(function (key) {
          var put = data && allKeys(data).length ? dHead(c).then(function (h) { return h ? dRead(c, h).then(function () { return h; }) : dInit(c); }).then(function (h) { return dWrite(c, h, allKeys(data), data); }) : Promise.resolve(vhead);
          return put.then(function (sha) {
            return writeHeader(cfg, key, salt, repo.default_branch).then(function (hdr) { V = { key: key, cfg: cfg, hdr: hdr }; vhead = sha; vdirty = {}; try { localStorage.removeItem(KLS); } catch (e) {} });
          });
        });
      }, function (e) { if (e.status === 404) e.dataRepo = c.owner + '/' + c.repo; throw e; });
    });
  }
  function ghErr(e) { if (e && e.dataRepo) return 'Repo ' + e.dataRepo + ' niet gevonden, of het token mag er niet aan.'; return e && e.status === 401 ? 'GitHub weigert het token.' : e && e.status === 404 ? 'Repo niet gevonden, of het token mag er niet aan.' : e && e.status === 403 ? 'Het token heeft geen schrijfrechten op Contents.' : e && e.status ? 'GitHub gaf fout ' + e.status + '.' : 'Dat lukte niet. Controleer je verbinding.'; }
  function lockUI(f, busy, msg) { var m = f.querySelector('.lockmsg'), bt = f.querySelector('button[type=submit]'); if (m) { m.textContent = msg || ''; m.hidden = !msg; } if (bt) { bt.disabled = !!busy; bt.textContent = busy ? 'Bezig…' : bt.dataset.label; } lockMsg = ''; }
  function onLockSubmit(f) {
    var el = f.elements;
    if (f.dataset.form === 'unlock') {
      var pw = el.pw.value, rem = el.remember.checked; lockUI(f, true);
      deriveKey(pw, unb64(lockHdr.salt), lockHdr.iter || ITER).then(function (key) { return openVault(key, lockHdr, rem); })
        .catch(function (e) { lockUI(f, false, e && e.status ? ghErr(e) : 'Dat wachtwoord klopt niet.'); });
    } else if (f.dataset.form === 'setup') {
      if (el.pw.value.length < 14) { lockUI(f, false, 'Kies een wachtwoord van minstens 14 tekens.'); return; }
      if (el.pw.value !== el.pw2.value) { lockUI(f, false, 'De twee wachtwoorden zijn niet gelijk.'); return; }
      var data = {}; COLS.forEach(function (c) { data[c] = {}; });
      if (el.data.value.trim()) { try { var j = JSON.parse(el.data.value); COLS.forEach(function (c) { data[c] = j[c] || {}; }); } catch (x) { lockUI(f, false, 'De geplakte gegevens zijn geen geldige kopie.'); return; } }
      var cfg = { token: el.token.value.trim(), owner: el.owner.value.trim(), repo: el.repo.value.trim(), dataRepo: el.dataRepo.value.trim() || 'cockpit-data' };
      lockUI(f, true);
      buildVault(el.pw.value, cfg, data).then(function () { return loadData(cfg, V.key); }).then(function (x) { vhead = x[0]; load(x[1]); mode = 'vault'; vstatus = 'bewaard'; toast('Kluis aangemaakt'); if (location.hash && location.hash !== '#vandaag') location.hash = '#vandaag'; else render(); }, function (e) { lockUI(f, false, ghErr(e) + (e && !e.status && e.message ? ' (' + e.message + ')' : '')); });
    } else if (f.dataset.form === 'rekey') {
      if (!V) return;
      var npw = el.pw.value, ntok = el.token.value.trim();
      if (!npw && !ntok) { toast('Vul een nieuw wachtwoord of een nieuw token in'); return; }
      if (npw && npw.length < 14) { toast('Kies een wachtwoord van minstens 14 tekens'); return; }
      if (npw && npw !== el.pw2.value) { toast('De twee wachtwoorden zijn niet gelijk'); return; }
      var c2 = clone(V.cfg); if (ntok) c2.token = ntok;
      if (npw) { toast('Bezig…'); buildVault(npw, c2, null).then(function () { toast('Kluis opnieuw op slot gezet'); render(); }, function (e) { toast(ghErr(e)); }); }
      else { gh(c2, '').then(function (repo) { return writeHeader(c2, V.key, unb64(V.hdr.salt), repo.default_branch); }).then(function (hdr) { V.cfg = c2; V.hdr = hdr; toast('Token vervangen'); render(); }, function (e) { toast(ghErr(e)); }); }
    }
  }
  function vaultPanel() {
    return '<section class="block"><h2>Kluis</h2><p class="muted">Gegevens in ' + esc(dcfg(V.cfg).owner + '/' + dcfg(V.cfg).repo) + '. Status: ' + esc(vstatus || 'bewaard') + '.</p>' +
      '<div><button class="bd-btn secondary" data-act="lock">Vergrendel dit toestel</button></div>' +
      '<form class="lock" data-form="rekey" style="margin:8px 0 0"><h3>Wachtwoord of token vervangen</h3>' +
      inp('pw', 'Nieuw wachtwoord', 'password', '', 'Leeg laten om te behouden', 'autocomplete="new-password"') + inp('pw2', 'Herhaal', 'password', '', '', 'autocomplete="new-password"') +
      inp('token', 'Nieuw GitHub-token', 'text', '', 'Leeg laten om te behouden', TOKX) + pasteBtn +
      '<div><button class="bd-btn secondary" type="submit">Vervangen</button></div></form></section>';
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') vaultCheck(); else if (V && Object.keys(vdirty).length) vaultSave(); });
  setInterval(vaultCheck, 90000);
  window.addEventListener('beforeunload', function (e) { if (V && (vsaving || Object.keys(vdirty).length)) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- start ---------- */
  render();
  if (window.claude && typeof window.claude.use === 'function') {
    var settled = false;
    var slow = setTimeout(function () { if (!settled) { loadNote = 'De opslag van Claude reageert nog niet. Even geduld.'; mode = 'wacht'; render(); } }, 10000);
    window.claude.use('db').then(function (d) { settled = true; clearTimeout(slow); loadNote = ''; if (d) { db = d; startDb(); } else { startLocal(); loadNote = 'De opslag van Claude is hier niet beschikbaar. Je werkt nu in een lokale kopie in deze browser.'; render(); } }, function () { settled = true; clearTimeout(slow); startLocal(); });
  } else if (window.crypto && crypto.subtle) startVault(); else startLocal();
  // Nieuwe dag: herteken zodat "vandaag" klopt als de pagina open blijft staan.
  var lastDay = today(); setInterval(function () { if (today() !== lastDay) { lastDay = today(); softRender(); } }, 60000);
})();
