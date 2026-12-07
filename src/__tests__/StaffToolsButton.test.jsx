import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import StaffToolsButton from '../components/ui/StaffToolsButton';
import Modal from '../components/ui/Modal';

function renderButton(props, children) {
  return render(
    <MemoryRouter>
      <StaffToolsButton {...props}>{children}</StaffToolsButton>
    </MemoryRouter>
  );
}

describe('StaffToolsButton', () => {
  it('renders nothing unless visible (fails closed)', () => {
    const { container } = renderButton({}, <p>Secret tool</p>);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByText('Secret tool')).not.toBeInTheDocument();
  });

  it('renders nothing for visitors even with a link', () => {
    const { container } = renderButton({ visible: false, to: '/moderator' });
    expect(container).toBeEmptyDOMElement();
  });

  it('is clearly labelled staff-only', () => {
    renderButton({ visible: true }, <p>Tool</p>);
    const btn = screen.getByRole('button', { name: /staff tools/i });
    expect(btn).toHaveAccessibleName(/only staff see this/i);
  });

  it('prefixes a custom label with Staff', () => {
    renderButton({ visible: true, label: 'Edit page', to: '/projects/edit' });
    const link = screen.getByRole('link', { name: /Staff · Edit page/ });
    expect(link).toHaveAttribute('href', '/projects/edit');
  });

  it('keeps tools out of the page until opened, then shows them in a staff drawer', () => {
    renderButton(
      { visible: true, label: 'Published expenses', title: 'Publish studio expenses' },
      <p>Expense editor</p>
    );
    expect(screen.queryByText('Expense editor')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Published expenses/ }));
    const dialog = screen.getByRole('dialog', { name: 'Publish studio expenses' });
    expect(dialog).toHaveTextContent('Staff only');
    expect(dialog).toHaveTextContent('Expense editor');

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Close staff tools' }).at(-1)
    );
    expect(screen.queryByText('Expense editor')).not.toBeInTheDocument();
  });

  it('closes on Escape', () => {
    renderButton({ visible: true }, <p>Tool body</p>);
    fireEvent.click(screen.getByRole('button', { name: /staff tools/i }));
    expect(screen.getByText('Tool body')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Tool body')).not.toBeInTheDocument();
  });

  it('leaves Escape to a form modal opened inside the drawer', () => {
    const onModalClose = vi.fn();
    renderButton(
      { visible: true },
      <>
        <p>Tool body</p>
        <Modal isOpen onClose={onModalClose} title="Edit row">
          <p>Form</p>
        </Modal>
      </>
    );
    fireEvent.click(screen.getByRole('button', { name: /staff tools/i }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onModalClose).toHaveBeenCalled();
    expect(screen.getByText('Tool body')).toBeInTheDocument();
  });

  it('runs onClick in action mode', () => {
    const onClick = vi.fn();
    renderButton({ visible: true, label: 'Ask a question', onClick });
    fireEvent.click(screen.getByRole('button', { name: /Staff · Ask a question/ }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
