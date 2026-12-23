import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  GraduationCap,
  ChevronDown,
  ChevronUp,
  ArrowRight,
  Sparkles,
} from 'lucide-react';

const LESSONS = [
  {
    id: 1,
    title: 'Qayerdan boshlash kerak',
    duration: '4 daqiqa',
    summary: "Uzum Market'da sotuvni boshlash uchun talab qilinadigan hujjatlar va ERP ulanishi.",
    checklist: [
      'YTT yoki MChJ ochilgan bo‘lishi (ulgurji/chakana savdo faoliyati bilan).',
      'Uzum Seller kabinetida ro‘yxatdan o‘tish va OpenAPI tokenini yaratish.',
      'E-Code ERP → Uzum Market → Sozlamalar bo‘limiga tokenni ulab, do‘konlarni sinxronlash.',
    ],
    actionLabel: 'Sozlamalarni ochish',
    targetTab: 'settings',
  },
  {
    id: 2,
    title: 'Kategoriya tanlash',
    duration: '5 daqiqa',
    summary: "Qaysi toifada marja yuqori va qaytarish (vozvrat) xarajati past ekanini baholash.",
    checklist: [
      'Ilk bosqichda o‘lcham tanlash qiyin bo‘lgan kiyim-kechakdan ko‘ra barqaror tovarlardan boshlang.',
      'Har bir toifa bo‘yicha Uzum komissiyasi (3% dan 20%+ gacha) va logistika tarifini hisoblang.',
      'Katalogdagi tovarlaringizda shtrix-kod va MXIK kodi to‘g‘ri kiritilganini tekshiring.',
    ],
    actionLabel: 'Tovarlar katalogi',
    targetTab: 'catalog',
  },
  {
    id: 3,
    title: 'Firma va shartnoma',
    duration: '4 daqiqa',
    summary: "Hisob-raqam, shartnoma, MXIK va oylik yopuvchi hujjatlar (EHF / Didox) tartibi.",
    checklist: [
      'Hisob raqamni Uzum Seller kabinetida tasdiqlang (pul tushishi uchun).',
      'Har oyda Uzum yopuvchi hujjatlari (akt) va E-Code sotuv ma’lumotlarini solishtiring.',
      'To‘lov va soliq hisobida sof tushumni komissiya ayrilgan holda emas, brutto asosda yuriting.',
    ],
    actionLabel: 'Analitika va Sof Foyda',
    targetTab: 'analytics',
  },
  {
    id: 4,
    title: 'Tovar kartochkasi',
    duration: '6 daqiqa',
    summary: "Qidiruvda yuqoriga chiqadigan sarlavha, xususiyatlar va sotuvchi rasmlar tayyorlash.",
    checklist: [
      'Oq yoki neytral fonda aniq asosiy rasm + foyda/o‘lcham ko‘rsatilgan infografika qo‘ying.',
      'O‘zbek va rus tillarida xaridor izlaydigan kalit so‘zlar bilan nom va tavsif yozing.',
      'E-Code ERP ichida "Kartochka tayyorlash (AI)" tugmasidan foydalanib tayyor matn oling.',
    ],
    actionLabel: 'Katalog va AI Kartochka',
    targetTab: 'catalog',
  },
  {
    id: 5,
    title: 'Upakovka va markirovka',
    duration: '5 daqiqa',
    summary: "Brak va qabulda rad etishning oldini olish uchun to‘g‘ri qadoqlash va shtrix-kod yopishtirish.",
    checklist: [
      'Mo‘rt tovarlarni 2 qavat pufakchali plyonka va mustahkam qutiga soling.',
      'Shtrix-kod stikeri qadoq ustidagi tekis joyga, skoch ostiga tushmaydigan qilib yopishtirilsin.',
      'E-Code → Katalogda SKU larni belgilab "Stiker (PDF)" tugmasidan to‘g‘ridan-to‘g‘ri chop eting.',
    ],
    actionLabel: 'Stiker chop etish',
    targetTab: 'catalog',
  },
  {
    id: 6,
    title: 'Buyurtmalar: FBO va FBS',
    duration: '6 daqiqa',
    summary: "FBO (Uzum ombori) va FBS (o‘z omboringiz) sxemalari, taym-slot va Avto-Slot ovchisi.",
    checklist: [
      'FBS da buyurtma tushgach uni tasdiqlab (PACKING), nakladnoy yaratib belgilangan taym-slotda topshiring.',
      'Ertaroq topshirish vaqti chiqsa qo‘lda kutmaslik uchun FBS nakladnoyda "Avto-Slot" ni yoqib qo‘ying.',
      'FBO partiyalar yuborilgandan keyin "FBO Nakladnoylar" va "Sverka" bo‘limida qabul kamomadini tekshiring.',
    ],
    actionLabel: 'Buyurtmalar va Avto-Slot',
    targetTab: 'orders',
  },
  {
    id: 7,
    title: 'Komissiya va xarajatlar',
    duration: '5 daqiqa',
    summary: "Tannarx, komissiya, logistika, saqlash va brak/vozvratdan keyingi haqiqiy foyda.",
    checklist: [
      'Har hafta "Yo‘qolish va Sverka" tabida brak, yo‘qolgan va pullik saqlashda turgan SKU larni tekshiring.',
      'Qaytarilgan (vozvrat) tovarlarni Telegram ogohlantirishi kelishi bilan "Omborga qayta kirim" qiling.',
      'Analitika sahifasida har bir SKU ning sof marjasini ko‘rib, zarar keltirayotgan narxlarni o‘zgartiring.',
    ],
    actionLabel: 'Sverka va Brak nazorati',
    targetTab: 'discrepancy',
  },
];

export default function UzumAcademyTab({ connId, onNavigateTab }) {
  const storageKey = `uzum_academy_done_${connId || 'default'}`;
  const [doneIds, setDoneIds] = useState([]);
  const [openId, setOpenId] = useState(1);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const parsed = raw ? JSON.parse(raw) : [];
      setDoneIds(Array.isArray(parsed) ? parsed : []);
    } catch {
      setDoneIds([]);
    }
  }, [storageKey]);

  const toggleDone = (id) => {
    setDoneIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const progressPct = Math.round((doneIds.length / LESSONS.length) * 100);

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[11px] font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            7 ta dars • Bepul
          </div>
          <h3 className="text-base md:text-lg font-bold text-slate-900 flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-indigo-600" />
            Uzum Market Sotuvchi Darsliklari
          </h3>
          <p className="text-xs text-slate-500">
            Boshlashdan tortib FBO/FBS, markirovka, Avto-Slot va sof foyda nazoratigacha amaliy qo&apos;llanma
          </p>
        </div>

        <div className="min-w-[210px] bg-slate-50 border border-slate-200 rounded-xl p-3">
          <div className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1.5">
            <span>O&apos;zlashtirish</span>
            <span>{doneIds.length} / {LESSONS.length} ({progressPct}%)</span>
          </div>
          <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="space-y-2.5">
        {LESSONS.map((lesson) => {
          const isDone = doneIds.includes(lesson.id);
          const isOpen = openId === lesson.id;
          return (
            <div
              key={lesson.id}
              className={`bg-white border rounded-2xl transition ${
                isDone ? 'border-emerald-200' : 'border-slate-200'
              }`}
            >
              <div
                onClick={() => setOpenId(isOpen ? null : lesson.id)}
                className="p-4 flex items-center justify-between gap-3 cursor-pointer hover:bg-slate-50/70 rounded-2xl"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleDone(lesson.id);
                    }}
                    title={isDone ? 'Tugallanmagan deb belgilash' : 'Yakunlandi deb belgilash'}
                    className={`shrink-0 rounded-full transition ${
                      isDone ? 'text-emerald-600' : 'text-slate-300 hover:text-indigo-500'
                    }`}
                  >
                    {isDone ? <CheckCircle2 className="w-6 h-6" /> : <Circle className="w-6 h-6" />}
                  </button>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                        {lesson.id}-dars
                      </span>
                      <span className="font-bold text-sm text-slate-900">{lesson.title}</span>
                      <span className="text-[11px] text-slate-400">• {lesson.duration}</span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5 truncate">{lesson.summary}</p>
                  </div>
                </div>
                <div className="shrink-0 text-slate-400">
                  {isOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </div>
              </div>

              {isOpen && (
                <div className="px-4 pb-4 pt-1 border-t border-slate-100 space-y-3">
                  <ul className="space-y-2 text-xs text-slate-700 pt-2">
                    {lesson.checklist.map((step, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="w-5 h-5 rounded-full bg-indigo-50 text-indigo-700 font-semibold text-[11px] flex items-center justify-center shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <span className="leading-relaxed">{step}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => toggleDone(lesson.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition ${
                        isDone
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isDone ? '✓ O‘qildi (bekor qilish)' : 'O‘qildi deb belgilash'}
                    </button>
                    {onNavigateTab && (
                      <button
                        type="button"
                        onClick={() => onNavigateTab(lesson.targetTab)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
                      >
                        {lesson.actionLabel}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
