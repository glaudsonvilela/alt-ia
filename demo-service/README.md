# Wallets de treinamento da Alt-IA

- A confirmação do login inicia a criação da wallet em segundo plano; `/api/me`
  também garante o vínculo para contas existentes ou tentativas interrompidas.
  O serviço recebe somente
  um identificador derivado no servidor; o cliente não escolhe o dono da wallet.
- A wallet começa com 100.000 USDC e 0,1 ETH para taxas, exclusivamente no fork.
  A criação leve da wallet ocorre no login; a preparação do estado roda em segundo plano.
- Novas contas reutilizam apenas leituras públicas de um snapshot de mercado com
  até 150 blocos de idade (aproximadamente 30 minutos). Cada wallet mantém seu
  endereço, saldo alterado, operações e estado próprios. Contas já existentes
  continuam no seu bloco original, sem migração ou reposição automática do saldo.
- Aave V3 Ethereum é a primeira integração. Outras redes e protocolos ainda abrem
  como sites normais e não recebem uma conexão automática a esta wallet.
- Em desktop, o login chama `/api/agent/prepare`: cria uma sessão oculta da Aave
  com a wallet conectada, sem abrir a janela nem aguardar o carregamento no chat.
  `/api/agent/start` reutiliza essa sessão. Recarregar a Alt-IA não troca a aba
  de uma navegação já em andamento. Sessões de navegador ociosas expiram após
  12 minutos; a wallet e suas posições permanecem salvas e a reconexão é automática.
  A seleção da wallet aguarda a renderização do seletor da Aave. A primeira carga
  de um snapshot pode demorar mais que uma consulta do dApp: as consultas são
  retomadas automaticamente, com até duas recargas da página, sem recriar a wallet.
- Anvil roda em loopback, sem contas padrão, chain ID 31337. O RPC de origem é
  usado somente para consultar o estado. Transações assinadas vão somente ao fork.
- Chaves e checkpoints ficam criptografados em `/data`. O navegador e a IA recebem
  somente endereço e metadados públicos. Os volumes precisam ser preservados.
- O checkpoint inclui também as leituras do bloco de origem, fixadas por bloco.
  Leituras já realizadas são restauradas do cache, inclusive sem acesso ao RPC.
  Dados ainda não consultados continuam dependendo de um RPC com histórico.
  O serviço salva após operações, a cada minuto e no encerramento normal. O cache
  de leitura tem um checkpoint separado a cada 20 segundos, que não espera uma
  execução longa terminar. Avançar blocos ainda pode precisar de leituras novas
  dos contratos de histórico da Ethereum; não apresentar o fork como totalmente offline.
- Toda assinatura verifica rede, remetente, contrato, seletor e beneficiário.
  Não há assinatura arbitrária, exportação de chaves ou relay de transações públicas.
- O agente opera os controles do dApp, confirma recibo e posição no painel. O modo
  genérico do navegador continua sem autorização para operações financeiras reais.

## Ativos e contexto da conversa

Pedidos de depósito, borrow, pagamento e saque usam o contexto recente da Aave.
`1k USDT` é interpretado como 1.000 USDT. Um pedido explícito para abrir outro
protocolo ou o simulador separado encerra essa inferência. Perguntas e comandos
citados não autorizam operações. Os ativos, símbolos e casas decimais vêm de
`getReservesList()` e dos contratos desse fork; não há lista fixa ETH/USDC.

O chat envia um token opaco e vinculado à conta para identificar a janela atual.
O servidor verifica o token e a aba selecionada antes de considerar o contexto
da Aave. Perguntas sobre a posição leem o painel aberto. Números em português
(“mil dólares”, “dez USDT”) e pedidos como “fazer lending” continuam na Aave;
“emprestar” deposita, enquanto “pegar emprestado” faz borrow.

Antes de operar, o serviço consulta saldo e capacidade de empréstimo. Sem garantia
ativa ou limite suficiente, não abre outro emulador e não deposita garantia sozinho.
Depósito não equivale a garantia habilitada: o mercado pode ter LTV zero ou uma
chave Collateral desativada. A interface/contrato continua impondo essas regras.

Se faltar saldo para depósito ou pagamento, `/prepare-balance` tenta adquirir
somente a diferença com ativos líquidos já existentes. Executa swaps exact-output
no fork, sem alterar storage de saldo nem emitir novos fundos. Consulta pools
Uniswap V3 diretos e via WETH, compara cotações, limita slippage a 0,5% e desvio
da cotação em relação ao oracle do fork a 3%. O total inicial continua sendo
100.000 USDC, além do ETH original para gas; preço, juros e taxas alteram o patrimônio.
Posições depositadas nunca são sacadas automaticamente para financiar a conversão.
Sem saldo/rota/liquidez suficientes, a operação informa a limitação sem inventar saldo.

Na janela isolada, Supply abre um formulário compacto de quantidade, inclusive
para moedas com saldo zero. `/deposit-info` resolve o ativo pelo catálogo real,
confere disponibilidade e mostra uma estimativa pelo oracle do fork. Ao confirmar,
o mesmo executor prepara somente a diferença e opera o formulário nativo da Aave.
Reservas inativas, pausadas, congeladas ou acima do supply cap são bloqueadas antes
da conversão. Nenhum saldo fictício é mostrado como disponível para todas as moedas.
O adaptador altera apenas os botões de entrada; os controles nativos de aprovação
e depósito continuam sendo usados e o resultado exige recibo confirmado.

Validação em 03/12/2026, carteira de integração: o botão Supply de cbBTC com saldo
zero converteu 59,316865 USDC e depositou 0,001 cbBTC. O aToken reportou 0,00099999
cbBTC (arredondamento do índice), exibido como 0,0010000 no painel. A leitura pelo
chat identificou essa posição; “pegue emprestado dez USDT” confirmou um borrow de
10 USDT e a pergunta seguinte leu a dívida acumulada de 15 USDT. Não foram usadas
carteiras de usuários nesses testes.

Referências de ABI e endereços:
[deployments oficiais](https://developers.uniswap.org/docs/protocols/v3/deployments/v3-ethereum-deployments),
[exact-output e caminhos invertidos](https://developers.uniswap.org/docs/protocols/v3/guides/swapping/multi-hop-swapping).
As cotações e transações são locais ao fork; não são ordens enviadas aos agregadores
públicos do botão Swap da Aave. Esses serviços externos, bridges e outras redes
não estão cobertos pela preparação automática. Não apresentar toda integração
externa da interface como disponível no ambiente local.

## Limite do modelo de mercado

O estado de mercado e os preços partem do bloco de criação do fork. Blocos e juros
avançam no ambiente simulado, mas não existe sincronização contínua dos preços,
da liquidez e das taxas da rede pública nesta versão. Não apresentar o resultado
como rendimento idêntico ao de uma posição real. O bloco de origem é retornado nos
metadados da sessão.

## Implantação

A integração de wallets é ativada na API com `ALT_IA_DEMO_ENABLED=1` somente após
validar leitura histórica e reabertura de uma posição depois de reiniciar o serviço.
`ALT_IA_DEMO_SOURCE_RPC` permite configurar um endpoint com estado histórico.
O padrão é o endpoint público `https://mainnet.gateway.tenderly.co`, validado com
o bloco original da posição de teste. PublicNode rejeitou a leitura histórica e a
conexão Alchemy existente do simulador permite somente Base.
O [endpoint público da Tenderly](https://docs.tenderly.co/node-rpc/overview#public-endpoint-limits)
tem limite de 1 GB de respostas por IP por dia. O cache reduz leituras repetidas;
erros e respostas ausentes não são armazenados. `ALT_IA_DEMO_RPC_CUPS` limita o
ritmo do fork (padrão 330, implantação pública validada com 1000). Conexões TLS são
reutilizadas e leituras de storage adjacente usam lotes de oito posições.
No login, a preparação cobre reservas, saldos da wallet, posições, modos de risco
e incentivos. Listas de acesso das consultas do painel antecipam leituras públicas
do bloco fixado em lotes pequenos, com duas requisições simultâneas e recuo limitado
se o provedor responder 429. Dados ausentes continuam pela leitura normal. Os
resultados de consultas são sempre calculados no fork, preservando seus saldos e
operações; somente dados públicos originais do mesmo bloco entram no cache comum.
Não existe contratação ou cobrança de conta nesta integração.
Não reiniciar a carteira nem trocar o bloco original para ocultar essa falha.

Construir com `docker build -t alt-ia-demo:<versão> demo-service`. Executar somente
na rede Docker interna da Alt-IA, sem portas publicadas, como UID 10101, com rootfs
somente leitura, tmpfs em `/tmp`, volume persistente em `/data`, todas as capabilities
removidas e `no-new-privileges`. Montar o token interno em
`/run/secrets/browser-token` como somente leitura. Usar limite de memória e processos.
O serviço escuta internamente na porta 8840 e aceita apenas chamadas autenticadas.
Abrir a Aave confirma o início imediatamente; a navegação, conexão da wallet e
leitura do mercado continuam em uma tarefa observável na janela. Não aguardar
timeouts de conexão ou as linhas de saldo para responder ao comando de abertura.
O status distingue carregamento, prontidão e falha. Pedidos repetidos reutilizam
a abertura em curso; um depósito aguarda essa preparação, com proteção contra
duplicação, e só informa conclusão depois do recibo confirmado e da posição visível.

Validação em 02/12/2026: conta existente preparou o painel em 10,07 s e conta nova
com cache público disponível em 18,03 s, ambas em segundo plano. Após a preparação,
o comando autenticado de abertura respondeu em 0,064 s e 0,016 s, respectivamente,
reutilizando a sessão e a wallet. Esses tempos não representam a primeira carga
de um snapshot totalmente novo nem incluem a transmissão da janela ao usuário.
A posição de regressão preservou 99.000 USDC, aproximadamente 1.000 aUSDC e seus
dois recibos depois da atualização, sem alteração do bloco original.

## Compatibilidade com Aave

A versão pública consultada em 02/12/2026 compila o chain ID do fork como 1 e usa
`/api/rpc-proxy/`, que rejeita redes privadas. Na página isolada de demonstração,
o adaptador restaura a configuração de fork documentada pela Aave e direciona as
consultas da rede 31337 ao serviço privado. Outras páginas não são modificadas.
Se a interface mudar, validar novamente conexão, aprovação, depósito e saldo.

As conversões e confirmações atualizam os saldos, posições e autorizações ativos
da rede 31337 pelo QueryClient da própria Aave. O catálogo de reservas atualiza em
segundo plano, sem bloquear a posição. Confirmações durante uma leitura anterior
solicitam uma nova leitura; valores anteriores à transação não contam como dados
atualizados. Isso também vale para os botões nativos de operação da Aave. A wallet
notifica a confirmação apenas após receber um recibo real de sucesso do fork.
O retorno dos detalhes de uma reserva ao painel usa o link Dashboard,
preservando o documento, a conexão e o cache. Falhas da primeira leitura têm uma
tentativa adicional de atualização dos dados, sem um ciclo de recargas da página.
O adaptador encontra a construção do QueryClient no arquivo `_app` dessa versão;
se ela mudar, a atualização falha de forma limitada, sem repetir a transação.
Os textos pertencentes ao React não devem ser substituídos por `textContent`:
as mensagens complementares usam CSS, mantendo os nós que a Aave vai atualizar.
Depois de confirmar, o agente traz o depósito/empréstimo para a área visível.
Se a atualização falhar, a resposta mantém a operação confirmada e informa que
o painel está pendente, sem repetir a transação ou alegar falha da operação.

Validação em 03/12/2026: depósito de 0,1 LINK com conversão de 0,884953 USDC e
empréstimo de 1 LINK em wallet de teste, confirmados no fork. Oito ciclos entre
detalhes e painel não recarregaram o documento nem produziram erros JavaScript;
o heap após coleta ficou entre 61 e 65 MB. Esses números medem o navegador no
servidor, não a latência da conexão do usuário.

Validação adicional em 03/12/2026, com transmissão da janela ativa: depósito manual
de 0,0001 cbBTC (conversão automática) alterou a posição de 0,0011 para 0,0012;
empréstimo pelo botão nativo de 1 USDT alterou a dívida de 15 para 16 USDT. O painel
exibiu os novos valores em 3,16 s e 2,94 s após a resposta de envio da transação,
respectivamente, sem recarregar o documento ou erros JavaScript. Após as operações,
os comandos de rolagem no servidor tiveram mediana de 18 ms e percentil 95 de 33 ms.

## Transmissão da janela

`browser-stream.js` transmite quadros JPEG do compositor de Chromium por WebSocket
(MJPEG como alternativa), sem esperar o polling de status. A origem permanece em
1280×720 com qualidade JPEG 80 mesmo quando a mini janela é menor. Redimensionar
a janela não reinicia nem reduz a resolução da captura. Há uma captura por sessão,
compartilhada pelas janelas.
Clientes lentos descartam quadros em vez de acumular atraso; a captura termina
quando não há espectadores. A API autentica o stream e o proxy desativa buffering.
Testes no servidor mediram 58–60 fps em animação contínua a 1280×720; a taxa efetiva
depende da página, da carga, da conexão e do computador do usuário.
