"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Briefcase, Link2, Pause, Play, Tags, Unlink } from "lucide-react";
import {
  PARTNER_CLIENT_LINK_STATUS_LABELS,
  PARTNER_LINK_CATEGORIES,
  PARTNER_LINK_CATEGORY_LABELS,
  PARTNER_LINK_ORIGIN_LABELS,
  requiresClientConsent,
  type PartnerLinkCategory,
} from "@/domain/partners/types";
import { createPartnerClientLinkAction, endPartnerClientLinkAction, updatePartnerClientLinkAction } from "@/server/partners/admin-actions";
import type { PartnerLinkRow } from "@/server/partners/admin-queries";
import { formatDate, formatDocument } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { ClientCombobox } from "@/components/tasks/client-combobox";
import type { ClientOption } from "@/components/tasks/task-model";

const STATUS_VARIANT = { ativo: "success", pendente: "info", suspenso: "warning", encerrado: "muted" } as const;

/**
 * Carteira do escritório: os clientes que ele pode ver no portal, cada um com as categorias de dado autorizadas (com
 * quem autorizou e quando). Só vínculo ATIVO aparece no portal, e só nas categorias autorizadas (regra 3).
 */
export function PortfolioManager({ officeId, links, clients, canEdit }: { officeId: string; links: PartnerLinkRow[]; clients: ClientOption[]; canEdit: boolean }) {
  const router = useRouter();
  const [linkOpen, setLinkOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<PartnerLinkRow | null>(null);
  const [ending, setEnding] = React.useState<PartnerLinkRow | null>(null);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const linkedIds = new Set(links.filter((l) => l.status !== "encerrado").map((l) => l.clientId));

  const setStatus = async (row: PartnerLinkRow, status: "ativo" | "suspenso") => {
    setBusy(row.clientId);
    const result = await updatePartnerClientLinkAction({ officeId, clientId: row.clientId, status });
    setBusy(null);
    if (!result.ok) return toast.error(result.error);
    toast.success(status === "ativo" ? "Vínculo reativado" : "Vínculo suspenso: o cliente some do portal até reativar");
    router.refresh();
  };

  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-foreground">Carteira de clientes</h2>
            <p className="text-sm text-muted">O escritório só vê no portal o cliente com vínculo ativo, e só nas categorias autorizadas pelo cliente.</p>
          </div>
          {canEdit ? (
            <Button onClick={() => setLinkOpen(true)}>
              <Link2 /> Vincular cliente
            </Button>
          ) : null}
        </div>

        {links.length === 0 ? (
          <EmptyState size="sm" icon={<Briefcase />} title="Nenhum cliente na carteira" description="Vincule os clientes que autorizaram o escritório a ver os dados deles." />
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
            {links.map((l) => (
              <li key={l.clientId} className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{l.clientName}</span>
                    <Badge size="sm" variant={STATUS_VARIANT[l.status]}>
                      {PARTNER_CLIENT_LINK_STATUS_LABELS[l.status]}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted">
                    {l.clientDocument ? `${formatDocument(l.clientDocument)} · ` : ""}
                    {PARTNER_LINK_ORIGIN_LABELS[l.origin]} · desde {formatDate(l.startedAt)}
                    {l.status === "encerrado" && l.endedAt ? ` · encerrado em ${formatDate(l.endedAt)}${l.endReason ? ` (${l.endReason})` : ""}` : ""}
                  </p>
                  {l.grants.length ? (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {l.grants.map((g) => (
                        <Badge key={g.category} size="sm" variant="outline" title={`Autorizado por ${g.authorizedBy} em ${formatDate(g.authorizedAt)}`}>
                          {PARTNER_LINK_CATEGORY_LABELS[g.category]}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
                {canEdit && l.status !== "encerrado" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setEditing(l)}>
                      <Tags /> Categorias
                    </Button>
                    {l.status === "ativo" ? (
                      <Button size="sm" variant="ghost" loading={busy === l.clientId} disabled={busy !== null} onClick={() => void setStatus(l, "suspenso")}>
                        <Pause /> Suspender
                      </Button>
                    ) : l.status === "suspenso" ? (
                      <Button size="sm" variant="ghost" loading={busy === l.clientId} disabled={busy !== null} onClick={() => void setStatus(l, "ativo")}>
                        <Play /> Reativar
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() => {
                        setReason("");
                        setEnding(l);
                      }}
                    >
                      <Unlink /> Encerrar
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent size="md">
          {linkOpen ? (
            <LinkForm
              title="Vincular cliente ao escritório"
              description="O cliente aparece no portal do escritório só nas categorias marcadas. Registre quem autorizou pelo cliente."
              clients={clients.filter((c) => !linkedIds.has(c.id))}
              onCancel={() => setLinkOpen(false)}
              onSubmit={async (v) => {
                const result = await createPartnerClientLinkAction({ officeId, clientId: v.clientId, categories: v.categories, authorizedBy: v.authorizedBy });
                if (!result.ok) return result.error;
                toast.success("Cliente vinculado ao escritório");
                setLinkOpen(false);
                router.refresh();
                return null;
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent size="md">
          {editing ? (
            <LinkForm
              title={`Categorias de ${editing.clientName}`}
              description="Para incluir categoria nova, registre quem autorizou pelo cliente. Tirar uma categoria vale na hora."
              fixedClient={editing.clientName}
              initialCategories={editing.grants.map((g) => g.category)}
              authorizationOptional
              onCancel={() => setEditing(null)}
              onSubmit={async (v) => {
                const result = await updatePartnerClientLinkAction({ officeId, clientId: editing.clientId, categories: v.categories, authorizedBy: v.authorizedBy || undefined });
                if (!result.ok) return result.error;
                toast.success("Categorias salvas");
                setEditing(null);
                router.refresh();
                return null;
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => !open && setEnding(null)}
        title={ending ? `Encerrar o vínculo de ${ending.clientName}?` : "Encerrar vínculo"}
        description="O cliente some da carteira do escritório na hora. O histórico fica, e dá para vincular de novo depois."
        confirmLabel="Encerrar vínculo"
        destructive
        onConfirm={async () => {
          if (!ending) return;
          const result = await endPartnerClientLinkAction({ officeId, clientId: ending.clientId, reason: reason.trim() || undefined });
          if (!result.ok) {
            toast.error(result.error);
            return;
          }
          toast.success("Vínculo encerrado");
          router.refresh();
        }}
      >
        <FormField label="Motivo (opcional)" htmlFor="link-end-reason">
          <Textarea id="link-end-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} />
        </FormField>
      </ConfirmDialog>
    </Card>
  );
}

interface LinkValues {
  clientId: string;
  categories: PartnerLinkCategory[];
  authorizedBy: string;
}

function LinkForm({
  title,
  description,
  clients = [],
  fixedClient,
  initialCategories = ["cadastro", "licencas"],
  authorizationOptional,
  onCancel,
  onSubmit,
}: {
  title: string;
  description: string;
  clients?: ClientOption[];
  fixedClient?: string;
  initialCategories?: PartnerLinkCategory[];
  authorizationOptional?: boolean;
  onCancel: () => void;
  onSubmit: (values: LinkValues) => Promise<string | null>;
}) {
  const [values, setValues] = React.useState<LinkValues>({ clientId: "", categories: initialCategories, authorizedBy: "" });
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const toggle = (c: PartnerLinkCategory, on: boolean) => setValues((v) => ({ ...v, categories: on ? [...new Set([...v.categories, c])] : v.categories.filter((x) => x !== c) }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fixedClient && !values.clientId) return setError("Escolha o cliente.");
    if (!values.categories.length) return setError("Escolha ao menos uma categoria.");
    startTransition(async () => {
      const failure = await onSubmit(values);
      if (failure) setError(failure);
    });
  };

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        {fixedClient ? null : (
          <FormField label="Cliente" htmlFor="link-client" required>
            <ClientCombobox id="link-client" clients={clients} value={values.clientId || undefined} onChange={(id) => setValues((v) => ({ ...v, clientId: id ?? "" }))} placeholder="Escolha o cliente" />
          </FormField>
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium text-foreground">Categorias de dados autorizadas</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {PARTNER_LINK_CATEGORIES.map((c) =>
              requiresClientConsent(c) ? (
                <Checkbox
                  key={c}
                  checked={values.categories.includes(c)}
                  disabled={!values.categories.includes(c)}
                  onCheckedChange={(v) => toggle(c, v === true)}
                  label={PARTNER_LINK_CATEGORY_LABELS[c]}
                  description="Só com o aceite do próprio cliente"
                />
              ) : (
                <Checkbox key={c} checked={values.categories.includes(c)} onCheckedChange={(v) => toggle(c, v === true)} label={PARTNER_LINK_CATEGORY_LABELS[c]} />
              ),
            )}
          </div>
          <p className="text-xs text-muted">Fiscal, financeiro e folha exigem a autorização do próprio cliente (pelo Portal do Cliente): a Intercert não concede.</p>
        </fieldset>
        <FormField
          label={authorizationOptional ? "Quem autorizou as categorias novas" : "Quem autorizou pelo cliente"}
          htmlFor="link-authorized"
          required={!authorizationOptional}
          hint="Nome e cargo de quem autorizou, e como (ex.: e-mail de 01/12/2026)."
        >
          <Input id="link-authorized" value={values.authorizedBy} onChange={(e) => setValues((v) => ({ ...v, authorizedBy: e.target.value }))} required={!authorizationOptional} minLength={authorizationOptional ? undefined : 2} maxLength={200} />
        </FormField>
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          Salvar
        </Button>
      </DialogFooter>
    </form>
  );
}
