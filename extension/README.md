# Miau Decks 0.3.25 para Chrome e Brave

**Desenvolvido por Clara Cavalcante**

Extensão estável Manifest V3 do Miau Decks. A versão de distribuição se identifica como **Miau Decks**. O botão da extensão abre o gerenciador em uma aba própria. Ao clicar de novo, a aba aberta volta ao primeiro plano. Se a aba for duplicada manualmente, apenas a primeira pode editar os decks.

## Novidades da versão 0.3.25

A seção **Em avaliação** recebe rótulos e ações em português. Os backups continuam compatíveis.

## Novidades da versão 0.3.24

A seção Em avaliação guarda cartas sem somá-las ao deck ativo. Use busca avulsa, melhorias ou cartas similares para adicionar. Mova para o deck com confirmação ou remova. TXT e JSON preservam a lista; Conta Miau continua desativada.

## Novidades da versão 0.3.23

A Pilha acompanha a largura disponível ao redimensionar a ficha. O quadro Comandante e lacunas tem rolagem própria; os controles de moeda e valor aparecem apenas com Limitar preço marcado. O botão de comentário tem cantos arredondados, o botão da coleção distingue os estados marcado e desmarcado, Ajustes abre pela engrenagem e o link LigaMagic fica no fim das ações da carta ampliada. Os dados locais, as permissões e a listagem da loja permanecem os mesmos.

## Novidades da versão 0.3.22

A pilha mostra uma coluna por tipo de carta, com densidade ajustável. Use **Selecionar cartas** para remover várias fichas do deck principal em uma confirmação (uma cópia de cada ou todas; comandante e Sideboard ficam protegidos). A seção **Análise do deck → Melhorias → Recomendadas para este deck** considera as funções conhecidas do comandante e a composição local do deck, apresentando os critérios de sugestão. Em Ajustes ficam os menus **Exportar backup** e **Importar backup** (TXT/JSON); o botão **Importar deck** mantém o anexo TXT no topo.

Na busca avulsa, **Outras artes** abre uma comparação temporária de impressões, sem gravar preferência ou mudar preços. O contador de cartas parecidas acompanha os resultados exibidos. A página de produto MYP pode usar também o caminho /outros se a cotação identificar a carta e o endereço passar pela validação; sem prova, mantém o catálogo e a cópia do nome. Abrir links externos não acrescenta chamadas de preço. A Conta Miau continua desativada.

## Instalação local

1. Na raiz do repositório, execute `node extension/build.cjs` com Node.js 22.
2. Abra `chrome://extensions` no Chrome ou `brave://extensions` no Brave. É necessário Chromium 116 ou superior.
3. Ative o **Modo do desenvolvedor**, clique em **Carregar sem compactação** e selecione a pasta `extension/dist`.
4. No menu de extensões, fixe **Miau Decks** e clique no ícone.

Depois de atualizar o código, gere o build novamente e clique em **Recarregar** na tela de extensões. Para os ZIPs manuais, extraia o conteúdo da nova versão no mesmo caminho da pasta já carregada, substituindo os arquivos da extensão (não desinstale e não carregue outra pasta). Use o mesmo perfil e caminho para manter o ID. A versão de loja também precisa atualizar o mesmo item. Uma identidade/perfil diferente não acessa o armazenamento antigo.

## Procurar cartas avulsas

O botão no topo abre uma busca por nome independente dos decks. Escolha a ficha e amplie a arte; use Consultar nos quadros de preços somente quando desejar. A busca e a visualização não modificam os decks ou a seleção atual; incluir ou trocar exige confirmação explícita. A busca é limitada à primeira página do Scryfall (até 24 resultados) e reutiliza cache e limite de requisições existentes. Não envia a lista do deck, comentários ou chaves ao Scryfall.

## Decks e backups

O gerenciador usa a interface, o CSS, as variáveis de tipografia e a lógica do plugin. Isso inclui importação de lista ou deck público do Moxfield, comandantes, coleção, categorias, funções, comentários, artes, comparações, melhorias, estatísticas e cotações. A extensão fornece as cores clara e escura e as fontes de sistema utilizadas na ausência do tema do Obsidian.

Decks, ajustes e cotações ficam no perfil local do navegador e sobrevivem a fechar e reabrir a aba ou o navegador. Em **Ajustes → Exportar backup → JSON · backup completo**, o JSON usa a estrutura do `data.json` do Obsidian. Para trazer os decks do cofre, selecione uma cópia do arquivo `.obsidian/plugins/miau-decks/data.json` em **Ajustes → Importar backup → JSON · importar backup**. O formato legado com um único deck também é aceito. A importação pede confirmação para substituir os dados locais. No sentido inverso, faça uma cópia do arquivo do cofre antes de instalar o backup com o Obsidian fechado. A arte preferida por carta também é preservada no JSON. Em **Outras artes**, escolha uma miniatura e compare a arte candidata com a arte em uso. Confirme com **Usar esta arte**, restaure com **Voltar à arte original** ou cancele sem alteração. Ela é visual e não muda a impressão usada nas consultas de preço.

O JSON local tem limite de 8 MiB, dentro da cota padrão de 10 MiB do Chromium, sem pedir armazenamento ilimitado. Uma gravação não confirmada bloqueia novas edições; recarregue os dados gravados ou exporte o rascunho não confirmado antes de continuar.

## Preços, permissões e diferenças do Obsidian

As chaves MYP e ReefAPI são configuradas em **Ajustes**. Por padrão ficam na sessão local do navegador e são limpas ao encerrar o navegador ou recarregar a extensão. Se quiser manter as chaves após reiniciar ou atualizar, marque **Guardar chaves neste navegador** e salve. Elas ficam no mesmo perfil e ID da extensão, em armazenamento local separado, sem criptografia aplicada pelo Miau Decks, nunca em backups, no JSON dos decks nem em sincronização. Para apagar uma chave, deixe seu campo vazio e salve; desmarcar e salvar volta ao modo de sessão. A atualização não recupera uma chave que já foi apagada pela sessão anterior nem transfere chaves entre IDs diferentes.

Os destinos autorizados para consultas são Scryfall, Moxfield API2, MYP Cards, ReefAPI e Banco Central. As imagens usam a CDN do Scryfall. LigaMagic continua exigindo chave e saldo ReefAPI, consumindo quatro créditos por clique em **Consultar** ou **Atualizar**. MYP pode ser consultado sem token. As requisições de API da extensão não enviam cookies nem seguem redirecionamentos; as imagens são solicitadas diretamente à CDN do Scryfall. Se o serviço retornar um redirecionamento ou recusar acesso, a tela de cotação preserva o último preço e a importação pelo Moxfield oferece a alternativa de colar a lista de cartas.

Cofre, comandos, janela destacável, seletor de segredos, temas instalados e fontes personalizadas do Obsidian dependem do Obsidian. A transferência de dados entre ele e o navegador é feita pelo JSON, manualmente.

## Privacidade e distribuição

No primeiro uso, o aviso de privacidade exige aceite antes de ler decks ou chaves e iniciar consultas. Se você recusar, o gerenciador não será aberto; é possível rever o aviso. A [política de privacidade](PRIVACY.md) também fica no pacote em `privacy.html` e está acessível em Ajustes.

O build remove a pasta `extension/dist` anterior e gera somente os arquivos listados no script. Para a loja, o ZIP deve conter o conteúdo dessa pasta, com `manifest.json` na raiz, nunca dependências de teste ou o repositório inteiro. O ícone Arcano aprovado por Clara Cavalcante é distribuído em quatro PNGs transparentes (16, 32, 48 e 128 px), copiados sem reprocessamento. Contato público de suporte: [contamiauapps@gmail.com](mailto:contamiauapps@gmail.com). A versão 0.3.25 deve atualizar o mesmo item da [Chrome Web Store](https://chromewebstore.google.com/detail/cnbinjamhphejlildolmjigcnnhbogok), ID `cnbinjamhphejlildolmjigcnnhbogok`, sem criar outra listagem. Mantenha a visibilidade vigente até decisão expressa da proprietária. A versão estável só estará disponível na loja após validação e publicação; confira a versão publicada e a URL pública da política antes de enviar o pacote.

## Validação e licença

`npm ci --prefix extension --ignore-scripts`, `npm exec --prefix extension -- playwright install chromium` e `npm test --prefix extension` executam os testes. O teste de integração usa um perfil Chromium temporário e respostas sintéticas para arte, metadados, sugestões e preços. O workflow de PR executa os testes sem publicar a extensão. Com `MIAU_CAPTURE_STORE_SCREENSHOT=1`, o teste Chromium captura a interface real em 1280 × 800 com dados e artes sintéticos, sem consultas reais. Após os testes, a CI gera um ZIP determinístico da distribuição e disponibiliza somente `Miau-Decks.zip` e `Miau-Decks-1280x800.png` como artefatos associados ao SHA testado. Nenhum deles é enviado à loja.

O código é distribuído sob [GPL-3.0-only](../LICENSE), com os mesmos termos do plugin.

Para copiar a imagem exibida de uma carta, clique nela com o botão direito ou mantenha o toque e escolha **Copiar imagem da carta**. Na ampliação também há o botão **Copiar imagem**. O aplicativo tenta copiar a arte selecionada como PNG, sem copiar a URL ou alterar o deck. A função depende do suporte do dispositivo à área de transferência de imagens e do acesso autorizado à imagem; se indisponível, informa a falha.

A classificação ampliada é automática nesta primeira fase; o enum manual e backup v1 permanecem inalterados. Veja a estratégia de compatibilidade no README principal.

Nos quadros de preços, os títulos dos provedores são links externos. MYP Cards abre a página do produto somente quando a cotação contém uma linha de carta identificada pelo nome, edição e ID comercial, e um caminho de produto HTTPS verificado estruturalmente. Quando a cotação é de outra edição, a ação informa isso; a escolha de arte não muda a edição de preço. Em cache antigo sem prova de linha, ou link ausente/inválido, o MYP abre o catálogo oficial e permite copiar o nome para procurar manualmente. LigaMagic abre a ficha da carta pelo nome oficial no formato de link informado pela Clara (`view=cards/card`, `show=1`, `card`); não é um link para uma impressão específica, e o site pode bloquear acesso. Abrir links/cópia não chama API nem usa créditos. Preços antigos continuam intactos; a prova opcional do link da linha é perdida em leitores antigos, que não invalidam a cotação.

As miniaturas de cartas candidatas a sair abrem um popup de ampliação; fechar retorna à mesma seleção, sem confirmar uma troca. O link Ver na LigaMagic está disponível nas fichas e popups.

A barra da biblioteca permite alternar **Grade** (padrão) e **Pilha**. Cada seção mantém os tipos, comandante e Sideboard separados; a pilha mostra títulos, quantidade, coleção e comentários, em uma coluna por tipo, com três densidades. Toque em uma carta para ampliar e use **Ver ficha** para as ações habituais. A escolha e a densidade ficam no armazenamento local da interface, fora dos dados e backups do deck; a alteração de visualização não consulta APIs.

Para retirar uma carta, use **Remover do deck** na ficha ou no menu do botão direito. A confirmação informa o deck, a seção e a quantidade, e permite remover uma cópia ou todas. Comandantes exigem desmarcação explícita primeiro. A remoção reduz apenas o registro escolhido, ajusta o número na coleção ao limite restante e não altera outras cartas, preços ou anotações. **Desfazer última alteração** restaura a lista anterior enquanto ela ainda corresponder à revisão esperada nesta sessão.

Em **Procurar cartas avulsas**, a ficha informa o deck ativo. **Adicionar ao deck** prepara uma inclusão confirmada; com 100 cartas, oferece a escolha do que sai. **Trocar por outra carta** permite a mesma revisão mesmo abaixo de 100. Só cartas com identidade e legalidade confirmadas nos metadados retornados podem entrar; uma carta já existente no deck ou Sideboard não é duplicada, e comandantes não podem sair numa troca. Nenhuma transferência ou consulta de preço acontece apenas ao procurar ou ampliar uma carta.

Na extensão, **Exportar backup** e **Importar backup** em Ajustes abrem opções TXT e JSON. JSON mantém o backup completo existente, com confirmação de substituição na importação. TXT exporta somente a lista do deck ativo (quantidades e nomes, incluindo seções Commander, Sideboard e Considering); não inclui notas, artes, coleção, cotações ou outros decks. Importar TXT cria um deck novo com nome informado e não substitui os demais. Também é possível anexar um arquivo UTF-8 `.txt` de até 1 MiB no botão Importar deck; a lista é mostrada antes de confirmar. Texto inválido não altera os decks.

### Em avaliação

Cada deck tem uma seção **Em avaliação** para avaliar cartas sem incluí-las no total de cartas, funções, curva de mana ou coleção do deck ativo. Em cartas avulsas, similares e melhorias, use **Guardar para avaliar**; na ficha da candidata, use **Mover para o deck**. A inclusão real mantém as verificações de comandante, identidade de cor, duplicidade e confirmação de troca se o deck estiver cheio. Anotações, propriedade e arte da candidata são preservadas. A seção é salva localmente e incluída nos backups compatíveis (TXT lista somente nomes e quantidades; JSON mantém metadados). Para compatibilidade, o cabeçalho TXT e a categoria JSON continuam com o nome técnico `Considering`; a interface exibe Em avaliação. Nenhuma sincronização de Conta Miau foi ativada.

### Tokens automáticos (candidato)
A seção **Tokens** deriva as fichas relacionadas pelo componente `token` de `all_parts` do catálogo Scryfall das cartas do deck ativo e comandante, identificadas pelo ID exato. Exibe a arte quando disponível e as cartas relacionadas; não estima quantidade de fichas geradas, não inclui reserva/Em avaliação, não acrescenta cards ao deck, coleção, análise, preços, Conta Miau ou backup. Remover a última carta relacionada retira a ficha da seção. A seção não altera por filtro de coleção. Metadados públicos ficam em cache local limitado separado do backup. A resolução de fichas usa o endpoint de coleção já existente em lotes até 75, no máximo 150 IDs por ação. Cartas ainda não verificadas ou fichas indisponíveis são informadas; Atualizar tokens consulta explicitamente até 150 cartas do deck ativo e as fichas faltantes, sem consultar preços. Sem alteração de permissões, nenhuma sincronização ativada.

As relações são indexadas por Oracle e impressão confirmados, nunca só pelo nome. Se os dados atuais estiverem ausentes, inválidos ou divergentes, a carta permanece não verificada; fichas previamente carregadas só são reaproveitadas quando a relação atual estiver comprovada. Tentativas automáticas são limitadas por assinatura de deck durante a sessão, sem repetir ao alternar entre decks; o botão permite nova consulta explícita.

Cartas importadas com nome alternativo de impressão ou com o nome de uma face são indexadas apenas quando o catálogo confirma esse nome. Para poucas cartas ainda não identificadas após os lotes (até 12 por carregamento de deck), há uma consulta individual limitada pela mesma fila do Scryfall. Se o catálogo não confirmar o nome, não se escolhe uma carta por aproximação sem confirmação. A ficha e a Grade/Pilha passam a reutilizar os mesmos metadados, sem renomear, mesclar ou alterar cópias, anotações, propriedade ou artes salvas. Nenhuma consulta de preço é adicionada.
