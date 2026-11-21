import { describe, it, expect } from 'vitest';
import { safeNextPath, signInPath } from '../utils/safeNextPath';

describe('safeNextPath', () => {
  it('keeps same-site paths', () => {
    expect(safeNextPath('/dashboard')).toBe('/dashboard');
    expect(safeNextPath('/report-bug?from=nav#top')).toBe('/report-bug?from=nav#top');
    expect(safeNextPath('  /account  ')).toBe('/account');
  });

  it('rejects empty and relative values', () => {
    expect(safeNextPath(null)).toBeNull();
    expect(safeNextPath(undefined)).toBeNull();
    expect(safeNextPath('')).toBeNull();
    expect(safeNextPath('dashboard')).toBeNull();
  });

  it('rejects off-site redirects', () => {
    expect(safeNextPath('https://evil.example')).toBeNull();
    expect(safeNextPath('//evil.example')).toBeNull();
    expect(safeNextPath('/\\evil.example')).toBeNull();
    expect(safeNextPath('/x?u=https://evil.example')).toBeNull();
    expect(safeNextPath('javascript:alert(1)')).toBeNull();
  });

  it('rejects control characters', () => {
    expect(safeNextPath('/\t/evil.example')).toBeNull();
    expect(safeNextPath('/a\nb')).toBeNull();
  });
});

describe('signInPath', () => {
  it('links to /account with the page to return to', () => {
    expect(signInPath('/projects/tether/board')).toBe(
      '/account?next=%2Fprojects%2Ftether%2Fboard'
    );
    expect(signInPath('/ideas/submit?x=1')).toBe(
      '/account?next=%2Fideas%2Fsubmit%3Fx%3D1'
    );
  });

  it('falls back to /account for unsafe or self targets', () => {
    expect(signInPath('')).toBe('/account');
    expect(signInPath(null)).toBe('/account');
    expect(signInPath('//evil.example')).toBe('/account');
    expect(signInPath('/account')).toBe('/account');
    expect(signInPath('/account/profile')).toBe('/account');
  });
});
