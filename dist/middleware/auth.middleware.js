"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.authMiddleware = authMiddleware;
exports.optionalAuth = optionalAuth;
const supabase_1 = require("../config/supabase");
async function authMiddleware(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Missing or invalid authorization header' });
        return;
    }
    const token = authHeader.split(' ')[1];
    try {
        // Verify JWT with Supabase
        const { data: { user }, error } = await supabase_1.supabaseAnon.auth.getUser(token);
        if (error || !user) {
            res.status(401).json({ error: 'Invalid or expired token' });
            return;
        }
        // Attach user to request
        req.user = {
            id: user.id,
            email: user.email || '',
            plan: user.user_metadata?.plan || 'free',
        };
        next();
    }
    catch (err) {
        res.status(401).json({ error: 'Token verification failed' });
    }
}
// Optional auth — doesn't block if no token
async function optionalAuth(req, _res, next) {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        try {
            const { data: { user } } = await supabase_1.supabaseAnon.auth.getUser(token);
            if (user) {
                req.user = { id: user.id, email: user.email || '', plan: 'free' };
            }
        }
        catch (_) { /* ignore */ }
    }
    next();
}
