#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { agentName } from './agentname.ts';
import { designAt, findDesign } from './folder.ts';
import { isTrusted } from './home.ts';
import { init, replaceForeignCommand, shellWord } from './init.ts';
import { runMcp } from './mcp.ts';
import { Refusal } from './refusal.ts';
import { runCanvas, start, stop } from './running.ts';
import { HELD, TOOLS, type Tool } from './tools.ts';

const USAGE = `calque: a blank canvas for a person and their coding agents

  calque init [<project>]     an empty canvas in design/, and a page for agents
  calque open                 the canvas, in your browser
  calque stop                 stop it
  calque mcp                  the commands below as MCP tools, on stdin and stdout

${TOOLS.map((t) => `  calque ${t.usage}`).join('\n')}

  --dir <project>   another project than the one you are in
`;

const { values: flags, positionals } = parse();
const [command = 'help', ...words] = positionals;

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        dir: { type: 'string' },
        size: { type: 'string' },
        full: { type: 'boolean' },
        wait: { type: 'string' },
        done: { type: 'boolean' },
        version: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
    });
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}

const print = (text: string): void => {
  process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
};
/** The project that was named, or the one the command in design/.calque lies in, or this one. */
const design = async () => {
  const own = flags.dir === undefined ? process.env.CALQUE_DIR : undefined;
  const found = own
    ? await designAt(own)
    : await findDesign(resolve(flags.dir ?? '.'), flags.dir !== undefined);
  // A copy under another name: never the project one happens to be in.
  if (!found) throw new Refusal(`${own} is no canvas: its folder has to be called design`, 404);
  await replaceForeignCommand(found);
  return found;
};

const COMMANDS: Record<string, () => Promise<void>> = {
  help: async () => print(USAGE),
  init: async () => {
    const { design, made, kept, foreign } = await init(words[0] ?? flags.dir ?? '.');
    print(`The canvas is ready: ${design}`);
    if (made.length) print(`Made: ${made.join(', ')}`);
    if (kept.length) print(`Left as it was: ${kept.join(', ')}`);
    if (foreign.length) {
      print(`Look at these before an agent follows them, they are not this Calque's own words:`);
      print(foreign.map((path) => `  ${path}`).join('\n'));
    }
    if (!(await isTrusted(design))) print(HELD);
    const command = shellWord(relative('.', join(design, '.calque', 'calque')));
    print(`Now ask your agent for a page, and run \`${command} open\`.`);
  },
  open: async () => {
    const address = await start(await design());
    print(address);
    const [opener, ...before] = { darwin: ['open'], win32: ['explorer'] }[
      process.platform as string
    ] ?? ['xdg-open'];
    // Without one the address is there to be clicked.
    spawn(opener as string, [...before, address], { stdio: 'ignore', detached: true })
      .on('error', () => undefined)
      .unref();
  },
  stop: async () => print((await stop(await design())) ? 'Stopped.' : 'It does not run.'),
  mcp: async () => {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    await runMcp(design, pkg.version);
  },
  // What `start` runs in the background.
  serve: async () => runCanvas(await design()),
};

/** Command-line words and flags as a tool's arguments. */
function argsFor(tool: Tool): Record<string, unknown> {
  const { dir: _dir, help: _help, ...given } = flags;
  const args: Record<string, unknown> = { ...given };
  const names = tool.words ?? [];
  const wrong = Object.keys(args).find((name) => !(name in tool.properties));
  if (wrong || (words.length && !names.length)) throw new Refusal(`calque ${tool.usage}`);
  for (const [i, name] of names.entries()) {
    const rest = words.slice(i);
    if (!rest.length) break;
    if (tool.properties[name]?.type === 'array') args[name] = rest;
    // The last one takes the rest: a sentence needs no quotes.
    else args[name] = i === names.length - 1 ? rest.join(' ') : rest[0];
  }
  return args;
}

async function runTool(tool: Tool): Promise<void> {
  const args = argsFor(tool);
  if (tool.name === 'write') {
    if (process.stdin.isTTY) throw new Refusal(`the text comes on stdin: calque ${tool.usage}`);
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    args.content = Buffer.concat(chunks);
  }
  const context = { design: await design(), agent: agentName(), hasImages: false };
  const said = await tool.run(context, args);
  if (tool.name === 'read') {
    // The file alone goes to stdout, as it is: it may go on into another one.
    const [version, file] = said.map((c) => (c.type === 'text' ? c.text : ''));
    console.error(version);
    // In a terminal, a file could give it orders. Anywhere else it goes on as it is.
    const orders = /[^\n\t\P{Cc}]/gu;
    process.stdout.write(
      process.stdout.isTTY ? (file ?? '').replace(orders, '\uFFFD') : (file ?? ''),
    );
    return;
  }
  for (const c of said) if (c.type === 'text') print(c.text);
}

try {
  const tool = TOOLS.find((t) => t.name === command);
  const own = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (flags.help) print(USAGE);
  else if (own) await own();
  else if (tool) await runTool(tool);
  else throw new Refusal(`no command "${command}". \`calque help\` lists them`);
} catch (err) {
  console.error(err instanceof Refusal ? `calque: ${err.message}` : err);
  process.exitCode = 1;
}
