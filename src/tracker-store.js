/* Sleep and Daily Behavior Tracker — SQLite storage, validations, scoring and correlation analytics.
 * Zero external dependencies, uses node:sqlite DatabaseSync.
 */
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA_DIR = process.env.BILLING_DATA_DIR || path.join(ROOT, 'data');
export const TRACKER_DB_PATH = path.join(DATA_DIR, 'tracker.db');
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(TRACKER_DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

export class ValidationError extends Error { }
export class NotFoundError extends Error { }

/* ---------------- Schema ---------------- */
db.exec(`
CREATE TABLE IF NOT EXISTS sleep_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,             -- YYYY-MM-DD (the waking day / morning after sleep)
  bedtime TEXT NOT NULL,                -- ISO string or YYYY-MM-DDTHH:MM
  wake_time TEXT NOT NULL,              -- ISO string or YYYY-MM-DDTHH:MM
  duration_minutes INTEGER NOT NULL,    -- total in-bed duration in minutes
  time_to_fall_asleep INTEGER DEFAULT 15,-- latency in minutes
  awakenings_count INTEGER DEFAULT 0,   -- times woken up during night
  deep_sleep_minutes INTEGER,           -- optional estimated/tracked deep sleep
  rem_sleep_minutes INTEGER,            -- optional estimated/tracked REM sleep
  light_sleep_minutes INTEGER,          -- optional estimated/tracked light sleep
  quality_rating INTEGER NOT NULL CHECK (quality_rating BETWEEN 1 AND 5), -- 1=Terrible, 5=Excellent
  restedness_rating INTEGER CHECK (restedness_rating BETWEEN 1 AND 5),    -- 1=Exhausted, 5=Fully refreshed
  efficiency_score REAL,                -- calculated percentage (0-100)
  sleep_score REAL,                     -- calculated composite score (0-100)
  disruptions TEXT DEFAULT '',          -- comma-separated: noise, temperature, nightmare, restroom, stress
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS behavior_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,            -- YYYY-MM-DD
  caffeine_intake_mg INTEGER DEFAULT 0, -- mg (e.g. 1 coffee ~ 100mg)
  caffeine_last_time TEXT DEFAULT '',   -- e.g. 15:30
  alcohol_drinks INTEGER DEFAULT 0,     -- standard drinks
  water_intake_ml INTEGER DEFAULT 0,    -- ml
  screen_time_bedtime_min INTEGER DEFAULT 0, -- screen time within 1 hour before bed (min)
  exercise_duration_min INTEGER DEFAULT 0,   -- workout/exercise minutes
  exercise_intensity TEXT DEFAULT 'none',    -- none, light, moderate, vigorous
  exercise_time_of_day TEXT DEFAULT '',      -- morning, afternoon, evening, night
  diet_quality INTEGER DEFAULT 3 CHECK (diet_quality BETWEEN 1 AND 5), -- 1=poor, 5=clean/healthy
  heavy_dinner_late INTEGER DEFAULT 0,       -- 1 if ate heavy meal <2h before sleep, 0 otherwise
  stress_level INTEGER DEFAULT 3 CHECK (stress_level BETWEEN 1 AND 5),  -- 1=low, 5=very high
  mood INTEGER DEFAULT 3 CHECK (mood BETWEEN 1 AND 5),                  -- 1=depressed/irritable, 5=great
  daytime_nap_minutes INTEGER DEFAULT 0,     -- nap time in min
  outdoor_sunlight_min INTEGER DEFAULT 0,    -- natural light exposure in min
  behavior_score REAL,                       -- calculated composite daily health score (0-100)
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS habits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  category TEXT DEFAULT 'general',     -- evening_routine, wellness, morning_routine, hygiene
  target_frequency TEXT DEFAULT 'daily',-- daily, weekdays, weekends
  description TEXT DEFAULT '',
  icon TEXT DEFAULT '⭐',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS habit_completions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
  date TEXT NOT NULL,                  -- YYYY-MM-DD
  completed INTEGER NOT NULL DEFAULT 1,
  UNIQUE(habit_id, date)
);
`);

/* ---------------- Default Habits Seeding ---------------- */
const defaultHabits = [
  { name: 'No screens 45m before bed', category: 'evening_routine', icon: '📱', description: 'Avoid blue light and phone scrolling right before sleep' },
  { name: 'Caffeine cutoff by 2:00 PM', category: 'wellness', icon: '☕', description: 'Stop caffeine 8+ hours before bedtime' },
  { name: '30+ min exercise or walking', category: 'wellness', icon: '🏃', description: 'Daily physical activity' },
  { name: '15+ min outdoor sunlight', category: 'morning_routine', icon: '☀️', description: 'Morning light exposure to anchor circadian clock' },
  { name: 'Consistent sleep schedule', category: 'evening_routine', icon: '⏰', description: 'Go to sleep within 30 minutes of target window' },
  { name: 'Evening wind-down routine', category: 'evening_routine', icon: '📖', description: 'Reading, meditation, warm bath, or stretching' },
];

const checkHabits = db.prepare('SELECT count(*) as c FROM habits').get();
if (checkHabits.c === 0) {
  const insertHabit = db.prepare('INSERT INTO habits (name, category, icon, description, active) VALUES (?, ?, ?, ?, 1)');
  for (const h of defaultHabits) {
    insertHabit.run(h.name, h.category, h.icon, h.description);
  }
}

/* ---------------- Helpers ---------------- */
export function calculateSleepDuration(bedtimeStr, wakeTimeStr) {
  const bed = new Date(bedtimeStr);
  const wake = new Date(wakeTimeStr);
  let diffMin = Math.round((wake.getTime() - bed.getTime()) / (1000 * 60));
  if (diffMin < 0) {
    // If entered without full date and crossed midnight
    diffMin += 24 * 60;
  }
  return Math.max(0, diffMin);
}

export function computeSleepMetrics({
  duration_minutes,
  time_to_fall_asleep = 15,
  awakenings_count = 0,
  quality_rating = 3,
  restedness_rating = 3,
}) {
  const latency = Math.max(0, Number(time_to_fall_asleep) || 0);
  const awakenings = Math.max(0, Number(awakenings_count) || 0);
  const duration = Math.max(0, Number(duration_minutes) || 0);

  // Time asleep = total in-bed duration minus latency minus 15 min per awakening (estimate)
  const awakeTime = latency + (awakenings * 15);
  const timeAsleep = Math.max(0, duration - awakeTime);
  const efficiency = duration > 0 ? Math.min(100, Math.max(0, Math.round((timeAsleep / duration) * 100))) : 0;

  // Composite sleep score (0 - 100):
  // 1. Duration score (max 35 pts): Ideal is 7-9 hours (420-540 min)
  let durationScore = 0;
  if (duration >= 420 && duration <= 540) {
    durationScore = 35;
  } else if (duration > 540) {
    durationScore = Math.max(15, 35 - ((duration - 540) / 30) * 4);
  } else if (duration >= 360) {
    durationScore = 25 + ((duration - 360) / 60) * 10;
  } else if (duration >= 240) {
    durationScore = 10 + ((duration - 240) / 120) * 15;
  } else {
    durationScore = Math.max(0, (duration / 240) * 10);
  }

  // 2. Efficiency score (max 25 pts)
  const effScore = (efficiency / 100) * 25;

  // 3. Subjective Quality & Restedness (max 30 pts: 15 pts each)
  const qualScore = ((quality_rating - 1) / 4) * 15;
  const restScore = ((restedness_rating - 1) / 4) * 15;

  // 4. Latency / Awakenings penalty bonus (max 10 pts)
  let disruptionBonus = 10;
  if (latency > 30) disruptionBonus -= Math.min(5, ((latency - 30) / 15) * 2);
  if (awakenings > 0) disruptionBonus -= Math.min(5, awakenings * 2);
  disruptionBonus = Math.max(0, disruptionBonus);

  const totalScore = Math.min(100, Math.max(0, Math.round(durationScore + effScore + qualScore + restScore + disruptionBonus)));

  return {
    efficiency_score: efficiency,
    sleep_score: totalScore,
  };
}

export function computeBehaviorScore({
  caffeine_intake_mg = 0,
  caffeine_last_time = '',
  alcohol_drinks = 0,
  water_intake_ml = 0,
  screen_time_bedtime_min = 0,
  exercise_duration_min = 0,
  diet_quality = 3,
  heavy_dinner_late = 0,
  stress_level = 3,
  mood = 3,
  outdoor_sunlight_min = 0,
}) {
  let score = 70; // baseline

  // Exercise (+10 max)
  const exercise = Number(exercise_duration_min) || 0;
  if (exercise >= 30) score += 10;
  else if (exercise >= 15) score += 5;

  // Hydration (+5 max)
  const water = Number(water_intake_ml) || 0;
  if (water >= 2000) score += 5;
  else if (water >= 1200) score += 2;
  else if (water < 800) score -= 4;

  // Outdoor light (+5 max)
  const sun = Number(outdoor_sunlight_min) || 0;
  if (sun >= 20) score += 5;
  else if (sun >= 10) score += 2;

  // Diet quality (1-5, adjusts -6 to +6)
  const diet = Number(diet_quality) || 3;
  score += (diet - 3) * 3;

  // Mood (1-5, adjusts -6 to +6)
  const m = Number(mood) || 3;
  score += (m - 3) * 3;

  // Penalties:
  // Caffeine late or high
  const caffeine = Number(caffeine_intake_mg) || 0;
  if (caffeine > 400) score -= 8;
  else if (caffeine > 250) score -= 4;

  if (caffeine_last_time) {
    const hour = parseInt(caffeine_last_time.split(':')[0], 10);
    if (!isNaN(hour) && hour >= 16) {
      score -= 6;
    }
  }

  // Alcohol
  const alcohol = Number(alcohol_drinks) || 0;
  if (alcohol > 3) score -= 12;
  else if (alcohol > 1) score -= 6;
  else if (alcohol === 1) score -= 2;

  // Heavy late dinner
  if (heavy_dinner_late) score -= 6;

  // Screen time right before bed
  const screen = Number(screen_time_bedtime_min) || 0;
  if (screen > 60) score -= 8;
  else if (screen > 20) score -= 4;

  // Stress level (1-5)
  const stress = Number(stress_level) || 3;
  if (stress >= 4) score -= (stress - 3) * 5;
  else if (stress === 1) score += 4;

  return Math.min(100, Math.max(0, Math.round(score)));
}

/* ---------------- Sleep Logs Store Functions ---------------- */

export function saveSleepLog(data) {
  if (!data.date) throw new ValidationError('Date is required (YYYY-MM-DD).');
  if (!data.bedtime || !data.wake_time) throw new ValidationError('Bedtime and wake time are required.');

  let duration = data.duration_minutes;
  if (duration == null || isNaN(duration) || duration <= 0) {
    duration = calculateSleepDuration(data.bedtime, data.wake_time);
  }

  const quality = Math.min(5, Math.max(1, Number(data.quality_rating) || 3));
  const restedness = Math.min(5, Math.max(1, Number(data.restedness_rating) || quality));
  const latency = Math.max(0, Number(data.time_to_fall_asleep) || 15);
  const awakenings = Math.max(0, Number(data.awakenings_count) || 0);

  const { efficiency_score, sleep_score } = computeSleepMetrics({
    duration_minutes: duration,
    time_to_fall_asleep: latency,
    awakenings_count: awakenings,
    quality_rating: quality,
    restedness_rating: restedness,
  });

  const existing = db.prepare('SELECT id FROM sleep_logs WHERE date = ?').get(data.date);

  if (existing) {
    db.prepare(`
      UPDATE sleep_logs SET
        bedtime = ?,
        wake_time = ?,
        duration_minutes = ?,
        time_to_fall_asleep = ?,
        awakenings_count = ?,
        deep_sleep_minutes = ?,
        rem_sleep_minutes = ?,
        light_sleep_minutes = ?,
        quality_rating = ?,
        restedness_rating = ?,
        efficiency_score = ?,
        sleep_score = ?,
        disruptions = ?,
        notes = ?
      WHERE id = ?
    `).run(
      data.bedtime,
      data.wake_time,
      duration,
      latency,
      awakenings,
      data.deep_sleep_minutes != null ? Number(data.deep_sleep_minutes) : null,
      data.rem_sleep_minutes != null ? Number(data.rem_sleep_minutes) : null,
      data.light_sleep_minutes != null ? Number(data.light_sleep_minutes) : null,
      quality,
      restedness,
      efficiency_score,
      sleep_score,
      String(data.disruptions || ''),
      String(data.notes || ''),
      existing.id
    );
    return getSleepLogById(existing.id);
  } else {
    const res = db.prepare(`
      INSERT INTO sleep_logs (
        date, bedtime, wake_time, duration_minutes,
        time_to_fall_asleep, awakenings_count, deep_sleep_minutes,
        rem_sleep_minutes, light_sleep_minutes, quality_rating,
        restedness_rating, efficiency_score, sleep_score,
        disruptions, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.date,
      data.bedtime,
      data.wake_time,
      duration,
      latency,
      awakenings,
      data.deep_sleep_minutes != null ? Number(data.deep_sleep_minutes) : null,
      data.rem_sleep_minutes != null ? Number(data.rem_sleep_minutes) : null,
      data.light_sleep_minutes != null ? Number(data.light_sleep_minutes) : null,
      quality,
      restedness,
      efficiency_score,
      sleep_score,
      String(data.disruptions || ''),
      String(data.notes || '')
    );
    return getSleepLogById(res.lastInsertRowid);
  }
}

export function getSleepLogById(id) {
  return db.prepare('SELECT * FROM sleep_logs WHERE id = ?').get(id) || null;
}

export function getSleepLogByDate(date) {
  return db.prepare('SELECT * FROM sleep_logs WHERE date = ?').get(date) || null;
}

export function getSleepLogs({ from, to, limit = 100 } = {}) {
  let query = 'SELECT * FROM sleep_logs';
  const args = [];
  if (from && to) {
    query += ' WHERE date BETWEEN ? AND ?';
    args.push(from, to);
  } else if (from) {
    query += ' WHERE date >= ?';
    args.push(from);
  } else if (to) {
    query += ' WHERE date <= ?';
    args.push(to);
  }
  query += ' ORDER BY date DESC LIMIT ?';
  args.push(Number(limit) || 100);
  return db.prepare(query).all(...args);
}

export function deleteSleepLog(id) {
  const log = getSleepLogById(id);
  if (!log) throw new NotFoundError('Sleep log not found.');
  db.prepare('DELETE FROM sleep_logs WHERE id = ?').run(id);
  return { ok: true, deleted: log };
}

/* ---------------- Daily Behavior Logs Store Functions ---------------- */

export function saveBehaviorLog(data) {
  if (!data.date) throw new ValidationError('Date is required (YYYY-MM-DD).');

  const behaviorScore = computeBehaviorScore(data);
  const existing = db.prepare('SELECT id FROM behavior_logs WHERE date = ?').get(data.date);

  const caffeine = Math.max(0, Number(data.caffeine_intake_mg) || 0);
  const alcohol = Math.max(0, Number(data.alcohol_drinks) || 0);
  const water = Math.max(0, Number(data.water_intake_ml) || 0);
  const screen = Math.max(0, Number(data.screen_time_bedtime_min) || 0);
  const exercise = Math.max(0, Number(data.exercise_duration_min) || 0);
  const diet = Math.min(5, Math.max(1, Number(data.diet_quality) || 3));
  const heavyDinner = data.heavy_dinner_late ? 1 : 0;
  const stress = Math.min(5, Math.max(1, Number(data.stress_level) || 3));
  const mood = Math.min(5, Math.max(1, Number(data.mood) || 3));
  const nap = Math.max(0, Number(data.daytime_nap_minutes) || 0);
  const sun = Math.max(0, Number(data.outdoor_sunlight_min) || 0);

  if (existing) {
    db.prepare(`
      UPDATE behavior_logs SET
        caffeine_intake_mg = ?,
        caffeine_last_time = ?,
        alcohol_drinks = ?,
        water_intake_ml = ?,
        screen_time_bedtime_min = ?,
        exercise_duration_min = ?,
        exercise_intensity = ?,
        exercise_time_of_day = ?,
        diet_quality = ?,
        heavy_dinner_late = ?,
        stress_level = ?,
        mood = ?,
        daytime_nap_minutes = ?,
        outdoor_sunlight_min = ?,
        behavior_score = ?,
        notes = ?
      WHERE id = ?
    `).run(
      caffeine,
      String(data.caffeine_last_time || ''),
      alcohol,
      water,
      screen,
      exercise,
      String(data.exercise_intensity || 'none'),
      String(data.exercise_time_of_day || ''),
      diet,
      heavyDinner,
      stress,
      mood,
      nap,
      sun,
      behaviorScore,
      String(data.notes || ''),
      existing.id
    );
    return getBehaviorLogById(existing.id);
  } else {
    const res = db.prepare(`
      INSERT INTO behavior_logs (
        date, caffeine_intake_mg, caffeine_last_time, alcohol_drinks,
        water_intake_ml, screen_time_bedtime_min, exercise_duration_min,
        exercise_intensity, exercise_time_of_day, diet_quality,
        heavy_dinner_late, stress_level, mood, daytime_nap_minutes,
        outdoor_sunlight_min, behavior_score, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.date,
      caffeine,
      String(data.caffeine_last_time || ''),
      alcohol,
      water,
      screen,
      exercise,
      String(data.exercise_intensity || 'none'),
      String(data.exercise_time_of_day || ''),
      diet,
      heavyDinner,
      stress,
      mood,
      nap,
      sun,
      behaviorScore,
      String(data.notes || '')
    );
    return getBehaviorLogById(res.lastInsertRowid);
  }
}

export function getBehaviorLogById(id) {
  return db.prepare('SELECT * FROM behavior_logs WHERE id = ?').get(id) || null;
}

export function getBehaviorLogByDate(date) {
  return db.prepare('SELECT * FROM behavior_logs WHERE date = ?').get(date) || null;
}

export function getBehaviorLogs({ from, to, limit = 100 } = {}) {
  let query = 'SELECT * FROM behavior_logs';
  const args = [];
  if (from && to) {
    query += ' WHERE date BETWEEN ? AND ?';
    args.push(from, to);
  } else if (from) {
    query += ' WHERE date >= ?';
    args.push(from);
  } else if (to) {
    query += ' WHERE date <= ?';
    args.push(to);
  }
  query += ' ORDER BY date DESC LIMIT ?';
  args.push(Number(limit) || 100);
  return db.prepare(query).all(...args);
}

export function deleteBehaviorLog(id) {
  const log = getBehaviorLogById(id);
  if (!log) throw new NotFoundError('Behavior log not found.');
  db.prepare('DELETE FROM behavior_logs WHERE id = ?').run(id);
  return { ok: true, deleted: log };
}

/* ---------------- Habits Store Functions ---------------- */

export function getAllHabits(includeInactive = false) {
  if (includeInactive) {
    return db.prepare('SELECT * FROM habits ORDER BY id ASC').all();
  }
  return db.prepare('SELECT * FROM habits WHERE active = 1 ORDER BY id ASC').all();
}

export function createHabit({ name, category = 'wellness', icon = '⭐', description = '', target_frequency = 'daily' }) {
  if (!name || !name.trim()) throw new ValidationError('Habit name is required.');
  const cleanName = name.trim();
  const existing = db.prepare('SELECT id FROM habits WHERE lower(name) = lower(?)').get(cleanName);
  if (existing) throw new ValidationError('A habit with this name already exists.');

  const res = db.prepare('INSERT INTO habits (name, category, icon, description, target_frequency, active) VALUES (?, ?, ?, ?, ?, 1)')
    .run(cleanName, category, icon, description, target_frequency);
  return db.prepare('SELECT * FROM habits WHERE id = ?').get(res.lastInsertRowid);
}

export function toggleHabitCompletion(habitId, date, completed = true) {
  const habit = db.prepare('SELECT id FROM habits WHERE id = ?').get(habitId);
  if (!habit) throw new NotFoundError('Habit not found.');
  if (!date) throw new ValidationError('Date is required.');

  if (completed) {
    db.prepare('INSERT OR REPLACE INTO habit_completions (habit_id, date, completed) VALUES (?, ?, 1)').run(habitId, date);
  } else {
    db.prepare('DELETE FROM habit_completions WHERE habit_id = ? AND date = ?').run(habitId, date);
  }
  return { habitId, date, completed };
}

export function getHabitsForDate(date) {
  const habits = getAllHabits(false);
  const completions = db.prepare('SELECT habit_id FROM habit_completions WHERE date = ?').all(date);
  const doneSet = new Set(completions.map(c => c.habit_id));
  return habits.map(h => ({
    ...h,
    completed: doneSet.has(h.id),
  }));
}

export function getHabitStreaks() {
  const habits = getAllHabits(false);
  const allCompletions = db.prepare('SELECT habit_id, date FROM habit_completions ORDER BY date DESC').all();

  const habitDateMap = new Map();
  for (const c of allCompletions) {
    if (!habitDateMap.has(c.habit_id)) habitDateMap.set(c.habit_id, new Set());
    habitDateMap.get(c.habit_id).add(c.date);
  }

  const today = new Date().toISOString().slice(0, 10);
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

  return habits.map(h => {
    const dates = habitDateMap.get(h.id) || new Set();
    let currentStreak = 0;
    let longestStreak = 0;

    // Check if done today or yesterday to continue streak
    let cursor = new Date();
    const cursorIso = cursor.toISOString().slice(0, 10);
    if (!dates.has(cursorIso)) {
      // Check yesterday
      cursor = new Date(Date.now() - 86400000);
    }

    while (dates.has(cursor.toISOString().slice(0, 10))) {
      currentStreak++;
      cursor = new Date(cursor.getTime() - 86400000);
    }

    // Longest streak calculation across sorted dates
    const sorted = Array.from(dates).sort();
    let tempStreak = 0;
    let prev = null;
    for (const d of sorted) {
      if (!prev) {
        tempStreak = 1;
      } else {
        const diffDays = Math.round((new Date(d) - new Date(prev)) / 86400000);
        if (diffDays === 1) {
          tempStreak++;
        } else {
          tempStreak = 1;
        }
      }
      prev = d;
      if (tempStreak > longestStreak) longestStreak = tempStreak;
    }

    return {
      id: h.id,
      name: h.name,
      icon: h.icon,
      category: h.category,
      totalCompletions: dates.size,
      currentStreak,
      longestStreak,
      completedToday: dates.has(today),
    };
  });
}

/* ---------------- Analytics & Correlations ---------------- */

/**
 * Calculates Pearson Correlation Coefficient r between two numeric arrays
 */
export function pearsonCorrelation(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return { r: 0, count: n, confidence: 'insufficient_data' };

  let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0, sumY2 = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    sumX += x;
    sumY += y;
    sumXY += x * y;
    sumX2 += x * x;
    sumY2 += y * y;
  }

  const numerator = (n * sumXY) - (sumX * sumY);
  const denomX = (n * sumX2) - (sumX * sumX);
  const denomY = (n * sumY2) - (sumY * sumY);
  const denominator = Math.sqrt(denomX * denomY);

  if (denominator === 0 || isNaN(denominator)) {
    return { r: 0, count: n, confidence: 'zero_variance' };
  }

  const r = Math.max(-1, Math.min(1, +(numerator / denominator).toFixed(3)));
  let confidence = 'weak';
  const abs = Math.abs(r);
  if (abs >= 0.6) confidence = 'strong';
  else if (abs >= 0.35) confidence = 'moderate';

  return { r, count: n, confidence };
}

/**
 * Compiles joined sleep and daily behavior data for analysis
 */
export function getJoinedData(days = 30) {
  const query = `
    SELECT
      s.date,
      s.duration_minutes,
      s.time_to_fall_asleep,
      s.awakenings_count,
      s.deep_sleep_minutes,
      s.rem_sleep_minutes,
      s.quality_rating,
      s.restedness_rating,
      s.efficiency_score,
      s.sleep_score,
      s.disruptions,
      b.caffeine_intake_mg,
      b.caffeine_last_time,
      b.alcohol_drinks,
      b.water_intake_ml,
      b.screen_time_bedtime_min,
      b.exercise_duration_min,
      b.exercise_intensity,
      b.diet_quality,
      b.heavy_dinner_late,
      b.stress_level,
      b.mood,
      b.daytime_nap_minutes,
      b.outdoor_sunlight_min,
      b.behavior_score
    FROM sleep_logs s
    LEFT JOIN behavior_logs b ON b.date = s.date
    ORDER BY s.date DESC
    LIMIT ?
  `;
  return db.prepare(query).all(days);
}

/**
 * Computes actionable correlation insights between daytime behavior and sleep outcomes
 */
export function analyzeCorrelations(days = 60) {
  const rows = getJoinedData(days).filter(r => r.behavior_score != null);
  if (rows.length < 3) {
    return {
      message: 'Not enough concurrent sleep and behavior logs yet (minimum 3 required, 7+ recommended).',
      correlations: [],
      insights: [
        'Log your daily habits and nightly sleep consistently for at least 3-7 days to reveal personalized correlations.',
        'Tip: Track caffeine cutoff time and evening screen time to understand what impacts your deep sleep most.'
      ],
      averages: computeAverages(rows),
      sampleSize: rows.length,
    };
  }

  const factors = [
    { key: 'caffeine_intake_mg', name: 'Caffeine Intake (mg)', target: 'sleep_score', expected: 'negative' },
    { key: 'alcohol_drinks', name: 'Alcohol Drinks', target: 'sleep_score', expected: 'negative' },
    { key: 'screen_time_bedtime_min', name: 'Evening Screen Time', target: 'time_to_fall_asleep', expected: 'positive' },
    { key: 'screen_time_bedtime_min', name: 'Evening Screen Time', target: 'sleep_score', expected: 'negative' },
    { key: 'exercise_duration_min', name: 'Exercise Duration (min)', target: 'sleep_score', expected: 'positive' },
    { key: 'outdoor_sunlight_min', name: 'Outdoor Sunlight (min)', target: 'sleep_score', expected: 'positive' },
    { key: 'stress_level', name: 'Daily Stress Level', target: 'sleep_score', expected: 'negative' },
    { key: 'stress_level', name: 'Daily Stress Level', target: 'awakenings_count', expected: 'positive' },
    { key: 'water_intake_ml', name: 'Water Intake (ml)', target: 'restedness_rating', expected: 'positive' },
    { key: 'behavior_score', name: 'Overall Daily Behavior Score', target: 'sleep_score', expected: 'positive' },
  ];

  const results = [];
  const insights = [];

  for (const f of factors) {
    const xs = [];
    const ys = [];
    for (const r of rows) {
      const x = r[f.key];
      const y = r[f.target];
      if (x != null && y != null && !isNaN(x) && !isNaN(y)) {
        xs.push(Number(x));
        ys.push(Number(y));
      }
    }

    if (xs.length >= 3) {
      const stats = pearsonCorrelation(xs, ys);
      results.push({
        factor: f.name,
        targetMetric: f.target,
        r: stats.r,
        confidence: stats.confidence,
        count: stats.count,
        impact: stats.r > 0 ? 'positive' : stats.r < 0 ? 'negative' : 'neutral',
      });
    }
  }

  // Generate readable qualitative insights
  // 1. Behavior score -> Sleep score
  const overall = results.find(r => r.factor === 'Overall Daily Behavior Score');
  if (overall && overall.r > 0.25) {
    insights.push(`Strong positive correlation (r=${overall.r}): Better daily behavior directly elevates your sleep score and morning recovery.`);
  }

  // 2. Screen time impact
  const screenSleep = results.find(r => r.factor === 'Evening Screen Time' && r.targetMetric === 'sleep_score');
  if (screenSleep && screenSleep.r < -0.2) {
    insights.push(`Evening screen time is negatively impacting sleep quality (r=${screenSleep.r}). Cutting screen time 45 min before bed will reduce sleep latency.`);
  }

  // 3. Caffeine & Alcohol
  const caffeine = results.find(r => r.factor === 'Caffeine Intake (mg)');
  if (caffeine && caffeine.r < -0.2) {
    insights.push(`Higher caffeine intake is linked to lower sleep scores (r=${caffeine.r}). Consider shifting caffeine earlier in the afternoon.`);
  }
  const alcohol = results.find(r => r.factor === 'Alcohol Drinks');
  if (alcohol && alcohol.r < -0.2) {
    insights.push(`Alcohol intake shows a clear negative link to sleep restoration (r=${alcohol.r}). Even 1-2 drinks fragment REM and deep sleep.`);
  }

  // 4. Exercise and Sunlight
  const exercise = results.find(r => r.factor === 'Exercise Duration (min)');
  if (exercise && exercise.r > 0.2) {
    insights.push(`Regular exercise is consistently boosting your sleep score (r=+${exercise.r}). Keep up 30+ daily minutes of movement.`);
  }
  const sun = results.find(r => r.factor === 'Outdoor Sunlight (min)');
  if (sun && sun.r > 0.2) {
    insights.push(`Morning/daytime outdoor sunlight correlates with higher sleep scores (r=+${sun.r}) by reinforcing your circadian rhythm.`);
  }

  // 5. Stress
  const stress = results.find(r => r.factor === 'Daily Stress Level' && r.targetMetric === 'sleep_score');
  if (stress && stress.r < -0.2) {
    insights.push(`High stress noticeably depresses sleep quality (r=${stress.r}). An evening meditation, warm shower, or journal session is recommended.`);
  }

  if (insights.length === 0) {
    insights.push('Track a few more days with varied activities to detect statistically significant personalized trends.');
    insights.push('A consistent bed and wake schedule is one of the strongest foundational habits for long-term health.');
  }

  return {
    sampleSize: rows.length,
    averages: computeAverages(rows),
    correlations: results,
    insights,
  };
}

function computeAverages(rows) {
  if (!rows.length) return null;
  const n = rows.length;
  const avg = (key) => {
    const valid = rows.filter(r => r[key] != null && !isNaN(r[key]));
    if (!valid.length) return 0;
    return +(valid.reduce((acc, r) => acc + Number(r[key]), 0) / valid.length).toFixed(1);
  };

  return {
    avgDurationHours: +((avg('duration_minutes') / 60).toFixed(1)),
    avgDurationMinutes: Math.round(avg('duration_minutes')),
    avgSleepScore: Math.round(avg('sleep_score')),
    avgEfficiency: Math.round(avg('efficiency_score')),
    avgQuality: avg('quality_rating'),
    avgTimeToFallAsleep: Math.round(avg('time_to_fall_asleep')),
    avgAwakenings: avg('awakenings_count'),
    avgBehaviorScore: Math.round(avg('behavior_score')),
    avgWaterMl: Math.round(avg('water_intake_ml')),
    avgCaffeineMg: Math.round(avg('caffeine_intake_mg')),
    avgScreenTimeMin: Math.round(avg('screen_time_bedtime_min')),
    avgExerciseMin: Math.round(avg('exercise_duration_min')),
  };
}

/**
 * Seed realistic demo logs if the user wants ready-to-explore charts and insights immediately
 */
export function seedDemoData(days = 14) {
  const today = new Date();

  for (let i = days; i >= 0; i--) {
    const dateObj = new Date(today.getTime() - i * 86400000);
    const dateStr = dateObj.toISOString().slice(0, 10);

    // Variation pattern: weekdays vs weekends, good days vs stressed days
    const isWeekend = dateObj.getDay() === 0 || dateObj.getDay() === 6;
    const isLateCaffeine = i % 4 === 0;
    const isHeavyScreen = i % 3 === 0;
    const exercised = (i % 2 === 0);

    const bedHour = isWeekend ? '23:45' : (isHeavyScreen ? '23:30' : '22:45');
    const wakeHour = isWeekend ? '08:15' : '06:50';

    const prevDayStr = new Date(dateObj.getTime() - 86400000).toISOString().slice(0, 10);
    const bedtime = `${prevDayStr}T${bedHour}:00`;
    const wake_time = `${dateStr}T${wakeHour}:00`;
    const duration = calculateSleepDuration(bedtime, wake_time);

    const latency = isHeavyScreen ? 35 : (isLateCaffeine ? 28 : 12);
    const awakenings = isHeavyScreen || isLateCaffeine ? 2 : (i % 5 === 0 ? 1 : 0);
    const quality = isHeavyScreen || isLateCaffeine ? 2 : (exercised ? 5 : 4);
    const restedness = quality;

    saveSleepLog({
      date: dateStr,
      bedtime,
      wake_time,
      duration_minutes: duration,
      time_to_fall_asleep: latency,
      awakenings_count: awakenings,
      deep_sleep_minutes: Math.round(duration * (quality >= 4 ? 0.22 : 0.12)),
      rem_sleep_minutes: Math.round(duration * (quality >= 4 ? 0.25 : 0.16)),
      light_sleep_minutes: Math.round(duration * 0.55),
      quality_rating: quality,
      restedness_rating: restedness,
      disruptions: isHeavyScreen ? 'screen_stimulation' : (isLateCaffeine ? 'racing_mind' : ''),
      notes: isWeekend ? 'Slept in on weekend' : (exercised ? 'Felt great after workout' : 'Normal routine'),
    });

    saveBehaviorLog({
      date: dateStr,
      caffeine_intake_mg: isLateCaffeine ? 280 : 120,
      caffeine_last_time: isLateCaffeine ? '16:30' : '11:00',
      alcohol_drinks: isWeekend ? 2 : 0,
      water_intake_ml: exercised ? 2400 : 1600,
      screen_time_bedtime_min: isHeavyScreen ? 75 : 15,
      exercise_duration_min: exercised ? 45 : 10,
      exercise_intensity: exercised ? 'moderate' : 'light',
      exercise_time_of_day: exercised ? 'morning' : 'afternoon',
      diet_quality: isWeekend ? 3 : 4,
      heavy_dinner_late: isWeekend ? 1 : 0,
      stress_level: isLateCaffeine ? 4 : 2,
      mood: quality,
      daytime_nap_minutes: isWeekend ? 25 : 0,
      outdoor_sunlight_min: exercised ? 35 : 15,
      notes: 'Demo record',
    });

    // Habits completions
    const habits = getAllHabits(false);
    for (const h of habits) {
      let done = true;
      if (h.name.includes('screens') && isHeavyScreen) done = false;
      if (h.name.includes('Caffeine') && isLateCaffeine) done = false;
      if (h.name.includes('exercise') && !exercised) done = false;
      toggleHabitCompletion(h.id, dateStr, done);
    }
  }

  return { ok: true, daysSeeded: days + 1 };
}
