/** Shared by the phone sender and the follow page. */

/** The relay address from the build, without a trailing slash. */
export const relayUrl: string = (import.meta.env.VITE_RELAY_URL ?? '').replace(
  /\/+$/,
  '',
)

export const minute = 60_000

/** A relay request without cookies or cached replies that gives up after 15 s. */
export function request(fetcher: typeof fetch, url: string, init: RequestInit = {}) {
  return fetcher(url, {
    credentials: 'omit',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    ...init,
  })
}
