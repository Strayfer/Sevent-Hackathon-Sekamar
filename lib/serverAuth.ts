import { createClient } from "@supabase/supabase-js";

export interface AuthenticatedApiUser {
  id: string;
  email: string;
}

/**
 * Verifies a Supabase Auth Bearer JWT server-side using the public anon key (never service-role).
 * Returns the authenticated user or null if missing/invalid.
 */
export async function verifyBearerUser(req: Request): Promise<AuthenticatedApiUser | null> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) return null;

  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim();
  if (!token) return null;

  try {
    const client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return null;
    return { id: data.user.id, email: data.user.email ?? "" };
  } catch {
    return null;
  }
}
