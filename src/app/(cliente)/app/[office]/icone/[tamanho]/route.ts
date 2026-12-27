import { appIcon } from "@/server/client-app/brand";

/** Ícone do app do escritório (180, 192, 512 ou "mascara"). */
export async function GET(request: Request, { params }: { params: Promise<{ office: string; tamanho: string }> }) {
  const { office, tamanho } = await params;
  return appIcon(office, tamanho, new URL(request.url).searchParams.get("v"));
}
