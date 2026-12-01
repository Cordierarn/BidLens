-- BidLens — idempotence de la création d'analyse (Phase 2)
--
-- Pourquoi : un double clic ou une requête rejouée par le réseau peut déclencher deux
-- créations simultanées pour le même fichier. Une vérification applicative « existe déjà ? »
-- ne suffit pas, car les deux requêtes peuvent la passer en même temps. Cet index garantit en
-- base qu'un compte n'a jamais deux analyses en attente d'envoi pour un même nom de fichier :
-- la seconde création échoue et le serveur réutilise la première.
--
-- Une fois le fichier reçu (statut différent de `pending_upload`), le même nom de fichier peut
-- de nouveau être envoyé pour une nouvelle analyse.

create unique index analyses_one_pending_upload_per_file
  on public.analyses (user_id, original_filename)
  where status = 'pending_upload';
