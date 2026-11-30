# Staff messaging rollout notes

## Deployment boundary

Staff messaging is a separate collaboration feature. It is not part of the signed clinical record and does not create clinical orders, approvals, or signatures.

The messaging schema migrations 20261130093308_staff_messaging.sql and 20261130093450_staff_messaging_indexes.sql are applied to the active clinical project `zhodknuzuyxzqgfjrghj`. The `messaging` schema is exposed through the Data API alongside the existing `public` and `graphql_public` schemas. The finance and call-center project must never be used for this feature.

The messaging-only Vercel project `ekagra-staff-messaging` (ID `prj_E5yQacFq1oN72YoXul3JOAfBQYIo`) is connected to the same GitHub repository. Its production deployment is SSO-protected and available at `https://ekagra-staff-messaging.vercel.app`. The project-specific `MESSAGING_ONLY_DEPLOYMENT=true` environment variable restricts it to `/app/messages` and staff login; the existing EHR project does not set this variable and keeps its existing routes. The temporary Ignored Build Step hold has been removed.

There is no staging EHR project on the connected Supabase account. The initial deployment therefore uses the production clinical project after an explicit release request. Keep preview deployments without clinical credentials until a staging project is available.

## Backend controls

- Every conversation is clinic-scoped; only active staff with a membership in that clinic can create conversations or join its open channels.
- Conversation reads are row-level security protected by active clinic staff status and conversation membership. Writes go through narrowly scoped authenticated RPC functions; client roles receive `SELECT` only on messaging tables.
- The private `staff-message-images` bucket allows only JPEG, PNG, and WebP images up to 10 MB. Upload and download storage policies bind each object to an active clinic, conversation membership, and sender; attachment reads also pass message visibility checks.
- Patient search/linking checks the caller's existing EHR patient access plus the conversation clinic. Chart links are filtered again on read. Forwarding creates a new attributed DM copy and does not add recipients to the source conversation.
- Message search uses PostgreSQL full-text indexes and filters by conversation access. Edits preserve prior text, deletes are soft deletes with history, sends accept an idempotency key, and inbox, parent-message, and foreign-key lookup paths are indexed.
- The `messaging` schema is exposed in the Data API, but no anonymous schema, table, or search-function privileges are granted. All eight messaging tables have RLS enabled.

Before a deployment:

1. Create a separate clinical staging Supabase project and verify its project ID before any migration.
2. Apply the messaging migrations to staging, expose only the `messaging` schema, and verify its private image bucket and realtime publication.
3. Run the staff, clinic-boundary, attachment, forwarding, search, and image access checks with synthetic accounts before enabling Preview credentials.
4. Keep staging credentials on Preview and production credentials on Production only.

Do not put Supabase service-role keys or message contents in logs.

Initial production schema and privilege checks passed. They confirm eight RLS-enabled messaging tables, authenticated-only table/RPC access, and no anonymous access. Full positive/negative workflow acceptance checks require synthetic staff accounts and should be run in staging before routine use.

## Acceptance checks

- Active staff can discover and join open channels within their clinic; private channels and group DMs remain invitation-only.
- A user without membership, a patient account, a deactivated staff account, and staff from another clinic cannot read messages or image objects.
- A chart link is listed only for a message member who has current access to that patient in the conversation's clinic.
- Forwarding makes independent, attributed copies in each recipient's one-to-one DM and does not grant source-channel access.
- Image uploads enforce the private bucket, allowed image MIME types, 10 MB per image, and five images per message. Partial failed uploads are removed.
- Search, unread counts, and @mention counts return only accessible conversations.
- Edits stop after 15 minutes. Deletes leave a marker and preserve prior text in version history.
- Archived channels are read-only and remain searchable for current members.

