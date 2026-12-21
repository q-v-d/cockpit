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
    document.getElementById('pagetitle').textContent = title;
    document.getElementById('eyebrow').textContent = 'Cockpit · ' + longDate(today());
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
    h = h.replace('<section class="panel soft">', jump([['Werven', 'Grote werven'], ['Doelen', 'Doelstellingen'], ['Roadmap'], ['Blockers'], ['Wacht op klant', 'Wacht op de klant'], ['Stakeholders'], ['Kansen', 'Kansen en risico\u2019s'], ['Commercieel'], ["To do's", "Open to do's"], ['Notities']]) + '<section class="panel soft">');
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
    h = h.replace('<section class="panel soft">', jump([['Klanten'], ['Sterktes'], ['Valkuilen'], ['Focus', 'Focuspunten ontwikkeling'], ['Agenda', 'Agenda volgende gesprek'], ['Feedback'], ["To do's", "Open to do's"], ['Notities']]) + '<section class="panel soft">');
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
    var where = mode === 'db' ? 'In Claude, bij dit artifact. Alleen jij als eigenaar kan de gegevens lezen en wijzigen, ook als je de pagina deelt.' : 'In deze browser (localStorage). Wis je je browsergegevens, dan zijn ze weg: maak geregeld een kopie.';
    return '<section class="block"><h2>Waar staan je gegevens?</h2><p>' + where + '</p><p class="muted">' + n('clients') + ' klanten, ' + n('people') + ' teamleden, ' + n('deals') + ' salestrajecten, ' + n('areas') + ' beheerdomeinen, ' + n('todos') + ' to do\'s, ' + n('days') + ' agendadagen.</p></section>' +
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
    e.preventDefault(); var f = e.target; if (f.dataset.form !== 'todo') return;
    var el = f.elements; var title = el.title.value.trim(); if (!title) return;
    var id = uid('t'); S.todos[id] = { id: id, title: title, date: el.date.value || today(), top: !!el.top.checked, done: false, client: el.client.value || '', person: el.person.value || '', deal: el.deal ? el.deal.value : '', area: el.area ? el.area.value : '', order: Date.now() };
    persistNow('todos', id); focusAfter = 'form[data-form=todo] input[name=title]'; render();
  });
  main.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]'); if (!t) return; var a = t.dataset.act, o, id;
    if (a === 'filter') { filter = t.dataset.k; render(); }
    else if (a === 'jump') { var sec = document.getElementById(t.dataset.k); if (sec) sec.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }
    else if (a === 'mail2todo') { o = own('days', today()); var mm = o && o.mails && o.mails[+t.dataset.i]; if (mm) { id = uid('t'); S.todos[id] = { id: id, title: 'Mail ' + (mm.who || '') + ': ' + (mm.act || mm.t || ''), date: today(), top: false, done: false, client: '', person: '', deal: '', area: '', order: Date.now() }; mm.done = true; persistNow('todos', id); persistNow('days', o.id); toast('To do aangemaakt'); render(); } }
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

  /* ---------- start ---------- */
  render();
  if (window.claude && typeof window.claude.use === 'function') {
    var settled = false;
    var slow = setTimeout(function () { if (!settled) { loadNote = 'De opslag van Claude reageert nog niet. Even geduld.'; mode = 'wacht'; render(); } }, 10000);
    window.claude.use('db').then(function (d) { settled = true; clearTimeout(slow); loadNote = ''; if (d) { db = d; startDb(); } else { startLocal(); loadNote = 'De opslag van Claude is hier niet beschikbaar. Je werkt nu in een lokale kopie in deze browser.'; render(); } }, function () { settled = true; clearTimeout(slow); startLocal(); });
  } else startLocal();
  // Nieuwe dag: herteken zodat "vandaag" klopt als de pagina open blijft staan.
  var lastDay = today(); setInterval(function () { if (today() !== lastDay) { lastDay = today(); softRender(); } }, 60000);
})();
