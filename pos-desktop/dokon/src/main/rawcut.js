// Chek printeriga ESC/POS "qog'ozni kesish" buyrug'i (GS V 66 0: kesish joyigacha surib, qisman kesish).
// Windows drayveri orqali chop etilgan chekdan keyin alohida RAW hujjat sifatida yuboriladi: spooler ularni
// navbat bilan bajaradi, shuning uchun kesish chekdan keyin bo'ladi. Drayveri o'zi kesmaydigan printerlar uchun
// (sozlamalarda yoqiladi). Node modulisiz: PowerShell + winspool.drv (Windows'da doim bor).
const { execFile } = require('child_process');

const CUT = [0x1d, 0x56, 0x42, 0x00];

const CS = `
using System; using System.Runtime.InteropServices;
public class EposRawPrn {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int StartDocPrinter(IntPtr h, int level, DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] b, int c, out int w);
  public static bool Send(string name, byte[] data) {
    IntPtr h; if (!OpenPrinter(name, out h, IntPtr.Zero)) return false;
    var di = new DOCINFO(); di.pDocName = "E-POS kesish"; di.pDataType = "RAW";
    bool ok = false;
    if (StartDocPrinter(h, 1, di) != 0) {
      if (StartPagePrinter(h)) { int w; ok = WritePrinter(h, data, data.Length, out w); EndPagePrinter(h); }
      EndDocPrinter(h);
    }
    ClosePrinter(h); return ok;
  }
}`;

function psScript(printerName) {
  const name = String(printerName).replace(/'/g, "''");
  return `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; Add-Type -TypeDefinition @'\n${CS}\n'@; ` +
    `if ([EposRawPrn]::Send('${name}', [byte[]](${CUT.join(',')}))) { 'OK' } else { 'FAIL' }`;
}

/** -> Promise<{success, error?}> */
function sendCut(printerName) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32' || !printerName) return resolve({ success: false, error: 'printer yo\'q' });
    const enc = Buffer.from(psScript(printerName), 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', enc],
      { windowsHide: true, timeout: 15000 }, (err, stdout, stderr) => {
        const ok = !err && String(stdout).trim().endsWith('OK');
        resolve(ok ? { success: true } : { success: false, error: (stderr || (err && err.message) || stdout || '').toString().trim() });
      });
  });
}

module.exports = { sendCut, psScript, CUT };
