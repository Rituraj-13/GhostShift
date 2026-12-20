import bytes from 'bytes';

// Read a memory budget and display changes in usage, including released memory.
console.log(JSON.stringify({
  'Parse 1.5 MB as 1572864 bytes': bytes.parse('1.5 MB') === 1_572_864,
  'Display zero as 0B': bytes.format(0) === '0B',
  'Display -1536 bytes as -1.5KB': bytes.format(-1536) === '-1.5KB',
  'Reject non-finite readings': bytes.format(Number.POSITIVE_INFINITY) === null,
}));
