# Cricket Scorer

Download page: https://cricket-scorer-live-one.vercel.app

**Download for Windows and Linux:** https://github.com/Ajay200026/cricket-scorer-/releases/latest

The admin scores the match on a Windows or Linux computer. The WhatsApp group gets a link to a scoreboard that updates by itself after every ball.

## Score a match
1. Open the app and choose **New match**. Enter the teams, players, overs and toss.
2. Choose the openers and press **Start innings**.
3. Under **Share to WhatsApp group**, press **Send on WhatsApp**, choose your group and press Send.
4. Score with the buttons or keys: `0`-`6` runs, `D` wide, `N` no-ball, `B` bye, `L` leg bye, `W` wicket, `U` undo.

5. To show how a ball was bowled and hit, use **Describe this ball** before pressing the runs: pick the length and line, the shot, and tap the ground. Skip it and the scoreboard still shows the runs, but no ball path.

After six legal balls the batters change ends automatically and the names swap on screen. Use **Correct** beside any ball to fix its runs or extras later.

Only the admin's computer can change the score. People with the link can only watch.

## Tournaments
Choose **New tournament**, add 2 to 16 teams, and the app makes the matches: every team plays every other team once. Press **Start match** on any of them to score it. The points table, net run rate and finals follow by themselves.

- Points: 2 for a win, 1 each for a tie or no result. You can change this under **Change rules**.
- Level on points: the better net run rate (NRR) is higher. NRR is runs scored per over minus runs conceded per over. A side that is all out counts as having used all its overs. Abandoned matches and walkovers do not change it.
- Finals: 1st v 4th and 2nd v 3rd, then the final. You can also have only a final, or no finals. If a final is tied, you choose who goes through.
- A match can be added, removed, given a date and ground, or marked **Not played**.
- The tournament has its own link for the WhatsApp group, with the table, fixtures, results and live scores. An online server must run this version or newer to show it.

## Rain, ties and penalty runs
- **Rain: fewer overs** changes the overs. For the side batting second you also enter the new target. The app suggests one from the first side's run rate; it does not calculate DLS.
- **Penalty runs** adds 5 runs to either side.
- After a tie, **Play a super over** adds one over each. The side that batted second starts, two wickets end the innings, and it can be repeated. Super overs do not count in net run rate or player figures.

## Player records
Tournaments have leaderboards for runs, wickets, all-round points, sixes, strike rate, economy and fielding. Tap a name for that player's figures. **Player records** on the first screen does the same for every match on the computer. Players are matched by team and name, so keep the spelling the same.

## Let the whole group watch (online server)
Without a server, the link works only on phones using the same Wi-Fi as the scoring computer. For everyone else, run the server on any host that runs Node 20+ or Docker, has HTTPS and **keeps files between restarts**. It has no packages to install.

    SCORER_PASSWORD=choose-a-long-password PUBLIC_URL=https://scores.example.com DATA_DIR=/data node server/server.js

or `docker build -t cricket-scorer .` and `docker run -p 8080:8080 -v scores:/data -e SCORER_PASSWORD=... -e PUBLIC_URL=... cricket-scorer`.

Then in the app open **Settings** and enter the server address and the scorer password. Run one copy of the server only. If it sits behind a proxy, turn off response buffering for `/api/`.

## If the internet drops
Keep scoring. Every ball is saved on the computer and sent when the connection returns.

## Developers
    npm install
    npm run desktop      # run the desktop app
    npm start            # run only the server and web scorer, http://localhost:3210
    npm test
    npm run dist:linux   # AppImage and deb
    npm run dist:win     # Windows installer
    node test/replay-real.js <folder>   # compare with real matches in Cricsheet JSON format

`public/engine.js` holds all the cricket rules, and `public/cup.js` the tournament rules. A match is a list of events, and the score is recalculated from them.

## Not supported yet
Groups within a tournament, automatic DLS targets, matches with two innings a side, scores of international matches, and correcting an old wicket without undoing back to it.

Fonts: Barlow and Barlow Condensed, SIL Open Font License (`public/fonts/LICENSE.txt`).

## 3D replay

The scoreboard plays each ball with the models of the "Cricket 3D model kit" (`public/models`). It shows the drawn 2D version until they have loaded, and keeps it on phones that cannot show 3D or have data saver on.

- `src/stage3d.js` is the replay. After changing it, run `npm run build` to renew `public/stage3d.js`.
- `node tools/build-models.mjs <folder>` makes the small model files again from the kit's original `.glb` files.
- Three.js is included under the MIT licence.

## Releases

Raise `version` in `package.json` and push to `main`. GitHub then tests the app, builds it on Windows and Linux, starts each build once, and publishes the files. The download page is `docs/index.html`, served by Vercel.
