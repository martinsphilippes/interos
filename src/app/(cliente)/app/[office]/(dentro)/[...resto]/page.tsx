import { notFound } from "next/navigation";
import { requireAppPage } from "@/server/auth/app-session";

/** Endereço que não existe dentro do app: 404 do próprio app. Sem esta página, cairia no da equipe. */
export default async function AppUnknownPage({ params }: { params: Promise<{ office: string }> }) {
  await requireAppPage((await params).office);
  notFound();
}
