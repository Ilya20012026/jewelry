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
        characteristicsHtml = `
          <div style="margin-top:12px;">
            <strong>Характеристики:</strong>
            <pre style="background:rgba(255,255,255,0.05); padding:12px; border-radius:4px; overflow-x:auto; font-size:12px; margin-top:4px;">
              ${escapeHtml(JSON.stringify(parsed, null, 2))}
            </pre>
          </div>
        `;
      } catch(e) {}
    }

    content.innerHTML = `
      <div style="line-height:1.6;">
        <div><strong>Артикул продавца:</strong> ${escapeHtml(card.vendor_code || '—')}</div>
        <div><strong>Название:</strong> ${escapeHtml(card.title || '—')}</div>
        <div><strong>Описание:</strong> ${escapeHtml(card.description || '—')}</div>
        <div><strong>Категория:</strong> ${escapeHtml(card.subject_name || '—')}</div>
        <div><strong>Количество фото:</strong> ${Number(card.photo_count) || 0}</div>
        <div><strong>Видео:</strong> ${card.has_video ? 'Есть' : 'Нет'}</div>
        ${characteristicsHtml}
      </div>
    `;

    // Показываем модальное окно
    document.getElementById('seo_card_modal').style.display = 'flex';

  } catch (error) {
    console.error('Ошибка загрузки деталей карточки:', error);
    alert('Ошибка загрузки деталей: ' + error.message);
  }
}


// Функция для закрытия модального окна
function closeSeoCardModal() {
  document.getElementById('seo_card_modal').style.display = 'none';
}

// Функция для запроса к Энигме (заглушка)
function askEnigma() {
  alert('Отправка в Энигму... Эта функция будет реализована в ближайшем обновлении');
  // В будущем здесь будет интеграция с DeepSeek API
}

/* ============================================================
   СИСТЕМА ПОСТАВОК
   ============================================================ */
