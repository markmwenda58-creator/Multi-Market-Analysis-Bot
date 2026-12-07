# MT5 Bridge for XAUUSD Analysis

Connects the bot server to the MetaTrader 5 terminal installed on this PC.

## One-time setup

1. Install Python 3.10+ (python.org, tick "Add to PATH").
2. Install the MT5 Python package:

   ```powershell
   pip install MetaTrader5
   ```

3. Open your **MT5 terminal** and log in. Make sure the exact
   `XAUUSD` instrument is visible in Market Watch.

## Run the bridge

```powershell
cd mt5-bridge
python mt5_bridge.py
```

You should see your account number printed and
`Bridge listening on http://127.0.0.1:8080`.

Keep the bridge running while analyzing gold in `/bot.html`. The bot reads the
bridge's exact `XAUUSD` candles and bid/ask quotes for analysis.
The bridge connects to `C:\Program Files\MetaTrader 5\terminal64.exe` by
default; set `MT5_TERMINAL_PATH` before starting it if your terminal is installed
elsewhere.

## Safety notes

- The bridge binds to `127.0.0.1` only — it is not reachable from the network.
- Order-changing bridge calls require a shared random token stored locally at
  `%LOCALAPPDATA%\SchoolBilling\mt5-bridge.token`; the app creates it
  automatically. Do not share that token file.
- Automatic execution is opt-in from the authenticated bot page and is
  hard-blocked unless MT5 reports a demo account. The bridge independently
  rechecks the account mode and MT5 trading permission before every order.
- Orders are currently limited to XAUUSD because BTCUSD analysis uses Binance
  prices. Each order requires a stop-loss and take-profit. The bridge caps risk
  at 10% per trade, a 2% account-wide daily loss budget, and two open bot
  positions; it sizes down to broker lot limits and rejects orders if it cannot
  calculate risk or an open position has no stop-loss.
- Analysis-only auto-scan reruns every 60 seconds and never places trades. It runs
  in the browser, so the bot page must remain open. A separate auto-trading option
  is required to submit orders; MT5's own Algo Trading setting must already permit
  trading, and the app never enables it.
- The server monitors bot-magic XAUUSD positions once per second, closes demo
  positions at the configured net profit-lock R threshold, and evaluates
  completed M1 candles for opposing structure/momentum exits. Position summaries
  include floating P&L, booked commission/fees, estimated exit commission, and
  stop-risk R. Manual positions are never returned or closed by the bot routes.
- The MT5 bridge rejects attempts to close or modify positions without the
  bot's magic number and rejects duplicate signal comments found in open or
  recent order history.
- Test on the demo account first. Stop-loss execution is not guaranteed through
  gaps, slippage, or terminal/network failures.
- A literal 1:20 R:R scalp needs an extremely high win rate to break even with
  spread. The scalp ladder (partial closes at 1:5 / 1:10, stop to break-even,
  runner to 1:20) exists to make the target mathematically survivable — but no
  configuration predicts the future. Test on demo first.
