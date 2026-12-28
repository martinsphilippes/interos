"use client";

/** Ajustes do financeiro: saldo do caixa, como nascem os honorários e a chave Pix que recebe. */
import * as React from "react";
import { Copy, Pencil, Trash2 } from "lucide-react";
import { PIX_KEY_TYPE_LABELS, type PixKeyType } from "@/domain/banking";
import { MAX_PIX_CITY, MAX_PIX_NAME, pixCity, pixKeyOptions, pixKeyText, pixName } from "@/domain/partners/office-charges";
import { sumAmounts, type FeeCompetence } from "@/domain/partners/office-finance";
import { brDate } from "@/domain/partners/office-tasks";
import type { FinanceConfig } from "@/server/accountant-portal/finance";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormError } from "@/components/ui/form-error";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { copyText } from "./copy-text";
import { MoneyInput, parseSigned } from "./money-input";
import { useRun, type PortalAction } from "./use-run";

interface CardProps {
  officeId: string;
  config: FinanceConfig;
  /** Ausente = só leitura. */
  save?: PortalAction;
}

/** O saldo que o sistema calcula, para comparar com o do banco e acertar. */
export function BalanceCard({ officeId, config, save }: CardProps) {
  const { balance, balanceFrom } = config;
  const [text, setText] = React.useState("");
  const { error, pending, run } = useRun(save, () => setText(""));
  const typed = parseSigned(text);
  const diff = Number.isFinite(typed) ? sumAmounts([typed, -balance]) : 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Saldo em caixa</CardTitle>
        <CardDescription>As contas do banco e o dinheiro do caixa, somados. Cada baixa muda este saldo.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div>
          <p className={balance < 0 ? "text-2xl font-semibold text-danger-fg" : "text-2xl font-semibold text-foreground"}>{formatCurrency(balance)}</p>
          <p className="text-sm text-muted">{balanceFrom ? `Calculado a partir do saldo acertado em ${brDate(balanceFrom)}.` : "Ninguém informou o saldo ainda: a conta começou do zero."}</p>
        </div>
        {save ? (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              run({ officeId, balance: typed }, "Saldo acertado");
            }}
          >
            <FormField
              label="Quanto há de verdade agora"
              htmlFor="fa-balance"
              hint={
                !text || !diff
                  ? "Use o sinal de menos se a conta estiver negativa."
                  : balanceFrom
                    ? `${formatCurrency(Math.abs(diff))} a ${diff > 0 ? "mais" : "menos"} que o calculado. Antes de acertar, veja se falta dar baixa em alguma conta.`
                    : undefined
              }
            >
              <MoneyInput id="fa-balance" signed value={text} onValue={setText} required className="sm:max-w-56" />
            </FormField>
            <FormError message={error} />
            <Button type="submit" variant="outline" className="self-start" loading={pending} disabled={!Number.isFinite(typed)}>
              Acertar o saldo
            </Button>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

const DAYS = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: `Dia ${i + 1}` }));

export function PreferencesCard({ officeId, config, save }: CardProps) {
  const [f, setF] = React.useState({ feeCompetence: config.feeCompetence, feeDay: config.feeDay, inApp: config.inApp });
  const { error, pending, run } = useRun(save, () => undefined);
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const changed = f.feeCompetence !== config.feeCompetence || f.feeDay !== config.feeDay || f.inApp !== config.inApp;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Honorários</CardTitle>
        <CardDescription>Como a conta de cada mês é lançada.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            run({ officeId, ...f }, "Ajustes salvos");
          }}
        >
          <FormField label="O honorário que vence no mês se refere" htmlFor="fa-competence" hint="É o que o cliente lê: “Honorários de dezembro de 2026”.">
            <Select
              id="fa-competence"
              value={f.feeCompetence}
              onChange={(e) => set({ feeCompetence: e.target.value as FeeCompetence })}
              disabled={!save}
              options={[
                { value: "anterior", label: "Ao mês anterior" },
                { value: "atual", label: "Ao próprio mês" },
              ]}
            />
          </FormField>
          <FormField label="Vencimento de quem ainda não tem honorário" htmlFor="fa-day" hint="Quem já tem continua com o dia definido em Honorários.">
            <Select id="fa-day" value={String(f.feeDay)} onChange={(e) => set({ feeDay: Number(e.target.value) })} disabled={!save} options={DAYS} />
          </FormField>
          {config.hasApp ? <Switch checked={f.inApp} onCheckedChange={(inApp) => set({ inApp })} disabled={!save} label="Mostrar no app dos clientes" description="Quem acompanha o financeiro da empresa vê o que deve ao escritório e paga pelo celular." /> : null}
          <FormError message={error} />
          {save ? (
            <Button type="submit" className="self-start" loading={pending} disabled={!changed}>
              Salvar
            </Button>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}

export function PixCard({ officeId, config: { pix }, save, officeName }: CardProps & { officeName: string }) {
  const [editing, setEditing] = React.useState(!pix && Boolean(save));
  const [removing, setRemoving] = React.useState(false);
  const remove = useRun(save, () => setEditing(true));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pix que recebe dos clientes</CardTitle>
        <CardDescription>O código vai na cobrança e no app. O dinheiro cai direto na conta do escritório, sem passar pela Intercert.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {pix && !editing ? (
          <>
            <div className="flex flex-col gap-4 sm:flex-row">
              <div className="size-40 shrink-0 self-center overflow-hidden rounded-lg bg-white sm:self-start [&>svg]:size-full" role="img" aria-label="QR Code de teste do Pix" dangerouslySetInnerHTML={{ __html: pix.testQr }} />
              <div className="min-w-0 text-sm">
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                  {[
                    ["Chave", `${pix.text} (${PIX_KEY_TYPE_LABELS[pix.kind]})`],
                    ["Nome", pix.name],
                    ["Cidade", pix.city],
                    ["Cadastro", `${formatDateTime(pix.updatedAt)}, por ${pix.updatedByName}`],
                  ].map(([label, value]) => (
                    <React.Fragment key={label}>
                      <dt className="text-muted">{label}</dt>
                      <dd className="min-w-0 text-foreground [overflow-wrap:anywhere]">{value}</dd>
                    </React.Fragment>
                  ))}
                </dl>
                <p className="mt-3 text-muted">Confira: leia o código no aplicativo do seu banco. Ele mostra um Pix de R$ 0,01, e o nome de quem recebe precisa ser o do escritório.</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {save ? (
                <Button type="button" variant="outline" onClick={() => setEditing(true)}>
                  <Pencil /> Trocar a chave
                </Button>
              ) : null}
              <Button type="button" variant="ghost" onClick={() => void copyText(pix.test, "Código de teste copiado")}>
                <Copy /> Copiar o código
              </Button>
              {save ? (
                <Button type="button" variant="ghost" onClick={() => setRemoving(true)}>
                  <Trash2 /> Retirar
                </Button>
              ) : null}
            </div>
            <FormError message={remove.error} />
          </>
        ) : null}
        {!pix && !save ? <p className="text-sm text-muted">Sem chave cadastrada. Só quem responde pelo escritório cadastra.</p> : null}
        {editing && save ? <PixForm officeId={officeId} current={pix} officeName={officeName} save={save} onDone={() => setEditing(false)} onCancel={pix ? () => setEditing(false) : undefined} /> : null}
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title="Retirar a chave Pix?"
          description="As cobranças passam a ir sem o código, e ele some também dos links já mandados e do app."
          confirmLabel="Retirar"
          destructive
          onConfirm={() => remove.run({ officeId, pix: null }, "Chave retirada")}
        />
      </CardContent>
    </Card>
  );
}

function PixForm({ officeId, current, officeName, save, onDone, onCancel }: { officeId: string; current: FinanceConfig["pix"]; officeName: string; save: PortalAction; onDone: () => void; onCancel?: () => void }) {
  const [f, setF] = React.useState({ key: current?.text ?? "", kind: current?.kind as PixKeyType | undefined, name: current?.name ?? pixName(officeName), city: current?.city ?? "" });
  const { error, setError, pending, run } = useRun(save, onDone);
  const set = (patch: Partial<typeof f>) => {
    setError(null);
    setF((x) => ({ ...x, ...patch }));
  };
  const options = pixKeyOptions(f.key);
  const chosen = options.find((o) => o.kind === f.kind) ?? (options.length === 1 ? options[0] : undefined);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!options.length) return setError("Confira a chave: não parece CNPJ, CPF, e-mail, celular com DDD nem chave aleatória.");
    if (!chosen) return setError("Diga se este número é o CPF ou o celular.");
    run({ officeId, pix: { kind: chosen.kind, key: chosen.key, name: f.name, city: f.city } }, "Chave salva. Faça o teste antes de cobrar.");
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <FormField label="Chave Pix do escritório" htmlFor="fa-key" required hint={chosen ? `${PIX_KEY_TYPE_LABELS[chosen.kind]}: ${pixKeyText(chosen)}` : "CNPJ, e-mail, celular com DDD ou chave aleatória."}>
        <Input id="fa-key" value={f.key} onChange={(e) => set({ key: e.target.value, kind: undefined })} required maxLength={100} autoComplete="off" spellCheck={false} />
      </FormField>
      {options.length > 1 ? <SegmentedControl className="self-start" aria-label="Este número é" options={options.map((o) => ({ value: o.kind, label: `É ${PIX_KEY_TYPE_LABELS[o.kind]}` }))} value={(chosen?.kind ?? "") as PixKeyType} onChange={(kind) => set({ kind })} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Nome de quem recebe" htmlFor="fa-name" required hint={hintOf(f.name, pixName(f.name), MAX_PIX_NAME)}>
          <Input id="fa-name" value={f.name} onChange={(e) => set({ name: e.target.value })} required maxLength={100} />
        </FormField>
        <FormField label="Cidade" htmlFor="fa-city" required hint={hintOf(f.city, pixCity(f.city), MAX_PIX_CITY)}>
          <Input id="fa-city" value={f.city} onChange={(e) => set({ city: e.target.value })} required maxLength={100} />
        </FormField>
      </div>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>
          Salvar a chave
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** O código do Pix tem limite de letras e não leva acento: mostra como vai ficar quando for diferente do digitado. */
const hintOf = (typed: string, sent: string, max: number): string | undefined => (typed.trim() && sent !== typed.trim() ? `No código vai “${sent}” (até ${max} letras, sem acento).` : undefined);
