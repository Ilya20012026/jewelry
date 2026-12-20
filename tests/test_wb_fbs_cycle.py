import unittest
from unittest.mock import patch, MagicMock
import wb_api


class TestFbs(unittest.TestCase):
    def test_phases(self):
        for seller, wb, result in [
            ('new','waiting','active'), ('confirm','waiting','active'),
            ('new','declined_by_client','cancelled'), ('cancel','canceled','cancelled'),
            ('complete','canceled_by_client','return_check'), ('complete','defect','return_check'),
            ('complete','sold','transit'), ('complete','canceled','return_check'),
            ('something','other','review')
        ]:
            self.assertEqual(wb_api.fbs_phase(seller, wb), result)

    @patch.object(wb_api.time, 'sleep')
    @patch.object(wb_api, 'WB_TOKEN', 'fixture')
    @patch.object(wb_api, '_rows_in_pages', return_value=[{'id': 42}])
    @patch.object(wb_api, 'wb_post')
    @patch.object(wb_api, 'wb_get')
    def test_history_and_pending(self, get, post, pages, sleep):
        client = MagicMock()
        get.return_value.status_code = 200
        get.return_value.json.side_effect = [
            {'orders':[{'id':1,'address':'ignored'}]},
            {'orders':[{'id':1},{'id':2,'article':'K-001'}],'next':22},
            {'orders':[]}
        ]
        post.return_value.json.return_value = {'orders':[
            {'id':1,'supplierStatus':'new','wbStatus':'waiting'},
            {'id':2,'supplierStatus':'confirm','wbStatus':'waiting'},
            {'id':42,'supplierStatus':'cancel','wbStatus':'canceled'}
        ]}
        self.assertTrue(wb_api.sync_fbs_new_orders(client))
        rows = client.table.return_value.upsert.call_args.args[0]
        self.assertEqual([r['id'] for r in rows],[1,2])
        self.assertNotIn('address',rows[0])
        self.assertEqual(client.table.return_value.update.call_args.args[0]['phase'],'cancelled')
        self.assertTrue(post.call_args.args[0].endswith('/orders/status'))

    @patch.object(wb_api.time, 'sleep')
    @patch.object(wb_api, 'wb_post')
    def test_missing_status_is_not_cancel(self, post, sleep):
        post.return_value.json.return_value = {'orders':[]}
        with self.assertRaises(ValueError):
            list(wb_api.fbs_statuses([1]))
