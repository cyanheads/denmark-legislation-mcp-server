/** @fileoverview Danish address grammar, outline label forms, range matching, and parse cost. */
import { describe, expect, it } from 'vitest';
import {
  matchAddress,
  normalizeProvisionAddress,
  type ProvisionAddress,
  parseProvisionAddress,
} from '../../src/services/document-text/provision-address.js';
import { parseCitation } from '../../src/services/eli/resolve.js';
import { reference } from '../../src/services/reference/reference.js';

const nbsp = String.fromCodePoint(0xa0);

describe('parseProvisionAddress', () => {
  it.each([
    ['§ 21 b', { kind: 'provision', id: '21b' }, '§ 21 b'],
    ['§ 1 a', { kind: 'provision', id: '1a' }, '§ 1 a'],
    [
      '§ 4, stk. 2, nr. 1, litra a',
      { kind: 'provision', id: '4', subsection: '2', number: '1', letter: 'a' },
      '§ 4, stk. 2, nr. 1, litra a',
    ],
    [
      '§ 4 a stk. 2 nr. 1) litra b)',
      { kind: 'provision', id: '4a' },
      '§ 4 a, stk. 2, nr. 1, litra b',
    ],
    [`§${nbsp}76`, { kind: 'provision', id: '76' }, '§ 76'],
    ['Kapitel 3a', { kind: 'chapter', id: '3a' }, 'Kapitel 3a'],
    [`Kapitel${nbsp}76`, { kind: 'chapter', id: '76' }, 'Kapitel 76'],
    ['Kapitel IV', { kind: 'chapter', id: 'iv' }, 'Kapitel iv'],
    ['Bilag 1', { kind: 'annex', id: '1' }, 'Bilag 1'],
  ] as const)('keeps accepting %j', (address, parsed, normalized) => {
    expect(parseProvisionAddress(address)).toMatchObject(parsed);
    expect(normalizeProvisionAddress(address)).toBe(normalized);
  });

  it.each([
    ['§ 1.', { kind: 'provision', id: '1' }, '§ 1'],
    ['§ 21 b.', { kind: 'provision', id: '21b' }, '§ 21 b'],
    ['§ 62 æ.', { kind: 'provision', id: '62æ' }, '§ 62 æ'],
    [`§${nbsp}1${nbsp}a.`, { kind: 'provision', id: '1a' }, '§ 1 a'],
    ['§  9 x.', { kind: 'provision', id: '9x' }, '§ 9 x'],
    ['§ 4, stk. 2.', { kind: 'provision', id: '4', subsection: '2' }, '§ 4, stk. 2'],
    ['Kapitel 3 a', { kind: 'chapter', id: '3a' }, 'Kapitel 3a'],
    [`Kapitel 9${nbsp}b`, { kind: 'chapter', id: '9b' }, 'Kapitel 9b'],
    ['Bilag A', { kind: 'annex', id: 'a' }, 'Bilag a'],
    ['Bilag 2 b', { kind: 'annex', id: '2b' }, 'Bilag 2b'],
    ['§§ 166-167.', { kind: 'range', id: '166-167' }, '§§ 166-167'],
    [`§§${nbsp}745-745 b.`, { kind: 'range', id: '745-745b' }, '§§ 745-745 b'],
    ['§§ 166 – 167', { kind: 'range', id: '166-167' }, '§§ 166-167'],
    ['§ 31 D,', { kind: 'provision', id: '31d' }, '§ 31 d'],
    ['§ 328-337.', { kind: 'range', id: '328-337' }, '§§ 328-337'],
    ['§§ 15 c og 15 d.', { kind: 'pair', id: '15cog15d' }, '§§ 15 c og 15 d'],
  ] as const)('accepts the outline label form %j', (address, parsed, normalized) => {
    expect(parseProvisionAddress(address)).toEqual(parsed);
    expect(normalizeProvisionAddress(address)).toBe(normalized);
  });

  it.each([
    'stk. 2',
    'Artikel 6',
    '§ mangler',
    '',
    '   ',
    '.',
    '§ 1..',
    '§ 1, 2. pkt..',
    '§ 1, 2 pkt.',
    '§ 1, 0. pkt.',
    '§ 1, 1.- pkt.',
    '§ 1, 1. og pkt.',
    '§ 1, 2. pkt., stk. 3',
    '§ 1, 2. pkt., 3. pkt.',
    '§ 1, 3.-1. pkt.',
    'Kapitel 3, 2. pkt.',
    '§§ 166',
    '§§ 166-167, stk. 2',
    'Bilag',
    'Kapitel',
    'Bilag AB',
    'Første bog.',
    'Andet afsnit.',
  ])('rejects %j', (address) => {
    expect(parseProvisionAddress(address)).toBeNull();
    expect(normalizeProvisionAddress(address)).toBeNull();
  });
});

describe('matchAddress', () => {
  it.each([
    ['§ 21 b.', { localId: '21b' }, 'exact'],
    ['§ 31 D', { localId: '31D,' }, 'exact'],
    ['§ 31 D', { label: '§ 31 D,', localId: '31' }, 'exact'],
    ['§ 31', { label: '§ 31 D,', localId: '31' }, null],
    ['§ 2', { label: '2. Definitioner', localId: '2' }, null],
    ['§ 38', { localId: '36–40' }, 'range'],
    ['§ 38', { label: '§§ 36—40.', localId: '36' }, 'range'],
    ['§ 15 d', { localId: '15cog15d' }, 'range'],
    ['§ 15 c', { label: '§§ 15 c og 15 e.' }, 'range'],
    ['§ 15 d', { label: '§§ 15 c og 15 e.' }, null],
    ['§ 15 e', { label: '§§ 15 c og 15 e.' }, 'range'],
    ['Kapitel 9 b', { localId: '9b' }, 'exact'],
    ['Bilag A', { localId: 'A' }, 'exact'],
    ['§ 1', { localId: ' ', label: '§ 1.' }, 'exact'],
    ['Kapitel 3 a', { label: `Kapitel 3${nbsp}a` }, 'exact'],
    ['§§ 166-167', { localId: '166-167' }, 'exact'],
    ['§ 166', { localId: '166-167' }, 'range'],
    ['§ 167.', { localId: '166-167' }, 'range'],
    ['§ 167', { label: '§§ 166-167.' }, 'range'],
    ['§ 167, stk. 2', { localId: '166-167' }, 'range'],
    ['§ 165', { localId: '166-167' }, null],
    ['§ 168', { localId: '166-167' }, null],
    ['§ 745', { localId: '745-745b' }, 'range'],
    ['§ 745 b', { localId: '745-745b' }, 'range'],
    ['§ 745 c', { localId: '745-745b' }, null],
    ['§ 744 z', { localId: '745-745b' }, null],
    ['§ 62 z', { localId: '62v-62æ' }, 'range'],
    ['§ 62 æ', { localId: '62z-62ø' }, 'range'],
    ['§ 62 å', { localId: '62z-62ø' }, null],
    ['§ 62 ø', { localId: '62æ-62å' }, 'range'],
    ['§ 62 ä', { localId: '62-63' }, null],
    ['§ 21', { localId: '21b' }, null],
    ['Kapitel 3', { localId: '1-5' }, null],
    ['§§ 166-167', { localId: '160-170' }, null],
    ['§ 1', {}, null],
  ] as const)('matches %j against %j as %s', (address, source, expected) => {
    const parsed = parseProvisionAddress(address);
    if (!parsed) throw new Error(`Expected ${address} to parse.`);
    expect(matchAddress(parsed, source)).toBe(expected);
  });
});

describe('parseCitation with a terminal provision', () => {
  it.each([
    ['LOV nr 765 af 08/09/2026 § 1.', '§ 1'],
    ['LOV nr 765 af 08/09/2026 § 21 b.', '§ 21 b'],
    ['LOV nr 765 af 08/09/2026, § 4, stk. 2.', '§ 4, stk. 2'],
    ['LOV nr 765 af 08/09/2026 §§ 166-167.', '§§ 166-167'],
    ['LOV nr 765 af 08/09/2026 § 31 D,', '§ 31 d'],
    ['LOV nr 765 af 08/09/2026 §§ 15 c og 15 d.', '§§ 15 c og 15 d'],
    ['LOV nr 765 af 08/09/2026 § 2, 2. pkt.', '§ 2, 2. pkt.'],
    ['LOV nr 765 af 08/09/2026 § 2, stk. 1, 2. pkt', '§ 2, stk. 1, 2. pkt.'],
    ['LOV nr 765 af 08/09/2026 § 2 nr. 1 2. punktum', '§ 2, nr. 1, 2. pkt.'],
    ['LOV nr 765 af 08/09/2026 § 2 litra a, 1. og 2. pkt.', '§ 2, litra a, 1. og 2. pkt.'],
    ['LOV nr 765 af 08/09/2026 § 2, 1. – 3. pkt.', '§ 2, 1.-3. pkt.'],
  ])('peels %j', (citation, provision) => {
    expect(parseCitation(citation)).toEqual({
      identifier: expect.objectContaining({ kind: 'dated', path: '/eli/regel/lov/2026/09/08/765' }),
      provision,
    });
  });

  it('still rejects an unparseable provision', () => {
    expect(parseCitation('LOV nr 765 af 08/09/2026 § mangler')).toEqual({ identifier: null });
  });
});

it('parses every address example in the provisions reference topic', () => {
  const examples = reference('provisions').entries.flatMap((entry) =>
    'form' in entry && entry.form !== 'selector' ? entry.examples : [],
  );
  expect(examples).toEqual(expect.arrayContaining(['§§ 166-167', 'Kapitel 3 a', 'Bilag A']));
  expect(examples.filter((example) => parseProvisionAddress(example) === null)).toEqual([]);
});

describe('address parsing cost', () => {
  const base = 5_000;
  const charsPerBatch = 64 * base;
  const section: ProvisionAddress = { kind: 'provision', id: '1' };
  const exercise = (address: string) => {
    const parsed = parseProvisionAddress(address);
    normalizeProvisionAddress(address);
    if (parsed) matchAddress(parsed, { localId: '1-2' });
    matchAddress(section, { label: address });
  };
  function cpuMs(run: () => void): number {
    const start = process.threadCpuUsage();
    run();
    const { user, system } = process.threadCpuUsage(start);
    return (user + system) / 1_000;
  }
  /**
   * Least per-call CPU time over a few batches; a pause only ever adds time. Single calls are
   * checked against the absolute bound first, so a slow parser fails before any batch runs.
   */
  function perCallMs(input: string): number {
    const limitMs = input.length / 1_000;
    let least = Number.POSITIVE_INFINITY;
    for (let round = 0; round < 3 && least >= limitMs; round++) {
      least = Math.min(
        least,
        cpuMs(() => exercise(input)),
      );
    }
    expect(least, `CPU ms for ${input.length} characters`).toBeLessThan(limitMs);
    const calls = Math.max(1, charsPerBatch / input.length);
    for (let round = 0; round < 3; round++) {
      const total = cpuMs(() => {
        for (let call = 0; call < calls; call++) exercise(input);
      });
      least = Math.min(least, total / calls);
    }
    return least;
  }

  it.each([
    ['section', (size: number) => `§ 1${' '.repeat(size)}!`],
    ['section letter', (size: number) => `§ 1 a${' '.repeat(size)}!`],
    ['subsection', (size: number) => `§ 1, stk.${' '.repeat(size)}!`],
    ['separators', (size: number) => `§ 1${', '.repeat(size / 2)}!`],
    ['sign', (size: number) => `§${' '.repeat(size)}!`],
    ['no-break space', (size: number) => `§ 1${nbsp.repeat(size)}!`],
    ['range', (size: number) => `§§ 1${' '.repeat(size)}!`],
    ['range bound', (size: number) => `§§ 1 -${' '.repeat(size)}!`],
    ['pair', (size: number) => `§ 1 og${' '.repeat(size)}!`],
    ['sentence', (size: number) => `§ 1, 1.${' '.repeat(size)}!`],
    ['sentence pair', (size: number) => `§ 1, 1. og${' '.repeat(size)}!`],
    ['sentence range', (size: number) => `§ 1, 1.-${'1'.repeat(size)}. pkt.`],
    ['repeated sentences', (size: number) => `§ 1, ${'1. og '.repeat(size / 6)}!`],
    ['chapter', (size: number) => `Kapitel${' '.repeat(size)}!`],
    ['annex', (size: number) => `Bilag 1${' '.repeat(size)}!`],
    ['numeral', (size: number) => `Kapitel ${'i'.repeat(size)}!`],
    ['digits', (size: number) => `§ ${'1'.repeat(size)}`],
    ['line', (size: number) => `${'§1 x'.repeat(size / 4)}\ny`],
    ['breaks', (size: number) => '  \r\n'.repeat(size / 4)],
    ['section breaks', (size: number) => `§ 1${'  \r\n'.repeat(size / 4)}!`],
  ] as const)('stays linear in the address length: %s', { timeout: 0 }, (_, make) => {
    for (let size = base * 2; size <= base * 64; size *= 2) {
      const bound = 4 * (size / base);
      let growth = Number.POSITIVE_INFINITY;
      for (let pair = 0; pair < 5 && growth >= bound; pair++) {
        const small = perCallMs(make(base));
        const large = perCallMs(make(size));
        growth = Math.min(growth, large / Math.max(small, 1e-4));
      }
      expect(growth, `growth from ${base} to ${size} characters`).toBeLessThan(bound);
    }
  });
});
