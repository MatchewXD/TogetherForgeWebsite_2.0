import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({
  session: null,
  channels: [],
  removed: [],
}));

vi.mock('../lib/supabase', () => {
  const makeChannel = (name) => {
    const channel = {
      name,
      bindings: [],
      on: vi.fn((type, filter, cb) => {
        channel.bindings.push({ type, filter, cb });
        return channel;
      }),
      subscribe: vi.fn(() => channel),
    };
    state.channels.push(channel);
    return channel;
  };
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({
      data: { avatar_url: null, username: 'member' },
      error: null,
    }),
  };
  return {
    supabase: {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: state.session } })),
        onAuthStateChange: vi.fn(() => ({
          data: { subscription: { unsubscribe: vi.fn() } },
        })),
        signOut: vi.fn(async () => ({})),
      },
      from: vi.fn(() => query),
      channel: vi.fn((name) => makeChannel(name)),
      removeChannel: vi.fn((ch) => {
        state.removed.push(ch);
      }),
    },
  };
});

vi.mock('../components/account/AvatarMenu', () => ({
  default: () => null,
}));

import Navbar from '../components/Navbar';

function renderNavbar() {
  return render(
    <MemoryRouter>
      <Navbar />
    </MemoryRouter>
  );
}

describe('Navbar profile realtime', () => {
  beforeEach(() => {
    state.session = null;
    state.channels = [];
    state.removed = [];
  });

  it('opens no Realtime channel for signed-out visitors', async () => {
    const { supabase } = await import('../lib/supabase');
    renderNavbar();
    await waitFor(() => expect(supabase.auth.getSession).toHaveBeenCalled());
    // let the session promise settle
    await Promise.resolve();
    expect(state.channels).toHaveLength(0);
  });

  it('subscribes signed-in members to their own profile row only', async () => {
    state.session = { user: { id: 'user-1' } };
    const { unmount } = renderNavbar();
    await waitFor(() => expect(state.channels).toHaveLength(1));
    const [channel] = state.channels;
    expect(channel.bindings[0].filter).toMatchObject({
      schema: 'public',
      table: 'profiles',
      filter: 'id=eq.user-1',
    });
    unmount();
    expect(state.removed).toContain(channel);
  });
});
