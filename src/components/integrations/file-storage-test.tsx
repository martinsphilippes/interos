"use client";

import * as React from "react";
import { CheckCircle2, PlugZap, XCircle } from "lucide-react";
import { testFileStorageAction } from "@/server/files/actions";
import type { StorageCheck } from "@/server/files/object-storage";
import { Button } from "@/components/ui/button";

/** "Testar conexão" do armazenamento de arquivos, com o resultado ao lado do botão. */
export function FileStorageTest() {
  const [result, setResult] = React.useState<StorageCheck | null>(null);
  const [testing, start] = React.useTransition();
  const test = () => {
    setResult(null);
    start(async () => {
      const answer = await testFileStorageAction().catch(() => ({ ok: false as const, error: "A conexão caiu. Tente de novo." }));
      setResult(answer.ok ? answer.data : { ok: false, message: answer.error });
    });
  };
  return (
    <div className="flex flex-col gap-2">
      <Button size="sm" variant="outline" className="self-start" loading={testing} onClick={test}>
        <PlugZap /> Testar conexão
      </Button>
      <p role="status" className={result ? "flex items-start gap-1.5 text-sm text-foreground" : "sr-only"}>
        {result ? (
          <>
            {result.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-fg" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger-fg" aria-hidden />}
            <span className="min-w-0 break-words">{result.message}</span>
          </>
        ) : null}
      </p>
    </div>
  );
}
