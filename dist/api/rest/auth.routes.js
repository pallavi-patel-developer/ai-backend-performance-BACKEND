"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.authRouter = void 0;
const express_1 = require("express");
const supabase_1 = require("../../config/supabase");
const auth_middleware_1 = require("../../middleware/auth.middleware");
exports.authRouter = (0, express_1.Router)();
/**
 * POST /api/auth/sync-user
 * Called after Supabase OAuth to sync user profile to our DB
 */
exports.authRouter.post('/sync-user', auth_middleware_1.authMiddleware, async (req, res) => {
    const user = req.user;
    const { data, error } = await supabase_1.supabaseAdmin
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
exports.authRouter.get('/me', auth_middleware_1.authMiddleware, async (req, res) => {
    const { data, error } = await supabase_1.supabaseAdmin
        .from('users')
        .select('*')
        .eq('id', req.user.id)
        .single();
    if (error || !data) {
        res.status(404).json({ error: 'User profile not found' });
        return;
    }
    res.json(data);
});
