import pMap from 'p-map';

// Run at most two jobs at once, returning results in submission order.
export function runQueue(jobs, signal) {
  return pMap(jobs, job => job(signal), { concurrency: 2, signal });
}
