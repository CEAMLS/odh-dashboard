/**
 * CEAMLS: whether a decoded path may go into an address of the API server.
 *
 * Fastify decodes the path of a request once, and both proxies to the
 * cluster put the result into a new address. There, `?` and `#` would end
 * the path, and the URL parser reads `..`, `%2e%2e` and `\` as a way to
 * another path. A name that somebody else chose could then turn a call for
 * one pod into a call for another one, with the rights of the viewer. No
 * name in a path of the Kubernetes API has `/` or `%` in it, or is `.` or
 * `..`, so a path that has them is refused.
 */
export const isSafeKubePath = (path: string): boolean =>
  // eslint-disable-next-line no-control-regex
  !/[?#\\%\u0000-\u001f\u007f]/.test(path) &&
  // The URL parser removes the spaces at the end of an address.
  !path.split('/').some((part) => ['.', '..'].includes(part.trim()));

/**
 * CEAMLS: whether a websocket may come from the page at `origin`. A
 * browser sends the cookie of the hub from every page of the same site,
 * so also from a page that a member serves at another name of the
 * cluster, and it does not ask first as it does for fetch. Only a browser
 * sends an origin, and a page cannot change it, so a call with no origin
 * is not from a page.
 */
export const isOwnOrigin = (
  origin: string | undefined,
  host: string | undefined,
  hub: string | undefined,
): boolean => {
  if (origin === undefined) {
    return true;
  }
  let from: string;
  try {
    from = new URL(origin).host;
  } catch {
    return false;
  }
  return from !== '' && from === (hub || host);
};
