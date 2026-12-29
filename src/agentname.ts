import { PERSON } from './comments.ts';
import { oneLine } from './refusal.ts';

/** Who an agent signs as: what it was told to, else what its MCP client is called. Never the person. */
export function agentName(client?: string): string {
  const name = oneLine(process.env.CALQUE_AGENT || client, 40);
  if (!name || name.toLowerCase() === PERSON) return 'agent';
  return name === 'claude-code' ? 'Claude Code' : name;
}
