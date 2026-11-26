/**
 * Hook modular de sincronización con TanStack Query + ObserverEventBus.
 */
import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { sincronizarEstadoDesdeSupabase } from '../services/bookingService';
import { appEventBus, APP_EVENTS } from '../patterns/ObserverEventBus';

export function useSupabaseSync(rolActual = 'cliente', onSynced = null) {
  const query = useQuery({
    queryKey: ['beautyflash-sync', rolActual],
    queryFn: async () => {
      try {
        if (typeof sincronizarEstadoDesdeSupabase === 'function') {
          await sincronizarEstadoDesdeSupabase(rolActual);
        }
        if (typeof onSynced === 'function') {
          onSynced();
        }
      } catch (_e) {}
      return Date.now();
    },
    refetchInterval: 2500,
  });

  useEffect(() => {
    if (!appEventBus || typeof appEventBus.subscribe !== 'function') return undefined;
    const unsub1 = appEventBus.subscribe(APP_EVENTS.REQUEST_STATUS_CHANGED, () => {
      if (typeof onSynced === 'function') onSynced();
    });
    const unsub2 = appEventBus.subscribe(APP_EVENTS.CHAT_MESSAGE_RECEIVED, () => {
      if (typeof onSynced === 'function') onSynced();
    });
    const unsub3 = appEventBus.subscribe(APP_EVENTS.CATALOG_UPDATED, () => {
      if (typeof onSynced === 'function') onSynced();
    });
    return () => {
      if (typeof unsub1 === 'function') unsub1();
      if (typeof unsub2 === 'function') unsub2();
      if (typeof unsub3 === 'function') unsub3();
    };
  }, [onSynced]);

  return query;
}
