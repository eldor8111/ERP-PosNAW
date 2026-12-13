// ── Customers Module ───────────────────────────────────────────────────────
const Customers = (() => {
  async function load() {
    const search = document.getElementById('cust-search').value.trim() || null;
    const tbody = document.getElementById('customers-tbody');
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--text2)">Yuklanmoqda...</td></tr>';
    try {
      let data;
      // Avval API dan olamiz
      try {
        data = await API.customers.list({ search });
        if (data && data.items) data = data.items;
        else if (data && data.results) data = data.results;
        else if (data && data.data) data = data.data;
      } catch {
        // API ishlamasa — IndexedDB dan olamiz (offline)
        data = await DB.idbGetAll('customers') || [];
        if (search) {
          const q = search.toLowerCase();
          data = data.filter(c => c.name.toLowerCase().includes(q) || (c.phone||'').includes(q));
        }
      }
      if (!data || !data.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:20px;color:var(--text2)">Mijozlar topilmadi</td></tr>';
        return;
      }
      tbody.innerHTML = data.map((c, i) => `
        <tr>
          <td>${i + 1}</td>
          <td><strong>${esc(c.name)}</strong></td>
          <td class="td-mono">${esc(c.phone || '—')}</td>
          <td style="color:${c.debt_balance > 0 ? 'var(--red)' : 'var(--text2)'};font-weight:${c.debt_balance > 0 ? '700' : '400'}">
            ${c.debt_balance > 0 ? fmtNum(c.debt_balance) + " so'm" : '—'}
          </td>
          <td>${c.loyalty_points || 0} ball</td>
          <td>${tierBadge(c.tier)}</td>
          <td>
            <div style="display:flex;gap:4px">
              <button class="btn btn-ghost btn-sm" onclick="Customers.viewStats(${c.id})" title="Ma'lumot">📊</button>
              ${c.debt_balance > 0 ? `<button class="btn btn-ghost btn-sm" onclick="Customers.payDebt(${c.id},${jsArg(c.name)},${Number(c.debt_balance) || 0})" title="Qarz to'lash" style="color:var(--green)">💰</button>` : ''}
            </div>
          </td>
        </tr>`).join('');
    } catch (e) {
      tbody.innerHTML = `<tr><td colspan="7" style="color:var(--red);padding:16px">${e.message}</td></tr>`;
    }
  }

  function tierBadge(tier) {
    const m = { gold:'<span class="badge badge-yellow">🥇 Gold</span>', silver:'<span class="badge badge-blue">🥈 Silver</span>', bronze:'<span class="badge badge-gray">🥉 Bronze</span>' };
    return m[tier] || `<span class="badge badge-gray">${tier || '—'}</span>`;
  }

  async function viewStats(id) {
    try {
      const [stats, history] = await Promise.all([API.customers.stats(id), API.customers.history(id)]);
      const histHtml = history.slice(0, 5).map(h =>
        `<tr><td>${fmtDateOnly(h.date)}</td><td>${fmtNum(h.amount)} so'm</td><td style="color:${h.debt>0?'var(--red)':'var(--text2)'}">${h.debt>0?fmtNum(h.debt)+' so\'m':'—'}</td></tr>`
      ).join('');
      Modal.show('📊 Mijoz statistikasi', `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px">
          <div class="card"><div class="lbl" style="font-size:11px;color:var(--text2)">Jami xarid</div><div style="font-size:18px;font-weight:800;margin-top:4px">${fmtNum(stats.total_spent)} so'm</div></div>
          <div class="card"><div class="lbl" style="font-size:11px;color:var(--text2)">Sotuvlar soni</div><div style="font-size:18px;font-weight:800;margin-top:4px">${stats.total_sales_count} ta</div></div>
          <div class="card"><div class="lbl" style="font-size:11px;color:var(--text2)">Qarz</div><div style="font-size:18px;font-weight:800;margin-top:4px;color:var(--red)">${fmtNum(stats.debt_balance)} so'm</div></div>
          <div class="card"><div class="lbl" style="font-size:11px;color:var(--text2)">Ballar</div><div style="font-size:18px;font-weight:800;margin-top:4px;color:var(--yellow)">${stats.loyalty_points} ball</div></div>
        </div>
        <div style="font-weight:700;margin-bottom:8px;font-size:12px">So'nggi xaridlar:</div>
        <table><thead><tr><th>Sana</th><th>Summa</th><th>Qarz</th></tr></thead><tbody>${histHtml}</tbody></table>`,
        [{ label: 'Yopish', cls: 'btn-secondary', fn: Modal.close }]
      );
    } catch (e) { Toast.error(e.message); }
  }

  function payDebt(id, name, debt) {
    Modal.show('💰 Qarz to\'lash', `
      <p style="margin-bottom:12px"><strong>${esc(name)}</strong> — qarz: <strong style="color:var(--red)">${fmtNum(debt)} so'm</strong></p>
      <div class="form-row"><label>To'lanayotgan summa (so'm)</label><input id="debt-pay-amount" type="number" min="1" max="${debt}" value="${debt}" style="width:100%"/></div>
      <div class="form-row"><label>Sabab</label><input id="debt-pay-reason" type="text" placeholder="Naqd to'lov" style="width:100%"/></div>`,
      [{ label: '💰 To\'lash', cls: 'btn-success', fn: async () => {
        const amount = parseFloat(document.getElementById('debt-pay-amount').value);
        const reason = document.getElementById('debt-pay-reason').value || 'Naqd to\'lov';
        if (!amount || amount <= 0) { Toast.error('Summa kiriting'); return; }
        if (amount > debt) { Toast.error('Summa qarzdan oshmasligi kerak'); return; }
        try { await API.customers.payDebt(id, { amount, reason }); Toast.success('Qarz to\'landi'); Modal.close(); load(); } catch (e) { Toast.error(e.message); }
      }},
      { label: 'Bekor', cls: 'btn-secondary', fn: Modal.close }]
    );
  }

  function showAdd() {
    Modal.show('👤 Yangi mijoz', `
      <div class="form-row"><label>Ismi *</label><input id="new-cust-name" type="text" placeholder="F.I.Sh." style="width:100%"/></div>
      <div class="form-row"><label>Telefon</label><input id="new-cust-phone" type="text" placeholder="+998901234567" style="width:100%"/></div>
      <div class="form-row"><label>${_t('cust_add.address_lbl', 'Manzil')}</label><input id="new-cust-address" type="text" maxlength="500" placeholder="${esc(_t('cust_add.address_ph', "Shahar, ko'cha, uy"))}" style="width:100%"/></div>`,
      [{ label: 'Saqlash', cls: 'btn-primary', fn: async () => {
        const name = document.getElementById('new-cust-name').value.trim();
        const phone = document.getElementById('new-cust-phone').value.trim();
        const address = document.getElementById('new-cust-address').value.trim();
        if (!name) { Toast.error('Ismi kiriting'); return; }
        try { await API.customers.create({ name, phone, address: address || undefined }); Toast.success('Mijoz qo\'shildi'); Modal.close(); load(); } catch (e) { Toast.error(e.message); }
      }},
      { label: 'Bekor', cls: 'btn-secondary', fn: Modal.close }]
    );
  }

  return { load, viewStats, payDebt, showAdd };
})();
