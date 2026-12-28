/*
 * Les Hijau — penyimpanan lokal + sinkronisasi (offline-first)
 * ------------------------------------------------------------
 * 1. Simpan lokal dulu: semua baca/tulis ke IndexedDB di perangkat.
 * 2. Id unik per catatan: setiap catatan = {col, id, updatedAt, deleted, data}.
 * 3. Edit terakhir menang: server membandingkan updatedAt.
 * 4. Hapus = beri tanda (deleted: true), tidak dibuang.
 * 5. Token sebagai kunci: disimpan di perangkat ini saja, tidak di kode.
 *
 * File ini juga menyediakan window.claude.use('db'|'user'|'downloads')
 * agar kode aplikasi tetap sama seperti versi sebelumnya.
 */
(function () {
  'use strict';
  var K_CONN = 'lh.conn', K_ME = 'lh.me', K_META = 'lh.meta';
  var ls = {
    get: function (k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };

  /* ---------- IndexedDB ---------- */
  var dbp = null;
  function idb() {
    if (!dbp) dbp = new Promise(function (res, rej) {
      var r = indexedDB.open('leshijau', 1);
      r.onupgradeneeded = function () {
        var d = r.result;
        if (!d.objectStoreNames.contains('recs')) d.createObjectStore('recs', { keyPath: 'k' });
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'id' });
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function req2p(rq) { return new Promise(function (res, rej) { rq.onsuccess = function () { res(rq.result); }; rq.onerror = function () { rej(rq.error); }; }); }
  function getAll(store) { return idb().then(function (d) { return req2p(d.transaction(store).objectStore(store).getAll()); }); }
  function putMany(store, items) {
    if (!items.length) return Promise.resolve();
    return idb().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction(store, 'readwrite'), s = t.objectStore(store);
        items.forEach(function (it) { s.put(it); });
        t.oncomplete = res; t.onerror = function () { rej(t.error); };
      });
    });
  }
  function delKey(store, key) { return idb().then(function (d) { return req2p(d.transaction(store, 'readwrite').objectStore(store).delete(key)); }); }
  function clearStore(store) { return idb().then(function (d) { return req2p(d.transaction(store, 'readwrite').objectStore(store).clear()); }); }

  /* ---------- state ---------- */
  var recs = new Map();   // "col/id" -> {k,col,id,data,updatedAt,deleted,dirty}
  var files = new Map();  // bayarId -> {id,blob,name,mime,per,label}
  var colL = {};          // col -> Set(cb)
  var docL = {};          // "col/id" -> Set(cb)
  var statusL = new Set();
  var status = { state: 'idle', last: 0, pending: 0, message: '', step: '', n: 0, total: 0, reason: '', sent: 0, got: 0, started: 0 };
  var syncing = false, again = false, timer = null, ready = null;
  var memOnly = false;

  function conn() { return ls.get(K_CONN); }
  function me() { return ls.get(K_ME); }
  function meta() { return ls.get(K_META) || { since: 0, fullAt: 0 }; }
  function setMeta(m) { ls.set(K_META, m); }

  function pendingCount() { var n = 0; recs.forEach(function (r) { if (r.dirty) n++; }); return n + files.size; }
  function setStatus(patch) {
    for (var k in patch) status[k] = patch[k];
    status.pending = pendingCount();
    statusL.forEach(function (cb) { try { cb(status); } catch (e) {} });
  }

  /* ---------- snapshots ---------- */
  function snapCol(col) {
    var docs = [];
    recs.forEach(function (r) {
      if (r.col === col && !r.deleted) docs.push({ id: r.id, exists: true, data: (function (d) { return function () { return d; }; })(r.data), metadata: { fromCache: false, hasPendingWrites: !!r.dirty } });
    });
    return { docs: docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false, hasPendingWrites: false }, docChanges: function () { return []; } };
  }
  function snapDoc(k) {
    var r = recs.get(k), ok = !!(r && !r.deleted);
    return { id: k.split('/')[1], exists: ok, data: function () { return ok ? r.data : undefined; }, metadata: { fromCache: false, hasPendingWrites: !!(r && r.dirty) } };
  }
  var emitQ = new Set(), emitT = null;
  function emit(cols) {
    cols.forEach(function (c) { emitQ.add(c); });
    if (emitT) return;
    emitT = setTimeout(function () {
      emitT = null;
      var q = Array.from(emitQ); emitQ.clear();
      q.forEach(function (col) {
        (colL[col] || new Set()).forEach(function (cb) { try { cb(snapCol(col)); } catch (e) { console.error(e); } });
        Object.keys(docL).forEach(function (k) {
          if (k.indexOf(col + '/') === 0) docL[k].forEach(function (cb) { try { cb(snapDoc(k)); } catch (e) { console.error(e); } });
        });
      });
    }, 0);
  }

  /* ---------- local writes ---------- */
  function write(col, id, data, deleted) {
    var k = col + '/' + id, cur = recs.get(k);
    var now = Date.now();
    var upd = cur && cur.updatedAt >= now ? cur.updatedAt + 1 : now;
    var r = { k: k, col: col, id: id, data: data || (cur && cur.data) || {}, updatedAt: upd, deleted: !!deleted, dirty: 1 };
    recs.set(k, r);
    emit([col]);
    setStatus({});
    var p = memOnly ? Promise.resolve() : putMany('recs', [r]);
    schedule(2500);
    return p;
  }
  function merge(a, b) {
    var o = Object.assign({}, a || {});
    Object.keys(b || {}).forEach(function (k) {
      var v = b[k];
      o[k] = v && typeof v === 'object' && !Array.isArray(v) && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) ? merge(o[k], v) : v;
    });
    return o;
  }

  /* ---------- server ---------- */
  function call(action, payload) {
    var c = conn();
    if (!c || !c.url || !c.token) return Promise.reject(new Error('Belum masuk.'));
    var body = Object.assign({ token: c.token, action: action }, payload || {});
    return fetch(c.url, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { if (!r.ok) throw new Error('Server menjawab ' + r.status); return r.text(); })
      .then(function (t) {
        var j; try { j = JSON.parse(t); } catch (e) { throw new Error('Jawaban server tidak dikenali. Periksa alamat Apps Script.'); }
        if (!j.ok && j.error === 'token') { var e2 = new Error(j.message || 'Token ditolak.'); e2.code = 'token'; throw e2; }
        return j;
      });
  }

  function viewFor(r) {
    var d = r.data || {}, v = {};
    var name = function (col, id) { var x = recs.get(col + '/' + id); return x && x.data ? x.data.nama || '' : ''; };
    if (r.col === 'bayar') {
      var buku = (d.buku || []).reduce(function (a, b) { return a + (+b.h || 0); }, 0);
      v.murid_nama = name('murid', d.sid);
      v.buku = (d.buku || []).map(function (b) { return b.n; }).join(', ');
      v.total = d.tipe === 'bayar' ? (+d.spp || 0) + (+d.daftar || 0) + buku + (+d.lain || 0) : 0;
      v.bukti = d.bukti && d.bukti.url ? d.bukti.url : '';
    }
    if (r.col === 'murid') v.guru_nama = name('guru', d.guru);
    if (r.col === 'keluar') v.guru_nama = name('guru', d.guru);
    return v;
  }

  function b64(blob) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(String(fr.result).split(',')[1] || ''); };
      fr.onerror = function () { rej(fr.error); };
      fr.readAsDataURL(blob);
    });
  }

  function schedule(ms, reason) {
    clearTimeout(timer);
    timer = setTimeout(function () { sync({ reason: reason || 'auto' }); }, ms || 0);
  }

  function sync(opts) {
    opts = opts || {};
    var c = conn();
    if (!c) { setStatus({ state: 'login' }); return Promise.resolve(); }
    if (!navigator.onLine) { setStatus({ state: 'offline', step: '', reason: opts.reason || 'auto' }); return Promise.resolve(); }
    if (syncing) { again = true; return Promise.resolve(); }
    syncing = true;
    setStatus({ state: 'sync', message: '', step: 'prepare', n: 0, total: 0, reason: opts.reason || 'auto', started: Date.now() });
    var m = meta();
    var full = opts.full || !m.since || Date.now() - (m.fullAt || 0) > 12 * 3600 * 1000;
    var changedCols = new Set();

    var uploads = Promise.resolve();
    var fl = Array.from(files.values());
    fl.forEach(function (f, i) {
      uploads = uploads.then(function () {
        setStatus({ step: 'upload', n: i + 1, total: fl.length });
        var k = 'bayar/' + f.id, rec = recs.get(k);
        if (!rec || rec.deleted) { files.delete(f.id); return delKey('files', f.id); }
        return b64(f.blob).then(function (data) {
          return call('upload', { mime: f.mime, name: f.name, per: f.per, label: f.label, data: data });
        }).then(function (res) {
          if (!res.ok) throw new Error(res.message || 'Gagal mengunggah bukti.');
          var cur = recs.get(k);
          var nd = Object.assign({}, cur.data, { bukti: { id: res.file.id, name: res.file.name, mime: res.file.mime, url: res.file.url } });
          files.delete(f.id);
          return delKey('files', f.id).then(function () { return write('bayar', f.id, nd, cur.deleted); });
        });
      });
    });

    return uploads.then(function () {
      var dirty = [];
      recs.forEach(function (r) { if (r.dirty) dirty.push(r); });
      var sent = {};
      dirty.forEach(function (r) { sent[r.k] = r.updatedAt; });
      setStatus({ step: dirty.length ? 'send' : 'pull', n: dirty.length, total: dirty.length });
      return call('sync', {
        since: full ? 0 : m.since,
        changes: dirty.map(function (r) { return { col: r.col, id: r.id, updatedAt: r.updatedAt, deleted: r.deleted, data: r.data, view: viewFor(r) }; })
      }).then(function (res) {
        if (!res.ok) throw new Error(res.message || 'Sinkronisasi gagal.');
        var touched = [];
        (res.accepted || []).concat(res.rejected || []).forEach(function (k) {
          var r = recs.get(k);
          if (r && r.updatedAt === sent[k]) { r.dirty = 0; touched.push(r); }
        });
        var seen = {}, got = 0;
        (res.rows || []).forEach(function (row) {
          var k = row.col + '/' + row.id;
          seen[k] = true;
          var cur = recs.get(k);
          if (cur && cur.dirty && cur.updatedAt > row.updatedAt) return;
          var nr = { k: k, col: row.col, id: row.id, data: row.data || {}, updatedAt: row.updatedAt, deleted: !!row.deleted, dirty: 0 };
          if (!cur || cur.updatedAt !== row.updatedAt) got++;
          recs.set(k, nr); touched.push(nr); changedCols.add(row.col);
        });
        var removed = [];
        if (full) {
          // catatan yang tidak lagi boleh dilihat (mis. murid pindah guru) dibuang dari perangkat ini
          recs.forEach(function (r, k) { if (!seen[k] && !r.dirty) { removed.push(k); changedCols.add(r.col); } });
          removed.forEach(function (k) { recs.delete(k); });
        }
        if ((res.rejected || []).length) changedCols.add('murid');
        if (res.user) {
          var old = me();
          ls.set(K_ME, res.user);
          if (!old || old.role !== res.user.role || old.admin !== res.user.admin || old.guruId !== res.user.guruId) window.dispatchEvent(new Event('lh:user'));
        }
        setMeta({ since: res.now, fullAt: full ? Date.now() : m.fullAt || 0 });
        emit(Array.from(changedCols));
        var p = memOnly ? Promise.resolve() : putMany('recs', touched);
        return p.then(function () {
          return Promise.all(removed.map(function (k) { return memOnly ? null : delKey('recs', k); }));
        }).then(function () {
          setStatus({ state: 'idle', step: '', last: Date.now(), sent: (res.accepted || []).length + fl.length, got: got, message: (res.rejected || []).length ? (res.rejected.length + ' perubahan ditolak karena hak akses.') : '' });
        });
      });
    }).catch(function (e) {
      if (e && e.code === 'token') setStatus({ state: 'error', step: '', message: 'Token ditolak. Masuk ulang di menu Akun saya.' });
      else setStatus({ state: navigator.onLine ? 'error' : 'offline', step: '', message: String(e && e.message || e) });
    }).then(function () {
      syncing = false;
      if (again) { again = false; schedule(500); }
    });
  }

  /* ---------- files (bukti pembayaran) ---------- */
  function compress(file) {
    if (!/^image\//.test(file.type) || /heic|heif/.test(file.type) || !window.createImageBitmap) return Promise.resolve(file);
    return createImageBitmap(file).then(function (bmp) {
      var max = 1600, s = Math.min(1, max / Math.max(bmp.width, bmp.height));
      var cv = document.createElement('canvas');
      cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s);
      cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      return new Promise(function (res) { cv.toBlob(function (b) { res(b && b.size < file.size ? b : file); }, 'image/jpeg', 0.82); });
    }).catch(function () { return file; });
  }

  function putFile(bayarId, file, info) {
    if (!/^image\/|^application\/pdf$/.test(file.type)) return Promise.reject(new Error('Hanya foto atau PDF.'));
    return compress(file).then(function (blob) {
      if (blob.size > 8 * 1024 * 1024) throw new Error('File lebih dari 8 MB.');
      var isJpg = blob !== file;
      var name = isJpg ? (file.name || 'bukti').replace(/\.\w+$/, '') + '.jpg' : (file.name || 'bukti');
      var f = { id: bayarId, blob: blob, name: name, mime: isJpg ? 'image/jpeg' : file.type, per: (info && info.per) || '', label: (info && info.label) || '' };
      files.set(bayarId, f);
      setStatus({});
      return (memOnly ? Promise.resolve() : putMany('files', [f])).then(function () { schedule(1500); return f; });
    });
  }

  function openFile(id) {
    return call('getfile', { id: id }).then(function (res) {
      if (!res.ok) throw new Error(res.message || 'Gagal membuka file.');
      var bin = atob(res.file.data), u8 = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return { name: res.file.name, mime: res.file.mime, blob: new Blob([u8], { type: res.file.mime }) };
    });
  }
  function localFile(id) { return files.get(id) || null; }

  /* ---------- login ---------- */
  function login(url, token) {
    url = String(url || '').trim(); token = String(token || '').trim();
    if (!/^https?:\/\//.test(url)) return Promise.reject(new Error('Alamat server harus diawali https://'));
    var prev = conn();
    ls.set(K_CONN, { url: url, token: token });
    return call('whoami').then(function (res) {
      var old = me();
      var switching = !prev || prev.url !== url || !old || old.id !== res.user.id;
      ls.set(K_ME, res.user);
      var p = Promise.resolve();
      if (switching) {
        recs.clear(); files.clear(); setMeta({ since: 0, fullAt: 0 });
        p = memOnly ? p : Promise.all([clearStore('recs'), clearStore('files')]);
        emit(['murid', 'guru', 'bayar', 'keluar', 'config']);
      }
      return p.then(function () { window.dispatchEvent(new Event('lh:user')); return sync({ full: true }); }).then(function () { return res.user; });
    }).catch(function (e) {
      if (prev) ls.set(K_CONN, prev); else ls.del(K_CONN);
      throw e;
    });
  }

  function logout() {
    ls.del(K_CONN); ls.del(K_ME); ls.del(K_META);
    recs.clear(); files.clear();
    var p = memOnly ? Promise.resolve() : Promise.all([clearStore('recs'), clearStore('files')]);
    return p.then(function () { emit(['murid', 'guru', 'bayar', 'keluar', 'config']); setStatus({ state: 'login', last: 0 }); window.dispatchEvent(new Event('lh:user')); });
  }

  function exportAll() {
    var out = { app: 'Les Hijau', exportedAt: new Date().toISOString() };
    recs.forEach(function (r) { if (r.deleted) return; (out[r.col] = out[r.col] || {})[r.id] = r.data; });
    return out;
  }
  function importAll(obj) {
    var n = 0, ps = [];
    ['config', 'guru', 'murid', 'bayar', 'keluar'].forEach(function (col) {
      var m = obj && obj[col];
      if (!m || typeof m !== 'object') return;
      Object.keys(m).forEach(function (id) { if (/^[\w.:@+~-]{1,80}$/.test(id)) { ps.push(write(col, id, m[id], false)); n++; } });
    });
    return Promise.all(ps).then(function () { return n; });
  }

  /* ---------- init ---------- */
  function init() {
    if (ready) return ready;
    ready = (window.indexedDB ? Promise.all([getAll('recs'), getAll('files')]) : Promise.reject(new Error('no idb')))
      .then(function (r) {
        r[0].forEach(function (x) { recs.set(x.k, x); });
        r[1].forEach(function (x) { files.set(x.id, x); });
      }).catch(function () { memOnly = true; })
      .then(function () {
        setStatus({ state: conn() ? 'idle' : 'login' });
        window.addEventListener('online', function () { schedule(300, 'online'); });
        window.addEventListener('offline', function () { setStatus({ state: 'offline', step: '' }); });
        // sinkron otomatis setiap aplikasi/web dibuka lagi (pindah tab, kembali dari aplikasi lain)
        document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && Date.now() - status.last > 15000) schedule(300, 'resume'); });
        // perubahan lokal dikirim cepat; data baru diambil tiap menit
        var lastPend = 0;
        setInterval(function () { var p = pendingCount(); if (p && p !== lastPend && !syncing) schedule(1500, 'auto'); lastPend = p; }, 2000);
        setInterval(function () { if (document.visibilityState === 'visible' && (pendingCount() || Date.now() - status.last > 55000)) sync({ reason: 'auto' }); }, 60000);
        // sinkron otomatis setiap kali web/aplikasi dibuka
        if (conn()) schedule(200, 'open');
      });
    return ready;
  }

  /* ---------- claude-compatible facade used by the app ---------- */
  function docRef(col, id) {
    var k = col + '/' + id;
    return {
      id: id, path: k,
      get: function () { return Promise.resolve(snapDoc(k)); },
      set: function (data) { return write(col, id, JSON.parse(JSON.stringify(data)), false); },
      update: function (part) { var cur = recs.get(k); if (!cur || cur.deleted) return Promise.reject({ code: 'invalid_argument' }); return write(col, id, merge(cur.data, JSON.parse(JSON.stringify(part))), false); },
      delete: function () { var cur = recs.get(k); if (!cur) return Promise.resolve(); return write(col, id, cur.data, true); },
      onSnapshot: function (cb) { (docL[k] = docL[k] || new Set()).add(cb); setTimeout(function () { cb(snapDoc(k)); }, 0); return function () { docL[k].delete(cb); }; }
    };
  }
  var DB = {
    collection: function (col) {
      return {
        path: col,
        doc: function (id) { return docRef(col, id || ('x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6))); },
        get: function () { return Promise.resolve(snapCol(col)); },
        onSnapshot: function (cb) { (colL[col] = colL[col] || new Set()).add(cb); setTimeout(function () { cb(snapCol(col)); }, 0); return function () { colL[col].delete(cb); }; }
      };
    },
    doc: function (path) { var p = String(path).split('/'); return docRef(p[0], p[1]); }
  };
  var USER = {
    me: function () { var u = me() || {}; return Promise.resolve({ id: u.id || null, name: u.nama || '', avatarUrl: '', color: '#0e5b43', email: null, isOwner: u.role === 'owner', canEdit: u.role === 'owner' }); },
    isOwner: function () { return Promise.resolve((me() || {}).role === 'owner'); },
    canEdit: function () { return Promise.resolve((me() || {}).role === 'owner'); },
    can: function () { return Promise.resolve(null); },
    id: function () { return Promise.resolve((me() || {}).id || null); },
    profiles: function (ids) { var o = {}; (ids || []).forEach(function (i) { o[i] = { id: i, name: '' }; }); return Promise.resolve(o); }
  };
  var DL = {
    save: function (o) {
      var blob = o.data instanceof Blob ? o.data : new Blob([o.data], { type: 'application/octet-stream' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = o.filename || 'unduhan';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      return Promise.resolve();
    }
  };

  window.LH = {
    init: init, sync: sync, login: login, logout: logout, call: call,
    conn: conn, me: me, status: function () { return status; },
    onStatus: function (cb) { statusL.add(cb); cb(status); return function () { statusL.delete(cb); }; },
    putFile: putFile, openFile: openFile, localFile: localFile,
    exportAll: exportAll, importAll: importAll, pending: pendingCount
  };
  window.claude = window.claude || {
    use: function (name) {
      return init().then(function () { return name === 'db' ? DB : name === 'user' ? USER : name === 'downloads' ? DL : null; });
    }
  };
})();
