const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electron', {
  settings: {
    get:    (key)        => ipcRenderer.invoke('settings:get', key),
    set:    (key, value) => ipcRenderer.invoke('settings:set', key, value),
    getAll: ()           => ipcRenderer.invoke('settings:getAll'),
  },
  secure: {
    encrypt: (t) => ipcRenderer.sendSync('secure:encrypt', t),
    decrypt: (t) => ipcRenderer.sendSync('secure:decrypt', t),
  },
  net: {
    fetch: (url, opts) => ipcRenderer.invoke('net:fetch', url, opts),
  },
  img: {
    thumb: (url) => ipcRenderer.invoke('img:thumb', url),   // tovar rasmi: kichik data: URL ('' — yo'q)
  },
  updater: {
    check:   () => ipcRenderer.invoke('update:check'),
    state:   () => ipcRenderer.invoke('update:state'),
    install: () => ipcRenderer.invoke('update:install'),
    onState: (cb) => ipcRenderer.on('update:state', (_e, s) => cb(s)),
  },
  appVersion: () => ipcRenderer.invoke('app:version'),
  zoom: {
    get: ()  => ipcRenderer.invoke('zoom:get'),
    set: (f) => ipcRenderer.invoke('zoom:set', f),
  },
  print: {
    // "Chekni kesish" sozlamasi (Sozlamalar > Printer) barcha chop etish joylari uchun shu yerda qo'shiladi
    receipt:     (html, width, printerName) => ipcRenderer.invoke('print:receipt', html, width, printerName,
                   (() => { try { return localStorage.getItem('epos_print_cut') === '1'; } catch (e) { return false; } })()),
    fiscalPdf:   (base64Pdf, printerName)   => ipcRenderer.invoke('print:fiscalPdf', base64Pdf, printerName),
    getPrinters: ()     => ipcRenderer.invoke('print:getPrinters'),
  },
});

// ── Hippo Universal Communicator (Virtual kassa) ────────────────────────────
contextBridge.exposeInMainWorld('uzpos', {
  call: (method, body, timeoutMs) => ipcRenderer.invoke('uzpos:call', method, body, timeoutMs),
  ui:   (path)                    => ipcRenderer.invoke('uzpos:ui', path),
});

// ── Hippo Communicator API ─────────────────────────────────────────────────
// Renderer dan window.hippo.* orqali fiskalizatsiya funksiyalarini chaqirish
contextBridge.exposeInMainWorld('hippo', {
  health:          ()                        => ipcRenderer.invoke('hippo:health'),
  listDevices:     ()                        => ipcRenderer.invoke('hippo:listDevices'),
  getFactoryId:    ()                        => ipcRenderer.invoke('hippo:getFactoryId'),
  deviceInfo:      (factoryId)               => ipcRenderer.invoke('hippo:deviceInfo', factoryId),
  syncDevice:      (factoryId)               => ipcRenderer.invoke('hippo:syncDevice', factoryId),
  getLicense:      ()                        => ipcRenderer.invoke('hippo:getLicense'),
  requestLicense:  (phone, orgName)          => ipcRenderer.invoke('hippo:requestLicense', phone, orgName),
  activateLicense: (token)                   => ipcRenderer.invoke('hippo:activateLicense', token),
  openShift:       (factoryId)               => ipcRenderer.invoke('hippo:openShift', factoryId),
  closeShift:      (factoryId)               => ipcRenderer.invoke('hippo:closeShift', factoryId),
  getZReport:      (factoryId, index)        => ipcRenderer.invoke('hippo:getZReport', factoryId, index),
  fiscalize:       (factoryId, receipt, items) => ipcRenderer.invoke('hippo:fiscalize', factoryId, receipt, items),
  printReceipt:    (factoryId, txId)           => ipcRenderer.invoke('hippo:printReceipt', factoryId, txId),
  syncReceipts:    (factoryId, count)        => ipcRenderer.invoke('hippo:syncReceipts', factoryId, count),
  syncZReports:    (factoryId, count)        => ipcRenderer.invoke('hippo:syncZReports', factoryId, count),
  getSettings:     ()                        => ipcRenderer.invoke('hippo:getSettings'),
  // Token boshqaruvi
  setToken:        (token)                   => ipcRenderer.invoke('hippo:setToken', token),
  getToken:        ()                        => ipcRenderer.invoke('hippo:getToken'),
});
