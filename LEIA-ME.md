# Atendimentos

Página para preencher as fichas de atendimento por setor: Triagem, Medicina, Fisioterapia, Odontologia e Psicologia. A página fica no GitHub Pages e as fichas ficam num CSV dentro de um repositório **privado** do GitHub.

## Como as partes se ligam

- **A página** (`index.html`, `estilo.css`, `app.js`, `config.js`, `tema.js`) é o que a equipe abre no celular. Pede a senha da equipe.
- **O script** (`apps-script/Codigo.gs`) roda no Google Apps Script. Ele confere a senha e lê e grava o CSV pela API do GitHub. O token do GitHub fica só nele.
- **O CSV** (`atendimentos.csv`) fica no repositório privado de dados. Cada salvamento vira um commit, então dá para ver o histórico de tudo.

Por que dois repositórios: as fichas têm dados de saúde e não podem ficar num repositório público. O GitHub Pages de graça só publica repositório público, então a página fica num repositório público e os dados ficam em outro, privado.

Enquanto o `config.js` estiver sem endereço, a página funciona em **modo demonstração**: salva só no próprio aparelho. Serve para testar.

## Parte 1 — Repositório dos dados e token (uns 5 minutos)

1. Crie um repositório **privado**, por exemplo `atendimento-med-dados`. Pode marcar "Add a README" para ele não ficar vazio.
2. Crie o token: no GitHub, **foto → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - **Repository access:** Only select repositories → escolha só o `atendimento-med-dados`.
   - **Permissions → Repository permissions → Contents:** Read and write.
   - **Expiration:** escolha uma data depois do evento.
   - Gere e copie o token (começa com `github_pat_`). Ele só aparece uma vez.

Esse token só consegue mexer nos arquivos desse repositório. Mesmo que vaze, não dá acesso ao resto da sua conta.

## Parte 2 — Script (uns 10 minutos)

1. Abra [script.google.com](https://script.google.com) → **Novo projeto**. Pode chamar de "Atendimentos".
2. Apague o que estiver no editor, cole todo o conteúdo de `apps-script/Codigo.gs` e salve.
3. Em **Configurações do projeto** (engrenagem, à esquerda):
   - Marque **Mostrar o arquivo de manifesto "appsscript.json" no editor**, volte ao editor, abra o `appsscript.json` e troque o conteúdo pelo deste repositório (ele acerta o fuso de Brasília).
   - Em **Propriedades do script → Adicionar propriedade**, cadastre:

     | Propriedade | Valor |
     |---|---|
     | `SENHA` | a senha da equipe |
     | `GITHUB_TOKEN` | o token da Parte 1 |
     | `GITHUB_REPO` | `Igor-Ferraz7/atendimento-med-dados` |

     Opcionais: `GITHUB_ARQUIVO` (padrão `atendimentos.csv`) e `GITHUB_RAMO` (padrão `main`).
4. No editor, escolha a função **configurar** e clique em **Executar**. Autorize com a sua conta (se aparecer "O Google não verificou este app": **Avançado → Acessar**). No registro deve aparecer "Criei atendimentos.csv…". Confira no repositório de dados: o arquivo está lá, só com o cabeçalho.
5. **Implantar → Nova implantação → App da Web**. Executar como: **Eu**. Quem pode acessar: **Qualquer pessoa**. Copie o URL (termina em `/exec`).
6. Cole esse URL no `config.js` deste repositório:

   ```js
   window.ATENDIMENTO_CONFIG = {
     urlScript: 'https://script.google.com/macros/s/.../exec'
   };
   ```

Se mudar o `Codigo.gs` depois: **Implantar → Gerenciar implantações → lápis → Versão: Nova versão → Implantar**. O URL continua o mesmo.

## Parte 3 — GitHub Pages

No repositório da página: **Settings → Pages → Branch: main, pasta / (root) → Save**. Em um ou dois minutos o endereço aparece: `https://igor-ferraz7.github.io/atendimento-med/`.

## Como a equipe usa

- **Entrada:** **+ Nova ficha** → nome, idade (ou nascimento), sexo, telefone → marca os setores por onde a pessoa vai passar → Salvar. A ficha ganha um número, que recomeça em 1 a cada dia.
- **Cada setor:** escolhe o seu setor nos botões. Aparece a **fila** (por ordem de chegada) e, abaixo, quem já foi **atendido**. Terminou: **Atender**. Tocou errado: toque em **Atendido** e confirme para devolver à fila.
- **Triagem:** abre a ficha e preenche pressão, batimentos, glicemia, temperatura, saturação, peso e altura. Ao preencher os sinais, a situação da triagem muda sozinha para "Atendido" (dá para voltar no seletor). O IMC é calculado.
- **Anotações:** cada setor tem o seu campo na ficha.
- Valores fora do normal aparecem em **vermelho** na lista: PA de 14 ou mais (ou abaixo de 9), glicemia de 200 ou mais (ou abaixo de 70), temperatura de 37,8 ou mais, saturação abaixo de 94. É só um destaque visual, não substitui a avaliação.
- A lista se atualiza sozinha a cada 20 segundos.
- As visões por setor e "Na fila" mostram só as fichas de **hoje**. "Todos" mostra tudo, separado por dia.
- **Baixar planilha** gera um CSV com ponto e vírgula, que o Excel em português abre direto.

## Segurança

- A senha é a mesma para toda a equipe e fica só nas Propriedades do script. Troque depois do evento.
- O aparelho lembra a senha até tocar em **Sair**. Em celular emprestado, saia no fim.
- Depois de 8 senhas erradas seguidas, ninguém entra por 15 minutos (inclusive a equipe). Isso impede alguém de ficar chutando a senha, mas também quer dizer que alguém mal-intencionado com o link consegue travar a entrada por um tempo.
- Excluir uma ficha pela página tira ela do CSV, mas ela continua no histórico de commits do repositório de dados.

## Testar no computador

```
node testes/servidor-teste.js
```

Abre a página em `http://localhost:8080` com o script de verdade rodando sobre um GitHub de mentira. Senha: `teste123`. O CSV gravado aparece em `testes/saida.csv`.
