"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Label, NativeSelect } from "@/components/ui/input";
import { ServerError } from "@/components/shared/action-form";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { callAction } from "@/lib/call-action";
import { commitImport, previewImport, type ImportPreview } from "./actions";

export type KindInfo = {
  kind: string;
  label: string;
  description: string;
  columns: { label: string; required: boolean; hint?: string }[];
};

function downloadTemplate(info: KindInfo) {
  const csv = info.columns.map((c) => (/[",]/.test(c.label) ? `"${c.label.replace(/"/g, '""')}"` : c.label)).join(",") + "\r\n";
  const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `agencyos-${info.kind.replace(/_/g, "-")}-template.csv` });
  a.click();
  URL.revokeObjectURL(url);
}

export function ImportWizard({ kinds, initialKind, timezone, baseCurrency }: { kinds: KindInfo[]; initialKind?: string; timezone: string; baseCurrency: string }) {
  const router = useRouter();
  const [kind, setKind] = React.useState(kinds.find((k) => k.kind === initialKind)?.kind ?? kinds[0].kind);
  const [file, setFile] = React.useState<File | null>(null);
  const [preview, setPreview] = React.useState<ImportPreview | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"preview" | "commit" | null>(null);
  const [confirmRepeat, setConfirmRepeat] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const info = kinds.find((k) => k.kind === kind)!;

  const reset = () => { setPreview(null); setError(null); setConfirmRepeat(false); };
  const form = () => {
    const fd = new FormData();
    fd.set("kind", kind);
    fd.set("file", file!);
    if (confirmRepeat) fd.set("confirmRepeat", "yes");
    return fd;
  };

  async function runPreview() {
    if (!file) { setError("Choose a file to import."); return; }
    reset();
    setBusy("preview");
    try {
      const res = await callAction(() => previewImport(form()));
      if (res.ok) setPreview(res.data); else setError(res.error);
    } finally { setBusy(null); }
  }

  async function runCommit() {
    setBusy("commit");
    try {
      const res = await callAction(() => commitImport(form()));
      if (!res.ok) { setError(res.error); return; }
      toast.success(res.message ?? "Imported");
      setFile(null); setPreview(null); setConfirmRepeat(false);
      if (inputRef.current) inputRef.current.value = "";
      router.refresh();
    } finally { setBusy(null); }
  }

  const c = preview?.counts;
  const blocked = !preview || preview.missing.length > 0 || (c?.errors ?? 0) > 0 || (c?.ready ?? 0) === 0 || (!!preview.previous && !confirmRepeat);

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardContent className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-kind">What are you importing?</Label>
              <NativeSelect id="import-kind" value={kind} onChange={(e) => { setKind(e.target.value); reset(); }}>
                {kinds.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-file">File (.csv or .xlsx, up to 5 MB and 5,000 rows)</Label>
              <input ref={inputRef} id="import-file" type="file" accept=".csv,.xlsx,.tsv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="block w-full rounded-md border border-border bg-surface-2 text-[13px] text-muted file:mr-3 file:border-0 file:border-r file:border-border file:bg-surface-3 file:px-3 file:py-2 file:text-foreground"
                onChange={(e) => { setFile(e.target.files?.[0] ?? null); reset(); }} />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button onClick={runPreview} loading={busy === "preview"} disabled={!file || busy !== null}><Upload /> Check file</Button>
              <Button variant="ghost" onClick={() => downloadTemplate(info)}><Download /> Template</Button>
            </div>
            <ServerError message={error} />
          </div>
          <div className="text-[13px]">
            <p className="text-muted">{info.description}</p>
            <ul className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-2">
              {info.columns.map((col) => (
                <li key={col.label}>
                  <span className={col.required ? "font-medium text-foreground" : "text-muted"}>{col.label}</span>
                  {col.required && <span className="text-gold"> *</span>}
                  {col.hint && <span className="text-subtle"> · {col.hint}</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-subtle">
              Dates as YYYY-MM-DD; times are read in {timezone}. Amounts use a dot for decimals. Missing currencies default to {baseCurrency}.
            </p>
          </div>
        </CardContent>
      </Card>

      {preview && c && (
        <Card>
          <CardContent className="flex flex-col gap-4 p-4">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <FileSpreadsheet className="size-4 text-gold" aria-hidden />
              <span className="font-medium">{preview.fileName}</span>
              <Badge tone="neutral">{c.total} rows</Badge>
              <Badge tone={c.ready ? "success" : "neutral"} dot>{c.ready} ready</Badge>
              {c.errors > 0 && <Badge tone="danger" dot>{c.errors} with errors</Badge>}
              {c.existing > 0 && <Badge tone="warning" dot>{c.existing} already recorded</Badge>}
              {c.duplicates > 0 && <Badge tone="warning" dot>{c.duplicates} repeated in file</Badge>}
            </div>

            {preview.missing.length > 0 && (
              <p role="alert" className="flex items-center gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
                <XCircle className="size-4 shrink-0" aria-hidden /> Missing required columns: {preview.missing.join(", ")}. Download the template to see the expected headers.
              </p>
            )}
            <div className="grid gap-1 text-[12px] text-muted">
              <p>Columns used: {Object.entries(preview.matched).map(([k, h]) => `${h} → ${preview.columns.find((x) => x.key === k)?.label ?? k}`).join(" · ") || "none"}</p>
              {preview.ignored.length > 0 && <p className="text-subtle">Ignored columns: {preview.ignored.join(", ")}</p>}
              {preview.kind === "sales" && !preview.matched.order_reference && (
                <p className="text-warning">This file has no order reference column, so repeated sales cannot be detected. Import each file only once.</p>
              )}
              {preview.kind === "sales" && <p className="text-subtle">Imported sales are saved as unverified, client-reported figures until someone verifies them.</p>}
            </div>

            {preview.previous && (
              <div role="alert" className="flex flex-col gap-2 rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-[13px] text-warning">
                <span className="flex items-center gap-2"><AlertTriangle className="size-4 shrink-0" aria-hidden />
                  This exact file was imported before ({preview.previous.fileName}, {new Date(preview.previous.at).toLocaleString("en-GB", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" })}{preview.previous.by ? ` by ${preview.previous.by}` : ""}, {preview.previous.inserted} saved). Importing it again can count the same figures twice.
                </span>
                <label className="flex items-center gap-2 text-foreground">
                  <input type="checkbox" className="size-4 accent-[var(--color-gold)]" checked={confirmRepeat} onChange={(e) => setConfirmRepeat(e.target.checked)} />
                  I understand; import it again
                </label>
              </div>
            )}

            {preview.rows.length > 0 && (
              <div className="max-h-[480px] overflow-auto rounded-md border border-border">
                <Table>
                  <THead><TR><TH className="w-14">Line</TH><TH>Check</TH>{preview.columns.map((col) => <TH key={col.key}>{col.label}</TH>)}</TR></THead>
                  <TBody>
                    {preview.rows.map((r) => (
                      <TR key={r.line} className={r.errors.length ? "bg-danger-soft/40" : undefined}>
                        <TD className="tabular text-subtle">{r.line}</TD>
                        <TD className="min-w-56">
                          {r.errors.length ? (
                            <ul className="flex flex-col gap-0.5 text-[12px] text-danger">{r.errors.map((e) => <li key={e}>{e}</li>)}</ul>
                          ) : r.duplicate ? (
                            <span className="text-[12px] text-warning">{r.duplicate} · skipped</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[12px] text-success"><CheckCircle2 className="size-3.5" aria-hidden />Ready</span>
                          )}
                        </TD>
                        {preview.columns.map((col) => <TD key={col.key} className="whitespace-nowrap text-[13px]">{r.display[col.key] || <span className="text-subtle">—</span>}</TD>)}
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
            {preview.truncated && <p className="text-[12px] text-subtle">Showing the first {preview.rows.length} rows (rows with errors first).</p>}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
              <p className="text-[13px] text-muted">
                {c.errors > 0 ? "Fix the rows with errors in your file and check it again. Nothing is saved until every row is valid."
                  : c.ready === 0 ? "There is nothing new to import in this file."
                  : `${c.ready} ${c.ready === 1 ? "row" : "rows"} will be saved together; if anything fails, nothing is saved.`}
              </p>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={reset} disabled={busy !== null}>Cancel</Button>
                <Button onClick={runCommit} loading={busy === "commit"} disabled={blocked || busy !== null}>Import {c.ready} {c.ready === 1 ? "row" : "rows"}</Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
