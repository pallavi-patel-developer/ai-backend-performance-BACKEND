"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.projectRouter = void 0;
const express_1 = require("express");
const auth_middleware_1 = require("../../middleware/auth.middleware");
const supabase_1 = require("../../config/supabase");
const crypto_1 = __importDefault(require("crypto"));
exports.projectRouter = (0, express_1.Router)();
// In-memory store for demo mode
const demoProjects = new Map();
exports.projectRouter.post('/', auth_middleware_1.authMiddleware, async (req, res) => {
    const userId = req.user.id;
    const { name, description, repositoryUrl, liveUrl, language, framework, database } = req.body;
    if (!name) {
        res.status(400).json({ error: 'Project name is required' });
        return;
    }
    const projectData = {
        name,
        description,
        repository_url: repositoryUrl,
        live_url: liveUrl,
        language,
        framework,
        database,
        user_id: userId,
    };
    if (supabase_1.DEMO_MODE) {
        const id = crypto_1.default.randomUUID();
        const project = { id, ...projectData, created_at: new Date().toISOString() };
        demoProjects.set(id, project);
        res.status(201).json(project);
        return;
    }
    const { data, error } = await supabase_1.supabaseAdmin
        .from('projects')
        .insert(projectData)
        .select()
        .single();
    if (error) {
        res.status(500).json({ error: error.message });
        return;
    }
    res.status(201).json(data);
});
exports.projectRouter.get('/', auth_middleware_1.authMiddleware, async (req, res) => {
    const userId = req.user.id;
    if (supabase_1.DEMO_MODE) {
        const userProjects = Array.from(demoProjects.values()).filter(p => p.user_id === userId);
        res.json(userProjects);
        return;
    }
    const { data, error } = await supabase_1.supabaseAdmin
        .from('projects')
        .select('*')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
    if (error) {
        res.status(500).json({ error: error.message });
        return;
    }
    res.json(data);
});
exports.projectRouter.get('/:id', auth_middleware_1.authMiddleware, async (req, res) => {
    const userId = req.user.id;
    const id = String(req.params.id);
    if (supabase_1.DEMO_MODE) {
        const project = demoProjects.get(id);
        if (!project || project.user_id !== userId) {
            res.status(404).json({ error: 'Project not found' });
            return;
        }
        res.json(project);
        return;
    }
    const { data, error } = await supabase_1.supabaseAdmin
        .from('projects')
        .select('*')
        .eq('id', id)
        .eq('user_id', userId)
        .single();
    if (error || !data) {
        res.status(404).json({ error: 'Project not found' });
        return;
    }
    res.json(data);
});
