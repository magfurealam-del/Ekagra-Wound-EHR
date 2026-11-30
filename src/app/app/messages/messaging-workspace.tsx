"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createBrowserClient } from "@/lib/supabase/browser";

type Client = NonNullable<ReturnType<typeof createBrowserClient>>;
type Clinic = { clinic_id: string; clinics: { id: string; name: string } | null };
type Conversation = { id: string; clinic_id: string; kind: "channel_open" | "channel_private" | "dm" | "group_dm"; name: string | null; description: string | null; created_by: string; updated_at: string; archived_at: string | null };
type Staff = { user_id: string; full_name: string; role: string };
type Member = Staff & { member_role: "owner" | "moderator" | "member" };
type Attachment = { id: string; storage_path: string; file_name: string; content_type: string; size_bytes: number; url?: string | null; message_id?: string };
type Message = { id: string; conversation_id: string; sender_id: string; body: string; parent_message_id: string | null; forwarded_source_name: string | null; forwarded_source_author: string | null; forwarded_source_created_at: string | null; edited_at: string | null; deleted_at: string | null; created_at: string; message_attachments?: Attachment[]; message_patient_links?: { patient_id: string }[] };
type SearchHit = { message_id: string; conversation_id: string; conversation_name: string; sender_id: string; sender_name: string; body: string; created_at: string };

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const REACTIONS = ["👍", "❤️", "✅", "👀", "🎉", "🙏"];
const roleLabel = (role: string) => role.replaceAll("_", " ");

function titleFor(conversation: Conversation, members: Member[], userId: string) {
  if (conversation.name) return (conversation.kind === "channel_private" ? "🔒 " : conversation.kind === "channel_open" ? "# " : "") + conversation.name;
  const others = members.filter((member) => member.user_id !== userId).map((member) => member.full_name);
  return others.join(", ") || "Direct message";
}

export function MessagingWorkspace({ currentUserId }: { currentUserId: string }) {
  const [client, setClient] = useState<Client | null>(null);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [clinicId, setClinicId] = useState("");
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [membersByConversation, setMembersByConversation] = useState<Record<string, Member[]>>({});
  const [staff, setStaff] = useState<Staff[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [reactions, setReactions] = useState<{ message_id: string; user_id: string; emoji: string }[]>([]);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [mentionUnread, setMentionUnread] = useState<Record<string, number>>({});
  const [status, setStatus] = useState("Loading staff messaging…");
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [patientIds, setPatientIds] = useState<string[]>([]);
  const [patientQuery, setPatientQuery] = useState("");
  const [patientResults, setPatientResults] = useState<{ patient_id: string; full_name: string; registration_no: string | null }[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchSender, setSearchSender] = useState("");
  const [searchAfter, setSearchAfter] = useState("");
  const [searchBefore, setSearchBefore] = useState("");
  const [searchResults, setSearchResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelPrivate, setNewChannelPrivate] = useState(false);
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [newDmOpen, setNewDmOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState("");
  const [groupStaff, setGroupStaff] = useState<string[]>([]);
  const [forwardMessage, setForwardMessage] = useState<Message | null>(null);
  const [forwardStaff, setForwardStaff] = useState<string[]>([]);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [threadRoot, setThreadRoot] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState("");
  const [historyByMessage, setHistoryByMessage] = useState<Record<string, { previous_body: string; changed_at: string }[]>>({});
  const [highlightId, setHighlightId] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const activeConversation = conversations.find((conversation) => conversation.id === selectedId) ?? null;
  const activeMembers = membersByConversation[selectedId] ?? [];
  const activeTitle = activeConversation ? titleFor(activeConversation, activeMembers, currentUserId) : "Choose a conversation";

  const activeMember = activeMembers.find((member) => member.user_id === currentUserId);
  const canManage = activeMember?.member_role === "owner" || activeMember?.member_role === "moderator";
  const topLevelMessages = messages.filter((message) => !message.parent_message_id || message.id === highlightId);
  const threadMessages = threadRoot ? messages.filter((message) => message.id === threadRoot || message.parent_message_id === threadRoot) : [];

  useEffect(() => { setClient(createBrowserClient()); }, []);

  const refreshConversationList = useCallback(async (db: Client, clinic: string) => {
    const result = await db.schema("messaging").from("conversations")
      .select("id,clinic_id,kind,name,description,created_by,updated_at,archived_at")
      .eq("clinic_id", clinic).order("updated_at", { ascending: false }).limit(200);
    if (result.error) { setStatus(result.error.message); return; }
    const rows = (result.data ?? []) as Conversation[];
    const membershipResult = await db.schema("messaging").from("conversation_members")
      .select("conversation_id,last_read_at").eq("user_id", currentUserId);
    const own = new Map((membershipResult.data ?? []).map((row) => [row.conversation_id as string, row.last_read_at as string]));
    const visible = rows.filter((row) => row.kind === "channel_open" || own.has(row.id));
    const pairs = await Promise.all(visible.map(async (row) => {
      const response = await db.schema("messaging").rpc("list_conversation_members", { p_conversation_id: row.id });
      return [row.id, (response.data ?? []) as Member[]] as const;
    }));
    setConversations(visible);
    setMembersByConversation(Object.fromEntries(pairs));
    const directory = await db.schema("messaging").rpc("list_staff", { p_clinic_id: clinic });
    setStaff((directory.data ?? []) as Staff[]);
    const counts = await Promise.all(visible.filter((row) => own.has(row.id)).map(async (row) => {
      const result = await db.schema("messaging").from("messages").select("id", { count: "exact", head: true })
        .eq("conversation_id", row.id).neq("sender_id", currentUserId).gt("created_at", own.get(row.id)!).is("deleted_at", null);
      return [row.id, result.count ?? 0] as const;
    }));
    setUnread(Object.fromEntries(counts));
    const mentions = await db.schema("messaging").rpc("unread_mention_counts");
    setMentionUnread(Object.fromEntries((mentions.data ?? []).map((row: { conversation_id: string; mention_count: number }) => [row.conversation_id, Number(row.mention_count)])));
    setSelectedId((current) => current && visible.some((row) => row.id === current) ? current : (visible.find((row) => own.has(row.id))?.id ?? ""));
    setStatus("");
  }, [currentUserId]);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    void (async () => {
      const response = await client.schema("identity").from("staff_clinic_memberships")
        .select("clinic_id,clinics(id,name)").eq("staff_id", currentUserId);
      if (cancelled) return;
      if (response.error) { setStatus(response.error.message); return; }
      const rows = (response.data ?? []) as unknown as Clinic[];
      setClinics(rows);
      if (rows.length) { setClinicId(rows[0].clinic_id); await refreshConversationList(client, rows[0].clinic_id); }
      else setStatus("No active clinic membership is available for this account.");
    })();
    return () => { cancelled = true; };
  }, [client, currentUserId, refreshConversationList]);

  useEffect(() => {
    if (client && clinicId) void refreshConversationList(client, clinicId);
  }, [client, clinicId, refreshConversationList]);

  useEffect(() => {
    if (!client || !clinicId) return;
    const inbox = client.channel("messaging-inbox-" + clinicId)
      .on("postgres_changes", { event: "INSERT", schema: "messaging", table: "messages" }, () => { void refreshConversationList(client, clinicId); })
      .on("postgres_changes", { event: "INSERT", schema: "messaging", table: "message_mentions", filter: "user_id=eq." + currentUserId }, () => { void refreshConversationList(client, clinicId); })
      .subscribe();
    return () => { void client.removeChannel(inbox); };
  }, [client, clinicId, currentUserId, refreshConversationList]);

  const loadMessages = useCallback(async (db: Client, conversationId: string, focusMessageId: string = "") => {
    const response = await db.schema("messaging").from("messages")
      .select("id,conversation_id,sender_id,body,parent_message_id,forwarded_source_name,forwarded_source_author,forwarded_source_created_at,edited_at,deleted_at,created_at")
      .eq("conversation_id", conversationId).order("created_at", { ascending: false }).limit(200);
    if (response.error) { setStatus(response.error.message); return; }
    const base = [...(response.data ?? [])].reverse() as Message[];
    if (focusMessageId && !base.some((message) => message.id === focusMessageId)) {

      const focused = await db.schema("messaging").from("messages").select("id,conversation_id,sender_id,body,parent_message_id,forwarded_source_name,forwarded_source_author,forwarded_source_created_at,edited_at,deleted_at,created_at").eq("id", focusMessageId).maybeSingle();
      if (focused.data) base.push(focused.data as Message);
    }
    base.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const ids = base.map((message) => message.id);
    const [attachmentRows, patientRows, reactionRows] = ids.length ? await Promise.all([
      db.schema("messaging").from("message_attachments").select("id,message_id,storage_path,file_name,content_type,size_bytes").in("message_id", ids),
      db.schema("messaging").from("message_patient_links").select("message_id,patient_id").in("message_id", ids),
      db.schema("messaging").from("message_reactions").select("message_id,user_id,emoji").in("message_id", ids),
    ]) : [{ data: [] }, { data: [] }, { data: [] }];
    const attachments = (attachmentRows.data ?? []) as (Attachment & { message_id: string })[];
    const signed = await Promise.all(attachments.map(async (item) => {
      const result = await db.storage.from("staff-message-images").createSignedUrl(item.storage_path, 900);
      return [item.id, result.data?.signedUrl ?? null] as const;
    }));
    const urls = Object.fromEntries(signed);
    setMessages(base.map((message) => ({
      ...message,
      message_attachments: attachments.filter((item) => item.message_id === message.id)
        .map((item) => ({ ...item, url: urls[item.id] })),
      message_patient_links: (patientRows.data ?? []).filter((item: { message_id: string }) => item.message_id === message.id) as { patient_id: string }[],
    })));
    setReactions((reactionRows.data ?? []) as { message_id: string; user_id: string; emoji: string }[]);
    const directory = await db.schema("messaging").rpc("list_conversation_members", { p_conversation_id: conversationId });
    setMembersByConversation((old) => ({ ...old, [conversationId]: (directory.data ?? []) as Member[] }));
    await db.schema("messaging").rpc("mark_read", { p_conversation_id: conversationId });
    setUnread((old) => ({ ...old, [conversationId]: 0 }));
    setMentionUnread((old) => ({ ...old, [conversationId]: 0 }));
    setStatus("");
  }, []);

  useEffect(() => {
    if (!client || !selectedId) { setMessages([]); return; }
    void loadMessages(client, selectedId, highlightId);
    const channel = client.channel("messaging-" + selectedId)
      .on("postgres_changes", { event: "*", schema: "messaging", table: "messages", filter: "conversation_id=eq." + selectedId }, () => { void loadMessages(client, selectedId); })
      .on("postgres_changes", { event: "*", schema: "messaging", table: "message_reactions" }, () => { void loadMessages(client, selectedId); })
      .subscribe();
    return () => { void client.removeChannel(channel); };
  }, [client, selectedId, highlightId, loadMessages]);

  useEffect(() => {
    if (!client || searchQuery.trim().length < 2) { setSearchResults([]); return; }
    const timer = window.setTimeout(async () => {
      setSearching(true);
      const response = await client.schema("messaging").rpc("search_messages", {
        p_query: searchQuery.trim(), p_sender_id: searchSender || null,
        p_after: searchAfter || null, p_before: searchBefore || null, p_limit: 30,
      });
      setSearching(false);
      if (response.error) { setStatus(response.error.message); return; }
      setSearchResults((response.data ?? []) as SearchHit[]);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [client, searchQuery, searchSender, searchAfter, searchBefore]);

  useEffect(() => {
    if (!client || !clinicId || patientQuery.trim().length < 2) { setPatientResults([]); return; }
    const timer = window.setTimeout(async () => {
      const response = await client.schema("messaging").rpc("list_accessible_patients", { p_clinic_id: clinicId, p_query: patientQuery.trim() });
      setPatientResults((response.data ?? []) as { patient_id: string; full_name: string; registration_no: string | null }[]);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [client, clinicId, patientQuery]);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages.length, selectedId, bottomRef]);

  async function selectConversation(id: string, highlight: string = "") {
    setSelectedId(id); setSearchQuery(""); setReplyTo(null); setThreadRoot(null); setHighlightId(highlight);
  }

  async function joinChannel(conversation: Conversation) {
    if (!client) return;
    setBusy(true);
    const response = await client.schema("messaging").rpc("join_open_channel", { p_conversation_id: conversation.id });
    if (response.error) setStatus(response.error.message);
    else { await refreshConversationList(client, conversation.clinic_id); await selectConversation(conversation.id); }
    setBusy(false);
  }

  async function createChannel(event: FormEvent) {
    event.preventDefault();
    if (!client || !clinicId) return;
    setBusy(true);

    const response = await client.schema("messaging").rpc("create_channel", { p_clinic_id: clinicId, p_name: newChannelName, p_private: newChannelPrivate, p_description: null });
    if (response.error) setStatus(response.error.message);
    else { setNewChannelName(""); setNewChannelOpen(false); await refreshConversationList(client, clinicId); await selectConversation(response.data as string); }
    setBusy(false);
  }

  async function startDm() {
    if (!client || !clinicId || !selectedStaff) return;
    setBusy(true);
    const response = await client.schema("messaging").rpc("get_or_create_dm", { p_clinic_id: clinicId, p_recipient_id: selectedStaff });
    if (response.error) setStatus(response.error.message);
    else { setNewDmOpen(false); setSelectedStaff(""); await refreshConversationList(client, clinicId); await selectConversation(response.data as string); }
    setBusy(false);
  }

  async function startGroupDm() {
    if (!client || !clinicId || groupStaff.length < 2) return;
    setBusy(true);
    const response = await client.schema("messaging").rpc("create_group_dm", { p_clinic_id: clinicId, p_member_ids: groupStaff });
    if (response.error) setStatus(response.error.message);
    else { setNewGroupOpen(false); setGroupStaff([]); await refreshConversationList(client, clinicId); await selectConversation(response.data as string); }
    setBusy(false);
  }

  async function inviteStaff(userId: string) {
    if (!client || !selectedId || !userId) return;
    const response = await client.schema("messaging").rpc("invite_member", { p_conversation_id: selectedId, p_user_id: userId });
    if (response.error) setStatus(response.error.message);
    else {
      const result = await client.schema("messaging").rpc("list_conversation_members", { p_conversation_id: selectedId });
      setMembersByConversation((old) => ({ ...old, [selectedId]: (result.data ?? []) as Member[] }));
    }
  }

  async function archiveChannel() {
    if (!client || !selectedId || !window.confirm("Archive this channel? Its messages will remain searchable to current members.")) return;
    const response = await client.schema("messaging").rpc("archive_channel", { p_conversation_id: selectedId });
    if (response.error) setStatus(response.error.message);
    else { await refreshConversationList(client, clinicId); setSelectedId(""); }
  }

  async function handleSend(event: FormEvent) {
    event.preventDefault();
    if (!client || !activeConversation || busy || activeConversation.archived_at) return;
    const attachments: { path: string; file_name: string; content_type: string; size_bytes: number }[] = [];
    const uploadedPaths: string[] = [];
    setBusy(true);
    try {
      for (const file of files) if (!IMAGE_TYPES.includes(file.type) || file.size > 10485760) throw new Error("Use JPEG, PNG, or WebP images up to 10 MB each.");
      if (files.length > 5) throw new Error("Attach up to five images per message.");
      for (const file of files) {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "image";
        const path = clinicId + "/" + activeConversation.id + "/" + currentUserId + "/" + crypto.randomUUID() + "/" + safeName;
        const result = await client.storage.from("staff-message-images").upload(path, file, { contentType: file.type, upsert: false });
        if (result.error) throw result.error;
        uploadedPaths.push(path);
        attachments.push({ path, file_name: safeName, content_type: file.type, size_bytes: file.size });
      }
      const response = await client.schema("messaging").rpc("send_message", {
        p_conversation_id: activeConversation.id, p_body: body, p_attachments: attachments,
        p_mention_ids: mentionIds, p_patient_ids: patientIds, p_parent_message_id: replyTo, p_client_message_id: crypto.randomUUID(),
      });
      if (response.error) throw response.error;
      setBody(""); setFiles([]); setMentionIds([]); setPatientIds([]); setReplyTo(null); setPatientQuery("");
      const input = document.getElementById("message-images") as HTMLInputElement | null;
      if (input) input.value = "";
      await loadMessages(client, activeConversation.id);
      await refreshConversationList(client, clinicId);
    } catch (error) {
      if (uploadedPaths.length) await client.storage.from("staff-message-images").remove(uploadedPaths);
      setStatus(error instanceof Error ? error.message : "Message could not be sent.");
    } finally { setBusy(false); }
  }

  async function sendForward(event: FormEvent) {
    event.preventDefault();
    if (!client || !forwardMessage || !forwardStaff.length) return;
    setBusy(true);
    const response = await client.schema("messaging").rpc("forward_message", { p_message_id: forwardMessage.id, p_recipient_ids: forwardStaff });
    if (response.error) setStatus(response.error.message);

    else { setForwardMessage(null); setForwardStaff([]); await refreshConversationList(client, clinicId); }
    setBusy(false);
  }

  async function react(messageId: string, emoji: string) {
    if (!client) return;
    const response = await client.schema("messaging").rpc("toggle_reaction", { p_message_id: messageId, p_emoji: emoji });
    if (response.error) setStatus(response.error.message);
  }

  async function editMessage(message: Message) {
    if (!client) return;
    const response = await client.schema("messaging").rpc("edit_message", { p_message_id: message.id, p_body: editBody });
    if (response.error) setStatus(response.error.message);
    else { setEditingId(null); await loadMessages(client, message.conversation_id); }
  }

  async function deleteMessage(message: Message) {
    if (!client || !window.confirm("Delete this message? The deleted marker and edit history will remain.")) return;
    const response = await client.schema("messaging").rpc("delete_message", { p_message_id: message.id });
    if (response.error) setStatus(response.error.message); else await loadMessages(client, message.conversation_id);
  }

  async function showHistory(message: Message) {
    if (!client) return;
    const response = await client.schema("messaging").from("message_versions").select("previous_body,changed_at").eq("message_id", message.id).order("changed_at", { ascending: false });
    if (response.error) setStatus(response.error.message);
    else setHistoryByMessage((old) => ({ ...old, [message.id]: (response.data ?? []) as { previous_body: string; changed_at: string }[] }));
  }

  function toggleSelected(id: string, selected: string[], setter: (value: string[]) => void) {
    setter(selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id]);
  }

  if (!client) return <div className="message-status">Supabase is not configured.</div>;

  return <section className="messaging-page">
    <header className="messages-heading">
      <div><p className="eyebrow">Staff workspace</p><h1>Messages</h1><p>Private team coordination for active staff.</p></div>
      <div className="messages-toolbar">
        {clinics.length > 1 && <select aria-label="Clinic" value={clinicId} onChange={(event) => setClinicId(event.target.value)}>{clinics.map((clinic) => <option key={clinic.clinic_id} value={clinic.clinic_id}>{clinic.clinics?.name ?? "Clinic"}</option>)}</select>}
        <button className="message-action" onClick={() => setNewChannelOpen((value) => !value)}>＋ Channel</button>
        <button className="message-action" onClick={() => setNewDmOpen((value) => !value)}>＋ Message</button>
        <button className="message-action secondary" onClick={() => setNewGroupOpen((value) => !value)}>＋ Group DM</button>
      </div>
    </header>
    {status && <div className="message-status" role="status">{status}</div>}
    {(newChannelOpen || newDmOpen || newGroupOpen) && <div className="message-create-panel">
      {newChannelOpen && <form onSubmit={createChannel} className="message-create-form">
        <strong>Create a channel</strong><input required maxLength={80} value={newChannelName} onChange={(event) => setNewChannelName(event.target.value)} placeholder="Channel name" />
        <label><input type="checkbox" checked={newChannelPrivate} onChange={(event) => setNewChannelPrivate(event.target.checked)} /> Invitation-only private channel</label>
        <button className="message-action" disabled={busy}>Create</button>
      </form>}
      {newDmOpen && <div className="message-create-form"><strong>Start a direct message</strong>
        <select value={selectedStaff} onChange={(event) => setSelectedStaff(event.target.value)}><option value="">Select a staff member</option>{staff.filter((person) => person.user_id !== currentUserId).map((person) => <option key={person.user_id} value={person.user_id}>{person.full_name} · {roleLabel(person.role)}</option>)}</select>
        <button className="message-action" disabled={busy || !selectedStaff} onClick={() => void startDm()}>Open DM</button>
      </div>}
      {newGroupOpen && <div className="message-create-form"><strong>Start a group DM</strong><div className="staff-check-list">{staff.filter((person) => person.user_id !== currentUserId).map((person) => <label key={person.user_id}><input type="checkbox" checked={groupStaff.includes(person.user_id)} onChange={() => toggleSelected(person.user_id, groupStaff, setGroupStaff)} />{person.full_name}</label>)}</div>
        <button className="message-action" disabled={busy || groupStaff.length < 2} onClick={() => void startGroupDm()}>Create group DM</button>
      </div>}
    </div>}
    <div className="message-layout">
      <aside className="message-sidebar">
        <label className="message-search"><span>⌕</span><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search messages" /></label>
        <div className="message-search-filters">
          <select aria-label="Filter search by sender" value={searchSender} onChange={(event) => setSearchSender(event.target.value)}><option value="">All senders</option>{staff.map((person) => <option key={person.user_id} value={person.user_id}>{person.full_name}</option>)}</select>
          <label>From<input aria-label="Search after date" type="date" value={searchAfter} onChange={(event) => setSearchAfter(event.target.value)} /></label>
          <label>To<input aria-label="Search through date" type="date" value={searchBefore} onChange={(event) => setSearchBefore(event.target.value)} /></label>
        </div>

        {searchQuery.trim().length >= 2 && <div className="message-search-results"><small>{searching ? "Searching…" : searchResults.length + " results"}</small>
          {searchResults.map((hit) => <button key={hit.message_id} onClick={() => { setHighlightId(hit.message_id); void selectConversation(hit.conversation_id, hit.message_id); }}>
            <strong>{hit.conversation_name}</strong><small>{hit.sender_name} · {new Date(hit.created_at).toLocaleString()}</small><span>{hit.body || "Image or chart link"}</span>
          </button>)}
        </div>}
        <div className="message-section-label">Channels</div>
        {conversations.filter((conversation) => conversation.kind.startsWith("channel_")).map((conversation) => {
          const joined = Boolean((membersByConversation[conversation.id] ?? []).some((member) => member.user_id === currentUserId));
          return <div className={"conversation-item " + (selectedId === conversation.id ? "selected" : "")} key={conversation.id}>
            <button onClick={() => joined ? void selectConversation(conversation.id) : void joinChannel(conversation)}>
              <span>{titleFor(conversation, membersByConversation[conversation.id] ?? [], currentUserId)}</span>
              <small>{joined ? (conversation.archived_at ? "Archived · read only" : "") : "Join open channel"}</small>
            </button>
            {!!mentionUnread[conversation.id] && <b className="unread-pill">@{mentionUnread[conversation.id]}</b>}{!!unread[conversation.id] && <b className="unread-pill">{unread[conversation.id]}</b>}
          </div>;
        })}
        <div className="message-section-label">Direct messages</div>
        {conversations.filter((conversation) => conversation.kind === "dm" || conversation.kind === "group_dm").map((conversation) => <button className={"conversation-item " + (selectedId === conversation.id ? "selected" : "")} key={conversation.id} onClick={() => void selectConversation(conversation.id)}>
          <span>{titleFor(conversation, membersByConversation[conversation.id] ?? [], currentUserId)}</span>{!!unread[conversation.id] && <b className="unread-pill">{unread[conversation.id]}</b>}
        </button>)}
        {!conversations.length && !status && <p className="message-empty-sidebar">Create a channel or start a conversation.</p>}
      </aside>
      <main className="message-main">
        {activeConversation ? <>
          <div className="conversation-header"><div><small>{activeConversation.kind.replaceAll("_", " ")}</small><h2>{activeTitle}</h2><span>{activeMembers.length} staff members · {activeConversation.archived_at ? "Read only" : "Staff only"}</span></div>
            <div className="conversation-controls">
              {canManage && (activeConversation.kind === "channel_private" || activeConversation.kind === "group_dm") && !activeConversation.archived_at && <select aria-label="Invite staff" defaultValue="" onChange={(event) => { void inviteStaff(event.target.value); event.target.value = ""; }}><option value="">＋ Invite</option>{staff.filter((person) => !activeMembers.some((member) => member.user_id === person.user_id)).map((person) => <option key={person.user_id} value={person.user_id}>{person.full_name}</option>)}</select>}
              {canManage && activeConversation.kind.startsWith("channel_") && !activeConversation.archived_at && <button onClick={() => void archiveChannel()}>Archive</button>}
            </div>
          </div>
          <div className="message-stream">
            {!topLevelMessages.length && <div className="message-welcome"><b>Start the conversation</b><span>Messages are visible only to active staff who belong to this conversation.</span></div>}
            {topLevelMessages.map((message) => {
              const author = staff.find((person) => person.user_id === message.sender_id)?.full_name ?? "Former staff";
              const messageReactions = reactions.filter((reaction) => reaction.message_id === message.id);
              const replies = messages.filter((candidate) => candidate.parent_message_id === message.id);
              return <article className={"message-card " + (highlightId === message.id ? "message-highlight" : "")} id={"message-" + message.id} key={message.id}>
                <div className="message-avatar">{author.split(" ").map((part) => part[0]).slice(0, 2).join("")}</div>
                <div className="message-content">
                  <div className="message-meta"><strong>{author}</strong><small>{new Date(message.created_at).toLocaleString()}{message.edited_at ? " · edited" : ""}</small></div>
                  {message.forwarded_source_name && <div className="forwarded-context">Forwarded from <b>{message.forwarded_source_name}</b> · originally by {message.forwarded_source_author ?? "staff"} on {message.forwarded_source_created_at ? new Date(message.forwarded_source_created_at).toLocaleString() : ""}</div>}

                  {message.deleted_at ? <p className="deleted-message">This message was deleted.</p> : <>
                    {message.body && <p className="message-body">{message.body}</p>}
                    {!!message.message_attachments?.length && <div className="message-images">{message.message_attachments.map((attachment) => attachment.url ? <a key={attachment.id} href={attachment.url} target="_blank" rel="noreferrer"><img src={attachment.url} alt={attachment.file_name} /><small>{attachment.file_name}</small></a> : <span key={attachment.id}>Image unavailable</span>)}</div>}
                    {!!message.message_patient_links?.length && <div className="patient-link-chips">{message.message_patient_links.map((link) => <a key={link.patient_id} href={"/app/patients/" + link.patient_id}>↗ Open linked patient chart</a>)}</div>}
                  </>}
                  <div className="message-actions">
                    {!activeConversation.archived_at && REACTIONS.map((emoji) => {
                      const count = messageReactions.filter((reaction) => reaction.emoji === emoji).length;
                      const mine = messageReactions.some((reaction) => reaction.emoji === emoji && reaction.user_id === currentUserId);
                      return <button className={mine ? "reaction-active" : ""} key={emoji} onClick={() => void react(message.id, emoji)}>{emoji}{count ? " " + count : ""}</button>;
                    })}
                    {!message.deleted_at && !activeConversation.archived_at && <button onClick={() => { setReplyTo(message.id); setThreadRoot(message.id); }}>Reply{replies.length ? " · " + replies.length : ""}</button>}
                    {!message.deleted_at && <button onClick={() => { setForwardMessage(message); setForwardStaff([]); }}>Forward</button>}
                    {message.sender_id === currentUserId && !message.deleted_at && !activeConversation.archived_at && new Date(message.created_at).getTime() > Date.now() - 900000 && <button onClick={() => { setEditingId(message.id); setEditBody(message.body); }}>Edit</button>}
                    {message.sender_id === currentUserId && !message.deleted_at && !activeConversation.archived_at && <button onClick={() => void deleteMessage(message)}>Delete</button>}
                    {message.edited_at && <button onClick={() => void showHistory(message)}>History</button>}
                  </div>
                  {!!historyByMessage[message.id]?.length && <div className="message-history">{historyByMessage[message.id].map((version, index) => <p key={message.id + "-" + index}><small>{new Date(version.changed_at).toLocaleString()}</small>{version.previous_body}</p>)}</div>}
                  {editingId === message.id && <div className="message-edit"><textarea value={editBody} onChange={(event) => setEditBody(event.target.value)} maxLength={10000} /><button onClick={() => void editMessage(message)}>Save edit</button><button onClick={() => setEditingId(null)}>Cancel</button></div>}
                  {!!replies.length && <button className="thread-link" onClick={() => { setThreadRoot(message.id); setReplyTo(message.id); }}>{replies.length} {replies.length === 1 ? "reply" : "replies"} · View thread</button>}
                </div>
              </article>;
            })}
            <div ref={bottomRef} />
          </div>
          {threadRoot && <div className="thread-panel"><div><strong>Thread</strong><button onClick={() => { setThreadRoot(null); setReplyTo(null); }}>×</button></div>
            {threadMessages.map((message) => <p key={message.id}><b>{staff.find((person) => person.user_id === message.sender_id)?.full_name ?? "Former staff"}</b> {message.body || (message.deleted_at ? "Deleted message" : "Image")}</p>)}
          </div>}
          {!activeConversation.archived_at && <form className="message-composer" onSubmit={handleSend}>
            {replyTo && <div className="composer-context">Replying in thread <button type="button" onClick={() => { setReplyTo(null); setThreadRoot(null); }}>Cancel</button></div>}
            <textarea value={body} onChange={(event) => setBody(event.target.value)} maxLength={10000} placeholder={replyTo ? "Reply to this thread…" : "Message " + activeTitle} />
            <div className="composer-tools">
              <label className="attach-button" htmlFor="message-images">＋ Image</label><input id="message-images" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(event) => setFiles(Array.from(event.target.files ?? []))} />
              <details><summary>@ Mention</summary><div className="composer-popover">{activeMembers.filter((member) => member.user_id !== currentUserId).map((member) => <label key={member.user_id}><input type="checkbox" checked={mentionIds.includes(member.user_id)} onChange={() => toggleSelected(member.user_id, mentionIds, setMentionIds)} />{member.full_name}</label>)}</div></details>

              <details><summary>Patient link</summary><div className="composer-popover"><input value={patientQuery} onChange={(event) => setPatientQuery(event.target.value)} placeholder="Search accessible charts" />{patientResults.map((patient) => <button type="button" key={patient.patient_id} onClick={() => { setPatientIds((old) => old.includes(patient.patient_id) ? old : [...old, patient.patient_id]); setPatientQuery(""); setPatientResults([]); }}>{patient.full_name} · {patient.registration_no ?? "Chart"}</button>)}</div></details>
              <span className="composer-count">{body.length}/10000 · {files.length}/5 images</span><button className="message-send" disabled={busy || (!body.trim() && !files.length && !patientIds.length)}>{busy ? "Sending…" : "Send"}</button>
            </div>
            {!!files.length && <div className="file-preview">{files.map((file, index) => <span key={file.name + "-" + index}>{file.name}<button type="button" onClick={() => setFiles((old) => old.filter((_, itemIndex) => itemIndex !== index))}>×</button></span>)}</div>}
            {!!patientIds.length && <div className="file-preview">Linked charts: {patientIds.length}<button type="button" onClick={() => setPatientIds([])}>Clear</button></div>}
          </form>}
        </> : <div className="no-conversation"><div>✉</div><h2>Select a conversation</h2><p>Choose a channel, or start a direct or group message with clinic staff.</p></div>}
      </main>
    </div>
    {forwardMessage && <div className="modal-backdrop"><form className="message-modal" onSubmit={sendForward}><button type="button" className="modal-close" onClick={() => setForwardMessage(null)}>×</button><h2>Forward message</h2><p>Each recipient receives a separate DM copy with source attribution.</p><div className="staff-check-list">{staff.filter((person) => person.user_id !== currentUserId).map((person) => <label key={person.user_id}><input type="checkbox" checked={forwardStaff.includes(person.user_id)} onChange={() => toggleSelected(person.user_id, forwardStaff, setForwardStaff)} />{person.full_name} · {roleLabel(person.role)}</label>)}</div><button className="message-action" disabled={busy || !forwardStaff.length}>Forward to {forwardStaff.length || "…"}</button></form></div>}
  </section>;
}


