import unittest
from unittest.mock import patch

import wb_api


class FakeResponse:
    def __init__(self, payload, status_code=200):
        self.payload = payload
        self.status_code = status_code
        self.text = ""
        self.headers = {}

    def json(self):
        return self.payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


class FakeTable:
    def __init__(self):
        self.rows = []

    def upsert(self, rows, **kwargs):
        self.rows.extend(rows)
        return self

    def execute(self):
        return self


class FakeSupabase:
    def __init__(self):
        self.tables = {}

    def table(self, name):
        return self.tables.setdefault(name, FakeTable())


class WildberriesSyncTests(unittest.TestCase):
    def test_funnel_reads_all_products_in_api_sized_batches(self):
        supabase = FakeSupabase()
        requests = []

        def fake_post(_url, json):
            requests.append(json)
            products = [{
                "product": {"nmId": nm_id},
                "statistic": {"selected": {"orderCount": 1, "orderSum": 100}},
            } for nm_id in json["nmIds"]]
            return FakeResponse({"data": {"products": products}})

        fixed_now = wb_api.datetime(2026, 12, 3, tzinfo=wb_api.MOSCOW_TZ)
        with patch.object(wb_api, "now_moscow", return_value=fixed_now), \
             patch.object(wb_api, "create_client", return_value=supabase), \
             patch.object(wb_api, "wb_post", side_effect=fake_post), \
             patch.object(wb_api.time, "sleep"):
            self.assertTrue(wb_api.fetch_funnel(list(range(1, 1002))))

        self.assertEqual([len(request["nmIds"]) for request in requests], [1000, 1] * 7)
        self.assertTrue(all(request["limit"] == 1000 for request in requests))
        self.assertEqual(len(supabase.tables["wb_funnel"].rows), 1001 * 7)

    def test_inventory_snapshot_is_skipped_when_source_failed(self):
        with patch.object(wb_api, "create_client") as create_client:
            self.assertFalse(wb_api.save_to_supabase([123], None, {"123": {"qty": 4}}))
        create_client.assert_not_called()

    def test_catalog_sync_walks_all_cursor_pages(self):
        supabase = FakeSupabase()
        first = FakeResponse({
            "cards": [{"nmID": 10, "vendorCode": "A", "title": "Кольцо"}],
            "cursor": {"total": 100, "updatedAt": "2026-12-01T10:00:00Z", "nmID": 10},
        })
        second = FakeResponse({
            "cards": [{"nmID": 20, "vendorCode": "B", "title": "Серьги"}],
            "cursor": {"total": 100, "updatedAt": "2026-12-02T10:00:00Z", "nmID": 20},
        })
        final = FakeResponse({"cards": [], "cursor": {"total": 0}})
        with patch.object(wb_api, "wb_post", side_effect=[first, second, final]), patch.object(wb_api.time, "sleep"):
            self.assertTrue(wb_api.sync_cards(supabase))
        self.assertEqual([row["nm_id"] for row in supabase.tables["wb_cards"].rows], ["10", "20"])

    def test_returns_use_the_documented_report_shape_and_stable_ids(self):
        payload = {
            "count": 1,
            "report": [{
                "nmId": 123,
                "orderDt": "2026-11-29",
                "completedDt": "2026-12-01 10:11:12",
                "returnType": "Возврат товара",
                "srid": "srid-1",
                "shkId": 456,
            }],
        }
        supabase = FakeSupabase()
        with patch.object(wb_api, "wb_get", side_effect=[FakeResponse(payload), FakeResponse({}, 204)]) as get, patch.object(wb_api, "create_client", return_value=supabase), patch.object(wb_api.time, "sleep"):
            first = wb_api.fetch_returns()
        with patch.object(wb_api, "wb_get", side_effect=[FakeResponse(payload), FakeResponse({}, 204)]), patch.object(wb_api, "create_client", return_value=supabase), patch.object(wb_api.time, "sleep"):
            second = wb_api.fetch_returns()
        self.assertEqual(first, second)
        self.assertEqual(first[0]["nm_id"], 123)
        self.assertEqual(first[0]["return_date"], "2026-12-01")
        self.assertEqual(first[0]["quantity"], 1)
        self.assertIsInstance(first[0]["id"], int)
        self.assertNotIn("amount", first[0])
        self.assertEqual(len(supabase.tables["wb_returns"].rows), 2)
        self.assertEqual([call.kwargs["params"]["status"] for call in get.call_args_list], ["archive", "active"])

    def test_return_history_paginates_before_advancing_to_next_status(self):
        first_page = [{
            "nmId": index + 1,
            "orderDt": "2026-11-29",
            "completedDt": "2026-12-01 10:11:12",
            "returnType": "Возврат",
            "srid": f"srid-{index}",
            "shkId": index + 1,
        } for index in range(1000)]
        next_page = [{
            "nmId": 1001,
            "orderDt": "2026-11-29",
            "completedDt": "2026-12-01 10:11:12",
            "returnType": "Возврат",
            "srid": "srid-1000",
            "shkId": 1001,
        }]
        supabase = FakeSupabase()
        responses = [
            FakeResponse({"count": 1001, "report": first_page}),
            FakeResponse({"count": 1001, "report": next_page}),
            FakeResponse({}, 204),
        ]
        offsets = []
        def fake_get(_url, params):
            offsets.append(params["offset"])
            return responses.pop(0)
        with patch.object(wb_api, "wb_get", side_effect=fake_get), patch.object(wb_api, "create_client", return_value=supabase), patch.object(wb_api.time, "sleep"):
            rows = wb_api.fetch_returns()

        self.assertEqual(len(rows), 1001)
        self.assertEqual(offsets, [0, 1000, 0])


if __name__ == "__main__":
    unittest.main()
