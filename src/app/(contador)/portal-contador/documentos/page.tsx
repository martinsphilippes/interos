import type { Metadata } from "next";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, Folder, FolderOpen, Search, Send, Trash2, Users } from "lucide-react";
import { canPortal, requirePortalScreen } from "@/server/auth/partner-session";
import { scopeOf } from "@/server/accountant-portal/scope";
import { publishFilesAction, unpublishFilesAction } from "@/server/accountant-portal/client-app-actions";
import { hasApp } from "@/server/accountant-portal/client-app";
import { DRIVE_PAGE_SIZE, RECENT_MONTHS, driveMonth, getDriveHome, listDriveFiles, listDriveShares, listDriveTrash } from "@/server/accountant-portal/drive";
import { changeFilesAction, createShareAction, purgeTrashAction, removeFolderAction, revokeShareAction, saveFolderAction } from "@/server/accountant-portal/drive-actions";
import { addMonths, isMonthKey, monthOf } from "@/domain/partners/bank-calendar";
import { OFFICE_OWN, OFFICE_OWN_LABEL, askDocumentsHref, competenceOptions, isDepartment, isDriveCompetence } from "@/domain/partners/office-drive";
import { monthLabel } from "@/domain/partners/office-tasks";
import { formatBytes } from "@/domain/stored-files";
import { formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";
import { PageContainer } from "@/components/layout/page-container";
import { buttonVariants } from "@/components/ui/button-variants";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Progress } from "@/components/ui/progress";
import { UrlSelect } from "@/components/ui/url-select";
import { UrlClientSelect } from "@/components/portal-contador/client-select";
import { DriveFileList, DriveSearch, DriveTrashList, UrlPagination } from "@/components/portal-contador/drive-files";
import { DriveFoldersButton } from "@/components/portal-contador/drive-folders";
import { DriveMonth } from "@/components/portal-contador/drive-month";
import { ShareList } from "@/components/portal-contador/drive-share";
import { DriveUploadButton } from "@/components/portal-contador/drive-upload";

export const metadata: Metadata = { title: "Documentos" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const PATH = "/portal-contador/documentos";
const VIEW_LABELS = { arquivos: "Arquivos", clientes: "Por cliente", links: "Links", lixeira: "Lixeira" } as const;
type View = keyof typeof VIEW_LABELS;
/** A partir daqui o espaço aparece em destaque. */
const NEARLY_FULL = 80;

/**
 * DriveInter: os arquivos do escritório por cliente, pasta e mês (seção 8.4). Tudo o que filtra fica na URL, e o envio
 * aproveita os filtros da tela.
 */
export default async function PortalContadorDocumentos({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePortalScreen("contador.documentos");
  const sp = await searchParams;
  const canOrganize = canPortal(ctx, "contador.documentos.organizar");
  const canShare = canPortal(ctx, "contador.documentos.compartilhar");
  const canConfigure = canPortal(ctx, "contador.documentos.configurar");
  const views = (Object.keys(VIEW_LABELS) as View[]).filter((v) => (v !== "links" || canPortal(ctx, "contador.documentos.links.ver")) && (v !== "lixeira" || canPortal(ctx, "contador.documentos.lixeira.ver")));
  const view = views.find((v) => v === one(sp.visao)) ?? "arquivos";
  const page = Number(one(sp.pagina)) || 1;
  const scope = scopeOf(ctx);
  const [home, inApp] = await Promise.all([getDriveHome(scope, ctx.office), ctx.submodules.has("app-cliente") ? hasApp(scope) : false]);
  const app = inApp && canPortal(ctx, "contador.app.publicar") ? { publish: publishFilesAction, unpublish: unpublishFilesAction } : undefined;

  // Só vale o que existe: pasta excluída ou reservada e cliente de outro escritório saem do filtro.
  const folder = home.folders.find((f) => f.key === one(sp.pasta))?.key;
  const clientId = one(sp.cliente) === OFFICE_OWN ? OFFICE_OWN : home.clients.find((c) => c.id === one(sp.cliente))?.id;
  const q = (one(sp.q) ?? "").slice(0, 100);
  const month = one(sp.mes) ?? "";
  // Por cliente, o mês que interessa é o que acabou de fechar.
  const closed = addMonths(monthOf(home.today), -1);
  const competence = view === "clientes" ? (isMonthKey(month) ? month : closed) : isDriveCompetence(month) ? month : undefined;

  const state = { visao: view === "arquivos" ? undefined : view, cliente: clientId, pasta: folder, mes: view === "clientes" && competence === closed ? undefined : competence, q: q || undefined };
  const href = (patch: Partial<Record<keyof typeof state, string | undefined>>) => {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...state, ...patch })) if (v) query.set(k, v);
    return query.size ? `${PATH}?${query}` : PATH;
  };
  const { usage } = home;
  const used = Math.min(100, (100 * usage.usedBytes) / usage.quota);
  const filtered = Boolean(q || folder || clientId || (view === "arquivos" && competence));

  const files = view === "arquivos" ? await listDriveFiles(scope, home, { clientId, folder, competence, q, page }) : null;
  const trash = view === "lixeira" ? await listDriveTrash(scope, home, page) : null;
  const shares = view === "links" ? await listDriveShares(scope, home) : null;
  const months = view === "clientes" ? await driveMonth(scope, home, competence!, folder) : null;
  const withFile = months?.filter((r) => (folder ? r.counts[folder] : r.total)).length ?? 0;
  const monthPage = months ? Math.min(Math.max(1, Math.trunc(page)), Math.max(1, Math.ceil(months.length / DRIVE_PAGE_SIZE))) : 1;
  const phones = new Map(home.clients.map((c) => [c.id, c.phone]));

  const folderSelect = (
    <UrlSelect param="pasta" className="sm:w-auto" label="Pasta" allLabel="Todas as pastas" icon={<Folder />} value={folder ?? ""} clear={["pagina"]} options={home.folders.map((f) => ({ value: f.key, label: f.restricted ? `${f.label} (reservada)` : f.label }))} />
  );
  const space = (
    <Card className={cn("flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-4", used >= NEARLY_FULL && "border-warning/50")}>
      <p className="text-sm text-muted sm:w-80">
        Espaço: <b className="text-foreground">{formatBytes(usage.usedBytes)}</b> de {formatBytes(usage.quota)} em {usage.files === 1 ? "1 arquivo" : `${formatNumber(usage.files)} arquivos`}
      </p>
      <Progress className="flex-1" value={used} tone={used >= 95 ? "danger" : used >= NEARLY_FULL ? "warning" : "brand"} showValue aria-label="Espaço usado" />
      {used >= NEARLY_FULL ? <p className="text-sm text-warning-fg">Esvazie a lixeira ou peça mais espaço à Intercert.</p> : null}
    </Card>
  );

  return (
    <PageContainer>
      <PageHeader
        title="Documentos"
        description={`Os arquivos do escritório ${ctx.office.name}, por cliente, pasta e mês.`}
        actions={
          <>
            {canConfigure ? <DriveFoldersButton officeId={ctx.office.id} fixed={home.folders.filter((f) => isDepartment(f.key)).map((f) => f.label)} own={home.own} save={saveFolderAction} remove={removeFolderAction} /> : null}
            {canOrganize ? <DriveUploadButton officeId={ctx.office.id} today={home.today} clients={home.clients} folders={home.folders} own={home.own} preset={{ client: clientId, folder, competence }} share={canShare ? createShareAction : undefined} app={app} /> : null}
          </>
        }
      />
      <nav aria-label="Visão" className="mb-4 inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-border bg-surface-muted p-0.5 [scrollbar-width:none]">
        {views.map((v) => (
          <Link
            key={v}
            // Cada visão tem o próprio mês: a lista mostra todos, e "Por cliente", o que fechou.
            href={href({ visao: v === "arquivos" ? undefined : v, mes: undefined, ...(v === "arquivos" ? {} : { cliente: undefined, q: undefined }) })}
            aria-current={view === v ? "page" : undefined}
            className={cn("whitespace-nowrap rounded-md px-3 py-2.5 text-[13px] font-medium transition-colors md:py-1.5", view === v ? "bg-brand text-white" : "text-muted hover:bg-surface-hover hover:text-foreground")}
          >
            {VIEW_LABELS[v]}
          </Link>
        ))}
      </nav>
      {used >= NEARLY_FULL ? <div className="mb-4">{space}</div> : null}

      {files ? (
        <>
          <div role="group" aria-label="Filtros" className="mb-4 grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <div className="col-span-2 lg:col-span-1">
              <DriveSearch value={q} />
            </div>
            <div className="col-span-2 lg:col-span-1">
              <UrlClientSelect param="cliente" clear={["pagina"]} clients={home.clients} extra={[{ id: "", name: "Todos os clientes" }, { id: OFFICE_OWN, name: OFFICE_OWN_LABEL }]} value={clientId ?? ""} label="Cliente" placeholder="Todos os clientes" />
            </div>
            {folderSelect}
            <UrlSelect param="mes" className="sm:w-auto" label="Mês" allLabel="Todos os meses" icon={<CalendarDays />} value={competence ?? ""} clear={["pagina"]} options={competenceOptions(home.today, competence)} />
          </div>
          {files.rows.length ? (
            <>
              {files.capped || (files.recent && files.total < usage.files) ? (
                <p className="mb-2 text-sm text-muted">
                  {files.capped ? `Mostrando os ${formatNumber(files.total)} mais recentes. ` : `Enviados nos últimos ${RECENT_MONTHS} meses. `}
                  Para os outros, escolha o cliente ou o mês, ou busque pelo nome.
                </p>
              ) : null}
              <DriveFileList
                key={JSON.stringify([state, files.page])}
                officeId={ctx.office.id}
                today={home.today}
                rows={files.rows}
                clients={home.clients}
                folders={home.folders}
                change={canOrganize ? changeFilesAction : undefined}
                share={canShare ? createShareAction : undefined}
                app={inApp ? (app ?? {}) : undefined}
              />
              <UrlPagination page={files.page} pageSize={DRIVE_PAGE_SIZE} total={files.total} />
            </>
          ) : (
            <Card>
              <EmptyState
                icon={filtered ? <Search /> : <FolderOpen />}
                title={filtered ? "Nenhum arquivo com esses filtros" : usage.files ? `Nenhum arquivo enviado nos últimos ${RECENT_MONTHS} meses` : "Guarde aqui os documentos dos clientes"}
                description={
                  filtered
                    ? undefined
                    : usage.files
                      ? "Escolha o cliente ou o mês, ou busque pelo nome."
                      : canOrganize
                        ? "Arraste os arquivos para esta tela. O sistema reconhece o cliente, a pasta e o mês pelo nome, e você manda o link ao cliente pelo WhatsApp."
                        : "Quando a equipe enviar os primeiros arquivos, eles aparecem aqui."
                }
                action={
                  filtered ? (
                    <Link href={PATH} className={buttonVariants({ variant: "outline" })}>
                      Limpar os filtros
                    </Link>
                  ) : undefined
                }
              />
            </Card>
          )}
        </>
      ) : null}

      {months ? (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <nav aria-label="Mês" className="flex items-center gap-1">
              <Link href={href({ mes: addMonths(competence!, -1) })} className={buttonVariants({ variant: "outline", size: "icon" })} aria-label={`Mês anterior: ${monthLabel(addMonths(competence!, -1))}`}>
                <ChevronLeft />
              </Link>
              <span className="min-w-40 text-center text-sm font-semibold text-foreground first-letter:uppercase">{monthLabel(competence!)}</span>
              <Link href={href({ mes: addMonths(competence!, 1) })} className={buttonVariants({ variant: "outline", size: "icon" })} aria-label={`Próximo mês: ${monthLabel(addMonths(competence!, 1))}`}>
                <ChevronRight />
              </Link>
            </nav>
            <div className="w-full sm:w-auto">{folderSelect}</div>
          </div>
          {months.length ? (
            <>
              <Card className="mb-4 flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-4">
                <p className="text-sm text-muted sm:w-80">
                  <b className="text-foreground">
                    {formatNumber(withFile)} de {formatNumber(months.length)}
                  </b>{" "}
                  clientes com arquivo do mês
                </p>
                <Progress className="flex-1" value={(100 * withFile) / months.length} tone={withFile === months.length ? "success" : "brand"} showValue aria-label="Clientes com arquivo do mês" />
              </Card>
              <DriveMonth
                rows={months.slice((monthPage - 1) * DRIVE_PAGE_SIZE, monthPage * DRIVE_PAGE_SIZE)}
                folders={home.folders}
                folder={folder}
                hrefOf={(id, inFolder) => href({ visao: undefined, cliente: id, pasta: inFolder, mes: competence })}
                askHref={canShare ? (id) => askDocumentsHref(phones.get(id), ctx.office.name, competence!) : undefined}
              />
              <UrlPagination page={monthPage} pageSize={DRIVE_PAGE_SIZE} total={months.length} />
            </>
          ) : (
            <Card>
              <EmptyState icon={<Users />} title="Nenhum cliente ativo" description="Cadastre ou importe os clientes do escritório para acompanhar de quem falta documento." action={<Link href="/portal-contador/meus-clientes" className={buttonVariants()}>Meus clientes</Link>} />
            </Card>
          )}
        </>
      ) : null}

      {shares ? (
        shares.length ? (
          <ShareList officeId={ctx.office.id} rows={shares} revoke={revokeShareAction} />
        ) : (
          <Card>
            <EmptyState icon={<Send />} title="Nenhum link criado" description="Em Arquivos, escolha o que mandar e toque em Mandar. O cliente abre sem senha, e aqui você vê se ele abriu." />
          </Card>
        )
      ) : null}

      {trash ? (
        trash.rows.length ? (
          <>
            <DriveTrashList key={trash.page} officeId={ctx.office.id} rows={trash.rows} change={changeFilesAction} purge={canConfigure ? purgeTrashAction : undefined} />
            <UrlPagination page={trash.page} pageSize={DRIVE_PAGE_SIZE} total={trash.total} />
          </>
        ) : (
          <Card>
            <EmptyState icon={<Trash2 />} title="A lixeira está vazia" />
          </Card>
        )
      ) : null}

      {used < NEARLY_FULL ? <div className="mt-4">{space}</div> : null}
    </PageContainer>
  );
}
