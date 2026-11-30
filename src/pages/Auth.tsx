import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useRoleSignIn } from '@/hooks/useRoleSignIn';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';
import EmailCodeLogin, { CODE_LENGTH } from '@/components/auth/EmailCodeLogin';
import RouteRetry from '@/components/auth/RouteRetry';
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
  const { signIn } = useAuth();
  const { toast } = useToast();
  const { exchanging, finishSignIn, user, isLoading, routeFailed, retry, signOut } = useRoleSignIn();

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
      await finishSignIn();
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
          {routeFailed && user ? (
            <RouteRetry onRetry={retry} onSignOut={signOut} />
          ) : (
          <>
            {mode === 'code' ? (
              <EmailCodeLogin
                onVerified={finishSignIn}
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
          </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
