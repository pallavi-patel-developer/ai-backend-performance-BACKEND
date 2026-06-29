import { createClient, SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL || '';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || '';

export const DEMO_MODE = !supabaseUrl || !supabaseServiceKey || !supabaseAnonKey ||
  supabaseServiceKey === supabaseAnonKey; // Detect misconfiguration (same key used for both)

if (DEMO_MODE) {
  console.warn('⚠️  [Supabase] Running in DEMO MODE — database features disabled.');
  console.warn('   Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY in .env to enable persistence.');
}

// Create real or mock clients
let _supabaseAdmin: SupabaseClient;
let _supabaseAnon: SupabaseClient;

if (!DEMO_MODE) {
  _supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
  _supabaseAnon = createClient(supabaseUrl, supabaseAnonKey);
} else {
  // Dummy client that returns safe defaults — prevents crashes
  const noop = () => Promise.resolve({ data: null, error: null });
  const dummyQuery = () => ({
    select: () => dummyQuery(),
    insert: () => dummyQuery(),
    update: () => dummyQuery(),
    upsert: () => dummyQuery(),
    delete: () => dummyQuery(),
    eq: () => dummyQuery(),
    order: () => dummyQuery(),
    limit: () => dummyQuery(),
    single: () => Promise.resolve({ data: null, error: null }),
    then: (fn: any) => Promise.resolve({ data: [], error: null }).then(fn),
  });

  const dummyClient: any = {
    from: () => dummyQuery(),
    auth: {
      getUser: async () => ({ data: { user: null }, error: { message: 'Demo mode' } }),
    },
  };

  _supabaseAdmin = dummyClient;
  _supabaseAnon = dummyClient;
}

export const supabaseAdmin: SupabaseClient = _supabaseAdmin;
export const supabaseAnon: SupabaseClient = _supabaseAnon;
