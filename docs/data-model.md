# Modèle de données

Source : [supabase/migrations](../supabase/migrations). Toutes les dates sont en UTC.

## Tables

| Table                | Rôle                                                    | Clé                                       |
| -------------------- | ------------------------------------------------------- | ----------------------------------------- |
| `profiles`           | Un profil par compte (créé par trigger à l'inscription) | `id` = `auth.users.id`                    |
| `company_criteria`   | Critères internes facultatifs de Go/No-Go               | `user_id`                                 |
| `analyses`           | Un dossier analysé : métadonnées, statut, verdict       | `id`                                      |
| `document_pages`     | Texte extrait par page (PDF) ou section (DOCX)          | `id`, unique `(analysis_id, page_number)` |
| `analysis_results`   | Résultat structuré versionné                            | `analysis_id`                             |
| `usage_events`       | Quota, coûts, prévention des abus                       | `id`                                      |
| `analysis_jobs`      | File d'attente des analyses IA : état, bail, tentatives | `id`, un seul job actif par analyse       |
| `analysis_job_steps` | Points de reprise et mesures par étape                  | `(job_id, step_key)`                      |

Types énumérés : `analysis_status`, `analysis_verdict` (`GO`, `NO_GO`, `CLARIFY`),
`confidence_level`, `source_locator_type` (`page`, `section`), `extraction_quality`,
`usage_event_type`, `processing_strategy`.

Versionnement : `analysis_results` porte `schema_version`, `prompt_version`,
`scoring_version` et `model_name` ; `analyses` porte `extraction_version`, qui identifie
l'algorithme ayant produit les pages ou sections.

### Migrations

| Fichier                                        | Contenu                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| `20261201000100_initial_schema.sql`            | Types, tables, contraintes, index, triggers                              |
| `20261201000200_rls_and_privileges.sql`        | Privilèges explicites et politiques RLS                                  |
| `20261201000300_storage_documents_bucket.sql`  | Bucket privé `documents`                                                 |
| `20261202000100_document_pipeline.sql`         | Statut `extracted`, `extraction_version`, fonction `complete_extraction` |
| `20261202000200_pending_upload_uniqueness.sql` | Un seul envoi en attente par compte et par nom de fichier                |
| `20261203000100_analysis_jobs.sql`             | File d'attente, points de reprise, fonctions de bail, mesures            |
| `20261203000200_analysis_dispatch.sql`         | `pg_cron`, `pg_net`, déclencheur périodique (aucun secret)               |

`complete_extraction` enregistre les pages, consomme le quota et passe l'analyse à `extracted`
en une seule transaction. Elle n'est exécutable que par le serveur.

### File d'attente des analyses

Toutes les fonctions sont réservées au serveur (`service_role`), sauf
`dispatch_analysis_worker`, qui n'est exécutable par aucun rôle applicatif.

| Fonction                   | Rôle                                                                         |
| -------------------------- | ---------------------------------------------------------------------------- |
| `enqueue_analysis_job`     | Vérifie propriétaire et état, fige les critères, crée le job                 |
| `claim_analysis_job`       | Attribue un job sous bail (`FOR UPDATE SKIP LOCKED`) ; gère les baux expirés |
| `heartbeat_analysis_job`   | Renouvelle le bail                                                           |
| `complete_job_step`        | Enregistre un point de reprise, une seule fois                               |
| `fail_job_attempt`         | Planifie une nouvelle tentative ou échoue définitivement                     |
| `release_analysis_job`     | Rend un job sans le pénaliser (budget de temps épuisé)                       |
| `finalize_analysis_job`    | Résultat, verdict, journal de consommation, purge des sorties intermédiaires |
| `dispatch_analysis_worker` | Appelle la route interne s'il reste du travail (secrets lus dans Vault)      |

Lecture par le navigateur (session de l'utilisateur) :

- `analysis_jobs` : uniquement `id`, `analysis_id`, `user_id`, `run_number`, `status`,
  `stage`, `error_code` et les dates, pour ses propres analyses ;
- `analysis_job_steps` : aucune ;
- `analysis_results` : tout sauf `metrics` (coûts et tokens) ;
- `usage_events` : uniquement `id`, `user_id`, `analysis_id`, `event_type`, `attempt_number`,
  `outcome`, `created_at`.

### Erreurs

- `analyses.error_code` : code stable (`^[a-z][a-z0-9_]{2,63}$`), présent si et seulement si
  le statut est `failed`.
- `analyses.error_message_safe` : message optionnel destiné à l'utilisateur, 300 caractères
  au plus, sur une ligne. Par défaut il reste vide et le message affiché vient du catalogue
  applicatif à partir du code. Aucun message technique brut n'y est écrit.

### Chemin de stockage

`analyses.storage_path` doit commencer par `{user_id}/{analysis_id}/`, sans `..`, barre
oblique inversée ni caractère de contrôle. Il est immuable après création.

## Row Level Security

RLS activée sur les six tables. Le rôle `anon` n'a aucun privilège.

| Table              | `authenticated` (navigateur)                       | Politiques                                                                 |
| ------------------ | -------------------------------------------------- | -------------------------------------------------------------------------- |
| `profiles`         | Lecture ; mise à jour de `company_name` uniquement | `profiles_select_own`, `profiles_update_own`                               |
| `company_criteria` | Lecture et écriture de sa ligne                    | `company_criteria_select_own`, `_insert_own`, `_update_own`, `_delete_own` |
| `analyses`         | Lecture seule                                      | `analyses_select_own`                                                      |
| `document_pages`   | Lecture seule, via l'analyse parente               | `document_pages_select_own`                                                |
| `analysis_results` | Lecture seule, via l'analyse parente               | `analysis_results_select_own`                                              |
| `usage_events`     | Lecture seule                                      | `usage_events_select_own`                                                  |

Toutes les politiques comparent `auth.uid()` au propriétaire. Les privilèges sont posés
explicitement (`revoke` puis `grant`) : le résultat ne dépend pas des privilèges par défaut du
projet. Les fonctions internes ne sont exécutables ni par `anon` ni par `authenticated`, à
l'exception de `text_array_within_limits`, requise par les contraintes de `company_criteria`.

Le rôle `service_role` (serveur) contourne la RLS mais reste soumis aux contraintes et aux
triggers.

### Stockage

Bucket `documents` privé, limité à 20 Mo et aux types PDF et DOCX. Aucune politique n'est
créée sur `storage.objects` : le navigateur n'a aucun accès direct. Le téléversement (Phase 2)
utilisera une URL d'envoi signée et temporaire, créée par le serveur pour un chemin imposé.

## Suppressions en cascade

Chaque cascade est couverte par un test (`tests/db/deletion.test.ts`).

| Suppression de           | Entraîne la suppression de                                                       |
| ------------------------ | -------------------------------------------------------------------------------- |
| une analyse              | ses `document_pages`, son `analysis_results`                                     |
| un compte (`auth.users`) | son profil, ses critères, ses analyses et leurs contenus, ses événements d'usage |

Le fichier stocké n'est pas supprimé par la base : le serveur le supprimera avant la ligne
(Phase 2).

## Données conservées après la suppression d'une analyse

Supprimer une analyse efface définitivement : le document, le texte extrait, le résultat, les
citations, le titre, le nom de fichier d'origine et la copie des critères utilisée.

**Seuls les événements d'usage sont conservés**, pour que supprimer un dossier ne rende pas de
quota et pour suivre les coûts. Ils contiennent uniquement :

| Donnée conservée                                      | Exemple                                 |
| ----------------------------------------------------- | --------------------------------------- |
| Identifiant du compte                                 | UUID                                    |
| Identifiant opaque de l'analyse supprimée             | UUID, sans lien exploitable             |
| Type d'événement, numéro de tentative, issue          | `analysis_attempt`, 1, `completed`      |
| Code d'erreur stable                                  | `processing_timeout`                    |
| Modèle, stratégie, nombre d'appels                    | identifiant du modèle, `single_call`, 2 |
| Tokens en entrée et en sortie, durée, nombre de pages | entiers                                 |
| Coût estimé et version de la grille tarifaire         | nombre, texte court                     |
| Date de l'événement                                   | UTC                                     |

Ils ne contiennent **aucun** texte extrait, nom de fichier, citation, contenu documentaire ni
donnée métier. La table n'a ni colonne de texte libre non bornée ni colonne JSON (vérifié par
un test).

Les événements d'usage sont supprimés avec le compte.
