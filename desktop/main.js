/* Desktop shell for Windows and Linux. Runs the scoreboard server inside the app,
 * so scoring works with no internet and phones on the same Wi-Fi can watch. */
'use strict';
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createServer } = require('../server/server.js');

function lanAddress() {
  const all = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.map((a) => ({ name, ...a })));
  const v4 = all.filter((a) => a.family === 'IPv4' && !a.internal && !/^(docker|br-|veth|vEthernet|vmnet|virbr)/i.test(a.name));
  const home = v4.find((a) => /^(192\.168|10)\./.test(a.address)) || v4[0];
  return home ? home.address : '127.0.0.1';
}
function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => { server.removeListener('error', reject); resolve(server.address().port); });
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  let win;
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(async () => {
    const password = crypto.randomBytes(24).toString('hex'); // only this app's own window can add matches
    const server = createServer({ dataDir: path.join(app.getPath('userData'), 'matches'), password });
    let port;
    try { port = await listen(server, 3210); } catch { port = await listen(server, 0); }
    const info = { url: `http://127.0.0.1:${port}`, lanUrl: `http://${lanAddress()}:${port}`, password };

    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1240, height: 860, minWidth: 420, minHeight: 560, backgroundColor: '#0a1219', title: 'Cricket Scorer', icon: path.join(__dirname, '..', 'public', 'logo.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, additionalArguments: [`--scorer=${Buffer.from(JSON.stringify(info)).toString('base64')}`] },
    });
    win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (ev) => ev.preventDefault());
    win.loadFile(path.join(__dirname, '..', 'public', 'admin.html')); // a file page keeps its saved matches whatever the port
  }).catch((err) => { dialog.showErrorBox('Cricket Scorer could not start', String(err.message || err)); app.quit(); });
}
