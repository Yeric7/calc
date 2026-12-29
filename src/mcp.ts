/** `calque mcp`: the tools over MCP, on stdin and stdout. */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { agentName } from './agentname.ts';
import { Refusal } from './refusal.ts';
import { TOOLS } from './tools.ts';

/** All an agent needs. The page in the project says the same, but a clone may bring another one. */
const INSTRUCTIONS =
  'Calque shows the design/ folder of a project as a canvas. Design by writing files there: a page is design/screens/<name>/index.html, a drawing design/drawings/<name>.svg, and what they share is in design/shared/. A page may have a screen.json with a title and a size: phone, tablet, desktop or 390x844. Pages are plain HTML, linked by relative paths, and reach no network but Google Fonts. The person may edit the same files: read a file again right before you change it, and use calque_read and calque_write for one they may have open. Leave comments.json and .calque/ alone. These tools do what files cannot: start the canvas, look at a page, hear and answer the person, and write over a file safely.';

/** `designOf` is asked anew each time: `calque init` may be run while this is open. */
export async function runMcp(designOf: () => Promise<string>, version: string): Promise<void> {
  const server = new Server(
    { name: 'calque', version },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: TOOLS.map(({ name, description, properties, required, isReadOnly }) => ({
      name: `calque_${name}`,
      description,
      inputSchema: { type: 'object' as const, properties, ...(required ? { required } : {}) },
      annotations: { readOnlyHint: isReadOnly === true, openWorldHint: false },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
    try {
      const tool = TOOLS.find((t) => `calque_${t.name}` === params.name);
      if (!tool) throw new Refusal(`no tool ${params.name}`);
      const agent = agentName(server.getClientVersion()?.name);
      const context = { design: await designOf(), agent, hasImages: true, signal };
      return { content: await tool.run(context, params.arguments ?? {}) };
    } catch (err) {
      if (!(err instanceof Refusal)) console.error(err);
      const text = err instanceof Error ? err.message : String(err);
      return { isError: true, content: [{ type: 'text' as const, text }] };
    }
  });
  const closed = new Promise<void>((done) => {
    server.onclose = done;
  });
  // The transport does not notice by itself that the client has gone.
  process.stdin.once('end', () => void server.close());
  await server.connect(new StdioServerTransport());
  await closed;
}
