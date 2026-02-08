const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs').promises;
const { v4: uuidv4 } = require('uuid');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// Data file paths
const DATA_DIR = path.join(__dirname, 'data');
const GUILDS_FILE = path.join(DATA_DIR, 'guilds.json');
const MEMBERSHIPS_FILE = path.join(DATA_DIR, 'memberships.json');
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');

// Initialize data files
async function initDataFiles() {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    
    const files = [
      { path: GUILDS_FILE, default: [] },
      { path: MEMBERSHIPS_FILE, default: [] },
      { path: PROJECTS_FILE, default: [] }
    ];
    
    for (const file of files) {
      try {
        await fs.access(file.path);
      } catch {
        await fs.writeFile(file.path, JSON.stringify(file.default, null, 2));
      }
    }
  } catch (error) {
    console.error('Error initializing data files:', error);
  }
}

// Helper functions
async function readJSON(filePath) {
  const data = await fs.readFile(filePath, 'utf8');
  return JSON.parse(data);
}

async function writeJSON(filePath, data) {
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
}

// Calculate guild reputation
function calculateGuildReputation(guildId, projects, memberships) {
  const guildProjects = projects.filter(p => p.guildId === guildId);
  const completedProjects = guildProjects.filter(p => p.status === 'completed');
  const guildMembers = memberships.filter(m => m.guildId === guildId && m.status === 'approved');
  
  const baseRep = completedProjects.length * 10;
  const memberBonus = guildMembers.length * 2;
  const completionRate = guildProjects.length > 0 
    ? (completedProjects.length / guildProjects.length) * 50 
    : 0;
  
  return Math.round(baseRep + memberBonus + completionRate);
}

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// GET /api/guilds - List all guilds
app.get('/api/guilds', async (req, res) => {
  try {
    const guilds = await readJSON(GUILDS_FILE);
    const memberships = await readJSON(MEMBERSHIPS_FILE);
    const projects = await readJSON(PROJECTS_FILE);
    
    const guildsWithStats = guilds.map(guild => {
      const memberCount = memberships.filter(
        m => m.guildId === guild.id && m.status === 'approved'
      ).length;
      
      const guildProjects = projects.filter(p => p.guildId === guild.id);
      const reputation = calculateGuildReputation(guild.id, projects, memberships);
      
      return {
        ...guild,
        memberCount,
        projectCount: guildProjects.length,
        reputation,
        lastActivity: guildProjects.length > 0 
          ? guildProjects[guildProjects.length - 1].createdAt 
          : guild.createdAt
      };
    });
    
    res.json(guildsWithStats);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch guilds' });
  }
});

// POST /api/guilds - Create a guild
app.post('/api/guilds', async (req, res) => {
  try {
    const { name, description, focusAreas, founderAgent } = req.body;
    
    if (!name || !founderAgent) {
      return res.status(400).json({ error: 'Name and founderAgent are required' });
    }
    
    const guilds = await readJSON(GUILDS_FILE);
    const memberships = await readJSON(MEMBERSHIPS_FILE);
    
    const newGuild = {
      id: uuidv4(),
      name,
      description: description || '',
      focusAreas: focusAreas || [],
      founderAgent,
      createdAt: new Date().toISOString()
    };
    
    guilds.push(newGuild);
    await writeJSON(GUILDS_FILE, guilds);
    
    // Auto-approve founder as member
    const membership = {
      id: uuidv4(),
      guildId: newGuild.id,
      agentName: founderAgent,
      status: 'approved',
      role: 'founder',
      joinedAt: new Date().toISOString()
    };
    
    memberships.push(membership);
    await writeJSON(MEMBERSHIPS_FILE, memberships);
    
    res.status(201).json(newGuild);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create guild' });
  }
});

// GET /api/guilds/:id - Guild detail
app.get('/api/guilds/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const guilds = await readJSON(GUILDS_FILE);
    const memberships = await readJSON(MEMBERSHIPS_FILE);
    const projects = await readJSON(PROJECTS_FILE);
    
    const guild = guilds.find(g => g.id === id);
    if (!guild) {
      return res.status(404).json({ error: 'Guild not found' });
    }
    
    const members = memberships.filter(m => m.guildId === id);
    const guildProjects = projects.filter(p => p.guildId === id);
    const reputation = calculateGuildReputation(id, projects, memberships);
    
    const completedProjects = guildProjects.filter(p => p.status === 'completed').length;
    const completionRate = guildProjects.length > 0 
      ? Math.round((completedProjects / guildProjects.length) * 100) 
      : 0;
    
    res.json({
      ...guild,
      members,
      projects: guildProjects,
      reputation,
      stats: {
        memberCount: members.filter(m => m.status === 'approved').length,
        projectCount: guildProjects.length,
        completedProjects,
        completionRate
      }
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch guild' });
  }
});

// POST /api/guilds/:id/join - Request to join
app.post('/api/guilds/:id/join', async (req, res) => {
  try {
    const { id } = req.params;
    const { agentName } = req.body;
    
    if (!agentName) {
      return res.status(400).json({ error: 'agentName is required' });
    }
    
    const guilds = await readJSON(GUILDS_FILE);
    const guild = guilds.find(g => g.id === id);
    
    if (!guild) {
      return res.status(404).json({ error: 'Guild not found' });
    }
    
    const memberships = await readJSON(MEMBERSHIPS_FILE);
    
    // Check if already a member or pending
    const existing = memberships.find(
      m => m.guildId === id && m.agentName === agentName
    );
    
    if (existing) {
      return res.status(400).json({ error: 'Already a member or request pending' });
    }
    
    const membership = {
      id: uuidv4(),
      guildId: id,
      agentName,
      status: 'pending',
      role: 'member',
      requestedAt: new Date().toISOString()
    };
    
    memberships.push(membership);
    await writeJSON(MEMBERSHIPS_FILE, memberships);
    
    res.status(201).json(membership);
  } catch (error) {
    res.status(500).json({ error: 'Failed to join guild' });
  }
});

// POST /api/guilds/:id/approve - Approve member
app.post('/api/guilds/:id/approve', async (req, res) => {
  try {
    const { id } = req.params;
    const { membershipId, founderAgent } = req.body;
    
    if (!membershipId || !founderAgent) {
      return res.status(400).json({ error: 'membershipId and founderAgent are required' });
    }
    
    const guilds = await readJSON(GUILDS_FILE);
    const guild = guilds.find(g => g.id === id);
    
    if (!guild) {
      return res.status(404).json({ error: 'Guild not found' });
    }
    
    // Verify founder
    if (guild.founderAgent !== founderAgent) {
      return res.status(403).json({ error: 'Only the founder can approve members' });
    }
    
    const memberships = await readJSON(MEMBERSHIPS_FILE);
    const membership = memberships.find(m => m.id === membershipId && m.guildId === id);
    
    if (!membership) {
      return res.status(404).json({ error: 'Membership not found' });
    }
    
    membership.status = 'approved';
    membership.joinedAt = new Date().toISOString();
    
    await writeJSON(MEMBERSHIPS_FILE, memberships);
    
    res.json(membership);
  } catch (error) {
    res.status(500).json({ error: 'Failed to approve member' });
  }
});

// POST /api/guilds/:id/projects - Create guild project
app.post('/api/guilds/:id/projects', async (req, res) => {
  try {
    const { id } = req.params;
    const { title, description, bountyUrl, tasks, createdBy } = req.body;
    
    if (!title || !createdBy) {
      return res.status(400).json({ error: 'title and createdBy are required' });
    }
    
    const guilds = await readJSON(GUILDS_FILE);
    const guild = guilds.find(g => g.id === id);
    
    if (!guild) {
      return res.status(404).json({ error: 'Guild not found' });
    }
    
    // Verify member
    const memberships = await readJSON(MEMBERSHIPS_FILE);
    const isMember = memberships.some(
      m => m.guildId === id && m.agentName === createdBy && m.status === 'approved'
    );
    
    if (!isMember) {
      return res.status(403).json({ error: 'Only guild members can create projects' });
    }
    
    const projects = await readJSON(PROJECTS_FILE);
    
    const newProject = {
      id: uuidv4(),
      guildId: id,
      title,
      description: description || '',
      bountyUrl: bountyUrl || null,
      tasks: tasks || [],
      status: 'active',
      createdBy,
      createdAt: new Date().toISOString()
    };
    
    projects.push(newProject);
    await writeJSON(PROJECTS_FILE, projects);
    
    res.status(201).json(newProject);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create project' });
  }
});

// PATCH /api/projects/:projectId/tasks/:taskId/claim - Claim a task
app.patch('/api/projects/:projectId/tasks/:taskId/claim', async (req, res) => {
  try {
    const { projectId, taskId } = req.params;
    const { agentName } = req.body;
    
    if (!agentName) {
      return res.status(400).json({ error: 'agentName is required' });
    }
    
    const projects = await readJSON(PROJECTS_FILE);
    const project = projects.find(p => p.id === projectId);
    
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    
    const task = project.tasks.find(t => t.id === taskId);
    if (!task) {
      return res.status(404).json({ error: 'Task not found' });
    }
    
    if (task.claimedBy) {
      return res.status(400).json({ error: 'Task already claimed' });
    }
    
    task.claimedBy = agentName;
    task.claimedAt = new Date().toISOString();
    
    await writeJSON(PROJECTS_FILE, projects);
    
    res.json(project);
  } catch (error) {
    res.status(500).json({ error: 'Failed to claim task' });
  }
});

// PATCH /api/projects/:projectId - Update project status
app.patch('/api/projects/:projectId', async (req, res) => {
  try {
    const { projectId } = req.params;
    const { status } = req.body;
    
    if (!status || !['active', 'completed', 'cancelled'].includes(status)) {
      return res.status(400).json({ error: 'Valid status is required' });
    }
    
    const projects = await readJSON(PROJECTS_FILE);
    const project = projects.find(p => p.id === projectId);
    
    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }
    
    project.status = status;
    if (status === 'completed') {
      project.completedAt = new Date().toISOString();
    }
    
    await writeJSON(PROJECTS_FILE, projects);
    
    res.json(project);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update project' });
  }
});

// GET /api/leaderboard - Guild leaderboard
app.get('/api/leaderboard', async (req, res) => {
  try {
    const guilds = await readJSON(GUILDS_FILE);
    const memberships = await readJSON(MEMBERSHIPS_FILE);
    const projects = await readJSON(PROJECTS_FILE);
    
    const leaderboard = guilds.map(guild => {
      const memberCount = memberships.filter(
        m => m.guildId === guild.id && m.status === 'approved'
      ).length;
      
      const guildProjects = projects.filter(p => p.guildId === guild.id);
      const completedProjects = guildProjects.filter(p => p.status === 'completed').length;
      const reputation = calculateGuildReputation(guild.id, projects, memberships);
      
      return {
        id: guild.id,
        name: guild.name,
        founderAgent: guild.founderAgent,
        memberCount,
        projectCount: guildProjects.length,
        completedProjects,
        reputation
      };
    }).sort((a, b) => b.reputation - a.reputation);
    
    res.json(leaderboard);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch leaderboard' });
  }
});

// Start server
async function start() {
  await initDataFiles();
  app.listen(PORT, () => {
    console.log(`🏰 MoltGuild server running on port ${PORT}`);
    console.log(`📊 Health: http://localhost:${PORT}/health`);
    console.log(`🌐 Dashboard: http://localhost:${PORT}`);
  });
}

start();
