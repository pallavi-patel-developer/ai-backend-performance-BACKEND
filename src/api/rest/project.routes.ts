import { Router, Response } from 'express';
import { authMiddleware, AuthenticatedRequest } from '../../middleware/auth.middleware';
import { supabaseAdmin, DEMO_MODE } from '../../config/supabase';
import crypto from 'crypto';

export const projectRouter = Router();

// In-memory store for demo mode
const demoProjects = new Map<string, any>();

projectRouter.post('/', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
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

  if (DEMO_MODE) {
    const id = crypto.randomUUID();
    const project = { id, ...projectData, created_at: new Date().toISOString() };
    demoProjects.set(id, project);
    res.status(201).json(project);
    return;
  }

  const { data, error } = await supabaseAdmin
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

projectRouter.get('/', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;

  if (DEMO_MODE) {
    const userProjects = Array.from(demoProjects.values()).filter(p => p.user_id === userId);
    res.json(userProjects);
    return;
  }

  const { data, error } = await supabaseAdmin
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

projectRouter.get('/:id', authMiddleware as any, async (req: AuthenticatedRequest, res: Response) => {
  const userId = req.user!.id;
  const id = String(req.params.id);

  if (DEMO_MODE) {
    const project = demoProjects.get(id);
    if (!project || project.user_id !== userId) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    res.json(project);
    return;
  }

  const { data, error } = await supabaseAdmin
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
