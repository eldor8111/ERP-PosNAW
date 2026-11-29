# E-Code POS — dorixona versiyasi (1.1.23)

Asos: POS dasturchisidan olingan **1.0.85** (o'rnatilgan `app.asar` dan ajratilgan; birinchi commit).
Bu build **faqat dorixonalar uchun** beriladi. Yangilanishlar alohida kanaldan keladi: `https://savdo.e-code.uz/pos-updates/dorixona/`.
Shu sababli umumiy kanal (`/pos-updates/`) unga ta'sir qilmaydi, u ham umumiy kanalga ta'sir qilmaydi.
Barcha dorixona elementlari `GET /companies/me/features` → `pharmacy: true` bo'lganda ishlaydi.

## Dasturchi versiyasini olish

Ikki branch:
- `dasturchi` — dasturchining asl kodi, dorixona o'zgarishlarisiz (1.0.85 dan boshlanadi). Bu yerda qo'lda tahrir qilinmaydi.
- `master` — dorixona versiyasi. Faqat shu yerdan build qilinadi va `pos-updates/dorixona/` ga yuklanadi.

Kod dasturchiga yoki umumiy kanalga (`pos-updates/`) hech qachon yuborilmaydi, shuning uchun oddiy do'konlarga ta'sir qilmaydi.

Dasturchi yangi versiya yuborsa (`E-Code-POS-Setup-X.exe`):

```
python -I tools/dasturchi_import.py "C:\...\E-Code-POS-Setup-1.0.86.exe"
git merge dasturchi
```

1. Skript o'rnatish faylidan `app.asar` ni ochadi (7za: electron-builder keshidan yoki 7-Zip) va kodni `dasturchi` branchiga commit qiladi. Joriy papkaga tegmaydi. Shu versiya avval olingan bo'lsa, "o'zgarish yo'q" deydi.
2. `git merge dasturchi` faqat dasturchining oxirgi importdan keyingi o'zgarishlarini dorixona kodiga qo'shadi.
3. `package.json` da versiya har safar to'qnashadi: versiya bizniki qoladi, dasturchi qo'shgan yangi `dependencies` olinadi (keyin `npm install`).
4. Ikkala tomon bir joyni o'zgartirgan bo'lsa, git to'qnashuv belgilaydi va u qo'lda hal qilinadi. Keyin `npm test`, versiyani oshirish, `npm run dist`.

## Dorixona imkoniyatlari (TZ: `Desktop\e-code-dorixona\POS-Dorixona-TZ.pdf`)

| TZ | Nima qilindi |
|---|---|
| **P1** | Sinxronlashda modullar va dorixona sozlamalari olinadi (`DB 'features'`). Xato bo'lsa — oldingi qiymat. |
| **P2** | Dorixonada tovarlarga `GET /products/pos-list` dan quyidagi maydonlar qo'shiladi: birliklar (server narxi bilan), "2 quti 5 dona" qoldiq, butun qutilar, modda, retsept/nazorat, muddat, markirovka. Kartochkada modda, "Retsept"/nazorat belgisi va "2 quti 5 dona" qoldiq ko'rinadi. Qidiruv ta'sir etuvchi modda (uz/ru/lat) bo'yicha ham ishlaydi. Quti/blister shtrix-kodi o'sha birlikni qo'shadi. |
| **P3** | **Tanlash oynasi:** quti/blister/dona tanlanadi (faqat quti va blisteri bor dorida chiqadi). **Savatda:** har qatorda birlik tanlagich, quti va dona alohida qatorlar. **Narx:** `units[].price` dan olinadi. **Butun quti:** `full_boxes` dan oshmaydi; butun quti yo'q bo'lsa "dona qilib soting". **Serverga:** `unit_id` va shu birlikdagi miqdor yuboriladi. |
| **P4** | Muddat yashil/sariq/qizil, muddati o'tgan qoldiq miltillaydi. Server rad etsa: to'liq matn chiqadi, savat saqlanadi. Butun quti xatosida "Dona qilib sotish" tugmasi bor. |
| **P5** | "Analog" tugmasi kartochkada va savatda bor, bir bosishda savatga qo'shadi. Qoldiq 0 bo'lsa analoglar o'zi taklif qilinadi. |
| **P6** | To'lovdan oldin retsept oynasi ochiladi (raqam, sana, shifokor, muassasa, bemor, blank). `rx_mode=warn` — retseptsiz sotish sabab bilan; nazoratdagi dori — faqat maxsus blank. Server `rx_required` qaytarsa — oyna ochiladi va qayta yuboriladi. `warnings` sariq xabar bo'lib chiqadi. |
| **P7** | Skanerlangan Data Matrix kodlari `marking_codes` sifatida yuboriladi. Bitta kod = bitta quti. Kodi yetmagan butun quti qatorida to'lov to'xtatiladi. Kod mavjud kodsiz qatorga yoziladi. |
| **P8** | **Qaytarishlar sahifasi:** `POST /sales/{id}/return-items` ishlatiladi (oldingi `/refund` serverda yo'q edi). Qator "2 quti (60 dona)" ko'rinishida chiqadi; server so'rasa seriya va muddat kiritiladi. **POS qaytarish rejimi:** har qator uchun seriya (ixtiyoriy) va muddat (majburiy). |
| **P9** | "+ Yangi" oynasida boshlang'ich qoldiq uchun seriya, yaroqlilik muddati (majburiy) va ishlab chiqarilgan sana. Kassada alohida "Kirim" oynasi yo'q — kirim CRM'da. |
| **P10** | Chek qatorida birlik ("2 blister"), chek oxirida retsept raqami va sanasi. |

## Sevimlilar 4 qator (1.1.23)

- Savat ostidagi sevimlilar to'ri endi 4 qatorgacha ko'rinadi (avval 3): 1920x1080, 150% ekranda 5 ustun x 4 qator = 20 ta (avval 15), 100% da 8 ustun. Ko'p bo'lsa shu joy ichida aylantiriladi. Savatda 5 qator ko'rinishi saqlandi.
- Sevimlilar soniga cheklov yo'q. Ular kompaniya bo'yicha localStorage da (`c<id>_favorites_full`) to'liq tovar ma'lumoti bilan saqlanadi: bitta tovar ~1-2 KB, shuning uchun amalda bir necha ming tovar sig'adi.
- Rasm bilan tekshirish: `tools/preview.js ... favs` (30 ta sevimli).

## Chek logotipi (1.1.22)

- Sozlamalar -> Chek shabloni: "Rasm tanlash" (PNG/JPG/WEBP/BMP), ko'rinishi, o'lchami (Kichik 40% / O'rta 60% / Katta 85% chek kengligi) va "O'chirish".
- Rasm saqlanishda chek uchun tayyorlanadi: oq hoshiyasi kesiladi, eni 576 px gacha kichraytiriladi (80 mm termoprinter), kulrang PNG. Kompaniya bo'yicha saqlanadi (`receiptLogo`, `receiptLogoSize`), "Serverdan yuklash" uni o'chirmaydi.
- Chek tepasida, sarlavhadan oldin chiqadi (sotuv, qaytarish, qayta chop etish, test cheki). Faqat `data:image/png|jpeg` qabul qilinadi.

## Asosiy mijoz saqlanadi, yangi tovarda muddat ixtiyoriy (1.1.21)

- Tizimdan chiqishda "asosiy mijoz" sozlamasi ham endi o'chirilmaydi (sevimlilar kabi kompaniya bo'yicha saqlanadi).
- "+ Yangi" oynasida yaroqlilik muddati majburiy emas (muddati yo'q tovarlar ham bor). Berilsa yuboriladi; ishlab chiqarilgan sana muddatdan keyin bo'lsa xato.

## Sevimlilar chiqib-kirgandan keyin saqlanadi (1.1.20)

- Avval tizimdan chiqishda sevimli tovarlar o'chirilardi (dasturchining asl kodida ham shunday edi), qayta kirganda bo'sh chiqardi.
- Endi chiqishda o'chirilmaydi. Sevimlilar kompaniya bo'yicha saqlanadi (`c<kompaniya>_favorites_full`): o'sha kompaniyaga qayta kirganda qaytadi, boshqa kompaniyaga aralashmaydi.

## Sotuvda cheklov yo'q (1.1.19)

- Qoldiqdan ko'p sotish to'xtatilmaydi (sozlamadagi "qoldiqdan ortiq sotish" dorixonada qo'llanmaydi).
- Butun quti soni cheklanmaydi: omborda butun quti yo'q bo'lsa ham quti sotiladi. Faqat ochilgan quti bo'lsa skanerda quti o'rniga blister/dona sukut bo'yicha tanlanadi (savatda quti tanlash mumkin), qoldiq umuman yo'q bo'lsa — quti.
- Retsept majburiy emas: to'lovdan oldin oyna ochilmaydi. Retseptli / nazoratdagi dori qatorida "Retsept" tugmasi — ma'lumotni xohlasa kiritish uchun; to'liq bo'lmasa ham oyna yopiladi, bo'sh retsept yuborilmaydi.
- Server ham rad etmaydi (ERP P.13): muddati o'tgan / karantin partiya, butun quti, retsept, markirovka kodlari — sotuv o'tadi, kerak bo'lsa ogohlantirish chiqadi.

## Xabarlar joyi (1.1.18)

- Kassa sahifasida xabarlar ("savatga qo'shildi", "omborda yetarli emas" va boshqalar) o'ng tepada emas, savat oynasining pastida, o'rtada chiqadi. To'lov paneli, "Jami" va "To'lovga" summasi yopilmaydi.
- Oyna ochiq bo'lsa (to'lov, F3 qidiruv, retsept, birlik tanlash va boshqalar) va boshqa sahifalarda xabar odatdagidek o'ng tepada chiqadi, oyna tugmalarini yopmaydi (`Toast._place`, `#toast-container.at-cart`).
- Rasm bilan tekshirish: `tools/preview.js ... toast` (xabar to'lov paneliga tegmasligini ham tekshiradi).

## Sevimli tovarlar (1.1.15, 1.1.16)

- **Kartochka:** savat ostidagi sevimlilar endi to'rtburchak kartochkalar. Rasm o'rnida dori shakli stikeri, nomi (2 qatorgacha) va narxi turadi. Dorixonada narx eng katta birlik bo'yicha chiqadi ("25 000 so'm / quti").
- **Joylashuv (1.1.16):** ixcham kartochkalar (46px) to'rda 3 qatorgacha ko'rinadi; 1920x1080, 150% ekranda 5 ustun, ya'ni 15 ta. Ko'p bo'lsa shu joy ichida aylantiriladi. Kartochka 160px dan toraymaydi, shunda "46 000 so'm / blister" ham to'liq sig'adi.
- **Stiker:** shakl `pharma.dosage_form` dan olinadi (tablet, capsule, syrup, injection, ointment va boshqalar). Shakl kiritilmagan bo'lsa nomidan aniqlanadi: tabletka, kapsula, sirop/eritma/ml, in'eksiya/ampula, malham/krem/gel. Boshqa hollarda dori qutisi belgisi chiqadi (`_drugKind`, `DRUG_ICONS`).
- **Rasm bilan tekshirish:** `tools/preview.js ... favs` (nechta kartochka ko'rinishi va kesilgan matnlarni ham chiqaradi).

## Smena (1.1.14)

Web "Sotuv" kabi ishlaydi (`js/shift.js`).
- **Tepada:** sotuv ekranining yuqori qatorida (Jami yonida) tugma bor. Smena ochiq bo'lsa "Smenani yopish", yopiq bo'lsa "Smena ochish".
- **Kirishda:** smena yopiq bo'lsa ochish oynasi chiqadi (boshlang'ich naqd). Smena ochilmaguncha sotuv amalga oshmaydi. To'lov bosilganda ochish oynasi qayta chiqadi, savat saqlanadi.
- **Boshqa joyda ochilgan smena:** sotuvdan oldin server qayta so'raladi, masalan smena web'da ochilgan bo'lishi mumkin.
- **Oflayn:** holat noma'lum bo'lsa sotuv to'xtatilmaydi.
- **Yopish oynasi:** web'dagi kabi ma'lumotlar ko'rsatiladi:
  - ochilgan vaqt va boshlang'ich naqd;
  - sotuvlar turlari bo'yicha;
  - "Kassada bo'lishi kerak" summasi;
  - haqiqiy naqd (majburiy) va kamomad yoki ortiqcha (darhol hisoblanadi);
  - naqd va terminal pulini kassaga topshirish.
- **Sozlamalar → Smena:** shu holat bilan ishlaydi.

## F3 qidiruvi va qoldiq ko'rinishi (1.1.13)

- **Serverdan topilgan tovar bosilmasdi:** kassada hali sinxronlanmagan dori F3 qidiruvida serverdan topiladi. Uning qatori bosilganda tovar JSON qilib `onclick` ichiga yozilardi. Ma'lumotda `'` belgisi bo'lsa (masalan "o'"), JS satri buzilardi va bosish ishlamasdi. Endi qatorda faqat ro'yxatdagi tartib raqami turadi (`_qaFound`). Eski so'rov javobi kech kelsa, yangi natija ustiga yozilmaydi.
- **Qoldiq "53.000" ko'rinardi:** server Decimal qiymatni satr qilib beradi. Qoldiq va narxlar endi son bo'lib saqlanadi (`_numify`, `_srvProduct`, sinxronlash). Qidiruvda, kartochkada va "Tovarlar" sahifasida "53 dona" ko'rinadi. Bu qaytarishdagi `p.stock += ...` satrga yopishib ketishining ham oldini oladi.

## Skanerda birlik o'zi (1.1.12)

- **Skanerlaganda:** dorining shtrix-kodi skanerlanganda eng katta mavjud birlik o'zi tanlanadi va uning narxi tushadi. Tartib: quti (omborda butun quti bo'lsa), keyin blister, keyin dona. Qoldiq birlikka yetmasa keyingisiga o'tiladi (`_scanUnit`).
- **Quti shtrix-kodi:** butun quti yo'q bo'lsa avval blister, keyin dona.
- **Qo'lda tanlash:** tanlash oynasi faqat qo'lda tanlaganda chiqadi (F3 qidiruv, sevimlilar). Savatda birlikni almashtirish mumkin.
- **Web:** "Kassa" va "Sotuv" ham shu qoidada (ERP repo).

## Ekran masshtabi (1.1.11)

- **Qayerda:** Sozlamalar → Ekran. "−" va "+" tugmalari, tayyor qiymatlar (80% / 90% / 100% / 110% / 125%). Klaviaturada Ctrl + "+", Ctrl + "−", Ctrl + 0.
- **Saqlash:** masshtab asosiy jarayonda saqlanadi (`config.json`, `zoomFactor`, 70%-150%) va har ochilishda qo'llanadi. Kod: `main.js` (`zoom:get` / `zoom:set`), `preload.js` (`electron.zoom`).

## Shtrix-kod boshidagi 0 (1.1.10)

Skaner 12 xonali UPC-A kodini EAN-13 qilib boshiga "0" qo'shadi, Excel importi esa boshidagi 0 ni o'chiradi. Natijada "boshiga raqam qo'shilib, dori topilmaydi". Endi 8-14 xonali raqamli kod nollarsiz ham solishtiriladi:

- kassada lokal bazada (dori, qo'shimcha va quti/blister shtrix-kodlari);
- serverda (`/products/barcode`, ERP repo).

Qisqa ichki kodlar va boshqa raqam farqi moslashtirilmaydi.

## Kirish oynasi (1.1.9)

- **Chap panel:** tekis to'q ko'k. Unda logotip, "Dorixona" belgisi, "Dorixona kassasi" va to'rtta imkoniyat: quti/blister/dona, yaroqlilik muddati, retsept va markirovka, internetsiz ishlash. Pastida dastur versiyasi.
- **O'ng panel:** ixcham forma (maydon 46px, shrift 14-16px). Kunduzgi va tungi rejim saqlangan.
- **Kod:** barcha ID va kirish jarayoni (telefon, parol, SMS kod, korxona tanlash, oflayn kirish) o'zgarmagan. Eski uch qatlamli login CSS bitta blokka almashtirildi.
- **Rasm bilan tekshirish:** `electron tools/preview.js <png> 1920 1080 login` (yoki `login-dark`).

## Tezlik (1.1.8)

O'lchov (6000 dori, 15 qatorli savat, CPU profil): savatni chizish vaqtining 46% i `skin.js` dagi `enhanceSelect` ga ketardi. U har bir "quti/blister/dona" tanlagichi uchun sahifani qayta joylashtirardi.

- `skin.js`: tanlagichlar paketda o'lchanadi. Savatdagilari (`data-dd-fluid`) umuman o'lchanmaydi.
- `pos.js`: mahsulot id bo'yicha indeksdan topiladi (`_prodById`, 23 joy). Dorixona sozlamasi bitta amal davomida bir marta o'qiladi.
- Tahrirlanmaydigan "Jami" input emas, matn. Savat jadvali `table-layout: fixed`.
- Oyna ortidagi xiralashtirish (`backdrop-filter`) va "Online" nuqtasining doimiy animatsiyasi olib tashlangan. Imlo tekshiruvi (`spellcheck`) o'chirilgan.
- Natija: skanerlash 66→43 ms, savatni chizish 86→39 ms, UI qotishi 16 ta (1134 ms)→0.

## Jami darhol yangilanadi (1.1.7)

- Savat qatorida miqdor yoki narx yozilayotganda qator jami va "To'lovga" shu zahoti o'zgaradi. Tekshiruvlar (qoldiq, butun quti, markirovka) maydondan chiqqanda ishlaydi. Maydondan chiqmasdan to'lov bosilsa, son avval savatga yoziladi; tekshiruv rad etsa, to'lov to'xtaydi.
- Narx maydonida "3000,0000" o'rniga "3000". Sevimli tovarlarda tovarning joriy (sinxronlangan) nomi.

## Qisqa nom (1.1.6)

- "+ Yangi" oynasida shtrix-kod bo'yicha topilgan dori nomi qisqa: brend + doza + soni ("Ципрофлоксацин-Аджио 500 мг №100"). Tasnifning to'liq rasmiy nomi ishlatilmaydi. Server `short_name` qaytaradi (ERP repo).

## Markirovka ixtiyoriy (1.1.5, 1.1.17)

- Dorixonada markirovkali dori kod skanerlanmasa ham sotiladi. Skanerlangan kodlar serverga yuboriladi.
- Server (ERP repo): qutilar sonidan ko'p kod yuborish xato. Kirimda qabul qilinmagan kod sotuvni to'xtatmaydi, ogohlantirish chiqadi. Oddiy korxonada qoida o'zgarmagan.
- **1.1.17:** Data Matrix (QR) bilan qo'shilgan qatorda miqdorni "+" yoki son yozib oshirish mumkin (oldin "keyingi donani skanerlang" deb to'xtatardi). Qatorda "1/4" sariq belgisi kodsiz qutilarni ko'rsatadi; keyingi skanerlangan kod bo'sh qutiga yoziladi, miqdor oshmaydi. Oddiy do'konda (`pharmacy: false`) cheklov qoldi: u yerda server har dona uchun kod talab qiladi.

## Birlik almashtirish (1.1.4)

- Savat qatorida quti / blister / dona tanlanganda soni o'zgarmaydi, narx tanlangan birlikniki bo'ladi: 1 quti (100 000) → 1 blister (10 000) → 1 dona (1 000).
- Server "butun quti yo'q" deganda chiqadigan "Dona qilib sotish" tugmasi esa dori miqdorini saqlaydi (1 quti → 30 dona).

## Mijoz va QR kod (1.1.3)

- **Mijoz ixtiyoriy (faqat dorixonada):** mijoz tanlamasdan ham savatga qo'shiladi va sotiladi. Qarzga sotish, keshbek va ball uchun mijoz baribir kerak (server ham shuni talab qiladi). Oddiy korxonada avvalgidek majburiy.
- **QR (Data Matrix) kod dorini chaqiradi:** `js/gs1.js` GTIN'ni quyidagi formatlardan ajratadi: `01 21 91 92` (Asl belgisi, dori), `01 21 93`, `01 17 10 21` (Yevropa), qavsli `(01)…` va GS1 Digital Link. GS ajratgichi yo'qolsa ham, skaner kirill klaviaturada yozsa ham ishlaydi.
  - Seriyali kod: bitta kod bitta qutiga teng, kod qatorga yoziladi.
  - Seriyasiz kod: tovar oddiy shtrix-kod kabi qo'shiladi.
  - F3 qidiruv oynasiga skanerlangan kod ham shunday ishlanadi.

## Kassa ko'rinishi (1.1.2)

- **Ixcham:** 150% masshtabli noutbukda (1280x690) ham savatda 10 dan ortiq qator ko'rinadi. Yuqori qator bitta: qidiruv (F3), "Yangi", mijoz, ombor.
- **Chakana/Ulgurji tugmasi yo'q:** narx har doim chakana. Sozlamalardagi tugma ham olib tashlangan (`PRICE_MODE_TOGGLE`, `pos.js`).
- **Tekis uslub:** gradient, nur soyasi va katta yumaloq shakllar yo'q. Ombor nomi savat qatorida faqat bir nechta ombor bo'lsa chiqadi.
- **Rasm bilan tekshirish:** `electron tools/preview.js <rasm.png> 1920 1080 cart 1.5`. Haqiqiy profilga tegmaydi, tarmoq yopiq. Holatlar: `cart`, `empty`, `search`, `pick`.

**Server tomoni (ERP repo):**
- **P.10:** `GET /products` muddat maydonlari.
- **P.11:** qadoqli markirovkali dorini dona qilib sotishda kod ixtiyoriy.

## Sinov

```sh
npm test      # yashirin Electron oynasida haqiqiy DOM bilan 117 ta ssenariy (tests/e2e), tarmoqqa chiqmaydi
```

IDE ichidan ishga tushirilsa, `ELECTRON_RUN_AS_NODE` o'zgaruvchisini olib tashlang (`unset ELECTRON_RUN_AS_NODE`).

## Yig'ish

Node.js loyiha ichida turadi: `.tools/node`, v22.23.4, nodejs.org dan, SHA256 tekshirilgan.

```sh
export PATH="$PWD/.tools/node:$PATH"
npm install
npm run dist
```

Natija `dist/` papkasida:
- `E-Code-POS-Dorixona-Setup-1.1.18.exe`
- `E-Code-POS-Dorixona-Setup-1.1.18.exe.blockmap`
- `latest.yml`

**Tarqatish:**
- **Birinchi o'rnatish:** dorixona kompyuterida Setup.exe ishga tushiriladi. U o'sha kompyuterdagi E-Code POS ustiga o'rnatiladi, login va ma'lumotlar saqlanadi.
- **Keyingi yangilanishlar:** versiya ko'tariladi, `npm run dist` ishga tushiriladi va uchala fayl serverdagi `pos-updates/dorixona/` papkasiga qo'yiladi. Kassalar o'zi yangilanadi.

`tools/pack_asar.py` — internetsiz tez yig'ish (faqat `app.asar`). `tools/exe_icon.py` — asl ikonkani ajratish.

## Muhim

- **1.0.86 o'zgarishlari bu kodda yo'q.** POS dasturchisidan 1.0.86 ning faqat `latest.yml` va `.blockmap` fayllari kelgan.
- **Fiskal chek (Hippo).** Quti/blister qatori uchun ham mahsulotning o'z `package_code` (MXIK qadoq kodi) yuboriladi. Veb kassa ham shunday qiladi.
- **Kod imzosi yo'q.** O'rnatish faylini birinchi ochganda Windows SmartScreen ogohlantirishi mumkin: "Подробнее" → "Выполнить в любом случае".
