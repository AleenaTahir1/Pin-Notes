import { useEffect, useRef, useState, type ReactNode } from 'react';

interface PresenceProps {
  show: boolean;
  /** How long the closing animation runs (see `[data-closing]` in notes.css). */
  ms?: number;
  children: ReactNode;
}

/**
 * Keeps its children on screen for a moment after `show` turns false, so CSS can animate
 * them out. (A whole animation library in every note window cost more than it gave.)
 */
export function Presence({ show, ms = 130, children }: PresenceProps) {
  const [mounted, setMounted] = useState(show);
  const last = useRef<ReactNode>(children);
  if (show) last.current = children;
  useEffect(() => {
    if (show) {
      setMounted(true);
      return;
    }
    const timer = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(timer);
  }, [show, ms]);
  if (!show && !mounted) return null;
  return (
    <div className="presence" data-closing={show ? undefined : ''}>
      {last.current}
    </div>
  );
}
