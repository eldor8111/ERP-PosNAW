// Dorixona sinovlari: haqiqiy pos.js / returns.js yashirin Electron oynasida, haqiqiy DOM bilan.
// Server o'rniga stubs.js (tarmoqqa chiqmaydi). Ishga tushirish: npm test
const { app, BrowserWindow } = require('electron');
const path = require('path');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1400, height: 900, webPreferences: { contextIsolation: false } });
  win.webContents.on('console-message', (_e, _level, message) => {
    process.stdout.write(message + '\n');
    const m = /^__DONE__ (\d+) (\d+)$/.exec(message);
    if (m) app.exit(Number(m[2]) ? 1 : 0);
  });
  win.webContents.on('render-process-gone', () => app.exit(3));
  setTimeout(() => { process.stdout.write('VAQT TUGADI\n'); app.exit(4); }, 120000);
  const page = process.argv.find(a => /\.html$/.test(a)) || 'page.html';   // npm test: page.html, keyin login.html
  await win.loadFile(path.join(__dirname, page));
});
