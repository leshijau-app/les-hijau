// Protocol tests against the real Code.gs
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const { makeEnv } = require('./fake-gas');
const env = makeEnv();
const ctx = vm.createContext({ ...env, JSON, Date, Math, String, Number, Object, Array, Error, console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
env.PropertiesService.getScriptProperties().setProperty('OWNER_TOKEN', 'owner-token-xyz');
ctx.setup();
const call = req => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(req) } }).s);
const O = 'owner-token-xyz';
assert.equal(call({ token: 'wrong-token-1', action: 'whoami' }).error, 'token');
assert.equal(call({ token: O, action: 'whoami' }).user.role, 'owner');
// owner writes
let r = call({ token: O, action: 'sync', since: 0, changes: [
  { col: 'guru', id: 'g1', updatedAt: 100, data: { nama: 'Bu A', kat: ['SD'], lokasi: ['Pusat'] } },
  { col: 'guru', id: 'g2', updatedAt: 100, data: { nama: 'Pak B' } },
  { col: 'murid', id: 'm1', updatedAt: 100, data: { nama: 'Ani', guru: 'g1' } },
  { col: 'murid', id: 'm2', updatedAt: 100, data: { nama: 'Budi', guru: 'g2' } },
  { col: 'bayar', id: 'b1', updatedAt: 100, data: { sid: 'm1', spp: 250000 }, view: { murid_nama: 'Ani', total: 250000 } },
  { col: 'bayar', id: 'b2', updatedAt: 100, data: { sid: 'm2', spp: 250000 } },
  { col: 'bayar', id: 'b2', updatedAt: 101, data: { sid: 'm2', spp: 300000 } }]});
assert.equal(r.accepted.length, 7); assert.equal(r.rows.length, 6);
assert.equal(env._sheets.bayar.rows.length, 3, 'header + 2 rows (dup id merged)');
assert.equal(JSON.parse(env._sheets.bayar.rows[2][5]).spp, 300000);
const t1 = r.now;
// older edit loses
r = call({ token: O, action: 'sync', since: t1, changes: [{ col: 'murid', id: 'm1', updatedAt: 50, data: { nama: 'OLD' } }] });
assert.deepEqual(r.conflicts, ['murid/m1']); assert.equal(r.rows.find(x => x.id === 'm1').data.nama, 'Ani');
// newer edit wins; soft delete
r = call({ token: O, action: 'sync', since: t1, changes: [{ col: 'murid', id: 'm1', updatedAt: 200, data: { nama: 'Ani B', guru: 'g1' } }, { col: 'bayar', id: 'b2', updatedAt: 200, deleted: true, data: { sid: 'm2' } }] });
assert.equal(r.accepted.length, 2); assert.ok(r.rows.find(x => x.id === 'b2').deleted);
// users
const cu = call({ token: O, action: 'users', op: 'create', nama: 'Bu A', guruId: 'g1', admin: false });
assert.ok(cu.token);
const G = cu.token;
assert.equal(call({ token: G, action: 'whoami' }).user.guruId, 'g1');
// guru sees only own
r = call({ token: G, action: 'sync', since: 0, changes: [{ col: 'murid', id: 'm9', updatedAt: 1, data: {} }] });
assert.deepEqual(r.rejected, ['murid/m9']);
assert.deepEqual(r.rows.map(x => x.col + '/' + x.id).sort(), ['bayar/b1', 'guru/g1', 'murid/m1']);
// make admin
call({ token: O, action: 'users', op: 'update', id: cu.user.id, admin: true });
r = call({ token: G, action: 'sync', since: 0, changes: [{ col: 'config', id: 'main', updatedAt: 5, data: {} }, { col: 'keluar', id: 'k1', updatedAt: 5, data: { jml: 1 } }] });
assert.deepEqual(r.rejected, ['config/main']); assert.equal(r.accepted[0], 'keluar/k1');
assert.ok(r.rows.find(x => x.id === 'm2'), 'admin sees all');
// upload + getfile
const pdf = Buffer.from('%PDF-1.4 test').toString('base64');
const up = call({ token: G, action: 'upload', mime: 'application/pdf', name: 'bukti.pdf', per: '2026-12', label: 'Ani', data: pdf });
assert.ok(up.ok && up.file.id, JSON.stringify(up));
assert.equal(call({ token: G, action: 'upload', mime: 'text/html', name: 'x', data: pdf }).error, 'type');
const gf = call({ token: O, action: 'getfile', id: up.file.id });
assert.equal(Buffer.from(gf.file.data, 'base64').toString(), '%PDF-1.4 test');
// reset token invalidates old
const rs = call({ token: O, action: 'users', op: 'reset', id: cu.user.id });
assert.equal(call({ token: G, action: 'whoami' }).error, 'token');
assert.ok(call({ token: rs.token, action: 'whoami' }).ok);
call({ token: O, action: 'users', op: 'update', id: cu.user.id, status: 'nonaktif' });
assert.equal(call({ token: rs.token, action: 'whoami' }).error, 'token');
assert.equal(call({ token: rs.token, action: 'users' }).error, 'token');
console.log('ALL UNIT TESTS PASSED; readable bayar row:', env._sheets.bayar.rows[1].slice(6));
