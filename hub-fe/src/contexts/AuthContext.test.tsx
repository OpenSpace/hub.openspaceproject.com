import { render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { ApiError, apiFetch } from '../utils/api';
import { AuthProvider, useAuth } from './AuthContext';

// The Firebase auth object: the provider's onAuthStateChanged listeners and signOut
const { mockSignOut, authCallbacks, authState } = vi.hoisted(() => ({
  mockSignOut: vi.fn().mockResolvedValue(undefined),
  authCallbacks: [] as Array<(user: User | null) => void>,
  authState: { currentUser: null as User | null },
}));

vi.mock('../firebase/config', () => ({
  auth: {
    get currentUser() {
      return authState.currentUser;
    },
    onAuthStateChanged: (callback: (user: User | null) => void) => {
      authCallbacks.push(callback);
      return () => {
        const index = authCallbacks.indexOf(callback);
        if (index >= 0) {
          authCallbacks.splice(index, 1);
        }
      };
    },
    signOut: mockSignOut,
  },
}));

vi.mock('../utils/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../utils/api')>();
  return { ...actual, apiFetch: vi.fn() };
});

const { notificationsShow } = vi.hoisted(() => ({ notificationsShow: vi.fn() }));

vi.mock('@mantine/notifications', () => ({
  notifications: { show: notificationsShow },
}));

const fakeUser = {
  uid: 'firebase-uid',
  getIdToken: vi.fn().mockResolvedValue('token'),
} as unknown as User;

const payloadUser = { id: 'payload-id', username: 'jane' };

const rateLimitError = () => new ApiError('Too many requests. Try again in a minute.', 429);

const Probe = () => {
  const { user, payloadUser: syncedUser, loading } = useAuth();
  return (
    <div>
      <span data-testid="loading">{String(loading)}</span>
      <span data-testid="user">{user ? user.uid : 'none'}</span>
      <span data-testid="payload-user">{syncedUser ? syncedUser.id : 'none'}</span>
    </div>
  );
};

// Fires the provider's onAuthStateChanged callback, as Firebase does on a page load
const startAuth = (user: User | null) => {
  authState.currentUser = user;
  authCallbacks[0](user);
};

describe('AuthProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(apiFetch).mockReset();
    authCallbacks.length = 0;
    authState.currentUser = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('syncs the Payload account on login', async () => {
    vi.mocked(apiFetch).mockResolvedValue(payloadUser);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );
    startAuth(fakeUser);

    await waitFor(() => expect(screen.getByTestId('payload-user')).toHaveTextContent('payload-id'));
    await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(notificationsShow).not.toHaveBeenCalled();
  });

  it('keeps the session and retries when /api/register is rate-limited', async () => {
    // Only the first /api/register call is rate-limited; everything else succeeds
    let registerCalls = 0;
    vi.mocked(apiFetch).mockImplementation((async (path: string) => {
      if (path === '/api/register') {
        registerCalls++;
        if (registerCalls === 1) {
          throw rateLimitError();
        }
      }
      return payloadUser;
    }) as typeof apiFetch);

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );
    startAuth(fakeUser);

    // The first attempt 429s; the retry after the backoff succeeds
    await waitFor(
      () => expect(screen.getByTestId('payload-user')).toHaveTextContent('payload-id'),
      { timeout: 3000 }
    );
    expect(registerCalls).toBe(2);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(notificationsShow).not.toHaveBeenCalled();
  });

  it('keeps the session and warns without signing out when the Hub stays unreachable', async () => {
    vi.useFakeTimers();
    vi.mocked(apiFetch).mockRejectedValue(rateLimitError());

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );
    startAuth(fakeUser);

    // The retries are exhausted after the backoffs
    await vi.advanceTimersByTimeAsync(3000);
    expect(notificationsShow).toHaveBeenCalledTimes(1);
    expect(notificationsShow).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Connection problem', color: 'yellow' })
    );
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('keeps the session on a network failure', async () => {
    vi.useFakeTimers();
    vi.mocked(apiFetch).mockRejectedValue(new TypeError('Failed to fetch'));

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );
    startAuth(fakeUser);

    await vi.advanceTimersByTimeAsync(3000);
    expect(notificationsShow).toHaveBeenCalledTimes(1);
    expect(notificationsShow).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Connection problem', color: 'yellow' })
    );
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  it('signs out when the server rejects the login', async () => {
    vi.mocked(apiFetch).mockRejectedValue(
      new ApiError(
        "An account already exists for jane@example.com, but this login's email is not verified.",
        409
      )
    );

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );
    startAuth(fakeUser);

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1));
    expect(notificationsShow).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Login failed', color: 'red', autoClose: false })
    );
  });
});
