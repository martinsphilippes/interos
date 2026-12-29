/**
 * Isenções justificadas da guarda de tela/ação (A15) e correções deliberadas de comportamento (A14).
 * Gerado uma vez a partir do catálogo consolidado; mantido à mão daqui em diante.
 */
import type { Exemption } from "./types";

/** Páginas públicas, funções "use server" e rotas de API que não passam por requireScreen/requirePermission. */
export const EXEMPTIONS = [
  {
    target: "src/app/page.tsx",
    kind: "page",
    // Hoje: getCurrentUser
    reason: "Raiz pública: só getCurrentUser → redirect /meu-dia ou /login (src/app/page.tsx:4-7). Sem dados.",
  },
  {
    target: "src/app/(auth)/login/page.tsx",
    kind: "page",
    // Hoje: logado → /meu-dia (l.20-21)
    reason: "Login (pública por natureza). Riscos: safeNext (l.13-17) aceita '/\\\\host' (verificar redirecionamento aberto); listDemoUsers (l.22; auth/demo.ts:26-33) expõe usuários ativos quando NEXT_PUBLIC_DEMO_MODE=true.",
  },
  {
    target: "src/app/(contador)/portal-contador/[...slug]/page.tsx",
    kind: "page",
    reason: "404 do Portal do Contador: exige a sessão do parceiro (requirePartner) e só chama notFound(); sem tela e sem dados. Existe para o endereço inexistente sob /portal-contador não cair no catch-all interno de (app).",
  },
  {
    target: "src/app/(contador)/portal-contador/criar-senha/page.tsx",
    kind: "page",
    reason: "Portal do Contador: destino das páginas enquanto a senha provisória não foi trocada (requirePortalScreen redireciona para cá). Exige a sessão do parceiro (requirePartner) e não lê dado; o layout mostra só \"Sua senha de acesso\" e as únicas ações liberadas são savePortalPasswordAction e keepPortalPasswordAction (contador.perfil.senha). Sem troca pendente, volta ao início.",
  },
  {
    target: "src/app/(auth)/ativar-conta/page.tsx",
    kind: "page",
    // Hoje: P
    reason: "Pública: só dispara e-mail de definição de senha pelo Supabase Auth no cliente. Sem leitura de dados.",
  },
  {
    target: "src/app/(auth)/redefinir-senha/page.tsx",
    kind: "page",
    reason: "Pública: destino do link de definição de senha (Supabase Auth, token no fragmento da URL). Grava a senha no Supabase Auth pelo cliente e cria a sessão por /api/auth/session, que só aceita usuário cadastrado e ativo. Sem leitura de dados.",
  },
  {
    target: "src/app/(auth)/login/microsoft/page.tsx",
    kind: "page",
    reason: "Pública: retorno do login com Microsoft (Supabase Auth, provedor azure). Só troca o token por sessão em /api/auth/session (usuário cadastrado e ativo); next restrito a caminhos internos. Sem leitura de dados.",
  },
  {
    target: "src/app/(auth)/termos/page.tsx",
    kind: "page",
    // Hoje: P
    reason: "Estática pública.",
  },
  {
    target: "src/app/(auth)/privacidade/page.tsx",
    kind: "page",
    // Hoje: P
    reason: "Estática pública.",
  },
  {
    target: "src/app/offline/page.tsx",
    kind: "page",
    // Hoje: P
    reason: "Fallback do service worker (PWA), estática.",
  },
  {
    target: "src/app/csat/[ticketId]/page.tsx",
    kind: "page",
    // Hoje: token:csat
    reason: "Pesquisa CSAT do cliente, protegida por token HMAC ?t= (csat/[ticketId]/page.tsx:39-59; support/service.ts:194-204). Recomendação: segredo dedicado obrigatório em produção (hoje cai em 'dev-only-secret' sem SESSION_COOKIE_SECRET, service.ts:195) e token mais longo.",
  },
  {
    target: "src/app/portal/[token]/page.tsx",
    kind: "page",
    // Etapa 6B (D31): token do portal (32 bytes base64url; id = sha256)
    reason: "Portal do Cliente (público, sem login): protegido pelo token de 256 bits da URL (só o hash é gravado em portal_links), revogável e com validade; somente leitura (as únicas escritas são lastAccessAt/accessCount e o evento portal.accessed 1×/dia). Inexistente, revogado e expirado têm a mesma resposta genérica; no-store e noindex. Rate limit na infraestrutura (Vercel).",
  },
  {
    target: "src/app/portal/[token]/nota/[key]/[arquivo]/route.ts#GET",
    kind: "api",
    // Faturamento (fase 1): PDF/XML da nota no Portal do Cliente.
    reason: "Portal do Cliente (público, sem login): o mesmo token de 256 bits da página; só leitura, sem registrar acesso; entrega só o PDF/XML de nota EMITIDA da própria cobrança do cliente dono do link, pela chave posicional da página. Inválido = mesma resposta genérica; no-store e noindex.",
  },
  {
    target: "src/app/portal/[token]/boleto/[nossoNumero]/route.ts#GET",
    kind: "api",
    // Bradesco 2b-2d-2a: PDF do boleto emitido pelo INTEROS no Portal do Cliente.
    reason: "Portal do Cliente (público, sem login): o mesmo token de 256 bits da página; só leitura, sem registrar acesso e sem falar com o banco; gera na hora o PDF só do boleto emitido pelo INTEROS de cobrança EM ABERTO do próprio cliente dono do link, pelo nosso número impresso no boleto (conferido de novo antes de desenhar). Inválido = mesma resposta genérica; boleto que não está mais disponível leva à página do portal; no-store, noindex e sem Referer.",
  },
  {
    target: "src/app/compartilhado/[token]/page.tsx",
    kind: "page",
    // Portal do Contador, DriveInter (seção 8.4)
    reason: "Link que um escritório parceiro criou para o cliente dele baixar arquivos (público, sem login): token de 256 bits na URL (só o hash é gravado em partner_shares), com validade e cancelável; mostra o nome do escritório e só os arquivos escolhidos, enquanto o escritório está ativo e com o módulo. Inexistente, vencido e cancelado têm a mesma resposta; no-store, noindex e sem Referer. Rate limit na infraestrutura (Vercel).",
  },
  {
    target: "src/app/compartilhado/[token]/[arquivo]/route.ts#GET",
    kind: "api",
    // Portal do Contador, DriveInter (seção 8.4)
    reason: "Arquivo do link do escritório parceiro (público, sem login): o mesmo token e as mesmas condições da página, só para os arquivos do link; conta a abertura e para de responder depois de 500. Inválido = mesma resposta genérica.",
  },
  {
    target: "src/app/cobranca/[token]/page.tsx",
    kind: "page",
    // Portal do Contador, Financeiro do escritório (seção 8.6)
    reason: "Link de pagamento que um escritório parceiro mandou a um cliente dele (público, sem login): token de 256 bits na URL (só o hash é gravado em partner_finance_links), com validade de 60 dias; somente leitura, com o nome do escritório e as contas em aberto daquele cliente (título, valor e vencimento) com o Pix da chave do escritório. Observações, histórico e outros clientes não saem. Inexistente, vencido ou de escritório inativo ou sem o módulo têm a mesma resposta; no-store, noindex e sem Referer. Rate limit na infraestrutura (Vercel).",
  },
  {
    target: "src/server/search/actions.ts#searchGlobal",
    kind: "action",
    // Hoje: requireUser (search/actions.ts:13); 'automacao' só role admin (l.16)
    reason: "Busca global: sempre permitida a quem está logado; a autorização é POR RESULTADO (canSeeHref da tela de destino + canSeeRecord do escopo) depois do cache compartilhado (search/queries.ts:221-246, 264-266). Visibilidade do controle = inicio.barra-superior.busca.ver. Filtrar por tela é A14.",
  },
  {
    target: "src/server/users/presence.ts#setPresence",
    kind: "action",
    // Hoje: requireUser + unstable_rethrow (presence.ts:18, 34)
    reason: "Atua só sobre o próprio documento users/{user.id} (presence.ts:22). Visibilidade do seletor = inicio.barra-superior.presenca.ver; a action continua aberta a todos (hoje qualquer papel chama).",
  },
  {
    target: "src/server/auth/demo-actions.ts#demoSignInAction",
    kind: "action",
    // Hoje: flag NEXT_PUBLIC_DEMO_MODE
    reason: "Pré-login (sem sessão), chamado por login-form.tsx:137. Guarda real = isDemoMode()/NEXT_PUBLIC_DEMO_MODE (auth/demo.ts:12-14, 37); cria a sessão de qualquer usuário ativo, inclusive admin, marcada como 'demo' no cookie: essa sessão fica sem o ERP e sem gestão de logins/papéis/perfis (src/server/auth/session-lock.ts). /api/health deve informar demoMode (A0).",
  },
  {
    target: "src/server/auth/demo-actions.ts#demoPartnerSignInAction",
    kind: "action",
    reason: "Pré-login do Portal do Contador (sem sessão), só fora de produção: partnerQuickAccessEnabled() = NEXT_PUBLIC_DEMO_MODE e NODE_ENV diferente de production (auth/demo.ts). Cria o cookie do parceiro marcado 'demo', que em produção nunca vale (partner-session-token.ts#partnerSessionAllowed).",
  },
  {
    target: "src/app/api/auth/session/route.ts#POST",
    kind: "api",
    // Hoje: verifyIdToken (l.47) + rejectionFor (l.17-36: doc existe e active !== false) → 403/401 JSON
    reason: "Login (troca idToken por cookie). A0: exigir active === true e organizationId correto.",
  },
  {
    target: "src/app/api/auth/session/route.ts#DELETE",
    kind: "api",
    // Hoje: nenhuma (route.ts:58-61)
    reason: "Logout idempotente (só apaga o cookie).",
  },
  {
    target: "src/app/api/cron/sweep/route.ts#GET",
    kind: "api",
    // Bearer CRON_SECRET → 401, em tempo constante (cronAuthorized, src/server/auth/cron-secret.ts).
    reason: "Cron (ator de sistema). Guarda por token.",
  },
  {
    target: "src/app/api/cron/sweep/route.ts#POST",
    kind: "api",
    // Bearer CRON_SECRET (cronAuthorized)
    reason: "Idem GET (mesmo handler).",
  },
  {
    target: "src/app/api/cron/central/route.ts#GET",
    kind: "api",
    // Bearer CRON_SECRET em tempo constante (cronAuthorized); chamado pelo pg_cron do Supabase a cada 5 min.
    reason: "Agendador da Central de Atendimento (ator de sistema). Guarda por token.",
  },
  {
    target: "src/app/api/cron/central/route.ts#POST",
    kind: "api",
    reason: "Idem GET (mesmo handler; o pg_net envia POST).",
  },
  {
    target: "src/app/api/cron/conversas/route.ts#GET",
    kind: "api",
    // Bearer CRON_SECRET em tempo constante (cronAuthorized); cron da Vercel, a cada 5 min.
    reason: "Rotina do ConnectInter: avisos do WhatsApp que ficaram para trás, envios em lote, arquivos e números (ator de sistema). Guarda por token.",
  },
  {
    target: "src/app/api/cron/conversas/route.ts#POST",
    kind: "api",
    reason: "Idem GET (mesmo handler; agendadores que enviam POST).",
  },
  {
    target: "src/app/api/cron/avisos-app/route.ts#GET",
    kind: "api",
    // Bearer CRON_SECRET em tempo constante (cronAuthorized); cron diário da Vercel, às 9h.
    reason: "Resumo do dia do AppInter para os clientes dos escritórios (ator de sistema). Guarda por token.",
  },
  {
    target: "src/app/api/cron/banco/route.ts#GET",
    kind: "api",
    // Bearer CRON_SECRET em tempo constante (cronAuthorized); cron da Vercel de hora em hora, no horário comercial.
    reason: "Conciliação bancária, cobranças vencidas e emissão de boletos (ator de sistema). Guarda por token.",
  },
  {
    target: "src/app/(cliente)/app/[office]/entrar/page.tsx",
    kind: "page",
    reason: "App do cliente do escritório: a entrada (pública por natureza). Mostra só o nome, a cor e a logo que o escritório escolheu; app inexistente ou desligado dá 404.",
  },
  {
    target: "src/app/(cliente)/app/[office]/convite/[token]/page.tsx",
    kind: "page",
    reason: "App do cliente do escritório: abre o convite de uso único. Não confere nem gasta o convite (o robô que abre links o gastaria): isso é do botão, em enterByInviteAction.",
  },
  {
    target: "src/app/(cliente)/app/[office]/icone/[tamanho]/route.ts#GET",
    kind: "api",
    reason: "App do cliente do escritório: o ícone para a tela do celular. Só a marca do escritório; o sistema do celular o busca sem o cookie.",
  },
  {
    target: "src/app/(cliente)/app/[office]/logo/route.ts#GET",
    kind: "api",
    reason: "App do cliente do escritório: a logo, que também aparece antes de entrar. Só a marca do escritório.",
  },
  {
    target: "src/app/(cliente)/app/[office]/manifesto/route.ts#GET",
    kind: "api",
    reason: "App do cliente do escritório: o manifesto de instalação (nome, cor e ícone). O navegador o busca sem o cookie.",
  },
  {
    target: "src/server/client-app/actions.ts#enterByInviteAction",
    kind: "action",
    reason: "App do cliente do escritório: troca o convite de uso único (só o hash está no banco) pela sessão da pessoa.",
  },
  {
    target: "src/server/client-app/actions.ts#requestCodeAction",
    kind: "action",
    reason: "App do cliente do escritório: manda o código de entrada ao e-mail, se ele tem acesso. A resposta é sempre a mesma: não revela quem tem.",
  },
  {
    target: "src/server/client-app/actions.ts#enterByCodeAction",
    kind: "action",
    reason: "App do cliente do escritório: confere o código (10 minutos, 5 tentativas, hash com segredo do servidor) e cria a sessão da pessoa.",
  },
  {
    target: "src/server/client-app/actions.ts#leaveAppAction",
    kind: "action",
    reason: "App do cliente do escritório: sair. Só apaga o cookie do próprio navegador; vale também com a sessão já vencida.",
  },
  {
    target: "src/app/api/csat/[ticketId]/route.ts#POST",
    kind: "api",
    // Hoje: isValidCsatToken → 403 (route.ts:22-24)
    reason: "Resposta CSAT do cliente. Guarda por token.",
  },
  {
    target: "src/app/api/versao/route.ts#GET",
    kind: "api",
    reason: "Pública: devolve só o id do deploy no ar (NEXT_PUBLIC_BUILD_ID) para a tela avisar de versão nova. Sem dados nem sessão.",
  },
  {
    target: "src/app/api/health/route.ts#GET",
    kind: "api",
    // Hoje: nenhuma (route.ts:10-26)
    reason: "Monitoramento público. A0: informar demoMode; omitir 'missing' em produção.",
  },
  {
    target: "src/app/api/webhooks/cobranca/route.ts#POST",
    kind: "api",
    // Hoje: BILLING_WEBHOOK_TOKEN timingSafeEqual → 401; sem env/provedor → 503 (route.ts:33-41)
    reason: "Webhook do provedor de cobrança (SYSTEM_ACTOR). Guarda por token.",
  },
  {
    target: "src/app/api/webhooks/leads/route.ts#POST",
    kind: "api",
    // Hoje: LEADS_WEBHOOK_TOKEN timingSafeEqual → 401 (route.ts:25-32); sem env ACEITA fora de produção
    // (l.27-29) — exigir token sempre
    reason: "Captura de leads por webhook. Guarda por token.",
  },
  {
    target: "src/app/api/webhooks/email/route.ts#POST",
    kind: "api",
    // Assinatura Svix do Resend (RESEND_WEBHOOK_SECRET) ou x-interos-token (EMAIL_INBOUND_TOKEN) → 401; sem nenhuma
    // env ACEITA fora de produção e responde 503 em produção.
    reason: "E-mail recebido do cliente (Central de Atendimento). Guarda por assinatura/token.",
  },
  {
    target: "src/app/api/voice/incoming/route.ts#POST",
    kind: "api",
    // Assinatura X-Twilio-Signature (HMAC-SHA1 com TWILIO_AUTH_TOKEN) → 401; sem a env ACEITA fora de produção e
    // responde 503 em produção.
    reason: "Telefonia (Twilio): Ligação recebida (Voice URL do número). Guarda por assinatura.",
  },
  {
    target: "src/app/api/voice/outgoing/route.ts#POST",
    kind: "api",
    // Assinatura X-Twilio-Signature (HMAC-SHA1 com TWILIO_AUTH_TOKEN) → 401; sem a env ACEITA fora de produção e
    // responde 503 em produção.
    reason: "Telefonia (Twilio): Ligação feita pelo softphone (TwiML App). Guarda por assinatura.",
  },
  {
    target: "src/app/api/voice/dial-result/route.ts#POST",
    kind: "api",
    // Assinatura X-Twilio-Signature (HMAC-SHA1 com TWILIO_AUTH_TOKEN) → 401; sem a env ACEITA fora de produção e
    // responde 503 em produção.
    reason: "Telefonia (Twilio): Resultado do toque/discagem. Guarda por assinatura.",
  },
  {
    target: "src/app/api/voice/voicemail/route.ts#POST",
    kind: "api",
    // Assinatura X-Twilio-Signature (HMAC-SHA1 com TWILIO_AUTH_TOKEN) → 401; sem a env ACEITA fora de produção e
    // responde 503 em produção.
    reason: "Telefonia (Twilio): Recado gravado no correio de voz. Guarda por assinatura.",
  },
  {
    target: "src/app/api/voice/recording/route.ts#POST",
    kind: "api",
    // Assinatura X-Twilio-Signature (HMAC-SHA1 com TWILIO_AUTH_TOKEN) → 401; sem a env ACEITA fora de produção e
    // responde 503 em produção.
    reason: "Telefonia (Twilio): Gravação concluída. Guarda por assinatura.",
  },
  {
    target: "src/app/api/webhooks/clicksign/route.ts#POST",
    kind: "api",
    // Content-Hmac (HMAC-SHA256 do corpo com CLICKSIGN_WEBHOOK_SECRET, tempo constante) → 401; sem segredo → 503.
    reason: "Assinatura eletrônica (Clicksign): avisos de assinatura, recusa e finalização (SYSTEM_ACTOR). Guarda por assinatura.",
  },
  {
    target: "src/app/api/webhooks/erp/route.ts#POST",
    kind: "api",
    // X-ERP-Signature (HMAC-SHA256 de `${t}.${corpo}` com ERP_INTERCERT_SEGREDO_EVENTOS, ±5 min, tempo constante) → 401;
    // sem segredo → 503. Cada eventId é processado uma vez só (registro reservado em transação).
    reason: "ERP Intercert: avisos de licença, mudança automática de módulos, pedido de módulo e limite do contrato (ator do sistema). Guarda por assinatura.",
  },
  {
    target: "src/app/api/webhooks/connectinter/route.ts#GET",
    kind: "api",
    reason: "ConnectInter (Meta): verificação do endereço dos avisos (hub.verify_token = CONNECTINTER_META_VERIFY_TOKEN, comparação em tempo constante). Sem dados.",
  },
  {
    target: "src/app/api/webhooks/connectinter/route.ts#POST",
    kind: "api",
    // X-Hub-Signature-256 (HMAC-SHA256 do corpo com o App Secret) → 401; sem as variáveis do módulo, 503.
    reason: "ConnectInter (Meta): mensagens e avisos dos números dos escritórios. Guarda por assinatura.",
  },
  {
    target: "src/app/api/webhooks/meta/route.ts#GET",
    kind: "api",
    reason: "Instagram/Messenger (Meta): verificação do webhook (hub.verify_token = META_VERIFY_TOKEN, comparação em tempo constante). Sem dados.",
  },
  {
    target: "src/app/api/webhooks/meta/route.ts#POST",
    kind: "api",
    // X-Hub-Signature-256 (HMAC-SHA256 do corpo com o App Secret) → 401; sem App Secret, 503 em produção.
    reason: "Instagram/Messenger (Meta): avisos de mensagens. Guarda por assinatura.",
  },
  {
    target: "src/app/api/webhooks/telegram/route.ts#POST",
    kind: "api",
    // X-Telegram-Bot-Api-Secret-Token = segredo gerado ao conectar o bot (cifrado no banco) → 401.
    reason: "Telegram: avisos do bot. Guarda pelo segredo do webhook.",
  },
  {
    target: "src/app/api/chat/start/route.ts#POST",
    kind: "api",
    // Chave pública do chat + chat ligado + site permitido + limite de novas conversas por IP (hash).
    reason: "Chat do site (público por natureza): primeira mensagem do visitante. Só cria visitante e conversa; não lê dados.",
  },
  {
    target: "src/app/api/chat/messages/route.ts#GET",
    kind: "api",
    // Token HMAC do visitante (30 dias): só as mensagens do canal «chat» das conversas dele; nota interna nunca sai.
    reason: "Chat do site: o visitante lê a própria conversa. Guarda pelo token assinado do visitante.",
  },
  {
    target: "src/app/api/chat/messages/route.ts#POST",
    kind: "api",
    // Token HMAC do visitante + limite de mensagens por minuto; id da mensagem evita duplicar.
    reason: "Chat do site: o visitante envia mensagem na própria conversa. Guarda pelo token assinado do visitante.",
  },
  {
    target: "src/app/api/voice/monitor-end/route.ts#POST",
    kind: "api",
    // Assinatura X-Twilio-Signature (HMAC-SHA1 com TWILIO_AUTH_TOKEN) → 401; sem a env ACEITA fora de produção e
    // responde 503 em produção.
    reason: "Telefonia (Twilio): Gerente saiu da supervisão da ligação. Guarda por assinatura.",
  },
  {
    target: "src/app/api/webhooks/whatsapp/route.ts#GET",
    kind: "api",
    // Hoje: hub.verify_token timingSafe → 403 (route.ts:39-46)
    reason: "Verificação da Meta.",
  },
  {
    target: "src/app/api/webhooks/whatsapp/route.ts#POST",
    kind: "api",
    // Hoje: HMAC x-hub-signature-256 ou x-interos-token → 401 (route.ts:88-103); sem env ACEITA fora de
    // produção (l.99-101)
    reason: "Mensagens e status do WhatsApp. Guarda por assinatura/token.",
  },
] as const satisfies readonly Exemption[];

/** Mudanças de comportamento autorizadas pelo requisito (A14), exceções nominais da equivalência T0. */
export const DELIBERATE_CORRECTIONS: readonly { title: string; detail: string }[] = [
  {
    title: "Marketing exige o módulo",
    detail: "As 6 páginas e 23 actions de Marketing hoje só exigem requireUser; passam a exigir marketing.acessar (E lógico). Afeta financeiro, implantacao, cs, suporte e colaborador que abriam por URL. Link do Meu Dia para a Caixa de Entrada some via canSeeHref.",
  },
  {
    title: "Actions só com requireUser ganham a chave da tela",
    detail: "suporte.chamados.criar/reabrir, suporte.base-de-conhecimento.avaliar (hoje sem módulo) e requireOperator/canEditArticles do Suporte (hoje sem módulo): efetivo = quem vê a entrada hoje; papéis fora de MODULE_ACCESS.suporte lotados no depto suporte perdem a operação (ninguém no seed).",
  },
  {
    title: "Comissões/CaP exigem o módulo nas actions",
    detail: "commissions/actions.ts hoje não checa o módulo; usuário do depto financeiro com papel cs/suporte/marketing/implantacao/colaborador perde criar/editar/programar/cancelar/fornecedores (a página já era negada). Nenhum no seed.",
  },
  {
    title: "Cockpit: menu × rota",
    detail: "Item 'Cockpit Diretoria' deixa de aparecer para gestor (rota exige diretoria, cockpit/page.tsx:46). Assistente executivo passa a exigir gestao.cockpit.ver (hoje gestor chama a action diretamente).",
  },
  {
    title: "Contas a Pagar: menu × rota",
    detail: "Item de menu deriva de financeiro.contas-a-pagar.ver: papel vendas no depto financeiro passa a ver o item (hoje abre a rota mas não vê o menu, constants.ts:144).",
  },
  {
    title: "Administração: menu × rota",
    detail: "admin.acessar = {manager:true}: gestor/diretoria passam a ver no menu 'Usuários' e 'Departamentos' (rotas que já abrem hoje).",
  },
  {
    title: "Links internos seguem a tela de destino (A11)",
    detail: "Barra do celular, atalhos da busca/ajuda/menu do usuário, hubs (Financeiro, Administração, Gestão) e atalhos do Meu Dia só mostram links para telas visíveis (ScreenLink/useCanSee, mapa calculado no servidor). No padrão só muda o atalho 'Caixa de entrada' do Meu Dia para quem não tem Marketing (ver 'Marketing exige o módulo'); os demais apontavam para rotas que já negavam o acesso.",
  },
  {
    title: "Catch-all considera a tela",
    detail: "[...slug] passa a exigir a tela do href (hoje só o módulo, l.39). Inalcançável hoje.",
  },
  { title: "/api/relatorios 401/403", detail: "Sem sessão: 401 JSON (hoje redirect 307); sem permissão: 403." },
  {
    title: "renewContract / registerChurn com chaves próprias",
    detail: "cs.renovacoes.renovar e cs.churn.registrar (padrão = hoje).",
  },
  {
    title: "Busca global respeita telas e escopo",
    detail: "Resultados filtrados por canSeeHref + escopo; hoje usuários (com e-mail/telefone), relatórios, contratos etc. aparecem para todos (search/queries.ts:318-338).",
  },
  {
    title: "updateGoLiveSettings exige o módulo",
    detail: "Hoje só isManager (implementation/actions.ts:341-344); passa a implantacao.acessar ∧ implantacao.go-live.configurar (sem efeito no padrão).",
  },
  {
    title: "/suporte/sla",
    detail: "Rota de redirect passa por requireScreen('operacao.sla') (all) — sem mudança efetiva.",
  },
  {
    title: "Comissões: botões 'Regras' e 'Contas a Pagar' seguem a página de destino",
    detail: "Em /financeiro/comissoes (aberta também pelo módulo Vendas), ws.can.viewRules/viewPayables (commissions/queries.ts) passam a incluir o módulo Financeiro, como as páginas de destino já exigiam (regras/page.tsx e contas-a-pagar/page.tsx). Papéis cs, marketing e suporte lotados no departamento financeiro deixam de ver botões que levavam a 'acesso negado'. Nenhum no seed.",
  },
  {
    title: "Fachadas de operação incluem o módulo",
    detail: "canOperateFinance (financeiro.contratos.editar) e canOperateImplementation (implantacao.projetos.atribuir) passam a incluir o módulo: papéis sem o módulo lotados no departamento (financeiro: cs, marketing, suporte, implantacao, colaborador; implantação: vendas, marketing, financeiro, colaborador) passam a false. Sem efeito observável: todo chamador exige o módulo antes (requireFinanceOperator/requireOperator e as páginas dos módulos) — conferido em tests/permissions/equivalence.test.ts.",
  },
];
