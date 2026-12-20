# Turf Rush

Multiplayer territory game (Paper.io style). Works on phones and desktop browsers.

## Run on your computer
1. Install Node.js (nodejs.org, LTS version)
2. In this folder run: `npm install` then `npm start`
3. Open http://localhost:3000

## Put it online (free) with Render
1. Create a free account at github.com, make a new repository, and upload all files in this folder
   (do not upload the node_modules folder).
2. Create a free account at render.com and sign in with GitHub.
3. New > Blueprint > pick your repository > Apply. (Or New > Web Service with
   Build Command `npm install` and Start Command `npm start`.)
4. After about two minutes you get a link like https://turf-rush.onrender.com. Open it on your phone and share it.

Free Render services sleep after 15 minutes without traffic and take about a minute to wake up.
Paid plans stay on all the time.

## Tweak the game
Edit the line `new Game({...})` in server.js: map size (width/height), speed (tickMs, lower is faster),
and targetPlayers (bots fill the map up to this number).
