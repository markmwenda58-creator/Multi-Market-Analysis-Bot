import { BlackjackGame } from './card-engine.js';

// Initialize Game Instance
const game = new BlackjackGame({ startingChips: 1000 });

// DOM Elements
const $ = sel => document.querySelector(sel);
const dealerCardsEl = $('#dealer-cards');
const playerCardsEl = $('#player-cards');
const dealerScoreEl = $('#dealer-score');
const playerScoreEl = $('#player-score');
const statChipsEl = $('#stat-chips');
const statBetEl = $('#stat-bet');
const bannerAreaEl = $('#banner-area');
const bannerTextEl = $('#banner-text');
const btnDeal = $('#btn-deal');
const btnHit = $('#btn-hit');
const btnStand = $('#btn-stand');
const btnDouble = $('#btn-double');
const chipSelector = $('#chip-selector');
const historyListEl = $('#history-list');

// Setup Audio effects using Web Audio API synthesis (Zero external assets needed!)
const audioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)
  ? new (window.AudioContext || window.webkitAudioContext)()
  : null;

function playSound(type) {
  if (!audioCtx) return;
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain);
  gain.connect(audioCtx.destination);

  const now = audioCtx.currentTime;

  if (type === 'deal') {
    osc.frequency.setValueAtTime(400, now);
    osc.frequency.exponentialRampToValueAtTime(150, now + 0.08);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.linearRampToValueAtTime(0.01, now + 0.08);
    osc.start(now);
    osc.stop(now + 0.08);
  } else if (type === 'win') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(523.25, now); // C5
    osc.frequency.setValueAtTime(659.25, now + 0.1); // E5
    osc.frequency.setValueAtTime(783.99, now + 0.2); // G5
    gain.gain.setValueAtTime(0.2, now);
    gain.gain.linearRampToValueAtTime(0.01, now + 0.4);
    osc.start(now);
    osc.stop(now + 0.4);
  } else if (type === 'lose') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.linearRampToValueAtTime(130, now + 0.25);
    gain.gain.setValueAtTime(0.15, now);
    gain.gain.linearRampToValueAtTime(0.01, now + 0.25);
    osc.start(now);
    osc.stop(now + 0.25);
  } else if (type === 'chip') {
    osc.frequency.setValueAtTime(800, now);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.linearRampToValueAtTime(0.01, now + 0.05);
    osc.start(now);
    osc.stop(now + 0.05);
  }
}

// Render Card HTML
function createCardElement(card, isHidden = false) {
  const el = document.createElement('div');
  el.className = `card-item ${isHidden ? 'card-back' : card.isRed ? 'red' : 'black'}`;

  if (isHidden) {
    el.innerHTML = '<div class="card-back-pattern"></div>';
    return el;
  }

  el.innerHTML = `
    <div class="card-top">
      <span class="card-rank">${card.rank}</span>
      <span class="card-suit">${card.suit}</span>
    </div>
    <div class="card-center">${card.suit}</div>
    <div class="card-bottom">
      <span class="card-rank">${card.rank}</span>
      <span class="card-suit">${card.suit}</span>
    </div>
  `;
  return el;
}

// Update UI View
function updateUI() {
  const st = game.getState();

  // Chips & Bet
  statChipsEl.textContent = `$${st.chips.toLocaleString()}`;
  statBetEl.textContent = `$${st.bet.toLocaleString()}`;
  btnDeal.textContent = `DEAL ($${st.bet})`;

  // Player Cards
  playerCardsEl.innerHTML = '';
  st.playerHand.forEach(c => playerCardsEl.appendChild(createCardElement(c)));
  playerScoreEl.textContent = st.playerHand.length ? st.playerScore : '--';

  // Dealer Cards
  dealerCardsEl.innerHTML = '';
  st.dealerHand.forEach((c, idx) => {
    const isHidden = st.dealerHoleHidden && idx === 1;
    dealerCardsEl.appendChild(createCardElement(c, isHidden));
  });
  dealerScoreEl.textContent = st.dealerHand.length
    ? (st.dealerHoleHidden ? `${st.dealerScore} + ?` : st.dealerScore)
    : '--';

  // Button States
  const inPlay = st.gameState === 'player_turn';
  btnDeal.disabled = inPlay || st.chips < st.bet;
  btnHit.disabled = !inPlay;
  btnStand.disabled = !inPlay;
  btnDouble.disabled = !inPlay || st.playerHand.length !== 2 || st.chips < st.bet;

  // Chip Pickers
  chipSelector.querySelectorAll('.poker-chip').forEach(c => {
    c.style.pointerEvents = inPlay ? 'none' : 'auto';
    c.style.opacity = inPlay ? '0.5' : '1';
  });

  // Result Banner
  if (st.gameState === 'round_over' && st.result) {
    bannerAreaEl.classList.remove('hidden', 'win', 'lose', 'push');
    let bannerText = '';

    if (st.result === 'blackjack') {
      bannerText = '✨ NATURAL BLACKJACK! PAYS 3:2 ✨';
      bannerAreaEl.classList.add('win');
      playSound('win');
    } else if (st.result === 'win') {
      bannerText = '🎉 YOU WIN!';
      bannerAreaEl.classList.add('win');
      playSound('win');
    } else if (st.result === 'dealer_bust') {
      bannerText = '💥 DEALER BUSTS — YOU WIN!';
      bannerAreaEl.classList.add('win');
      playSound('win');
    } else if (st.result === 'bust') {
      bannerText = '❌ BUST! HAND OVER 21';
      bannerAreaEl.classList.add('lose');
      playSound('lose');
    } else if (st.result === 'lose') {
      bannerText = 'DEALER WINS THIS HAND';
      bannerAreaEl.classList.add('lose');
      playSound('lose');
    } else if (st.result === 'push') {
      bannerText = '🤝 PUSH — BET RETURNED';
      bannerAreaEl.classList.add('push');
      playSound('chip');
    }

    bannerTextEl.textContent = bannerText;
  } else {
    bannerAreaEl.classList.add('hidden');
  }

  // History List
  if (st.history.length) {
    historyListEl.innerHTML = st.history.map(h => {
      const isWin = h.result === 'win' || h.result === 'blackjack' || h.result === 'dealer_bust';
      const isPush = h.result === 'push';
      const cls = isWin ? 'hist-win' : isPush ? 'hist-push' : 'hist-lose';
      const label = h.result.toUpperCase();
      return `<div class="hist-chip ${cls}">${h.time}: ${label} (P:${h.playerScore} vs D:${h.dealerScore})</div>`;
    }).join('');
  }
}

// Event Listeners
btnDeal.addEventListener('click', () => {
  playSound('deal');
  game.deal();
  updateUI();
});

btnHit.addEventListener('click', () => {
  playSound('deal');
  game.hit();
  updateUI();
});

btnStand.addEventListener('click', () => {
  playSound('chip');
  game.stand();
  updateUI();
});

btnDouble.addEventListener('click', () => {
  playSound('deal');
  game.doubleDown();
  updateUI();
});

// Chip selection
chipSelector.querySelectorAll('.poker-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    playSound('chip');
    chipSelector.querySelectorAll('.poker-chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    const val = Number(chip.dataset.val);
    game.setBet(val);
    updateUI();
  });
});

// Initial UI sync
updateUI();
