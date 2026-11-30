create index messaging_conversations_created_by on messaging.conversations(created_by);
create index messaging_attachments_uploaded_by on messaging.message_attachments(uploaded_by);
create index messaging_patient_links_linked_by on messaging.message_patient_links(linked_by);
create index messaging_patient_links_patient on messaging.message_patient_links(patient_id);
create index messaging_reactions_user on messaging.message_reactions(user_id);
create index messaging_versions_edited_by on messaging.message_versions(edited_by);
create index messaging_messages_deleted_by on messaging.messages(deleted_by);
create index messaging_messages_forwarded_from on messaging.messages(forwarded_from_message_id);

drop index if exists messaging.messaging_messages_parent;
create index messaging_messages_parent on messaging.messages(parent_message_id,conversation_id);
