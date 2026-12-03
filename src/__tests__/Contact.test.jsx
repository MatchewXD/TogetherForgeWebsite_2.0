/**
 * Contact page (Forge #422): sends through contactService, shows clear
 * success and error states, and no longer saves to localStorage.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  submitContactMessage: vi.fn(),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
  },
}));

vi.mock('../context/ReportConcernContext', () => ({
  useReportConcern: () => ({ openReportConcern: vi.fn() }),
}));

vi.mock('../services/contactService', async (importOriginal) => ({
  ...(await importOriginal()),
  submitContactMessage: mocks.submitContactMessage,
}));

import Contact from '../pages/Contact';

function renderPage() {
  return render(
    <MemoryRouter>
      <Contact />
    </MemoryRouter>
  );
}

function signedIn() {
  mocks.getSession.mockResolvedValue({
    data: { session: { user: { id: 'u1', email: 'ada@example.com' } } },
  });
}

async function fillAndSend() {
  fireEvent.change(await screen.findByLabelText('NAME'), { target: { value: 'Ada' } });
  fireEvent.change(screen.getByLabelText('MESSAGE'), { target: { value: 'Hello team' } });
  fireEvent.click(screen.getByRole('button', { name: /send message/i }));
}

describe('Contact page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });
  afterEach(cleanup);

  it('asks signed-out visitors to sign in', async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null } });
    renderPage();
    expect(await screen.findByRole('heading', { name: /sign in required/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /send message/i })).toBeNull();
  });

  it('sends through the service and shows a success state', async () => {
    signedIn();
    mocks.submitContactMessage.mockResolvedValue({ ok: true });
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    renderPage();
    await fillAndSend();

    expect(await screen.findByRole('heading', { name: /message sent/i })).toBeTruthy();
    expect(mocks.submitContactMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Ada',
        email: 'ada@example.com',
        message: 'Hello team',
        honeypot: '',
      })
    );
    expect(setItem).not.toHaveBeenCalledWith('tf_contact_messages', expect.anything());
    expect(localStorage.getItem('tf_contact_messages')).toBeNull();
    setItem.mockRestore();
  });

  it('shows the error and keeps the message when sending fails', async () => {
    signedIn();
    mocks.submitContactMessage.mockResolvedValue({
      ok: false,
      error: 'Your message could not be sent right now.',
    });
    renderPage();
    await fillAndSend();

    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be sent/i);
    expect(screen.getByLabelText('MESSAGE').value).toBe('Hello team');
    expect(screen.queryByRole('heading', { name: /message sent/i })).toBeNull();
  });

  it('disables the button while sending', async () => {
    signedIn();
    let resolve;
    mocks.submitContactMessage.mockReturnValue(new Promise((r) => { resolve = r; }));
    renderPage();
    await fillAndSend();
    const button = await screen.findByRole('button', { name: /sending/i });
    expect(button.disabled).toBe(true);
    resolve({ ok: true });
    await waitFor(() => expect(screen.getByRole('heading', { name: /message sent/i })).toBeTruthy());
  });
});
