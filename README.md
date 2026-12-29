# Calque

A blank canvas for a person and their coding agents. The agent writes pages and drawings as plain files in `design/`; they appear on a canvas, live. You look, move around and comment; the agent reads it and goes on.

Calque supplies the place, the model supplies the design. Everything lies in your project, in files that open in any browser, with Calque or without it.

![The canvas with two pages and two drawings of an invented sea bath, and a comment that an agent has answered](docs/canvas.png)

This is an early, small part of a larger tool. It is enough to get the idea, and to use for something simple.

## Start

You need [Node](https://nodejs.org) 24 or newer, and git.

```sh
git clone https://github.com/Yeric7/calque-canvas
cd calque-canvas
npm install
npm run build
```

Then, in a project of yours:

```sh
cd /path/to/your-project
node /path/to/calque-canvas/dist/cli.js init
design/.calque/calque open
```

`init` makes `design/` with an empty canvas, one short page that tells agents how to work there (`.claude/skills/calque/SKILL.md`, and the same in `.agents/`), and a few lines in `AGENTS.md`. It writes over nothing. `open` shows the canvas in your browser.

Now ask your agent for a page. Or write one yourself, and see it appear:

```sh
mkdir -p design/screens/hello
echo '<!doctype html><h1>Hello</h1>' > design/screens/hello/index.html
```

To see a canvas with something on it first: `node dist/cli.js open --dir example`, in the folder of Calque.

On the canvas:

- Drag, scroll or use the arrows to move. Hold `⌘` or `Ctrl` and scroll to zoom, or press `+` and `-`. `1` shows everything, `0` the real size. Click a page's name to go to it.
- Press `C` and click on anything to comment.
- Double-click a page to use it, `Esc` to leave it.

`design/.calque/calque stop` ends it; left alone, it ends by itself after half a day. Started again it has a new address.

A project that you cloned with a `design/` in it lacks the command, which is not in git. Run `init` there once, from your own Calque as above: it makes what is missing.

### Pictures for agents

With `look`, an agent sees a page as it really is. That needs a browser of its own, once:

```sh
cd /path/to/calque-canvas
npx playwright-core install chromium-headless-shell
```

## Connect your agent

An agent that can write files and run a command needs nothing more: it finds the page that `init` made. With MCP it has the same commands as tools.

**Claude Code**, in your project:

```sh
claude mcp add calque -- node /path/to/calque-canvas/dist/cli.js mcp
```

**Any other MCP client** that starts a server by a command. Most take it in this form:

```json
{
  "mcpServers": {
    "calque": {
      "command": "node",
      "args": ["/path/to/calque-canvas/dist/cli.js", "mcp", "--dir", "/path/to/your-project"]
    }
  }
}
```

Without `--dir`, Calque takes the project the client starts it in.

## The tools

On the command line `design/.calque/calque status`, over MCP `calque_status`, and so on. `design/.calque/calque help` says what each one takes.

| Tool | What it does |
|---|---|
| `status` | What is in `design/`, how many comments are open, and the address of the canvas |
| `start` | Starts the canvas if it does not run, and gives its address |
| `look` | Pictures of pages and drawings, at any size, also with the canvas closed |
| `feedback` | Your open comments, with their place and element; can wait for a new one |
| `reply` | Answers a comment where it was made, and marks it done |
| `read` | A file of `design/`, with its version |
| `write` | Writes a file, naming the version it read. Refused when you changed it since |

## What lies in design/

| Path | |
|---|---|
| `screens/<name>/index.html` | A page, with its own files beside it. `screen.json` can give it a `title` and a `size`: `phone`, `tablet`, `desktop` or `390x844` |
| `drawings/<name>.svg` | A drawing |
| `shared/` | Styles, images, fonts and data that pages share |
| `comments.json` | What was said on the canvas. Calque writes it, and keeps in a comment only what it knows |
| `.calque/` | The command and the pictures from `look`, for this machine only. Not in git |

## Safety

- **This machine only.** Calque listens on `127.0.0.1`, and the canvas wants a token. The address that `open` prints holds that token, so do not pass it on.
- **Pages are kept apart.** They run in a sandbox on another address, without the token. What they load comes from `design/` or from Google Fonts: the browser is told to hold back the rest.
- **A folder from elsewhere is shown with its scripts off**, until you allow them on the canvas. Allow them only for people you trust. A page with scripts that is made to attack can still get something out: by WebRTC, and in Safari by merely connecting to a server, neither of which a browser lets a page's policy close. What it could send is what it can read, the pages, drawings and shared files in that `design/`.
- **This is asked once for a folder.** After you allowed it, or where `init` made it, whatever git brings into it later runs too, and the comments in it count as yours. Look at a stranger's branch in a clone of its own.
- **A cloned project can talk to your agent**, by its `AGENTS.md`, its skill pages and the comments in `design/`. In a folder from elsewhere `feedback` says that the comments may not be yours, and `init` names a page for agents that is not Calque's own. Never run a `design/.calque/calque` that came with a clone: run `init` from your own Calque first, which replaces it. So do its other commands and its MCP tools.
- **Calque's tools write nothing outside `design/`** and follow no link out of it. Only `init` puts files beside it, the ones named above. Whether you trust a folder, and the token, are kept in `~/.config/calque-canvas`.
- **Your work is not written over.** `write` takes the version that was read, and is refused when the file is another one by now. This holds for `write`: an agent that writes files directly is only told to read them first.

An agent on your machine can do whatever you let it do there. Calque does not fence it in. On a machine that others use at the same time, they may see the address of the canvas, with its token, in the list of processes at the moment your browser is opened: there, use `start` and open the address yourself.

## Limits

- You cannot edit pages on the canvas, arrange them or draw there. They stand in the order of their names.
- No earlier versions are kept: use git.
- A page that is caught in an endless loop can freeze the canvas with it, in Safari for one. Mend the page or move it away, then load the canvas again.
- A comment on a drawing knows its place, not the shape under it.
- Pages are plain HTML, CSS and JavaScript. Nothing is compiled for you.
- A page laid out by the height of its window, with `100vh`, keeps its own size on the canvas and is scrolled. Other pages are shown at their whole length.
- Made and tried on macOS, in Chromium and WebKit. Linux should work and is not tried; Windows is not supported.

## Working on it

`npm run check` runs lint, types, build and tests. `npm run test:browser` drives the canvas in a real browser, among other things with pages that try to get out. `BROWSER=webkit npm run test:browser` does the same in WebKit (`npx playwright-core install webkit`), and only there it shows that a page does not even connect to anybody: Chromium without a window never tries. [`src/`](src) is all there is: about 3,400 lines, no framework and no bundler.

## Licence

[MIT](LICENSE). No code, font or icon of others is in this repository. `npm install` brings the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT) and [Playwright](https://github.com/microsoft/playwright) (Apache-2.0), each with its own notice.
