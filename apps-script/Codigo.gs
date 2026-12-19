/**
 * Triagem · Missão Reino — guarda as fichas em CSVs dentro de um repositório do GitHub.
 *
 * Cada tipo de ficha tem o seu CSV:
 *   triagem-geral.csv            (Medicina, Fisioterapia, Psicologia)
 *   anamnese-odontologica.csv    (Odontologia)
 *
 * A página (GitHub Pages) conversa com este script; o script confere a senha da equipe
 * e lê/grava os CSVs pela API do GitHub. O token do GitHub fica só aqui, nas Propriedades
 * do script, nunca na página (que é pública).
 *
 * Propriedades do script (Configurações do projeto → Propriedades do script):
 *   SENHA           senha da equipe (a mesma para todos)
 *   GITHUB_TOKEN    token "fine-grained" só do repositório dos dados, com Contents: Read and write
 *   GITHUB_REPO     dono/repositorio, por exemplo Igor-Ferraz7/TriagemApp-dados
 *   GITHUB_PASTA    (opcional) pasta dos CSVs dentro do repositório; padrão: a raiz
 *   GITHUB_RAMO     (opcional) padrão main
 *
 * As colunas de cada ficha vêm da página (formularios.js). Uma coluna nova aparece sozinha
 * no CSV; nenhuma coluna existente é apagada.
 */

var TIPOS = {
  geral: { arquivo: 'triagem-geral.csv', nome: 'Triagem geral', setores: ['medicina', 'fisioterapia', 'psicologia'] },
  odonto: { arquivo: 'anamnese-odontologica.csv', nome: 'Odontológica', setores: ['odontologia'] }
};
var NOMES_SETOR = { medicina: 'Medicina', fisioterapia: 'Fisioterapia', psicologia: 'Psicologia', odontologia: 'Odontologia' };
var FIXAS = ['id', 'numero', 'criado_em', 'atualizado_em'];
var STATUS = ['', 'aguardando', 'atendido', 'faltou'];
var CHAVE_OK = /^[a-z0-9_]{1,40}$/;
var MAX_ERROS = 8;
var BLOQUEIO_SEG = 15 * 60;
var CACHE_SEG = 120;

// ---------------- Entrada ----------------

function doGet() {
  return json({ ok: true, servico: 'triagem' });
}

function doPost(e) {
  var d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, erro: 'pedido' }); }
  var cfg = config();
  if (!cfg.senha || !cfg.token || !cfg.repo) return json({ ok: false, erro: 'config' });

  var aviso = conferirSenha(String(d.senha || ''), cfg.senha);
  if (aviso) return json({ ok: false, erro: aviso });

  try {
    if (d.acao === 'listar') return json({ ok: true, fichas: todasParaPagina(cfg, false) });
    if ((d.acao === 'salvar' || d.acao === 'marcar' || d.acao === 'excluir') && TIPOS[d.tipo]) return json(alterar(cfg, d));
    return json({ ok: false, erro: 'acao' });
  } catch (err) {
    var msg = String(err && err.message || err);
    if (msg.indexOf('github') === 0) return json({ ok: false, erro: 'github', detalhe: msg });
    return json({ ok: false, erro: 'interno', detalhe: msg });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function config() {
  var p = PropertiesService.getScriptProperties();
  var pasta = (p.getProperty('GITHUB_PASTA') || '').trim().replace(/^\/+|\/+$/g, '');
  return {
    senha: p.getProperty('SENHA') || '',
    token: p.getProperty('GITHUB_TOKEN') || '',
    repo: (p.getProperty('GITHUB_REPO') || '').trim(),
    pasta: pasta,
    ramo: (p.getProperty('GITHUB_RAMO') || 'main').trim()
  };
}

// Depois de MAX_ERROS senhas erradas seguidas, ninguém entra por 15 minutos.
function conferirSenha(digitada, certa) {
  var cache = CacheService.getScriptCache();
  if (cache.get('bloqueio')) return 'bloqueado';
  if (digitada === certa) { cache.remove('erros'); return null; }
  var n = Number(cache.get('erros') || 0) + 1;
  if (n >= MAX_ERROS) { cache.put('bloqueio', '1', BLOQUEIO_SEG); cache.remove('erros'); return 'bloqueado'; }
  cache.put('erros', String(n), BLOQUEIO_SEG);
  return 'senha';
}

// ---------------- Regras ----------------

function todasParaPagina(cfg, semCache) {
  var r = {};
  Object.keys(TIPOS).forEach(function (t) { r[t] = paraPagina(lerFichas(cfg, t, semCache).fichas); });
  return r;
}

function alterar(cfg, d) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, erro: 'ocupado' };
  try {
    for (var tentativa = 0; tentativa < 3; tentativa++) {
      var atual = lerFichas(cfg, d.tipo, tentativa > 0);
      var r = aplicar(cfg, atual, d);
      if (!r.ok) return { ok: false, erro: r.erro, fichas: todasParaPagina(cfg, false) };
      var texto = gerarCsv(atual.fichas, r.colunas);
      try {
        var sha = gravarGithub(cfg, d.tipo, texto, atual.sha, r.mensagem);
        guardarCache(d.tipo, texto, sha);
        return { ok: true, ficha: r.ficha ? paraPagina([r.ficha])[0] : null, fichas: todasParaPagina(cfg, false) };
      } catch (err) {
        if (String(err.message) !== 'conflito') throw err;
        limparCache(d.tipo); // alguém mexeu no arquivo direto no GitHub: lê de novo e refaz
      }
    }
    return { ok: false, erro: 'ocupado' };
  } finally {
    lock.releaseLock();
  }
}

function aplicar(cfg, atual, d) {
  var tipo = TIPOS[d.tipo];
  var fichas = atual.fichas;
  var agora = agoraTexto();
  // Colunas: as fixas, depois as que a página manda (na ordem do formulário), depois as que já existiam.
  var ordem = (Array.isArray(d.ordem) ? d.ordem : []).map(String).filter(function (c) { return CHAVE_OK.test(c) && FIXAS.indexOf(c) < 0; }).slice(0, 300);
  var colunas = juntar(FIXAS, ordem, atual.colunas);
  var f, mensagem;

  if (d.acao === 'excluir') {
    for (var i = 0; i < fichas.length; i++) {
      if (fichas[i].id === String(d.id)) {
        mensagem = tipo.nome + ' Nº ' + fichas[i].numero + ' (' + diaCurto(fichas[i]) + '): excluída';
        fichas.splice(i, 1);
        return { ok: true, mensagem: mensagem, colunas: colunas };
      }
    }
    return { ok: false, erro: 'nao_encontrada' };
  }

  var campos = {};
  if (d.acao === 'marcar') {
    if (tipo.setores.indexOf(d.setor) < 0) return { ok: false, erro: 'acao' };
    campos['fila_' + d.setor] = d.status;
  } else {
    campos = d.campos || {};
  }

  if (d.acao === 'salvar' && !d.id) {
    if (!String(campos.nome || '').trim()) return { ok: false, erro: 'nome' };
    f = { id: Utilities.getUuid().replace(/-/g, '').slice(0, 10), numero: String(proximoNumero(cfg, d.tipo, fichas, agora)), criado_em: agora };
    fichas.push(f);
    mensagem = tipo.nome + ' Nº ' + f.numero + ' (' + diaCurto(f) + '): nova';
  } else {
    f = fichas.filter(function (x) { return x.id === String(d.id); })[0];
    if (!f) return { ok: false, erro: 'nao_encontrada' };
    mensagem = tipo.nome + ' Nº ' + f.numero + ' (' + diaCurto(f) + '): ' +
      (d.acao === 'marcar' ? NOMES_SETOR[d.setor] + ' ' + (d.status === 'atendido' ? 'atendido' : d.status === 'faltou' ? 'faltou' : 'de volta à fila') : 'editada');
  }

  Object.keys(campos).forEach(function (c) {
    if (!CHAVE_OK.test(c) || FIXAS.indexOf(c) >= 0 || /_hora$/.test(c)) return;
    var v = String(campos[c] == null ? '' : campos[c]).replace(/\r\n?/g, '\n').trim().slice(0, 2000);
    var m = /^fila_(.+)$/.exec(c);
    if (m) {
      if (tipo.setores.indexOf(m[1]) < 0 || STATUS.indexOf(v) < 0) return;
      if (v === 'atendido' && f[c] !== 'atendido') f[c + '_hora'] = agora.slice(11);
      if (v !== 'atendido') f[c + '_hora'] = '';
      if (colunas.indexOf(c + '_hora') < 0) colunas.push(c + '_hora');
    }
    if (c === 'nome' && !v) return; // ficha sem nome, não
    if (colunas.indexOf(c) < 0) colunas.push(c);
    f[c] = v;
  });
  f.atualizado_em = agora;
  return { ok: true, ficha: f, mensagem: mensagem, colunas: colunas };
}

// O número recomeça em 1 a cada dia e não se repete entre os dois tipos de ficha.
function proximoNumero(cfg, tipoAtual, fichasAtuais, agora) {
  var hoje = agora.slice(0, 10), maior = 0;
  Object.keys(TIPOS).forEach(function (t) {
    var lst = t === tipoAtual ? fichasAtuais : lerFichas(cfg, t, false).fichas;
    lst.forEach(function (x) { if (String(x.criado_em).slice(0, 10) === hoje) maior = Math.max(maior, Number(x.numero) || 0); });
  });
  return maior + 1;
}

function juntar() {
  var r = [];
  for (var i = 0; i < arguments.length; i++) (arguments[i] || []).forEach(function (c) { if (c && r.indexOf(c) < 0) r.push(c); });
  return r;
}

function paraPagina(fichas) {
  return fichas.map(function (f) {
    var o = {};
    Object.keys(f).forEach(function (c) { o[c] = f[c] == null ? '' : String(f[c]); });
    o.numero = Number(f.numero) || 0;
    return o;
  });
}

function agoraTexto() {
  return Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'yyyy-MM-dd HH:mm');
}
function diaCurto(f) {
  var d = String(f.criado_em || '');
  return d.slice(8, 10) + '/' + d.slice(5, 7);
}

// ---------------- CSV ----------------

function lerCsv(texto) {
  var linhas = [], linha = [], campo = '', aspas = false, i = 0;
  texto = String(texto || '').replace(/^\ufeff/, '');
  while (i < texto.length) {
    var ch = texto[i];
    if (aspas) {
      if (ch === '"') {
        if (texto[i + 1] === '"') { campo += '"'; i++; } else aspas = false;
      } else campo += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === ',') { linha.push(campo); campo = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); campo = '';
      if (linha.length > 1 || linha[0] !== '') linhas.push(linha);
      linha = [];
    } else campo += ch;
    i++;
  }
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

function gerarCsv(fichas, colunas) {
  var cel = function (v) {
    var s = String(v == null ? '' : v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  var saida = [colunas.join(',')];
  fichas.forEach(function (f) { saida.push(colunas.map(function (c) { return cel(f[c]); }).join(',')); });
  return saida.join('\n') + '\n';
}

function textoParaFichas(texto) {
  var linhas = lerCsv(texto);
  if (!linhas.length) return { colunas: FIXAS.slice(), fichas: [] };
  var cab = linhas[0].map(function (c) { return String(c).trim(); });
  var fichas = linhas.slice(1).map(function (l) {
    var f = {};
    cab.forEach(function (c, i) { if (c) f[c] = l[i] == null ? '' : l[i]; });
    return f;
  }).filter(function (f) { return f.id; });
  return { colunas: cab, fichas: fichas };
}

// ---------------- GitHub ----------------

function caminho(cfg, tipo) { return (cfg.pasta ? cfg.pasta + '/' : '') + TIPOS[tipo].arquivo; }
function urlArquivo(cfg, tipo) {
  return 'https://api.github.com/repos/' + cfg.repo + '/contents/' + caminho(cfg, tipo).split('/').map(encodeURIComponent).join('/');
}
function cabecalhos(cfg) {
  return { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}

function lerFichas(cfg, tipo, semCache) {
  var c = semCache ? null : lerCache(tipo);
  var arq = c || lerGithub(cfg, tipo);
  if (!c) guardarCache(tipo, arq.texto, arq.sha);
  var r = textoParaFichas(arq.texto);
  return { fichas: r.fichas, colunas: r.colunas, sha: arq.sha };
}

function lerGithub(cfg, tipo) {
  var resp = UrlFetchApp.fetch(urlArquivo(cfg, tipo) + '?ref=' + encodeURIComponent(cfg.ramo), { headers: cabecalhos(cfg), muteHttpExceptions: true });
  var cod = resp.getResponseCode();
  if (cod === 404) return { texto: '', sha: '' }; // ainda não existe: o primeiro salvamento cria
  if (cod !== 200) throw new Error('github ' + cod + ': ' + resp.getContentText().slice(0, 200));
  var j = JSON.parse(resp.getContentText());
  var b64 = j.content || '';
  if (!b64 && j.size > 0) {
    // Acima de 1 MB a API de conteúdo não manda o texto; pega pelo blob.
    var rb = UrlFetchApp.fetch('https://api.github.com/repos/' + cfg.repo + '/git/blobs/' + j.sha, { headers: cabecalhos(cfg), muteHttpExceptions: true });
    if (rb.getResponseCode() !== 200) throw new Error('github blob ' + rb.getResponseCode());
    b64 = JSON.parse(rb.getContentText()).content || '';
  }
  var texto = b64 ? Utilities.newBlob(Utilities.base64Decode(b64.replace(/\s/g, ''))).getDataAsString('UTF-8') : '';
  return { texto: texto, sha: j.sha };
}

function gravarGithub(cfg, tipo, texto, sha, mensagem) {
  var corpo = { message: mensagem, content: Utilities.base64Encode(texto, Utilities.Charset.UTF_8), branch: cfg.ramo };
  if (sha) corpo.sha = sha;
  var resp = UrlFetchApp.fetch(urlArquivo(cfg, tipo), {
    method: 'put', contentType: 'application/json', payload: JSON.stringify(corpo),
    headers: cabecalhos(cfg), muteHttpExceptions: true
  });
  var cod = resp.getResponseCode();
  if (cod === 409 || cod === 422) throw new Error('conflito');
  if (cod !== 200 && cod !== 201) throw new Error('github ' + cod + ': ' + resp.getContentText().slice(0, 200));
  return JSON.parse(resp.getContentText()).content.sha;
}

// ---------------- Cache (para não bater no GitHub a cada atualização da lista) ----------------

var PEDACO = 40000; // caracteres; cada valor do cache aceita até 100 KB

function guardarCache(tipo, texto, sha) {
  var cache = CacheService.getScriptCache();
  var partes = {}, n = Math.ceil(texto.length / PEDACO) || 1, p = 'csv_' + tipo + '_';
  if (n > 9) { limparCache(tipo); return; } // arquivo grande: lê sempre do GitHub
  for (var i = 0; i < n; i++) partes[p + i] = texto.slice(i * PEDACO, (i + 1) * PEDACO);
  partes[p + 'n'] = String(n);
  partes[p + 'sha'] = sha || '';
  cache.putAll(partes, CACHE_SEG);
}
function lerCache(tipo) {
  var cache = CacheService.getScriptCache(), p = 'csv_' + tipo + '_';
  var n = Number(cache.get(p + 'n') || 0);
  if (!n) return null;
  var chaves = [p + 'sha'];
  for (var i = 0; i < n; i++) chaves.push(p + i);
  var v = cache.getAll(chaves);
  var texto = '';
  for (var k = 0; k < n; k++) {
    if (v[p + k] == null) return null;
    texto += v[p + k];
  }
  if (v[p + 'sha'] == null) return null;
  return { texto: texto, sha: v[p + 'sha'] };
}
function limparCache(tipo) {
  var p = 'csv_' + tipo + '_', chaves = [p + 'n', p + 'sha'];
  for (var i = 0; i < 10; i++) chaves.push(p + i);
  CacheService.getScriptCache().removeAll(chaves);
}

// ---------------- Rodar uma vez pelo editor ----------------

/** Confere as propriedades e o acesso ao GitHub. Os CSVs são criados no primeiro salvamento de cada tipo. */
function configurar() {
  var cfg = config();
  var faltando = [];
  if (!cfg.senha) faltando.push('SENHA');
  if (!cfg.token) faltando.push('GITHUB_TOKEN');
  if (!cfg.repo) faltando.push('GITHUB_REPO');
  if (faltando.length) throw new Error('Faltam propriedades do script: ' + faltando.join(', '));
  Object.keys(TIPOS).forEach(function (t) {
    limparCache(t);
    var arq = lerGithub(cfg, t);
    Logger.log(caminho(cfg, t) + ': ' + (arq.sha ? textoParaFichas(arq.texto).fichas.length + ' fichas' : 'ainda não existe, será criado no primeiro salvamento'));
  });
  Logger.log('Tudo certo: o script consegue ler o repositório ' + cfg.repo + '.');
}
