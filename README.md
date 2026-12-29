# Rookery

A chess game for the browser: play online against anyone, or with a friend.

    npm install
    npm start        # http://localhost:3000 (set PORT to change it)
    npm test

- **Play online** pairs you with the next player who picks the same time control.
- **Play with a friend** gives you an invite link and code, or lets you share one screen.

`server.js` runs matchmaking, rooms and clocks, and checks every move. `public/` is the
page, with no build step. Games live in memory, so restarting the server ends them.

To play over the internet, host it anywhere that runs Node and supports WebSockets,
as a single instance.
