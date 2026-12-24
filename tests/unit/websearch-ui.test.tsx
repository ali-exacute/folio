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

  it('shows multiple model-requested searches, progress and unique source counts', () => {
    const second: WebSearchSnapshot = {
      ...base, query: 'second query', searchedAt: 2,
      sources: [
        base.sources[0],
        { title: 'Another note', url: 'https://example.org/other', snippet: 'Second excerpt.' },
      ],
    };
    const { container, rerender } = render(<WebSources searches={[{ status: 'searching', query: 'current query', searchedAt: 3, sources: [] }, base, second]} />);
    expect(container.querySelector('.web-search-status.is-searching')).toHaveTextContent('Searching the web with Mwmbl');
    expect(container.querySelector('.web-sources summary')).toHaveTextContent('Web sources');
    expect(container.querySelector('.web-source-count')).toHaveTextContent('2');
    expect(container).toHaveTextContent('Mwmbl · “quiet search”');
    expect(container).toHaveTextContent('Mwmbl · “second query”');
    expect(container.querySelectorAll('.web-source-row a')).toHaveLength(3);

    rerender(<WebSources searches={[{ ...base, status: 'failed', error: 'Mwmbl is busy.' }]} />);
    expect(container.querySelector('.web-search-status')).toHaveTextContent('Web search was unavailable');
    expect(container.querySelector('.web-search-status')).toHaveTextContent('Mwmbl is busy.');
  });
});
