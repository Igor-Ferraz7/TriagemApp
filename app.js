(function () {
  'use strict';

  const API = ((window.ATENDIMENTO_CONFIG && window.ATENDIMENTO_CONFIG.urlScript) || '').trim();
  const DEMO = !API;

  // Mesma lista do Apps Script (COLUNAS em Codigo.gs). A ordem é a do CSV.
  const SETORES = [
    { id: 'triagem', nome: 'Triagem', curto: 'Triagem' },
    { id: 'medicina', nome: 'Medicina', curto: 'Medicina' },
    { id: 'fisioterapia', nome: 'Fisioterapia', curto: 'Fisio' },
    { id: 'odontologia', nome: 'Odontologia', curto: 'Odonto' },
    { id: 'psicologia', nome: 'Psicologia', curto: 'Psico' }
  ];
  const SETOR = Object.fromEntries(SETORES.map((s) => [s.id, s]));
  const CAMPOS_TEXTO = ['nome', 'nascimento', 'idade', 'sexo', 'telefone', 'bairro', 'queixa',
    'pa', 'fc', 'glicemia', 'temperatura', 'saturacao', 'peso', 'altura', 'observacoes'];
  const VITAIS = ['pa', 'fc', 'glicemia', 'temperatura', 'saturacao', 'peso', 'altura'];
  const COLUNAS = ['id', 'numero', 'criado_em', 'atualizado_em', 'nome', 'nascimento', 'idade', 'sexo', 'telefone', 'bairro',
    'queixa', 'pa', 'fc', 'glicemia', 'temperatura', 'saturacao', 'peso', 'altura', 'triagem', 'triagem_hora']
    .concat(...SETORES.slice(1).map((s) => [s.id, s.id + '_hora', s.id + '_obs']), ['observacoes']);
  const EDITAVEIS = COLUNAS.filter((c) => !['id', 'numero', 'criado_em', 'atualizado_em'].includes(c) && !c.endsWith('_hora'));
  const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

  const el = (id) => document.getElementById(id);
  const lista = el('lista');
  const dialogo = el('dialogo-ficha');
  const form = el('form-ficha');

  let fichas = [];
  let filtro = lerLocal('atend-filtro') || 'todos';
  let busca = '';
  let senha = lerLocal('atend-senha') || '';
  let aberta = null;          // ficha aberta na janela (null = nova)
  let triagemTocada = false;  // a pessoa mexeu na situação da triagem nesta janela
  let carregou = false;

  // ---------- Utilidades ----------

  function lerLocal(c) { try { return localStorage.getItem(c); } catch (e) { return null; } }
  function gravarLocal(c, v) { try { if (v === null) localStorage.removeItem(c); else localStorage.setItem(c, v); } catch (e) { /* segue */ } }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function semAcento(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function doisDig(n) { return String(n).padStart(2, '0'); }
  function hojeISO() { const d = new Date(); return d.getFullYear() + '-' + doisDig(d.getMonth() + 1) + '-' + doisDig(d.getDate()); }
  function agora() { const d = new Date(); return hojeISO() + ' ' + doisDig(d.getHours()) + ':' + doisDig(d.getMinutes()); }
  function diaDe(f) { return String(f.criado_em || '').slice(0, 10); }
  function horaDe(f) { return String(f.criado_em || '').slice(11, 16); }
  function num(v) { const n = parseFloat(String(v || '').replace(',', '.')); return isNaN(n) ? null : n; }
  function nomeDia(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    const data = new Date(a, m - 1, d);
    const base = d + ' de ' + MESES[m - 1];
    if (iso === hojeISO()) return 'Hoje · ' + base;
    return DIAS[data.getDay()] + ', ' + base;
  }

  let tempoToast;
  function toast(msg) {
    const t = el('toast');
    t.textContent = msg;
    t.classList.add('ver');
    clearTimeout(tempoToast);
    tempoToast = setTimeout(() => t.classList.remove('ver'), 2600);
  }

  function idadeDe(f) {
    if (f.nascimento) {
      const [a, m, d] = f.nascimento.split('-').map(Number);
      if (a) {
        const h = new Date();
        let i = h.getFullYear() - a;
        if (h.getMonth() + 1 < m || (h.getMonth() + 1 === m && h.getDate() < d)) i--;
        if (i >= 0 && i < 130) return i;
      }
    }
    const i = num(f.idade);
    return i === null ? null : Math.round(i);
  }

  // Sinais fora do normal ficam em vermelho na lista (só um alerta visual, não é diagnóstico).
  function sistolica(pa) {
    const n = num(String(pa || '').split(/[x/]/i)[0]);
    if (n === null) return null;
    return n < 30 ? n * 10 : n;
  }
  function vitaisResumo(f) {
    const partes = [];
    const s = sistolica(f.pa);
    if (f.pa) partes.push({ t: 'PA ' + f.pa, alerta: s !== null && (s >= 140 || s < 90) });
    const g = num(f.glicemia);
    if (g !== null) partes.push({ t: 'Glic ' + g, alerta: g >= 200 || g < 70 });
    const tp = num(f.temperatura);
    if (tp !== null) partes.push({ t: String(f.temperatura).replace('.', ',') + '°', alerta: tp >= 37.8 });
    const sat = num(f.saturacao);
    if (sat !== null) partes.push({ t: 'Sat ' + sat + '%', alerta: sat < 94 });
    return partes;
  }

  // ---------- Comunicação ----------

  // Uma conversa por vez com o script: assim a resposta mais nova sempre traz o estado mais novo.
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
    if (!j.ok && j.erro === 'senha') sair('A senha mudou ou expirou. Entre de novo.');
    return j;
  }

  const ERROS = {
    senha: 'Senha incorreta.',
    bloqueado: 'Muitas tentativas erradas. Espere 15 minutos.',
    nao_encontrada: 'Essa ficha não existe mais. A lista foi atualizada.',
    nome: 'Preencha o nome.',
    config: 'O script não está configurado (token ou repositório do GitHub).',
    github: 'O GitHub não respondeu. Tente de novo em instantes.',
    ocupado: 'Muita gente salvando ao mesmo tempo. Tente de novo.'
  };
  const msgErro = (j) => ERROS[j && j.erro] || ('Não deu certo' + (j && j.detalhe ? ': ' + j.detalhe : '.'));

  function receber(j) {
    if (j && Array.isArray(j.fichas)) { fichas = j.fichas; carregou = true; desenhar(); }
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

  // ---------- Entrar e sair ----------

  function mostrarApp() {
    el('tela-entrar').hidden = true;
    el('tela-app').hidden = false;
    el('aviso-demo').hidden = !DEMO;
    atualizar();
  }
  function sair(msg) {
    senha = '';
    gravarLocal('atend-senha', null);
    fichas = [];
    if (dialogo.open) dialogo.close();
    el('tela-app').hidden = true;
    el('tela-entrar').hidden = false;
    el('erro-entrar').textContent = msg || '';
    el('senha').value = '';
    el('senha').focus();
  }
  el('form-entrar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const botao = el('botao-entrar');
    senha = el('senha').value;
    botao.disabled = true;
    botao.textContent = 'Entrando…';
    el('erro-entrar').textContent = '';
    try {
      const j = await enviarAgora('listar');
      if (j.ok) {
        gravarLocal('atend-senha', senha);
        receber(j);
        mostrarApp();
      } else {
        el('erro-entrar').textContent = msgErro(j);
      }
    } catch (e) {
      el('erro-entrar').textContent = 'Sem conexão. Confira a internet.';
    } finally {
      botao.disabled = false;
      botao.textContent = 'Entrar';
    }
  });
  el('sair').addEventListener('click', () => { if (confirm('Sair deste aparelho? Vai precisar da senha para entrar de novo.')) sair(); });

  // ---------- Lista ----------

  function deHoje(f) { return diaDe(f) === hojeISO(); }
  function naFila(f) { return SETORES.some((s) => f[s.id] === 'aguardando'); }

  function passaBusca(f) {
    if (!busca) return true;
    const b = semAcento(busca).trim();
    if (/^\d{1,4}$/.test(b) && String(f.numero) === b) return true;
    const dig = b.replace(/\D/g, '');
    if (dig.length >= 4 && String(f.telefone || '').replace(/\D/g, '').includes(dig)) return true;
    return semAcento(f.nome).includes(b);
  }

  function desenharFiltros() {
    const hoje = fichas.filter(deHoje);
    const contaFila = (id) => hoje.filter((f) => f[id] === 'aguardando').length;
    const ops = [{ id: 'todos', nome: 'Todos', n: 0 }, { id: 'fila', nome: 'Na fila', n: hoje.filter(naFila).length }]
      .concat(SETORES.map((s) => ({ id: s.id, nome: s.curto, n: contaFila(s.id) })));
    el('filtros').innerHTML = ops.map((o) =>
      `<button type="button" class="filtro" data-filtro="${o.id}" aria-pressed="${o.id === filtro}">${esc(o.nome)}${o.n ? ` <span class="filtro-n">${o.n}</span>` : ''}</button>`
    ).join('');
  }

  function etiquetas(f) {
    return SETORES.filter((s) => f[s.id]).map((s) => {
      const feito = f[s.id] === 'atendido';
      return `<span class="etiqueta ${feito ? 'feito' : 'fila'}${s.id === filtro ? ' atual' : ''}">${esc(s.curto)}${feito ? ' ✓' : ''}</span>`;
    }).join('');
  }

  function linha(f) {
    const idade = idadeDe(f);
    const det = [];
    if (idade !== null) det.push(idade + (idade === 1 ? ' ano' : ' anos'));
    if (f.sexo) det.push(f.sexo);
    const vit = vitaisResumo(f).map((v) => v.alerta ? `<span class="alerta-vital">${esc(v.t)}</span>` : esc(v.t));
    const detalhe = det.map(esc).concat(vit).join(' · ');
    const setor = SETOR[filtro];
    let acao = '';
    let concluida = false;
    if (setor) {
      const st = f[setor.id];
      concluida = st === 'atendido';
      acao = st === 'atendido'
        ? `<button type="button" class="voce" data-marcar="${esc(f.id)}" data-status="aguardando">Atendido</button>`
        : `<button type="button" class="quero" data-marcar="${esc(f.id)}" data-status="atendido">Atender</button>`;
    } else {
      concluida = !naFila(f) && SETORES.some((s) => f[s.id]);
    }
    return `<div class="linha${concluida ? ' concluida' : ''}">
      <div class="data"><b>${esc(f.numero)}</b><small>${esc(horaDe(f))}</small></div>
      <div class="info" role="button" tabindex="0" data-abrir="${esc(f.id)}" aria-label="Abrir ficha de ${esc(f.nome)}">
        <div class="titulo">${esc(f.nome || 'Sem nome')}</div>
        ${detalhe ? `<div class="detalhe">${detalhe}</div>` : ''}
        ${f.queixa && setor ? `<div class="detalhe">${esc(f.queixa)}</div>` : ''}
        <div class="etiquetas">${etiquetas(f)}</div>
      </div>
      ${acao ? `<div class="acao">${acao}</div>` : ''}
    </div>`;
  }

  function bloco(titulo, itens) {
    return `<section class="semana"><h2 class="semana-titulo">${titulo}</h2>${itens.map(linha).join('')}</section>`;
  }

  function desenhar() {
    desenharFiltros();
    const setor = SETOR[filtro];
    const hoje = fichas.filter(deHoje);
    let html = '';

    if (setor) {
      const doSetor = hoje.filter((f) => f[setor.id]);
      const espera = doSetor.filter((f) => f[setor.id] === 'aguardando').sort((a, b) => a.numero - b.numero);
      const feitos = doSetor.filter((f) => f[setor.id] === 'atendido')
        .sort((a, b) => String(b[setor.id + '_hora']).localeCompare(String(a[setor.id + '_hora'])));
      el('contagem').textContent = `${setor.nome}: ${feitos.length} de ${doSetor.length} atendidos`;
      el('fila').textContent = espera.length ? `${espera.length} na fila` : '';
      el('barra').style.width = doSetor.length ? (feitos.length / doSetor.length * 100) + '%' : '0';
      const e = espera.filter(passaBusca), fe = feitos.filter(passaBusca);
      if (e.length) html += bloco(`Na fila · ${e.length}`, e);
      if (fe.length) html += bloco(`Atendidos · ${fe.length}`, fe);
      if (!html) html = `<p class="vazio">${busca ? 'Ninguém encontrado.' : `Ninguém marcado para ${esc(setor.nome)} hoje.`}</p>`;
    } else {
      let total = 0, feitos = 0;
      hoje.forEach((f) => SETORES.forEach((s) => { if (f[s.id]) { total++; if (f[s.id] === 'atendido') feitos++; } }));
      el('contagem').textContent = `${hoje.length} ${hoje.length === 1 ? 'ficha' : 'fichas'} hoje · ${feitos} de ${total} atendimentos`;
      const nf = hoje.filter(naFila).length;
      el('fila').textContent = nf ? `${nf} na fila` : '';
      el('barra').style.width = total ? (feitos / total * 100) + '%' : '0';

      let base = filtro === 'fila' ? hoje.filter(naFila) : fichas.slice();
      base = base.filter(passaBusca);
      if (filtro === 'fila') base.sort((a, b) => a.numero - b.numero);
      else base.sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)) || b.numero - a.numero);
      const dias = [];
      base.forEach((f) => {
        const d = diaDe(f);
        let g = dias.find((x) => x.d === d);
        if (!g) { g = { d: d, itens: [] }; dias.push(g); }
        g.itens.push(f);
      });
      html = dias.map((g) => bloco(esc(nomeDia(g.d)) + ` · ${g.itens.length}`, g.itens)).join('');
      if (!html) {
        html = `<p class="vazio">${busca ? 'Ninguém encontrado.' : filtro === 'fila' ? 'Ninguém na fila agora.' : (carregou ? 'Nenhuma ficha ainda. Toque em + Nova ficha.' : 'Carregando…')}</p>`;
      }
    }
    lista.innerHTML = html;
  }

  el('filtros').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-filtro]');
    if (!b) return;
    filtro = b.dataset.filtro;
    gravarLocal('atend-filtro', filtro);
    desenhar();
  });
  el('busca').addEventListener('input', (ev) => { busca = ev.target.value; desenhar(); });
  el('atualizar').addEventListener('click', () => atualizar(true));

  lista.addEventListener('click', (ev) => {
    const m = ev.target.closest('[data-marcar]');
    if (m) { marcar(m.dataset.marcar, filtro, m.dataset.status, m); return; }
    const a = ev.target.closest('[data-abrir]');
    if (a) abrir(fichas.find((f) => f.id === a.dataset.abrir));
  });
  lista.addEventListener('keydown', (ev) => {
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[data-abrir]')) {
      ev.preventDefault();
      abrir(fichas.find((f) => f.id === ev.target.dataset.abrir));
    }
  });

  async function marcar(id, setor, status, botao) {
    const f = fichas.find((x) => x.id === id);
    if (!f || !SETOR[setor]) return;
    if (status === 'aguardando' && !confirm(`Devolver ${f.nome} para a fila de ${SETOR[setor].nome}?`)) return;
    const antes = { st: f[setor], hora: f[setor + '_hora'] };
    // Muda na tela na hora; se o script recusar, volta.
    f[setor] = status;
    f[setor + '_hora'] = status === 'atendido' ? agora().slice(11) : '';
    desenhar();
    if (botao) botao.disabled = true;
    try {
      const j = await enviar('marcar', { id: id, setor: setor, status: status });
      if (j.ok) {
        receber(j);
        if (status === 'atendido') toast(`${f.numero} · ${f.nome}: atendido em ${SETOR[setor].nome}`);
      } else {
        f[setor] = antes.st; f[setor + '_hora'] = antes.hora;
        receber(j); desenhar();
        toast(msgErro(j));
      }
    } catch (e) {
      f[setor] = antes.st; f[setor + '_hora'] = antes.hora;
      desenhar();
      toast('Não salvou: sem conexão.');
    }
  }

  // ---------- Ficha ----------

  function desenharSetoresEscolha(valores) {
    el('f-setores').innerHTML = SETORES.map((s) => `
      <label class="setor-op"><input type="checkbox" value="${s.id}" ${valores[s.id] ? 'checked' : ''}>
        ${esc(s.nome)}${valores[s.id] === 'atendido' ? ' <span class="ponto-ok">✓</span>' : ''}</label>`).join('');
  }

  function desenharAnotacoes(valores, focar) {
    const marcados = setoresMarcados();
    el('secao-triagem').hidden = !marcados.includes('triagem') && !VITAIS.some((c) => form.elements[c].value);
    el('f-st-triagem').value = valores.triagem === 'atendido' ? 'atendido' : 'aguardando';
    el('f-st-triagem').disabled = !marcados.includes('triagem');
    el('f-anotacoes').innerHTML = SETORES.slice(1).filter((s) => marcados.includes(s.id)).map((s) => {
      const st = valores[s.id] === 'atendido' ? 'atendido' : 'aguardando';
      const obs = valores[s.id + '_obs'] || '';
      const abrirSecao = s.id === focar || !!obs;
      return `<details class="secao" data-secao="${s.id}" ${abrirSecao ? 'open' : ''}>
        <summary>${esc(s.nome)} <small>${st === 'atendido' ? 'Atendido' + (valores[s.id + '_hora'] ? ' às ' + esc(valores[s.id + '_hora']) : '') : 'Na fila'}</small></summary>
        <div class="status-linha">
          <label for="f-st-${s.id}">Situação</label>
          <select id="f-st-${s.id}" data-status="${s.id}">
            <option value="aguardando"${st === 'aguardando' ? ' selected' : ''}>Na fila</option>
            <option value="atendido"${st === 'atendido' ? ' selected' : ''}>Atendido</option>
          </select>
        </div>
        <div class="campo">
          <label for="f-obs-${s.id}">Anotações de ${esc(s.nome)}</label>
          <textarea id="f-obs-${s.id}" data-obs="${s.id}" rows="3" maxlength="1000">${esc(obs)}</textarea>
        </div>
      </details>`;
    }).join('');
  }

  function setoresMarcados() {
    return Array.from(el('f-setores').querySelectorAll('input:checked'), (i) => i.value);
  }

  // Lê a janela inteira, inclusive os setores já desenhados.
  function valoresDaJanela() {
    const v = {};
    CAMPOS_TEXTO.forEach((c) => { v[c] = String(form.elements[c].value || '').trim(); });
    const marcados = setoresMarcados();
    SETORES.forEach((s) => {
      if (!marcados.includes(s.id)) { v[s.id] = ''; }
      else {
        const sel = form.querySelector(`[data-status="${s.id}"]`);
        v[s.id] = sel ? sel.value : 'aguardando';
      }
      if (s.id !== 'triagem') {
        const t = form.querySelector(`[data-obs="${s.id}"]`);
        v[s.id + '_obs'] = t ? t.value.trim() : (aberta ? aberta[s.id + '_obs'] || '' : '');
      }
    });
    return v;
  }

  function atualizarIMC() {
    const p = num(form.elements.peso.value), a = num(form.elements.altura.value);
    el('f-imc').textContent = p && a ? (p / Math.pow(a / 100, 2)).toFixed(1).replace('.', ',') : '—';
  }

  function abrir(f, focar) {
    aberta = f || null;
    triagemTocada = false;
    const v = f ? Object.assign({}, f) : { triagem: 'aguardando' };
    form.reset();
    CAMPOS_TEXTO.forEach((c) => { form.elements[c].value = v[c] || ''; });
    el('titulo-ficha').textContent = f ? `Ficha ${f.numero} · ${horaDe(f)}` : 'Nova ficha';
    el('excluir-ficha').hidden = !f;
    el('erro-ficha').textContent = '';
    desenharSetoresEscolha(v);
    desenharAnotacoes(v, focar || (SETOR[filtro] ? filtro : null));
    el('secao-triagem').open = !f || filtro === 'triagem' || (!!f && f.triagem === 'aguardando');
    atualizarIMC();
    dialogo.showModal();
    if (!f) setTimeout(() => form.elements.nome.focus(), 50);
  }

  el('nova').addEventListener('click', () => abrir(null));
  dialogo.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-fechar]')) dialogo.close();
    else if (ev.target === dialogo) dialogo.close(); // toque fora da janela
  });

  el('f-setores').addEventListener('change', () => {
    const v = valoresDaJanela();
    // Setor recém-marcado entra na fila.
    SETORES.forEach((s) => { if (v[s.id] && aberta && !aberta[s.id] && !form.querySelector(`[data-status="${s.id}"]`)) v[s.id] = 'aguardando'; });
    if (aberta) SETORES.forEach((s) => { v[s.id + '_hora'] = aberta[s.id + '_hora']; });
    desenharAnotacoes(v, null);
  });
  form.addEventListener('change', (ev) => {
    if (ev.target.id === 'f-st-triagem') triagemTocada = true;
    if (ev.target.name === 'nascimento') {
      const i = idadeDe({ nascimento: ev.target.value });
      if (i !== null) form.elements.idade.value = i;
    }
  });
  form.addEventListener('input', (ev) => {
    if (ev.target.name === 'peso' || ev.target.name === 'altura') atualizarIMC();
    // Preencheu sinais vitais: a triagem passa para "Atendido", a não ser que a pessoa tenha escolhido outra coisa.
    if (VITAIS.includes(ev.target.name) && !triagemTocada && setoresMarcados().includes('triagem') && ev.target.value) {
      el('f-st-triagem').value = 'atendido';
    }
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const v = valoresDaJanela();
    if (v.nome.length < 2) { el('erro-ficha').textContent = 'Preencha o nome.'; form.elements.nome.focus(); return; }
    const campos = {};
    EDITAVEIS.forEach((c) => {
      const novo = v[c] == null ? '' : String(v[c]);
      const velho = aberta ? String(aberta[c] == null ? '' : aberta[c]) : '';
      if (novo !== velho) campos[c] = novo;
    });
    if (aberta && !Object.keys(campos).length) { dialogo.close(); return; }
    const botao = el('salvar-ficha');
    botao.disabled = true;
    botao.textContent = 'Salvando…';
    el('erro-ficha').textContent = '';
    try {
      const j = await enviar('salvar', { id: aberta ? aberta.id : '', campos: campos });
      if (j.ok) {
        receber(j);
        dialogo.close();
        toast(aberta ? `Ficha ${j.ficha.numero} salva` : `Ficha ${j.ficha.numero} criada · ${j.ficha.nome}`);
      } else {
        receber(j);
        el('erro-ficha').textContent = msgErro(j);
      }
    } catch (e) {
      el('erro-ficha').textContent = 'Não salvou: sem conexão. Os dados continuam na tela, tente de novo.';
    } finally {
      botao.disabled = false;
      botao.textContent = 'Salvar';
    }
  });

  el('excluir-ficha').addEventListener('click', async () => {
    if (!aberta) return;
    if (!confirm(`Excluir a ficha ${aberta.numero} de ${aberta.nome}? Não dá para desfazer pela página.`)) return;
    try {
      const j = await enviar('excluir', { id: aberta.id });
      receber(j);
      if (j.ok) { dialogo.close(); toast('Ficha excluída'); }
      else el('erro-ficha').textContent = msgErro(j);
    } catch (e) {
      el('erro-ficha').textContent = 'Sem conexão.';
    }
  });

  // ---------- Planilha para o Excel ----------

  el('baixar').addEventListener('click', () => {
    if (!fichas.length) { toast('Ainda não há fichas.'); return; }
    // Ponto e vírgula e BOM: é o que o Excel em português abre direto, com acentos certos.
    const cel = (t) => {
      let s = String(t == null ? '' : t);
      if (/^[=+@\t\r]/.test(s) || /^-[^\d]/.test(s)) s = "'" + s;
      return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const ordenadas = fichas.slice().sort((a, b) => String(a.criado_em).localeCompare(String(b.criado_em)) || a.numero - b.numero);
    const texto = '\ufeff' + [COLUNAS.join(';')].concat(ordenadas.map((f) => COLUNAS.map((c) => cel(f[c])).join(';'))).join('\r\n');
    const url = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'atendimentos-' + hojeISO() + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  // ---------- Modo demonstração (sem script): mesmas regras do Codigo.gs, salvando no aparelho ----------

  function demoBase() {
    try { const s = JSON.parse(lerLocal('atend-demo')); if (Array.isArray(s)) return s; } catch (e) { /* recomeça */ }
    return [];
  }
  function demoAcao(acao, d) {
    const base = demoBase();
    const resposta = (extra) => Object.assign({ ok: true, fichas: base }, extra);
    if (acao === 'listar') return resposta();
    if (acao === 'excluir') {
      const i = base.findIndex((f) => f.id === d.id);
      if (i < 0) return resposta({ ok: false, erro: 'nao_encontrada' });
      base.splice(i, 1);
      gravarLocal('atend-demo', JSON.stringify(base));
      return resposta();
    }
    let f;
    if (acao === 'salvar' && !d.id) {
      if (!d.campos || !String(d.campos.nome || '').trim()) return resposta({ ok: false, erro: 'nome' });
      const hoje = hojeISO();
      const maior = base.filter((x) => diaDe(x) === hoje).reduce((m, x) => Math.max(m, Number(x.numero) || 0), 0);
      f = { id: Math.random().toString(36).slice(2, 10), numero: maior + 1, criado_em: agora() };
      COLUNAS.forEach((c) => { if (!(c in f)) f[c] = ''; });
      base.push(f);
    } else {
      f = base.find((x) => x.id === d.id);
      if (!f) return resposta({ ok: false, erro: 'nao_encontrada' });
    }
    const campos = acao === 'marcar' ? { [d.setor]: d.status } : (d.campos || {});
    Object.keys(campos).forEach((c) => {
      if (!EDITAVEIS.includes(c)) return;
      const v = String(campos[c]).slice(0, 1000);
      if (SETOR[c]) {
        if (!['', 'aguardando', 'atendido'].includes(v)) return;
        if (v === 'atendido' && f[c] !== 'atendido') f[c + '_hora'] = agora().slice(11);
        if (v !== 'atendido') f[c + '_hora'] = '';
      }
      f[c] = v;
    });
    f.atualizado_em = agora();
    gravarLocal('atend-demo', JSON.stringify(base));
    return resposta({ ficha: f });
  }

  // ---------- Início ----------

  const h = new Date();
  el('hoje').textContent = DIAS[h.getDay()] + ', ' + h.getDate() + ' de ' + MESES[h.getMonth()];
  if (!['todos', 'fila'].includes(filtro) && !SETOR[filtro]) filtro = 'todos';

  if (DEMO || senha) mostrarApp();
  else sair();

  // Atualiza sozinho a cada 20 s, só com a página à vista e sem janela aberta.
  setInterval(() => {
    if (document.visibilityState === 'visible' && !dialogo.open && !el('tela-app').hidden) atualizar(false);
  }, 20000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !el('tela-app').hidden) atualizar(false);
  });
})();
