import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDeck,
  shuffle,
  calculateHandValue,
  BlackjackGame,
} from '../public/card-engine.js';

test('createDeck creates a standard 52-card deck with 4 suits and 13 ranks', () => {
  const deck = createDeck();
  assert.equal(deck.length, 52);

  const spades = deck.filter(c => c.suit === '♠');
  assert.equal(spades.length, 13);

  const aces = deck.filter(c => c.rank === 'A');
  assert.equal(aces.length, 4);

  const reds = deck.filter(c => c.isRed);
  assert.equal(reds.length, 26);
});

test('shuffle randomizes the deck order without losing cards', () => {
  const deck = createDeck();
  const shuffled = shuffle(deck);
  assert.equal(shuffled.length, 52);

  const originalCodes = deck.map(c => c.code).sort();
  const shuffledCodes = shuffled.map(c => c.code).sort();
  assert.deepEqual(originalCodes, shuffledCodes);
});

test('calculateHandValue handles hard numbers, face cards, and soft Aces correctly', () => {
  // Simple 10 + 7 = 17
  const val1 = calculateHandValue([{ rank: '10' }, { rank: '7' }]);
  assert.equal(val1.total, 17);
  assert.equal(val1.isBust, false);
  assert.equal(val1.isBlackjack, false);

  // Blackjack: Ace + King
  const bj = calculateHandValue([{ rank: 'A' }, { rank: 'K' }]);
  assert.equal(bj.total, 21);
  assert.equal(bj.isBlackjack, true);

  // Soft Ace conversion: Ace + 9 + 5 = 15 (not 25)
  const softBust = calculateHandValue([{ rank: 'A' }, { rank: '9' }, { rank: '5' }]);
  assert.equal(softBust.total, 15);
  assert.equal(softBust.isBust, false);

  // Multiple Aces: A + A + 9 = 21 (11 + 1 + 9)
  const twoAces = calculateHandValue([{ rank: 'A' }, { rank: 'A' }, { rank: '9' }]);
  assert.equal(twoAces.total, 21);

  // Bust: 10 + 8 + 5 = 23
  const bust = calculateHandValue([{ rank: '10' }, { rank: '8' }, { rank: '5' }]);
  assert.equal(bust.total, 23);
  assert.equal(bust.isBust, true);
});

test('BlackjackGame manages chip bankroll, dealing, and player turns', () => {
  const game = new BlackjackGame({ startingChips: 500 });
  assert.equal(game.chips, 500);

  game.setBet(100);
  assert.equal(game.bet, 100);

  const state = game.deal();
  assert.equal(state.playerHand.length, 2);
  assert.equal(state.dealerHand.length, 2);
  assert.equal(state.dealerHoleHidden, true);
  assert.equal(game.chips, 400); // 500 - 100 bet

  // Hit
  if (state.gameState === 'player_turn') {
    const afterHit = game.hit();
    assert.ok(afterHit.playerHand.length >= 3);

    if (afterHit.gameState === 'player_turn') {
      const standState = game.stand();
      assert.equal(standState.gameState, 'round_over');
      assert.equal(standState.dealerHoleHidden, false);
      assert.ok(standState.dealerScore >= 17 || standState.dealerIsBust);
    }
  }
});

test('BlackjackGame double down doubles bet and delivers exactly 1 card', () => {
  const game = new BlackjackGame({ startingChips: 1000 });
  game.setBet(50);
  game.deal();

  if (game.gameState === 'player_turn') {
    game.doubleDown();
    assert.equal(game.playerHand.length, 3);
    assert.equal(game.bet, 100);
    assert.equal(game.gameState, 'round_over');
  }
});
