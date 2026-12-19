export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_minmax(0,520px)]">
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-border bg-surface p-12 lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-md border border-gold/40 bg-gold-soft font-semibold text-gold">A</div>
          <span className="text-sm font-semibold tracking-tight">AgencyOS</span>
        </div>
        <div className="max-w-md">
          <p className="mb-4 text-[11px] font-medium tracking-[0.18em] text-gold uppercase">Agency Management System</p>
          <h1 className="text-3xl leading-tight font-semibold tracking-tight">
            Everything your agency needs.
            <br />
            <span className="text-muted">One workspace.</span>
          </h1>
          <p className="mt-5 text-sm leading-relaxed text-muted">
            Clients, campaigns, production, approvals and financial intelligence — run from a single, secure operating system.
          </p>
        </div>
        <p className="text-xs text-subtle">MUSE — Creating Influence</p>
        <div aria-hidden className="pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full border border-gold/10" />
        <div aria-hidden className="pointer-events-none absolute -right-8 -bottom-8 size-64 rounded-full border border-gold/10" />
      </section>
      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">{children}</div>
      </section>
    </div>
  );
}
