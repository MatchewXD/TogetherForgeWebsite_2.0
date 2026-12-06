/**
 * Legal pages (Forge #473): the Guidelines show a "Last updated" date like
 * Terms, and the internal trademark note is gone from the public Terms.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Guidelines from '../pages/Guidelines';
import Terms from '../pages/Terms';
import { LEGAL_PUBLISH_DATE } from '../constants/legal';
import { termsSections } from '../content/legal/termsContent';

afterEach(cleanup);

describe('legal pages', () => {
  it('renders the Last updated date on the Guidelines page', () => {
    render(
      <MemoryRouter>
        <Guidelines />
      </MemoryRouter>,
    );
    expect(screen.getByText(`Last updated: ${LEGAL_PUBLISH_DATE}`)).toBeTruthy();
  });

  it('renders the Last updated date on the Terms page', () => {
    render(
      <MemoryRouter>
        <Terms />
      </MemoryRouter>,
    );
    expect(screen.getByText(`Last updated: ${LEGAL_PUBLISH_DATE}`)).toBeTruthy();
  });

  it('does not include the internal registration-symbol note in the Terms', () => {
    const text = JSON.stringify(termsSections);
    expect(text).not.toMatch(/registration symbol/i);
    expect(text).toContain('“Together Forge” is a trademark of Together Forge LLC.');
  });
});
