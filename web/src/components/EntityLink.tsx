import type { ReactNode } from 'react';
import { Link, useInRouterContext, useLocation } from 'react-router';
import './entity-link.css';

type Kind = 'account' | 'category' | 'subject' | 'merchant' | 'tag' | 'book';
type Props = { kind: Kind; value?: string; bookId?: string; currency?: string; children: ReactNode };

function entityPath({ kind, value, bookId, currency }: Props): string | null {
  if (!value || !bookId) return null;
  const params = new URLSearchParams({ book: bookId });
  if (kind === 'book') return '/home?' + params.toString();
  if (kind === 'account') {
    if (currency) params.set('currency', currency);
    return '/accounts/' + encodeURIComponent(value) + '/transactions?' + params.toString();
  }
  if (kind === 'subject') return '/subjects/' + encodeURIComponent(value) + '?' + params.toString();
  params.set(kind === 'category' ? 'category_id' : kind, value);
  return '/search?' + params.toString();
}

function RoutedEntityLink({ path, children }: { path: string; children: ReactNode }) {
  const location = useLocation();
  return (
    <Link className="entityLink" to={path} state={{ returnTo: location.pathname + location.search }}>
      {children}
    </Link>
  );
}

// Link the durable entity identity, never its display label, within the owning book.
// Merchant and tag have no independent IDs, so their exact stored values are used.
export function EntityLink(props: Props) {
  const routed = useInRouterContext();
  const path = entityPath(props);
  return routed && path ? <RoutedEntityLink path={path}>{props.children}</RoutedEntityLink> : <>{props.children}</>;
}
