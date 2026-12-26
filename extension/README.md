# Miau Decks [BETA] para Chrome e Brave

**Desenvolvido por Clara Cavalcante**

Extensão Manifest V3 para testes beta. A versão de distribuição se identifica como **Miau Decks [BETA]** e declara `THIS EXTENSION IS FOR BETA TESTING` na descrição. O botão da extensão abre o gerenciador em uma aba própria. Ao clicar de novo, a aba aberta volta ao primeiro plano. Se a aba for duplicada manualmente, apenas a primeira pode editar os decks.

## Instalação local

1. Na raiz do repositório, execute `node extension/build.cjs` com Node.js 22.
2. Abra `chrome://extensions` no Chrome ou `brave://extensions` no Brave. É necessário Chromium 116 ou superior.
3. Ative o **Modo do desenvolvedor**, clique em **Carregar sem compactação** e selecione a pasta `extension/dist`.
4. No menu de extensões, fixe **Miau Decks [BETA]** e clique no ícone.

Depois de atualizar o código, gere o build novamente e clique em **Recarregar** na tela de extensões. Use o mesmo perfil e o mesmo caminho da pasta carregada para manter a identidade local da extensão.

## Decks e backups

O gerenciador usa a interface, o CSS, as variáveis de tipografia e a lógica do plugin. Isso inclui importação de lista ou deck público do Moxfield, comandantes, coleção, categorias, funções, comentários, artes, comparações, melhorias, estatísticas e cotações. A extensão fornece as cores clara e escura e as fontes de sistema utilizadas na ausência do tema do Obsidian.

Decks, ajustes e cotações ficam no perfil local do navegador e sobrevivem a fechar e reabrir a aba ou o navegador. Em **Ajustes → Exportar backup**, o JSON usa a estrutura do `data.json` do Obsidian. Para trazer os decks do cofre, selecione uma cópia do arquivo `.obsidian/plugins/miau-decks/data.json` em **Importar backup**. O formato legado com um único deck também é aceito. A importação pede confirmação para substituir os dados locais. No sentido inverso, faça uma cópia do arquivo do cofre antes de instalar o backup com o Obsidian fechado. A arte preferida por carta também é preservada no JSON. Em **Outras artes**, navegue no popup pelas setas e confirme com **Usar arte**, restaure com **Voltar à arte original** ou cancele sem alteração. Ela é visual e não muda a impressão usada nas consultas de preço.

O JSON local tem limite de 8 MiB, dentro da cota padrão de 10 MiB do Chromium, sem pedir armazenamento ilimitado. Uma gravação não confirmada bloqueia novas edições; recarregue os dados gravados ou exporte o rascunho não confirmado antes de continuar.

## Preços, permissões e diferenças do Obsidian

As chaves MYP e ReefAPI são configuradas em **Ajustes** e ficam na sessão local do navegador. Sobrevivem a fechar a aba e são limpas ao encerrar o navegador ou recarregar a extensão. Ficam fora do arquivo de backup e dos dados persistentes. Para excluir uma chave durante a sessão, deixe o campo vazio e salve.

Os destinos autorizados para consultas são Scryfall, Moxfield API2, MYP Cards, ReefAPI e Banco Central. As imagens usam a CDN do Scryfall. LigaMagic continua exigindo chave e saldo ReefAPI, consumindo quatro créditos por clique em **Consultar** ou **Atualizar**. MYP pode ser consultado sem token. As requisições de API da extensão não enviam cookies nem seguem redirecionamentos; as imagens são solicitadas diretamente à CDN do Scryfall. Se o serviço retornar um redirecionamento ou recusar acesso, a tela de cotação preserva o último preço e a importação pelo Moxfield oferece a alternativa de colar a lista de cartas.

Cofre, comandos, janela destacável, seletor de segredos, temas instalados e fontes personalizadas do Obsidian dependem do Obsidian. A transferência de dados entre ele e o navegador é feita pelo JSON, manualmente.

## Privacidade e distribuição

No primeiro uso, o aviso de privacidade exige aceite antes de ler decks ou chaves e iniciar consultas. Se você recusar, o gerenciador não será aberto; é possível rever o aviso. A [política de privacidade](PRIVACY.md) também fica no pacote em `privacy.html` e está acessível em Ajustes.

O build remove a pasta `extension/dist` anterior e gera somente os arquivos listados no script. Para a loja, o ZIP deve conter o conteúdo dessa pasta, com `manifest.json` na raiz, nunca dependências de teste ou o repositório inteiro. O ícone Arcano aprovado por Clara Cavalcante é distribuído em quatro PNGs transparentes (16, 32, 48 e 128 px), copiados sem reprocessamento. Contato público de suporte: [contamiauapps@gmail.com](mailto:contamiauapps@gmail.com). Clara Cavalcante escolheu a visibilidade **Não listado (Unlisted)** para o beta. Ela permite instalar pelo link da loja quando o item for aprovado, sem listar publicamente na busca. **O beta ainda não foi publicado:** verifique a URL pública da política e valide o pacote final antes da submissão. Se já existir um item beta no painel da Chrome Web Store, preserve o ID desse item e verifique se a versão do pacote é superior à publicada antes de atualizar; não crie uma segunda listagem por engano.

## Validação e licença

`npm ci --prefix extension --ignore-scripts`, `npm exec --prefix extension -- playwright install chromium` e `npm test --prefix extension` executam os testes. O teste de integração usa um perfil Chromium temporário e respostas sintéticas para arte, metadados, sugestões e preços. O workflow de PR executa os testes sem publicar a extensão. Com `MIAU_CAPTURE_BETA_SCREENSHOT=1`, o teste Chromium captura a interface real em 1280 × 800 com dados e artes sintéticos, sem consultas reais. Após os testes, a CI gera um ZIP determinístico da distribuição e disponibiliza somente `Miau-Decks-BETA.zip` e `Miau-Decks-BETA-1280x800.png` como artefatos associados ao SHA testado. Nenhum deles é enviado à loja.

O código é distribuído sob [GPL-3.0-only](../LICENSE), com os mesmos termos do plugin.
