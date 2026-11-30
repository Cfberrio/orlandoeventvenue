import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { oevPush } from '@/lib/mobile/oevPush';

interface AuthContextType {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  isAdmin: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (email: string, password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  // Which user the admin check has answered for. Until it answers for the
  // current user, isLoading stays true, so ProtectedRoute shows a spinner
  // instead of flashing "Access Denied" right after sign-in.
  const [roleCheckedFor, setRoleCheckedFor] = useState<string | null>(null);
  const isLoading = sessionLoading || (!!user && roleCheckedFor !== user.id);
  // The user the latest auth event is about. A role check that answers after
  // the account changed (stale session, then a code sign-in) is dropped, or it
  // would pin roleCheckedFor to the old user and spin forever.
  const currentUserId = useRef<string | null>(null);

  useEffect(() => {
    // Set up auth state listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
        setUser(session?.user ?? null);
        currentUserId.current = session?.user?.id ?? null;

        // Defer role check with setTimeout to avoid deadlock
        if (session?.user) {
          setTimeout(() => {
            checkAdminRole(session.user.id);
          }, 0);
        } else {
          setIsAdmin(false);
          setRoleCheckedFor(null);
        }
      }
    );

    // THEN check for existing session
    supabase.auth.getSession().then(({ data: { session } }) => {
      // An auth event may already have reported a newer account.
      if (currentUserId.current && currentUserId.current !== (session?.user?.id ?? null)) {
        setSessionLoading(false);
        return;
      }
      setSession(session);
      setUser(session?.user ?? null);
      currentUserId.current = session?.user?.id ?? null;
      if (session?.user) {
        checkAdminRole(session.user.id);
      }
      setSessionLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  const checkAdminRole = async (userId: string) => {
    try {
      const { data, error } = await supabase.rpc('is_admin_or_staff', { _user_id: userId });
      if (currentUserId.current !== userId) return;
      if (!error) {
        setIsAdmin(data === true);
      }
    } catch (e) {
      console.error('Error checking admin role:', e);
      if (currentUserId.current === userId) setIsAdmin(false);
    } finally {
      if (currentUserId.current === userId) setRoleCheckedFor(userId);
    }
  };

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error as Error | null };
  };

  const signUp = async (email: string, password: string) => {
    const redirectUrl = `${window.location.origin}/`;
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: redirectUrl }
    });
    return { error: error as Error | null };
  };

  // Stable identity: useRoleSignIn lists it as an effect dependency.
  const signOut = useCallback(async () => {
    // OEV Ops app: this phone stops getting this account's pushes first
    // (needs the session). No-op on the website.
    await oevPush.retirePushForSignOut();
    await supabase.auth.signOut();
    setIsAdmin(false);
  }, []);

  return (
    <AuthContext.Provider value={{ user, session, isLoading, isAdmin, signIn, signUp, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

/** Same as useAuth, but returns null outside an AuthProvider (display-only callers). */
export function useOptionalAuth(): AuthContextType | null {
  return useContext(AuthContext) ?? null;
}
