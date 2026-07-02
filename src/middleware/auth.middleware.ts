import { Request, Response, NextFunction } from 'express';
import { supabaseAnon } from '../config/supabase';

export interface AuthenticatedRequest extends Request {
  user?: {
    id: string;
    email: string;
    plan: string;
  };
}

export async function authMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  let token = '';

  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.split(' ')[1];
  } else if (req.query.token && typeof req.query.token === 'string') {
    token = req.query.token;
  } else {
    res.status(401).json({ error: 'Missing or invalid authorization header/token' });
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
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const { data: { user } } = await supabaseAnon.auth.getUser(token);
      if (user) {
        req.user = { id: user.id, email: user.email || '', plan: 'free' };
      }
    } catch (_) { /* ignore */ }
  }
  next();
}
