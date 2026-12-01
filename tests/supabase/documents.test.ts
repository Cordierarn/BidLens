import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  confirmUpload,
  createAnalysis,
  deleteAnalysis,
  getAnalysis,
  getQuota,
  retryAnalysis,
} from "@/lib/analyses/service";
import { StorageUnavailableError, type DocumentStorage } from "@/lib/documents/storage";
import { AppError } from "@/lib/errors/app-error";
import { fixture } from "../support/fixtures";
import {
  admin,
  browserUpload,
  BUCKET,
  cleanupTestUsers,
  countRows,
  createTestUser,
  objectExists,
  PUBLISHABLE_KEY,
  readRow,
  realDeps,
  SUPABASE_URL,
  type TestUser,
} from "./support";

/**
 * Pipeline documentaire contre le VRAI projet Supabase : vraie base (triggers, RLS, fonction
 * complete_extraction) et vrai stockage privé (URL d'envoi signée, lecture, suppression).
 * Seule la panne de stockage du dernier bloc est simulée, et signalée comme telle.
 */

let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  [alice, bob] = await Promise.all([createTestUser("alice"), createTestUser("bob")]);
});

afterAll(cleanupTestUsers);

beforeEach(() => {
  for (const method of ["info", "warn", "error"] as const)
    vi.spyOn(console, method).mockImplementation(() => {});
});

async function errorCode(operation: Promise<unknown>): Promise<string> {
  try {
    await operation;
    return "aucune erreur";
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
}

/** Création, puis envoi par le chemin réel du navigateur. */
async function createAndUpload(
  user: TestUser,
  fixtureName: string,
  uploadAs = fixtureName,
  deps = realDeps(),
) {
  const bytes = fixture(fixtureName).build();
  const created = await createAnalysis(deps, user.id, {
    filename: uploadAs,
    sizeBytes: Math.max(1, bytes.length),
  });
  const row = await readRow(created.analysis.id);
  if (created.upload) {
    const response = await browserUpload(created.upload, bytes);
    if (!response.ok) throw new Error(`envoi refusé : ${response.status} ${await response.text()}`);
  }
  return { id: created.analysis.id, path: row.storage_path as string, bytes, created };
}

describe("création et envoi direct", () => {
  it("crée une analyse appartenant à l'utilisateur, au chemin imposé, puis accepte l'envoi du navigateur", async () => {
    const { id, path, bytes, created } = await createAndUpload(
      alice,
      "pdf-texte-valide.pdf",
      "Dossier Été (v2).PDF",
    );
    const row = await readRow(id);

    expect(row).toMatchObject({
      user_id: alice.id,
      status: "pending_upload",
      original_filename: "Dossier Été (v2).PDF",
    });
    expect(path).toBe(`${alice.id}/${id}/dossier-ete-v2.pdf`);
    expect(
      created.upload?.url.startsWith(
        `${SUPABASE_URL}/storage/v1/object/upload/sign/${BUCKET}/${path}?token=`,
      ),
    ).toBe(true);
    expect(JSON.stringify(created)).not.toMatch(/sb_secret_|service_role/);

    expect(await objectExists(path)).toBe(true);
    const stored = await admin.storage.from(BUCKET).download(path);
    expect((await stored.data!.arrayBuffer()).byteLength).toBe(bytes.length);
  });

  it("l'URL signée ne permet ni un second envoi, ni un envoi vers un autre chemin", async () => {
    const { created, path } = await createAndUpload(alice, "pdf-texte-valide.pdf", "jeton.pdf");
    const other = fixture("pdf-multipage.pdf").build();

    const replay = await browserUpload(created.upload!, other);
    expect(replay.ok).toBe(false);

    const hijackedUrl = created.upload!.url.replace(`/${alice.id}/`, `/${bob.id}/`);
    const hijack = await browserUpload({ ...created.upload!, url: hijackedUrl }, other);
    expect(hijack.ok).toBe(false);

    // Le fichier d'origine n'a pas été remplacé.
    const stored = await admin.storage.from(BUCKET).download(path);
    expect((await stored.data!.arrayBuffer()).byteLength).toBe(
      fixture("pdf-texte-valide.pdf").build().length,
    );
  });

  it("le bucket refuse un type déclaré autre que PDF ou DOCX, même avec une URL signée valide", async () => {
    const created = await createAnalysis(realDeps(), alice.id, {
      filename: "type.pdf",
      sizeBytes: 10,
    });
    const response = await browserUpload(
      { ...created.upload!, contentType: "text/html" },
      fixture("pdf-texte-valide.pdf").build(),
    );
    expect(response.ok).toBe(false);
    await deleteAnalysis(realDeps(), alice.id, created.analysis.id);
  });

  it("un utilisateur connecté ne peut ni écrire, ni lire, ni lister directement dans le bucket", async () => {
    const { path } = await createAndUpload(alice, "pdf-texte-valide.pdf", "direct.pdf");
    const blob = new Blob([Buffer.from(fixture("pdf-texte-valide.pdf").build())], {
      type: "application/pdf",
    });

    expect(
      (await alice.client.storage.from(BUCKET).upload(`${alice.id}/libre.pdf`, blob)).error,
    ).not.toBeNull();
    expect(
      (await bob.client.storage.from(BUCKET).upload(`${alice.id}/intrus.pdf`, blob)).error,
    ).not.toBeNull();
    expect((await alice.client.storage.from(BUCKET).download(path)).error).not.toBeNull();
    expect((await bob.client.storage.from(BUCKET).download(path)).error).not.toBeNull();
    expect((await alice.client.storage.from(BUCKET).list(alice.id)).data ?? []).toEqual([]);

    const publicUrl = await fetch(`${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${path}`);
    expect(publicUrl.ok).toBe(false);
  });

  it("créations simultanées pour le même fichier : une seule analyse en base", async () => {
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        createAnalysis(realDeps(), alice.id, { filename: "double-clic.pdf", sizeBytes: 100 }),
      ),
    );
    expect(new Set(results.map((r) => r.analysis.id)).size).toBe(1);
    const { count } = await admin
      .from("analyses")
      .select("id", { count: "exact", head: true })
      .eq("user_id", alice.id)
      .eq("original_filename", "double-clic.pdf");
    expect(count).toBe(1);
    await deleteAnalysis(realDeps(), alice.id, results[0]!.analysis.id);
  });
});

describe("validation et extraction", () => {
  it("PDF valide : pages enregistrées, lisibles par leur propriétaire seulement", async () => {
    const { id, bytes } = await createAndUpload(bob, "pdf-multipage.pdf");
    const view = await confirmUpload(realDeps(), bob.id, id);

    expect(view).toMatchObject({
      status: "extracted",
      format: "pdf",
      locatorType: "page",
      segmentCount: 12,
      sizeBytes: bytes.length,
    });
    const row = await readRow(id);
    expect(row).toMatchObject({
      mime_type: "application/pdf",
      attempt_count: 1,
      extraction_version: "extract-1",
      error_code: null,
    });
    expect(row.processing_heartbeat_at).toBeNull();

    const own = await bob.client
      .from("document_pages")
      .select("page_number, extracted_text, extraction_quality")
      .eq("analysis_id", id)
      .order("page_number");
    expect(own.data?.map((p) => p.page_number)).toEqual(
      Array.from({ length: 12 }, (_, i) => i + 1),
    );
    expect(own.data?.[4]?.extracted_text).toContain("Dossier fictif — page 5");
    expect(own.data?.every((p) => p.extraction_quality === "good")).toBe(true);

    const foreign = await alice.client
      .from("document_pages")
      .select("page_number")
      .eq("analysis_id", id);
    expect(foreign.data).toEqual([]);
    expect((await alice.client.from("analyses").select("id").eq("id", id)).data).toEqual([]);
  });

  it("DOCX valide : sections enregistrées avec le repère `section`", async () => {
    const { id } = await createAndUpload(bob, "docx-titres-listes.docx");
    const view = await confirmUpload(realDeps(), bob.id, id);
    expect(view).toMatchObject({
      status: "extracted",
      format: "docx",
      locatorType: "section",
      segmentCount: 4,
    });

    const { data } = await bob.client
      .from("document_pages")
      .select("page_number, extracted_text")
      .eq("analysis_id", id)
      .order("page_number");
    expect(data?.[1]?.extracted_text).toContain("- Automates programmables\n- Supervision SCADA");
    expect(data?.[3]?.extracted_text).toContain("douze semaines");
  });

  it.each([
    ["pdf-faux.pdf", "file_type_invalid"],
    ["pdf-corrompu.pdf", "file_corrupted"],
    ["pdf-scan-simule.pdf", "pdf_no_text"],
    ["docx-faux.docx", "file_type_invalid"],
    ["docx-archive-non-docx.docx", "file_type_invalid"],
    ["docx-corrompu.docx", "file_corrupted"],
    ["docx-macros.docx", "docx_macros_not_allowed"],
  ])(
    "%s : rejeté (%s), objet supprimé du stockage, aucune page, quota intact",
    async (name, expected) => {
      const quotaBefore = (await getQuota(realDeps(), alice.id)).used;
      const { id, path } = await createAndUpload(alice, name);
      expect(await objectExists(path)).toBe(true);

      const view = await confirmUpload(realDeps(), alice.id, id);

      expect(view).toMatchObject({ status: "failed", retryable: false });
      expect(view.error?.code).toBe(expected);
      expect(await objectExists(path)).toBe(false);
      expect(await countRows("document_pages", "analysis_id", id)).toBe(0);
      const row = await readRow(id);
      expect(row.error_code).toBe(expected);
      expect(row.failed_at).not.toBeNull();
      expect((await getQuota(realDeps(), alice.id)).used).toBe(quotaBefore);
      await deleteAnalysis(realDeps(), alice.id, id);
    },
  );

  it("confirmation sans fichier reçu : erreur explicite, état inchangé", async () => {
    const created = await createAnalysis(realDeps(), alice.id, {
      filename: "jamais-envoye.pdf",
      sizeBytes: 10,
    });
    expect(await errorCode(confirmUpload(realDeps(), alice.id, created.analysis.id))).toBe(
      "file_missing",
    );
    expect((await readRow(created.analysis.id)).status).toBe("pending_upload");
    await deleteAnalysis(realDeps(), alice.id, created.analysis.id);
  });
});

describe("idempotence", () => {
  it("confirmations répétées et simultanées : une extraction, des pages uniques, un seul événement de quota", async () => {
    const user = await createTestUser("idempotence");
    const { id } = await createAndUpload(user, "pdf-multipage.pdf");

    const views = await Promise.all(
      Array.from({ length: 4 }, () => confirmUpload(realDeps(), user.id, id)),
    );
    expect(views.every((v) => ["extracting", "extracted"].includes(v.status))).toBe(true);
    for (let i = 0; i < 2; i++)
      expect((await confirmUpload(realDeps(), user.id, id)).status).toBe("extracted");

    expect(await countRows("document_pages", "analysis_id", id)).toBe(12);
    expect((await readRow(id)).attempt_count).toBe(1);
    expect(await countRows("usage_events", "analysis_id", id)).toBe(1);
  });
});

describe("quota", () => {
  it("trois analyses gratuites ; la suppression n'en rend aucune", async () => {
    const user = await createTestUser("quota");
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { id } = await createAndUpload(user, "pdf-texte-valide.pdf", `dossier-${i}.pdf`);
      expect((await confirmUpload(realDeps(), user.id, id)).status).toBe("extracted");
      ids.push(id);
    }
    expect(await getQuota(realDeps(), user.id)).toEqual({
      used: 3,
      limit: 3,
      remaining: 0,
      exhausted: true,
    });
    expect(
      await errorCode(
        createAnalysis(realDeps(), user.id, { filename: "quatrieme.pdf", sizeBytes: 10 }),
      ),
    ).toBe("quota_exceeded");

    await deleteAnalysis(realDeps(), user.id, ids[0]!);
    expect(await countRows("analyses", "user_id", user.id)).toBe(2);
    expect(
      await errorCode(
        createAnalysis(realDeps(), user.id, { filename: "apres-suppression.pdf", sizeBytes: 10 }),
      ),
    ).toBe("quota_exceeded");

    // L'utilisateur voit ses événements d'usage et ne peut pas les effacer.
    const events = await user.client.from("usage_events").select("event_type");
    expect(events.data).toHaveLength(3);
    expect(
      (await user.client.from("usage_events").delete().eq("user_id", user.id).select()).error?.code,
    ).toBe("42501");
  });

  it("des envois simultanés ne dépassent pas le quota ; les fichiers refusés sont supprimés", async () => {
    const user = await createTestUser("quota-course");
    const uploads = [];
    for (let i = 0; i < 4; i++)
      uploads.push(await createAndUpload(user, "pdf-texte-valide.pdf", `course-${i}.pdf`));

    const views = await Promise.all(
      uploads.map(({ id }) => confirmUpload(realDeps(), user.id, id)),
    );

    expect(views.filter((v) => v.status === "extracted")).toHaveLength(3);
    const refused = views.filter((v) => v.status === "failed");
    expect(refused.map((v) => v.error?.code)).toEqual(["quota_exceeded"]);
    const refusedUpload = uploads.find((u) => u.id === refused[0]!.id)!;
    expect(await objectExists(refusedUpload.path)).toBe(false);
    expect(await countRows("usage_events", "user_id", user.id)).toBe(3);
  });
});

describe("isolation entre deux utilisateurs", () => {
  it("un autre compte ne peut ni consulter, ni confirmer, ni relancer, ni supprimer une analyse", async () => {
    const owner = await createTestUser("proprietaire");
    const { id, path } = await createAndUpload(owner, "pdf-texte-valide.pdf");

    for (const attempt of [
      getAnalysis(realDeps(), bob.id, id),
      confirmUpload(realDeps(), bob.id, id),
      retryAnalysis(realDeps(), bob.id, id),
      deleteAnalysis(realDeps(), bob.id, id),
    ]) {
      expect(await errorCode(attempt)).toBe("analysis_not_found");
    }
    expect((await readRow(id)).status).toBe("pending_upload");
    expect(await objectExists(path)).toBe(true);

    expect((await confirmUpload(realDeps(), owner.id, id)).status).toBe("extracted");
    expect((await getQuota(realDeps(), bob.id)).used).toBe(
      await countRows("usage_events", "user_id", bob.id),
    );
  });
});

describe("relance", () => {
  it("un incident d'extraction conserve le fichier ; la relance aboutit sans reconsommer le quota", async () => {
    const user = await createTestUser("relance");
    const { id, path } = await createAndUpload(user, "docx-tableaux.docx");

    // Incident simulé dans l'extracteur ; base et stockage restent réels.
    const failing = realDeps({
      extract: async () => {
        throw new Error("incident simulé");
      },
    });
    const failed = await confirmUpload(failing, user.id, id);
    expect(failed).toMatchObject({ status: "failed", retryable: true });
    expect(failed.error?.code).toBe("extraction_failed");
    expect(await objectExists(path)).toBe(true);
    expect((await getQuota(realDeps(), user.id)).used).toBe(0);

    const retried = await retryAnalysis(realDeps(), user.id, id);
    expect(retried).toMatchObject({ status: "extracted", locatorType: "section", error: null });
    const row = await readRow(id);
    expect(row).toMatchObject({ attempt_count: 2, error_code: null, failed_at: null });
    expect(await countRows("document_pages", "analysis_id", id)).toBe(retried.segmentCount);
    expect((await getQuota(realDeps(), user.id)).used).toBe(1);
  });
});

describe("suppression", () => {
  it("supprime l'objet, l'analyse et ses pages ; conserve les événements d'usage", async () => {
    const user = await createTestUser("suppression");
    const { id, path } = await createAndUpload(user, "pdf-texte-valide.pdf");
    await confirmUpload(realDeps(), user.id, id);
    expect(await countRows("document_pages", "analysis_id", id)).toBe(2);

    await deleteAnalysis(realDeps(), user.id, id);

    expect(await objectExists(path)).toBe(false);
    expect(await readRow(id)).toBeNull();
    expect(await countRows("document_pages", "analysis_id", id)).toBe(0);
    expect(await countRows("usage_events", "analysis_id", id)).toBe(1);

    // Suppression répétée et analyse inexistante.
    expect(await errorCode(deleteAnalysis(realDeps(), user.id, id))).toBe("analysis_not_found");
    expect(
      await errorCode(deleteAnalysis(realDeps(), user.id, "00000000-0000-4000-8000-000000000000")),
    ).toBe("analysis_not_found");
  });

  it("fichier déjà absent du stockage : l'analyse est supprimée quand même", async () => {
    const user = await createTestUser("deja-absent");
    const { id, path } = await createAndUpload(user, "pdf-texte-valide.pdf");
    await admin.storage.from(BUCKET).remove([path]);
    await expect(deleteAnalysis(realDeps(), user.id, id)).resolves.toBeUndefined();
    expect(await readRow(id)).toBeNull();
  });

  it("[panne de stockage SIMULÉE] la ligne est conservée et la suppression peut être retentée", async () => {
    const user = await createTestUser("panne");
    const { id, path } = await createAndUpload(user, "pdf-texte-valide.pdf");
    await confirmUpload(realDeps(), user.id, id);

    const real = realDeps();
    const brokenStorage: DocumentStorage = {
      createSignedUpload: (p) => real.storage.createSignedUpload(p),
      stat: (p) => real.storage.stat(p),
      download: (p) => real.storage.download(p),
      removeFolder: async () => {
        throw new StorageUnavailableError("remove");
      },
    };
    expect(await errorCode(deleteAnalysis({ ...real, storage: brokenStorage }, user.id, id))).toBe(
      "storage_unavailable",
    );

    // Rien n'a été supprimé dans la vraie base ni dans le vrai stockage.
    expect((await readRow(id)).status).toBe("extracted");
    expect(await countRows("document_pages", "analysis_id", id)).toBe(2);
    expect(await objectExists(path)).toBe(true);

    await deleteAnalysis(realDeps(), user.id, id);
    expect(await readRow(id)).toBeNull();
    expect(await objectExists(path)).toBe(false);
  });
});

describe("secrets", () => {
  it("les réponses destinées au navigateur ne contiennent que la clé publique", async () => {
    const created = await createAnalysis(realDeps(), alice.id, {
      filename: "secrets.pdf",
      sizeBytes: 10,
    });
    const serialized = JSON.stringify(created);
    expect(serialized).not.toContain(process.env.SUPABASE_SECRET_KEY!);
    expect(serialized).not.toContain(PUBLISHABLE_KEY);
    await deleteAnalysis(realDeps(), alice.id, created.analysis.id);
  });
});
