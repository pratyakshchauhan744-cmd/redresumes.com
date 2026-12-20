import { useEffect, useRef, useState } from 'react';
import { CheckCircle, ChevronRight, X } from 'lucide-react';
import type { AtsScoreResponse } from '../lib/backendApi';

export function AtsChecksDialog({ checks }: { checks: NonNullable<AtsScoreResponse['checks']> }) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const passed = checks.filter(check => check.passed).length;

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const previousOverflow = document.body.style.overflow;
    dialog?.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  return <>
    <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog"
      className="mt-4 flex w-full items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-left text-xs font-semibold text-zinc-700 transition-colors hover:border-zinc-400 hover:bg-zinc-100">
      View detailed resume checks ({checks.length})
      <ChevronRight className="h-4 w-4 shrink-0" />
    </button>
    <dialog ref={dialogRef} aria-labelledby="ats-checks-title" onClose={() => setOpen(false)}
      onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}
      className="fixed inset-0 m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-3xl overflow-hidden rounded-2xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/50 backdrop:backdrop-blur-sm">
      <div className="flex max-h-[85dvh] flex-col">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-zinc-200 px-5 py-4 sm:px-6">
          <div>
            <h2 id="ats-checks-title" className="text-lg font-bold">Detailed resume checks</h2>
            <p className="mt-1 text-sm text-zinc-500">{passed} of {checks.length} checks passed. Review feedback and affected lines below.</p>
          </div>
          <button type="button" autoFocus onClick={() => setOpen(false)} aria-label="Close detailed resume checks"
            className="shrink-0 rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-5 sm:p-6">
          {checks.map(check => <section key={check.id} className="rounded-xl border border-zinc-200 p-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-sm font-semibold">{check.label}</h3>
              <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${check.passed ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
                {check.passed && <CheckCircle className="h-3.5 w-3.5" />}
                {check.score != null ? `${check.score}/100` : check.passed ? 'Passed' : 'Needs attention'}
              </span>
            </div>
            <p className="mt-2 break-words text-sm leading-relaxed text-zinc-600">{check.detail}</p>
            {!!check.affectedLines?.length && <details className="mt-3 text-xs text-zinc-600">
              <summary className="cursor-pointer font-semibold">Affected lines ({check.affectedLines.length})</summary>
              <div className="mt-2 space-y-2">
                {check.affectedLines.map((line, index) => <p key={index} className="break-words rounded-lg bg-zinc-50 px-3 py-2 leading-relaxed">{line}</p>)}
              </div>
            </details>}
          </section>)}
        </div>
      </div>
    </dialog>
  </>;
}
