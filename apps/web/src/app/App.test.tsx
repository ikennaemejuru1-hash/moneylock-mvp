import { SIMULATION_NOTICE } from '@moneylock/shared';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

  it('explains the flow and links to sign up from the landing page', () => {
    renderAt('/');
    expect(screen.getByText(/no real money moves/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a free account' })).toHaveAttribute(
      'href',
      '/sign-up',
    );
  });

  it('has a mobile menu button that toggles the primary navigation', async () => {
    const user = userEvent.setup();
    renderAt('/');
    const button = screen.getByRole('button', { name: 'Menu' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(button).toHaveAttribute('aria-controls', 'primary-nav');
  });
});
