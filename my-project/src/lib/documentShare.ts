import { supabase } from "./supabaseClient";

export type LinkAccess = "restricted" | "link_view" | "link_edit";
export type MemberRole = "viewer" | "commenter" | "editor";
export type DocumentAccessRole =
  | "owner"
  | "editor"
  | "commenter"
  | "viewer";

export type ProfileSearchResult = {
  id: string;
  email: string | null;
  fullName: string | null;
};

export type DocumentMemberRow = {
  memberId: string | null;
  userId: string;
  role: MemberRole;
  email: string | null;
  fullName: string | null;
  createdAt: string;
  isOwner?: boolean;
};

export type DocumentSharingState = {
  linkAccess: LinkAccess;
  shareCode: string | null;
  ownerId: string;
  members: DocumentMemberRow[];
};

export function buildDocumentShareUrl(shareCode: string): string {
  const base =
    typeof window !== "undefined" ? window.location.origin : "";
  return `${base}/d/${shareCode}`;
}

export async function resolveDocumentShareCode(
  shareCode: string,
): Promise<string> {
  const { data, error } = await supabase.rpc("resolve_document_share_code", {
    p_share_code: shareCode,
  });
  if (error) throw new Error(error.message);
  if (typeof data !== "string") throw new Error("Document not found");
  return data;
}

export async function fetchDocumentSharing(
  documentId: string,
): Promise<DocumentSharingState> {
  const { data: doc, error: docErr } = await supabase
    .from("documents")
    .select("owner_id, link_access, share_code")
    .eq("id", documentId)
    .maybeSingle();
  if (docErr || !doc) throw new Error(docErr?.message ?? "Document not found");

  const { data: membersRaw, error: memErr } = await supabase.rpc(
    "list_document_members",
    { p_document_id: documentId },
  );
  if (memErr) throw new Error(memErr.message);

  const { data: ownerProfile } = await supabase
    .from("profiles")
    .select("email, full_name")
    .eq("id", doc.owner_id)
    .maybeSingle();

  const members: DocumentMemberRow[] = [
    {
      memberId: null,
      userId: doc.owner_id,
      role: "editor",
      email: ownerProfile?.email ?? null,
      fullName: ownerProfile?.full_name ?? null,
      createdAt: "",
      isOwner: true,
    },
  ];

  for (const row of (membersRaw ?? []) as {
    member_id: string;
    user_id: string;
    role: MemberRole;
    email: string | null;
    full_name: string | null;
    created_at: string;
  }[]) {
    if (row.user_id === doc.owner_id) continue;
    members.push({
      memberId: row.member_id,
      userId: row.user_id,
      role: row.role,
      email: row.email,
      fullName: row.full_name,
      createdAt: row.created_at,
    });
  }

  return {
    linkAccess: (doc.link_access as LinkAccess) ?? "restricted",
    shareCode: doc.share_code,
    ownerId: doc.owner_id,
    members,
  };
}

export async function inviteDocumentMember(
  documentId: string,
  email: string,
  role: MemberRole,
): Promise<void> {
  const { error } = await supabase.rpc("invite_document_member", {
    p_document_id: documentId,
    p_email: email.trim(),
    p_role: role,
  });
  if (error) throw new Error(error.message);
}

export async function removeDocumentMember(
  documentId: string,
  userId: string,
): Promise<void> {
  const { error } = await supabase.rpc("remove_document_member", {
    p_document_id: documentId,
    p_member_user_id: userId,
  });
  if (error) throw new Error(error.message);
}

export async function updateDocumentLinkAccess(
  documentId: string,
  linkAccess: LinkAccess,
): Promise<{ linkAccess: LinkAccess; shareCode: string }> {
  const { data, error } = await supabase.rpc("update_document_sharing", {
    p_document_id: documentId,
    p_link_access: linkAccess,
  });
  if (error) throw new Error(error.message);
  const o = data as { link_access?: string; share_code?: string } | null;
  return {
    linkAccess: (o?.link_access as LinkAccess) ?? linkAccess,
    shareCode: o?.share_code ?? "",
  };
}

export async function resolveDocumentAccessRole(
  documentId: string,
  userId: string,
  ownerId: string,
  linkAccess: LinkAccess,
): Promise<DocumentAccessRole> {
  if (String(ownerId) === String(userId)) return "owner";

  const { data: member } = await supabase
    .from("document_members")
    .select("role")
    .eq("document_id", documentId)
    .eq("user_id", userId)
    .maybeSingle();

  if (member?.role === "editor") return "editor";
  if (member?.role === "commenter") return "commenter";
  if (member?.role === "viewer") return "viewer";

  if (linkAccess === "link_edit") return "editor";
  if (linkAccess === "link_view") return "viewer";

  return "viewer";
}

export function canEditDocument(role: DocumentAccessRole): boolean {
  return role === "owner" || role === "editor";
}

/** Commenters sync suggestions via body JSON; viewers cannot write. */
export function canSyncDocumentContent(role: DocumentAccessRole): boolean {
  return role === "owner" || role === "editor" || role === "commenter";
}

export async function searchProfilesForShare(
  query: string,
  limit = 8,
): Promise<ProfileSearchResult[]> {
  const q = query.trim();
  if (q.length < 1) return [];

  const { data, error } = await supabase.rpc("search_profiles_for_share", {
    p_query: q,
    p_limit: limit,
  });
  if (error) throw new Error(error.message);

  return ((data ?? []) as {
    id: string;
    email: string | null;
    full_name: string | null;
  }[]).map((row) => ({
    id: row.id,
    email: row.email,
    fullName: row.full_name,
  }));
}
