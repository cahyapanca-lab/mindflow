import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const cloudReady = Boolean(supabaseUrl && supabaseAnonKey);
export const supabase = cloudReady
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    })
  : null;

export async function ensureAnonymousCloudUser() {
  if (!supabase) throw new Error("Cloud belum dikonfigurasi.");
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (sessionData?.session?.user) return sessionData.session.user;

  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  return data?.user ?? null;
}

export async function getCloudUser() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getUser();
  if (error && error.name !== "AuthSessionMissingError") throw error;
  return data?.user ?? null;
}

export async function sendCloudMagicLink(email) {
  if (!supabase) throw new Error("Cloud belum dikonfigurasi. Tambahkan VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY di Vercel.");
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true }
  });
  if (error) throw error;
}

export async function signInOrCreate(email, password, createAccount = false) {
  if (!supabase) throw new Error("Cloud belum dikonfigurasi. Tambahkan VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY di Vercel.");
  const result = createAccount
    ? await supabase.auth.signUp({ email, password })
    : await supabase.auth.signInWithPassword({ email, password });
  if (result.error) throw result.error;
  return result.data;
}

export async function signOutCloud() {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function syncWorkspace(workspace) {
  if (!supabase) throw new Error("Cloud belum dikonfigurasi.");
  const user = await getCloudUser();
  if (!user) throw new Error("Masuk ke akun MindFlow terlebih dahulu.");

  const { data: remoteRows, error: readError } = await supabase
    .from("mindflow_maps")
    .select("map_id,payload,updated_at")
    .eq("owner_id", user.id);
  if (readError) throw readError;

  const localMaps = Array.isArray(workspace.maps) ? workspace.maps : [];
  const localDeleted = Array.isArray(workspace.deletedMaps) ? workspace.deletedMaps : [];
  const deletedById = new Map(localDeleted.map(item => [item.id, item]));
  const remoteById = new Map((remoteRows || []).map(row => [row.map_id, row]));
  const merged = new Map(localMaps.map(map => [map.id, map]));
  const toUpload = [];

  // Tombstone disimpan sebagai payload khusus di tabel yang sama, sehingga
  // tidak memerlukan perubahan skema database dan penghapusan ikut tersinkron.
  for (const row of remoteRows || []) {
    const remoteMap = row.payload || {};
    const remoteTime = new Date(row.updated_at).getTime() || 0;
    if (remoteMap.__mindflowDeleted === true) {
      const local = merged.get(row.map_id);
      if (!local || remoteTime >= Number(local.updatedAt || 0)) {
        merged.delete(row.map_id);
        const existing = deletedById.get(row.map_id);
        if (!existing || remoteTime > Number(existing.deletedAt || 0)) {
          deletedById.set(row.map_id, { id: row.map_id, deletedAt: remoteTime || Date.now() });
        }
      } else {
        toUpload.push(local);
      }
      continue;
    }

    const local = merged.get(row.map_id);
    const tombstone = deletedById.get(row.map_id);
    if (tombstone && Number(tombstone.deletedAt || 0) >= remoteTime) {
      merged.delete(row.map_id);
      continue;
    }
    if (!local || remoteTime > Number(local.updatedAt || 0)) {
      merged.set(row.map_id, { ...remoteMap, id: row.map_id, updatedAt: remoteTime });
    } else {
      toUpload.push(local);
    }
  }

  for (const local of localMaps) {
    if (!remoteById.has(local.id) && !deletedById.has(local.id)) toUpload.push(local);
  }

  const rowsById = new Map();
  for (const map of toUpload) rowsById.set(map.id, {
    owner_id: user.id,
    map_id: map.id,
    payload: map,
    updated_at: new Date(Number(map.updatedAt) || Date.now()).toISOString()
  });
  for (const item of deletedById.values()) {
    const remote = remoteById.get(item.id);
    const remoteTime = remote ? new Date(remote.updated_at).getTime() || 0 : 0;
    // Upload a tombstone only when it is newer than the remote row.
    // An old local deletion marker must never overwrite a newer restored/edited map.
    if (!remote || Number(item.deletedAt || 0) > remoteTime) {
      rowsById.set(item.id, {
        owner_id: user.id,
        map_id: item.id,
        payload: { __mindflowDeleted: true, id: item.id },
        updated_at: new Date(Number(item.deletedAt) || Date.now()).toISOString()
      });
    }
  }

  if (rowsById.size) {
    const { error } = await supabase.from("mindflow_maps").upsert([...rowsById.values()], { onConflict: "owner_id,map_id" });
    if (error) throw error;
  }

  return {
    ...workspace,
    maps: [...merged.values()].sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)),
    deletedMaps: [...deletedById.values()]
  };
}
