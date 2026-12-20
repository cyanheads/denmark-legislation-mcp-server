/**
 * @fileoverview Searchable ministries and authorities from the Retsinformation website.
 * @module services/reference/ministries
 */

import { z } from '@cyanheads/mcp-ts-core';
import { validationError } from '@cyanheads/mcp-ts-core/errors';
import { matchNames } from './match-names.js';

/** A ministry or authority selectable in website search. */
export const ministryReferenceSchema = z.object({
  id: z.int().positive().describe('Numeric website search ministry ID.'),
  name: z.string().describe('Exact Danish ministry or authority name.'),
});
type MinistryReference = z.infer<typeof ministryReferenceSchema>;

/** Search filter accepting the authority's name or numeric ID. */
export const ministryFilterSchema = z
  .union([
    z.string().trim().describe('Danish ministry name or numeric ID from topic ministries.'),
    z.int().describe('Numeric website ministry ID from topic ministries.'),
  ])
  .optional();

const snapshot: readonly (readonly [id: number, name: string])[] = [
  [216, 'Beskæftigelses- og Ligestillingsministeriet'],
  [30, 'Beskæftigelsesministeriet'],
  [210, 'By-, Land- og Transportministeriet'],
  [179, 'Børne- og Undervisningsministeriet'],
  [212, 'Børne-, Ældre- og Boligministeriet'],
  [166, 'Erhvervsministeriet'],
  [5, 'Finansministeriet'],
  [23, 'Folketinget'],
  [208, 'Forsknings-, Uddannelses- og Digitaliseringsministeriet'],
  [7, 'Forsvarsministeriet'],
  [189, 'Indenrigs- og Sundhedsministeriet'],
  [1, 'Justitsministeriet'],
  [180, 'Klima-, Energi- og Forsyningsministeriet'],
  [11, 'Kulturministeriet'],
  [217, 'Miljøministeriet'],
  [184, 'Ministeriet for Fødevarer, Landbrug og Fiskeri'],
  [202, 'Ministeriet for Grøn Trepart'],
  [207, 'Ministeriet for Natur og Dyrevelfærd'],
  [201, 'Ministeriet for Samfundssikkerhed og Beredskab'],
  [215, 'Skatte- og Vækstministeriet'],
  [14, 'Skatteministeriet'],
  [188, 'Social- og Boligministeriet'],
  [213, 'Socialministeriet'],
  [16, 'Statsministeriet'],
  [209, 'Sundheds- og Kirkeministeriet'],
  [142, 'Uddannelses- og Forskningsministeriet'],
  [19, 'Udenrigsministeriet'],
  [168, 'Udlændinge- og Integrationsministeriet'],
  [214, 'Undervisningsministeriet'],
  [211, 'Økonomi- og Indenrigsministeriet'],
];

/** Ministry vocabulary from the website’s /api/ressort endpoint. */
export const ministries = snapshot.map(([id, name]) => ({ id, name }));

/** Resolve a known ministry name or numeric search ID. */
export function resolveMinistry(value: string | number): MinistryReference {
  const key = String(value).trim();
  const matches = /^\d+$/u.test(key)
    ? ministries.filter(({ id }) => String(id) === key)
    : matchNames(ministries, key);
  const [ministry] = matches;
  if (ministry && matches.length === 1) return ministry;
  throw validationError(
    matches.length > 1
      ? 'The ministry name is ambiguous. Use a numeric ID from dklaw_list_reference.'
      : 'Unknown ministry. Use an ID or exact name from dklaw_list_reference.',
    {
      reason: 'invalid_filter',
      recovery: {
        hint: 'Call dklaw_list_reference with topic ministries and use an ID or exact name.',
      },
    },
  );
}
