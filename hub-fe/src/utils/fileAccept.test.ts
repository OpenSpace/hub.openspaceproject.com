import { describe, expect, it } from 'vitest';
import { matchesAccept } from './fileAccept';

const file = (name: string, type = '') => new File([''], name, { type });

describe('matchesAccept', () => {
  it('matches extensions case-insensitively', () => {
    expect(matchesAccept(file('scene.ZIP'), '.zip,.asset,.jasset')).toBe(true);
    expect(matchesAccept(file('scene.asset'), '.zip,.asset,.jasset')).toBe(true);
    expect(matchesAccept(file('scene.profile'), '.zip,.asset,.jasset')).toBe(false);
  });

  it('does not match an extension that is only part of the name', () => {
    expect(matchesAccept(file('zip.txt'), '.zip')).toBe(false);
  });

  it('matches MIME wildcards and exact MIME types', () => {
    expect(matchesAccept(file('photo.png', 'image/png'), 'image/*')).toBe(true);
    expect(matchesAccept(file('notes.txt', 'text/plain'), 'image/*')).toBe(false);
    expect(matchesAccept(file('data.json', 'application/json'), 'application/json')).toBe(true);
  });

  it('accepts anything for a catch-all', () => {
    expect(matchesAccept(file('anything.bin'), '*/*')).toBe(true);
  });
});
