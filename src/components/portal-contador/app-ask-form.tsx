"use client";

import * as React from "react";
import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { addBusinessDays, addMonths, monthOf } from "@/domain/partners/bank-calendar";
import { ASK_ONCE, ASK_STARTERS, MAX_ASK_NOTE, MAX_ASK_TITLE, askName, askProblem } from "@/domain/partners/client-app-asks";
import { CLIENT_ACCESS_LABELS, isReachable, reachText, type Reach } from "@/domain/partners/client-app-office";
import { GENERAL_FOLDER, competenceOptions, type FolderOption } from "@/domain/partners/office-drive";
import type { AppClientOption } from "@/server/accountant-portal/client-app";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { DateInput } from "@/components/ui/date-input";
import { Drawer, DrawerBody, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { EmptyState } from "@/components/ui/empty-state";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { appHref } from "./app-path";
import { ClientPicker } from "./client-picker";
import { useRun, type PortalAction } from "./use-run";

export interface NewAskProps {
  officeId: string;
  today: string;
  clients: readonly AppClientOption[];
  folders: readonly FolderOption[];
  /** Filtro da tela: já vem marcado. */
  clientId?: string;
  create: PortalAction<{ created: number; reach: Reach }>;
}

export function NewAskButton(props: NewAskProps) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <FileQuestion /> Pedir documento
      </Button>
      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent size="lg">{open ? <NewAskForm {...props} onClose={() => setOpen(false)} /> : null}</DrawerContent>
      </Drawer>
    </>
  );
}

/** Sugestões: o que se pede de vez em quando e, depois, o que costuma ser de todo mês (já com o mês que fechou). */
const SUGGESTIONS = [...ASK_ONCE.map((s) => ({ ...s, monthly: false })), ...ASK_STARTERS.map(({ title, note, folder, recurrence }) => ({ title, note, folder, monthly: recurrence === "mensal" }))];
/** Dias úteis que o cliente tem, se ninguém disser outra coisa. */
const DEFAULT_DAYS = 3;

function NewAskForm({ officeId, today, clients, folders, clientId, create, onClose }: NewAskProps & { onClose: () => void }) {
  const active = React.useMemo(() => clients.filter((c) => !c.inactive), [clients]);
  const reachable = React.useMemo(() => active.filter((c) => isReachable(c.access)), [active]);
  const [f, setF] = React.useState({ title: "", note: "", folder: GENERAL_FOLDER as string, competence: "", dueDate: addBusinessDays(today, DEFAULT_DAYS) });
  const [chosen, setChosen] = React.useState<ReadonlySet<string>>(() => new Set(reachable.filter((c) => c.id === clientId).map((c) => c.id)));
  const [touched, setTouched] = React.useState(false);
  const { error, pending, run } = useRun(create, onClose);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const names = new Map(clients.map((c) => [c.id, c.name]));
  const problem = askProblem(f, today) ?? (chosen.size ? null : "Escolha ao menos um cliente.");
  const left = active.length - reachable.length;
  const access = new Map(reachable.map((c) => [c.id, c.access]));

  if (!reachable.length)
    return (
      <>
        <DrawerHeader>
          <DrawerTitle>Pedir documento</DrawerTitle>
        </DrawerHeader>
        <DrawerBody>
          <EmptyState
            icon={<FileQuestion />}
            title="Nenhum cliente tem acesso ao app"
            description="O pedido aparece no app do cliente. Primeiro, dê acesso a quem vai mandar os documentos."
            action={
              <Link href={appHref("acessos")} className={buttonVariants()}>
                Dar acesso
              </Link>
            }
          />
        </DrawerBody>
      </>
    );
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        setTouched(true);
        if (problem) return;
        run({ officeId, ...f, competence: f.competence || null, clientIds: [...chosen] }, (r) => [r.created === 1 ? "Pedido feito." : `Pedido feito a ${r.created} clientes.`, reachText(r.reach, (id) => names.get(id) ?? "Um cliente")].filter(Boolean).join(" "));
      }}
    >
      <DrawerHeader>
        <DrawerTitle>Pedir documento</DrawerTitle>
        <DrawerDescription>O cliente é avisado, manda pelo app e o arquivo já cai na pasta certa.</DrawerDescription>
      </DrawerHeader>
      <DrawerBody className="flex flex-col gap-6">
        <section className="flex flex-col gap-4">
          <div role="group" aria-label="Sugestões" className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0">
            {SUGGESTIONS.map((s) => (
              <button
                key={s.title}
                type="button"
                aria-pressed={f.title === s.title}
                onClick={() => set({ title: s.title, note: s.note, folder: s.folder, competence: s.monthly ? addMonths(monthOf(today), -1) : "" })}
                className={cn("min-h-11 shrink-0 rounded-full border px-4 text-sm transition-colors md:min-h-8 md:px-3", f.title === s.title ? "border-brand bg-brand-soft text-brand-fg" : "border-border bg-surface text-muted hover:border-border-strong hover:text-foreground")}
              >
                {s.title}
              </button>
            ))}
          </div>
          <FormField label="O que o cliente precisa mandar" htmlFor="aq-title" required>
            <Input id="aq-title" value={f.title} onChange={(e) => set({ title: e.target.value })} required minLength={3} maxLength={MAX_ASK_TITLE} placeholder="Ex.: Extrato do cartão da empresa" />
          </FormField>
          <FormField label="Detalhe" htmlFor="aq-note" hint="O cliente lê este texto. Diga o que não pode faltar.">
            <Textarea id="aq-note" value={f.note} onChange={(e) => set({ note: e.target.value })} rows={3} maxLength={MAX_ASK_NOTE} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-3">
            <FormField label="Até quando" htmlFor="aq-due" required>
              <DateInput id="aq-due" value={f.dueDate} min={today} onChange={(e) => set({ dueDate: e.target.value })} required />
            </FormField>
            <FormField label="Mês do documento" htmlFor="aq-month">
              <Select id="aq-month" value={f.competence} onChange={(e) => set({ competence: e.target.value })} options={[{ value: "", label: "Sem mês" }, ...competenceOptions(today, f.competence || undefined)]} />
            </FormField>
            <FormField label="Guardar em" htmlFor="aq-folder">
              <Select id="aq-folder" value={f.folder} onChange={(e) => set({ folder: e.target.value })} options={folders.map((x) => ({ value: x.key, label: x.label }))} />
            </FormField>
          </div>
          {f.title.trim() ? (
            <p className="text-sm text-muted">
              No app: <b className="font-medium text-foreground">{askName({ title: f.title.trim(), competence: f.competence || null })}</b>
            </p>
          ) : null}
        </section>
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-foreground">Para quem</h3>
          <ClientPicker clients={reachable} selected={chosen} onChange={setChosen} hintOf={(c) => (access.get(c.id) === "convidado" ? CLIENT_ACCESS_LABELS.convidado : undefined)} />
          {left ? (
            <p className="text-sm text-muted">
              {left === 1 ? "1 cliente ainda não tem acesso ao app e não aparece aqui." : `${left} clientes ainda não têm acesso ao app e não aparecem aqui.`}{" "}
              <Link href={appHref("acessos")} className="text-brand-fg hover:underline">
                Dar acesso
              </Link>
            </p>
          ) : null}
        </section>
        <FormError message={error ?? (touched ? problem : null)} />
      </DrawerBody>
      <DrawerFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" loading={pending}>
          {chosen.size > 1 ? `Pedir a ${chosen.size} clientes` : "Pedir"}
        </Button>
      </DrawerFooter>
    </form>
  );
}
