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
  var filter = 'alle', pendingRender = false, focusAfter = null;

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
    mode = 'db'; begin(COLS.length, main);
    var timer = setTimeout(function () { loadNote = 'De gegevens zijn nog niet bereikbaar. Wat je ziet kan onvolledig of verouderd zijn.'; render(); }, 10000);
    COLS.forEach(function (col) {
      db.collection(col).onSnapshot(function (snap) {
        var m = {};
        snap.docs.forEach(function (d) { var v = clone(d.data() || {}); v.id = d.id; m[d.id] = v; });
        Object.keys(dirty).forEach(function (p) { var a = p.split('/'); if (a[0] === col && S[col][a[1]]) m[a[1]] = S[col][a[1]]; });
        S[col] = m;
        if (!snap.metadata || !snap.metadata.fromCache) { if (!loaded[col]) stap(); loaded[col] = 1; }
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
    if (!gang) begin(2, main); gang.tot = 2; mode = 'laden'; render();
    // Buiten Claude: probeer een eigen data.json, anders de voorbeelddata uit de repo.
    var tryFile = function (f, next) {
      fetch(f).then(function (r) { if (!r.ok) throw 0; return r.json(); }).then(function (j) { mode = 'lokaal'; load(j); if (f !== 'data.json') loadNote = 'Dit is voorbeelddata. Laad je eigen gegevens via Gegevens.'; render(); }).catch(function () { if (next) next(); else { mode = 'lokaal'; render(); } });
    };
    tryFile('data.json', function () { tryFile('seed.example.json'); });
  }
  function load(j) { COLS.forEach(function (c) { S[c] = (j && j[c]) || {}; Object.keys(S[c]).forEach(function (k) { S[c][k].id = k; }); }); }

  /* ---------- weergave ---------- */
  function isEditing() { var a = document.activeElement; return !!(a && main.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox'); }
  function softRender() { if (isEditing()) { pendingRender = true; return; } render(); }
  document.addEventListener('focusout', function () { setTimeout(function () { if (pendingRender && !isEditing()) { pendingRender = false; render(); } }, 60); });

  // Subtabs per pagina. De eerste staat op de hash zonder toevoeging, de andere op '#pagina/naam'.
  var SUBS = {
    vandaag: [['', 'Overzicht'], ['taken', "To do's"], ['mails', 'Mails']],
    klant: [['', 'Stand'], ['recent', 'Recent'], ['plan', 'Plan'], ['relatie', 'Relatie'], ['taken', "To do's"]],
    persoon: [['', 'Gesprek'], ['klanten', 'Klanten'], ['recent', 'Recent'], ['groei', 'Groei']],
    sales: [['', 'Lopend'], ['koelkast', 'Koelkast'], ['gesloten', 'Afgesloten']]
  };
  var TABS = ['vandaag', 'klanten', 'circle', 'sales', 'beheer'];
  function route() {
    var full = (location.hash || '#vandaag').slice(1), cut = full.indexOf('/'), h = cut < 0 ? full : full.slice(0, cut), s = cut < 0 ? '' : full.slice(cut + 1), r;
    if (h.indexOf('klant-') === 0) r = { v: 'klant', id: h.slice(6), tab: 'klanten' };
    else if (h.indexOf('persoon-') === 0) r = { v: 'persoon', id: h.slice(8), tab: 'circle' };
    else if (h.indexOf('deal-') === 0) r = { v: 'deal', id: h.slice(5), tab: 'sales' };
    else if (h.indexOf('domein-') === 0) r = { v: 'domein', id: h.slice(7), tab: 'beheer' };
    else { if (TABS.indexOf(h) < 0 && h !== 'data') h = 'vandaag'; r = { v: h, tab: h }; }
    r.base = h; r.s = (SUBS[r.v] || []).some(function (x) { return x[0] === s; }) ? s : '';
    return r;
  }
  var BACK = { klant: ['klanten', 'Klanten'], persoon: ['circle', 'Circle'], deal: ['sales', 'Sales'], domein: ['beheer', 'Beheer'], data: ['vandaag', 'Vandaag'] };
  var POS = {}, LAAD = main.innerHTML; // het laadscherm staat in index.html
  // Hetzelfde metertje in het klein, voor in een knop of naast de datum.
  var METER = '<span class="meter" title="Bezig">' + main.querySelector('.laad svg').outerHTML + '<span>';
  // Het metertje toont echte voortgang: elk antwoord van GitHub en elke andere stap telt mee (stap()).
  // --p gaat van 0 tot 1, --d is hoelang de naald over een sprong doet. gang.na: stappen die na het lezen nog komen.
  var gang = null, LN = 'cockpit-aantal';
  function zetP(el, p, d) { el.style.setProperty('--d', d || '.2s'); el.style.setProperty('--p', p); }
  function begin(tot, el, van, na) { gang = { n: 0, tot: tot, el: el, van: van || 0, p: van || 0, na: na || 0 }; if (!van) zetP(el, 0, '0s'); }
  function toon() { var g = gang; g.p = Math.max(g.p, g.van + (1 - g.van) * Math.min(1, g.n / g.tot)); zetP(g.el, g.p); }
  function stap() { if (gang) { gang.n++; toon(); } }
  // Naald tot het einde, en pas dan verder.
  function vol() { if (gang) zetP(gang.el, 1); gang = null; return new Promise(function (ok) { setTimeout(ok, 220); }); }
  // Hoeveel bestanden er vorige keer waren: een goede schatting tot we het echte aantal kennen.
  function schat() { try { return +localStorage.getItem(LN) || 150; } catch (e) { return 150; } }
  function meter(tekst) { return METER.replace('Bezig', tekst) + tekst + '</span></span>'; }
  function render() {
    var laadt = false, r = route(), y = window.scrollY, html, title, locked = mode === 'lock' || mode === 'setup';
    if (r.v === 'vandaag') { title = 'Vandaag'; html = vVandaag(r.s); }
    else if (r.v === 'klanten') { title = 'Klanten'; html = vKlanten(); }
    else if (r.v === 'klant') { title = (S.clients[r.id] || {}).name || 'Klant'; html = vKlant(r.id, r.s); }
    else if (r.v === 'circle') { title = 'Circle'; html = vCircle(); }
    else if (r.v === 'persoon') { title = (S.people[r.id] || {}).name || 'Teamlid'; html = vPersoon(r.id, r.s); }
    else if (r.v === 'sales') { title = 'Sales'; html = vSales(r.s); }
    else if (r.v === 'deal') { title = (S.deals[r.id] || {}).name || 'Traject'; html = vDeal(r.id); }
    else if (r.v === 'beheer') { title = 'Beheer'; html = vBeheer(); }
    else if (r.v === 'domein') { title = (S.areas[r.id] || {}).name || 'Domein'; html = vArea(r.id); }
    else { title = 'Gegevens'; html = vData(); }
    if (locked) { title = 'Cockpit'; html = mode === 'lock' ? vLock() : vSetup(); }
    document.getElementById('pagetitle').textContent = title;
    document.title = title === 'Cockpit' ? title : title + ' · Cockpit';
    document.body.classList.toggle('locked', locked);
    document.body.classList.toggle('hoofd', !BACK[r.v] || locked);
    eyebrow();
    var bk = BACK[r.v], be = document.getElementById('terug'); be.hidden = !bk || locked; if (bk) { be.href = '#' + bk[0]; be.lastElementChild.textContent = bk[1]; }
    var nav = document.querySelector('.tabbar'), ti = TABS.indexOf(r.tab); nav.style.setProperty('--i', Math.max(ti, 0)); nav.classList.toggle('geen', ti < 0);
    Array.prototype.forEach.call(nav.querySelectorAll('a'), function (a) { if (a.dataset.tab === r.tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    subtabs(r, locked);
    var note = loadNote ? '<div class="note">' + esc(loadNote) + '</div>' : '';
    var any = COLS.some(function (c) { return Object.keys(S[c]).length; });
    if (mode === 'laden' || mode === 'wacht' || (mode === 'db' && !any && !COLS.every(function (c) { return loaded[c]; }))) { html = LAAD; laadt = true; }
    // Van het laadscherm of het slot naar de cockpit: de inhoud komt zacht binnen.
    var bl = document.body.classList, dicht = bl.contains('laden') || render.slot; bl.toggle('laden', !!laadt);
    if (dicht && !laadt && !(render.slot && locked)) { bl.remove('binnen'); void main.offsetWidth; bl.add('binnen'); }
    render.slot = locked;
    main.innerHTML = note + html;
    Array.prototype.forEach.call(main.querySelectorAll('textarea.f'), grow);
    // Terug naar een lijst: waar je gebleven was. Een andere pagina of subtab: bovenaan beginnen.
    var now = location.hash;
    if (render.last === now) window.scrollTo(0, y);
    else { if (render.last != null) POS[render.last] = y; window.scrollTo(0, render.fiche && !r.id ? POS[now] || 0 : 0); }
    render.last = now; render.fiche = !!r.id;
    if (focusAfter) { var e = main.querySelector(focusAfter); if (e) e.focus(); focusAfter = null; }
  }
  // Enkel hertekenen als er iets verandert, anders springt het metertje.
  function eyebrow() { var e = document.getElementById('eyebrow'), x = '<b>' + esc(longDate(today()).replace(/ \d{4}$/, '')) + '</b>' + (mode === 'vault' && vstatus ? (vstatus === 'bewaren' ? meter('Bewaren') : '<span>' + esc(vstatus) + '</span>') : ''); if (eyebrow.x !== x) { eyebrow.x = x; e.innerHTML = x; } }
  function subtabs(r, locked) {
    var s = document.getElementById('sub'), L = locked ? null : SUBS[r.v]; s.hidden = !L; if (!L) { s.dataset.g = ''; return; }
    var same = s.dataset.g === r.base; s.dataset.g = r.base;
    var html = L.map(function (x) { return '<a href="#' + esc(r.base + (x[0] ? '/' + x[0] : '')) + '"' + (x[0] === r.s ? ' aria-current="page"' : '') + '>' + x[1] + '</a>'; }).join('');
    Array.prototype.forEach.call(s.querySelectorAll('a'), function (a) { a.remove(); }); s.insertAdjacentHTML('beforeend', html);
    slide(!same);
  }
  // Schuivend vlakje achter de gekozen subtab.
  function slide(now) {
    var s = document.getElementById('sub'), v = s.querySelector('.ind'), b = s.querySelector('[aria-current]'); if (!b || !b.offsetWidth) return;
    if (now) v.style.transition = 'none';
    v.style.width = b.offsetWidth + 'px'; v.style.transform = 'translateX(' + b.offsetLeft + 'px)'; v.style.opacity = 1;
    if (now) { void v.offsetWidth; v.style.transition = ''; }
  }
  window.addEventListener('resize', function () { slide(true); Array.prototype.forEach.call(main.querySelectorAll('textarea.f'), grow); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { slide(true); Array.prototype.forEach.call(main.querySelectorAll('textarea.f'), grow); });
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  function grow(t) { if (!t.offsetWidth) return; t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; }

  function pill(st) { var s = STATUS[st] || STATUS.groen; return '<span class="pill ' + s.c + '">' + s.w + '</span>'; }
  function field(col, id, path, val, ph, cls) { return '<textarea class="f ' + (cls || '') + '" rows="1" data-bind="' + esc(col + '|' + id + '|' + path) + '" placeholder="' + esc(ph || '') + '" aria-label="' + esc(ph || path) + '">' + esc(val) + '</textarea>'; }
  // Datum als korte tekst; het echte datumveld ligt er onzichtbaar bovenop.
  function dateText(v) { return v ? shortDate(v) + (Math.abs(daysBetween(today(), v)) > 300 ? '/' + String(v).slice(2, 4) : '') : 'Datum'; }
  function dateField(attr, val, label, cls) { return '<span class="dt ' + (cls || '') + (val ? '' : ' leeg') + '"><span>' + esc(dateText(val)) + '</span><input type="date" ' + attr + ' value="' + esc(val || '') + '" aria-label="' + esc(label) + '"></span>'; }
  function bindDate(col, id, path, val, label, cls) { return dateField('data-bind="' + esc(col + '|' + id + '|' + path) + '"', val, label, cls); }
  function openTodos(fn) { return list('todos').filter(function (t) { return !t.done && fn(t); }); }
  // Laatst afgevinkt eerst.
  function doneTodos(fn) { return list('todos').filter(function (t) { return t.done && fn(t); }).sort(function (a, b) { return (b.doneAt || '') < (a.doneAt || '') ? -1 : (b.doneAt || '') > (a.doneAt || '') ? 1 : sortTodos(b, a); }); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function cols(a, b) { return '<div class="cols"><div class="col">' + a + '</div><div class="col">' + b + '</div></div>'; }
  // Blok: titel boven een witte kaart. Rijen lopen tot aan de rand (flat).
  function block(title, sub, body, flat) { return '<section class="blk"><h2>' + title + (sub ? '<span>' + sub + '</span>' : '') + '</h2><div class="' + (flat ? 'group' : 'card') + '">' + body + '</div></section>'; }
  // Afgevinkte zaken: ingeklapt achter een knop. Wat je openzet, blijft open zolang de pagina geladen is.
  var uit = {};
  function klaar(key, n, body, word) { return n ? '<details class="brd klr" data-uit="' + esc(key) + '"' + (uit[key] ? ' open' : '') + '><summary>' + n + ' ' + (word || 'afgevinkt') + '</summary>' + body + '</details>' : ''; }
  // Rij die ergens naartoe gaat: naam en tekst links, datum of status rechts.
  function lineLink(href, name, right, text) { return '<a class="ln" href="' + esc(href) + '"><span class="ln-t"><b>' + esc(name) + '</b>' + (text ? '<span>' + esc(text) + '</span>' : '') + '</span>' + right + '</a>'; }
  function when(date) { var td = today(); return '<span class="when' + (date < td ? ' late' : date === td ? ' nu' : '') + '">' + esc(date === td ? 'vandaag' : shortDate(date)) + '</span>'; }
  function initials(n) { return String(n || '?').split(' ').filter(Boolean).map(function (x) { return x[0]; }).filter(function (x, i, a) { return i === 0 || i === a.length - 1; }).join('').toUpperCase(); }

  /* ---- to do's ---- */
  function todoRow(t, rank) {
    var c = S.clients[t.client], p = S.people[t.person], td = today(), dl = S.deals[t.deal], ar = S.areas[t.area];
    var late = !t.done && t.date && t.date < td, tags = '';
    if (c) tags += '<a class="tag" href="#klant-' + esc(c.id) + '">' + esc(c.name) + '</a>';
    if (p) tags += '<a class="tag" href="#persoon-' + esc(p.id) + '">' + esc(p.name) + '</a>';
    if (dl) tags += '<a class="tag" href="#deal-' + esc(dl.id) + '">' + esc(dl.name) + '</a>';
    if (ar) tags += '<a class="tag" href="#domein-' + esc(ar.id) + '">' + esc(ar.name) + '</a>';
    return '<div class="todo' + (t.done ? ' done' : '') + '"><input type="checkbox" class="ck" data-check="todos|' + esc(t.id) + '|done"' + (t.done ? ' checked' : '') + ' aria-label="Afgewerkt">' +
      '<div class="todo-b"><div class="t-title">' + (rank ? '<span class="rank">' + rank + '</span>' : '') + field('todos', t.id, 'title', t.title, 'Wat moet er gebeuren?') + '</div>' +
      '<div class="meta">' + bindDate('todos', t.id, 'date', t.date, 'Datum', late ? 'late' : '') + (late ? '<span class="late">' + plural(daysBetween(t.date, td), 'dag', 'dagen') + ' over tijd</span>' : '') + tags + '</div></div>' +
      '<div class="tools"><button class="ib ster" data-act="top" data-id="' + esc(t.id) + '" title="Top 3" aria-label="Top 3" aria-pressed="' + (t.top ? 'true' : 'false') + '"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 4 2.5 5.1 5.6.8-4 3.9.9 5.6-5-2.7-5 2.7.9-5.6-4-3.9 5.6-.8z"/></svg></button>' +
      '<button class="ib del" data-act="deltodo" data-id="' + esc(t.id) + '" title="Verwijderen" aria-label="Verwijderen">×</button></div></div>';
  }
  function todoRows(l) { return l.map(function (t) { return todoRow(t); }).join(''); }
  function sortTodos(a, b) { return (a.date || '9') < (b.date || '9') ? -1 : (a.date || '9') > (b.date || '9') ? 1 : (a.order || 0) - (b.order || 0) || String(a.id).localeCompare(String(b.id)); }
  function opts(col, sel, empty) { return '<option value="">' + empty + '</option>' + list(col).sort(byName).map(function (o) { return '<option value="' + esc(o.id) + '"' + (o.id === sel ? ' selected' : '') + '>' + esc(o.name) + '</option>'; }).join(''); }
  function quickAdd(client, person, extra, pre) {
    pre = pre || {};
    return '<form class="quick" data-form="todo"><input type="text" name="title" placeholder="Nieuwe to do" aria-label="Nieuwe to do" autocomplete="off"><button class="plus" type="submit" aria-label="Toevoegen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>' +
      '<div class="opts">' +
      dateField('name="date"', today(), 'Datum') +
      '<label class="tgl"><input type="checkbox" name="top"><span>Top 3</span></label>' +
      (extra ? '<input type="hidden" name="client" value=""><input type="hidden" name="person" value="">' : '') + (extra ? '' : client ? '<input type="hidden" name="client" value="' + esc(client) + '">' : '<select class="kies" name="client" aria-label="Klant">' + opts('clients', pre.client, 'Koppel aan klant') + '</select>') +
      (extra ? '' : person ? '<input type="hidden" name="person" value="' + esc(person) + '">' : '<select class="kies" name="person" aria-label="Teamlid">' + opts('people', pre.person, 'Koppel aan teamlid') + '</select>') +
      (extra ? '<input type="hidden" name="' + extra[0] + '" value="' + esc(extra[1]) + '">' : '') + '</div></form>';
  }
  function todoBlock(fn, client, person, extra) { var items = openTodos(fn), dn = doneTodos(fn); return block("Open to do's", items.length + ' open', (items.length ? todoRows(items.sort(sortTodos)) : '<p class="empty">Geen open to do\'s.</p>') + quickAdd(client, person, extra) + klaar('todo', dn.length, todoRows(dn)), 1); }

  /* ---- vandaag ---- */
  // "Klant: ..." wordt een vet begin, zodat je de lijst kan scannen.
  function briefRow(t) { var m = /^([^:]{2,34}): (.+)$/.exec(t) || /^(\d{1,2}:\d{2}[^:]{0,24}): (.+)$/.exec(t); return '<li>' + (m ? '<b>' + esc(m[1]) + '</b>' + esc(m[2].charAt(0).toUpperCase() + m[2].slice(1)) : esc(t)) + '</li>'; }
  // Kolommetjes: open to do's over tijd, vandaag en de zes dagen erna.
  function weekBars(open) {
    var td = today(), b = [{ l: 'te laat', c: 'late', n: open.filter(function (t) { return t.date && t.date < td; }).length, tip: 'Over tijd' }];
    for (var i = 0; i < 7; i++) { var d = parse(td); d.setDate(d.getDate() + i); var k = iso(d); b.push({ l: i ? DAGEN[d.getDay()].slice(0, 2) : 'nu', c: i ? '' : 'nu', n: open.filter(function (t) { return t.date === k || (!i && !t.date); }).length, tip: i ? longDate(k) : 'Vandaag' }); }
    var mx = Math.max.apply(null, b.map(function (x) { return x.n; }).concat(1));
    return '<div class="kol" role="img" aria-label="Open to do\'s: ' + b.map(function (x) { return x.tip + ' ' + x.n; }).join(', ') + '">' + b.map(function (x) { return '<div class="' + x.c + '" title="' + esc(x.tip + ': ' + plural(x.n, 'to do', "to do's")) + '"><b>' + (x.n || '') + '</b><i style="height:' + (x.n ? Math.max(4, Math.round(x.n / mx * 84)) : 0) + 'px"></i><span>' + x.l + '</span></div>'; }).join('') + '</div>';
  }
  function stat(href, label, val, sub, cls) { return '<a class="stat" href="' + href + '"><span>' + label + '</span><b>' + esc(val) + '</b><small class="' + (cls || '') + '">' + esc(sub) + '</small></a>'; }
  function deadlines(max) {
    var td = today(), l = [];
    list('areas').forEach(function (a) { (a.deadlines || []).forEach(function (x) { if (!x.done && x.date && x.t && (max == null || daysBetween(td, x.date) <= max)) l.push({ a: a, x: x }); }); });
    return l.sort(function (p, q) { return p.x.date < q.x.date ? -1 : 1; });
  }
  function vVandaag(sub) {
    var td = today(), all = list('todos').sort(sortTodos), open = all.filter(function (t) { return !t.done; });
    var due = open.filter(function (t) { return !t.date || t.date <= td; }), top = due.filter(function (t) { return t.top; });
    var done = all.filter(function (t) { return t.done && t.doneAt === td; });
    var day = S.days[td] || {}, mails = day.mails || [], mo = mails.filter(function (m) { return !m.done; }).length;
    if (sub === 'taken') return vTaken(open, due);
    if (sub === 'mails') return vMails(day, mails, mo);

    var late = due.filter(function (t) { return t.date && t.date < td; }).length;
    var ev = day.events || [], now = new Date(), hm = pad(now.getHours()) + ':' + pad(now.getMinutes());
    var past = ev.filter(function (e) { return e.time && e.time < hm; }), coming = ev.filter(function (e) { return !e.time || e.time >= hm; }), nx = coming.filter(function (e) { return e.time; })[0];
    var hot = list('clients').filter(function (c) { return c.status === 'rood' || c.status === 'oranje'; }).sort(function (a, b) { return (a.status === 'rood' ? 0 : 1) - (b.status === 'rood' ? 0 : 1) || byName(a, b); });
    var red = hot.filter(function (c) { return c.status === 'rood'; }).length, dl = deadlines(14), dlate = dl.filter(function (p) { return p.x.date < td; }).length;

    var a = '<a class="card hero" href="#vandaag/taken"><p class="lbl">Nog te doen vandaag</p><div class="total">' + due.length + ' <span>' + (due.length === 1 ? 'to do' : "to do's") + '</span></div>' +
      '<p class="asof">' + (late ? late + ' over tijd, ' : '') + done.length + ' klaar vandaag</p><h3>Open per dag</h3>' + weekBars(open) + '</a>';
    a += '<div class="stats">' +
      stat('#vandaag/mails', 'Mails', mo, mails.length ? 'te behandelen' + (day.mailAt ? ', stand ' + day.mailAt : '') : 'nog niet ingelezen') +
      stat('#vandaag', 'Volgende afspraak', nx ? nx.time : '–', nx ? nx.title : 'niets meer vandaag', 'clamp') +
      stat('#klanten', 'Klanten in het oog', hot.length, red ? red + ' kritiek, ' + (hot.length - red) + ' aandacht' : hot.length ? 'geen kritiek' : 'alles op koers', red ? 'down' : '') +
      stat('#beheer', 'Deadlines beheer', dl.length, dlate ? dlate + ' te laat' : 'binnen 14 dagen', dlate ? 'down' : '') + '</div>';
    var brief = (day.brief || []).filter(function (b) { return b.t; });
    if (brief.length) a += block('Vandaag in het kort', day.mailAt ? 'stand ' + esc(day.mailAt) : '', '<ul class="brief">' + brief.map(function (b) { return briefRow(b.t); }).join('') + '</ul>', 1);
    a += block('Top 3', top.length > 3 ? '<em class="late">' + top.length + ' gekozen, kies er 3</em>' : 'moet vandaag af',
      (top.length ? top.map(function (t, i) { return todoRow(t, i + 1); }).join('') : '<p class="empty">Nog geen top 3. Zet een ster bij de taken die vandaag het verschil maken.</p>') + '<a class="lnk" href="#vandaag/taken">Alle to do\'s</a>', 1);

    var evRow = function (e) { return '<div class="ev' + (e === nx ? ' nu' : '') + '"><time>' + esc(e.time || 'hele dag') + '</time><span>' + esc(e.title) + '</span></div>'; };
    var b = block('Agenda', day.updated ? 'stand ' + esc(shortDate(day.updated)) : '', ev.length ? (past.length ? '<details class="brd"><summary>' + plural(past.length, 'afspraak', 'afspraken') + ' eerder vandaag</summary>' + past.map(evRow).join('') + '</details>' : '') + (coming.length ? coming.map(evRow).join('') : '<p class="empty">Niets meer vandaag.</p>') : '<p class="empty">Geen agenda voor vandaag bewaard.</p>', 1);
    var talks = list('people').filter(function (p) { return ev.some(function (e) { return matchPerson(p, e.title); }); });
    if (talks.length) b += block('Gesprekken vandaag', '', talks.map(function (p) { var n = (p.agenda || []).filter(function (x) { return !x.done && x.t; }).length; return '<a class="ln av" href="#persoon-' + esc(p.id) + '"><span class="ava">' + esc(initials(p.name)) + '</span><span class="ln-t"><b>' + esc(p.name) + '</b><span>' + plural(n, 'agendapunt', 'agendapunten') + '</span></span><i class="pijl"></i></a>'; }).join(''), 1);
    b += block('Radar klanten', '', hot.length ? hot.map(function (c) { return lineLink('#klant-' + c.id, c.name, pill(c.status), c.statusNote); }).join('') : '<p class="empty">Alle klanten op koers.</p>', 1);
    var soon = list('deals').filter(function (d) { return !CLOSED[d.stage] && d.stage !== 'Koelkast' && d.nextDate && daysBetween(td, d.nextDate) <= 7; }).sort(function (x, y) { return x.nextDate < y.nextDate ? -1 : 1; });
    if (soon.length) b += block('Sales deze week', '', soon.map(function (d) { return lineLink('#deal-' + d.id, d.name, when(d.nextDate), d.next); }).join(''), 1);
    if (dl.length) b += block('Deadlines beheer', 'komende 14 dagen', dl.map(function (p) { return lineLink('#domein-' + p.a.id, p.x.t, when(p.x.date), p.a.name); }).join(''), 1);
    var stale = list('clients').filter(function (c) { return c.updated && daysBetween(c.updated, td) > 14; }).sort(byName);
    if (stale.length) b += block('Lang niet bijgewerkt', 'ouder dan 14 dagen', '<div class="tags">' + stale.map(function (c) { return '<a class="tag" href="#klant-' + esc(c.id) + '">' + esc(c.name) + '</a>'; }).join('') + '</div>');
    return cols(a, b);
  }
  // Filter op klant en teamlid. Een to do van een salestraject telt mee bij de klant van dat traject.
  var tf = { client: '', person: '' };
  function tfMatch(t) { var d = S.deals[t.deal]; return (!tf.client || t.client === tf.client || !!d && d.client === tf.client) && (!tf.person || t.person === tf.person); }
  function vTaken(open, due) {
    if (!S.clients[tf.client]) tf.client = ''; if (!S.people[tf.person]) tf.person = '';
    var on = tf.client || tf.person;
    open = open.filter(tfMatch); due = due.filter(tfMatch); var done = doneTodos(tfMatch);
    var bar = '<div class="tfil"><select class="kies' + (tf.client ? ' aan' : '') + '" data-tf="client" aria-label="Filter op klant">' + opts('clients', tf.client, 'Alle klanten') + '</select><select class="kies' + (tf.person ? ' aan' : '') + '" data-tf="person" aria-label="Filter op teamlid">' + opts('people', tf.person, 'Alle teamleden') + '</select>' +
      (on ? '<span class="small">' + open.length + ' open</span><button class="lnk" data-act="tfwis">Filter wissen</button>' : '') + '</div>';
    var td = today(), late = due.filter(function (t) { return t.date && t.date < td; }), now = due.filter(function (t) { return !t.date || t.date >= td; }), later = open.filter(function (t) { return t.date && t.date > td; });
    var a = '<section class="blk"><div class="group">' + quickAdd('', '', null, tf) + '</div></section>' + block('Vandaag', now.length + ' open', now.length ? todoRows(now) : '<p class="empty">Niets voor vandaag.</p>', 1);
    if (late.length) a += block('Over tijd', late.length + ' open', todoRows(late), 1);
    if (done.length) a += '<section class="blk los"><div class="group">' + klaar('todo', done.length, todoRows(done)) + '</div></section>';
    var b = '', cur = '', buf = [];
    var flush = function () { if (buf.length) b += block(esc(longDate(cur).replace(/ \d{4}$/, '')), String(buf.length), todoRows(buf), 1); buf = []; };
    later.forEach(function (t) { if (t.date !== cur) { flush(); cur = t.date; } buf.push(t); }); flush();
    return bar + cols(a, b || block('Later', '', '<p class="empty">Nog niets gepland.</p>'));
  }
  function vMails(day, mails, mo) {
    var td = today();
    if (!mails.length) return block('Mails', '', '<p class="empty">Geen mails om te behandelen.</p>');
    var row = function (m) { var i = mails.indexOf(m); return '<div class="todo mail' + (m.done ? ' done' : '') + '"><input type="checkbox" class="ck" data-check="' + esc('days|' + td + '|mails.' + i + '.done') + '"' + (m.done ? ' checked' : '') + ' aria-label="Behandeld">' +
      '<div class="todo-b"><div class="t-title"><b>' + esc(m.who || '') + '</b><span>' + esc(m.t || '') + '</span></div>' + (m.act ? '<p class="act">' + esc(m.act) + '</p>' : '') +
      '<div class="meta">' + (safeUrl(m.url) ? '<a class="tag" href="' + esc(m.url) + '" target="_blank" rel="noopener">Open mail</a>' : '') + (m.done ? '' : '<button class="tag" data-act="mail2todo" data-i="' + i + '">Maak to do</button>') + '</div></div></div>'; };
    var o = mails.filter(function (m) { return !m.done; }), d = mails.filter(function (m) { return m.done; }), half = Math.ceil(o.length / 2);
    var h = '<h2>' + plural(mo, 'mail', 'mails') + ' te behandelen<span>' + (day.mailAt ? 'stand ' + esc(day.mailAt) : '') + '</span></h2>';
    h += o.length ? '<div class="cols dicht"><div class="col"><div class="group">' + o.slice(0, half).map(row).join('') + '</div></div>' + (o.length > half ? '<div class="col"><div class="group">' + o.slice(half).map(row).join('') + '</div></div>' : '') + '</div>' : '<div class="card"><p class="empty">Alles behandeld.</p></div>';
    if (d.length) h += '<section class="blk los"><div class="group">' + klaar('mails', d.length, d.map(row).join(''), 'behandeld') + '</div></section>';
    return h + (day.mailScope ? '<p class="small">' + esc(day.mailScope) + '</p>' : '');
  }
  function matchPerson(p, title) {
    var keys = [String(p.name || '').split(' ')[0]].concat(String(p.match || '').split(',')).map(function (k) { return k.trim(); }).filter(Boolean);
    var t = ' ' + String(title).toLowerCase().replace(/[^a-z0-9àâäéèêëïîôöùûüç&]+/g, ' ') + ' ';
    return keys.some(function (k) { return t.indexOf(' ' + k.toLowerCase() + ' ') >= 0; });
  }

  /* ---- klanten ---- */
  function teamNames(c) { var n = (c.team || []).map(function (id) { return S.people[id] && S.people[id].name.split(' ')[0]; }).filter(Boolean); if (c.teamExtra && n.indexOf(c.teamExtra) < 0) n.push(c.teamExtra); return n.join(', '); }
  function vKlanten() {
    var rank = { rood: 0, oranje: 1, groen: 2 }, st = function (c) { return rank[c.status] == null ? 'groen' : c.status; };
    var cs = list('clients').sort(function (a, b) { return rank[st(a)] - rank[st(b)] || byName(a, b); });
    if (!cs.length) return '<div class="card"><p class="empty">Nog geen klanten. Voeg er een toe of laad je gegevens via Gegevens.</p><button class="lnk" data-act="newclient">Nieuwe klant</button></div>';
    var n = function (k) { return cs.filter(function (c) { return st(c) === k; }).length; };
    var h = '<div class="card hero"><p class="lbl">Klanten op koers</p><div class="total">' + n('groen') + ' <span>van ' + cs.length + '</span></div><div class="bar">' +
      ['rood', 'oranje', 'groen'].map(function (k) { return n(k) ? '<span class="' + STATUS[k].c + '" style="flex:' + n(k) + '" title="' + STATUS[k].w + ': ' + n(k) + '"></span>' : ''; }).join('') + '</div>' +
      '<div class="lg">' + ['rood', 'oranje', 'groen'].map(function (k) { return '<span class="' + STATUS[k].c + '"><i></i>' + STATUS[k].w + ' <b>' + n(k) + '</b></span>'; }).join('') + '</div></div>';
    h += '<div class="ctl"><div class="seg">' + ['alle', 'rood', 'oranje', 'groen'].map(function (k) { return '<button data-act="filter" data-k="' + k + '" aria-pressed="' + (filter === k) + '">' + (k === 'alle' ? 'Alle' : STATUS[k].w) + '</button>'; }).join('') + '</div><button class="lnk" data-act="newclient">Nieuwe klant</button></div>';
    var shown = cs.filter(function (c) { return filter === 'alle' || st(c) === filter; });
    if (!shown.length) return h + '<div class="card"><p class="empty">Geen klanten met deze status.</p></div>';
    return h + '<div class="cards">' + shown.map(function (c) {
      var bl = (c.blockers || []).filter(function (b) { return b.t; }).length, next = (c.roadmap || []).filter(function (r) { return !r.done && r.t; })[0], nt = openTodos(function (t) { return t.client === c.id; }).length;
      return '<a class="card kaart" href="#klant-' + esc(c.id) + '"><div class="k-top"><h3>' + esc(c.name) + '</h3>' + pill(c.status) + '</div>' +
        (c.statusNote ? '<p>' + esc(c.statusNote) + '</p>' : '') + wervenList(c, 3) +
        (next ? '<p class="small"><b>Volgende</b> ' + esc((next.when ? next.when + ': ' : '') + next.t) + '</p>' : '') +
        feet([[bl, bl === 1 ? 'blocker' : 'blockers'], [nt, nt === 1 ? 'to do' : "to do's"]], teamNames(c)) + '</a>';
    }).join('') + '</div>';
  }
  // Voetregel van een kaart: getallen links, namen rechts.
  function feet(nums, right) { return '<div class="k-foot">' + nums.map(function (x) { return '<span><b>' + x[0] + '</b> ' + x[1] + '</span>'; }).join('') + (right ? '<span class="wie">' + esc(right) + '</span>' : '') + '</div>'; }

  // Bewerkbare lijst. cfg.max: toon eerst zoveel rijen, de rest achter een knop. cfg.log: tijdlijn met de bron onder de tekst.
  var opened = {};
  function rows(col, id, key, items, cfg) {
    items = items || [];
    var ok = col + '|' + id + '|' + key, n = cfg.max && !opened[ok] ? cfg.max : items.length;
    var dn = '', nd = 0, h = '';
    items.slice(0, n).forEach(function (it, i) {
      var b = key + '.' + i + '.';
      var x = '<div class="row' + (cfg.log ? ' log' : '') + (cfg.check ? ' haschk' : '') + (cfg.check && it.done ? ' isdone' : '') + '">' +
        (cfg.check ? '<input type="checkbox" class="ck" data-check="' + esc(col + '|' + id + '|' + b + 'done') + '"' + (it.done ? ' checked' : '') + ' aria-label="Klaar">' : '') +
        '<div class="c-main">' +
        (cfg.pre ? '<div class="c-pre">' + (cfg.pre.date ? bindDate(col, id, b + cfg.pre.k, it[cfg.pre.k], cfg.pre.ph, key === 'deadlines' && !it.done && it.date && it.date < today() ? 'late' : '') : field(col, id, b + cfg.pre.k, it[cfg.pre.k], cfg.pre.ph)) + '</div>' : '') +
        field(col, id, b + 't', it.t, cfg.ph) +
        (cfg.extra ? '<div class="c-extra' + (it[cfg.extra.k] ? '' : ' leeg') + '">' + field(col, id, b + cfg.extra.k, it[cfg.extra.k], cfg.extra.ph) + '</div>' : '') + '</div>' +
        '<button class="ib del" data-act="delrow" data-col="' + col + '" data-id="' + esc(id) + '" data-key="' + key + '" data-i="' + i + '" aria-label="Verwijderen" title="Verwijderen">×</button></div>';
      if (cfg.check && it.done) { dn += x; nd++; } else h += x;
    });
    return h + '<div class="acts"><button class="lnk" data-act="addrow" data-col="' + col + '" data-id="' + esc(id) + '" data-key="' + key + '">' + esc(cfg.add || 'Toevoegen') + ' toevoegen</button>' +
      (items.length > n ? '<button class="lnk" data-act="more" data-k="' + esc(ok) + '">Alle ' + items.length + ' tonen</button>' : '') + '</div>' + klaar(key, nd, dn);
  }
  function rowBlock(title, sub, col, id, key, o, cfg) { return block(title, sub, rows(col, id, key, o[key], cfg), 1); }
  // Wat er recent gebeurde (meetings, mails, Slack, Trello), dagelijks aangevuld door Claude. Nieuwste bovenaan.
  function recentBlock(col, id, o, max) { return rowBlock('Recent', 'nieuwste bovenaan', col, id, 'recent', o, { log: 1, max: max, pre: { k: 'date', ph: 'Datum', date: 1 }, ph: 'Wat gebeurde er', extra: { k: 'n', ph: 'Bron' }, add: 'Gebeurtenis' }); }
  function notesBlock(col, id, o, title, ph) { return block(title || 'Notities', '', field(col, id, 'notes', o.notes, ph || 'Vrije notities', 'multi')); }
  function linksBlock(col, id, o) {
    var links = (o.links || []).filter(function (l) { return safeUrl(l.url); });
    return block('Links', '', (links.length ? '<div class="tags pad">' + links.map(function (l) { return '<a class="tag" href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.t || l.url) + '</a>'; }).join('') + '</div>' : '') +
      '<details class="brd"><summary>Links bewerken</summary>' + rows(col, id, 'links', o.links, { ph: 'Naam', extra: { k: 'url', ph: 'https://…' }, add: 'Link' }) + '</details>', 1);
  }
  function statusSelect(col, id, o) { return '<select class="st ' + (STATUS[o.status] || STATUS.groen).c + '" aria-label="Status" data-bind="' + col + '|' + esc(id) + '|status">' + Object.keys(STATUS).map(function (k) { return '<option value="' + k + '"' + ((o.status || 'groen') === k ? ' selected' : '') + '>' + STATUS[k].w + '</option>'; }).join('') + '</select>'; }
  function kv(label, inner) { return '<label class="kv"><span>' + label + '</span>' + inner + '</label>'; }
  function updated(o) { return '<p class="small">Bijgewerkt op ' + esc(o.updated ? longDate(o.updated) : 'nog niet') + '</p>'; }
  function delButton(col, id, label) { return '<button class="lnk danger weg" data-act="delitem" data-col="' + col + '" data-id="' + esc(id) + '">' + label + '</button>'; }

  var KINDS = { blocker: { w: 'Blocker', c: 'bad' }, versneller: { w: 'Versneller', c: 'good' }, werf: { w: 'Werf', c: 'plain' } };
  function kindOf(w) { return KINDS[w.kind] ? w.kind : 'werf'; }
  function wervenCount(c) { var n = { blocker: 0, versneller: 0, werf: 0 }; (c.werven || []).forEach(function (w) { if (w.t && !w.done) n[kindOf(w)]++; }); return n; }
  function wervenSub(c) { var n = wervenCount(c), p = []; if (n.blocker) p.push(plural(n.blocker, 'blocker', 'blockers')); if (n.versneller) p.push(plural(n.versneller, 'versneller', 'versnellers')); if (n.werf) p.push(n.werf + ' lopend'); return p.join(', '); }
  function wervenBlock(id, c) {
    var ws = c.werven || [];
    var dn = '', nd = 0, h = '';
    ws.forEach(function (w, i) {
      var b = 'werven.' + i + '.', k = kindOf(w);
      var x = '<div class="card werf k-' + k + (w.done ? ' isdone' : '') + '"><div class="werf-head">' +
        '<input type="checkbox" class="ck" data-check="' + esc('clients|' + id + '|' + b + 'done') + '"' + (w.done ? ' checked' : '') + ' aria-label="Afgerond">' +
        field('clients', id, b + 't', w.t, 'Werf, in een paar woorden', 'werf-t') +
        '<button class="ib del" data-act="delrow" data-col="clients" data-id="' + esc(id) + '" data-key="werven" data-i="' + i + '" aria-label="Verwijderen" title="Verwijderen">×</button></div>' +
        field('clients', id, b + 'n', w.n, 'Deelpunten, één per lijn', 'multi') +
        '<div class="werf-foot"><select class="st ' + KINDS[k].c + '" aria-label="Soort" data-bind="' + esc('clients|' + id + '|' + b + 'kind') + '">' + Object.keys(KINDS).map(function (x) { return '<option value="' + x + '"' + (x === k ? ' selected' : '') + '>' + KINDS[x].w + '</option>'; }).join('') + '</select>' +
        field('clients', id, b + 'owner', w.owner, 'Wie trekt dit') + '</div></div>';
      if (w.done) { dn += x; nd++; } else h += x;
    });
    return '<section class="blk"><h2>Grote werven<span>' + (wervenSub(c) || 'versnellers en blockers') + '</span></h2>' + (h || '<div class="card"><p class="empty">' + (nd ? 'Alle werven zijn afgerond.' : 'Nog geen werven. Zet hier de drie tot zes grote thema\'s die het tempo bepalen.') + '</p></div>') + '<button class="lnk los" data-act="addrow" data-col="clients" data-id="' + esc(id) + '" data-key="werven">Werf toevoegen</button>' + (nd ? '<div class="group">' + klaar('werven', nd, dn, 'afgerond') + '</div>' : '') + '</section>';
  }
  function wervenList(c, max) {
    var ws = (c.werven || []).filter(function (w) { return w.t && !w.done; });
    if (!ws.length) return '';
    return '<ul class="wlist">' + ws.slice(0, max || 99).map(function (w) { return '<li class="k-' + kindOf(w) + '" title="' + KINDS[kindOf(w)].w + '">' + esc(w.t) + '</li>'; }).join('') + (max && ws.length > max ? '<li class="more">en nog ' + (ws.length - max) + '</li>' : '') + '</ul>';
  }
  function wervenFull(c) {
    var ws = (c.werven || []).filter(function (w) { return w.t && !w.done; });
    if (!ws.length) return '<p class="empty">Nog geen werven ingevuld.</p>';
    return ws.map(function (w) { var k = kindOf(w), pts = String(w.n || '').split('\n').map(function (x) { return x.replace(/^\s*[-•]\s*/, '').trim(); }).filter(Boolean);
      return '<div class="wf"><div class="wf-h"><b>' + esc(w.t) + '</b><span class="pill ' + KINDS[k].c + '">' + KINDS[k].w + '</span></div>' + (w.owner ? '<span class="small">' + esc(w.owner) + '</span>' : '') + (pts.length ? '<ul>' + pts.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</div>'; }).join('');
  }

  function vKlant(id, sub) {
    var c = S.clients[id];
    if (!c) return '<div class="card"><p class="empty">Deze klant bestaat niet (meer).</p></div>';
    if (sub === 'recent') return '<div class="smal">' + recentBlock('clients', id, c) + '</div>';
    if (sub === 'taken') return '<div class="smal">' + todoBlock(function (t) { return t.client === id; }, id, null) + '</div>';
    if (sub === 'plan') return cols(
      rowBlock('Roadmap', 'wat komt wanneer', 'clients', id, 'roadmap', c, { check: 1, pre: { k: 'when', ph: 'Wanneer' }, ph: 'Mijlpaal', add: 'Mijlpaal' }),
      rowBlock('Doelstellingen', 'waar sturen we op', 'clients', id, 'goals', c, { ph: 'Doel of target', extra: { k: 'n', ph: 'Stand of bron' }, add: 'Doel' }) +
      rowBlock('Kansen en risico\u2019s', 'upsell, churn, relatie', 'clients', id, 'opps', c, { ph: 'Kans of risico', add: 'Kans of risico' }));
    if (sub === 'relatie') return cols(
      rowBlock('Stakeholders', 'wie is wie', 'clients', id, 'stakeholders', c, { pre: { k: 'name', ph: 'Naam' }, ph: 'Rol', extra: { k: 'n', ph: 'Hoe mee omgaan' }, add: 'Stakeholder' }) +
      block('Team', '', '<div class="tags">' + list('people').sort(byName).map(function (p) { return '<label class="tgl"><input type="checkbox" data-team="' + esc(id) + '|' + esc(p.id) + '"' + ((c.team || []).indexOf(p.id) >= 0 ? ' checked' : '') + '><span>' + esc(p.name.split(' ')[0]) + '</span></label>'; }).join('') + '</div>' + kv('Ook betrokken buiten je circle', field('clients', id, 'teamExtra', c.teamExtra, 'Namen'))),
      rowBlock('Commercieel', 'fee, scope, contract', 'clients', id, 'commercial', c, { ph: 'Afspraak', add: 'Afspraak' }) + linksBlock('clients', id, c) + notesBlock('clients', id, c) + delButton('clients', id, 'Klant verwijderen'));
    return cols(
      '<div class="card stand"><div class="k-top"><span class="lbl">Waar staan we</span>' + statusSelect('clients', id, c) + '</div>' + field('clients', id, 'statusNote', c.statusNote, 'Waarom deze status, in één zin', 'groot') +
      '<div class="kvs">' + kv('Mijn rol', field('clients', id, 'role', c.role, 'Pacer, consultant, sparring')) + kv('Type', field('clients', id, 'type', c.type, 'E-commerce, lead gen')) + kv('Ritme', field('clients', id, 'rhythm', c.rhythm, 'Welke meetings, hoe vaak')) +
      '<div class="kv"><span>Team</span><a href="#klant-' + esc(id) + '/relatie">' + esc(teamNames(c) || 'Nog niemand') + '</a></div></div>' + updated(c) + '</div>' +
      rowBlock('Blockers', 'met eigenaar', 'clients', id, 'blockers', c, { ph: 'Blocker', extra: { k: 'owner', ph: 'Wie lost het op' }, add: 'Blocker' }) +
      rowBlock('Wacht op de klant', 'beslissingen en input', 'clients', id, 'decisions', c, { check: 1, ph: 'Wat moet de klant beslissen of aanleveren', add: 'Punt' }),
      wervenBlock(id, c));
  }

  /* ---- circle ---- */
  function clientsOf(pid) { return list('clients').filter(function (c) { return (c.team || []).indexOf(pid) >= 0; }).sort(byName); }
  function vCircle() {
    var ps = list('people').sort(byName);
    if (!ps.length) return '<div class="card"><p class="empty">Nog geen teamleden.</p><button class="lnk" data-act="newperson">Nieuw teamlid</button></div>';
    return '<div class="ctl"><p class="small">Klanten, open punten en ontwikkeling per teamlid</p><button class="lnk" data-act="newperson">Nieuw teamlid</button></div><div class="cards">' + ps.map(function (p) {
      var cs = clientsOf(p.id), nt = openTodos(function (t) { return t.person === p.id; }).length, na = (p.agenda || []).filter(function (a) { return !a.done && a.t; }).length, f = (p.focus || []).filter(function (x) { return x.t && !x.done; })[0];
      return '<a class="card kaart" href="#persoon-' + esc(p.id) + '"><div class="k-top"><span class="ava">' + esc(initials(p.name)) + '</span><div class="k-nm"><h3>' + esc(p.name) + '</h3><p class="small">' + esc(p.role || '') + '</p></div></div>' +
        (p.note ? '<p class="clamp3">' + esc(p.note) + '</p>' : '') + (f ? '<p class="small"><b>Focus</b> ' + esc(f.t) + '</p>' : '') +
        (cs.length ? '<div class="tags">' + cs.map(function (c) { return '<span class="tag"><i class="' + (STATUS[c.status] || STATUS.groen).c + '" title="' + (STATUS[c.status] || STATUS.groen).w + '"></i>' + esc(c.name) + '</span>'; }).join('') + '</div>' : '') +
        feet([[na, na === 1 ? 'agendapunt' : 'agendapunten'], [nt, nt === 1 ? 'to do' : "to do's"]]) + '</a>';
    }).join('') + '</div>';
  }
  function li(items, k) { items = (items || []).filter(function (x) { return x.t; }); return items.length ? '<ul>' + items.slice(0, k || 4).map(function (x) { return '<li>' + esc((x.when ? x.when + ': ' : '') + x.t) + '</li>'; }).join('') + '</ul>' : '<p class="empty">Nog niets ingevuld.</p>'; }
  function vPersoon(id, sub) {
    var p = S.people[id];
    if (!p) return '<div class="card"><p class="empty">Dit teamlid bestaat niet (meer).</p></div>';
    if (sub === 'recent') return '<div class="smal">' + recentBlock('people', id, p) + '</div>';
    if (sub === 'groei') return cols(
      rowBlock('Focuspunten', 'zelf gekozen', 'people', id, 'focus', p, { check: 1, ph: 'Focuspunt', extra: { k: 'n', ph: 'Afspraak of volgende stap' }, add: 'Focuspunt' }) +
      rowBlock('Feedback', 'nieuwste bovenaan', 'people', id, 'feedback', p, { log: 1, max: 8, pre: { k: 'date', ph: 'Datum', date: 1 }, ph: 'Wat is er gezegd of gezien', extra: { k: 'n', ph: 'Van wie, context' }, add: 'Feedback' }),
      rowBlock('Sterktes', 'inzetten en bekrachtigen', 'people', id, 'strengths', p, { ph: 'Sterkte', extra: { k: 'n', ph: 'Voorbeeld of bron' }, add: 'Sterkte' }) +
      rowBlock('Valkuilen', 'waar op letten', 'people', id, 'pitfalls', p, { ph: 'Valkuil', extra: { k: 'n', ph: 'Voorbeeld of bron' }, add: 'Valkuil' }));
    if (sub === 'klanten') {
      var cs = clientsOf(id);
      return cs.length ? '<div class="group blk">' + cs.map(function (c) {
        return '<details class="brd klant"><summary><span class="ln-t"><b>' + esc(c.name) + '</b><span>' + esc(c.statusNote || '') + '</span></span>' + pill(c.status) + '</summary><div class="in">' +
          '<div><h4>Grote werven</h4>' + wervenFull(c) + '</div>' +
          '<div class="kvs"><div><h4>Doelstellingen</h4>' + li(c.goals) + '</div><div><h4>Roadmap</h4>' + li((c.roadmap || []).filter(function (r) { return !r.done; })) + '</div>' +
          '<div><h4>Blockers</h4>' + li(c.blockers) + '</div><div><h4>Stakeholders</h4>' + li((c.stakeholders || []).filter(function (s) { return s.name; }).map(function (s) { return { t: s.name + (s.t ? ', ' + s.t : '') }; }), 5) + '</div></div>' +
          '<a class="lnk" href="#klant-' + esc(c.id) + '">Open de klantfiche</a></div></details>';
      }).join('') + '</div>' : '<div class="card"><p class="empty">Nog aan geen klant gekoppeld. Voeg dit teamlid toe in een klantfiche, onder Relatie.</p></div>';
    }
    return cols(
      '<div class="card stand"><span class="lbl">Nu belangrijk</span>' + field('people', id, 'note', p.note, 'Afwezigheid, context, wat speelt er', 'groot') +
      '<div class="kvs">' + kv('Rol', field('people', id, 'role', p.role, 'Functie')) + kv('Ritme', field('people', id, 'rhythm', p.rhythm, 'Weekly, quarterly one-on-one')) + kv('Herken in agenda', field('people', id, 'match', p.match, 'Extra trefwoorden, met komma')) + '</div></div>' +
      rowBlock('Agenda volgende gesprek', (p.agenda || []).filter(function (a) { return !a.done && a.t; }).length + ' open', 'people', id, 'agenda', p, { check: 1, ph: 'Agendapunt', add: 'Agendapunt' }),
      recentBlock('people', id, p, 5) + todoBlock(function (t) { return t.person === id; }, null, id) + notesBlock('people', id, p) + delButton('people', id, 'Teamlid verwijderen'));
  }

  /* ---- sales ---- */
  function money(n) { n = +n || 0; return '€ ' + Math.round(n).toLocaleString('nl-BE'); }
  function vSales(sub) {
    var ds = list('deals'), td = today(), nieuw = '<button class="lnk" data-act="newdeal">Nieuw traject</button>';
    if (!ds.length) return '<div class="card"><p class="empty">Nog geen salestrajecten.</p>' + nieuw + '</div>';
    var shown = ds.filter(function (d) { return sub === 'koelkast' ? d.stage === 'Koelkast' : sub === 'gesloten' ? CLOSED[d.stage] : !CLOSED[d.stage] && d.stage !== 'Koelkast'; });
    var by = {}; shown.forEach(function (d) { (by[d.stage || 'Lead'] = by[d.stage || 'Lead'] || []).push(d); });
    var h = '';
    if (!sub) {
      var tot = 0, w = 0, zonder = 0, mx = 1; shown.forEach(function (d) { tot += +d.amount || 0; w += (+d.amount || 0) * (+d.chance || 0) / 100; if (!+d.amount) zonder++; });
      STAGES.forEach(function (s) { if (by[s]) mx = Math.max(mx, by[s].length); });
      h += cols('<div class="card hero"><p class="lbl">Lopende trajecten</p><div class="total">' + money(tot) + '</div><p class="asof">Geraamd per jaar' + (zonder ? '. ' + zonder + ' van de ' + shown.length + ' zonder bedrag' : '') + '</p></div>' +
        '<div class="stats"><div class="stat"><span>Gewogen naar kans</span><b>' + money(w) + '</b><small>enkel met ingevulde kans</small></div><div class="stat"><span>Trajecten</span><b>' + shown.length + '</b><small>' + shown.filter(function (d) { return d.nextDate && d.nextDate < td; }).length + ' met stap over tijd</small></div></div>',
        '<div class="card fases"><p class="lbl">Per fase</p>' + STAGES.filter(function (s) { return by[s]; }).map(function (s) { var am = by[s].reduce(function (n, d) { return n + (+d.amount || 0); }, 0); return '<div class="rk"><div><span>' + s + (am ? ' <small>' + money(am) + '</small>' : '') + '</span><b>' + by[s].length + '</b></div><i style="width:' + Math.round(by[s].length / mx * 100) + '%"></i></div>'; }).join('') + '</div>');
    }
    h += '<div class="ctl los"><p class="small">' + plural(shown.length, 'traject', 'trajecten') + '</p>' + nieuw + '</div>';
    STAGES.forEach(function (st) {
      if (!by[st]) return;
      h += '<section class="blk"><h2>' + st + '<span>' + by[st].length + '</span></h2><div class="cards">' + by[st].sort(function (a, b) { return (a.nextDate || '9') < (b.nextDate || '9') ? -1 : 1; }).map(function (d) {
        return '<a class="card kaart" href="#deal-' + esc(d.id) + '"><div class="k-top"><h3>' + esc(d.name) + '</h3>' + (d.nextDate && !CLOSED[d.stage] ? when(d.nextDate) : '') + '</div>' +
          (+d.amount ? '<p class="bedrag">' + money(d.amount) + (d.chance ? ' <span>' + (+d.chance) + '% kans</span>' : '') + '</p>' : '') +
          (d.statusNote ? '<p>' + esc(d.statusNote) + '</p>' : '') + (d.next ? '<p class="small"><b>Volgende stap</b> ' + esc(d.next) + '</p>' : '') +
          '<div class="k-foot">' + (d.kind ? '<span>' + esc(d.kind) + '</span>' : '') + (d.team ? '<span class="wie">' + esc(d.team) + '</span>' : '') + '</div></a>';
      }).join('') + '</div></section>';
    });
    return h;
  }
  function numField(col, id, path, val, ph) { return '<input class="f" type="number" inputmode="decimal" data-bind="' + esc(col + '|' + id + '|' + path) + '" value="' + esc(val == null ? '' : val) + '" placeholder="' + esc(ph) + '" aria-label="' + esc(ph) + '">'; }
  function vDeal(id) {
    var d = S.deals[id];
    if (!d) return '<div class="card"><p class="empty">Dit traject bestaat niet (meer).</p></div>';
    var cl = S.clients[d.client], late = d.nextDate && d.nextDate < today() && !CLOSED[d.stage];
    return cols(
      '<div class="card stand"><div class="k-top"><span class="lbl">Waar staan we</span><select class="st plain" aria-label="Fase" data-bind="deals|' + esc(id) + '|stage">' + STAGES.map(function (s) { return '<option' + ((d.stage || 'Lead') === s ? ' selected' : '') + '>' + s + '</option>'; }).join('') + '</select></div>' +
      field('deals', id, 'statusNote', d.statusNote, 'Stand van zaken, in één zin', 'groot') +
      '<div class="stap"><div class="k-top"><span>Volgende stap</span>' + bindDate('deals', id, 'nextDate', d.nextDate, 'Tegen wanneer', late ? 'late' : '') + '</div>' + field('deals', id, 'next', d.next, 'Wat moet er nu gebeuren') + '</div>' +
      '<div class="kvs">' + kv('Raming per jaar (€)', numField('deals', id, 'amount', d.amount, 'Bedrag')) + kv('Kans (%)', numField('deals', id, 'chance', d.chance, '0 tot 100')) + kv('Soort', field('deals', id, 'kind', d.kind, 'Nieuwe klant, upsell, aanbesteding')) + kv('Team', field('deals', id, 'team', d.team, 'Wie werkt mee')) +
      kv('Bestaande klant', '<select class="kies" data-bind="deals|' + esc(id) + '|client">' + opts('clients', d.client, 'Geen') + '</select>') + '</div>' + (cl ? '<a class="lnk" href="#klant-' + esc(cl.id) + '">Open de klantfiche van ' + esc(cl.name) + '</a>' : '') + updated(d) + '</div>' +
      rowBlock('Open vragen en bezwaren', 'wat staat een ja in de weg', 'deals', id, 'open', d, { check: 1, ph: 'Vraag of bezwaar', extra: { k: 'owner', ph: 'Wie pakt het op' }, add: 'Punt' }) +
      rowBlock('Vraag en voorstel', 'wat zoeken ze, wat bieden wij', 'deals', id, 'pitch', d, { ph: 'Kern van de vraag of het voorstel', add: 'Punt' }) +
      rowBlock('Prijs en scope', 'wat ligt op tafel', 'deals', id, 'commercial', d, { ph: 'Afspraak of voorstel', add: 'Regel' }),
      todoBlock(function (t) { return t.deal === id; }, null, null, ['deal', id]) +
      rowBlock('Stakeholders', 'wie beslist, wie beïnvloedt', 'deals', id, 'stakeholders', d, { pre: { k: 'name', ph: 'Naam' }, ph: 'Rol', extra: { k: 'n', ph: 'Contact of houding' }, add: 'Stakeholder' }) +
      rowBlock('Tijdlijn', 'wat is er al gebeurd', 'deals', id, 'timeline', d, { log: 1, pre: { k: 'date', ph: 'Datum', date: 1 }, ph: 'Gebeurtenis', add: 'Moment' }) +
      linksBlock('deals', id, d) + notesBlock('deals', id, d, 'Notities en learnings', 'Waarom gewonnen of verloren, wat neem je mee') + delButton('deals', id, 'Traject verwijderen'));
  }

  /* ---- beheer ---- */
  function vBeheer() {
    var as = list('areas').sort(function (a, b) { return (a.order || 99) - (b.order || 99) || byName(a, b); }), td = today(), nieuw = '<button class="lnk" data-act="newarea">Nieuw domein</button>';
    if (!as.length) return '<div class="card"><p class="empty">Nog geen domeinen.</p>' + nieuw + '</div>';
    var h = '<div class="ctl"><p class="small">Routines, deadlines en open punten per domein</p>' + nieuw + '</div><div class="cards">' + as.map(function (a) {
      var op = (a.points || []).filter(function (x) { return !x.done && x.t; }).length, nt = openTodos(function (t) { return t.area === a.id; }).length;
      var nx = (a.deadlines || []).filter(function (x) { return !x.done && x.date && x.t; }).sort(function (p, q) { return p.date < q.date ? -1 : 1; })[0];
      return '<a class="card kaart" href="#domein-' + esc(a.id) + '"><div class="k-top"><h3>' + esc(a.name) + '</h3>' + pill(a.status) + '</div>' + (a.statusNote ? '<p>' + esc(a.statusNote) + '</p>' : '') +
        (nx ? '<p class="small"><b>' + (nx.date < td ? 'Te laat, ' : '') + esc(shortDate(nx.date)) + '</b> ' + esc(nx.t) + '</p>' : '') + feet([[op, op === 1 ? 'open punt' : 'open punten'], [nt, nt === 1 ? 'to do' : "to do's"]]) + '</a>';
    }).join('') + '</div>';
    var dls = deadlines(), rts = []; as.forEach(function (a) { (a.routines || []).forEach(function (x) { if (x.t) rts.push(x); }); });
    return h + cols(
      block('Deadlines', dls.length + ' open', dls.length ? dls.map(function (p) { return lineLink('#domein-' + p.a.id, p.x.t, when(p.x.date), p.a.name); }).join('') : '<p class="empty">Geen open deadlines.</p>', 1),
      block('Vaste routines', '', rts.length ? rts.map(function (x) { return '<div class="ln rt"><span class="ln-t"><b>' + esc(x.t) + '</b><span>' + esc(x.when || '') + '</span></span></div>'; }).join('') : '<p class="empty">Nog geen routines.</p>', 1));
  }
  function vArea(id) {
    var a = S.areas[id];
    if (!a) return '<div class="card"><p class="empty">Dit domein bestaat niet (meer).</p></div>';
    return cols(
      '<div class="card stand"><div class="k-top"><span class="lbl">Waar staan we</span>' + statusSelect('areas', id, a) + '</div>' + field('areas', id, 'statusNote', a.statusNote, 'Stand van zaken, in één zin', 'groot') + kv('Met wie', field('areas', id, 'team', a.team, 'Wie voert uit, wie beslist')) + updated(a) + '</div>' +
      rowBlock('Deadlines', 'met datum', 'areas', id, 'deadlines', a, { check: 1, pre: { k: 'date', ph: 'Datum', date: 1 }, ph: 'Wat moet af', add: 'Deadline' }) +
      rowBlock('Open punten', 'wat loopt er', 'areas', id, 'points', a, { check: 1, ph: 'Open punt', extra: { k: 'owner', ph: 'Wie' }, add: 'Punt' }) +
      rowBlock('Kerncijfers', 'om te onthouden', 'areas', id, 'figures', a, { ph: 'Cijfer of feit', extra: { k: 'n', ph: 'Bron of datum' }, add: 'Cijfer' }),
      todoBlock(function (t) { return t.area === id; }, null, null, ['area', id]) +
      rowBlock('Vaste routines', 'wat komt altijd terug', 'areas', id, 'routines', a, { pre: { k: 'when', ph: 'Wanneer' }, ph: 'Wat', add: 'Routine' }) +
      rowBlock('Beslissingen en afspraken', '', 'areas', id, 'decisions', a, { ph: 'Afspraak', extra: { k: 'n', ph: 'Wanneer, met wie' }, add: 'Afspraak' }) +
      rowBlock('Contacten', 'wie voor wat', 'areas', id, 'stakeholders', a, { pre: { k: 'name', ph: 'Naam' }, ph: 'Rol', extra: { k: 'n', ph: 'Waarvoor' }, add: 'Contact' }) +
      linksBlock('areas', id, a) + notesBlock('areas', id, a) + delButton('areas', id, 'Domein verwijderen'));
  }

  /* ---- gegevens ---- */
  function vData() {
    var n = function (c) { return Object.keys(S[c]).length; };
    var where = mode === 'vault' ? 'In je private GitHub-repo ' + esc(dcfg(V.cfg).owner + '/' + dcfg(V.cfg).repo) + ', één bestand per item. Dat is de hoofdbron. Elke wijziging wordt na een paar seconden bewaard en is daarna op al je toestellen zichtbaar.' : mode === 'db' ? 'In Claude, bij dit artifact. Alleen jij als eigenaar kan de gegevens lezen en wijzigen, ook als je de pagina deelt.' : 'In deze browser (localStorage). Wis je je browsergegevens, dan zijn ze weg: maak geregeld een kopie.';
    return (mode === 'vault' ? vaultPanel() : '') + '<section class="card vorm"><h2>Waar staan je gegevens?</h2><p>' + where + '</p><p class="muted">' + n('clients') + ' klanten, ' + n('people') + ' teamleden, ' + n('deals') + ' salestrajecten, ' + n('areas') + ' beheerdomeinen, ' + n('todos') + ' to do\'s, ' + n('days') + ' agendadagen.</p></section>' +
      '<section class="card vorm"><h2>Kopie maken</h2><p class="muted">Alle gegevens als tekst. Bewaar ze op een veilige plek: er staan persoonlijke notities over collega\'s in.</p><div><button class="btn secondary" data-act="export">Toon en kopieer</button></div><textarea class="big" id="exp" readonly hidden aria-label="Kopie van de gegevens"></textarea></section>' +
      '<section class="card vorm"><h2>Gegevens laden</h2><p class="muted">Plak een eerder gemaakte kopie. Bestaande fiches met dezelfde naam worden overschreven, de rest blijft staan.</p><textarea class="big" id="imp" placeholder="Plak hier de kopie" aria-label="Kopie om te laden"></textarea><div><button class="btn secondary" data-act="import">Laden</button></div></section>' +
      '<section class="card vorm"><h2>Opruimen</h2><p class="muted">Verwijdert afgewerkte to do\'s ouder dan 30 dagen.</p><div><button class="btn secondary" data-act="clean">Opruimen</button></div></section>';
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
  // Afvinken: het vinkje tekent zich, de tekst wordt doorstreept en de rij schuift dicht. Pas daarna tekenen we de pagina opnieuw.
  // De gegevens zijn dan al bewaard. Snel na elkaar afvinken kan: we wachten tot de laatste rij dicht is.
  var bezig = 0, weg = [];
  function vink(ck) {
    var el = ck.closest('.todo,.row,.werf');
    if (!el || !el.animate || matchMedia('(prefers-reduced-motion:reduce)').matches) { render(); return; }
    if (el.stopVink) { el.stopVink(); return; }
    var on = ck.checked, an = null, klaarNu = false;
    el.classList.add(on ? 'gaat' : 'terugzet'); bezig++;
    var t1 = setTimeout(function () {
      var c = getComputedStyle(el), nul = { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, borderTopWidth: 0 };
      el.style.overflow = 'hidden';
      an = el.animate([{ height: el.offsetHeight + 'px', opacity: 1, paddingTop: c.paddingTop, paddingBottom: c.paddingBottom, marginTop: c.marginTop, borderTopWidth: c.borderTopWidth }, nul], { duration: 340, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
    }, on ? 520 : 160);
    var t2 = setTimeout(function () { if (klaarNu) return; klaarNu = true; if (el.isConnected) weg.push([ck.dataset.check, on]); slot(); }, (on ? 520 : 160) + 350);
    // Je bedenkt je terwijl de rij nog weggaat: alles terug zoals het was.
    el.stopVink = function () { if (klaarNu) return; klaarNu = true; clearTimeout(t1); clearTimeout(t2); if (an) an.cancel(); el.style.overflow = ''; el.classList.remove('gaat', 'terugzet'); el.stopVink = null; slot(); };
  }
  function slot() {
    if (--bezig > 0) return;
    var l = weg; weg = []; if (!l.length) return;
    if (isEditing()) { pendingRender = true; return; }
    render();
    l.forEach(function (x) {
      var b = x[0].split('|'), ck = main.querySelector('.ck[data-check="' + CSS.escape(x[0]) + '"]'), el = ck && ck.closest('.todo,.row,.werf');
      if (el && el.offsetWidth) el.classList.add('nieuw');
      var k = x[1] && main.querySelector('.klr[data-uit="' + (b[0] === 'todos' ? 'todo' : b[2].split('.')[0]) + '"]'); if (k) k.classList.add('tik');
    });
  }
  // Tekstvelden in een ingeklapt stuk hebben nog geen hoogte: meet ze bij het openen.
  main.addEventListener('toggle', function (e) { var d = e.target; if (d.dataset.uit) uit[d.dataset.uit] = d.open; if (d.open) Array.prototype.forEach.call(d.querySelectorAll('textarea.f'), grow); }, true);
  // Een leeg tweede veld van een rij verschijnt pas als je in de rij staat; meet het dan opnieuw op.
  main.addEventListener('focusin', function (e) { var w = e.target.closest('.row'); if (w) Array.prototype.forEach.call(w.querySelectorAll('textarea.f'), grow); });
  main.addEventListener('click', function (e) { if (e.target.type === 'date' && e.target.showPicker) try { e.target.showPicker(); } catch (er) {} });
  main.addEventListener('change', function (e) {
    var t = e.target, b, o;
    if (t.type === 'date' && t.closest('.dt')) t.closest('.dt').firstElementChild.textContent = dateText(t.value);
    if (t.dataset.tf) { tf[t.dataset.tf] = t.value; focusAfter = '[data-tf=' + t.dataset.tf + ']'; pendingRender = false; setTimeout(render, 0); return; }
    if (t.dataset.bind) { b = t.dataset.bind.split('|'); o = own(b[0], b[1]); if (!o) return; setPath(o, b[2], t.type === 'number' ? (t.value === '' ? '' : +t.value) : t.value); touch(b[0], o); persistNow(b[0], b[1]); if (t.tagName === 'SELECT' || t.type === 'date') { pendingRender = false; setTimeout(render, 0); } return; }
    if (t.dataset.check) { b = t.dataset.check.split('|'); o = own(b[0], b[1]); if (!o) return; setPath(o, b[2], t.checked); if (b[0] === 'todos') o.doneAt = t.checked ? today() : ''; touch(b[0], o); persistNow(b[0], b[1]); vink(t); return; }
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
    if (a === 'tfwis') { tf.client = tf.person = ''; render(); }
    else if (a === 'filter') { filter = t.dataset.k; render(); }
    else if (a === 'more') { opened[t.dataset.k] = 1; render(); }
    else if (a === 'mail2todo') { o = own('days', today()); var mm = o && o.mails && o.mails[+t.dataset.i]; if (mm) { id = uid('t'); S.todos[id] = { id: id, title: 'Mail ' + (mm.who || '') + ': ' + (mm.act || mm.t || ''), date: today(), top: false, done: false, client: '', person: '', deal: '', area: '', order: Date.now() }; mm.done = true; persistNow('todos', id); persistNow('days', o.id); toast('To do aangemaakt'); var mc = t.closest('.mail').querySelector('.ck'); mc.checked = true; t.disabled = true; vink(mc); } }
    else if (a === 'lock') { try { localStorage.removeItem(KLS); } catch (er) {} location.reload(); }
    else if (a === 'demo') { startLocal(); }
    else if (a === 'top') { o = own('todos', t.dataset.id); if (o) { o.top = !o.top; persistNow('todos', o.id); render(); } }
    else if (a === 'deltodo') { delete S.todos[t.dataset.id]; persistNow('todos', t.dataset.id); render(); }
    else if (a === 'addrow') { o = own(t.dataset.col, t.dataset.id); if (!o) return; if (!Array.isArray(o[t.dataset.key])) o[t.dataset.key] = []; var row = {}; if (t.dataset.key === 'werven') row.kind = 'werf'; if (t.dataset.key === 'feedback' || t.dataset.key === 'recent') { row.date = today(); o[t.dataset.key].unshift(row); focusAfter = '[data-bind="' + t.dataset.col + '|' + t.dataset.id + '|' + t.dataset.key + '.0.t"]'; } else { o[t.dataset.key].push(row); focusAfter = '[data-bind^="' + t.dataset.col + '|' + t.dataset.id + '|' + t.dataset.key + '.' + (o[t.dataset.key].length - 1) + '."]:not([type=date])'; } touch(t.dataset.col, o); persistNow(t.dataset.col, t.dataset.id); render(); }
    else if (a === 'delrow') { o = own(t.dataset.col, t.dataset.id); if (!o) return; o[t.dataset.key].splice(+t.dataset.i, 1); touch(t.dataset.col, o); persistNow(t.dataset.col, t.dataset.id); render(); }
    else if (a === 'newclient' || a === 'newperson') { var col = a === 'newclient' ? 'clients' : 'people'; id = uid(a === 'newclient' ? 'k' : 'p'); S[col][id] = { id: id, name: a === 'newclient' ? 'Nieuwe klant' : 'Nieuw teamlid', status: 'groen', updated: today() }; persistNow(col, id); location.hash = (a === 'newclient' ? '#klant-' : '#persoon-') + id; setTimeout(rename, 50, col, id); }
    else if (a === 'newdeal' || a === 'newarea') { var c2 = a === 'newdeal' ? 'deals' : 'areas'; id = uid(a === 'newdeal' ? 'd' : 'a'); S[c2][id] = a === 'newdeal' ? { id: id, name: 'Nieuw traject', stage: 'Lead', updated: today() } : { id: id, name: 'Nieuw domein', status: 'groen', updated: today() }; persistNow(c2, id); location.hash = (a === 'newdeal' ? '#deal-' : '#domein-') + id; setTimeout(rename, 50, c2, id); }
    else if (a === 'delitem') { if (t.dataset.sure) { delete S[t.dataset.col][t.dataset.id]; persistNow(t.dataset.col, t.dataset.id); location.hash = { clients: '#klanten', people: '#circle', deals: '#sales', areas: '#beheer' }[t.dataset.col]; } else { t.dataset.sure = 1; t.textContent = 'Zeker? Klik nog een keer om te verwijderen'; } }
    else if (a === 'export') { var x = document.getElementById('exp'); x.hidden = false; x.value = JSON.stringify(S, null, 1); x.select(); try { navigator.clipboard.writeText(x.value).then(function () { toast('Gekopieerd'); }, function () { toast('Selecteer en kopieer de tekst zelf'); }); } catch (er) { toast('Selecteer en kopieer de tekst zelf'); } }
    else if (a === 'import') { try { var j = JSON.parse(document.getElementById('imp').value); var k = 0; COLS.forEach(function (c) { Object.keys(j[c] || {}).forEach(function (i) { var v = j[c][i]; v.id = i; S[c][i] = v; persistNow(c, i); k++; }); }); toast(k + ' items geladen'); render(); } catch (er) { toast('Dit is geen geldige kopie'); } }
    else if (a === 'clean') { var n = 0, td = today(); list('todos').forEach(function (x) { if (x.done && x.doneAt && daysBetween(x.doneAt, td) > 30) { delete S.todos[x.id]; persistNow('todos', x.id); n++; } }); toast(n + ' to do\'s opgeruimd'); render(); }
  });
  // Naam van een fiche wijzigen: klik op de titel in de kop.
  function rename(col, id) {
    var h1 = document.getElementById('pagetitle'), o = S[col][id]; if (!o) return;
    var inp = document.createElement('input'); inp.value = o.name; inp.setAttribute('aria-label', 'Naam');
    inp.style.cssText = 'font:inherit;color:inherit;background:transparent;border:0;border-bottom:2px solid var(--link);width:100%;outline:0;letter-spacing:inherit';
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
    }).then(function (key) { stap(); return key; });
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
      .then(function (r) { if (!r.ok) { stap(); var e = new Error('GitHub ' + r.status); e.status = r.status; throw e; } return opt.raw ? r.text() : (r.status === 204 ? null : r.json()); }).then(function (x) { stap(); return x; });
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
        var nc = {}, nieuw = want.filter(function (e) { return !(vcache[e.path] && vcache[e.path].sha === e.sha); }).length;
        if (gang) { gang.tot = gang.n + nieuw + gang.na; toon(); }
        try { localStorage.setItem(LN, want.length); } catch (e) {}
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
  function setStatus(s) { if (s === vstatus) return; vstatus = s; eyebrow(); }
  function vaultSoon() {
    // De eerste helft is de wachttijd van vier seconden voor we bewaren, de tweede helft het bewaren zelf.
    var e = document.getElementById('eyebrow'); gang = null; zetP(e, 0, '0s'); setStatus('bewaren'); void e.offsetWidth; zetP(e, .5, '4s');
    clearTimeout(vtimer); vtimer = setTimeout(vaultSave, 4000);
  }
  function vaultSave() {
    if (!V) return; if (vsaving) { vagain = true; return; }
    clearTimeout(vtimer); vsaving = true; begin(4, document.getElementById('eyebrow'), .5, 3); var sent = vdirty; vdirty = {}; var c = dcfg(V.cfg);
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
      .then(function (sha) { vhead = sha; vsaving = false; if (vagain || Object.keys(vdirty).length) { vagain = false; vaultSoon(); } else vol().then(function () { if (!vsaving && !Object.keys(vdirty).length) setStatus('bewaard'); }); })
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
        setStatus('bewaard'); return vol().then(render);
      });
    });
  }
  function startVault() {
    begin(4 + schat(), main);
    vaultHeader().then(function (hdr) {
      stap();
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
  var pasteBtn = '<div><button class="btn secondary" type="button" data-act="pastetoken">Plak token van klembord</button></div>';
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-act="pastetoken"]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    var f = b.closest('form'), t = f && f.querySelector('input[name="token"]'); if (!t) return;
    if (!navigator.clipboard || !navigator.clipboard.readText) { toast('Je browser laat dat niet toe: plak met rechtermuisklik'); t.focus(); return; }
    navigator.clipboard.readText().then(function (x) { x = (x || '').trim(); if (!x) { toast('Je klembord is leeg'); return; } t.value = x; toast('Token geplakt'); }, function () { toast('Geen toegang tot het klembord: plak met rechtermuisklik'); t.focus(); });
  }, true);
  function inp(name, label, type, val, ph, extra) { return '<label class="kv"><span>' + label + '</span><input class="lockin" name="' + name + '" type="' + (type || 'text') + '" value="' + esc(val || '') + '" placeholder="' + esc(ph || '') + '" ' + (extra || '') + '></label>'; }
  function vLock() {
    return '<form class="card lock" data-form="unlock"><h2>Cockpit ontgrendelen</h2><p class="muted">Je gegevens staan in je private GitHub-repo. Je wachtwoord ontgrendelt de toegang.</p>' +
      inp('pw', 'Wachtwoord', 'password', '', '', 'autocomplete="current-password" required autofocus') +
      '<label class="chk"><input type="checkbox" name="remember"> Onthoud op dit toestel</label>' +
      '<p class="danger lockmsg"' + (lockMsg ? '' : ' hidden') + '>' + esc(lockMsg) + '</p>' +
      '<div><button class="btn" type="submit" data-label="Ontgrendel">Ontgrendel</button></div></form>';
  }
  function vSetup() {
    var g = guessRepo();
    return '<form class="card lock" data-form="setup"><h2>Kluis instellen</h2><p class="muted">Eenmalig. Daarna volstaat je wachtwoord, op elk toestel.</p>' +
      inp('pw', 'Kies een wachtwoord', 'password', '', 'Minstens 14 tekens, liefst een zin', 'autocomplete="new-password" required minlength="14"') +
      inp('pw2', 'Herhaal het wachtwoord', 'password', '', '', 'autocomplete="new-password" required') +
      inp('token', 'GitHub-token', 'text', '', 'github_pat_…', TOKX + ' required') + pasteBtn +
      '<p class="small muted">Maak op GitHub een fine-grained token dat alleen de repo van de site en je private gegevensrepo mag gebruiken, met Contents op "Read and write". Het token wordt versleuteld bewaard.</p>' +
      '<div class="kvs">' + inp('owner', 'Account', 'text', g.owner, '', 'required') + inp('repo', 'Repo van de site', 'text', g.repo, '', 'required') + '</div>' +
      inp('dataRepo', 'Private repo voor je gegevens', 'text', 'cockpit-data', '', 'required') +
      '<label class="kv"><span>Bestaande gegevens (optioneel)</span><textarea class="big" name="data" placeholder="Plak hier de kopie uit Gegevens van je huidige cockpit"></textarea></label>' +
      '<p class="danger lockmsg"' + (lockMsg ? '' : ' hidden') + '>' + esc(lockMsg) + '</p>' +
      '<div><button class="btn" type="submit" data-label="Kluis aanmaken">Kluis aanmaken</button></div>' +
      '<p class="small muted">Vergeet je het wachtwoord, dan zijn de gegevens niet meer te lezen. Er is geen herstel.</p>' +
      '<div><button class="btn secondary" type="button" data-act="demo">Eerst rondkijken met voorbeelddata</button></div></form>';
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
  function lockUI(f, busy, msg) { var m = f.querySelector('.lockmsg'), bt = f.querySelector('button[type=submit]'); if (m) { m.textContent = msg || ''; m.hidden = !msg; } if (bt) { bt.disabled = !!busy; if (busy) bt.innerHTML = meter('Bezig'); else bt.textContent = bt.dataset.label; } lockMsg = ''; }
  function onLockSubmit(f) {
    var el = f.elements;
    if (f.dataset.form === 'unlock') {
      var pw = el.pw.value, rem = el.remember.checked; begin(4 + schat(), f); lockUI(f, true);
      deriveKey(pw, unb64(lockHdr.salt), lockHdr.iter || ITER).then(function (key) { return openVault(key, lockHdr, rem); })
        .catch(function (e) { lockUI(f, false, e && e.status ? ghErr(e) : 'Dat wachtwoord klopt niet.'); });
    } else if (f.dataset.form === 'setup') {
      if (el.pw.value.length < 14) { lockUI(f, false, 'Kies een wachtwoord van minstens 14 tekens.'); return; }
      if (el.pw.value !== el.pw2.value) { lockUI(f, false, 'De twee wachtwoorden zijn niet gelijk.'); return; }
      var data = {}; COLS.forEach(function (c) { data[c] = {}; });
      if (el.data.value.trim()) { try { var j = JSON.parse(el.data.value); COLS.forEach(function (c) { data[c] = j[c] || {}; }); } catch (x) { lockUI(f, false, 'De geplakte gegevens zijn geen geldige kopie.'); return; } }
      var cfg = { token: el.token.value.trim(), owner: el.owner.value.trim(), repo: el.repo.value.trim(), dataRepo: el.dataRepo.value.trim() || 'cockpit-data' };
      begin(8 + schat(), f); lockUI(f, true);
      buildVault(el.pw.value, cfg, data).then(function () { return loadData(cfg, V.key); }).then(function (x) { vhead = x[0]; load(x[1]); mode = 'vault'; vstatus = 'bewaard'; toast('Kluis aangemaakt'); if (location.hash && location.hash !== '#vandaag') location.hash = '#vandaag'; else render(); }, function (e) { lockUI(f, false, ghErr(e) + (e && !e.status && e.message ? ' (' + e.message + ')' : '')); });
    } else if (f.dataset.form === 'rekey') {
      if (!V) return;
      var npw = el.pw.value, ntok = el.token.value.trim();
      if (!npw && !ntok) { toast('Vul een nieuw wachtwoord of een nieuw token in'); return; }
      if (npw && npw.length < 14) { toast('Kies een wachtwoord van minstens 14 tekens'); return; }
      if (npw && npw !== el.pw2.value) { toast('De twee wachtwoorden zijn niet gelijk'); return; }
      var c2 = clone(V.cfg); if (ntok) c2.token = ntok;
      begin(npw ? 5 : 3, f); lockUI(f, true); var mis = function (e) { lockUI(f, false); toast(ghErr(e)); };
      if (npw) { buildVault(npw, c2, null).then(vol).then(function () { toast('Kluis opnieuw op slot gezet'); render(); }, mis); }
      else { gh(c2, '').then(function (repo) { return writeHeader(c2, V.key, unb64(V.hdr.salt), repo.default_branch); }).then(function (hdr) { V.cfg = c2; V.hdr = hdr; return vol(); }).then(function () { toast('Token vervangen'); render(); }, mis); }
    }
  }
  function vaultPanel() {
    return '<section class="card vorm"><h2>Kluis</h2><p class="muted">Gegevens in ' + esc(dcfg(V.cfg).owner + '/' + dcfg(V.cfg).repo) + '. Status: ' + esc(vstatus || 'bewaard') + '.</p>' +
      '<div><button class="btn secondary" data-act="lock">Vergrendel dit toestel</button></div>' +
      '<form class="lock" data-form="rekey" style="margin:8px 0 0"><h3>Wachtwoord of token vervangen</h3>' +
      inp('pw', 'Nieuw wachtwoord', 'password', '', 'Leeg laten om te behouden', 'autocomplete="new-password"') + inp('pw2', 'Herhaal', 'password', '', '', 'autocomplete="new-password"') +
      inp('token', 'Nieuw GitHub-token', 'text', '', 'Leeg laten om te behouden', TOKX) + pasteBtn +
      '<div><button class="btn secondary" type="submit" data-label="Vervangen">Vervangen</button></div></form></section>';
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') vaultCheck(); else if (V && Object.keys(vdirty).length) vaultSave(); });
  setInterval(vaultCheck, 90000);
  window.addEventListener('beforeunload', function (e) { if (V && (vsaving || Object.keys(vdirty).length)) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- weergave: thema en kleuren, onthouden op dit toestel ---------- */
  (function () {
    var R = document.documentElement, sheet = document.getElementById('setp'), scrim = document.getElementById('scrim'), btn = document.getElementById('setb');
    function get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
    function set(k, attr, v) { if (v) R.setAttribute(attr, v); else R.removeAttribute(attr); try { localStorage.setItem(k, v); } catch (e) {} mark(); }
    function mark() { Array.prototype.forEach.call(sheet.querySelectorAll('button[data-t]'), function (b) { b.setAttribute('aria-pressed', b.dataset.t === get('cockpit-theme')); }); Array.prototype.forEach.call(sheet.querySelectorAll('button[data-c]'), function (b) { b.setAttribute('aria-pressed', b.dataset.c === get('cockpit-pal')); }); }
    function show(o) { sheet.classList.toggle('on', o); scrim.hidden = !o; btn.setAttribute('aria-expanded', o); if (o) sheet.querySelector('button').focus(); }
    sheet.addEventListener('click', function (e) { var b = e.target.closest('button,a'); if (!b) return; if (b.dataset.t != null) set('cockpit-theme', 'data-theme', b.dataset.t); else if (b.dataset.c != null) set('cockpit-pal', 'data-pal', b.dataset.c); else show(false); });
    btn.addEventListener('click', function () { show(!sheet.classList.contains('on')); }); scrim.addEventListener('click', function () { show(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && sheet.classList.contains('on')) { show(false); btn.focus(); } });
    mark();
  })();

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
