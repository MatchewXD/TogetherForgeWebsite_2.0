/**
 * Get Involved: a brand-new visitor sees concrete first steps with working links.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../services/volunteerService', () => ({
  submitVolunteerApplication: vi.fn(),
}));

vi.mock('../utils/userNotices', () => ({
  pingUserNotices: vi.fn(),
}));

import GetInvolved from '../pages/GetInvolved';

describe('GetInvolved start here', () => {
  it('shows first steps that link to sign-in, open work and ideas', () => {
    render(
      <MemoryRouter>
        <GetInvolved />
      </MemoryRouter>
    );

    expect(
      screen.getByRole('heading', { name: /new here\? start here/i })
    ).toBeTruthy();

    expect(
      screen.getByRole('link', { name: /join or sign in/i }).getAttribute('href')
    ).toBe('/account?next=%2Fopen-work');
    expect(
      screen.getByRole('link', { name: /see open work/i }).getAttribute('href')
    ).toBe('/open-work');
    expect(
      screen.getByRole('link', { name: /browse ideas/i }).getAttribute('href')
    ).toBe('/ideas');
    expect(
      screen.getByRole('link', { name: /report a bug/i }).getAttribute('href')
    ).toBe('/bugs/report');
    expect(
      screen.getByRole('link', { name: /^faq$/i }).getAttribute('href')
    ).toBe('/faq');
  });
});
