# Integração com o Bradesco — boleto e Pix com QR Code

Especificação (16 itens) da emissão de boletos e Pix pelo Bradesco a partir das cobranças do INTEROS, com baixa
automática e conciliação. Marcas: **[PROPOSTA]** decisão sugerida, ainda não aprovada; **[DÚVIDA]** depende de
resposta do titular ou do banco; **[NÃO CONFERIDO]** informação de fonte secundária ou de memória, a confirmar na
documentação oficial antes de virar código.

**Situação (02/12/2026)**

| Parte | O quê | Situação |
| --- | --- | --- |
| 1 | Certificado digital no cofre, chave Pix e painel em Administração › Integrações (lista do que falta) | em implementação |
| 2 | Pix: token com mTLS, cobrança com vencimento e imediata, copia e cola e QR Code, consulta e baixa automática, «Testar conexão» | aguarda a documentação oficial e o certificado cadastrado no banco |
| 3 | Boleto: registro, consulta, baixa automática e cancelamento | aguarda a documentação oficial e os dados do convênio |

**Fontes e grau de confiança**

- **Conferido — padrão da API Pix do Banco Central** (OpenAPI 2.x publicado pelo BCB): `PUT/GET/PATCH /cob/{txid}`,
  `PUT/GET/PATCH /cobv/{txid}`, `GET /pix`, `PUT/GET/DELETE /webhook/{chave}`; OAuth 2.0 (client credentials) com
  mTLS; a resposta da cobrança traz `pixCopiaECola` (o BR Code, até 512 caracteres); situações `ATIVA`, `CONCLUIDA`,
  `REMOVIDA_PELO_USUARIO_RECEBEDOR`, `REMOVIDA_PELO_PSP`; o serviço de webhook do recebedor é protegido por mTLS.
- **Conferido em trecho do manual oficial do Bradesco ("Layout API PIX")**: autenticação OAuth 2.0 *Client
  Credentials* com TLS mútuo (RFC 8705, token vinculado ao certificado); um certificado para homologação e outro para
  produção, ou o mesmo usado em homologação e depois trocado para produção.
- **[NÃO CONFERIDO] — guia de um ERP de mercado e fórum de desenvolvedores**: em produção o certificado deve ser
  ICP-Brasil A1, RSA de 2048 bits ou mais; em homologação um autoassinado é aceito; o token do Pix fica em
  `/auth/server/oauth/token` no endereço de produção `qrpix.bradesco.com.br` (o de homologação não foi encontrado).
- **[NÃO CONFERIDO] — bibliotecas de terceiros e notas de ERP para a API de Cobrança**: também mTLS + token com o
  certificado `.pfx`; o registro de boleto por API precisa ser liberado no convênio pelo gerente; os endereços de
  autenticação, registro e baixa mudaram recentemente.
- Os sites do Bradesco (biblioteca de APIs e PDFs oficiais) respondem "Access Denied" ao ambiente de desenvolvimento:
  a documentação oficial das duas APIs precisa ser baixada pelo titular no portal e anexada à conversa (não é
  segredo). Nada das partes 2 e 3 é escrito antes disso.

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
- **RN3 — Certificado aceito**: RSA de 2048 bits ou mais; dentro da validade; chave privada correspondente ao
  certificado. Em produção, ICP-Brasil A1 [NÃO CONFERIDO]: o painel avisa quando o emissor não é ICP-Brasil, mas não
  bloqueia (quem recusa é o banco). Certificado de outro CNPJ: aviso.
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
2. Administração › Integrações › Bradesco: enviar o certificado (`.pfx` + senha).
3. Baixar a parte pública (`.pem`) e cadastrá-la no Bradesco, na aplicação de cada API (ou com o suporte de APIs do
   banco) [NÃO CONFERIDO: onde exatamente — a documentação oficial dirá].
4. Informar a chave Pix.
5. «Testar conexão» (parte 2).
6. Produção: credenciais de produção na Vercel, `BRADESCO_AMBIENTE=producao`, certificado de produção.

**Operação**

Financeiro gera as cobranças do contrato → o INTEROS emite no Bradesco (Pix ou boleto) → o cliente recebe pelo
e-mail/WhatsApp de cobrança o QR Code/copia e cola ou a linha digitável → paga → o INTEROS confere no banco e baixa →
o contrato segue (liberação, comissões, implantação).

## 7. Papéis e permissões

- `admin.integracoes` (tela, papel admin) — já existe.
- **Nova ação `admin.integracoes.bradesco-configurar`** (admin, sensível): enviar, trocar ou remover o certificado e
  salvar a chave Pix. Baixar a parte pública não exige mais que a tela (não é segredo).
- Parte 2: `admin.integracoes.bradesco-testar`.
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

- **Pix (padrão BCB, conferido)**: token `POST` (client credentials, `Authorization: Basic`, mTLS); `PUT /cobv/{txid}`
  e `PUT /cob/{txid}`; `GET /cob(v)/{txid}` (situação e `pix[]`); `PATCH /cob(v)/{txid}` com
  `status: REMOVIDA_PELO_USUARIO_RECEBEDOR` (cancelar); `GET /pix?inicio&fim` (conciliação por período);
  `PUT /webhook/{chave}`.
- **Endereços do Bradesco (homologação e produção), prefixos de versão e eventuais endpoints próprios**: [NÃO
  CONFERIDO] — da documentação oficial.
- **Cobrança (boleto)**: [NÃO CONFERIDO] — contrato inteiro a partir da documentação oficial.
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

Gerar no INTEROS um certificado autoassinado para homologação (se o banco aceitar); boleto híbrido (boleto com QR
Code Pix); Pix Automático (recorrência); conciliação pelo extrato (API de extrato); DDA; outros bancos na mesma
coleção `bank_integrations`; webhook com mTLS por um intermediário que confira o certificado do banco.
