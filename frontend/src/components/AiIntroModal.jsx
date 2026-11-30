// E-code AI: bir martalik tushuntirish (AI bo'limiga birinchi kirganda). Sarlavhadagi "?" bilan qayta ochiladi.
import { X } from 'lucide-react';

const T = {
  uz: {
    title: 'E-code AI imkoniyatlari',
    lead: "E-code AI korxonangiz ma'lumotlarini ko'rib, oddiy tilda yozilgan savolingizga javob beradi. O'zbek, rus yoki ingliz tilida yozishingiz mumkin.",
    sections: [
      ['Savdo va foyda', [
        "Bugungi, kechagi, haftalik va oylik savdo: tushum, cheklar soni, naqd va karta, qaytarishlar",
        "Foyda, tannarx va marja, tovar bo'yicha foyda (rahbar, menejer va buxgalter uchun)",
        "Eng ko'p sotilgan tovarlar",
      ]],
      ['Ombor', [
        "Kam qolgan tovarlar va tovar qoldig'i har bir ombor bo'yicha",
        "Tovar necha kunda tugashi prognozi: nimani qachon buyurtma qilish kerak",
      ]],
      ['Mijozlar va qarzlar', [
        "Qarzdorlar ro'yxati va bitta mijozning qarzi",
        "Eng yaxshi, yangi va uzoq vaqt kelmagan mijozlar",
        "Ta'minotchilarga qarzingiz",
      ]],
      ['Amallar (faqat sizning tasdig\'ingiz bilan)', [
        "Nakladnoy rasmini yuboring: AI tovarlarni taniydi va kirim tayyorlaydi",
        "Mijoz, tovar va ta'minotchi qo'shish, narxni o'zgartirish, mijoz ma'lumotini tahrirlash",
        "Tovar chiqimi, mijozdan qarz to'lovi, ta'minotchiga to'lov, kassadan xarajat yozish",
        "AI faqat karta tayyorlaydi. Siz \"Tasdiqlash\" ni bosmaguncha hech narsa o'zgarmaydi",
      ]],
    ],
    examplesTitle: 'Masalan, shunday yozing',
    examples: [
      'Bugun qancha savdo bo\'ldi, kechagidan farqi qancha?',
      'Qaysi tovarlar bir haftada tugaydi?',
      'Eng katta 5 ta qarzdor kim?',
      'Shu nakladnoydan kirim qil (rasm bilan)',
    ],
    rolesTitle: 'Kim foydalanadi',
    roles: "E-code AI faqat korxona rahbari (egasi va direktor) uchun. Xodimlarga ochilmaydi.",
    trial: (d, n) => `${d} gacha bepul sinov: kuniga ${n} ta savol. Keyin Tariflar, "AI paketlar" bo'limida E-code AI paketini ulash mumkin (oyiga 30 000 so'mdan).`,
    pkg: (name, m, d) => `Paketingiz: ${name}.${m ? ` Oyiga ${m} ta savol.` : ''}${d ? ` Kuniga ${d} ta.` : ''}`,
    privacy: "Savolingiz va javob uchun kerakli ma'lumotlar himoyalangan ulanish orqali Claude (Anthropic) sun'iy intellekt xizmatiga yuboriladi. AI faqat sizning korxonangiz ma'lumotlarini ko'radi.",
    ok: 'Tushunarli, boshlash',
  },
  ru: {
    title: 'Возможности E-code AI',
    lead: 'E-code AI смотрит данные вашей компании и отвечает на вопросы обычным языком. Можно писать на узбекском, русском или английском.',
    sections: [
      ['Продажи и прибыль', [
        'Продажи за сегодня, вчера, неделю и месяц: выручка, чеки, наличные и карта, возвраты',
        'Прибыль, себестоимость и маржа, прибыль по товару (руководителю, менеджеру и бухгалтеру)',
        'Самые продаваемые товары',
      ]],
      ['Склад', [
        'Заканчивающиеся товары и остаток по каждому складу',
        'Прогноз, через сколько дней закончится товар: что и когда заказать',
      ]],
      ['Клиенты и долги', [
        'Список должников и долг одного клиента',
        'Лучшие, новые и давно не приходившие клиенты',
        'Ваши долги поставщикам',
      ]],
      ['Действия (только с вашим подтверждением)', [
        'Отправьте фото накладной: AI распознаёт товары и готовит приход',
        'Добавление клиента, товара и поставщика, изменение цены, редактирование клиента',
        'Расход товара, оплата долга клиентом, оплата поставщику, расход из кассы',
        'AI только готовит карточку. Пока вы не нажмёте «Подтвердить», ничего не меняется',
      ]],
    ],
    examplesTitle: 'Например, напишите',
    examples: [
      'Сколько продали сегодня и какая разница со вчера?',
      'Какие товары закончатся за неделю?',
      'Кто 5 самых крупных должников?',
      'Оформи приход по этой накладной (с фото)',
    ],
    rolesTitle: 'Кто пользуется',
    roles: 'E-code AI только для руководителя компании (владелец и директор). Сотрудникам не открывается.',
    trial: (d, n) => `Бесплатный тест до ${d}: ${n} вопросов в день. Затем можно подключить пакет E-code AI в Тарифах, раздел «AI пакеты» (от 30 000 сум в месяц).`,
    pkg: (name, m, d) => `Ваш пакет: ${name}.${m ? ` ${m} вопросов в месяц.` : ''}${d ? ` ${d} в день.` : ''}`,
    privacy: 'Ваш вопрос и нужные для ответа данные передаются по защищённому соединению в сервис искусственного интеллекта Claude (Anthropic). AI видит только данные вашей компании.',
    ok: 'Понятно, начать',
  },
  en: {
    title: 'What E-code AI can do',
    lead: 'E-code AI looks at your business data and answers questions in plain language. You can write in Uzbek, Russian or English.',
    sections: [
      ['Sales and profit', [
        "Today's, yesterday's, weekly and monthly sales: revenue, receipts, cash and card, returns",
        'Profit, cost and margin, profit per product (owner, manager and accountant)',
        'Best sellers',
      ]],
      ['Stock', [
        'Low stock items and stock per warehouse',
        'How many days until a product runs out: what to order and when',
      ]],
      ['Customers and debts', [
        "Debtors list and one customer's debt",
        'Best, new and inactive customers',
        'What you owe suppliers',
      ]],
      ['Actions (only with your confirmation)', [
        'Send an invoice photo: AI recognizes the products and drafts the receiving',
        'Add customers, products and suppliers, change prices, edit customers',
        'Stock out, customer debt payment, supplier payment, cash expense',
        'AI only prepares a card. Nothing changes until you press "Confirm"',
      ]],
    ],
    examplesTitle: 'For example, write',
    examples: [
      'How much did we sell today compared with yesterday?',
      'Which products will run out within a week?',
      'Who are the 5 biggest debtors?',
      'Receive goods from this invoice (with a photo)',
    ],
    rolesTitle: 'Who can use it',
    roles: 'E-code AI is only for the company owner and director. It is not available to staff.',
    trial: (d, n) => `Free trial until ${d}: ${n} questions per day. After that you can enable an E-code AI package in Plans, "AI packages" (from 30 000 sum per month).`,
    pkg: (name, m, d) => `Your package: ${name}.${m ? ` ${m} questions per month.` : ''}${d ? ` ${d} per day.` : ''}`,
    privacy: 'Your question and the data needed for the answer are sent over a secure connection to the Claude (Anthropic) AI service. AI sees only your company data.',
    ok: 'Got it, start',
  },
};

const fmtDate = (iso) => {
  try {
    return new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
};

export default function AiIntroModal({ lang, status, onClose }) {
  const L = T[lang] || T.uz;
  const trial = status?.trial;
  const limitText = trial?.active
    ? L.trial(fmtDate(trial.ends_at), trial.daily_limit)
    : status?.package_name ? L.pkg(status.package_name, status.monthly_limit, status.daily_user_limit) : null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto border border-slate-200" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-white border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-[17px] font-bold text-slate-900">{L.title}</h2>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100" aria-label="close"><X className="w-4 h-4" /></button>
        </div>
        <div className="px-5 py-4 space-y-4 text-[14px] text-slate-700 leading-relaxed">
          <p>{L.lead}</p>
          <div className="grid sm:grid-cols-2 gap-3">
            {L.sections.map(([title, items]) => (
              <div key={title} className="border border-slate-200 rounded-xl p-3.5">
                <div className="font-semibold text-slate-900 mb-1.5">{title}</div>
                <ul className="space-y-1 list-disc pl-4 text-[13px]">
                  {items.map((x) => <li key={x}>{x}</li>)}
                </ul>
              </div>
            ))}
          </div>
          <div>
            <div className="font-semibold text-slate-900 mb-1.5">{L.examplesTitle}</div>
            <div className="flex flex-wrap gap-2">
              {L.examples.map((x) => <span key={x} className="px-2.5 py-1 rounded-lg bg-slate-100 text-[13px] text-slate-700">{x}</span>)}
            </div>
          </div>
          <div>
            <div className="font-semibold text-slate-900 mb-1">{L.rolesTitle}</div>
            <p className="text-[13px]">{L.roles}</p>
          </div>
          {limitText && <div className="rounded-xl bg-blue-50 border border-blue-200 px-3.5 py-2.5 text-[13px] text-blue-900">{limitText}</div>}
          <p className="text-[12px] text-slate-500">{L.privacy}</p>
        </div>
        <div className="px-5 pb-5">
          <button type="button" onClick={onClose} className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700">{L.ok}</button>
        </div>
      </div>
    </div>
  );
}
