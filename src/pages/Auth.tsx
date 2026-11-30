import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useStaffSession } from '@/hooks/useStaffSession';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { resolveAppRole, ROLE_HOME } from '@/lib/appEntry';
import EmailCodeLogin, { CODE_LENGTH } from '@/components/auth/EmailCodeLogin';
import { z } from 'zod';

// One login (OEV Ops phase 2, 2026-11-30). The office signs in with an
// emailed code: staff-login-code sends the admin account's code to the
// business Gmail (decision D1 = B). The password stays as backup in case
// Gmail SMTP is down. Staff who land here are sent to their portal.

const passwordSchema = z.object({
  email: z.string().email('Please enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

type Mode = 'code' | 'password';

export default function Auth() {
  const [mode, setMode] = useState<Mode>('code');
  const [codeStep, setCodeStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [exchanging, setExchanging] = useState(false);
  const { signIn, signOut, user, isLoading } = useAuth();
  const { refreshSession: refreshStaffSession } = useStaffSession();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast } = useToast();
  const tokenHandled = useRef(false);
  const routing = useRef<Promise<boolean> | null>(null);

  /**
   * Sends the signed-in account to its side; signs out an account with no
   * access (resolves false). The auth listener and the sign-in handler can
   * both call it; the second caller shares the first call's answer.
   */
  const routeByRole = useCallback(
    (userId: string): Promise<boolean> => {
      if (routing.current) return routing.current;
      const run = (async () => {
        try {
          const role = await resolveAppRole(userId);
          // Load the staff profile first, or the portal guard sees no staff
          // member yet and bounces to /staff/login.
          if (role === 'staff') await refreshStaffSession();
          if (role) {
            navigate(ROLE_HOME[role], { replace: true });
            return true;
          }
          await signOut();
          toast({
            title: 'No access',
            description: "This account doesn't have access to the dashboard or the staff portal.",
            variant: 'destructive',
          });
          return false;
        } catch {
          toast({
            title: 'Connection error',
            description: "You're signed in, but we couldn't load your account. Check your connection and reload.",
            variant: 'destructive',
          });
          return true;
        } finally {
          routing.current = null;
        }
      })();
      routing.current = run;
      return run;
    },
    [navigate, signOut, toast, refreshStaffSession],
  );

  // Already signed in → their side of the app.
  useEffect(() => {
    if (!isLoading && user && !exchanging) void routeByRole(user.id);
  }, [user, isLoading, exchanging, routeByRole]);

  const finishCodeSignIn = useCallback(async (): Promise<boolean> => {
    const { data } = await supabase.auth.getSession();
    return data.session ? routeByRole(data.session.user.id) : false;
  }, [routeByRole]);

  // Email button: /auth?token_hash=…
  useEffect(() => {
    const tokenHash = searchParams.get('token_hash');
    if (!tokenHash || tokenHandled.current) return;
    tokenHandled.current = true;
    const cleaned = new URLSearchParams(searchParams);
    cleaned.delete('token_hash');
    setSearchParams(cleaned, { replace: true });

    (async () => {
      setExchanging(true);
      try {
        const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'email' });
        if (error) {
          toast({
            title: 'Link expired',
            description: 'This sign-in link is no longer valid. Enter your email to get a new code.',
            variant: 'destructive',
          });
          return;
        }
        await finishCodeSignIn();
      } finally {
        setExchanging(false);
      }
    })();
  }, [searchParams, setSearchParams, toast, finishCodeSignIn]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const validation = passwordSchema.safeParse({ email, password });
    if (!validation.success) {
      toast({
        title: 'Validation Error',
        description: validation.error.errors[0].message,
        variant: 'destructive',
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const { error } = await signIn(email, password);
      if (error) {
        toast({
          title: 'Login Failed',
          description:
            error.message === 'Invalid login credentials' ? 'Invalid email or password. Please try again.' : error.message,
          variant: 'destructive',
        });
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (data.session) await routeByRole(data.session.user.id);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Only before we know the session: once signed in, keep the form mounted
  // while the role check runs, so it does not reset mid sign-in.
  if (isLoading && !user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  const description =
    mode === 'password'
      ? 'Sign in with your password'
      : codeStep === 'email'
        ? "Enter your email and we'll send you a login code"
        : `Enter the ${CODE_LENGTH}-digit code`;

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl">OEV Admin</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent>
          {mode === 'code' ? (
            <EmailCodeLogin
              onVerified={finishCodeSignIn}
              busy={exchanging}
              onStepChange={setCodeStep}
              emailPlaceholder="admin@orlandoeventvenue.org"
              sentHint={(sentTo) => (
                <>
                  If <span className="font-medium text-foreground">{sentTo}</span> has access, a code is on its way.
                  For the admin account, the code goes to the business Gmail inbox.
                </>
              )}
            />
          ) : (
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@orlandoeventvenue.org"
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting ? 'Please wait...' : 'Sign In'}
              </Button>
            </form>
          )}
          <div className="mt-4 text-center text-sm">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'code' ? 'password' : 'code');
                setCodeStep('email');
              }}
              className="text-primary hover:underline"
            >
              {mode === 'code' ? 'Sign in with password instead' : 'Email me a login code instead'}
            </button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
