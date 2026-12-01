# Backlog

Éléments différés. Rien de cette liste n'est implémenté.

## Avant ou pendant les prochaines phases

| Élément                                                                         | Phase visée                |
| ------------------------------------------------------------------------------- | -------------------------- |
| Stratégie de traitement asynchrone (déclenchement, verrou, reprises, orphelins) | Avant la Phase 3           |
| Jeu de référence de dossiers fictifs pour comparer les modèles                  | Avant le choix du modèle   |
| Types TypeScript générés depuis le schéma (`supabase gen types`)                | Phase 2, projet connecté   |
| Test end-to-end versionné du parcours d'authentification                        | Phase 4, projet connecté   |
| Suppression de l'objet stocké avant la ligne d'analyse                          | Phase 2                    |
| Planification de `fail_stalled_analyses` et `fail_expired_uploads`              | Phase 3                    |
| Content Security Policy complète                                                | Phase 5                    |
| SMTP tiers pour les emails d'authentification                                   | Avant l'ouverture publique |
| Pages mentions légales, confidentialité, conditions d'utilisation               | Phase 4                    |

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
