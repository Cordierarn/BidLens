# Cycle de vie d'une analyse

La validation et l'extraction sont en place (Phase 2). L'analyse IA et son moteur de traitement
asynchrone ne le sont pas.

Définitions : [src/lib/analysis/status.ts](../src/lib/analysis/status.ts) et le trigger
`enforce_analysis_update`. Des tests vérifient que les deux restent identiques.

## Statuts

| Statut           | Signification                                         | Libellé affiché       |
| ---------------- | ----------------------------------------------------- | --------------------- |
| `pending_upload` | Analyse créée, fichier pas encore reçu ni validé      | En attente du fichier |
| `uploaded`       | Fichier validé côté serveur, en attente de traitement | Document envoyé       |
| `extracting`     | Extraction du texte en cours                          | Extraction en cours   |
| `analyzing`      | Analyse IA en cours                                   | Analyse en cours      |
| `completed`      | Résultat disponible                                   | Analyse terminée      |
| `failed`         | Échec, avec code d'erreur stable                      | Analyse échouée       |

Deux états s'ajoutent aux cinq du cahier des charges. `pending_upload` : la ligne doit
appartenir à l'utilisateur avant que l'autorisation d'envoi soit créée. `extracted` : sans lui,
la seule suite possible après l'extraction serait « analyse IA en cours », ce qui serait faux
tant qu'aucune analyse ne tourne.

## Transitions autorisées

```
pending_upload ──► uploaded ──► extracting ──► extracted ──► analyzing ──► completed
      │               │             │              │              │
      └───────────────┴─────────────┴──────────────┴──────────────┴──► failed ──► uploaded (relance)
```

Toute autre transition est refusée par la base, y compris pour le serveur. `completed` est
terminal.

Conditions vérifiées par la base :

| Transition            | Condition                                                  |
| --------------------- | ---------------------------------------------------------- |
| → `uploaded`          | Type réel et taille du fichier renseignés                  |
| `failed` → `uploaded` | Fichier précédemment validé, et tentatives restantes       |
| → `analyzing`         | Nombre de pages et type de repère renseignés               |
| → `completed`         | Verdict, score (0 à 100) et confiance renseignés           |
| → `failed`            | Code d'erreur renseigné ; tout résultat partiel est effacé |

Hors transition, ni le verdict, ni le score, ni l'erreur, ni les compteurs ne peuvent changer.
Le propriétaire, l'identifiant, le chemin de stockage et la date de création sont immuables.

## Dates et tentatives

Gérées par la base, quelle que soit la valeur fournie par l'appelant.

| Colonne                   | Renseignée                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `created_at`              | À la création                                                                                            |
| `updated_at`              | À chaque modification                                                                                    |
| `processing_started_at`   | À l'entrée en `extracting` ; effacée à la relance                                                        |
| `processing_heartbeat_at` | À l'entrée en `extracting` et en `analyzing` ; effacée en `extracted` ; modifiable pendant le traitement |
| `completed_at`            | À l'entrée en `completed`                                                                                |
| `failed_at`               | À l'entrée en `failed` ; effacée à la relance                                                            |
| `attempt_count`           | +1 à chaque entrée en `extracting`                                                                       |

Maximum : 3 tentatives par analyse (`analysis_max_attempts()` en SQL,
`ANALYSIS_MAX_ATTEMPTS` en TypeScript).

## Détection d'un traitement bloqué

| Cas                 | Règle                                                | Effet                                                                 |
| ------------------- | ---------------------------------------------------- | --------------------------------------------------------------------- |
| Extraction bloquée  | `extracting` sans signe d'activité depuis 15 minutes | `failed`, code `processing_timeout`, relançable                       |
| Envoi expiré        | `pending_upload` depuis plus de 2 heures             | `failed`, code `upload_expired`, non relançable                       |
| Analyse interrompue | Bail du job expiré (120 secondes sans signe de vie)  | Reprise par un autre exécutant, 3 tentatives par étape, puis `failed` |

`fail_stalled_analyses` et `fail_expired_uploads` sont appelées toutes les cinq minutes par
`pg_cron` (tâche `bidlens-maintenance`). La phase `analyzing` n'est pas gouvernée par ce
balayage mais par les baux de la file d'attente : voir
[analysis-engine.md](analysis-engine.md), « Traitement asynchrone ».

## Règles d'idempotence

1. L'identifiant de l'analyse et le chemin de stockage sont générés par le serveur.
2. Une transition s'écrit toujours sous condition du statut attendu
   (`update … where id = ? and status = ?`). Zéro ligne modifiée signifie qu'un autre
   exécutant est passé : on abandonne sans erreur.
3. Le compteur de tentatives n'est incrémenté que par la base.
4. Une analyse ne consomme le quota qu'une fois (index unique sur l'événement
   `analysis_created`).
5. Une tentative n'est comptabilisée qu'une fois (index unique par analyse et numéro de
   tentative).
6. Un retraitement remplace les pages et le résultat, sans doublon (unicité par analyse et
   page, clé primaire du résultat).
7. Marquer un traitement bloqué deux fois est sans effet.
8. Un compte n'a jamais deux analyses en attente d'envoi pour un même nom de fichier (index
   unique partiel).

Le détail du comportement de chaque route figure dans
[document-pipeline.md](document-pipeline.md).

## Analyse IA

| Transition              | Déclencheur                                                      |
| ----------------------- | ---------------------------------------------------------------- |
| `extracted → analyzing` | Lancement par l'utilisateur (`enqueue_analysis_job`)             |
| `analyzing → completed` | Fin du traitement (`finalize_analysis_job`), résultat enregistré |
| `analyzing → failed`    | Erreur permanente ou tentatives épuisées                         |
| `failed → extracted`    | Relance de l'analyse : le texte extrait est conservé             |

Une relance d'analyse n'est possible que si l'échec est survenu après l'extraction
(`page_count` renseigné) ; trois lancements au maximum par analyse. Une relance du traitement
documentaire (`failed → uploaded`) reste réservée aux échecs survenus avant la fin de
l'extraction. Aucun traitement ne dépend du maintien de la page ouverte.
