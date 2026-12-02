/**
 * @fileoverview Best-effort public address checks for the fixed publisher hosts.
 * @module services/retsinformation-http/public-dns
 */
import { lookup, resolve4, resolve6 } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';

const nonPublic = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const)
  nonPublic.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['2001::', 32],
  ['2001:2::', 48],
  ['2001:10::', 28],
  ['2001:20::', 28],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const)
  nonPublic.addSubnet(network, prefix, 'ipv6');

const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
publicV6.addSubnet('::ffff:0:0', 96, 'ipv6');

function isPublic(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !nonPublic.check(address, 'ipv4');
  return family === 6 && publicV6.check(address, 'ipv6') && !nonPublic.check(address, 'ipv6');
}

/** Reject non-public answers from either resolver before native fetch resolves again. */
export async function assertPublicDns(hostname: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const cancelled = Promise.withResolvers<never>();
  const onAbort = () => cancelled.reject(signal.reason);
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    const answers = await Promise.race([
      Promise.allSettled([
        lookup(hostname, { all: true }).then((records) => records.map(({ address }) => address)),
        resolve4(hostname),
        resolve6(hostname),
      ]),
      cancelled.promise,
    ]);
    signal.throwIfAborted();
    const addresses = answers.flatMap((answer) =>
      answer.status === 'fulfilled' ? answer.value : [],
    );
    if (addresses.some((address) => !isPublic(address))) {
      throw serviceUnavailable('Retsinformation resolved to a non-public address.', {
        reason: 'source_unavailable',
        retryable: false,
      });
    }
    if (addresses.length === 0) {
      throw serviceUnavailable('Retsinformation could not be resolved.', {
        reason: 'source_unavailable',
        retryable: true,
      });
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
