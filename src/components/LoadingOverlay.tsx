/**
 * The road and the marquee, over everything, while a plan is being worked out.
 * Shared by the planner and the carpool page so a wait looks like the same app
 * wherever it happens. Renders nothing without a message.
 */
export default function LoadingOverlay({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <div className="loading-overlay" role="status" aria-live="polite">
      <div className="loading-road" />
      <div className="loading-msg">{message.toUpperCase()}</div>
    </div>
  )
}
