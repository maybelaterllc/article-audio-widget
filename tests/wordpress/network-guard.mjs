// Preload in the Playground CLI and its workers. Only this fixture's TCP ports are reachable.
import net from 'node:net';
import dgram from 'node:dgram';
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import {syncBuiltinESMExports} from 'node:module';

const ports = new Set((process.env.LL_WORDPRESS_TEST_PORTS || '').split(',').filter(Boolean).map(Number));
const ownedPorts = new Set();
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const [options, callback] = net._normalizeArgs(args);
  const port = Number(options.port);
  if (options.path != null || options.fd != null || (options.host && options.host !== '127.0.0.1')
      || (port !== 0 && !ports.has(port))) {
    throw new Error('WordPress fixture denied an unowned listener');
  }
  this.once('listening', () => {
    const bound = this.address().port;
    ownedPorts.add(bound);
    this.once('close', () => ownedPorts.delete(bound));
  });
  return listen.call(this, {...options, host: '127.0.0.1'}, callback);
};
function assertLocal(host, port) {
  if (host !== '127.0.0.1' || (!ports.has(Number(port)) && !ownedPorts.has(Number(port)))) {
    throw new Error('WordPress fixture denied an unowned network destination');
  }
}

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const [options] = Array.isArray(args[0]) ? args[0] : net._normalizeArgs(args);
  if (options.path != null || options.fd != null) throw new Error('WordPress fixture denied pipe networking');
  assertLocal(options.host, options.port);
  return connect.apply(this, args);
};
const originalFetch = globalThis.fetch;
globalThis.fetch = function (input, options) {
  const url = new URL(input instanceof Request ? input.url : input);
  assertLocal(url.hostname, url.port);
  if (url.protocol !== 'http:' || url.username || url.password) {
    throw new Error('WordPress fixture denied an unowned network destination');
  }
  return originalFetch(input, options);
};
dgram.createSocket = () => { throw new Error('WordPress fixture denied datagram networking'); };
for (const resolver of [dns, dnsPromises]) {
  const lookup = resolver.lookup;
  resolver.lookup = function (host, ...args) {
    if (!net.isIP(host)) throw new Error('WordPress fixture denied nonliteral DNS lookup');
    return lookup.call(this, host, ...args);
  };
  const deny = () => { throw new Error('WordPress fixture denied DNS networking'); };
  for (const target of [resolver, resolver.Resolver.prototype]) {
    for (const method of Object.getOwnPropertyNames(target)) {
      if (method.startsWith('resolve') || method === 'reverse' || method === 'lookupService') target[method] = deny;
    }
  }
}
syncBuiltinESMExports();
