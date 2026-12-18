// app/components/RematchButton.tsx
import { useState } from 'react';

interface RematchButtonProps {
  onRematch: () => void;
  disabled?: boolean;
}

export function RematchButton({ onRematch, disabled }: RematchButtonProps) {
  const [pending, setPending] = useState(false);

  const handleClick = async () => {
    setPending(true);
    try {
      await onRematch();
    } finally {
      setPending(false);
    }
  };

  return (
    <button
      onClick={handleClick}
      disabled={disabled || pending}
      className="w-full py-3 px-4 bg-green-600 text-white font-medium rounded-lg hover:bg-green-700 focus:ring-2 focus:ring-green-500 focus:ring-offset-2 dark:focus:ring-offset-gray-800 disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {pending ? 'Sending rematch...' : 'Play Rematch'}
    </button>
  );
}