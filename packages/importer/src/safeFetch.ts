import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { Agent, fetch as undiciFetch } from "undici";
import { isPrivateIp } from "./ssrf.js";

/**
 * DNS lookup used at connection time. The address checked here is the address the socket
 * connects to, so a host that answers with a public address first and a private one later
 * (DNS rebinding) can't slip through between a check and the request.
 */
export function safeLookup(
  hostname: string,
  options: { all?: boolean; family?: number | string } | number | undefined,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
): void {
  const opts = typeof options === "object" && options ? options : {};
  dnsLookup(hostname, { all: true, family: typeof opts.family === "number" ? opts.family : 0 }, (err, addresses) => {
    if (err) return callback(err, opts.all ? [] : "", 0);
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((a) => isPrivateIp(a.address))) {
      const e: NodeJS.ErrnoException = new Error(`Refusing to connect: ${hostname} resolves to a private address`);
      e.code = "EPRIVATE";
      return callback(e, opts.all ? [] : "", 0);
    }
    if (opts.all) return callback(null, list);
    callback(null, list[0]!.address, list[0]!.family);
  });
}

let agent: Agent | null = null;

/** An HTTP agent whose every connection (including after redirects) goes through `safeLookup`. */
export function safeAgent(): Agent {
  agent ??= new Agent({ connect: { lookup: safeLookup as never }, connections: 16 });
  return agent;
}

/** fetch() pinned to public addresses at connect time. Never sends cookies or credentials. */
export const safeFetch: typeof fetch = ((input: string | URL, init?: RequestInit) =>
  undiciFetch(input as never, { ...(init as object), dispatcher: safeAgent(), credentials: "omit" } as never)) as never;
