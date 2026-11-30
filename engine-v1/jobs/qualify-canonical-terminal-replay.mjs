import fs from 'node:fs';
import {qualifyCanonicalTerminalReplay} from '../core/canonical-terminal-replay.mjs';
if(process.argv.length!==4)throw Error('saved_and_current_canonical_paths_required');
console.log(JSON.stringify(qualifyCanonicalTerminalReplay(
  fs.readFileSync(process.argv[2]),fs.readFileSync(process.argv[3]))));
