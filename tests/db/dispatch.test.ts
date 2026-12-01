import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  advanceAnalysis,
  asOwner,
  asService,
  asUser,
  closePool,
  createAnalysis,
  createUser,
  sqlState,
  SQLSTATE,
} from "./support/db";

afterAll(closePool);

const dispatch = async () => {
  const { rows } = await asOwner((db) =>
    db.query<{ r: string }>("select public.dispatch_analysis_worker() as r"),
  );
  return rows[0]?.r;
};

const requests = async () =>
  (
    await asOwner((db) =>
      db.query(
        "select url, headers, body, timeout_milliseconds from net.test_requests order by id",
      ),
    )
  ).rows;

async function dueJob() {
  const user = await createUser();
  const { id } = await createAnalysis(user.id);
  await advanceAnalysis(id, "extracting");
  await asService((db) =>
    db.query("select public.complete_extraction($1, $2, $3::jsonb, 'page', 'test-1', 100)", [
      id,
      user.id,
      JSON.stringify([
        { page_number: 1, extracted_text: "Texte fictif.", extraction_quality: "good" },
      ]),
    ]),
  );
  const { rows } = await asService((db) =>
    db.query<{ result: { job_id: string } }>(
      "select public.enqueue_analysis_job($1, $2, null, 3) as result",
      [id, user.id],
    ),
  );
  return { analysisId: id, jobId: rows[0]!.result.job_id, userId: user.id };
}

const SECRET = "secret-de-test-pour-la-route-interne-0001";

beforeEach(async () => {
  await asOwner(async (db) => {
    await db.query("delete from net.test_requests");
    await db.query("delete from vault.decrypted_secrets");
    // Aucun job en attente d'un test précédent ne doit influencer celui-ci.
    await db.query(
      "update public.analysis_jobs set next_run_at = now() + interval '1 day' where status = 'queued'",
    );
  });
});

const configure = (url = "https://application.exemple.test/api/internal/worker") =>
  asOwner((db) =>
    db.query(
      "insert into vault.decrypted_secrets (name, decrypted_secret) values ('bidlens_worker_url', $1), ('bidlens_worker_secret', $2)",
      [url, SECRET],
    ),
  );

describe("déclenchement périodique", () => {
  it("ne fait rien quand aucun job n'est disponible", async () => {
    await configure();
    expect(await dispatch()).toBe("idle");
    expect(await requests()).toEqual([]);
  });

  it("ne fait rien tant que les secrets ne sont pas dans le coffre", async () => {
    await dueJob();
    expect(await dispatch()).toBe("not_configured");
    expect(await requests()).toEqual([]);
  });

  it("refuse une adresse qui n'est pas en https", async () => {
    await dueJob();
    await configure("http://application.exemple.test/api/internal/worker");
    expect(await dispatch()).toBe("not_configured");
    expect(await requests()).toEqual([]);
  });

  it("appelle la route interne avec le secret du coffre quand un job est disponible", async () => {
    await dueJob();
    await configure();
    expect(await dispatch()).toBe("dispatched");
    expect(await requests()).toEqual([
      {
        url: "https://application.exemple.test/api/internal/worker",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
        body: {},
        timeout_milliseconds: 5000,
      },
    ]);
  });

  it("relance aussi un job dont le bail a expiré, mais pas un job en cours ni programmé plus tard", async () => {
    await configure();
    const { jobId } = await dueJob();
    await asService((db) =>
      db.query("select * from public.claim_analysis_job('worker-a', 60, 3, $1)", [jobId]),
    );
    expect(await dispatch()).toBe("idle");

    await asOwner((db) =>
      db.query(
        "update public.analysis_jobs set lease_expires_at = now() - interval '1 second' where id = $1",
        [jobId],
      ),
    );
    expect(await dispatch()).toBe("dispatched");

    await asOwner((db) =>
      db.query(
        "update public.analysis_jobs set next_run_at = now() + interval '1 hour' where id = $1",
        [jobId],
      ),
    );
    expect(await dispatch()).toBe("idle");
  });

  it("n'est appelable par aucun rôle applicatif", async () => {
    const user = await createUser();
    expect(
      await sqlState(asUser(user.id, (db) => db.query("select public.dispatch_analysis_worker()"))),
    ).toBe(SQLSTATE.insufficientPrivilege);
    expect(
      await sqlState(asService((db) => db.query("select public.dispatch_analysis_worker()"))),
    ).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("planifie le déclencheur chaque minute et la maintenance toutes les cinq minutes", async () => {
    const { rows } = await asOwner((db) =>
      db.query("select jobname, schedule, command from cron.job order by jobname"),
    );
    expect(rows).toEqual([
      {
        jobname: "bidlens-dispatch-analysis-worker",
        schedule: "* * * * *",
        command: "select public.dispatch_analysis_worker()",
      },
      {
        jobname: "bidlens-maintenance",
        schedule: "*/5 * * * *",
        command: "select public.fail_stalled_analyses(); select public.fail_expired_uploads();",
      },
    ]);
  });

  it("le balayage des traitements bloqués ne touche plus les analyses confiées à un job", async () => {
    const { analysisId } = await dueJob();
    await asOwner(async (db) => {
      await db.query("alter table public.analyses disable trigger analyses_enforce_update");
      await db.query(
        "update public.analyses set processing_heartbeat_at = now() - interval '2 hours' where id = $1",
        [analysisId],
      );
      await db.query("alter table public.analyses enable trigger analyses_enforce_update");
    });
    const { rows } = await asService((db) =>
      db.query("select public.fail_stalled_analyses() as id"),
    );
    expect(rows.map((r) => r.id)).not.toContain(analysisId);
    const analysis = await asService((db) =>
      db.query("select status from public.analyses where id = $1", [analysisId]),
    );
    expect(analysis.rows[0]?.status).toBe("analyzing");
  });
});

describe("migrations", () => {
  it("aucune migration ne contient de secret ni de valeur de clé", () => {
    const directory = path.resolve(import.meta.dirname, "../../supabase/migrations");
    for (const file of readdirSync(directory)) {
      const sql = readFileSync(path.join(directory, file), "utf8");
      expect(sql, file).not.toMatch(
        /sb_secret_[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{20,}\./,
      );
      expect(sql, file).not.toMatch(/vault\.create_secret|insert\s+into\s+vault\./i);
      expect(sql, file).not.toMatch(/Bearer\s+[A-Za-z0-9_-]{16,}/);
    }
  });
});
