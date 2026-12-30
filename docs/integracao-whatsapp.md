# Integração com o WhatsApp (Meta Cloud API)

Como o WhatsApp funciona no INTEROS e o passo a passo para ligá-lo na Meta. O roteiro e a tabela de erros vêm de uma
ligação de verdade feita em outro sistema da casa: cada aviso marcado com **Aprendido** custou horas de diagnóstico lá.

**Situação (26/12/2026):** código pronto e testado sem chamar a Meta. Falta ligar o número (abaixo) e fazer o teste real.

## O que a integração faz

| Recurso | Como funciona |
| --- | --- |
| Receber | Texto, foto, áudio, vídeo, documento, figurinha, localização, contato e resposta de botão. Tipo desconhecido vira um texto explicando o que chegou. Reação (emoji) é ignorada |
| Quem não mostra o telefone | Quem usa nome de usuário pode esconder o número: a Meta manda só um código da pessoa, e a conversa segue por ele. Se já houve mensagem com o número à mostra, continua na mesma conversa. Se é a primeira vez, «Quem é?» procura no cadastro, e as próximas já vêm identificadas. Pelo aparelho não há como responder |
| Arquivo recebido | A mensagem aparece na hora; o arquivo é baixado em seguida e guardado no banco do INTEROS. Se falhar, o agendador tenta de novo até a Meta apagá-lo (7 dias) |
| Enviar | Texto, arquivo com legenda, áudio gravado na hora, resposta citando uma mensagem e modelo aprovado |
| Limites de envio | Foto 5 MB, áudio e vídeo 16 MB, documento 50 MB. Áudio vai sem legenda |
| Janela de 24 h | Fora dela só sai modelo aprovado; a Central avisa e oferece o modelo ou o aparelho |
| Situação da entrega | Entregue, lida e falha atualizam a mensagem; a falha aparece em português nos registros técnicos |
| Outro número da mesma conta | Fica de fora da Central e aparece nos registros técnicos como ignorado |

Os arquivos das conversas usam até 2 GB dos 3 GB reservados à organização; o resto fica para os documentos do cliente e
os comprovantes de consentimento. Eles não são apagados sozinhos.

## Onde ficam os dados da Meta

Em **Central de Atendimento › Canais e filas › WhatsApp**. Salvou, vale na hora, sem deploy. Nunca mande esses valores por
chat, e-mail ou código.

| Campo | Onde achar |
| --- | --- |
| App ID | Painel do app que **recebe** (o que tem o webhook). O teste usa para conferir se ele está assinado na conta |
| App Secret | Configurações do app › Básico, do mesmo app que recebe |
| WABA ID | Gerenciador do WhatsApp: ID da conta **do número que envia**. É o mesmo para todos os números dela. Em algumas telas a Meta já o chama de «ID da conta de mensagens» |
| Phone Number ID | Gerenciador do WhatsApp › Números de telefone. É o ID do número, não o telefone; cada número tem o seu |
| Access Token | Token do usuário do sistema, gerado pelo app que **envia** (passo 4) |
| Verify Token | Botão **Gerar**. O mesmo texto vai no webhook do app que recebe. Não repita o de outro sistema |

Os segredos ficam cifrados no banco (`INTEGRATIONS_SECRET_KEY` ou, sem ela, uma chave derivada de `SESSION_COOKIE_SECRET`:
trocar essa chave exige colar os segredos de novo). Access Token e App Secret nunca voltam para a tela; o Verify Token
aparece para quem pode editar, porque precisa ser copiado para a Meta. Campo de segredo vazio mantém o atual.

**Pausar canal:** nada sai pela Meta até retomar (a Central passa ao registro manual e a fila dos boletos espera). As
mensagens dos clientes continuam chegando.

**Quando ele para sozinho.** Token vencido, conta bloqueada, número em outra conta ou sem cartão: os botões que enviam pela Meta
ficam cinza, com o motivo escrito ao lado e o que fazer. O INTEROS pergunta à Meta a cada 5 minutos, e na hora em **Verificar
de novo** e ao salvar as credenciais; resolvido, os botões voltam. Sem cartão ou na conta errada só para a mensagem que a
empresa manda primeiro (boletos, cobranças e modelos), e a resposta ao cliente continua. Enviar pelo WhatsApp do aparelho
funciona sempre.

As variáveis `WHATSAPP_*` da Vercel continuam valendo só para o que não estiver preenchido na tela. O `CRON_SECRET`, já
usado pelo agendador da Central, também refaz os downloads que falharam.

## Passo a passo na Meta

A aba **Canais e filas › WhatsApp** pergunta o caso do número e mostra só os passos dele:

| Caso | O que muda |
| --- | --- |
| **Já está na conta da empresa** | Só anotar os IDs. Ver [Conta usada também por outro sistema](#conta-usada-também-por-outro-sistema) |
| **Número novo na API** (ou usado só no aplicativo do celular) | Criar a conta da empresa e adicionar o número a ela |
| **Já usado em outra plataforma** | Conferir de quem é a conta. Se for do provedor, criar a da empresa, migrar o número e trocar os IDs na hora |

Os passos 2 a 5 e o teste são iguais em todos os casos.

### 1. Conferir de quem é a conta

No Gerenciador do WhatsApp, a conta (WABA) precisa ser do portfólio da própria empresa, em **reais** e com o cartão dela.

- **Número novo na API:** crie a conta e, depois do passo 5, adicione o número a ela.
- **Já usado em outra plataforma:** se a conta já é da empresa, siga adiante. Se é do provedor, crie a da empresa, faça os
  passos 2 a 5 com ela e só então migre o número: veja [Conta criada por um provedor](#conta-criada-por-um-provedor).

### 2. Criar os apps

Em `developers.facebook.com/apps`: app do tipo **Empresa**, ligado ao portfólio da empresa, com o produto **WhatsApp**.
Crie **dois** desde já: um para **receber** e outro para **enviar**. Até a Meta aprovar o acesso avançado, um app só não
faz as duas coisas (o motivo está no passo 5, e o papel de cada um em [Dois apps](#dois-apps)).

Se o app nasceu sem portfólio, vincule em **Configurações do negócio › Contas › Apps › Adicionar › Conectar um ID do app**.
Faça com os dois.

A verificação da empresa no portfólio é pedida para o acesso avançado: comece por ela, porque depende da Meta.

### 3. Apontar o webhook (app de recebimento)

Com App ID, App Secret e Verify Token já salvos na tela, em WhatsApp › Configuração:

1. URL de callback: `https://<domínio do INTEROS>/api/webhooks/whatsapp`.
2. Token de verificação: o mesmo Verify Token da tela.
3. Validar e assinar o campo **`messages`** (sem ele nada chega).
4. Assinar o app na conta, depois do passo 4: a tela tem **Assinar o app na conta**. O «Testar conexão» confere.

**Aprendido:** o botão «Testar» do painel da Meta manda um ID de número fictício. O INTEROS responde certo e registra
como ignorado; isso não é defeito. O teste que vale é uma mensagem de outro celular.

### 4. Gerar o token permanente (app de envio)

Em Configurações do negócio › Usuários do sistema:

1. Criar um usuário do sistema administrador.
2. Atribuir a ele os dois apps e a conta do WhatsApp, todos com controle total.
3. Gerar o token **pelo app de envio**, com validade **Nunca** e as permissões `whatsapp_business_messaging` e `whatsapp_business_management`.

4. Gerar um segundo token, **pelo app de recebimento**, com as mesmas permissões, e colar em **Assinar o app na conta**. O
   INTEROS usa uma vez (`POST /<WABA ID>/subscribed_apps`) e não guarda. A Meta só aceita, aqui, token do próprio app.

O token da página de configuração da API vence em horas e serve só para teste.

### 5. Publicar o app de recebimento e pedir o acesso avançado

Duas regras da Meta se cruzam aqui:

- só app **publicado** (modo Ativo) recebe mensagens de clientes de verdade;
- app publicado só **envia** com **acesso avançado** a `whatsapp_business_messaging`, dado pela análise do app.

Publique só o app de recebimento e peça nele o acesso avançado. O de envio fica em Desenvolvimento. Enquanto a Meta não aprova, use o arranjo a seguir.

### Dois apps

| App | Modo | Papel | O que vai para a tela |
| --- | --- | --- | --- |
| Recebimento | Publicado | Tem o webhook | App ID e App Secret |
| Envio | Desenvolvimento, **sem webhook** | Gera o token do usuário do sistema | Access Token |

Os dois apontam para a mesma conta e o mesmo número. O token do app de envio também baixa os arquivos recebidos. Quando o
acesso avançado sair, gere o token pelo app de recebimento, troque o Access Token e aposente o outro.

### Conta usada também por outro sistema

A mesma conta (WABA) pode ter um número no INTEROS e outro em outro sistema. Para o INTEROS entrar sem mexer no outro:

- crie os dois apps **do INTEROS**, no mesmo portfólio; não use os apps, o webhook nem o token do outro sistema;
- o WABA ID é o mesmo; o **Phone Number ID é o do número novo**; o Verify Token é outro;
- assine o app que recebe na conta: a Meta aceita vários apps assinados na mesma conta.

O INTEROS ignora as mensagens do número do outro sistema e anota isso, sem o conteúdo, nos registros técnicos. Confira se o
outro sistema também ignora número que não é dele. Modelos aprovados, forma de pagamento e punições são da conta: valem
para os dois.

### 6. Registrar o número, se preciso

Número novo ou migrado pode exigir registro na Cloud API com o PIN de duas etapas (erro 133010). Guarde o PIN no cofre
de senhas da empresa. Um número ligado à Cloud API pode deixar de funcionar no aplicativo do celular: combine antes com
quem o usa.

### 7. Testar

1. Canais e filas › WhatsApp › **Testar conexão**: confere token, permissões, número, conta e app assinado. Roda sozinho
   depois de salvar. Se o número for de outra conta, o botão **Usar a conta certa** troca o WABA ID.
2. Mande um «oi» de outro celular e veja se abre na Central.
3. Responda pela Central com texto, foto e áudio.
4. Mande uma foto e um áudio do celular e confira se abrem na conversa.
5. Em Modelos do WhatsApp, sincronize e envie um modelo aprovado.

**Aprendido:** a Meta não informa pela API se há acesso avançado. O «Testar conexão» pode ficar todo verde e o envio
falhar. Só a mensagem entregue confirma.

**Aprendido (30/12/2026):** o WABA ID era de uma conta e o número de outra. A Meta criou e aprovou a mensagem na conta errada
e recusou o envio com o erro 132001. Modelo só vale na conta em que foi aprovado: na conta do número, precisa ser criado e
aprovado de novo. O INTEROS agora compara as duas, recusa criar modelo na conta errada e, trocada a conta, deixa de contar
os modelos da anterior.

**Aprendido (30/12/2026):** o token colado era o provisório, venceu às 2h da manhã e nada mais saiu, com a tela mostrando tudo
certo. Desde então os botões param sozinhos (acima). O token definitivo é o do passo 4.

## Quanto custa

Desde 01/10/2026 a Meta cobra também as respostas dentro das 24 horas, depois das 1.000 primeiras do mês de cada número
([regra](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages)). Sem
impostos, são perto de R$ 0,035 por resposta, aviso ou cobrança e de R$ 0,32 por divulgação
([valores, por terceiros](https://www.socialhub.pro/blog/preco-whatsapp-api-2026-brasil/), 29/12/2026).

## Enviar os boletos em lote

Em **Cobranças › Enviar boletos**, com duas vias. As duas usam a mesma lista e nenhum cliente recebe duas vezes.

| | Pela Meta | Pelo WhatsApp deste aparelho (computador, iPad ou celular) |
| --- | --- | --- |
| Quem envia | O INTEROS, sozinho, das 8h às 20h | A pessoa: um toque abre a conversa pronta, e ela aperta enviar |
| O que vai | O PDF, o texto com o código e o link do portal do cliente, e os botões que copiam o código e o Pix | O texto com o código, o Pix copia e cola, o link do PDF e o do portal do cliente |
| O texto | Da empresa: **Editar a mensagem**, no quadro, manda o texto novo para a Meta aprovar | Da empresa: **Editar a mensagem**, no quadro, vale da próxima conversa em diante. Com **Variar as palavras** ligada, alguns trechos mudam de um cliente para outro, com o mesmo sentido |
| Precisa de | Número ligado (acima) e mensagem aprovada pela Meta | WhatsApp aberto no aparelho |
| Limite | Conta nova: 250 clientes por dia; depois da verificação da empresa, 2.000 | O bom senso: muita mensagem em pouco tempo pode bloquear o número |

**São dois números diferentes.** O número ligado direto na API, como o da Central, sai do aplicativo, então o que a pessoa usa
no aparelho não pode ser o mesmo. Manter os dois juntos só é possível pelo Cadastro Incorporado, que é a via do
[ConnectInter](integracao-connectinter.md), para os escritórios.

1. Na tela, clique em **Criar a mensagem na Meta**. Vão duas versões para análise, com o mesmo texto: com os botões que
   copiam o código e o Pix e, de reserva, sem botões. Costuma levar de minutos a 24 horas, e a tela avisa sozinha: enquanto
   há análise, o INTEROS lê a situação a cada 5 minutos.
2. Aprovada, use **Fazer um teste** para receber no seu celular, com dados inventados.
3. Envie para os 10 primeiros e confira em «Enviados». Depois mande o resto: o que passar do limite do dia sai nos dias
   seguintes, sozinho.

**Ver o que o cliente recebe.** Em cada linha da lista, «Ver boleto» abre o PDF e «Ver portal» gera um link para a mesma
página que vai na mensagem: abra para conferir ou copie para mandar à mão. Este é outro link e vale 30 dias; o que já foi
aparece na conversa do cliente, na Central, para a gestão e o Financeiro.

**Mudar o texto.** «Editar a mensagem» mostra ao lado como o cliente recebe e, ao salvar, manda o texto para a Meta. Se ela
não aceitar na hora, nada muda. Até a aprovação, nada sai pela Meta e a fila espera: o que foi aprovado com outro texto não é
enviado. «Voltar ao texto aprovado» desfaz sem nova análise. Regras da Meta que a tela confere antes: até 1.024 letras com os
dados preenchidos (por isso o PDF vai anexado, e o Pix, no botão), texto que não começa nem termina com um dado e um número
de dados proporcional ao tamanho. Mensagem com propaganda ou felicitação a Meta pode tratar como marketing: custa mais e pode
não chegar a todos; o quadro avisa quando isso acontece.

O WhatsApp não deixa automatizar o envio pelo aplicativo comum: por isso a via do aparelho para em cada conversa. No iPad,
com o Safari e o WhatsApp lado a lado, são dois toques por cliente. A resposta do cliente à mensagem da Meta cai na
Central, com o boleto enviado aparecendo na conversa.

A versão da Graph API fica em `src/server/integrations/meta-graph.ts`. Cada versão vale cerca de dois anos.

## Conta criada por um provedor

Conta aberta por um provedor (outra plataforma de atendimento) é cobrada na linha de crédito dele. **Aprendido:**

- retirado o provedor, o app continua **recebendo**, mas o envio falha com o erro 200;
- a saúde do número segue como disponível, o que engana o diagnóstico;
- a moeda da conta não pode ser trocada, então pode não haver como pôr o cartão da empresa.

Saída: criar uma conta da empresa, em reais e com o cartão dela, e **migrar o número** para ela. Antes de migrar, peça ao
provedor para desligar a confirmação em duas etapas do número e combine o horário. Depois da migração:

1. O número ganha **outro ID**. Troque o Phone Number ID e o WABA ID juntos, na tela, na
   hora: até lá, as mensagens caem nos registros técnicos como «outro número» e não entram na Central.
2. Atribua a conta nova ao usuário do sistema e assine-a no app do webhook.
3. Registre o número de novo com o PIN, se a Meta pedir.
4. Confira os modelos aprovados na conta nova e sincronize.
5. Peça ao provedor antigo para encerrar a linha de crédito.

## Erros e o que fazer

| Código | O que aconteceu | O que fazer |
| --- | --- | --- |
| 190 | Token inválido ou vencido; muitas vezes colado pela metade | Gerar outro e colar inteiro |
| 200 | A conta não autoriza o app a enviar | Ver «Conta criada por um provedor» |
| 131005 | App publicado sem acesso avançado | Ver «Dois apps» |
| 10 / 100 | Token sem acesso, ou ID errado | Conferir a atribuição ao usuário do sistema e os IDs |
| 131042 | Problema com o pagamento | Conferir o cartão no Gerenciador do WhatsApp, na conta do número. O teste pode sair e falhar depois: a recusa chega em seguida |
| 131047 | Fora da janela de 24 h | Enviar um modelo aprovado |
| 131026 | O número não recebe | Conferir o telefone; o cliente pode ter bloqueado |
| 132001 | A conta do número não tem esse modelo aprovado | Aprovado há pouco: esperar uns 20 minutos. Senão, «Testar conexão» mostra se a conta é outra |
| 131053 | Arquivo recusado | O conteúdo não confere com a extensão, ou passa do limite |
| 130429 / 131056 | Rápido demais | Nada: a fila dos boletos espera e tenta de novo |
| 132015 / 132016 | A Meta pausou ou desativou a mensagem | Ver o motivo no Gerenciador do WhatsApp e mandar uma versão nova |
| 133010 | Número sem registro | Registrar com o PIN |

**Nada chega?** Na ordem: app publicado; campo `messages` assinado; app assinado na conta; App Secret do app
certo (senão, «Assinatura inválida» nos registros técnicos); ID do número atual (senão, «outro número»).

**Chega e não sai?** Compare o token provisório do painel com o do usuário do sistema. Se só o do painel envia, o problema
é o token ou a atribuição; se nenhum envia, é o app ou a conta.

## Outras lições

- O WhatsApp costuma informar celular brasileiro **sem o nono dígito**. O INTEROS reconhece os dois formatos.
- Nome e idioma de um modelo não mudam depois de criados: para trocar, crie outro.
- O WhatsApp só aceita áudio Ogg **mono**. O Chrome grava em outro formato, e o INTEROS converte antes de enviar.

## Onde está no código

| Parte | Arquivo |
| --- | --- |
| Webhook | `src/app/api/webhooks/whatsapp/route.ts`, `src/domain/whatsapp-inbound.ts` |
| Chamadas à Meta | `src/server/integrations/whatsapp-cloud.ts` |
| Credenciais | `src/server/integrations/whatsapp-credentials.ts`, `src/domain/whatsapp-credentials.ts` |
| Erros em português | `src/domain/whatsapp-errors.ts` |
| Arquivos das conversas | `src/server/conversations/media.ts`, `src/domain/whatsapp-media.ts` |
| Áudio gravado | `src/components/conversations/audio-recording.ts`, `src/domain/recorded-audio.ts` |
| Testar conexão | `src/server/conversations/whatsapp-setup.ts`, `src/domain/whatsapp-diagnostics.ts` |
| Envio parado e o motivo | `src/domain/whatsapp-health.ts`, `src/server/integrations/whatsapp-credentials.ts` |
| Boletos em lote | `src/server/finance/boleto-send.ts`, `src/domain/boleto-send.ts` |
