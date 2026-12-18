// Toast renders transient messages (the alert() replacement on the game page).
import { describe, expect, it } from 'vitest';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Toast } from '../app/components/Toast';

describe('Toast', () => {
  it('renders the message with a live region', () => {
    const html = renderToStaticMarkup(<Toast message="Draw declined" onDismiss={() => {}} />);
    expect(html).toContain('Draw declined');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });

  it('renders nothing when there is no message', () => {
    expect(renderToStaticMarkup(<Toast message={null} onDismiss={() => {}} />)).toBe('');
  });
});