import { useEffect, useState } from 'react';

export type PageKey = 'home' | 'sandbox' | 'diagnose' | 'export' | 'benchmark';

export type RouteState = {
  page: PageKey;
  params: URLSearchParams;
};

const PAGE_BY_SEGMENT: Record<string, PageKey> = {
  '': 'home',
  sandbox: 'sandbox',
  diagnose: 'diagnose',
  export: 'export',
  benchmark: 'benchmark',
};

function readRoute(): RouteState {
  const raw = window.location.hash.replace(/^#/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const segment = pathPart.replace(/^\/+/, '').replace(/\/+$/, '');
  const page = PAGE_BY_SEGMENT[segment] ?? 'home';
  return { page, params: new URLSearchParams(queryPart) };
}

export function useHashRoute(): RouteState {
  const [route, setRoute] = useState<RouteState>(readRoute);

  useEffect(() => {
    const onHashChange = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  return route;
}