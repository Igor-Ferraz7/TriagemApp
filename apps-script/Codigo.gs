/**
 * Atendimentos — guarda as fichas num CSV dentro de um repositório do GitHub.
 *
 * A página (GitHub Pages) conversa com este script; o script confere a senha da equipe
 * e lê/grava o CSV pela API do GitHub. O token do GitHub fica só aqui, nas Propriedades
 * do script, nunca na página (que é pública).
 *
 * Propriedades do script (Configurações do projeto → Propriedades do script):
 *   SENHA           senha da equipe (a mesma para todos)
 *   GITHUB_TOKEN    token "fine-grained" só do repositório dos dados, com Contents: Read and write
 *   GITHUB_REPO     dono/repositorio, por exemplo Igor-Ferraz7/atendimento-med-dados
 *   GITHUB_ARQUIVO  (opcional) caminho do CSV; padrão atendimentos.csv
 *   GITHUB_RAMO     (opcional) padrão main
 */

var SETORES = ['triagem', 'medicina', 'fisioterapia', 'odontologia', 'psicologia'];
var NOMES_SETOR = { triagem: 'Triagem', medicina: 'Medicina', fisioterapia: 'Fisioterapia', odontologia: 'Odontologia', psicologia: 'Psicologia' };
var COLUNAS = ['id', 'numero', 'criado_em', 'atualizado_em', 'nome', 'nascimento', 'idade', 'sexo', 'telefone', 'bairro',
  'queixa', 'pa', 'fc', 'glicemia', 'temperatura', 'saturacao', 'peso', 'altura', 'triagem', 'triagem_hora',
  'medicina', 'medicina_hora', 'medicina_obs',
  'fisioterapia', 'fisioterapia_hora', 'fisioterapia_obs',
  'odontologia', 'odontologia_hora', 'odontologia_obs',
  'psicologia', 'psicologia_hora', 'psicologia_obs',
  'observacoes'];
var FIXAS = ['id', 'numero', 'criado_em', 'atualizado_em'];
var STATUS = ['', 'aguardando', 'atendido'];
var MAX_ERROS = 8;
var BLOQUEIO_SEG = 15 * 60;
var CACHE_SEG = 120;

// ---------------- Entrada ----------------

function doGet() {
  return json({ ok: true, servico: 'atendimentos' });
}

function doPost(e) {
  var d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, erro: 'pedido' }); }
  var cfg = config();
  if (!cfg.senha || !cfg.token || !cfg.repo) return json({ ok: false, erro: 'config' });

  var aviso = conferirSenha(String(d.senha || ''), cfg.senha);
  if (aviso) return json({ ok: false, erro: aviso });

  try {
    if (d.acao === 'listar') {
      return json({ ok: true, fichas: paraPagina(lerFichas(cfg, false).fichas) });
    }
    if (d.acao === 'salvar' || d.acao === 'marcar' || d.acao === 'excluir') {
      return json(alterar(cfg, d));
    }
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
  return {
    senha: p.getProperty('SENHA') || '',
    token: p.getProperty('GITHUB_TOKEN') || '',
    repo: (p.getProperty('GITHUB_REPO') || '').trim(),
    arquivo: (p.getProperty('GITHUB_ARQUIVO') || 'atendimentos.csv').trim(),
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

// ---------------- Regras das fichas ----------------

function alterar(cfg, d) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, erro: 'ocupado' };
  try {
    for (var tentativa = 0; tentativa < 3; tentativa++) {
      var atual = lerFichas(cfg, tentativa > 0);
      var fichas = atual.fichas;
      var r = aplicar(fichas, d);
      if (!r.ok) return { ok: false, erro: r.erro, fichas: paraPagina(fichas) };
      var texto = gerarCsv(fichas, atual.colunas);
      try {
        var sha = gravarGithub(cfg, texto, atual.sha, r.mensagem);
        guardarCache(texto, sha);
        return { ok: true, ficha: r.ficha ? paraPagina([r.ficha])[0] : null, fichas: paraPagina(fichas) };
      } catch (err) {
        if (String(err.message) !== 'conflito') throw err;
        limparCache(); // alguém mexeu no arquivo direto no GitHub: lê de novo e refaz
      }
    }
    return { ok: false, erro: 'ocupado' };
  } finally {
    lock.releaseLock();
  }
}

function aplicar(fichas, d) {
  var agora = agoraTexto();
  var f, mensagem;
  if (d.acao === 'excluir') {
    for (var i = 0; i < fichas.length; i++) {
      if (fichas[i].id === String(d.id)) {
        mensagem = 'Ficha ' + fichas[i].numero + ' (' + diaCurto(fichas[i]) + '): excluída';
        fichas.splice(i, 1);
        return { ok: true, mensagem: mensagem };
      }
    }
    return { ok: false, erro: 'nao_encontrada' };
  }

  var campos = d.acao === 'marcar' ? {} : (d.campos || {});
  if (d.acao === 'marcar') {
    if (SETORES.indexOf(d.setor) < 0) return { ok: false, erro: 'acao' };
    campos[d.setor] = d.status;
  }

  if (d.acao === 'salvar' && !d.id) {
    if (!String(campos.nome || '').trim()) return { ok: false, erro: 'nome' };
    var hoje = agora.slice(0, 10), maior = 0;
    fichas.forEach(function (x) { if (String(x.criado_em).slice(0, 10) === hoje) maior = Math.max(maior, Number(x.numero) || 0); });
    f = {};
    COLUNAS.forEach(function (c) { f[c] = ''; });
    f.id = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
    f.numero = String(maior + 1);
    f.criado_em = agora;
    fichas.push(f);
    mensagem = 'Ficha ' + f.numero + ' (' + diaCurto(f) + '): nova';
  } else {
    f = fichas.filter(function (x) { return x.id === String(d.id); })[0];
    if (!f) return { ok: false, erro: 'nao_encontrada' };
    mensagem = 'Ficha ' + f.numero + ' (' + diaCurto(f) + '): ' +
      (d.acao === 'marcar' ? NOMES_SETOR[d.setor] + ' ' + (d.status === 'atendido' ? 'atendido' : 'de volta à fila') : 'editada');
  }

  Object.keys(campos).forEach(function (c) {
    if (COLUNAS.indexOf(c) < 0 || FIXAS.indexOf(c) >= 0 || /_hora$/.test(c)) return;
    var v = String(campos[c] == null ? '' : campos[c]).replace(/\r\n?/g, '\n').trim();
    v = v.slice(0, /_obs$|^queixa$|^observacoes$/.test(c) ? 1000 : 120);
    if (SETORES.indexOf(c) >= 0) {
      if (STATUS.indexOf(v) < 0) return;
      if (v === 'atendido' && f[c] !== 'atendido') f[c + '_hora'] = agora.slice(11);
      if (v !== 'atendido') f[c + '_hora'] = '';
    }
    if (c === 'nome' && !v) return; // ficha sem nome, não
    f[c] = v;
  });
  f.atualizado_em = agora;
  return { ok: true, ficha: f, mensagem: mensagem };
}

function paraPagina(fichas) {
  return fichas.map(function (f) {
    var o = {};
    COLUNAS.forEach(function (c) { o[c] = f[c] == null ? '' : String(f[c]); });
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

function gerarCsv(fichas, colunasArquivo) {
  // Colunas desconhecidas que alguém acrescentou no arquivo continuam lá, no fim.
  var colunas = COLUNAS.concat((colunasArquivo || []).filter(function (c) { return c && COLUNAS.indexOf(c) < 0; }));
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
  if (!linhas.length) return { colunas: COLUNAS.slice(), fichas: [] };
  var cab = linhas[0].map(function (c) { return String(c).trim(); });
  var fichas = linhas.slice(1).map(function (l) {
    var f = {};
    cab.forEach(function (c, i) { f[c] = l[i] == null ? '' : l[i]; });
    COLUNAS.forEach(function (c) { if (f[c] == null) f[c] = ''; });
    return f;
  }).filter(function (f) { return f.id; });
  return { colunas: cab, fichas: fichas };
}

// ---------------- GitHub ----------------

function urlArquivo(cfg) {
  return 'https://api.github.com/repos/' + cfg.repo + '/contents/' +
    cfg.arquivo.split('/').map(encodeURIComponent).join('/');
}
function cabecalhos(cfg) {
  return { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
}

function lerFichas(cfg, semCache) {
  var c = semCache ? null : lerCache();
  var arq = c || lerGithub(cfg);
  if (!c) guardarCache(arq.texto, arq.sha);
  var r = textoParaFichas(arq.texto);
  return { fichas: r.fichas, colunas: r.colunas, sha: arq.sha };
}

function lerGithub(cfg) {
  var resp = UrlFetchApp.fetch(urlArquivo(cfg) + '?ref=' + encodeURIComponent(cfg.ramo), { headers: cabecalhos(cfg), muteHttpExceptions: true });
  var cod = resp.getResponseCode();
  if (cod === 404) return { texto: '', sha: '' }; // arquivo ainda não existe: o primeiro salvamento cria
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

function gravarGithub(cfg, texto, sha, mensagem) {
  var corpo = { message: mensagem, content: Utilities.base64Encode(texto, Utilities.Charset.UTF_8), branch: cfg.ramo };
  if (sha) corpo.sha = sha;
  var resp = UrlFetchApp.fetch(urlArquivo(cfg), {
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

function guardarCache(texto, sha) {
  var cache = CacheService.getScriptCache();
  var partes = {}, n = Math.ceil(texto.length / PEDACO) || 1;
  if (n > 9) { limparCache(); return; } // arquivo grande: lê sempre do GitHub
  for (var i = 0; i < n; i++) partes['csv_' + i] = texto.slice(i * PEDACO, (i + 1) * PEDACO);
  partes.csv_n = String(n);
  partes.csv_sha = sha || '';
  cache.putAll(partes, CACHE_SEG);
}
function lerCache() {
  var cache = CacheService.getScriptCache();
  var n = Number(cache.get('csv_n') || 0);
  if (!n) return null;
  var chaves = ['csv_sha'];
  for (var i = 0; i < n; i++) chaves.push('csv_' + i);
  var v = cache.getAll(chaves);
  var texto = '';
  for (var k = 0; k < n; k++) {
    if (v['csv_' + k] == null) return null;
    texto += v['csv_' + k];
  }
  if (v.csv_sha == null) return null;
  return { texto: texto, sha: v.csv_sha };
}
function limparCache() {
  var chaves = ['csv_n', 'csv_sha'];
  for (var i = 0; i < 10; i++) chaves.push('csv_' + i);
  CacheService.getScriptCache().removeAll(chaves);
}

// ---------------- Rodar uma vez pelo editor ----------------

/** Confere as propriedades e o acesso ao GitHub, e cria o CSV com o cabeçalho se ainda não existir. */
function configurar() {
  var cfg = config();
  var faltando = [];
  if (!cfg.senha) faltando.push('SENHA');
  if (!cfg.token) faltando.push('GITHUB_TOKEN');
  if (!cfg.repo) faltando.push('GITHUB_REPO');
  if (faltando.length) throw new Error('Faltam propriedades do script: ' + faltando.join(', '));
  limparCache();
  var arq = lerGithub(cfg);
  if (!arq.sha) {
    var sha = gravarGithub(cfg, gerarCsv([], COLUNAS), '', 'Cria o CSV de atendimentos');
    Logger.log('Criei ' + cfg.arquivo + ' em ' + cfg.repo + ' (sha ' + sha + ').');
  } else {
    Logger.log('Tudo certo: ' + cfg.arquivo + ' em ' + cfg.repo + ' tem ' + textoParaFichas(arq.texto).fichas.length + ' fichas.');
  }
}
