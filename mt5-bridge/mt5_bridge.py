"""MT5 market-data bridge used for XAUUSD analysis.

Run on the SAME PC as your MT5 terminal:

    pip install MetaTrader5
    python mt5_bridge.py            # default http://127.0.0.1:8080

Requirements:
 - MT5 terminal is installed and logged in to your broker.
 - The XAUUSD symbol is available in the terminal's Market Watch.

The web app uses the quote and candle endpoints for analysis and can optionally
submit tightly guarded demo-only XAUUSD orders.

Endpoints (localhost only, for the bot server to call):
  GET  /ping          -> account info (proves the terminal is reachable)
  GET  /quote?symbol=XAUUSD|BTCUSD -> current bid/ask/spread
  GET  /symbol-info?symbol=BTCUSD -> broker contract and volume specification
  GET  /candles?symbol=BTCUSD&tf=M5 -> OHLCV candles (M1 M5 M15 H1 H4 D1)
  POST /order         -> market order {symbol, side, lots, stopLoss, takeProfit, comment}
  GET  /positions?symbol=XAUUSD -> bot-owned positions with net P&L and R
  GET  /history?symbol=XAUUSD&limit=50 -> recent closed bot trades and outcomes
  POST /close         -> {symbol, ticket} or {symbol, all: true} (bot-owned only)
  POST /modify        -> {symbol, ticket, stopLoss, takeProfit}
"""

import json
import hmac
import math
import os
import secrets
import threading
import time as time_module
from datetime import datetime, time, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

try:
    import MetaTrader5 as mt5
except ImportError:
    raise SystemExit("Install the MT5 Python package first:  pip install MetaTrader5")

DEFAULT_SYMBOL = "XAUUSD"
MT5_TERMINAL_PATH = os.environ.get("MT5_TERMINAL_PATH") or r"C:\Program Files\MetaTrader 5\terminal64.exe"
MT5_SYMBOLS = {
    "XAUUSD": "XAUUSD",
    "BTCUSD": os.environ.get("MT5_BTCUSD_SYMBOL", "BTCUSD"),
}
TF_MAP = {
    "M1": mt5.TIMEFRAME_M1, "M5": mt5.TIMEFRAME_M5, "M15": mt5.TIMEFRAME_M15,
    "H1": mt5.TIMEFRAME_H1, "H4": mt5.TIMEFRAME_H4, "D1": mt5.TIMEFRAME_D1,
}
BIND = "127.0.0.1"          # never expose your trading terminal to the network
PORT = 8080
MAGIC = 20260101            # marks orders placed by this bot
MAX_RISK_PER_TRADE_PERCENT = 10
MAX_DAILY_LOSS_PERCENT = 2
MAX_OPEN_BOT_POSITIONS = 2


def load_bridge_token():
    override = os.environ.get("MT5_BRIDGE_TOKEN")
    if override:
        if len(override) < 32:
            raise SystemExit("MT5_BRIDGE_TOKEN must contain at least 32 characters.")
        return override
    app_data = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local"))
    token_path = Path(os.environ.get("MT5_BRIDGE_TOKEN_FILE") or app_data / "SchoolBilling" / "mt5-bridge.token")
    token_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with token_path.open("x", encoding="utf-8") as token_file:
            token_file.write(secrets.token_hex(32))
    except FileExistsError:
        pass
    for _ in range(10):
        token = token_path.read_text(encoding="utf-8").strip()
        if len(token) >= 64:
            return token
        time_module.sleep(0.01)
    raise SystemExit("MT5 bridge token file must contain at least 64 characters.")


BRIDGE_TOKEN = load_bridge_token()


def candle(row):
    return {
        "time": int(row["time"]) * 1000,
        "open": float(row["open"]), "high": float(row["high"]), "low": float(row["low"]),
        "close": float(row["close"]), "volume": float(row["tick_volume"]),
    }


def is_bot_owned_position(position):
    return getattr(position, "magic", None) == MAGIC


def bot_owned_positions(positions):
    return [position for position in positions if is_bot_owned_position(position)]


def has_prior_bot_signal(history_orders, comment):
    return any(
        getattr(order, "magic", None) == MAGIC and getattr(order, "comment", None) == comment
        for order in history_orders
    )


def position_dict(p):
    identifier = getattr(p, "identifier", p.ticket)
    deals = mt5.history_deals_get(position=identifier)
    if deals is None:
        raise RuntimeError(f"could not load commission history for position {p.ticket}: {mt5.last_error()}")
    commissions = sum(float(getattr(deal, "commission", 0)) for deal in deals)
    fees = sum(float(getattr(deal, "fee", 0)) for deal in deals)
    entry_deals = [
        deal for deal in deals
        if getattr(deal, "entry", None) in (mt5.DEAL_ENTRY_IN, mt5.DEAL_ENTRY_INOUT)
    ]
    entry_commission = sum(
        float(getattr(deal, "commission", 0)) + float(getattr(deal, "fee", 0))
        for deal in entry_deals
    )
    entry_volume = sum(float(getattr(deal, "volume", 0)) for deal in entry_deals)
    estimated_exit_commission = (
        -abs(entry_commission / entry_volume * float(p.volume))
        if entry_volume > 0 else 0.0
    )
    net_profit = float(p.profit) + float(p.swap) + commissions + fees + estimated_exit_commission
    initial_risk = None
    profit_r = None
    if p.sl:
        order_type = mt5.ORDER_TYPE_BUY if p.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_SELL
        stop_profit = mt5.order_calc_profit(order_type, p.symbol, p.volume, p.price_open, p.sl)
        if stop_profit is None:
            raise RuntimeError(f"could not calculate stop risk for position {p.ticket}: {mt5.last_error()}")
        initial_risk = abs(float(stop_profit)) + abs(entry_commission) + abs(estimated_exit_commission)
        if initial_risk > 0:
            profit_r = net_profit / initial_risk
    return {
        "ticket": p.ticket,
        "identifier": identifier,
        "symbol": p.symbol,
        "side": "buy" if p.type == mt5.POSITION_TYPE_BUY else "sell",
        "lots": p.volume,
        "entry": p.price_open,
        "stopLoss": p.sl,
        "takeProfit": p.tp,
        "profit": p.profit,
        "swap": p.swap,
        "commissionPaid": commissions + fees,
        "estimatedExitCommission": estimated_exit_commission,
        "netProfit": net_profit,
        "initialRisk": initial_risk,
        "profitR": profit_r,
        "time": int(p.time * 1000),
        "comment": p.comment,
        "magic": p.magic,
    }


def closed_bot_trade_history(symbol, days=90, limit=50):
    broker_symbol, _ = ensure_symbol(symbol)
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=days)
    deals = mt5.history_deals_get(start, end)
    if deals is None:
        raise RuntimeError(f"could not load MT5 trade history: {mt5.last_error()}")
    orders = mt5.history_orders_get(start, end)
    if orders is None:
        raise RuntimeError(f"could not load MT5 order history: {mt5.last_error()}")

    orders_by_ticket = {int(order.ticket): order for order in orders}
    deals_by_position = {}
    for deal in deals:
        position_id = getattr(deal, "position_id", None)
        if not position_id or getattr(deal, "symbol", None) != broker_symbol:
            continue
        deals_by_position.setdefault(int(position_id), []).append(deal)

    closing_entries = {
        getattr(mt5, "DEAL_ENTRY_OUT", -1),
        getattr(mt5, "DEAL_ENTRY_OUT_BY", -2),
        mt5.DEAL_ENTRY_INOUT,
    }
    take_profit_reason = getattr(mt5, "DEAL_REASON_TP", None)
    stop_loss_reason = getattr(mt5, "DEAL_REASON_SL", None)
    history = []
    for position_id, position_deals in deals_by_position.items():
        entries = [
            deal for deal in position_deals
            if getattr(deal, "entry", None) in (mt5.DEAL_ENTRY_IN, mt5.DEAL_ENTRY_INOUT)
            and getattr(deal, "magic", None) == MAGIC
            and getattr(deal, "type", None) in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL)
        ]
        exits = [
            deal for deal in position_deals
            if getattr(deal, "entry", None) in closing_entries
            and getattr(deal, "type", None) in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL)
        ]
        if not entries or not exits:
            continue

        entry_deals = sorted(entries, key=lambda deal: getattr(deal, "time_msc", deal.time * 1000))
        exit_deals = sorted(exits, key=lambda deal: getattr(deal, "time_msc", deal.time * 1000))

        def weighted_price(items):
            volume = sum(float(getattr(item, "volume", 0)) for item in items)
            if volume <= 0:
                return None
            return sum(float(item.price) * float(item.volume) for item in items) / volume

        net_profit = sum(
            float(getattr(deal, "profit", 0))
            + float(getattr(deal, "commission", 0))
            + float(getattr(deal, "swap", 0))
            + float(getattr(deal, "fee", 0))
            for deal in position_deals
        )
        final_exit_reason = getattr(exit_deals[-1], "reason", None)
        if take_profit_reason is not None and final_exit_reason == take_profit_reason:
            outcome = "take-profit"
        elif stop_loss_reason is not None and final_exit_reason == stop_loss_reason:
            outcome = "stop-loss"
        elif net_profit > 0:
            outcome = "profit"
        elif net_profit < 0:
            outcome = "loss"
        else:
            outcome = "breakeven"

        entry_order = orders_by_ticket.get(int(getattr(entry_deals[0], "order", 0)))
        comment = str(
            getattr(entry_deals[0], "comment", "")
            or getattr(entry_order, "comment", "")
        )
        history.append({
            "ticket": position_id,
            "symbol": symbol,
            "side": "buy" if entry_deals[0].type == mt5.DEAL_TYPE_BUY else "sell",
            "lots": sum(float(getattr(deal, "volume", 0)) for deal in entries),
            "entry": weighted_price(entries),
            "exitPrice": weighted_price(exits),
            "stopLoss": getattr(entry_order, "sl", None),
            "takeProfit": getattr(entry_order, "tp", None),
            "netProfit": net_profit,
            "outcome": outcome,
            "openedAt": int(getattr(entry_deals[0], "time_msc", entry_deals[0].time * 1000)),
            "closedAt": int(getattr(exit_deals[-1], "time_msc", exit_deals[-1].time * 1000)),
            "comment": comment,
        })

    history.sort(key=lambda trade: trade["closedAt"], reverse=True)
    return history[:limit]


def require_demo_account():
    acct = mt5.account_info()
    if acct is None:
        raise RuntimeError("MT5 terminal not connected")
    if acct.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
        raise PermissionError("order routing is allowed only on an MT5 demo account")
    terminal = mt5.terminal_info()
    if terminal is None or not terminal.trade_allowed or not acct.trade_allowed or not acct.trade_expert:
        raise PermissionError("MT5 trading is disabled in the terminal or account settings")
    return acct


def floor_volume(volume, step):
    precision = max(0, len(str(step).partition(".")[2].rstrip("0")))
    return round(math.floor((volume + step * 1e-10) / step) * step, precision)


def has_bridge_auth(value):
    return hmac.compare_digest(value or "", BRIDGE_TOKEN)


def daily_worst_case_pnl(positions):
    now = datetime.now(timezone.utc)
    start = datetime.combine(now.date(), time.min, tzinfo=timezone.utc)
    deals = mt5.history_deals_get(start, now)
    if deals is None:
        raise RuntimeError(f"could not check today's bot trade history: {mt5.last_error()}")

    realized = sum(
        float(deal.profit) + float(deal.commission) + float(deal.swap) + float(deal.fee)
        for deal in deals if deal.type in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL)
    )
    worst_case = realized
    for position in positions:
        if not position.sl:
            raise RuntimeError(f"open MT5 position {position.ticket} has no stop loss; refusing new orders")
        order_type = mt5.ORDER_TYPE_BUY if position.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_SELL
        stop_profit = mt5.order_calc_profit(
            order_type, position.symbol, position.volume, position.price_open, position.sl,
        )
        if stop_profit is None:
            raise RuntimeError(f"could not calculate stop-loss risk for position {position.ticket}")
        worst_case += float(stop_profit) + float(position.swap)
    return worst_case


def ensure_symbol(symbol):
    if symbol not in MT5_SYMBOLS:
        raise ValueError(f"unsupported symbol {symbol}")
    broker_symbol = MT5_SYMBOLS[symbol]
    info = mt5.symbol_info(broker_symbol)
    if info is None:
        raise RuntimeError(f"{broker_symbol} not found in Market Watch - check MT5_{symbol}_SYMBOL")
    if not info.visible:
        if not mt5.symbol_select(broker_symbol, True):
            raise RuntimeError(f"could not select {broker_symbol} in Market Watch")
    return broker_symbol, info


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, payload):
        body = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get("Content-Length", 0))
        raw = self.rfile.read(length) if length else b"{}"
        return json.loads(raw or b"{}")

    def log_message(self, fmt, *args):  # quiet
        pass

    # ---------------- GET ----------------
    def do_GET(self):
        url = urlparse(self.path)
        q = parse_qs(url.query)
        try:
            if url.path == "/ping":
                acct = mt5.account_info()
                if acct is None:
                    return self._send(503, {"error": "MT5 terminal not connected (check it is running and logged in)"})
                terminal = mt5.terminal_info()
                return self._send(200, {
                    "ok": True,
                    "account": acct.login,
                    "server": acct.server,
                    "balance": acct.balance,
                    "equity": acct.equity,
                    "currency": acct.currency,
                    "leverage": acct.leverage,
                    "isDemo": acct.trade_mode == mt5.ACCOUNT_TRADE_MODE_DEMO,
                    "tradingAllowed": bool(
                        terminal and terminal.trade_allowed and acct.trade_allowed and acct.trade_expert
                    ),
                })

            if url.path == "/quote":
                symbol = (q.get("symbol") or [DEFAULT_SYMBOL])[0].upper()
                broker_symbol, info = ensure_symbol(symbol)
                tick = mt5.symbol_info_tick(broker_symbol)
                if tick is None:
                    return self._send(503, {"error": "no tick data - is the market open?"})
                spread = round(tick.ask - tick.bid, info.digits)
                return self._send(200, {
                    "bid": tick.bid, "ask": tick.ask, "spread": spread,
                    "time": int(tick.time * 1000), "symbol": symbol,
                })

            if url.path == "/symbol-info":
                symbol = (q.get("symbol") or [DEFAULT_SYMBOL])[0].upper()
                broker_symbol, info = ensure_symbol(symbol)
                return self._send(200, {
                    "symbol": symbol,
                    "brokerSymbol": broker_symbol,
                    "digits": info.digits,
                    "contractSize": info.trade_contract_size,
                    "minLots": info.volume_min,
                    "lotStep": info.volume_step,
                    "maxLots": info.volume_max,
                })

            if url.path == "/candles":
                tf = (q.get("tf") or ["M5"])[0].upper()
                symbol = (q.get("symbol") or [DEFAULT_SYMBOL])[0].upper()
                count = int((q.get("count") or ["500"])[0])
                if tf not in TF_MAP:
                    return self._send(400, {"error": f"unknown timeframe {tf}"})
                broker_symbol, _ = ensure_symbol(symbol)
                rows = mt5.copy_rates_from_pos(broker_symbol, TF_MAP[tf], 0, count)
                if rows is None:
                    return self._send(503, {"error": "failed to load candles from MT5"})
                return self._send(200, {"symbol": symbol, "interval": tf,
                                        "candles": [candle(r) for r in rows]})

            if url.path == "/positions":
                symbol = (q.get("symbol") or [DEFAULT_SYMBOL])[0].upper()
                broker_symbol, _ = ensure_symbol(symbol)
                positions = mt5.positions_get(symbol=broker_symbol)
                if positions is None:
                    return self._send(503, {"error": f"could not load MT5 positions: {mt5.last_error()}"})
                return self._send(200, {"positions": [position_dict(p) for p in bot_owned_positions(positions)]})

            if url.path == "/history":
                symbol = (q.get("symbol") or [DEFAULT_SYMBOL])[0].upper()
                days = int((q.get("days") or ["90"])[0])
                limit = int((q.get("limit") or ["50"])[0])
                if not 1 <= days <= 365:
                    return self._send(400, {"error": "history days must be between 1 and 365"})
                if not 1 <= limit <= 200:
                    return self._send(400, {"error": "history limit must be between 1 and 200"})
                trades = closed_bot_trade_history(symbol, days, limit)
                return self._send(200, {"symbol": symbol, "trades": trades})

            return self._send(404, {"error": "unknown endpoint"})

        except PermissionError as exc:
            return self._send(403, {"error": str(exc)})
        except Exception as exc:  # noqa: BLE001
            return self._send(500, {"error": str(exc)})

    # ---------------- POST ----------------
    def do_POST(self):
        url = urlparse(self.path)
        try:
            if url.path in ("/order", "/close", "/modify") and not has_bridge_auth(
                self.headers.get("X-MT5-Bridge-Token", ""),
            ):
                return self._send(403, {"error": "valid local MT5 bridge token required"})
            if url.path == "/order":
                b = self._body()
                side = str(b.get("side", "")).lower()
                if side not in ("buy", "sell"):
                    return self._send(400, {"error": "side must be buy or sell"})
                symbol = str(b.get("symbol", DEFAULT_SYMBOL)).upper()
                if symbol != DEFAULT_SYMBOL:
                    return self._send(400, {"error": "automatic orders are currently limited to XAUUSD"})
                lots = float(b.get("lots", 0))
                entry = float(b.get("entry", 0))
                stop_loss = float(b.get("stopLoss", 0))
                take_profit = float(b.get("takeProfit", 0))
                risk_percent = float(b.get("riskPercent", MAX_RISK_PER_TRADE_PERCENT))
                if not all(math.isfinite(value) for value in (lots, entry, stop_loss, take_profit, risk_percent)):
                    return self._send(400, {"error": "order values must be finite numbers"})
                if lots <= 0 or entry <= 0 or stop_loss <= 0 or take_profit <= 0:
                    return self._send(400, {"error": "positive lots, entry, stop loss, and take profit are required"})
                if not 0 < risk_percent <= MAX_RISK_PER_TRADE_PERCENT:
                    return self._send(400, {"error": f"risk per trade cannot exceed {MAX_RISK_PER_TRADE_PERCENT}%"})
                acct = require_demo_account()
                broker_symbol, info = ensure_symbol(symbol)
                stop_loss = round(stop_loss, info.digits)
                take_profit = round(take_profit, info.digits)
                tick = mt5.symbol_info_tick(broker_symbol)
                if tick is None:
                    return self._send(503, {"error": f"no tick data for {symbol}"})
                price = tick.ask if side == "buy" else tick.bid
                spread = tick.ask - tick.bid
                stop_distance = abs(entry - stop_loss)
                max_drift = max(spread * 2, stop_distance * 0.25)
                if abs(price - entry) > max_drift:
                    return self._send(409, {"error": "MT5 price moved too far from the confirmed entry"})
                if side == "buy" and not stop_loss < price < take_profit:
                    return self._send(400, {"error": "buy stop loss and take profit must bracket the live ask"})
                if side == "sell" and not take_profit < price < stop_loss:
                    return self._send(400, {"error": "sell stop loss and take profit must bracket the live bid"})

                all_positions = mt5.positions_get()
                if all_positions is None:
                    return self._send(503, {"error": f"could not check open MT5 positions: {mt5.last_error()}"})
                positions = [position for position in all_positions if position.magic == MAGIC]
                if len(positions) >= MAX_OPEN_BOT_POSITIONS:
                    return self._send(409, {"error": f"maximum of {MAX_OPEN_BOT_POSITIONS} open bot positions reached"})

                order_type = mt5.ORDER_TYPE_BUY if side == "buy" else mt5.ORDER_TYPE_SELL
                daily_limit = float(acct.equity) * MAX_DAILY_LOSS_PERCENT / 100
                worst_case_pnl = daily_worst_case_pnl(all_positions)
                available_risk = daily_limit - max(0, -worst_case_pnl)
                trade_budget = min(float(acct.equity) * risk_percent / 100, available_risk)
                if trade_budget <= 0:
                    return self._send(409, {"error": "bot daily loss limit reached; automatic orders are paused"})

                one_lot_loss = mt5.order_calc_profit(order_type, broker_symbol, 1.0, price, stop_loss)
                if one_lot_loss is None or not math.isfinite(float(one_lot_loss)) or float(one_lot_loss) >= 0:
                    return self._send(400, {"error": "could not calculate a valid stop-loss risk"})
                if info.volume_min <= 0 or info.volume_step <= 0 or info.volume_max < info.volume_min:
                    return self._send(503, {"error": "MT5 returned invalid volume limits for this symbol"})
                risk_per_lot = abs(float(one_lot_loss))
                allowed_lots = floor_volume(trade_budget / risk_per_lot, info.volume_step)
                volume = floor_volume(min(lots, allowed_lots, info.volume_max), info.volume_step)
                if volume < info.volume_min:
                    return self._send(409, {
                        "error": "the available daily risk budget is below the broker's minimum lot size",
                        "riskBudget": round(trade_budget, 2),
                    })
                comment = str(b.get("comment", f"{symbol} bot"))[:31]
                if any(position.comment == comment for position in positions):
                    return self._send(409, {"error": "this signal has already opened a bot position"})
                now = datetime.now(timezone.utc)
                history_orders = mt5.history_orders_get(now - timedelta(days=7), now)
                if history_orders is None:
                    return self._send(503, {"error": f"could not check prior bot signals: {mt5.last_error()}"})
                if has_prior_bot_signal(history_orders, comment):
                    return self._send(409, {"error": "this signal was already submitted to MT5"})
                request = {
                    "action": mt5.TRADE_ACTION_DEAL,
                    "symbol": broker_symbol,
                    "volume": volume,
                    "type": order_type,
                    "price": price,
                    "sl": round(stop_loss, info.digits),
                    "tp": round(take_profit, info.digits),
                    "deviation": 30,
                    "magic": MAGIC,
                    "comment": comment,
                    "type_time": mt5.ORDER_TIME_GTC,
                    "type_filling": mt5.ORDER_FILLING_IOC,
                }
                result = mt5.order_send(request)
                if result is None:
                    return self._send(503, {"error": f"order_send failed: {mt5.last_error()}"})
                if result.retcode != mt5.TRADE_RETCODE_DONE:
                    return self._send(400, {"error": f"order rejected retcode={result.retcode}",
                                            "comment": result.comment})
                return self._send(200, {
                    "ok": True, "ticket": result.order, "price": result.price,
                    "volume": result.volume, "side": side,
                    "riskAmount": round(risk_per_lot * float(result.volume), 2),
                })

            if url.path == "/close":
                b = self._body()
                require_demo_account()
                symbol = str(b.get("symbol", DEFAULT_SYMBOL)).upper()
                broker_symbol, _ = ensure_symbol(symbol)
                if b.get("all"):
                    closed = []
                    positions = mt5.positions_get(symbol=broker_symbol)
                    if positions is None:
                        return self._send(503, {"error": f"could not load MT5 positions: {mt5.last_error()}"})
                    for p in bot_owned_positions(positions):
                        closed.append(self._close_one(p.ticket, symbol))
                    return self._send(200, {"ok": True, "closed": closed})
                ticket = int(b.get("ticket", 0))
                if not ticket:
                    return self._send(400, {"error": "ticket or all:true required"})
                return self._send(200, self._close_one(ticket, symbol))

            if url.path == "/modify":
                require_demo_account()
                b = self._body()
                ticket = int(b.get("ticket", 0))
                if not ticket:
                    return self._send(400, {"error": "ticket required"})
                symbol = str(b.get("symbol", DEFAULT_SYMBOL)).upper()
                broker_symbol, _ = ensure_symbol(symbol)
                positions = mt5.positions_get(ticket=ticket)
                if not positions or positions[0].symbol != broker_symbol:
                    return self._send(404, {"error": f"position {ticket} not found for {symbol}"})
                if not is_bot_owned_position(positions[0]):
                    return self._send(403, {"error": "only bot-owned positions can be modified"})
                request = {
                    "action": mt5.TRADE_ACTION_SLTP,
                    "position": ticket,
                    "symbol": broker_symbol,
                    "sl": float(b.get("stopLoss", 0)) or 0.0,
                    "tp": float(b.get("takeProfit", 0)) or 0.0,
                }
                result = mt5.order_send(request)
                if result is None or result.retcode != mt5.TRADE_RETCODE_DONE:
                    code = result.retcode if result else mt5.last_error()
                    return self._send(400, {"error": f"modify rejected retcode={code}"})
                return self._send(200, {"ok": True, "ticket": ticket})

            return self._send(404, {"error": "unknown endpoint"})

        except PermissionError as exc:
            return self._send(403, {"error": str(exc)})
        except Exception as exc:  # noqa: BLE001
            return self._send(500, {"error": str(exc)})

    def _close_one(self, ticket, symbol):
        positions = mt5.positions_get(ticket=ticket)
        if not positions:
            return {"ticket": ticket, "error": "position not found"}
        p = positions[0]
        broker_symbol, _ = ensure_symbol(symbol)
        if p.symbol != broker_symbol:
            return {"ticket": ticket, "error": f"position is {p.symbol}, not {broker_symbol}"}
        if not is_bot_owned_position(p):
            return {"ticket": ticket, "error": "only bot-owned positions can be closed"}
        tick = mt5.symbol_info_tick(broker_symbol)
        if tick is None:
            return {"ticket": ticket, "error": f"no tick data for {symbol}"}
        side = mt5.ORDER_TYPE_SELL if p.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_BUY
        request = {
            "action": mt5.TRADE_ACTION_DEAL,
            "symbol": broker_symbol,
            "volume": p.volume,
            "type": side,
            "position": ticket,
            "price": tick.bid if side == mt5.ORDER_TYPE_SELL else tick.ask,
            "deviation": 30,
            "magic": MAGIC,
            "comment": "close",
            "type_filling": mt5.ORDER_FILLING_IOC,
        }
        result = mt5.order_send(request)
        if result is None or result.retcode != mt5.TRADE_RETCODE_DONE:
            code = result.retcode if result else mt5.last_error()
            return {"ticket": ticket, "error": f"close rejected retcode={code}"}
        return {"ticket": ticket, "ok": True, "profit": p.profit, "price": result.price}


def main():
    if not mt5.initialize(MT5_TERMINAL_PATH):
        raise SystemExit(f"mt5.initialize() failed: {mt5.last_error()} - is the MT5 terminal installed and running?")
    acct = mt5.account_info()
    if acct is None:
        raise SystemExit("MT5 terminal not logged in - log in to your broker first.")
    print(f"Connected: account {acct.login} @ {acct.server}  balance {acct.balance} {acct.currency}")
    server = ThreadingHTTPServer((BIND, PORT), Handler)
    print(f"Bridge listening on http://{BIND}:{PORT}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
