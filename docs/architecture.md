# Architecture (état Phase 1)

## Vue d'ensemble

```
Navigateur
   │  formulaires (Server Actions)            lectures filtrées par RLS (plus tard)
   ▼
Next.js 16 (App Router)
   ├─ src/proxy.ts            rafraîchit la session, premier filtre d'accès
   ├─ layouts / actions       vérification d'accès faisant foi (requireUser)
   ├─ src/lib/supabase/server client au nom de l'utilisateur  → soumis à la RLS
   └─ src/lib/supabase/admin  client clé secrète (serveur)     → contourne la RLS
   ▼
Supabase : Auth · PostgreSQL (RLS) · Storage (bucket privé `documents`)
```

## Séparation des responsabilités

| Domaine                    | Emplacement                                 |
| -------------------------- | ------------------------------------------- |
| Interface                  | `src/app`, `src/components`                 |
| Textes                     | `src/lib/i18n/fr.ts`                        |
| Authentification           | `src/app/(auth)/actions.ts`, `src/lib/auth` |
| Accès aux données          | `src/lib/supabase`                          |
| Configuration              | `src/lib/env`, `src/lib/config`             |
| Règles métier des analyses | `src/lib/analysis`                          |
| Erreurs et journalisation  | `src/lib/errors`, `src/lib/logger.ts`       |
| Schéma, RLS, triggers      | `supabase/migrations`                       |

Les modules des phases suivantes (documents, extraction, orchestration IA, score) auront leur
propre dossier sous `src/lib`.

## Décisions techniques

1. **Pas de Cache Components.** `cacheComponents` est désactivé. Les pages authentifiées sont
   rendues à chaque requête, sans cache de données dérivées de la session. Priorité à la
   confidentialité et à la simplicité ; à réévaluer si la performance le justifie.
2. **Deux niveaux de contrôle d'accès.** Le proxy redirige tôt (confort) ; l'autorisation fait
   foi dans les layouts, actions et routes via `requireUser()`, qui interroge le serveur
   d'authentification au lieu de se fier au cookie.
3. **Écritures sensibles côté serveur uniquement.** Le navigateur ne peut ni créer, ni
   modifier, ni supprimer une analyse, un résultat ou un événement d'usage (voir
   [data-model.md](data-model.md)). Le serveur vérifie le propriétaire puis agit avec la clé
   secrète. Cela garantit le quota, la validation du fichier et la suppression de l'objet
   stocké.
4. **Machine à états en base.** Les transitions de statut sont appliquées par un trigger,
   quel que soit le rôle. Le code ne peut pas produire un état incohérent.
5. **Codes d'erreur stables.** On stocke et on journalise un code ; le message affiché vient
   du catalogue `fr.errors`. Aucun message technique n'atteint l'utilisateur ni la base.
6. **Confirmation par bouton.** Les liens reçus par email mènent à une page où l'utilisateur
   clique sur « Continuer ». Les analyseurs de liens des messageries d'entreprise, qui ouvrent
   les URL automatiquement, ne peuvent donc pas consommer le jeton à sa place.
7. **Anti-énumération.** Inscription et mot de passe oublié renvoient la même réponse que le
   compte existe ou non.
8. **Lecture des variables d'environnement centralisée.** Une règle ESLint interdit
   `process.env` hors de `src/lib/env`.
9. **Aucun modèle par défaut.** `ANTHROPIC_MODEL` est obligatoire ; `requireAnalysisEnv()`
   refuse toute analyse sans lui. L'existence réelle du modèle sera vérifiée auprès de l'API
   en Phase 3.
10. **Textes centralisés, pas de bibliothèque i18n.** Un seul dictionnaire français.
11. **Dates.** Stockées en UTC (`timestamptz`), affichées avec le mois en toutes lettres,
    à l'heure de Paris (`src/lib/format/date.ts`).

## Sécurité (Phase 1)

- En-têtes : `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`,
  `Permissions-Policy`. Une Content Security Policy complète est au backlog.
- Redirections après connexion : seul un chemin interne est accepté (`safeRedirectPath`).
- Paramètres d'URL jamais affichés tels quels : seuls les codes du catalogue sont rendus.
- Journaux : métadonnées techniques uniquement, chaînes tronquées, jamais d'adresse email,
  de contenu documentaire ni de secret.
- Mots de passe : 12 à 72 caractères, jamais renvoyés au navigateur après une erreur.
- Limitation de débit de l'authentification : assurée par Supabase Auth.

## Traitement asynchrone

Non construit en Phase 1. Seules les règles sont définies : voir
[analysis-lifecycle.md](analysis-lifecycle.md), qui liste aussi les points à trancher avant
la Phase 3.
