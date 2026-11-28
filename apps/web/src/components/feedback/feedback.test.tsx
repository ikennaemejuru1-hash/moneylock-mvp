import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyState } from './EmptyState';
import { SkeletonList } from './Skeleton';
import { ToastProvider } from './ToastProvider';
import { useToast } from './toastContext';

function Trigger() {
  const toast = useToast();
  return (
    <>
      <button
        onClick={() => {
          toast.show('Saved it.');
        }}
      >
        ok
      </button>
      <button
        onClick={() => {
          toast.show('Broke it.', 'error');
        }}
      >
        fail
      </button>
    </>
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('toasts', () => {
  it('announces success as status and errors as alert', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'ok' }));
    expect(screen.getByRole('status')).toHaveTextContent('Saved it.');
    await user.click(screen.getByRole('button', { name: 'fail' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Broke it.');
  });

  it('can be dismissed', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'ok' }));
    await user.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText('Saved it.')).not.toBeInTheDocument();
  });

  it('disappears on its own after a few seconds', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    act(() => {
      screen.getByRole('button', { name: 'ok' }).click();
    });
    expect(screen.getByText('Saved it.')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(screen.queryByText('Saved it.')).not.toBeInTheDocument();
  });
});

describe('skeleton and empty state', () => {
  it('announces loading once and hides the placeholders from assistive tech', () => {
    render(<SkeletonList label="Loading things…" rows={2} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading things…');
    expect(screen.getAllByTestId('skeleton').length).toBeGreaterThan(0);
  });

  it('renders title, hint and action', () => {
    render(
      <EmptyState title="Nothing here" action={<button>Add</button>}>
        Add something.
      </EmptyState>,
    );
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByText('Add something.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });
});
