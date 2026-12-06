/**
 * Get Involved: a brand-new visitor sees concrete first steps with working links.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../services/volunteerService', () => ({
  submitVolunteerApplication: vi.fn(),
}));

vi.mock('../utils/userNotices', () => ({
  pingUserNotices: vi.fn(),
}));

import GetInvolved from '../pages/GetInvolved';
import { DISCORD_URL, X_URL, YOUTUBE_URL } from '../constants/communityLinks';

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

describe('GetInvolved spread the word', () => {
  const renderPage = () =>
    render(
      <MemoryRouter>
        <GetInvolved />
      </MemoryRouter>
    );

  it('links the official YouTube, X and Discord from the shared config', () => {
    renderPage();
    const section = screen
      .getByRole('heading', { name: /spread the word/i })
      .closest('section');
    const s = within(section);
    expect(
      s.getByRole('link', { name: /subscribe on youtube/i }).getAttribute('href')
    ).toBe(YOUTUBE_URL);
    expect(
      s.getByRole('link', { name: /follow on x/i }).getAttribute('href')
    ).toBe(X_URL);
    expect(
      s.getByRole('link', { name: /join the discord/i }).getAttribute('href')
    ).toBe(DISCORD_URL);
  });

  it('copies the site link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    renderPage();
    fireEvent.click(
      screen.getByRole('button', { name: /copy link to together forge/i })
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/`)
    );
    expect(await screen.findByRole('button', { name: /link copied/i })).toBeTruthy();
  });

  it('offers native share when the browser supports it', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    try {
      renderPage();
      fireEvent.click(screen.getByRole('button', { name: /share together forge/i }));
      await waitFor(() => expect(share).toHaveBeenCalled());
      expect(share.mock.calls[0][0].url).toBe(`${window.location.origin}/`);
      expect(share.mock.calls[0][0].text).toBe(
        'Together Forge is a community-supported indie game studio. Come help make games with us.'
      );
    } finally {
      delete navigator.share;
    }
  });

  it('sits right before Support the Studio, after the other paths', () => {
    const { container } = renderPage();
    const ids = Array.from(container.querySelectorAll('section[id]')).map(
      (el) => el.id
    );
    const spread = ids.indexOf('spread-the-word');
    expect(spread).toBeGreaterThan(-1);
    expect(ids[spread + 1]).toBe('support-studio');
    expect(ids.indexOf('game-development')).toBeLessThan(spread);
    expect(ids.indexOf('ideas-feedback')).toBeLessThan(spread);
    expect(ids.indexOf('platform-skills')).toBeLessThan(spread);
  });

  it('has a quiet link to website suggestions', () => {
    renderPage();
    expect(
      screen
        .getByRole('link', { name: /suggest a website improvement/i })
        .getAttribute('href')
    ).toBe('/suggestions');
  });
});
