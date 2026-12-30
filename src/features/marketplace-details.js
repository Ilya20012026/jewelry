async function openSeoCardDetails(nmId, title) {
  try {
    const sb = await initCloud();
    if (!sb) {
      alert('Ошибка подключения к Supabase');
      return;
    }

    const { data: card, error } = await sb
      .from('wb_cards')
      .select('*')
      .eq('nm_id', nmId)
      .single();

    if (error) throw error;

    // Заполняем модальное окно
    document.getElementById('seo_card_title').textContent = card.title || title || 'Детали карточки';

    const content = document.getElementById('seo_card_content');

    let characteristicsHtml = '';
    if (card.characteristics) {
      try {
        const parsed = typeof card.characteristics === 'string' ? JSON.parse(card.characteristics) : card.characteristics;
        const entries = Array.isArray(parsed) ? parsed.map(item => {
          if (item && typeof item === 'object') return [item.name || item.characteristicName || item.id || 'Характеристика', item.value ?? item.characteristicValue ?? '—'];
          return ['Характеристика', item];
        }) : Object.entries(parsed || {});
        characteristicsHtml = `
          <details style="margin-top:12px;"><summary style="cursor:pointer;">Характеристики (${entries.length})</summary>
            <dl style="display:grid;grid-template-columns:minmax(120px,0.8fr) minmax(0,1.2fr);gap:8px 14px;margin:12px 0;">
              ${entries.map(([key, value]) => `<dt style="color:rgba(255,255,255,.62)">${escapeHtml(String(key))}</dt><dd style="margin:0;overflow-wrap:anywhere">${escapeHtml(Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value ?? '—'))}</dd>`).join('')}
            </dl>
          </details>
        `;
      } catch(e) {}
    }

    const description = String(card.description || '');
    const article = internalMarketplaceArticle(card.vendor_code, nmId);
    const shortDescription = description.length > 360 ? `${description.slice(0, 360)}…` : description;

    content.innerHTML = `
      <div style="line-height:1.6;">
        <div><strong>Артикул РУСИЧЪ:</strong> ${escapeHtml(article)}</div>
        <div><strong>Название:</strong> ${escapeHtml(card.title || '—')}</div>
        ${description ? `<details><summary style="cursor:pointer;"><strong>Описание карточки</strong></summary><p style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;">${escapeHtml(shortDescription)}</p></details>` : ''}
        <div><strong>Категория:</strong> ${escapeHtml(card.subject_name || '—')}</div>
        <div><strong>Количество фото:</strong> ${Number(card.photo_count) || 0}</div>
        <div><strong>Видео:</strong> ${card.has_video ? 'Есть' : 'Нет'}</div>
        ${characteristicsHtml}
      </div>
    `;

    // Показываем модальное окно
    const modal = document.getElementById('seo_card_modal');
    const ask = document.getElementById('seo_ask');
    if (ask) {
      ask.hidden = getCurrentUser()?.role !== 'admin';
      ask.dataset.article = article === 'Не привязан' ? '' : article;
      ask.dataset.nm = String(nmId);
    }
    modal.style.display = 'flex';
    modal.onclick = event => { if (event.target === modal) closeSeoCardModal(); };
    if (!window._seoModalEscapeBound) {
      document.addEventListener('keydown', event => { if (event.key === 'Escape') closeSeoCardModal(); });
      window._seoModalEscapeBound = true;
    }

  } catch (error) {
    console.error('Ошибка загрузки деталей карточки:', error);
    alert('Ошибка загрузки деталей: ' + error.message);
  }
}


// Функция для закрытия модального окна
function closeSeoCardModal() {
  const modal = document.getElementById('seo_card_modal');
  if (modal) modal.style.display = 'none';
}

function askAboutWbCard() {
  const ask = document.getElementById('seo_ask');
  if (!ask?.dataset.nm || getCurrentUser()?.role !== 'admin') return;
  if (typeof window.prepareAssistantQuestion !== 'function')
    return showToast('Помощник ещё загружается. Попробуйте снова.', 'warn');
  const code = ask.dataset.article || 'номером WB ' + ask.dataset.nm;
  closeSeoCardModal();
  return window.prepareAssistantQuestion('Какие заказы, выкупы и остатки на WB у товара ' + code + ' за последние 7 дней? Укажи период и источник.');
}
