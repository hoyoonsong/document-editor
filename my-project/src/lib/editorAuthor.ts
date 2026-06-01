import type { User } from "@supabase/supabase-js";
import type { Database } from "../types/database";

type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

function nameFromUserMetadata(user: User | null | undefined): string | null {
  if (!user) return null;
  const meta = user.user_metadata as Record<string, unknown>;
  const raw =
    typeof meta.full_name === "string"
      ? meta.full_name
      : typeof meta.name === "string"
        ? meta.name
        : null;
  const trimmed = raw?.trim();
  return trimmed || null;
}

/** Display name stamped on new comments, replies, and track-change suggestions. */
export function editorAuthorDisplayName(
  profile: Pick<ProfileRow, "full_name" | "email"> | null | undefined,
  user: User | null | undefined,
): string {
  const fromProfile = profile?.full_name?.trim();
  if (fromProfile) return fromProfile;

  const fromMeta = nameFromUserMetadata(user);
  if (fromMeta) return fromMeta;

  const email = profile?.email ?? user?.email ?? null;
  if (email) {
    const local = email.split("@")[0]?.trim();
    if (local) return local;
  }

  return "User";
}
