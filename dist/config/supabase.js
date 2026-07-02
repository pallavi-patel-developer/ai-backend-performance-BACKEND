"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEMO_MODE = exports.supabaseAnon = exports.supabaseAdmin = void 0;
const supabase_js_1 = require("@supabase/supabase-js");
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error('Missing Supabase environment variables. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
}
// Server-side client with full admin privileges (bypasses RLS)
exports.supabaseAdmin = (0, supabase_js_1.createClient)(supabaseUrl, supabaseServiceKey, {
    auth: {
        autoRefreshToken: false,
        persistSession: false,
    },
});
// Client-side verification helper (validates user JWT tokens)
exports.supabaseAnon = (0, supabase_js_1.createClient)(supabaseUrl, process.env.SUPABASE_ANON_KEY);
/**
 * DEMO_MODE: When true, scans store results in memory instead of Supabase.
 * Set DEMO_MODE=true in .env to enable. Defaults to false (production mode).
 */
exports.DEMO_MODE = process.env.DEMO_MODE === 'true';
