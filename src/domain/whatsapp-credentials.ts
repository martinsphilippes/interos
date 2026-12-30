/** O que a tela «WhatsApp» de Canais e filas aceita: pega na hora o valor colado no campo errado ou pela metade. */
import { z } from "zod";

const id = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d*$/, `${label}: só números`)
    .max(25, `${label}: número longo demais`);

/** Segredo vazio = manter o atual. */
const secret = (schema: z.ZodType<string>) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());

export const whatsappCredentialsSchema = z.object({
  label: z.string().trim().max(80).default(""),
  displayPhone: z.string().trim().max(30).default(""),
  appId: id("App ID"),
  businessAccountId: id("WABA ID"),
  // Telefone com DDI tem até 13 dígitos; o ID que a Meta dá ao número tem mais.
  phoneNumberId: id("Phone Number ID").refine((v) => v === "" || v.length > 13, "Phone Number ID: isto parece o telefone. Use o ID que a Meta mostra embaixo do número"),
  token: secret(z.string().trim().min(50, "Access Token: parece incompleto, cole inteiro").max(1000).regex(/^\S+$/, "Access Token: não pode ter espaços")),
  appSecret: secret(z.string().trim().regex(/^[0-9a-f]{32}$/i, "App Secret: são 32 letras e números (Configurações do app › Básico)")),
  verifyToken: secret(z.string().trim().min(12, "Verify Token: use pelo menos 12 caracteres").max(100).regex(/^[\w.-]+$/, "Verify Token: use só letras, números, ponto, hífen e sublinhado")),
});
