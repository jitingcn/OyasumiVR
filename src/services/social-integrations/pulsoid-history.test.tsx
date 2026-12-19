import { afterEach, expect, test } from "nsh/test";
import {
  injectHeartRateSampleForTest,
  pulsoidHeartRateChart,
  pulsoidHeartRateHistory,
  resetPulsoidForTest,
} from "./pulsoid";
import { PulsoidHistory } from "./pulsoid-history";

afterEach(resetPulsoidForTest);

test("Pulsoid keeps raw readings by age, including the 12-hour boundary, even while idle", () => {
  const history = new PulsoidHistory();
  const twelveHours = 43_200_000;
  for (const timestamp of [0, 500, 1_000, 1_500, twelveHours + 500]) {
    history.append({ timestamp, bpm: 72 });
  }
  const saved = history.snapshot(twelveHours + 500);
  expect(saved.map((sample) => sample.timestamp)).toEqual([500, 1_000, 1_500, twelveHours + 500]);
  history.append({ timestamp: twelveHours + 1_500, bpm: 98 });
  expect(history.snapshot(twelveHours + 1_500).map((sample) => sample.bpm)).toEqual([72, 72, 98]);
  expect(saved[0].timestamp).toBe(500);
  expect(history.chart(2 * twelveHours + 1_501)).toEqual([]);
});

test("Pulsoid chart keeps brief highs and lows in time order and never joins a missing interval", () => {
  const now = Date.now();
  const start = now - 3_600_000;
  injectHeartRateSampleForTest(65, start);
  for (let i = 1; i <= 1_000; i++) {
    injectHeartRateSampleForTest(i === 100 ? 144 : i === 102 ? 44 : 70, start + i);
  }
  injectHeartRateSampleForTest(80, now - 1_000);
  injectHeartRateSampleForTest(82, now);
  expect(pulsoidHeartRateHistory().length).toBe(1_003);
  const segments = pulsoidHeartRateChart();
  expect(segments.length).toBe(2);
  expect(segments[0].map((point) => point.bpm)).toEqual([65, 144, 44]);
  expect(segments[1].map((point) => point.timestamp)).toEqual([now - 1_000, now]);
});
