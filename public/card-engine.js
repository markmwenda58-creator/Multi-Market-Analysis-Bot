/* Core Card Game Engine: 52-card standard deck, Blackjack 21 & High Card War rules */

export const SUITS = ['♠', '♥', '♦', '♣'];
export const SUIT_NAMES = { '♠': 'spades', '♥': 'hearts', '♦': 'diamonds', '♣': 'clubs' };
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

export function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({
        suit,
        rank,
        isRed: suit === '♥' || suit === '♦',
        code: `${rank}${suit}`,
      });
    }
  }
  return deck;
}

export function shuffle(deck, randomFn = Math.random) {
  const arr = [...deck];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(randomFn() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function calculateHandValue(cards) {
  let total = 0;
  let aces = 0;

  for (const card of cards) {
    if (['J', 'Q', 'K'].includes(card.rank)) {
      total += 10;
    } else if (card.rank === 'A') {
      total += 11;
      aces++;
    } else {
      total += Number(card.rank);
    }
  }

  // Soft Ace conversion if busting
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }

  const isSoft = aces > 0;
  const isBust = total > 21;
  const isBlackjack = cards.length === 2 && total === 21;

  return {
    total,
    isSoft,
    isBust,
    isBlackjack,
  };
}

export class BlackjackGame {
  constructor({ startingChips = 1000 } = {}) {
    this.chips = startingChips;
    this.bet = 50;
    this.deck = [];
    this.playerHand = [];
    this.dealerHand = [];
    this.gameState = 'betting'; // 'betting' | 'player_turn' | 'dealer_turn' | 'round_over'
    this.result = null; // 'win' | 'lose' | 'push' | 'blackjack' | 'bust' | 'dealer_bust'
    this.history = [];
    this.dealerHoleHidden = true;
  }

  resetDeck() {
    this.deck = shuffle(createDeck());
  }

  setBet(amount) {
    if (this.gameState !== 'betting' && this.gameState !== 'round_over') {
      throw new Error('Can only change bet before starting a round');
    }
    const val = Math.max(10, Math.min(this.chips, Math.floor(amount)));
    this.bet = val;
    return this.bet;
  }

  deal() {
    if (this.bet > this.chips) {
      throw new Error('Insufficient chips for this bet');
    }
    if (this.bet <= 0) {
      throw new Error('Bet must be greater than 0');
    }

    if (this.deck.length < 15) {
      this.resetDeck();
    }

    this.chips -= this.bet;
    this.playerHand = [this.deck.pop(), this.deck.pop()];
    this.dealerHand = [this.deck.pop(), this.deck.pop()];
    this.dealerHoleHidden = true;
    this.gameState = 'player_turn';
    this.result = null;

    const playerVal = calculateHandValue(this.playerHand);
    const dealerVal = calculateHandValue(this.dealerHand);

    // Natural Blackjack check
    if (playerVal.isBlackjack) {
      this.dealerHoleHidden = false;
      this.gameState = 'round_over';
      if (dealerVal.isBlackjack) {
        this.result = 'push';
        this.chips += this.bet;
      } else {
        this.result = 'blackjack';
        // Blackjack pays 3:2
        const winnings = Math.floor(this.bet * 2.5);
        this.chips += winnings;
      }
      this.recordHistory();
    }

    return this.getState();
  }

  hit() {
    if (this.gameState !== 'player_turn') {
      throw new Error('Hit is only allowed during player turn');
    }
    this.playerHand.push(this.deck.pop());
    const val = calculateHandValue(this.playerHand);

    if (val.isBust) {
      this.dealerHoleHidden = false;
      this.gameState = 'round_over';
      this.result = 'bust';
      this.recordHistory();
    } else if (val.total === 21) {
      // Auto-stand on 21
      this.stand();
    }

    return this.getState();
  }

  doubleDown() {
    if (this.gameState !== 'player_turn' || this.playerHand.length !== 2) {
      throw new Error('Double down only valid on first two cards');
    }
    if (this.chips < this.bet) {
      throw new Error('Not enough chips to double down');
    }

    this.chips -= this.bet;
    this.bet *= 2;
    this.playerHand.push(this.deck.pop());

    const val = calculateHandValue(this.playerHand);
    if (val.isBust) {
      this.dealerHoleHidden = false;
      this.gameState = 'round_over';
      this.result = 'bust';
      this.recordHistory();
    } else {
      this.stand();
    }

    return this.getState();
  }

  stand() {
    if (this.gameState !== 'player_turn') {
      throw new Error('Stand is only allowed during player turn');
    }

    this.gameState = 'dealer_turn';
    this.dealerHoleHidden = false;

    // Dealer hits on soft 16 and hard 16, stands on all 17+
    let dealerVal = calculateHandValue(this.dealerHand);
    while (dealerVal.total < 17) {
      this.dealerHand.push(this.deck.pop());
      dealerVal = calculateHandValue(this.dealerHand);
    }

    // Determine outcome
    const playerVal = calculateHandValue(this.playerHand);
    this.gameState = 'round_over';

    if (dealerVal.isBust) {
      this.result = 'dealer_bust';
      this.chips += this.bet * 2;
    } else if (dealerVal.total > playerVal.total) {
      this.result = 'lose';
    } else if (playerVal.total > dealerVal.total) {
      this.result = 'win';
      this.chips += this.bet * 2;
    } else {
      this.result = 'push';
      this.chips += this.bet;
    }

    this.recordHistory();
    return this.getState();
  }

  recordHistory() {
    this.history.unshift({
      time: new Date().toLocaleTimeString(),
      bet: this.bet,
      result: this.result,
      playerScore: calculateHandValue(this.playerHand).total,
      dealerScore: calculateHandValue(this.dealerHand).total,
      chipsAfter: this.chips,
    });
    if (this.history.length > 20) this.history.pop();
  }

  getState() {
    const playerVal = calculateHandValue(this.playerHand);
    const visibleDealerCards = this.dealerHoleHidden && this.dealerHand.length > 0
      ? [this.dealerHand[0]]
      : this.dealerHand;
    const dealerVal = calculateHandValue(visibleDealerCards);

    return {
      chips: this.chips,
      bet: this.bet,
      gameState: this.gameState,
      result: this.result,
      playerHand: this.playerHand,
      dealerHand: this.dealerHand,
      dealerHoleHidden: this.dealerHoleHidden,
      playerScore: playerVal.total,
      playerIsBust: playerVal.isBust,
      playerIsBlackjack: playerVal.isBlackjack,
      dealerScore: dealerVal.total,
      dealerIsBust: calculateHandValue(this.dealerHand).isBust,
      cardsRemaining: this.deck.length,
      history: this.history,
    };
  }
}
