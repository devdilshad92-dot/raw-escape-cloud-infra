import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminChangePasswordPanel } from '../src/components/admin/AdminChangePasswordPanel';

const changeOwnPassword = vi.fn();
vi.mock('../src/services/adminAuthApi', () => ({
  changeOwnPassword: (...args: unknown[]) => changeOwnPassword(...args),
}));

const getToken = vi.fn(async () => 'token-123');

function openForm() {
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
}

function type(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function fill(current: string, next: string, confirm = next) {
  type('Current password', current);
  type(/^New password/, next);
  type('Confirm new password', confirm);
  fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
}

describe('AdminChangePasswordPanel', () => {
  beforeEach(() => {
    changeOwnPassword.mockReset();
    getToken.mockClear();
  });

  it('changes the password, clears the fields and reloads devices', async () => {
    changeOwnPassword.mockResolvedValue(undefined);
    const onOtherSessionsEnded = vi.fn();
    render(
      <AdminChangePasswordPanel isOpen getToken={getToken} onOtherSessionsEnded={onOtherSessionsEnded} />,
    );
    openForm();
    fill('old-password', 'a-much-longer-pass');

    await waitFor(() =>
      expect(changeOwnPassword).toHaveBeenCalledWith('token-123', 'old-password', 'a-much-longer-pass'),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('other devices have been signed out');
    expect(onOtherSessionsEnded).toHaveBeenCalled();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });

  it('blocks short, mismatched or unchanged passwords before calling the server', async () => {
    render(<AdminChangePasswordPanel isOpen getToken={getToken} />);
    openForm();

    fill('old-password', 'short');
    expect(screen.getByRole('alert')).toHaveTextContent('at least 12 characters');

    fill('old-password', 'a-much-longer-pass', 'a-different-passwd');
    expect(screen.getByRole('alert')).toHaveTextContent('do not match');

    fill('same-password-12', 'same-password-12');
    expect(screen.getByRole('alert')).toHaveTextContent('differs from the current one');

    expect(changeOwnPassword).not.toHaveBeenCalled();
  });

  it('shows the server error and keeps the form open', async () => {
    changeOwnPassword.mockRejectedValue(new Error('Incorrect current password.'));
    render(<AdminChangePasswordPanel isOpen getToken={getToken} />);
    openForm();
    fill('wrong-password', 'a-much-longer-pass');

    expect(await screen.findByRole('alert')).toHaveTextContent('Incorrect current password.');
    expect(screen.getByLabelText('Current password')).toHaveValue('wrong-password');
  });

  it('forgets typed passwords when the drawer closes', async () => {
    const { rerender } = render(<AdminChangePasswordPanel isOpen getToken={getToken} />);
    openForm();
    type('Current password', 'secret-typed');
    rerender(<AdminChangePasswordPanel isOpen={false} getToken={getToken} />);
    rerender(<AdminChangePasswordPanel isOpen getToken={getToken} />);
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });
});
