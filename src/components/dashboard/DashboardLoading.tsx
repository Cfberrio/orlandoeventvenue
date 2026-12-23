/** The one "checking your sign-in" screen for every OEV dashboard (1dfqjx71353). */
export default function DashboardLoading() {
  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-background" role="status" aria-label="Loading">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
    </div>
  );
}
