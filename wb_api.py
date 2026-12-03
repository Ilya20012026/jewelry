import requests
import os
import time
import hashlib
from datetime import datetime, timedelta, timezone
from supabase import create_client

# ============================================================
# НАСТРОЙКИ
# ============================================================
WB_TOKEN = os.environ.get("WB_TOKEN")
headers = {"Authorization": WB_TOKEN} if WB_TOKEN else {}
SUPABASE_URL = "https://kjiybjmisztrwymkwwsg.supabase.co"
SUPABASE_KEY = "sb_publishable_08SQ7121NYScNVQYffjjyg_mj-VWYv-"
MOSCOW_TZ = timezone(timedelta(hours=3), "MSK")

def now_moscow():
    return datetime.now(MOSCOW_TZ)

def stable_return_id(identity):
    # wb_returns.id имеет тип bigint; стабильный хеш позволяет upsert-ить
    # возврат при повторных выгрузках, не создавая новую строку.
    digest = hashlib.sha256(identity.encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big") & ((1 << 63) - 1)

def wb_get(url, **kwargs):
    kwargs.setdefault("timeout", (10, 90))
    return requests.get(url, headers=headers, **kwargs)

def wb_post(url, **kwargs):
    kwargs.setdefault("timeout", (10, 90))
    return requests.post(url, headers=headers, **kwargs)

def fetch_funnel(nm_ids):
    print("📊 Получение данных воронки...")
    if not nm_ids:
        print("❌ Нет nm_id для запроса воронки")
        return False

    # Семь календарных дней, включая текущий.
    date_end = now_moscow().date()
    date_start = date_end - timedelta(days=6)

    supabase = create_client(SUPABASE_URL, SUPABASE_KEY)

    all_success = True
    id_batches = [nm_ids[index:index + 1000] for index in range(0, len(nm_ids), 1000)]
    current_date = date_start
    while current_date <= date_end:
        day_str = current_date.strftime('%Y-%m-%d')
        print(f"  ⏳ Запрос за {day_str}...")
        for batch_index, batch in enumerate(id_batches):
            url = "https://seller-analytics-api.wildberries.ru/api/analytics/v3/sales-funnel/products"
            payload = {
                "selectedPeriod": {"start": day_str, "end": day_str},
                "nmIds": [int(x) for x in batch],
                "limit": 1000,
                "offset": 0
            }
            success = False
            for attempt in range(3):
                try:
                    response = wb_post(url, json=payload)
                    if response.status_code == 200:
                        products = response.json().get("data", {}).get("products", [])
                        rows = []
                        for item in products:
                            product_info = item.get("product", {})
                            stats = item.get("statistic", {}).get("selected", {})
                            if not product_info or not stats:
                                continue
                            rows.append({
                                "nm_id": str(product_info.get("nmId")),
                                "view_count": stats.get("viewCount", 0),
                                "open_count": stats.get("openCount", 0),
                                "cart_count": stats.get("cartCount", 0),
                                "order_count": stats.get("orderCount", 0),
                                "buyout_count": stats.get("buyoutCount", 0),
                                "order_sum": stats.get("orderSum", 0),
                                "avg_price": stats.get("avgPrice", 0),
                                "cancel_count": stats.get("cancelCount", 0),
                                "cancel_sum": stats.get("cancelSum", 0),
                                "buyout_percent": stats.get("conversions", {}).get("buyoutPercent", 0),
                                "date": day_str
                            })
                        if rows:
                            supabase.table("wb_funnel").upsert(rows, on_conflict="nm_id,date").execute()
                            print(f"    ✅ Сохранено: {len(rows)} записей (пакет {batch_index + 1}/{len(id_batches)})")
                        success = True
                        break
                    if response.status_code == 429:
                        retry_after = response.headers.get('X-Ratelimit-Retry')
                        wait_time = int(retry_after) if retry_after else 20
                        print(f"    ⚠️ 429 (попытка {attempt + 1}). Ждём {wait_time} сек...")
                        time.sleep(wait_time)
                    else:
                        print(f"    ❌ Ошибка API за {day_str}: {response.status_code} - {response.text[:100]}")
                        break
                except Exception as e:
                    print(f"    ❌ Ошибка за {day_str}: {e}")
                    break
            if not success:
                all_success = False
            # Метод допускает 3 запроса в минуту с интервалом 20 секунд.
            if batch_index < len(id_batches) - 1 or current_date < date_end:
                time.sleep(20)

        current_date += timedelta(days=1)

    print("✅ Воронка обработана за все дни." if all_success else "⚠️ Воронка обработана частично; проверьте ошибки выше.")
    return all_success

def get_fbs_stocks(nm_ids):
    print("📦 Запрашиваем FBS...")
    url = "https://seller-analytics-api.wildberries.ru/api/analytics/v1/stocks-report/seller-warehouses"
    try:
        response = wb_post(url, json={})
        if response.status_code == 200:
            data = response.json()
            items = data.get("data", {}).get("items", [])
            result = {str(nm_id): {"qty": 0, "in_way": 0} for nm_id in nm_ids}
            for item in items:
                nm_id = str(item.get('nmId'))
                if nm_id in result:
                    result[nm_id]["qty"] += item.get('quantity', 0)
            return result
        return None
    except Exception as e:
        print(f"❌ Ошибка FBS: {e}")
        return None

def get_fbo_stocks(nm_ids):
    print("📦 Запрашиваем FBO...")
    url = "https://seller-analytics-api.wildberries.ru/api/analytics/v1/stocks-report/wb-warehouses"
    try:
        payload = {"nmIds": [int(x) for x in nm_ids]}
        response = wb_post(url, json=payload)
        if response.status_code == 200:
            data = response.json()
            items = data.get("data", {}).get("items", [])
            result = {str(nm_id): {"qty": 0, "in_way": 0} for nm_id in nm_ids}
            for item in items:
                nm_id = str(item.get('nmId'))
                if nm_id in result:
                    result[nm_id]["qty"] += item.get('quantity', 0)
            return result
        return None
    except Exception as e:
        print(f"❌ Ошибка FBO: {e}")
        return None

def save_to_supabase(nm_ids, fbs_stocks, fbo_stocks, cards_by_nm=None):
    print("\n⏳ Сохраняем остатки в Supabase...")
    if fbs_stocks is None or fbo_stocks is None:
        print("⚠️ Снимок не сохранён: источник остатков недоступен. Старые значения не затронуты.")
        return False
    try:
        supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
        rows = []
        current_date = now_moscow().strftime('%Y-%m-%d')
        cards_by_nm = cards_by_nm or {}
        for nm_id in nm_ids:
            fbs_data = fbs_stocks.get(str(nm_id), {"qty": 0})
            fbo_data = fbo_stocks.get(str(nm_id), {"qty": 0})
            card = cards_by_nm.get(str(nm_id), {})

            rows.append({
                "nm_id": str(nm_id),
                "fbs_quantity": int(fbs_data.get("qty", 0)),
                "fbo_quantity": int(fbo_data.get("qty", 0)),
                "updated_at": now_moscow().isoformat(),
                "date": current_date,
                "article": card.get("vendor_code"),
                "title": card.get("title"),
            })
        if rows:
            supabase.table("wb_stocks").upsert(rows, on_conflict="nm_id,date").execute()
            print(f"✅ Остатки сохранены! Строк: {len(rows)}")
        return True
    except Exception as e:
        print(f"❌ Ошибка Supabase: {e}")
        return False

def fetch_promotions():
    print("🎁 Получение данных о промоакциях...")
    url = "https://dp-calendar-api.wildberries.ru/api/v1/calendar/promotions"
    params = {
        "startDateTime": (now_moscow() - timedelta(days=7)).strftime('%Y-%m-%dT00:00:00+03:00'),
        "endDateTime": (now_moscow() + timedelta(days=30)).strftime('%Y-%m-%dT23:59:59+03:00'),
        "allPromo": True, # Важно: boolean, а не строка!
        "limit": 1000
    }
    try:
        response = wb_get(url, params=params)
        if response.status_code == 200:
            data = response.json()
            promotions = data.get("data", {}).get("promoList", [])
            supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
            rows = []
            for promo in promotions:
                rows.append({
                    "id": promo.get("id"),
                    "name": promo.get("name"),
                    "start_date": promo.get("startDate"),
                    "end_date": promo.get("endDate"),
                    "description": promo.get("description"),
                    "in_action": promo.get("inAction", False)
                })
            if rows:
                supabase.table("wb_promotions").upsert(rows, on_conflict="id").execute()
                print(f"✅ Промоакции сохранены: {len(rows)} записей")
        else:
            print(f"⚠️ Акции: {response.status_code} - {response.text[:500]}")
    except Exception as e:
        print(f"❌ Ошибка промоакций: {e}")

def fetch_prices():
    print("💰 Получение данных о ценах...")
    url = "https://discounts-prices-api.wildberries.ru/api/v2/list/goods/filter"
    params = {"limit": 1000, "offset": 0}
    try:
        response = wb_get(url, params=params)
        if response.status_code == 200:
            data = response.json()
            # ВОТ ЗДЕСЬ ИСПРАВЛЕНИЕ: ищем listGoods, а не goods
            goods = data.get("data", {}).get("listGoods", [])

            if not goods:
                print("ℹ️ В ответе нет данных о ценах (список пуст)")
                return

            supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
            rows = []
            for good in goods:
                # Берем цену из первого размера (sizes)
                size = good.get("sizes", [{}])[0] if good.get("sizes") else {}

                rows.append({
                    "nm_id": str(good.get("nmID")),
                    "price": size.get("price", 0),
                    "discount": good.get("discount", 0),
                    "discounted_price": size.get("discountedPrice", 0),
                    "club_discount": good.get("clubDiscount", 0),
                    "quarantine": False # В этом ответе нет поля quarantine, ставим False
                })

            if rows:
                supabase.table("wb_prices").upsert(rows, on_conflict="nm_id").execute()
                print(f"✅ Цены сохранены: {len(rows)} записей")
        else:
            print(f"⚠️ Цены: {response.status_code} - {response.text[:500]}")
    except Exception as e:
        print(f"❌ Ошибка цен: {e}")

def fetch_penalties():
    print("⚖️ Получение данных о штрафах...")
    print("ℹ️ Штрафы: метод финансовых отчетов требует ID отчета. Пропускаем сбор штрафов, чтобы не ломать синхронизацию.")
    return []

def fetch_returns():
    print("🔄 Получение данных о возвратах...")
    url = "https://seller-analytics-api.wildberries.ru/api/analytics/v1/item-returns"
    base_params = {
        "dateFrom": (now_moscow() - timedelta(days=30)).strftime('%Y-%m-%d'),
        "dateTo": now_moscow().strftime('%Y-%m-%d'),
        "limit": 1000,
        "offset": 0,
    }
    rows = []
    last_request_at = None
    try:
        for status in ("archive", "active"):
            params = {**base_params, "status": status, "offset": 0}
            fetched = 0
            while True:
                # Для этого метода лимит профиля — один запрос в минуту.
                if last_request_at is not None:
                    wait_seconds = max(0, 60 - (time.monotonic() - last_request_at))
                    if wait_seconds:
                        time.sleep(wait_seconds)
                response = wb_get(url, params=params)
                last_request_at = time.monotonic()
                if response.status_code == 204:
                    break
                if response.status_code != 200:
                    print(f"⚠️ Возвраты ({status}): {response.status_code} - {response.text[:200]}")
                    return None
                data = response.json()
                page_rows = data.get("report", [])
                for ret in page_rows:
                    identity = "|".join(str(ret.get(field) or "") for field in ("srid", "shkId", "nmId"))
                    if not identity.strip("|"):
                        continue
                    rows.append({
                        "id": stable_return_id("wb-return:" + identity),
                        "nm_id": ret.get("nmId"),
                        "return_date": (ret.get("completedDt") or ret.get("readyToReturnDt") or ret.get("orderDt") or "")[:10] or None,
                        "quantity": 1,
                        "reason": ret.get("returnType") or ret.get("returnStatus"),
                    })
                fetched += len(page_rows)
                if not page_rows or fetched >= int(data.get("count", fetched) or 0):
                    break
                params["offset"] = fetched

        if rows:
            supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
            supabase.table("wb_returns").upsert(rows, on_conflict="id").execute()
            print(f"✅ Возвраты сохранены: {len(rows)} записей")
        return rows
    except Exception as e:
        print(f"❌ Ошибка возвратов: {e}")
        return None

def fetch_ad_stats():
    print("📊 Получение статистики по рекламе...")
    print("⚠️ Реклама: ваш токен WB не имеет прав на чтение кампаний (403). Сгенерируйте новый токен с категорией 'Продвижение' или пропустите этот блок.")
    return []

def sync_cards(supabase):
    """Выгружает все карточки курсором, а не только первую страницу из 100."""
    print("🔄 Обновление списка карточек с WB...")
    url = "https://content-api.wildberries.ru/content/v2/get/cards/list"
    cursor = {"limit": 100}
    seen_cursors = set()
    total_saved = 0
    while True:
        payload = {
            "settings": {
                "cursor": cursor,
                "filter": {"withPhoto": -1},
                "sort": {"ascending": True},
            }
        }
        try:
            response = wb_post(url, json=payload)
            if response.status_code != 200:
                print(f"⚠️ Ошибка обновления карточек: {response.status_code} - {response.text[:200]}")
                return False
            data = response.json()
            cards = data.get("cards", [])
            rows = [{
                "nm_id": str(card.get("nmID")),
                "vendor_code": card.get("vendorCode"),
                "title": card.get("title"),
                "description": card.get("description"),
                "characteristics": card.get("characteristics", []),
                "subject_name": card.get("subjectName"),
                "photo_count": len(card.get("photos") or []),
                "has_video": bool(card.get("video") or card.get("videoUrl") or card.get("videoURL")),
                "updated_at": now_moscow().isoformat(),
            } for card in cards if card.get("nmID") is not None]
            if rows:
                supabase.table("wb_cards").upsert(rows, on_conflict="nm_id").execute()
                total_saved += len(rows)
            page_cursor = data.get("cursor") or {}
            page_total = int(page_cursor.get("total", len(cards)) or 0)
            if page_total < cursor["limit"] or not cards:
                break
            next_pair = (page_cursor.get("updatedAt"), page_cursor.get("nmID"))
            if not all(next_pair) or next_pair in seen_cursors:
                print("❌ WB вернул повторяющийся или неполный курсор карточек; остановлена пагинация.")
                return False
            seen_cursors.add(next_pair)
            cursor = {"limit": 100, "updatedAt": next_pair[0], "nmID": next_pair[1]}
            time.sleep(0.7)
        except Exception as e:
            print(f"❌ Ошибка карточек: {e}")
            return False
    print(f"✅ Карточки обновлены: {total_saved} записей")
    return True

if __name__ == "__main__":
    print("СТАРТ ПРОГРАММЫ")
    if not WB_TOKEN:
        raise SystemExit("Не задан обязательный секрет WB_TOKEN. Добавьте токен в окружение запуска.")

    supabase = create_client(SUPABASE_URL, SUPABASE_KEY)

    # 1. Сначала загружаем все страницы карточек WB.
    if not sync_cards(supabase):
        raise SystemExit("Синхронизация карточек WB завершилась ошибкой; дальнейшая синхронизация остановлена.")

    # 2. Теперь читаем актуальный список nm_ids из базы
    try:
        res = supabase.table("wb_cards").select("nm_id,vendor_code,title").execute()
        nm_ids = [item["nm_id"] for item in res.data] if res.data else []
        cards_by_nm = {str(item["nm_id"]): item for item in (res.data or [])}
    except Exception as e:
        print(f"❌ Ошибка чтения базы: {e}")
        raise SystemExit("Не удалось прочитать список карточек из Supabase.") from e

    if not nm_ids:
        raise SystemExit("В базе нет карточек WB после синхронизации.")
    else:
        print(f"📋 Найдено в базе товаров: {len(nm_ids)}")

        fetch_funnel(nm_ids)
        fetch_promotions()
        fetch_prices()
        fetch_penalties()
        fetch_returns()
        fetch_ad_stats()

        fbs_stocks = get_fbs_stocks(nm_ids)
        fbo_stocks = get_fbo_stocks(nm_ids)

        save_to_supabase(nm_ids, fbs_stocks, fbo_stocks, cards_by_nm)

    print("✅ Программа завершена")
