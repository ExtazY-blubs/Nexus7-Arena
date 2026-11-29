import React from 'react';
import { AppProvider, useApp } from './context/AppContext.tsx';
import { PublicWebsite } from './components/PublicWebsite.tsx';
import { CustomerPanel } from './components/CustomerPanel.tsx';
import { AdminPanel } from './components/AdminPanel.tsx';

function NexusShell() {
  const { portal, user, isStaff, toasts } = useApp();

  return (
    <>
      {portal === 'admin' && user && isStaff ? (
        <AdminPanel />
      ) : portal === 'customer' && user ? (
        <CustomerPanel />
      ) : (
        <PublicWebsite />
      )}

      {/* Non-intrusive Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-16 md:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] pointer-events-none no-print">
          {toasts.map((item) => (
            <div
              key={item.id}
              className={`px-4 py-3 rounded-lg text-xs font-medium shadow-xl border backdrop-blur-md pointer-events-auto ${
                item.type === 'error'
                  ? 'bg-red-950/95 border-red-500/40 text-red-100'
                  : item.type === 'success'
                    ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-100'
                    : 'bg-zinc-900/95 border-zinc-700 text-zinc-100'
              }`}
            >
              {item.text}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export default function App() {
  return (
    <AppProvider>
      <NexusShell />
    </AppProvider>
  );
}
