import "server-only";
/**
 * Portal do Contador — ConnectInter (seção 8.9): os modelos de mensagem do escritório. A Meta é a dona do texto e da
 * situação; aqui fica o que é nosso: o nome que o escritório vê e o que cada campo quer dizer.
 */
import PDFDocument from "pdfkit";
import { COLLECTIONS } from "@/domain/types";
import {
  STANDARD_DEFS,
  TEMPLATE_LANGUAGE,
  checkTemplate,
  missingStandards,
  standardTemplate,
  templateCategoryOf,
  templateExamples,
  templateStatusOf,
  unknownFields,
  withoutExample,
  type ChatTemplate,
  type StandardTemplate,
  type TemplateField,
} from "@/domain/partners/office-chat-templates";
import type { ChatEvent } from "@/domain/partners/office-chat-webhook";
import type { ChatChannel } from "@/domain/partners/office-chat";
import type { PartnerOffice } from "@/domain/partners/types";
import { templateNameOf } from "@/domain/message-variables";
import { BusinessError } from "../../auth/error-classes";
import { ORG_ID, col, getById, list, nowIso, stripUndefined } from "../../db";
import { docdb } from "../../docdb";
import { accountOf } from "../../integrations/meta-connect";
import { createWhatsappTemplate, listWhatsappTemplates, uploadTemplateSample, type MetaTemplate } from "../../integrations/whatsapp-cloud";
import type { PartnerActor } from "../service";
import { readyChannel } from "./channels";
import { entityOf } from "./store";

const templateId = (officeId: string, metaId: string) => `${officeId}__${metaId}`;
const templateRef = (id: string) => col(COLLECTIONS.partnerChatTemplates).doc(id);
/** A vez da conta: quem mexe em todos os modelos dela trava aqui, mesmo sem o documento existir. */
const accountRef = ({ officeId, wabaId }: Pick<ChatChannel, "officeId" | "wabaId">) => templateRef(templateId(officeId, `conta ${wabaId}`));

export const officeTemplates = (officeId: string): Promise<ChatTemplate[]> => list<ChatTemplate>(COLLECTIONS.partnerChatTemplates, { where: [["officeId", "==", officeId]] });
/** Os que valem para um número: cada conta na Meta tem os seus. */
export const accountTemplates = (channel: Pick<ChatChannel, "officeId" | "wabaId">): Promise<ChatTemplate[]> =>
  list<ChatTemplate>(COLLECTIONS.partnerChatTemplates, { where: [["officeId", "==", channel.officeId], ["wabaId", "==", channel.wabaId]] });

/** Cabeçalho, corpo e rodapé de um modelo, como a Meta devolve. */
function fromMeta(m: MetaTemplate): Pick<ChatTemplate, "body" | "footer" | "header"> {
  const part = (type: string) => m.components?.find((c) => c.type === type);
  const [header, body, footer] = [part("HEADER"), part("BODY")?.text ?? "", part("FOOTER")?.text];
  // Campo com nome no lugar do número, cabeçalho de texto com campo, foto, vídeo ou botão com endereço variável: o portal
  // não tem com que preencher.
  const named = /\{\{\s*[^\d\s}]/.test(body);
  const extras = named || header?.text?.includes("{{") || part("BUTTONS")?.buttons?.some((b) => b.url?.includes("{{") || !["URL", "PHONE_NUMBER", "QUICK_REPLY"].includes(b.type));
  const kind = header?.format === "DOCUMENT" && !extras ? "documento" : (header && header.format !== "TEXT") || extras ? "outro" : undefined;
  return { body, ...(footer ? { footer } : {}), ...(kind ? { header: kind } : {}) };
}

const titleOf = (name: string): string => {
  const words = name.replace(/_\d{6,}$/, "").replace(/_+/g, " ").trim();
  return words ? `${words[0].toUpperCase()}${words.slice(1)}` : name;
};
const reasonOf = (m: MetaTemplate): string | undefined => (m.status === "REJECTED" && m.rejected_reason && m.rejected_reason !== "NONE" ? m.rejected_reason : undefined);

/** Lê os modelos da conta do número. Os apagados na Meta saem daqui; o nome e os campos dados no portal ficam. */
export async function syncTemplates(channel: ChatChannel): Promise<{ ok: true; total: number } | { ok: false; error: string }> {
  const read = await listWhatsappTemplates(accountOf(channel));
  if (!read.ok) return read;
  const syncedAt = nowIso();
  const useful = read.templates.filter((m) => m.category !== "AUTHENTICATION");
  await docdb.runTransaction(async (tx) => {
    // Dois números da mesma conta sincronizam juntos: a trava é da conta.
    await tx.get(accountRef(channel));
    const found = await tx.getUnlocked(col(COLLECTIONS.partnerChatTemplates).where("officeId", "==", channel.officeId).where("wabaId", "==", channel.wabaId));
    const mine = new Map(found.docs.map((d) => [d.id, entityOf<ChatTemplate>(d)]));
    for (const m of useful) {
      const id = templateId(channel.officeId, m.id);
      const before = mine.get(id);
      const content = fromMeta(m);
      // Uma palavra corrigida na Meta não faz o portal esquecer o que preenche em cada campo.
      const now = unknownFields(content.body);
      const fields = before?.fields.length === now.length ? before.fields : now;
      const next: Omit<ChatTemplate, "id"> = {
        organizationId: ORG_ID,
        officeId: channel.officeId,
        wabaId: channel.wabaId,
        title: titleOf(m.name),
        createdAt: syncedAt,
        ...before,
        ...content,
        footer: content.footer,
        header: content.header,
        name: m.name,
        language: m.language,
        fields,
        category: templateCategoryOf(m.category),
        status: templateStatusOf(m.status) ?? before?.status ?? "analise",
        reason: reasonOf(m),
        syncedAt,
        updatedAt: syncedAt,
      };
      tx.set(templateRef(id), stripUndefined({ ...next, id: undefined }));
    }
    const kept = new Set(useful.map((m) => templateId(channel.officeId, m.id)));
    // Lista lida pela metade não prova que o modelo saiu da conta, e o recém-criado pode demorar a aparecer nela.
    if (!read.complete) return;
    for (const t of mine.values()) if (!kept.has(t.id) && Date.parse(syncedAt) - Date.parse(t.createdAt) > 3_600_000) tx.delete(templateRef(t.id));
  });
  return { ok: true, total: useful.length };
}

/** A Meta aprovou, recusou, pausou ou mudou a categoria de um modelo. */
export async function templateChanged(e: Extract<ChatEvent, { type: "modelo" }>): Promise<void> {
  const known = await list<ChatTemplate>(COLLECTIONS.partnerChatTemplates, { where: [["wabaId", "==", e.wabaId]] });
  const mine = known.filter((t) => t.id === templateId(t.officeId, e.templateId));
  if (!mine.length) {
    // Criado no Gerenciador da Meta: entra pela leitura da lista.
    const [channel] = await list<ChatChannel>(COLLECTIONS.partnerChatChannels, { where: [["wabaId", "==", e.wabaId], ["status", "==", "ativo"]], limit: 1 });
    if (channel) await syncTemplates(channel);
    return;
  }
  const status = templateStatusOf(e.status);
  const batch = docdb.batch();
  for (const t of mine) {
    const { id, ...data } = t;
    batch.set(
      templateRef(id),
      stripUndefined({ ...data, ...(status ? { status, reason: status === "aprovado" || status === "analise" ? undefined : e.reason } : {}), ...(e.category ? { category: templateCategoryOf(e.category) } : {}), updatedAt: nowIso() }),
    );
  }
  await batch.commit();
}

// ---------------------------------------------------------------------------
// Criar
// ---------------------------------------------------------------------------

interface Draft {
  title: string;
  body: string;
  fields: TemplateField[];
  examples: string[];
  category: "UTILITY" | "MARKETING";
  withDocument?: boolean;
  standard?: StandardTemplate;
}

/** O arquivo que a Meta pede para analisar um modelo com documento. Nunca é o de um cliente. */
const samplePdf = (): Promise<Uint8Array<ArrayBuffer>> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 72 });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    doc.on("error", reject);
    doc.fontSize(18).text("Documento de exemplo").moveDown().fontSize(11).text("Aqui vai a guia, o boleto ou o relatório de cada cliente do escritório.");
    doc.end();
  });

/** Manda para a análise da Meta e guarda. O nome técnico leva a hora: a Meta não deixa repetir nem o de um apagado. */
async function submit(channel: ChatChannel, draft: Draft, actor: PartnerActor, now: Date): Promise<ChatTemplate> {
  const account = accountOf(channel);
  let documentSample: string | undefined;
  if (draft.withDocument) {
    const sample = await uploadTemplateSample(await samplePdf(), "exemplo.pdf", account);
    if (!sample.ok) throw new BusinessError(sample.error);
    documentSample = sample.handle;
  }
  const name = `${templateNameOf(draft.title) || "modelo"}_${now.toISOString().replace(/\D/g, "").slice(0, 14)}`;
  const made = await createWhatsappTemplate({ name, language: TEMPLATE_LANGUAGE, category: draft.category, body: draft.body, examples: draft.examples, documentSample }, account);
  if (!made.ok) throw new BusinessError(made.error);
  const at = now.toISOString();
  const template: ChatTemplate = {
    id: templateId(channel.officeId, made.id),
    organizationId: ORG_ID,
    officeId: channel.officeId,
    wabaId: channel.wabaId,
    name,
    language: TEMPLATE_LANGUAGE,
    title: draft.title,
    standard: draft.standard,
    body: draft.body,
    header: draft.withDocument ? "documento" : undefined,
    fields: draft.fields,
    category: templateCategoryOf(made.category ?? draft.category),
    status: templateStatusOf(made.status) ?? "analise",
    createdByName: actor.name,
    syncedAt: at,
    createdAt: at,
    updatedAt: at,
    createdBy: actor.id,
  };
  const { id, ...data } = template;
  await templateRef(id).set(stripUndefined(data));
  return template;
}

export interface NewTemplateInput {
  title: string;
  text: string;
  /** Oferta ou convite: a Meta cobra mais e a pessoa pode ter pedido para não receber. */
  promotional: boolean;
  /** Leva um PDF. */
  withDocument: boolean;
  /** Amostra de cada campo livre, na posição dele entre todos: é com ela que a Meta analisa. */
  examples: string[];
}

export async function createTemplate(officeId: string, channelId: string, input: NewTemplateInput, actor: PartnerActor, now: Date = new Date()): Promise<ChatTemplate> {
  const checked = checkTemplate(input);
  if ("error" in checked) throw new BusinessError(checked.error);
  const examples = templateExamples(checked.fields, input.examples);
  const without = withoutExample(checked.fields, examples);
  if (without) throw new BusinessError(`Dê um exemplo de "${without.label}": a Meta analisa a mensagem com ele.`);
  const channel = await readyChannel(officeId, channelId);
  return submit(channel, { ...checked, examples, category: input.promotional ? "MARKETING" : "UTILITY", withDocument: input.withDocument }, actor, now);
}

/** Quanto dura a vez de quem cria os quatro. Se o servidor cair no meio, ela vence sozinha. */
const TURN_MS = 2 * 60_000;

/**
 * Cria os que faltam dos quatro de todo escritório. O que está em análise ou aprovado não é repetido, e nem os que outra
 * pessoa está criando agora.
 */
export async function createStandards(officeId: string, channelId: string, actor: PartnerActor, now: Date = new Date()): Promise<{ created: number; problem?: string }> {
  const [office, channel] = await Promise.all([getById<PartnerOffice>(COLLECTIONS.partnerOffices, officeId), readyChannel(officeId, channelId)]);
  if (!office) throw new BusinessError("Escritório não encontrado.");
  const turn = accountRef(channel);
  const free = await docdb.runTransaction(async (tx) => {
    const snap = await tx.get(turn);
    if (snap.exists && String(snap.get("until")) > now.toISOString()) return false;
    tx.set(turn, { until: new Date(now.getTime() + TURN_MS).toISOString() });
    return true;
  });
  let created = 0;
  if (!free) return { created, problem: "Os modelos já estão sendo criados. Espere um minuto e atualize a página." };
  try {
    for (const kind of missingStandards(await accountTemplates(channel))) {
      try {
        await submit(channel, { ...standardTemplate(kind, office.name), category: "UTILITY", withDocument: STANDARD_DEFS[kind].header === "documento", standard: kind }, actor, now);
        created++;
      } catch (error) {
        if (!(error instanceof BusinessError)) throw error;
        // Os que já foram ficam: a pessoa repete e só os que faltam vão.
        return { created, problem: `${STANDARD_DEFS[kind].title}: ${error.message}` };
      }
    }
    return { created };
  } finally {
    await turn.delete();
  }
}
