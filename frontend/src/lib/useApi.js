// Load data for a page: { data, error, loading, reload, mutate }. Re-runs when `deps` change.
// Ignores a response that arrives after the page moved on (stale request).
import { useCallback, useEffect, useRef, useState } from "react";

export function useApi(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const run = useRef(0);
  const reload = useCallback(({ quiet = false } = {}) => {
    const id = ++run.current;
    if (!quiet) setState((s) => ({ ...s, loading: true, error: null }));
    return load()
      .then((data) => { if (id === run.current) setState({ data, error: null, loading: false }); return data; })
      .catch((error) => { if (id === run.current) setState((s) => ({ data: quiet ? s.data : null, error, loading: false })); });
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, [reload]);
  // Patch the loaded data in place (e.g. a live update) without refetching.
  const mutate = useCallback((fn) => setState((s) => (s.data ? { ...s, data: fn(s.data) } : s)), []);
  return { ...state, reload, mutate };
}
