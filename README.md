# School Billing — v2

A complete, zero-dependency school finance system: Node.js HTTP server, SQLite storage
(built-in `node:sqlite`), role-based access, a double-entry student ledger, term invoicing
with tiered tuition and scholarships, payment receipts, fund accounting and reporting.

## Run

```powershell
node server.js          # or: npm start
```

Open http://localhost:4173 — on first launch the database is created and seeded with a demo
school (Riverside Academy: 8 classes, 24 students, fees, invoices and payments).

The separate gold research prototype is available at http://localhost:4173/gold.html. It
imports XAU/USD OHLC CSV files locally, shows technical indicators and a multi-check entry
confluence (SMA trend, MACD, RSI, Bollinger midline, and price action), and estimates an
illustrative stop from 1.5 ATR or the recent 10-candle swing with a 2R target. It accepts
manually entered USD events and can replay a hypothetical paper backtest. High-impact events
entered by the user suppress new entries near their timestamp (or during the corresponding
candle for daily-or-longer data). It has no live market/news feed or broker connection and
does not place orders. Backtest results and indicator levels are educational only; they do not
predict future performance or guarantee stop execution.

The multi-market scalping workspace is available at http://localhost:4173/bot.html. Select
XAUUSD or BTCUSD; it checks M5 entries against M1, H1, H4, and D1 context, with ATR stops
and confirmed entry suggestions. M1 Sniper is a separate mode requiring higher-timeframe
bias and a directional M5/M15/H1/H4 liquidity sweep, plus a completed M1 displacement close
and a recent aligned M1 FVG/order-block retest. Sniper mode only suggests an entry when the live quote is
inside an aligned FVG/order-block and Fibonacci golden-zone overlap. Its sizing panel accepts
an account size and 0.5–10% risk budget, then suggests a risk-capped lot size and up to three order slices at the same
confirmed trigger. It uses the connected MT5 terminal's exact XAUUSD candles and quotes for gold and Binance Spot
BTCUSDT data for Bitcoin, plus a public
high-impact USD/All calendar feed, and a Yahoo Finance DXY index proxy. ICT/SMC sweep, MSS,
FVG, order-block, and premium/discount checks are candle-based approximations, not verified
institutional order flow. Calendar review must be confirmed manually; suggestions are blocked
if the calendar feed is unavailable or a high-impact event is in the blackout window. Gold
analysis uses the local MT5 bridge. The separate auto-scan control reruns analysis every 60
seconds without placing trades. Optional automatic execution is limited to confirmed XAUUSD
signals and is hard-blocked unless an administrator enables auto-trading and MT5 reports a
demo account. BTCUSD remains Binance-fed and cannot be routed to MT5. The bridge requires
a stop loss and take profit, caps requested risk at 10% per trade, limits account-wide daily
loss to 2% of equity, and allows at most two open bot positions. Open positions without a
stop-loss prevent new automatic entries. The stricter daily budget
can size a 10% request down or reject it. Browser auto-scan and auto-trading require the page
to remain open;
the app never enables MT5 Algo Trading or routes orders to a live account. A server-side
position monitor tracks bot-owned demo positions each second, estimates net profit after
current spread and commission (including estimated exit commission), closes at the configured
2R profit lock, and checks completed M1 candles for structure breaks, EMA reversals, or
momentum exhaustion. Closed positions show a persistent wait-for-next-signal state; re-entry
requires a signal candle newer than the last exit. In-page visual/audio alerts are used; there
are no browser-notification or WhatsApp alert integrations.
The bot also lists its five latest confirmed entry signals with entry/SL/TP, execution status,
and broker-resolved outcomes. Its displayed win rate uses only closed, executed bot trades
from the connected MT5 account; untraded signals and open positions are excluded. Closed
bot-owned outcomes are recovered from up to 90 days of MT5 history after a server restart.
An entry suggestion is shown only when every confirmation check passes and the current
side-specific market quote (ask for buys, bid for sells) remains within 0.25 ATR of the
analyzed candle close. Gold suggestions also require available, aligned DXY context. When
consensus is neutral, the checklist shows timeframe directions and weighted bias; this remains
a no-entry rather than weakening the alignment filter. Every mode displays its relevant
confirmation checks, including explicit failures for unavailable data or sizing. Verify the
executable price with your broker.

The analysis chart is rendered in the browser from the selected market-data feed. Gold candles
and bid/ask quotes come from the connected MT5 terminal's exact XAUUSD symbol through the local bridge;
the native MT5 window itself cannot be embedded in the web page. Bitcoin analysis uses Binance
Spot BTCUSDT. Start and log in to the MT5 terminal, then start the local bridge before analyzing gold. The chart
overlays detected fair-value gaps,
order blocks, HH/HL/LH/LL pivots, close-confirmed BOS/CHOCH, Fibonacci retracements and the
50–61.8% golden zone, liquidity sweeps, support/resistance, and suggested entry/stop/target
levels. Fibonacci levels are visual context, not a hard entry filter. Gold analysis-chart
updates poll MT5 quotes; Bitcoin analysis-chart updates use Binance Spot WebSocket
candles. The chart and strategy annotations are informational approximations, not verified
order flow. Confirmed entries and exit states raise in-page visual/audio alerts.

**Default login:** `admin` / `admin123` — change this under *Administration → Users*
(or set `DEFAULT_ADMIN_PASSWORD` before the first run).

Options:

| env | default | meaning |
|---|---|---|
| `PORT` | `4173` | HTTP port |
| `DEFAULT_ADMIN_PASSWORD` | `admin123` | password for the boot admin account |
| `BILLING_DATA_DIR` | `./data` | SQLite database + backup location |

## Features

- **Authentication** — scrypt password hashing, HTTP-only session cookies, login rate limiting.
- **Roles**
  - `admin` — everything, including users, payment reversals, backups, day close
  - `accountant` — invoices, payments, expenses, scholarships, fee changes
  - `clerk` — enroll students, read access
  - `viewer` — read-only
- **Students** — enrollment, auto admission numbers, guardians, archive/restore (blocked while
  a balance is outstanding), statement of account with running balance, CSV export, print.
- **Invoicing** — generate per class and term from the fee schedule. Tuition is tiered per
  grade (`T1`…`T8` fee items); scholarships (percent or fixed, per item or all items) are
  deducted automatically. Invoices split into installments across billing periods and are
  marked `overdue` once an installment date passes unpaid. Cancel and adjust actions are
  fully journaled.
- **Payments** — posted against an invoice with an overpayment guard, receipt numbers,
  receiving account and fund allocation, printable receipts, admin-only reversal.
- **Funds & expenses** — payments credit funds; expenses draw them down; per-fund balances.
- **Reports** — collections by method and by day, receivables aging (current / 1–30 / 31–60 /
  60+), class collection rates, general ledger CSV, 6-month trend chart.
- **Books control** — a business day must be open to post transactions; closing it snapshots
  daily totals. A new day opens automatically the next calendar day.
- **Backups** — `VACUUM INTO` snapshots to `data/backups`, with restore (checked and
  safety-snapshotted before replacing).
- **Audit log** — every mutation records the user, action, entity and payload.
- **Sleep & Behavior Tracker** — dedicated personal health & circadian tracker at `/tracker.html` with sleep metrics, daily behavior logs, habit streaks, Pearson r correlations, and canvas trend charts.
- **Gold Desk prototype** — isolated CSV-based gold research and paper backtesting at `/gold.html`.

## Data model (highlights)

```
ledger (student_id, type, description, debit, credit, fund_id, account_id, …)
  debit  = charges      (invoice, adjustment, opening balance, payment reversal)
  credit = payments     (payment, invoice cancellation)
  balance = SUM(debit - credit)
```

Invoice status is derived: `paid` when paid ≥ total, `partial` when 0 < paid < total,
`overdue` when the amount paid is below installments already due, otherwise `unpaid`.

## Project layout

```
server.js        HTTP server, auth/session, RBAC, REST routes, CSV export, static files
src/store.js     schema, seed, ledger primitives, billing rules, reports
public/          single-page front end (index.html, styles.css, app.js)
data/            billing.db (WAL) and backups/  — created on first run
```
