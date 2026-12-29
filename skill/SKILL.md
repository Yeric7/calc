---
name: calque
description: This project's design canvas, the design/ folder. Use when asked to design, draw, sketch or change something there, or when the person mentions the canvas or their comments on it.
---
# Calque

Files in `design/` appear on a canvas, live. The person looks, moves around and comments there.

- `screens/<name>/index.html`: a page, its own files beside it. Optional `screen.json`: `{"title": "Cart", "size": "phone"}`, or `tablet`, `desktop` (the default), `390x844`.
- `drawings/<name>.svg`: a drawing, as large as its `width` and `height` or its `viewBox`.
- `shared/`: styles, images, fonts and data that pages share, linked by relative path: `../../shared/base.css`.
- Pages and drawings stand in the order of their names: `1-start`, `2-cart`.
- A page is a plain web page and opens in any browser. On the canvas it reaches no network but Google Fonts, so keep everything else in `design/`.

The command is `design/.calque/calque`. The same is there as MCP tools, `calque_status` and so on, when Calque is connected.

- `start` prints the address of the canvas: give it to the person.
- `look <name> --size phone,desktop` takes pictures of a page as it really is, also with the canvas closed. `--full`: its whole length.
- `feedback` shows the person's open comments, with their place and element; `--wait 240` waits for a new one.
- `reply <number> "<text>" --done` answers one where it was made.
- `status` says what is there.

**Do not overwrite their work.** They may edit these files too: read a file again right before you change it. For a file they may have open, use `read`, then `write --version`, which refuses when it was changed since. Leave `comments.json` and `.calque/` to Calque.

## Worth keeping in mind

Reminders, not rules. Break any of them when the idea is better for it.

**Space**
- Space shows what belongs together. Keep things closer to their own group than to the next one: a label to its field, a heading to its text.
- Reach for space and alignment before a box or a line.
- A few spacing steps used throughout give rhythm. Dense feels focused, open feels calm: choose on purpose.

**What the eye does**
- One thing leads on each screen. If everything is loud, nothing is.
- Size, weight, contrast and position all make rank. You rarely need them all at once.
- Blur the picture: what still stands out should be what matters.
- People scan. Put the point first, in their words, and cut what does no work.
- Body text is comfortable around 16 px and up, 45 to 90 characters a line.

**Using it**
- Show what is happening. An action answers at once, and a long wait shows progress.
- What people know from elsewhere works here too, unless yours is clearly better.
- Let them see the options instead of remembering them. Show the few that matter, the rest on request.
- Prevent the mistake. Otherwise make it easy to undo, and say what happened and what to do next.
- Design the empty, the slow, the wrong and the very long, not only the perfect case.

**Everyone**
- Text contrast of 4.5:1, targets of at least 24 px and larger for thumbs, visible keyboard focus, and never colour alone.

Then look at it as the person who will use it, and trust your eye.
