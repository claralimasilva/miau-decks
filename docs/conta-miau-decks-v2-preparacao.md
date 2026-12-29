# Conta Miau no Miau Decks v2

O PR #5 incorpora o candidato v2 do SDK e o código 0.3.27 do #12. Obsidian e Chromium usam o mesmo editor e o mesmo diário v2. A suíte v1 permanece como referência de contrato. Nenhuma operação de rede do editor usa o RPC v1.

## Fluxo no editor

- O login é opcional. Cada deck exige consentimento explícito para sincronizar. O primeiro pull lista decks remotos e exige seleção para adicioná-los à biblioteca.
- Um único snapshot local grava o deck, UUIDs de deck e linha e mudanças pendentes. O Obsidian escreve um arquivo temporário no diretório do plugin e faz a troca por rename. A extensão grava uma chave no armazenamento local sob o lock do editor e confere o resultado. A fila é isolada por conta, geração e época de consentimento.
- Edições offline ficam no dispositivo. A fila local é capturada desde a abertura do editor, sem abrir Ajustes ou acessar a rede. **Sincronizar agora** retoma após reconectar, inclusive depois de fechar e reabrir o editor, se o dono da sessão local permanecer comprovado. Se a credencial de sessão desaparecer (por exemplo, ao fechar a sessão inteira do navegador), ou se mudar a conta, as novas edições ficam privadas sem reutilizar a identidade do vínculo anterior; os pedidos já preparados permanecem congelados no diário da conta de origem. Uma solicitação preparada fica congelada até um recibo validado ou um CAS recusado. Um recibo perdido é recuperado com o mesmo ID de operação. A página de pull e seu cursor são gravados juntos após validar revisões, tombstones e proprietários de IDs entre páginas.
- Ao receber uma revisão diferente, o editor deixa a decisão explícita. Escolher a nuvem conserva uma cópia privada quando existem edições locais pendentes. Excluir um deck com sincronização ativa pede confirmação informando o efeito na próxima sincronização. Um deck recriado ou uma carta removida e depois reinserida recebe uma identidade nova.
- Pausar um deck bloqueia novos envios daquele editor. Pedidos já entregues ao servidor podem ter sido aplicados. Sair ou receber revogação invalida o acesso e conserva os decks e o diário local. A importação aditiva mantém os vínculos dos decks existentes. A substituição por backup separa os vínculos anteriores da biblioteca restaurada.
- Artes e referências de impressão são confirmadas por identificadores exatos no catálogo. O payload inclui propriedade, notas, funções, Em avaliação e comandantes. Chaves, credenciais, cotações e URLs de arte ficam fora das chamadas de sincronização. Os backups convencionais também ficam separados do diário e sem IDs de sincronização. O JSON mantém o formato 0.3.27 quando representável. Quando houver referências adicionais de impressão, exporta o formato explícito `miau-decks-backup-printings-v2`, com aviso de que a restauração exige uma versão compatível; nunca descarta essas referências para gerar um backup antigo.

## Validação e ativação

Execute `npm run test:sync` após `npm run build`. A suíte executa o código gerado dos dois editores com adaptadores locais e OAuth/RPC sintéticos. Ela usa a fixture do Miau SDK na revisão `36f383a322e05eb00cbe9d164044650dc893f333` e exercita reinício, perda de resposta, troca de conta, consentimento, revogação e conflito.

Login e sincronização reais permanecem desligados. A ativação depende de confirmar que o Supabase rejeita PKCE plain no endpoint de autorização, aprovar os callbacks dos clientes e validar as quatro RPCs v2 com uma implantação descartável. Os manifests continuam na versão 0.3.27 do #12.
