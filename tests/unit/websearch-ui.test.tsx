import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WebSources } from '../../src/components/WebSources';
import type { WebSearchSnapshot } from '../../src/types';

const base: WebSearchSnapshot = {
  status: 'used', query: 'quiet search', searchedAt: 1,
  sources: [{ title: 'Example note', url: 'https://example.org/note', snippet: 'Useful excerpt.', source: 'mwmbl' }],
};

describe('WebSources', () => {
  it('shows search progress, linked sources, and failed-search status', () => {
    const { rerender } = render(<WebSources pending />);
    expect(screen.getByRole('status')).toHaveTextContent('Searching the web with Mwmbl');
    rerender(<WebSources web={base} />);
    expect(screen.getByText('Web sources')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Example note/ })).toHaveAttribute('href', 'https://example.org/note');
    expect(screen.getByText('Useful excerpt.')).toBeInTheDocument();
    rerender(<WebSources web={{ ...base, status: 'failed', sources: [], error: 'Mwmbl is busy.' }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Web search was unavailable');
    expect(screen.getByRole('status')).toHaveTextContent('Mwmbl is busy.');
  });

  it('never renders an unsafe source URL', () => {
    render(<WebSources web={{ ...base, sources: [{ title: 'Bad', url: 'javascript:alert(1)', snippet: 'no' }] }} />);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
