/**
 * Base URL for the optional backend. Empty in dev, where Vite proxies `/api`
 * to localhost:3001. Set `VITE_API_BASE_URL` for production builds.
 */
export const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? ''
