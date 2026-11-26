'use strict';
/* Mi biblioteca — PWA para catalogar los libros de casa. Todo se guarda en el propio dispositivo (IndexedDB). */

const $ = s => document.querySelector(s);
const STATUS = { pendiente: 'Pendiente', leyendo: 'Leyendo', leido: 'Leído' };

/* ---------- Almacenamiento (IndexedDB) ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('biblioteca', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('books', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction('books', mode);
      const out = fn(t.objectStore('books'));
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  },
  all() { return this.tx('readonly', s => s.getAll()); },
  put(b) { return this.tx('readwrite', s => s.put(b)); },
  del(id) { return this.tx('readwrite', s => s.delete(id)); },
  putMany(list) { return this.tx('readwrite', s => list.forEach(b => s.put(b))); },
};

let books = [];
let editing = null;      // libro en edición (o null si es nuevo)
let coverData = '';      // portada del formulario (URL o data:)

/* ---------- Utilidades ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const norm = s => (s || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const esc = s => (s || '').toString().replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(msg, ms = 2400) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.hidden = true), ms);
}
function cleanIsbn(s) { return (s || '').toUpperCase().replace(/[^0-9X]/g, ''); }
function isbn10to13(i) {
  const core = '978' + i.slice(0, 9);
  let sum = 0; for (let k = 0; k < 12; k++) sum += +core[k] * (k % 2 ? 3 : 1);
  return core + ((10 - (sum % 10)) % 10);
}
function validIsbn13(i) {
  if (!/^\d{13}$/.test(i)) return false;
  let sum = 0; for (let k = 0; k < 12; k++) sum += +i[k] * (k % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === +i[12];
}

/* ---------- Lista ---------- */
function render() {
  const q = norm($('#q').value.trim());
  const st = $('#fStatus').value, loc = $('#fLoc').value, sort = $('#fSort').value;
  let list = books.filter(b => {
    if (st === 'prestado' ? !b.lentTo : st && b.status !== st) return false;
    if (loc && b.location !== loc) return false;
    if (!q) return true;
    return norm([b.title, b.authors, b.isbn, b.publisher, b.genre, b.location, b.notes, b.lentTo].join(' ')).includes(q);
  });
  const cmp = {
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
    title: (a, b) => a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }),
    author: (a, b) => (a.authors || '~').localeCompare(b.authors || '~', 'es', { sensitivity: 'base' }) || a.title.localeCompare(b.title, 'es'),
    year: (a, b) => (+b.year || 0) - (+a.year || 0),
  }[sort];
  list.sort(cmp);

  $('#list').innerHTML = list.map(b => `
    <li class="book" data-id="${b.id}">
      ${b.cover ? `<img class="cover" loading="lazy" src="${esc(b.cover)}" alt="">`
                : `<div class="cover ph">${esc((b.title || '?')[0].toUpperCase())}</div>`}
      <div class="info">
        <div class="t">${esc(b.title)}</div>
        <div class="a">${esc(b.authors || 'Autor desconocido')}${b.year ? ' · ' + esc(b.year) : ''}</div>
        <div class="tags">
          <span class="tag ${b.status}">${STATUS[b.status] || 'Pendiente'}</span>
          ${b.lentTo ? `<span class="tag prestado">Prestado a ${esc(b.lentTo)}</span>` : ''}
          ${b.location ? `<span class="tag">📍 ${esc(b.location)}</span>` : ''}
          ${+b.rating ? `<span class="tag">${'★'.repeat(+b.rating)}</span>` : ''}
        </div>
      </div>
    </li>`).join('');
  $('#empty').hidden = books.length > 0;
  $('#count').textContent = books.length
    ? (list.length === books.length ? `${books.length} libro${books.length === 1 ? '' : 's'}` : `${list.length} de ${books.length} libros`)
    : '';
  refreshOptions();
}

function refreshOptions() {
  const uniq = k => [...new Set(books.map(b => (b[k] || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const locs = uniq('location'), cur = $('#fLoc').value;
  $('#fLoc').innerHTML = '<option value="">Cualquier sitio</option>' + locs.map(l => `<option ${l === cur ? 'selected' : ''}>${esc(l)}</option>`).join('');
  $('#locList').innerHTML = locs.map(l => `<option value="${esc(l)}">`).join('');
  $('#genreList').innerHTML = uniq('genre').map(l => `<option value="${esc(l)}">`).join('');
}

// Si una portada no carga, se muestra la inicial del título.
$('#list').addEventListener('error', e => {
  if (e.target.tagName !== 'IMG') return;
  const ph = document.createElement('div'); ph.className = 'cover ph';
  ph.textContent = (e.target.closest('.book').querySelector('.t').textContent || '?')[0].toUpperCase();
  e.target.replaceWith(ph);
}, true);

/* ---------- Formulario ---------- */
function openEdit(book, isNew) {
  editing = isNew ? null : book;
  const f = $('#editForm');
  f.reset();
  for (const k of ['title', 'authors', 'isbn', 'year', 'publisher', 'pages', 'location', 'genre', 'status', 'lentTo', 'rating', 'notes']) {
    if (f.elements[k]) f.elements[k].value = book[k] ?? (k === 'status' ? 'pendiente' : k === 'rating' ? '0' : '');
  }
  setCover(book.cover || '');
  $('#editTitle').textContent = isNew ? 'Nuevo libro' : 'Editar libro';
  $('#btnDelete').hidden = isNew;
  closeAll();
  $('#dlgEdit').showModal();
  $('#dlgEdit').scrollTop = 0;
}
function setCover(src) {
  coverData = src;
  const img = $('#coverPreview');
  if (src) img.src = src; else img.removeAttribute('src');
}

$('#editForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, d = Object.fromEntries(new FormData(f));
  for (const k in d) d[k] = d[k].trim();
  d.isbn = cleanIsbn(d.isbn);
  const book = { ...(editing || { id: uid(), addedAt: Date.now() }), ...d, cover: coverData, updatedAt: Date.now() };
  if (!editing && book.isbn && books.some(b => b.isbn === book.isbn) && !confirm('Ya tienes un libro con este ISBN. ¿Añadirlo igualmente?')) return;
  await DB.put(book);
  const i = books.findIndex(b => b.id === book.id);
  if (i >= 0) books[i] = book; else books.push(book);
  $('#dlgEdit').close();
  render();
  toast(editing ? 'Cambios guardados' : 'Libro añadido ✓');
});

$('#btnDelete').addEventListener('click', async () => {
  if (!editing || !confirm(`¿Eliminar «${editing.title}»?`)) return;
  await DB.del(editing.id);
  books = books.filter(b => b.id !== editing.id);
  $('#dlgEdit').close();
  render();
  toast('Libro eliminado');
});

$('#coverFile').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try { setCover(await shrinkImage(file, 400)); } catch { toast('No se pudo leer la imagen'); }
});
$('#coverClear').addEventListener('click', () => setCover(''));

function shrinkImage(file, maxSide) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = rej; img.src = url;
  });
}

/* ---------- Búsqueda por ISBN ---------- */
async function fetchJson(url, ms = 9000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
async function fromGoogle(isbn) {
  const j = await fetchJson(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`);
  const v = j.items && j.items[0] && j.items[0].volumeInfo; if (!v) return null;
  const img = v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail);
  return {
    title: [v.title, v.subtitle].filter(Boolean).join(': '), authors: (v.authors || []).join(', '),
    publisher: v.publisher || '', year: (v.publishedDate || '').slice(0, 4), pages: v.pageCount || '',
    genre: (v.categories || [])[0] || '', cover: img ? img.replace(/^http:/, 'https:').replace('&edge=curl', '') : '',
  };
}
async function fromOpenLibrary(isbn) {
  const j = await fetchJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  const v = j[`ISBN:${isbn}`]; if (!v) return null;
  const y = (v.publish_date || '').match(/\d{4}/);
  return {
    title: [v.title, v.subtitle].filter(Boolean).join(': '), authors: (v.authors || []).map(a => a.name).join(', '),
    publisher: (v.publishers || []).map(p => p.name).join(', '), year: y ? y[0] : '', pages: v.number_of_pages || '',
    genre: '', cover: (v.cover && (v.cover.medium || v.cover.large)) || '',
  };
}
async function lookupIsbn(raw) {
  let isbn = cleanIsbn(raw);
  if (isbn.length === 10) isbn = isbn10to13(isbn);
  if (!validIsbn13(isbn)) { $('#isbnMsg').textContent = 'Ese número no parece un ISBN válido (13 cifras, empieza por 978 o 979).'; return; }
  const dup = books.find(b => cleanIsbn(b.isbn) === isbn);
  if (dup) { toast('Ya tienes este libro'); openEdit(dup, false); return; }
  if (!navigator.onLine) { $('#isbnMsg').textContent = 'Sin conexión: lo añadimos a mano con el ISBN.'; openEdit({ isbn }, true); return; }
  $('#isbnMsg').textContent = 'Buscando…';
  const results = await Promise.allSettled([fromGoogle(isbn), fromOpenLibrary(isbn)]);
  const [g, o] = results.map(r => (r.status === 'fulfilled' ? r.value : null));
  $('#isbnMsg').textContent = '';
  if (!g && !o) { toast('No lo he encontrado. Rellena los datos a mano.', 3500); openEdit({ isbn }, true); return; }
  // Combina: Google suele tener mejores datos de libros en español; Open Library completa huecos.
  const m = { ...(o || {}) };
  for (const [k, v] of Object.entries(g || {})) if (v) m[k] = v;
  if (!m.cover && o && o.cover) m.cover = o.cover;
  if (!m.cover) m.cover = `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false`;
  openEdit({ ...m, isbn }, true);
}

$('#isbnForm').addEventListener('submit', e => { e.preventDefault(); lookupIsbn($('#isbnInput').value); });

/* ---------- Escáner de códigos de barras ---------- */
let scanStop = null;
async function startScan() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('Este navegador no permite usar la cámara. Escribe el ISBN.', 3500); return;
  }
  closeAll();
  $('#dlgScan').showModal();
  $('#scanHint').textContent = 'Apunta al código de barras de la contraportada';
  const video = $('#video');
  const done = code => {
    const c = cleanIsbn(code);
    if (!/^97[89]\d{10}$/.test(c) || !validIsbn13(c)) { $('#scanHint').textContent = 'Ese código no es un ISBN. Busca el que empieza por 978 o 979.'; return false; }
    if (navigator.vibrate) navigator.vibrate(80);
    stopScan();
    $('#dlgAdd').showModal();
    $('#isbnInput').value = c;
    lookupIsbn(c);
    return true;
  };
  try {
    if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('ean_13')) {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      video.srcObject = stream; await video.play();
      const det = new BarcodeDetector({ formats: ['ean_13'] });
      let alive = true;
      scanStop = () => { alive = false; stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
      const loop = async () => {
        if (!alive) return;
        try { const r = await det.detect(video); if (r[0] && done(r[0].rawValue)) return; } catch {}
        setTimeout(loop, 150);
      };
      loop();
    } else {
      const hints = new Map();
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13]);
      hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
      const reader = new ZXing.BrowserMultiFormatReader(hints, 200);
      scanStop = () => reader.reset();
      await reader.decodeFromConstraints({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false }, video,
        res => { if (res) done(res.getText()); });
    }
  } catch (err) {
    stopScan();
    toast(err && err.name === 'NotAllowedError'
      ? 'Sin permiso para la cámara. Actívalo en Ajustes › Safari › Cámara.'
      : 'No se pudo abrir la cámara. Escribe el ISBN.', 4000);
    $('#dlgAdd').showModal();
  }
}
function stopScan() {
  if (scanStop) { try { scanStop(); } catch {} scanStop = null; }
  if ($('#dlgScan').open) $('#dlgScan').close();
}
$('#btnScan').addEventListener('click', startScan);
$('#btnScanClose').addEventListener('click', () => { stopScan(); $('#dlgAdd').showModal(); });
$('#dlgScan').addEventListener('cancel', () => stopScan());

/* ---------- Copia de seguridad ---------- */
async function shareOrDownload(text, name, type) {
  const blob = new Blob([text], { type });
  const file = new File([blob], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return true;
}
const today = () => new Date().toISOString().slice(0, 10);

$('#btnExport').addEventListener('click', async () => {
  const data = JSON.stringify({ app: 'mi-biblioteca', version: 1, exportedAt: new Date().toISOString(), books }, null, 1);
  if (await shareOrDownload(data, `biblioteca-${today()}.json`, 'application/json')) {
    localStorage.setItem('lastBackup', Date.now()); updateMenu();
  }
});
$('#btnCsv').addEventListener('click', () => {
  const cols = ['title', 'authors', 'isbn', 'publisher', 'year', 'pages', 'genre', 'location', 'status', 'lentTo', 'rating', 'notes'];
  const head = ['Título', 'Autor(es)', 'ISBN', 'Editorial', 'Año', 'Páginas', 'Género', 'Ubicación', 'Estado', 'Prestado a', 'Valoración', 'Notas'];
  const q = v => `"${(v ?? '').toString().replace(/"/g, '""')}"`;
  const rows = [head.map(q).join(';'), ...books.map(b => cols.map(c => q(c === 'status' ? STATUS[b[c]] : c === 'isbn' && b.isbn ? '\t' + b.isbn : b[c])).join(';'))];
  shareOrDownload('﻿' + rows.join('\r\n'), `biblioteca-${today()}.csv`, 'text/csv');
});
$('#importFile').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const j = JSON.parse(await file.text());
    const list = Array.isArray(j) ? j : j.books;
    if (!Array.isArray(list)) throw new Error('formato');
    const clean = list.filter(b => b && b.title).map(b => ({ ...b, id: b.id || uid(), addedAt: b.addedAt || Date.now(), status: b.status || 'pendiente' }));
    const ids = new Set(books.map(b => b.id));
    const nuevos = clean.filter(b => !ids.has(b.id)).length;
    if (!confirm(`La copia tiene ${clean.length} libros (${nuevos} nuevos, ${clean.length - nuevos} ya existentes que se actualizarán). ¿Importar?`)) return;
    await DB.putMany(clean);
    books = await DB.all();
    closeAll(); render();
    toast(`Importados ${clean.length} libros ✓`);
  } catch { toast('El archivo no es una copia válida', 3500); }
});

function updateMenu() {
  const leidos = books.filter(b => b.status === 'leido').length, prest = books.filter(b => b.lentTo).length;
  $('#stats').textContent = `${books.length} libros · ${leidos} leídos · ${prest} prestados`;
  const lb = +localStorage.getItem('lastBackup');
  $('#lastBackup').textContent = lb
    ? `Última copia: ${new Date(lb).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}`
    : 'Aún no has hecho ninguna copia. Guárdala en Archivos › iCloud Drive para no perder tus datos.';
}

/* ---------- Navegación ---------- */
function closeAll() { document.querySelectorAll('dialog[open]').forEach(d => d.close()); }
document.addEventListener('click', e => {
  if (e.target.matches('[data-close]')) e.target.closest('dialog').close();
  if (e.target.tagName === 'DIALOG' && e.target.classList.contains('sheet') && !e.target.classList.contains('full')) e.target.close();
});
$('#btnAdd').addEventListener('click', () => { $('#isbnInput').value = ''; $('#isbnMsg').textContent = ''; $('#dlgAdd').showModal(); });
$('#btnManual').addEventListener('click', () => openEdit({ isbn: cleanIsbn($('#isbnInput').value) }, true));
$('#btnMenu').addEventListener('click', () => { updateMenu(); $('#dlgMenu').showModal(); });
$('#list').addEventListener('click', e => {
  const li = e.target.closest('.book'); if (!li) return;
  openEdit(books.find(b => b.id === li.dataset.id), false);
});
['#q', '#fStatus', '#fLoc', '#fSort'].forEach(s => $(s).addEventListener('input', render));
$('#fSort').value = localStorage.getItem('sort') || 'added';
$('#fSort').addEventListener('change', () => localStorage.setItem('sort', $('#fSort').value));

/* ---------- Arranque ---------- */
(async () => {
  await DB.open();
  books = await DB.all();
  render();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
