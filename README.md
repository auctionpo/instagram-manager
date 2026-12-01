# Instagram Manager

Queue images, carousels and videos, and have them posted to Instagram automatically, using only a free GitHub account.

**First time? → [SETUP.md](SETUP.md)**

| File | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | The editor page (served by GitHub Pages) |
| `sealedbox.js` | Encrypts the Instagram key before it's stored as a GitHub secret |
| `fonts/` | Inter 3.19 (the version used in the Figma file), OFL licence |
| `schedule.js` | The scheduling rules, shared by the editor and the poster |
| `posts.json` | Your queue (the editor writes it; don't hand-edit unless you need to) |
| `media/` | Instagram-ready images and videos |
| `scripts/publish.js` | The poster: publishes what's due |
| `.github/workflows/publish.yml` | Runs the poster every 10 minutes |
| `.github/workflows/refresh-token.yml` | Renews the Instagram key weekly |
| `test/` | Automated checks (`node --test test/*.test.js`) |

## Scheduling rules
- **Daily interval:** one rule for all daily posts (time + window). Posts go out one per day in list order, at a random minute inside the window.
- **Exact posts** go out at their date/time and take that day. Daily posts move to the next day.
- **HOLD** posts give up their day, and the queue closes the gap.
- If something was already published today, daily posts start tomorrow.
