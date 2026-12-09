// Fired in the browser after a maintenance review action (close, send back,
// bulk close, or marking a maintenance job Completed) so the sidebar's
// "My Reviews" badge refreshes without waiting for a navigation.
export const REVIEW_COUNT_CHANGED_EVENT = 'maintenance-review-count-changed'

export function announceReviewCountChanged() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(REVIEW_COUNT_CHANGED_EVENT))
  }
}
