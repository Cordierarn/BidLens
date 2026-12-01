-- BidLens — bucket privé des documents (Phase 1 : déclaration uniquement)
--
-- * Bucket privé : aucun accès public, aucune URL publique.
-- * Aucune politique n'est créée sur storage.objects pour ce bucket : les rôles `anon` et
--   `authenticated` n'y ont donc aucun accès direct (ni lecture, ni écriture, ni liste).
-- * Le téléversement (Phase 2) passera par une URL d'envoi signée et temporaire, créée par le
--   serveur pour un chemin imposé ({user_id}/{analysis_id}/{nom_nettoyé}) après vérification
--   du propriétaire. La lecture se fera côté serveur uniquement.
-- * La limite de taille et les types déclarés sont un premier filtre ; le type déclaré n'est
--   pas fiable et le contenu réel sera contrôlé côté serveur après envoi.
--
-- Non vérifiable sans projet Supabase : cette migration est exécutée en test local contre une
-- table storage.buckets simulée (voir tests/db/support/supabase-shim.sql).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents',
  'documents',
  false,
  20971520, -- 20 Mo
  array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
