import { formatItemTypeExtensions, hasItemTypeExtension, isItemType } from '@item-types';
import { describe, expect, it } from 'vitest';

describe('item type extensions', () => {
  it('accepts only the extensions listed for the type, case-insensitively', () => {
    expect(hasItemTypeExtension('asset', 'Scene.ZIP')).toBe(true);
    expect(hasItemTypeExtension('asset', 'scene.jasset')).toBe(true);
    expect(hasItemTypeExtension('profile', 'default.profile')).toBe(true);
    expect(hasItemTypeExtension('profile', 'default.json')).toBe(false);
    expect(hasItemTypeExtension('package', 'notzip.zip.txt')).toBe(false);
  });

  it('lists the extensions as a sentence', () => {
    expect(formatItemTypeExtensions('asset')).toBe('.asset, .jasset or .zip');
    expect(formatItemTypeExtensions('recording')).toBe('.osrec or .osrectxt');
    expect(formatItemTypeExtensions('profile')).toBe('.profile');
  });

  it('recognizes only known item types', () => {
    expect(isItemType('webpanel')).toBe(true);
    expect(isItemType('')).toBe(false);
    expect(isItemType(undefined)).toBe(false);
  });
});
