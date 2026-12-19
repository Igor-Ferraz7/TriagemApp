# Triagem · Missão Reino

Página para preencher, no celular, as duas fichas da Missão Reino:

- **Triagem geral** (Medicina, Fisioterapia, Psicologia)
- **Anamnese odontológica** (Odontologia)

Os campos e seções são os mesmos do papel (estão em `formularios.js`). Tudo é opcional, menos o nome. A página fica no GitHub Pages e cada tipo de ficha fica num CSV dentro de um repositório **privado** do GitHub: `triagem-geral.csv` e `anamnese-odontologica.csv`.

A ficha ganha um número do dia (recomeça em 1 a cada dia e não repete entre os dois tipos). Na aba **Fila**, cada área vê quem está esperando e marca **Atender**. A triagem geral entra na fila das áreas marcadas em "Atendimento"; a odontológica entra sempre na fila da Odontologia.

## Como as partes se ligam

- **A página** (`index.html`, `estilo.css`, `app.js`, `config.js`, `tema.js`) é o que a equipe abre no celular. Pede a senha da equipe.
- **O script** (`apps-script/Codigo.gs`) roda no Google Apps Script. Ele confere a senha e lê e grava o CSV pela API do GitHub. O token do GitHub fica só nele.
- **Os CSVs** ficam no repositório privado de dados. Cada salvamento vira um commit, então dá para ver o histórico de tudo. Se um campo for adicionado em `formularios.js`, a coluna aparece sozinha no CSV.
- **Os formulários** (`formularios.js`): para mudar um campo ou seção, é só editar esse arquivo.

Por que dois repositórios: as fichas têm dados de saúde e não podem ficar num repositório público. O GitHub Pages de graça só publica repositório público, então a página fica num repositório público e os dados ficam em outro, privado.

Enquanto o `config.js` estiver sem endereço, a página funciona em **modo demonstração**: salva só no próprio aparelho. Serve para testar.

## Parte 1 — Repositório dos dados e token (uns 5 minutos)

1. Crie um repositório **privado**, por exemplo `TriagemApp-dados`. Pode marcar "Add a README" para ele não ficar vazio.
2. Crie o token: no GitHub, **foto → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - **Repository access:** Only select repositories → escolha só o `TriagemApp-dados`.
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
     | `GITHUB_REPO` | `Igor-Ferraz7/TriagemApp-dados` |

     Opcionais: `GITHUB_PASTA` (pasta dos CSVs; padrão a raiz) e `GITHUB_RAMO` (padrão `main`).
4. No editor, escolha a função **configurar** e clique em **Executar**. Autorize com a sua conta (se aparecer "O Google não verificou este app": **Avançado → Acessar**). No registro deve aparecer "Tudo certo". Os dois CSVs são criados no primeiro salvamento de cada tipo de ficha.
5. **Implantar → Nova implantação → App da Web**. Executar como: **Eu**. Quem pode acessar: **Qualquer pessoa**. Copie o URL (termina em `/exec`).
6. Cole esse URL no `config.js` deste repositório:

   ```js
   window.ATENDIMENTO_CONFIG = {
     urlScript: 'https://script.google.com/macros/s/.../exec'
   };
   ```

Se mudar o `Codigo.gs` depois: **Implantar → Gerenciar implantações → lápis → Versão: Nova versão → Implantar**. O URL continua o mesmo.

## Parte 3 — GitHub Pages

No repositório da página: **Settings → Pages → Branch: main, pasta / (root) → Save**. Em um ou dois minutos o endereço aparece: `https://igor-ferraz7.github.io/TriagemApp/`.

## Como a equipe usa

- **Nova ficha:** toque em **Triagem geral** ou **Anamnese odontológica** e preencha o que quiser. Só o nome é obrigatório. Opções marcadas por engano: toque de novo para desmarcar.
- **Triagem geral:** em **Atendimento**, marque MED, FISIO e/ou PSICO. A pessoa entra na fila dessas áreas.
- **Fichas:** lista de todas as fichas por dia, com busca por nome, número ou telefone. Toque para abrir, completar ou corrigir.
- **Fila:** escolha a área. Aparece quem está esperando (por ordem de número) e quem já foi atendido. **Atender** dá baixa; tocar em **Atendido** devolve para a fila.
- A lista se atualiza sozinha a cada 20 segundos.

## Segurança

- A senha é a mesma para toda a equipe e fica só nas Propriedades do script. Troque depois do evento.
- O aparelho lembra a senha até tocar em **Sair**. Em celular emprestado, saia no fim.
- Depois de 8 senhas erradas seguidas, ninguém entra por 15 minutos (inclusive a equipe). Isso impede alguém de ficar chutando a senha, mas também quer dizer que alguém mal-intencionado com o link consegue travar a entrada por um tempo.
- Excluir uma ficha pela página tira ela do CSV, mas ela continua no histórico de commits do repositório de dados.

## Testar no computador

```
node testes/servidor-teste.js
```

Abre a página em `http://localhost:8080` com o script de verdade rodando sobre um GitHub de mentira. Senha: `teste123`. Os CSVs gravados aparecem em `testes/saida-*.csv`.
