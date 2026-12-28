export function AppLoading({ label = "Loading workspace" }: { label?: string }) {
  return <main className="app-loading" role="status" aria-live="polite" aria-label={label}>
    <div className="app-loading-panel">
      <span className="app-loading-bar" aria-hidden="true" />
      <span>{label}…</span>
    </div>
  </main>;
}
