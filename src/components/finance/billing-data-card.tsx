"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Building2, Search } from "lucide-react";
import type { Address } from "@/domain/types";
import type { ClientDataSuggestions } from "@/domain/client-suggestions";
import { completeBillingDataAction, lookupClientDataAction } from "@/server/finance/actions";
import { toast } from "@/components/ui/toast";
import { formatDocument } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useFinanceAction } from "./use-finance-action";
import { CONTRACT_SECTION_IDS } from "./contract-sections";

export interface BillingDataCardProps {
  contractId: string;
  clientId: string;
  clientName: string;
  data: { legalName?: string; document?: string; email?: string; address: Address; paymentCondition?: string };
  canEdit: boolean;
  fromOpportunity: boolean;
  /** O que o INTEROS já sabe (contatos, signatários, criação da empresa no ERP): o formulário abre preenchido. */
  suggestions?: ClientDataSuggestions;
}

type Form = Partial<Record<FieldKey, string>>;
const ADDRESS_KEYS = ["street", "number", "district", "city", "state", "zip"] as const;

/** Valores sugeridos para os campos que faltam, com a fonte de cada um. */
function suggestedForm(missing: FieldKey[], suggestions?: ClientDataSuggestions): { form: Form; sources: Partial<Record<FieldKey, string>> } {
  const form: Form = {};
  const sources: Partial<Record<FieldKey, string>> = {};
  if (missing.includes("email") && suggestions?.billingEmail) {
    form.email = suggestions.billingEmail.value;
    sources.email = suggestions.billingEmail.source;
  }
  const addr = suggestions?.address;
  if (addr) {
    for (const k of ADDRESS_KEYS) {
      const v = addr.value[k];
      if (missing.includes(k) && v) {
        form[k] = v;
        sources[k] = addr.source;
      }
    }
  }
  return { form, sources };
}

type FieldKey = "legalName" | "document" | "email" | "street" | "number" | "district" | "city" | "state" | "zip";
const FIELDS: { key: FieldKey; label: string; placeholder?: string; wide?: boolean }[] = [
  { key: "legalName", label: "Razão social", wide: true },
  { key: "document", label: "CPF/CNPJ", placeholder: "Somente números" },
  { key: "email", label: "E-mail de faturamento", placeholder: "financeiro@cliente.com.br" },
  { key: "street", label: "Logradouro", wide: true },
  { key: "number", label: "Número" },
  { key: "district", label: "Bairro" },
  { key: "city", label: "Cidade" },
  { key: "state", label: "UF", placeholder: "CE" },
  { key: "zip", label: "CEP" },
];

function valueOf(data: BillingDataCardProps["data"], key: FieldKey): string | undefined {
  if (key === "legalName" || key === "document" || key === "email") return data[key];
  return data.address[key];
}

/**
 * Dados do cliente e faturamento herdados da venda (oportunidade) e do cadastro. Não pede de novo o que
 * já existe: o formulário mostra apenas os campos que faltam, já preenchido com o que o INTEROS sabe de outras telas
 * (contato, signatário, criação da empresa no ERP), com "Buscar pelo CNPJ" e endereço completado pelo CEP.
 */
export function BillingDataCard({ contractId, clientId, clientName, data, canEdit, fromOpportunity, suggestions }: BillingDataCardProps) {
  const id = React.useId();
  const missing = FIELDS.filter((f) => !valueOf(data, f.key));
  const missingKeys = missing.map((f) => f.key);
  // Sugestões só na abertura: o que a pessoa digitar depois não é trocado.
  const [form, setForm] = React.useState<Form>(() => suggestedForm(missingKeys, suggestions).form);
  const [sources, setSources] = React.useState(() => suggestedForm(missingKeys, suggestions).sources);
  const [partners, setPartners] = React.useState<string[]>([]);
  const [looking, startLookup] = React.useTransition();
  const { pending, run } = useFinanceAction();
  const filledCount = Object.values(form).filter((v) => v && v.trim()).length;

  const save = async () => {
    const ok = await run(() => completeBillingDataAction({ contractId, ...form }), (d) => `Dados completados: ${d.filled.join(", ")}`);
    if (ok) {
      setForm({});
      setSources({});
    }
  };

  /** Preenche só o que está vazio no formulário (o que a pessoa digitou não é trocado). */
  const fill = (found: Form, source: string) => {
    const next = { ...form };
    const nextSources = { ...sources };
    let count = 0;
    for (const [k, v] of Object.entries(found) as [FieldKey, string | undefined][]) {
      if (!v || !missingKeys.includes(k) || form[k]?.trim()) continue;
      next[k] = v;
      nextSources[k] = source;
      count++;
    }
    setForm(next);
    setSources(nextSources);
    return count;
  };

  const lookup = (cep?: string) =>
    startLookup(async () => {
      const res = await lookupClientDataAction({ contractId, cep });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const a = res.data.address ?? {};
      const count = fill({ street: a.street, number: a.number, district: a.district, city: a.city, state: a.state, zip: a.zip, email: res.data.email }, res.data.source);
      if (!cep) setPartners(res.data.partners);
      if (cep) return;
      toast.success(count ? `${count} campo(s) preenchido(s) pela ${res.data.source}. Confira e clique em Completar dados.` : `Nada novo na ${res.data.source} para os campos que faltam.`);
    });

  const onZipBlur = () => {
    const zip = (form.zip ?? "").replace(/\D/g, "");
    if (zip.length === 8 && missingKeys.includes("street") && !form.street?.trim()) lookup(zip);
  };

  const addressLine = [data.address.street && `${data.address.street}${data.address.number ? `, ${data.address.number}` : ""}`, data.address.district, data.address.city && `${data.address.city}${data.address.state ? `/${data.address.state}` : ""}`, data.address.zip].filter(Boolean).join(" · ");

  return (
    <Card id={CONTRACT_SECTION_IDS.cliente} className="scroll-mt-24 transition-shadow">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Building2 className="size-4 text-muted" /> Cliente e faturamento
        </CardTitle>
        <CardDescription>{fromOpportunity ? "Herdado da venda e do cadastro do cliente." : "Herdado do cadastro do cliente."}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 pt-0">
        <dl className="grid gap-3 text-sm">
          <div>
            <dt className="text-xs text-muted">Cliente</dt>
            <dd>
              <Link href={`/clientes/${clientId}?aba=financeiro`} className="font-medium text-brand hover:underline">
                {clientName}
              </Link>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Razão social</dt>
            <dd>{data.legalName || <span className="text-danger-fg">Não informado</span>}</dd>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-xs text-muted">CPF/CNPJ</dt>
              <dd className="whitespace-nowrap tabular-nums">{data.document ? formatDocument(data.document) : <span className="text-danger-fg">Não informado</span>}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted">E-mail de faturamento</dt>
              <dd className="[overflow-wrap:anywhere]">{data.email || <span className="text-danger-fg">Não informado</span>}</dd>
            </div>
          </div>
          <div>
            <dt className="text-xs text-muted">Endereço</dt>
            <dd>{addressLine || <span className="text-danger-fg">Não informado</span>}</dd>
          </div>
          {data.paymentCondition ? (
            <div>
              <dt className="text-xs text-muted">Condição combinada na venda</dt>
              <dd>{data.paymentCondition}</dd>
            </div>
          ) : null}
        </dl>

        {missing.length > 0 ? (
          <div className="rounded-lg border border-warning/40 bg-warning-soft/40 p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium text-warning-fg">
              <AlertTriangle className="size-4" /> Falta: {missing.map((f) => f.label.toLowerCase()).join(", ")}
            </p>
            {canEdit ? (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {data.document && missing.some((f) => f.key === "email" || (ADDRESS_KEYS as readonly string[]).includes(f.key)) ? (
                  <div className="flex flex-col gap-1 sm:col-span-2">
                    <Button type="button" variant="outline" onClick={() => lookup()} loading={looking} className="h-11 self-start md:h-9">
                      <Search /> Buscar pelo CNPJ
                    </Button>
                    <p className="text-xs text-muted">Preenche o que falta com os dados públicos da Receita. Você confere antes de salvar.</p>
                  </div>
                ) : null}
                {missing.map((f) => (
                  <FormField key={f.key} label={f.label} htmlFor={`${id}-${f.key}`} className={f.wide ? "sm:col-span-2" : undefined} hint={sources[f.key] && form[f.key] ? `Sugerido: ${sources[f.key]}` : f.key === "zip" && missingKeys.includes("street") ? "Com o CEP, o endereço se completa" : undefined}>
                    <Input
                      id={`${id}-${f.key}`}
                      value={form[f.key] ?? ""}
                      placeholder={f.placeholder}
                      inputMode={f.key === "zip" || f.key === "number" ? "numeric" : f.key === "email" ? "email" : undefined}
                      onChange={(e) => {
                        setForm({ ...form, [f.key]: e.target.value });
                        if (sources[f.key]) setSources({ ...sources, [f.key]: undefined });
                      }}
                      onBlur={f.key === "zip" ? onZipBlur : undefined}
                      className="h-11 md:h-9"
                    />
                  </FormField>
                ))}
                {partners.length ? <p className="text-xs text-muted sm:col-span-2">Sócios na Receita: {partners.join(", ")}. Use o nome completo ao cadastrar quem assina.</p> : null}
                <div className="flex justify-end sm:col-span-2">
                  <Button onClick={save} loading={pending} disabled={filledCount === 0} className="h-11 md:h-9">
                    Completar dados
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
