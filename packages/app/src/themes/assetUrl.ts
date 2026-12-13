/**
 * Resolves a static asset path under `public/` against Vite's `BASE_URL`
 * (`/` in dev, `/app/` in production build), preventing 404s on subpath deploys.
 */
export function themeAssetUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  const cleanRel = relPath.replace(/^\/+/, '');
  return `${cleanBase}${cleanRel}`;
}
