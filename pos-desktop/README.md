# E-Code POS kassa ilovalari (Electron)

| Papka | Ilova | Versiya | Yangilanish kanali |
|---|---|---|---|
| `dokon/` | E-Code POS Do'kon (oddiy do'kon) | 1.1.36 | `https://savdo.e-code.uz/pos-updates/` |
| `dorixona/` | E-Code POS Dorixona | 1.1.26 | `https://savdo.e-code.uz/pos-updates/dorixona/` |

Restoran kassasi alohida: `Desktop\e-code-pos-restoran` (kanal `pos-updates/restoran/`).

## Kelib chiqishi

2026-11-29 da `Desktop\e-code-pos` reposidan ko'chirildi:

- `dorixona/` = `master` (a6bfa3a, "E-Code POS 1.1.23 (dorixona)").
- `dokon/` = shu repodagi `dokon` shoxining ishchi holati (a6bfa3a + commit qilinmagan o'zgarishlar va
  `src/renderer/js/i18n.js`). 1.1.30 o'rnatish fayli shu koddan yig'ilgan. Bu kod avval hech qayerda
  commit qilinmagan edi.

Ikkala ilova bir xil asosdan chiqqan, farqi `dokon/` dagi o'zgarishlarda.

## Yig'ish

```
cd pos-desktop/dokon        # yoki pos-desktop/dorixona
npm install
npm test                    # e2e (Electron)
npm run dist                # dist/E-Code-POS-...-Setup-<versiya>.exe + latest.yml
```

`node_modules/` va `dist/` gitga kirmaydi.

## Chiqarish (yangilanish)

1. `package.json` dagi `version` ni oshirish, `npm run dist`.
2. `dist/` dagi `.exe`, `.exe.blockmap` va `latest.yml` ni kanal papkasiga yuklash
   (`/var/www/pos-updates/` yoki `/var/www/pos-updates/dorixona/`), sha512 ni serverda tekshirish.
3. `latest.yml` yuklangach ishlab turgan barcha kassalar shu versiyaga yangilanadi.
