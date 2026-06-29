import { Router, Request, Response } from 'express';
import Stripe from 'stripe';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.middleware';
import { supabaseAdmin } from '../../config/supabase';

export const billingRouter = Router();

const getStripe = () => {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY not configured');
  return new Stripe(key);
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
billingRouter.post('/checkout', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { plan } = req.body;

  if (!PLANS[plan as keyof typeof PLANS]) {
    res.status(400).json({ error: 'Invalid plan. Choose: pro, team' });
    return;
  }

  const stripe = getStripe();
  const planConfig = PLANS[plan as keyof typeof PLANS];

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    payment_method_types: ['card'],
    line_items: [{ price: planConfig.priceId, quantity: 1 }],
    success_url: `${process.env.FRONTEND_URL}/dashboard/settings?success=true&plan=${plan}`,
    cancel_url: `${process.env.FRONTEND_URL}/pricing?cancelled=true`,
    customer_email: req.user!.email,
    metadata: {
      userId: req.user!.id,
      plan,
    },
  });

  res.json({ checkoutUrl: session.url });
});

/**
 * POST /api/billing/webhook
 * Handle Stripe webhook events (body is raw Buffer from express.raw middleware)
 */
billingRouter.post('/webhook', async (req: Request, res: Response) => {
  const sig = req.headers['stripe-signature'];
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!sig || !webhookSecret) {
    res.status(400).json({ error: 'Missing stripe signature' });
    return;
  }

  let event: any;

  try {
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);
  } catch (err: any) {
    res.status(400).json({ error: `Webhook Error: ${err.message}` });
    return;
  }

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object as any;
      const userId = session.metadata?.userId;
      const plan = session.metadata?.plan;

      if (userId && plan) {
        await supabaseAdmin.from('users').update({
          plan,
          stripe_customer_id: session.customer as string,
          stripe_subscription_id: session.subscription as string,
          scans_limit: -1,
        }).eq('id', userId);
      }
      break;
    }

    case 'customer.subscription.deleted': {
      const subscription = event.data.object as any;
      await supabaseAdmin.from('users')
        .update({ plan: 'free', scans_limit: 3 })
        .eq('stripe_subscription_id', subscription.id);
      break;
    }

    case 'invoice.payment_failed': {
      console.warn('[Billing] Payment failed for subscription:', (event.data.object as any).subscription);
      break;
    }
  }

  res.json({ received: true });
});

/**
 * GET /api/billing/portal
 * Create Stripe customer portal session
 */
billingRouter.get('/portal', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const { data: user } = await supabaseAdmin
    .from('users')
    .select('stripe_customer_id')
    .eq('id', req.user!.id)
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
