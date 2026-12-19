(function () {
  'use strict';

  const API = ((window.ATENDIMENTO_CONFIG && window.ATENDIMENTO_CONFIG.urlScript) || '').trim();
  const DEMO = !API;
  const FORMS = window.FORMULARIOS;
  const TIPOS = Object.keys(FORMS);
  const NOME_TIPO = { geral: 'Triagem geral', odonto: 'Odontológica' };
  // Todas as áreas que têm fila, das duas fichas.
  const AREAS = [];
  TIPOS.forEach((t) => FORMS[t].setores.forEach((s) => AREAS.push(Object.assign({ tipo: t }, s))));
  const AREA = Object.fromEntries(AREAS.map((a) => [a.id, a]));
  const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

  const el = (id) => document.getElementById(id);
  const lista = el('lista');
  const dialogo = el('dialogo-ficha');
  const corpo = el('corpo-ficha');

  let fichas = [];             // [{ tipo, id, numero, criado_em, ...campos }]
  let aba = lerLocal('triagem-aba') || 'fichas';
  let area = lerLocal('triagem-area') || 'medicina';
  let busca = '';
  let senha = lerLocal('triagem-senha') || '';
  let carregou = false;
  let aberta = null;           // ficha aberta (null = nova)
  let tipoAberto = 'geral';
  let valores = {};            // o que está na janela agora
  let inicial = '{}';          // como a janela abriu, para saber se algo foi digitado
  let modo = 'novo';           // novo · editar · profissional (parte depois do atendimento)
  let urgManual = false;       // quem faz a triagem escolheu a classificação (não segue mais a sugestão)

  // ---------- utilidades ----------

  function lerLocal(c) { try { return localStorage.getItem(c); } catch (e) { return null; } }
  function gravarLocal(c, v) { try { if (v === null) localStorage.removeItem(c); else localStorage.setItem(c, v); } catch (e) { /* segue */ } }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function semAcento(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function d2(n) { return String(n).padStart(2, '0'); }
  function hojeISO() { const d = new Date(); return d.getFullYear() + '-' + d2(d.getMonth() + 1) + '-' + d2(d.getDate()); }
  function agora() { const d = new Date(); return hojeISO() + ' ' + d2(d.getHours()) + ':' + d2(d.getMinutes()); }
  const diaDe = (f) => String(f.criado_em || '').slice(0, 10);
  const horaDe = (f) => String(f.criado_em || '').slice(11, 16);
  const deHoje = (f) => diaDe(f) === hojeISO();
  function nomeDia(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    const base = d + ' de ' + MESES[m - 1];
    return iso === hojeISO() ? 'Hoje · ' + base : DIAS[new Date(a, m - 1, d).getDay()] + ', ' + base;
  }
  let tToast;
  function toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.add('ver');
    clearTimeout(tToast);
    tToast = setTimeout(() => t.classList.remove('ver'), 2800);
  }
  // Janela de confirmação da própria página (o confirm do navegador é feio no celular).
  function confirmar(texto, sim) {
    return new Promise((ok) => {
      const d = el('dialogo-confirma');
      el('texto-confirma').textContent = texto;
      el('confirma-sim').textContent = sim || 'Sim';
      const fim = (v) => { d.close(); el('confirma-sim').onclick = el('confirma-nao').onclick = null; ok(v); };
      el('confirma-sim').onclick = () => fim(true);
      el('confirma-nao').onclick = () => fim(false);
      d.oncancel = (ev) => { ev.preventDefault(); fim(false); };
      d.showModal();
    });
  }

  // Campos das seções que o profissional preenche depois do atendimento.
  const CAMPOS_PROF = {};
  TIPOS.forEach((t) => {
    const ks = [];
    FORMS[t].secoes.filter((s) => s.depois).forEach((s) => s.campos.forEach((c) => {
      if (!c.chave) return;
      ks.push(c.chave);
      if (c.tipo === 'simnao') ks.push(c.chave + '_qual');
      if (c.tipo === 'varias') ks.push(c.chave + '_outros');
    }));
    CAMPOS_PROF[t] = ks;
  });
  const temParteProf = (t) => CAMPOS_PROF[t].length > 0;
  const faltaProf = (f) => temParteProf(f.tipo) && !CAMPOS_PROF[f.tipo].some((k) => String(f[k] || '').trim());

  // ---------- classificação na fila ----------
  // Sugestão a partir do que foi anotado. Quem faz a triagem confirma ou troca.
  // Os limites estão aqui, num lugar só, para a equipe de saúde conferir e ajustar.
  const NIVEIS = {
    urgente: { nome: 'Urgente', ordem: 0 },
    prioritario: { nome: 'Prioritário', ordem: 1 },
    normal: { nome: 'Normal', ordem: 2 }
  };
  const ordemUrg = (f) => (NIVEIS[f.urgencia] || NIVEIS.normal).ordem;
  function numero(v) { const n = parseFloat(String(v || '').replace(',', '.')); return isNaN(n) ? null : n; }
  function mmHg(v) { const n = numero(v); return n === null ? null : (n < 30 ? n * 10 : n); } // 15 = 150
  function sugerirUrgencia(v) {
    const urg = [], pri = [];
    const max = mmHg(v.pa_max), min = mmHg(v.pa_min), sat = numero(v.saturacao), temp = numero(v.temperatura), idade = numero(v.idade);
    const pa = (v.pa_max || '?') + 'x' + (v.pa_min || '?');
    if ((max !== null && max >= 180) || (min !== null && min >= 110)) urg.push('PA muito alta (' + pa + ')');
    else if ((max !== null && max >= 160) || (min !== null && min >= 100)) pri.push('PA alta (' + pa + ')');
    if (max !== null && max < 90) urg.push('PA baixa (' + pa + ')');
    if (sat !== null && sat > 0 && sat < 92) urg.push('saturação ' + v.saturacao + '%');
    else if (sat !== null && sat > 0 && sat < 95) pri.push('saturação ' + v.saturacao + '%');
    if (temp !== null && temp >= 39) urg.push('febre ' + v.temperatura + ' °C');
    else if (temp !== null && temp >= 37.8) pri.push('febre ' + v.temperatura + ' °C');
    if (idade !== null && idade >= 60) pri.push(idade >= 80 ? '80 anos ou mais' : '60 anos ou mais');
    if (v.gravidez === 'Sim') pri.push('gestante');
    if (urg.length) return { nivel: 'urgente', motivos: urg.concat(pri) };
    if (pri.length) return { nivel: 'prioritario', motivos: pri };
    return { nivel: 'normal', motivos: [] };
  }
  const CAMPOS_URG = ['pa_max', 'pa_min', 'saturacao', 'temperatura', 'idade', 'gravidez'];

  // ---------- comunicação ----------

  let fila = Promise.resolve();
  function enviar(acao, dados) {
    const p = fila.then(() => enviarAgora(acao, dados));
    fila = p.catch(() => {});
    return p;
  }
  async function enviarAgora(acao, dados) {
    if (DEMO) return demoAcao(acao, dados || {});
    // Sem cabeçalho de JSON de propósito: o Google Apps Script recusa a checagem prévia que o navegador faria.
    const r = await fetch(API, { method: 'POST', body: JSON.stringify(Object.assign({ acao: acao, senha: senha }, dados)) });
    const j = await r.json();
    if (!j.ok && j.erro === 'senha' && acao !== 'entrar') sair('A senha mudou. Entre de novo.');
    return j;
  }
  const ERROS = {
    senha: 'Senha incorreta.',
    bloqueado: 'Muitas tentativas erradas. Espere 15 minutos.',
    nao_encontrada: 'Essa ficha não existe mais. A lista foi atualizada.',
    nome: 'Preencha o nome.',
    config: 'O script não está configurado (senha, token ou repositório).',
    github: 'O GitHub não respondeu. Tente de novo.',
    ocupado: 'Muita gente salvando ao mesmo tempo. Tente de novo.'
  };
  const msgErro = (j) => ERROS[j && j.erro] || ('Não deu certo' + (j && j.detalhe ? ': ' + j.detalhe : '.'));

  function receber(j) {
    if (!j || !j.fichas) return;
    const todas = [];
    TIPOS.forEach((t) => (j.fichas[t] || []).forEach((f) => todas.push(Object.assign({ tipo: t }, f))));
    fichas = todas;
    carregou = true;
    desenhar();
  }

  let atualizando = false;
  async function atualizar(manual) {
    if (atualizando) return;
    atualizando = true;
    el('atualizar').classList.add('girando');
    try {
      const j = await enviar('listar');
      if (j.ok) receber(j);
      else if (manual || !carregou) toast(msgErro(j));
    } catch (e) {
      if (manual || !carregou) toast('Sem conexão. Confira a internet.');
    } finally {
      atualizando = false;
      el('atualizar').classList.remove('girando');
    }
  }

  // ---------- entrar e sair ----------

  function mostrarApp() {
    el('tela-entrar').hidden = true;
    el('tela-app').hidden = false;
    el('aviso-demo').hidden = !DEMO;
    desenhar();
    atualizar();
  }
  function sair(msg) {
    senha = '';
    gravarLocal('triagem-senha', null);
    fichas = [];
    if (dialogo.open) dialogo.close();
    el('tela-app').hidden = true;
    el('tela-entrar').hidden = false;
    el('erro-entrar').textContent = msg || '';
    el('senha').value = '';
  }
  el('form-entrar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const b = el('botao-entrar');
    senha = el('senha').value;
    b.disabled = true; b.textContent = 'Entrando…';
    el('erro-entrar').textContent = '';
    try {
      const j = await enviarAgora('listar');
      if (j.ok) { gravarLocal('triagem-senha', senha); receber(j); mostrarApp(); }
      else el('erro-entrar').textContent = msgErro(j);
    } catch (e) {
      el('erro-entrar').textContent = 'Sem conexão. Confira a internet.';
    } finally {
      b.disabled = false; b.textContent = 'Entrar';
    }
  });
  el('sair').addEventListener('click', async () => {
    if (await confirmar('Sair deste aparelho? Vai precisar da senha para entrar de novo.', 'Sair')) sair();
  });

  // ---------- lista de fichas e fila ----------

  function passaBusca(f) {
    if (!busca) return true;
    const b = semAcento(busca).trim();
    if (/^\d{1,4}$/.test(b) && String(f.numero) === b) return true;
    const dig = b.replace(/\D/g, '');
    if (dig.length >= 4 && String(f.telefone || '').replace(/\D/g, '').includes(dig)) return true;
    return semAcento(f.nome).includes(b);
  }

  function etiquetasFila(f) {
    return FORMS[f.tipo].setores.filter((s) => f['fila_' + s.id]).map((s) => {
      const st = f['fila_' + s.id];
      const cls = st === 'atendido' ? 'feito' : st === 'faltou' ? '' : 'fila';
      return `<span class="etiqueta ${cls}">${esc(s.nome)}${st === 'atendido' ? ' ✓' : st === 'faltou' ? ' · faltou' : ''}</span>`;
    }).join('');
  }

  function linhaFicha(f, acao) {
    const det = [NOME_TIPO[f.tipo]];
    if (f.idade) det.push(esc(f.idade) + ' anos');
    if (f.pa_max) det.push('PA ' + esc(f.pa_max) + 'x' + esc(f.pa_min || '?'));
    const nv = NIVEIS[f.urgencia];
    const tags = (nv && f.urgencia !== 'normal' ? `<span class="etiqueta urg-${f.urgencia}">${nv.nome}</span>` : '') + etiquetasFila(f) +
      (faltaProf(f) ? '<span class="etiqueta pend">Falta parte do profissional</span>' : '');
    return `<div class="linha">
      <div class="data"><b>${esc(f.numero)}</b><small>${esc(horaDe(f))}</small></div>
      <div class="info" role="button" tabindex="0" data-abrir="${esc(f.tipo)}|${esc(f.id)}" aria-label="Abrir ficha de ${esc(f.nome)}">
        <div class="titulo">${esc(f.nome || 'Sem nome')}</div>
        <div class="detalhe">${det.join(' · ')}</div>
        ${tags ? `<div class="etiquetas">${tags}</div>` : ''}
      </div>
      ${acao ? `<div class="acao">${acao}</div>` : ''}
    </div>`;
  }
  const bloco = (titulo, itens, fnLinha) => `<section class="semana"><h2 class="semana-titulo">${titulo}</h2>${itens.map(fnLinha).join('')}</section>`;

  function desenharAbas() {
    document.querySelectorAll('[data-aba]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.aba === aba)));
    el('filtros').hidden = aba !== 'fila';
    if (aba === 'fila') {
      const hoje = fichas.filter(deHoje);
      el('filtros').innerHTML = AREAS.map((a) => {
        const n = hoje.filter((f) => f['fila_' + a.id] === 'aguardando').length;
        return `<button type="button" class="filtro" data-area="${a.id}" aria-pressed="${a.id === area}">${esc(a.nome)}${n ? ` <span class="filtro-n">${n}</span>` : ''}</button>`;
      }).join('');
    }
  }

  function desenhar() {
    desenharAbas();
    const hoje = fichas.filter(deHoje);
    let html = '';
    if (aba === 'fichas') {
      const g = hoje.filter((f) => f.tipo === 'geral').length, o = hoje.length - g;
      el('contagem').textContent = `${hoje.length} ${hoje.length === 1 ? 'ficha' : 'fichas'} hoje · ${g} triagem geral · ${o} odontológica`;
      el('fila-n').textContent = '';
      el('progresso').querySelector('.barra').hidden = true;
      const base = fichas.filter(passaBusca).sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)) || b.numero - a.numero);
      const dias = [];
      base.forEach((f) => {
        const d = diaDe(f);
        let grupo = dias.find((x) => x.d === d);
        if (!grupo) { grupo = { d: d, itens: [] }; dias.push(grupo); }
        grupo.itens.push(f);
      });
      html = dias.map((gr) => bloco(esc(nomeDia(gr.d)) + ' · ' + gr.itens.length, gr.itens, (f) => linhaFicha(f))).join('');
      if (!html) html = `<p class="vazio">${busca ? 'Ninguém encontrado.' : carregou ? 'Nenhuma ficha ainda. Toque em um dos tipos acima para começar.' : 'Carregando…'}</p>`;
    } else {
      const a = AREA[area] ? area : AREAS[0].id;
      const k = 'fila_' + a;
      const daArea = hoje.filter((f) => f[k]);
      const espera = daArea.filter((f) => f[k] === 'aguardando').sort((x, y) => ordemUrg(x) - ordemUrg(y) || x.numero - y.numero);
      const feitos = daArea.filter((f) => f[k] === 'atendido').sort((x, y) => String(y[k + '_hora']).localeCompare(String(x[k + '_hora'])));
      el('contagem').textContent = `${AREA[a].nome}: ${feitos.length} de ${daArea.length} atendidos`;
      el('fila-n').textContent = espera.length ? `${espera.length} na fila` : '';
      el('progresso').querySelector('.barra').hidden = false;
      el('barra').style.width = daArea.length ? (feitos.length / daArea.length * 100) + '%' : '0';
      const e = espera.filter(passaBusca), fe = feitos.filter(passaBusca);
      const botaoAtender = (f) => temParteProf(f.tipo)
        ? `<button type="button" class="quero" data-prof="${esc(f.tipo)}|${esc(f.id)}">Atender</button>`
        : `<button type="button" class="quero" data-marcar="${esc(f.tipo)}|${esc(f.id)}|${a}|atendido">Atender</button>`;
      if (e.length) html += bloco('Na fila · ' + e.length + ' · urgentes primeiro, depois ordem de chegada', e, (f) => linhaFicha(f, botaoAtender(f)));
      if (fe.length) html += bloco('Atendidos · ' + fe.length, fe, (f) => linhaFicha(f, `<button type="button" class="voce" data-marcar="${esc(f.tipo)}|${esc(f.id)}|${a}|aguardando">Atendido</button>`));
      if (!html) html = `<p class="vazio">${busca ? 'Ninguém encontrado.' : 'Ninguém na fila de ' + esc(AREA[a].nome) + ' hoje.'}</p>`;
    }
    lista.innerHTML = html;
  }

  document.querySelector('.abas').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-aba]');
    if (!b) return;
    aba = b.dataset.aba; gravarLocal('triagem-aba', aba); desenhar();
  });
  el('filtros').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-area]');
    if (!b) return;
    area = b.dataset.area; gravarLocal('triagem-area', area); desenhar();
  });
  el('busca').addEventListener('input', (ev) => { busca = ev.target.value; desenhar(); });
  el('atualizar').addEventListener('click', () => atualizar(true));
  document.querySelector('.novas').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-nova]');
    if (b) abrir(b.dataset.nova, null);
  });

  const achar = (tipo, id) => fichas.find((f) => f.tipo === tipo && f.id === id);
  lista.addEventListener('click', (ev) => {
    const m = ev.target.closest('[data-marcar]');
    if (m) { const [t, id, a, st] = m.dataset.marcar.split('|'); marcar(t, id, a, st); return; }
    const pr = ev.target.closest('[data-prof]');
    if (pr) { const [t, id] = pr.dataset.prof.split('|'); abrir(t, achar(t, id), 'profissional'); return; }
    const a = ev.target.closest('[data-abrir]');
    if (a) { const [t, id] = a.dataset.abrir.split('|'); abrir(t, achar(t, id)); }
  });
  lista.addEventListener('keydown', (ev) => {
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[data-abrir]')) {
      ev.preventDefault();
      const [t, id] = ev.target.dataset.abrir.split('|');
      abrir(t, achar(t, id));
    }
  });

  async function marcar(tipo, id, a, status) {
    const f = achar(tipo, id);
    if (!f) return;
    if (status === 'aguardando' && !(await confirmar(`Devolver ${f.nome} para a fila de ${AREA[a].nome}?`, 'Devolver'))) return;
    const k = 'fila_' + a, antes = [f[k], f[k + '_hora']];
    f[k] = status; f[k + '_hora'] = status === 'atendido' ? agora().slice(11) : '';
    desenhar();
    try {
      const j = await enviar('marcar', { tipo: tipo, id: id, setor: a, status: status });
      if (j.ok) { receber(j); if (status === 'atendido') toast(`Nº ${f.numero} · ${f.nome}: atendido em ${AREA[a].nome}`); }
      else { f[k] = antes[0]; f[k + '_hora'] = antes[1]; receber(j); desenhar(); toast(msgErro(j)); }
    } catch (e) {
      f[k] = antes[0]; f[k + '_hora'] = antes[1]; desenhar(); toast('Não salvou: sem conexão.');
    }
  }

  // ---------- formulário (montado a partir de formularios.js) ----------

  const ehQual = (op) => /qual\?$/i.test(op);
  const valorOpcao = (op) => op.replace(/,\s*qual\?$/i, '').replace(/:$/, '');
  const ehOutros = (op) => /^Outros/i.test(op);
  const lista_ = (v) => String(v || '').split(';').map((x) => x.trim()).filter(Boolean);

  function htmlCampo(c) {
    const id = 'c-' + (c.chave || Math.random().toString(36).slice(2));
    const v = (k) => esc(valores[k] || '');
    const rot = c.semRotulo ? '' : `<label class="lb" for="${id}">${esc(c.rotulo)}${c.obrigatorio ? ' <span class="obrig">obrigatório</span>' : ''}</label>`;
    const meio = c.meio ? ' meio' : '';
    switch (c.tipo) {
      case 'texto':
        return `<div class="campo${meio}">${rot}<input id="${id}" data-k="${c.chave}" value="${v(c.chave)}" maxlength="200" autocomplete="off"${c.teclado ? ` inputmode="${c.teclado}"` : ''}${c.dica ? ` placeholder="${esc(c.dica)}"` : ''}></div>`;
      case 'numero':
        return `<div class="campo${meio}">${rot}<div class="com-unidade"><input id="${id}" data-k="${c.chave}" value="${v(c.chave)}" inputmode="${c.decimal ? 'decimal' : 'numeric'}" maxlength="8">${c.unidade ? `<span>${esc(c.unidade)}</span>` : ''}</div></div>`;
      case 'data':
        return `<div class="campo${meio}">${rot}<input id="${id}" type="date" data-k="${c.chave}" value="${v(c.chave)}"></div>`;
      case 'pa':
        return `<div class="campo">${rot.replace(`for="${id}"`, `for="${id}"`)}<div class="com-unidade pa"><input id="${id}" data-k="${c.chave}_max" value="${v(c.chave + '_max')}" inputmode="numeric" maxlength="4" aria-label="Pressão máxima"><span>x</span><input data-k="${c.chave}_min" value="${v(c.chave + '_min')}" inputmode="numeric" maxlength="4" aria-label="Pressão mínima"><span>mmHg</span></div></div>`;
      case 'area':
        return `<div class="campo">${rot}<textarea id="${id}" data-k="${c.chave}" rows="${c.linhas || 3}" maxlength="2000"${c.semRotulo ? ` aria-label="${esc(c.rotulo)}"` : ''}>${v(c.chave)}</textarea></div>`;
      case 'marcar':
        return `<label class="caixa"><input type="checkbox" data-k="${c.chave}" ${valores[c.chave] ? 'checked' : ''}> ${esc(c.rotulo)}</label>`;
      case 'aviso':
        return `<p class="aviso-texto">${esc(c.texto)}</p>`;
      case 'opcoes':
      case 'simnao': {
        const atual = valores[c.chave] || '';
        const chips = c.opcoes.map((op) => `<button type="button" class="opcao" data-op="${c.chave}" data-v="${esc(valorOpcao(op))}" aria-pressed="${atual === valorOpcao(op)}">${esc(op)}</button>`).join('');
        const temQual = c.tipo === 'simnao';
        const qualAberto = temQual && c.opcoes.some((op) => ehQual(op) && valorOpcao(op) === atual);
        return `<div class="campo${meio}"><span class="lb">${esc(c.rotulo)}</span><div class="opcoes" role="group" aria-label="${esc(c.rotulo)}">${chips}</div>` +
          (temQual ? `<input class="qual" data-k="${c.chave}_qual" value="${v(c.chave + '_qual')}" placeholder="Qual?" aria-label="${esc(c.rotulo)} Qual?" maxlength="200"${qualAberto ? '' : ' hidden'}>` : '') + '</div>';
      }
      case 'varias': {
        const sel = lista_(valores[c.chave]);
        const chips = c.opcoes.map((op) => `<button type="button" class="opcao" data-multi="${c.chave}" data-v="${esc(valorOpcao(op))}" aria-pressed="${sel.includes(valorOpcao(op))}">${esc(op)}</button>`).join('');
        const temOutros = c.opcoes.some(ehOutros);
        return `<div class="campo">${c.semRotulo ? '' : `<span class="lb">${esc(c.rotulo)}</span>`}<div class="opcoes" role="group" aria-label="${esc(c.rotulo)}">${chips}</div>` +
          (temOutros ? `<input class="qual" data-k="${c.chave}_outros" value="${v(c.chave + '_outros')}" placeholder="Outros: qual?" aria-label="${esc(c.rotulo)}: outros" maxlength="200"${sel.includes('Outros') ? '' : ' hidden'}>` : '') + '</div>';
      }
      case 'urgencia': {
        const s = sugerirUrgencia(valores);
        const atual = valores.urgencia || s.nivel;
        const chips = Object.keys(NIVEIS).map((n) => `<button type="button" class="opcao urg urg-${n}" data-urg="${n}" aria-pressed="${atual === n}">${NIVEIS[n].nome}${n === s.nivel ? ' <small>sugerido</small>' : ''}</button>`).join('');
        return `<div class="campo" id="caixa-urgencia"><div class="opcoes" role="group" aria-label="Classificação na fila">${chips}</div>
          <p class="dica" style="margin:8px 0 0">${s.motivos.length ? 'Sugestão pelos sinais: ' + esc(s.motivos.join(', ')) + '.' : 'Nenhum sinal de alerta anotado.'} ${urgManual && atual !== s.nivel ? '<b>Você escolheu outra classificação.</b>' : ''}</p>
          <p class="aviso-texto" style="margin-top:10px">Dor no peito, falta de ar forte, desmaio, confusão ou sangramento que não para: não espere a fila. Chame o SAMU (192).</p></div>`;
      }
      case 'setores': {
        const f = FORMS[tipoAberto];
        return `<div class="opcoes" role="group" aria-label="Atendimento">` + f.setores.map((s) => {
          const st = valores['fila_' + s.id] || '';
          const extra = st === 'atendido' ? ' ✓ atendido' : st === 'faltou' ? ' · faltou' : st === 'aguardando' && aberta ? ' · na fila' : '';
          return `<button type="button" class="opcao setor" data-setor="${s.id}" aria-pressed="${!!st}"><b>${esc(s.rotulo)}</b> ${esc(s.nome)}<small>${extra}</small></button>`;
        }).join('') + '</div>';
      }
    }
    return '';
  }

  function desenharFormulario() {
    const f = FORMS[tipoAberto];
    const secao = (s) => {
      const num = s.extra ? 'Fila' : (s.numero || d2(f.secoes.indexOf(s) + 1));
      return `<section class="secao-ficha">
        <h3><span class="num">${num}</span>${esc(s.titulo)}</h3>
        ${s.dica ? `<p class="dica">${esc(s.dica)}</p>` : ''}
        <div class="campos">${s.campos.map(htmlCampo).join('')}</div>
      </section>`;
    };
    const triagem = f.secoes.filter((s) => !s.depois), prof = f.secoes.filter((s) => s.depois);
    const nomesProf = prof.map((s) => s.numero + ' ' + s.titulo).join(', ');
    let h;
    if (modo === 'novo') {
      h = triagem.map(secao).join('');
      if (prof.length) h += `<p class="aviso-texto" style="margin-top:16px">Fica para o profissional, depois do atendimento: ${esc(nomesProf)}. Ele abre esta ficha pela aba <b>Fila</b>, em ${esc(f.setores.map((s) => s.nome).join(', '))}.</p>`;
      else if (f.setores.some((s) => s.sempre)) h += '<p class="dica" style="margin-top:12px">Ao salvar, a pessoa entra na fila.</p>';
    } else if (modo === 'profissional') {
      h = `<details class="resumo-triagem"><summary>Triagem inicial · toque para ver ou corrigir</summary>${triagem.map(secao).join('')}</details>` +
        '<p class="faixa-prof">Parte do profissional</p>' + prof.map(secao).join('');
    } else {
      h = triagem.map(secao).join('') + (prof.length ? '<p class="faixa-prof">Parte do profissional · depois do atendimento</p>' + prof.map(secao).join('') : '');
    }
    corpo.innerHTML = h;
  }

  function abrir(tipo, f, qualModo) {
    tipoAberto = tipo;
    aberta = f || null;
    modo = qualModo || (f ? 'editar' : 'novo');
    valores = {};
    if (f) FORMS[tipo].colunas.forEach((c) => { valores[c] = f[c] || ''; });
    else FORMS[tipo].secoes.forEach((s) => s.campos.forEach((c) => { if (c.tipo === 'data' && c.hoje) valores[c.chave] = hojeISO(); }));
    el('titulo-ficha').textContent = FORMS[tipo].titulo + (f ? ' · Nº ' + f.numero : '');
    el('sub-ficha').textContent = modo === 'profissional' ? (f.nome || '') + ' · parte do profissional'
      : f ? 'Criada ' + (deHoje(f) ? 'hoje' : diaDe(f).split('-').reverse().join('/')) + ' às ' + horaDe(f) : 'Preencha o que quiser. Só o nome é obrigatório.';
    el('salvar-ficha').textContent = modo === 'profissional' ? 'Salvar e concluir atendimento' : 'Salvar ficha';
    el('salvar-so').hidden = modo !== 'profissional';
    el('excluir-ficha').hidden = !f;
    el('erro-ficha').textContent = '';
    urgManual = !!(f && f.urgencia);
    inicial = JSON.stringify(valores);
    desenharFormulario();
    corpo.scrollTop = 0;
    dialogo.showModal();
    if (!f) setTimeout(() => { const i = corpo.querySelector('[data-k="nome"]'); if (i) i.focus(); }, 60);
    else setTimeout(() => { corpo.scrollTop = 0; }, 30); // abre sempre do começo
  }

  async function fecharFicha() {
    const ini = JSON.parse(inicial);
    const mexeu = Object.keys(Object.assign({}, ini, valores)).some((k) => String(valores[k] || '') !== String(ini[k] || ''));
    if (mexeu && !(await confirmar('Fechar sem salvar? O que foi digitado vai se perder.', 'Fechar'))) return;
    dialogo.close();
  }
  dialogo.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-fechar]')) { fecharFicha(); return; }
    const op = ev.target.closest('[data-op]');
    if (op) {
      const k = op.dataset.op, v = op.dataset.v;
      valores[k] = valores[k] === v ? '' : v; // toque de novo desmarca
      if (CAMPOS_URG.includes(k)) redesenharUrgencia();
      op.parentElement.querySelectorAll('[data-op]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === valores[k])));
      const qual = op.closest('.campo').querySelector('.qual');
      if (qual) {
        const abre = [...op.parentElement.querySelectorAll('[data-op]')].some((b) => b.dataset.v === valores[k] && ehQual(b.textContent));
        qual.hidden = !abre;
        if (abre) qual.focus();
      }
      return;
    }
    const mu = ev.target.closest('[data-multi]');
    if (mu) {
      const k = mu.dataset.multi, v = mu.dataset.v, sel = lista_(valores[k]);
      const i = sel.indexOf(v);
      if (i >= 0) sel.splice(i, 1); else sel.push(v);
      valores[k] = sel.join('; ');
      mu.setAttribute('aria-pressed', String(i < 0));
      if (v === 'Outros') {
        const q = mu.closest('.campo').querySelector('.qual');
        if (q) { q.hidden = i >= 0; if (i < 0) q.focus(); }
      }
      return;
    }
    const ug = ev.target.closest('[data-urg]');
    if (ug) { valores.urgencia = ug.dataset.urg; urgManual = true; redesenharUrgencia(); return; }
    const se = ev.target.closest('[data-setor]');
    if (se) {
      const k = 'fila_' + se.dataset.setor;
      if (valores[k]) valores[k] = '';
      else valores[k] = aberta && aberta[k] ? aberta[k] : 'aguardando';
      desenharFormulario();
    }
  });
  dialogo.addEventListener('cancel', (ev) => { ev.preventDefault(); fecharFicha(); });
  corpo.addEventListener('input', (ev) => {
    const k = ev.target.dataset.k;
    if (!k) return;
    valores[k] = ev.target.type === 'checkbox' ? (ev.target.checked ? 'Sim' : '') : ev.target.value;
    if (k === 'nome' && ev.target.value.trim()) el('erro-ficha').textContent = '';
    if (CAMPOS_URG.includes(k)) redesenharUrgencia();
  });
  corpo.addEventListener('change', (ev) => {
    const k = ev.target.dataset.k;
    if (k && ev.target.type === 'checkbox') valores[k] = ev.target.checked ? 'Sim' : '';
  });

  function redesenharUrgencia() {
    const caixa = el('caixa-urgencia');
    if (!caixa) return;
    if (!urgManual) valores.urgencia = '';
    caixa.outerHTML = htmlCampo({ chave: 'urgencia', tipo: 'urgencia' });
  }
  // Grava a classificação: a escolhida, ou a sugerida se ninguém mexeu.
  function fixarUrgencia() {
    const s = sugerirUrgencia(valores);
    if (!urgManual || !valores.urgencia) valores.urgencia = s.nivel;
    valores.urgencia_motivo = s.motivos.join('; ') + (valores.urgencia !== s.nivel ? (s.motivos.length ? '; ' : '') + 'classificação escolhida na triagem' : '');
  }

  // O que mudou em relação ao que estava salvo (ficha nova: tudo que foi preenchido).
  function mudancas() {
    const campos = {};
    FORMS[tipoAberto].colunas.forEach((c) => {
      if (c.endsWith('_hora')) return;
      let novo = String(valores[c] == null ? '' : valores[c]).trim();
      // "Qual?" e "Outros" só valem com a opção marcada.
      if (c.endsWith('_qual') && !/^Sim/.test(valores[c.slice(0, -5)] || '')) novo = '';
      if (c.endsWith('_outros') && !lista_(valores[c.slice(0, -7)]).includes('Outros')) novo = '';
      const velho = aberta ? String(aberta[c] == null ? '' : aberta[c]) : '';
      if (novo !== velho) campos[c] = novo;
    });
    return campos;
  }

  el('form-ficha').addEventListener('submit', (ev) => { ev.preventDefault(); salvar(modo === 'profissional'); });
  el('salvar-so').addEventListener('click', () => salvar(false));

  async function salvar(concluir) {
    if (!String(valores.nome || '').trim()) {
      el('erro-ficha').textContent = 'Preencha pelo menos o nome.';
      const i = corpo.querySelector('[data-k="nome"]');
      if (i) { i.focus(); i.scrollIntoView({ block: 'center' }); }
      return;
    }
    fixarUrgencia();
    const campos = mudancas();
    if (!aberta) FORMS[tipoAberto].setores.forEach((s) => { if (s.sempre) campos['fila_' + s.id] = 'aguardando'; });
    // Profissional concluiu: dá baixa na fila da(s) área(s) desta ficha.
    if (concluir) FORMS[tipoAberto].setores.forEach((s) => { if (aberta['fila_' + s.id] && aberta['fila_' + s.id] !== 'atendido') campos['fila_' + s.id] = 'atendido'; });
    if (aberta && !Object.keys(campos).length) { dialogo.close(); return; }
    const b = el('salvar-ficha'), textoB = b.textContent;
    b.disabled = true; el('salvar-so').disabled = true; b.textContent = 'Salvando…';
    el('erro-ficha').textContent = '';
    try {
      const j = await enviar('salvar', { tipo: tipoAberto, id: aberta ? aberta.id : '', campos: campos, ordem: FORMS[tipoAberto].colunas });
      if (j.ok) {
        receber(j);
        dialogo.close();
        const filas = FORMS[tipoAberto].setores.filter((s) => j.ficha['fila_' + s.id] === 'aguardando').map((s) => s.nome);
        toast(concluir ? `Nº ${j.ficha.numero} · ${j.ficha.nome}: atendimento concluído`
          : aberta ? `Ficha Nº ${j.ficha.numero} salva` : `Ficha Nº ${j.ficha.numero} · ${j.ficha.nome}` + (filas.length ? ` · fila: ${filas.join(', ')}` : ''));
      } else {
        receber(j);
        el('erro-ficha').textContent = msgErro(j);
      }
    } catch (e) {
      el('erro-ficha').textContent = 'Não salvou: sem conexão. O que você digitou continua aqui, tente de novo.';
    } finally {
      b.disabled = false; el('salvar-so').disabled = false; b.textContent = textoB;
    }
  }

  el('excluir-ficha').addEventListener('click', async () => {
    if (!aberta) return;
    if (!(await confirmar(`Excluir a ficha Nº ${aberta.numero} de ${aberta.nome}? Não dá para desfazer pela página.`, 'Excluir'))) return;
    try {
      const j = await enviar('excluir', { tipo: tipoAberto, id: aberta.id });
      receber(j);
      if (j.ok) { dialogo.close(); toast('Ficha excluída'); }
      else el('erro-ficha').textContent = msgErro(j);
    } catch (e) {
      el('erro-ficha').textContent = 'Sem conexão.';
    }
  });

  // ---------- modo demonstração: mesmas regras do Codigo.gs, salvando no aparelho ----------

  function demoBase() {
    try { const s = JSON.parse(lerLocal('triagem-demo')); if (s && s.geral) return s; } catch (e) { /* recomeça */ }
    return { geral: [], odonto: [] };
  }
  function demoAcao(acao, d) {
    const base = demoBase();
    const resp = (extra) => Object.assign({ ok: true, fichas: base }, extra);
    if (acao === 'listar') return resp();
    if (!FORMS[d.tipo]) return resp({ ok: false, erro: 'acao' });
    const lst = base[d.tipo];
    if (acao === 'excluir') {
      const i = lst.findIndex((f) => f.id === d.id);
      if (i < 0) return resp({ ok: false, erro: 'nao_encontrada' });
      lst.splice(i, 1);
      gravarLocal('triagem-demo', JSON.stringify(base));
      return resp();
    }
    let f;
    if (acao === 'salvar' && !d.id) {
      if (!String((d.campos || {}).nome || '').trim()) return resp({ ok: false, erro: 'nome' });
      const hoje = hojeISO();
      let maior = 0;
      TIPOS.forEach((t) => base[t].forEach((x) => { if (String(x.criado_em).slice(0, 10) === hoje) maior = Math.max(maior, Number(x.numero) || 0); }));
      f = { id: Math.random().toString(36).slice(2, 10), numero: maior + 1, criado_em: agora() };
      lst.push(f);
    } else {
      f = lst.find((x) => x.id === d.id);
      if (!f) return resp({ ok: false, erro: 'nao_encontrada' });
    }
    const campos = acao === 'marcar' ? { ['fila_' + d.setor]: d.status } : (d.campos || {});
    Object.keys(campos).forEach((c) => {
      if (!/^[a-z0-9_]{1,40}$/.test(c) || ['id', 'numero', 'criado_em', 'atualizado_em'].includes(c) || c.endsWith('_hora')) return;
      const v = String(campos[c]).slice(0, 2000);
      if (c.startsWith('fila_')) {
        if (!['', 'aguardando', 'atendido', 'faltou'].includes(v)) return;
        if (v === 'atendido' && f[c] !== 'atendido') f[c + '_hora'] = agora().slice(11);
        if (v !== 'atendido') f[c + '_hora'] = '';
      }
      if (c === 'nome' && !v.trim()) return;
      f[c] = v;
    });
    f.atualizado_em = agora();
    gravarLocal('triagem-demo', JSON.stringify(base));
    return resp({ ficha: f });
  }

  // ---------- início ----------

  const h = new Date();
  el('hoje').textContent = 'Missão Reino · ' + DIAS[h.getDay()] + ', ' + h.getDate() + ' de ' + MESES[h.getMonth()];
  if (!['fichas', 'fila'].includes(aba)) aba = 'fichas';
  if (!AREA[area]) area = AREAS[0].id;
  if (DEMO || senha) mostrarApp(); else sair();

  setInterval(() => {
    if (document.visibilityState === 'visible' && !dialogo.open && !el('tela-app').hidden) atualizar(false);
  }, 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !el('tela-app').hidden && !dialogo.open) atualizar(false);
  });
})();
