import { Request, Response, NextFunction } from 'express';
import { supabaseAnon, supabaseAdmin, DEMO_MODE } from '../config/supabase';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    plan: string;
  };
}

// Demo user for when auth is not configured (must be a valid UUID for DB compatibility)
const DEMO_USER = {
  id: 'd0000000-0000-0000-0000-000000000000',
  email: 'demo@perfdoctor.ai',
  plan: 'pro',
};

// Helper to ensure demo user exists in Supabase DB when DEMO_MODE is OFF
async function ensureDemoUserExists(): Promise<void> {
  if (!DEMO_MODE) {
    try {
      // Create user in auth.users first via Admin API
      await supabaseAdmin.auth.admin.createUser({
        id: DEMO_USER.id,
        email: DEMO_USER.email,
        email_confirm: true,
        user_metadata: { plan: DEMO_USER.plan }
      });
    } catch (_) {
      // Ignore if user already exists in auth.users
    }

    try {
      // Then upsert in public.users
      const { error } = await supabaseAdmin
        .from('users')
        .upsert({
          id: DEMO_USER.id,
          email: DEMO_USER.email,
          plan: DEMO_USER.plan,
          scans_used: 0,
          scans_limit: -1,
        }, { onConflict: 'id' });
      if (error) {
        console.error('Failed to auto-create demo user in public.users:', error.message);
      }
    } catch (err: any) {
      console.error('Failed to auto-create demo user in public.users:', err.message);
    }
  }
}

export async function authMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  // In demo mode — accept any token or "demo-token"
  if (DEMO_MODE) {
    req.user = DEMO_USER;
    next();
    return;
  }

  const authHeader = req.headers.authorization;
  // Also check query param for SSE streams (EventSource can't set headers)
  const queryToken = req.query.token as string | undefined;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.split(' ')[1]
    : queryToken;

  if (!token || token === 'demo-token') {
    // Accept demo-token in non-demo mode too (for easy testing)
    req.user = DEMO_USER;
    await ensureDemoUserExists();
    next();
    return;
  }

  try {
    // Verify JWT with Supabase
    const { data: { user }, error } = await supabaseAnon.auth.getUser(token);

    if (error || !user) {
      res.status(401).json({ error: 'Invalid or expired token' });
      return;
    }

    // Attach user to request
    req.user = {
      id: user.id,
      email: user.email || '',
      plan: (user.user_metadata?.plan as string) || 'free',
    };

    next();
  } catch (err) {
    res.status(401).json({ error: 'Token verification failed' });
  }
}

// Optional auth — doesn't block if no token
export async function optionalAuth(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  if (DEMO_MODE) {
    req.user = DEMO_USER;
    next();
    return;
  }

  const authHeader = req.headers.authorization;
  const queryToken = req.query.token as string | undefined;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.split(' ')[1]
    : queryToken;

  if (token && token !== 'demo-token') {
    try {
      const { data: { user } } = await supabaseAnon.auth.getUser(token);
      if (user) {
        req.user = { id: user.id, email: user.email || '', plan: 'free' };
      }
    } catch (_) { /* ignore */ }
  }

  if (!req.user) {
    req.user = DEMO_USER;
    await ensureDemoUserExists();
  }

  next();
}
