import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HappeningNowCard from '../components/home/HappeningNowCard';
import { buildHappeningNowRows } from '../utils/happeningNow';

function renderCard(props) {
  return render(
    <MemoryRouter>
      <HappeningNowCard {...props} />
    </MemoryRouter>
  );
}

describe('HappeningNowCard', () => {
  it('shows three clickable rows and keeps both buttons', () => {
    renderCard({
      rows: buildHappeningNowRows({
        openTasks: 14,
        newestIdea: { id: 'i1', title: 'Grapple', author: 'maya' },
        ideasLoaded: true,
        current: { kind: 'question', id: 'q1', title: 'Revive rules?' },
      }),
    });
    expect(screen.getByRole('heading', { name: 'Happening now' })).toBeTruthy();
    expect(screen.getByTestId('happening-row-tasks').getAttribute('href')).toBe('/open-work');
    expect(screen.getByText('14 tasks ready to claim')).toBeTruthy();
    expect(screen.getByTestId('happening-row-idea').getAttribute('href')).toBe('/ideas/i1');
    expect(screen.getByText('by maya')).toBeTruthy();
    expect(screen.getByTestId('happening-row-current').getAttribute('href')).toBe('/questions/q1');
    expect(screen.getByText('Join the work')).toBeTruthy();
    expect(screen.getByText(/discord/i)).toBeTruthy();
    expect(screen.queryByText('Open the Forge')).toBeNull();
  });

  it('clamps long titles to two lines', () => {
    renderCard({
      rows: buildHappeningNowRows({
        newestIdea: { id: 'i1', title: 'A very long idea title '.repeat(10), author: null },
      }),
    });
    const title = screen.getByText(/A very long idea title/);
    expect(title.className).toMatch(/line-clamp-2/);
  });

  it('shows a steady placeholder while loading', () => {
    renderCard({ rows: [], loading: true });
    const list = screen.getByRole('list', { name: 'Happening now' });
    expect(list.getAttribute('aria-busy')).toBe('true');
    expect(list.querySelectorAll('li')).toHaveLength(3);
    expect(screen.queryAllByRole('link', { name: /ready to claim/ })).toHaveLength(0);
  });

  it('marks fallback rows', () => {
    renderCard({ rows: buildHappeningNowRows() });
    for (const key of ['tasks', 'idea', 'current']) {
      expect(screen.getByTestId(`happening-row-${key}`).dataset.fallback).toBe('true');
    }
  });
});
