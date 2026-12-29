import { createServer, request } from 'node:http';
import { type AddressInfo, connect, type Socket } from 'node:net';

/**
 * A proxy that lets a browser through to the addresses named (`host:port`) and nowhere else. What
 * a page may ask for is decided in more places than one can watch from inside the browser: this
 * is outside of it. Returns its own address.
 */
export async function openGate(allowed: readonly string[]): Promise<string> {
  const open = new Set(allowed);
  const server = createServer((req, res) => {
    const to = URL.parse(req.url ?? '');
    if (to?.protocol !== 'http:' || !open.has(to.host)) return void res.writeHead(403).end();
    const { hostname, port, pathname, search } = to;
    const { method, headers } = req;
    const on = request({ hostname, port, path: pathname + search, method, headers }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    // Either end may leave: then the other has nobody to talk to.
    on.on('error', () => res.destroy());
    res.on('close', () => on.destroy());
    req.pipe(on);
  });
  // A tunnel: https, and web sockets.
  server.on('connect', (req, near: Socket, head) => {
    near.on('error', () => near.destroy());
    if (!open.has(req.url ?? '')) return void near.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const { hostname, port } = new URL(`http://${req.url}`);
    const far = connect(Number(port || 80), hostname, () => {
      near.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      far.write(head);
      far.pipe(near).pipe(far);
    });
    far.on('error', () => near.destroy());
    near.on('close', () => far.destroy());
  });
  await new Promise<void>((done, no) => {
    server.once('error', no);
    server.listen(0, '127.0.0.1', done);
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
