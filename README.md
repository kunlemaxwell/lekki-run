# Lekki Run

https://github.com/user-attachments/assets/3178704a-e225-4747-b2e1-f2b8b47b126e

**[Watch the launch film on kunlemaxwell.com](https://kunlemaxwell.com/works/lekki-run#film)** (1:25). **[Play it free](https://lekkirun.kunlemaxwell.com)**.

A free browser car race on real Lagos roads, from Iyana-Oworo over Third Mainland Bridge to Lekki. Trivia is part of the race: the road splits, and the right answer is the road to take.
You can run it for your own company, school or event, with your own pictures on the billboards and your own questions.

- **Play the free copy:** https://lekkirun.kunlemaxwell.com
- **About the game:** https://kunlemaxwell.com/works/lekki-run

## What you get

- **Solo races** against 0 to 10 computer drivers. Choose the length, the amount of traffic and slow-downs, and the trivia topic (or no trivia).
- **Play with friends.** On the game page, press **Play with friends**, make a link and send it: everyone who opens it races on the same road. Up to 4 players by default; change it (2 to 10) in the admin site under Daily usage. A link is deleted after 7 days without use.
- **Group races you run** from the admin site, with a lobby, a countdown, live positions and a results table.
- **8 trivia topics with their own billboard pictures:** Nigeria, Africa, countries and capitals, chemistry, space, the human body, maths, and computers.
- **Billboard templates.** Put your own pictures on the boards along the road, save the set as a template, and switch between templates with one click (for example a conference set and an icebreaker set).
- **An admin site** for races, billboards and templates, questions, music, car names, race history, a Plays page (every race: when, how long, phone or computer, solo / link / admin race, how far players got, with totals by day and device and a CSV download; only the name a player types is kept), the daily usage limit, and other admins.
- **A daily request limit** that keeps you inside Cloudflare's free plan. When the limit is reached, group races pause until midnight UTC. Solo races keep working.

## Run it on your computer

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
git clone https://github.com/kunlemaxwell/lekki-run.git
cd lekki-run
npm install
npm run setup
npm run dev
```

`npm run setup` makes a private admin key in `.dev.vars` and prints your links:

- Play: http://localhost:8787/lofi/
- Admin site: `http://localhost:8787/admin/#k=<your key>`

Keep the admin link private. Anyone who has it can run your game.

## Put it online (Cloudflare, free plan)

1. Make a free account at https://dash.cloudflare.com.
2. Sign in from this folder: `npx wrangler login`
3. Deploy: `npm run deploy`. Wrangler prints your game's address, for example `https://lekki-run.<your-name>.workers.dev`.
4. Set your admin key. Make a new one; don't reuse your local key:

   ```bash
   openssl rand -hex 24 | tee /dev/stderr | npx wrangler secret put ADMIN_OWNER_KEY
   ```

   This prints the key once. Your admin site is `https://<your game's address>/admin/#k=<that key>`. Save the link somewhere safe.

5. Optional: to use your own domain, add `"routes": [{ "pattern": "game.example.com", "custom_domain": true }]` to `wrangler.jsonc` and deploy again. The domain must be on the same Cloudflare account.

No database or storage bucket needs setting up. Pictures and songs you upload are kept in the game's own Durable Object storage. This works on the free plan.

## Make it yours

- **This copy's settings** live in `src/edition.js`:
  - the most players in a group link at first (the admin site can change it later)
  - the daily request limit until you change it in the admin site
  - which cars to offer
  - the "get your own copy" link shown when the day's capacity is used up
  - whether to load the topic packs
- **Billboards:** in the admin site, open Billboards, upload your pictures, place them on the boards, and save the set as a template.
- **Questions:** in the admin site, open Questions. Add your own questions, or load the starter set. Templates can carry their own questions too, which makes them a topic players can choose.
- **Music:** upload only songs you have the right to play. The game also works without music.
- **Topic packs:** edit `tools/packs-content.mjs`, then run `node tools/make-packs.mjs` to redraw the board pictures and rebuild `src/packs.js`.

## How much it can take

Cloudflare's free plan allows about 100,000 Worker requests a day for each account. The game counts its requests and stops new group races at the limit you set; the default is 20,000. A 4-player group race on the full route uses about 1,600 requests. Change the limit in the admin site under Daily usage.

## Tests

With `npm run dev` running, in a second terminal:

```bash
node tests/race-test.mjs
node tests/links-test.mjs
node tests/admin-test.mjs
node tests/solo-test.mjs
```

Each test prints PASS or FAIL for each check and puts back what it changed. `links-test` fills the day's limit on purpose, so run it only on your own computer.

## Licence

The code is under the MIT licence (see `LICENSE`). The 3D models, textures and map data keep their own licences, listed in [CREDITS.md](CREDITS.md). Keep the credits when you share the game.
