/**
 * @fileoverview Offline DNS fixtures shared by publisher contract tests.
 * @module tests/dns-fixture
 */
import { beforeEach, vi } from 'vitest';

const dns = vi.hoisted(() => ({
  lookup: vi.fn(),
  resolve4: vi.fn(),
  resolve6: vi.fn(),
}));
vi.mock('node:dns/promises', () => dns);

beforeEach(() => {
  dns.lookup.mockReset().mockResolvedValue([{ address: '1.1.1.1', family: 4 }]);
  dns.resolve4.mockReset().mockResolvedValue(['1.1.1.1']);
  dns.resolve6.mockReset().mockResolvedValue([]);
});

/** Supply a different answer from the system resolver for a single fixture. */
export function stubLookup(lookup: (hostname: string) => Promise<unknown>) {
  dns.lookup.mockImplementation(lookup);
}

/** Simulate an unavailable publisher in both resolver paths. */
export function stubDnsFailure() {
  for (const resolve of Object.values(dns)) {
    resolve.mockRejectedValue(
      Object.assign(new Error('Fixture resolver failure'), { code: 'ENOTFOUND' }),
    );
  }
}
