/**
 * Preferences API — read/write user preferences.
 */

import { Hono } from 'hono';
import { loadPreferences, savePreferences } from '../lib/preferences';
import { broadcastJson } from '../lib/ws-manager';
import { appendCommand } from '../lib/commands';

export const preferencesRoutes = new Hono();

preferencesRoutes.get('/', (c) => {
  return c.json(loadPreferences());
});

preferencesRoutes.post('/', async (c) => {
  const body = await c.req.json();
  const prefs = savePreferences(body);
  broadcastJson({ type: 'preferences-updated', preferences: prefs });
  // Also write command so agents pick up the change
  appendCommand({ command: 'preference-update', preferences: prefs as unknown as Record<string, unknown> });
  return c.json({ ok: true, preferences: prefs });
});
