'use strict';

function getSupabaseConfig() {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SECRET_KEY || '').trim();
  return { url, key };
}

function buildHeaders(key) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    Prefer: 'resolution=merge-duplicates,return=minimal',
  };
}

function isMemoryOnlyKey(keyName) {
  return String(keyName || '').startsWith('lid-mapping-');
}

async function fetchAllSessionRows(url, key, sessionId, logger) {
  const endpoint = `${url}/rest/v1/wa_sessions?session_id=eq.${encodeURIComponent(sessionId)}&select=key_name,data_json`;
  const res = await fetch(endpoint, {
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Range: '0-9999',
    },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Error leyendo wa_sessions (${res.status}): ${txt.slice(0, 160)}`);
  }
  const rows = await res.json();
  if (!Array.isArray(rows)) return [];
  if (logger) logger.info(`Sesión cargada desde Supabase (${rows.length} registros para "${sessionId}").`);
  return rows;
}

async function upsertSessionRows(url, key, sessionId, entries) {
  if (!entries.length) return;
  const now = new Date().toISOString();
  const payload = entries.map(([keyName, dataJson]) => ({
    session_id: sessionId,
    key_name: keyName,
    data_json: dataJson,
    updated_at: now,
  }));

  const endpoint = `${url}/rest/v1/wa_sessions?on_conflict=session_id,key_name`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: buildHeaders(key),
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Error guardando en wa_sessions (${res.status}): ${txt.slice(0, 160)}`);
  }
}

async function deleteSessionKeys(url, key, sessionId, keyNames) {
  if (!keyNames.length) return;
  const encodedList = keyNames.map((k) => `"${String(k).replace(/"/g, '')}"`).join(',');
  const endpoint = `${url}/rest/v1/wa_sessions?session_id=eq.${encodeURIComponent(sessionId)}&key_name=in.(${encodedList})`;
  const res = await fetch(endpoint, {
    method: 'DELETE',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: 'return=minimal',
    },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Error borrando claves en wa_sessions (${res.status}): ${txt.slice(0, 160)}`);
  }
}

async function clearSupabaseSession(sessionId = 'default') {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) return;
  const endpoint = `${url}/rest/v1/wa_sessions?session_id=eq.${encodeURIComponent(sessionId)}`;
  const res = await fetch(endpoint, {
    method: 'DELETE',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: 'return=minimal',
    },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Error limpiando sesión en Supabase (${res.status}): ${txt.slice(0, 160)}`);
  }
}

async function useSupabaseAuthState(baileys, options = {}) {
  const { initAuthCreds, BufferJSON, proto } = baileys;
  const sessionId = String(options.sessionId || process.env.WA_SESSION_ID || 'botstickers-wil').trim();
  const logger = options.logger || null;
  const { url, key } = getSupabaseConfig();

  if (!url || !key) {
    throw new Error('Falta configurar SUPABASE_URL o SUPABASE_SECRET_KEY para usar SupabaseAuthState.');
  }

  const serialize = (obj) => JSON.stringify(obj, BufferJSON.replacer);
  const deserialize = (str) => JSON.parse(str, BufferJSON.reviver);

  const keyCache = new Map();
  let creds = initAuthCreds();

  const rows = await fetchAllSessionRows(url, key, sessionId, logger);
  for (const row of rows) {
    if (row.key_name === 'creds') {
      try {
        creds = deserialize(row.data_json);
      } catch (e) {
        logger?.warn?.(`No se pudo parsear creds desde Supabase, se inicializan nuevas: ${e.message}`);
        creds = initAuthCreds();
      }
    } else if (row.key_name) {
      keyCache.set(row.key_name, row.data_json);
    }
  }

  const pendingUpserts = new Map();
  const pendingDeletes = new Set();
  let flushTimer = null;
  let flushChain = Promise.resolve();

  const flushNow = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const entries = Array.from(pendingUpserts.entries());
    const deletes = Array.from(pendingDeletes);
    pendingUpserts.clear();
    pendingDeletes.clear();

    if (!entries.length && !deletes.length) return flushChain;

    flushChain = flushChain
      .catch(() => {})
      .then(async () => {
        if (entries.length) {
          await upsertSessionRows(url, key, sessionId, entries);
        }
        if (deletes.length) {
          await deleteSessionKeys(url, key, sessionId, deletes);
        }
      })
      .catch((err) => {
        logger?.error?.(`Fallo al sincronizar sesión con Supabase: ${err?.message || err}`);
      });

    return flushChain;
  };

  const scheduleFlush = (delayMs = 150) => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushNow();
    }, delayMs);
  };

  const saveCreds = async () => {
    pendingUpserts.set('creds', serialize(creds));
    await flushNow();
  };

  const makeKeyName = (type, id) => `${type}-${id}`;

  const keys = {
    get: async (type, ids) => {
      const result = {};
      for (const id of ids) {
        const k = makeKeyName(type, id);
        let raw = pendingUpserts.get(k);
        if (raw === undefined && !pendingDeletes.has(k)) {
          raw = keyCache.get(k);
        }
        if (raw) {
          let value = deserialize(raw);
          if (type === 'app-state-sync-key' && value && proto?.Message?.AppStateSyncKeyData) {
            value = proto.Message.AppStateSyncKeyData.fromObject(value);
          }
          result[id] = value;
        }
      }
      return result;
    },
    set: async (data) => {
      let hasRemoteChanges = false;
      for (const category of Object.keys(data || {})) {
        const items = data[category] || {};
        for (const id of Object.keys(items)) {
          const k = makeKeyName(category, id);
          const val = items[id];
          const memoryOnly = isMemoryOnlyKey(k);

          if (val) {
            const serialized = serialize(val);
            keyCache.set(k, serialized);
            if (!memoryOnly) {
              pendingDeletes.delete(k);
              pendingUpserts.set(k, serialized);
              hasRemoteChanges = true;
            }
          } else {
            keyCache.delete(k);
            if (!memoryOnly) {
              pendingUpserts.delete(k);
              pendingDeletes.add(k);
              hasRemoteChanges = true;
            }
          }
        }
      }
      if (hasRemoteChanges) {
        scheduleFlush(150);
      }
    },
  };

  return {
    state: { creds, keys },
    saveCreds,
    flushSession: flushNow,
    clearSession: () => clearSupabaseSession(sessionId),
  };
}

module.exports = {
  useSupabaseAuthState,
  clearSupabaseSession,
};
