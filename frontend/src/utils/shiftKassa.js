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

const C = {
  uz: {
    label: 'Smena bilan birga kassani ham yopish',
    closed: (n) => `Smena yopildi. Kassa "${n}" ham yopildi.`,
    other: (n) => `Smena yopildi. Kassa "${n}" ochiq qoldi: unda boshqa xodimning smenasi ochiq.`,
    already: (n) => `Smena yopildi. Kassa "${n}" allaqachon yopiq.`,
  },
  ru: {
    label: 'Закрыть кассу вместе со сменой',
    closed: (n) => `Смена закрыта. Касса «${n}» тоже закрыта.`,
    other: (n) => `Смена закрыта. Касса «${n}» осталась открытой: в ней открыта смена другого сотрудника.`,
    already: (n) => `Смена закрыта. Касса «${n}» уже закрыта.`,
  },
  en: {
    label: 'Close the cash desk together with the shift',
    closed: (n) => `Shift closed. Cash desk "${n}" was closed too.`,
    other: (n) => `Shift closed. Cash desk "${n}" stays open: another employee's shift is open on it.`,
    already: (n) => `Shift closed. Cash desk "${n}" is already closed.`,
  },
};

/** Smena yopish oynasidagi "kassani ham yopish" belgisi matni. */
export const closeKassaLabel = (lang = 'uz') => (C[lang] || C.uz).label;

/** Smena yopilgandagi kassa xabari (kassa so'ralmagan yoki topilmagan bo'lsa null). */
export function shiftKassaCloseMessage(res, lang = 'uz') {
  const k = res?.kassa;
  if (!k) return null;
  const L = C[lang] || C.uz;
  if (k.closed_now) return L.closed(k.name);
  return k.reason === 'other_shifts' ? L.other(k.name) : L.already(k.name);
}

/** Smena ochilgandagi xabar (kassa ochilmagan bo'lsa null). */
export function shiftKassaMessage(res, lang = 'uz') {
  const k = res?.kassa;
  if (!k) return null;
  const L = T[lang] || T.uz;
  const who = k.reason === 'assigned' ? L.assigned : k.reason === 'main' ? L.main : L.kassa;
  return k.opened_now ? L.opened(who, k.name) : L.already(who, k.name);
}
