// @vitest-environment jsdom

import { Modal, Select, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from '@fun-code/ui';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

function ModalHarness(): ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
      >
        Open Modal
      </button>
      <Modal
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        title="Confirm Submission"
        description="Review before submitting."
      >
        <p>Modal content body</p>
      </Modal>
    </div>
  );
}

describe('Shared UI Primitives — Interactive DOM Behaviour', () => {
  afterEach(() => {
    cleanup();
    document.body.style.overflow = '';
  });

  it('Modal locks body scroll, supports Escape & backdrop close, and restores focus', async () => {
    document.body.style.overflow = 'auto';
    render(<ModalHarness />);

    const trigger = screen.getByRole('button', { name: 'Open Modal' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Confirm Submission' });
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Close modal' }),
    );

    // Escape / cancel event closes modal and restores overflow + focus
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Confirm Submission' }),
      ).toBeNull();
    });
    expect(document.body.style.overflow).toBe('auto');
    expect(document.activeElement).toBe(trigger);

    // Re-open and test backdrop click
    fireEvent.click(trigger);
    const reopenedDialog = screen.getByRole('dialog', {
      name: 'Confirm Submission',
    });
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.click(reopenedDialog);
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Confirm Submission' }),
      ).toBeNull();
    });
    expect(document.body.style.overflow).toBe('auto');
  });

  it('Modal restores body overflow if unmounted while open', () => {
    document.body.style.overflow = 'scroll';
    const { unmount } = render(
      <Modal open={true} onClose={vi.fn()} title="Temp Modal">
        <p>Body</p>
      </Modal>,
    );

    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('scroll');
  });

  it('Tabs supports ArrowRight, ArrowLeft, Home, End, and skips disabled tabs', () => {
    render(
      <Tabs defaultValue="desc">
        <TabsList ariaLabel="Workspace tabs">
          <TabsTrigger value="desc">Description</TabsTrigger>
          <TabsTrigger value="locked" disabled>
            Editorial
          </TabsTrigger>
          <TabsTrigger value="subs">Submissions</TabsTrigger>
          <TabsTrigger value="notes">Notes</TabsTrigger>
        </TabsList>
        <TabsContent value="desc">Description panel</TabsContent>
        <TabsContent value="locked">Editorial panel</TabsContent>
        <TabsContent value="subs">Submissions panel</TabsContent>
        <TabsContent value="notes">Notes panel</TabsContent>
      </Tabs>,
    );

    const descTab = screen.getByRole('tab', { name: 'Description' });
    const subsTab = screen.getByRole('tab', { name: 'Submissions' });
    const notesTab = screen.getByRole('tab', { name: 'Notes' });

    descTab.focus();
    // ArrowRight skips disabled Editorial tab -> Submissions
    fireEvent.keyDown(descTab, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(subsTab);
    expect(subsTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Submissions panel')).toBeTruthy();

    // End jumps to last enabled tab -> Notes
    fireEvent.keyDown(subsTab, { key: 'End' });
    expect(document.activeElement).toBe(notesTab);
    expect(screen.getByText('Notes panel')).toBeTruthy();

    // Home jumps back to first enabled tab -> Description
    fireEvent.keyDown(notesTab, { key: 'Home' });
    expect(document.activeElement).toBe(descTab);
    expect(screen.getByText('Description panel')).toBeTruthy();

    // ArrowLeft from first enabled wraps to last enabled -> Notes
    fireEvent.keyDown(descTab, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(notesTab);
    expect(screen.getByText('Notes panel')).toBeTruthy();
  });

  it('Select fires onChange and updates selected value', () => {
    const handleChange = vi.fn();
    render(
      <Select
        label="Runtime"
        defaultValue="python"
        onChange={(event) => {
          handleChange(event.target.value);
        }}
        options={[
          { value: 'python', label: 'Python 3' },
          { value: 'cpp', label: 'C++ 20' },
        ]}
      />,
    );

    const select = screen.getByLabelText<HTMLSelectElement>('Runtime');
    fireEvent.change(select, { target: { value: 'cpp' } });

    expect(select.value).toBe('cpp');
    expect(handleChange).toHaveBeenCalledWith('cpp');
  });

  it('Switch toggles checked state and respects disabled state', () => {
    const onCheckedChange = vi.fn();
    const { rerender } = render(
      <Switch
        checked={false}
        onCheckedChange={onCheckedChange}
        label="Public Profile"
      />,
    );

    const toggle = screen.getByRole('switch', { name: 'Public Profile' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(toggle);
    expect(onCheckedChange).toHaveBeenCalledWith(true);

    onCheckedChange.mockClear();
    rerender(
      <Switch
        checked={false}
        onCheckedChange={onCheckedChange}
        label="Public Profile"
        disabled
      />,
    );

    const disabledToggle = screen.getByRole('switch', { name: 'Public Profile' });
    expect((disabledToggle as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Public Profile').className).toContain(
      'cursor-not-allowed',
    );
    fireEvent.click(disabledToggle);
    expect(onCheckedChange).not.toHaveBeenCalled();
  });
});
