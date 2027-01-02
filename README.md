# Rookery

A chess game for the browser: play online against anyone, with a friend, or against the computer.

    npm install
    npm start        # http://localhost:3000 (set PORT to change it)
    npm test

- **Play online** pairs you with the next player who picks the same time control.
- **Play with a friend** gives you an invite link and code, or lets you share one screen.
- **Play the computer** at three levels. The engine (`public/engine.js`) runs in the browser.
- **Learn the rules** in short interactive lessons (`public/lessons.js`).
- **Points and winning streaks** are saved in each browser (`public/points.js`), so they are not
  shared between devices.

`server.js` runs matchmaking, rooms and clocks, and checks every move. `public/` is the
page, with no build step. Games live in memory, so restarting the server ends them.

To play over the internet, host it anywhere that runs Node and supports WebSockets,
as a single instance.
