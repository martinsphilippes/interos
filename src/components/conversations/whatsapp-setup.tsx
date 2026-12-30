"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ExternalLink, Info, PlugZap, XCircle } from "lucide-react";
import { saveWhatsappAction, subscribeWhatsappAppAction, testWhatsappConnectionAction } from "@/server/conversations/channel-setup-actions";
import type { WhatsappSetupStatus } from "@/server/conversations/whatsapp-setup";
import type { CheckState, WhatsappCheck } from "@/domain/whatsapp-diagnostics";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { CopyLine } from "./channel-connect";
import { WhatsappCredentialsForm } from "./whatsapp-credentials-form";

const STATE: Record<CheckState, { icon: React.ComponentType<{ className?: string }>; tone: string; label: string }> = {
  ok: { icon: CheckCircle2, tone: "text-success-fg", label: "Certo" },
  atencao: { icon: AlertTriangle, tone: "text-warning-fg", label: "Atenção" },
  erro: { icon: XCircle, tone: "text-danger-fg", label: "Erro" },
  info: { icon: Info, tone: "text-info-fg", label: "Informação" },
};

function Box({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-xs [overflow-wrap:anywhere]">{children}</code>;
}

type Step = { title: string; body: React.ReactNode };

/** Iguais em todos os casos: apps, webhook, token e publicação. */
const APP_STEPS: Step[] = [
  { title: "Crie dois apps na Meta: um recebe, o outro envia", body: "Em developers.facebook.com: os dois do tipo Empresa, com o produto WhatsApp. São apps só do INTEROS: não use os de outro sistema. Até a Meta aprovar o acesso avançado, um app só não faz as duas coisas." },
  { title: "Vincule os dois apps ao portfólio da empresa", body: "Se não escolheu o portfólio ao criar: Configurações do negócio › Contas › Apps › Adicionar › Conectar um ID do app. Repita com o ID de cada um." },
  {
    title: "No app que recebe, aponte o webhook",
    body: (
      <>
        Antes, preencha e salve aqui em cima o App ID e o App Secret desse app e o Verify Token (botão Gerar). Depois, no app, em WhatsApp › Configuração, cole o endereço do webhook e o mesmo Verify Token, valide e assine o campo <Code>messages</Code>.
      </>
    ),
  },
  {
    title: "Gere o token permanente pelo app que envia",
    body: (
      <>
        Configurações do negócio › Usuários do sistema: atribua os dois apps e a conta do WhatsApp (controle total) e gere o token pelo app que envia, sem validade, com <Code>whatsapp_business_messaging</Code> e <Code>whatsapp_business_management</Code>. Cole em Access Token.
      </>
    ),
  },
  { title: "Assine o app que recebe na conta", body: "No mesmo usuário do sistema, gere um segundo token, agora pelo app que recebe, com as mesmas permissões. Cole em «Assinar o app na conta», acima: ele é usado uma vez e não fica guardado." },
  {
    title: "Publique o app que recebe e peça o acesso avançado",
    body: (
      <>
        Só app publicado recebe mensagens de clientes, e app publicado só envia com acesso avançado a <Code>whatsapp_business_messaging</Code> (análise da Meta). O de envio fica em desenvolvimento, sem webhook. Aprovado o acesso, gere o token pelo app que recebe e aposente o outro.
      </>
    ),
  },
];

const TEST_STEP: Step =
  { title: "Teste de verdade", body: "Use «Testar conexão», mande um «oi» de outro celular e responda pela Central. A Meta não informa pela API o acesso avançado nem a cobrança: só a mensagem entregue confirma." };

type NumberCase = "mesma" | "novo" | "provedor";

/** O caminho na Meta muda conforme a origem do número (docs/integracao-whatsapp.md, passo 1). */
const CASES: Record<NumberCase, { label: string; hint: string; steps: Step[] }> = {
  mesma: {
    label: "Já está na conta da empresa",
    hint: "O número já foi criado e confirmado na conta do WhatsApp da empresa, que pode ter outro número em outro sistema.",
    steps: [
      { title: "Anote os dois IDs", body: "No Gerenciador do WhatsApp › Números de telefone, abra o número novo. O WABA ID é o da conta (igual para todos os números dela); o Phone Number ID é só deste número. Preencha os dois aqui em cima." },
      ...APP_STEPS,
      TEST_STEP,
      { title: "O outro sistema não muda", body: "Não mexa nos apps, no webhook nem no token dele. Cada sistema ignora as mensagens do número do outro. Modelos aprovados, forma de pagamento e punições da Meta são da conta, então valem para os dois." },
    ],
  },
  novo: {
    label: "Número novo na API",
    hint: "Nunca foi ligado a uma plataforma de atendimento. Vale também para o número usado só no aplicativo do celular.",
    steps: [
      { title: "Crie a conta do WhatsApp da empresa", body: "No Gerenciador do WhatsApp, a conta (WABA) precisa ser do portfólio da própria empresa, em reais e com o cartão dela. A moeda não muda depois." },
      ...APP_STEPS,
      { title: "Adicione o número à conta", body: "Confirme pelo código que chega por SMS ou ligação e guarde o PIN de duas etapas no cofre de senhas. Se o número está em uso no aplicativo do celular, ele pode parar de funcionar lá: combine antes com quem o usa." },
      { title: "Preencha o Phone Number ID e salve", body: "É o ID que a Meta deu ao número, não o telefone. Confira também o WABA ID. Nunca mande os segredos por chat ou e-mail." },
      TEST_STEP,
    ],
  },
  provedor: {
    label: "Já usado em outra plataforma",
    hint: "O número está ou já esteve ligado a outro sistema de atendimento, que pode ter criado a conta do WhatsApp.",
    steps: [
      { title: "Veja de quem é a conta atual", body: "No Gerenciador do WhatsApp, confira o dono, a moeda e a forma de pagamento. Se a conta já é da empresa, em reais e com o cartão dela, pule a criação da conta e a migração do número. Se foi criada pelo provedor, siga todos os passos: essa conta recebe, mas não envia." },
      { title: "Crie uma conta do WhatsApp da empresa", body: "No portfólio da empresa, em reais e com o cartão dela. A moeda da conta antiga não pode ser trocada." },
      ...APP_STEPS,
      { title: "Migre o número para a conta da empresa", body: "Combine o horário: o atendimento pela plataforma antiga para nessa hora. Peça antes ao provedor para desligar a confirmação em duas etapas do número. Depois da migração, a Meta pode pedir um novo registro com PIN." },
      { title: "Troque os IDs aqui na mesma hora", body: "A migração dá outro ID ao número. Salve juntos o Access Token, o Phone Number ID e o WABA ID da conta nova: valem na hora. Até lá, as mensagens dos clientes não entram na Central." },
      TEST_STEP,
      { title: "Encerre com o provedor antigo", body: "Confira se os modelos aprovados estão na conta nova e sincronize em Modelos do WhatsApp. Depois, peça ao provedor para encerrar a linha de crédito da conta antiga." },
    ],
  },
};

/** Assinatura do app que recebe na conta, com um token usado uma vez só. */
function SubscribeApp() {
  const [token, setToken] = React.useState("");
  const [pending, startTransition] = React.useTransition();
  const subscribe = () =>
    startTransition(async () => {
      const r = await subscribeWhatsappAppAction({ token });
      if (!r.ok) return void toast.error(r.error);
      setToken("");
      toast.success(`App «${r.data.app}» assinado na conta`);
    });
  return (
    <Box title="Assinar o app na conta">
      <p className="text-[13px] text-muted">Sem isso a Meta não entrega as mensagens ao INTEROS. Faça uma vez, com o App ID e o WABA ID já salvos.</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <FormField label="Token gerado pelo app que recebe" htmlFor="wa-subscribe" className="flex-1">
          <Input id="wa-subscribe" type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Usado uma vez, não fica guardado" />
        </FormField>
        <Button variant="outline" onClick={subscribe} loading={pending} disabled={token.trim().length < 50}>
          Assinar
        </Button>
      </div>
    </Box>
  );
}

/** Aba «WhatsApp» de Canais e filas: dados da Meta, endereço do webhook, teste de conexão e o passo a passo da Meta. */
export function WhatsappSetup({ status, canEdit, canTest, base }: { status: WhatsappSetupStatus; canEdit: boolean; canTest: boolean; base: string }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [checks, setChecks] = React.useState<WhatsappCheck[] | null>(null);
  const [numberCase, setNumberCase] = React.useState<NumberCase | null>(null);
  const webhook = `${base}/api/webhooks/whatsapp`;
  const check = async () => {
    const r = await testWhatsappConnectionAction();
    if (!r.ok) return void toast.error(r.error);
    setChecks(r.data.checks);
    return r.data.checks.filter((c) => c.state === "erro").length;
  };
  const test = () => startTransition(async () => void (await check()));
  /** Depois de salvar, o resultado aparece mais abaixo na página: o aviso diz se há o que corrigir. */
  const checkSaved = () =>
    startTransition(async () => {
      const wrong = await check();
      if (wrong) toast.warning(`A Meta apontou ${wrong === 1 ? "um problema" : `${wrong} problemas`}: veja em «Conexão com a Meta», nesta página.`);
    });
  /** Troca só a conta (WABA ID) pela que a Meta diz ser a do número, e confere de novo. */
  const switchAccount = (businessAccountId: string) =>
    startTransition(async () => {
      const { label, displayPhone, appId, phoneNumberId } = status;
      const r = await saveWhatsappAction({ label, displayPhone, appId, phoneNumberId, businessAccountId, token: "", appSecret: "", verifyToken: "" });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Conta do WhatsApp trocada");
      router.refresh();
      await check();
    });
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {/* A chave refaz o formulário quando a conta muda por aqui. */}
      <WhatsappCredentialsForm key={status.businessAccountId} status={status} canEdit={canEdit} onSaved={canTest ? checkSaved : undefined} />

      <Box title="Webhook no app que recebe">
        <CopyLine label="URL de callback" value={webhook} />
        {status.verifyTokenValue ? <CopyLine label="Token de verificação" value={status.verifyTokenValue} /> : <p className="text-sm text-muted">{canEdit ? "O token de verificação aparece aqui depois de salvo." : "O token de verificação aparece só para quem pode editar o canal."}</p>}
        <p className="text-xs text-muted">Use o endereço de produção do INTEROS: a Meta não alcança endereços de teste protegidos por login.</p>
      </Box>

      {canEdit ? <SubscribeApp /> : null}

      <Box
        title="Conexão com a Meta"
        aside={
          canTest ? (
            <Button size="sm" onClick={test} loading={pending}>
              <PlugZap /> Testar conexão
            </Button>
          ) : null
        }
      >
        {checks ? (
          <ul className="flex flex-col gap-2" aria-label="Resultado do teste" aria-live="polite">
            {checks.map((c) => {
              const { icon: Icon, tone, label } = STATE[c.state];
              return (
                <li key={c.key} className="flex items-start gap-2 text-[13px]">
                  <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} aria-hidden />
                  <div className="min-w-0">
                    <p className="font-medium">
                      <span className="sr-only">{label}: </span>
                      {c.title}
                    </p>
                    <p className="break-words text-muted">{c.detail}</p>
                    {c.fix ? <p className="break-words">O que fazer: {c.fix}</p> : null}
                    {c.rightAccountId && canEdit ? (
                      <Button variant="outline" size="sm" className="mt-1.5 h-11 md:h-8" disabled={pending} onClick={() => switchAccount(c.rightAccountId!)}>
                        Usar a conta certa
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[13px] text-muted">{canTest ? "Depois de salvar, «Testar conexão» confere na Meta o token, o número, a conta e o app que recebe. Só leitura." : "Seu perfil não inclui o teste de conexão."}</p>
        )}
      </Box>

      <Box title="Passo a passo na Meta">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-[13px] text-muted">Qual é o caso do número que vai atender?</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(CASES) as NumberCase[]).map((key) => (
              <label key={key} className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3 text-[13px] hover:border-border-strong has-checked:border-ring has-checked:bg-surface-muted has-focus-visible:ring-2 has-focus-visible:ring-ring">
                <input type="radio" name="whatsapp-number-case" className="mt-0.5 size-4 shrink-0 accent-[var(--color-ring)]" checked={numberCase === key} onChange={() => setNumberCase(key)} />
                <span>
                  <span className="block font-medium">{CASES[key].label}</span>
                  <span className="text-muted">{CASES[key].hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {numberCase ? (
          <ol className="flex list-decimal flex-col gap-3 pl-5 text-[13px]" aria-label={`Passos: ${CASES[numberCase].label}`}>
            {CASES[numberCase].steps.map((s) => (
              <li key={s.title}>
                <p className="font-medium">{s.title}</p>
                <p className="text-muted">{s.body}</p>
              </li>
            ))}
          </ol>
        ) : null}
        <div className="flex flex-wrap gap-3 text-[13px]">
          <a href="https://developers.facebook.com/apps" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-info-fg hover:underline">
            Apps da Meta <ExternalLink className="size-3.5" aria-hidden />
          </a>
          <a href="https://business.facebook.com/settings" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-info-fg hover:underline">
            Configurações do negócio <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
        <p className="text-xs text-muted">O guia completo, com os erros já vistos e como resolver, está em docs/integracao-whatsapp.md no repositório.</p>
      </Box>
    </div>
  );
}
