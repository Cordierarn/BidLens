import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYSIS_MAX_ATTEMPTS } from "@/lib/analysis/status";
import {
  confirmUpload,
  createAnalysis,
  deleteAnalysis,
  getAnalysis,
  getQuota,
  retryAnalysis,
  type AnalysisDeps,
  type AnalysisLimits,
} from "@/lib/analyses/service";
import { canRelaunchAnalysis, isRetryable, quotaState } from "@/lib/analyses/types";
import { extractDocument } from "@/lib/documents/extract";
import { ExtractionTimeout } from "@/lib/documents/formats";
import { AppError } from "@/lib/errors/app-error";
import { fr } from "@/lib/i18n/fr";
import { fixture, FIXTURES } from "../support/fixtures";
import { MemoryStorage, MemoryStore } from "../support/memory-backends";

const LIMITS: AnalysisLimits = {
  maxUploadBytes: 20 * 1024 * 1024,
  freeAnalysesPerAccount: 3,
  maxInFlightAnalyses: 3,
  maxCreationsPerHour: 20,
  processingStallTimeoutMs: 15 * 60 * 1000,
  pendingUploadTimeoutMs: 2 * 60 * 60 * 1000,
};

let store: MemoryStore;
let storage: MemoryStorage;
let deps: AnalysisDeps;
let alice: string;
let bob: string;

beforeEach(() => {
  store = new MemoryStore();
  storage = new MemoryStorage();
  deps = { store, storage, limits: { ...LIMITS } };
  alice = randomUUID();
  bob = randomUUID();
  // Les journaux du service ne doivent pas polluer la sortie des tests.
  for (const method of ["info", "warn", "error"] as const)
    vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

async function errorCode(operation: Promise<unknown>): Promise<string> {
  try {
    await operation;
    return "aucune erreur";
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
}

/** Crée une analyse et dépose le fichier, comme le ferait le navigateur avec l'URL signée. */
async function createAndUpload(userId: string, filename: string, uploadAs = filename) {
  const bytes = fixture(filename).build();
  const created = await createAnalysis(deps, userId, {
    filename: uploadAs,
    sizeBytes: Math.max(1, bytes.length),
  });
  const path = store.rows.get(created.analysis.id)!.storage_path;
  storage.put(path, bytes);
  return { id: created.analysis.id, path, created };
}

async function extracted(userId: string, filename = "pdf-texte-valide.pdf", uploadAs = filename) {
  const { id, path } = await createAndUpload(userId, filename, uploadAs);
  const view = await confirmUpload(deps, userId, id);
  expect(view.status).toBe("extracted");
  return { id, path };
}

describe("création d'une analyse", () => {
  it("crée une analyse en attente, appartenant à l'utilisateur, avec un chemin imposé par le serveur", async () => {
    const { analysis, upload } = await createAnalysis(deps, alice, {
      filename: "../../Dossier Été (v2).PDF",
      sizeBytes: 1234,
    });
    const row = store.rows.get(analysis.id)!;

    expect(row).toMatchObject({
      user_id: alice,
      status: "pending_upload",
      original_filename: "Dossier Été (v2).PDF",
    });
    expect(row.storage_path).toBe(`${alice}/${analysis.id}/dossier-ete-v2.pdf`);
    expect(analysis).toMatchObject({
      status: "pending_upload",
      title: "Dossier Été (v2)",
      format: "pdf",
    });
    // L'autorisation d'envoi ne vaut que pour ce chemin, et le type est fixé par le serveur.
    expect(storage.signedPaths).toEqual([row.storage_path]);
    expect(upload).toEqual({
      url: expect.stringContaining(row.storage_path),
      contentType: "application/pdf",
    });
  });

  it("ne renvoie au navigateur ni chemin de stockage ni identifiant de propriétaire", async () => {
    const { analysis } = await createAnalysis(deps, alice, { filename: "a.docx", sizeBytes: 10 });
    expect(Object.keys(analysis).sort()).toEqual(
      [
        "canAnalyze",
        "confidence",
        "createdAt",
        "error",
        "extractionVersion",
        "format",
        "id",
        "locatorType",
        "originalFilename",
        "retryable",
        "score",
        "segmentCount",
        "sizeBytes",
        "status",
        "title",
        "updatedAt",
        "verdict",
      ].sort(),
    );
    expect(JSON.stringify(analysis)).not.toContain(alice);
  });

  it("refuse tôt une extension, une taille nulle ou excessive, sans créer de ligne", async () => {
    expect(
      await errorCode(createAnalysis(deps, alice, { filename: "macro.docm", sizeBytes: 10 })),
    ).toBe("file_type_invalid");
    expect(await errorCode(createAnalysis(deps, alice, { filename: "a.pdf", sizeBytes: 0 }))).toBe(
      "file_empty",
    );
    expect(
      await errorCode(createAnalysis(deps, alice, { filename: "a.pdf", sizeBytes: 1.5 })),
    ).toBe("file_empty");
    expect(
      await errorCode(
        createAnalysis(deps, alice, { filename: "a.pdf", sizeBytes: LIMITS.maxUploadBytes + 1 }),
      ),
    ).toBe("file_too_large");
    expect(store.rows.size).toBe(0);
    expect(storage.calls.sign).toBe(0);
  });

  it("appel répété pour le même fichier : même analyse, aucun doublon", async () => {
    const first = await createAnalysis(deps, alice, { filename: "dossier.pdf", sizeBytes: 100 });
    const second = await createAnalysis(deps, alice, { filename: "dossier.pdf", sizeBytes: 100 });
    expect(second.analysis.id).toBe(first.analysis.id);
    expect(store.rows.size).toBe(1);
  });

  it("créations simultanées (double clic) : une seule analyse", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        createAnalysis(deps, alice, { filename: "dossier.pdf", sizeBytes: 100 }),
      ),
    );
    expect(new Set(results.map((r) => r.analysis.id)).size).toBe(1);
    expect(store.rows.size).toBe(1);
  });

  it("si le fichier a déjà été reçu, aucune nouvelle autorisation d'envoi n'est émise", async () => {
    const { id } = await createAndUpload(alice, "pdf-texte-valide.pdf");
    const again = await createAnalysis(deps, alice, {
      filename: "pdf-texte-valide.pdf",
      sizeBytes: 100,
    });
    expect(again.analysis.id).toBe(id);
    expect(again.upload).toBeNull();
    expect(storage.calls.sign).toBe(1);
  });

  it("deux comptes peuvent envoyer un fichier de même nom sans se croiser", async () => {
    const a = await createAnalysis(deps, alice, { filename: "dossier.pdf", sizeBytes: 100 });
    const b = await createAnalysis(deps, bob, { filename: "dossier.pdf", sizeBytes: 100 });
    expect(a.analysis.id).not.toBe(b.analysis.id);
    expect(store.rows.get(b.analysis.id)!.storage_path.startsWith(`${bob}/`)).toBe(true);
  });

  it("limite les envois simultanés et le nombre de créations par heure", async () => {
    for (let i = 0; i < LIMITS.maxInFlightAnalyses; i++) {
      await createAnalysis(deps, alice, { filename: `dossier-${i}.pdf`, sizeBytes: 100 });
    }
    expect(
      await errorCode(createAnalysis(deps, alice, { filename: "de-trop.pdf", sizeBytes: 100 })),
    ).toBe("too_many_pending");
    // Un autre compte n'est pas affecté.
    await expect(
      createAnalysis(deps, bob, { filename: "dossier.pdf", sizeBytes: 100 }),
    ).resolves.toBeDefined();

    deps.limits.maxInFlightAnalyses = 100;
    deps.limits.maxCreationsPerHour = 4;
    await createAnalysis(deps, alice, { filename: "quatrieme.pdf", sizeBytes: 100 });
    expect(
      await errorCode(createAnalysis(deps, alice, { filename: "cinquieme.pdf", sizeBytes: 100 })),
    ).toBe("rate_limited");
  });

  it("une panne du stockage à la signature renvoie une erreur explicite", async () => {
    storage.failNext("stat");
    expect(await errorCode(createAnalysis(deps, alice, { filename: "a.pdf", sizeBytes: 10 }))).toBe(
      "storage_unavailable",
    );
  });
});

describe("confirmation : validation puis extraction", () => {
  it("PDF valide : extrait par page, quota consommé une fois", async () => {
    const { id } = await createAndUpload(alice, "pdf-multipage.pdf");
    const view = await confirmUpload(deps, alice, id);

    expect(view).toMatchObject({
      status: "extracted",
      format: "pdf",
      locatorType: "page",
      segmentCount: 12,
      error: null,
      retryable: false,
    });
    expect(view.sizeBytes).toBe(fixture("pdf-multipage.pdf").build().length);
    expect(store.pages.get(id)?.map((p) => p.number)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
    expect(await getQuota(deps, alice)).toEqual({
      used: 1,
      limit: 3,
      remaining: 2,
      exhausted: false,
    });
    expect(store.rows.get(id)!.attempt_count).toBe(1);
  });

  it("DOCX valide : extrait en sections", async () => {
    const { id } = await createAndUpload(alice, "docx-titres-listes.docx");
    const view = await confirmUpload(deps, alice, id);
    expect(view).toMatchObject({
      status: "extracted",
      format: "docx",
      locatorType: "section",
      segmentCount: 4,
    });
    expect(store.rows.get(id)!.mime_type).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
  });

  it.each(
    FIXTURES.filter((item) => item.expected !== "ok").map(
      (item) => [item.filename, item.expected] as const,
    ),
  )(
    "%s : rejeté (%s), fichier supprimé, quota intact, non relançable",
    async (filename, expected) => {
      const { id, path } = await createAndUpload(alice, filename);
      const view = await confirmUpload(deps, alice, id);

      expect(view.status).toBe("failed");
      expect(view.error).toEqual({
        code: expected,
        message: fr.errors[expected as keyof typeof fr.errors],
      });
      expect(view.retryable).toBe(false);
      expect(view.segmentCount).toBeNull();
      expect(storage.objects.has(path)).toBe(false);
      expect(store.pages.has(id)).toBe(false);
      expect((await getQuota(deps, alice)).used).toBe(0);
      expect(await errorCode(retryAnalysis(deps, alice, id))).toBe("retry_not_allowed");
    },
  );

  it("un PDF scanné reçoit le message prévu et ne laisse croire à aucune analyse", async () => {
    const { id } = await createAndUpload(alice, "pdf-scan-simule.pdf");
    const view = await confirmUpload(deps, alice, id);
    expect(view.error?.message).toBe(
      "Ce PDF semble être constitué principalement d'images ou ne contient pas suffisamment de texte exploitable. L'OCR n'est pas encore disponible.",
    );
    expect(view.status).toBe("failed");
  });

  it("un contenu différent de l'extension annoncée est rejeté (PDF renommé en .docx)", async () => {
    const { id, path } = await createAndUpload(alice, "pdf-texte-valide.pdf", "contrat.docx");
    const view = await confirmUpload(deps, alice, id);
    expect(view.error?.code).toBe("file_type_invalid");
    expect(storage.objects.has(path)).toBe(false);
  });

  it("la taille réelle fait foi, pas la taille annoncée", async () => {
    const bytes = fixture("pdf-multipage.pdf").build();
    deps.limits.maxUploadBytes = bytes.length - 1;
    const created = await createAnalysis(deps, alice, { filename: "petit.pdf", sizeBytes: 10 });
    const path = store.rows.get(created.analysis.id)!.storage_path;
    storage.put(path, bytes);

    const view = await confirmUpload(deps, alice, created.analysis.id);
    expect(view.error?.code).toBe("file_too_large");
    expect(storage.objects.has(path)).toBe(false);
    expect(storage.calls.download).toBe(0);
  });

  it("confirmation avant réception du fichier : erreur explicite, état inchangé", async () => {
    const { analysis } = await createAnalysis(deps, alice, { filename: "a.pdf", sizeBytes: 10 });
    expect(await errorCode(confirmUpload(deps, alice, analysis.id))).toBe("file_missing");
    expect(store.rows.get(analysis.id)!.status).toBe("pending_upload");
  });

  it("panne du stockage pendant la validation : erreur passagère, état inchangé, reprise possible", async () => {
    const { id } = await createAndUpload(alice, "pdf-texte-valide.pdf");
    storage.failNext("download");
    expect(await errorCode(confirmUpload(deps, alice, id))).toBe("storage_unavailable");
    expect(store.rows.get(id)!.status).toBe("pending_upload");
    expect((await confirmUpload(deps, alice, id)).status).toBe("extracted");
  });

  it("si le nettoyage du stockage échoue, l'analyse est tout de même marquée en échec", async () => {
    const { id, path } = await createAndUpload(alice, "pdf-faux.pdf");
    storage.failNext("remove");
    const view = await confirmUpload(deps, alice, id);
    expect(view.error?.code).toBe("file_type_invalid");
    // Le fichier subsiste, rattaché à l'analyse : la suppression de l'analyse le retirera.
    expect(storage.objects.has(path)).toBe(true);
    await deleteAnalysis(deps, alice, id);
    expect(storage.objects.has(path)).toBe(false);
  });
});

describe("idempotence", () => {
  it("confirmation répétée après extraction : même résultat, rien n'est refait", async () => {
    const { id } = await extracted(alice);
    const downloads = storage.calls.download;
    const pagesBefore = store.pages.get(id);

    for (let i = 0; i < 3; i++) {
      expect((await confirmUpload(deps, alice, id)).status).toBe("extracted");
    }
    expect(storage.calls.download).toBe(downloads);
    expect(store.pages.get(id)).toBe(pagesBefore);
    expect(store.rows.get(id)!.attempt_count).toBe(1);
    expect((await getQuota(deps, alice)).used).toBe(1);
  });

  it("confirmations simultanées : une seule extraction, pages enregistrées une fois", async () => {
    const { id } = await createAndUpload(alice, "pdf-multipage.pdf");
    let extractions = 0;
    deps.extract = async (...args) => {
      extractions++;
      return extractDocument(...args);
    };

    const views = await Promise.all(
      Array.from({ length: 4 }, () => confirmUpload(deps, alice, id)),
    );

    expect(extractions).toBe(1);
    expect(store.rows.get(id)).toMatchObject({ status: "extracted", attempt_count: 1 });
    expect(store.pages.get(id)).toHaveLength(12);
    expect((await getQuota(deps, alice)).used).toBe(1);
    // Chaque appel renvoie un état réel de l'analyse, jamais une erreur ni un doublon.
    expect(views.every((v) => ["extracting", "extracted"].includes(v.status))).toBe(true);
    expect((await confirmUpload(deps, alice, id)).status).toBe("extracted");
  });

  it("confirmation répétée d'un document rejeté : l'échec reste l'échec", async () => {
    const { id } = await createAndUpload(alice, "pdf-faux.pdf");
    const first = await confirmUpload(deps, alice, id);
    const second = await confirmUpload(deps, alice, id);
    expect(second).toEqual(first);
    expect(storage.calls.remove).toBe(1);
  });

  it("un traitement resté sans activité est déclaré interrompu, puis relançable", async () => {
    const { id } = await createAndUpload(alice, "pdf-texte-valide.pdf");
    const row = store.rows.get(id)!;
    await store.transition(alice, id, ["pending_upload"], {
      status: "uploaded",
      mime_type: "application/pdf",
      file_size_bytes: 10,
    });
    await store.transition(alice, id, ["uploaded"], { status: "extracting" });

    // Traitement en cours et récent : l'état est renvoyé tel quel.
    expect((await confirmUpload(deps, alice, id)).status).toBe("extracting");

    store.backdateActivity(id, new Date(Date.now() - LIMITS.processingStallTimeoutMs - 60_000));
    const view = await confirmUpload(deps, alice, id);
    expect(view).toMatchObject({ status: "failed", retryable: true });
    expect(view.error?.code).toBe("processing_timeout");
    expect(storage.objects.has(row.storage_path)).toBe(true);

    expect((await retryAnalysis(deps, alice, id)).status).toBe("extracted");
  });
});

describe("quota", () => {
  it("définit l'état du quota", () => {
    expect(quotaState(0, 3)).toEqual({ used: 0, limit: 3, remaining: 3, exhausted: false });
    expect(quotaState(3, 3)).toEqual({ used: 3, limit: 3, remaining: 0, exhausted: true });
    expect(quotaState(5, 3).remaining).toBe(0);
  });

  it("n'est consommé que par un document valide et exploitable", async () => {
    await createAnalysis(deps, alice, { filename: "jamais-envoye.pdf", sizeBytes: 10 });
    expect((await getQuota(deps, alice)).used).toBe(0);

    for (const rejected of ["pdf-faux.pdf", "pdf-scan-simule.pdf", "docx-archive-non-docx.docx"]) {
      const { id } = await createAndUpload(alice, rejected);
      await confirmUpload(deps, alice, id);
    }
    expect((await getQuota(deps, alice)).used).toBe(0);

    await extracted(alice);
    expect((await getQuota(deps, alice)).used).toBe(1);
  });

  it("refuse la création une fois les trois analyses gratuites utilisées", async () => {
    for (let i = 0; i < 3; i++) await extracted(alice, "pdf-texte-valide.pdf", `dossier-${i}.pdf`);
    expect(await getQuota(deps, alice)).toMatchObject({ used: 3, exhausted: true });
    expect(
      await errorCode(createAnalysis(deps, alice, { filename: "quatrieme.pdf", sizeBytes: 10 })),
    ).toBe("quota_exceeded");
    // Le quota est par compte.
    await expect(
      createAnalysis(deps, bob, { filename: "dossier.pdf", sizeBytes: 10 }),
    ).resolves.toBeDefined();
  });

  it("supprimer une analyse ne rend pas de quota", async () => {
    const ids = [];
    for (let i = 0; i < 3; i++)
      ids.push((await extracted(alice, "pdf-texte-valide.pdf", `dossier-${i}.pdf`)).id);
    for (const id of ids) await deleteAnalysis(deps, alice, id);
    expect(store.rows.size).toBe(0);
    expect((await getQuota(deps, alice)).used).toBe(3);
    expect(
      await errorCode(createAnalysis(deps, alice, { filename: "nouveau.pdf", sizeBytes: 10 })),
    ).toBe("quota_exceeded");
  });

  it("des envois simultanés ne permettent pas de dépasser le quota", async () => {
    deps.limits.maxInFlightAnalyses = 10;
    const uploads = [];
    for (let i = 0; i < 5; i++)
      uploads.push(await createAndUpload(alice, "pdf-texte-valide.pdf", `dossier-${i}.pdf`));

    const views = await Promise.all(uploads.map(({ id }) => confirmUpload(deps, alice, id)));

    expect(views.filter((v) => v.status === "extracted")).toHaveLength(3);
    const refused = views.filter((v) => v.status === "failed");
    expect(refused).toHaveLength(2);
    expect(refused.every((v) => v.error?.code === "quota_exceeded" && !v.retryable)).toBe(true);
    expect((await getQuota(deps, alice)).used).toBe(3);
    // Les fichiers des analyses refusées ne restent pas dans le stockage.
    expect(storage.objects.size).toBe(3);
  });
});

describe("incidents de traitement et relance", () => {
  it("un incident d'extraction conserve le fichier et autorise la relance", async () => {
    const { id, path } = await createAndUpload(alice, "pdf-texte-valide.pdf");
    deps.extract = async () => {
      throw new Error("incident simulé");
    };
    const failed = await confirmUpload(deps, alice, id);
    expect(failed).toMatchObject({ status: "failed", retryable: true });
    expect(failed.error?.code).toBe("extraction_failed");
    expect(storage.objects.has(path)).toBe(true);
    expect((await getQuota(deps, alice)).used).toBe(0);

    deps.extract = undefined;
    const retried = await retryAnalysis(deps, alice, id);
    expect(retried).toMatchObject({ status: "extracted", segmentCount: 2, error: null });
    expect(store.rows.get(id)!.attempt_count).toBe(2);
    expect((await getQuota(deps, alice)).used).toBe(1);
  });

  it("un dépassement de durée est relançable", async () => {
    const { id } = await createAndUpload(alice, "pdf-texte-valide.pdf");
    deps.extract = async () => {
      throw new ExtractionTimeout();
    };
    const view = await confirmUpload(deps, alice, id);
    expect(view.error?.code).toBe("extraction_timeout");
    expect(view.retryable).toBe(true);
  });

  it("la relance est refusée après le nombre maximal de tentatives", async () => {
    const { id } = await createAndUpload(alice, "pdf-texte-valide.pdf");
    deps.extract = async () => {
      throw new Error("incident simulé");
    };
    await confirmUpload(deps, alice, id);
    for (let attempt = 2; attempt <= ANALYSIS_MAX_ATTEMPTS; attempt++) {
      expect((await retryAnalysis(deps, alice, id)).status).toBe("failed");
    }
    expect(store.rows.get(id)!.attempt_count).toBe(ANALYSIS_MAX_ATTEMPTS);
    expect((await getAnalysis(deps, alice, id)).retryable).toBe(false);
    expect(await errorCode(retryAnalysis(deps, alice, id))).toBe("retry_not_allowed");
  });

  it("relancer une analyse qui n'est pas en échec renvoie simplement son état", async () => {
    const { id } = await extracted(alice);
    expect((await retryAnalysis(deps, alice, id)).status).toBe("extracted");
    expect(store.rows.get(id)!.attempt_count).toBe(1);
  });

  it("si le fichier a disparu avant la relance, l'analyse échoue définitivement", async () => {
    const { id, path } = await createAndUpload(alice, "pdf-texte-valide.pdf");
    deps.extract = async () => {
      throw new Error("incident simulé");
    };
    await confirmUpload(deps, alice, id);
    deps.extract = undefined;
    storage.objects.delete(path);

    const view = await retryAnalysis(deps, alice, id);
    expect(view.error?.code).toBe("file_missing");
    expect(view.retryable).toBe(false);
  });

  it("isRetryable exige un échec passager du traitement documentaire, un fichier validé et des tentatives restantes", () => {
    const base = {
      status: "failed" as const,
      error_code: "extraction_failed",
      attempt_count: 1,
      mime_type: "application/pdf",
      page_count: null,
    };
    expect(isRetryable(base)).toBe(true);
    expect(isRetryable({ ...base, error_code: "pdf_no_text" })).toBe(false);
    expect(isRetryable({ ...base, mime_type: null })).toBe(false);
    expect(isRetryable({ ...base, attempt_count: ANALYSIS_MAX_ATTEMPTS })).toBe(false);
    expect(isRetryable({ ...base, status: "extracted" })).toBe(false);
    // Texte déjà extrait : c'est l'analyse IA qui se relance, pas l'extraction.
    expect(isRetryable({ ...base, error_code: "processing_timeout", page_count: 12 })).toBe(false);
  });

  it("canRelaunchAnalysis : analyse IA échouée, texte conservé, cause non définitive", () => {
    const base = { status: "failed" as const, error_code: "ai_unavailable", page_count: 12 };
    expect(canRelaunchAnalysis(base)).toBe(true);
    expect(canRelaunchAnalysis({ ...base, error_code: "processing_timeout" })).toBe(true);
    expect(canRelaunchAnalysis({ ...base, error_code: "model_not_found" })).toBe(true);
    expect(canRelaunchAnalysis({ ...base, error_code: "analysis_too_large" })).toBe(false);
    expect(canRelaunchAnalysis({ ...base, error_code: "model_refused" })).toBe(false);
    expect(canRelaunchAnalysis({ ...base, page_count: null })).toBe(false);
    expect(canRelaunchAnalysis({ ...base, status: "extracted" })).toBe(false);
  });
});

describe("isolation entre utilisateurs", () => {
  it("l'analyse d'un autre compte est indiscernable d'une analyse inexistante", async () => {
    const { id, path } = await extracted(alice);
    const before = structuredClone(store.rows.get(id));

    for (const attempt of [
      getAnalysis(deps, bob, id),
      confirmUpload(deps, bob, id),
      retryAnalysis(deps, bob, id),
      deleteAnalysis(deps, bob, id),
    ]) {
      expect(await errorCode(attempt)).toBe("analysis_not_found");
    }
    expect(await errorCode(getAnalysis(deps, bob, randomUUID()))).toBe("analysis_not_found");

    expect(store.rows.get(id)).toEqual(before);
    expect(storage.objects.has(path)).toBe(true);
    expect(store.pages.get(id)).toHaveLength(2);
  });

  it("un autre compte ne peut pas confirmer une analyse en attente pour la faire avancer", async () => {
    const { id } = await createAndUpload(alice, "pdf-texte-valide.pdf");
    expect(await errorCode(confirmUpload(deps, bob, id))).toBe("analysis_not_found");
    expect(store.rows.get(id)!.status).toBe("pending_upload");
    expect((await getQuota(deps, bob)).used).toBe(0);
  });
});

describe("suppression", () => {
  it("supprime le fichier, puis l'analyse et ses pages ; conserve l'événement de quota", async () => {
    const { id, path } = await extracted(alice);
    await deleteAnalysis(deps, alice, id);

    expect(storage.objects.has(path)).toBe(false);
    expect(store.rows.has(id)).toBe(false);
    expect(store.pages.has(id)).toBe(false);
    expect(store.quotaEvents).toEqual([{ userId: alice, analysisId: id }]);
  });

  it("analyse inexistante ou suppression répétée : introuvable, sans autre effet", async () => {
    expect(await errorCode(deleteAnalysis(deps, alice, randomUUID()))).toBe("analysis_not_found");
    const { id } = await extracted(alice);
    await deleteAnalysis(deps, alice, id);
    expect(await errorCode(deleteAnalysis(deps, alice, id))).toBe("analysis_not_found");
  });

  it("fichier déjà absent du stockage : l'analyse est supprimée quand même", async () => {
    const { id, path } = await extracted(alice);
    storage.objects.delete(path);
    await expect(deleteAnalysis(deps, alice, id)).resolves.toBeUndefined();
    expect(store.rows.has(id)).toBe(false);
  });

  it("panne du stockage : la ligne est conservée, la suppression peut être retentée", async () => {
    const { id, path } = await extracted(alice);
    storage.failNext("remove");

    expect(await errorCode(deleteAnalysis(deps, alice, id))).toBe("storage_unavailable");
    // Rien n'a été supprimé : ni la ligne, ni les pages, ni le fichier. Pas d'objet orphelin.
    expect(store.rows.get(id)?.status).toBe("extracted");
    expect(store.pages.get(id)).toHaveLength(2);
    expect(storage.objects.has(path)).toBe(true);

    await deleteAnalysis(deps, alice, id);
    expect(store.rows.has(id)).toBe(false);
    expect(storage.objects.has(path)).toBe(false);
  });

  it("supprime une analyse dans n'importe quel état (en attente, échouée)", async () => {
    const pending = await createAnalysis(deps, alice, { filename: "attente.pdf", sizeBytes: 10 });
    await deleteAnalysis(deps, alice, pending.analysis.id);

    const { id } = await createAndUpload(alice, "pdf-faux.pdf");
    await confirmUpload(deps, alice, id);
    await deleteAnalysis(deps, alice, id);
    expect(store.rows.size).toBe(0);
  });

  it("ne touche pas aux documents des autres analyses du même compte", async () => {
    const first = await extracted(alice, "pdf-texte-valide.pdf", "un.pdf");
    const second = await extracted(alice, "pdf-texte-valide.pdf", "deux.pdf");
    await deleteAnalysis(deps, alice, first.id);
    expect(storage.objects.has(second.path)).toBe(true);
    expect(store.rows.has(second.id)).toBe(true);
  });
});
