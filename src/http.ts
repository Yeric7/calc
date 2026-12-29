/** What both servers share: they listen on this machine only, and answer nobody who came by another name. */
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { codeOf, Refusal } from './refusal.ts';

export type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;
export type Listening = { origin: string; close: () => Promise<void> };

/** Serve on 127.0.0.1, at a port the system picks. */
export async function serve(handler: Handler): Promise<Listening> {
  let host = '';
  const listener: RequestListener = (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // A name of somebody else that leads to this address (DNS rebinding) is not ours.
    if (req.headers.host !== host) return end(res, 403, 'forbidden host');
    if (!req.url?.startsWith('/') || !URL.canParse(`http://${host}${req.url}`)) {
      return end(res, 400, 'bad address');
    }
    handler(req, res, new URL(`http://${host}${req.url}`)).catch((err: unknown) => {
      const known = err instanceof Refusal;
      if (!known && codeOf(err) !== 'ENOENT') console.error(err);
      const message = known ? err.message : 'something went wrong in Calque';
      if (res.headersSent) res.destroy();
      else end(res, known ? err.status : 500, message);
    });
  };
  const server = createServer(listener);
  await new Promise<void>((done, no) => {
    server.once('error', no);
    server.listen(0, '127.0.0.1', done);
  });
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin: `http://${host}`, close: () => close(server) };
}

export function end(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(text);
}

function close(server: Server): Promise<void> {
  return new Promise((done) => {
    server.close(() => done());
    server.closeAllConnections();
  });
}
