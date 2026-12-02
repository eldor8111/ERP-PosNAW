// Smena ochilganda server qaysi kassani ochganini qaytaradi (`kassa`): xodimga biriktirilgan yoki asosiy kassa.
const T = {
  uz: {
    assigned: 'Sizga biriktirilgan kassa', main: 'Asosiy kassa', kassa: 'Kassa',
    opened: (k, n) => `Smena ochildi. ${k} "${n}" ham ochildi.`,
    already: (k, n) => `Smena ochildi. ${k} "${n}" allaqachon ochiq.`,
  },
  ru: {
    assigned: 'Закреплённая за вами касса', main: 'Основная касса', kassa: 'Касса',
    opened: (k, n) => `Смена открыта. ${k} «${n}» тоже открыта.`,
    already: (k, n) => `Смена открыта. ${k} «${n}» уже открыта.`,
  },
  en: {
    assigned: 'Your assigned cash desk', main: 'Main cash desk', kassa: 'Cash desk',
    opened: (k, n) => `Shift opened. ${k} "${n}" was opened too.`,
    already: (k, n) => `Shift opened. ${k} "${n}" is already open.`,
  },
};

/** Smena ochilgandagi xabar (kassa ochilmagan bo'lsa null). */
export function shiftKassaMessage(res, lang = 'uz') {
  const k = res?.kassa;
  if (!k) return null;
  const L = T[lang] || T.uz;
  const who = k.reason === 'assigned' ? L.assigned : k.reason === 'main' ? L.main : L.kassa;
  return k.opened_now ? L.opened(who, k.name) : L.already(who, k.name);
}
