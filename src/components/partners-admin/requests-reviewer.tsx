"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Inbox, X } from "lucide-react";
import { PARTNER_REQUEST_KIND_LABELS, PARTNER_REQUEST_STATUS_LABELS } from "@/domain/partners/types";
import { approvePartnerRequestAction, rejectPartnerRequestAction } from "@/server/partners/admin-actions";
import type { AdminRequestView } from "@/server/partners/admin-queries";
import { formatDateTime, formatDocument, formatPhone } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";

const STATUS_VARIANT = { pendente: "info", aprovada: "success", recusada: "muted" } as const;

/**
 * Fila da Intercert com os pedidos do escritório: cadastro de cliente (aprovado vira lead no funil com origem "Contador
 * parceiro") e correção de cadastro (aprovada grava no cadastro mestre). Recusa sempre com motivo, que o escritório lê.
 */
export function RequestsReviewer({ officeId, requests, canDecide }: { officeId: string; requests: AdminRequestView[]; canDecide: boolean }) {
  const router = useRouter();
  const [deciding, setDeciding] = React.useState<{ request: AdminRequestView; mode: "aprovar" | "recusar" } | null>(null);

  if (requests.length === 0) {
    return (
      <Card>
        <EmptyState size="sm" icon={<Inbox />} title="Nenhum pedido do escritório" description="Cadastros de cliente e pedidos de correção enviados pelo portal aparecem aqui." />
      </Card>
    );
  }

  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm text-muted">Cadastro aprovado vira lead no funil (origem Contador parceiro). Correção aprovada grava no cadastro do cliente. O escritório lê o motivo da recusa.</p>
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {requests.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-foreground">{r.kind === "cadastro" ? (r.registration?.tradeName ?? "Cliente") : (r.clientName ?? "Cliente")}</span>
                <Badge size="sm" variant="outline">
                  {PARTNER_REQUEST_KIND_LABELS[r.kind]}
                </Badge>
                <Badge size="sm" variant={STATUS_VARIANT[r.status]}>
                  {r.status === "recusada" && r.duplicate ? "Recusada (já em atendimento)" : PARTNER_REQUEST_STATUS_LABELS[r.status]}
                </Badge>
              </div>
              <p className="text-xs text-muted">
                Enviado por {r.requestedByName} em {formatDateTime(r.createdAt)}
                {r.reviewedAt ? ` · decidido por ${r.reviewedByName ?? "—"} em ${formatDateTime(r.reviewedAt)}` : ""}
              </p>
              {r.registration ? (
                <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="inline text-muted">Documento: </dt>
                    <dd className="inline text-foreground">{formatDocument(r.registration.document)}</dd>
                  </div>
                  {r.registration.legalName ? (
                    <div>
                      <dt className="inline text-muted">Razão social: </dt>
                      <dd className="inline text-foreground">{r.registration.legalName}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="inline text-muted">Contato: </dt>
                    <dd className="inline text-foreground">
                      {/* E-mail quebra onde precisar (não alarga a página); telefone nunca é partido no meio. */}
                      {[
                        r.registration.contactName ? <span key="nome">{r.registration.contactName}</span> : null,
                        r.registration.email ? (
                          <span key="email" className="[overflow-wrap:anywhere]">
                            {r.registration.email}
                          </span>
                        ) : null,
                        r.registration.phone ? (
                          <span key="telefone" className="whitespace-nowrap">
                            {formatPhone(r.registration.phone)}
                          </span>
                        ) : null,
                      ]
                        .filter(Boolean)
                        .reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, " · ", el] : [el]), [])}
                    </dd>
                  </div>
                  {r.registration.city ? (
                    <div>
                      <dt className="inline text-muted">Cidade: </dt>
                      <dd className="inline text-foreground">
                        {r.registration.city}
                        {r.registration.state ? `/${r.registration.state}` : ""}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
              {r.changes?.length ? (
                /*
                 * Colunas de largura fixa e valores que quebram em qualquer ponto: um e-mail longo deixava a tabela (e a
                 * página inteira) com 600px no celular. A moldura da Table ainda rola de lado se algo não couber.
                 */
                <Table className="min-w-0 table-fixed" wrapperClassName="rounded-md border border-border">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[30%] sm:w-[22%]">Campo</TableHead>
                      <TableHead>Hoje</TableHead>
                      <TableHead>Pedido</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {r.changes.map((c) => (
                      <TableRow key={c.field} className="[&>td]:align-top">
                        <TableCell className="text-muted [overflow-wrap:anywhere]">{c.label}</TableCell>
                        <TableCell className="text-foreground [overflow-wrap:anywhere]">{c.current || "—"}</TableCell>
                        <TableCell className="font-medium text-foreground [overflow-wrap:anywhere]">{c.requested || "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : null}
              {r.note ? <p className="text-sm text-muted">Observação do escritório: {r.note}</p> : null}
              {r.duplicates && (r.duplicates.clients.length || r.duplicates.leads.length) ? (
                <div role="note" className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-sm text-warning-fg">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    Já existe no Interos:{" "}
                    {[
                      ...r.duplicates.clients.map((c) => (
                        <Link key={`c-${c.id}`} href={`/clientes/${c.id}`} className="underline">
                          cliente {c.tradeName}
                        </Link>
                      )),
                      ...r.duplicates.leads.map((l) => (
                        <span key={`l-${l.id}`}>lead {l.name}</span>
                      )),
                    ].reduce<React.ReactNode[]>((acc, el, i) => (i ? [...acc, ", ", el] : [el]), [])}
                    . Se for o mesmo, recuse marcando “já em atendimento” (o escritório não vê de quem é).
                  </span>
                </div>
              ) : null}
              {r.status !== "pendente" && r.decisionNote ? <p className="text-sm text-muted">Motivo: {r.decisionNote}</p> : null}
              {r.leadId ? <p className="text-xs text-muted">Lead criado no funil de Marketing.</p> : null}
              {canDecide && r.status === "pendente" ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setDeciding({ request: r, mode: "aprovar" })}>
                    <Check /> {r.kind === "cadastro" ? "Aprovar e criar lead" : "Aprovar e gravar"}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setDeciding({ request: r, mode: "recusar" })}>
                    <X /> Recusar
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
      <Dialog open={deciding !== null} onOpenChange={(open) => !open && setDeciding(null)}>
        <DialogContent size="md">
          {deciding ? (
            <DecisionForm
              key={`${deciding.request.id}-${deciding.mode}`}
              request={deciding.request}
              mode={deciding.mode}
              onCancel={() => setDeciding(null)}
              onSubmit={async (note, duplicate) => {
                const result =
                  deciding.mode === "aprovar"
                    ? await approvePartnerRequestAction({ officeId, requestId: deciding.request.id, decisionNote: note || undefined })
                    : await rejectPartnerRequestAction({ officeId, requestId: deciding.request.id, decisionNote: note, duplicate });
                if (!result.ok) return result.error;
                toast.success(deciding.mode === "aprovar" ? (deciding.request.kind === "cadastro" ? "Aprovado: lead criado no funil" : "Aprovado: cadastro corrigido") : "Pedido recusado");
                setDeciding(null);
                router.refresh();
                return null;
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function DecisionForm({ request, mode, onCancel, onSubmit }: { request: AdminRequestView; mode: "aprovar" | "recusar"; onCancel: () => void; onSubmit: (note: string, duplicate: boolean) => Promise<string | null> }) {
  const [note, setNote] = React.useState("");
  const [duplicate, setDuplicate] = React.useState(Boolean(request.duplicates && (request.duplicates.clients.length || request.duplicates.leads.length)));
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();
  const reject = mode === "recusar";
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const failure = await onSubmit(note.trim(), reject && duplicate);
      if (failure) setError(failure);
    });
  };
  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
      <DialogHeader>
        <DialogTitle>{reject ? "Recusar pedido" : request.kind === "cadastro" ? "Aprovar e criar lead" : "Aprovar e gravar a correção"}</DialogTitle>
        <DialogDescription>
          {reject
            ? "O escritório lê o motivo. Se o cliente já está em atendimento pela Intercert, marque a opção: o escritório vê só \"já em atendimento\", sem saber de quem."
            : request.kind === "cadastro"
              ? "O cliente entra no funil de Marketing como lead, com origem Contador parceiro e o escritório como autor."
              : "Os campos pedidos são gravados no cadastro do cliente, com o registro na timeline."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4 py-3">
        <FormField label={reject ? "Motivo (o escritório lê)" : "Observação para o escritório (opcional)"} htmlFor="decision-note" required={reject}>
          <Textarea id="decision-note" value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} required={reject} minLength={reject ? 3 : undefined} />
        </FormField>
        {reject && request.kind === "cadastro" ? <Checkbox checked={duplicate} onCheckedChange={(v) => setDuplicate(v === true)} label="Já em atendimento pela Intercert" /> : null}
        <FormError message={error} />
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" variant={reject ? "destructive" : "primary"} loading={pending}>
          {reject ? "Recusar" : "Aprovar"}
        </Button>
      </DialogFooter>
    </form>
  );
}
