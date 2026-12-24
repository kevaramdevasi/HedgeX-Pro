import React from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';
import { useTrading } from '../context/TradingContext.tsx';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useTrading();
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      {toasts.map((t) => {
        const icon =
          t.kind === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-[#00D68F] shrink-0" />
          ) : t.kind === 'error' ? (
            <XCircle className="w-4 h-4 text-[#FF4D5A] shrink-0" />
          ) : t.kind === 'warning' ? (
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <Info className="w-4 h-4 text-[#3987FF] shrink-0" />
          );
        const borderClass =
          t.kind === 'success'
            ? 'border-[#00D68F]/40'
            : t.kind === 'error'
              ? 'border-[#FF4D5A]/40'
              : t.kind === 'warning'
                ? 'border-amber-400/40'
                : 'border-[#3987FF]/40';

        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-3 bg-[#141F2B] border ${borderClass} rounded-md p-3 shadow-xl`}
          >
            <div className="mt-0.5">{icon}</div>
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold text-[#E8EDF5]">{t.title}</div>
              {t.message && <div className="text-xs text-[#8995A5] mt-0.5 break-words">{t.message}</div>}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              aria-label="Dismiss notification"
              className="text-[#8995A5] hover:text-[#E8EDF5] p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
