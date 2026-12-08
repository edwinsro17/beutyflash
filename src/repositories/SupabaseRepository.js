/**
 * PATRÓN DE DISEÑO: REPOSITORY
 * Encapsula todas las operaciones REST contra Supabase para desacoplar la red de la UI.
 * Incluye timeout de red, parseo seguro de respuestas vacías (204) y cabecera Authorization estándar.
 */
import { SUPABASE_URL, getSupabaseHeaders } from '../config/supabaseConfig';

const DEFAULT_TIMEOUT_MS = 12000;
let serverClockOffsetMs = 0;

/**
 * Retorna la marca de tiempo actual ajustada al reloj del servidor Supabase
 * usando la cabecera HTTP `Date` de las respuestas REST (evita desfase entre dispositivos).
 */
export function getSupabaseServerNowMs() {
  return Date.now() + serverClockOffsetMs;
}

function captureServerClockOffset(res) {
  try {
    const dateHeader = res?.headers?.get?.('date') || res?.headers?.get?.('Date');
    if (dateHeader) {
      const serverMs = Date.parse(dateHeader);
      if (Number.isFinite(serverMs)) {
        serverClockOffsetMs = serverMs - Date.now();
      }
    }
  } catch (_e) {}
}

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    captureServerClockOffset(res);
    return res;
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error(
        'La conexión tardó demasiado en responder. Verifica tu internet e inténtalo de nuevo.'
      );
      timeoutErr.code = 'NETWORK_TIMEOUT';
      timeoutErr.isNetworkError = true;
      throw timeoutErr;
    }
    const netErr = new Error(
      err?.message || 'No fue posible conectar con el servidor. Verifica tu conexión a internet.'
    );
    netErr.code = 'NETWORK_ERROR';
    netErr.isNetworkError = true;
    throw netErr;
  } finally {
    clearTimeout(timer);
  }
}

async function parseResponseSafely(res, fallbackLabel) {
  const txt = await res.text().catch(() => '');
  let parsed = null;
  if (txt) {
    try {
      parsed = JSON.parse(txt);
    } catch (_e) {
      parsed = null;
    }
  }
  if (!res.ok) {
    const rawMsg =
      parsed?.message ||
      parsed?.error_description ||
      parsed?.details ||
      parsed?.hint ||
      (txt && !txt.trim().startsWith('<') ? txt : '') ||
      `${fallbackLabel} (HTTP ${res.status})`;
    const err = new Error(rawMsg);
    err.status = res.status;
    err.code = parsed?.code || `HTTP_${res.status}`;
    err.details = parsed?.details || null;
    throw err;
  }
  return parsed;
}

export class SupabaseRepository {
  static async select(table, queryString = 'select=*') {
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}?${queryString}`, {
      method: 'GET',
      headers: getSupabaseHeaders(),
    });
    const data = await parseResponseSafely(res, `Error consultando ${table}`);
    return data ?? [];
  }

  static async insert(table, payload, upsertConflict = null) {
    const suffix = upsertConflict ? `?on_conflict=${upsertConflict}` : '';
    const headers = upsertConflict
      ? getSupabaseHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' })
      : getSupabaseHeaders();

    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}${suffix}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    return await parseResponseSafely(res, `Error guardando en ${table}`);
  }

  static async insertIgnore(table, payload, conflictColumn = null) {
    const suffix = conflictColumn ? `?on_conflict=${conflictColumn}` : '';
    const headers = getSupabaseHeaders({
      Prefer: 'resolution=ignore-duplicates,return=representation',
    });
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}${suffix}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    return await parseResponseSafely(res, `Error inicializando en ${table}`);
  }

  static async rpc(fnName, params = {}) {
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: getSupabaseHeaders(),
      body: JSON.stringify(params || {}),
    });
    return await parseResponseSafely(res, `Error ejecutando RPC ${fnName}`);
  }

  static async patch(table, filterQuery, payload) {
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}?${filterQuery}`, {
      method: 'PATCH',
      headers: getSupabaseHeaders(),
      body: JSON.stringify(payload),
    });
    const data = await parseResponseSafely(res, `Error actualizando ${table}`);
    return data ?? [];
  }

  static async delete(table, filterQuery) {
    const res = await fetchWithTimeout(`${SUPABASE_URL}/rest/v1/${table}?${filterQuery}`, {
      method: 'DELETE',
      headers: getSupabaseHeaders(),
    });
    const data = await parseResponseSafely(res, `Error eliminando en ${table}`);
    return data ?? [];
  }
}
