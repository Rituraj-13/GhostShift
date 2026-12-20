import ms from 'ms';

// Job offsets can be early, on time or late.
console.log(JSON.stringify({
  'Parse 1.5 minutes as 90000 ms': ms('1.5 minutes') === 90_000,
  'Display zero as 0ms': ms(0) === '0ms',
  'Parse -2s as -2000 ms': ms('-2s') === -2_000,
  'Display -120000 ms as -2m': ms(-120_000) === '-2m',
}));
