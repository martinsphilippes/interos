"use client";

/** Os modelos de mensagem do escritório: o único jeito de começar uma conversa, ou de responder depois de 24 horas. */
import * as React from "react";
import Link from "next/link";
import { FileText, Plus, RefreshCw } from "lucide-react";
import { STANDARD_DEFS, TEMPLATE_STATUS_LABELS, templateProblem, usableTemplate, type ChatTemplateStatus } from "@/domain/partners/office-chat-templates";
import type { TemplateAccount, TemplateView } from "@/server/accountant-portal/chat-settings";
import { formatNumber, formatWhen } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form-error";
import { CHAT_SETTINGS_PATH, META_MANAGER } from "./chat-path";
import { TemplateForm, type CreateTemplate } from "./chat-template-form";
import { useRefreshWhile } from "./use-refresh-while";
import { useRun, type PortalAction } from "./use-run";

export interface TemplateActions {
  create: CreateTemplate;
  standards: PortalAction<{ created: number; problem?: string }>;
  sync: PortalAction<{ total: number }>;
}

const TONES = { analise: "info", aprovado: "success", recusado: "danger", pausado: "warning", desligado: "muted" } as const satisfies Record<ChatTemplateStatus, string>;

interface TemplatesProps {
  officeId: string;
  accounts: readonly TemplateAccount[];
  /** Pode abrir os ajustes, para ligar de novo um número que caiu. */
  settings: boolean;
  /** Ausente: quem só consulta. */
  actions?: TemplateActions;
}

export function ChatTemplates({ officeId, accounts, settings, actions }: TemplatesProps) {
  const [writing, setWriting] = React.useState(false);
  useRefreshWhile(accounts.some((a) => a.templates.some((t) => t.status === "analise")));
  const ready = accounts.filter((a) => a.ready).map((a) => ({ channelId: a.channelId, label: a.labels.join(" e ") }));
  return (
    <div className="flex flex-col gap-6">
      {accounts.map((account, i) => (
        <Account
          key={account.channelId}
          officeId={officeId}
          account={account}
          named={accounts.length > 1}
          settings={settings}
          actions={actions}
          // Um botão só na tela: qual número usa o modelo se escolhe na janela.
          onNew={i === 0 && ready.length ? () => setWriting(true) : undefined}
        />
      ))}
      <p className="text-xs text-muted">
        Um modelo aprovado não muda: para outro texto, crie outro. Para apagar, use o{" "}
        <a href={META_MANAGER} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
          Gerenciador do WhatsApp
        </a>
        .
      </p>
      {actions && ready.length ? (
        <Dialog open={writing} onOpenChange={setWriting}>
          <DialogContent size="lg">
            <TemplateForm officeId={officeId} accounts={ready} create={actions.create} onClose={() => setWriting(false)} />
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}

function Account({ officeId, account, named, settings, actions, onNew }: { officeId: string; account: TemplateAccount; named: boolean; settings: boolean; actions?: TemplateActions; onNew?: () => void }) {
  const { channelId, labels, templates, missing, ready, syncedAt } = account;
  const sync = useRun(actions?.sync, () => undefined);
  const name = labels.join(" e ");
  return (
    <section aria-label={named ? `Modelos de ${name}` : "Modelos"} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          {named ? <h3 className="text-base font-semibold text-foreground [overflow-wrap:anywhere]">{name}</h3> : null}
          {syncedAt ? <p className="text-sm text-muted">Atualizado {formatWhen(syncedAt)}</p> : null}
        </div>
        {actions && ready ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="max-md:h-11" loading={sync.pending} onClick={() => sync.run({ officeId, channelId }, ({ total }) => (total === 1 ? "Um modelo na conta da Meta" : `${formatNumber(total)} modelos na conta da Meta`))}>
              {sync.pending ? null : <RefreshCw />} Atualizar com a Meta
            </Button>
            {onNew ? (
              <Button className="max-md:h-11" onClick={onNew}>
                <Plus /> Novo modelo
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <FormError message={sync.error} />
      {ready ? null : (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
          {labels.length > 1 ? "Estes números caíram" : "Este número caiu"}, e os modelos voltam a funcionar quando ele for ligado de novo.{" "}
          {settings ? (
            <Link href={CHAT_SETTINGS_PATH} className="font-medium underline underline-offset-2">
              Ligar de novo
            </Link>
          ) : (
            "Avise o responsável pelo escritório."
          )}
        </p>
      )}
      {actions && ready && missing.length ? <Missing officeId={officeId} channelId={channelId} missing={missing} send={actions.standards} /> : null}
      {templates.length ? (
        <Card className="overflow-hidden">
          <ul>
            {templates.map((t) => (
              <TemplateRow key={t.id} template={t} />
            ))}
          </ul>
        </Card>
      ) : actions && ready ? null : (
        <p className="text-sm text-muted">Nenhum modelo ainda. Quem atende no escritório cria os primeiros aqui.</p>
      )}
    </section>
  );
}

/** Os que todo escritório usa, já escritos. Mandar para a análise é um clique. */
function Missing({ officeId, channelId, missing, send }: { officeId: string; channelId: string; missing: TemplateAccount["missing"]; send: TemplateActions["standards"] }) {
  const [stuck, setStuck] = React.useState<string | null>(null);
  const { error, pending, run } = useRun(send, ({ problem }) => setStuck(problem ?? null));
  const all = missing.length === Object.keys(STANDARD_DEFS).length;
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <div>
          <p className="text-sm font-medium text-foreground">{all ? "Comece pelos modelos prontos" : missing.length === 1 ? "Falta um dos modelos prontos" : `Faltam ${missing.length} dos modelos prontos`}</p>
          <p className="text-sm text-muted">Já estão escritos, com o nome do escritório. Falta a Meta aprovar.</p>
        </div>
        <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {missing.map((kind) => (
            <li key={kind} className="text-sm">
              <span className="font-medium text-foreground">{STANDARD_DEFS[kind].title}</span>
              <span className="block text-muted">{STANDARD_DEFS[kind].hint}</span>
            </li>
          ))}
        </ul>
        <FormError message={error ?? stuck} />
        <Button
          className="self-start max-md:h-11"
          loading={pending}
          onClick={() => {
            setStuck(null);
            run({ officeId, channelId }, ({ created, problem }) => (problem ? null : created === 1 ? "Modelo mandado para a análise da Meta" : `${created} modelos mandados para a análise da Meta`));
          }}
        >
          {missing.length === 1 ? "Mandar para a análise" : `Mandar os ${missing.length} para a análise`}
        </Button>
      </CardContent>
    </Card>
  );
}

function TemplateRow({ template: t }: { template: TemplateView }) {
  const problem = templateProblem(t);
  const off = t.status === "aprovado" && !usableTemplate(t, t.header === "documento");
  return (
    <li className="border-b border-border px-4 py-4 last:border-b-0 md:px-5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium text-foreground [overflow-wrap:anywhere]">{t.title}</span>
        <Badge variant={TONES[t.status]} size="sm">
          {TEMPLATE_STATUS_LABELS[t.status]}
        </Badge>
        {t.category === "divulgacao" ? (
          <Badge variant="outline" size="sm">
            Divulgação
          </Badge>
        ) : null}
        {t.header === "documento" ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted">
            <FileText className="size-3.5" aria-hidden /> leva um PDF
          </span>
        ) : null}
      </p>
      <p className="mt-1.5 max-w-3xl whitespace-pre-wrap text-sm text-muted [overflow-wrap:anywhere]">
        <Reading template={t} />
      </p>
      {t.footer ? <p className="mt-1 text-xs text-muted">{t.footer}</p> : null}
      {problem ? <p className="mt-2 text-sm text-danger-fg">{problem}</p> : null}
      {off ? <p className="mt-2 text-sm text-muted">Tem foto, vídeo ou botão que o ConnectInter ainda não preenche: use pelo Gerenciador do WhatsApp.</p> : null}
    </li>
  );
}

/** O texto com os campos destacados. */
const Reading = ({ template: { body, fields } }: { template: Pick<TemplateView, "body" | "fields"> }) =>
  body.split(/\{\{(\d+)\}\}/).map((part, i) =>
    i % 2 ? (
      <span key={i} className="rounded bg-surface-hover px-1 font-medium text-foreground">
        {fields[Number(part) - 1]?.label ?? `Campo ${part}`}
      </span>
    ) : (
      part
    ),
  );
