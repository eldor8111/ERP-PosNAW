// ── Products Module ────────────────────────────────────────────────────────
const Products = (() => {
  let currentPage = 1;
  let perPage     = 50;
  let totalCount  = 0;
  let lastSearch  = null;

  async function load() {
    const search = document.getElementById('prod-search').value.trim() || null;
    if (search !== lastSearch) { currentPage = 1; lastSearch = search; }

    const tbody = document.getElementById('products-tbody');
    tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:20px;color:var(--text2)">${_t('common.loading_plain', 'Yuklanmoqda...')}</td></tr>`;

    let data = [];
    try {
      const resp = await API.products.list({ search, page: currentPage, limit: perPage });
      totalCount = resp.total ?? resp.count ?? 0;
      if (resp && resp.items)        data = resp.items;
      else if (resp && resp.results) data = resp.results;
      else if (resp && resp.data)    data = resp.data;
      else if (Array.isArray(resp))  { data = resp; if (!totalCount) totalCount = data.length; }
      data.forEach(p => {
        if (p.stock == null)         p.stock         = p.stock_quantity ?? p.remaining_quantity ?? 0;
        if (p.sale_price == null)    p.sale_price    = p.retail_price ?? p.price ?? 0;
        if (p.wholesale_price == null) p.wholesale_price = p.opt_price ?? 0;
      });
    } catch {
      // Offline fallback — IndexedDB
      let all = await DB.idbGetAll('products') || [];
      if (search) {
        const q = search.toLowerCase();
        all = all.filter(p =>
          (p.name||'').toLowerCase().includes(q) ||
          (p.barcode||'').includes(q) ||
          (p.sku||'').toLowerCase().includes(q)
        );
      }
      totalCount = all.length;
      data = all.slice((currentPage - 1) * perPage, currentPage * perPage);
    }

    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:20px;color:var(--text2)">${_t('prod.empty', 'Tovarlar topilmadi')}</td></tr>`;
      renderPagination();
      return;
    }

    const cur = _cur();
    const offset = (currentPage - 1) * perPage;
    tbody.innerHTML = data.map((p, i) => {
      const isTarkibiy = p.product_type === 'sell';
      const stockColor = isTarkibiy ? 'var(--accent)' : p.stock <= 0 ? 'var(--red)' : p.stock <= 10 ? 'var(--orange)' : 'var(--green)';
      const stockText = isTarkibiy ? _t('prod.tarkibiy', '⭐ Tarkibiy') : `${fmtNum(p.stock)} ${p.unit || ''}`;
      return `<tr>
        <td style="padding:10px 8px">${offset + i + 1}</td>
        <td style="padding:10px 8px"><strong>${esc(p.name)}</strong></td>
        <td class="td-mono" style="padding:10px 8px">${esc(p.barcode || '—')}</td>
        <td style="padding:10px 8px">${esc(p.category_name || '—')}</td>
        <td style="padding:10px 8px"><strong style="color:var(--accent2)">${fmtNum(p.sale_price)} ${cur}</strong></td>
        <td style="padding:10px 8px;color:var(--text2)">${fmtNum(p.wholesale_price || 0)} ${cur}</td>
        <td style="padding:10px 8px;color:${stockColor};font-weight:700">${stockText}</td>
        <td style="padding:10px 8px">${p.unit || '—'}</td>
      </tr>`;
    }).join('');

    renderPagination();
  }

  function renderPagination() {
    let el = document.getElementById('products-pagination');
    if (!el) {
      el = document.createElement('div');
      el.id = 'products-pagination';
      document.getElementById('products-tbody')?.closest('table')?.insertAdjacentElement('afterend', el);
    }
    if (!totalCount || totalCount <= perPage) { el.innerHTML = ''; return; }
    const totalPages = Math.ceil(totalCount / perPage);
    el.style.cssText = 'display:flex;gap:8px;align-items:center;padding:12px 16px;justify-content:center;flex-wrap:wrap';
    el.innerHTML = `
      <button onclick="Products.goPage(${currentPage-1})" ${currentPage<=1?'disabled':''} class="btn btn-sm btn-secondary">${_t('prod.prev', '← Oldingi')}</button>
      <span style="font-size:13px;color:var(--text2)">${_t('prod.page_info', '{cur} / {total} sahifa &nbsp;|&nbsp; Jami: {count} ta', { cur: currentPage, total: totalPages, count: totalCount })}</span>
      <button onclick="Products.goPage(${currentPage+1})" ${currentPage>=totalPages?'disabled':''} class="btn btn-sm btn-secondary">${_t('prod.next', 'Keyingi →')}</button>
      <select onchange="Products.setPerPage(+this.value)" style="padding:6px 10px;border-radius:6px;border:1px solid var(--border);font-size:13px">
        ${[20,50,100,200].map(n=>`<option value="${n}"${perPage===n?' selected':''}>${_t('prod.per_page_unit', '{n} ta', { n })}</option>`).join('')}
      </select>`;
  }

  function goPage(p) {
    const totalPages = Math.ceil(totalCount / perPage);
    if (p < 1 || p > totalPages) return;
    currentPage = p;
    load();
  }

  function setPerPage(n) { perPage = n; currentPage = 1; load(); }

  return { load, goPage, setPerPage };
})();
