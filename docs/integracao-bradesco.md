# Integração com o Bradesco — boleto e Pix com QR Code

Especificação (16 itens) da emissão de boletos e Pix pelo Bradesco a partir das cobranças do INTEROS, com baixa
automática e conciliação. Marcas: **[PROPOSTA]** decisão sugerida, ainda não aprovada; **[DÚVIDA]** depende de
resposta do titular ou do banco; **[NÃO CONFERIDO]** informação de fonte secundária ou de memória, a confirmar na
documentação oficial antes de virar código.

**Situação (21/12/2026)**

| Parte | O quê | Situação |
| --- | --- | --- |
| 1 | Certificado digital no cofre, chave Pix e painel em Administração › Integrações (lista do que falta) | pronto (PR #73) |
| 2a | Token com mTLS conforme o manual oficial, cache do token, «Testar conexão», regras do certificado do manual e certificado autoassinado gerado pelo INTEROS para a homologação | pronto (PRs #74–#78); conexão aceita pelo banco nas duas APIs |
| 2b-1 | Cliente da API **Cobrança com QR Code**, «Emitir boleto de teste» em homologação (linha digitável, código de barras, copia e cola e QR Code no painel, com a conferência do INTEROS) e dados do contrato de cobrança (para a produção) | pronto (PRs #79–#83); boleto de teste **registrado** no sandbox em 07/12/2026 |
| 2b-2a | Boleto de uma cobrança: pedido montado da cobrança e do cadastro do cliente ("seu número" = contrato + parcela), registro, conferência (inclusive a conta do contrato e o valor do Pix) e a dúvida tratada sem repetir às cegas (`src/server/integrations/bradesco/charge.ts`) — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #85) |
| 2b-2b | Consulta do boleto (situação, valor e data do pagamento), lista de boletos pagos (conciliação) e baixa 57 (cancelamento, conferida pela consulta) no adaptador (`src/domain/bradesco-titulos.ts`, `charge.ts`) e «Testar consulta, lista e baixa» em homologação — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #86); no sandbox, em 10/12/2026, as consultas (em aberto, pago e baixado), a lista e a baixa responderam e foram lidas certo |
| 2b-2c-1 | Emissão no banco pela cobrança já gravada: a cobrança nasce "emissão agendada" e o boleto vai ao banco **20 dias antes do vencimento** (decisão do titular em 09/12/2026; ajustável de 1 a 60), pela varredura `emissao_boletos` ou por «Emitir no banco»; uma emissão por vez, recusa que tenta de novo no dia seguinte, dúvida que trava até conferir no Net Empresa («Liberar nova emissão») e avisos ao Financeiro (`src/server/finance/bank-emission.ts`, RF10 e RN11) — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #89) |
| 2b-2c-2a | Baixa automática pela lista de pagos: uma chamada por dia, desde a emissão do boleto em aberto mais antigo (de 7 a 60 dias), e consulta um a um só do boleto mais antigo que isso (de hora em hora e em fatias desde a 2b-2d-4); regra do valor pago (D-a) e da cobrança cancelada (D-b), decididas pelo titular em 10/12/2026; aviso de pagamento em dobro; pagamento que falhou no meio refeito (`src/server/finance/bank-payments.ts`, RN12) — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #94) |
| 2b-2c-2b | «Conferir pagamento no banco» no menu da cobrança: consulta o boleto na hora e, se pago, dá a baixa pelo mesmo caminho da baixa automática (D-a e D-b), em nome de quem conferiu; senão, mostra o que o banco respondeu (ação `financeiro.cobrancas.boleto.conferir`) — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #95) |
| 2b-2c-2c | Cancelamento que respeita o boleto pago: a cobrança cujo boleto o banco diz pago (ou com pagamento em processamento) não é cancelada; no cancelamento do contrato e no aditivo ela fica em aberto, com nota e aviso ao Financeiro, para a baixa pela conciliação — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #96) |
| 2b-2c-2d-1 | «Achei o boleto no banco» na cobrança com a emissão em dúvida: o Financeiro informa o nosso número achado no Net Empresa; o INTEROS consulta o boleto e só o liga à cobrança se o seu número, o valor, o vencimento e a conta conferirem (boleto já pago: baixa na hora, pelas regras D-a e D-b); daí em diante a conciliação cuida dele (`findCharge` do provedor, `adoptBankBoleto`) — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #97) |
| 2b-2c-2d-2 | Boleto "a conferir": «Resolver boleto a conferir» no menu da cobrança — «Conferir de novo» refaz no banco a conferência do achado (passou → os dados do boleto entram e ele fica liberado para envio; já pago → baixa na hora, D-a e D-b) e «Baixar no banco» pede a baixa 57 (a cobrança fica sem boleto, esperando «Emitir no banco»: decisão D-c do titular, 10/12/2026); a cobrança cancelada ou paga no meio da emissão ganha o selo "Boleto a baixar" e «Baixar boleto no banco»; «Enviar boleto» e «2ª via» ficam bloqueados enquanto o boleto está a conferir (`recheckBankBoleto`, `writeOffBankBoleto`) — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #99) |
| 2b-2c-2e | Conferência rápida dos pagamentos (29/12/2026, depois de um Pix pago às 14h43 que só a lista de pagos do dia útil seguinte mostraria): a cada 5 minutos o agendador da Central (pg_cron do Supabase → `/api/cron/central`) consulta um a um os boletos em aberto no banco — os que vencem de 10 dias atrás até 7 dias à frente a cada rodada, os demais a cada 15 minutos, no máximo 25 por rodada (os perto do vencimento primeiro, com pelo menos 20% das vagas para os demais: um lote de boletos recém-emitidos não tira a vez de quem vence agora) e 25 s de prazo; banco fora do ar (rede, certificado, credencial) para a rodada na primeira falha; o passo roda depois dos passos do atendimento; a última consulta de cada boleto é a mesma marca da conciliação (`boleto.checkedAt`), então o que ela consultou hoje a consulta de reserva da conciliação não repete (`pickPaymentChecks`, `watchBankPayments`) — e, pago, dá a baixa pelo caminho único (D-a e D-b, sem baixa em dobro); baixado pelo banco, o boleto sai da cobrança (2b-2d-3). [A CONFERIR no primeiro Pix baixado por ela] o valor e a data do pagamento vêm da consulta (`vlrPagto`/`dtPagto`, campos fora da tabela do manual): valor em outra escala cai na regra D-a (baixa pelo valor da cobrança, com aviso ao Financeiro). Motivo: o Pix do boleto aparece pago na consulta em até 20 minutos, mas a lista de pagos só no dia útil seguinte. A recusa "CBTT0021 - NÃO HÁ DADOS PARA ESTA PESQUISA" com status 412 da lista de pagos, vista em produção no mesmo dia, passou a ser lista vazia (antes contava como falha e mandava consultar todos os boletos um a um); com outro status continua erro. [A CONFERIR] o Pix de 29/12 aparecer na lista de 30/12. «Conferir pagamento no banco» explica a espera (Pix em até 20 minutos; código de barras no dia útil seguinte; o INTEROS confere sozinho a cada 5 a 15 minutos) | pronto |
| 2b-2c-3 | Bradesco ligado como provedor de cobrança (`BillingProvider`, `src/server/integrations/bradesco/provider.ts`), **só em produção**: conecta com `BRADESCO_AMBIENTE=producao` e a credencial da API de Cobrança na Vercel; antes de cada chamada ao banco confere o certificado A1 de produção no cofre e os dados do contrato de cobrança — faltando algo, recusa com a mensagem ("Falta o certificado de produção…", "Faltam os dados do contrato de cobrança…") sem chamar o banco, e o painel do Bradesco mostra o mesmo no item "Emissão do boleto pelas cobranças". Só boleto (Cobrança com QR Code): o Pix avulso fica fora; sem webhook (a baixa vem da conciliação). Ver "Como ligar em produção", abaixo | pronto no código; liga quando a produção for configurada (passo a passo abaixo); primeiro boleto real a fazer |
| 2b-2d-1 | PDF do boleto da cobrança: «Boleto em PDF» no menu da cobrança gera na hora, sem chamar o banco, uma página A4 com o recibo do pagador (QR Code do Pix e copia e cola) e a ficha de compensação com o código de barras; antes de desenhar, confere a linha digitável e o código de barras gravados com o contrato de cobrança; a razão social e o endereço do beneficiário entram nos dados do contrato de cobrança (`src/domain/boleto-print.ts`, `src/server/finance/boleto-pdf.ts`, rota `/api/financeiro/cobrancas/[id]/boleto`, RN13) — só aparece na cobrança com boleto emitido pelo INTEROS no banco, ou seja, depois da 2b-2c-3 | pronto (PR #101) |
| 2b-2d-2a | Portal do Cliente: «Abrir boleto (PDF)» na cobrança em aberto com boleto emitido pelo INTEROS — rota pública `/portal/[token]/boleto/[nossoNumero]`, protegida pelo token do link do portal, que gera o PDF na hora (RN13) sem registrar acesso; boleto que não vale mais (pago, cancelado, substituído) leva à página do portal (`portalBoletoPdf`) | pronto (PR #102) |
| 2b-2d-2b | Mensagens: o `{linkBoleto}` do boleto emitido pelo INTEROS vira o link do PDF no Portal do Cliente (um link novo do portal por envio, o mesmo do `{linkPortal}`), no WhatsApp e no e-mail — «Enviar boleto» e «2ª via» já trazem o `{linkBoleto}` no texto, e a régua usa o que os marcos já tinham — e o e-mail enviado pelo INTEROS leva o PDF anexo (`sendBillingMessage`; `sendOrRecord` com `attachments`); o registro guarda o link mascarado | pronto (PR #103) |
| 2b-2d-3 | Boleto baixado pelo banco: quando a consulta mostra baixado o boleto da cobrança em aberto (o prazo para pagar terminou — baixa por decurso de prazo — ou outra baixa), ele sai da cobrança, que fica esperando um boleto novo (como na D-c); o INTEROS para de enviá-lo (mensagens, régua e PDF) e o Portal do Cliente explica e mostra «Solicitar 2ª via» (decisão do titular em 11/12/2026). A conciliação consulta o boleto vencido enquanto a data-limite para pagamento não é conhecida ou depois dela; «Conferir pagamento» faz o mesmo na hora (`dropWrittenOffBoleto`, RN14) — ligado às cobranças pela 2b-2c-3 (só em produção) | pronto (PR #104) |
| 2b-2d-4 | Baixa automática em volume (29/12/2026, para os cerca de 1.080 boletos por mês da carga de contratos): a conciliação roda de hora em hora no horário comercial (`/api/cron/banco`), lê a lista de pagos em fatias de até 10 dias guardando até onde já leu, consulta um a um só como reserva (quatro ao mesmo tempo, cada boleto uma vez por dia), mostra o motivo quando a lista falha e avisa o gestor do Financeiro e os administradores com 24 h de falha (RN12). Cobranças vencidas, recusas de emissão e vencidas sem boleto viram um aviso só quando passam de cinco na rodada (RN15) | pronto no código; falta publicar |
| 3 | Webhook do Bradesco (exige domínio próprio com certificado SSL OV/EV) e API Pix avulsa (cob/cobv), se ainda fizerem falta | a decidir |

**Como ligar em produção (2b-2c-3)** — nenhum valor vai no código nem no chat; cada passo é feito pelo titular (admin):

1. **Pré-requisitos no banco**: produto «Cobrança com QR Code» assinado em **Produção** no portal Bradesco Developers
   (liberação em até 2 dias úteis), contrato de cobrança ativo com os indicadores 175 e 182, chave Pix vinculada pelo
   gerente à negociação de cobrança (para o QR Code) e Net Empresa acessado ao menos uma vez.
2. **Certificado A1 ICP-Brasil de produção** (e-CNPJ A1, de preferência dedicado à integração; razão social + CNPJ no
   CN; validade entre 2 meses e 3 anos). Autoassinado não serve em produção. A parte pública (.cer) é a que se cadastra
   no portal ao gerar a credencial de produção.
3. **Vercel → projeto INTEROS → Settings → Environment Variables (Production)**: `BRADESCO_AMBIENTE` = `producao`,
   `BRADESCO_COBRANCA_CLIENT_ID` e `BRADESCO_COBRANCA_CLIENT_SECRET` (da aplicação de produção da Cobrança com QR
   Code). Recomendado antes de enviar o certificado: `INTEGRATIONS_SECRET_KEY` (chave do cofre). As variáveis do Pix
   (`BRADESCO_PIX_*`) não são necessárias para o boleto. Depois de salvar, **novo deploy**.
4. **Administração › Integrações › Bradesco (Produção)**: enviar o certificado A1 (.pfx e a senha) e salvar os **dados
   do contrato de cobrança** (CNPJ, razão social e endereço do beneficiário, agência, conta de cobrança, carteira,
   espécie, multa, juros, baixa automática e o prazo de emissão — padrão 20 dias antes do vencimento). Opcional: a
   chave Pix, para conferência.
5. **«Testar conexão»** no mesmo painel: o Bradesco tem de aceitar o certificado e a credencial da Cobrança. O item
   "Emissão do boleto pelas cobranças" passa a "Ligada" e o card Cobrança em Integrações, a "Conectado".
6. **Primeiro boleto**: em Financeiro › Cobranças, menu da cobrança → «Emitir no banco» → janela «Emitir boleto no
   banco». Cobrança antiga "aguardando emissão manual" pede a confirmação de que não há boleto dela no Net Empresa (se
   já houver, use «Registrar boleto» em vez de emitir). Conferir o boleto no Net Empresa e o PDF («Boleto em PDF») lido
   pelo app de um banco, sem pagar, antes de enviar ao cliente. [PROPOSTA] o primeiro de valor baixo, para a própria
   empresa, baixado em seguida («Baixar boleto no banco»/cancelar a cobrança), para confirmar o formato (seção 9).
7. Daí em diante: a cobrança nova nasce "emissão agendada" e vai ao banco N dias antes do vencimento (varredura
   `emissao_boletos`); a baixa dos pagamentos vem da conciliação (`conciliacao_bancaria`, de hora em hora no
   horário comercial) ou de «Conferir pagamento no banco». Para voltar ao modo manual, basta trocar
   `BRADESCO_AMBIENTE` (ou tirar a credencial) e fazer novo deploy: os boletos já emitidos continuam válidos no banco.

**Fontes e grau de confiança**

- **Conferido — Manual do Desenvolvedor "mTLS" do Bradesco, v1.0.0 (06/07/2026)**, enviado pelo titular em
  02/12/2026 (os sites do banco bloqueiam o ambiente de desenvolvimento):
  - token: `POST https://openapisandbox.prebanco.com.br/auth/server-mtls/v2/token` (sandbox/homologação) e
    `POST https://openapi.bradesco.com.br/auth/server-mtls/v2/token` (produção); hosts das APIs:
    `https://openapisandbox.prebanco.com.br` e `https://openapi.bradesco.com.br`;
  - corpo `application/x-www-form-urlencoded`: `grant_type=client_credentials`, `client_id`, `client_secret`; o
    certificado do cliente (.crt/.pem + .key) vai no TLS (mTLS);
  - resposta: `{ "access_token": "…", "token_type": "Bearer", "expires_in": 3600 }`; o token vale 1 hora e deve ser
    reaproveitado — criar tokens demais pode levar a bloqueio;
  - certificado: **produção** A1 emitido por uma autoridade certificadora; **homologação** A1 autoassinado; nos dois,
    validade de 2 meses a 3 anos e **razão social + CNPJ no CN**; o certificado precisa ser **o mesmo usado na geração
    da credencial** no portal;
  - erros 401: "SSL with client authentication is required" (certificado diferente do da credencial ou ausente) e
    "The given client credentials were not valid" (Client ID/Secret).
- **Portal Bradesco Developers (prints do titular)**: a API contratada é **"Cobrança com QR code"** (versão 1.8.3,
  20/04/2026, categoria Recebimentos), com Manual do produto, Collection, Visão Geral do Webhook Cobrança, Manual da
  API token (Autenticação - Gerar Token - mTLS) e o guia "Como Gerar sua Credencial".
- **Conferido — padrão da API Pix do Banco Central** (OpenAPI 2.x publicado pelo BCB): `PUT/GET/PATCH /cob/{txid}`,
  `PUT/GET/PATCH /cobv/{txid}`, `GET /pix`, `PUT/GET/DELETE /webhook/{chave}`; OAuth 2.0 (client credentials) com
  mTLS; a resposta da cobrança traz `pixCopiaECola` (o BR Code, até 512 caracteres); situações `ATIVA`, `CONCLUIDA`,
  `REMOVIDA_PELO_USUARIO_RECEBEDOR`, `REMOVIDA_PELO_PSP`; o serviço de webhook do recebedor é protegido por mTLS.
- **Conferido em trecho do manual oficial do Bradesco ("Layout API PIX")**: autenticação OAuth 2.0 *Client
  Credentials* com TLS mútuo (RFC 8705, token vinculado ao certificado); um certificado para homologação e outro para
  produção, ou o mesmo usado em homologação e depois trocado para produção.
- **[NÃO CONFERIDO] — fontes secundárias (guia de ERP, fórum, bibliotecas de terceiros)**, superadas pelo manual
  oficial no que se sobrepõem: o registro de boleto por API precisa ser liberado no convênio pelo gerente.
- **Conferido — Manual da API "Cobrança com QR Code" v1.0.6 (06/11/2026), Collection oficial e "Visão Geral do
  Webhook Cobrança"**, enviados pelo titular em 02/12/2026 — detalhes na seção 9.
- **Conferido — Guia do Usuário do portal Bradesco Developers** (cópia pública; a primeira página é a mesma que o
  titular colou em 02/12/2026) e **página do produto «Cobrança com QR Code» no portal** (prints do titular,
  07/12/2026): a assinatura é **por ambiente e por produto** (Sandbox aprovada na hora; Produção liberada pelo time do
  Bradesco em até 2 dias úteis, se os pré-requisitos estiverem atendidos); depois, a aplicação é registrada nos
  recursos do produto e usa a credencial dela ("Caso não tenha atrelado os recursos na mesma aplicação e credencial,
  você receberá erro 403"); credencial nova leva até 10 minutos para valer e o Client Secret só fica visível por 3
  dias. Pré-requisitos de produção na página do produto: ser cliente pessoa jurídica Bradesco, contrato de cobrança
  ativo **com os indicadores 175 e 182** habilitados e ter acessado o Bradesco Net Empresa pelo menos uma vez.
- Os sites do Bradesco respondem "Access Denied" ao ambiente de desenvolvimento: cada manual oficial é baixado pelo
  titular e anexado à conversa (não é segredo).

---

## 1. Problema

Hoje a cobrança é controlada no INTEROS (coleção `billing`), mas o boleto e o Pix são emitidos fora (no banco) e
registrados à mão («Registrar boleto»: linha digitável, nosso número, PDF); o pagamento também é baixado à mão, com
comprovante. Isso custa digitação repetida, atrasa a baixa (e, com ela, a liberação do contrato, as comissões e a
implantação), abre espaço para erro de linha digitável e valor, e o cliente não recebe um Pix com QR Code gerado
direto pelo INTEROS.

## 2. Objetivo

Emitir boleto registrado e Pix com QR Code no Bradesco a partir das cobranças do INTEROS, saber sozinho quando o
cliente pagou e dar a baixa pelo caminho único que já existe (`registerPayment`, com deduplicação), sem digitação e
sem trocar de sistema. O modo manual continua como plano B: banco fora do ar ou integração desligada nunca impedem a
operação.

## 3. Requisitos funcionais

- **RF1 — Configuração (parte 1)**, em Administração › Integrações › Bradesco: ambiente em uso (lido de
  `BRADESCO_AMBIENTE`), credenciais presentes na Vercel (só os nomes), certificado digital (envio, conferência,
  parte pública para baixar, troca e remoção), chave Pix e uma lista do que falta (✔/✘) com o próximo passo.
- **RF2 — Certificado (parte 1)**: aceita `.pfx`/`.p12` com senha (inclusive os antigos, RC2/3DES, comuns nos A1)
  ou o par `.crt`/`.pem` + `.key`; confere a senha, a chave correspondente ao certificado, o tamanho da chave e a
  validade; mostra titular, CNPJ (quando consta), emissor, validade e impressão digital; oferece a **parte pública**
  (`.pem`) para cadastrar no Bradesco. A chave privada e a senha nunca voltam para a tela.
- **RF3 — Chave Pix (parte 1)**: CPF, CNPJ, e-mail, telefone ou aleatória, validada e normalizada no formato do DICT.
- **RF4 — Testar conexão (parte 2)**: pede o token do Pix e o da Cobrança com o certificado e faz uma consulta só de
  leitura; mostra o resultado por API, sem nenhum segredo.
- **RF5 — Pix (parte 2)**: a cobrança de um contrato com forma de pagamento Pix é criada no Bradesco N dias antes do
  vencimento (desde a 2b-2c-1 nada vai ao banco na geração das cobranças — RF10) e guarda o copia e cola e o QR Code
  na cobrança, que aparecem no
  painel da cobrança, no e-mail/WhatsApp de cobrança e na 2ª via. [PROPOSTA] cobrança com vencimento (`cobv`) para
  mensalidades e adesão; imediata (`cob`) para venda simples (certificados), que é paga na hora.
- **RF6 — Boleto com QR Code (parte 2b)**: registra o boleto híbrido no contrato de cobrança e guarda nosso número,
  linha digitável, código de barras, TXID e o Pix copia e cola. A API não devolve PDF (`cformaEmisPplta` "02" =
  cliente emite): o INTEROS gera o PDF do boleto com o QR Code — «Boleto em PDF» no menu da cobrança (2b-2d-1, RN13)
  e «Abrir boleto (PDF)» no Portal do Cliente (2b-2d-2a); nas mensagens de cobrança, o link do PDF (`{linkBoleto}`) e o
  PDF anexo no e-mail enviado pelo INTEROS (2b-2d-2b). Na
  2b-1, «Emitir boleto de teste» (homologação) mostra o resultado no painel.
- **RF7 — Baixa automática (partes 2 e 3)**: consulta no banco das cobranças abertas emitidas nele e baixa com
  `registerPayment(source: "conciliacao" | "provedor")`, deduplicada em `payment_events`; «Conferir pagamento no
  banco» no menu da cobrança (2b-2c-2b: `checkBankPayment`, a mesma baixa, em nome de quem conferiu). Na 2b-2b
  ficaram prontos, sem ligar: a consulta de um boleto (`getBradescoChargeDetail`) e
  a lista dos boletos pagos num período (`listBradescoPayments`), com o nosso número como id do pagamento. Na
  2b-2c-2a, a varredura `conciliacao_bancaria` dá baixa pela lista de pagos (`listBradescoProviderPayments`,
  no `listPayments` do provedor de cobrança), com as regras do valor pago e da cobrança cancelada (RN12). Na 2b-2d-3,
  a conciliação e «Conferir pagamento» também tiram da cobrança em aberto o boleto que o banco baixou (RN14).
- **RF8 — Cancelamento (partes 2 e 3)**: cancelar a cobrança ou o contrato no INTEROS cancela no banco
  (`cancelChargeAtProvider`, que já existe); falha do banco não impede o cancelamento local (fica em nota). Na 2b-2b
  fica pronta, sem ligar, a baixa do boleto (`cancelBradescoCharge`, código 57), que confere pela consulta quando o
  banco não confirma e **avisa quando o cliente já pagou** (aí não se cancela: dá-se a baixa pelo pagamento). Na
  2b-2c-2c, `cancelChargeAtProvider` devolve esse aviso em `alreadyPaid` e quem chama não cancela a cobrança: o
  cancelamento da cobrança é recusado ("A cobrança não foi cancelada: … Use «Conferir pagamento no banco» para dar a
  baixa."); o do contrato e o aditivo seguem, mas deixam essa cobrança em aberto, com nota e aviso ao Financeiro
  (`recordKeptPaidBilling`).
- **RF9 — Avisos**: certificado vencendo (30, 15 e 7 dias) e falhas de emissão (nota no contrato + aviso ao
  Financeiro, como já acontece com falha de provedor).
- **RF10 — Emissão no banco pela cobrança gravada (2b-2c-1)**: com o provedor de cobrança conectado, a cobrança nasce
  "emissão agendada" (`chargeStatus: "emissao_agendada"`); sem ele, "aguardando emissão manual", como antes. O boleto
  vai ao banco **N dias antes do vencimento** (padrão 20, de 1 a 60, em Administração › Integrações › Bradesco, nos
  dados da cobrança), pela varredura `emissao_boletos`, as que vencem antes primeiro. No menu da cobrança:
  - **«Emitir no banco»**: emite na hora (cobrança dentro ou fora da janela); também a antiga "aguardando emissão
    manual", com a confirmação "Conferi no Net Empresa: não há boleto desta cobrança" (exigida também no servidor);
  - **«Voltar para a emissão automática»** (29/12/2026): na cobrança em aberto "aguardando emissão manual" (por
    exemplo, gerada antes de o banco estar conectado), sem boleto e que vence depois de amanhã, depois de conferir no
    Net Empresa que não há boleto dela (confirmação obrigatória, também no servidor), ela volta para "emissão
    agendada": a varredura a registra no prazo configurado antes do vencimento (ou na próxima rodada, se já estiver
    nesse prazo) e o boleto aparece sozinho no Portal do Cliente. Nada vai ao banco na hora. Não voltam: a que vence
    hoje ou amanhã (o banco recusa boleto que vence no dia da emissão; amanhã → «Emitir no banco» agora), a com recusa
    do banco e a com boleto baixado pelo banco (pedem «Emitir no banco»). Também em lote, na tela Cobranças (mesma
    prévia do «Emitir no banco», com a regra acima e as pendências de cadastro; o botão aparece quando há alguma
    marcada que pode voltar). A que já está na rotina vai para o fim da fila do «Marcar 100 prontas»: a rodada seguinte
    marca outras;
  - **«Liberar nova emissão»**: na cobrança com a emissão em dúvida, depois de conferir no Net Empresa que o boleto
    **não** existe (confirmação obrigatória); se existe, o caminho é «Achei o boleto no banco» (abaixo);
  - **«Achei o boleto no banco»** (2b-2c-2d-1): na cobrança com a emissão em dúvida, o Financeiro informa o nosso
    número do boleto achado no Net Empresa (pelo seu número). O INTEROS consulta o boleto e confere com a cobrança: o
    seu número (contrato + parcela — sem ele, o boleto de outra cobrança com o mesmo valor e vencimento passaria; vem
    do campo `snumero` da consulta, [NÃO CONFERIDO] com um boleto real), o valor, o vencimento, o código de barras
    (dígito, agência, conta e carteira do contrato de cobrança) e o Pix. Conferido, o boleto é ligado à cobrança como
    se a emissão tivesse respondido (nosso número, linha digitável, Pix; a data de emissão é a da tentativa que ficou
    em dúvida), a dúvida acaba e a conciliação passa a cuidar dele; se o banco já o mostra pago, a baixa sai na
    hora, pelas regras D-a e D-b, em nome de quem informou. Não confere, está baixado no banco, ou o nosso número já
    está ligado a outra cobrança: recusa com o motivo, e a cobrança fica como estava (boleto baixado no banco: a
    mensagem aponta «Liberar nova emissão»). «Registrar boleto» continua para o boleto emitido à mão, fora do INTEROS —
    esse não entra na conciliação automática;
  - **«Resolver boleto a conferir»** (2b-2c-2d-2): na cobrança em aberto com o boleto registrado, mas com diferenças, a
    janela mostra o que não conferiu e oferece:
    - **«Conferir de novo»**: consulta o boleto no banco pelo nosso número da cobrança e refaz a conferência do
      «Achei o boleto no banco» (seu número, valor, vencimento, código de barras e Pix). Passou → os dados do boleto
      entram na cobrança e ele fica liberado para envio; não passou → continua a conferir, com as diferenças de agora;
      já pago no banco → a baixa sai na hora (regras D-a e D-b), com ou sem diferenças — o boleto foi registrado pelo
      INTEROS para esta cobrança e a conciliação também o baixaria;
    - **«Baixar no banco»** (com a confirmação "Quero baixar este boleto no banco: o cliente não poderá mais
      pagá-lo"): pede a baixa 57 ao banco. Baixado → o boleto sai da cobrança, que fica "aguardando emissão manual",
      sem boleto, até o Financeiro corrigir a causa e usar «Emitir no banco» — o INTEROS não emite outro sozinho
      (**decisão D-c do titular em 10/12/2026: "Esperar o Financeiro"**; emitir de novo sozinho repetiria a mesma
      diferença enquanto a causa não for corrigida). Com o vencimento já passado o banco não registra boleto novo: a
      mensagem pede para combinar o pagamento com o cliente ou emitir um boleto novo no Net Empresa e usar «Registrar
      boleto». Já pago → recusa e aponta «Conferir de novo», que dá a baixa; o banco não baixou → recusa com o motivo;
      nos dois casos nada muda;
  - **«Baixar boleto no banco»** (2b-2c-2d-2): na cobrança cancelada ou paga enquanto o boleto era registrado (selo
    "Boleto a baixar"), a mesma baixa: a cobrança não muda e só a marca some — o nosso número fica, para a conciliação
    achar a cobrança se o cliente pagar mesmo assim (D-b ou aviso de pagamento em dobro). Boleto já pago → não há o
    que baixar: a marca some e a conciliação trata o pagamento;
  - enquanto o boleto está a conferir, «Enviar boleto» e «2ª via do boleto» ficam bloqueados ("confira antes") e
    «Registrar/Atualizar boleto» não aparece para o boleto emitido pelo INTEROS (ele vem do banco);
  - selo da cobrança: "Boleto agendado", "Emitindo no banco", "Banco recusou", "Emissão em dúvida", "Boleto a
    conferir", "Boleto baixado pelo banco" (2b-2d-3, RN14; no lugar de "Sem boleto") ou, na cobrança cancelada ou paga,
    "Boleto a baixar".

## 4. Regras de negócio

- **RN1 — Um ambiente por implantação**: `BRADESCO_AMBIENTE` = `homologacao` ou `producao` (aceita com acento e em
  maiúsculas). Certificado e chave Pix são guardados **por ambiente**: trocar o ambiente não mistura os dados. O contrato de
  cobrança (agência, conta, carteira e regras do boleto) só existe em produção: o sandbox responde pelos dados de
  teste do banco.
  Produção com `homologacao` mostra o aviso "cobranças de teste" no painel.
- **RN2 — Certificado obrigatório**: toda chamada usa mTLS. Sem certificado válido no ambiente em uso, o Bradesco
  fica "Verificar" e o modo manual segue.
- **RN3 — Certificado aceito** (manual mTLS): RSA de 2048 bits ou mais; dentro da validade; chave privada
  correspondente ao certificado; validade total de 2 meses a 3 anos; razão social + CNPJ no CN; em produção, emitido
  por autoridade certificadora (autoassinado só em homologação). O leitor recusa o que impede o TLS (senha, chave,
  validade, tamanho); as regras do banco aparecem como "atenção" no painel (quem recusa é o banco).
- **RN3a — Mesmo certificado da credencial**: a credencial (Client ID/Secret) é gerada no portal com a parte pública
  do certificado; trocar o certificado no INTEROS exige gerar a credencial de novo. O «Testar conexão» confirma.
- **RN3b — Certificado gerado pelo INTEROS (só homologação)**: RSA 2048, uso de cliente TLS, CN "RAZÃO SOCIAL:CNPJ"
  (até 64 caracteres), validade de 3 a 36 meses; a chave nunca sai do servidor. Para quem não tem o arquivo nem um
  computador com openssl.
- **RN3c — Token**: reaproveitado enquanto vale (memória da instância + cifrado no documento, por API e pelo
  certificado); renovado 2 minutos antes do vencimento; certificado novo descarta os tokens. «Testar conexão» pede
  tokens novos, no máximo a cada 30 segundos.
- **RN4 — Chave Pix**: formatos do DICT — CPF e CNPJ só dígitos (com dígito verificador válido), e-mail em minúsculas
  (até 77 caracteres), telefone `+55` + DDD + número, aleatória no formato UUID. A chave precisa ser da conta
  Bradesco (o banco recusa a cobrança se não for).
- **RN5 — Nunca simula emissão (D20)**: só emite quando o adaptador está implementado e conectado
  (`isConnected("cobranca")`); sem isso, "aguardando emissão manual", como hoje.
- **RN6 — Idempotência**: o `txid` do Pix (26 a 35 caracteres `[a-zA-Z0-9]`, padrão BCB) é derivado do id da
  cobrança; repetir a emissão não duplica a cobrança no banco. **Boleto**: o nosso número é gerado pelo banco
  (`ctitloCobrCdent` 0), então o banco não barra um segundo registro da mesma cobrança — a proteção fica no INTEROS:
  um boleto por cobrança (não emite outro para a cobrança já emitida, com emissão anterior em dúvida ou com boleto
  registrado à mão, nem que seja só o PDF), a cobrança criada antes de emitir (2b-2c) e o registro sem resposta
  conclusiva nunca repetido sem conferir (seção 5). O "seu número"
  (campo livre do beneficiário, até 25) é o contrato + tipo e parcela — ex. `CT-2026-0001-M3` (mensalidade 3), `-A1`
  (adesão), `-H1` (hardware), `-S1` (serviço) — e acha o boleto no Net Empresa.
- **RN7 — Valor e encargos**: o valor é o da cobrança. Multa, juros e desconto seguem as regras do convênio,
  configuradas uma vez [DÚVIDA: valores a informar pelo titular].
- **RN8 — Baixa só com confirmação do banco**: Pix `CONCLUIDA` com o pagamento em `pix[]` (valor e horário); boleto
  liquidado. Recebido a menor que a tolerância vira pendência (`partialPaidAmount`), regra que já existe — **menos no
  boleto do Bradesco**, que não aceita pagamento parcial: nele vale a regra do valor pago (D-a, RN12).
- **RN9 — Segredos**: Client ID e Client Secret na Vercel; certificado e senha no cofre do INTEROS (AES-256-GCM).
  Nada disso vai para o navegador, para logs ou para o chat.
- **RN10 — Dados do boleto (2b-2a)**: emissão só em produção. Pagador pelo cadastro do cliente: razão social (sem
  ela, o nome fantasia), CPF/CNPJ válido, logradouro, número (só os dígitos, porque o campo do banco é numérico;
  "S/N" vai 0), complemento, bairro, cidade, UF e CEP com 8 dígitos. [PROPOSTA] o e-mail do cliente **não** vai ao
  banco (campo opcional): quem manda o boleto é o INTEROS, que respeita a preferência de contato do cliente, e assim
  não chega e-mail repetido do banco. Vencimento **depois** da data de emissão (o manual recusa "vencimento menor ou
  igual à emissão") e até **3 anos** (limite do boleto com QR Code, FAQ do manual). Valor em centavos, sem erro de
  arredondamento. Multa, juros e baixa por decurso vêm dos dados do contrato de cobrança.
- **RN11 — Emissão (2b-2c-1)**:
  - **janela**: decisão do titular em 09/12/2026, "20 dias antes (Recomendado)" — o 1º lembrete da régua (15 dias
    antes, WhatsApp) já leva `{linhaDigitavel}` e `{linkBoleto}`, então o boleto precisa existir antes dele;
  - **uma emissão por vez**: a cobrança é reservada (`emissionClaimedAt`) numa transação antes da chamada ao banco;
    a chamada fica fora da transação; o resultado é gravado numa segunda transação, que relê a cobrança. Reserva com
    mais de 5 minutos é de uma tentativa que morreu no meio e **pode** ter registrado o boleto: vira dúvida;
  - **recusa** (nada registrado): fica o motivo (`emissionError`); a varredura tenta de novo **só no dia seguinte**
    (o motivo costuma pedir correção no cadastro) e «Emitir no banco» tenta na hora; aviso ao Financeiro uma vez por
    mensagem, na emissão automática (muitas recusas na mesma rodada: um aviso só, RN15);
  - **dúvida** (sem resposta conclusiva ou tentativa interrompida): `emissionUncertain` e "desconhecido"; nada é
    reenviado sozinho;
  - **a conferir**: o banco registrou, mas a conferência do INTEROS achou diferença, ou a cobrança foi cancelada ou
    paga durante a emissão — fica `emissionProblems` (com "peça a baixa do boleto (nosso número …) — «Baixar boleto
    no banco», no menu da cobrança" quando é o caso) e o boleto não vai ao cliente. Sai do "a conferir" por «Conferir
    de novo» (passou), «Baixar no banco» ou pelo pagamento do próprio boleto informado pelo banco (conciliação ou
    consulta: `registerPayment` de origem automática apaga a marca; o pagamento registrado à mão, não — o boleto
    continua vivo no banco e fica "a baixar") (2b-2c-2d-2);
  - **vencida sem boleto**: a cobrança agendada cujo vencimento passou volta para "aguardando emissão manual", com
    nota e aviso (o banco não registra boleto vencido; muitas na mesma rodada: um aviso só, RN15);
  - **durante uma emissão**, cancelar a cobrança e «Registrar boleto» são recusados ("aguarde um instante");
  - **prazo da rodada**: até 3 emissões ao mesmo tempo; a varredura para de começar emissões 25 s antes do prazo da
    rodada (240 s em `/api/cron/banco` e nas telas Cobranças e Contas a receber; 45 s na rodada geral das 6h) e as que
    sobram ficam para a próxima; as rotas e as telas têm 300 s, para a emissão que começou terminar (cortada no meio,
    viraria dúvida).
- **RN12 — Baixa pela conciliação (2b-2c-2a e 2b-2d-4; decisões do titular em 10/12/2026)**
  (`src/server/finance/bank-payments.ts`, regras puras em `src/domain/bank-payment.ts`):
  - **lista de pagos**: a varredura roda de hora em hora, das 5h30 às 18h30 de Brasília, e lê os boletos pagos **até
    ontem** (o banco mostra o pagamento no dia útil seguinte), em fatias de até 10 dias. O que já foi lido por inteiro
    fica marcado na setting `conciliacao_banco` (`src/server/finance/bank-payments-state.ts`): a rodada seguinte
    continua dali, relendo os últimos 7 dias. Sem a marca, lê **desde o dia da emissão do boleto em aberto mais
    antigo**, no mínimo 7 e no máximo 60 dias atrás (o limite do banco). A marca só avança com a fatia completa e
    todas as baixas dela feitas: rodada que para no prazo, erro ou queda no meio não perdem pagamento;
  - **consulta um a um, só como reserva**: todos os boletos em aberto quando a lista falha; com a lista, só o emitido
    antes do que ela alcança e o vencido que o banco pode ter baixado (RN14). Quatro ao mesmo tempo, nunca dois do
    mesmo cliente; cada boleto no máximo uma vez por dia (`boleto.checkedAt`), os que estão há mais tempo sem conferir
    primeiro; o que não couber no prazo fica para a próxima rodada. Sem resposta nenhuma em 8 consultas, a rodada
    desiste: é o banco que está fora;
  - **quando falha**: o motivo aparece no resumo da varredura em /admin/automacoes ("lista do banco falhou: …") e, com
    24 h de falha, o gestor do Financeiro e os administradores recebem um aviso, um por falha, com o motivo e o que
    acontece com as baixas enquanto isso;
  - **o mesmo pagamento não baixa duas vezes**: o id do pagamento é o nosso número, o mesmo na lista e na consulta
    (`payment_events`);
  - **valor pago (D-a, "Dar baixa e avisar")**: o boleto não aceita pagamento parcial, então o valor pago aceito vai
    do valor do boleto menos a tolerância (`financeiro_baixa`, padrão R$ 1,00) até o valor com a multa e os juros do
    atraso, mais a tolerância (multa e juros do contrato de cobrança; juros do dia = valor × juros ao mês ÷ 30,
    contados desde o vencimento — limite folgado, porque no boleto eles só começam depois dos dias de "Multa e juros
    a partir de"). Dentro da faixa, baixa com o valor pago. Fora dela (como os R$ 1,50 do
    boleto de R$ 150,00 no simulador), baixa **com o valor da cobrança** — o cliente que pagou não é cobrado de novo —
    e o Financeiro recebe o aviso "Valor pago diferente do boleto" com os dois valores, também em nota na cobrança.
    Sem o valor, baixa com o valor da cobrança;
  - **cobrança cancelada no INTEROS e paga no banco (D-b, "Só avisar o Financeiro")**: a cobrança continua cancelada
    (nada é reativado sozinho); o Financeiro recebe um aviso crítico, uma vez, com o valor, a data e o nosso número,
    para decidir entre devolver o dinheiro e reativar a cobrança;
  - **cobrança já paga por outro caminho** (registro manual, por exemplo um Pix): aviso de "Possível pagamento em
    dobro", uma vez — se foram dois pagamentos, devolve-se um;
  - **boleto pago que não é de cobrança do INTEROS** (emitido à mão no Net Empresa): só conta no resumo da varredura;
  - **falha no meio**: o pagamento cuja tentativa terminou em erro, ou parou no meio (reserva sem resultado há mais de
    10 minutos), é refeito na varredura seguinte — antes ficava "já processado" para sempre e o cliente que pagou
    continuava devedor; a transação da baixa impede a baixa em dobro.
- **RN13 — PDF do boleto (2b-2d-1)** (regras puras e conferência em `src/domain/boleto-print.ts`; desenho em
  `src/server/finance/boleto-pdf.ts`, com pdfkit e qrcode, que o INTEROS já usava):
  - **só do boleto emitido pelo INTEROS no banco** (`hasPrintableBoleto`): cobrança nem paga nem cancelada, provedor
    Bradesco, com nosso número, linha digitável e código de barras, e sem "a conferir". O boleto registrado à mão
    (emitido no Net Empresa) não ganha o botão: o PDF dele é o do banco, anexado ao registrá-lo;
  - **gerado na hora, nada é gravado**: os dados vêm da cobrança, do contrato, do cadastro do cliente e do contrato de
    cobrança no momento do clique; o PDF não vai ao banco (ao cliente, pelo Portal do Cliente: ver abaixo);
  - **conferido antes de desenhar**: a linha digitável e o código de barras gravados precisam ser o mesmo boleto, e o
    boleto passa de novo pela conferência da emissão (`boletoRegistrationIssues`: dígitos, fator de vencimento, valor,
    agência, conta e carteira do contrato de cobrança de agora; CRC e valor do Pix). Não conferiu → não sai PDF, e a
    mensagem diz o quê (por exemplo, conta trocada nos dados da cobrança depois da emissão);
  - **layout** (uma página A4): em cima o recibo do pagador — beneficiário, agência/código, vencimento, nosso número,
    valor, pagador, número do documento ("seu número" = contrato + parcela), "Referente a" (parcela e contrato), linha
    digitável e o bloco do Pix (QR Code, copia e cola e como pagar); linha de corte; embaixo a ficha de compensação —
    banco 237-2, linha digitável, local de pagamento, vencimento, beneficiário (razão social, CNPJ e endereço),
    agência/código do beneficiário, nosso número com dígito, data do documento, espécie "DS", aceite "N" (o mesmo do
    pedido ao banco), data de processamento, carteira, "R$", valor, instruções, pagador com CPF/CNPJ e endereço,
    "Sacador / Avalista" e o código de barras. [NÃO CONFERIDO] o modelo da FEBRABAN e o manual de layout do Bradesco: a
    ordem e os nomes seguem a ficha de compensação de uso geral; os valores conferem com o boleto do exemplo do manual
    (linha digitável, código de barras, nosso número 46576895814, agência 3861, conta 0041000, carteira 09);
  - **texto sempre dentro da caixa** (`src/domain/text-fit.ts`): o valor que não cabe numa linha quebra na vírgula ou no
    " · " (sem partir o nome da cidade ou o CNPJ), e a linha do recibo cresce para duas linhas; se ainda não couber, a
    letra diminui até 6,4 pt e só então o texto é cortado com reticências. O Pix copia e cola sai numa linha só, na
    largura da página, para ser copiado do PDF sem quebra no meio. O teste (`tests/finance/boleto-print.test.ts`) lê o
    PDF e acusa texto que passa da borda ou fica por cima de outro;
  - **nosso número com dígito**: módulo 11, pesos de 2 a 7 da direita para a esquerda sobre a carteira (2 dígitos) e
    o nosso número (11); resto 0 → "0", resto 1 → "P", senão 11 − resto — conferido com os 4 pares de nosso número e
    dígito da Collection oficial (`tests/integrations/bradesco-titulos.test.ts`);
  - **código de barras**: Interleaved 2 of 5 (ITF) dos 44 dígitos, barra fina de 0,254 mm, larga 3 vezes a fina,
    13 mm de altura, 5 mm em branco antes da primeira barra e espaço livre depois da última — [NÃO CONFERIDO] as
    medidas no documento da FEBRABAN.
    Conferido no ambiente de desenvolvimento: um leitor de código de barras (zbar) leu do PDF impresso em 150, 200 e
    300 dpi o código de barras e o QR Code do Pix, iguais aos gravados. Conferido também com o primeiro boleto de
    produção (25/12/2026): código de barras lido do PDF igual à linha digitável, com os dígitos, o vencimento, o valor,
    a agência, a conta e a carteira certos; e a cobrança Pix do QR Code, lida no endereço do banco, ativa, com o mesmo
    valor, vencimento, beneficiário e pagador;
  - **instruções**: multa, juros ("a partir de N dias após o vencimento" quando N > 1) e "Não receber após N dias do
    vencimento" vêm dos dados do contrato de cobrança **de agora** — a mesma convenção da conciliação (RN12). Se esses
    dados mudarem depois da emissão, o texto do PDF muda e o boleto registrado no banco não. [PROPOSTA] guardar as
    regras na cobrança na hora da emissão, se isso fizer falta;
  - **beneficiário**: razão social e endereço (com cidade, UF e CEP) informados nos dados do contrato de cobrança — o
    banco não os devolve; o formulário sugere a razão social do certificado. Agência e conta saem como informadas, sem
    dígito — [NÃO CONFERIDO] se o banco exige o dígito da conta em "Agência/Código do beneficiário";
  - **local de pagamento**: "Pagável em qualquer banco ou correspondente bancário" [PROPOSTA: texto do INTEROS; o
    gerente pode pedir outro];
  - **quem pode**: a mesma regra da «2ª via do boleto» (seção `financeiro.cobrancas.boleto.ver` e acesso ao contrato)
    mais «Visualizar valores» (o boleto mostra o valor);
  - [DÚVIDA] para o gerente: se o banco precisa aprovar (homologar) o boleto impresso pelo cliente no contrato com
    "cliente emite" (`cformaEmisPplta` "02"). Dá para mostrar um PDF de exemplo. [PROPOSTA] no primeiro boleto real
    (2b-2c-3), ler o PDF com o app de um banco, sem pagar, para conferir o código de barras e o QR Code;
  - **no Portal do Cliente (2b-2d-2a)**: a cobrança em aberto ou vencida com boleto emitido pelo INTEROS ganha «Abrir
    boleto (PDF)», ao lado da linha digitável e do Pix, que continuam. O link é `/portal/<token>/boleto/<nosso número>`:
    o mesmo token da página e o nosso número de 11 dígitos impresso no boleto — não a chave posicional (b1, b2…), que
    muda quando outra cobrança é paga, para o mesmo link poder ir numa mensagem (2b-2d-2b). A rota valida o token sem
    registrar acesso, procura o boleto só entre as cobranças do cliente dono do link e gera o PDF na hora, com a mesma
    conferência e o mesmo nome de arquivo da tela interna. Respostas: link inexistente, revogado ou expirado, cliente
    removido ou nosso número malformado → a mesma resposta genérica da página ("Link inválido ou expirado"); o link
    vale, mas o boleto não (cobrança paga ou cancelada, boleto substituído, a conferir ou de outro cliente) → vai para a
    página do portal, que mostra a situação de agora; o boleto vale, mas o PDF não sai (dados do contrato de cobrança
    incompletos, conferência que não passa) → aviso para usar a linha digitável ou o Pix do portal, e o motivo só no log
    do servidor (sem o token). Quem pode: quem tem o link do portal (público, sem login, como a página e a nota);
  - **nas mensagens de cobrança (2b-2d-2b)**: o `{linkBoleto}` do boleto emitido pelo INTEROS (a mesma regra do
    portal: `hasPrintableBoleto` e sem PDF anexado ao boleto) vira "Boleto (PDF): <link>", com o endereço do PDF no
    Portal do Cliente — `/portal/<token>/boleto/<nosso número>` de um link **novo** do portal criado no envio (origem
    "mensagem", 30 dias), o mesmo que serve ao `{linkPortal}` da mensagem (um link por envio). O e-mail enviado pelo
    INTEROS que leva o boleto («Enviar boleto», «2ª via» ou texto com `{linkBoleto}`) vai com o PDF anexo, gerado na
    hora como na tela; o envio manual (wa.me, mailto) leva só o link. Quem recebe o link do boleto abre também o portal
    (é o mesmo token): o mesmo público do `{linkPortal}`, o contato de cobrança do cliente.
- **RN14 — Boleto baixado pelo banco (2b-2d-3; decisão do titular em 11/12/2026: depois que o banco cancelar o boleto
  vencido, parar de mandar o PDF e mostrar «Pedir 2ª via» ao cliente)** (`dropWrittenOffBoleto` e
  `rememberPaymentDeadline` em `src/server/finance/bank-emission.ts`; regras puras em `src/domain/billing-emission.ts`):
  - **quando**: a consulta do boleto de uma cobrança em aberto ou vencida o mostra baixado no banco (situações 11, 52,
    53, 54, 55, 57 e 98; a 53, "baixado por decurso de prazo", é a do prazo para pagar que terminou). Só a resposta do
    banco tira o boleto da cobrança: a data-limite guardada decide apenas quando consultar;
  - **o que muda**: o boleto sai da cobrança (provedor, nosso número, linha digitável, código de barras, Pix e link) e
    vai para o histórico `writtenOffBoletos` (nosso número, situação no banco, data da baixa, data-limite e quando
    saiu); a cobrança fica "aguardando emissão manual" — o INTEROS não emite outro sozinho, como na D-c; o Financeiro
    recebe um aviso, uma vez, e o evento entra no histórico da cobrança;
  - **para o cliente**: sem boleto na cobrança, nada mais leva aquele boleto — «Enviar boleto» e «2ª via do boleto»
    ficam bloqueados ("registre antes"), o `{linkBoleto}` e a `{linhaDigitavel}` dos marcos da régua saem do texto, o
    e-mail não leva o PDF e «Boleto em PDF» some do menu. No Portal do Cliente, a cobrança mostra "O prazo para pagar o
    boleto desta cobrança terminou em dd/mm/aaaa: ele não pode mais ser pago. Peça a 2ª via." (baixa por outro motivo:
    "O boleto desta cobrança foi cancelado no banco e não pode mais ser pago. Peça a 2ª via.") e «Solicitar 2ª via pelo
    WhatsApp», com o número de cobrança das configurações (sem ele: "Fale com o Financeiro da Intercert para receber a
    2ª via."). O link do PDF numa mensagem antiga leva à página do portal;
  - **para o Financeiro**: o selo da cobrança vira "Boleto baixado pelo banco" (a dica traz o nosso número, a situação
    no banco e a data-limite). Para cobrar: com o vencimento passado o banco não registra boleto vencido — combinar o
    pagamento com o cliente ou emitir um boleto novo no Net Empresa e usar «Registrar boleto»; antes do vencimento (uma
    baixa pedida no Net Empresa, por exemplo), «Emitir no banco» ou «Registrar boleto»;
  - **quando o INTEROS consulta** (sem consultar todo boleto vencido todo dia): a conciliação consulta um a um o boleto
    vencido enquanto a data-limite para pagamento não é conhecida ou depois que ela passou. A consulta do boleto ainda
    em aberto guarda a data-limite que o banco informa (`dataLimitePgt`, gravada em `boleto.paymentDeadline`), e ele só
    volta a ser consultado depois dela. Ordem, ritmo e prazo da rodada: os da consulta um a um (RN12). «Conferir
    pagamento» consulta na hora e faz o mesmo;
  - **pagamento atrasado**: se a lista de pagos ainda trouxer um pagamento do boleto que saiu da cobrança, a
    conciliação acha a cobrança pelo nosso número do histórico e dá a baixa como sempre (RN12);
  - [NÃO CONFERIDO] num boleto real: o significado exato de `dataLimitePgt` na consulta (no exemplo do manual, 21 dias
    depois do vencimento, com `qtdDiasDecurPrz` 0 — parece ser o decurso de prazo do contrato de cobrança) e quantos
    dias depois da data-limite o banco baixa o boleto (situação 53). O `dataLimitePgt10` da resposta do registro não é
    usado: no exemplo do manual ele repete o vencimento mesmo com 99 dias de decurso. Pela página de dúvidas do manual,
    o Pix do QR Code fica em aberto no máximo 60 dias depois do vencimento, mesmo que o prazo do boleto seja maior.
- **RN15 — Aviso agrupado (2b-2d-4)**: vale para a cobrança que venceu sem pagamento, o boleto recusado na emissão
  automática e a cobrança que venceu sem boleto. Até 5 na mesma rodada, um aviso por cobrança, como sempre; mais que
  isso, um aviso só por pessoa ("1.067 cobranças venceram sem pagamento", com o total em reais e o link da lista
  filtrada; na recusa, os motivos mais comuns). O gestor do Financeiro recebe o número inteiro; quem responde pelo
  contrato e o vendedor do cliente, só as suas. A linha do tempo do cliente, a nota na cobrança e as automações continuam
  por cobrança. Emissão em dúvida e boleto a conferir seguem sempre um a um: cada um pede uma decisão.
- **RN16 — Quando o boleto vencido é dado como não pago (2b-2d-4)**: o banco mostra o pagamento no dia útil seguinte, e o
  vencimento em dia sem banco ainda se paga no dia útil seguinte (calendário bancário de
  `src/domain/partners/bank-calendar.ts`). Por isso a cobrança com boleto do banco só é marcada vencida, avisada, contada
  na saúde do cliente e levada às automações e aos processos no dia seguinte ao dia útil em que os pagamentos do
  vencimento aparecem (`unpaidSince`): vencimento na terça 05/01, marca na quinta 07/01. Nas telas e no portal ela já
  aparece vencida no dia 06. A cobrança sem boleto do banco segue marcada no dia seguinte ao vencimento.

## 5. Casos especiais

- `.pfx` antigo (RC2-40/3DES): o Node 22 recusa ("Unsupported PKCS12 PFX data"); a leitura usa `node-forge` e
  entrega ao TLS a chave e o certificado em PEM.
- Senha errada; arquivo que não é certificado; `.pfx` sem chave privada; chave que não corresponde ao certificado;
  certificado vencido ou que ainda não vale; chave menor que 2048 bits: recusa com mensagem clara, nada é gravado.
- Arquivo com a cadeia (intermediárias): guardada junto e enviada no TLS.
- Troca de `SESSION_COOKIE_SECRET` (sem `INTEGRATIONS_SECRET_KEY`) ou da própria `INTEGRATIONS_SECRET_KEY`: o
  certificado gravado não abre mais; o painel pede para enviar de novo.
- Recusa do banco na emissão (dado inválido, contrato) ou banco fora do ar antes de a conexão abrir (nada enviado): a
  cobrança continua agendada, com o motivo do banco (selo "Banco recusou"), nota e, na emissão automática, aviso ao
  Financeiro; a varredura tenta de novo no dia seguinte e «Emitir no banco» tenta na hora, depois de corrigir
  (2b-2c-1).
- **Sem resposta conclusiva** (a conexão caiu depois do envio, erro 5xx do banco, resposta de sucesso sem o boleto): o
  boleto **pode** ter sido registrado. O INTEROS não repete sozinho — outra tentativa poderia registrar o boleto em
  dobro, porque o nosso número é do banco (RN6). A cobrança fica "desconhecido" com aviso ao Financeiro para conferir
  no Net Empresa pelo "seu número" (2b-2a: `ChargeUncertainError`; desde a 2b-2c-1: selo "Emissão em dúvida", nota e
  aviso crítico; conferido, «Achei o boleto no banco» se o boleto existe — desde a 2b-2c-2d-1; antes, «Registrar
  boleto» — ou «Liberar nova emissão» se não existe). Para saber
  se a conexão abriu, cada chamada usa conexão própria (sem reaproveitar).
- **Tentativa interrompida (2b-2c-1)**: a função caiu no meio da chamada ao banco (reserva com mais de 5 minutos): a
  mesma dúvida, com a mensagem "a tentativa parou no meio", a parcela, o contrato, o vencimento e o valor para achar
  o boleto no Net Empresa. Vale em qualquer situação da cobrança (cancelada no meio também pode ter boleto).
- Boleto registrado que não passa na conferência do INTEROS (DV, vencimento, valor, nosso número, **agência, conta e
  carteira do contrato** no código de barras — o dinheiro cai na conta certa —; CRC e valor do Pix), ou cuja própria
  conferência falha (resposta fora do formato; nunca vira recusa, que seria emitida de novo): não vai ao
  cliente — volta sem os dados do boleto, com o nosso número e o que não conferiu, para o Financeiro conferir no Net
  Empresa (2b-2a; desde a 2b-2c-1: selo "Boleto a conferir", nota e aviso crítico ao Financeiro; desde a 2b-2c-2d-2:
  «Resolver boleto a conferir» — «Conferir de novo» depois de corrigir no banco, ou «Baixar no banco» e, corrigida a
  causa, «Emitir no banco»).
- **Cobrança cancelada ou paga enquanto o boleto era registrado (2b-2c-1)**: o resultado do banco é gravado com o
  pedido "peça a baixa do boleto (nosso número …) — «Baixar boleto no banco», no menu da cobrança — para o cliente não
  pagar de novo" (selo "Boleto a baixar" desde a 2b-2c-2d-2).
- **Cobranças antigas "aguardando emissão manual" (2b-2c-1)**: não entram na emissão automática (o boleto pode ter sido
  emitido à mão no Net Empresa sem registro no INTEROS); «Emitir no banco» emite com a confirmação de que não há
  boleto. Desde a 2b-2c-3, com o Bradesco ligado em produção, o botão aparece nelas (a janela «Emitir boleto no banco»
  pede a confirmação), uma a uma ou em lote (ver o item seguinte).
- **Em lote (22/12/2026, aprovado pelo titular)**: a emissão do dia a dia continua com a rotina automática; o lote serve
  para o que acumulou.
  - **Contratos › «Gerar cobranças»**: marca os contratos assinados por todos e ainda sem cobrança; a janela mostra
    quantas cobranças e o total de cada um antes de gerar.
  - **Cobranças › «Emitir no banco»** (só com o Bradesco ligado): marca as cobranças que esperam boleto. Antes de enviar,
    a janela mostra a quantidade, o total, as que ficam de fora e por quê (cadastro do cliente incompleto, vencimento,
    boleto já existente) e avisa das que a rotina já emitiria depois. As que estavam para emissão manual exigem
    confirmar que não há boleto no Net Empresa.
  - **Prontas e travadas (29/12/2026)**: a lista faz a mesma conferência da prévia, para quem emite boletos, e o atalho
    marca só as **prontas**: cadastro completo, vencimento na janela de emissão e sem recusa anterior do banco
    («Marcar 100 prontas (de 497)»). Depois de cada rodada a lista recarrega e o mesmo toque marca as próximas. Antes,
    ele marcava as primeiras da lista e cada rodada voltava aos mesmos clientes de cadastro incompleto. O que travou
    aparece na barra, com atalho para a lista filtrada (filtro «Boleto»):
    - «Falta dado do cliente»: não pode ser marcada; a linha diz o que falta («Falta: logradouro»), só o nome dos
      campos. O toque abre a ficha do cliente já neles (`/clientes/<id>?editar=boleto`, para quem edita clientes), e
      salvar volta à lista;
    - «Recusado pelo banco»: pode ser marcada à mão, mas fica fora do atalho enquanto houver prontas; sem elas, o botão
      vira «Tentar de novo».
    No mesmo vencimento, a ordem é pelo nome do cliente.
  - **Quem fica de fora (29/12/2026)**: desmarcar uma cobrança que o atalho marcou a tira também das próximas rodadas,
    até fechar a aba ou tocar em «Incluir de novo» (a barra diz quantas estão de fora e a linha, «Fora das rodadas»).
    Serve para o cliente que não deve receber boleto agora (CNPJ baixado, conversa em andamento). Não é uma trava: a
    cobrança pode ser marcada à mão e a rotina automática não olha essa lista.
  - Durante o lote, a tela pede ao aparelho para não apagar (`src/lib/keep-awake.ts`): no iPad e no celular, tela
    apagada pausa a página e derruba o lote no meio.
  - A tela executa **uma por vez**, pelas mesmas actions do botão individual (mesmas travas contra boleto em dobro), e
    mostra o resultado de cada uma. O lote para sozinho numa emissão em dúvida, na queda da conexão ou depois de 3
    recusas seguidas; «Parar» termina a que está em andamento. Até 100 por lote. Nada é enviado ao cliente.
  - Código: `src/server/finance/bulk.ts` (prévia, só leitura), `BillingProvider.chargeProblems` (uma chamada para a lista
    toda, sem falar com o banco), `listBillings` com `bankChecks`, `src/components/finance/bulk-pick.ts` (quem entra),
    `left-out.ts` (quem ficou de fora nesta aba), `bulk-actions.tsx` e `bulk-run.ts`; os campos que faltam vêm de `boletoPayerMissingFields`.
- Boleto sem QR Code (o banco não devolveu o Pix copia e cola: chave Pix não vinculada ao contrato): vale pelo código
  de barras, com aviso ao Financeiro.
- **Cancelar um boleto que o cliente já pagou (2b-2b e 2b-2c-2c)**: o banco recusa a baixa; o INTEROS consulta o
  boleto e, se está pago, o adaptador responde "o cliente já pagou este boleto no Bradesco (valor em data), nosso
  número …" (`alreadyPaid`). Com pagamento em processamento (situações 2, 3, 5 e 14 a 18, como "pagamento
  vinculado"), "o boleto tem pagamento em processamento no Bradesco (situação), nosso número …". Desde a 2b-2c-2c:
  - **cancelar a cobrança**: recusado, com o fato e o caminho: "A cobrança não foi cancelada: o cliente já pagou este
    boleto no Bradesco (…). Use «Conferir pagamento no banco» para dar a baixa." Nada muda na cobrança. O caminho não
    é «Registrar pagamento»: o registro à mão faria a conciliação avisar depois um possível pagamento em dobro;
  - **cancelar o contrato**: o contrato é cancelado, as outras cobranças em aberto também, e a de boleto pago fica em
    aberto para a baixa, com nota na cobrança ("Cobrança mantida, boleto pago no banco") e aviso ao Financeiro para
    conferir se o valor deve ser devolvido ao cliente. A régua de cobrança não roda para contrato cancelado e o
    pagamento não muda a situação do contrato cancelado; comissões de contrato cancelado não nascem (motor de
    comissões);
  - **aditivo que refaz as mensalidades**: a mensalidade de boleto pago adiantado fica com o valor antigo (não é
    refeita), com nota e aviso para combinar a diferença com o cliente; ela também não conta como a primeira parcela
    dos itens novos do aditivo (comissões). As outras são refeitas como antes;
  - nos três casos, a baixa sai pela conciliação (ou por «Conferir pagamento no banco»), pelas regras D-a/D-b.
  [PROPOSTA] dar a baixa na hora, no próprio cancelamento, quando o banco já confirma o pagamento (hoje é um clique a
  mais, de propósito: quem cancelava vê a recusa e decide).
- **Baixa sem resposta conclusiva (2b-2b)** (a conexão caiu depois do envio, erro 5xx, resposta sem a confirmação): o
  INTEROS consulta o boleto; baixado = feito; senão, "não dá para saber se a baixa foi feita", com o nosso número para
  conferir no Net Empresa. Repetir a baixa não faz mal: o banco recusa a baixa de um boleto já baixado e a consulta
  mostra a situação.
- **Situação do boleto fora da tabela do manual** (ou um código que não é aberto, pago nem baixado, como protesto ou
  cartório): a cobrança fica "desconhecido" (verificar), nunca paga por suposição.
- **Lista de pagos ilegível (2b-2b)**: resposta sem a lista de títulos (e sem o banco dizer "zero títulos") é erro,
  nunca "ninguém pagou" — senão o cliente que pagou seria cobrado de novo.
- **Valor pago diferente do valor do boleto (achado de 10/12/2026)**: no exemplo pago do simulador, o título é de
  R$ 150,00 e o valor pago lido é R$ 1,50 (100 vezes menor). [DÚVIDA] ou o exemplo do simulador é incoerente, ou o
  `vlrPagto` da consulta vem em outra escala — só o primeiro boleto real pago confirma. O boleto do INTEROS **não
  aceita pagamento parcial** (`cindcdPgtoParcial` "N"), então, com o boleto pago, um valor muito diferente do valor do
  boleto é leitura a conferir, nunca pagamento parcial. Até a 2b-2c-2a, a conciliação genérica usaria esse valor: com
  a configuração padrão (`pagamentoParcialAutomatico` "pendencia"), R$ 1,50 viraria pagamento parcial e o cliente que
  pagou tudo seria cobrado do resto; com "baixar", a cobrança ficaria paga com R$ 1,50 nos relatórios. **Decisão do
  titular em 10/12/2026 (D-a, "Dar baixa e avisar")**: valor fora da faixa que o boleto aceita → baixa pelo valor da
  cobrança e aviso ao Financeiro com os dois valores, para conferir no Net Empresa (RN12; pronto na 2b-2c-2a). A
  alternativa "a conferir, sem baixa" deixaria o cliente que pagou como devedor (e na régua de cobrança) até alguém
  conferir. O «Conferir pagamento no banco» (2b-2c-2b) segue a mesma regra, com o valor da consulta. [PROPOSTA]
  mostrar ali também o valor da lista de pagos, para comparar as duas leituras do banco.
- **Cobrança cancelada no INTEROS e paga no banco (D-b, decisão do titular em 10/12/2026: "Só avisar o
  Financeiro")**: o cliente pagou o boleto antes de o banco dar a baixa (ou a baixa falhou). A cobrança continua
  cancelada; aviso crítico ao Financeiro e nota na cobrança, uma vez, com o valor, a data e o nosso número, para
  decidir entre devolver o dinheiro e reativar a cobrança (RN12). Reativar sozinho poderia cobrar o que foi cancelado
  de propósito (um aditivo, por exemplo). Desde a 2b-2c-2c, o INTEROS não cancela a cobrança cujo boleto o banco diz
  que já foi pago; D-b fica para o pagamento feito depois da baixa (cancelamento sem o banco conectado, baixa que
  falhou ou pagamento no meio do caminho).
- **Lista de pagos que não cabe numa rodada (2b-2c-2a)**: a lista lê até 40 páginas de 50 (2.000 pagamentos) por
  rodada; se parar antes, o resumo da varredura diz "incompleta" e o que veio vale. [NÃO CONFERIDO] a ordem das
  páginas e o volume de pagamentos da Intercert: se a lista não couber todo dia, as cobranças das páginas não lidas
  ficam em aberto até alguém usar «Conferir pagamento no banco» (2b-2c-2b). [PROPOSTA] se acontecer, guardar até onde a lista chegou e
  continuar na rodada seguinte.
- **O mesmo boleto mais de uma vez na lista** (mais de uma sequência de pagamento): entra uma vez, com o primeiro
  pagamento. [NÃO CONFERIDO] quando o banco repete o título na lista — o boleto não aceita pagamento parcial.
- Cadastro do cliente incompleto para o boleto (CPF/CNPJ, endereço, UF ou CEP): não emite e diz o que falta.
- Cliente paga duas vezes (Pix e boleto da mesma cobrança, ou Pix repetido): a primeira baixa vale; a segunda vira
  aviso ao Financeiro para devolução. No boleto, pronto na 2b-2c-2a: "Possível pagamento em dobro", uma vez, com nota
  na cobrança (RN12); no Pix, [PROPOSTA] o mesmo na parte 3.
- Pix devolvido pelo recebedor (`/pix/{e2eid}/devolucao`): [DÚVIDA] estorno automático ou só aviso.
- Certificado vencendo: avisos; vencido: o banco recusa e o painel mostra "vencido".
- **PDF do boleto (2b-2d-1)** — quando não sai, a mensagem diz o motivo e nada muda na cobrança:
  - cobrança paga ou cancelada: "o boleto não vai mais ao cliente" (o botão some);
  - boleto a conferir: aponta «Resolver boleto a conferir» (o botão some);
  - boleto registrado à mão: o botão não aparece; pela rota, a mensagem lembra que o PDF é o anexado ao boleto;
  - dados do contrato de cobrança sem a razão social ou o endereço do beneficiário (gravados antes da 2b-2d-1): aponta
    Administração › Integrações › Bradesco, e a lista do que falta mostra "atenção" em "Dados do contrato de cobrança";
  - linha digitável e código de barras gravados que não conferem entre si, ou com o contrato de cobrança de agora
    (agência, conta ou carteira trocadas depois da emissão), ou Pix com CRC ou valor errado: não gera, com a diferença;
  - cliente sem nome no cadastro: não gera;
  - boleto sem Pix (o banco não devolveu o copia e cola): o PDF sai sem o bloco do Pix e vale pelo código de barras;
  - boleto vencido: o PDF sai igual — o banco aceita o pagamento com multa e juros até a baixa automática ("Não
    receber após N dias"); depois dela o banco recusa. No portal (2b-2d-2a) o PDF segue disponível enquanto o boleto
    está na cobrança em aberto, como a linha digitável e o Pix; nas mensagens (2b-2d-2b), o link e o PDF anexo também.
    Depois que o banco baixa o boleto, ele sai da cobrança (2b-2d-3, decisão do titular em 11/12/2026, RN14): não vai
    mais o PDF, o link, a linha digitável nem o Pix, e o portal mostra «Solicitar 2ª via».
- **PDF do boleto no Portal do Cliente (2b-2d-2a)**:
  - cobrança paga (ou cancelada) entre abrir o portal e tocar no botão: a aba nova mostra o portal, com a cobrança
    "Paga" (ou sem ela);
  - boleto baixado e emitido de novo (D-c): o link do boleto antigo leva ao portal, que mostra o novo;
  - PDF que não sai (razão social ou endereço do beneficiário faltando, conta trocada depois da emissão): o cliente vê o
    aviso para usar a linha digitável ou o Pix; o Financeiro vê o motivo no «Boleto em PDF» do menu da cobrança (e,
    sem a razão social ou o endereço, a lista do que falta no painel do Bradesco mostra "atenção");
  - o mesmo nosso número em duas cobranças do cliente (não deveria acontecer): nenhum PDF sai, e o log diz em quais;
  - boleto registrado à mão (com o PDF do banco anexado): o portal continua abrindo o PDF anexado.
- **Link do boleto e PDF anexo nas mensagens (2b-2d-2b)**:
  - WhatsApp, ou e-mail sem conexão (mailto): vai só o link — o envio manual não leva anexo;
  - PDF que não sai (dados do contrato de cobrança incompletos, conferência que não passa): o e-mail vai sem o anexo,
    com o link (que mostra o aviso do portal), e o motivo fica só no log do servidor, sem o token;
  - quem envia sem a permissão «Gerar e enviar link do portal do cliente»: o `{linkBoleto}` sai do texto (a linha
    digitável e o Pix continuam) e o e-mail enviado pelo INTEROS ainda leva o PDF anexo;
  - sem o endereço do sistema (`NEXT_PUBLIC_APP_URL` ou o domínio de produção da Vercel) ou erro ao criar o link: a
    mensagem segue sem o link, como antes;
  - nenhum canal entregou (opt-out, falha, marco da régua já enviado): o link do portal criado é revogado, como no
    `{linkPortal}`;
  - cobrança paga, cancelada, boleto a conferir ou cobrança sem boleto do INTEROS: nem link gerado nem anexo; boleto
    registrado à mão com o PDF do banco anexado: o `{linkBoleto}` continua sendo esse PDF (sem anexo no e-mail);
  - régua: cada envio cria um link novo do portal (30 dias), listado na ficha do cliente com o rótulo do marco
    ("Régua · 7 dias antes · Mensalidade 3") e revogável; em tarefa e notificação (internas) o `{linkBoleto}` do boleto
    do INTEROS fica vazio — o link levaria o token para um texto gravado;
  - modelo do WhatsApp aprovado com a variável `linkBoleto`: recebe o link do PDF (antes ficava sem valor e o envio
    caía no texto livre);
  - «Enviar boleto» com texto próprio sem os dados do boleto: eles vão no fim, com o `{linkBoleto}`; quem apagou só a
    linha do `{linkBoleto}` manda sem o link (o e-mail enviado pelo INTEROS ainda leva o PDF anexo).
- **Boleto baixado pelo banco (2b-2d-3, RN14)**:
  - baixado antes do vencimento (uma baixa pedida no Net Empresa, por exemplo): também sai da cobrança, que pode
    receber outro boleto com «Emitir no banco»;
  - cobrança paga ou cancelada no INTEROS com o boleto baixado: nada muda (a conciliação só consulta as em aberto;
    «Conferir pagamento» só informa a situação);
  - boleto "a conferir" que o banco baixou: sai da cobrança do mesmo jeito, e as diferenças somem com ele;
  - a consulta não traz a data-limite: o boleto vencido é consultado todo dia, até o banco baixá-lo ou ele ser pago;
  - o banco ainda mostra o boleto em aberto depois da data-limite: ele continua na cobrança (só a resposta do banco o
    tira) e é consultado todo dia;
  - situação 11, "com baixa solicitada": conta como baixado, como em toda a integração — [NÃO CONFERIDO] se é uma
    situação de passagem (seção 9);
  - a cobrança recebe um boleto novo (emitido no banco ou registrado à mão): o selo volta ao normal e o portal mostra o
    boleto novo; o histórico continua na cobrança.

## 6. Fluxo do usuário

**Configuração (uma vez por ambiente)**

1. Vercel: `BRADESCO_AMBIENTE` + Client ID/Secret do Pix e da Cobrança (feito em 02/12/2026).
2. Administração › Integrações › Bradesco: enviar o certificado com que a credencial foi gerada (`.pfx` + senha, ou
   `.crt` + `.key`). Sem esse arquivo, na homologação: «Gerar certificado de homologação» (razão social + CNPJ).
3. Baixar a parte pública (`.pem`). Se a credencial ainda não foi gerada com ele, gerar (ou gerar de novo) a credencial
   no portal com esse arquivo e atualizar o Client ID/Secret na Vercel, se mudarem.
4. Informar a chave Pix.
5. «Testar conexão»: o Bradesco aceitou o certificado e as credenciais de cada API.
6. Produção: credenciais de produção na Vercel, `BRADESCO_AMBIENTE=producao`, e-CNPJ A1 de certificadora e os dados
   do contrato de cobrança — CNPJ, razão social e endereço do beneficiário (os dois últimos saem no PDF do boleto,
   2b-2d-1), agência, conta de cobrança, carteira e as regras do boleto.

**Operação**

Financeiro gera as cobranças do contrato → cada cobrança nasce "emissão agendada" → 20 dias antes do vencimento o
INTEROS registra o boleto no Bradesco (ou na hora, por «Emitir no banco») → o cliente recebe pelo e-mail/WhatsApp de
cobrança o QR Code/copia e cola ou a linha digitável → paga → o INTEROS confere no banco e baixa → o contrato segue
(liberação, comissões, implantação). Recusa, dúvida e "a conferir" chegam ao gestor do Financeiro e ao responsável
financeiro do contrato (sino), com o que fazer.

**PDF do boleto (2b-2d-1)**: no menu da cobrança com boleto emitido pelo INTEROS no banco, «Boleto em PDF» abre o
boleto numa aba nova, pronto para salvar, imprimir ou mandar ao cliente à mão (o e-mail de cobrança enviado pelo
INTEROS já leva o PDF anexo desde a 2b-2d-2b). Se o boleto não confere com o contrato de cobrança, a aba mostra o motivo, em texto, no lugar do PDF
(como nos outros arquivos do Financeiro, por exemplo o PDF da nota).

**Cliente abre o boleto no portal (2b-2d-2a)**: no Portal do Cliente (link mandado pelo Financeiro ou na mensagem de
cobrança com `{linkPortal}`), a cobrança em aberto mostra a linha digitável, o Pix copia e cola e «Abrir boleto (PDF)»;
o PDF abre numa aba nova, para pagar pelo app do banco, salvar ou imprimir.

**Financeiro envia o boleto (2b-2d-2b)**: no menu da cobrança, «Enviar boleto» (ou «2ª via») já traz o texto com a
linha digitável, a linha `{linkBoleto}` e o Pix; o aviso do diálogo explica que o `{linkBoleto}` vira o link do PDF,
gerado no envio, e que o e-mail enviado pelo INTEROS leva o PDF anexo. WhatsApp sem conexão: o botão abre o WhatsApp
com o texto e o link de verdade, criado na hora; e-mail conectado: sai pelo INTEROS com o PDF anexo, e o aviso de
sucesso diz "E-mail enviado com o PDF do boleto". A régua faz o mesmo sozinha nos marcos que têm `{linkBoleto}` (os
padrão "15 dias antes" e "7 dias antes" já têm). O cliente toca no link e o PDF abre pelo portal, ou abre o anexo.

**Cliente diz que pagou (2b-2c-2b)**: no menu da cobrança, «Conferir pagamento no banco» consulta o boleto na hora.
Pago → a cobrança é baixada ali mesmo (aviso verde; amarelo quando o valor do banco ficou fora da faixa, D-a) e a
conciliação seguinte não repete a baixa. Ainda não pago → aviso com a situação no banco ("A VENCER / VENCIDO",
por exemplo) e nada muda; se o cliente pagou há pouco, conferir de novo no dia seguinte. Boleto baixado no banco ou
situação desconhecida → aviso amarelo com o que fazer. Só aparece na cobrança em aberto com boleto emitido pelo
INTEROS no banco.

**O banco baixa o boleto vencido (2b-2d-3)**: passada a data-limite para pagamento, o banco baixa o boleto. Na manhã
seguinte, a conciliação consulta o boleto, vê a baixa e o tira da cobrança: o Financeiro recebe o aviso "Boleto
baixado pelo banco" (com o que fazer), a cobrança ganha o selo de mesmo nome e o INTEROS para de mandar esse boleto. O
cliente que abre o portal vê "O prazo para pagar o boleto desta cobrança terminou em dd/mm/aaaa" e toca em «Solicitar
2ª via pelo WhatsApp». O Financeiro combina o pagamento ou emite um boleto novo no Net Empresa e o registra com
«Registrar boleto»; a cobrança volta a ter boleto e o portal o mostra. «Conferir pagamento no banco» faz a mesma
conferência na hora.

## 7. Papéis e permissões

- `admin.integracoes` (tela, papel admin) — já existe.
- **Nova ação `admin.integracoes.bradesco-configurar`** (admin, sensível): enviar, trocar ou remover o certificado e
  salvar a chave Pix. Baixar a parte pública não exige mais que a tela (não é segredo).
- `admin.integracoes.bradesco-testar` (admin): «Testar conexão» (parte 2a), «Emitir boleto de teste» (parte 2b-1) e
  «Testar consulta, lista e baixa» (parte 2b-2b), os dois últimos só em homologação. O gerador do certificado de
  homologação e os dados do contrato de cobrança usam `admin.integracoes.bradesco-configurar`.
- Financeiro: as permissões de cobrança que já existem (gerar, cancelar, registrar pagamento).
- **Nova ação `financeiro.cobrancas.boleto.emitir`** (2b-2c-1, sensível, mesma regra de criar boleto: quem opera o
  Financeiro): «Emitir no banco», «Liberar nova emissão», desde a 2b-2c-2d-1 «Achei o boleto no banco» e, desde a
  2b-2c-2d-2, «Conferir de novo» e «Baixar no banco» (boleto a conferir ou a baixar). Os botões
  só aparecem com o provedor de cobrança conectado
  e para quem vê valores e o boleto.
- **Nova ação `financeiro.cobrancas.boleto.conferir`** (2b-2c-2b, sensível, mesma regra de dar baixa: quem opera o
  Financeiro): «Conferir pagamento no banco». Separada de "registrar pagamento" para que o administrador possa deixar
  alguém conferir no banco sem poder dar baixa à mão. Só aparece com o provedor de cobrança conectado e para quem vê
  valores e o boleto (a resposta mostra o valor pago).
- **«Boleto em PDF» (2b-2d-1)**: sem permissão nova — é leitura. Exige a seção `financeiro.cobrancas.boleto.ver` (a
  mesma da 2ª via), «Visualizar valores» (`financeiro.valores.ver`: o boleto mostra o valor) e acesso ao contrato da
  cobrança (`contractAccessById`, escopo `financeiro.cobrancas`); a rota confere as três no servidor.
- **«Abrir boleto (PDF)» no Portal do Cliente (2b-2d-2a)**: sem permissão nova e sem login — vale o token do link do
  portal, como na página e na nota fiscal (exceção registrada, com o motivo, em `src/domain/permissions/exemptions.ts`).
- **Link do boleto e PDF anexo nas mensagens (2b-2d-2b)**: sem permissão nova. Mandar o boleto continua com «Enviar
  boleto / 2ª via ao cliente» (`financeiro.cobrancas.boleto.enviar`); o link do PDF é um link do portal, então
  gerá-lo pede «Gerar e enviar link do portal do cliente» (`financeiro.contratos.portal.gerar`, `checkedIn` na
  `sendBillingMessageAction`, como o `{linkPortal}`) — sem ela, o `{linkBoleto}` sai do texto e o anexo continua (é o
  boleto que a pessoa já pode mandar).
- **Boleto baixado pelo banco (2b-2d-3)**: sem permissão nova. A conciliação roda como sistema; «Conferir pagamento
  no banco» continua com `financeiro.cobrancas.boleto.conferir`. Quem não vê a seção Boleto/PIX não recebe do servidor
  o nosso número, a situação nem as datas do histórico (`stripBoleto`), e o selo não aparece para essa pessoa.

## 8. Estrutura do banco de dados

Coleção nova **`bank_integrations`** (migration `select interos.create_doc_table('bank_integrations')`), um
documento por banco e ambiente: id `bradesco__homologacao` / `bradesco__producao`.

```ts
interface BankIntegration {
  bank: "bradesco";
  environment: "homologacao" | "producao";
  /** Chave privada + certificado + cadeia (PEM, em JSON), cifrados no cofre. Nunca sai do servidor. */
  certificateSealed?: string;
  /** Dados públicos do certificado (para a tela e os avisos). */
  certificate?: {
    subject: string; issuer: string; cnpj?: string; serialNumber: string; fingerprint256: string;
    validFrom: string; validTo: string; keyBits: number; selfSigned: boolean; icpBrasil: boolean;
    sourceFormat: "pfx" | "pem"; uploadedAt: string; uploadedById: string; uploadedByName: string;
  };
  pixKey?: { value: string; type: "cpf" | "cnpj" | "email" | "telefone" | "aleatoria"; updatedAt: string; updatedById: string; updatedByName: string };
  /** Parte 2b-1: contrato de cobrança (só no documento de produção) e o último boleto de teste (homologação). */
  collection?: {
    beneficiaryDocument: string; agency: string; account: string; wallet: number; species: number;
    finePct: number; interestMonthPct: number; chargesFromDays: number; writeOffDays: number;
    /** 2b-2c-1: dias antes do vencimento em que o boleto vai ao banco (1 a 60; padrão 20). */
    emissionLeadDays?: number;
    /** 2b-2d-1: razão social (até 100) e endereço com cidade, UF e CEP (até 150) do beneficiário — saem no PDF do
     *  boleto; opcionais no tipo (dados gravados antes), obrigatórios ao salvar. */
    beneficiaryName?: string; beneficiaryAddress?: string;
    updatedAt: string; updatedById: string; updatedByName: string;
  };
  lastIssueTest?: { at: string; byId: string; byName: string; ok: boolean; message?: string; dueDate: string; amountCents: number;
    registration?: { nossoNumero: string; linhaDigitavel: string; codigoBarras: string; txid?: string; pixCopiaECola?: string; qrLocation?: string; pixKey?: string; status?: string; statusCode?: number } };
  /** Parte 2b-2b: último «Testar consulta, lista e baixa» (homologação), substituído por inteiro a cada teste. */
  lastTitlesTest?: { at: string; byId: string; byName: string;
    results: { api: "consulta" | "consulta_paga" | "consulta_baixada" | "lista" | "baixa"; ok: boolean; message: string; diagnostic?: BankCallDiagnostic }[] };
}
```

`Billing` já tem o que as partes 2 e 3 precisam: `provider: "bradesco"`, `externalId` (txid ou nosso número),
`chargeStatus`, `pix { copiaECola, qrCodeUrl }`, `boleto { linhaDigitavel, nossoNumero, codigoBarras, banco }`,
`paymentSource`, `externalPaymentId` (endToEndId do Pix). A 2b-2c-1 acrescentou (sem migration: campos do documento):

```ts
// chargeStatus ganhou "emissao_agendada" (com o provedor conectado, o boleto vai ao banco N dias antes do vencimento)
emissionClaimedAt?: string;   // reserva da emissão em andamento (uma por vez); some quando a tentativa termina
emissionError?: string;       // última recusa do banco (nada registrado lá) ou o motivo da dúvida
emissionErrorAt?: string;
emissionUncertain?: boolean;  // não se sabe se o boleto foi registrado: nada é reenviado até conferir no Net Empresa
emissionUncertainAt?: string;
emissionProblems?: string[];  // registrado, mas a conferência achou diferenças: não enviar antes de conferir
emissionWarnings?: string[];  // avisos que não impedem o uso (ex.: boleto sem QR Code Pix)
```

A baixa pela conciliação (2b-2c-2a) não cria campo nem coleção: usa `payment_events` (já existe), com o id
`bradesco_conc_<nosso número>_<nosso número>` para a baixa (o mesmo na lista e na consulta) e os sufixos `_cancelada`
e `_dobro` para os avisos que não se repetem (RN12).

O boleto baixado pelo banco (2b-2d-3, RN14) acrescentou (sem migration: campos do documento):

```ts
boleto.paymentDeadline?: string;   // data-limite para pagamento (AAAA-MM-DD) informada pela consulta do banco
writtenOffBoletos?: {              // boletos que o banco baixou e saíram da cobrança, do mais antigo ao mais recente
  provider: string; externalId: string;  // o nosso número: a conciliação ainda acha a cobrança por ele
  bankStatus?: string; writtenOffAt?: string; paymentDeadline?: string; removedAt: string;
}[];
```

A baixa em volume (2b-2d-4, RN12) acrescentou `boleto.checkedAt` (última consulta deste boleto no banco: uma por dia no
máximo) e a setting `conciliacao_banco` (documento `setting_conciliacao_banco` da coleção `settings`, sem migration):
`{ provider, since, until, failingSince, lastError }` — o período da lista de pagos já lido por inteiro e desde quando a
conferência falha, com o último motivo. Apagar o documento não perde nada: a rodada seguinte relê desde a emissão do
boleto em aberto mais antigo, e o pagamento já baixado não se repete.

## 9. APIs e integrações

- **Token (conferido, manual mTLS)**: `POST <host>/auth/server-mtls/v2/token`, formulário `grant_type`,
  `client_id`, `client_secret`, com mTLS — implementado em `src/server/integrations/bradesco/client.ts`.
- **Pix (padrão BCB, conferido)**: `PUT /cobv/{txid}`
  e `PUT /cob/{txid}`; `GET /cob(v)/{txid}` (situação e `pix[]`); `PATCH /cob(v)/{txid}` com
  `status: REMOVIDA_PELO_USUARIO_RECEBEDOR` (cancelar); `GET /pix?inicio&fim` (conciliação por período);
  `PUT /webhook/{chave}`.
- **Cobrança com QR Code (conferido, manual v1.0.6 e Collection)** — um só boleto ("boleto híbrido") é pago pelo
  código de barras ou pelo QR Code Pix. Os caminhos são os mesmos nos dois hosts:
  - registrar `POST /boleto-hibrido/cobranca-registro/v1/gerarBoleto`; consultar
    `/boleto-hibrido/cobranca-consulta-titulo/v1/consultar`; listar pagos `/boleto-hibrido/cobranca-lista/v1/listar`;
    baixar `/boleto/cobranca-baixa/v1/baixar` (código 57 = "conforme seu pedido"); alterar
    `/boleto-hibrido/cobranca-alteracao/v1/alteraBoletoConsulta`; webhook `/boleto/cobranca-webhook/v1/cadastrar`
    (sandbox) e `/executar` (produção);
  - **pré-requisitos no banco (o gerente faz)**: contrato de cobrança ativo; **"175 – Registro via Webservice"**
    liberado e também o **indicador 182** (pedido na página do produto no portal; o manual só cita o 175); **chave Pix
    vinculada à negociação de cobrança** (a chave não vai na requisição: o banco devolve em `ialiasAdsaoCta`; sem ela o
    boleto sai sem QR Code); primeiro acesso ao Net Empresa feito. **08/12/2026, por volta das 18h10: o gerente
    habilitou os indicadores e o webservice no contrato de cobrança e conferiu o QR Code no contrato** (mensagem do
    gerente ao titular em 09/12/2026);
  - campos (implementados em `src/domain/bradesco-cobranca.ts`): beneficiário em raiz/filial/controle do CNPJ;
    negociação de 18 dígitos = agência (4) + 7 zeros + conta (7), enviada **como texto** como no exemplo de entrada
    do manual (18 dígitos passam do inteiro seguro do JavaScript); datas `dd.mm.aaaa`; valor em centavos; moeda
    `6` (manual: "fixo = 00006"; a Collection usa 9); campos de contrato "fixo = 0"; multa e juros **só em
    percentual**, com 5 casas (`2.00000`), a partir de no mínimo 1 dia; `cformaEmisPplta` "02" (o cliente emite);
    `ctitloCobrCdent` 0 = o banco gera o nosso número; textos do pagador em maiúsculas, sem acento e no tamanho do
    campo;
  - resposta: `statusHttp`, `ctitloCobrCdent` (nosso número), `linhaDig10`, `codBarras10` (desenho das barras, não
    os dígitos — o INTEROS deriva os 44 dígitos da linha digitável e confere o DV), `iconcPgtoSpi` (TXID),
    `ilinkGeracQrcd` (location), `wqrcdPdraoMercd` (copia e cola), `ialiasAdsaoCta` (chave Pix), `codStatus10`/
    `status10`; erros em `{ status, mensagem, causa }` ou `{ listaErros: [{ codigoErro, descricaoErro }] }`;
  - **sandbox**: responde cenários fixos escolhidos pela negociação (`111…111` sucesso; `…113` já cadastrado;
    `…118` campo excedido; `…114` negociação não autorizada; `…115` dados inconsistentes; `…116` vencimento
    anterior à emissão). Por isso o boleto de teste manda o corpo do cenário de sucesso **exatamente como na
    Collection** (`SANDBOX_SUCCESS_EXAMPLE`: o mesmo texto, com CRLF, os tipos dela e a negociação como número JSON;
    R$ 60,00, vencimento 20/02/2025, dados fictícios), e o contrato real só vale em produção;
  - **Authorization**: o manual não diz o formato; a Collection manda o **token puro**. O INTEROS manda como a
    Collection e, com recusa de acesso (401 ou 403 sem a lista de erros da cobrança), repete com `Bearer <token>` e
    guarda o que funcionou; ainda recusado, pede um token novo uma vez (`cobranca.ts`). Toda recusa guarda um
    **diagnóstico sem segredo** (tentativas e status, cabeçalhos da resposta sem cookies, começo do corpo, final do
    Client ID da Cobrança e se é o mesmo do Pix), mostrado em «Detalhe técnico» no painel e escrito no log do servidor.
    Quando o corpo da resposta é o **próprio pedido** (eco), o diagnóstico só marca o eco: não guarda o corpo, que em
    produção teria os dados do pagador;
  - **07/12/2026 — primeiro boleto de teste pelo INTEROS publicado**: o token saiu, e o registro voltou **403 sem
    motivo reconhecível** (a versão de então não guardava a resposta; o manual só lista 200, 400, 412 e 500 nessa
    operação, então o 403 vem do portão de acesso do banco, antes da cobrança). [DÚVIDA] a causa: formato do
    Authorization (agora o INTEROS tenta os dois), permissão da aplicação da credencial para essa API no sandbox ou
    outra regra do portão; o diagnóstico da próxima tentativa decide;
  - **07/12/2026 — segunda tentativa, com o diagnóstico**: 403 nas três tentativas (token puro, `Bearer`, token
    novo), com a credencial de Cobrança (diferente da do Pix), e o corpo da resposta era **o próprio pedido**, sem
    mensagem de erro: 2.133 bytes, o tamanho exato do que foi enviado. Cabeçalhos: `server-timing` com `ak_p`
    (Akamai na frente) e `x-correlationid` no formato `Id-… 0`. Leitura: o pedido passou do portão (o corpo foi lido e
    devolvido) e o sandbox não o reconheceu. O pedido montado pelo INTEROS tinha as chaves da Collection, mas tipos
    (`cnegocCobr` texto; campos de contrato `0` em vez de `""`), moeda (6 × 9), datas e valor diferentes do exemplo.
    O boleto de teste passa a mandar o exemplo exato (acima);
  - **07/12/2026 — terceira tentativa, com o exemplo exato da Collection**: o mesmo 403 em eco nas três tentativas
    (2.881 bytes, o tamanho exato do exemplo; `x-correlationid` `Id-f6f0166b129b5ab0f4f832be 0`, 17:46:30 GMT).
    **Descartado o pedido como causa**: nem o exemplo do próprio banco passa. Guias de integração de outros sistemas
    descrevem exatamente esse sintoma (403 sem mensagem, com a resposta repetindo os dados enviados) quando a aplicação
    do portal está associada à API de cobrança **sem** QR Code; certificado diferente do vinculado aparece como 401,
    não 403 ([TryIdeas, «Como homologar boletos Bradesco»](https://ajuda.tryideas.com.br/books/boleto-banc%C3%A1rio/page/como-homologar-boletos-bradesco));
    a inscrição é no produto «Cobrança com QR Code», com aprovação imediata no sandbox e até 48 h em produção
    ([Centrium](https://wiki.centrium.com.br/financeiro/homologacao-boleto-hibrido-bradesco-237/)). Fontes não
    oficiais. [DÚVIDA] conferir no portal Bradesco Developers os produtos da aplicação do Client ID da Cobrança
    (final `2822`) no sandbox; se estiver certo, abrir chamado no suporte de APIs do Bradesco com o `x-correlationid`
    e o horário;
  - **07/12/2026 — causa confirmada e resolvida no portal**: a credencial final `2822` (aplicação «InterCert Hub»,
    plano Sandbox) tinha 13 recursos, todos da **«Cobrança» comum** (busca por "QR" nos recursos da credencial: nada;
    por "Registro": só «Cobrança - Registro de boleto»), e não havia assinatura do produto **«Cobrança com QR Code»**.
    Correção, sem credencial nova: (1) PRODUTOS › «Cobrança com QR Code» › Inscrever-se, plano **Sandbox** (aprovada na
    hora); (2) Registro de Aplicações: a **mesma aplicação** da credencial, com os recursos do produto (6 aprovados; o
    do webhook já estava); (3) o pedido de credencial avisa «Credencial existente encontrada» — **cancelar** e usar a
    existente. Client ID e Secret não mudam, então nada muda na Vercel e não há novo deploy. Às 16:47 o «Emitir boleto
    de teste» voltou **Registrado** (nosso número `00970021236`, situação "A VENCER/VENCIDO", com QR Code);
  - **para a produção, o mesmo caminho**: assinatura do produto no plano **Produção** (validada pelo Gestor de APIs do
    Bradesco em até 2 dias úteis, conferindo os pré-requisitos acima) e a aplicação de produção registrada nos recursos
    do produto. A credencial de produção é outra (Client ID e Secret próprios, na Vercel de produção), pedida em
    «Novas Credenciais» **só na aplicação de produção**, com o e-CNPJ A1 de certificadora (a parte pública). **09/12/2026,
    08:45: assinatura de Produção pedida no portal — «Assinatura Pendente»**, em análise pelo Bradesco;
  - **o sandbox devolve dados mascarados (conferido 07/12/2026)**: o código de barras veio com valor **zero**
    (`…9998 0000000000…`) e DV geral 1 — que é o DV do mesmo código com **R$ 60,00**, o valor pedido; o Pix copia e
    cola veio com o nome «EMPRESA VIRTUALIZACAO» (21 letras) num campo que declara 24, e o CRC `4199` — que é o CRC
    do mesmo QR com «EMPRESA PGIT NET EMPRESA», o nome do exemplo do manual. Ou seja, o simulador calcula os dígitos e
    depois troca o valor e o nome: o sandbox prova a comunicação (mTLS, token, autorização e registro), não o conteúdo
    do boleto. Os testes guardam essa prova (`tests/integrations/bradesco-cobranca.test.ts`);
  - o resultado do boleto de teste **substitui o anterior por inteiro** (sem mesclar): uma recusa não mostra a linha
    digitável de um teste anterior que deu certo, e um sucesso não carrega o motivo da recusa anterior;
  - o banco pode ficar indisponível entre 0h e 3h; o QR Code vale até 60 dias depois do vencimento; pagamento por
    Pix aparece como "pago no dia" em até 20 minutos (status 13; 61 = pago).
- **Webhook (conferido, "Visão Geral do Webhook Cobrança")**: o endereço do cliente precisa de certificado SSL **OV
  ou EV** (DV não é aceito) — `interos-two.vercel.app` usa DV. [PROPOSTA] baixa pela consulta (seção 10) até haver
  domínio próprio com certificado OV/EV (parte 3).
- **QR Code**: desenhado no servidor do INTEROS a partir do copia e cola (biblioteca `qrcode`, SVG). O copia e cola é
  guardado **exatamente como veio** (cada campo tem tamanho declarado e o CRC16 no fim).
- **Conferência do boleto devolvido** (`boletoRegistrationIssues`, em `src/domain/bradesco-cobranca.ts`): no código
  de barras, o DV geral (módulo 11), o fator de vencimento (de 22/02/2025 em diante recomeça em 1000) e o valor iguais
  aos pedidos, e o **campo livre do Bradesco** — agência (4), carteira (2), nosso número (11), conta (7) e um zero,
  conferido no exemplo do manual (agência 3861, carteira 09, nosso número 46576895814, conta 0041000) — com o nosso
  número devolvido e, na emissão de verdade, a agência, a conta e a carteira do contrato; no Pix copia e cola, o CRC e
  o valor (campo 54, quando vem). O painel do boleto de teste mostra o que não confere e explica que, em homologação,
  vem do simulador (acima); lá a conta do contrato não entra (o sandbox usa a conta do exemplo). Na emissão (2b-2a), o
  boleto que não confere não vai ao cliente (seção 5).
- **Falhas no registro (2b-2a, `registerBoletoPayload`)**: recusa (4xx, inclusive o `statusHttp` 4xx no corpo de uma
  resposta 200; acesso; certificado; token) e falha antes de a conexão abrir = nada registrado; conexão que cai depois
  do envio, 5xx e sucesso sem a linha digitável = **dúvida** (`BradescoUncertainError`), nunca repetida às cegas. O
  manual lista os erros de negócio como 400 e o 500 como "erro inesperado na solicitação".
- **Consulta, lista de pagos e baixa (2b-2b; conferido no manual v1.0.6 e na Collection)** — regras em
  `src/domain/bradesco-titulos.ts`, chamadas em `cobranca.ts`, uso pela cobrança em `charge.ts` (só em produção,
  com o contrato de cobrança gravado):
  - **consulta** (`consultar`): pedido com `contaProduto` = negociação de 11 dígitos (agência + conta),
    `cpfCnpjUsuario`/`filialCnpjUsuario`/`controleCpfCnpjUsuario` (raiz, filial e controle do beneficiário),
    `idProduto` = carteira, `nossoNumero`, `seqTitulo` 0 e `status` 0 — igual ao exemplo de entrada do manual. Na
    resposta, **`status` é o texto da situação e o código vem em `codStatus`**; valores em centavos (`valMoeda` 6000 =
    R$ 60,00); datas em formatos variados (`20/06/2025`, `20032025`, ou número que perde o zero da frente, como
    `1062017` = 01/06/2017), lidas com tolerância e nunca inventadas; também `linhaDig`, `semvQrcode` (Pix copia e
    cola), `snumero` ([NÃO CONFERIDO] parece ser o seu número), `dtBaixa`/`descBaixa` e, desde a 2b-2d-3,
    `dataLimitePgt` ("data-limite para pagamento do título", RN14). [NÃO CONFERIDO] `vlrPagto` e
    `dtPagto` (valor e data do pagamento) aparecem no exemplo de resposta, mas não na tabela de campos: o boleto pago
    sem eles fica pago sem valor e data, e quem concilia usa a lista de pagos. No exemplo pago do simulador
    (10/12/2026), o `vlrPagto` lido em centavos dá R$ 1,50 para um título de R$ 150,00 (`valMoeda`): seção 5, "valor
    pago diferente do valor do boleto";
  - **situação do boleto → cobrança** (tabela de situações do manual): aberto (1 "a vencer/vencido", 99) e em
    processamento (2, 3, 5, 14 a 18, como "pagamento vinculado") = pendente; **pago só com 13, 51, 61 e 62**; baixado
    (11, 52 a 55, 57 "conforme seu pedido", 98) = cancelado; o resto (protesto, cartório, códigos fora da tabela) =
    desconhecido, para conferir;
  - **lista de pagos** (`listar`): período de pagamento de **até 60 dias** atrás, dados até o dia anterior (D-1), 50
    títulos por página; a página seguinte vai com `paginaAnterior` = a `pagina` devolvida, enquanto o banco disser
    que há mais (`indMaisPagina` "S" ou a mensagem CBTT0018). Cada título traz nosso número, seu número, vencimento,
    pagamento, crédito, valor do título e o pago, se foi pelo Pix (com o TXID) e o canal. A recusa "CBTT0021 -
    NÃO HÁ DADOS PARA ESTA PESQUISA" com status 412 (conferida em produção em 29/12/2026; com outro status continua
    erro) e a "CBTT0157 - solicitação inexistente" [NÃO CONFERIDO] são lidas como lista vazia; resposta sem a lista é
    erro (seção 5);
  - **baixa** (`baixar`): código **57** ("conforme seu pedido"); confirmada pela situação 57 em `dados` ou pela
    mensagem CBTT0532 ("solicitação de baixa efetuada"). Recusa (4xx) = não baixou; conexão que cai depois do envio,
    5xx ou resposta sem a confirmação = dúvida, conferida pela consulta (seção 5);
  - **id do pagamento** (`externalPaymentId`) = o nosso número (11 dígitos), na consulta e na lista: o
    `registerPayment` não baixa duas vezes o mesmo boleto, venha da conferência ou da lista;
  - **«Testar consulta, lista e baixa» (homologação)**: manda ao sandbox os exemplos que o simulador conhece e mostra
    o que cada operação respondeu, com o diagnóstico da recusa. Prova que a aplicação da credencial tem os recursos
    dessas operações e que o INTEROS entende as respostas. A lista e a baixa vão com os exemplos **exatos** da
    Collection (como o boleto de teste). A consulta vai com o texto da Collection, mas com o nosso número de cada
    exemplo do simulador: boleto **em aberto** (974439324, o do manual), **pago** (33360000086) e **baixado** (1); cada
    uma só fica certa se o INTEROS lê a situação do exemplo, senão fica "com problema", com a situação e o código que
    leu. [NÃO CONFERIDO] o que o simulador devolve para o pago e o baixado: o teste mostra;
  - **resultado de 10/12/2026** (clique do titular): **lista** respondeu (50 pagos na primeira página, 25 pelo Pix,
    com mais páginas); **baixa** aceita ("conforme seu pedido", antes "a vencer / vencido") — o recurso da baixa, em
    `/boleto/…` (as outras em `/boleto-hibrido/…`), está na aplicação: não houve 403. A **consulta** voltou **422**
    ("Nao foi possivel processar as instrucoes contidas na requisicao"): o nosso número da Collection (970039324) não
    é de nenhum exemplo do simulador. A própria resposta listou os que ele conhece — 974439324 (`200.json`),
    33360000086 (`200-PAGO.json`) e 1 (`200-BAIXA.json`) — e, para cada um, só o nosso número diferia do nosso pedido.
    Corrigido no mesmo dia: a consulta usa esses três números (PR #91);
  - **2º teste, 10/12/2026 às 07:06** (clique do titular): **as cinco responderam e foram lidas certo** — em aberto
    ("A VENCER / VENCIDO", R$ 60,00, vence 20/06/2025, com linha digitável e Pix copia e cola), **pago** ("PAGO";
    título de R$ 150,00, vence 08/07/2024, pago R$ 1,50 em 08/07/2024, baixa em 09/07/2024 "PAGO", sem linha
    digitável nem Pix), **baixado** ("COM BAIXA SOLICITADA", o texto do código 11 da tabela; R$ 1,05, vence
    05/05/2025, com linha digitável), lista (50 pagos na primeira página, 25 pelo Pix, com mais páginas) e baixa
    (conforme seu pedido). Dois pontos para a 2b-2c-2: o valor pago 100 vezes menor que o do título no exemplo pago
    (seção 5; decidido no mesmo dia, D-a em RN12) e "com baixa solicitada" lido como baixado — [NÃO CONFERIDO] se é uma situação de passagem antes da
    baixa efetiva; um pagamento que entre nesse meio aparece na lista de pagos;
- **Respondido sem o gerente (09/12/2026)**: agência, conta e carteira do contrato de cobrança o titular tem (Net
  Empresa) e informa em Administração › Integrações › Bradesco (produção); o nosso número fica com o banco
  (`ctitloCobrCdent` 0) — a proteção contra boleto em dobro fica no INTEROS (RN6); a baixa automática em N dias vai no
  próprio boleto (`qtdDecurPrz`, dos dados do contrato no INTEROS).
- **[DÚVIDA] para a 2b-2 (formato em produção)**: o sandbox só responde aos exemplos prontos (e mascara o conteúdo
  devolvido), então não valida o pedido montado pelo INTEROS. O tipo dos campos (texto, como no exemplo de entrada do manual, × número, como na
  Collection) e a moeda (`6`, "fixo = 00006" no manual, × `9` na Collection) só se confirmam no primeiro boleto real
  em produção. [PROPOSTA] primeiro boleto real de valor baixo, para a própria empresa, cancelado (baixa) em seguida.
- **Rede**: as chamadas saem do servidor da Vercel (região `gru1`). O ambiente de desenvolvimento não alcança o
  banco (o Bradesco bloqueia e o proxy não faz mTLS): os testes reais são feitos pelo INTEROS publicado.
- **PDF do boleto (2b-2d-1, rota do INTEROS, não chama o banco)**: `GET /api/financeiro/cobrancas/[id]/boleto` —
  `application/pdf` aberto no navegador (`?download=1` baixa o arquivo `boleto-<seu número>.pdf`), `Cache-Control:
  private, no-store`; 403 sem a seção, sem «Visualizar valores» ou sem acesso ao contrato; 404 sem a cobrança ou o
  contrato; 409 com o motivo quando o boleto não pode ser gerado (RN13 e seção 5).
- **PDF do boleto no Portal do Cliente (2b-2d-2a, público, não chama o banco)**: `GET
  /portal/[token]/boleto/[nossoNumero]` — 200 `application/pdf` aberto no navegador (`boleto-<seu número>.pdf`); 404
  texto "Link inválido ou expirado" para link inválido ou nosso número malformado; 303 para a página do portal quando o
  boleto não vale mais; 503 texto com o aviso quando o PDF não pode ser gerado. Todas as respostas com `Cache-Control:
  private, no-store`, `X-Robots-Tag: noindex` e `Referrer-Policy: no-referrer`.
- **E-mail com o PDF anexo (2b-2d-2b, Resend; não chama o banco)**: o mesmo `POST https://api.resend.com/emails` de
  sempre, com `attachments` (`filename` e o conteúdo em base64), que `sendEmail` já aceitava; `sendOrRecord` ganhou
  `attachments` e só os passa quando o próprio INTEROS envia o e-mail.

## 10. Automações

- **Emissão depois de gravar (2b-2c-1)**: até a 2b-2b o provedor era chamado **antes** de a cobrança ser gravada (e o
  aditivo usava o id da 1ª tentativa, que podia virar `_r2`); com um banco de verdade isso poderia registrar boleto de
  uma cobrança que não chegou a ser criada, ou registrar duas vezes numa repetição. Desde a 2b-2c-1 a geração
  (`generateBillings`, a próxima recorrência e os aditivos) não chama o provedor (`providerChargeFields` saiu): grava
  a cobrança e o boleto vai ao banco depois, uma vez por cobrança (`src/server/finance/bank-emission.ts`).
- **Janela de emissão (2b-2c-1; decidida pelo titular em 09/12/2026: "20 dias antes (Recomendado)")**: em vez de
  registrar no banco todas as parcelas do contrato de uma vez (12 boletos registrados meses antes, com tarifa por
  boleto [NÃO CONFERIDO: tarifa do contrato] e baixa a pedir a cada cancelamento ou reajuste), a varredura
  `emissao_boletos` (horária: em `/api/cron/banco` e, depois da resposta, ao abrir Cobranças ou Contas a receber)
  registra cada boleto **N dias antes do vencimento** e «Emitir no banco» emite na hora. **N não pode ser menor que o
  primeiro lembrete da régua de cobrança**: o marco padrão "15 dias antes" (WhatsApp) já leva `{linhaDigitavel}` e
  `{linkBoleto}`, então o boleto precisa existir antes dele — por isso 20 dias; o campo da configuração lembra disso.
  A varredura roda antes da `regua_cobranca`. [PROPOSTA] conferir a régua configurada e avisar na configuração se
  algum marco vier antes de N.
- **Régua com o boleto do INTEROS (2b-2d-2b)**: sem configuração nova, os marcos com `{linkBoleto}` mandam o link do
  PDF no portal (um link novo por envio) e, por e-mail enviado pelo INTEROS, o PDF anexo; o texto de ajuda da
  configuração da régua diz isso.
- **Conciliação (2b-2c-2a e 2b-2d-4)**: `GET /api/cron/banco` (`vercel.json`: `30 8-21 * * *`, de hora em hora das 5h30
  às 18h30 de Brasília; 240 s para começar trabalho) roda, nesta ordem, `conciliacao_bancaria`, `cobrancas_vencidas`
  (a cobrança paga ontem é baixada sem passar por "vencida") e `emissao_boletos`; abrir Cobranças ou Contas a receber
  roda as mesmas depois da resposta, com o mesmo prazo, se a da hora ainda não rodou. A conciliação lê a lista de pagos
  (50 boletos por página, com valor e data) de onde a última rodada parou e dá baixa pelas regras D-a e D-b (RN12).
  Fatia que o banco não entrega inteira (não avançou a página, ou passou de 40 páginas) é pedida de novo dividida ao
  meio. O resumo em /admin/automacoes diz o período, as baixas, as baixadas pelo valor da cobrança (valor do banco fora
  da faixa), as já processadas, os pagamentos de cobrança cancelada e em dobro (com aviso), os boletos de fora do
  INTEROS, o que ficou para a próxima rodada e o motivo dos erros. A conciliação saiu de `src/server/finance/alerts.ts`
  para `src/server/finance/bank-payments.ts`.
  Medido em 29/12/2026 numa cópia local com 1.077 boletos pagos no mesmo dia (2,4 ms por ida ao banco de dados, lista a
  400 ms por página, consulta a 500 ms): com a lista, 54 s e tudo baixado numa rodada (antes, 171 s, sem respeitar o
  prazo); com a lista falhando, duas rodadas (antes, 50 boletos por dia). As 1.067 vencidas de um dia: 31 s e um aviso
  (antes, 145 s e 1.067 avisos).
- **Boleto baixado pelo banco (2b-2d-3, RN14)**: na mesma varredura, o boleto vencido é consultado enquanto a
  data-limite para pagamento não é conhecida ou depois que ela passou (uma vez por dia no máximo, até o prazo da
  rodada); baixado no banco, sai da cobrança, com aviso ao Financeiro; ainda em aberto, a data-limite fica guardada. O
  resumo em /admin/automacoes conta os boletos que saíram da cobrança.
- **Ligado (2b-2c-3)**: o `BillingProvider` do Bradesco (`src/server/integrations/bradesco/provider.ts`) usa
  `createBradescoCharge`, `getBradescoChargeDetail` (também no `getChargeStatus`), `cancelBradescoCharge`,
  `listBradescoProviderPayments` (no `listPayments`) e `findBradescoCharge` (no `findCharge`); `emissionLeadDays()` lê
  `collection.emissionLeadDays` de produção; `handleWebhook` devolve `handled: false` (o banco não manda aviso).
  `getBillingProvider()` o devolve quando o catálogo (`src/server/integrations/status.ts`) marca a cobrança como
  conectada: a opção "Bradesco — Cobrança (boleto)" é implementada e só vale com `BRADESCO_AMBIENTE=producao` (com
  credenciais em homologação, o card fica "Verificar" com o motivo e o modo manual segue — RN1). Como essa leitura é
  síncrona (só variáveis), o certificado e o contrato de cobrança, que estão no banco de dados, ficam no `blocker()` do
  provedor (`bradescoBillingReadiness` → `bradescoBillingBlocker`, regra pura em `src/domain/banking.ts`): certificado
  de produção que abre, vale hoje e não é autoassinado, e dados do contrato de cobrança. A emissão («Emitir no banco» e
  a varredura `emissao_boletos`) e a conciliação conferem antes de chamar o banco: faltando algo, «Emitir no banco»
  recusa com a mensagem (sem reservar a cobrança nem gravar recusa), a varredura não emite ("emissão parada: …" no
  resumo, e as vencidas sem boleto continuam voltando ao manual) e a conciliação fica "ignorada: …". O `createCharge`
  confere de novo, e as funções de `charge.ts` também recusam fora de produção ou sem o contrato. O cancelamento só
  pede a baixa ao provedor da cobrança emitida por ele. `cancelChargeAtProvider` já trata `alreadyPaid` (2b-2c-2c);
  a dúvida volta ao normal pela conferência no Net Empresa: «Liberar nova emissão» se o boleto não existe (2b-2c-1) ou
  «Achei o boleto no banco» se existe (2b-2c-2d-1); o boleto a conferir, por «Conferir de novo» (`findCharge` com o
  nosso número da cobrança) ou «Baixar no banco» (`cancelCharge`) (2b-2c-2d-2). Testes: `tests/integrations/bradesco-
  provider.test.ts` e `tests/integrations/bradesco-provider.dbtest.ts`.
  [PROPOSTA] para o Pix, conferir também as cobranças Pix em aberto a cada 5 minutos pelo agendador do Supabase
  (o mesmo da Central de Atendimento) e na hora em que alguém abre a cobrança — o cliente que paga Pix espera
  confirmação rápida.
- Aviso de certificado vencendo (varredura diária).

## 11. Relatórios

Cobranças por forma (boleto, Pix, manual), emitidas no banco × manuais, falhas de emissão, tempo entre pagamento e
baixa, pagamentos duplicados e parciais. [PROPOSTA] boletos pagos que não são de cobranças do INTEROS (emitidos à mão
no Net Empresa), hoje só contados no resumo da conciliação, e baixas pelo valor da cobrança com valor do banco
diferente (D-a).

## 12. Dashboards

Financeiro: "a receber" com a situação no banco; painel da integração com a última conferência, falhas recentes e
validade do certificado.

## 13. Indicadores

% de cobranças emitidas automaticamente; % de baixas automáticas; tempo médio pagamento → baixa; falhas de emissão
por dia; dias até o vencimento do certificado.

## 14. Auditoria

Envio, troca e remoção do certificado (com a impressão digital, nunca o conteúdo), troca da chave Pix, testes de
conexão, boleto de teste e «Testar consulta, lista e baixa» (`teste_consulta_lista_baixa`, com o resultado de cada
operação); por cobrança: emissão, cancelamento e baixa (já em `payment_events` e no histórico do contrato). Desde a
2b-2c-1, na cobrança: boleto registrado no banco (nosso número; emissão automática ou «Emitir no banco», com quem
clicou), recusa do banco, emissão em dúvida, boleto a conferir, venceu sem boleto e emissão liberada (quem conferiu no
Net Empresa); prazo de emissão na auditoria dos dados da cobrança (`emissionLeadDays`). Desde a 2b-2c-2a: baixa pela
conciliação (`payment.approved` com origem "conciliação bancária" e o nosso número; pelo «Conferir pagamento no
banco», em nome de quem clicou) e notas na cobrança "Valor pago
diferente do boleto" (com os dois valores), "Pagamento de cobrança cancelada" e "Possível pagamento em dobro"; cada
aviso fica também em `payment_events` (resultado "ignorado"), o que impede repeti-lo. Desde a 2b-2c-2c: nota "Cobrança
mantida, boleto pago no banco" (com o que o banco disse e o que conferir), `keptPaidBillingIds` no `contract.cancelled`
e no `billing.created` do aditivo, e `billingsRebuilt.keptPaid` no aditivo aplicado. Desde a 2b-2c-2d-1: "Boleto
achado no banco ligado à cobrança" (`billing.updated` com `emission: "ligado"`, o nosso número informado, quem
informou e o erro da emissão que estava em dúvida); a baixa na hora do boleto já pago, como no «Conferir pagamento no
banco», em nome de quem informou. Desde a 2b-2c-2d-2 (`billing.updated`, em nome de quem clicou): "Boleto conferido de
novo no banco e liberado" (`emission: "conferido"`, com as diferenças que havia), "Boleto baixado no banco"
(`emission: "baixado"`, com as diferenças, o que o banco disse e se a cobrança ficou sem boleto) e "Boleto a baixar já
pago no banco" (`emission: "ja_pago"`). Desde a 2b-2d-1: gerar o PDF do boleto é leitura e não é auditado (como abrir
a cobrança ou a 2ª via); a troca da razão social e do endereço do beneficiário entra no registro dos dados da cobrança
(`dados_cobranca`, com quem e quando). Desde a 2b-2d-2a: abrir o PDF pelo Portal do Cliente também é leitura — não
conta acesso ao link nem gera evento (como a nota fiscal no portal); a abertura da página do portal continua contada
(`portal.accessed`, 1×/dia por link). Desde a 2b-2d-2b: o e-mail enviado pelo INTEROS com o PDF do boleto grava na
comunicação a linha "Anexo: boleto-<seu número>.pdf", e o evento `email.sent` ganha " · PDF do boleto anexo" no
título e `attachments` no payload; o link do boleto fica mascarado ("[link do boleto em PDF — não fica registrado]")
na comunicação, no evento e nas tarefas da régua; o link do portal criado no envio guarda a comunicação que o levou e
o rótulo ("Boleto · Mensalidade 3", "Régua · 7 dias antes · Mensalidade 3"). Desde a 2b-2d-3: "Boleto baixado pelo
banco" (`billing.updated` com `emission: "baixado_pelo_banco"`, o nosso número, a situação no banco, a data da baixa e
a data-limite; em nome do sistema na conciliação ou de quem clicou em «Conferir pagamento no banco»), o aviso ao
Financeiro uma vez por boleto (chave `boleto_baixado_banco_<cobrança>_<nosso número>`) e o histórico
`writtenOffBoletos` na própria cobrança. Guardar a data-limite para pagamento não gera evento (é dado do banco, como a
situação).

## 15. Segurança

- mTLS com o banco; Client ID/Secret só na Vercel; certificado e senha cifrados no cofre (AES-256-GCM, chave
  `INTEGRATIONS_SECRET_KEY` ou derivada de `SESSION_COOKIE_SECRET`); nunca no navegador, em logs ou no chat.
- Só o papel admin configura; só a parte pública pode ser baixada.
- [PROPOSTA] usar um e-CNPJ A1 **dedicado** à integração (não o mesmo das notas fiscais): pode ser revogado sem
  afetar o resto.
- [PROPOSTA] definir `INTEGRATIONS_SECRET_KEY` antes de enviar o certificado de produção: assim trocar o
  `SESSION_COOKIE_SECRET` não obriga a reenviar o certificado.
- Homologação separada de produção (RN1).
- PDF do boleto (2b-2d-1): gerado no servidor a cada pedido, nunca guardado nem posto em cache (`private, no-store`);
  a rota exige sessão e as mesmas permissões da cobrança; o dinheiro vai para a conta do código de barras, e o PDF só
  sai se ela for a do contrato de cobrança (RN13) — trocar a razão social ou o endereço não desvia pagamento.
- PDF do boleto no Portal do Cliente (2b-2d-2a): protegido pelo token de 256 bits do link (revogável, com validade);
  só o boleto em aberto do próprio cliente dono do link; o nosso número na URL é o impresso no boleto (não é id
  interno nem segredo) e sozinho não abre nada; nada em cache, nada indexado e sem Referer (o token está na URL); o
  motivo de um PDF que não sai fica só no log do servidor, sem o token.
- Link do boleto nas mensagens (2b-2d-2b): o token não é gravado — comunicação, evento, tarefa e log levam o link
  mascarado, com marcador próprio para o do boleto (`redactPortalUrl`), e `scripts/seed/verify.ts` (v) acusa token em
  claro; o PDF anexo é gerado na hora e vai só ao provedor de e-mail, no envio (nada guardado); o link do boleto abre
  também o portal (mesmo token), o mesmo público do `{linkPortal}`: o contato de cobrança do cliente.

## 16. Melhorias futuras

Pix Automático (recorrência); conciliação pelo extrato (API de extrato); DDA; outros bancos na mesma
coleção `bank_integrations`; webhook com mTLS por um intermediário que confira o certificado do banco.
[PROPOSTA] Do PDF do boleto (2b-2d): guardar as regras do boleto (multa, juros e baixa) na cobrança na emissão, para o
texto do PDF não mudar com os dados da cobrança; página de erro amigável (em vez do texto da API) para todos os
arquivos do Financeiro abertos em aba nova e para os avisos do PDF no Portal do Cliente; registrar "o cliente abriu o
boleto" (uma vez por dia e por cobrança) para o Financeiro e a régua saberem que o boleto chegou.
[PROPOSTA] Do boleto baixado pelo banco (2b-2d-3): «Emitir 2ª via no banco» — um boleto novo para a cobrança vencida,
com novo vencimento e os encargos do atraso, sem passar pelo Net Empresa; pedir a 2ª via pelo próprio portal (vira
tarefa do Financeiro), para quem não usa WhatsApp; esconder do cliente o boleto já no dia seguinte à data-limite, antes
da baixa do banco (se o banco demorar a baixar); avisar o cliente quando o boleto for baixado, junto com a 2ª via.
