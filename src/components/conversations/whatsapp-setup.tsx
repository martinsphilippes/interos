"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Info, PlugZap, XCircle } from "lucide-react";
import { testWhatsappConnectionAction } from "@/server/conversations/channel-setup-actions";
import type { WhatsappSetupStatus } from "@/server/conversations/whatsapp-setup";
import type { CheckState, WhatsappCheck } from "@/domain/whatsapp-diagnostics";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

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

const STEPS: { title: string; body: React.ReactNode }[] = [
  {
    title: "Confira de quem é a conta do WhatsApp",
    body: "A conta (WABA) precisa ser da própria empresa, em reais e com o cartão dela. Conta criada por outro provedor recebe, mas não envia: migre o número para uma conta da empresa. A migração troca o ID do número.",
  },
  { title: "Crie dois apps na Meta: um recebe, o outro envia", body: "Em developers.facebook.com: os dois do tipo Empresa, ligados ao portfólio da empresa, com o produto WhatsApp e a mesma conta. Até a Meta aprovar o acesso avançado, um app só não faz as duas coisas." },
  {
    title: "No app que recebe, aponte o webhook",
    body: (
      <>
        WhatsApp › Configuração: cole a URL acima e o mesmo texto de <Code>WHATSAPP_VERIFY_TOKEN</Code>, valide e assine o campo <Code>messages</Code>. Cadastre as variáveis na Vercel antes, senão a validação falha.
      </>
    ),
  },
  {
    title: "Gere o token permanente pelo app que envia",
    body: (
      <>
        Configurações do negócio › Usuários do sistema: dê acesso ao app de envio e à conta do WhatsApp (controle total) e gere o token sem validade, com <Code>whatsapp_business_messaging</Code> e <Code>whatsapp_business_management</Code>.
      </>
    ),
  },
  {
    title: "Publique o app que recebe e peça o acesso avançado",
    body: (
      <>
        Só app publicado recebe mensagens de clientes, e app publicado só envia com acesso avançado a <Code>whatsapp_business_messaging</Code> (análise da Meta). Peça o acesso no app que recebe (dele vem o App Secret); o de envio fica em desenvolvimento, sem webhook. Aprovado, gere o token pelo app que recebe e aposente o outro.
      </>
    ),
  },
  { title: "Cadastre as variáveis na Vercel e faça um novo deploy", body: "Em Production, sem espaços sobrando. Nunca mande esses valores por chat ou e-mail." },
  { title: "Teste de verdade", body: "Use «Testar conexão», mande um «oi» de outro celular e responda pela Central. A Meta não informa pela API o acesso avançado nem a cobrança: só a mensagem entregue confirma." },
];

/** Aba «WhatsApp» de Canais e filas: endereço do webhook, variáveis, teste de conexão e o passo a passo da Meta. */
export function WhatsappSetup({ status, canTest, base }: { status: WhatsappSetupStatus; canTest: boolean; base: string }) {
  const [pending, startTransition] = React.useTransition();
  const [checks, setChecks] = React.useState<WhatsappCheck[] | null>(null);
  const webhook = `${base}/api/webhooks/whatsapp`;
  const test = () =>
    startTransition(async () => {
      const r = await testWhatsappConnectionAction();
      if (!r.ok) return void toast.error(r.error);
      setChecks(r.data.checks);
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(webhook);
      toast.success("Endereço copiado");
    } catch {
      toast.error("Não foi possível copiar");
    }
  };
  return (
    <div className="flex max-w-3xl flex-col gap-4">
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
        <ul className="flex flex-col gap-1.5">
          {status.vars.map((v) => (
            <li key={v.name} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px]">
              <Badge size="sm" variant={v.present ? "success" : "muted"}>
                {v.present ? "Cadastrada" : "Falta"}
              </Badge>
              <Code>{v.name}</Code>
              <span className="text-muted">{v.use}</span>
            </li>
          ))}
        </ul>
        {checks ? (
          <ul className="flex flex-col gap-2 border-t border-border pt-3" aria-label="Resultado do teste" aria-live="polite">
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
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
      </Box>

      <Box title="Endereço do webhook">
        <div className="flex flex-wrap items-center gap-2">
          <Code>{webhook}</Code>
          <Button size="sm" variant="outline" onClick={copy}>
            <Copy /> Copiar
          </Button>
        </div>
        <p className="text-xs text-muted">Use o endereço de produção do INTEROS: a Meta não alcança endereços de teste protegidos por login.</p>
      </Box>

      <Box title="Passo a passo na Meta">
        <ol className="flex list-decimal flex-col gap-3 pl-5 text-[13px]">
          {STEPS.map((s) => (
            <li key={s.title}>
              <p className="font-medium">{s.title}</p>
              <p className="text-muted">{s.body}</p>
            </li>
          ))}
        </ol>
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
