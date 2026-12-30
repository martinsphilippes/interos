# ConnectInter na Meta (WhatsApp dos escritórios)

O que a Intercert faz uma vez na Meta para o ConnectInter funcionar, e o que cada escritório faz depois, no portal. O módulo
está descrito na [seção 8.9](portal-contador/05-modulos-de-trabalho.md); o WhatsApp da própria Intercert, na Central, é outra
ligação: [integracao-whatsapp.md](integracao-whatsapp.md).

**Situação (30/12/2026):** publicado, mas nenhum escritório vê o módulo enquanto faltarem as variáveis do passo 4. Foi testado
só com a Meta simulada. Faltam o aplicativo, a aprovação dele e o teste com um número. Os nomes de menu abaixo são os do
painel nesta data, e a Meta costuma mudá-los.

## Resumo

| Passo | Quem | Depende da Meta? |
| --- | --- | --- |
| 1. Verificar a empresa | Intercert | Sim, até 14 dias úteis ([prazo](https://www.facebook.com/business/help/2058515294227817)). **Comece por este** |
| 2. Criar o aplicativo | Intercert | Não |
| 3. Preparar a autorização dos escritórios | Intercert | Não |
| 4. Pôr as quatro variáveis na Vercel | Intercert | Não |
| 5. Apontar os avisos | Intercert | Não |
| 6. Pedir a análise, com dois vídeos | Intercert | Sim, cerca de um dia ([guia](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review)) |
| 7. Publicar o aplicativo e testar com um escritório | Intercert e o escritório | Não |
| 8. Abrir para os outros | Cada escritório | Não |

Os passos 1 a 3 e 6 não precisam do módulo no ar: dá para adiantar tudo isso já.

## 1. Verificar a empresa

Em `business.facebook.com`, Configurações do negócio › Central de segurança (*Security Center*) › **Iniciar verificação**, no
portfólio da Intercert. Tenha em mãos o cartão do CNPJ e um comprovante de endereço ou telefone. O nome e o endereço no
portfólio precisam ser iguais aos do CNPJ, letra por letra: é o motivo mais comum de recusa. Se o portfólio da Central já
está verificado, este passo está feito.

A outra verificação que a Meta pedia, a de acesso, [acabou em outubro de
2026](https://developers.facebook.com/blog/post/2026/10/09/retiring-access-verification-for-tech-provider-apps/).

## 2. Criar o aplicativo

Em `developers.facebook.com/apps`, **Criar aplicativo**, caso de uso **Conectar com clientes pelo WhatsApp** (*Connect with
customers through WhatsApp*), ligado ao portfólio da Intercert. É um aplicativo **só do ConnectInter**, e não o da Central:
ele age em nome dos escritórios, passa por outra análise e pode parar sem levar o atendimento da Intercert junto.

Em Configurações › Básico, preencha o que a Meta exige para publicar:

| Campo | O que pôr |
| --- | --- |
| Ícone | O do Interos, quadrado, de 512 a 1.024 pixels |
| Categoria | Negócios e páginas |
| Política de privacidade | `https://interos.com.br/privacidade` |
| Exclusão de dados do usuário | O mesmo endereço, na opção de URL com instruções |

A página de privacidade ainda diz que o Interos é um sistema interno. Antes da análise, ela precisa falar do Portal do
Contador e de como pedir a exclusão. Sugestão, para quem cuida do jurídico conferir:

> **Portal do Contador e WhatsApp dos escritórios.** Escritórios contábeis usam o Interos para atender os próprios clientes.
> Nesses dados, o escritório é o controlador e a Intercert, a operadora: guarda e mostra as informações só à equipe do
> escritório, para o que ele pediu. Quando o escritório liga o WhatsApp dele, passam pelo Interos as mensagens, os arquivos e o
> telefone de quem conversa com ele. A Intercert não lê essas conversas nem as usa para outro fim.
>
> **Como pedir a exclusão.** Peça ao escritório que atende você, que apaga a conversa no próprio sistema, ou escreva para
> [e-mail do encarregado]. O pedido é atendido em [prazo], salvo o que a lei manda guardar.

## 3. Preparar a autorização dos escritórios

É o que abre a página da Meta quando o responsável clica em **Ligar um número**. Em **Login do Facebook para Empresas**
(*Facebook Login for Business*):

1. **Configurações**: em *URIs de redirecionamento OAuth válidos*, cole os dois endereços:
   `https://interos.com.br/portal-contador/conversas/ajustes` e
   `https://www.interos.com.br/portal-contador/conversas/ajustes`. Endereço fora da lista faz a Meta recusar a volta.
2. **Configurações do login › Criar configuração**:
   - variação: **Cadastro Incorporado do WhatsApp** (*WhatsApp Embedded Signup*);
   - chave: **usuário do sistema de integração de negócios**, com validade **Nunca**
     ([é o padrão](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business)). O modelo pronto
     que a Meta oferece emite chaves de 60 dias: não use;
   - o que o escritório compartilha: só **contas do WhatsApp**;
   - permissões: só `whatsapp_business_management` e `whatsapp_business_messaging`.

Se a chave sair com validade, o número funciona, e o responsável recebe um aviso para renovar antes de vencer.

## 4. Pôr as variáveis na Vercel

Projeto INTEROS › Settings › Environment Variables, ambiente **Production**. As quatro juntas ligam o módulo: faltando uma, ele
não aparece para ninguém. Depois de salvar, faça um novo deploy. Nunca mande esses valores por chat ou e-mail.

| Variável | Onde achar |
| --- | --- |
| `CONNECTINTER_META_APP_ID` | Configurações › Básico, ID do aplicativo |
| `CONNECTINTER_META_APP_SECRET` | Configurações › Básico, Chave secreta |
| `CONNECTINTER_META_CONFIG_ID` | A configuração criada no passo 3 |
| `CONNECTINTER_META_VERIFY_TOKEN` | Um texto longo inventado por vocês, repetido no passo 5 |

Confira em Administração › Integrações: o cartão **ConnectInter** passa a "Conectado". Ele diz só que as variáveis chegaram, e
não que a Meta aprovou.

`INTEGRATIONS_SECRET_KEY` cifra a chave de cada escritório. Trocá-la depois obriga todos a ligar o número de novo.

## 5. Apontar os avisos

No caso de uso do WhatsApp › Configuração, só depois do deploy do passo 4:

1. URL de callback: `https://interos.com.br/api/webhooks/connectinter`.
2. Token de verificação: o mesmo de `CONNECTINTER_META_VERIFY_TOKEN`.
3. Assine os campos:

| Campo | Para quê |
| --- | --- |
| `messages` | Mensagens que chegam, e se as mandadas foram entregues e lidas |
| `smb_message_echoes` | O que o escritório escreve pelo celular |
| `smb_app_state_sync` | Os contatos do celular |
| `history` | As conversas dos últimos seis meses |
| `account_update` | O escritório tirou o acesso, ou o número caiu |
| `message_template_status_update` e `template_category_update` | Modelo aprovado, recusado ou que mudou de preço |
| `phone_number_quality_update` e `business_capability_update` | Quantas pessoas o número alcança por dia |

A conta de cada escritório é assinada sozinha quando ele liga o número.

## 6. Pedir a análise

No caso de uso do WhatsApp › **Integração de provedor de tecnologia** (*Tech Provider onboarding*) › Começar a análise, peça
acesso avançado às duas permissões do passo 3. Vai um vídeo e um texto para cada uma, e a Meta aceita vídeos feitos no painel
dela, sem o ConnectInter pronto:

| Permissão | O vídeo mostra | O texto diz |
| --- | --- | --- |
| `whatsapp_business_messaging` | Uma mensagem saindo de Configuração da API e chegando no WhatsApp de um celular | "Escritórios contábeis respondem os clientes deles e mandam guias e documentos pelo Interos, com o próprio número." |
| `whatsapp_business_management` | Um modelo sendo criado no Gerenciador do WhatsApp | "O Interos liga o número do escritório, cria os modelos de mensagem dele e mostra a situação de cada um." |

A Meta [pede](https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings) painel em inglês, ou
legenda em inglês, e gravação em 1080p ou mais. Ela não ouve o áudio. Mostre os dois lados: quem manda e o celular que recebe.

## 7. Publicar e testar com um escritório

Aprovado, mude o aplicativo para **Ativo**. Antes disso a Meta não entrega mensagens de verdade, e só quem tem função no
aplicativo consegue autorizar.

1. Ligue o módulo para um escritório de confiança em Administração › Parceiros › (escritório) › Submódulos. Ele exige o
   DriveInter, que guarda os arquivos das conversas.
2. O responsável liga o número em Conversas › Ajustes, com o celular do escritório na mão.
3. Confira, nesta ordem:

| Teste | O que deve acontecer |
| --- | --- |
| Mandar um "oi" de outro celular | Aparece em Para responder em segundos, e também no celular do escritório |
| Responder pelo portal | Chega ao cliente, e aparece no celular do escritório |
| Responder pelo celular | Aparece na conversa do portal, com "Pelo celular" |
| Mandar um "oi" com a saudação automática do celular ligada | A conversa continua em Para responder. Se sair de lá, desligue a saudação no celular |
| Mandar foto, áudio e PDF, nos dois sentidos | Abrem dos dois lados |
| Mandar os modelos, em Ajustes | Ficam aprovados em minutos, ou até um dia |
| Mandar um envio com duas guias, a dois números da própria equipe | Chegam com o PDF, e o acompanhamento mostra entregue e lida |
| Ver o custo no Gerenciador do WhatsApp | Bate com "Uso do mês" |

## 8. Abrir para os escritórios

A Meta aceita [até 200 escritórios novos por
semana](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider)
depois da verificação e da análise; antes, 10. Comece com poucos (veja [Risco conhecido](#risco-conhecido)).

O que cada escritório precisa ter:

| O quê | Por quê |
| --- | --- |
| WhatsApp **Business** atualizado (2.24.17 ou mais novo) no celular do número | O comum não liga. Passar de um para o outro, no mesmo aparelho, mantém as conversas |
| Alguns dias de uso do número no Business | A Meta recusa número recém-instalado; quem já passou por isso fala em sete dias |
| O Facebook de quem administra a empresa | Autoriza na página da Meta |
| Um cartão, cadastrado no Gerenciador do WhatsApp | Sem ele, saem só as respostas grátis |

Número sem WhatsApp também serve: a Meta confirma por SMS ou ligação, e ele passa a existir só no portal.

O que muda no celular do escritório:

- as conversas continuam lá, e o que sai por um lado aparece no outro;
- o WhatsApp Web e os outros aparelhos conectados podem sair, e precisam ser conectados de novo;
- grupos ficam só no celular: a Meta não os entrega;
- é preciso abrir o aplicativo ao menos uma vez a cada 14 dias, ou o número cai;
- dos arquivos antigos, vêm os dos últimos 14 dias.

## Quanto custa

Quem paga é o escritório, direto à Meta. A tabela de 01/10/2026, sem impostos
([regra](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages),
[valores em reais, por terceiros](https://www.socialhub.pro/blog/preco-whatsapp-api-2026-brasil/)):

| Mensagem | Preço |
| --- | --- |
| Recebida, ou mandada pelo celular | Nada |
| Resposta pelo portal em até 24 horas | Nada nas 1.000 primeiras do mês de cada número; depois, R$ 0,0350 |
| Modelo de documento, aviso ou retomada | R$ 0,0350 |
| Modelo de divulgação | R$ 0,3217 |

Os valores estão em `CHAT_PRICES` (`src/domain/partners/office-chat.ts`). A tela os usa só como estimativa: quando a Meta mudar
a tabela, troque ali. A mesma regra vale para o WhatsApp da Central.

## Quando algo dá errado

O escritório lê o motivo em português na própria tela. Os casos que chegam à Intercert:

| O que se vê | O que é | O que fazer |
| --- | --- | --- |
| O módulo não aparece no menu, mesmo ligado | Falta uma das quatro variáveis, ou o deploy depois delas | Passo 4 |
| A Meta mostra "URL bloqueada" ou "app indisponível" ao autorizar | Endereço de volta fora da lista, configuração errada ou aplicativo ainda não publicado | Passos 3 e 7 |
| Liga, mas não chega nada | Avisos não assinados, ou aplicativo em desenvolvimento | Passos 5 e 7 |
| "O acesso ao número foi retirado" | O escritório tirou o Interos na Meta, ou o aplicativo perdeu a aprovação | Se for um só, ele liga de novo; se forem todos, veja o painel do aplicativo |
| Mensagens param de aparecer e voltam sozinhas | Um aviso falhou e a rotina de cinco minutos o refez | Nada; o motivo fica nos registros da Vercel, com `[connectinter]` |

## Risco conhecido

Em julho de 2026, a Meta [restringiu o portfólio de várias empresas que ligam números de
terceiros](https://developers.facebook.com/community/threads/891379180714484/) por este mesmo caminho, inclusive no Brasil. O
aviso falava em automações, que elas negam, e a Meta não explicou. O relato é das próprias empresas, e uma delas diz que o
acesso voltou em agosto. Se acontecer aqui:

- o celular de cada escritório continua funcionando com o mesmo número, porque ele nunca sai do aplicativo;
- as conversas já guardadas continuam no portal, e só a chegada e o envio param;
- a restrição é do portfólio inteiro: o WhatsApp da Central pararia junto, se estiver no mesmo.

Por isso vale abrir aos poucos, manter o portfólio sem contas de anúncio com problema e perguntar à Meta, no suporte, se o
aplicativo do ConnectInter pode ficar num portfólio próprio, também verificado com o CNPJ da Intercert.

## O que só o teste de verdade confirma

- A ida à página da Meta com a versão 5 do Cadastro Incorporado: a Meta documenta a janela aberta por script, e a ida e volta
  por endereço é a prática de outras plataformas.
- A coexistência com número do Brasil, e o tempo mínimo de uso do número antes de ligar.
- Se o arquivo de exemplo do modelo de documento sobe com a chave da conta do escritório.
- O código que a Meta devolve quando o limite do dia acaba no meio de um envio. O envio para e segue no dia seguinte em
  qualquer dos conhecidos. A Meta conta o limite pelo portfólio do escritório; o portal, pela conta do WhatsApp ligada aqui.
  Quem também manda por outro sistema chega antes ao limite, e o resto do envio espera do mesmo jeito.
- Se a saudação e a ausência automáticas do aplicativo do celular voltam para o portal como resposta escrita à mão. Se
  voltarem, tiram a conversa de Para responder sem ninguém ter respondido: o escritório deve desligá-las no celular e usar as
  dos Ajustes do portal.
- Se o conteúdo que a Meta manda depois de um "mensagem indisponível" (código 131060) vem com o mesmo código de mensagem. Só
  assim ele completa a que já apareceu; com outro, entra como mensagem nova.
- Os preços em reais.
