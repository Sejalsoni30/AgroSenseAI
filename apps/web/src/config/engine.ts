/**
 * Resolves FastAPI Decision Engine HTTP and WebSocket endpoints across
 * Vite dev proxy (/engine -> localhost:8000) and multi-origin production deployments.
 */

export function getEngineHttpUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const envUrl = import.meta.env.VITE_ENGINE_URL?.trim();
  if (envUrl) {
    return `${envUrl.replace(/\/$/, '')}${cleanPath}`;
  }
  return `/engine${cleanPath}`;
}

export function getEngineWsUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const envUrl = import.meta.env.VITE_ENGINE_URL?.trim();
  if (envUrl) {
    const wsBase = envUrl
      .replace(/^https:\/\//i, 'wss://')
      .replace(/^http:\/\//i, 'ws://')
      .replace(/\/$/, '');
    return `${wsBase}${cleanPath}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/engine${cleanPath}`;
}
