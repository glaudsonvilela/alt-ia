<p align="center">
  <img src="assets/mascote-alt-ia.svg" width="120" height="120" alt="Mascote roxo de dois olhos da Alt-IA">
</p>

<h1 align="center">Alt-IA</h1>

<p align="center">Chat privado da Altside para explorar cenários de blockchain e DeFi.</p>

<p align="center"><a href="https://ai.bigbanana.io/">Abrir a Alt-IA</a></p>

## Estrutura

- `site/`: interface, animações, fontes, imagens e configuração do Nginx.
- `backend/`: API Python que atende o chat, encaminha perguntas gerais ao NVIDIA Nemotron 120B e consulta o motor Rust do Altside para prévias de simulação.
- `backend/ALT_IA.md`: instruções de tom, clareza e limites das respostas da Alt-IA, carregadas pelo servidor como mensagem de sistema.
- `backend/news_agent.py`: bot de notícias com etapas de planejamento, coleta, revisão e apresentação inspiradas no fluxo do Sherlock. Publica apenas notícias do Altside Research Lab.
- `backend/research_agent.py`: pesquisa pública do Modo Nerd via SearXNG, com revisão de URLs, deduplicação e fontes numeradas. O modelo usa `reasoning_effort: high` nesse modo.
- `backend/wallet_lookup.py` e `backend/wallet_agent.py`: rastreio pontual e somente leitura de endereços públicos, com saldo e movimentações do Altside, saldos de tokens diretos por RPC e preços atuais/históricos do DefiLlama.

## Desenvolvimento

```bash
cd site
npm ci
npm run build
```

O site usa o `app.js` compilado. Para executar o backend, instale `backend/requirements.txt` e configure `ALT_IA_KEY_FILE` com o caminho de um arquivo local contendo a chave NVIDIA. A chave não deve entrar no repositório. O backend também aceita `ALT_IA_HOST`, `ALT_IA_PORT` e `ALTSIDE_API_BASE_URL` (padrão: `https://app.bigbanana.io`).

Em produção, o túnel Cloudflare encaminha `ai.bigbanana.io` para a página Nginx na porta local `8810`. Ao recriar o contêiner `alt-ia-page`, configure a política Docker `restart=unless-stopped`, assim como nos contêineres da API e do túnel. Sem essa política, a página permanece parada após um reinício do servidor e o domínio responde 502.

## Acesso privado

A Alt-IA usa login Google seguido por um código enviado ao mesmo e-mail. O servidor confere o token Google e o e-mail verificado. Contas `@altside.com` também exigem a declaração de domínio Google Workspace (`hd=altside.com`). Domínios adicionais podem ser liberados por `ALT_IA_ADDITIONAL_ALLOWED_EMAIL_DOMAINS`; o código enviado ao e-mail confirma o acesso atual à caixa. O código tem seis dígitos, expira em dez minutos e aceita até cinco tentativas. A sessão dura 12 horas e pode ser encerrada pelo botão **Sair da Alt-IA**. A tela inicial e seus recursos visuais são públicos; o login aparece ao enviar uma mensagem ou clicar em um atalho. Todas as APIs de dados e ações continuam exigindo sessão no backend. A ação iniciada é retomada depois da entrada.

Não é necessário cadastrar cartão no Cloudflare Zero Trust, e o servidor da Alt-IA pode continuar local. O cliente OAuth web já criado deve ter `https://ai.bigbanana.io` como **origem JavaScript autorizada**. Para enviar o código sem senha de aplicativo nem acesso ao administrador do Google Workspace, use a API do Gmail com a conta `glaudson@altside.com`. Essa autorização pede apenas `gmail.send` (envio; sem leitura da caixa).

1. No [Google Cloud Console](https://console.cloud.google.com/apis/library/gmail.googleapis.com), selecione o projeto do cliente OAuth de envio e ative a **Gmail API**. No [Google Auth Platform](https://console.cloud.google.com/auth/scopes), adicione o escopo `https://www.googleapis.com/auth/gmail.send`. O cliente usado para login precisa aceitar contas **Externas** para que outro domínio consiga entrar. Se o projeto atual for **Interno**, crie um cliente web em um projeto **Externo** separado para o login; mantenha o cliente interno e seu token renovável para o envio. Use `ALT_IA_GOOGLE_CLIENT_ID` para o cliente de login e `ALT_IA_GMAIL_CLIENT_ID` para o cliente de envio. Não mude o projeto do remetente para Externo em modo de teste: o token renovável de `gmail.send` poderá expirar em sete dias.
2. No [cliente OAuth web](https://console.cloud.google.com/auth/clients), adicione `http://127.0.0.1:8765/callback` como **URI de redirecionamento autorizado**. Baixe o JSON do cliente e guarde-o fora do repositório, no computador onde vai executar o comando abaixo. O navegador que fizer a autorização deve estar nessa mesma máquina.
3. Instale `backend/requirements.txt`. Execute a autorização uma vez, entre com `glaudson@altside.com` e aceite a permissão de **enviar e-mails**. Não cole o JSON nem o token no chat.

Se o Google Workspace bloquear a autorização de `gmail.send` por política da empresa, essa permissão depende do administrador; a aplicação não tenta contornar esse bloqueio. Nesse caso, escolha um serviço de e-mail transacional autorizado para o domínio como alternativa ao Gmail.

```bash
python3 backend/authorize_gmail.py \
  --client-secret /run/secrets/alt-ia-google-client.json \
  --output /run/secrets/alt-ia-gmail-refresh-token
```

O comando imprime um link para abrir no navegador e salva o token renovável em arquivo local com permissão `0600`. Proteja também o JSON do cliente com `chmod 600`. O diretório `/run/secrets` é um exemplo: use um caminho persistente e privado acessível ao processo do backend, inclusive após reiniciar. Se a autorização for feita em outro computador, mova os dois arquivos para o servidor por um canal seguro.

```text
ALT_IA_AUTH_REQUIRED=1
ALT_IA_GOOGLE_CLIENT_ID=802613256116-h6vv32v9egbdk29gqf558j03mqcmiup9.apps.googleusercontent.com
# Configure ALT_IA_GMAIL_CLIENT_ID com o cliente atual se o login usar outro cliente.
ALT_IA_ALLOWED_EMAIL_DOMAIN=altside.com
ALT_IA_ADDITIONAL_ALLOWED_EMAIL_DOMAINS=criptomaniacos.io
ALT_IA_MAIL_PROVIDER=gmail_api
ALT_IA_GMAIL_CLIENT_SECRET_FILE=/run/secrets/alt-ia-google-client.json
ALT_IA_GMAIL_REFRESH_TOKEN_FILE=/run/secrets/alt-ia-gmail-refresh-token
ALT_IA_SMTP_FROM=Alt-IA <glaudson@altside.com>
```

SMTP permanece disponível como alternativa com `ALT_IA_MAIL_PROVIDER=smtp`, `ALT_IA_SMTP_HOST`, `ALT_IA_SMTP_PORT`, `ALT_IA_SMTP_MODE`, `ALT_IA_SMTP_USER` e `ALT_IA_SMTP_PASSWORD_FILE`. O backend falha ao iniciar se o remetente escolhido não estiver configurado; `ALT_IA_AUTH_REQUIRED=0` é exclusivo para desenvolvimento local. O endpoint `/healthz` permanece disponível localmente. Sessões e códigos ficam apenas na memória do processo: uma reinicialização exige novo login. O histórico de conversas permanece no navegador, separado por conta; dados antigos do armazenamento local não são importados.

Implante backend e site juntos depois de configurar as variáveis e o remetente. Confira com uma conta corporativa real, uma conta de outro domínio, código incorreto/expirado, saída e API anônima. Não publique somente o frontend: o backend atualizado deve estar ativo para bloquear chamadas diretas à API.

O simulador de lending oferece mercados Aave V3, vaults simples da Fluid, três mercados isolados Morpho Blue e pools Kamino Lend na Solana. As taxas, preços e parâmetros são consultados nas APIs públicas oficiais ao abrir o mercado e os resultados são calculados no servidor. Em todos os protocolos, a pessoa monta a posição manualmente e pode gerar um endereço fictício para a simulação. Grupos de elevação da Kamino, vaults inteligentes da Fluid, incentivos, limites de liquidez e custos de transação não entram no cálculo.

As conversas são salvas no navegador. Pedidos de swap USDC/WETH na Ethereum e entrada nas 13 pools do catálogo usam dados públicos de leitura do Altside. As seis pools canônicas e Robinhood usam suas rotas próprias; WETH/USDC na Ethereum usa a rota legada; as três pools Orca usam o orçamento indicativo do motor Solana. As duas pools HyperEVM mostram alocação geométrica indicativa calculada pela Alt-IA a partir de preço e tick canônicos do Altside, sem cotação de execução. A origem e os limites de cada prévia são identificados no resultado. Se faltarem valor ou par, o chat pede os dados necessários; as demais perguntas seguem para o modelo. Nenhuma rota de carteira ou execução de transação é chamada.

Para entradas em pools, a interface oferece uma janela de configuração com pool, capital, faixa em ticks e slippage. O gráfico de preço mostra velas históricas reais da própria pool obtidas pelas rotas do Altside, com intervalos de 15 minutos a 1 dia e linhas arrastáveis de piso e teto. SOL/USDC usa a rota Orca dedicada. O preço atual e o bloco ou slot vêm separadamente do snapshot canônico; o histórico via GeckoTerminal é informativo e pode estar defasado. Os limites explícitos, alinhados ao espaçamento da pool, são enviados ao motor quando aceitos pela rota. Se o histórico ou o snapshot estiver indisponível, o campo numérico continua disponível; prévias analíticas e Orca exigem snapshot atual. As opções vêm do catálogo atual do Altside; a seleção é enviada como parâmetros estruturados e validada novamente no backend. A mesma janela abre quando um pedido em texto deixa parâmetros de pool pendentes.

Após a prévia canônica de entrada, o backend mostra uma tabela ilustrativa de sensibilidade para quedas e altas de 10% e 20% no preço do token base. O valor da posição usa a matemática contínua de liquidez concentrada, ancorada na alocação e nos limites retornados pelo motor Altside. São hipóteses instantâneas, sem taxas futuras de LP, gás, slippage efetivo ou impostos; não são previsão nem cotação de saída. O chat sempre encerra a resposta com uma pergunta relacionada ao assunto.

O botão **News** envia diretamente ao chat um pedido de resumo das notícias publicadas no dia, no horário de Brasília. O bot seleciona destaques de cripto e macro, sintetiza títulos e resumos com o Nemotron e mostra as fontes originais em cartões clicáveis. Pedidos por uma moeda usam a busca pública do Research Lab e aceitam somente resultados classificados como `noticia`; documentos de casas de research e Basecamp são descartados. A chave do gateway do Sherlock não é usada nem publicada. Se a síntese do modelo falhar, as manchetes verificadas continuam disponíveis.

O botão **+** do compositor ativa ou desativa o **Modo Nerd** por conversa. A tela passa a oferecer **Estratégias** e **Research**, com mascote, fontes e ícone azul no histórico. Nesse modo, o agente consulta a web por um SearXNG privado, filtra fontes públicas e entrega os resultados numerados ao Nemotron para uma resposta mais aprofundada. A instância de produção `alt-ia-search` escuta apenas na interface Docker do servidor; o backend a acessa por `ALT_IA_SEARCH_URL` (padrão `http://172.17.0.1:8888/search`). A busca não usa a chave NVIDIA para consultar a web. Os links externos continuam visíveis para conferência do usuário.

O botão **Rastrear wallet** abre uma janela para Bitcoin, Ethereum ou Solana. A Alt-IA consulta o endereço público no Altside; para Ethereum tenta incluir USDC, USDT, WETH, WBTC e DAI diretos via RPC, e para Solana tenta incluir USDC direto. Saldos com preço recente e confiável do DefiLlama compõem o gráfico de alocação. Os cartões de 24 horas, 7 e 30 dias calculam a variação de preço **com as quantidades atuais fixas**; não são lucro/prejuízo real, pois fluxos e operações passadas não são reconstituídos. Outros tokens, NFTs e posições DeFi podem ficar fora. A síntese da Alt-IA recebe apenas esses dados filtrados, enquanto o cartão numérico é calculado no servidor. Não há conexão, assinatura, transação ou monitoramento contínuo da carteira.

No **Modo Agente**, a janela do navegador fica ao lado do chat. A captura enviada ao site usa 1280 × 720 pixels. A consulta periódica de estado não varre o conteúdo da página, e uma nova captura é pedida somente após navegação ou ação; durante a reprodução de vídeo, a captura fica suspensa. O vídeo incorporado do YouTube escolhe sua própria qualidade. O player pede volume máximo e som ativo, mas a política de reprodução automática do navegador pode exigir um toque no vídeo. Para abrir a mini janela ao trocar para outra aba do Chrome ou Edge, instale a [extensão própria](extension/README.md). Ela observa apenas a aba da Alt-IA, abre a janela quando a aba deixa de estar ativa, mostra o vídeo atual quando houver um e fecha ao voltar. O navegador temporário permanece em um contêiner sem capacidades extras, com sistema de arquivos somente de leitura, perfil seccomp e proxy que bloqueia endereços privados. Nesta VM, o Chromium novo só inicia com o sandbox interno desativado; a segurança da sessão depende dessas barreiras do contêiner.

```bash
python3 -m unittest discover -s backend -p 'test_*.py' -v
```
# Basecamp: conhecimento interno

O importador em `backend/basecamp_import.py` usa a autorização por dispositivo da API oficial do Basecamp, com escopo de leitura e renovação para sincronizações futuras. Ele não copia cookies do navegador. A autorização e a base SQLite com índice de busca são arquivos criptografados com AES-GCM; a chave de 32 bytes deve ficar em um caminho privado e separado da base. O servidor só consulta essa base para contas do domínio definido em `ALT_IA_KNOWLEDGE_ALLOWED_DOMAINS` (padrão: `altside.com`).

No servidor, instale `backend/requirements.txt`, defina `ALT_IA_KNOWLEDGE_KEY_FILE` e execute:

```sh
python backend/basecamp_import.py --state-dir /var/lib/alt-ia/knowledge init
python backend/basecamp_import.py --state-dir /var/lib/alt-ia/knowledge authorize
python backend/basecamp_import.py --state-dir /var/lib/alt-ia/knowledge accounts
python backend/basecamp_import.py --state-dir /var/lib/alt-ia/knowledge list --account ID_DA_CONTA
python backend/basecamp_import.py --state-dir /var/lib/alt-ia/knowledge select --account ID_DA_CONTA ID_DO_PROJETO [OUTROS_IDS...]
python backend/basecamp_import.py --state-dir /var/lib/alt-ia/knowledge sync --account ID_DA_CONTA
```

`authorize` mostra um endereço e código para aprovar na própria conta. `select` limita os projetos autorizados. `sync` percorre pastas e a listagem paginada de registros ativos/arquivados: documentos, uploads, mensagens, comentários, cartões, tarefas, respostas de check-ins e agenda. Registros arquivados mantêm essa indicação. Notícias e perguntas/respostas preservam data, autor e discussão de origem; não são promovidas automaticamente a políticas atuais.

O importador inclui `content_attachments` e `description_attachments`, mantendo os arquivos vinculados aos pais. A paginação truncada interrompe a publicação, evitando remoções baseadas numa listagem parcial. Anexos suportados entram numa fila criptografada para leitura visual/transcrição; a sincronização extrai diretamente arquivos de até 32 MiB e encaminha os maiores ao worker, que aceita até 256 MiB. Formatos desconhecidos e arquivos acima desse limite ficam explicitamente identificados como não extraídos.

O chat interpreta até 40 mensagens, a última pesquisa assinada e o documento aberto. Uma chamada de planejamento consulta o catálogo dos documentos, candidatos de discussões e buscas locais complementares. Comentários recuperam também a pergunta/documento de origem. Até 14 fontes e 36 mil caracteres de evidência são usados para formular a explicação. Documentos longos informam cobertura parcial; não é necessário enviar toda a base em cada pergunta. Respostas são transmitidas progressivamente por SSE, sem expor raciocínio interno; somente a resposta final validada entra no histórico.

Catálogo e evidências são dados não confiáveis, separados das instruções. IDs retornados pelo modelo são validados; ele não recebe ferramenta para executar código, modificar dados ou buscar URLs arbitrárias. Se o planejamento falhar, a busca textual usa o contexto recente e informa sua limitação ao modelo. Uma recuperação vazia nunca comprova que uma política ou estratégia não existe. O histórico anterior do assistente também não é fonte documental. As chamadas de planejamento e síntese entram no consumo de tokens da conta; a seleção de documentos não significa que todo o arquivo foi lido nem que houve pesquisa na web.

Para ativar a consulta no servidor, defina `ALT_IA_KNOWLEDGE_DB=/var/lib/alt-ia/knowledge/knowledge.enc` e `ALT_IA_KNOWLEDGE_KEY_FILE=/run/secrets/alt-ia-knowledge-key`. Mantenha o diretório de dados e o arquivo da chave acessíveis apenas ao serviço. A API não deve expor esses arquivos pela página web. Se a autorização for revogada no Basecamp, a sincronização para; para descartar também a cópia local, remova a seleção e a base criptografada.


## PDFs dentro da conversa

`knowledge_delivery.py` exige uma resposta estruturada com explicação, pergunta de continuidade e IDs de até três PDFs/vídeos pertinentes. O servidor valida esses IDs contra os arquivos associados às evidências. A resposta interna não mostra links do Basecamp. O histórico da conta preserva os cartões dos documentos para outros navegadores.

PDFs acima de 32 MiB são transmitidos diretamente pela API Basecamp, com Range e a mesma autenticação, sem guardar uma cópia original. O worker os processa em memória, cedendo a fila a cada cinco páginas. O importador mantém os PDFs menores originais criptografados com AES-GCM em `documents/<sha256>.enc`, ao lado da base criptografada. Metadados e vínculo com a fonte ficam dentro do SQLite criptografado. A sincronização também preenche os originais ausentes sem repetir a extração de texto. Os bytes são descriptografados em memória e servidos por `/api/knowledge/documents/<id>` somente após validar a sessão e o domínio de acesso à base. O endpoint usa `no-store`, não aceita URLs e deixa de servir arquivos removidos da seleção. Cópias criptografadas antigas podem permanecer no diretório de dados; ao descartar a base, descarte também esse diretório.

O frontend carrega PDF.js somente quando uma miniatura entra na tela ou a pessoa abre o leitor. A primeira página fornece a capa real; o leitor exibe páginas, zoom e texto acessível, sem executar scripts ou links do PDF. Até 24 capas ficam em memória durante a sessão, sem IndexedDB ou armazenamento persistente. O leitor usa HTTP Range e busca páginas sob demanda; capa e leitor compartilham até três documentos abertos em memória por dois minutos de inatividade. Duas capas podem ser preparadas em paralelo. PDFs locais têm cache de descriptografia limitado a 64 MiB, com validade de dois minutos e nova validação de acesso a cada requisição. Cada arquivo aparece uma única vez por conversa. Os recursos do PDF.js são locais e gerados por `npm run build`; publique `pdf-reader.js`, `pdf.worker.js` e `pdf-assets/` junto da página. O diálogo compartilha as animações e formas geométricas das janelas dos atalhos, respeitando redução de movimento.


## Memória multimodal e processamento em segundo plano

`knowledge_worker.py` consome `content_jobs`, preservando o conteúdo e o progresso no mesmo SQLite criptografado. Cada gravação recarrega o snapshot sob `sync.lock`; um resultado de versão antiga ou fonte revogada não pode recolocar dados removidos. `worker.lock` impede consumidores duplicados. Cache visual é identificado por hash do conteúdo e versão do extrator. O worker mantém até seis tarefas simultâneas, configuradas em `backend/knowledge_worker_config.json` (limite de seis). A fala ainda não transcrita recebe prioridade em três de cada quatro escolhas; a quarta mantém o avanço das imagens e documentos. Vídeos longos cedem a fila após cinco minutos de áudio, com checkpoints criptografados a cada minuto. O áudio é decodificado em blocos de até cinco minutos na RAM e enviado à transcrição em trechos de um minuto; MOV fragmentado mantém leituras de um minuto para respeitar seu limite de memória. Duração e tipos de trilha já verificados são reutilizados nos checkpoints da mesma revisão. A análise visual processa até cinco minutos por turno, preservando checkpoints a cada quadro e a mesma amostragem de até quatro quadros por minuto. O extrator visual solicita diretamente o JSON de extração ao modelo, sem geração de raciocínio oculto, mantendo imagem completa e recortes ampliados. Respostas vazias não são armazenadas como sucesso. O áudio integral é processado antes da etapa visual de cada vídeo.

- **Imagens, tabelas e rankings:** Nemotron visual lê a imagem completa e ampliações, preservando seções/relações e sinalizando nomes ilegíveis. A saída estruturada é convertida em texto pesquisável.
- **PDFs:** texto de todas as páginas; páginas com imagens ou pouco texto também são renderizadas pelo Poppler e lidas visualmente. Arquivos temporários ficam exclusivamente em `/dev/shm`, são privados e removidos ao terminar.
- **DOCX/PPTX/XLSX:** texto, tabelas, notas e imagens incorporadas, com localização da imagem no documento. Fórmulas de planilha usam o valor salvo, sem executar macros ou fórmulas.
- **Vídeos:** [Whisper Large V3 via NVIDIA Riva](https://build.nvidia.com/openai/whisper-large-v3/api) transcreve áudio em blocos de RAM. Em caso de indisponibilidade, [faster-whisper](https://github.com/SYSTRAN/faster-whisper) processa localmente, com uma pausa de cinco minutos antes de tentar o serviço externo novamente; [PySceneDetect](https://www.scenedetect.com/api/) detecta mudanças numa amostragem de 2fps e seleciona até quatro quadros representativos por minuto. Nemotron interpreta esses quadros. O texto guarda a linha do tempo e indica a cobertura visual parcial. Nomes e números transcritos podem precisar de conferência. O modo local pode ser escolhido com `ALT_IA_ASR_PROVIDER=local`; o script de produção usa `nvidia`, autorizado para o conteúdo da empresa. O áudio enviado à NVIDIA fica em memória, sem arquivo de mídia local.

Nenhum vídeo ou arquivo de áudio é salvo em disco. O worker usa um proxy efêmero em loopback para permitir leitura por intervalos ao FFmpeg, sem colocar credenciais Basecamp nos argumentos. Modelos de transcrição são cacheados separadamente; são pesos públicos, não mídia da empresa. O player também transmite por `/api/knowledge/videos/<id>` com Range, sessão e ACL. URLs assinadas e tokens nunca chegam ao navegador.

### Operação

Construa `backend/Dockerfile.knowledge` como `alt-ia-knowledge:20261128-riva` e execute `sh backend/run_knowledge_worker.sh` no host, com os caminhos de produção. O worker fica sem portas públicas, filesystem de sistema somente leitura, limite de 2 CPUs e 4 GiB. A API web continua na imagem leve existente. A sincronização diária enfileira novos arquivos/versões, sem fazer OCR durante as perguntas.

`basecamp_import.py ... status` mostra contagens por tipo e estado (`pending`, `processing`, `retry`, `failed`, `complete`). Logs do worker contêm somente IDs, contagens e classes de erro. Após três falhas o item fica `failed`, nunca é anunciado como lido. Para reprocessar, uma operação administrativa pode reabrir o item da fila após resolver a causa. `--once --source ID` permite validar uma fonte específica sem alterar a seleção de projetos.

Limites explícitos: não há garantia de leitura perfeita; quadros transitórios entre amostras podem escapar, links para plataformas externas não concedem acesso ao conteúdo, formatos não suportados permanecem sinalizados, e uma extração concluída não transforma material de referência em política oficial. A memória documental é separada do histórico privado de cada usuário. A transcrição e o OCR ainda pendentes aparecem na cobertura entregue ao modelo.

## Respostas durante a troca de conversa

Cada requisição pertence ao ID da conversa e preserva o texto parcial e seu indicador ao navegar entre chats. O mascote do histórico anima enquanto a resposta está pendente; o botão de envio bloqueia apenas a conversa correspondente. Conclusões em segundo plano são persistidas na conversa original, e erros permanecem visíveis ao retornar. Excluir uma conversa cancela sua requisição. Fechar ou recarregar a página ainda encerra requisições em andamento; essa continuidade é entre conversas na página aberta.

### Prioridade interna e memória leve dos vídeos

No chat principal, a pesquisa no catálogo e a leitura de evidências vêm antes da navegação. Pedidos explícitos de pesquisa pública autorizam buscar e responder no chat, com uma consulta resolvida pelo contexto. Se faltar material pertinente sem pedido externo, a resposta oferece pesquisar; a confirmação assinada e vinculada à conta autoriza a busca, sem abrir janela. `agent_request` fica reservado para pedidos de abrir ou interagir com páginas e vídeos. Um vídeo interno sem transcrição pode ser reproduzido, mas não pode ser resumido como se tivesse sido assistido. Os modos de pesquisa explicitamente escolhidos continuam disponíveis.

A fala transcrita é indexada antes da interpretação visual terminar. Cada intervalo guarda o áudio reconhecido, os quadros já interpretados e os horários, permitindo retomar sem repetir o intervalo concluído. O worker também grava `video-text/<hash-da-fonte>.txt.enc`: texto UTF-8 criptografado com AES-GCM, contendo título, transcrição e descrições visuais. Não há endpoint público para esses arquivos; o chat consulta os trechos indexados na base. Ao remover uma fonte, seu arquivo textual é removido. Nenhum vídeo original é persistido.

Fontes consultadas no chat e seus anexos pendentes recebem prioridade por seis horas; uma de cada quatro escolhas mantém o avanço da fila geral. A prioridade não executa extração no caminho da resposta. O conteúdo parcial permanece explicitamente identificado até a conclusão; quadros amostrados não garantem cobertura de cada detalhe visual.

### Conferência das transcrições e confirmação do agente

`python backend/knowledge_status.py` audita os vídeos da seleção atual: áudio completo/parcial/pendente, estados da fila, duração conhecida e quantidade de arquivos textuais criptografados. `--details` inclui a situação por título. `all_audio_complete` só é verdadeiro quando cada vídeo tem fala integral processada e seu arquivo textual existe. Um job `pending` pode já conter áudio completo enquanto aguarda a leitura visual; `transcript_status` e `video_complete` distinguem essas etapas. O início do worker recupera exportações ausentes de textos já indexados.

A resposta enviada ao modelo informa os segundos disponíveis e separa áudio integral de cenas amostradas. Uma alegação anterior de que não existe transcrição não pode se sobrepor à evidência atual. A cobertura integral do índice não implica leitura integral do vídeo.

A oferta de busca externa aparece com **Sim, pesquisar** e **Não agora**, mantendo a assinatura da conta e o assunto resolvido. Também reconhece `s`, `sim` e recusas breves digitadas, somente como resposta imediata à oferta. Os botões deixam de aparecer após a escolha. Pedidos diretos para abrir um protocolo preservam o contexto DeFi e continuam distintos de pedidos por vídeos internos.

O mini game usa cinco formas de obstáculos, sem repetição imediata, e moedas em grupos independentes de zero a cinco com alturas e trajetórias variadas. Anéis de coleta, brilho, rastro de salto, impacto e fumaça usam quantidades limitadas de partículas no mesmo canvas transparente, com até 60 pinturas por segundo.

### Recuperação do navegador e latência

O navegador é lançado e gerenciado pelo Playwright, com Xvfb no processo de entrada do contêiner. A criação de uma página tem limite de quatro segundos; uma falha reinicia o navegador uma vez, limpa as sessões inválidas e tenta novamente. Criações simultâneas são serializadas e o limite de quatro sessões continua valendo. O frontend valida a sessão antes de cada tarefa e recria sessões expiradas. Consultas de status usam o título já observado, sem uma avaliação de página a cada consulta.

A imagem `alt-ia-browser:15` usa `--init --pids-limit 512`, preservando os limites de 2 GiB, `/dev/shm` de 512 MiB, filesystem somente leitura, seccomp, `cap-drop ALL` e rede interna. O limite anterior de 256 tarefas havia registrado 288 recusas de criação; páginas novas ficavam presas até o timeout da API. O proxy continua validando IP público em cada conexão. Reiniciar o navegador fecha suas sessões temporárias; o login da Alt-IA e o histórico não dependem delas.

Pedidos simples de abrir um site encerram a tarefa quando a navegação confirma sucesso, sem pedir ao modelo mais uma confirmação textual. Pedidos compostos, pesquisa e análise continuam pelo ciclo de ferramentas. Erros de carregamento não são tratados como abertura bem-sucedida.

O chat mantém o Nemotron Super VL e o contexto documental, com `chat_template_kwargs.enable_thinking=false` na geração da resposta, incluindo o modo de pesquisa. O parâmetro genérico `reasoning_effort` não evitava que a fase anterior à resposta consumisse o orçamento inteiro. O controle por template é descrito na [documentação da NVIDIA](https://github.com/NVIDIA-AI-Blueprints/nemotron-voice-agent/blob/main/docs/how-to/configure-llm.md). O campo `timings_ms.first_token` registra o tempo até o primeiro trecho público; `research` e `generation` separam busca e geração. A transmissão incremental nunca publica raciocínio interno ou IDs privados de documentos.

### Pesquisa, News e capas

O atalho News envia `news_request: daily`, separado do roteamento conversacional. O resumo diário só admite cripto e macroeconomia; não completa espaços com notícias gerais. A pesquisa pública do chat usa o contexto para resolver referências e entrega fontes clicáveis; no computador, clicar em uma fonte solicita sua abertura no agente.

As capas limitam download e renderização a 25 segundos, liberando a fila mesmo se PDF.js não resolver uma promessa. Uma falha tem uma tentativa adicional e estado explícito; o cache preserva capas já renderizadas. Teste de regressão: `node --test site/test-abortable-task.mjs`. O tom de resposta mantém português acessível, termos explicados e emojis moderados em todos os modos.

### MOV fragmentado

`knowledge_fragmented.py` usa o índice TFRA de MOVs fragmentados para buscar diretamente o intervalo de áudio ou imagem. Reajusta os offsets absolutos TFHD ao montar a entrada temporária em RAM e mantém os timestamps originais para recorte. A duração é conferida nos pacotes do último fragmento. Cada leitura é limitada a 32 MiB; não há gravação de mídia em disco. MOVs sem esse índice continuam com o leitor convencional. `test_knowledge_fragmented.py` compara amostras do áudio recortado com a decodificação integral de uma mídia sintética em memória e verifica a leitura visual e rejeição de índices inválidos.

### Busca híbrida com Qdrant

`backend/compose.retrieval.yml` adiciona `alt-ia-qdrant` e `alt-ia-retrieval` à rede interna, sem publicar portas. Defina `ALT_IA_HOST_HOME` para o diretório do usuário do servidor antes de executar o Compose. O serviço usa FastEmbed com `minishlab/potion-multilingual-128M`, multilíngue e local, para indexar os trechos da base autorizada. O Qdrant recebe vetores e referências; o texto continua na base criptografada. O armazenamento do Qdrant é temporário em RAM; checkpoints de embeddings em `vector-cache/embeddings.sqlite.enc` são criptografados com a chave da base. O volume de modelos contém somente pesos públicos.

A cada minuto, o indexador verifica mudanças e atualiza somente trechos alterados, removendo referências excluídas. `/health` na porta interna 8820 informa conclusão e contagens sem conteúdo. Durante a indexação, falha ou demora maior que 1,5 segundo, o chat usa o catálogo e a busca anteriores. `knowledge_retrieval_config.json` permite desativar a integração sem apagar dados.

`knowledge_retrieval.py` combina ranks semânticos do Qdrant com BM25 local e inclui documentos anteriores e relações com anexos. Valida o digest de cada fonte contra a base atual. A seleção reduz o catálogo enviado ao planejador, sem apagar conhecimento nem tratar ausência na seleção como inexistência. Novos índices e modelos precisam ser avaliados com perguntas representativas antes da ativação.

Validação inicial em 30/11/2026: busca híbrida em cinco assuntos levou 28–66 ms; uma pergunta de proteção de carteira teve a preparação reduzida de 7.453 para 4.500 ms e o pedido ao planejador de 34.097 para 17.616 caracteres. É uma comparação pontual, não um SLA nem o tempo total de geração. Testes de fallback e validação: `python -m unittest test_knowledge_retrieval test_knowledge_pipeline` dentro do backend com as dependências instaladas.

### Janelas de opções

Tail Hedge, Trava de Alta e Covered Strangle têm formulários independentes e IDs únicos. Apenas Trava de Alta possui seletor de modalidade (renda/acumulação). O histórico da conversa resolve pedidos abreviados; correções explícitas prevalecem e pedidos ambíguos não devem escolher pool ou Tail Hedge por padrão. Nenhum atalho foi adicionado à página inicial. Os resultados continuam no cartão de simulação do chat, com cálculos do motor original e animação durante a consulta.


### Reprodução e miniaturas do Basecamp

O player mantém conexões HTTP reutilizáveis e destinos assinados por até 60 segundos apenas em RAM. Pedidos Range continuam preservados; falhas 401/403/404 no destino assinado fazem uma única nova resolução pela API. O token de acesso nunca é enviado ao destino assinado nem ao navegador. A autorização do usuário e a existência da fonte continuam verificadas a cada pedido ao servidor.

A renovação OAuth usa `token.lock`, separado de `sync.lock`, e relê o token depois de obter a trava para evitar rotações concorrentes. Assim, reproduzir um vídeo não espera a sincronização completa do repositório. Miniaturas ficam criptografadas no servidor e podem ser reutilizadas pelo cache privado do navegador durante cinco minutos; a interface repete duas vezes uma tentativa de carregamento que falhar. Vídeos originais continuam sendo transmitidos por trechos, sem gravação em disco.

### Navegação interativa e Aave V3

O controle da janela agrupa rolagem e texto durante uma requisição, preservando a ordem dos cliques e teclas. Não descarta movimento enquanto aguarda o servidor nem consulta `/state` depois de cada entrada. A rolagem usa a posição do ponteiro e normaliza pixels/linhas/páginas; o worker insere texto sem atraso artificial por caractere. A janela pode ser ampliada e o companion usa transmissão contínua. Testes: `node --test site/test-agent-input.mjs browser-agent/test-demo-aave.mjs browser-agent/test-browser-stream.mjs`.

A página continua sendo a interface oficial, com tema escuro e sem a faixa adicional de demonstração. A carteira e as operações permanecem restritas ao fork 31337. O catálogo público do SDK da Aave recebe a rede base Ethereum para não devolver listas vazias para uma rede local desconhecida; esse catálogo fornece metadados e taxas públicas atuais. Saldos, posições e transações continuam vindo do fork, e a consulta pública não recebe o endereço da carteira de treinamento.

A janela usa um WebSocket autenticado para imagens JPEG e comandos manuais. Um único canal alimenta as superfícies visíveis da página. O worker começa com dois quadros sem confirmação e ajusta o limite entre dois e seis conforme o menor tempo de confirmação medido; se a demora cresce, reduz o limite. Enquanto aguarda, conserva apenas a imagem mais recente; o cliente confirma após decodificar/exibir. Isso evita limitar uma conexão de 90 ms a apenas 22 quadros por segundo e mantém a fila limitada. O MJPEG antigo continua disponível para clientes anteriores.

Movimentos de hover pendentes são substituídos; rolagens próximas são agrupadas mesmo com movimento do mouse intercalado. Cliques e teclas mantêm a ordem, em lotes de até 12 entradas. A conexão exige login, cookie do agente vinculado à conta e origem correta; a autorização é revista a cada 15 segundos e a conexão é renovada a cada cinco minutos. O worker aceita somente ações manuais já permitidas, bloqueia-as enquanto o agente está operando e devolve recibos sem texto de documentos. Reconexões nunca repetem comandos.

Rolagem e hover podem ter até oito lotes aguardando confirmação, executados em ordem pelo worker. Cliques e digitação aguardam as confirmações anteriores. Falhas descartam entradas pendentes. O relay TCP envia quadros e recibos sem esperar acumular pacotes. A captura se ajusta à maior superfície visível, entre 640 e 1280 pixels, mantendo o viewport e as coordenadas do dApp em 1280 × 720. Preparar/restaurar uma carteira usa uma trava separada e não bloqueia consultas de carteiras já ativas. O perfil da wallet mostra também o saldo **USDC lido do fork**, atualizado ao abrir e após operações, ao lado do saldo nativo de ETH; o aporte inicial de 100 mil nunca é usado como se fosse saldo atual.

Teste de navegação pela URL pública em 02/12/2026, usando uma sessão de teste da Aave: o fluxo HTTP intermediário levou 346–643 ms por lote e cerca de 509–702 ms até a imagem seguinte; no canal contínuo, os últimos 12 lotes levaram 64–112 ms, com cerca de 100–219 ms até o quadro posterior à execução. São medições desta conexão e desta sequência, não garantia de latência ou de 60 FPS para todos os clientes. O dApp ainda é renderizado no servidor; executar o frontend diretamente no cliente exige uma integração própria da carteira e das ações visíveis do agente.

Nova comparação na conexão pública em 02/12/2026: gesto de 300 rolagens intercaladas com hover, a cada 16 ms, na mesma superfície de 960 pixels. Antes desta revisão: 9 quadros/s, intervalo p95 de 185 ms entre quadros e movimento → imagem mediano de 252 ms (p95 397 ms). Com entrada contínua, captura de 960 × 540 e evento de roda enviado diretamente ao ponto correto, sem um movimento de mouse separado: 50 quadros/s, intervalo p95 de 25 ms e movimento → imagem mediano de 164 ms (p95 234 ms), sem erros. O cenário mantém o viewport do dApp em 1280 × 720. São resultados pontuais; não prometem 60 FPS em qualquer conexão.

Testes adicionais: `node --test site/test-agent-input.mjs browser-agent/test-browser-input.mjs browser-agent/test-browser-stream.mjs`; `python -m unittest test_agent_live` dentro de `backend`. A comparação usa a conexão pública, não apenas o tempo de processamento dentro do servidor.

Para estudar essa integração, o código público de `https://github.com/aave/interface` foi baixado em `/mnt/sherlock-ssd/aave-interface`, revisão `1f4e256` (02/12/2026). Não está incorporado nem publicado pela Alt-IA. O `LICENSE.md` atual informa `All Rights Reserved © Aave Labs`, apesar de o `package.json` declarar BSD-3-Clause; essa divergência precisa ser esclarecida antes de tratar a versão atual como livre para redistribuição.
