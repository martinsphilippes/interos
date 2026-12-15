"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Download, FileKey2, FileUp, KeyRound, ListChecks, PlugZap, ShieldCheck, Trash2, Upload } from "lucide-react";
import {
  generateBradescoHomologCertificateAction,
  issueBradescoTestBoletoAction,
  removeBradescoCertificateAction,
  saveBradescoCollectionSettingsAction,
  saveBradescoPixKeyAction,
  testBradescoConnectionAction,
  testBradescoTitleApisAction,
  uploadBradescoCertificateAction,
} from "@/server/integrations/bradesco/actions";
import { BANK_TOKEN_API_LABELS } from "@/domain/banking";
import { BENEFICIARY_ADDRESS_MAX, BENEFICIARY_NAME_MAX, BOLETO_SPECIES, type BankCollectionSettings } from "@/domain/bradesco-cobranca";
import { TITLE_TEST_API_LABELS } from "@/domain/bradesco-titulos";
import { DEFAULT_EMISSION_LEAD_DAYS, MAX_EMISSION_LEAD_DAYS, MIN_EMISSION_LEAD_DAYS } from "@/domain/billing-emission";
import { Select } from "@/components/ui/select";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";

/**
 * Envio do certificado digital do Bradesco: .pfx/.p12 com a senha, ou o par .crt/.cer/.pem + .key. O arquivo vai
 * direto para o servidor (Server Action), que confere e grava cifrado; nada fica no navegador depois do envio.
 */
export function BradescoCertificateForm({ hasCertificate }: { hasCertificate: boolean }) {
  const router = useRouter();
  /** pfx = arquivo .pfx/.p12; par = .crt/.cer/.pem + .key; texto = colado (.pfx em base64 ou PEM). */
  const [mode, setMode] = React.useState<"pfx" | "par" | "texto">("pfx");
  const [certFile, setCertFile] = React.useState<File | null>(null);
  const [keyFile, setKeyFile] = React.useState<File | null>(null);
  const [text, setText] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [pending, startTransition] = React.useTransition();
  const switchMode = (next: "pfx" | "par" | "texto") => {
    setMode(next);
    setCertFile(null);
    setKeyFile(null);
    setText("");
  };
  const submit = () => {
    const data = new FormData();
    if (mode === "texto") {
      if (!text.trim()) return void toast.error("Cole o certificado em texto (o .pfx em base64)");
      data.append("certificadoTexto", text);
    } else {
      if (!certFile) return void toast.error(mode === "par" ? "Escolha o arquivo do certificado (.crt, .cer ou .pem)" : "Escolha o arquivo do certificado (.pfx)");
      if (mode === "par" && !keyFile) return void toast.error("Escolha o arquivo da chave privada (.key)");
      data.append("certificado", certFile);
      if (mode === "par" && keyFile) data.append("chave", keyFile);
    }
    data.append("senha", password);
    startTransition(async () => {
      const r = await uploadBradescoCertificateAction(data);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Certificado gravado: ${r.data.subject}`);
      setCertFile(null);
      setKeyFile(null);
      setText("");
      setPassword("");
      router.refresh();
    });
  };
  const passwordLabel = mode === "par" ? "Senha da chave (se tiver)" : "Senha do certificado";
  return (
    <div className="flex flex-col gap-3">
      {mode === "texto" ? (
        <div className="flex flex-col gap-3">
          <FormField label="Certificado em texto (.pfx em base64)" htmlFor="bradesco-texto" hint="Para quando o seletor de arquivos não abre (como no iPad): peça a quem tem o .pfx que o converta em texto base64 e cole aqui. Também aceita o certificado e a chave em PEM no mesmo texto.">
            <Textarea id="bradesco-texto" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="MIIK… (cole o texto inteiro)" className="font-mono text-xs" autoComplete="off" spellCheck={false} />
          </FormField>
          <FormField label={passwordLabel} htmlFor="bradesco-pass">
            <Input id="bradesco-pass" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </FormField>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <FilePick label={mode === "par" ? "Certificado (.crt, .cer ou .pem)" : "Certificado (.pfx ou .p12)"} file={certFile} onFile={setCertFile} disabled={pending} />
          {mode === "par" ? <FilePick label="Chave privada (.key)" file={keyFile} onFile={setKeyFile} disabled={pending} /> : null}
          <FormField label={passwordLabel} htmlFor="bradesco-pass">
            {/* Sem `required`: a senha é conferida no servidor, que explica antes quando o arquivo é só a parte pública. */}
            <Input id="bradesco-pass" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </FormField>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={submit} loading={pending}>
          <Upload aria-hidden /> {hasCertificate ? "Trocar o certificado" : "Enviar o certificado"}
        </Button>
        {mode !== "pfx" ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => switchMode("pfx")} disabled={pending}>
            Tenho o arquivo .pfx
          </Button>
        ) : null}
        {mode !== "par" ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => switchMode("par")} disabled={pending}>
            Tenho o par .crt e .key
          </Button>
        ) : null}
        {mode !== "texto" ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => switchMode("texto")} disabled={pending}>
            Colar o certificado em texto
          </Button>
        ) : null}
      </div>
      <p className="text-xs text-muted">O arquivo e a senha são conferidos e guardados cifrados no servidor; a chave privada nunca é mostrada de volta.</p>
    </div>
  );
}

/**
 * Escolha de arquivo que funciona no Safari do iPad: o próprio campo nativo fica TRANSPARENTE por cima do botão, então o
 * toque cai direto nele (sem clique programático, que o Safari do iPad ignorou, e sem `display: flex` no campo, que
 * também não abria o seletor). Se ainda assim não abrir, «Usar o campo padrão do navegador» troca por um campo nativo
 * sem estilo nenhum. Sem `accept`: o filtro por extensão deixa .pfx/.p12/.key acinzentados no iPad; o servidor confere.
 */
function FilePick({ label, file, onFile, disabled }: { label: string; file: File | null; onFile: (file: File | null) => void; disabled?: boolean }) {
  const id = React.useId();
  const [plain, setPlain] = React.useState(false);
  const choose = (e: React.ChangeEvent<HTMLInputElement>) => {
    onFile(e.target.files?.[0] ?? null);
    // No botão, limpa o campo para poder escolher o mesmo arquivo de novo (o nome fica ao lado); no campo padrão, o
    // próprio navegador mostra o nome escolhido.
    if (!plain) e.target.value = "";
  };
  return (
    <div
      className="flex flex-col gap-1.5"
      // Arrastar o arquivo do app Arquivos (iPad) ou do computador e soltar aqui também vale.
      onDragOver={(e) => {
        if (!disabled) e.preventDefault();
      }}
      onDrop={(e) => {
        if (disabled) return;
        e.preventDefault();
        const dropped = e.dataTransfer.files?.[0];
        if (dropped) onFile(dropped);
      }}
    >
      <span id={`${id}-label`} className="text-sm font-medium text-foreground">
        {label}
      </span>
      {plain ? (
        <input type="file" aria-labelledby={`${id}-label`} disabled={disabled} onChange={choose} className="text-sm text-foreground" />
      ) : (
        <div className="flex min-h-9 flex-wrap items-center gap-2">
          <label className={cn(buttonVariants({ variant: "outline", size: "sm" }), "relative cursor-pointer overflow-hidden", disabled && "pointer-events-none opacity-60")}>
            <FileUp aria-hidden /> Escolher arquivo
            <input type="file" aria-labelledby={`${id}-label`} disabled={disabled} onChange={choose} className="absolute inset-0 z-10 block h-full w-full cursor-pointer opacity-0" />
          </label>
          <span className="min-w-0 break-all text-xs text-muted">{file ? file.name : "nenhum arquivo escolhido"}</span>
        </div>
      )}
      <button type="button" className="self-start text-xs text-muted underline-offset-2 hover:underline" onClick={() => setPlain((v) => !v)} disabled={disabled}>
        {plain ? "Voltar ao botão" : "O botão não abriu? Usar o campo padrão do navegador"}
      </button>
    </div>
  );
}

/** Remover o certificado do ambiente em uso (com confirmação). */
export function BradescoRemoveCertificate() {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Trash2 aria-hidden /> Remover
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Remover o certificado do Bradesco?"
        description="O INTEROS apaga o certificado deste ambiente. Sem ele, o banco não aceita nenhuma chamada até um novo ser enviado."
        confirmLabel="Remover"
        destructive
        onConfirm={async () => {
          const r = await removeBradescoCertificateAction();
          if (!r.ok) return void toast.error(r.error);
          toast.success("Certificado removido");
          router.refresh();
        }}
      />
    </>
  );
}

/**
 * Baixa a parte pública para cadastrar no Bradesco. O portal pede o ".cer em base64" (o X.509 em Base-64, com as linhas
 * BEGIN/END CERTIFICATE): é o mesmo conteúdo do PEM, só com o final .cer. Não é segredo.
 */
export function BradescoPublicCertificateDownload({ pem, fileName }: { pem: string; fileName: string }) {
  const download = () => {
    const url = URL.createObjectURL(new Blob([pem], { type: "application/x-x509-ca-cert" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <Button variant="secondary" size="sm" onClick={download}>
      <Download aria-hidden /> Baixar a parte pública (.cer)
    </Button>
  );
}

/** Chave Pix que recebe (CPF, CNPJ, e-mail, telefone ou aleatória). */
export function BradescoPixKeyForm({ current }: { current?: string }) {
  const router = useRouter();
  const [value, setValue] = React.useState(current ?? "");
  const [pending, startTransition] = React.useTransition();
  const save = () =>
    startTransition(async () => {
      const r = await saveBradescoPixKeyAction({ value });
      if (!r.ok) return void toast.error(r.error);
      setValue(r.data.value);
      toast.success("Chave Pix salva");
      router.refresh();
    });
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <FormField label="Chave Pix da conta Bradesco" htmlFor="bradesco-pix" className="flex-1">
        <Input id="bradesco-pix" value={value} onChange={(e) => setValue(e.target.value)} placeholder="CNPJ, e-mail, +55… ou chave aleatória" autoComplete="off" />
      </FormField>
      <Button onClick={save} loading={pending} disabled={!value.trim() || value.trim() === current}>
        <KeyRound aria-hidden /> Salvar chave
      </Button>
    </div>
  );
}

/** Selo do certificado gravado (abre ou não abre). */
export function CertificateSeal({ opens }: { opens: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted">
      <ShieldCheck className="size-3.5" aria-hidden /> {opens ? "Guardado cifrado no servidor" : "Gravado, mas não abre com a chave atual do cofre"}
    </span>
  );
}

/** «Testar conexão»: pede o token de cada API ao Bradesco com o certificado gravado. */
export function BradescoTestConnection() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const run = () =>
    startTransition(async () => {
      const r = await testBradescoConnectionAction();
      if (!r.ok) return void toast.error(r.error);
      const failed = r.data.results.filter((x) => !x.ok);
      if (failed.length === 0) toast.success(`O Bradesco aceitou: ${r.data.results.map((x) => BANK_TOKEN_API_LABELS[x.api]).join(" e ")}`);
      else toast.error(failed.map((x) => `${BANK_TOKEN_API_LABELS[x.api]}: ${x.message}`).join(" "));
      router.refresh();
    });
  return (
    <Button variant="secondary" size="sm" onClick={run} loading={pending}>
      <PlugZap aria-hidden /> Testar conexão
    </Button>
  );
}

/**
 * Certificado autoassinado para a HOMOLOGAÇÃO, gerado no servidor (para quem não tem o arquivo nem um computador com
 * openssl): razão social + CNPJ no nome, como o Bradesco pede. A chave fica cifrada no INTEROS; baixa-se só a parte
 * pública para gerar a credencial no portal do banco.
 */
export function BradescoHomologCertificateForm({ hasCertificate }: { hasCertificate: boolean }) {
  const router = useRouter();
  const [legalName, setLegalName] = React.useState("");
  const [cnpj, setCnpj] = React.useState("");
  const [months, setMonths] = React.useState("12");
  const [confirm, setConfirm] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const generate = () =>
    startTransition(async () => {
      const r = await generateBradescoHomologCertificateAction({ legalName, cnpj, months: Number(months) });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Certificado de homologação gerado: ${r.data.subject}`);
      setConfirm(false);
      router.refresh();
    });
  const ready = legalName.trim().length >= 3 && cnpj.replace(/\D/g, "").length === 14;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-dashed border-border p-3">
      <p className="flex items-center gap-2 font-medium">
        <FileKey2 className="size-4" aria-hidden /> Não tem o arquivo do certificado? Gere um de homologação aqui
      </p>
      <p className="text-xs text-muted">
        O Bradesco aceita, na homologação, certificado autoassinado com a razão social e o CNPJ no nome. O INTEROS gera o par, guarda a chave cifrada e você baixa a parte pública (.cer em base64, o arquivo que o portal pede) para gerar a credencial no portal do banco. A credencial fica presa ao certificado: com um certificado novo, gere credenciais novas e atualize o Client ID e o Secret na Vercel.
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_200px_140px]">
        <FormField label="Razão social" htmlFor="bradesco-gen-nome">
          <Input id="bradesco-gen-nome" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Ex.: Intercert Tecnologia Ltda" autoComplete="off" />
        </FormField>
        <FormField label="CNPJ" htmlFor="bradesco-gen-cnpj">
          <Input id="bradesco-gen-cnpj" value={cnpj} onChange={(e) => setCnpj(e.target.value)} inputMode="numeric" placeholder="00.000.000/0000-00" autoComplete="off" />
        </FormField>
        <FormField label="Validade (meses)" htmlFor="bradesco-gen-meses">
          <Input id="bradesco-gen-meses" type="number" min={3} max={36} value={months} onChange={(e) => setMonths(e.target.value)} />
        </FormField>
      </div>
      <div>
        <Button variant="outline" onClick={() => (hasCertificate ? setConfirm(true) : generate())} loading={pending && !confirm} disabled={!ready}>
          <FileKey2 aria-hidden /> Gerar certificado de homologação
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Trocar o certificado atual por um gerado?"
        description="O certificado gravado neste ambiente será substituído. A credencial do Bradesco precisará ser gerada de novo com a parte pública do novo certificado."
        confirmLabel="Gerar e substituir"
        destructive
        onConfirm={async () => generate()}
      />
    </div>
  );
}

/** Razão social do titular do certificado (e-CNPJ: "RAZÃO SOCIAL:CNPJ" no nome), para sugerir a do beneficiário. */
function holderName(subject?: string): string {
  const name = (subject ?? "").split(":")[0]?.trim() ?? "";
  return /\d{11,14}$/.test(name) ? "" : name;
}

/**
 * Dados do contrato de cobrança (o gerente informa agência, conta de cobrança e carteira), o beneficiário que sai no
 * boleto (razão social e endereço) e as regras do boleto. Só com o Bradesco em produção: em homologação o sandbox usa
 * os dados de teste do banco.
 */
export function BradescoCollectionForm({ current, certificateSubject }: { current?: BankCollectionSettings; certificateSubject?: string }) {
  const router = useRouter();
  const [form, setForm] = React.useState({
    beneficiaryDocument: current?.beneficiaryDocument ?? "",
    beneficiaryName: current?.beneficiaryName ?? holderName(certificateSubject),
    beneficiaryAddress: current?.beneficiaryAddress ?? "",
    agency: current?.agency ?? "",
    account: current?.account ?? "",
    wallet: String(current?.wallet ?? 9),
    species: String(current?.species ?? 4),
    finePct: String(current?.finePct ?? 2),
    interestMonthPct: String(current?.interestMonthPct ?? 1),
    chargesFromDays: String(current?.chargesFromDays ?? 1),
    writeOffDays: String(current?.writeOffDays ?? 0),
    emissionLeadDays: String(current?.emissionLeadDays ?? DEFAULT_EMISSION_LEAD_DAYS),
  });
  const [pending, startTransition] = React.useTransition();
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const num = (v: string) => Number(v.replace(",", "."));
  const save = () =>
    startTransition(async () => {
      const r = await saveBradescoCollectionSettingsAction({
        beneficiaryDocument: form.beneficiaryDocument,
        beneficiaryName: form.beneficiaryName,
        beneficiaryAddress: form.beneficiaryAddress,
        agency: form.agency,
        account: form.account,
        wallet: num(form.wallet),
        species: num(form.species),
        finePct: num(form.finePct),
        interestMonthPct: num(form.interestMonthPct),
        chargesFromDays: num(form.chargesFromDays),
        writeOffDays: num(form.writeOffDays),
        emissionLeadDays: num(form.emissionLeadDays),
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Dados da cobrança salvos");
      router.refresh();
    });
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField label="CNPJ do beneficiário" htmlFor="bra-cnpj">
          <Input id="bra-cnpj" inputMode="numeric" value={form.beneficiaryDocument} onChange={set("beneficiaryDocument")} placeholder="00.000.000/0000-00" />
        </FormField>
        <FormField label="Razão social do beneficiário" htmlFor="bra-nome" hint="Sai no boleto, com o CNPJ e o endereço." className="sm:col-span-2">
          <Input id="bra-nome" value={form.beneficiaryName} onChange={set("beneficiaryName")} maxLength={BENEFICIARY_NAME_MAX} />
        </FormField>
        <FormField label="Endereço do beneficiário" htmlFor="bra-endereco" hint="Rua, número, bairro, cidade/UF e CEP, numa linha." className="sm:col-span-3">
          <Input id="bra-endereco" value={form.beneficiaryAddress} onChange={set("beneficiaryAddress")} maxLength={BENEFICIARY_ADDRESS_MAX} placeholder="Rua Exemplo, 100, Centro, Juazeiro do Norte/CE, CEP 63000-000" />
        </FormField>
        <FormField label="Agência (sem dígito)" htmlFor="bra-ag">
          <Input id="bra-ag" inputMode="numeric" value={form.agency} onChange={set("agency")} placeholder="1234" />
        </FormField>
        <FormField label="Conta de cobrança (sem dígito)" htmlFor="bra-conta">
          <Input id="bra-conta" inputMode="numeric" value={form.account} onChange={set("account")} placeholder="0012345" />
        </FormField>
        <FormField label="Carteira" htmlFor="bra-cart">
          <Input id="bra-cart" type="number" min={1} max={99} value={form.wallet} onChange={set("wallet")} />
        </FormField>
        <FormField label="Espécie do título" htmlFor="bra-esp">
          <Select id="bra-esp" value={form.species} onChange={set("species")} options={Object.entries(BOLETO_SPECIES).map(([value, label]) => ({ value, label }))} />
        </FormField>
        <FormField label="Multa após o vencimento (%)" htmlFor="bra-multa">
          <Input id="bra-multa" inputMode="decimal" value={form.finePct} onChange={set("finePct")} />
        </FormField>
        <FormField label="Juros (% ao mês)" htmlFor="bra-juros">
          <Input id="bra-juros" inputMode="decimal" value={form.interestMonthPct} onChange={set("interestMonthPct")} />
        </FormField>
        <FormField label="Multa e juros a partir de (dias após o vencimento)" htmlFor="bra-dias">
          <Input id="bra-dias" type="number" min={1} max={30} value={form.chargesFromDays} onChange={set("chargesFromDays")} />
        </FormField>
        <FormField label="Baixa automática após (dias; 0 = a do contrato)" htmlFor="bra-baixa" hint="Diferente de 0 só funciona se o gerente zerar o decurso de prazo no contrato.">
          <Input id="bra-baixa" type="number" min={0} max={365} value={form.writeOffDays} onChange={set("writeOffDays")} />
        </FormField>
        <FormField label="Registrar o boleto no banco (dias antes do vencimento)" htmlFor="bra-emissao" hint="Use mais dias que o 1º lembrete da régua de cobrança (padrão: 15 dias antes), para o lembrete já levar o boleto.">
          <Input id="bra-emissao" type="number" min={MIN_EMISSION_LEAD_DAYS} max={MAX_EMISSION_LEAD_DAYS} value={form.emissionLeadDays} onChange={set("emissionLeadDays")} />
        </FormField>
      </div>
      <div>
        <Button onClick={save} loading={pending}>
          Salvar dados da cobrança
        </Button>
      </div>
    </div>
  );
}

/** «Emitir boleto de teste» (homologação): manda ao sandbox o boleto com QR Code do exemplo da Collection. */
export function BradescoIssueTestButton() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const run = () =>
    startTransition(async () => {
      const r = await issueBradescoTestBoletoAction();
      if (!r.ok) return void toast.error(r.error);
      if (r.data.ok) toast.success(`Boleto de teste registrado${r.data.registration?.pixCopiaECola ? " com QR Code" : ""}: nosso número ${r.data.registration?.nossoNumero ?? "—"}`);
      else toast.error(r.data.message ?? "O Bradesco recusou o boleto de teste");
      router.refresh();
    });
  return (
    <Button variant="secondary" onClick={run} loading={pending}>
      <FileKey2 aria-hidden /> Emitir boleto de teste
    </Button>
  );
}

/** «Testar consulta, lista e baixa» (homologação): os exemplos do Bradesco no sandbox, para as operações depois do registro. */
export function BradescoTitlesTestButton() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const run = () =>
    startTransition(async () => {
      const r = await testBradescoTitleApisAction();
      if (!r.ok) return void toast.error(r.error);
      const failed = r.data.results.filter((x) => !x.ok);
      if (failed.length === 0) toast.success("Consultas (em aberto, pago e baixado), lista de pagos e baixa responderam no ambiente de testes do Bradesco");
      else toast.error(`Com problema: ${failed.map((x) => TITLE_TEST_API_LABELS[x.api]).join(", ")}`);
      router.refresh();
    });
  return (
    <Button variant="secondary" onClick={run} loading={pending}>
      <ListChecks aria-hidden /> Testar consulta, lista e baixa
    </Button>
  );
}
