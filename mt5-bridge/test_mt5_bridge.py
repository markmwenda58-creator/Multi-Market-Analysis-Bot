import importlib
import os
import pathlib
import sys
import types
import unittest
from types import SimpleNamespace


mt5 = types.ModuleType("MetaTrader5")
for name, value in {
    "TIMEFRAME_M1": 1,
    "TIMEFRAME_M5": 5,
    "TIMEFRAME_M15": 15,
    "TIMEFRAME_H1": 60,
    "TIMEFRAME_H4": 240,
    "TIMEFRAME_D1": 1440,
    "POSITION_TYPE_BUY": 0,
    "POSITION_TYPE_SELL": 1,
    "ACCOUNT_TRADE_MODE_DEMO": 0,
    "ORDER_TYPE_BUY": 0,
    "ORDER_TYPE_SELL": 1,
    "DEAL_TYPE_BUY": 0,
    "DEAL_TYPE_SELL": 1,
    "DEAL_ENTRY_IN": 0,
    "DEAL_ENTRY_OUT": 1,
    "DEAL_ENTRY_INOUT": 2,
    "DEAL_ENTRY_OUT_BY": 3,
    "DEAL_REASON_SL": 4,
    "DEAL_REASON_TP": 5,
}.items():
    setattr(mt5, name, value)
sys.modules["MetaTrader5"] = mt5
sys.path.insert(0, str(pathlib.Path(__file__).parent))
saved_token = os.environ.get("MT5_BRIDGE_TOKEN")
os.environ["MT5_BRIDGE_TOKEN"] = "unit-test-bridge-token-that-is-long-enough"
bridge = importlib.import_module("mt5_bridge")
if saved_token is None:
    os.environ.pop("MT5_BRIDGE_TOKEN")
else:
    os.environ["MT5_BRIDGE_TOKEN"] = saved_token


class BridgeSafetyTests(unittest.TestCase):
    def setUp(self):
        self.original = {
            name: getattr(mt5, name, None)
            for name in (
                "account_info", "terminal_info", "history_deals_get", "history_orders_get",
                "symbol_info", "order_calc_profit",
            )
        }

    def tearDown(self):
        for name, value in self.original.items():
            if value is None:
                if hasattr(mt5, name):
                    delattr(mt5, name)
            else:
                setattr(mt5, name, value)

    def test_requires_demo_account_and_enabled_terminal_trading(self):
        demo = SimpleNamespace(
            trade_mode=mt5.ACCOUNT_TRADE_MODE_DEMO,
            trade_allowed=True,
            trade_expert=True,
        )
        mt5.account_info = lambda: demo
        mt5.terminal_info = lambda: SimpleNamespace(trade_allowed=True)
        self.assertIs(bridge.require_demo_account(), demo)

        demo.trade_mode = 2
        with self.assertRaises(PermissionError):
            bridge.require_demo_account()

    def test_sizes_down_to_volume_step(self):
        self.assertEqual(bridge.floor_volume(0.129, 0.01), 0.12)
        self.assertEqual(bridge.floor_volume(0.059, 0.001), 0.059)

    def test_requires_shared_token_for_order_routes(self):
        self.assertTrue(bridge.has_bridge_auth("unit-test-bridge-token-that-is-long-enough"))
        self.assertFalse(bridge.has_bridge_auth(""))
        self.assertFalse(bridge.has_bridge_auth("wrong-token"))

    def test_daily_worst_case_counts_bot_deals_and_open_stop_risk(self):
        mt5.history_deals_get = lambda *_: (
            SimpleNamespace(type=mt5.DEAL_TYPE_BUY, profit=-10, commission=-1, swap=0, fee=0),
            SimpleNamespace(type=2, profit=-100, commission=0, swap=0, fee=0),
        )
        mt5.order_calc_profit = lambda *_: -25
        position = SimpleNamespace(
            sl=4200,
            type=mt5.POSITION_TYPE_BUY,
            symbol="XAUUSD",
            volume=0.1,
            price_open=4210,
            swap=-1,
        )
        self.assertEqual(bridge.daily_worst_case_pnl([position]), -37)

    def test_history_failure_fails_closed(self):
        mt5.history_deals_get = lambda *_: None
        mt5.last_error = lambda: "history unavailable"
        with self.assertRaisesRegex(RuntimeError, "history unavailable"):
            bridge.daily_worst_case_pnl([])

    def test_position_summary_uses_net_fees_and_stop_risk_for_profit_lock(self):
        deal = SimpleNamespace(entry=mt5.DEAL_ENTRY_IN, commission=-1.5, fee=-0.1, volume=0.1)
        mt5.history_deals_get = lambda *args, **kwargs: (deal,)
        mt5.order_calc_profit = lambda *_: -20
        position = SimpleNamespace(
            ticket=123,
            identifier=456,
            symbol="XAUUSD",
            type=mt5.POSITION_TYPE_BUY,
            volume=0.1,
            price_open=4210,
            sl=4200,
            tp=4250,
            profit=25,
            swap=-0.5,
            time=100,
            comment="bot-m1-sniper",
            magic=bridge.MAGIC,
        )

        result = bridge.position_dict(position)
        self.assertAlmostEqual(result["netProfit"], 21.3)
        self.assertAlmostEqual(result["initialRisk"], 23.2)
        self.assertAlmostEqual(result["profitR"], 21.3 / 23.2)
        self.assertAlmostEqual(result["estimatedExitCommission"], -1.6)

    def test_position_listing_filters_to_bot_magic(self):
        bot_position = SimpleNamespace(magic=bridge.MAGIC)
        manual_position = SimpleNamespace(magic=7)
        self.assertEqual(bridge.bot_owned_positions([bot_position, manual_position]), [bot_position])

    def test_closed_history_aggregates_bot_deals_and_classifies_tp_sl(self):
        mt5.symbol_info = lambda symbol: SimpleNamespace(visible=True)
        mt5.history_orders_get = lambda *_: (
            SimpleNamespace(ticket=9001, comment="bot-scalp-12345", sl=4200, tp=4250),
            SimpleNamespace(ticket=9002, comment="bot-m1-sniper-67890", sl=4300, tp=4200),
        )
        mt5.history_deals_get = lambda *_: (
            SimpleNamespace(
                position_id=101, symbol="XAUUSD", entry=mt5.DEAL_ENTRY_IN,
                magic=bridge.MAGIC, type=mt5.DEAL_TYPE_BUY, volume=0.1, price=4210,
                time=100, time_msc=100000, order=9001, comment="bot-scalp-12345",
                profit=0, commission=-0.5, swap=0, fee=0,
            ),
            SimpleNamespace(
                position_id=101, symbol="XAUUSD", entry=mt5.DEAL_ENTRY_OUT,
                magic=bridge.MAGIC, type=mt5.DEAL_TYPE_SELL, volume=0.1, price=4250,
                time=110, time_msc=110000, order=9003, comment="",
                profit=20, commission=-0.5, swap=0, fee=0, reason=mt5.DEAL_REASON_TP,
            ),
            SimpleNamespace(
                position_id=102, symbol="XAUUSD", entry=mt5.DEAL_ENTRY_IN,
                magic=bridge.MAGIC, type=mt5.DEAL_TYPE_SELL, volume=0.2, price=4250,
                time=200, time_msc=200000, order=9002, comment="bot-m1-sniper-67890",
                profit=0, commission=-0.5, swap=0, fee=0,
            ),
            SimpleNamespace(
                position_id=102, symbol="XAUUSD", entry=mt5.DEAL_ENTRY_OUT,
                magic=bridge.MAGIC, type=mt5.DEAL_TYPE_BUY, volume=0.2, price=4300,
                time=210, time_msc=210000, order=9004, comment="",
                profit=-10, commission=-0.5, swap=0, fee=0, reason=mt5.DEAL_REASON_SL,
            ),
            SimpleNamespace(
                position_id=103, symbol="XAUUSD", entry=mt5.DEAL_ENTRY_IN,
                magic=7, type=mt5.DEAL_TYPE_BUY, volume=0.1, price=4210,
                time=300, time_msc=300000, order=9005, comment="bot-scalp-11111",
                profit=0, commission=0, swap=0, fee=0,
            ),
            SimpleNamespace(
                position_id=103, symbol="XAUUSD", entry=mt5.DEAL_ENTRY_OUT,
                magic=7, type=mt5.DEAL_TYPE_SELL, volume=0.1, price=4250,
                time=310, time_msc=310000, order=9006, comment="",
                profit=20, commission=0, swap=0, fee=0, reason=mt5.DEAL_REASON_TP,
            ),
        )

        trades = bridge.closed_bot_trade_history("XAUUSD", days=90, limit=10)

        self.assertEqual(len(trades), 2)
        self.assertEqual(trades[0]["ticket"], 102)
        self.assertEqual(trades[0]["outcome"], "stop-loss")
        self.assertEqual(trades[0]["comment"], "bot-m1-sniper-67890")
        self.assertEqual(trades[0]["netProfit"], -11)
        self.assertEqual(trades[1]["ticket"], 101)
        self.assertEqual(trades[1]["outcome"], "take-profit")
        self.assertEqual(trades[1]["netProfit"], 19)
        self.assertEqual(trades[1]["stopLoss"], 4200)
        self.assertEqual(trades[1]["takeProfit"], 4250)

    def test_prior_order_history_blocks_duplicate_bot_signal_only(self):
        matching = SimpleNamespace(magic=bridge.MAGIC, comment="bot-m1-sniper-123")
        manual = SimpleNamespace(magic=7, comment="bot-m1-sniper-123")
        different = SimpleNamespace(magic=bridge.MAGIC, comment="bot-m1-sniper-456")
        self.assertTrue(bridge.has_prior_bot_signal([matching], "bot-m1-sniper-123"))
        self.assertFalse(bridge.has_prior_bot_signal([manual, different], "bot-m1-sniper-123"))


if __name__ == "__main__":
    unittest.main()
