function wordpressEndpoint(raw, action, routePrefix = '/listenlater-publisher/v1/posts/') {
  try {
    if (typeof raw !== 'string' || raw.trim() !== raw) return null;
    const url = new URL(raw);
    if (url.origin !== location.origin || url.username || url.password || url.hash) return null;
    let route, base;
    if (url.searchParams.has('rest_route')) {
      if (url.searchParams.size !== 1) return null;
      route = url.searchParams.get('rest_route');
      base = url.origin + url.pathname + '?rest_route=';
    } else {
      if (url.search) return null;
      const prefix = url.pathname.lastIndexOf(routePrefix);
      if (prefix < 0) return null;
      route = url.pathname.slice(prefix);
      base = url.origin + url.pathname.slice(0, prefix);
    }
    if (!route.startsWith(routePrefix)) return null;
    const match = /^([1-9][0-9]*)\/(status|play|save-intent)$/.exec(route.slice(routePrefix.length));
    if (!match || match[2] !== action) return null;
    return {url: url.href, identity: base + routePrefix + match[1] + '/'};
  } catch { return null; }
}
