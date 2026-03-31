/**
 * Commands API — send commands to agents.
 */

import { Hono } from 'hono';
import { appendCommand } from '../lib/commands';
import { appendActivity } from '../lib/activity';

export const commandsRoutes = new Hono();

commandsRoutes.post('/', async (c) => {
  const body = await c.req.json() as { command: string; [key: string]: unknown };
  if (!body.command) {
    return c.json({ error: 'Missing command field' }, 400);
  }
  appendCommand(body as any);
  // Write activity so the UI shows the command was sent
  appendActivity({
    agent: 'user',
    status: 'command',
    detail: `${body.command}${body.value ? ': ' + body.value : ''}${body.topic ? ': ' + body.topic : ''}`,
  });
  return c.json({ ok: true });
});
