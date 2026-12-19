// Roda a página + o Codigo.gs no Node, com um GitHub de mentira em memória.
// Uso: node testes/servidor-teste.js [porta]   → abre http://localhost:8080
const fs = require('fs'), vm = require('vm'), http = require('http'), path = require('path'), crypto = require('crypto');
const RAIZ = path.join(__dirname, '..');
const PORTA = Number(process.argv[2] || 8080);

const comSinal = (buf) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));
const github = { arquivos: {}, commits: [], gets: 0 };
const props = { SENHA: 'teste123', GITHUB_TOKEN: 'falso', GITHUB_REPO: 'eu/dados' };
const cache = {};
const vivo = (k) => cache[k] && cache[k].ate > Date.now();

function fakeFetch(url, o) {
  o = o || {};
  const resp = (code, obj) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(obj) });
  const m = /^https:\/\/api\.github\.com\/repos\/eu\/dados\/contents\/([a-z-]+\.csv)/.exec(url);
  if (!m) return resp(404, { message: 'Not Found' });
  const arq = github.arquivos[m[1]] || (github.arquivos[m[1]] = { texto: null, sha: '' });
  if (o.headers.Authorization !== 'Bearer falso') return resp(401, {});
  if (!o.method || o.method === 'get') {
    github.gets++;
    if (arq.texto === null) return resp(404, { message: 'Not Found' });
    return resp(200, { sha: arq.sha, size: arq.texto.length, content: Buffer.from(arq.texto).toString('base64').replace(/(.{60})/g, '$1\n') });
  }
  const corpo = JSON.parse(o.payload);
  if ((corpo.sha || '') !== arq.sha) return resp(409, { message: 'conflict' });
  arq.texto = Buffer.from(corpo.content, 'base64').toString('utf8');
  arq.sha = crypto.createHash('sha1').update(arq.texto).digest('hex');
  github.commits.push(corpo.message);
  fs.writeFileSync(path.join(__dirname, 'saida-' + m[1]), arq.texto);
  return resp(200, { content: { sha: arq.sha } });
}

const ctx = {
  console,
  LockService: { getScriptLock: () => ({ tryLock() { return true; }, releaseLock() {} }) },
  ContentService: { createTextOutput: (t) => ({ setMimeType() { return t; } }), MimeType: { JSON: 'json' } },
  Logger: { log: (m) => console.log('[Logger]', m) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => (k in props ? props[k] : null) }) },
  CacheService: { getScriptCache: () => ({
    get: (k) => (vivo(k) ? cache[k].v : null),
    put: (k, v, s) => { cache[k] = { v: String(v), ate: Date.now() + (s || 600) * 1000 }; },
    putAll: (o, s) => Object.keys(o).forEach((k) => { cache[k] = { v: String(o[k]), ate: Date.now() + (s || 600) * 1000 }; }),
    getAll: (ks) => Object.fromEntries(ks.filter(vivo).map((k) => [k, cache[k].v])),
    remove: (k) => { delete cache[k]; },
    removeAll: (ks) => ks.forEach((k) => delete cache[k])
  }) },
  UrlFetchApp: { fetch: fakeFetch },
  Utilities: {
    Charset: { UTF_8: 'utf8' },
    getUuid: () => crypto.randomUUID(),
    base64Encode: (t) => Buffer.from(t, 'utf8').toString('base64'),
    base64Decode: (b) => comSinal(Buffer.from(b, 'base64')),
    newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes.map((b) => (b + 256) % 256)).toString('utf8') }),
    formatDate: (d, tz, p) => {
      const x = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((q) => [q.type, q.value]));
      return p.replace('yyyy', x.year).replace('MM', x.month).replace('dd', x.day).replace('HH', x.hour).replace('mm', x.minute);
    }
  }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(RAIZ, 'apps-script/Codigo.gs'), 'utf8'), ctx);
ctx.configurar();

const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api') {
    let corpo = '';
    req.on('data', (c) => (corpo += c));
    req.on('end', () => {
      const saida = ctx.doPost({ postData: { contents: corpo } });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(saida);
    });
    return;
  }
  if (req.url === '/_github') { res.end(JSON.stringify(github)); return; }
  if (req.url === '/_externo') { // alguém edita o CSV direto no GitHub
    const a = github.arquivos['triagem-geral.csv'];
    a.texto += 'zzz,99,2020-01-01 10:00,,Editado no GitHub\n';
    a.sha = 'externo' + Date.now();
    res.end('ok'); return;
  }
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  if (p === '/config.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); res.end("window.ATENDIMENTO_CONFIG={urlScript:'/api'};"); return; }
  const arq = path.join(RAIZ, p);
  if (!arq.startsWith(RAIZ) || !fs.existsSync(arq)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TIPOS[path.extname(arq)] || 'application/octet-stream' });
  fs.createReadStream(arq).pipe(res);
}).listen(PORTA, () => console.log('http://localhost:' + PORTA));
