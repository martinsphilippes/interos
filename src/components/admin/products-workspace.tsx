"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Package, Pencil, Plus, X } from "lucide-react";
import { PRODUCT_CATEGORIES, PRODUCT_CATEGORY_LABELS } from "@/domain/constants";
import type { ActionResult } from "@/domain/types";
import type { ProductRow, TemplateOption } from "@/server/admin/queries";
import { moveProduct, setProductActive } from "@/server/admin/actions";
import { formatCurrency } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { BILLING_TYPE_LABELS, matchesProductBilling, matchesProductTemplate, normalizeText } from "./admin-model";
import { MissingPricesCard } from "./missing-prices-card";
import { ProductDrawer, type ProductDrawerState } from "./product-drawer";
import { useAdminUrl } from "./use-admin-url";

export interface ProductsWorkspaceProps {
  products: ProductRow[];
  templates: TemplateOption[];
  /** O que o perfil pode fazer (calculado no servidor; as actions revalidam). Ausente = tudo. */
  permissions?: { create: boolean; edit: boolean; toggle: boolean };
}

function pct(value: number): string {
  return `${String(value).replace(".", ",")}%`;
}

/** Modelo e prazo de implantação por extenso (linha menor da célula do produto, sem a coluna Implantação). */
function implementationText(p: ProductRow): string {
  if (p.templateName) return p.implementationDays !== undefined ? `${p.templateName} · ${p.implementationDays} d` : p.templateName;
  return p.implementationDays !== undefined ? `${p.implementationDays} dias (sem modelo)` : "sem modelo";
}

/** Mensalidade na lista: "Sem preço" no lugar de R$ 0,00 quando o produto está à venda e deveria ter uma. */
function MonthlyPrice({ product }: { product: ProductRow }) {
  if (!product.missingPrice) return formatCurrency(product.monthlyPrice);
  return (
    <Badge variant="warning" size="sm">
      Sem preço
    </Badge>
  );
}

/** Catálogo de produtos: aviso "Sem preço", filtros na URL, tabela/cards, reordenação, ativar/desativar e drawer de edição. */
export function ProductsWorkspace({ products, templates, permissions = { create: true, edit: true, toggle: true } }: ProductsWorkspaceProps) {
  const router = useRouter();
  const { searchParams, setLocal } = useAdminUrl();
  const [pending, startTransition] = React.useTransition();
  const [drawer, setDrawer] = React.useState<ProductDrawerState>(null);
  const q = searchParams.get("q") ?? "";
  const category = searchParams.get("categoria") ?? "";
  const active = searchParams.get("ativo") ?? "";
  // Destinos dos cartões "Ativos recorrentes" e "Ativos sem modelo de implantação".
  const billing = searchParams.get("cobranca") ?? "";
  const template = searchParams.get("modelo") ?? "";

  const missing = React.useMemo(() => products.filter((p) => p.missingPrice), [products]);

  const items = React.useMemo(() => {
    const term = normalizeText(q);
    return products.filter((p) => {
      if (category && p.category !== category) return false;
      if (active === "1" && !p.active) return false;
      if (active === "0" && p.active) return false;
      if (active === "sem-preco" && !p.missingPrice) return false;
      if (!matchesProductBilling(p.billingType, billing)) return false;
      if (!matchesProductTemplate(p.implementationTemplateId, template)) return false;
      if (term && !normalizeText(`${p.code ?? ""} ${p.name} ${p.description ?? ""} ${PRODUCT_CATEGORY_LABELS[p.category]}`).includes(term)) return false;
      return true;
    });
  }, [products, q, category, active, billing, template]);
  const filtered = Boolean(q || category || active || billing || template);
  // Reordenar só faz sentido sobre a lista completa (a posição é global).
  const canReorder = !filtered && permissions.edit;

  const run = (action: () => Promise<ActionResult<unknown>>, successMessage?: string) =>
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if (successMessage) toast.success(successMessage);
      router.refresh();
    });

  const move = (id: string, direction: "up" | "down") => run(() => moveProduct({ id, direction }));
  const toggle = (id: string, next: boolean) => run(() => setProductActive({ id, active: next }), next ? "Produto ativado" : "Produto desativado");

  const selected = drawer?.mode === "edit" ? (products.find((p) => p.id === drawer.id) ?? null) : null;

  return (
    <div className="flex flex-col gap-3">
      {permissions.edit && missing.length > 0 ? <MissingPricesCard products={missing} onOpen={(id) => setDrawer({ mode: "edit", id })} /> : null}
      {/*
        iPad em pé: busca numa linha, filtros e "Novo produto" na de baixo; a partir do iPad deitado, tudo numa linha só
        (a busca encolhe até 10rem). Com largura em % a busca ocupava o espaço dos filtros, que ficavam empilhados.
      */}
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        <SearchInput value={q} onChange={(value) => setLocal({ q: value || null })} debounceMs={200} placeholder="Buscar produto…" className="lg:min-w-40 lg:max-w-xs lg:flex-1" aria-label="Buscar produtos" />
        <div className="flex flex-wrap items-center gap-2 md:contents">
          <Select size="sm" aria-label="Categoria" value={category} onChange={(e) => setLocal({ categoria: e.target.value || null })} className="w-auto min-w-[160px]">
            <option value="">Todas as categorias</option>
            {PRODUCT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {PRODUCT_CATEGORY_LABELS[c]}
              </option>
            ))}
          </Select>
          <Select size="sm" aria-label="Situação" value={active} onChange={(e) => setLocal({ ativo: e.target.value || null })} className="w-auto min-w-[130px]">
            <option value="">Ativos e inativos</option>
            <option value="1">Só ativos</option>
            <option value="0">Só inativos</option>
            {missing.length > 0 || active === "sem-preco" ? <option value="sem-preco">Sem preço ({missing.length})</option> : null}
          </Select>
          <Select size="sm" aria-label="Cobrança" value={billing} onChange={(e) => setLocal({ cobranca: e.target.value || null })} className="w-auto min-w-[150px]">
            <option value="">Toda cobrança</option>
            <option value="recorrente">Recorrentes</option>
            <option value="unico">Só cobrança única</option>
          </Select>
          <Select size="sm" aria-label="Modelo de implantação" value={template} onChange={(e) => setLocal({ modelo: e.target.value || null })} className="w-auto min-w-[170px]">
            <option value="">Com e sem modelo</option>
            <option value="com">Com modelo de implantação</option>
            <option value="sem">Sem modelo de implantação</option>
          </Select>
          {filtered ? (
            <Button variant="link" size="sm" className="h-auto text-xs" onClick={() => setLocal({ q: null, categoria: null, ativo: null, cobranca: null, modelo: null })}>
              <X /> Limpar filtros
            </Button>
          ) : null}
        </div>
        {permissions.create ? (
          <Button className="md:ml-auto" onClick={() => setDrawer({ mode: "new" })}>
            <Plus /> Novo produto
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted tabular-nums" aria-live="polite">
        {items.length} produto{items.length === 1 ? "" : "s"}
        {filtered && permissions.edit ? " encontrados · limpe os filtros para reordenar" : filtered ? " encontrados" : ""}
      </p>

      {items.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Package />}
            title={filtered ? "Nenhum produto com esses filtros" : "Catálogo vazio"}
            description={filtered ? "Ajuste a busca ou limpe os filtros." : "Cadastre o primeiro produto para que vendas e propostas possam usá-lo."}
            action={
              !filtered && permissions.create ? (
                <Button onClick={() => setDrawer({ mode: "new" })}>
                  <Plus /> Novo produto
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          {/*
            Desktop: colunas por largura. Sempre à vista: ordem, produto, mensalidade, ativo e ações (fixa à direita).
            iPad deitado soma categoria e setup; o computador, hardware e comissão; cobrança e implantação só em telas
            largas. Cada coluna escondida aparece em linha menor na célula do produto (com a classe inversa).
          */}
          <Card className="hidden overflow-hidden md:block">
            <Table stickyEnd className="min-w-0">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[72px]">Ordem</TableHead>
                  <TableHead>Produto</TableHead>
                  <TableHead className="hidden lg:table-cell">Categoria</TableHead>
                  <TableHead className="hidden text-right lg:table-cell">Setup</TableHead>
                  <TableHead className="text-right">Mensal</TableHead>
                  <TableHead className="hidden text-right xl:table-cell">Hardware</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Cobrança</TableHead>
                  <TableHead className="hidden xl:table-cell">
                    Comissão
                    <span className="block text-[11px] font-normal leading-tight text-muted-light">setup / rec. / hw</span>
                  </TableHead>
                  <TableHead className="hidden 2xl:table-cell">Implantação</TableHead>
                  <TableHead>Ativo</TableHead>
                  <TableHead sticky="end" className="text-right">
                    Ações
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((p, index) => (
                  <TableRow key={p.id} className={cn(!p.active && "opacity-70")}>
                    <TableCell>
                      <div className="flex items-center gap-1">
                        <span className="w-6 text-right tabular-nums text-muted">{p.order}</span>
                        {canReorder ? (
                          <span className="flex flex-col">
                            <Button variant="ghost" size="icon" className="size-6" aria-label={`Subir ${p.name}`} disabled={pending || index === 0} onClick={() => move(p.id, "up")}>
                              <ArrowUp className="size-3.5!" />
                            </Button>
                            <Button variant="ghost" size="icon" className="size-6" aria-label={`Descer ${p.name}`} disabled={pending || index === items.length - 1} onClick={() => move(p.id, "down")}>
                              <ArrowDown className="size-3.5!" />
                            </Button>
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="max-w-[260px]">
                      <button type="button" onClick={() => setDrawer({ mode: "edit", id: p.id })} className="block w-full min-w-0 max-w-[260px] text-left">
                        <span className="block truncate font-medium text-foreground">
                          {p.code ? <span className="mr-1.5 font-mono text-xs font-normal text-muted">{p.code}</span> : null}
                          {p.name}
                        </span>
                        {p.description ? <span className="block truncate text-xs text-muted">{p.description}</span> : null}
                        <span className="block truncate text-xs text-muted 2xl:hidden">
                          <span className="lg:hidden">{PRODUCT_CATEGORY_LABELS[p.category]} · </span>
                          {BILLING_TYPE_LABELS[p.billingType]}
                        </span>
                        {/* Valores sem corte: rótulo e valor ficam juntos; a linha só quebra depois de um "·". */}
                        <span className="block text-xs tabular-nums text-muted xl:hidden">
                          <span className="lg:hidden">
                            <span className="whitespace-nowrap">Setup {formatCurrency(p.setupPrice)} ·</span>{" "}
                          </span>
                          <span className="whitespace-nowrap">Hardware {formatCurrency(p.hardwarePrice)}</span>
                        </span>
                        <span className="block text-xs tabular-nums text-muted xl:hidden">
                          <span className="whitespace-nowrap">
                            Comissão {pct(p.commission.setupPct)} / {pct(p.commission.recurringPct)} / {pct(p.commission.hardwarePct)} ·
                          </span>{" "}
                          <span className="whitespace-nowrap">liberação na parc. {p.commission.recurringReleaseInstallment}</span>
                        </span>
                        <span className="block text-xs text-muted 2xl:hidden">Implantação: {implementationText(p)}</span>
                      </button>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      <Badge variant="outline" size="sm">
                        {PRODUCT_CATEGORY_LABELS[p.category]}
                      </Badge>
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums lg:table-cell">{formatCurrency(p.setupPrice)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      <MonthlyPrice product={p} />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-right tabular-nums xl:table-cell">{formatCurrency(p.hardwarePrice)}</TableCell>
                    <TableCell className="hidden whitespace-nowrap 2xl:table-cell">{BILLING_TYPE_LABELS[p.billingType]}</TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular-nums text-muted xl:table-cell">
                      {pct(p.commission.setupPct)} / {pct(p.commission.recurringPct)} / {pct(p.commission.hardwarePct)}
                      <span className="block text-xs text-muted-light">liberação na parc. {p.commission.recurringReleaseInstallment}</span>
                    </TableCell>
                    <TableCell className="hidden max-w-[200px] 2xl:table-cell">
                      {p.templateName ? (
                        <span className="block truncate">
                          {p.templateName}
                          {p.implementationDays !== undefined ? <span className="text-muted"> · {p.implementationDays} d</span> : null}
                        </span>
                      ) : p.implementationDays !== undefined ? (
                        <span className="text-muted">{p.implementationDays} dias (sem modelo)</span>
                      ) : (
                        <span className="text-muted-light">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Switch size="sm" checked={p.active} onCheckedChange={(next) => toggle(p.id, next)} disabled={pending || !permissions.toggle} aria-label={p.active ? `Desativar ${p.name}` : `Ativar ${p.name}`} />
                    </TableCell>
                    <TableCell sticky="end" className="text-right">
                      <Button variant="outline" size="sm" onClick={() => setDrawer({ mode: "edit", id: p.id })}>
                        <Pencil /> {permissions.edit ? "Editar" : "Ver"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>

          {/* Mobile */}
          <ul className="flex flex-col gap-2 md:hidden">
            {items.map((p, index) => (
              <li key={p.id} className={cn("rounded-lg border border-border bg-surface p-3 shadow-card", !p.active && "opacity-70")}>
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs tabular-nums text-muted">#{p.order}</span>
                      <p className="min-w-0 flex-1 truncate font-medium">
                        {p.code ? <span className="mr-1.5 font-mono text-xs font-normal text-muted">{p.code}</span> : null}
                        {p.name}
                      </p>
                      <Badge variant="outline" size="sm">
                        {PRODUCT_CATEGORY_LABELS[p.category]}
                      </Badge>
                    </div>
                    <p className="mt-1 text-xs text-muted tabular-nums">
                      Setup {formatCurrency(p.setupPrice)} · Mensal <MonthlyPrice product={p} /> · HW {formatCurrency(p.hardwarePrice)}
                    </p>
                    <p className="text-xs text-muted">
                      {BILLING_TYPE_LABELS[p.billingType]} · comissão {pct(p.commission.setupPct)} / {pct(p.commission.recurringPct)} / {pct(p.commission.hardwarePct)}
                      {p.templateName ? ` · ${p.templateName}` : ""}
                    </p>
                  </div>
                  <Switch size="sm" checked={p.active} onCheckedChange={(next) => toggle(p.id, next)} disabled={pending || !permissions.toggle} aria-label={p.active ? `Desativar ${p.name}` : `Ativar ${p.name}`} />
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {canReorder ? (
                      <>
                        <Button variant="outline" size="icon" className="size-9" aria-label={`Subir ${p.name}`} disabled={pending || index === 0} onClick={() => move(p.id, "up")}>
                          <ArrowUp />
                        </Button>
                        <Button variant="outline" size="icon" className="size-9" aria-label={`Descer ${p.name}`} disabled={pending || index === items.length - 1} onClick={() => move(p.id, "down")}>
                          <ArrowDown />
                        </Button>
                      </>
                    ) : null}
                  </div>
                  <Button variant="outline" size="sm" className="h-9" onClick={() => setDrawer({ mode: "edit", id: p.id })}>
                    <Pencil /> {permissions.edit ? "Editar" : "Ver"}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <ProductDrawer state={drawer} product={selected} templates={templates} onClose={() => setDrawer(null)} readOnly={!permissions.edit} />
    </div>
  );
}
