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
  $('#btnSaveScan').hidden = !scanFlow;
  // Escaneando una estantería: proponemos la misma ubicación que el libro anterior.
  if (isNew && scanFlow && !book.location) f.elements.location.value = localStorage.getItem('lastLoc') || '';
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
  if (!d.title) { f.elements.title.focus(); return; }
  d.isbn = cleanIsbn(d.isbn);
  const book = { ...(editing || { id: uid(), addedAt: Date.now() }), ...d, cover: coverData, updatedAt: Date.now() };
  if (!editing && book.isbn && books.some(b => b.isbn === book.isbn) && !confirm('Ya tienes un libro con este ISBN. ¿Añadirlo igualmente?')) return;
  await DB.put(book);
  const i = books.findIndex(b => b.id === book.id);
  if (i >= 0) books[i] = book; else books.push(book);
  const again = scanFlow && e.submitter && e.submitter.id === 'btnSaveScan';
  if (scanFlow) localStorage.setItem('lastLoc', book.location || '');
  render();
  toast(editing ? 'Cambios guardados' : (again ? `Añadido: ${book.title}` : 'Libro añadido ✓'));
  if (again) startScan(); else $('#dlgEdit').close();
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
  try { openCrop(await shrinkImage(file, 1600)); } catch { toast('No se pudo leer la imagen'); }
});
$('#coverClear').addEventListener('click', () => setCover(''));
// Si la portada encontrada no existe, la quitamos para no guardar un enlace roto.
$('#coverPreview').addEventListener('error', () => { if (!coverData.startsWith('data:')) setCover(''); });

/* ---------- Recorte de portada ---------- */
const crop = { src: '', box: null, w: 0, h: 0 };
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
async function openCrop(src) {
  crop.src = src;
  $('#dlgCrop').showModal();
  await layoutCrop();
}
async function layoutCrop() {
  const img = $('#cropImg');
  const el = await loadImg(crop.src);
  img.src = crop.src;
  const st = $('#cropStage').getBoundingClientRect();
  const k = Math.min((st.width - 32) / el.naturalWidth, (st.height - 32) / el.naturalHeight);
  crop.w = Math.round(el.naturalWidth * k); crop.h = Math.round(el.naturalHeight * k);
  img.style.width = crop.w + 'px'; img.style.height = crop.h + 'px';
  // Recuadro inicial: casi toda la imagen, con un pequeño margen.
  const m = 0.06;
  crop.box = { x: crop.w * m, y: crop.h * m, w: crop.w * (1 - 2 * m), h: crop.h * (1 - 2 * m) };
  drawCropBox();
}
function drawCropBox() {
  const b = crop.box, el = $('#cropBox');
  el.style.left = b.x + 'px'; el.style.top = b.y + 'px'; el.style.width = b.w + 'px'; el.style.height = b.h + 'px';
}
(() => {
  const MIN = 40;
  let drag = null;
  $('#cropBox').addEventListener('pointerdown', e => {
    e.preventDefault();
    drag = { h: e.target.dataset.h || 'move', x: e.clientX, y: e.clientY, b: { ...crop.box } };
    $('#cropBox').setPointerCapture(e.pointerId);
  });
  $('#cropBox').addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y, o = drag.b;
    let { x, y, w, h } = o;
    if (drag.h === 'move') {
      x = Math.max(0, Math.min(crop.w - w, o.x + dx));
      y = Math.max(0, Math.min(crop.h - h, o.y + dy));
    } else {
      let x2 = o.x + o.w, y2 = o.y + o.h;
      if (drag.h.includes('w')) x = Math.max(0, Math.min(x2 - MIN, o.x + dx));
      if (drag.h.includes('e')) x2 = Math.min(crop.w, Math.max(x + MIN, x2 + dx));
      if (drag.h.includes('n')) y = Math.max(0, Math.min(y2 - MIN, o.y + dy));
      if (drag.h.includes('s')) y2 = Math.min(crop.h, Math.max(y + MIN, y2 + dy));
      w = x2 - x; h = y2 - y;
    }
    crop.box = { x, y, w, h };
    drawCropBox();
  });
  const end = () => { drag = null; };
  $('#cropBox').addEventListener('pointerup', end);
  $('#cropBox').addEventListener('pointercancel', end);
})();
// Tocar la portada (si es una foto tuya) permite recortarla otra vez.
$('#coverPreview').addEventListener('click', () => { if (coverData.startsWith('data:')) openCrop(coverData); });
$('#cropCancel').addEventListener('click', () => $('#dlgCrop').close());
$('#cropRotate').addEventListener('click', async () => {
  const el = await loadImg(crop.src);
  const c = document.createElement('canvas');
  c.width = el.naturalHeight; c.height = el.naturalWidth;
  const g = c.getContext('2d');
  g.translate(c.width, 0); g.rotate(Math.PI / 2); g.drawImage(el, 0, 0);
  crop.src = c.toDataURL('image/jpeg', 0.92);
  await layoutCrop();
});
$('#cropOk').addEventListener('click', async () => {
  const el = await loadImg(crop.src);
  const k = el.naturalWidth / crop.w, b = crop.box;
  const sx = b.x * k, sy = b.y * k, sw = b.w * k, sh = b.h * k;
  const out = Math.min(1, 500 / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * out); c.height = Math.round(sh * out);
  c.getContext('2d').drawImage(el, sx, sy, sw, sh, 0, 0, c.width, c.height);
  setCover(c.toDataURL('image/jpeg', 0.82));
  $('#dlgCrop').close();
});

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
  hideNotFound();
  if (!navigator.onLine) { showNotFound(isbn, true); return; }
  $('#isbnMsg').textContent = 'Buscando…';
  const results = await Promise.allSettled([fromGoogle(isbn), fromOpenLibrary(isbn)]);
  const [g, o] = results.map(r => (r.status === 'fulfilled' ? r.value : null));
  $('#isbnMsg').textContent = '';
  if (!g && !o) { showNotFound(isbn, results.every(r => r.status === 'rejected')); return; }
  // Combina: Google suele tener mejores datos de libros en español; Open Library completa huecos.
  const m = { ...(o || {}) };
  for (const [k, v] of Object.entries(g || {})) if (v) m[k] = v;
  if (!m.cover && o && o.cover) m.cover = o.cover;
  if (!m.cover) m.cover = `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false`;
  openEdit({ ...m, isbn }, true);
}

// Cuando no se encuentra el libro: preguntamos si añadirlo a mano o seguir escaneando.
let nfIsbn = '';
function showNotFound(isbn, failed) {
  nfIsbn = isbn;
  $('#nfTitle').textContent = failed ? 'No he podido buscar este libro' : 'No he encontrado este libro';
  $('#nfText').textContent = failed
    ? `No hay conexión o el servicio no responde. ISBN ${isbn}.`
    : `El ISBN ${isbn} no aparece en Google Books ni en Open Library.`;
  $('#nfScan').textContent = scanFlow ? '📷 Seguir escaneando' : '📷 Escanear otro';
  $('#dlgAdd').classList.add('nf-mode');
  if (!$('#dlgAdd').open) $('#dlgAdd').showModal();
  if (navigator.vibrate) navigator.vibrate([60, 80, 60]);
}
function hideNotFound() { $('#dlgAdd').classList.remove('nf-mode'); }
$('#nfManual').addEventListener('click', () => { hideNotFound(); openEdit({ isbn: nfIsbn }, true); });
let skipCode = { c: '', until: 0 };
$('#nfScan').addEventListener('click', () => { skipCode = { c: nfIsbn, until: Date.now() + 6000 }; hideNotFound(); startScan(); });
$('#nfBack').addEventListener('click', () => { hideNotFound(); $('#isbnInput').value = ''; });
$('#dlgAdd').addEventListener('close', hideNotFound);

$('#isbnForm').addEventListener('submit', e => { e.preventDefault(); lookupIsbn($('#isbnInput').value); });

/* ---------- Escáner de códigos de barras ---------- */
// Decodificamos nosotros cada fotograma con ZXing: recortamos la zona del recuadro,
// probamos dos binarizadores y alternamos con el fotograma entero. Así funciona mucho
// mejor en Safari (iPhone), que no tiene BarcodeDetector.
const zx = (() => {
  let reader = null;
  const init = () => {
    if (reader || !window.ZXing) return reader;
    const hints = new Map();
    hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.EAN_13]);
    hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
    reader = new ZXing.MultiFormatReader();
    reader.setHints(hints);
    return reader;
  };
  return canvas => {
    const r = init(); if (!r) return null;
    const src = new ZXing.HTMLCanvasElementLuminanceSource(canvas);
    for (const Bin of [ZXing.HybridBinarizer, ZXing.GlobalHistogramBinarizer]) {
      try { return r.decodeWithState(new ZXing.BinaryBitmap(new Bin(src))).getText(); } catch { r.reset(); }
    }
    return null;
  };
})();
const nativeDetector = (async () => {
  try {
    if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('ean_13'))
      return new BarcodeDetector({ formats: ['ean_13'] });
  } catch {}
  return null;
})();

// Dibuja una zona de una imagen/vídeo en un canvas, limitando el tamaño. rot=true gira 90°.
function grab(src, sw, sh, crop, maxW, rot = false) {
  const [cx, cy, cw, ch] = crop || [0, 0, sw, sh];
  const k = Math.min(1, maxW / cw);
  const w = Math.round(cw * k), h = Math.round(ch * k);
  const c = document.createElement('canvas');
  c.width = rot ? h : w; c.height = rot ? w : h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (rot) { g.translate(h, 0); g.rotate(Math.PI / 2); }
  g.drawImage(src, cx, cy, cw, ch, 0, 0, w, h);
  return c;
}

function acceptCode(code) {
  const c = cleanIsbn(code);
  if (!/^97[89]\d{10}$/.test(c) || !validIsbn13(c)) {
    $('#scanHint').textContent = 'Ese código no es un ISBN. Busca el que empieza por 978 o 979.';
    return false;
  }
  // Tras «Seguir escaneando» la cámara aún apunta al libro no encontrado: lo ignoramos unos segundos.
  if (skipCode.c === c && Date.now() < skipCode.until) return false;
  // Si ya lo tienes, lo avisamos y seguimos escaneando (útil al pasar una estantería entera).
  const dup = books.find(b => cleanIsbn(b.isbn) === c);
  if (dup && $('#dlgScan').open) {
    if (acceptCode.lastDup !== c && navigator.vibrate) navigator.vibrate([40, 60, 40]);
    acceptCode.lastDup = c;
    $('#scanHint').textContent = `✓ Ya lo tienes: «${dup.title}». Escanea el siguiente.`;
    return false;
  }
  if (navigator.vibrate) navigator.vibrate(80);
  scanFlow = true;
  stopScan();
  if (!$('#dlgAdd').open) $('#dlgAdd').showModal();
  $('#isbnInput').value = c;
  lookupIsbn(c);
  return true;
}

let scanStop = null;
let camStream = null;   // la cámara sigue encendida mientras se escanean varios libros seguidos
let scanFlow = false;   // true si el libro actual viene del escáner
function releaseCamera() {
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  camStream = null;
  $('#video').srcObject = null;
}
async function startScan() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $('#photoFile').click(); return; }
  closeAll();
  $('#dlgScan').showModal();
  const hint = $('#scanHint');
  hint.textContent = 'Pon el código de barras dentro del recuadro, a un palmo del móvil';
  const video = $('#video');
  let alive = true, timer;
  scanStop = () => { alive = false; clearTimeout(timer); };
  try {
    const live = camStream && camStream.getVideoTracks().some(t => t.readyState === 'live');
    if (live) {
      if (video.srcObject !== camStream) video.srcObject = camStream;
      await video.play();
    } else {
    releaseCamera();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    if (!alive) { stream.getTracks().forEach(t => t.stop()); return; }
    camStream = stream;
    video.srcObject = stream;
    await video.play();
    // Enfoque continuo y algo de zoom: en los iPhone Pro la cámara no enfoca de cerca,
    // así que con zoom se puede alejar el libro y que salga nítido.
    const track = stream.getVideoTracks()[0];
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    const adv = {};
    if (caps.focusMode && caps.focusMode.includes('continuous')) adv.focusMode = 'continuous';
    if (caps.zoom && caps.zoom.max >= 1.5) adv.zoom = Math.min(2, caps.zoom.max);
    if (Object.keys(adv).length) track.applyConstraints({ advanced: [adv] }).catch(() => {});
    }
  } catch (err) {
    stopScan(true);
    if (err && err.name === 'NotAllowedError') toast('Sin permiso para la cámara. Actívalo en Ajustes › Safari › Cámara, o usa «Hacer foto».', 5000);
    else toast('No se pudo abrir la cámara. Prueba «Hacer foto» o escribe el ISBN.', 4000);
    $('#dlgAdd').showModal();
    return;
  }
  const det = await nativeDetector;
  const started = Date.now();
  let n = 0;
  const tick = async () => {
    if (!alive) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    if (vw && vh) {
      let code = null;
      try {
        if (det) {
          const r = await det.detect(video); code = r[0] && r[0].rawValue;
        } else {
          // Fotograma par: franja central a resolución completa. Impar: imagen entera reducida.
          const band = [Math.round(vw * 0.05), Math.round(vh * 0.3), Math.round(vw * 0.9), Math.round(vh * 0.4)];
          code = zx(n % 2 === 0 ? grab(video, vw, vh, band, 1400) : grab(video, vw, vh, null, 1000));
        }
      } catch {}
      n++;
      if (code && acceptCode(code)) return;
      if (Date.now() - started > 12000 && !hint.dataset.slow) {
        hint.dataset.slow = 1;
        hint.textContent = '¿No lo lee? Aleja un poco el libro para que enfoque, o pulsa «Hacer foto».';
      }
    }
    timer = setTimeout(tick, 60);
  };
  delete hint.dataset.slow;
  tick();
}
function stopScan(release = false) {
  if (scanStop) { try { scanStop(); } catch {} scanStop = null; }
  if (release) releaseCamera();
  if ($('#dlgScan').open) $('#dlgScan').close();
}
// Al salir del flujo de escaneo (cerrar el formulario o la hoja de añadir), apagamos la cámara.
for (const id of ['#dlgEdit', '#dlgAdd']) $(id).addEventListener('close', () => {
  if (!$('#dlgScan').open && !$('#dlgEdit').open && !$('#dlgAdd').open) { releaseCamera(); scanFlow = false; }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if ($('#dlgScan').open) { stopScan(true); $('#dlgAdd').showModal(); } else releaseCamera(); }
});

// Leer el código desde una foto: la cámara de fotos enfoca y tiene mucha más resolución.
async function decodePhoto(file) {
  const img = await new Promise((res, rej) => {
    const i = new Image(), u = URL.createObjectURL(file);
    i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = rej; i.src = u;
  });
  const w = img.naturalWidth, h = img.naturalHeight;
  const det = await nativeDetector;
  if (det) { try { const r = await det.detect(img); if (r[0]) return r[0].rawValue; } catch {} }
  for (const max of [1600, 1000, 2400]) {
    for (const rot of [false, true]) {
      const code = zx(grab(img, w, h, null, max, rot));
      if (code) return code;
    }
  }
  // Por si el código ocupa poco en la foto: probamos tres franjas horizontales a más resolución.
  for (let y = 0; y < 3; y++) {
    const code = zx(grab(img, w, h, [0, Math.round(h * y * 0.3), w, Math.round(h * 0.4)], 2000));
    if (code) return code;
  }
  return null;
}
$('#photoFile').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  stopScan();
  if (!$('#dlgAdd').open) $('#dlgAdd').showModal();
  $('#isbnMsg').textContent = 'Leyendo el código de la foto…';
  let code = null;
  try { code = await decodePhoto(file); } catch {}
  if (code && /^97[89]/.test(cleanIsbn(code))) { acceptCode(code); return; }
  $('#isbnMsg').textContent = 'No he podido leer el código en la foto. Prueba otra más cerca y bien iluminada, o escribe el número.';
});

$('#btnScan').addEventListener('click', startScan);
$('#btnScanClose').addEventListener('click', () => { stopScan(true); $('#dlgAdd').showModal(); });
$('#btnScanPhoto').addEventListener('click', () => $('#photoFile').click());
$('#dlgScan').addEventListener('cancel', () => stopScan(true));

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
$('#btnAdd').addEventListener('click', () => { scanFlow = false; releaseCamera(); $('#isbnInput').value = ''; $('#isbnMsg').textContent = ''; $('#dlgAdd').showModal(); });
$('#btnManual').addEventListener('click', () => (scanFlow = false, openEdit({ isbn: cleanIsbn($('#isbnInput').value) }, true)));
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
