// Minimal in-memory fakes of the Apps Script services Code.gs uses, so the
// real Code.gs can be exercised in Node.
const crypto = require('crypto');
function makeEnv() {
  const sheets = {};
  class Range {
    constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
    getValues() { const out = []; for (let i = 0; i < this.nr; i++) { const row = this.sh.rows[this.r - 1 + i] || []; const o = []; for (let j = 0; j < this.nc; j++) o.push(row[this.c - 1 + j] === undefined ? '' : row[this.c - 1 + j]); out.push(o); } return out; }
    setValues(v) { for (let i = 0; i < this.nr; i++) { const idx = this.r - 1 + i; if (idx < 0) throw new Error('bad row ' + this.r); this.sh.rows[idx] = this.sh.rows[idx] || []; for (let j = 0; j < this.nc; j++) this.sh.rows[idx][this.c - 1 + j] = v[i][j]; } return this; }
    setFontWeight() { return this; }
  }
  class Sheet { constructor(n) { this.name = n; this.rows = []; } getLastRow() { return this.rows.length; } getLastColumn() { return Math.max(0, ...this.rows.map(r => r.length)); } getRange(r, c, nr = 1, nc = 1) { return new Range(this, r, c, nr, nc); } setFrozenRows() {} appendRow(v) { this.rows.push(v.slice()); } deleteRow(r) { this.rows.splice(r - 1, 1); } }
  const ss = { getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = new Sheet(n)) };
  const props = {};
  const files = {}; let fid = 0;
  class Folder { constructor(name, parent) { this.id = 'F' + (++fid); this.name = name; this.parent = parent; this.children = []; files[this.id] = this; }
    getId() { return this.id; } isTrashed() { return false; } createFolder(n) { const f = new Folder(n, this); this.children.push(f); return f; }
    getFoldersByName(n) { const l = this.children.filter(c => c instanceof Folder && c.name === n); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; }
    getParents() { const l = this.parent ? [this.parent] : []; let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; }
    createFile(blob) { const f = { id: 'D' + (++fid), blob, parent: this, getId() { return this.id; }, getUrl() { return 'https://drive.google.com/file/d/' + this.id; }, getName() { return blob.name; }, getBlob() { return { getContentType: () => blob.mime, getBytes: () => blob.bytes }; }, getParents() { const l = [this.parent]; let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; } }; files[f.id] = f; this.children.push(f); return f; } }
  const toSigned = buf => Array.from(buf).map(b => b > 127 ? b - 256 : b);
  const env = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; }, getProperties: () => ({ ...props }) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    DriveApp: { createFolder: n => new Folder(n, null), getFoldersByName: n => { const l = Object.values(files).filter(f => f instanceof Folder && !f.parent && f.name === n); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; }, getFolderById: id => { if (!files[id]) throw new Error('nf'); return files[id]; }, getFileById: id => { if (!files[id]) throw new Error('nf'); return files[id]; } },
    Utilities: {
      computeDigest: (alg, s) => toSigned(crypto.createHash('sha256').update(s, 'utf8').digest()),
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 },
      getUuid: () => crypto.randomUUID(),
      base64Decode: s => toSigned(Buffer.from(s, 'base64')),
      base64Encode: b => Buffer.from(b.map(x => (x + 256) % 256)).toString('base64'),
      newBlob: (bytes, mime, name) => ({ bytes, mime, name }),
      formatDate: () => '2026-12', sleep: () => {}
    },
    ContentService: { createTextOutput: s => ({ s, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Logger: { log: (...a) => console.log('[Logger]', ...a) },
    _sheets: sheets, _props: props, _files: files
  };
  return env;
}
module.exports = { makeEnv };
