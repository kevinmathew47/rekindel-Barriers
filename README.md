# Carry the Flame

The Rekindle ONE·26 challenge: a 9 × 9 path-and-barrier race against a computer opponent. Beat it and you get a code; the code is good for a third ticket when 2 are bought.

- `index.html`: the game. `engine.js`: rules and bot (runs in the browser, and on the server to check wins).
- `api/wind`: says whether a game's opening was the secret one.
- `api/start`, `api/claim`, `api/check`: hand out a pass per game, turn a proven win into a signed code, and check a code.
- `check.html` (`/check`): staff page that says whether a code is genuine. It does not record that a code has been used.
- `node test.js`: checks the rules against a second implementation and plays the bot against simple opponents.

## Settings (Vercel environment variables)

| Name | Meaning |
|---|---|
| `PRIZE_SECRET` | Signs passes and codes. Changing it makes every earlier code invalid. |
| `PRIZE_CLUE` | The staff's secret opening: four cells, comma-separated. A player who opens with it gets the easy opponent. Never commit its value. |
| `PRIZE_LIVE` | Set to `1` when the contest really opens. Until then codes start with `TEST-` and are not valid for tickets. |

No build step and no dependencies. `vercel deploy --prod` publishes it.
