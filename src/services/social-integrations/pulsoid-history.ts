import type { PulsoidHeartRateSample } from "./pulsoid";

const HISTORY_MS = 12 * 60 * 60 * 1000;
const CHART_BUCKETS = 360;

export class PulsoidHistory {
  private samples: PulsoidHeartRateSample[] = [];
  private head = 0;

  append(sample: PulsoidHeartRateSample): void {
    this.prune(sample.timestamp);
    const samples = this.samples;
    let at = samples.length;
    while (at > this.head && samples[at - 1].timestamp > sample.timestamp) at--;
    if (at === samples.length) samples.push(sample);
    else samples.splice(at, 0, sample);
  }

  prune(now: number): boolean {
    const cutoff = now - HISTORY_MS;
    const start = this.head;
    while (this.head < this.samples.length && this.samples[this.head].timestamp < cutoff) this.head++;
    if (start === this.head) return false;
    if (this.head * 2 >= this.samples.length) {
      this.samples = this.samples.slice(this.head);
      this.head = 0;
    }
    return true;
  }

  snapshot(now: number): PulsoidHeartRateSample[] {
    this.prune(now);
    return this.samples.slice(this.head);
  }

  chart(now: number): PulsoidHeartRateSample[][] {
    this.prune(now);
    const samples = this.samples;
    const first = samples[this.head];
    if (!first) return [];
    const last = samples[samples.length - 1];
    const width = Math.max(1, Math.ceil((last.timestamp - first.timestamp + 1) / CHART_BUCKETS));
    const segments: PulsoidHeartRateSample[][] = [];
    let points: PulsoidHeartRateSample[] = [];
    let segment = this.head;
    let drawnSegment = -1;
    function emit(index: number, start: number) {
      if (start !== drawnSegment) {
        points = [];
        segments.push(points);
        drawnSegment = start;
      }
      if (points[points.length - 1] !== samples[index]) points.push(samples[index]);
    }

    emit(this.head, segment);
    for (let i = this.head; i < samples.length;) {
      const end = first.timestamp + (Math.floor((samples[i].timestamp - first.timestamp) / width) + 1) * width;
      let min = i;
      let max = i;
      let minSegment = segment;
      let maxSegment = segment;
      do {
        const sample = samples[i];
        if (sample.gapBefore) segment = i;
        if (sample.bpm <= samples[min].bpm) {
          min = i;
          minSegment = segment;
        }
        if (sample.bpm >= samples[max].bpm) {
          max = i;
          maxSegment = segment;
        }
        i++;
      } while (i < samples.length && samples[i].timestamp < end);
      if (min < max) emit(min, minSegment);
      emit(max, maxSegment);
      if (min > max) emit(min, minSegment);
    }
    emit(samples.length - 1, segment);
    return segments;
  }
}
