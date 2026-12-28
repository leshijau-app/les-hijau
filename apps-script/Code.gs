/**
 * Les Hijau — back end (Google Apps Script)
 * ------------------------------------------------------------
 * Satpam dan kurir di antara aplikasi (HP/web) dan Google Sheet.
 *  - Cek token: setiap permintaan wajib membawa token yang benar.
 *  - Kunci antrean: hanya satu penulis pada satu waktu (LockService).
 *  - Gabung data: edit paling baru (updatedAt) yang menang.
 *  - Hapus = beri tanda (kolom deleted), baris tidak dibuang.
 *  - Bukti pembayaran disimpan di Google Drive.
 *
 * Token TIDAK disimpan di Sheet atau di kode, tetapi di
 * Project Settings > Script Properties:
 *   OWNER_TOKEN  : token rahasia Owner (wajib, isi sendiri)
 *   FOLDER_ID    : (opsional) id folder Drive untuk bukti bayar
 * Token guru dibuat dari aplikasi (menu Akun) dan disimpan di sini
 * dalam bentuk hash.
 */

var VERSION = 1;

// Kolom yang mudah dibaca untuk setiap tab. Kolom teknis selalu di depan:
// key | updatedAt | deleted | updatedBy | syncedAt | json
var TABS = {
  murid:  ['induk', 'nama', 'kat', 'lokasi', 'sekolah', 'kelas', 'ortu', 'hp', 'tarif', 'guru_nama', 'status', 'masuk'],
  guru:   ['nama', 'hp', 'kat', 'lokasi', 'mapel', 'honor', 'status'],
  bayar:  ['per', 'tgl', 'murid_nama', 'tipe', 'spp', 'daftar', 'buku', 'lain', 'total', 'metode', 'petugas', 'ket', 'bukti'],
  keluar: ['per', 'tgl', 'kat', 'jml', 'ket', 'guru_nama', 'lokasi'],
  config: []
};
var TECH = ['key', 'updatedAt', 'deleted', 'updatedBy', 'syncedAt', 'json'];

/* ---------------- entry points ---------------- */

function doGet() {
  return out_({ ok: true, app: 'Les Hijau', version: VERSION });
}

function doPost(e) {
  var res;
  try {
    var req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    res = handle_(req);
  } catch (err) {
    res = { ok: false, error: 'server', message: String(err && err.message || err) };
  }
  return out_(res);
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  var user = auth_(req.token);
  if (!user) return { ok: false, error: 'token', message: 'Token salah atau akun dinonaktifkan.' };
  switch (req.action) {
    case 'whoami': return { ok: true, user: publicUser_(user), now: Date.now() };
    case 'sync':   return sync_(user, req);
    case 'upload': return upload_(user, req);
    case 'getfile':return getFile_(user, req);
    case 'users':  return users_(user, req);
    default:       return { ok: false, error: 'action', message: 'Aksi tidak dikenal.' };
  }
}

/* ---------------- auth & users ---------------- */

function props_() { return PropertiesService.getScriptProperties(); }

function hash_(s) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8);
  return raw.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

function auth_(token) {
  if (!token || String(token).length < 8) return null;
  var p = props_();
  var owner = p.getProperty('OWNER_TOKEN');
  if (owner && token === owner) return { id: 'owner', role: 'owner', nama: 'Owner', admin: true, guruId: '' };
  var id = p.getProperty('H_' + hash_(token));
  if (!id) return null;
  var u = JSON.parse(p.getProperty('USER_' + id) || 'null');
  if (!u || u.status === 'nonaktif') return null;
  u.role = 'guru';
  return u;
}

function publicUser_(u) {
  return { id: u.id, role: u.role, nama: u.nama, admin: !!u.admin, guruId: u.guruId || '' };
}

function newToken_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 24);
}

function users_(user, req) {
  if (user.role !== 'owner') return { ok: false, error: 'forbidden', message: 'Hanya Owner.' };
  var p = props_();
  var op = req.op || 'list';
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (op === 'create' || op === 'reset') {
      var id = op === 'create' ? 'u' + Date.now().toString(36) : req.id;
      var u = op === 'create'
        ? { id: id, nama: String(req.nama || '').slice(0, 80), guruId: req.guruId || '', admin: !!req.admin, status: 'aktif' }
        : JSON.parse(p.getProperty('USER_' + id) || 'null');
      if (!u) return { ok: false, error: 'notfound' };
      if (u.hash) p.deleteProperty('H_' + u.hash);
      var token = newToken_();
      u.hash = hash_(token);
      p.setProperty('USER_' + id, JSON.stringify(u));
      p.setProperty('H_' + u.hash, id);
      return { ok: true, user: strip_(u), token: token };
    }
    if (op === 'update') {
      var cur = JSON.parse(p.getProperty('USER_' + req.id) || 'null');
      if (!cur) return { ok: false, error: 'notfound' };
      ['nama', 'guruId', 'admin', 'status'].forEach(function (k) { if (k in req) cur[k] = req[k]; });
      p.setProperty('USER_' + req.id, JSON.stringify(cur));
      return { ok: true, user: strip_(cur) };
    }
    if (op === 'delete') {
      var d = JSON.parse(p.getProperty('USER_' + req.id) || 'null');
      if (d && d.hash) p.deleteProperty('H_' + d.hash);
      p.deleteProperty('USER_' + req.id);
      return { ok: true };
    }
    var all = p.getProperties(), list = [];
    Object.keys(all).forEach(function (k) { if (k.indexOf('USER_') === 0) list.push(strip_(JSON.parse(all[k]))); });
    return { ok: true, users: list };
  } finally {
    lock.releaseLock();
  }
}

function strip_(u) { return { id: u.id, nama: u.nama, guruId: u.guruId || '', admin: !!u.admin, status: u.status || 'aktif' }; }

/* ---------------- sheet helpers ---------------- */

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function tab_(col) {
  var ss = ss_();
  var sh = ss.getSheetByName(col);
  var header = TECH.concat(TABS[col] || []);
  if (!sh) {
    sh = ss.insertSheet(col);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

// Membaca seluruh tab menjadi peta key -> {row, updatedAt, deleted, syncedAt, data}
function readTab_(col) {
  var sh = tab_(col);
  var last = sh.getLastRow();
  var map = {};
  if (last < 2) return { sh: sh, map: map, last: last };
  var vals = sh.getRange(2, 1, last - 1, TECH.length).getValues();
  for (var i = 0; i < vals.length; i++) {
    var v = vals[i];
    if (!v[0]) continue;
    var data = {};
    try { data = JSON.parse(v[5] || '{}'); } catch (e) {}
    map[v[0]] = { row: i + 2, updatedAt: Number(v[1]) || 0, deleted: v[2] === true || v[2] === 'TRUE', updatedBy: v[3], syncedAt: Number(v[4]) || 0, data: data };
  }
  return { sh: sh, map: map, last: last };
}

function readable_(col, data, view) {
  return (TABS[col] || []).map(function (f) {
    var v = (view && f in view) ? view[f] : data[f];
    if (Array.isArray(v)) v = v.map(function (x) { return typeof x === 'object' ? (x.n || '') : x; }).join(', ');
    if (v && typeof v === 'object') v = v.url || v.name || JSON.stringify(v);
    return v === undefined || v === null ? '' : v;
  });
}

/* ---------------- permissions ---------------- */

function canWrite_(user, col) {
  if (user.role === 'owner') return true;
  if (user.admin) return col !== 'config';
  return false; // guru biasa hanya membaca
}

// Untuk guru biasa: hanya murid yang ia ajar, pembayaran murid itu, dan honornya sendiri.
function visibleFilter_(user, tabs) {
  if (user.role === 'owner' || user.admin) return null;
  var mine = {};
  Object.keys(tabs.murid.map).forEach(function (k) { if (tabs.murid.map[k].data.guru === user.guruId) mine[k] = true; });
  return {
    murid: function (k, r) { return mine[k]; },
    guru: function (k, r) { return k === user.guruId; },
    bayar: function (k, r) { return mine[r.data.sid]; },
    keluar: function (k, r) { return r.data.guru === user.guruId; },
    config: function () { return true; }
  };
}

/* ---------------- sync ---------------- */

function sync_(user, req) {
  var since = Number(req.since) || 0;
  var changes = req.changes || [];
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    var now = Date.now();
    var tabs = {};
    Object.keys(TABS).forEach(function (c) { tabs[c] = readTab_(c); });
    var accepted = [], conflicts = [], rejected = [];
    var appends = {};

    changes.forEach(function (ch) {
      var col = ch.col;
      if (!TABS.hasOwnProperty(col) || !ch.id) { rejected.push(col + '/' + ch.id); return; }
      if (!canWrite_(user, col)) { rejected.push(col + '/' + ch.id); return; }
      var t = tabs[col], cur = t.map[ch.id];
      var upd = Number(ch.updatedAt) || now;
      if (cur && cur.updatedAt >= upd) { conflicts.push(col + '/' + ch.id); return; } // versi server lebih baru: menang
      var data = ch.data || {};
      var rowVals = [ch.id, upd, !!ch.deleted, user.id, now, JSON.stringify(data)].concat(readable_(col, data, ch.view));
      if (cur && cur.pending) {
        cur.pending.splice.apply(cur.pending, [0, cur.pending.length].concat(rowVals));
      } else if (cur) {
        t.sh.getRange(cur.row, 1, 1, rowVals.length).setValues([rowVals]);
      } else {
        (appends[col] = appends[col] || []).push(rowVals);
        cur = { row: 0, pending: rowVals };
        t.map[ch.id] = cur;
      }
      cur.updatedAt = upd; cur.deleted = !!ch.deleted; cur.syncedAt = now; cur.data = data;
      accepted.push(col + '/' + ch.id);
    });

    Object.keys(appends).forEach(function (col) {
      var rows = appends[col], sh = tabs[col].sh;
      var width = TECH.length + (TABS[col] || []).length;
      rows.forEach(function (r) { while (r.length < width) r.push(''); });
      sh.getRange(sh.getLastRow() + 1, 1, rows.length, width).setValues(rows);
    });

    // Tarik perubahan sejak "since" (memakai jam server, bukan jam HP)
    var filt = visibleFilter_(user, tabs);
    var conflictSet = {};
    conflicts.forEach(function (k) { conflictSet[k] = true; });
    var rowsOut = [];
    Object.keys(tabs).forEach(function (col) {
      var map = tabs[col].map;
      Object.keys(map).forEach(function (k) {
        var r = map[k];
        if (!(r.syncedAt > since || conflictSet[col + '/' + k])) return;
        if (filt && filt[col] && !filt[col](k, r)) return;
        rowsOut.push({ col: col, id: k, updatedAt: r.updatedAt, deleted: r.deleted, data: r.data });
      });
    });

    return { ok: true, now: now, accepted: accepted, conflicts: conflicts, rejected: rejected, rows: rowsOut, user: publicUser_(user) };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- bukti pembayaran (Google Drive) ---------------- */

function folder_(sub) {
  var p = props_();
  var id = p.getProperty('FOLDER_ID');
  var root = null;
  if (id) { try { root = DriveApp.getFolderById(id); } catch (e) { root = null; } }
  if (!root) {
    root = DriveApp.createFolder('Les Hijau - Bukti Pembayaran');
    p.setProperty('FOLDER_ID', root.getId());
  }
  if (!sub) return root;
  var it = root.getFoldersByName(sub);
  return it.hasNext() ? it.next() : root.createFolder(sub);
}

var MAX_BYTES = 8 * 1024 * 1024;
var ALLOWED = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/;

function upload_(user, req) {
  if (!(user.role === 'owner' || user.admin)) return { ok: false, error: 'forbidden', message: 'Hanya Owner atau admin.' };
  var mime = String(req.mime || '');
  if (!ALLOWED.test(mime)) return { ok: false, error: 'type', message: 'Hanya foto atau PDF.' };
  var bytes = Utilities.base64Decode(String(req.data || ''));
  if (!bytes.length || bytes.length > MAX_BYTES) return { ok: false, error: 'size', message: 'File kosong atau lebih dari 8 MB.' };
  var per = /^\d{4}-\d{2}$/.test(req.per || '') ? req.per : Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM');
  var safe = String(req.name || 'bukti').replace(/[^\w .()-]+/g, '_').slice(0, 80);
  var name = per + ' ' + String(req.label || '').replace(/[^\w .()-]+/g, '_').slice(0, 60) + ' - ' + safe;
  var file = folder_(per).createFile(Utilities.newBlob(bytes, mime, name));
  return { ok: true, file: { id: file.getId(), name: name, mime: mime, url: file.getUrl(), size: bytes.length } };
}

function getFile_(user, req) {
  if (!(user.role === 'owner' || user.admin)) return { ok: false, error: 'forbidden', message: 'Hanya Owner atau admin.' };
  var file;
  try { file = DriveApp.getFileById(String(req.id || '')); } catch (e) { return { ok: false, error: 'notfound', message: 'File tidak ditemukan.' }; }
  // Pastikan file berada di folder bukti
  var root = folder_(), ok = false, parents = file.getParents();
  while (parents.hasNext()) {
    var f = parents.next();
    if (f.getId() === root.getId()) { ok = true; break; }
    var gp = f.getParents();
    while (gp.hasNext()) if (gp.next().getId() === root.getId()) ok = true;
  }
  if (!ok) return { ok: false, error: 'forbidden', message: 'File di luar folder bukti.' };
  var blob = file.getBlob();
  return { ok: true, file: { name: file.getName(), mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) } };
}

/* ---------------- setup helper ---------------- */

/** Jalankan sekali dari editor (pilih fungsi setup, klik Run) untuk membuat tab dan folder. */
function setup() {
  Object.keys(TABS).forEach(tab_);
  folder_();
  if (!props_().getProperty('OWNER_TOKEN')) {
    var t = newToken_();
    props_().setProperty('OWNER_TOKEN', t);
    Logger.log('OWNER_TOKEN dibuat: ' + t + '  (simpan baik-baik, ini kunci Owner)');
  } else {
    Logger.log('OWNER_TOKEN sudah ada di Script Properties.');
  }
}
