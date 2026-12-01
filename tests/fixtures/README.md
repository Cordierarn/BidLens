# Documents de test

Tous ces fichiers sont **fictifs**, générés par `npm run fixtures` à partir de
`tests/support/fixtures.ts`. Aucun dossier réel, aucune donnée cliente.

Ils couvrent les cas acceptés (PDF texte, DOCX avec titres, listes et tableaux) et les cas
refusés (fichier vide, faux PDF, PDF corrompu, PDF scanné simulé, archive ZIP qui n'est pas un
DOCX, DOCX tronqué, DOCX avec macros). Le résultat attendu de chacun est indiqué dans
`tests/support/fixtures.ts` et vérifié par `tests/unit/documents.test.ts`.

## Dossiers du jeu d'évaluation

`tests/fixtures/benchmark/dossier-a.pdf` à `dossier-h.pdf` sont les huit dossiers fictifs du
jeu d'évaluation, générés à partir de `tests/benchmark/dataset.ts`, qui contient aussi leur
vérité terrain. Organismes, lieux, montants et dates sont inventés.
