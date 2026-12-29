# Conta Miau no Obsidian e no Chromium

Registro histórico do candidato v1. O [diário ativo no código dos editores usa apenas o contrato v2](conta-miau-decks-v2-preparacao.md).

A primeira etapa inclui o cliente OAuth e o sincronizador v1 compartilhados. Em Ajustes, as duas plataformas indicam que a Conta Miau está indisponível nesta versão. A biblioteca local continua acessível. Os builds distribuíveis têm a configuração de Conta Miau vazia e não iniciam login, migração nem tráfego para um serviço de decks.

## Autenticação e armazenamento

O cliente usa o OAuth Server oficial da Conta Miau. O fluxo usa código de autorização com PKCE S256, state descartável, retorno exato e identidade verificada via UserInfo. A sessão permanece opcional. O token de acesso fica em memória. O refresh fica em SecretStorage no Obsidian, com fallback em memória, e em `chrome.storage.session` no Chromium. Fechar o navegador encerra a sessão do Chromium. Sair invalida imediatamente a sessão, substitui a credencial persistida por um marcador de logout antes de tentar removê-la e tenta encerrar a sessão do dispositivo no emissor quando há um token de acesso válido. Se a remoção falhar, o marcador impede a restauração automática. O início do refresh, o logout e a revogação invalidam as autorizações em curso. Para retomar após um refresh, reconecte o diário à nova sessão e use a mesma operação pendente. Os decks locais e a fila da conta são independentes da sessão.

Os backups da extensão mantêm os UUIDs se já existirem e continuam limitados aos campos do backup local. O envelope da sincronização é uma projeção diferente. Ele leva somente UUID, nome e linhas portáteis, sem MYP, ReefAPI, preço, URLs de arte, cache, ajustes, e-mail ou credenciais da Conta Miau. A projeção de arte exige confirmação da referência no catálogo.

## Contrato em preparação

A referência é o [candidato v1 do Miau SDK, revisão 5eb60b2](https://github.com/claralimasilva/miau-sdk/blob/5eb60b2a37106b3f2d58e2e4360891c0c8dcb3be/docs/deck-sync-v1.md). A fixture portátil é a do SDK. O arquivo `src/deck-sync.js` valida o envelope, prepara UUIDs em uma cópia da lista local, e implementa o diário de base, versão local, operação pendente, cursor e conflitos.

O armazenamento do diário precisa fornecer um lock exclusivo, compartilhado por todas as instâncias que acessam a mesma conta, geração e época de consentimento. O lock cobre a leitura e a gravação atômica, inclusive a atualização da operação pendente após a resposta do servidor. Após falha ou timeout, reenvia o mesmo `opId` e conteúdo. O cursor só avança com a página validada inteira. Um CAS divergente bloqueia novas escritas daquele deck até o pull da revisão informada. Edições disjuntas podem ser reavaliadas contra a nova base. Conflitos mantêm base, local e remoto, e a escolha guarda uma cópia recuperável. O cliente não associa decks por nome nem toma um UUID coincidente como prova de vínculo. Entrar na conta não seleciona nem importa decks.

## Dependências para ativação

- Confirmar e registrar clientes públicos separados para Obsidian e Chromium no [portal oficial](https://github.com/claralimasilva/miau-conta/blob/3bb8f72a5808fa9a07646e0073926ed7d03411e5/oauth/hosting.md). Fixar os redirects e validar a entrega do callback em cada plataforma. O adaptador de callback deve entregar apenas o retorno da tentativa em curso, inclusive no cancelamento. Validar CSP e permissões mínimas da extensão para os destinos exatos aprovados.
- Publicar e aprovar as RPCs dedicadas `deck_sync_v1_commit` e `deck_sync_v1_pull`, com sujeito autenticado, escopo separado, consentimento e geração verificados, CAS, tombstones, recibos idempotentes e paginação. Especificar os endpoints, o bootstrap de consentimento/geração, o mapeamento dos erros e a revogação. O adaptador precisa traduzir `revision_conflict` para um erro com a revisão decimal atual, inclusive em exclusões. Separar o serviço do backup geral e comprovar o comportamento na restauração do servidor.
- Ligar o diário ao armazenamento durável das plataformas e à seleção explícita de decks no editor. Persistir os IDs com a migração atômica e manter a cópia local de migração. Antes de reativar uma fila após logout ou mudança do cofre, reconciliar o retrato atual do editor com a base. O primeiro pull mantém versões recebidas no diário. Aplicar ao editor exige confirmação e verificação de que todas as linhas são representáveis sem perdas, inclusive IDs, impressões e fichas ambíguas. A exclusão no servidor exige confirmação separada.
- Validar o contrato e o isolamento com contas descartáveis, incluindo autorização em cada RPC, revogação, troca de conta, conflito, offline e retomada. O teste atual usa um servidor HTTP sintético em processo, com as duas contas fictícias e sem acesso à rede.

`node --test tests/account-sync.cjs` roda a suíte de contrato e sessão. A validação do Obsidian no GitHub Actions também a executa dentro de `npm test`.
