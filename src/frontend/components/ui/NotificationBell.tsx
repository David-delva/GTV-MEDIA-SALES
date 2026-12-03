import React, { useCallback, useEffect, useState } from 'react';
import { notificationsApi } from '../../services/api';

type NotificationItem = {
  id: string;
  title: string;
  body: string;
  event_code: string;
  created_at: string;
  read_at: string | null;
};

export function NotificationBell() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [list, unread] = await Promise.all([notificationsApi.list(), notificationsApi.unreadCount()]);
      setItems(list.data);
      setCount(unread.data.count);
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Notifications indisponibles.');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 45_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const markRead = async (id: string) => {
    try {
      await notificationsApi.markRead(id);
      setItems((current) => current.map((item) => item.id === id ? { ...item, read_at: new Date().toISOString() } : item));
      setCount((current) => Math.max(0, current - 1));
    } catch (markError) {
      setError(markError instanceof Error ? markError.message : 'Impossible de marquer cette notification comme lue.');
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Notifications, ${count} non lue(s)`}
        aria-expanded={open}
        onClick={() => { setOpen((value) => !value); if (!open) void refresh(); }}
        className="relative grid h-9 w-9 place-items-center rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {count > 0 && <span className="absolute -right-1 -top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[9px] font-bold text-white">{count > 99 ? '99+' : count}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-50 w-[min(92vw,360px)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <strong className="text-sm text-slate-900">Notifications</strong>
            <button type="button" onClick={() => void refresh()} className="text-xs font-semibold text-[#0055B8] hover:underline">Actualiser</button>
          </div>
          {error && <p role="alert" className="px-4 py-2 text-xs text-red-600">{error}</p>}
          <div className="max-h-[420px] overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">Aucune notification.</p>
            ) : items.map((item) => (
              <div key={item.id} className={`border-b border-slate-100 px-4 py-3 ${item.read_at ? 'bg-white' : 'bg-blue-50/60'}`}>
                <div className="flex items-start gap-3">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${item.read_at ? 'bg-slate-200' : 'bg-[#0055B8]'}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-800">{item.title}</p>
                    <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-slate-600">{item.body}</p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <time className="text-[10px] text-slate-400">{new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short'}).format(new Date(item.created_at))}</time>
                      {!item.read_at && <button type="button" onClick={() => void markRead(item.id)} className="text-[10px] font-bold text-[#0055B8] hover:underline">Marquer comme lue</button>}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="border-t border-slate-100 px-4 py-2 text-[10px] text-slate-400">Actualisation automatique toutes les 45 secondes.</div>
        </div>
      )}
    </div>
  );
}
