# Staff messaging rollout notes

## Deployment boundary

Staff messaging is a separate collaboration feature. It is not part of the signed clinical record and does not create clinical orders, approvals, or signatures.

The messaging schema migrations 20261130093308_staff_messaging.sql and 20261130093450_staff_messaging_indexes.sql are applied to the active clinical project `zhodknuzuyxzqgfjrghj`. The `messaging` schema is exposed through the Data API alongside the existing `public` and `graphql_public` schemas. The finance and call-center project must never be used for this feature.

The messaging-only Vercel project `ekagra-staff-messaging` (ID `prj_E5yQacFq1oN72YoXul3JOAfBQYIo`) is connected to the same GitHub repository. Vercel SSO protection is enabled for its generated deployment domains. Its project-specific `MESSAGING_ONLY_DEPLOYMENT=true` environment variable restricts that deployment to `/app/messages` and staff login; the existing EHR project does not set this variable and keeps its existing routes.

The new project currently has no deployments or domains. Its Ignored Build Step is temporarily configured to skip builds until the messaging-only middleware reaches GitHub and a staging EHR project is ready. Before the first preview, configure only staging Supabase credentials in this project; remove the Ignored Build Step hold after both prerequisites are met.

Before a deployment:

1. Create or identify a separate clinical staging Supabase project. The current connected account has no staging EHR project.
2. Apply the migration to staging only, after checking its project ID. Run the staff, clinic-boundary, attachment, forwarding, and search checks before promoting.
3. Add the messaging schema to the staging project's Supabase API exposed schemas. The application uses the schema selector; SQL grants alone do not expose a PostgREST schema.
4. Confirm the staging Storage bucket staff-message-images is private and that realtime publication includes messaging.messages and messaging.message_reactions.
5. Deploy a protected Vercel Preview connected to staging credentials, not the production clinical credentials.
6. Apply the reviewed migration to production and deploy only after explicit release approval.

Do not put Supabase service-role keys or message contents in logs.

## Acceptance checks

- Active staff can discover and join open channels within their clinic; private channels and group DMs remain invitation-only.
- A user without membership, a patient account, a deactivated staff account, and staff from another clinic cannot read messages or image objects.
- A chart link is listed only for a message member who has current access to that patient in the conversation's clinic.
- Forwarding makes independent, attributed copies in each recipient's one-to-one DM and does not grant source-channel access.
- Image uploads enforce the private bucket, allowed image MIME types, 10 MB per image, and five images per message. Partial failed uploads are removed.
- Search, unread counts, and @mention counts return only accessible conversations.
- Edits stop after 15 minutes. Deletes leave a marker and preserve prior text in version history.
- Archived channels are read-only and remain searchable for current members.

