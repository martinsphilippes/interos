"use client";

import * as React from "react";
import { Package, Pencil, Plus, Trash2 } from "lucide-react";
import type { ProposalItem } from "@/domain/types";
import type { ProductOption } from "@/server/finance/queries";
import { erpRefKey, erpRefLabel } from "@/domain/erp/contract-items";
import { MISSING_PRICE_HINT, productOptionLabel } from "@/domain/products/price";
import { updateContractItemsAction } from "@/server/finance/actions";
import { formatCurrency, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { netItem, proposalTotals } from "@/components/sales/model";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useFinanceAction } from "./use-finance-action";
import { useFinanceAccess } from "./finance-access";
import { money, RESTRICTED_LABEL } from "./values";
import { CONTRACT_SECTION_IDS } from "./contract-sections";

export interface ContractItemsCardProps {
  contractId: string;
  items: ProposalItem[];
  products: ProductOption[];
  /** Pode editar (não assinado por todos, não liberado) e o usuário opera o Financeiro. */
  canEdit: boolean;
  /** Já enviado para assinatura: editar gera nova versão. */
  sent: boolean;
  version: number;
  /** Contrato assinado/liberado: a alteração é por aditivo (link para a seção). */
  amendable?: boolean;
}

/** "1.234,56" (pt-BR) ou "1234.56". */
const num = (v: string) => {
  const text = v.trim();
  const n = text.includes(",") ? Number(text.replace(/\./g, "").replace(",", ".")) : Number(text);
  return Number.isFinite(n) ? n : 0;
};

/** Linha em edição: campos numéricos como texto (permite digitar "12,5" sem perder a vírgula). */
/** `erpKey`: origem do ERP do item (pacote ou módulo avulso), que não se edita: o servidor a devolve ao item pela chave. */
export type EditRow = { productId: string; productName: string; quantity: string; setupValue: string; monthlyValue: string; hardwareValue: string; discountPct: string; erpKey: string | null; planId?: string; planName?: string };
const NUMERIC = ["quantity", "setupValue", "monthlyValue", "hardwareValue", "discountPct"] as const;
export const toEdit = (i: ProposalItem): EditRow => ({ productId: i.productId, productName: i.productName, quantity: String(i.quantity), setupValue: String(i.setupValue).replace(".", ","), monthlyValue: String(i.monthlyValue).replace(".", ","), hardwareValue: String(i.hardwareValue).replace(".", ","), discountPct: String(i.discountPct).replace(".", ","), erpKey: erpRefKey(i.erp), ...(i.planId ? { planId: i.planId, planName: i.planName } : {}) });
export const fromEdit = (r: EditRow): ProposalItem & { erpKey: string | null } => ({
  productId: r.productId,
  productName: r.productName,
  quantity: Math.max(1, Math.round(num(r.quantity))),
  setupValue: num(r.setupValue),
  monthlyValue: num(r.monthlyValue),
  hardwareValue: num(r.hardwareValue),
  discountPct: Math.min(100, Math.max(0, num(r.discountPct))),
  erpKey: r.erpKey,
  ...(r.planId ? { planId: r.planId, planName: r.planName } : {}),
});

const FIELD_LABEL: Record<(typeof NUMERIC)[number], string> = { quantity: "Quantidade", setupValue: "Adesão", monthlyValue: "Mensalidade", hardwareValue: "Hardware", discountPct: "Desconto (%)" };

export interface ContractItemsEditorProps {
  rows: EditRow[];
  onChange: (rows: EditRow[]) => void;
  products: ProductOption[];
  /** Itens de referência (só leitura) quando não está editando. */
  items?: ProposalItem[];
  editing: boolean;
}

/** Campo rotulado de um item nos cartões (celular e colunas estreitas). */
function LineField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</span>
      {children}
    </label>
  );
}

/** Valor (somente leitura) de um item ou total nos cartões. */
function ValueLine({ label, value, className }: { label: string; value: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * Tabela de itens do contrato (leitura ou edição) com totais líquidos e "Adicionar produto". Reutilizada pelo card
 * de itens e pelo diálogo de aditivo (D25): o mesmo editor, sem segundo formulário.
 * A forma acompanha a largura onde o editor está (container query), não a da tela: em espaço estreito (celular,
 * janela do aditivo no celular, coluna do contrato no iPad deitado) cada item vira um cartão com os campos rotulados
 * e os totais embaixo; quando cabe, a tabela. Na edição os dois formatos usam o mesmo estado (só um fica visível).
 */
export function ContractItemsEditor({ rows, onChange, products, items = [], editing }: ContractItemsEditorProps) {
  // Sem "Visualizar valores" do contrato (A13) os números chegam zerados: leitura mostra "Restrito" (edição exige valores).
  const hidden = !useFinanceAccess().contractValues && !editing;
  const [pick, setPick] = React.useState("");
  const view = editing ? rows.map(fromEdit) : items;
  const totals = proposalTotals(view);
  const patch = (index: number, change: Partial<EditRow>) => onChange(rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const remove = (index: number) => onChange(rows.filter((_, k) => k !== index));
  const add = () => {
    const product = products.find((p) => p.id === pick);
    if (!product) return;
    onChange([...rows, toEdit({ productId: product.id, productName: product.name, quantity: 1, setupValue: product.setupPrice, monthlyValue: product.monthlyPrice, hardwareValue: product.hardwarePrice, discountPct: 0 })]);
    setPick("");
  };
  // `labelled`: o campo já está dentro de um <label> visível (cartões); aí o nome vem dele, não do aria-label.
  const field = (index: number, name: (typeof NUMERIC)[number], className?: string, labelled = false) => (
    <Input
      aria-label={labelled ? undefined : FIELD_LABEL[name]}
      inputMode={name === "quantity" ? "numeric" : "decimal"}
      className={cn("h-10 text-right md:h-9", className)}
      value={rows[index][name]}
      onChange={(e) => patch(index, { [name]: e.target.value })}
    />
  );
  // Item adicionado de um produto sem preço de tabela, ainda sem valor digitado.
  const needsPrice = (item: ProposalItem) => editing && !(item.monthlyValue > 0) && products.some((p) => p.id === item.productId && p.missingPrice);
  const discountTotal = hidden ? RESTRICTED_LABEL : totals.discountTotal > 0 ? `-${formatCurrency(totals.discountTotal)}` : "—";
  // Classes escritas por extenso (o Tailwind precisa encontrá-las): edição troca para a tabela em 48rem, leitura em 32rem.
  const cardsClass = editing ? "@3xl:hidden" : "@lg:hidden";
  const tableClass = editing ? "hidden @3xl:block" : "hidden @lg:block";

  return (
    <div className="@container">
      {view.length === 0 ? (
        <EmptyState size="sm" icon={<Package />} title="Nenhum item" description="Adicione os produtos vendidos." />
      ) : (
        <>
          <div className={cn("flex flex-col gap-2 px-5", cardsClass)}>
            <ul className="flex flex-col gap-2">
              {view.map((item, i) => {
                const net = netItem(item);
                return (
                  <li key={`${item.productId}-${i}`} className="rounded-lg border border-border bg-surface-muted p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{item.productName}</p>
                        {item.erp ? <p className="text-xs text-muted">{erpRefLabel(item.erp)}</p> : null}
                      </div>
                      {editing ? (
                        <Button variant="ghost" size="icon" className="-mr-1 -mt-1 size-10 shrink-0 text-danger md:size-9" aria-label={`Remover ${item.productName}`} onClick={() => remove(i)}>
                          <Trash2 />
                        </Button>
                      ) : (
                        <span className="shrink-0 text-xs text-muted tabular-nums">Qtd. {item.quantity}</span>
                      )}
                    </div>
                    {editing ? (
                      <div className="mt-2 grid grid-cols-2 gap-2 @md:grid-cols-3 @xl:grid-cols-5">
                        <LineField label="Qtd.">{field(i, "quantity", "text-left", true)}</LineField>
                        <LineField label="Adesão (R$)">{field(i, "setupValue", "text-left", true)}</LineField>
                        <LineField label="Mensal (R$)">{field(i, "monthlyValue", "text-left", true)}</LineField>
                        <LineField label="Hardware (R$)">{field(i, "hardwareValue", "text-left", true)}</LineField>
                        <LineField label="Desconto (%)">{field(i, "discountPct", "text-left", true)}</LineField>
                      </div>
                    ) : (
                      <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                        <ValueLine label="Adesão" value={money(net.setupTotal, hidden)} />
                        <ValueLine label="Mensal" value={money(net.monthlyTotal, hidden)} />
                        <ValueLine label="Hardware" value={money(net.hardwareTotal, hidden)} />
                      </dl>
                    )}
                    {needsPrice(item) ? <p className="mt-1.5 text-xs text-warning-fg">{MISSING_PRICE_HINT}</p> : null}
                    {item.discountPct ? (
                      <p className="mt-1.5 text-xs text-muted tabular-nums">
                        {editing
                          ? `Com desconto: ${formatCurrency(net.setupTotal)} adesão · ${formatCurrency(net.monthlyTotal)}/mês · ${formatCurrency(net.hardwareTotal)} hardware`
                          : `Valores com desconto de ${formatNumber(item.discountPct)}%`}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <div className="rounded-lg bg-surface-hover p-3 text-sm">
              <p className="mb-2 text-xs font-medium text-muted">Total{editing ? " (com desconto)" : ""}</p>
              <dl className="grid grid-cols-2 gap-2 @md:grid-cols-4">
                <ValueLine label="Adesão" value={money(totals.setupTotal, hidden)} />
                <ValueLine label="Mensalidade" value={money(totals.monthlyTotal, hidden)} />
                <ValueLine label="Hardware" value={money(totals.hardwareTotal, hidden)} />
                <ValueLine label="Descontos" value={discountTotal} />
              </dl>
            </div>
          </div>
          <div className={tableClass}>
            <Table className="min-w-0">
              <TableHeader>
                <TableRow>
                  <TableHead>Produto</TableHead>
                  <TableHead className={cn("text-right", editing ? "w-20" : "w-16")}>Qtd.</TableHead>
                  <TableHead className="text-right">Adesão</TableHead>
                  <TableHead className="text-right">Mensal</TableHead>
                  <TableHead className="text-right">Hardware</TableHead>
                  <TableHead className="hidden w-20 text-right @2xl:table-cell">Desc. %</TableHead>
                  {editing ? <TableHead className="w-12" /> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.map((item, i) => {
                  const net = netItem(item);
                  return (
                    <TableRow key={`${item.productId}-${i}`}>
                      <TableCell className="font-medium">
                        {item.productName}
                        {item.erp ? <span className="block text-xs font-normal text-muted">{erpRefLabel(item.erp)}</span> : null}
                        {needsPrice(item) ? <span className="block text-xs font-normal text-warning-fg">{MISSING_PRICE_HINT}</span> : null}
                        {item.discountPct ? <span className="block text-xs font-normal text-muted @2xl:hidden">desconto {formatNumber(item.discountPct)}%</span> : null}
                      </TableCell>
                      {editing ? (
                        <>
                          <TableCell>{field(i, "quantity")}</TableCell>
                          {NUMERIC.slice(1).map((name) => (
                            <TableCell key={name} className={name === "discountPct" ? "hidden @2xl:table-cell" : undefined}>
                              {field(i, name)}
                            </TableCell>
                          ))}
                          <TableCell>
                            <Button variant="ghost" size="icon" className="size-10 text-danger md:size-9" aria-label={`Remover ${item.productName}`} onClick={() => remove(i)}>
                              <Trash2 />
                            </Button>
                          </TableCell>
                        </>
                      ) : (
                        <>
                          <TableCell className="text-right tabular-nums">{item.quantity}</TableCell>
                          <TableCell className="whitespace-nowrap text-right tabular-nums">{money(net.setupTotal, hidden)}</TableCell>
                          <TableCell className="whitespace-nowrap text-right tabular-nums">{money(net.monthlyTotal, hidden)}</TableCell>
                          <TableCell className="whitespace-nowrap text-right tabular-nums">{money(net.hardwareTotal, hidden)}</TableCell>
                          <TableCell className="hidden text-right tabular-nums text-muted @2xl:table-cell">{item.discountPct ? `${formatNumber(item.discountPct)}%` : "—"}</TableCell>
                        </>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total{editing ? " (com desconto)" : ""}</TableCell>
                  <TableCell />
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{money(totals.setupTotal, hidden)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{money(totals.monthlyTotal, hidden)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{money(totals.hardwareTotal, hidden)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-right tabular-nums text-muted @2xl:table-cell">{discountTotal}</TableCell>
                  {editing ? <TableCell /> : null}
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        </>
      )}
      {editing ? (
        <div className="mt-3 flex gap-2 px-5" data-testid="items-add">
          <Select aria-label="Produto a adicionar" value={pick} onChange={(e) => setPick(e.target.value)} className="min-w-0 md:max-w-xs [&_select]:h-10 md:[&_select]:h-9">
            <option value="">Adicionar produto…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {productOptionLabel(p)}
              </option>
            ))}
          </Select>
          <Button variant="outline" onClick={add} disabled={!pick} className="h-10 md:h-9">
            <Plus /> Adicionar
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Itens do contrato (produtos, quantidades, valores). Editável enquanto não assinado; depois, por aditivo. */
export function ContractItemsCard({ contractId, items, products, canEdit, sent, version, amendable }: ContractItemsCardProps) {
  const [editing, setEditing] = React.useState(false);
  const [rows, setRows] = React.useState<EditRow[]>(() => items.map(toEdit));
  const { pending, run } = useFinanceAction();

  const start = () => {
    setRows(items.map(toEdit));
    setEditing(true);
  };
  const save = async () => {
    const ok = await run(() => updateContractItemsAction({ contractId, items: rows.map(fromEdit) }), (d) => (d.versioned ? `Itens salvos: contrato v${version + 1} criado (reenvie para assinatura)` : "Itens do contrato salvos"));
    if (ok) setEditing(false);
  };

  return (
    <Card id={CONTRACT_SECTION_IDS.itens} className="scroll-mt-24 transition-shadow">
      <CardHeader className="flex-row items-start justify-between gap-3">
        <div>
          <CardTitle>Itens</CardTitle>
          <CardDescription>
            Valores por linha (já multiplicados pela quantidade). Desconto aplicado sobre adesão, mensalidade e hardware.
            {amendable && !canEdit ? " Contrato assinado: alterações entram por aditivo (seção Aditivos)." : ""}
          </CardDescription>
        </div>
        {canEdit && !editing ? (
          <Button variant="outline" size="sm" onClick={start} className="h-10 md:h-8">
            <Pencil /> Editar
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="px-0 pt-0">
        {editing && sent ? (
          <p className="mx-5 mb-3 rounded-md bg-warning-soft px-3 py-2 text-xs text-warning-fg">
            O contrato já foi enviado para assinatura. Salvar cria a versão {version + 1}, descarta as assinaturas e exige novo envio.
          </p>
        ) : null}
        <ContractItemsEditor rows={rows} onChange={setRows} products={products} items={items} editing={editing} />
        {editing ? (
          <div className="mt-4 flex justify-end gap-2 px-5">
            <Button variant="outline" onClick={() => setEditing(false)} disabled={pending} className="h-11 flex-1 md:h-9 md:flex-none">
              Cancelar
            </Button>
            <Button onClick={save} loading={pending} disabled={rows.length === 0} className="h-11 flex-1 md:h-9 md:flex-none">
              Salvar itens
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
