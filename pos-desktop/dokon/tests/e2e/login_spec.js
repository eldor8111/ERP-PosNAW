// Kirish: rahbar bir marta kirgach xodimlar ro'yxati saqlanadi, keyin xodim tanlanib faqat paroli teriladi
(async () => {
  let pass = 0, fail = 0;
  const ok = (c, m) => { if (c) { pass++; console.log('  ok   ' + m); } else { fail++; console.log('  XATO ' + m); } };
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const byId = (id) => document.getElementById(id);
  const shown = (id) => byId(id) && byId(id).style.display !== 'none';
  try {
    await sleep(350);   // App.boot (DOMContentLoaded)
    console.log("30) Kirish: xodimlar ro'yxati");
    ok(shown('login-screen') && !shown('login-staff') && shown('login-phone-group') && !shown('login-staff-back'),
      "birinchi kirish: ro'yxat yo'q, telefon maydoni ochiq");

    Login.users = [
      { id: 1, name: 'Eldor Rahbar', phone: '+998901112233', role: 'director', status: 'active' },
      { id: 2, name: 'Aziza Kassir', phone: '+998935554433', role: 'cashier', status: 'active' },
      { id: 3, name: 'Bobur Agent', phone: '+998977778899', role: 'agent', status: 'active' },
      { id: 4, name: 'Bloklangan', phone: '+998990000000', role: 'cashier', status: 'blocked' },
      { id: 5, name: 'Omonov Ombor', phone: '+998946667788', role: 'warehouse', status: 'active' },
    ];
    Login.loginImpl = (phone) => ({ access_token: 't', refresh_token: 'r', user: { id: 1, name: 'Eldor Rahbar', role: phone === '+998901112233' ? 'director' : 'cashier', company_id: 45 } });
    byId('l-phone').value = '90 111 22 33'; byId('l-pass').value = 'pw';
    await App.login(); await sleep(50);
    const saved = JSON.parse(localStorage.getItem('ecode_login_staff') || 'null');
    ok(Login.calls.users === 1 && saved && saved.users.length === 3 && saved.users[0].name === 'Eldor Rahbar'
       && !saved.users.some(u => u.role === 'agent' || u.name === 'Bloklangan'),
      "rahbar kirgach faol xodimlar saqlandi (agent va bloklangan yo'q), rahbar birinchi");

    App.logout(); await sleep(20);
    byId('modal-actions').querySelector('button').click(); await sleep(250);
    const cards = [...document.querySelectorAll('#login-staff-list .lc-staff')];
    ok(shown('login-screen') && shown('login-staff') && !shown('login-phone-group') && cards.length === 3,
      "chiqqandan keyin: 3 ta xodim kartochkasi, telefon maydoni yashirin");
    ok(cards[1].textContent.includes('Aziza Kassir') && cards[1].textContent.includes('Kassir') && !cards[1].textContent.includes('5554433'),
      "kartochkada ism, rol va yashirilgan raqam");

    byId('l-pass').value = 'x'; await App.login();
    ok(byId('login-error').textContent === 'Xodimni tanlang' && Login.calls.login.length === 1, "xodim tanlanmasa: 'Xodimni tanlang'");

    cards[1].click(); await sleep(60);
    ok(byId('l-phone').value === '935554433' && document.activeElement === byId('l-pass')
       && byId('login-staff-list').querySelector('.lc-staff.active')?.textContent.includes('Aziza'),
      "xodim tanlanganda raqam qo'yildi, parolga fokus, kartochka belgilandi");
    byId('l-pass').value = 'kassir1'; Login.users = [];
    await App.login(); await sleep(50);
    ok(Login.calls.login[1].phone === '+998935554433' && Login.calls.login[1].password === 'kassir1' && Login.calls.users === 1,
      "faqat parol terib kirildi; kassir kirganda ro'yxat so'ralmaydi");

    App.logout(); await sleep(20); byId('modal-actions').querySelector('button').click(); await sleep(250);
    byId('staff-other').click(); await sleep(40);
    ok(!shown('login-staff') && shown('login-phone-group') && shown('login-staff-back') && byId('l-phone').value === '',
      "'Boshqa raqam bilan kirish': telefon maydoni ochildi");
    byId('login-staff-back').click(); await sleep(40);
    ok(shown('login-staff') && !shown('login-phone-group'), "ro'yxatga qaytish ishlaydi");

    // Smena yopilgach: tasdiq oynasisiz darhol kirish sahifasi
    byId('l-pass').value = 'pw'; byId('login-staff-list').querySelector('.lc-staff').click(); await sleep(30);
    Login.loginImpl = () => ({ access_token: 't', user: { id: 1, name: 'Eldor Rahbar', role: 'director', company_id: 45 } });
    byId('l-pass').value = 'pw'; await App.login(); await sleep(50);
    ok(!shown('login-screen') && shown('app'), 'kirildi');
    App.logoutNow(); await sleep(250);
    ok(shown('login-screen') && !shown('app') && byId('modal-overlay').classList.contains('hidden') && !Login.store.accessToken,
      "logoutNow: oynasiz kirish sahifasi, sessiya tozalandi");
  } catch (e) { fail++; console.log('  XATO istisno: ' + (e && e.stack || e)); }
  console.log(`\n${pass} ta o'tdi, ${fail} ta xato`);
  console.log(`__DONE__ ${pass} ${fail}`);
})();
