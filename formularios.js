// As duas fichas da Missão Reino, campo por campo, na ordem do papel.
// Só o nome é obrigatório. Cada "chave" vira uma coluna do CSV daquela ficha.
//
// Tipos de campo:
//   texto, numero (unidade), data, pa (máxima x mínima), area (texto longo)
//   simnao   opções + campo "qual?" que aparece quando marca a opção com "qual"
//   opcoes   uma escolha (toque de novo para desmarcar)
//   varias   várias escolhas, guardadas como "A; B"; com "outros" abre um texto
//   marcar   uma caixinha só
//   aviso    texto fixo, sem campo
//   setores  as áreas da fila (cada uma vira status na fila)
//   (seção com depois: true fica para o profissional, depois do atendimento; não aparece na triagem inicial)
//   urgencia classificação na fila (sugerida pelos sinais; quem faz a triagem confirma ou troca)

window.FORMULARIOS = {
  geral: {
    titulo: 'Ficha de triagem',
    sub: 'Medicina · Fisioterapia · Psicologia',
    setores: [
      { id: 'medicina', nome: 'Medicina', rotulo: 'MED' },
      { id: 'fisioterapia', nome: 'Fisioterapia', rotulo: 'FISIO' },
      { id: 'psicologia', nome: 'Psicologia', rotulo: 'PSICO' }
    ],
    secoes: [
      {
        titulo: 'Identificação e sinais',
        campos: [
          { chave: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true },
          { chave: 'idade', rotulo: 'Idade', tipo: 'numero', unidade: 'anos', meio: true },
          { chave: 'peso', rotulo: 'Peso', tipo: 'numero', unidade: 'kg', decimal: true, meio: true },
          { chave: 'diabetes', rotulo: 'Diabetes', tipo: 'opcoes', opcoes: ['Sim', 'Não'] },
          { chave: 'pa', rotulo: 'P.A.', tipo: 'pa' },
          { chave: 'temperatura', rotulo: 'Temperatura', tipo: 'numero', unidade: '°C', decimal: true, meio: true },
          { chave: 'saturacao', rotulo: 'Saturação', tipo: 'numero', unidade: '%', meio: true },
          { chave: 'alergia_medicamento', rotulo: 'Alergia a medicamento?', tipo: 'simnao', opcoes: ['Não', 'Sim, qual?'] }
        ]
      },
      {
        titulo: 'Queixa principal',
        campos: [
          { chave: 'queixa', rotulo: 'Queixa principal', tipo: 'area', semRotulo: true }
        ]
      },
      {
        titulo: 'Qual atendimento mais urgente?',
        campos: [
          { chave: 'mais_urgente', rotulo: 'Qual atendimento mais urgente?', tipo: 'area', semRotulo: true, linhas: 2 }
        ]
      },
      {
        titulo: 'Atendimento',
        dica: 'Marque para onde a pessoa vai. Ela entra na fila dessas áreas.',
        campos: [{ tipo: 'setores' }]
      },
      {
        titulo: 'Classificação na fila',
        extra: true,
        campos: [{ chave: 'urgencia', tipo: 'urgencia' }]
      }
    ]
  },

  odonto: {
    titulo: 'Anamnese odontológica',
    sub: 'Odontologia',
    setores: [{ id: 'odontologia', nome: 'Odontologia', rotulo: 'ODONTO', sempre: true }],
    secoes: [
      {
        numero: '01', titulo: 'Identificação',
        campos: [
          { chave: 'nome', rotulo: 'Nome', tipo: 'texto', obrigatorio: true },
          { chave: 'telefone', rotulo: 'Telefone', tipo: 'texto', teclado: 'tel' },
          { chave: 'nascimento', rotulo: 'Data de nasc.', tipo: 'data', meio: true },
          { chave: 'idade', rotulo: 'Idade', tipo: 'numero', meio: true },
          { chave: 'peso', rotulo: 'Peso', tipo: 'numero', unidade: 'kg', decimal: true, meio: true },
          { chave: 'data_atendimento', rotulo: 'Data do atendimento', tipo: 'data', hoje: true, meio: true },
          { chave: 'pa', rotulo: 'P.A.', tipo: 'pa' }
        ]
      },
      {
        numero: '02', titulo: 'Queixa principal',
        campos: [
          { chave: 'motivo', rotulo: 'Motivo da consulta', tipo: 'varias', opcoes: ['Dor de dente', 'Cárie', 'Sangramento gengival', 'Sensibilidade', 'Dente quebrado', 'Avaliação/prevenção', 'Outros:'] },
          { chave: 'tempo_problema', rotulo: 'Há quanto tempo apresenta o problema?', tipo: 'texto' }
        ]
      },
      {
        numero: '03', titulo: 'Histórico de saúde',
        campos: [
          { chave: 'doenca', rotulo: 'Possui alguma doença ou problema de saúde?', tipo: 'simnao', opcoes: ['Não', 'Sim, qual?'] },
          { chave: 'diabetes', rotulo: 'Tem diabetes?', tipo: 'opcoes', opcoes: ['Não', 'Sim'], meio: true },
          { chave: 'pressao_alta', rotulo: 'Tem pressão alta?', tipo: 'opcoes', opcoes: ['Não', 'Sim'], meio: true },
          { chave: 'cardiaco', rotulo: 'Possui problema cardíaco?', tipo: 'simnao', opcoes: ['Não', 'Sim, qual?'] },
          { chave: 'alergia', rotulo: 'Alergia a medicamentos, anestésicos ou látex?', tipo: 'simnao', opcoes: ['Não', 'Sim, qual?'] },
          { chave: 'medicamento', rotulo: 'Faz uso de algum medicamento?', tipo: 'simnao', opcoes: ['Não', 'Sim, qual?'] },
          { chave: 'reacao_odonto', rotulo: 'Já teve reação em tratamento odontológico?', tipo: 'simnao', opcoes: ['Não', 'Sim, qual?'] },
          { chave: 'gravidez', rotulo: 'Está grávida ou há possibilidade de gravidez?', tipo: 'opcoes', opcoes: ['Não', 'Sim', 'Não se aplica'] }
        ]
      },
      {
        numero: '04', titulo: 'Hábitos de higiene bucal',
        campos: [
          { chave: 'escovacao', rotulo: 'Escova os dentes', tipo: 'opcoes', opcoes: ['1 vez/dia', '2 vezes/dia', '3 ou mais vezes/dia'] },
          { chave: 'fio_dental', rotulo: 'Usa fio dental?', tipo: 'opcoes', opcoes: ['Sim', 'Não', 'Às vezes'] }
        ]
      },
      {
        titulo: 'Classificação na fila',
        extra: true,
        campos: [{ chave: 'urgencia', tipo: 'urgencia' }]
      },
      {
        numero: '05', titulo: 'Consentimento', depois: true,
        campos: [
          { tipo: 'aviso', texto: 'Declaro que forneci informações verdadeiras sobre minha saúde e autorizo a realização dos procedimentos que foram explicados e aceitos por mim.' },
          { chave: 'consentimento', rotulo: 'Paciente ou responsável concordou', tipo: 'marcar' },
          { chave: 'assinatura', rotulo: 'Assinatura do paciente ou responsável', tipo: 'texto', dica: 'Nome de quem concordou' }
        ]
      },
      {
        numero: '06', titulo: 'Avaliação odontológica', depois: true,
        campos: [
          { chave: 'avaliacao', rotulo: 'Avaliação', tipo: 'varias', semRotulo: true, opcoes: ['Cárie', 'Restaurações', 'Dentes ausentes', 'Fratura dentária', 'Cálculo/tártaro', 'Inflamação gengival', 'Necessidade de extração', 'Necessidade de encaminhamento'] },
          { chave: 'avaliacao_obs', rotulo: 'Observações', tipo: 'area', linhas: 4 }
        ]
      },
      {
        numero: '07', titulo: 'Conduta / procedimentos realizados', depois: true,
        campos: [
          { chave: 'conduta', rotulo: 'Conduta', tipo: 'varias', semRotulo: true, opcoes: ['Orientação de higiene bucal', 'Profilaxia', 'Aplicação de flúor', 'Restauração', 'Extração', 'Encaminhamento', 'Outros:'] },
          { chave: 'conduta_obs', rotulo: 'Observações / encaminhamento', tipo: 'area', linhas: 4 },
          { chave: 'profissional', rotulo: 'Profissional responsável', tipo: 'texto' },
          { chave: 'assinatura_profissional', rotulo: 'Assinatura', tipo: 'texto', dica: 'Nome ou registro do profissional' }
        ]
      }
    ]
  }
};

// Colunas do CSV de cada ficha, na ordem do formulário.
(function () {
  Object.keys(window.FORMULARIOS).forEach(function (tipo) {
    var f = window.FORMULARIOS[tipo];
    var col = [];
    f.secoes.forEach(function (s) {
      s.campos.forEach(function (c) {
        if (c.tipo === 'aviso' || c.tipo === 'setores') return;
        if (c.tipo === 'pa') { col.push(c.chave + '_max', c.chave + '_min'); return; }
        if (c.tipo === 'urgencia') { col.push('urgencia', 'urgencia_motivo'); return; }
        col.push(c.chave);
        if (c.tipo === 'simnao') col.push(c.chave + '_qual');
        if (c.tipo === 'varias' && c.opcoes.some(function (o) { return /^Outros/.test(o); })) col.push(c.chave + '_outros');
      });
    });
    f.setores.forEach(function (s) { col.push('fila_' + s.id, 'fila_' + s.id + '_hora'); });
    f.colunas = col;
  });
})();
