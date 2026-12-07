import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSleepDuration,
  computeSleepMetrics,
  computeBehaviorScore,
  pearsonCorrelation,
  saveSleepLog,
  getSleepLogByDate,
  getSleepLogs,
  deleteSleepLog,
  saveBehaviorLog,
  getBehaviorLogByDate,
  getBehaviorLogs,
  deleteBehaviorLog,
  getAllHabits,
  createHabit,
  toggleHabitCompletion,
  getHabitsForDate,
  getHabitStreaks,
  analyzeCorrelations,
  seedDemoData,
  ValidationError,
  NotFoundError,
} from '../src/tracker-store.js';

test('calculateSleepDuration calculates minutes correctly across midnight', () => {
  const dur1 = calculateSleepDuration('2026-10-15T23:00', '2026-10-16T07:30');
  assert.equal(dur1, 510); // 8.5 hours = 510 minutes

  const dur2 = calculateSleepDuration('2026-10-15T22:15', '2026-10-16T06:45');
  assert.equal(dur2, 510);
});

test('computeSleepMetrics produces expected scores and efficiency', () => {
  const metrics = computeSleepMetrics({
    duration_minutes: 480, // 8 hours (optimal)
    time_to_fall_asleep: 15,
    awakenings_count: 0,
    quality_rating: 5,
    restedness_rating: 5,
  });

  assert.ok(metrics.efficiency_score >= 90);
  assert.ok(metrics.sleep_score >= 90);

  // Severe disruption case
  const poorMetrics = computeSleepMetrics({
    duration_minutes: 240, // 4 hours
    time_to_fall_asleep: 60,
    awakenings_count: 3,
    quality_rating: 1,
    restedness_rating: 1,
  });

  assert.ok(poorMetrics.sleep_score < 40);
  assert.ok(poorMetrics.efficiency_score < 60);
});

test('computeBehaviorScore rewards healthy habits and penalizes late caffeine / screen / alcohol', () => {
  const goodScore = computeBehaviorScore({
    caffeine_intake_mg: 100,
    caffeine_last_time: '11:00',
    exercise_duration_min: 45,
    water_intake_ml: 2500,
    outdoor_sunlight_min: 30,
    diet_quality: 5,
    mood: 5,
    stress_level: 1,
  });
  assert.ok(goodScore >= 85);

  const badScore = computeBehaviorScore({
    caffeine_intake_mg: 500,
    caffeine_last_time: '19:00',
    alcohol_drinks: 4,
    screen_time_bedtime_min: 90,
    heavy_dinner_late: 1,
    stress_level: 5,
    mood: 1,
  });
  assert.ok(badScore <= 45);
});

test('pearsonCorrelation calculates mathematical linear relationship accurately', () => {
  // Perfect positive
  const pos = pearsonCorrelation([1, 2, 3, 4, 5], [2, 4, 6, 8, 10]);
  assert.equal(pos.r, 1);
  assert.equal(pos.confidence, 'strong');

  // Perfect negative
  const neg = pearsonCorrelation([1, 2, 3, 4, 5], [10, 8, 6, 4, 2]);
  assert.equal(neg.r, -1);
  assert.equal(neg.confidence, 'strong');

  // Insufficient data (<3)
  const empty = pearsonCorrelation([1, 2], [1, 2]);
  assert.equal(empty.confidence, 'insufficient_data');
});

test('sleep log CRUD operations succeed with validation', () => {
  const testDate = '2099-01-01';

  // Requires date and bedtime
  assert.throws(() => saveSleepLog({}), ValidationError);
  assert.throws(() => saveSleepLog({ date: testDate }), ValidationError);

  const log = saveSleepLog({
    date: testDate,
    bedtime: `${testDate}T22:30`,
    wake_time: '2099-01-02T06:30',
    duration_minutes: 480,
    time_to_fall_asleep: 20,
    quality_rating: 4,
    restedness_rating: 4,
    notes: 'Unit test log',
  });

  assert.equal(log.date, testDate);
  assert.equal(log.duration_minutes, 480);
  assert.ok(log.sleep_score > 0);

  // Retrieve by date
  const fetched = getSleepLogByDate(testDate);
  assert.ok(fetched);
  assert.equal(fetched.id, log.id);

  // Upsert update
  const updated = saveSleepLog({
    date: testDate,
    bedtime: `${testDate}T23:00`,
    wake_time: '2099-01-02T07:00',
    quality_rating: 5,
  });
  assert.equal(updated.id, log.id);
  assert.equal(updated.quality_rating, 5);

  // Clean up
  const del = deleteSleepLog(log.id);
  assert.equal(del.ok, true);
  assert.equal(getSleepLogByDate(testDate), null);
});

test('behavior log CRUD operations and habit streaks work', () => {
  const testDate = '2099-02-01';

  const bLog = saveBehaviorLog({
    date: testDate,
    caffeine_intake_mg: 150,
    exercise_duration_min: 40,
    screen_time_bedtime_min: 10,
    water_intake_ml: 2000,
    stress_level: 2,
    mood: 4,
  });

  assert.equal(bLog.date, testDate);
  assert.ok(bLog.behavior_score > 60);

  const fetchedB = getBehaviorLogByDate(testDate);
  assert.ok(fetchedB);
  assert.equal(fetchedB.id, bLog.id);

  // Habits
  const habit = createHabit({
    name: 'Evening Stretch ' + Date.now(),
    category: 'evening_routine',
    icon: '🧘',
    description: 'Gentle 10m stretch before bed',
  });
  assert.ok(habit.id);

  // Toggle completion
  toggleHabitCompletion(habit.id, testDate, true);
  const habitsForDay = getHabitsForDate(testDate);
  const found = habitsForDay.find(h => h.id === habit.id);
  assert.ok(found);
  assert.equal(found.completed, true);

  // Streaks check
  const streaks = getHabitStreaks();
  const streak = streaks.find(s => s.id === habit.id);
  assert.ok(streak);
  assert.ok(streak.totalCompletions >= 1);

  // Clean up
  deleteBehaviorLog(bLog.id);
});

test('seedDemoData populates realistic multi-day correlation data', () => {
  const seed = seedDemoData(10);
  assert.equal(seed.ok, true);

  const sleepLogs = getSleepLogs({ limit: 15 });
  const behaviorLogs = getBehaviorLogs({ limit: 15 });
  assert.ok(sleepLogs.length >= 10);
  assert.ok(behaviorLogs.length >= 10);

  const correlations = analyzeCorrelations(30);
  assert.ok(correlations.sampleSize >= 10);
  assert.ok(Array.isArray(correlations.correlations));
  assert.ok(correlations.correlations.length > 0);
  assert.ok(Array.isArray(correlations.insights));
  assert.ok(correlations.insights.length > 0);
});
