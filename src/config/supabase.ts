import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !supabaseServiceKey) {
  throw new Error('Missing Supabase environment variables. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
}

// Server-side client with full admin privileges (bypasses RLS)
export const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

// Client-side verification helper (validates user JWT tokens)
export const supabaseAnon = createClient(supabaseUrl, process.env.SUPABASE_ANON_KEY!);

/**
 * DEMO_MODE: When true, scans store results in memory instead of Supabase.
 * Set DEMO_MODE=true in .env to enable. Defaults to false (production mode).
 */
export const DEMO_MODE = process.env.DEMO_MODE === 'true';

