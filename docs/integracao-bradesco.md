# Integração com o Bradesco — boleto e Pix com QR Code

Especificação (16 itens) da emissão de boletos e Pix pelo Bradesco a partir das cobranças do INTEROS, com baixa
automática e conciliação. Marcas: **[PROPOSTA]** decisão sugerida, ainda não aprovada; **[DÚVIDA]** depende de
resposta do titular ou do banco; **[NÃO CONFERIDO]** informação de fonte secundária ou de memória, a confirmar na
documentação oficial antes de virar código.

**Situação (02/12/2026)**

| Parte | O quê | Situação |
| --- | --- | --- |
| 1 | Certificado digital no cofre, chave Pix e painel em Administração › Integrações (lista do que falta) | pronto (PR #73) |
| 2a | Token com mTLS conforme o manual oficial, cache do token, «Testar conexão», regras do certificado do manual e certificado autoassinado gerado pelo INTEROS para a homologação | em implementação |
| 2b | Emissão: API **Cobrança com QR Code** (boleto com o QR Code Pix) — registro, consulta, baixa automática, cancelamento e webhook | aguarda o manual da API (Cobrança com QR Code) e o certificado cadastrado no banco |
| 3 | API Pix avulsa (cob/cobv), se ainda fizer falta depois da 2b | a decidir |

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
- Os sites do Bradesco respondem "Access Denied" ao ambiente de desenvolvimento: cada manual oficial é baixado pelo
  titular e anexado à conversa (não é segredo). A emissão (2b) só é escrita com o manual da Cobrança com QR Code.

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
- **RF5 — Pix (parte 2)**: ao gerar as cobranças (`generateBillings`/`providerChargeFields`) de um contrato com forma
  de pagamento Pix, cria a cobrança no Bradesco e guarda o copia e cola e o QR Code na cobrança, que aparecem no
  painel da cobrança, no e-mail/WhatsApp de cobrança e na 2ª via. [PROPOSTA] cobrança com vencimento (`cobv`) para
  mensalidades e adesão; imediata (`cob`) para venda simples (certificados), que é paga na hora.
- **RF6 — Boleto (parte 3)**: registra o boleto no convênio e guarda linha digitável, código de barras e nosso
  número (e o PDF, se a API devolver; [DÚVIDA] se não devolver, gerar o PDF no INTEROS).
- **RF7 — Baixa automática (partes 2 e 3)**: consulta no banco das cobranças abertas emitidas nele e baixa com
  `registerPayment(source: "conciliacao" | "provedor")`, deduplicada em `payment_events`; botão «Conferir pagamento»
  na cobrança.
- **RF8 — Cancelamento (partes 2 e 3)**: cancelar a cobrança ou o contrato no INTEROS cancela no banco
  (`cancelChargeAtProvider`, que já existe); falha do banco não impede o cancelamento local (fica em nota).
- **RF9 — Avisos**: certificado vencendo (30, 15 e 7 dias) e falhas de emissão (nota no contrato + aviso ao
  Financeiro, como já acontece com falha de provedor).

## 4. Regras de negócio

- **RN1 — Um ambiente por implantação**: `BRADESCO_AMBIENTE` = `homologacao` ou `producao` (aceita com acento e em
  maiúsculas). Certificado e chave Pix são guardados **por ambiente**: trocar o ambiente não mistura os dados.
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
  cobrança; repetir a emissão não duplica a cobrança no banco. [PROPOSTA] o mesmo para o "seu número" do boleto.
- **RN7 — Valor e encargos**: o valor é o da cobrança. Multa, juros e desconto seguem as regras do convênio,
  configuradas uma vez [DÚVIDA: valores a informar pelo titular].
- **RN8 — Baixa só com confirmação do banco**: Pix `CONCLUIDA` com o pagamento em `pix[]` (valor e horário); boleto
  liquidado. Recebido a menor que a tolerância vira pendência (`partialPaidAmount`), regra que já existe.
- **RN9 — Segredos**: Client ID e Client Secret na Vercel; certificado e senha no cofre do INTEROS (AES-256-GCM).
  Nada disso vai para o navegador, para logs ou para o chat.

## 5. Casos especiais

- `.pfx` antigo (RC2-40/3DES): o Node 22 recusa ("Unsupported PKCS12 PFX data"); a leitura usa `node-forge` e
  entrega ao TLS a chave e o certificado em PEM.
- Senha errada; arquivo que não é certificado; `.pfx` sem chave privada; chave que não corresponde ao certificado;
  certificado vencido ou que ainda não vale; chave menor que 2048 bits: recusa com mensagem clara, nada é gravado.
- Arquivo com a cadeia (intermediárias): guardada junto e enviada no TLS.
- Troca de `SESSION_COOKIE_SECRET` (sem `INTEGRATIONS_SECRET_KEY`) ou da própria `INTEGRATIONS_SECRET_KEY`: o
  certificado gravado não abre mais; o painel pede para enviar de novo.
- Banco fora do ar na emissão: a cobrança fica "aguardando emissão manual" com nota no contrato (como hoje).
  [PROPOSTA] botão «Emitir no banco» na cobrança para tentar de novo.
- Cliente paga duas vezes (Pix e boleto da mesma cobrança, ou Pix repetido): a primeira baixa vale; a segunda vira
  aviso ao Financeiro para devolução [PROPOSTA].
- Pix devolvido pelo recebedor (`/pix/{e2eid}/devolucao`): [DÚVIDA] estorno automático ou só aviso.
- Certificado vencendo: avisos; vencido: o banco recusa e o painel mostra "vencido".

## 6. Fluxo do usuário

**Configuração (uma vez por ambiente)**

1. Vercel: `BRADESCO_AMBIENTE` + Client ID/Secret do Pix e da Cobrança (feito em 02/12/2026).
2. Administração › Integrações › Bradesco: enviar o certificado com que a credencial foi gerada (`.pfx` + senha, ou
   `.crt` + `.key`). Sem esse arquivo, na homologação: «Gerar certificado de homologação» (razão social + CNPJ).
3. Baixar a parte pública (`.pem`). Se a credencial ainda não foi gerada com ele, gerar (ou gerar de novo) a credencial
   no portal com esse arquivo e atualizar o Client ID/Secret na Vercel, se mudarem.
4. Informar a chave Pix.
5. «Testar conexão»: o Bradesco aceitou o certificado e as credenciais de cada API.
6. Produção: credenciais de produção na Vercel, `BRADESCO_AMBIENTE=producao`, e-CNPJ A1 de certificadora.

**Operação**

Financeiro gera as cobranças do contrato → o INTEROS emite no Bradesco (Pix ou boleto) → o cliente recebe pelo
e-mail/WhatsApp de cobrança o QR Code/copia e cola ou a linha digitável → paga → o INTEROS confere no banco e baixa →
o contrato segue (liberação, comissões, implantação).

## 7. Papéis e permissões

- `admin.integracoes` (tela, papel admin) — já existe.
- **Nova ação `admin.integracoes.bradesco-configurar`** (admin, sensível): enviar, trocar ou remover o certificado e
  salvar a chave Pix. Baixar a parte pública não exige mais que a tela (não é segredo).
- `admin.integracoes.bradesco-testar` (admin): «Testar conexão» (parte 2a). O gerador do certificado de homologação
  usa `admin.integracoes.bradesco-configurar`.
- Financeiro: as permissões de cobrança que já existem (gerar, cancelar, registrar pagamento).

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
}
```

`Billing` já tem o que as partes 2 e 3 precisam: `provider: "bradesco"`, `externalId` (txid ou nosso número),
`chargeStatus`, `pix { copiaECola, qrCodeUrl }`, `boleto { linhaDigitavel, nossoNumero, codigoBarras, banco }`,
`paymentSource`, `externalPaymentId` (endToEndId do Pix).

## 9. APIs e integrações

- **Token (conferido, manual mTLS)**: `POST <host>/auth/server-mtls/v2/token`, formulário `grant_type`,
  `client_id`, `client_secret`, com mTLS — implementado em `src/server/integrations/bradesco/client.ts`.
- **Pix (padrão BCB, conferido)**: `PUT /cobv/{txid}`
  e `PUT /cob/{txid}`; `GET /cob(v)/{txid}` (situação e `pix[]`); `PATCH /cob(v)/{txid}` com
  `status: REMOVIDA_PELO_USUARIO_RECEBEDOR` (cancelar); `GET /pix?inicio&fim` (conciliação por período);
  `PUT /webhook/{chave}`.
- **Cobrança com QR Code (boleto com QR Code Pix)**: caminhos, campos e webhook a partir do Manual do produto e da
  Collection (a receber). Pelo nome, um só boleto atende quem paga pelo código de barras ou pelo Pix [DÚVIDA até o
  manual].
- **Webhook**: o padrão BCB exige mTLS no servidor que recebe; a Vercel não confere certificado de cliente.
  [DÚVIDA] se o Bradesco aceita webhook sem mTLS. [PROPOSTA] começar pela consulta ativa (item 10) e ligar o webhook
  depois, se possível.
- **QR Code**: gerado no INTEROS a partir do `pixCopiaECola` [PROPOSTA: biblioteca `qrcode`, na parte 2].
- **Rede**: as chamadas saem do servidor da Vercel (região `gru1`). O ambiente de desenvolvimento não alcança o
  banco (o Bradesco bloqueia e o proxy não faz mTLS): os testes reais são feitos pelo INTEROS publicado.

## 10. Automações

- Emissão automática ao gerar cobranças (já ligada a `providerChargeFields`/`generateBillings` quando conectado).
- Conciliação: a varredura `conciliacao_bancaria` (diária) consulta as cobranças abertas emitidas no banco.
  [PROPOSTA] para o Pix, conferir também as cobranças Pix em aberto a cada 5 minutos pelo agendador do Supabase
  (o mesmo da Central de Atendimento) e na hora em que alguém abre a cobrança — o cliente que paga Pix espera
  confirmação rápida.
- Aviso de certificado vencendo (varredura diária).

## 11. Relatórios

Cobranças por forma (boleto, Pix, manual), emitidas no banco × manuais, falhas de emissão, tempo entre pagamento e
baixa, pagamentos duplicados e parciais.

## 12. Dashboards

Financeiro: "a receber" com a situação no banco; painel da integração com a última conferência, falhas recentes e
validade do certificado.

## 13. Indicadores

% de cobranças emitidas automaticamente; % de baixas automáticas; tempo médio pagamento → baixa; falhas de emissão
por dia; dias até o vencimento do certificado.

## 14. Auditoria

Envio, troca e remoção do certificado (com a impressão digital, nunca o conteúdo), troca da chave Pix, testes de
conexão; por cobrança: emissão, cancelamento e baixa (já em `payment_events` e no histórico do contrato).

## 15. Segurança

- mTLS com o banco; Client ID/Secret só na Vercel; certificado e senha cifrados no cofre (AES-256-GCM, chave
  `INTEGRATIONS_SECRET_KEY` ou derivada de `SESSION_COOKIE_SECRET`); nunca no navegador, em logs ou no chat.
- Só o papel admin configura; só a parte pública pode ser baixada.
- [PROPOSTA] usar um e-CNPJ A1 **dedicado** à integração (não o mesmo das notas fiscais): pode ser revogado sem
  afetar o resto.
- [PROPOSTA] definir `INTEGRATIONS_SECRET_KEY` antes de enviar o certificado de produção: assim trocar o
  `SESSION_COOKIE_SECRET` não obriga a reenviar o certificado.
- Homologação separada de produção (RN1).

## 16. Melhorias futuras

Pix Automático (recorrência); conciliação pelo extrato (API de extrato); DDA; outros bancos na mesma
coleção `bank_integrations`; webhook com mTLS por um intermediário que confira o certificado do banco.
