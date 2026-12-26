# Política de privacidade do Miau Decks para Chrome e Brave

Versão 1 · minuta para revisão de publicação. Desenvolvido por Clara Cavalcante.

### Dados e armazenamento local

O Miau Decks organiza decks de Magic. Nomes de decks, listas de cartas, comandantes, coleção, quantidades, funções, comentários, preferências e cotações ficam no perfil local do navegador. Não há conta Miau, sincronização remota, anúncios ou telemetria próprios nesta versão. O armazenamento local não é um cofre criptografado; não escreva informações pessoais sensíveis em nomes ou comentários.

### Consultas a serviços externos

Para obter dados de cartas, artes, buscas e sugestões, a extensão envia nomes, identificadores ou termos de busca ao [Scryfall](https://scryfall.com/). Para importar um deck público, envia seu identificador ao [Moxfield API2](https://moxfield.com/). A consulta de preço envia o nome da carta ao [MYP Cards](https://mypcards.com/) ou ao [ReefAPI](https://reefapi.com/), que fornece a consulta à LigaMagic. Se configurada, somente a chave do serviço correspondente acompanha a consulta de preço por HTTPS. LigaMagic via ReefAPI consome créditos do usuário conforme as condições do serviço. A consulta de câmbio acessa o [Banco Central](https://www.bcb.gov.br/).

Os provedores podem receber o endereço IP e dados técnicos de conexão e aplicam suas próprias políticas. As requisições de API da extensão não enviam cookies, não seguem redirecionamentos e não incluem cabeçalho de referência. Links externos escolhidos pelo usuário abrem o respectivo site. Comentários e quantidades da coleção não são enviados pelas consultas.

### Chaves e controle dos dados

As chaves opcionais ficam na memória da sessão do navegador, sem persistência no armazenamento de decks. São eliminadas ao encerrar o navegador ou recarregar a extensão; também podem ser removidas em Ajustes, esvaziando e salvando o campo correspondente. Elas não fazem parte do backup.

Você pode exportar um JSON em Ajustes, importar uma cópia local com confirmação para substituir os dados existentes ou remover a extensão para apagar os dados mantidos por ela. Os arquivos que você exporta ficam sob seu controle e não são enviados a um servidor da extensão. Os dados permanecem no perfil até exclusão, substituição ou desinstalação. Para respeitar o limite local do navegador sem permissões de armazenamento ilimitado, o JSON dos decks tem limite de 8 MiB; uma gravação não confirmada bloqueia edições até recuperação.

O uso dos dados é limitado à finalidade descrita acima. O Miau Decks não vende dados nem os usa para publicidade. O projeto se compromete com a Chrome Web Store User Data Policy, incluindo as regras de Limited Use; a conformidade deverá ser verificada no pacote de publicação.

**Contato:** [contamiauapps@gmail.com](mailto:contamiauapps@gmail.com). A URL pública desta política ainda precisa estar verificada antes da submissão à loja.
