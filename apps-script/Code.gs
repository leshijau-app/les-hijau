/**
 * Les Hijau — back end (Google Apps Script) · versi 2
 * ------------------------------------------------------------
 * Penjaga antara aplikasi (HP/web) dan Google Sheet + Google Drive.
 *  - Masuk dengan username + password. Password disimpan sebagai hash bergaram.
 *  - Setiap permintaan membawa token sesi (dibuat saat masuk, berlaku 30 hari).
 *  - Kunci antrean: satu penulis pada satu waktu (LockService).
 *  - Gabung data: edit paling baru (updatedAt) yang menang.
 *  - Hapus = beri tanda (kolom deleted), baris tidak dibuang.
 *  - Bukti pembayaran dan foto profil disimpan di Google Drive.
 *
 * Script Properties (Project Settings > Script Properties):
 *   OWNER_TOKEN  : kode setup. Dipakai SEKALI untuk membuat akun Owner pertama.
 *   FOLDER_ID    : folder Drive bukti pembayaran (dibuat otomatis).
 *   FOTO_ID      : folder Drive foto profil (dibuat otomatis).
 *   SES_<hash>   : sesi masuk (dibuat otomatis, kedaluwarsa 30 hari).
 * Akun disimpan di tab "akun" pada Sheet (hanya hash password, bukan password).
 */

var VERSION = 2;
var DEFAULT_PW = 'krakatau123';
var SESSION_DAYS = 30;
var PW_ROUNDS = 1000;

// Kolom yang mudah dibaca untuk setiap tab. Kolom teknis selalu di depan:
// key | updatedAt | deleted | updatedBy | syncedAt | json
var TABS = {
  murid:  ['induk', 'nama', 'jk', 'kat', 'lokasi', 'sekolah', 'kelas', 'ortu', 'hp', 'alamat', 'tarif', 'guru_nama', 'status', 'masuk'],
  guru:   ['nama', 'jk', 'hp', 'alamat', 'kat', 'lokasi', 'mapel', 'honor', 'status'],
  bayar:  ['per', 'tgl', 'murid_nama', 'tipe', 'spp', 'daftar', 'buku', 'lain', 'total', 'metode', 'petugas', 'ket', 'bukti'],
  keluar: ['per', 'tgl', 'kat', 'jml', 'ket', 'guru_nama', 'lokasi', 'bukti'],
  config: [],
  log:    ['at', 'nama', 'peran', 'aksi', 'col', 'ket']
};
var TECH = ['key', 'updatedAt', 'deleted', 'updatedBy', 'syncedAt', 'json'];
var ACC_HEAD = ['username', 'json', 'nama', 'peran', 'admin', 'status', 'diubah'];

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
  switch (req.action) {
    case 'status': return { ok: true, version: VERSION, needSetup: needSetup_() };
    case 'setup':  return setupOwner_(req);
    case 'login':  return login_(req);
  }
  var ses = session_(req.token);
  if (!ses) return { ok: false, error: 'token', message: 'Sesi berakhir. Silakan masuk lagi.' };
  var user = ses.user;
  switch (req.action) {
    case 'logout':   props_().deleteProperty('SES_' + hash_(req.token)); return { ok: true };
    case 'whoami':   return { ok: true, user: pub_(user), now: Date.now() };
    case 'accounts': return accounts_(user, req);
    case 'profile':  return profile_(user, req);
    case 'password': return password_(user, req);
    case 'sync':     return sync_(user, req);
    case 'drive':    return drive_(user, req);
    case 'getfile':  return getFile_(user, req);
    default:         return { ok: false, error: 'action', message: 'Aksi tidak dikenal.' };
  }
}

/* ---------------- helpers ---------------- */

function props_() { return PropertiesService.getScriptProperties(); }
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function hex_(raw) { return raw.map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join(''); }
function hash_(s) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s), Utilities.Charset.UTF_8)); }
function pwHash_(pw, salt) {
  var h = salt + '|' + pw;
  for (var i = 0; i < PW_ROUNDS; i++) h = hash_(h + '|' + salt);
  return 'g1$' + h;
}
function rand_() { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''); }
var UNAME = /^[a-z0-9._]{3,24}$/;

/* ---------------- akun (tab "akun") ---------------- */

function accTab_() {
  var sh = ss_().getSheetByName('akun');
  if (!sh) {
    sh = ss_().insertSheet('akun');
    sh.getRange(1, 1, 1, ACC_HEAD.length).setValues([ACC_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}
function accAll_() {
  var sh = accTab_(), last = sh.getLastRow(), out = {};
  if (last < 2) return { sh: sh, map: out };
  var v = sh.getRange(2, 1, last - 1, 2).getValues();
  for (var i = 0; i < v.length; i++) {
    if (!v[i][0]) continue;
    try { var a = JSON.parse(v[i][1]); a._row = i + 2; out[v[i][0]] = a; } catch (e) {}
  }
  return { sh: sh, map: out };
}
function accSave_(t, a) {
  var row = [a.username, JSON.stringify(strip_(a, true)), a.nama || '', a.role === 'owner' ? 'Owner' : (a.admin ? 'Guru · Admin' : 'Guru'), !!a.admin, a.status || 'aktif', new Date()];
  if (a._row) t.sh.getRange(a._row, 1, 1, row.length).setValues([row]);
  else { t.sh.appendRow(row); a._row = t.sh.getLastRow(); }
  t.map[a.username] = a;
}
function strip_(a, keepSecret) {
  var o = {};
  Object.keys(a).forEach(function (k) { if (k !== '_row' && (keepSecret || (k !== 'hash' && k !== 'salt'))) o[k] = a[k]; });
  return o;
}
function jk_(v) { return v === 'L' || v === 'P' ? v : ''; }
function pub_(a) {
  var o = strip_(a, false);
  o.id = 'u_' + a.username;
  o.kind = 'login';
  return o;
}
function needSetup_() {
  var m = accAll_().map;
  return !Object.keys(m).some(function (k) { return m[k].role === 'owner'; });
}

function newSession_(a) {
  var p = props_(), now = Date.now(), all = p.getProperties();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('SES_') !== 0) return;
    try { if (JSON.parse(all[k]).exp < now) p.deleteProperty(k); } catch (e) { p.deleteProperty(k); }
  });
  var token = rand_();
  p.setProperty('SES_' + hash_(token), JSON.stringify({ u: a.username, exp: now + SESSION_DAYS * 864e5 }));
  return token;
}
function session_(token) {
  if (!token || String(token).length < 20) return null;
  var raw = props_().getProperty('SES_' + hash_(token));
  if (!raw) return null;
  var s = JSON.parse(raw);
  if (!s || s.exp < Date.now()) return null;
  var a = accAll_().map[s.u];
  if (!a || a.status === 'nonaktif') return null;
  return { user: a };
}

function setupOwner_(req) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (!needSetup_()) return { ok: false, error: 'exists', message: 'Akun Owner sudah ada. Silakan masuk.' };
    var code = props_().getProperty('OWNER_TOKEN');
    if (!code || String(req.code || '').trim() !== code) return { ok: false, error: 'code', message: 'Kode setup salah. Lihat OWNER_TOKEN di Script Properties.' };
    var u = String(req.username || '').trim().toLowerCase(), pw = String(req.password || '');
    if (!UNAME.test(u)) return { ok: false, error: 'input', message: 'Username 3–24 karakter: huruf kecil, angka, titik, atau garis bawah.' };
    if (pw.length < 6) return { ok: false, error: 'input', message: 'Password minimal 6 karakter.' };
    var t = accAll_(), salt = rand_().slice(0, 32);
    var a = { username: u, nama: String(req.nama || u).slice(0, 80), role: 'owner', admin: true, guruId: '', status: 'aktif', mustReset: false, salt: salt, hash: pwHash_(pw, salt), at: Date.now() };
    accSave_(t, a);
    return { ok: true, token: newSession_(a), user: pub_(a) };
  } finally { lock.releaseLock(); }
}

function login_(req) {
  var u = String(req.username || '').trim().toLowerCase(), pw = String(req.password || '');
  var a = accAll_().map[u];
  if (!a || !a.salt || pwHash_(pw, a.salt) !== a.hash) { Utilities.sleep(600); return { ok: false, error: 'login', message: 'Username atau password salah.' }; }
  if (a.status === 'nonaktif') return { ok: false, error: 'login', message: 'Akun ini sedang dinonaktifkan.' };
  return { ok: true, token: newSession_(a), user: pub_(a) };
}

function accounts_(user, req) {
  var op = req.op || 'list';
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = accAll_();
    if (op === 'list') {
      if (user.role !== 'owner') return { ok: true, accounts: [pub_(t.map[user.username] || user)] };
      return { ok: true, accounts: Object.keys(t.map).map(function (k) { return pub_(t.map[k]); }) };
    }
    if (user.role !== 'owner') return { ok: false, error: 'forbidden', message: 'Hanya Owner yang bisa mengatur akun.' };
    var u = String(req.username || '').trim().toLowerCase(), a = t.map[u];
    if (op === 'create') {
      if (!UNAME.test(u)) return { ok: false, error: 'input', message: 'Username 3–24 karakter: huruf kecil, angka, titik, atau garis bawah.' };
      if (a) return { ok: false, error: 'input', message: 'Username sudah dipakai.' };
      var salt = rand_().slice(0, 32);
      a = { username: u, nama: String(req.nama || u).slice(0, 80), jk: jk_(req.jk), role: 'guru', admin: !!req.admin, guruId: String(req.guruId || ''), status: 'aktif', mustReset: true, salt: salt, hash: pwHash_(DEFAULT_PW, salt), at: Date.now() };
      accSave_(t, a);
      return { ok: true, account: pub_(a), password: DEFAULT_PW };
    }
    if (!a) return { ok: false, error: 'notfound', message: 'Akun tidak ditemukan.' };
    if (op === 'update') {
      if (a.role !== 'owner') {
        if ('admin' in req) a.admin = !!req.admin;
        if ('guruId' in req) a.guruId = String(req.guruId || '');
        if ('status' in req) a.status = req.status === 'nonaktif' ? 'nonaktif' : 'aktif';
        if ('jk' in req) a.jk = jk_(req.jk);
      }
      if (req.nama) a.nama = String(req.nama).slice(0, 80);
      a.at = Date.now(); accSave_(t, a);
      return { ok: true, account: pub_(a) };
    }
    if (op === 'reset') {
      if (a.username === user.username) return { ok: false, error: 'input', message: 'Ganti password sendiri lewat halaman Profil.' };
      a.salt = rand_().slice(0, 32); a.hash = pwHash_(DEFAULT_PW, a.salt); a.mustReset = true; a.at = Date.now();
      accSave_(t, a);
      dropSessions_(a.username);
      return { ok: true, account: pub_(a), password: DEFAULT_PW };
    }
    if (op === 'delete') {
      if (a.role === 'owner') return { ok: false, error: 'input', message: 'Akun Owner tidak bisa dihapus.' };
      t.sh.deleteRow(a._row);
      dropSessions_(a.username);
      return { ok: true };
    }
    return { ok: false, error: 'action', message: 'Aksi akun tidak dikenal.' };
  } finally { lock.releaseLock(); }
}
function dropSessions_(username) {
  var p = props_(), all = p.getProperties();
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('SES_') !== 0) return;
    try { if (JSON.parse(all[k]).u === username) p.deleteProperty(k); } catch (e) {}
  });
}

function profile_(user, req) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = accAll_(), a = t.map[user.username];
    if (!a) return { ok: false, error: 'notfound' };
    ['nama', 'hp', 'alamat'].forEach(function (k) { if (k in req) a[k] = String(req[k] || '').slice(0, 200); });
    if ('jk' in req) a.jk = jk_(req.jk);
    if ('foto' in req) a.foto = String(req.foto || '').slice(0, 40000);
    if ('fotoDrive' in req) a.fotoDrive = req.fotoDrive || null;
    a.at = Date.now(); accSave_(t, a);
    // samakan data guru yang tertaut
    if (a.guruId) {
      var g = readTab_('guru'), cur = g.map[a.guruId];
      if (cur && !cur.deleted) {
        var d = cur.data, now = Date.now();
        d.nama = a.nama || d.nama; if (a.jk) d.jk = a.jk; if (a.hp) d.hp = a.hp; if (a.alamat) d.alamat = a.alamat;
        if ('foto' in req) { d.foto = a.foto; d.fotoDrive = a.fotoDrive || null; }
        var row = [a.guruId, now, false, user.username, now, JSON.stringify(d)].concat(readable_('guru', d, null));
        g.sh.getRange(cur.row, 1, 1, row.length).setValues([row]);
      }
    }
    return { ok: true, account: pub_(a) };
  } finally { lock.releaseLock(); }
}

function password_(user, req) {
  var pw = String(req.password || '');
  if (pw.length < 6) return { ok: false, error: 'input', message: 'Password minimal 6 karakter.' };
  if (pw === DEFAULT_PW) return { ok: false, error: 'input', message: 'Gunakan password selain password default.' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = accAll_(), a = t.map[user.username];
    a.salt = rand_().slice(0, 32); a.hash = pwHash_(pw, a.salt); a.mustReset = false; a.at = Date.now();
    accSave_(t, a);
    return { ok: true, account: pub_(a) };
  } finally { lock.releaseLock(); }
}

/* ---------------- sheet helpers ---------------- */

function tab_(col) {
  var ss = ss_();
  var sh = ss.getSheetByName(col);
  var header = TECH.concat(TABS[col] || []);
  if (!sh) {
    sh = ss.insertSheet(col);
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
    sh.setFrozenRows(1);
  } else if (sh.getLastColumn() < header.length) {
    sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  }
  return sh;
}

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
    if (f === 'at' && v) v = new Date(Number(v));
    if (Array.isArray(v)) v = v.map(function (x) { return typeof x === 'object' ? (x.n || '') : x; }).join(', ');
    if (v && typeof v === 'object' && !(v instanceof Date)) v = v.url || v.name || JSON.stringify(v);
    return v === undefined || v === null ? '' : v;
  });
}

/* ---------------- hak akses ---------------- */

function canWrite_(user, col) {
  if (col === 'log') return true;
  if (user.role === 'owner') return true;
  if (user.admin) return col !== 'config';
  return false; // guru biasa hanya membaca
}

function visibleFilter_(user, tabs) {
  if (user.role === 'owner') return null;
  if (user.admin) return { log: function () { return false; } };
  var mine = {};
  Object.keys(tabs.murid.map).forEach(function (k) { if (tabs.murid.map[k].data.guru === user.guruId) mine[k] = true; });
  return {
    murid: function (k) { return mine[k]; },
    guru: function (k) { return k === user.guruId; },
    bayar: function (k, r) { return mine[r.data.sid]; },
    keluar: function (k, r) { return r.data.guru === user.guruId; },
    config: function () { return true; },
    log: function () { return false; }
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
      if (col === 'log' && cur) { accepted.push(col + '/' + ch.id); return; } // log hanya ditambah
      var upd = Number(ch.updatedAt) || now;
      if (cur && cur.updatedAt >= upd) { conflicts.push(col + '/' + ch.id); return; }
      var data = ch.data || {};
      var rowVals = [ch.id, upd, !!ch.deleted, user.username, now, JSON.stringify(data)].concat(readable_(col, data, ch.view));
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

    var me = accAll_().map[user.username] || user;
    return { ok: true, now: now, accepted: accepted, conflicts: conflicts, rejected: rejected, rows: rowsOut, user: pub_(me) };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- Google Drive: bukti & foto ---------------- */

var FOLDERS = { 'Les Hijau - Bukti Pembayaran': 'FOLDER_ID', 'Les Hijau - Foto Profil': 'FOTO_ID' };

function folderFor_(key, name) {
  var p = props_(), id = p.getProperty(key), f = null;
  if (id) { try { f = DriveApp.getFolderById(id); if (f.isTrashed()) f = null; } catch (e) { f = null; } }
  if (!f) {
    var it = DriveApp.getFoldersByName(name);
    f = it.hasNext() ? it.next() : DriveApp.createFolder(name);
    p.setProperty(key, f.getId());
  }
  return f;
}
function appFolders_() {
  var out = {};
  Object.keys(FOLDERS).forEach(function (n) { out[folderFor_(FOLDERS[n], n).getId()] = n; });
  return out;
}
function inApp_(file) {
  var ids = appFolders_(), ps = file.getParents();
  while (ps.hasNext()) {
    var f = ps.next();
    if (ids[f.getId()]) return true;
    var gp = f.getParents();
    while (gp.hasNext()) if (ids[gp.next().getId()]) return true;
  }
  return false;
}

var MAX_BYTES = 10 * 1024 * 1024;
var ALLOWED = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/;

// Dipanggil aplikasi dengan bentuk yang sama seperti konektor Google Drive (create_file).
function drive_(user, req) {
  var mime = String(req.contentMimeType || '');
  var staff = user.role === 'owner' || user.admin;
  if (mime === 'application/vnd.google-apps.folder') {
    var name = String(req.title || '');
    if (!FOLDERS[name]) return { ok: false, error: 'forbidden', message: 'Folder tidak dikenal.' };
    return { ok: true, id: folderFor_(FOLDERS[name], name).getId() };
  }
  if (!ALLOWED.test(mime)) return { ok: false, error: 'type', message: 'Hanya foto atau PDF.' };
  var bytes = Utilities.base64Decode(String(req.base64Content || ''));
  if (!bytes.length || bytes.length > MAX_BYTES) return { ok: false, error: 'size', message: 'File kosong atau lebih dari 10 MB.' };
  var fotoF = folderFor_('FOTO_ID', 'Les Hijau - Foto Profil'), buktiF = folderFor_('FOLDER_ID', 'Les Hijau - Bukti Pembayaran');
  var target = buktiF;
  if (req.parentId === fotoF.getId()) target = fotoF;
  if (!staff && (target !== fotoF || !/^image\//.test(mime) || bytes.length > 2 * 1024 * 1024)) return { ok: false, error: 'forbidden', message: 'Guru hanya bisa mengunggah foto profil.' };
  if (target === buktiF) {
    var per = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM');
    var sub = buktiF.getFoldersByName(per);
    target = sub.hasNext() ? sub.next() : buktiF.createFolder(per);
  }
  var safe = String(req.title || 'file').replace(/[^\w .()+-]+/g, '_').slice(0, 120);
  var file = target.createFile(Utilities.newBlob(bytes, mime, safe));
  return { ok: true, id: file.getId(), name: safe, url: file.getUrl() };
}

function getFile_(user, req) {
  var id = String(req.id || ''), file;
  try { file = DriveApp.getFileById(id); } catch (e) { return { ok: false, error: 'notfound', message: 'File tidak ditemukan.' }; }
  var staff = user.role === 'owner' || user.admin;
  if (!staff) {
    var ok = false, k = readTab_('keluar').map;
    Object.keys(k).forEach(function (x) { var d = k[x].data; if (!k[x].deleted && d.guru === user.guruId && d.bukti && d.bukti.id === id) ok = true; });
    if (!ok) return { ok: false, error: 'forbidden', message: 'Anda tidak punya akses ke file ini.' };
  }
  if (!inApp_(file)) return { ok: false, error: 'forbidden', message: 'File di luar folder aplikasi.' };
  var blob = file.getBlob();
  return { ok: true, file: { name: file.getName(), mime: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) } };
}

/* ---------------- setup ---------------- */

/** Jalankan sekali dari editor (pilih fungsi setup, klik Run) untuk membuat tab, folder, dan kode setup. */
function setup() {
  Object.keys(TABS).forEach(tab_);
  accTab_();
  folderFor_('FOLDER_ID', 'Les Hijau - Bukti Pembayaran');
  folderFor_('FOTO_ID', 'Les Hijau - Foto Profil');
  if (!props_().getProperty('OWNER_TOKEN')) {
    var t = rand_().slice(0, 24);
    props_().setProperty('OWNER_TOKEN', t);
    Logger.log('Kode setup (OWNER_TOKEN) dibuat: ' + t + '  — dipakai sekali untuk membuat akun Owner.');
  } else {
    Logger.log('OWNER_TOKEN sudah ada di Script Properties. Pakai sebagai kode setup saat membuat akun Owner.');
  }
}
