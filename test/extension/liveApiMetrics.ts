export interface ApiMetric {
  path: string;
  method: string;
  status: number;
  bytes: number | null;
  elapsedMs: number;
  schemaIntrospection?: boolean;
}

export function observeGitLabApi(baseUrl: string, fetcher: typeof fetch): { fetch: typeof fetch; metrics: ApiMetric[]; requestCount(): number } {
  const origin = new URL(baseUrl).origin;
  const metrics: ApiMetric[] = [];
  let requestsStarted = 0;
  return { metrics, requestCount: () => requestsStarted, fetch: async (input, init) => {
    const requestUrl = new URL(typeof input === 'string' || input instanceof URL ? input.toString() : input.url);
    if (requestUrl.origin !== origin) return fetcher(input, init);
    requestsStarted++;
    const started = performance.now();
    const response = await fetcher(input, init);
    const declaredLength = response.headers.get('content-length');
    const bytes = declaredLength !== null && /^\d+$/.test(declaredLength) ? Number(declaredLength) : NaN;
    const schemaIntrospection = typeof init?.body === 'string' && /\b__(?:schema|type)\b/.test(init.body);
    metrics.push({
      path: requestUrl.pathname.replace(/^\/api\/(?:v\d+\/)?/, ''), method: init?.method ?? 'GET', status: response.status,
      bytes: Number.isSafeInteger(bytes) ? bytes : null, elapsedMs: Number((performance.now() - started).toFixed(2)),
      ...(schemaIntrospection ? { schemaIntrospection } : {})
    });
    return response;
  } };
}
