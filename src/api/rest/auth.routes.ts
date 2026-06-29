import { Router, Request, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.middleware';
import { supabaseAdmin, DEMO_MODE } from '../../config/supabase';

export const authRouter = Router();

/**
 * POST /api/auth/sync-user
 * Called after Supabase OAuth to sync user profile to our DB
 */
authRouter.post('/sync-user', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;

  if (DEMO_MODE) {
    res.json({
      id: user.id,
      email: user.email,
      plan: 'pro',
      scans_used: 3,
      scans_limit: -1,
    });
    return;
  }

  const { data, error } = await supabaseAdmin
    .from('users')
    .upsert({
      id: user.id,
      email: user.email,
      plan: 'free',
      scans_used: 0,
      scans_limit: 3,
    }, { onConflict: 'id' })
    .select()
    .single();

  if (error) {
    res.status(500).json({ error: 'Failed to sync user profile' });
    return;
  }

  res.json(data);
});

/**
 * GET /api/auth/me
 * Get current user profile with usage stats
 */
authRouter.get('/me', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  if (DEMO_MODE) {
    res.json({
      id: req.user!.id,
      email: req.user!.email,
      plan: 'pro',
      scans_used: 3,
      scans_limit: -1,
      created_at: new Date().toISOString(),
    });
    return;
  }

  const { data, error } = await supabaseAdmin
    .from('users')
    .select('*')
    .eq('id', req.user!.id)
    .single();

  if (error || !data) {
    res.status(404).json({ error: 'User profile not found' });
    return;
  }

  res.json(data);
});
