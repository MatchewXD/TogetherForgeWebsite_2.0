/**
 * Get Involved: nothing between the header and the paths, the paths in order, and the community invitation.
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

const renderGetInvolved = () =>
  render(
    <MemoryRouter>
      <GetInvolved />
    </MemoryRouter>
  );

describe('GetInvolved under the header', () => {
  it('has no Start here block and no "Questions first?" help line', () => {
    const { container } = renderGetInvolved();
    expect(screen.queryByRole('heading', { name: /start here/i })).toBeNull();
    expect(container.querySelector('#start-here')).toBeNull();
    expect(screen.queryByRole('link', { name: /join or sign in/i })).toBeNull();

    expect(screen.queryByText(/questions first/i)).toBeNull();
    expect(screen.queryByRole('link', { name: /^faq$/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /how it works/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /report a bug/i })).toBeNull();
    expect(
      screen.queryByRole('link', { name: /suggest a website improvement/i })
    ).toBeNull();
  });
});

describe('GetInvolved join the community', () => {
  it('invites people to Discord and X', () => {
    renderGetInvolved();
    const section = screen
      .getByRole('heading', { name: /^join the community$/i })
      .closest('section');
    expect(section.id).toBe('community');
    const s = within(section);
    expect(s.getByText(/come say hi on discord/i)).toBeTruthy();
    expect(
      s.getByRole('link', { name: /join the discord/i }).getAttribute('href')
    ).toBe(DISCORD_URL);
    expect(
      s.getByRole('link', { name: /follow on x/i }).getAttribute('href')
    ).toBe(X_URL);
    expect(screen.queryByText(/coordinate on discord/i)).toBeNull();
  });

  it('ends the paths with Platform skills, community, spread the word, then support', () => {
    const { container } = renderGetInvolved();
    const ids = Array.from(container.querySelectorAll('section[id]')).map(
      (el) => el.id
    );
    expect(ids).toEqual([
      'game-development',
      'ideas-feedback',
      'content-creation',
      'community-moderation',
      'platform-skills',
      'community',
      'spread-the-word',
      'support-studio',
    ]);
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

  it('is a centered section like Platform & Other Skills', () => {
    const { container } = renderPage();
    const section = container.querySelector('#spread-the-word');
    expect(section.querySelector('.mx-auto.text-center')).toBeTruthy();
    expect(
      section.querySelector('[data-testid="share-actions"]').closest('.max-w-2xl')
    ).toBeNull();
  });

  it('puts every action in one row of equal-width buttons (2 columns on phones)', () => {
    const { container } = renderPage();
    const section = container.querySelector('#spread-the-word');
    const s = within(section);
    const row = section.querySelector('[data-testid="share-actions"]');
    expect(row.className).toContain('grid-cols-2');
    expect(row.className).toContain('md:grid-flow-col');
    expect(row.className).toContain('md:auto-cols-fr');
    const actions = [
      s.getByRole('button', { name: /copy link to together forge/i }),
      s.getByRole('link', { name: /subscribe on youtube/i }),
      s.getByRole('link', { name: /follow on x/i }),
      s.getByRole('link', { name: /join the discord/i }),
    ];
    for (const el of actions) {
      expect(el.parentElement).toBe(row);
      expect(el.className).toContain('w-full');
    }
  });
});
