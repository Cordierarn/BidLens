"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, FileText, LoaderCircle, UploadCloud } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  ApiError,
  confirmAnalysisRequest,
  createAnalysisRequest,
  getAnalysisRequest,
  uploadToSignedUrl,
} from "@/lib/analyses/client";
import { checkFileBeforeUpload } from "@/lib/documents/client-validation";
import { formatFileSize } from "@/lib/documents/filename";
import { requirePublicEnv } from "@/lib/env/public";
import { fr } from "@/lib/i18n/fr";
import { analysisPath } from "@/lib/routes";
import { cn } from "@/lib/utils";

const t = fr.analyses;

type Step = "preparing" | "uploading" | "validating" | "extracting";
type Phase =
  | { kind: "idle" }
  | { kind: "selected" }
  | { kind: "working"; step: Step; progress: number }
  | { kind: "error"; message: string };

const STEPS: Step[] = ["preparing", "uploading", "validating", "extracting"];

export function UploadFlow({ maxBytes }: { maxBytes: number }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [dragging, setDragging] = useState(false);

  useEffect(() => () => abortRef.current?.abort(), []);

  const select = useCallback(
    (files: FileList | null) => {
      if (!files || files.length === 0) return;
      if (files.length > 1) {
        setFile(null);
        setPhase({ kind: "error", message: t.clientErrors.multiple });
        return;
      }
      const candidate = files[0]!;
      const issue = checkFileBeforeUpload(candidate, maxBytes);
      if (issue) {
        setFile(null);
        setPhase({ kind: "error", message: t.clientErrors[issue] });
        return;
      }
      setFile(candidate);
      setPhase({ kind: "selected" });
    },
    [maxBytes],
  );

  const reset = () => {
    abortRef.current?.abort();
    setFile(null);
    setPhase({ kind: "idle" });
    if (inputRef.current) inputRef.current.value = "";
  };

  const start = async () => {
    if (!file) return;
    const controller = new AbortController();
    abortRef.current = controller;
    let poll: ReturnType<typeof setInterval> | undefined;

    try {
      setPhase({ kind: "working", step: "preparing", progress: 0 });
      const { analysis, upload } = await createAnalysisRequest(file, fr.errors.unexpected);

      if (upload) {
        setPhase({ kind: "working", step: "uploading", progress: 0 });
        await uploadToSignedUrl({
          url: upload.url,
          contentType: upload.contentType,
          file,
          publishableKey: requirePublicEnv().supabasePublishableKey,
          signal: controller.signal,
          onProgress: (fraction) =>
            setPhase({ kind: "working", step: "uploading", progress: fraction }),
        });
      }

      // Le serveur valide puis extrait dans une seule requête ; l'étape affichée suit l'état réel.
      setPhase({ kind: "working", step: "validating", progress: 1 });
      poll = setInterval(async () => {
        try {
          const { analysis: current } = await getAnalysisRequest(analysis.id, fr.errors.unexpected);
          if (current.status === "uploaded" || current.status === "extracting") {
            setPhase((previous) =>
              previous.kind === "working"
                ? { kind: "working", step: "extracting", progress: 1 }
                : previous,
            );
          }
        } catch {
          // Le résultat de la confirmation fait foi.
        }
      }, 1500);

      const { analysis: confirmed } = await confirmAnalysisRequest(
        analysis.id,
        fr.errors.unexpected,
      );
      clearInterval(poll);

      if (confirmed.status === "failed" && confirmed.error) {
        setPhase({ kind: "error", message: confirmed.error.message });
        return;
      }
      router.push(analysisPath(confirmed.id));
    } catch (error) {
      clearInterval(poll);
      const code = error instanceof ApiError ? error.code : "unexpected";
      const message =
        code === "upload_cancelled"
          ? t.uploadCancelled
          : code === "upload_failed" || code === "network"
            ? t.uploadFailed
            : error instanceof ApiError
              ? error.message
              : fr.errors.unexpected;
      setPhase({ kind: "error", message });
    }
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    if (phase.kind !== "working") select(event.dataTransfer.files);
  };

  const working = phase.kind === "working";
  const maxLabel = formatFileSize(maxBytes);

  return (
    <Card className="flex flex-col gap-5">
      {phase.kind === "error" ? <Alert tone="danger">{phase.message}</Alert> : null}

      {!working ? (
        <label
          htmlFor="document"
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "flex cursor-pointer flex-col items-center gap-2 rounded-card border-2 border-dashed border-border-strong px-6 py-10 text-center transition-colors",
            "focus-within:border-primary hover:border-primary",
            dragging && "border-primary bg-info-soft",
          )}
        >
          <UploadCloud aria-hidden="true" className="size-8 text-primary" />
          <span className="text-base font-medium">{t.dropHint}</span>
          <span className="text-sm text-primary underline-offset-2 hover:underline">
            {t.browse}
          </span>
          <span className="text-sm text-muted-foreground">
            {t.formats} · {maxLabel} maximum · un seul document
          </span>
          <input
            ref={inputRef}
            id="document"
            name="document"
            type="file"
            accept=".pdf,.docx"
            className="sr-only"
            onChange={(event) => select(event.target.files)}
          />
        </label>
      ) : null}

      {file ? (
        <div className="flex items-center gap-3 rounded-control border border-border bg-surface-muted p-3">
          <FileText aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium" title={file.name}>
              {file.name}
            </p>
            <p className="text-sm text-muted-foreground">{formatFileSize(file.size)}</p>
          </div>
        </div>
      ) : null}

      {working ? (
        <div aria-live="polite" className="flex flex-col gap-3">
          <ol className="flex flex-col gap-2">
            {STEPS.map((step) => {
              const index = STEPS.indexOf(step);
              const current = STEPS.indexOf(phase.step);
              const done = index < current;
              const active = index === current;
              return (
                <li
                  key={step}
                  data-step={step}
                  data-state={done ? "done" : active ? "active" : "pending"}
                  className={cn(
                    "flex items-center gap-2 text-sm",
                    done || active ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {done ? (
                    <Check aria-hidden="true" className="size-4 text-success" />
                  ) : active ? (
                    <LoaderCircle aria-hidden="true" className="size-4 animate-spin text-primary" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="size-4 rounded-full border border-border-strong"
                    />
                  )}
                  <span className={active ? "font-medium" : undefined}>{t.steps[step]}</span>
                  {step === "uploading" && active ? (
                    <span className="tabular-nums text-muted-foreground">
                      {Math.round(phase.progress * 100)} %
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {phase.step === "uploading" ? (
            <progress
              className="h-2 w-full overflow-hidden rounded-full accent-primary"
              max={100}
              value={Math.round(phase.progress * 100)}
              aria-label={t.steps.uploading}
            />
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-3">
        {phase.kind === "selected" ? (
          <>
            <Button onClick={start}>{t.start}</Button>
            <Button variant="secondary" onClick={reset}>
              {t.change}
            </Button>
          </>
        ) : null}
        {working && phase.step === "uploading" ? (
          <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
            {t.cancelUpload}
          </Button>
        ) : null}
        {phase.kind === "error" ? (
          <Button variant="secondary" onClick={reset}>
            {t.restart}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}
