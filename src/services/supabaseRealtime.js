/**
 * Archivo: src/services/supabaseRealtime.js
 * Cliente liviano y nativo de Supabase Realtime (Phoenix Channels sobre WebSocket estándar)
 * 100% compatible con Expo Go sin dependencias externas adicionales.
 * Permite suscribirse en tiempo real a eventos `postgres_changes` de una tabla/filtro
 * (por ejemplo, actualizaciones del cronómetro de `solicitudes_uber`).
 */

import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config/supabaseConfig';

function buildRealtimeWsUrl() {
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return null;
  const wsBase = SUPABASE_URL.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(
    SUPABASE_PUBLISHABLE_KEY
  )}&vsn=1.0.0`;
}

/**
 * Suscribe a cambios `UPDATE` de `public.solicitudes_uber` filtrados por `codigo_reserva`.
 * @param {string} codigoReserva
 * @param {(record: object) => void} onRecordUpdate
 * @param {(status: string) => void} [onStatusChange]
 * @returns {() => void} Función para cerrar y limpiar la suscripción
 */
export function subscribeBookingTimerRealtime(codigoReserva, onRecordUpdate, onStatusChange) {
  if (!codigoReserva || typeof WebSocket === 'undefined') {
    return () => {};
  }

  const wsUrl = buildRealtimeWsUrl();
  if (!wsUrl) return () => {};

  let ws = null;
  let closedByCaller = false;
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let refCounter = 1;
  let reconnectAttempt = 0;

  const topic = `realtime:public:solicitudes_uber:${codigoReserva}`;

  const clearTimers = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = () => {
    if (closedByCaller) return;
    clearTimers();

    try {
      ws = new WebSocket(wsUrl);
    } catch (_err) {
      if (onStatusChange) onStatusChange('ERROR');
      return;
    }

    ws.onopen = () => {
      reconnectAttempt = 0;
      if (onStatusChange) onStatusChange('CONNECTED');

      const joinMsg = {
        topic,
        event: 'phx_join',
        payload: {
          config: {
            broadcast: { self: false },
            presence: { key: '' },
            postgres_changes: [
              {
                event: 'UPDATE',
                schema: 'public',
                table: 'solicitudes_uber',
                filter: `codigo_reserva=eq.${codigoReserva}`,
              },
            ],
          },
          access_token: SUPABASE_PUBLISHABLE_KEY,
        },
        ref: String(refCounter++),
      };

      try {
        ws.send(JSON.stringify(joinMsg));
      } catch (_e) {}

      heartbeatTimer = setInterval(() => {
        if (ws && ws.readyState === 1) {
          try {
            ws.send(
              JSON.stringify({
                topic: 'phoenix',
                event: 'heartbeat',
                payload: {},
                ref: String(refCounter++),
              })
            );
          } catch (_e) {}
        }
      }, 25000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg?.event === 'phx_reply' && msg?.topic === topic && msg?.payload?.status === 'ok') {
          if (onStatusChange) onStatusChange('SUBSCRIBED');
          return;
        }
        if (msg?.event === 'postgres_changes' && msg?.payload) {
          const record = msg.payload?.data?.record || msg.payload?.record || null;
          if (record && onRecordUpdate) {
            onRecordUpdate(record);
          }
        }
      } catch (_e) {}
    };

    ws.onerror = () => {
      if (onStatusChange) onStatusChange('ERROR');
    };

    ws.onclose = () => {
      clearTimers();
      if (closedByCaller) return;
      if (onStatusChange) onStatusChange('RECONNECTING');
      reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
      const delayMs = Math.min(1500 * reconnectAttempt, 8000);
      reconnectTimer = setTimeout(connect, delayMs);
    };
  };

  connect();

  return () => {
    closedByCaller = true;
    clearTimers();
    if (ws) {
      try {
        if (ws.readyState === 1) {
          ws.send(
            JSON.stringify({
              topic,
              event: 'phx_leave',
              payload: {},
              ref: String(refCounter++),
            })
          );
        }
      } catch (_e) {}
      try {
        ws.close();
      } catch (_e) {}
      ws = null;
    }
  };
}

/**
 * Suscribe al panel del profesional a cambios en tiempo real sobre SUS propias solicitudes
 * (`public.solicitudes_uber`) y SU propia billetera (`public.billetera_profesional`).
 * @param {number|string} profesionalId
 * @param {(eventPayload: object) => void} onChange
 * @returns {() => void}
 */
export function subscribeProfessionalRealtime(profesionalId, onChange) {
  if (!profesionalId || typeof WebSocket === 'undefined') {
    return () => {};
  }

  const wsUrl = buildRealtimeWsUrl();
  if (!wsUrl) return () => {};

  let ws = null;
  let closedByCaller = false;
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let refCounter = 1;
  let reconnectAttempt = 0;

  const topic = `realtime:public:pro_dashboard:${profesionalId}`;

  const clearTimers = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = () => {
    if (closedByCaller) return;
    clearTimers();
    try {
      ws = new WebSocket(wsUrl);
    } catch (_e) {
      return;
    }

    ws.onopen = () => {
      reconnectAttempt = 0;
      const joinMsg = {
        topic,
        event: 'phx_join',
        payload: {
          config: {
            broadcast: { self: false },
            presence: { key: '' },
            postgres_changes: [
              {
                event: '*',
                schema: 'public',
                table: 'solicitudes_uber',
                filter: `profesional_id=eq.${profesionalId}`,
              },
              {
                event: '*',
                schema: 'public',
                table: 'billetera_profesional',
                filter: `profesional_id=eq.${profesionalId}`,
              },
            ],
          },
          access_token: SUPABASE_PUBLISHABLE_KEY,
        },
        ref: String(refCounter++),
      };
      try {
        ws.send(JSON.stringify(joinMsg));
      } catch (_e) {}

      heartbeatTimer = setInterval(() => {
        if (ws && ws.readyState === 1) {
          try {
            ws.send(
              JSON.stringify({
                topic: 'phoenix',
                event: 'heartbeat',
                payload: {},
                ref: String(refCounter++),
              })
            );
          } catch (_e) {}
        }
      }, 25000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg?.event === 'postgres_changes' && msg?.payload && onChange) {
          onChange(msg.payload);
        }
      } catch (_e) {}
    };

    ws.onclose = () => {
      clearTimers();
      if (closedByCaller) return;
      reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
      reconnectTimer = setTimeout(connect, Math.min(2000 * reconnectAttempt, 10000));
    };
  };

  connect();

  return () => {
    closedByCaller = true;
    clearTimers();
    if (ws) {
      try {
        if (ws.readyState === 1) {
          ws.send(
            JSON.stringify({
              topic,
              event: 'phx_leave',
              payload: {},
              ref: String(refCounter++),
            })
          );
        }
      } catch (_e) {}
      try {
        ws.close();
      } catch (_e) {}
      ws = null;
    }
  };
}

/**
 * Suscribe al seguimiento en tiempo real de una contratación activa:
 * escucha cambios `UPDATE` en `public.solicitudes_uber` (`codigo_reserva=eq.${codigoReserva}`)
 * e inserciones `INSERT` de coordenadas GPS en `public.booking_locations` (`booking_code=eq.${codigoReserva}`).
 * Permite que el cliente vea el desplazamiento en vivo del profesional sin esperar al polling.
 * @param {string} codigoReserva
 * @param {(event: { table: string, record: object }) => void} onTrackingUpdate
 * @param {(status: string) => void} [onStatusChange]
 * @returns {() => void}
 */
export function subscribeBookingTrackingRealtime(codigoReserva, onTrackingUpdate, onStatusChange) {
  if (!codigoReserva || typeof WebSocket === 'undefined') {
    return () => {};
  }

  const wsUrl = buildRealtimeWsUrl();
  if (!wsUrl) return () => {};

  let ws = null;
  let closedByCaller = false;
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let refCounter = 1;
  let reconnectAttempt = 0;

  const topic = `realtime:public:booking_tracking:${codigoReserva}`;

  const clearTimers = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = () => {
    if (closedByCaller) return;
    clearTimers();
    try {
      ws = new WebSocket(wsUrl);
    } catch (_err) {
      if (onStatusChange) onStatusChange('ERROR');
      return;
    }

    ws.onopen = () => {
      reconnectAttempt = 0;
      if (onStatusChange) onStatusChange('CONNECTED');

      const joinMsg = {
        topic,
        event: 'phx_join',
        payload: {
          config: {
            broadcast: { self: false },
            presence: { key: '' },
            postgres_changes: [
              {
                event: 'UPDATE',
                schema: 'public',
                table: 'solicitudes_uber',
                filter: `codigo_reserva=eq.${codigoReserva}`,
              },
              {
                event: 'INSERT',
                schema: 'public',
                table: 'booking_locations',
                filter: `booking_code=eq.${codigoReserva}`,
              },
            ],
          },
          access_token: SUPABASE_PUBLISHABLE_KEY,
        },
        ref: String(refCounter++),
      };

      try {
        ws.send(JSON.stringify(joinMsg));
      } catch (_e) {}

      heartbeatTimer = setInterval(() => {
        if (ws && ws.readyState === 1) {
          try {
            ws.send(
              JSON.stringify({
                topic: 'phoenix',
                event: 'heartbeat',
                payload: {},
                ref: String(refCounter++),
              })
            );
          } catch (_e) {}
        }
      }, 25000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg?.event === 'phx_reply' && msg?.topic === topic && msg?.payload?.status === 'ok') {
          if (onStatusChange) onStatusChange('SUBSCRIBED');
          return;
        }
        if (msg?.event === 'postgres_changes' && msg?.payload) {
          const data = msg.payload?.data || msg.payload;
          const record = data?.record || null;
          const table = data?.table || (record?.booking_code ? 'booking_locations' : 'solicitudes_uber');
          if (record && onTrackingUpdate) {
            onTrackingUpdate({ table, record });
          }
        }
      } catch (_e) {}
    };

    ws.onerror = () => {
      if (onStatusChange) onStatusChange('ERROR');
    };

    ws.onclose = () => {
      clearTimers();
      if (closedByCaller) return;
      if (onStatusChange) onStatusChange('RECONNECTING');
      reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
      reconnectTimer = setTimeout(connect, Math.min(1500 * reconnectAttempt, 8000));
    };
  };

  connect();

  return () => {
    closedByCaller = true;
    clearTimers();
    if (ws) {
      try {
        if (ws.readyState === 1) {
          ws.send(
            JSON.stringify({
              topic,
              event: 'phx_leave',
              payload: {},
              ref: String(refCounter++),
            })
          );
        }
      } catch (_e) {}
      try {
        ws.close();
      } catch (_e) {}
      ws = null;
    }
  };
}


/**
 * Suscribe a cambios en vivo de disponibilidad (`perfiles_profesionales`) y reservas (`solicitudes_uber`)
 * para actualizar automáticamente las recomendaciones de profesionales alternativos en la pantalla de espera.
 * @param {() => void} onAvailabilityChange
 * @returns {() => void}
 */
export function subscribeAlternativeProsRealtime(onAvailabilityChange) {
  if (typeof WebSocket === 'undefined' || typeof onAvailabilityChange !== 'function') {
    return () => {};
  }

  const wsUrl = buildRealtimeWsUrl();
  if (!wsUrl) return () => {};

  let ws = null;
  let closedByCaller = false;
  let heartbeatTimer = null;
  let reconnectTimer = null;
  let refCounter = 1;
  let reconnectAttempt = 0;

  const topic = 'realtime:public:waiting_alternatives';

  const clearTimers = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const connect = () => {
    if (closedByCaller) return;
    clearTimers();
    try {
      ws = new WebSocket(wsUrl);
    } catch (_e) {
      return;
    }

    ws.onopen = () => {
      reconnectAttempt = 0;
      const joinMsg = {
        topic,
        event: 'phx_join',
        payload: {
          config: {
            broadcast: { self: false },
            presence: { key: '' },
            postgres_changes: [
              { event: 'UPDATE', schema: 'public', table: 'perfiles_profesionales' },
              { event: 'INSERT', schema: 'public', table: 'solicitudes_uber' },
              { event: 'UPDATE', schema: 'public', table: 'solicitudes_uber' },
            ],
          },
          access_token: SUPABASE_PUBLISHABLE_KEY,
        },
        ref: String(refCounter++),
      };
      try {
        ws.send(JSON.stringify(joinMsg));
      } catch (_e) {}

      heartbeatTimer = setInterval(() => {
        if (ws && ws.readyState === 1) {
          try {
            ws.send(
              JSON.stringify({
                topic: 'phoenix',
                event: 'heartbeat',
                payload: {},
                ref: String(refCounter++),
              })
            );
          } catch (_e) {}
        }
      }, 25000);
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg?.event === 'postgres_changes') {
          onAvailabilityChange();
        }
      } catch (_e) {}
    };

    ws.onclose = () => {
      clearTimers();
      if (closedByCaller) return;
      reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
      reconnectTimer = setTimeout(connect, Math.min(2000 * reconnectAttempt, 10000));
    };
  };

  connect();

  return () => {
    closedByCaller = true;
    clearTimers();
    if (ws) {
      try {
        ws.close();
      } catch (_e) {}
      ws = null;
    }
  };
}
