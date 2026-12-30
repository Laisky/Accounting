import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router';

type QueryPatch = Record<string, string | null>;

// Patch only owned URL parameters; preserve other route state and history context.
export function patchRouteQuery(params: URLSearchParams, changes: QueryPatch): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) next.delete(key);
    else next.set(key, value);
  }
  return next;
}

// Carry the selected ledger context into a new addressable page.
export function withBook(path: string, bookId?: string): string {
  if (!bookId) return path;
  const [pathname, query = ''] = path.split('?', 2);
  const params = new URLSearchParams(query);
  if (!params.has('book')) params.set('book', bookId);
  return pathname + '?' + params.toString();
}

export function useRouteQuery() {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const patch = useCallback(
    (changes: QueryPatch, options?: { replace?: boolean }) => {
      const search = patchRouteQuery(params, changes).toString();
      if (search === params.toString()) return;
      void navigate(
        { pathname: location.pathname, search: search ? '?' + search : '', hash: location.hash },
        { state: location.state, replace: options?.replace ?? false },
      );
    },
    [params, location, navigate],
  );
  return { params, patch };
}
