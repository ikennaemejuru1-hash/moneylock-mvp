import { SIMULATION_NOTICE } from '@moneylock/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';
import { createTestRouter } from './router';

function renderAt(path: string) {
  return render(<App router={createTestRouter(path)} />);
}

describe('App shell', () => {
  it('renders the home page with the simulated-payments notice', () => {
    renderAt('/');
    expect(
      screen.getByRole('heading', { level: 1, name: /buy and sell online with confidence/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('note', { name: /simulated payments notice/i })).toHaveTextContent(
      SIMULATION_NOTICE,
    );
  });

  it('states it is not a licensed escrow service', () => {
    renderAt('/');
    expect(screen.getByRole('contentinfo')).toHaveTextContent(/not a licensed escrow service/i);
  });

  it('shows the workflow with delivery verification and inspection as separate steps', () => {
    renderAt('/');
    expect(screen.getByRole('heading', { name: 'Verify delivery' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Inspect the product' })).toBeInTheDocument();
  });

  it('shows a 404 page for unknown routes, still with the notice', () => {
    renderAt('/no-such-page');
    expect(screen.getByRole('heading', { name: /page not found/i })).toBeInTheDocument();
    expect(screen.getByRole('note', { name: /simulated payments notice/i })).toBeInTheDocument();
  });
});
