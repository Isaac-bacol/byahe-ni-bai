import React from 'react';
import { ArrowLeft } from 'lucide-react';

interface Props {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  children?: React.ReactNode;
}

/** Title row used at the top of every page. Children are the page's buttons. */
export const PageHeader: React.FC<Props> = ({ title, subtitle, onBack, children }) => (
  <header className="flex flex-wrap items-center justify-between gap-3 text-ink dark:text-slate-100 print:hidden">
    <div className="flex items-center gap-2 min-w-0">
      {onBack && (
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="size-11 -ml-2 shrink-0 rounded-full grid place-items-center hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-route"
        >
          <ArrowLeft className="size-5" />
        </button>
      )}
      <div className="min-w-0">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-muted">{subtitle}</p>}
      </div>
    </div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </header>
);
