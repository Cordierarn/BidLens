# Backlog

Éléments différés. Rien de cette liste n'est implémenté.

## Avant ou pendant les prochaines phases

| Élément                                                                             | Phase visée                |
| ----------------------------------------------------------------------------------- | -------------------------- |
| Validation de bout en bout du déclencheur `pg_cron` → `pg_net` → route interne      | Au premier déploiement     |
| Mise en cache des prompts, si une mesure réelle montre un gain                      | Après évaluation           |
| Élargissement du jeu d'évaluation (dossiers longs réels anonymisés, DOCX, tableaux) | Avant l'ouverture publique |
| Relecture humaine d'un échantillon de résultats (justesse de l'interprétation)      | Avant l'ouverture publique |
| Rapprochement des libellés de certifications et de secteurs (synonymes, langues)    | Phase 4                    |
| Navigation de la citation vers la page du document                                  | Phase 4                    |
| Types TypeScript générés depuis le schéma (`supabase gen types`)                    | Phase 4                    |
| Content Security Policy complète                                                    | Phase 5                    |
| SMTP tiers pour les emails d'authentification                                       | Avant l'ouverture publique |
| Pages mentions légales, confidentialité, conditions d'utilisation                   | Phase 4                    |

## Après le MVP

- Suppression du compte par l'utilisateur depuis l'interface (la cascade en base est prête).
- Empêcher qu'une recréation de compte redonne des analyses gratuites.
- Politique de conservation automatique (purge des dossiers anciens).
- Relance d'une analyse terminée après modification des critères internes.
- Renvoi de l'email de confirmation depuis l'interface.
- Modification de l'adresse email et du nom de société.
- Protection contre les mots de passe compromis (option Supabase selon l'offre).
- Captcha sur l'inscription si des abus apparaissent.
- Paiement : analyse unique, abonnement fondateur, quotas mensuels, dépassements.
- OCR pour les PDF scannés.
- Export PDF natif.
- Internationalisation de l'interface.
- Collaboration multi-utilisateur, rôles.
