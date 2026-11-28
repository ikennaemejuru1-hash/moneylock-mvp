import { Link } from 'react-router';
import { buttonClasses } from '../components/ui/buttonClasses';

export function NotFoundPage() {
  return (
    <section className="mx-auto max-w-xl px-4 py-24 text-center">
      <p className="text-sm font-semibold text-brand-700">404</p>
      <h1 className="mt-2 text-3xl font-bold text-ink-950">Page not found</h1>
      <p className="mt-3 text-ink-500">
        The page you’re looking for doesn’t exist or the link is no longer valid.
      </p>
      <Link to="/" className={buttonClasses('primary', 'md', 'mt-8')}>
        Back to home
      </Link>
    </section>
  );
}
