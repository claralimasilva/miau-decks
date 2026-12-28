# Política de privacidade do Miau Decks para Chrome e Brave

Versão 2 · Miau Decks. Desenvolvido por Clara Cavalcante.

### Dados e armazenamento local

O Miau Decks organiza decks de Magic. Nomes de decks, listas de cartas, comandantes, coleção, quantidades, funções, comentários, preferências e cotações ficam no perfil local do navegador. Não há conta Miau, sincronização remota, anúncios ou telemetria próprios nesta versão. O armazenamento local não é um cofre criptografado; não escreva informações pessoais sensíveis em nomes ou comentários.

### Consultas a serviços externos

Para obter dados de cartas, artes, buscas e sugestões, a extensão envia nomes, identificadores ou termos de busca ao [Scryfall](https://scryfall.com/). Para importar um deck público, envia seu identificador ao [Moxfield API2](https://moxfield.com/). A consulta de preço envia o nome da carta ao [MYP Cards](https://mypcards.com/) ou ao [ReefAPI](https://reefapi.com/), que fornece a consulta à LigaMagic. Se configurada, somente a chave do serviço correspondente acompanha a consulta de preço por HTTPS. LigaMagic via ReefAPI consome créditos do usuário conforme as condições do serviço. A consulta de câmbio acessa o [Banco Central](https://www.bcb.gov.br/).

Os provedores podem receber o endereço IP e dados técnicos de conexão e aplicam suas próprias políticas. As requisições de API da extensão não enviam cookies, não seguem redirecionamentos e não incluem cabeçalho de referência. As imagens são solicitadas diretamente à CDN do Scryfall; essas requisições podem transmitir dados técnicos de conexão e do navegador, conforme as políticas do provedor e do navegador. Links externos escolhidos pelo usuário abrem o respectivo site. Comentários e quantidades da coleção não são enviados pelas consultas.

### Chaves e controle dos dados

As chaves opcionais ficam, por padrão, na sessão do navegador e são eliminadas ao encerrar o navegador ou recarregar a extensão. Em Ajustes, você pode escolher Guardar chaves neste navegador. Nesse caso, ficam em um registro local separado dos decks, no mesmo perfil e identidade da extensão, e sobrevivem a reinícios e atualizações. Esse armazenamento não é um cofre criptografado. A qualquer momento, esvazie o campo correspondente e salve para apagar a chave, ou desmarque a opção e salve para voltar ao modo de sessão. As chaves ficam fora dos backups e não são sincronizadas. Desinstalar a extensão ou mudar sua identidade/perfil pode eliminar ou tornar inacessíveis os dados anteriores.

Você pode exportar um JSON pelo menu Exportar, importar uma cópia local com confirmação para substituir os dados existentes ou remover a extensão para apagar os dados mantidos por ela. Os arquivos que você exporta ficam sob seu controle e não são enviados a um servidor da extensão. Os dados permanecem no perfil até exclusão, substituição ou desinstalação. Para respeitar o limite local do navegador sem permissões de armazenamento ilimitado, o JSON dos decks tem limite de 8 MiB; uma gravação não confirmada bloqueia edições até recuperação.

O uso e a transferência de dados pelo Miau Decks obedecem à Política de Dados de Usuários da Chrome Web Store, incluindo os requisitos de Uso Limitado (Limited Use). Os dados são utilizados somente para as funções descritas nesta política, sem venda ou publicidade.

**Contato:** [contamiauapps@gmail.com](mailto:contamiauapps@gmail.com).
