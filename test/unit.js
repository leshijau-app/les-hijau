// Uji protokol versi 2 terhadap Code.gs yang asli
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const { makeEnv } = require('./fake-gas');
const env = makeEnv();
const ctx = vm.createContext({ ...env, JSON, Date, Math, String, Number, Object, Array, Error, console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
env.PropertiesService.getScriptProperties().setProperty('OWNER_TOKEN', 'kode-setup-xyz');
ctx.setup();
const call = req => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(req) } }).s);

assert.equal(call({ action: 'status' }).needSetup, true);
assert.equal(call({ action: 'setup', code: 'salah', nama: 'O', username: 'owner', password: 'rahasia1' }).error, 'code');
const so = call({ action: 'setup', code: 'kode-setup-xyz', nama: 'Sari', username: 'owner', password: 'rahasia1' });
assert.ok(so.ok && so.token);
assert.equal(call({ action: 'status' }).needSetup, false);
assert.equal(call({ action: 'setup', code: 'kode-setup-xyz', nama: 'X', username: 'x2', password: 'rahasia1' }).error, 'exists');
assert.equal(call({ action: 'login', username: 'owner', password: 'salah123' }).error, 'login');
const O = call({ action: 'login', username: 'owner', password: 'rahasia1' }).token;
assert.equal(call({ token: 'tidak-ada-sesi-xxxxxxxxxx', action: 'whoami' }).error, 'token');
assert.equal(call({ token: O, action: 'whoami' }).user.role, 'owner');
assert.ok(!('hash' in call({ token: O, action: 'whoami' }).user), 'hash tidak dikirim');

let r = call({ token: O, action: 'sync', since: 0, changes: [
  { col: 'guru', id: 'g1', updatedAt: 100, data: { nama: 'Bu A' } },
  { col: 'guru', id: 'g2', updatedAt: 100, data: { nama: 'Pak B' } },
  { col: 'murid', id: 'm1', updatedAt: 100, data: { nama: 'Ani', guru: 'g1' } },
  { col: 'murid', id: 'm2', updatedAt: 100, data: { nama: 'Budi', guru: 'g2' } },
  { col: 'bayar', id: 'b1', updatedAt: 100, data: { sid: 'm1', spp: 250000 } },
  { col: 'keluar', id: 'k1', updatedAt: 100, data: { guru: 'g1', jml: 500000, kat: 'Honor guru' } },
  { col: 'log', id: 'l1', updatedAt: 100, data: { nama: 'Sari', aksi: 'tambah', col: 'murid', at: 100 } }]});
assert.equal(r.accepted.length, 7);

// akun guru: password default + wajib ganti
const c = call({ token: O, action: 'accounts', op: 'create', username: 'bu.a', nama: 'Bu A', jk: 'P', guruId: 'g1', admin: false });
assert.equal(c.account.jk, 'P', 'jenis kelamin akun tersimpan');
assert.equal(call({ token: O, action: 'accounts', op: 'create', username: 'x.jk', nama: 'X', jk: 'Z', guruId: 'g2' }).account.jk, '', 'jk tidak valid dikosongkan');
call({ token: O, action: 'accounts', op: 'delete', username: 'x.jk' });
assert.equal(c.password, 'krakatau123'); assert.equal(c.account.mustReset, true);
assert.equal(call({ token: O, action: 'accounts', op: 'create', username: 'bu.a', nama: 'x' }).error, 'input');
const lg = call({ action: 'login', username: 'bu.a', password: 'krakatau123' });
assert.ok(lg.ok && lg.user.mustReset);
const G = lg.token;
assert.equal(call({ token: G, action: 'accounts', op: 'create', username: 'zz', nama: 'z' }).error, 'forbidden');
assert.equal(call({ token: G, action: 'password', password: 'krakatau123' }).error, 'input');
assert.equal(call({ token: G, action: 'password', password: 'baru1234' }).account.mustReset, false);
assert.ok(call({ action: 'login', username: 'bu.a', password: 'baru1234' }).ok);

// guru hanya melihat miliknya; log tidak terlihat; menulis data ditolak (log boleh)
r = call({ token: G, action: 'sync', since: 0, changes: [{ col: 'murid', id: 'm9', updatedAt: 1, data: {} }, { col: 'log', id: 'l2', updatedAt: 2, data: { aksi: 'ubah' } }] });
assert.deepEqual(r.rejected, ['murid/m9']); assert.deepEqual(r.accepted, ['log/l2']);
assert.deepEqual(r.rows.map(x => x.col + '/' + x.id).sort(), ['bayar/b1', 'guru/g1', 'keluar/k1', 'murid/m1']);

// profil guru ikut memperbarui data guru
call({ token: G, action: 'profile', nama: 'Bu Ani', jk: 'L', hp: '0812', foto: 'data:image/jpeg;base64,AAA' });
r = call({ token: O, action: 'sync', since: 0, changes: [] });
assert.equal(r.rows.find(x => x.id === 'g1').data.nama, 'Bu Ani');
assert.equal(r.rows.find(x => x.id === 'g1').data.jk, 'L', 'jk profil ikut ke data guru');
assert.ok(r.rows.find(x => x.id === 'l2'), 'owner melihat log');

// Drive: folder, bukti, foto
const fold = call({ token: O, action: 'drive', title: 'Les Hijau - Bukti Pembayaran', contentMimeType: 'application/vnd.google-apps.folder' });
assert.ok(fold.ok && fold.id);
const pdf = Buffer.from('%PDF-1.4 test').toString('base64');
const up = call({ token: O, action: 'drive', title: 'Honor_Bu-A.pdf', base64Content: pdf, contentMimeType: 'application/pdf', parentId: fold.id });
assert.ok(up.ok && up.id, JSON.stringify(up));
assert.equal(call({ token: G, action: 'drive', title: 'x.pdf', base64Content: pdf, contentMimeType: 'application/pdf' }).error, 'forbidden');
call({ token: O, action: 'sync', since: 0, changes: [{ col: 'keluar', id: 'k1', updatedAt: 300, data: { guru: 'g1', jml: 500000, bukti: { storage: 'drive', id: up.id } } }] });
assert.equal(Buffer.from(call({ token: G, action: 'getfile', id: up.id }).file.data, 'base64').toString(), '%PDF-1.4 test');

// reset & hapus
const rs = call({ token: O, action: 'accounts', op: 'reset', username: 'bu.a' });
assert.equal(rs.password, 'krakatau123');
assert.equal(call({ token: G, action: 'whoami' }).error, 'token', 'sesi lama dicabut saat reset');
call({ token: O, action: 'accounts', op: 'update', username: 'bu.a', status: 'nonaktif' });
assert.equal(call({ action: 'login', username: 'bu.a', password: 'krakatau123' }).error, 'login');
assert.ok(call({ token: O, action: 'accounts', op: 'delete', username: 'bu.a' }).ok);
assert.equal(call({ token: O, action: 'accounts', op: 'list' }).accounts.length, 1);
console.log('SEMUA UJI LULUS');
