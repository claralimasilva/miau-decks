# Miau Decks 0.3.25

**Desenvolvido por: Clara Cavalcante**

## Versão 0.3.25

- A seção **Em avaliação** recebe rótulos e ações em português. Backups e dados existentes continuam compatíveis.

## Versão 0.3.24

- Seção **Em avaliação** para cartas em avaliação, separada do deck ativo e da análise. Adicione pela busca ou sugestões, mova para o deck com validação ou remova; a lista é salva no dispositivo e nos backups.
- Conta Miau permanece desativada.

## Versão 0.3.23

- A Pilha se adapta à largura disponível ao redimensionar o painel, mantendo uma coluna por tipo de carta e o destaque ao passar o mouse.
- O quadro **Comandante e lacunas** tem rolagem própria. Moeda, valor máximo e informações de câmbio aparecem apenas ao marcar **Limitar preço**; desmarcar preserva os ajustes para uso futuro.
- Botão de comentário quadrado arredondado; **Marcar que tenho** em lilás e **Tenho a carta** com marca de confirmação e cor roxa.
- O link **Ver na LigaMagic** fica no fim da barra de ações da carta ampliada. Na extensão, **Ajustes** é acessível pelo ícone de engrenagem.
- Sem alterações nas permissões, formatos de backup ou sincronização.

## Versão 0.3.22

- **Biblioteca:** Grade ou Pilha com uma coluna por tipo de carta, títulos visíveis e densidade ajustável. Comandante e Sideboard ficam separados.
- **Remoção em lote:** ative Selecionar cartas, marque as fichas do deck principal e escolha remover uma cópia de cada ou todas as selecionadas. A confirmação mostra os nomes e as quantidades e protege comandante e Sideboard.
- **Análise do deck:** a opção Recomendadas para este deck leva em conta as funções conhecidas do comandante e a composição local do deck. As sugestões explicam os critérios; não são metas obrigatórias nem uma garantia de sinergia.
- **Cartas avulsas e detalhes:** Outras artes também pode abrir na busca avulsa e nas ampliações que oferecem essa ação. Sem uma ficha do deck, a comparação é temporária e não salva uma preferência ou altera preços. O contador de cartas parecidas acompanha o número de resultados exibidos.
- **Preços:** o MYP Cards aceita também caminhos de produto válidos em /outros, quando a própria cotação identifica a carta. Sem prova do produto, mantém o catálogo e a opção de copiar o nome. O link LigaMagic abre a ficha por nome. Não há consulta adicional ao abrir um link.
- **Backups na extensão:** Exportar backup e Importar backup voltam a Ajustes, com opções TXT e JSON. O botão Importar deck continua no topo e aceita anexos TXT.
- Ajustes visuais de cores, ícones e legibilidade. Os decks continuam locais; esta versão não ativa Conta Miau nem sincronização entre plataformas.

## Versão 0.3.21

- Busca de cartas avulsas, comparação de impressões em grade e ampliação em popup, com cópia da arte em PNG.
- Visualização Grade/Pilha, categorias de funções automáticas ampliadas, remoção e troca de cartas com confirmação, inclusive inclusão pela busca avulsa.
- Links de carta nos quadros MYP Cards e LigaMagic, preservando cotações; melhorias de foco/fechamento e destaque da busca de melhorias.
- Exportação/importação TXT e JSON no cabeçalho da extensão, com anexo TXT pelo botão Importar deck e proteção dos decks existentes. TXT não inclui informações adicionais do backup.
- Mesmo plugin, extensão, identidade de listagem e permissões; sem ativar sincronização.

## Versão 0.3.20

A edição anterior do Miau Decks manteve o gerenciador compartilhado pelo plugin Obsidian e pela [extensão Chrome/Brave](extension/README.md). A arte alternativa é escolhida em um popup com setas, com confirmação explícita e opção de restaurar a arte original. A cotação da carta continua ligada à impressão original; as fontes MYP Cards e LigaMagic aparecem em quadros compactos. A extensão mantém o armazenamento local e a mesma listagem da loja, sem novas permissões ou mudanças no uso de dados.

## Procurar cartas avulsas

Use o botão **Procurar cartas avulsas**, no topo, para buscar por nome no Scryfall sem depender de um deck ativo. Confirme a busca pelo botão ou Enter, escolha um dos resultados e abra a ficha, arte ampliada e preços das fontes existentes. Use Outras artes na ficha avulsa para comparar impressões sem gravar preferência no deck; a arte selecionada para visualização não muda a impressão nem o preço. A pesquisa e a abertura da ficha não adicionam cartas nem criam decks; a inclusão ou troca exige ação e confirmação separadas. Abrir a ficha não consulta preços. A pesquisa usa até 24 resultados da primeira página (refine o nome se necessário), cache local de sessão e o mesmo limite de requisições Scryfall. Fechar a janela descarta a seleção; uma resposta já solicitada pode terminar sem mudar o painel.

## Importação e serviços de rede (0.3.17)

Você pode colar uma lista de cartas, com quantidades e seções Commander/Sideboard, ou um link HTTPS de deck público do Moxfield no formato `https://moxfield.com/decks/ID` (ID de 22 caracteres, também aceita `www`). O plugin consulta apenas o endpoint fixo da API2 com esse ID público, sem token ou senha. Não abre a URL informada, não consulta páginas genéricas nem extrai nomes de HTML. Para LigaMagic e outros sites, use Exportar/Copiar lista e cole o texto original. Se o Moxfield recusar o acesso ou fornecer resposta incompleta, a lista local permanece e você pode colar a lista manualmente. A API `requestUrl` do Obsidian é usada para manter a compatibilidade de importação; ela não expõe controle de redirecionamentos HTTP do servidor. O plugin não segue URLs provenientes da resposta nem possui fallback para outros sites.

### Uso de rede e privacidade

O plugin não tem conta própria, telemetria ou publicidade. Seus decks, comentários, quantidades e ajustes ficam no `data.json` dentro do cofre; a sincronização do cofre depende da sua configuração do Obsidian. As conexões abaixo são usadas para as funcionalidades descritas, e os provedores podem receber metadados normais de rede, como endereço IP.

- **Scryfall** (`api.scryfall.com` e CDN de imagens): ao abrir/importar decks, o plugin consulta nomes das cartas em lotes para recuperar metadados e carregar artes; os nomes enviados em lotes podem revelar a composição do deck. Consultas de cartas parecidas e melhorias enviam termos de busca, identidade de cor e critérios de função, não notas ou quantidades de coleção. Imagens são carregadas dos endereços de arte fornecidos pelo catálogo. Não exige conta nem chave do plugin. [Scryfall](https://scryfall.com/docs/api).
- **Moxfield** (`api2.moxfield.com`): somente o ID público do deck de um link aceito, por ação explícita de importar. Não envia o deck local, comentários ou credenciais. Sem conta obrigatória para a importação pública; dados protegidos/indisponíveis não serão buscados por outro meio. [Moxfield](https://moxfield.com/).
- **MYP Cards** (`mypcards.com`): somente ao clicar Consultar/Atualizar, o nome da carta e, quando configurado, o token opcional de sua conta são enviados para obter cotações. Consulte os limites e as condições do seu acesso no provedor.
- **ReefAPI/LigaMagic** (`api.reefapi.com`): somente ao clicar Consultar/Atualizar, é enviado o nome da carta e a chave ReefAPI que você configurou. Uma consulta LigaMagic consome quatro créditos ReefAPI; exige conta/chave e saldo. O plugin não inicia consultas pagas automaticamente.
- **Banco Central do Brasil** (`api.bcb.gov.br`): uma consulta diária à série pública PTAX venda SGS 1, somente se ativar o teto em reais e não houver taxa manual válida. Apenas o endpoint fixo de câmbio é chamado, sem dados do deck ou credenciais.
- Links para Scryfall, EDHREC, Moxfield, MYP Cards e LigaMagic abrem o site quando você clica. A lista copiada para EDHREC permanece na área de transferência; você decide se a cola no site.


## Inclusão e troca de sugestões (0.3.16)

Abra uma sugestão em Melhorias e clique em **Adicionar ao deck**. Com menos de 100 cartas (deck principal + comandante), confirme a inclusão de uma cópia. Com 100 cartas, pesquise e escolha explicitamente uma carta do deck principal; as de função semelhante aparecem primeiro, sem escolha automática. A prévia indica qual cópia sai e qual entra. Comandantes e sideboard não podem sair. Deck acima de 100, identidade/legalidade não confirmada, ausência de comandante salvo, dados inconsistentes e duplicatas por nome ou ID Oracle, inclusive reimpressões/sideboard, bloqueiam a ação. A carta nova não é marcada como possuída automaticamente. Se uma ficha tiver várias cópias, só uma sai e a quantidade possuída é ajustada apenas se ultrapassar as cópias restantes; notas e funções ficam na ficha. Uma alteração só é salva após confirmação no próprio painel. **Desfazer última inclusão/troca** restaura a lista anterior e toda a ficha removida, inclusive notas e coleção, se ela não tiver mudado: disponível nesta sessão para a última alteração, não após fechar a janela ou alterar novamente a lista. Nenhuma cotação automática ou transferência externa. No filtro de preço, os campos Moeda e Até estão identificados; a cotação aparece somente ao escolher R$ estimado e conserva o valor manual ao alternar a moeda. Se não houver taxa manual válida, a opção R$ com teto ligado consulta automaticamente o Banco Central (SGS série 1, PTAX venda) uma vez ao dia local. A data oficial e a cotação ficam no cache do plugin; em USD não consulta nem mostra taxa. Se indisponível, informe uma taxa manual para continuar a estimativa. [Fonte oficial BCB](https://dadosabertos.bcb.gov.br/dataset/1-taxa-de-cambio---livre---dolar-americano-venda---diario).


## Melhorias (0.3.15)

A confirmação de comandante acontece no próprio painel, com Cancelar ou Confirmar alteração, sem abrir o diálogo nativo que podia minimizar a janela do Obsidian. A aba Melhorias oferece um teto opcional em USD ou R$ estimado pela cotação oficial do Banco Central ou valor manual informado por você. Usa somente preço normal internacional já retornado pelo Scryfall, não valores das lojas brasileiras. Se o teto estiver ativo, cartas sem preço ou acima dele não entram nas sugestões. Clique na carta para ampliar a arte e ver Oracle, funções e preço indicativo dentro da análise. Carregar mais sugestões consulta uma página adicional por clique, até cinco páginas da mesma busca, sem consultas automáticas e sem duplicar cartas do deck. A paginação visual continua de seis em seis.


## Comandantes (0.3.14)

Clique com o botão direito em uma carta da lista e escolha **Definir como comandante**. Na ficha, o botão Definir comandante também permite usar em telas de toque. Escolha um ou dois comandantes compatíveis e confirme; a categoria Comandante aparece no topo da lista. Trocar ou remover a marcação devolve as cartas ao deck principal sem alterar cópias, coleção, notas ou funções. Fichas duplicadas, metadados de identidade ausentes, múltiplas cópias ou combinações não comprovadas bloqueiam a mudança. Uma reimportação sem seção Commander mantém a escolha anterior se todas as cartas selecionadas continuarem presentes com uma cópia e sem ambiguidades. Uma seção Commander explícita na nova lista prevalece.

Em Melhorias, salve a seleção diretamente ou altere os comandantes existentes. As funções automáticas aparecem separadas das funções manuais. O link EDHREC vem de related_uris.edhrec do Scryfall, quando disponível; caso contrário abre EDHREC Recs para pesquisa manual. Para habilidades que punem compras de oponentes, são priorizadas sugestões de wheel e compra de oponentes por texto Oracle, sem métrica de sinergia inventada nem envio automático da lista. Cartas já presentes (inclusive comandantes, reimpressões e sideboard) continuam excluídas. Nenhuma nova consulta de preço ou API automática.


## Melhorias do deck (0.3.13)

- Em **Análise do deck → Melhorias**, veja contagens locais de funções e escolha uma categoria. Se não houver comandante marcado, selecione explicitamente um ou dois para a análise; nada muda na lista.
- A busca usa a identidade combinada e a legalidade Commander em papel do Scryfall; exige metadados exatos de todas as cartas para excluir cartas já no deck (inclusive sideboard e outras edições). Combinações Partner, Partner with, Friends forever e Background reconhecidas; demais combinações não comprovadas ficam bloqueadas. A análise não é um validador integral do deck.
- Cada clique consulta uma página por categoria, até cinco páginas com Carregar mais, cache local de 15 minutos e até 12 páginas armazenadas; a apresentação mostra seis alternativas por página visual. As razões indicam funções reconhecidas no texto Oracle, não estatísticas de popularidade, uma sinergia garantida ou recomendação de compra. As contagens são pistas, não metas.
- **Copiar lista para EDHREC** copia apenas o deck principal localmente. Informe o comandante e cole a lista manualmente em [EDHREC Recs](https://edhrec.com/recs). O link do [Moxfield](https://moxfield.com/) permite comparar decks públicos. Não há envio automático, scraping, uso de ReefAPI/MYP nem novas cotações. O preço permanece nas consultas explícitas das fichas.
- Fontes: [Scryfall](https://scryfall.com/docs/syntax), [EDHREC Recs](https://edhrec.com/recs). As sugestões não alteram o deck automaticamente e não substituem Parecidas com.

Gerenciador visual de decks de Magic para Obsidian. As cartas do deck, os comentários e as quantidades que você tem ficam no `data.json` do plugin, no seu cofre.

## Chrome e Brave

A versão Manifest V3 tem instalação local e backup JSON compatível com o plugin. Veja as [instruções da extensão](extension/README.md).

## Instalação / Installation

Abra Configurações → Plugins da comunidade → Navegar, procure por **Miau Decks**, instale e ative o plugin. A instalação pela loja oficial é a opção recomendada. Como alternativa, use BRAT (veja Distribuição) ou copie os três arquivos da release oficial para `.obsidian/plugins/miau-decks/` e ative Miau Decks nos plugins da comunidade.

### Atualizar a versão instalada

1. Desative Miau Decks em Configurações → Plugins da comunidade.
2. Extraia o ZIP. Copie `main.js`, `manifest.json` e `styles.css` para a pasta `.obsidian/plugins/miau-decks/` do mesmo cofre. No Linux, `Ctrl+H` no gerenciador de arquivos mostra `.obsidian`.
3. **Não remova ou substitua o `data.json` que já existe.** Faça uma cópia dele antes da atualização. O ZIP não contém esse arquivo.
4. Reative Miau Decks. O mesmo ID `miau-decks` preserva os decks existentes.

As cartas parecidas e de melhoria exibem funções sugeridas pelo texto Oracle, também na ficha de comparação; nenhuma chamada adicional é necessária.

## Uso / Usage

Abra Miau Decks pelo comando **Abrir Miau Decks**. Clique em **Importar deck** para colar uma lista de cartas ou um link público do Moxfield. Selecione uma carta na lista para ver detalhes e funções. Abra **Análise do deck → Melhorias** para consultar sugestões e, após confirmação, incluir ou trocar cartas.

### Configurações → Miau Decks

- Token MYP Cards (opcional): no Obsidian 1.11.4 ou mais novo, use o seletor de segredos para criar ou escolher um segredo com o token. Em versões anteriores, o campo de senha guarda somente durante a sessão. [Acesso à API](https://mypcards.com/acesso-api).
- Chave ReefAPI: configure da mesma forma. Não coloque o valor no `data.json`, em links, no GitHub ou em conversas. [Documentação ReefAPI](https://reefapi.com/docs/ligamagic).
- Clique em **Consultar** para ver o preço de uma carta; nenhuma cotação paga é disparada ao abrir um deck ou ao selecionar uma carta. A consulta LigaMagic usa quatro créditos ReefAPI; confira os termos e seu saldo antes de usar. Os dois cartões compactos de cotação ficam abaixo das informações da carta, lado a lado quando houver espaço e empilhados em telas estreitas, sem barras de rolagem internas. O resultado e a data ficam no cofre, mesmo após fechar o Obsidian. Só Atualizar dispara outra consulta, e uma falha preserva o último valor. Chave ausente não faz consulta ao ReefAPI.
- MYP pode ser consultado sem token. Se não for possível confirmar a edição exata, o mínimo de outras edições vem explicitamente identificado como tal. A LigaMagic só apresenta preço quando a impressão/código/número e acabamento normal correspondem. Preços são indicativos, sem frete ou garantia de estoque. A fonte MYP Cards acompanha os valores.
- Cartas parecidas vêm do Scryfall, por tipo, identidade de cor e habilidades, não de uma análise estratégica completa. Ao selecionar uma sugestão, a carta do deck permanece visível para comparação; a lista de sugestões não é substituída. Arraste a divisória para dar mais espaço à ficha; duplo clique restaura o tamanho padrão. Clique na imagem para ver a carta ampliada. O plugin faz busca limitada e distingue falha temporária de ausência de sugestões.
- Em cada carta do deck, marque **Tenho a carta**, ajuste a quantidade para múltiplas cópias e escreva um comentário. O filtro **Faltam** mostra cartas ainda não completas. Os comentários/quantidades ficam no deck; nenhum pedido de compra é realizado.

- Abra Análise do deck para ver barras de cores e curva de mana total ou detalhada por cor, sem gráficos de pizza e sem novas chamadas de preço. O painel exclui sideboard e identifica dados ausentes. A média é decimal com duas casas. Na aba Funções, as classificações locais (ramp, compra, counterspell, remoção etc.) são sugestões por texto; uma carta pode possuir mais de uma função. A análise usa uma janela larga com painéis lado a lado no computador. Selecione uma categoria para ver quais cartas contabilizou em uma lista paginada e arraste a carta sobre outra categoria para mover apenas aquela função, preservando as demais; a alteração fica salva neste deck. Também há edição por botão e restauração automática. A aba Regras explica os critérios e exemplos sem novas chamadas de API.
- Nova janela por padrão no desktop; botão Integrar ao Obsidian volta para a janela principal. A preferência pode ser alterada nos ajustes.

## Validação

Testes estáticos e de interação com DOM simulado: 95 cartas, rolagem preservada, filtro e comentários, quantidade, consulta explícita e persistência de preço, respostas de preço sintéticas, ausência de valores secretos no arquivo de dados. Scryfall e MYP foram consultados por endpoints públicos sem credenciais em testes pontuais. Integração autenticada ReefAPI e aparência no Obsidian real ainda precisam ser validadas pelo usuário. Nenhum token real foi usado.

## Distribuição

Miau Decks está aprovado na loja oficial de plugins da comunidade. Cada nova versão segue o manifesto e oferece os três arquivos individuais na GitHub Release com tag correspondente. BRAT permanece como alternativa para instalação e atualização a partir do repositório.

Para instalar pelo BRAT, instale e ative BRAT em Plugins da comunidade; em BRAT → Add Beta Plugin, informe `claralimasilva/miau-decks` e acompanhe a versão mais recente. O GitHub Actions faz a release após os testes, build e atestação e não sobrescreve versões anteriores.


### Build reproduzível e procedência (0.3.19)

O código-fonte canônico está em `src/plugin.js` e `src/plugin-style.css`. Os nomes são distintos dos arquivos distribuídos, de modo que uma limpeza recursiva de `main.js` e `styles.css` não apague as fontes. Como são JavaScript e CSS simples, não há transpiler nem dependência de build. A fonte JavaScript é compartilhada com a extensão, e os trechos exclusivos do Obsidian são delimitados por `// @obsidian begin` e `// @obsidian end`. `npm run build` gera `main.js` com esses trechos e copia `styles.css`, com bytes determinísticos (inclusive entre sistemas operacionais que usam Git). Não edite os arquivos gerados diretamente. `manifest.json` é mantido como arquivo de distribuição canônico.

Para reproduzir e testar localmente (Node.js 22):

```sh
npm run build
npm run build:check
npm ci --ignore-scripts
npm test
```

O CI de PR só tem acesso de leitura; recompõe os arquivos e confere que não diferem dos arquivos versionados. O job de release, somente na main do repositório oficial, recompõe e calcula os SHA256 dos três arquivos, gera atestação de procedência do GitHub e confere novamente os mesmos bytes antes de criar a release. Versões anteriores nunca são regravadas; uma versão já publicada é ignorada.

A partir de 0.3.19, após uma release bem-sucedida, faça download dos três arquivos daquela mesma tag e verifique a atestação com o GitHub CLI (autenticação do CLI pode ser necessária):

```sh
gh attestation verify main.js -R claralimasilva/miau-decks
gh attestation verify manifest.json -R claralimasilva/miau-decks
gh attestation verify styles.css -R claralimasilva/miau-decks
```

A atestação identifica a origem e a integridade dos bytes produzidos; não é uma auditoria de segurança das funcionalidades do plugin. As versões anteriores à 0.3.19 não recebem atestação retroativa. [Documentação oficial de atestações do GitHub](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations).

O código original do plugin usa a licença [GPL-3.0-only](LICENSE), escolhida pela autora Clara Cavalcante. As dependências de desenvolvimento mantêm suas próprias licenças. Magic: The Gathering, nomes de cartas, textos Oracle, artes de cartas e marcas pertencem aos respectivos titulares; não são licenciados pela GPL deste plugin. Miau Decks é um projeto independente, não afiliado a Wizards of the Coast, Obsidian ou aos serviços externos citados.

### Artes da carta
Na ficha de uma carta do deck, use **Outras artes** para consultar as impressões da mesma identidade Oracle no Scryfall. A preferência é visual, por carta e deck; não altera a impressão consultada para preços, a quantidade ou as funções. A grade mostra miniaturas das impressões; clique em uma para abrir a comparação ampliada, lado a lado com a arte em uso. **Usar esta arte** confirma somente a imagem visual, **Voltar à arte original** restaura a imagem da impressão original e **Cancelar** retorna à grade ou fecha a busca sem modificar a preferência. As consultas de novas impressões acontecem somente ao abrir o seletor ou usar **Mostrar mais artes** após as miniaturas já carregadas (até cinco páginas). Na escolha de uma troca, as miniaturas e a ampliação usam as imagens já conhecidas, inclusive a arte preferida.

Para copiar a imagem exibida de uma carta, clique nela com o botão direito ou mantenha o toque e escolha **Copiar imagem da carta**. Na ampliação também há o botão **Copiar imagem**. O aplicativo tenta copiar a arte selecionada como PNG, sem copiar a URL ou alterar o deck. A função depende do suporte do dispositivo à área de transferência de imagens e do acesso autorizado à imagem; se indisponível, informa a falha.

### Funções automáticas ampliadas e compatibilidade
A análise e as sugestões calculam também Evasão, Controle de combate, Fortalecimento, Cópia e duplicação, Jogar cartas adversárias e Seleção a partir do texto Oracle já disponível. São aproximações, não avaliações definitivas. A declaração literal de vitória, inclusive condicional, indica finalização; Stax permanece manual. Fortalecimento inclui habilidades explícitas Exalted e Prowess. Dano direcionado pode cumprir remoção e dano direto ao mesmo tempo; referência a dano apenas no gatilho não é remoção. Seleção inclui escolha explícita dentre cartas do topo, sem tratar isso como compra. Uma lista manual existente, inclusive vazia, continua substituindo as sugestões automáticas.

Nesta primeira etapa, os seis IDs novos são apenas calculados e exibidos; não são gravados em `functions` nem aceitos em backups v1. Essas categorias informam que edição e arraste estão indisponíveis. Isso evita perda ou rejeição ao alternar versões antigas do plugin/extensão, que respectivamente filtravam valores desconhecidos em certas operações ou rejeitavam o backup.

Para ativar edição manual futura: coordenar leitores/escritores dos dois hosts, Miaugic e contrato Conta Miau/SDK antes de mudar o formato; definir um envelope/armazenamento v2 com enum versionado e revisão, manter v1 íntegro durante a migração, validar round-trip de ausência/lista vazia/lista manual e IDs novos, bloquear escrita de cliente antigo antes de qualquer conversão, rejeitar downgrade e nunca exportar uma projeção v1 que omita funções silenciosamente. Como o plugin antigo pode abrir diretamente seu arquivo de dados, não se deve depender só de validação em cliente atualizado: separar o armazenamento v2 do local v1 ou estabelecer uma barreira efetiva de versão anterior à gravação. Nenhuma sincronização foi ativada; o formato v1 permanece inalterado.

Nos quadros de preços, os títulos dos provedores são links externos. MYP Cards abre a página do produto somente quando a cotação contém uma linha de carta identificada pelo nome, edição e ID comercial, e um caminho de produto HTTPS verificado estruturalmente. Quando a cotação é de outra edição, a ação informa isso; a escolha de arte não muda a edição de preço. Em cache antigo sem prova de linha, ou link ausente/inválido, o MYP abre o catálogo oficial e permite copiar o nome para procurar manualmente. LigaMagic abre a ficha da carta pelo nome oficial no formato de link informado pela Clara (`view=cards/card`, `show=1`, `card`); não é um link para uma impressão específica, e o site pode bloquear acesso. Abrir links/cópia não chama API nem usa créditos. Preços antigos continuam intactos; a prova opcional do link da linha é perdida em leitores antigos, que não invalidam a cotação.

Na seleção de troca, toque na miniatura para abrir a carta em um popup de ampliação. Selecionar a carta que sai e confirmar a troca permanecem ações separadas. A ficha e os popups de cartas também têm o link Ver na LigaMagic pelo nome da carta, sem consultar preços.

A barra da biblioteca permite alternar **Grade** (padrão) e **Pilha**. Cada seção mantém os tipos, comandante e Sideboard separados; a pilha mostra títulos, quantidade, coleção e comentários, em uma coluna por tipo, com três densidades. Toque em uma carta para ampliar e use **Ver ficha** para as ações habituais. A escolha e a densidade ficam no armazenamento local da interface, fora dos dados e backups do deck; a alteração de visualização não consulta APIs.

Para retirar uma carta, use **Remover do deck** na ficha ou no menu do botão direito. A confirmação informa o deck, a seção e a quantidade, e permite remover uma cópia ou todas. Comandantes exigem desmarcação explícita primeiro. A remoção reduz apenas o registro escolhido, ajusta o número na coleção ao limite restante e não altera outras cartas, preços ou anotações. **Desfazer última alteração** restaura a lista anterior enquanto ela ainda corresponder à revisão esperada nesta sessão.

Em **Procurar cartas avulsas**, a ficha informa o deck ativo. **Adicionar ao deck** prepara uma inclusão confirmada; com 100 cartas, oferece a escolha do que sai. **Trocar por outra carta** permite a mesma revisão mesmo abaixo de 100. Só cartas com identidade e legalidade confirmadas nos metadados retornados podem entrar; uma carta já existente no deck ou Sideboard não é duplicada, e comandantes não podem sair numa troca. Nenhuma transferência ou consulta de preço acontece apenas ao procurar ou ampliar uma carta.

Na extensão, **Exportar backup** e **Importar backup** em Ajustes abrem opções TXT e JSON. JSON mantém o backup completo existente, com confirmação de substituição na importação. TXT exporta somente a lista do deck ativo (quantidades e nomes, incluindo seções Commander, Sideboard e Considering); não inclui notas, artes, coleção, cotações ou outros decks. Importar TXT cria um deck novo com nome informado e não substitui os demais. Também é possível anexar um arquivo UTF-8 `.txt` de até 1 MiB no botão Importar deck; a lista é mostrada antes de confirmar. Texto inválido não altera os decks.

### Em avaliação

Cada deck tem uma seção **Em avaliação** para avaliar cartas sem incluí-las no total de cartas, funções, curva de mana ou coleção do deck ativo. Em cartas avulsas, similares e melhorias, use **Guardar para avaliar**; na ficha da candidata, use **Mover para o deck**. A inclusão real mantém as verificações de comandante, identidade de cor, duplicidade e confirmação de troca se o deck estiver cheio. Anotações, propriedade e arte da candidata são preservadas. A seção é salva localmente e incluída nos backups compatíveis (TXT lista somente nomes e quantidades; JSON mantém metadados). Para compatibilidade, o cabeçalho TXT e a categoria JSON continuam com o nome técnico `Considering`; a interface exibe Em avaliação. Nenhuma sincronização de Conta Miau foi ativada.

### Tokens automáticos (candidato)
A seção **Tokens** deriva as fichas relacionadas pelo componente `token` de `all_parts` do catálogo Scryfall das cartas do deck ativo e comandante, identificadas pelo ID exato. Exibe a arte quando disponível e as cartas relacionadas; não estima quantidade de fichas geradas, não inclui reserva/Em avaliação, não acrescenta cards ao deck, coleção, análise, preços, Conta Miau ou backup. Remover a última carta relacionada retira a ficha da seção. A seção não altera por filtro de coleção. Metadados públicos ficam em cache local limitado separado do backup. A resolução de fichas usa o endpoint de coleção já existente em lotes até 75, no máximo 150 IDs por ação. Cartas ainda não verificadas ou fichas indisponíveis são informadas; Atualizar tokens consulta explicitamente até 150 cartas do deck ativo e as fichas faltantes, sem consultar preços. Sem alteração de permissões, nenhuma sincronização ativada.

As relações são indexadas por Oracle e impressão confirmados, nunca só pelo nome. Se os dados atuais estiverem ausentes, inválidos ou divergentes, a carta permanece não verificada; fichas previamente carregadas só são reaproveitadas quando a relação atual estiver comprovada. Tentativas automáticas são limitadas por assinatura de deck durante a sessão, sem repetir ao alternar entre decks; o botão permite nova consulta explícita.

A preparação da Conta Miau está descrita em [Conta Miau e sincronização](docs/conta-miau-decks-v2-preparacao.md).
