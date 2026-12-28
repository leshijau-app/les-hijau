// Local stand-in for the deployed Apps Script web app: runs the real Code.gs.
const http = require('http'), fs = require('fs'), vm = require('vm'), path = require('path');
const { makeEnv } = require('./fake-gas');
const env = makeEnv();
const ctx = vm.createContext({ ...env, JSON, Date, Math, String, Number, Object, Array, Error, console });
vm.runInContext(fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8'), ctx);
env.PropertiesService.getScriptProperties().setProperty('OWNER_TOKEN', process.env.OWNER || 'owner-test-token-123');
ctx.setup();
const port = +process.env.PORT || 8787;
const root = path.join(__dirname, '../web');
http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*' }); return res.end(); }
  if (req.url.startsWith('/exec')) {
    let body = ''; req.on('data', d => body += d); req.on('end', () => {
      const r = req.method === 'POST' ? ctx.doPost({ postData: { contents: body } }) : ctx.doGet();
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(r.s);
    }); return;
  }
  if (req.url === '/__dump') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ sheets: Object.fromEntries(Object.entries(env._sheets).map(([k, v]) => [k, v.rows])), files: Object.keys(env._files).length })); }
  let f = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (f.endsWith('/')) f += 'index.html';
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end('nf'); }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
}).listen(port, () => console.log('listening ' + port));
