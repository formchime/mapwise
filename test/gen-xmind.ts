import { writeXmind } from '../src/formats';
import { writeFileSync } from 'node:fs';
const t = { text: 'Book outline', line: -1, children: [
 { text: 'Part one', line: -1, note: 'Setting the scene', children: [{ text: 'Chapter 1: Arrival', line: -1, children: [] }, { text: 'Chapter 2: The letter', line: -1, children: [] }] },
 { text: 'Part two', line: -1, children: [{ text: 'Chapter 3: The journey', line: -1, children: [], task: 'done' }, { text: 'Chapter 4: Return', line: -1, children: [], task: 'todo' }] } ] };
writeFileSync(process.argv[2], writeXmind(t as never));
