// app/components/Toast.tsx
// Transient in-page message. Replaces alert() for errors and confirmations so
// the game is never interrupted by a modal.
import { useEffect, useRef } from 'react';

interface ToastProps {
  message: string | null;
  onDismiss: () => void;
  /** Auto-dismiss after this many ms (0 keeps it until dismissed). */
  ttl?: number;
}

export function Toast({ message, onDismiss, ttl = 4000 }: ToastProps) {
  // Keep the dismiss callback in a ref: callers often pass an inline arrow,
  // and a new identity every render would restart the timer forever (the game
  // page re-renders on every clock broadcast).
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    if (!message || !ttl) return;
    const timer = window.setTimeout(() => dismissRef.current(), ttl);
    return () => window.clearTimeout(timer);
  }, [message, ttl]);

  if (!message) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-lg bg-gray-900 dark:bg-gray-700 px-4 py-2 text-sm text-white shadow-lg"
    >
      {message}
    </div>
  );
}