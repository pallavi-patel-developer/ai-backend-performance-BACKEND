"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.billingRouter = void 0;
const express_1 = require("express");
const stripe_1 = __importDefault(require("stripe"));
const auth_middleware_1 = require("../../middleware/auth.middleware");
const supabase_1 = require("../../config/supabase");
exports.billingRouter = (0, express_1.Router)();
const getStripe = () => {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key)
        throw new Error('STRIPE_SECRET_KEY not configured');
    return new stripe_1.default(key);
};
const PLANS = {
    pro: {
        priceId: process.env.STRIPE_PRO_PRICE_ID || 'price_pro',
        name: 'Pro',
        scansLimit: -1, // unlimited
    },
    team: {
        priceId: process.env.STRIPE_TEAM_PRICE_ID || 'price_team',
        name: 'Team',
        scansLimit: -1,
    },
};
/**
 * POST /api/billing/checkout
 * Create Stripe checkout session
 */
exports.billingRouter.post('/checkout', auth_middleware_1.authMiddleware, async (req, res) => {
    const { plan } = req.body;
    if (!PLANS[plan]) {
        res.status(400).json({ error: 'Invalid plan. Choose: pro, team' });
        return;
    }
    const stripe = getStripe();
    const planConfig = PLANS[plan];
    const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        payment_method_types: ['card'],
        line_items: [{ price: planConfig.priceId, quantity: 1 }],
        success_url: `${process.env.FRONTEND_URL}/dashboard/settings?success=true&plan=${plan}`,
        cancel_url: `${process.env.FRONTEND_URL}/pricing?cancelled=true`,
        customer_email: req.user.email,
        metadata: {
            userId: req.user.id,
            plan,
        },
    });
    res.json({ checkoutUrl: session.url });
});
/**
 * POST /api/billing/webhook
 * Handle Stripe webhook events (body is raw Buffer from express.raw middleware)
 */
exports.billingRouter.post('/webhook', async (req, res) => {
    const sig = req.headers['stripe-signature'];
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!sig || !webhookSecret) {
        res.status(400).json({ error: 'Missing stripe signature' });
        return;
    }
    let event;
    try {
        const stripe = getStripe();
        event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
    }
    catch (err) {
        res.status(400).json({ error: `Webhook Error: ${err.message}` });
        return;
    }
    switch (event.type) {
        case 'checkout.session.completed': {
            const session = event.data.object;
            const userId = session.metadata?.userId;
            const plan = session.metadata?.plan;
            if (userId && plan) {
                await supabase_1.supabaseAdmin.from('users').update({
                    plan,
                    stripe_customer_id: session.customer,
                    stripe_subscription_id: session.subscription,
                    scans_limit: -1,
                }).eq('id', userId);
            }
            break;
        }
        case 'customer.subscription.deleted': {
            const subscription = event.data.object;
            await supabase_1.supabaseAdmin.from('users')
                .update({ plan: 'free', scans_limit: 3 })
                .eq('stripe_subscription_id', subscription.id);
            break;
        }
        case 'invoice.payment_failed': {
            console.warn('[Billing] Payment failed for subscription:', event.data.object.subscription);
            break;
        }
    }
    res.json({ received: true });
});
/**
 * GET /api/billing/portal
 * Create Stripe customer portal session
 */
exports.billingRouter.get('/portal', auth_middleware_1.authMiddleware, async (req, res) => {
    const { data: user } = await supabase_1.supabaseAdmin
        .from('users')
        .select('stripe_customer_id')
        .eq('id', req.user.id)
        .single();
    if (!user?.stripe_customer_id) {
        res.status(400).json({ error: 'No billing account found' });
        return;
    }
    const stripe = getStripe();
    const portalSession = await stripe.billingPortal.sessions.create({
        customer: user.stripe_customer_id,
        return_url: `${process.env.FRONTEND_URL}/dashboard/settings`,
    });
    res.json({ portalUrl: portalSession.url });
});
