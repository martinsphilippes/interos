import "server-only";
/** Cliente único da API da Anthropic (SDK oficial). A chave só existe no servidor; sem ela, a IA fica desligada. */
import Anthropic from "@anthropic-ai/sdk";

let current: { key: string; client: Anthropic } | undefined;

export function anthropicClient(): Anthropic | null {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  if (current?.key !== key) current = { key, client: new Anthropic({ apiKey: key, maxRetries: 2 }) };
  return current.client;
}
