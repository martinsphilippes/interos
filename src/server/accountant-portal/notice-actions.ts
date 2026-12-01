"use server";
/**
 * Portal do Contador — avisos (seção 7.5; D-A5): marcar como lidos os avisos da própria pessoa no escritório da sessão.
 * Muda só o estado de leitura dela (não grava dado do escritório).
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/domain/types";
import { failAction } from "../auth/errors";
import { requirePortalPermission } from "../auth/partner-session";
import { markMyNoticesRead, scopeOf } from "./scope";

const schema = z.object({
  ids: z.array(z.string().trim().min(1).max(400)).max(200).optional(),
  all: z.boolean().optional(),
});

export async function markPortalNoticesReadAction(input: unknown): Promise<ActionResult<{ marked: number }>> {
  try {
    const ctx = await requirePortalPermission("contador.avisos.marcar-lido");
    const data = schema.parse(input);
    const marked = await markMyNoticesRead(scopeOf(ctx), data.all ? "todos" : (data.ids ?? []));
    revalidatePath("/portal-contador", "layout");
    return { ok: true, data: { marked } };
  } catch (error) {
    return failAction(error, "Não foi possível marcar os avisos como lidos", "portal-contador");
  }
}
