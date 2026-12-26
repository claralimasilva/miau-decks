# Miau Decks para Chrome e Brave

**Desenvolvido por Clara Cavalcante**

Extensão Manifest V3. O botão da extensão abre o gerenciador em uma aba própria. Ao clicar de novo, a aba aberta volta ao primeiro plano. Se a aba for duplicada manualmente, apenas a primeira pode editar os decks.

## Instalação local

1. Na raiz do repositório, execute `node extension/build.cjs` com Node.js 22.
2. Abra `chrome://extensions` no Chrome ou `brave://extensions` no Brave. É necessário Chromium 116 ou superior.
3. Ative o **Modo do desenvolvedor**, clique em **Carregar sem compactação** e selecione a pasta `extension/dist`.
4. No menu de extensões, fixe **Miau Decks** e clique no ícone.

Depois de atualizar o código, gere o build novamente e clique em **Recarregar** na tela de extensões. Use o mesmo perfil e o mesmo caminho da pasta carregada para manter a identidade local da extensão.

## Decks e backups

O gerenciador usa a interface, o CSS, as variáveis de tipografia e a lógica do plugin. Isso inclui importação de lista ou deck público do Moxfield, comandantes, coleção, categorias, funções, comentários, artes, comparações, melhorias, estatísticas e cotações. A extensão fornece as cores clara e escura e as fontes de sistema utilizadas na ausência do tema do Obsidian.

Decks, ajustes e cotações ficam no perfil local do navegador e sobrevivem a fechar e reabrir a aba ou o navegador. Em **Ajustes → Exportar backup**, o JSON usa a estrutura do `data.json` do Obsidian. Para trazer os decks do cofre, selecione uma cópia do arquivo `.obsidian/plugins/miau-decks/data.json` em **Importar backup**. O formato legado com um único deck também é aceito. A importação pede confirmação para substituir os dados locais. No sentido inverso, faça uma cópia do arquivo do cofre antes de instalar o backup com o Obsidian fechado.

## Preços, permissões e diferenças do Obsidian

As chaves MYP e ReefAPI são configuradas em **Ajustes** e ficam na sessão local do navegador. Sobrevivem a fechar a aba e são limpas ao encerrar o navegador ou recarregar a extensão. Ficam fora do arquivo de backup e dos dados persistentes. Para excluir uma chave durante a sessão, deixe o campo vazio e salve.

Os destinos autorizados para consultas são Scryfall, Moxfield API2, MYP Cards, ReefAPI e Banco Central. As imagens usam a CDN do Scryfall. LigaMagic continua exigindo chave e saldo ReefAPI, consumindo quatro créditos por clique em **Consultar** ou **Atualizar**. MYP pode ser consultado sem token. A extensão usa requisições sem cookies ou redirecionamentos. Se o serviço retornar um redirecionamento ou recusar acesso, a tela de cotação preserva o último preço e a importação pelo Moxfield oferece a alternativa de colar a lista de cartas.

Cofre, comandos, janela destacável, seletor de segredos, temas instalados e fontes personalizadas do Obsidian dependem do Obsidian. A transferência de dados entre ele e o navegador é feita pelo JSON, manualmente.

## Validação e licença

`npm ci --prefix extension --ignore-scripts`, `npm exec --prefix extension -- playwright install chromium` e `npm test --prefix extension` executam os testes. O teste de integração usa um perfil Chromium temporário e respostas sintéticas para arte, metadados, sugestões e preços. O workflow de PR executa os testes sem publicar a extensão.

O código é distribuído sob [GPL-3.0-only](../LICENSE), com os mesmos termos do plugin.
